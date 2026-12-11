package handlers

import (
	"errors"
	"math"
	"net/http"
	"strconv"
	"time"

	"github.com/camilin69/proyecto-final-software-ii/auth/internal/httpx"
	"github.com/camilin69/proyecto-final-software-ii/auth/internal/keycloak"
	"github.com/camilin69/proyecto-final-software-ii/auth/internal/ratelimit"
	"github.com/camilin69/proyecto-final-software-ii/auth/internal/store"
	"github.com/camilin69/proyecto-final-software-ii/auth/internal/token"
	"github.com/camilin69/proyecto-final-software-ii/auth/internal/unicodeguard"
)

type registerRequest struct {
	Email    string `json:"email"`
	Password string `json:"password"`
	FullName string `json:"fullName"`
}

type credentialsRequest struct {
	Email    string `json:"email"`
	Password string `json:"password"`
}

type refreshRequest struct {
	RefreshToken string `json:"refreshToken"`
}

type tokenResponse struct {
	AccessToken      string `json:"accessToken"`
	TokenType        string `json:"tokenType"`
	ExpiresIn        int    `json:"expiresIn"`
	RefreshToken     string `json:"refreshToken"`
	RefreshExpiresIn int    `json:"refreshExpiresIn"`
}

func toTokenResponse(t *keycloak.TokenSet) tokenResponse {
	return tokenResponse{AccessToken: t.AccessToken, TokenType: "Bearer", ExpiresIn: t.ExpiresIn,
		RefreshToken: t.RefreshToken, RefreshExpiresIn: t.RefreshExpiresIn}
}

func (s *Server) limited(w http.ResponseWriter, r *http.Request, l *ratelimit.Limiter, key string) bool {
	if l == nil {
		return false
	}
	ok, wait := l.Allow(key)
	if ok {
		return false
	}
	w.Header().Set("Retry-After", strconv.Itoa(int(math.Ceil(wait.Seconds()))))
	httpx.WriteProblem(w, r, http.StatusTooManyRequests, "RATE_LIMITED", "Too many attempts. Try again later.")
	return true
}

func writeDecodeError(w http.ResponseWriter, r *http.Request, e *httpx.RequestError) {
	httpx.WriteProblem(w, r, e.Status, e.Code, e.Message, e.Details...)
}

func writeViolations(w http.ResponseWriter, r *http.Request, violations []*unicodeguard.Violation) {
	code, message := "VALIDATION_ERROR", "The request contains invalid fields."
	details := make([]httpx.Detail, 0, len(violations))
	for _, v := range violations {
		if v.Unicode {
			code, message = "UNICODE_REJECTED", "The request contains Unicode characters that are not allowed."
		}
		details = append(details, httpx.Detail{Field: v.Field, Issue: v.Issue})
	}
	httpx.WriteProblem(w, r, http.StatusBadRequest, code, message, details...)
}

func (s *Server) idpUnavailable(w http.ResponseWriter, r *http.Request, err error) {
	s.Log.Error("identity provider error", "error", err, "correlationId", httpx.CorrelationID(r.Context()))
	w.Header().Set("Retry-After", "30")
	httpx.WriteProblem(w, r, http.StatusServiceUnavailable, "IDP_UNAVAILABLE", "The identity provider is temporarily unavailable.")
}

