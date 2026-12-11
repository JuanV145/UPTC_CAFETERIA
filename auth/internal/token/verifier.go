// Package token verifies RS256 access tokens issued by Keycloak using a locally cached JWKS.
// Verification never calls Keycloak per request: keys are refreshed in the background and kept
// when Keycloak is unreachable (stale-if-error), so issued tokens keep working during an IdP outage.
package token

import (
	"context"
	"crypto/rsa"
	"crypto/x509"
	"encoding/base64"
	"encoding/json"
	"encoding/pem"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"math/big"
	"net/http"
	"sort"
	"sync"
	"time"

	"github.com/golang-jwt/jwt/v5"
)

// Role names shared by every service (realm roles in Keycloak).
const (
	RoleAdmin     = "ADMIN"
	RoleCafeteria = "CAFETERIA"
	RoleService   = "SERVICE"
	RoleCustomer  = "CUSTOMER"
)

// rolePriority decides which role goes in the single X-User-Role header.
var rolePriority = []string{RoleAdmin, RoleCafeteria, RoleService, RoleCustomer}

var (
	// ErrInvalid means the token is missing, malformed, expired or not trusted.
	ErrInvalid = errors.New("invalid token")
	// ErrKeysUnavailable means no signing keys have ever been loaded.
	ErrKeysUnavailable = errors.New("signing keys unavailable")
)

// Identity is the verified caller.
type Identity struct {
	Subject     string
	Email       string
	Name        string
	ClientID    string
	Roles       []string
	PrimaryRole string
	ExpiresAt   time.Time
}

// PublicKey is a signing key exposed by GET /api/v1/auth/public-key.
type PublicKey struct {
	KeyID     string `json:"kid"`
	Algorithm string `json:"alg"`
	Use       string `json:"use"`
	PEM       string `json:"publicKeyPem"`
}

type claims struct {
	jwt.RegisteredClaims
	Type              string   `json:"typ"`
	AuthorizedParty   string   `json:"azp"`
	Email             string   `json:"email"`
	Name              string   `json:"name"`
	PreferredUsername string   `json:"preferred_username"`
	Roles             []string `json:"roles"`
	RealmAccess       struct {
		Roles []string `json:"roles"`
	} `json:"realm_access"`
}

// Verifier validates access tokens.
type Verifier struct {
	jwksURL        string
	issuer         string
	audience       string
	allowedClients map[string]bool
	client         *http.Client
	log            *slog.Logger
	refreshEvery   time.Duration

	mu          sync.RWMutex
	keys        map[string]*rsa.PublicKey
	lastRefresh time.Time
}

// NewVerifier creates a verifier. jwksURL is the internal Keycloak certs endpoint.
func NewVerifier(jwksURL, issuer, audience string, allowedClients []string, client *http.Client, log *slog.Logger) *Verifier {
	allowed := make(map[string]bool, len(allowedClients))
	for _, c := range allowedClients {
		allowed[c] = true
	}
	return &Verifier{
		jwksURL: jwksURL, issuer: issuer, audience: audience, allowedClients: allowed,
		client: client, log: log, refreshEvery: 10 * time.Minute, keys: map[string]*rsa.PublicKey{},
	}
}

// Run loads the keys (retrying until Keycloak is up) and refreshes them periodically.
func (v *Verifier) Run(ctx context.Context) {
	backoff := 2 * time.Second
	for !v.Ready() {
		if err := v.Refresh(ctx); err != nil {
			v.log.Warn("jwks not loaded yet, retrying", "error", err, "retryIn", backoff.String())
			select {
			case <-ctx.Done():
				return
			case <-time.After(backoff):
			}
			if backoff < 30*time.Second {
				backoff *= 2
			}
		}
	}
	ticker := time.NewTicker(v.refreshEvery)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			if err := v.Refresh(ctx); err != nil {
				v.log.Warn("jwks refresh failed, keeping cached keys", "error", err)
			}
		}
	}
}

// Ready reports whether at least one signing key is cached.
func (v *Verifier) Ready() bool {
	v.mu.RLock()
	defer v.mu.RUnlock()
	return len(v.keys) > 0
}

// Refresh downloads the JWKS. On failure the previous keys are kept.
func (v *Verifier) Refresh(ctx context.Context) error {
	ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, v.jwksURL, nil)
	if err != nil {
		return err
	}
	resp, err := v.client.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("jwks endpoint returned %d", resp.StatusCode)
	}
	var doc struct {
		Keys []struct {
			Kid string `json:"kid"`
			Kty string `json:"kty"`
			Alg string `json:"alg"`
			Use string `json:"use"`
			N   string `json:"n"`
			E   string `json:"e"`
		} `json:"keys"`
	}
	if err := json.NewDecoder(io.LimitReader(resp.Body, 1<<20)).Decode(&doc); err != nil {
		return fmt.Errorf("decode jwks: %w", err)
	}
	keys := map[string]*rsa.PublicKey{}
	for _, k := range doc.Keys {
		if k.Kty != "RSA" || (k.Use != "" && k.Use != "sig") || (k.Alg != "" && k.Alg != "RS256") || k.Kid == "" {
			continue
		}
		pub, err := rsaKey(k.N, k.E)
		if err != nil {
			v.log.Warn("skipping malformed jwk", "kid", k.Kid, "error", err)
			continue
		}
		keys[k.Kid] = pub
	}
	if len(keys) == 0 {
		return errors.New("jwks contains no RS256 signing keys")
	}
	v.mu.Lock()
	v.keys = keys
	v.lastRefresh = time.Now()
	v.mu.Unlock()
	return nil
}

