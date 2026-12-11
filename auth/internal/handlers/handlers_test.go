package handlers

import (
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"

	"github.com/camilin69/proyecto-final-software-ii/auth/internal/keycloak"
	"github.com/camilin69/proyecto-final-software-ii/auth/internal/policy"
	"github.com/camilin69/proyecto-final-software-ii/auth/internal/ratelimit"
	"github.com/camilin69/proyecto-final-software-ii/auth/internal/store"
	"github.com/camilin69/proyecto-final-software-ii/auth/internal/token"
)

type fakeIdP struct {
	created []keycloak.NewUser
	deleted []string
}

func (f *fakeIdP) PasswordGrant(_ context.Context, u, p string) (*keycloak.TokenSet, error) {
	if u == "ana@uptc.edu.co" && p == "Cafeteria2026!" {
		return &keycloak.TokenSet{AccessToken: "a.b.c", ExpiresIn: 3600, RefreshToken: "r"}, nil
	}
	return nil, keycloak.ErrInvalidCredentials
}
func (f *fakeIdP) Refresh(context.Context, string) (*keycloak.TokenSet, error) {
	return nil, keycloak.ErrInvalidGrant
}
func (f *fakeIdP) Logout(context.Context, string) error { return nil }
func (f *fakeIdP) CreateUser(_ context.Context, u keycloak.NewUser) (string, error) {
	f.created = append(f.created, u)
	return "3fa85f64-5717-4562-b3fc-2c963f66afa6", nil
}
func (f *fakeIdP) DeleteUser(_ context.Context, id string) error {
	f.deleted = append(f.deleted, id)
	return nil
}
func (f *fakeIdP) Ping(context.Context) error { return nil }

type fakeEvents struct{ lastQuery url.Values }

func (f *fakeEvents) Events(_ context.Context, q url.Values) ([]keycloak.UserEvent, error) {
	f.lastQuery = q
	return []keycloak.UserEvent{{Time: 1763566400000, Type: "LOGIN_ERROR", ClientID: "group-a-bff", Error: "invalid_user_credentials"}}, nil
}
func (f *fakeEvents) AdminEvents(_ context.Context, q url.Values) ([]keycloak.AdminEvent, error) {
	f.lastQuery = q
	return nil, nil
}

func TestEventsEndpoint(t *testing.T) {
	customer, _ := newServer(token.RoleCustomer)
	r := httptest.NewRequest("GET", "/api/v1/admin/events", nil)
	r.Header.Set("Authorization", "Bearer valid.jwt.token")
	if rec, _ := do(t, customer.Routes(), r); rec.Code != 403 {
		t.Fatalf("customer must not read events: %d", rec.Code)
	}

	admin, _ := newServer(token.RoleAdmin)
	src := admin.Events.(*fakeEvents)
	r = httptest.NewRequest("GET", "/api/v1/admin/events?type=LOGIN_ERROR&type=REGISTER&client=group-a-bff&from=2026-11-01&max=20", nil)
	r.Header.Set("Authorization", "Bearer valid.jwt.token")
	rec, body := do(t, admin.Routes(), r)
	if rec.Code != 200 || body["count"].(float64) != 1 {
		t.Fatalf("admin events: %d %v", rec.Code, body)
	}
	if got := src.lastQuery; len(got["type"]) != 2 || got.Get("client") != "group-a-bff" || got.Get("dateFrom") != "2026-11-01" || got.Get("max") != "20" {
		t.Fatalf("keycloak query not mapped: %v", got)
	}

	r = httptest.NewRequest("GET", "/api/v1/admin/events?type=login'or'1&max=9999&from=ayer", nil)
	r.Header.Set("Authorization", "Bearer valid.jwt.token")
	if rec, body := do(t, admin.Routes(), r); rec.Code != 400 || len(body["details"].([]any)) != 3 {
		t.Fatalf("invalid filters must be rejected: %d %v", rec.Code, body)
	}

	r = httptest.NewRequest("GET", "/api/v1/admin/admin-events?operation=CREATE&resource=USER", nil)
	r.Header.Set("Authorization", "Bearer valid.jwt.token")
	if rec, _ := do(t, admin.Routes(), r); rec.Code != 200 || src.lastQuery.Get("operationTypes") != "CREATE" {
		t.Fatalf("admin-events: %d %v", rec.Code, src.lastQuery)
	}
}

type fakeVerifier struct{ id *token.Identity }

func (f fakeVerifier) Verify(_ context.Context, raw string) (*token.Identity, error) {
	if raw == "valid.jwt.token" {
		return f.id, nil
	}
	return nil, token.ErrInvalid
}
func (f fakeVerifier) PublicKeys() []token.PublicKey { return nil }
func (f fakeVerifier) Ready() bool                   { return true }

type fakeReservation struct{ committed bool }