// register implements POST /api/v1/auth/register (HU01). The new user gets the CUSTOMER role.
// It runs a small saga: reserve the guard row (unique e-mail + skeleton) → create the Keycloak user →
// commit; if Keycloak fails the reservation is rolled back, if the commit fails the user is deleted.
func (s *Server) register(w http.ResponseWriter, r *http.Request) {
	if s.limited(w, r, s.Limits.RegisterByIP, "ip:"+httpx.ClientIP(r)) {
		s.audit(r, store.AuditEvent{Event: "REGISTER", Outcome: "RATE_LIMITED"})
		return
	}
	var req registerRequest
	if e := httpx.DecodeJSON(r, &req, maxBodyBytes); e != nil {
		writeDecodeError(w, r, e)
		return
	}

	var violations []*unicodeguard.Violation
	email, v := unicodeguard.CanonicalEmail(req.Email, s.AllowedEmailDomains)
	if v != nil {
		violations = append(violations, v)
	}
	name, v := unicodeguard.DisplayName(req.FullName)
	if v != nil {
		violations = append(violations, v)
	}
	if v := unicodeguard.Password(req.Password); v != nil {
		violations = append(violations, v)
	}
	if len(violations) > 0 {
		s.audit(r, store.AuditEvent{Event: "REGISTER", Outcome: "REJECTED", Email: email, Reason: violations[0].Issue})
		writeViolations(w, r, violations)
		return
	}

	ctx := r.Context()
	reservation, err := s.Store.Reserve(ctx, email, unicodeguard.EmailSkeleton(email), unicodeguard.EmailSkeleton(name))
	switch {
	case errors.Is(err, store.ErrEmailTaken):
		s.audit(r, store.AuditEvent{Event: "REGISTER", Outcome: "REJECTED", Email: email, Reason: "email taken"})
		httpx.WriteProblem(w, r, http.StatusConflict, "EMAIL_ALREADY_REGISTERED", "An account with this e-mail already exists.")
		return
	case errors.Is(err, store.ErrSkeletonTaken):
		s.audit(r, store.AuditEvent{Event: "REGISTER", Outcome: "REJECTED", Email: email, Reason: "confusable identity"})
		httpx.WriteProblem(w, r, http.StatusConflict, "IDENTITY_COLLISION",
			"An account with a visually identical e-mail already exists.", httpx.Detail{Field: "email", Issue: "confusable with an existing account"})
		return
	case err != nil:
		s.Log.Error("reserve identity failed", "error", err, "correlationId", httpx.CorrelationID(ctx))
		httpx.WriteProblem(w, r, http.StatusServiceUnavailable, "SERVICE_NOT_READY", "Registration is temporarily unavailable.")
		return
	}

	userID, err := s.IdP.CreateUser(ctx, keycloak.NewUser{Email: email, FullName: name, Password: req.Password})
	if err != nil {
		reservation.Rollback(ctx)
		var policyErr *keycloak.PolicyError
		switch {
		case errors.Is(err, keycloak.ErrConflict):
			httpx.WriteProblem(w, r, http.StatusConflict, "EMAIL_ALREADY_REGISTERED", "An account with this e-mail already exists.")
		case errors.As(err, &policyErr):
			httpx.WriteProblem(w, r, http.StatusBadRequest, "VALIDATION_ERROR", "The identity provider rejected the data.",
				httpx.Detail{Field: "password", Issue: policyErr.Message})
		default:
			s.idpUnavailable(w, r, err)
		}
		s.audit(r, store.AuditEvent{Event: "REGISTER", Outcome: "FAILURE", Email: email, Reason: err.Error()})
		return
	}
	if err := reservation.Commit(ctx, userID); err != nil {
		if delErr := s.IdP.DeleteUser(ctx, userID); delErr != nil {
			s.Log.Error("compensation failed: orphan keycloak user", "userId", userID, "error", delErr)
		}
		s.Log.Error("commit identity failed", "error", err, "correlationId", httpx.CorrelationID(ctx))
		httpx.WriteProblem(w, r, http.StatusServiceUnavailable, "SERVICE_NOT_READY", "Registration is temporarily unavailable.")
		return
	}

	s.audit(r, store.AuditEvent{Event: "REGISTER", Outcome: "SUCCESS", Email: email, KeycloakUserID: userID})
	w.Header().Set("Location", "/api/v1/users/me")
	httpx.WriteJSON(w, http.StatusCreated, map[string]any{
		"id": userID, "email": email, "fullName": name, "role": token.RoleCustomer,
		"createdAt": time.Now().UTC().Format(time.RFC3339),
	})
}

// login implements POST /api/v1/auth/login: returns a 60-minute RS256 access token.
func (s *Server) login(w http.ResponseWriter, r *http.Request) {
	if s.limited(w, r, s.Limits.LoginByIP, "ip:"+httpx.ClientIP(r)) {
		s.audit(r, store.AuditEvent{Event: "LOGIN", Outcome: "RATE_LIMITED"})
		return
	}
	var req credentialsRequest
	if e := httpx.DecodeJSON(r, &req, maxBodyBytes); e != nil {
		writeDecodeError(w, r, e)
		return
	}
	email, v := unicodeguard.CanonicalEmail(req.Email, nil)
	if v != nil {
		writeViolations(w, r, []*unicodeguard.Violation{v})
		return
	}
	// Per-account limit keyed by the canonical e-mail: look-alike spellings cannot reset the counter.
	if s.limited(w, r, s.Limits.LoginByAccount, "acct:"+email) {
		s.audit(r, store.AuditEvent{Event: "LOGIN", Outcome: "RATE_LIMITED", Email: email})
		return
	}
	if req.Password == "" || unicodeguard.Password(req.Password) != nil {
		s.audit(r, store.AuditEvent{Event: "LOGIN", Outcome: "FAILURE", Email: email, Reason: "malformed password"})
		httpx.WriteProblem(w, r, http.StatusUnauthorized, "INVALID_CREDENTIALS", "E-mail or password is incorrect.")
		return
	}
	tok, err := s.IdP.PasswordGrant(r.Context(), email, req.Password)
	switch {
	case errors.Is(err, keycloak.ErrInvalidCredentials):
		s.audit(r, store.AuditEvent{Event: "LOGIN", Outcome: "FAILURE", Email: email, Reason: "invalid credentials"})
		httpx.WriteProblem(w, r, http.StatusUnauthorized, "INVALID_CREDENTIALS", "E-mail or password is incorrect.")
		return
	case err != nil:
		s.idpUnavailable(w, r, err)
		return
	}
	s.audit(r, store.AuditEvent{Event: "LOGIN", Outcome: "SUCCESS", Email: email})
	httpx.WriteJSON(w, http.StatusOK, toTokenResponse(tok))
}