func rsaKey(n, e string) (*rsa.PublicKey, error) {
	nb, err := base64.RawURLEncoding.DecodeString(n)
	if err != nil {
		return nil, err
	}
	eb, err := base64.RawURLEncoding.DecodeString(e)
	if err != nil {
		return nil, err
	}
	exp := new(big.Int).SetBytes(eb)
	if !exp.IsInt64() || exp.Int64() < 3 {
		return nil, errors.New("invalid exponent")
	}
	key := &rsa.PublicKey{N: new(big.Int).SetBytes(nb), E: int(exp.Int64())}
	if key.N.BitLen() < 2048 {
		return nil, errors.New("rsa key shorter than 2048 bits")
	}
	return key, nil
}

func (v *Verifier) key(ctx context.Context, kid string) (*rsa.PublicKey, error) {
	v.mu.RLock()
	key, ok := v.keys[kid]
	stale := time.Since(v.lastRefresh) > 30*time.Second
	empty := len(v.keys) == 0
	v.mu.RUnlock()
	if ok {
		return key, nil
	}
	if stale { // unknown kid: Keycloak may have rotated keys; refresh at most every 30 s
		if err := v.Refresh(ctx); err == nil {
			v.mu.RLock()
			key, ok = v.keys[kid]
			v.mu.RUnlock()
			if ok {
				return key, nil
			}
		}
	}
	if empty {
		return nil, ErrKeysUnavailable
	}
	return nil, fmt.Errorf("%w: unknown key id", ErrInvalid)
}

// Verify validates signature, algorithm, issuer, audience, expiry, token type and client allow-list.
func (v *Verifier) Verify(ctx context.Context, raw string) (*Identity, error) {
	var c claims
	parser := jwt.NewParser(
		jwt.WithValidMethods([]string{"RS256"}),
		jwt.WithIssuer(v.issuer),
		jwt.WithAudience(v.audience),
		jwt.WithExpirationRequired(),
		jwt.WithIssuedAt(),
		jwt.WithLeeway(30*time.Second),
	)
	var keyErr error
	_, err := parser.ParseWithClaims(raw, &c, func(t *jwt.Token) (any, error) {
		kid, _ := t.Header["kid"].(string)
		key, err := v.key(ctx, kid)
		keyErr = err
		return key, err
	})
	if err != nil {
		if errors.Is(keyErr, ErrKeysUnavailable) {
			return nil, ErrKeysUnavailable
		}
		return nil, fmt.Errorf("%w: %v", ErrInvalid, err)
	}
	if c.Type != "Bearer" {
		return nil, fmt.Errorf("%w: not an access token", ErrInvalid)
	}
	if !v.allowedClients[c.AuthorizedParty] {
		return nil, fmt.Errorf("%w: client %q is not allowed", ErrInvalid, c.AuthorizedParty)
	}
	if c.Subject == "" {
		return nil, fmt.Errorf("%w: missing subject", ErrInvalid)
	}
	roles := c.Roles
	if len(roles) == 0 {
		roles = c.RealmAccess.Roles
	}
	primary := ""
	for _, candidate := range rolePriority {
		if hasRole(roles, candidate) {
			primary = candidate
			break
		}
	}
	if primary == "" {
		return nil, fmt.Errorf("%w: token carries no application role", ErrInvalid)
	}
	email := c.Email
	if email == "" {
		email = c.PreferredUsername
	}
	return &Identity{
		Subject: c.Subject, Email: email, Name: c.Name, ClientID: c.AuthorizedParty,
		Roles: appRoles(roles), PrimaryRole: primary, ExpiresAt: c.ExpiresAt.Time,
	}, nil
}

// PublicKeys returns the cached keys in PEM form, sorted by key id.
func (v *Verifier) PublicKeys() []PublicKey {
	v.mu.RLock()
	defer v.mu.RUnlock()
	out := make([]PublicKey, 0, len(v.keys))
	for kid, key := range v.keys {
		der, err := x509.MarshalPKIXPublicKey(key)
		if err != nil {
			continue
		}
		block := pem.EncodeToMemory(&pem.Block{Type: "PUBLIC KEY", Bytes: der})
		out = append(out, PublicKey{KeyID: kid, Algorithm: "RS256", Use: "sig", PEM: string(block)})
	}
	sort.Slice(out, func(i, j int) bool { return out[i].KeyID < out[j].KeyID })
	return out
}

func hasRole(roles []string, role string) bool {
	for _, r := range roles {
		if r == role {
			return true
		}
	}
	return false
}

// appRoles keeps only the application roles, dropping Keycloak internals such as offline_access.
func appRoles(roles []string) []string {
	var out []string
	for _, candidate := range rolePriority {
		if hasRole(roles, candidate) {
			out = append(out, candidate)
		}
	}
	return out
}
