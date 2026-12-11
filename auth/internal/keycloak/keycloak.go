// Package keycloak talks to the Keycloak realm over the internal Docker network: token endpoint
// (password and refresh grants used by the façade) and the Admin REST API (user creation).
// Calls are protected by timeouts and a small circuit breaker so an IdP outage fails fast with 503.
package keycloak

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"path"
	"strings"
	"sync"
	"time"
)

var (
	// ErrInvalidCredentials is returned for a wrong e-mail/password, a disabled or a temporarily locked account.
	ErrInvalidCredentials = errors.New("invalid credentials")
	// ErrInvalidGrant is returned when a refresh token is expired, revoked or unknown.
	ErrInvalidGrant = errors.New("invalid grant")
	// ErrConflict is returned when the user already exists.
	ErrConflict = errors.New("user already exists")
	// ErrUnavailable is returned when Keycloak cannot be reached or the circuit is open.
	ErrUnavailable = errors.New("identity provider unavailable")
)

// PolicyError carries a Keycloak validation message (password policy, user profile validators).
type PolicyError struct{ Message string }

func (e *PolicyError) Error() string { return "rejected by identity provider: " + e.Message }

// TokenSet is the token endpoint response.
type TokenSet struct {
	AccessToken      string `json:"access_token"`
	ExpiresIn        int    `json:"expires_in"`
	RefreshToken     string `json:"refresh_token"`
	RefreshExpiresIn int    `json:"refresh_expires_in"`
	TokenType        string `json:"token_type"`
}

// NewUser is the data needed to create a CUSTOMER (the realm default role is assigned automatically).
type NewUser struct {
	Email    string
	FullName string
	Password string
}

// Client is a Keycloak client.
type Client struct {
	base, realm              string
	gatewayID, gatewaySecret string
	adminID, adminSecret     string
	http                     *http.Client
	breaker                  *breaker
	adminMu                  sync.Mutex
	adminToken               string
	adminExpiry              time.Time
}

// New creates a client. base is the internal URL, e.g. http://keycloak:8080.
func New(base, realm, gatewayID, gatewaySecret, adminID, adminSecret string, httpClient *http.Client) *Client {
	return &Client{
		base: strings.TrimRight(base, "/"), realm: realm,
		gatewayID: gatewayID, gatewaySecret: gatewaySecret, adminID: adminID, adminSecret: adminSecret,
		http: httpClient, breaker: newBreaker(5, 30*time.Second),
	}
}

func (c *Client) realmURL(parts ...string) string {
	return c.base + "/realms/" + url.PathEscape(c.realm) + path.Join(append([]string{"/"}, parts...)...)
}

// JWKSURL is the internal certificate endpoint used by the token verifier.
func (c *Client) JWKSURL() string { return c.realmURL("protocol/openid-connect/certs") }

// PasswordGrant exchanges e-mail and password for tokens (Resource Owner Password Credentials).
// It is used only by POST /api/v1/auth/login, which the course contract and the Newman suite require;
// browser front-ends use the Authorization Code flow through their BFF instead.
func (c *Client) PasswordGrant(ctx context.Context, username, password string) (*TokenSet, error) {
	form := url.Values{"grant_type": {"password"}, "username": {username}, "password": {password}, "scope": {"openid"}}
	tok, err := c.tokenRequest(ctx, form)
	if errors.Is(err, ErrInvalidGrant) {
		return nil, ErrInvalidCredentials
	}
	return tok, err
}

// Refresh exchanges a refresh token for a new token set.
func (c *Client) Refresh(ctx context.Context, refreshToken string) (*TokenSet, error) {
	return c.tokenRequest(ctx, url.Values{"grant_type": {"refresh_token"}, "refresh_token": {refreshToken}})
}

// Logout ends the Keycloak SSO session bound to the refresh token.
func (c *Client) Logout(ctx context.Context, refreshToken string) error {
	form := url.Values{"refresh_token": {refreshToken}, "client_id": {c.gatewayID}, "client_secret": {c.gatewaySecret}}
	resp, err := c.do(ctx, http.MethodPost, c.realmURL("protocol/openid-connect/logout"), "application/x-www-form-urlencoded",
		strings.NewReader(form.Encode()), "")
	if err != nil {
		return err
	}
	defer drain(resp)
	switch {
	case resp.StatusCode == http.StatusNoContent || resp.StatusCode == http.StatusOK:
		return nil
	case resp.StatusCode == http.StatusBadRequest:
		return ErrInvalidGrant
	default:
		return fmt.Errorf("%w: logout returned %d", ErrUnavailable, resp.StatusCode)
	}
}

