package handlers

import (
	"context"
	"errors"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"time"

	"github.com/camilin69/proyecto-final-software-ii/auth/internal/httpx"
	"github.com/camilin69/proyecto-final-software-ii/auth/internal/keycloak"
	"github.com/camilin69/proyecto-final-software-ii/auth/internal/token"
)

// EventSource is the part of Keycloak that exposes events.
type EventSource interface {
	Events(ctx context.Context, query url.Values) ([]keycloak.UserEvent, error)
	AdminEvents(ctx context.Context, query url.Values) ([]keycloak.AdminEvent, error)
}

var (
	eventTypePattern = regexp.MustCompile(`^[A-Z][A-Z0-9_]{1,63}$`)
	clientIDPattern  = regexp.MustCompile(`^[a-z0-9][a-z0-9-]{0,63}$`)
	uuidPattern      = regexp.MustCompile(`^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`)
	resourcePattern  = regexp.MustCompile(`^[A-Z][A-Z_]{1,63}$`)
)

const defaultEventPage, maxEventPage = 50, 500

// pageQuery validates first/max/from/to, shared by both endpoints. Keycloak expects dates as yyyy-MM-dd.
func pageQuery(q url.Values, out url.Values) []httpx.Detail {
	var bad []httpx.Detail
	first, max := 0, defaultEventPage
	if v := q.Get("first"); v != "" {
		n, err := strconv.Atoi(v)
		if err != nil || n < 0 || n > 100_000 {
			bad = append(bad, httpx.Detail{Field: "first", Issue: "must be an integer between 0 and 100000"})
		}
		first = n
	}
	if v := q.Get("max"); v != "" {
		n, err := strconv.Atoi(v)
		if err != nil || n < 1 || n > maxEventPage {
			bad = append(bad, httpx.Detail{Field: "max", Issue: "must be an integer between 1 and 500"})
		}
		max = n
	}
	for param, kc := range map[string]string{"from": "dateFrom", "to": "dateTo"} {
		if v := q.Get(param); v != "" {
			if _, err := time.Parse("2006-01-02", v); err != nil {
				bad = append(bad, httpx.Detail{Field: param, Issue: "must be a date in yyyy-MM-dd format"})
				continue
			}
			out.Set(kc, v)
		}
	}
	out.Set("first", strconv.Itoa(first))
	out.Set("max", strconv.Itoa(max))
	return bad
}

func (s *Server) requireAdmin(w http.ResponseWriter, r *http.Request) bool {
	id, ok := s.authenticate(w, r)
	if !ok {
		return false
	}
	for _, role := range id.Roles {
		if role == token.RoleAdmin {
			return true
		}
	}
	httpx.WriteProblem(w, r, http.StatusForbidden, "FORBIDDEN", "Only administrators can read audit events.")
	return false
}

func (s *Server) eventsUnavailable(w http.ResponseWriter, r *http.Request, err error) {
	if errors.Is(err, keycloak.ErrUnavailable) {
		s.idpUnavailable(w, r, err)
		return
	}
	s.Log.Error("events query failed", "error", err, "correlationId", httpx.CorrelationID(r.Context()))
	httpx.WriteProblem(w, r, http.StatusInternalServerError, "INTERNAL_ERROR", "Events could not be read.")
}

// listEvents implements GET /api/v1/admin/events (ADMIN): Keycloak user events such as LOGIN,
// LOGIN_ERROR, REGISTER, LOGOUT, CODE_TO_TOKEN_ERROR or REFRESH_TOKEN_ERROR, newest first.
//
// Filters: type (repeatable), client, user (UUID), ip, from, to (yyyy-MM-dd), first, max (1-500).
func (s *Server) listEvents(w http.ResponseWriter, r *http.Request) {
	if !s.requireAdmin(w, r) {
		return
	}
	q := r.URL.Query()
	kc := url.Values{}
	bad := pageQuery(q, kc)
	for _, t := range q["type"] {
		if !eventTypePattern.MatchString(t) {
			bad = append(bad, httpx.Detail{Field: "type", Issue: "must be a Keycloak event type such as LOGIN_ERROR"})
			continue
		}
		kc.Add("type", t)
	}
	if v := q.Get("client"); v != "" {
		if !clientIDPattern.MatchString(v) {
			bad = append(bad, httpx.Detail{Field: "client", Issue: "must be a client id such as group-a-bff"})
		}
		kc.Set("client", v)
	}
	if v := q.Get("user"); v != "" {
		if !uuidPattern.MatchString(v) {
			bad = append(bad, httpx.Detail{Field: "user", Issue: "must be a user id (UUID)"})
		}
		kc.Set("user", v)
	}
	if v := q.Get("ip"); v != "" {
		if !ipPattern.MatchString(v) {
			bad = append(bad, httpx.Detail{Field: "ip", Issue: "must be an IPv4 or IPv6 address"})
		}
		kc.Set("ipAddress", v)
	}
	if len(bad) > 0 {
		httpx.WriteProblem(w, r, http.StatusBadRequest, "VALIDATION_ERROR", "Invalid event filters.", bad...)
		return
	}
	events, err := s.Events.Events(r.Context(), kc)
	if err != nil {
		s.eventsUnavailable(w, r, err)
		return
	}
	if events == nil {
		events = []keycloak.UserEvent{}
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]any{
		"items": events, "first": kc.Get("first"), "max": kc.Get("max"), "count": len(events),
	})
}

// listAdminEvents implements GET /api/v1/admin/admin-events (ADMIN): who created users, granted roles
// or changed clients. Filters: operation (CREATE|UPDATE|DELETE|ACTION), resource (USER, CLIENT,
// REALM_ROLE_MAPPING...), from, to, first, max.
func (s *Server) listAdminEvents(w http.ResponseWriter, r *http.Request) {
	if !s.requireAdmin(w, r) {
		return
	}
	q := r.URL.Query()
	kc := url.Values{}
	bad := pageQuery(q, kc)
	for _, op := range q["operation"] {
		switch op {
		case "CREATE", "UPDATE", "DELETE", "ACTION":
			kc.Add("operationTypes", op)
		default:
			bad = append(bad, httpx.Detail{Field: "operation", Issue: "must be CREATE, UPDATE, DELETE or ACTION"})
		}
	}
	for _, res := range q["resource"] {
		if !resourcePattern.MatchString(res) {
			bad = append(bad, httpx.Detail{Field: "resource", Issue: "must be a Keycloak resource type such as USER"})
			continue
		}
		kc.Add("resourceTypes", res)
	}
	if len(bad) > 0 {
		httpx.WriteProblem(w, r, http.StatusBadRequest, "VALIDATION_ERROR", "Invalid event filters.", bad...)
		return
	}
	events, err := s.Events.AdminEvents(r.Context(), kc)
	if err != nil {
		s.eventsUnavailable(w, r, err)
		return
	}
	if events == nil {
		events = []keycloak.AdminEvent{}
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]any{
		"items": events, "first": kc.Get("first"), "max": kc.Get("max"), "count": len(events),
	})
}

var ipPattern = regexp.MustCompile(`^(?:[0-9]{1,3}\.){3}[0-9]{1,3}$|^[0-9a-fA-F:]{2,39}$`)
