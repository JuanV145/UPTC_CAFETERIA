package policy

import "testing"

func TestDefaultTable(t *testing.T) {
	table := Default()
	cases := []struct {
		method, path string
		roles        []string
		want         Decision
	}{
		{"GET", "/api/v1/products", []string{"CUSTOMER"}, Allow},
		{"GET", "/api/v1/products/", []string{"CUSTOMER"}, Allow},
		{"HEAD", "/api/v1/products", []string{"CUSTOMER"}, Allow},
		{"POST", "/api/v1/products", []string{"CUSTOMER"}, Deny}, // negative case 2 (Ana creates a product → 403)
		{"POST", "/api/v1/products", []string{"ADMIN", "CUSTOMER"}, Allow},
		{"PATCH", "/api/v1/products/7c9e6679-7425-40de-944b-e07fc1f90ae7/availability", []string{"CAFETERIA"}, Allow},
		{"PATCH", "/api/v1/orders/42/status", []string{"CAFETERIA"}, Allow},
		{"PATCH", "/api/v1/orders/42/status", []string{"CUSTOMER"}, Deny},
		{"POST", "/api/v1/orders/42/pay", []string{"CUSTOMER"}, Allow},
		{"POST", "/api/v1/payments", []string{"CUSTOMER"}, Deny}, // internal route blocked from outside
		{"POST", "/api/v1/payments", []string{"ADMIN"}, Deny},
		{"POST", "/api/v1/payments", []string{"SERVICE"}, Allow},
		{"POST", "/api/v1/notifications", []string{"CUSTOMER"}, Deny},
		{"GET", "/api/v1/notifications", []string{"CUSTOMER"}, Allow},
		{"DELETE", "/api/v1/orders/42", []string{"ADMIN"}, Deny},
		{"GET", "/api/v1/admin/events", []string{"ADMIN"}, Allow},
		{"GET", "/api/v1/admin/events", []string{"CAFETERIA"}, Deny},
		{"GET", "/api/v1/admin/admin-events", []string{"CUSTOMER"}, Deny},
		{"GET", "/api/v1/secret-admin", []string{"ADMIN"}, NoRoute},
		{"GET", "/api/v1/orders//pay", []string{"CUSTOMER"}, NoRoute},
		{"GET", "/api/v1/products/1/2/3", []string{"ADMIN"}, NoRoute},
	}
	for _, c := range cases {
		if got := table.Authorize(c.method, c.path, c.roles); got != c.want {
			t.Errorf("%s %s %v: got %d want %d", c.method, c.path, c.roles, got, c.want)
		}
	}
}