func (c *Client) tokenRequest(ctx context.Context, form url.Values) (*TokenSet, error) {
	form.Set("client_id", c.gatewayID)
	form.Set("client_secret", c.gatewaySecret)
	resp, err := c.do(ctx, http.MethodPost, c.realmURL("protocol/openid-connect/token"), "application/x-www-form-urlencoded",
		strings.NewReader(form.Encode()), "")
	if err != nil {
		return nil, err
	}
	defer drain(resp)
	if resp.StatusCode == http.StatusBadRequest || resp.StatusCode == http.StatusUnauthorized {
		var e struct {
			Error string `json:"error"`
		}
		_ = json.NewDecoder(io.LimitReader(resp.Body, 64<<10)).Decode(&e)
		if e.Error == "invalid_grant" {
			return nil, ErrInvalidGrant
		}
		return nil, fmt.Errorf("%w: token endpoint error %q", ErrUnavailable, e.Error)
	}
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("%w: token endpoint returned %d", ErrUnavailable, resp.StatusCode)
	}
	var tok TokenSet
	if err := json.NewDecoder(io.LimitReader(resp.Body, 256<<10)).Decode(&tok); err != nil {
		return nil, fmt.Errorf("%w: decode token: %v", ErrUnavailable, err)
	}
	return &tok, nil
}

// CreateUser creates an enabled user whose username is the canonical e-mail and returns its id.
func (c *Client) CreateUser(ctx context.Context, u NewUser) (string, error) {
	body, _ := json.Marshal(map[string]any{
		"username": u.Email, "email": u.Email, "firstName": u.FullName,
		"enabled": true, "emailVerified": false,
		"credentials": []map[string]any{{"type": "password", "value": u.Password, "temporary": false}},
	})
	admin, err := c.adminAccessToken(ctx)
	if err != nil {
		return "", err
	}
	resp, err := c.do(ctx, http.MethodPost, c.base+"/admin/realms/"+url.PathEscape(c.realm)+"/users", "application/json",
		strings.NewReader(string(body)), admin)
	if err != nil {
		return "", err
	}
	defer drain(resp)
	switch resp.StatusCode {
	case http.StatusCreated:
		loc := resp.Header.Get("Location")
		id := loc[strings.LastIndex(loc, "/")+1:]
		if id == "" {
			return "", fmt.Errorf("%w: missing Location header", ErrUnavailable)
		}
		return id, nil
	case http.StatusConflict:
		return "", ErrConflict
	case http.StatusBadRequest:
		var e struct {
			ErrorMessage string `json:"errorMessage"`
		}
		_ = json.NewDecoder(io.LimitReader(resp.Body, 64<<10)).Decode(&e)
		return "", &PolicyError{Message: e.ErrorMessage}
	default:
		return "", fmt.Errorf("%w: create user returned %d", ErrUnavailable, resp.StatusCode)
	}
}

// DeleteUser removes a user (compensation step of the registration saga).
func (c *Client) DeleteUser(ctx context.Context, id string) error {
	admin, err := c.adminAccessToken(ctx)
	if err != nil {
		return err
	}
	resp, err := c.do(ctx, http.MethodDelete, c.base+"/admin/realms/"+url.PathEscape(c.realm)+"/users/"+url.PathEscape(id), "", nil, admin)
	if err != nil {
		return err
	}
	defer drain(resp)
	if resp.StatusCode != http.StatusNoContent && resp.StatusCode != http.StatusNotFound {
		return fmt.Errorf("%w: delete user returned %d", ErrUnavailable, resp.StatusCode)
	}
	return nil
}

// Ping checks that the realm answers.
func (c *Client) Ping(ctx context.Context) error {
	resp, err := c.do(ctx, http.MethodGet, c.realmURL(".well-known/openid-configuration"), "", nil, "")
	if err != nil {
		return err
	}
	defer drain(resp)
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("%w: discovery returned %d", ErrUnavailable, resp.StatusCode)
	}
	return nil
}

// UserEvent is a Keycloak user event (login, register, errors...).
type UserEvent struct {
	Time      int64             `json:"time"`
	Type      string            `json:"type"`
	ClientID  string            `json:"clientId,omitempty"`
	UserID    string            `json:"userId,omitempty"`
	SessionID string            `json:"sessionId,omitempty"`
	IPAddress string            `json:"ipAddress,omitempty"`
	Error     string            `json:"error,omitempty"`
	Details   map[string]string `json:"details,omitempty"`
}

// AdminEvent is a Keycloak administration event (who changed what).
type AdminEvent struct {
	Time          int64  `json:"time"`
	OperationType string `json:"operationType"`
	ResourceType  string `json:"resourceType"`
	ResourcePath  string `json:"resourcePath"`
	AuthDetails   struct {
		ClientID  string `json:"clientId"`
		UserID    string `json:"userId"`
		IPAddress string `json:"ipAddress"`
	} `json:"authDetails"`
	Error string `json:"error,omitempty"`
}

// Events lists user events. query uses Keycloak's parameter names (type, client, user, ipAddress,
// dateFrom, dateTo, first, max); the caller is responsible for validating the values.
func (c *Client) Events(ctx context.Context, query url.Values) ([]UserEvent, error) {
	var out []UserEvent
	err := c.adminGet(ctx, "/events", query, &out)
	return out, err
}

