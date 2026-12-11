// Package store persists the identity guard and the audit log in PostgreSQL.
package store

import (
	"context"
	"crypto/sha256"
	"embed"
	"encoding/hex"
	"errors"
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
)

//go:embed migrations/*.sql
var migrations embed.FS

var (
	// ErrEmailTaken means the canonical e-mail is already registered.
	ErrEmailTaken = errors.New("email already registered")
	// ErrSkeletonTaken means a visually identical e-mail is already registered.
	ErrSkeletonTaken = errors.New("confusable identity already registered")
)

// Store wraps a connection pool.
type Store struct {
	pool *pgxpool.Pool
}

// Connect opens the pool, retrying while PostgreSQL starts.
func Connect(ctx context.Context, url string) (*Store, error) {
	cfg, err := pgxpool.ParseConfig(url)
	if err != nil {
		return nil, fmt.Errorf("parse DATABASE_URL: %w", err)
	}
	cfg.MaxConns = 10
	cfg.ConnConfig.RuntimeParams["client_encoding"] = "UTF8"
	cfg.ConnConfig.RuntimeParams["application_name"] = "auth-service"

	var lastErr error
	for attempt := 0; attempt < 30; attempt++ {
		pool, err := pgxpool.NewWithConfig(ctx, cfg)
		if err == nil {
			if err = pool.Ping(ctx); err == nil {
				return &Store{pool: pool}, nil
			}
			pool.Close()
		}
		lastErr = err
		select {
		case <-ctx.Done():
			return nil, ctx.Err()
		case <-time.After(2 * time.Second):
		}
	}
	return nil, fmt.Errorf("database not reachable: %w", lastErr)
}

// Close releases the pool.
func (s *Store) Close() { s.pool.Close() }

// Ping checks connectivity.
func (s *Store) Ping(ctx context.Context) error { return s.pool.Ping(ctx) }

// Migrate applies the embedded, idempotent SQL files and verifies the database encoding.
func (s *Store) Migrate(ctx context.Context) error {
	var encoding string
	if err := s.pool.QueryRow(ctx, "SELECT pg_encoding_to_char(encoding) FROM pg_database WHERE datname = current_database()").Scan(&encoding); err != nil {
		return err
	}
	if encoding != "UTF8" {
		return fmt.Errorf("database encoding is %s, UTF8 is required", encoding)
	}
	entries, err := migrations.ReadDir("migrations")
	if err != nil {
		return err
	}
	for _, e := range entries {
		sql, err := migrations.ReadFile("migrations/" + e.Name())
		if err != nil {
			return err
		}
		if _, err := s.pool.Exec(ctx, string(sql)); err != nil {
			return fmt.Errorf("migration %s: %w", e.Name(), err)
		}
	}
	return nil
}

// Reservation is an open transaction holding the guard row of a registration in progress.
// Concurrent registrations of the same or a confusable e-mail block on the unique indexes.
type Reservation struct {
	tx pgx.Tx
	id uuid.UUID
}

// Reserve inserts the guard row inside a transaction that stays open until Commit or Rollback.
func (s *Store) Reserve(ctx context.Context, email, emailSkeleton, nameSkeleton string) (*Reservation, error) {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return nil, err
	}
	id := uuid.New()
	_, err = tx.Exec(ctx,
		`INSERT INTO identity_guard (id, email_canonical, email_skeleton, display_name_skeleton) VALUES ($1, $2, $3, $4)`,
		id, email, emailSkeleton, nameSkeleton)
	if err != nil {
		_ = tx.Rollback(ctx)
		var pgErr *pgconn.PgError
		if errors.As(err, &pgErr) && pgErr.Code == "23505" {
			if pgErr.ConstraintName == "identity_guard_email_canonical_key" {
				return nil, ErrEmailTaken
			}
			return nil, ErrSkeletonTaken
		}
		return nil, err
	}
	return &Reservation{tx: tx, id: id}, nil
}

// Commit links the guard row to the Keycloak user and commits.
func (r *Reservation) Commit(ctx context.Context, keycloakUserID string) error {
	if _, err := r.tx.Exec(ctx, `UPDATE identity_guard SET keycloak_user_id = $1 WHERE id = $2`, keycloakUserID, r.id); err != nil {
		_ = r.tx.Rollback(ctx)
		return err
	}
	return r.tx.Commit(ctx)
}

// Rollback releases the reservation.
func (r *Reservation) Rollback(ctx context.Context) { _ = r.tx.Rollback(ctx) }

// AuditEvent is one row of the audit log.
type AuditEvent struct {
	Event, Outcome, Reason string
	KeycloakUserID         string
	Email                  string // hashed before storage
	ClientIP               string
	CorrelationID          string
}

// Audit stores an event. Failures are returned so the caller can log them; they never block a request.
func (s *Store) Audit(ctx context.Context, e AuditEvent) error {
	var emailHash, userID, ip, corr any
	if e.Email != "" {
		sum := sha256.Sum256([]byte(e.Email))
		emailHash = hex.EncodeToString(sum[:])
	}
	if e.KeycloakUserID != "" {
		userID = e.KeycloakUserID
	}
	if e.ClientIP != "" {
		ip = e.ClientIP
	}
	if e.CorrelationID != "" {
		corr = e.CorrelationID
	}
	_, err := s.pool.Exec(ctx,
		`INSERT INTO auth_audit_log (event, outcome, keycloak_user_id, email_hash, client_ip, correlation_id, reason)
		 VALUES ($1, $2, $3, $4, $5, $6, $7)`,
		e.Event, e.Outcome, userID, emailHash, ip, corr, e.Reason)
	return err
}
