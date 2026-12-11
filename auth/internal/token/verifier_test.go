package token

import (
	"context"
	"crypto/rand"
	"crypto/rsa"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"math/big"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/golang-jwt/jwt/v5"
)

const (
	testIssuer   = "https://cafe-login.example.com/realms/cafeteria"
	testAudience = "cafeteria-api"
)

type fixture struct {
	key      *rsa.PrivateKey
	verifier *Verifier
}

func newFixture(t *testing.T) *fixture {
	t.Helper()
	key, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		t.Fatal(err)
	}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_ = json.NewEncoder(w).Encode(map[string]any{"keys": []map[string]string{{
			"kid": "k1", "kty": "RSA", "alg": "RS256", "use": "sig",
			"n": base64.RawURLEncoding.EncodeToString(key.N.Bytes()),
			"e": base64.RawURLEncoding.EncodeToString(big.NewInt(int64(key.E)).Bytes()),
		}}})
	}))
	t.Cleanup(srv.Close)
	log := slog.New(slog.NewTextHandler(io.Discard, nil))
	v := NewVerifier(srv.URL, testIssuer, testAudience, []string{"cafeteria-gateway", "svc-orders"}, srv.Client(), log)
	if err := v.Refresh(context.Background()); err != nil {
		t.Fatal(err)
	}
	return &fixture{key: key, verifier: v}
}

func (f *fixture) sign(t *testing.T, mutate func(jwt.MapClaims), method jwt.SigningMethod) string {
	t.Helper()
	now := time.Now()
	c := jwt.MapClaims{
		"iss": testIssuer, "aud": []string{testAudience, "account"}, "sub": "3fa85f64-5717-4562-b3fc-2c963f66afa6",
		"typ": "Bearer", "azp": "cafeteria-gateway", "email": "ana@uptc.edu.co", "name": "Ana Pérez",
		"roles": []string{"offline_access", "CUSTOMER"}, "iat": now.Unix(), "exp": now.Add(time.Hour).Unix(),
	}
	if mutate != nil {
		mutate(c)
	}
	tok := jwt.NewWithClaims(method, c)
	tok.Header["kid"] = "k1"
	var signed string
	var err error
	if method == jwt.SigningMethodHS256 {
		signed, err = tok.SignedString([]byte("not-the-rsa-key"))
	} else {
		signed, err = tok.SignedString(f.key)
	}
	if err != nil {
		t.Fatal(err)
	}
	return signed
}

func TestVerifyAcceptsValidToken(t *testing.T) {
	f := newFixture(t)
	id, err := f.verifier.Verify(context.Background(), f.sign(t, nil, jwt.SigningMethodRS256))
	if err != nil {
		t.Fatal(err)
	}
	if id.PrimaryRole != RoleCustomer || id.Email != "ana@uptc.edu.co" || len(id.Roles) != 1 {
		t.Fatalf("unexpected identity: %+v", id)
	}
}

func TestVerifyPrimaryRolePriority(t *testing.T) {
	f := newFixture(t)
	raw := f.sign(t, func(c jwt.MapClaims) { c["roles"] = []string{"CUSTOMER", "ADMIN"} }, jwt.SigningMethodRS256)
	id, err := f.verifier.Verify(context.Background(), raw)
	if err != nil || id.PrimaryRole != RoleAdmin {
		t.Fatalf("expected ADMIN, got %+v %v", id, err)
	}
}

func TestVerifyRejectsUntrustedTokens(t *testing.T) {
	f := newFixture(t)
	cases := map[string]string{
		"expired":         f.sign(t, func(c jwt.MapClaims) { c["exp"] = time.Now().Add(-time.Hour).Unix() }, jwt.SigningMethodRS256),
		"wrong issuer":    f.sign(t, func(c jwt.MapClaims) { c["iss"] = "https://evil.example.com/realms/cafeteria" }, jwt.SigningMethodRS256),
		"wrong audience":  f.sign(t, func(c jwt.MapClaims) { c["aud"] = "account" }, jwt.SigningMethodRS256),
		"unknown client":  f.sign(t, func(c jwt.MapClaims) { c["azp"] = "rogue-client" }, jwt.SigningMethodRS256),
		"id token":        f.sign(t, func(c jwt.MapClaims) { c["typ"] = "ID" }, jwt.SigningMethodRS256),
		"no app role":     f.sign(t, func(c jwt.MapClaims) { c["roles"] = []string{"offline_access"} }, jwt.SigningMethodRS256),
		"HS256 confusion": f.sign(t, nil, jwt.SigningMethodHS256),
		"garbage":         "not.a.jwt",
	}
	for name, raw := range cases {
		if _, err := f.verifier.Verify(context.Background(), raw); !errors.Is(err, ErrInvalid) {
			t.Errorf("%s: expected ErrInvalid, got %v", name, err)
		}
	}
}

func TestVerifyWithoutKeysReportsUnavailable(t *testing.T) {
	f := newFixture(t)
	raw := f.sign(t, nil, jwt.SigningMethodRS256)
	empty := NewVerifier("http://127.0.0.1:1/certs", testIssuer, testAudience, []string{"cafeteria-gateway"}, http.DefaultClient,
		slog.New(slog.NewTextHandler(io.Discard, nil)))
	if _, err := empty.Verify(context.Background(), raw); !errors.Is(err, ErrKeysUnavailable) {
		t.Fatalf("expected ErrKeysUnavailable, got %v", err)
	}
}

func TestPublicKeysArePEM(t *testing.T) {
	f := newFixture(t)
	keys := f.verifier.PublicKeys()
	if len(keys) != 1 || keys[0].KeyID != "k1" || len(keys[0].PEM) < 100 {
		t.Fatalf("unexpected keys: %+v", keys)
	}
}
