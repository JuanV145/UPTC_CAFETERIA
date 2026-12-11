// Package handlers exposes the auth service HTTP API and the gateway verification endpoint.
package handlers

import (
	"context"
	"log/slog"
	"net/http"
	"strings"
	"time"

	"github.com/camilin69/proyecto-final-software-ii/auth/internal/httpx"
	"github.com/camilin69/proyecto-final-software-ii/auth/internal/keycloak"
	"github.com/camilin69/proyecto-final-software-ii/auth/internal/policy"
	"github.com/camilin69/proyecto-final-software-ii/auth/internal/ratelimit"
	"github.com/camilin69/proyecto-final-software-ii/auth/internal/store"
	"github.com/camilin69/proyecto-final-software-ii/auth/internal/token"
)

const maxBodyBytes = 16 << 10

// IdentityProvider is the part of Keycloak the handlers use.
type IdentityProvider interface {
	PasswordGrant(ctx context.Context, username, password string) (*keycloak.TokenSet, error)
	Refresh(ctx context.Context, refreshToken string) (*keycloak.TokenSet, error)
	Logout(ctx context.Context, refreshToken string) error
	CreateUser(ctx context.Context, u keycloak.NewUser) (string, error)
	DeleteUser(ctx context.Context, id string) error
	Ping(ctx context.Context) error
}

// TokenVerifier validates access tokens.
type TokenVerifier interface {
	Verify(ctx context.Context, raw string) (*token.Identity, error)
	PublicKeys() []token.PublicKey
	Ready() bool
}

// Store is the persistence the handlers use.
type Store interface {
	Ping(ctx context.Context) error
	Reserve(ctx context.Context, email, emailSkeleton, nameSkeleton string) (Reservation, error)
	Audit(ctx context.Context, e store.AuditEvent) error
}

// Reservation is an in-flight registration.
type Reservation interface {
	Commit(ctx context.Context, keycloakUserID string) error
	Rollback(ctx context.Context)
}

// Limits groups the rate limiters.
type Limits struct {
	LoginByIP, LoginByAccount, RegisterByIP *ratelimit.Limiter
}

// Server wires the dependencies.
type Server struct {
	IdP                 IdentityProvider
	Events              EventSource
	Verifier            TokenVerifier
	Store               Store
	Policy              policy.Table
	Limits              Limits
	Issuer              string
	AllowedEmailDomains []string
	Log                 *slog.Logger
}

// Routes returns the HTTP handler with the common middleware chain.
func (s *Server) Routes() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /health", s.health)
	mux.HandleFunc("POST /api/v1/auth/register", s.register)
	mux.HandleFunc("POST /api/v1/auth/login", s.login)
	mux.HandleFunc("POST /api/v1/auth/refresh", s.refresh)
	mux.HandleFunc("POST /api/v1/auth/logout", s.logout)
	mux.HandleFunc("GET /api/v1/auth/public-key", s.publicKey)
	mux.HandleFunc("GET /api/v1/users/me", s.me)
	mux.HandleFunc("GET /api/v1/admin/events", s.listEvents)
	mux.HandleFunc("GET /api/v1/admin/admin-events", s.listAdminEvents)
	mux.HandleFunc("GET /internal/verify", s.verify)
	mux.HandleFunc("GET /internal/problem/{status}", s.problem)
	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		httpx.WriteProblem(w, r, http.StatusNotFound, "ROUTE_NOT_FOUND", "The requested route does not exist.")
	})
	return httpx.WithCorrelation(httpx.WithLogging(s.Log, withClientIP(mux)))
}

// withClientIP propagates the real client IP to Keycloak calls made while serving the request.
func withClientIP(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		next.ServeHTTP(w, r.WithContext(keycloak.WithClientIP(r.Context(), httpx.ClientIP(r))))
	})
}

func (s *Server) health(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), 2*time.Second)
	defer cancel()
	checks := map[string]string{"database": "UP", "identityProvider": "UP", "signingKeys": "UP"}
	if err := s.Store.Ping(ctx); err != nil {
		checks["database"] = "DOWN"
	}
	if err := s.IdP.Ping(ctx); err != nil {
		checks["identityProvider"] = "DOWN"
	}
	if !s.Verifier.Ready() {
		checks["signingKeys"] = "DOWN"
	}
	// The service is ready when it can persist and verify tokens; an IdP outage degrades login/register only.
	if checks["database"] == "DOWN" || checks["signingKeys"] == "DOWN" {
		httpx.WriteProblem(w, r, http.StatusServiceUnavailable, "SERVICE_NOT_READY", "Auth service is not ready.",
			httpx.Detail{Field: "database", Issue: checks["database"]}, httpx.Detail{Field: "signingKeys", Issue: checks["signingKeys"]})
		return
	}
	status := "UP"
	if checks["identityProvider"] == "DOWN" {
		status = "DEGRADED"
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]any{
		"status": status, "service": "auth-service", "timestamp": time.Now().UTC().Format(time.RFC3339), "checks": checks,
	})
}

// bearer extracts the token from "Authorization: Bearer <jwt>".
func bearer(r *http.Request) (string, bool) {
	h := r.Header.Get("Authorization")
	scheme, raw, ok := strings.Cut(h, " ")
	if !ok || !strings.EqualFold(scheme, "Bearer") || raw == "" || len(raw) > 8192 {
		return "", false
	}
	for i := 0; i < len(raw); i++ {
		c := raw[i]
		if !(c >= 'A' && c <= 'Z' || c >= 'a' && c <= 'z' || c >= '0' && c <= '9' || c == '-' || c == '_' || c == '.') {
			return "", false
		}
	}
	return raw, true
}

func (s *Server) audit(r *http.Request, e store.AuditEvent) {
	e.ClientIP = httpx.ClientIP(r)
	e.CorrelationID = httpx.CorrelationID(r.Context())
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
		defer cancel()
		if err := s.Store.Audit(ctx, e); err != nil {
			s.Log.Warn("audit write failed", "error", err, "correlationId", e.CorrelationID)
		}
	}()
}