// AdminEvents lists administration events (operationTypes, resourceTypes, dateFrom, dateTo, first, max).
func (c *Client) AdminEvents(ctx context.Context, query url.Values) ([]AdminEvent, error) {
	var out []AdminEvent
	err := c.adminGet(ctx, "/admin-events", query, &out)
	return out, err
}

func (c *Client) adminGet(ctx context.Context, path string, query url.Values, dst any) error {
	admin, err := c.adminAccessToken(ctx)
	if err != nil {
		return err
	}
	target := c.base + "/admin/realms/" + url.PathEscape(c.realm) + path
	if len(query) > 0 {
		target += "?" + query.Encode()
	}
	resp, err := c.do(ctx, http.MethodGet, target, "", nil, admin)
	if err != nil {
		return err
	}
	defer drain(resp)
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("%w: %s returned %d", ErrUnavailable, path, resp.StatusCode)
	}
	if err := json.NewDecoder(io.LimitReader(resp.Body, 8<<20)).Decode(dst); err != nil {
		return fmt.Errorf("%w: decode %s: %v", ErrUnavailable, path, err)
	}
	return nil
}

// adminAccessToken obtains (and caches) a client-credentials token for the auth-admin service account,
// which only holds the realm-management roles manage-users, view-users, query-users and view-events.
func (c *Client) adminAccessToken(ctx context.Context) (string, error) {
	c.adminMu.Lock()
	defer c.adminMu.Unlock()
	if c.adminToken != "" && time.Now().Before(c.adminExpiry) {
		return c.adminToken, nil
	}
	form := url.Values{"grant_type": {"client_credentials"}, "client_id": {c.adminID}, "client_secret": {c.adminSecret}}
	resp, err := c.do(ctx, http.MethodPost, c.realmURL("protocol/openid-connect/token"), "application/x-www-form-urlencoded",
		strings.NewReader(form.Encode()), "")
	if err != nil {
		return "", err
	}
	defer drain(resp)
	if resp.StatusCode != http.StatusOK {
		return "", fmt.Errorf("%w: admin token returned %d", ErrUnavailable, resp.StatusCode)
	}
	var tok TokenSet
	if err := json.NewDecoder(io.LimitReader(resp.Body, 256<<10)).Decode(&tok); err != nil {
		return "", fmt.Errorf("%w: decode admin token: %v", ErrUnavailable, err)
	}
	c.adminToken = tok.AccessToken
	c.adminExpiry = time.Now().Add(time.Duration(tok.ExpiresIn-30) * time.Second)
	return c.adminToken, nil
}

type clientIPKey struct{}

// WithClientIP records the end user's IP so Keycloak logs it in its events (LOGIN, LOGIN_ERROR,
// REGISTER...) instead of the auth container's address. Keycloak trusts X-Forwarded-For because it runs
// with proxy-headers=xforwarded and is only reachable through the internal network.
func WithClientIP(ctx context.Context, ip string) context.Context {
	return context.WithValue(ctx, clientIPKey{}, ip)
}

func (c *Client) do(ctx context.Context, method, target, contentType string, body io.Reader, bearer string) (*http.Response, error) {
	if !c.breaker.allow() {
		return nil, fmt.Errorf("%w: circuit open", ErrUnavailable)
	}
	req, err := http.NewRequestWithContext(ctx, method, target, body)
	if err != nil {
		return nil, err
	}
	if contentType != "" {
		req.Header.Set("Content-Type", contentType)
	}
	if bearer != "" {
		req.Header.Set("Authorization", "Bearer "+bearer)
	}
	if ip, ok := ctx.Value(clientIPKey{}).(string); ok && ip != "" {
		req.Header.Set("X-Forwarded-For", ip)
	}
	resp, err := c.http.Do(req)
	if err != nil {
		c.breaker.failure()
		return nil, fmt.Errorf("%w: %v", ErrUnavailable, err)
	}
	if resp.StatusCode >= 500 {
		c.breaker.failure()
	} else {
		c.breaker.success()
	}
	return resp, nil
}

func drain(resp *http.Response) {
	_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 1<<20))
	_ = resp.Body.Close()
}

// breaker opens after `threshold` consecutive failures and lets one probe through after `cooldown`.
type breaker struct {
	mu        sync.Mutex
	failures  int
	threshold int
	cooldown  time.Duration
	openUntil time.Time
}

func newBreaker(threshold int, cooldown time.Duration) *breaker {
	return &breaker{threshold: threshold, cooldown: cooldown}
}

func (b *breaker) allow() bool {
	b.mu.Lock()
	defer b.mu.Unlock()
	return time.Now().After(b.openUntil)
}

func (b *breaker) success() {
	b.mu.Lock()
	b.failures = 0
	b.mu.Unlock()
}

func (b *breaker) failure() {
	b.mu.Lock()
	defer b.mu.Unlock()
	b.failures++
	if b.failures >= b.threshold {
		b.openUntil = time.Now().Add(b.cooldown)
		b.failures = b.threshold - 1 // one more failure after the cooldown reopens it
	}
}
