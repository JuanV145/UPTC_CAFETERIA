package handlers

import (
	"net/http"
	"strconv"
	"strings"
	"unicode/utf8"

	"github.com/camilin69/proyecto-final-software-ii/auth/internal/httpx"
	"github.com/camilin69/proyecto-final-software-ii/auth/internal/policy"
)

// verify is called by Caddy's forward_auth for every protected route. It receives the original
// method and URI in X-Forwarded-Method / X-Forwarded-Uri. On success it answers 200 with the trusted
// identity headers that Caddy copies to the upstream request; otherwise its 401/403/404 body is
// returned to the client unchanged.
func (s *Server) verify(w http.ResponseWriter, r *http.Request) {
	method := r.Header.Get("X-Forwarded-Method")
	path, _, _ := strings.Cut(r.Header.Get("X-Forwarded-Uri"), "?")
	if method == "" || !strings.HasPrefix(path, "/api/v1/") {
		httpx.WriteProblem(w, r, http.StatusBadRequest, "VALIDATION_ERROR", "Missing forwarded request information.")
		return
	}
	// Canonicalization: the policy compares literal segments, so encoded or non-ASCII paths
	// (e.g. %2e%2e, %2F, overlong %C0%AF, full-width letters) are refused instead of being decoded differently
	// by the gateway and by the upstream service.
	if strings.ContainsAny(path, "%\\") || !utf8.ValidString(path) || hasNonASCII(path) ||
		strings.Contains(path, "/../") || strings.Contains(path, "/./") {
		httpx.WriteProblem(w, r, http.StatusBadRequest, "UNICODE_REJECTED", "Encoded or non-ASCII path segments are not accepted.")
		return
	}
	id, ok := s.authenticate(w, r)
	if !ok {
		return
	}
	switch s.Policy.Authorize(method, path, id.Roles) {
	case policy.NoRoute:
		httpx.WriteProblem(w, r, http.StatusNotFound, "ROUTE_NOT_FOUND", "The requested route is not published by the API Gateway.")
		return
	case policy.Deny:
		httpx.WriteProblem(w, r, http.StatusForbidden, "FORBIDDEN", "Your role is not allowed to perform this operation.")
		return
	}
	w.Header().Set("X-User-ID", id.Subject)
	w.Header().Set("X-User-Role", id.PrimaryRole)
	w.Header().Set("X-User-Client", id.ClientID)
	w.WriteHeader(http.StatusOK)
}

func hasNonASCII(s string) bool {
	for i := 0; i < len(s); i++ {
		if s[i] >= utf8.RuneSelf {
			return true
		}
	}
	return false
}

// problem renders Caddy's own errors (rate limit, upstream down, timeouts) in the common format.
func (s *Server) problem(w http.ResponseWriter, r *http.Request) {
	status, err := strconv.Atoi(r.PathValue("status"))
	if err != nil || status < 400 || status > 599 {
		status = http.StatusInternalServerError
	}
	code, message := "INTERNAL_ERROR", "Unexpected gateway error."
	switch status {
	case http.StatusBadRequest:
		code, message = "VALIDATION_ERROR", "The request could not be processed by the gateway."
	case http.StatusForbidden:
		code, message = "FORBIDDEN", "Access to this resource is not allowed."
	case http.StatusNotFound:
		code, message = "ROUTE_NOT_FOUND", "The requested route is not published by the API Gateway."
	case http.StatusMethodNotAllowed:
		code, message = "METHOD_NOT_ALLOWED", "The method is not allowed for this route."
	case http.StatusRequestEntityTooLarge:
		code, message = "PAYLOAD_TOO_LARGE", "Request body is too large."
	case http.StatusTooManyRequests:
		code, message = "RATE_LIMITED", "Too many requests. Try again later."
		w.Header().Set("Retry-After", "60")
	// Cloudflare replaces origin 502/504 bodies with its own HTML page, so upstream failures are
	// reported as 503 (passed through untouched) and told apart by the code.
	case http.StatusBadGateway:
		status = http.StatusServiceUnavailable
		code, message = "UPSTREAM_UNAVAILABLE", "The destination service is not reachable."
	case http.StatusServiceUnavailable:
		code, message = "SERVICE_UNAVAILABLE", "The destination service is temporarily unavailable."
	case http.StatusGatewayTimeout:
		status = http.StatusServiceUnavailable
		code, message = "UPSTREAM_TIMEOUT", "The destination service did not answer in time."
	}
	if status == http.StatusServiceUnavailable {
		w.Header().Set("Retry-After", "10")
	}
	httpx.WriteProblem(w, r, status, code, message)
}
