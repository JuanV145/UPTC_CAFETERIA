// Command auth runs the Team D authentication service: a thin, hardened façade over Keycloak that
// implements the course contract (register, login, users/me, public key) and the gateway's
// forward_auth verification endpoint.
package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/camilin69/proyecto-final-software-ii/auth/internal/config"
	"github.com/camilin69/proyecto-final-software-ii/auth/internal/handlers"
	"github.com/camilin69/proyecto-final-software-ii/auth/internal/keycloak"
	"github.com/camilin69/proyecto-final-software-ii/auth/internal/policy"
	"github.com/camilin69/proyecto-final-software-ii/auth/internal/ratelimit"
	"github.com/camilin69/proyecto-final-software-ii/auth/internal/store"
	"github.com/camilin69/proyecto-final-software-ii/auth/internal/token"
)

func main() {
	healthcheck := flag.Bool("healthcheck", false, "probe /health and exit (used by the Docker HEALTHCHECK)")
	flag.Parse()
	if *healthcheck {
		os.Exit(probe())
	}

	log := slog.New(slog.NewJSONHandler(os.Stdout, nil)).With("service", "auth-service")
	if err := run(log); err != nil {
		log.Error("fatal", "error", err)
		os.Exit(1)
	}
}

func run(log *slog.Logger) error {
	cfg, err := config.Load()
	if err != nil {
		return err
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	db, err := store.Connect(ctx, cfg.DatabaseURL)
	if err != nil {
		return err
	}
	defer db.Close()
	if err := db.Migrate(ctx); err != nil {
		return fmt.Errorf("migrate: %w", err)
	}

	httpClient := &http.Client{Timeout: cfg.HTTPTimeout}
	kc := keycloak.New(cfg.KeycloakURL, cfg.Realm, cfg.GatewayClientID, cfg.GatewayClientSecret,
		cfg.AdminClientID, cfg.AdminClientSecret, httpClient)
	verifier := token.NewVerifier(kc.JWKSURL(), cfg.Issuer, cfg.Audience, cfg.AllowedClients, httpClient, log)
	go verifier.Run(ctx)

	limits := handlers.Limits{
		LoginByIP:      ratelimit.New(cfg.LoginPerMinute*4, cfg.LoginPerMinute*4),
		LoginByAccount: ratelimit.New(cfg.LoginPerMinute, cfg.LoginPerMinute),
		RegisterByIP:   ratelimit.New(cfg.RegisterPerMinute, cfg.RegisterPerMinute),
	}
	for _, l := range []*ratelimit.Limiter{limits.LoginByIP, limits.LoginByAccount, limits.RegisterByIP} {
		go l.Run(ctx)
	}

	srv := &handlers.Server{
		IdP: kc, Events: kc, Verifier: verifier, Store: storeAdapter{db}, Policy: policy.Default(), Limits: limits,
		Issuer: cfg.Issuer, AllowedEmailDomains: cfg.AllowedEmailDomains, Log: log,
	}
	server := &http.Server{
		Addr:              ":" + cfg.Port,
		Handler:           srv.Routes(),
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       10 * time.Second,
		WriteTimeout:      20 * time.Second,
		IdleTimeout:       60 * time.Second,
		MaxHeaderBytes:    32 << 10,
	}
	errCh := make(chan error, 1)
	go func() {
		log.Info("listening", "port", cfg.Port, "issuer", cfg.Issuer)
		errCh <- server.ListenAndServe()
	}()

	select {
	case err := <-errCh:
		if !errors.Is(err, http.ErrServerClosed) {
			return err
		}
	case <-ctx.Done():
		log.Info("shutting down")
	}
	shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	return server.Shutdown(shutdownCtx)
}

// storeAdapter narrows *store.Store to the handlers.Store interface.
type storeAdapter struct{ *store.Store }

func (a storeAdapter) Reserve(ctx context.Context, email, emailSkel, nameSkel string) (handlers.Reservation, error) {
	r, err := a.Store.Reserve(ctx, email, emailSkel, nameSkel)
	if err != nil {
		return nil, err
	}
	return r, nil
}

func probe() int {
	port := os.Getenv("PORT")
	if port == "" {
		port = "8090"
	}
	client := &http.Client{Timeout: 3 * time.Second}
	resp, err := client.Get("http://127.0.0.1:" + port + "/health")
	if err != nil {
		return 1
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return 1
	}
	return 0
}