func (r *fakeReservation) Commit(context.Context, string) error { r.committed = true; return nil }
func (r *fakeReservation) Rollback(context.Context)             {}

type fakeStore struct {
	emails, skeletons map[string]bool
}

func (s *fakeStore) Ping(context.Context) error { return nil }
func (s *fakeStore) Reserve(_ context.Context, email, skel, _ string) (Reservation, error) {
	if s.emails[email] {
		return nil, store.ErrEmailTaken
	}
	if s.skeletons[skel] {
		return nil, store.ErrSkeletonTaken
	}
	s.emails[email], s.skeletons[skel] = true, true
	return &fakeReservation{}, nil
}
func (s *fakeStore) Audit(context.Context, store.AuditEvent) error { return nil }

func newServer(role string) (*Server, *fakeIdP) {
	idp := &fakeIdP{}
	return &Server{
		IdP:      idp,
		Events:   &fakeEvents{},
		Verifier: fakeVerifier{id: &token.Identity{Subject: "user-1", Roles: []string{role}, PrimaryRole: role, ClientID: "cafeteria-gateway"}},
		Store:    &fakeStore{emails: map[string]bool{}, skeletons: map[string]bool{}},
		Policy:   policy.Default(),
		Limits: Limits{
			LoginByIP: ratelimit.New(60, 100), LoginByAccount: ratelimit.New(60, 3), RegisterByIP: ratelimit.New(60, 100),
		},
		Issuer: "https://cafe-login.example.com/realms/cafeteria",
		Log:    slog.New(slog.NewTextHandler(io.Discard, nil)),
	}, idp
}

func do(t *testing.T, h http.Handler, req *http.Request) (*httptest.ResponseRecorder, map[string]any) {
	t.Helper()
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	var body map[string]any
	_ = json.Unmarshal(rec.Body.Bytes(), &body)
	return rec, body
}

func jsonReq(method, path, body string) *http.Request {
	r := httptest.NewRequest(method, path, strings.NewReader(body))
	r.Header.Set("Content-Type", "application/json")
	return r
}

func verifyReq(method, uri, auth string) *http.Request {
	r := httptest.NewRequest(http.MethodGet, "/internal/verify", nil)
	r.Header.Set("X-Forwarded-Method", method)
	r.Header.Set("X-Forwarded-Uri", uri)
	if auth != "" {
		r.Header.Set("Authorization", auth)
	}
	return r
}

func TestVerifyEndpoint(t *testing.T) {
	s, _ := newServer(token.RoleCustomer)
	h := s.Routes()

	rec, body := do(t, h, verifyReq("GET", "/api/v1/orders", ""))
	if rec.Code != 401 || body["code"] != "UNAUTHORIZED" || body["path"] != "/api/v1/orders" || body["correlationId"] == "" {
		t.Fatalf("missing token: %d %v", rec.Code, body)
	}
	rec, _ = do(t, h, verifyReq("GET", "/api/v1/orders", "Bearer forged.jwt.token"))
	if rec.Code != 401 {
		t.Fatalf("invalid token: %d", rec.Code)
	}
	rec, _ = do(t, h, verifyReq("GET", "/api/v1/orders?status=PAID", "Bearer valid.jwt.token"))
	if rec.Code != 200 || rec.Header().Get("X-User-ID") != "user-1" || rec.Header().Get("X-User-Role") != "CUSTOMER" {
		t.Fatalf("valid request: %d %v", rec.Code, rec.Header())
	}
	rec, body = do(t, h, verifyReq("POST", "/api/v1/products", "Bearer valid.jwt.token"))
	if rec.Code != 403 || body["code"] != "FORBIDDEN" {
		t.Fatalf("customer creating product: %d %v", rec.Code, body)
	}
	rec, _ = do(t, h, verifyReq("POST", "/api/v1/payments", "Bearer valid.jwt.token"))
	if rec.Code != 403 {
		t.Fatalf("internal route must be blocked: %d", rec.Code)
	}
	for _, uri := range []string{"/api/v1/orders/%2e%2e/admin", "/api/v1/ｏrders", "/api/v1/orders/../products"} {
		if rec, _ := do(t, h, verifyReq("GET", uri, "Bearer valid.jwt.token")); rec.Code != 400 {
			t.Errorf("%s: expected 400, got %d", uri, rec.Code)
		}
	}
}

