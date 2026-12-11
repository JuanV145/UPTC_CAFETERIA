// Package config loads the service configuration from environment variables.
package config

import (
	"errors"
	"fmt"
	"os"
	"strconv"
	"strings"
	"time"
)

// Config holds every setting the auth service needs. All values come from the environment.
type Config struct {
	Port        string
	DatabaseURL string

	// KeycloakURL is the internal base URL (container network), e.g. http://keycloak:8080.
	KeycloakURL string
	Realm       string
	// Issuer is the public issuer that Keycloak writes in the "iss" claim.
	Issuer   string
	Audience string
	// AllowedClients is the allow-list of OAuth clients ("azp" claim) whose tokens the gateway accepts.
	AllowedClients []string

	GatewayClientID     string
	GatewayClientSecret string
	AdminClientID       string
	AdminClientSecret   string

	// AllowedEmailDomains restricts self-registration to these ASCII domains. Empty means any domain.
	AllowedEmailDomains []string

	LoginPerMinute    int
	RegisterPerMinute int
	HTTPTimeout       time.Duration
}

// Load reads the configuration and validates that every mandatory variable is present.
func Load() (Config, error) {
	cfg := Config{
		Port:                env("PORT", "8090"),
		DatabaseURL:         os.Getenv("DATABASE_URL"),
		KeycloakURL:         strings.TrimRight(env("KEYCLOAK_URL", "http://keycloak:8080"), "/"),
		Realm:               env("KEYCLOAK_REALM", "cafeteria"),
		Issuer:              strings.TrimRight(os.Getenv("TOKEN_ISSUER"), "/"),
		Audience:            env("TOKEN_AUDIENCE", "cafeteria-api"),
		AllowedClients:      list(os.Getenv("ALLOWED_CLIENTS")),
		GatewayClientID:     env("KC_GATEWAY_CLIENT_ID", "cafeteria-gateway"),
		GatewayClientSecret: os.Getenv("KC_GATEWAY_CLIENT_SECRET"),
		AdminClientID:       env("KC_AUTH_ADMIN_CLIENT_ID", "auth-admin"),
		AdminClientSecret:   os.Getenv("KC_AUTH_ADMIN_CLIENT_SECRET"),
		AllowedEmailDomains: list(strings.ToLower(os.Getenv("ALLOWED_EMAIL_DOMAINS"))),
	}

	var err error
	if cfg.LoginPerMinute, err = intEnv("LOGIN_RATE_PER_MINUTE", 5); err != nil {
		return cfg, err
	}
	if cfg.RegisterPerMinute, err = intEnv("REGISTER_RATE_PER_MINUTE", 3); err != nil {
		return cfg, err
	}
	timeout, err := intEnv("HTTP_TIMEOUT_SECONDS", 5)
	if err != nil {
		return cfg, err
	}
	cfg.HTTPTimeout = time.Duration(timeout) * time.Second

	var missing []string
	for name, value := range map[string]string{
		"DATABASE_URL":                cfg.DatabaseURL,
		"TOKEN_ISSUER":                cfg.Issuer,
		"KC_GATEWAY_CLIENT_SECRET":    cfg.GatewayClientSecret,
		"KC_AUTH_ADMIN_CLIENT_SECRET": cfg.AdminClientSecret,
	} {
		if value == "" {
			missing = append(missing, name)
		}
	}
	if len(missing) > 0 {
		return cfg, fmt.Errorf("missing required environment variables: %s", strings.Join(missing, ", "))
	}
	if len(cfg.AllowedClients) == 0 {
		return cfg, errors.New("ALLOWED_CLIENTS must list at least one client id")
	}
	return cfg, nil
}

func env(name, fallback string) string {
	if v := strings.TrimSpace(os.Getenv(name)); v != "" {
		return v
	}
	return fallback
}

func intEnv(name string, fallback int) (int, error) {
	raw := strings.TrimSpace(os.Getenv(name))
	if raw == "" {
		return fallback, nil
	}
	v, err := strconv.Atoi(raw)
	if err != nil || v <= 0 {
		return 0, fmt.Errorf("%s must be a positive integer", name)
	}
	return v, nil
}

func list(raw string) []string {
	var out []string
	for _, item := range strings.Split(raw, ",") {
		if item = strings.TrimSpace(item); item != "" {
			out = append(out, item)
		}
	}
	return out
}
