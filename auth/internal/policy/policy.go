// Package policy holds the gateway authorization table: which roles may call each protected route.
// It is a coarse first barrier (deny by default); every business service still enforces its own rules,
// such as resource ownership.
package policy

import (
	"strings"

	"github.com/camilin69/proyecto-final-software-ii/auth/internal/token"
)

// Decision is the outcome of an authorization check.
type Decision int

const (
	// Allow lets the request through.
	Allow Decision = iota
	// Deny means the route exists but the caller's roles are not allowed (403).
	Deny
	// NoRoute means the method and path are not published through the gateway (404).
	NoRoute
)

// Rule grants a method on a path pattern to a set of roles. Patterns use {name} for one segment.
type Rule struct {
	Method  string
	Pattern string
	Roles   []string
}

// Table is an ordered list of rules.
type Table []Rule

var (
	anyUser   = []string{token.RoleCustomer, token.RoleCafeteria, token.RoleAdmin}
	customer  = []string{token.RoleCustomer}
	admin     = []string{token.RoleAdmin}
	staff     = []string{token.RoleCafeteria, token.RoleAdmin}
	service   = []string{token.RoleService}
	ownerOrAd = []string{token.RoleCustomer, token.RoleAdmin}
)

// Default is the route table agreed with teams A, B and C (English convention).
// POST /payments and POST /notifications are internal: only service accounts (role SERVICE) may call them.
func Default() Table {
	return Table{
		{"GET", "/api/v1/users/me", append(anyUser, token.RoleService)},
		{"GET", "/api/v1/admin/events", admin},
		{"GET", "/api/v1/admin/admin-events", admin},

		{"GET", "/api/v1/products", anyUser},
		{"GET", "/api/v1/products/{id}", append(anyUser, token.RoleService)},
		{"POST", "/api/v1/products", admin},
		{"PUT", "/api/v1/products/{id}", admin},
		{"DELETE", "/api/v1/products/{id}", admin},
		{"PATCH", "/api/v1/products/{id}/availability", staff},

		{"POST", "/api/v1/orders", customer},
		{"GET", "/api/v1/orders", anyUser},
		{"GET", "/api/v1/orders/{id}", anyUser},
		{"POST", "/api/v1/orders/{id}/pay", customer},
		{"PATCH", "/api/v1/orders/{id}/status", staff},
		{"POST", "/api/v1/orders/{id}/cancel", customer},

		{"POST", "/api/v1/payments", service},
		{"GET", "/api/v1/payments/{id}", ownerOrAd},
		{"GET", "/api/v1/wallets/me", customer},
		{"POST", "/api/v1/wallets/{userId}/top-ups", admin},

		{"POST", "/api/v1/notifications", service},
		{"GET", "/api/v1/notifications", customer},
		{"PATCH", "/api/v1/notifications/{id}/read", customer},
	}
}

// Authorize checks method + path against the table. HEAD is treated as GET.
func (t Table) Authorize(method, path string, roles []string) Decision {
	if method == "HEAD" {
		method = "GET"
	}
	segments := split(path)
	routeExists := false
	for _, rule := range t {
		if !match(split(rule.Pattern), segments) {
			continue
		}
		routeExists = true
		if rule.Method != method {
			continue
		}
		for _, allowed := range rule.Roles {
			for _, role := range roles {
				if role == allowed {
					return Allow
				}
			}
		}
		return Deny
	}
	if routeExists {
		return Deny // path exists but this method is not published (e.g. DELETE /orders/{id})
	}
	return NoRoute
}

func split(path string) []string {
	path = strings.TrimSuffix(path, "/")
	return strings.Split(strings.TrimPrefix(path, "/"), "/")
}

func match(pattern, segments []string) bool {
	if len(pattern) != len(segments) {
		return false
	}
	for i, p := range pattern {
		if segments[i] == "" {
			return false
		}
		if strings.HasPrefix(p, "{") && strings.HasSuffix(p, "}") {
			continue
		}
		if p != segments[i] {
			return false
		}
	}
	return true
}