func TestRegister(t *testing.T) {
	s, idp := newServer(token.RoleCustomer)
	h := s.Routes()

	rec, body := do(t, h, jsonReq("POST", "/api/v1/auth/register", `{"email":"Ana@UPTC.edu.co","password":"Cafeteria2026!","fullName":"Ana Pérez"}`))
	if rec.Code != 201 || body["email"] != "ana@uptc.edu.co" || body["role"] != "CUSTOMER" {
		t.Fatalf("register: %d %v", rec.Code, body)
	}
	if len(idp.created) != 1 || idp.created[0].Email != "ana@uptc.edu.co" {
		t.Fatalf("keycloak should receive the canonical e-mail: %+v", idp.created)
	}

	rec, body = do(t, h, jsonReq("POST", "/api/v1/auth/register", `{"email":"ana@uptc.edu.co","password":"Cafeteria2026!","fullName":"Ana Pérez"}`))
	if rec.Code != 409 || body["code"] != "EMAIL_ALREADY_REGISTERED" {
		t.Fatalf("duplicate: %d %v", rec.Code, body)
	}

	_, _ = do(t, h, jsonReq("POST", "/api/v1/auth/register", `{"email":"modern@uptc.edu.co","password":"Cafeteria2026!","fullName":"Mo Dern"}`))
	rec, body = do(t, h, jsonReq("POST", "/api/v1/auth/register", `{"email":"rnodern@uptc.edu.co","password":"Cafeteria2026!","fullName":"Rn Odern"}`))
	if rec.Code != 409 || body["code"] != "IDENTITY_COLLISION" {
		t.Fatalf("look-alike: %d %v", rec.Code, body)
	}

	rec, body = do(t, h, jsonReq("POST", "/api/v1/auth/register", `{"email":"ªdmin@uptc.edu.co","password":"Cafeteria2026!","fullName":"Admin"}`))
	if rec.Code != 400 || body["code"] != "UNICODE_REJECTED" {
		t.Fatalf("NFKC collision: %d %v", rec.Code, body)
	}

	overlong := jsonReq("POST", "/api/v1/auth/register", "{\"email\":\"a\xC0\xAFb@uptc.edu.co\",\"password\":\"x\",\"fullName\":\"x\"}")
	rec, body = do(t, h, overlong)
	if rec.Code != 400 || body["code"] != "UNICODE_REJECTED" {
		t.Fatalf("overlong UTF-8: %d %v", rec.Code, body)
	}

	rec, body = do(t, h, jsonReq("POST", "/api/v1/auth/register", `{"email":"x@uptc.edu.co","password":"Cafeteria2026!","fullName":"X Y","role":"ADMIN"}`))
	if rec.Code != 400 {
		t.Fatalf("unknown field (role escalation attempt) must be rejected: %d %v", rec.Code, body)
	}
}

func TestLoginAndAccountRateLimit(t *testing.T) {
	s, _ := newServer(token.RoleCustomer)
	h := s.Routes()

	rec, body := do(t, h, jsonReq("POST", "/api/v1/auth/login", `{"email":"ANA@uptc.edu.co","password":"Cafeteria2026!"}`))
	if rec.Code != 200 || body["tokenType"] != "Bearer" || body["expiresIn"].(float64) != 3600 {
		t.Fatalf("login: %d %v", rec.Code, body)
	}
	rec, body = do(t, h, jsonReq("POST", "/api/v1/auth/login", `{"email":"ana@uptc.edu.co","password":"wrong-password"}`))
	if rec.Code != 401 || body["code"] != "INVALID_CREDENTIALS" {
		t.Fatalf("wrong password: %d %v", rec.Code, body)
	}
	rec, _ = do(t, h, jsonReq("POST", "/api/v1/auth/login", `{"email":"ana@uptc.edu.co","password":"wrong-password"}`))
	rec, body = do(t, h, jsonReq("POST", "/api/v1/auth/login", `{"email":"ana@uptc.edu.co","password":"wrong-password"}`))
	if rec.Code != 429 || body["code"] != "RATE_LIMITED" || rec.Header().Get("Retry-After") == "" {
		t.Fatalf("account limit: %d %v", rec.Code, body)
	}
}

func TestMeAndProblem(t *testing.T) {
	s, _ := newServer(token.RoleAdmin)
	h := s.Routes()
	r := httptest.NewRequest("GET", "/api/v1/users/me", nil)
	r.Header.Set("Authorization", "Bearer valid.jwt.token")
	rec, body := do(t, h, r)
	if rec.Code != 200 || body["role"] != "ADMIN" {
		t.Fatalf("me: %d %v", rec.Code, body)
	}
	pr := httptest.NewRequest("GET", "/internal/problem/429", nil)
	pr.Header.Set("X-Original-Uri", "/api/v1/auth/login")
	rec, body = do(t, h, pr)
	if rec.Code != 429 || body["code"] != "RATE_LIMITED" || body["path"] != "/api/v1/auth/login" {
		t.Fatalf("problem: %d %v", rec.Code, body)
	}
	rec, body = do(t, h, httptest.NewRequest("GET", "/internal/problem/502", nil))
	if rec.Code != 503 || body["code"] != "UPSTREAM_UNAVAILABLE" {
		t.Fatalf("502 must become 503 so Cloudflare does not mask it: %d %v", rec.Code, body)
	}
}