// refresh implements POST /api/v1/auth/refresh.
func (s *Server) refresh(w http.ResponseWriter, r *http.Request) {
	if s.limited(w, r, s.Limits.LoginByIP, "ip:"+httpx.ClientIP(r)) {
		return
	}
	var req refreshRequest
	if e := httpx.DecodeJSON(r, &req, maxBodyBytes); e != nil {
		writeDecodeError(w, r, e)
		return
	}
	if req.RefreshToken == "" {
		writeViolations(w, r, []*unicodeguard.Violation{{Field: "refreshToken", Issue: "is required"}})
		return
	}
	tok, err := s.IdP.Refresh(r.Context(), req.RefreshToken)
	switch {
	case errors.Is(err, keycloak.ErrInvalidGrant):
		httpx.WriteProblem(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "The refresh token is invalid or expired.")
		return
	case err != nil:
		s.idpUnavailable(w, r, err)
		return
	}
	s.audit(r, store.AuditEvent{Event: "REFRESH", Outcome: "SUCCESS"})
	httpx.WriteJSON(w, http.StatusOK, toTokenResponse(tok))
}

// logout implements POST /api/v1/auth/logout: ends the SSO session in Keycloak.
func (s *Server) logout(w http.ResponseWriter, r *http.Request) {
	var req refreshRequest
	if e := httpx.DecodeJSON(r, &req, maxBodyBytes); e != nil {
		writeDecodeError(w, r, e)
		return
	}
	if req.RefreshToken == "" {
		writeViolations(w, r, []*unicodeguard.Violation{{Field: "refreshToken", Issue: "is required"}})
		return
	}
	if err := s.IdP.Logout(r.Context(), req.RefreshToken); err != nil && !errors.Is(err, keycloak.ErrInvalidGrant) {
		s.idpUnavailable(w, r, err)
		return
	}
	s.audit(r, store.AuditEvent{Event: "LOGOUT", Outcome: "SUCCESS"})
	w.WriteHeader(http.StatusNoContent)
}

// publicKey implements GET /api/v1/auth/public-key: the RS256 keys that sign every token.
func (s *Server) publicKey(w http.ResponseWriter, r *http.Request) {
	keys := s.Verifier.PublicKeys()
	if len(keys) == 0 {
		httpx.WriteProblem(w, r, http.StatusServiceUnavailable, "SERVICE_NOT_READY", "Signing keys are not loaded yet.")
		return
	}
	w.Header().Set("Cache-Control", "public, max-age=300")
	httpx.WriteJSON(w, http.StatusOK, map[string]any{
		"issuer":    s.Issuer,
		"algorithm": "RS256",
		"jwksUri":   s.Issuer + "/protocol/openid-connect/certs",
		"keys":      keys,
	})
}

// me implements GET /api/v1/users/me from the verified token (no Keycloak round-trip).
func (s *Server) me(w http.ResponseWriter, r *http.Request) {
	id, ok := s.authenticate(w, r)
	if !ok {
		return
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]any{
		"id": id.Subject, "email": id.Email, "fullName": id.Name, "role": id.PrimaryRole, "roles": id.Roles,
	})
}

func (s *Server) authenticate(w http.ResponseWriter, r *http.Request) (*token.Identity, bool) {
	raw, ok := bearer(r)
	if !ok {
		httpx.WriteProblem(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "A valid bearer token is required.")
		return nil, false
	}
	id, err := s.Verifier.Verify(r.Context(), raw)
	if errors.Is(err, token.ErrKeysUnavailable) {
		s.idpUnavailable(w, r, err)
		return nil, false
	}
	if err != nil {
		w.Header().Set("WWW-Authenticate", `Bearer error="invalid_token"`)
		httpx.WriteProblem(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "A valid bearer token is required.")
		return nil, false
	}
	return id, true
}
