// Package httpx contains the HTTP plumbing shared by every handler: the common error format
// (application/problem+json agreed by all teams), correlation IDs, request logging and safe JSON decoding.
package httpx

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"mime"
	"net"
	"net/http"
	"regexp"
	"strings"
	"time"

	"github.com/google/uuid"

	"github.com/camilin69/proyecto-final-software-ii/auth/internal/unicodeguard"
)

// CorrelationHeader is propagated end to end and written in every log line.
const CorrelationHeader = "X-Correlation-ID"

// Detail is one entry of the "details" array.
type Detail struct {
	Field string `json:"field"`
	Issue string `json:"issue"`
}

// Problem is the common error body shared by the five services.
type Problem struct {
	Timestamp     string   `json:"timestamp"`
	Status        int      `json:"status"`
	Error         string   `json:"error"`
	Code          string   `json:"code"`
	Message       string   `json:"message"`
	Path          string   `json:"path"`
	CorrelationID string   `json:"correlationId"`
	Details       []Detail `json:"details"`
}

// WriteProblem writes an error in the common format.
func WriteProblem(w http.ResponseWriter, r *http.Request, status int, code, message string, details ...Detail) {
	if details == nil {
		details = []Detail{}
	}
	body := Problem{
		Timestamp:     time.Now().UTC().Format(time.RFC3339),
		Status:        status,
		Error:         http.StatusText(status),
		Code:          code,
		Message:       message,
		Path:          RequestPath(r),
		CorrelationID: CorrelationID(r.Context()),
		Details:       details,
	}
	w.Header().Set("Content-Type", "application/problem+json")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(body)
}

// WriteJSON writes a JSON response.
func WriteJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

// RequestPath returns the path the client actually requested. Behind Caddy's forward_auth and
// handle_errors the original URI arrives in X-Forwarded-Uri / X-Original-Uri.
func RequestPath(r *http.Request) string {
	for _, h := range []string{"X-Forwarded-Uri", "X-Original-Uri"} {
		if v := r.Header.Get(h); v != "" && strings.HasPrefix(r.URL.Path, "/internal/") {
			path, _, _ := strings.Cut(v, "?")
			return path
		}
	}
	return r.URL.Path
}

type ctxKey struct{}

var uuidPattern = regexp.MustCompile(`^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$`)

// CorrelationID returns the request's correlation ID.
func CorrelationID(ctx context.Context) string {
	id, _ := ctx.Value(ctxKey{}).(string)
	return id
}

// WithCorrelation keeps a valid incoming X-Correlation-ID (UUID) or generates one, and echoes it.
func WithCorrelation(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		id := r.Header.Get(CorrelationHeader)
		if !uuidPattern.MatchString(id) {
			id = uuid.NewString()
			r.Header.Set(CorrelationHeader, id)
		}
		w.Header().Set(CorrelationHeader, id)
		next.ServeHTTP(w, r.WithContext(context.WithValue(r.Context(), ctxKey{}, id)))
	})
}

type recorder struct {
	http.ResponseWriter
	status int
}

func (r *recorder) WriteHeader(status int) {
	r.status = status
	r.ResponseWriter.WriteHeader(status)
}

// WithLogging writes one structured line per request to stdout. Bodies are never logged.
func WithLogging(log *slog.Logger, next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		start := time.Now()
		rec := &recorder{ResponseWriter: w, status: http.StatusOK}
		defer func() {
			if p := recover(); p != nil {
				log.Error("panic recovered", "panic", p, "correlationId", CorrelationID(r.Context()))
				WriteProblem(rec, r, http.StatusInternalServerError, "INTERNAL_ERROR", "Unexpected error.")
			}
			if r.URL.Path == "/health" {
				return
			}
			log.Info("request",
				"method", r.Method, "path", RequestPath(r), "status", rec.status,
				"durationMs", time.Since(start).Milliseconds(), "clientIp", ClientIP(r),
				"correlationId", CorrelationID(r.Context()))
		}()
		next.ServeHTTP(rec, r)
	})
}

// ClientIP returns the real client address. Only Caddy can reach this service, and Caddy sets
// X-Real-IP from CF-Connecting-IP after checking the request came from a trusted proxy.
func ClientIP(r *http.Request) string {
	if ip := net.ParseIP(strings.TrimSpace(r.Header.Get("X-Real-IP"))); ip != nil {
		return ip.String()
	}
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return r.RemoteAddr
	}
	return host
}

// RequestError is a decoding failure already mapped to the common error format.
type RequestError struct {
	Status  int
	Code    string
	Message string
	Details []Detail
}

func (e *RequestError) Error() string { return e.Message }

// DecodeJSON reads a JSON object safely: it enforces Content-Type and size, rejects malformed or
// overlong UTF-8 on the *raw bytes* (before encoding/json would silently turn it into U+FFFD),
// rejects a BOM, unknown fields and trailing data.
func DecodeJSON(r *http.Request, dst any, maxBytes int64) *RequestError {
	mediaType, params, err := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if err != nil || mediaType != "application/json" {
		return &RequestError{http.StatusUnsupportedMediaType, "UNSUPPORTED_MEDIA_TYPE", "Content-Type must be application/json.", nil}
	}
	if cs, ok := params["charset"]; ok && !strings.EqualFold(cs, "utf-8") {
		return &RequestError{http.StatusUnsupportedMediaType, "UNSUPPORTED_MEDIA_TYPE", "Only UTF-8 request bodies are accepted.", nil}
	}
	raw, err := io.ReadAll(io.LimitReader(r.Body, maxBytes+1))
	if err != nil {
		return &RequestError{http.StatusBadRequest, "VALIDATION_ERROR", "Request body could not be read.", nil}
	}
	if int64(len(raw)) > maxBytes {
		return &RequestError{http.StatusRequestEntityTooLarge, "PAYLOAD_TOO_LARGE", "Request body is too large.", nil}
	}
	if !unicodeguard.ValidUTF8(raw) {
		return &RequestError{http.StatusBadRequest, "UNICODE_REJECTED", "Request body is not well-formed UTF-8 (overlong or invalid sequences are rejected).", nil}
	}
	if bytes.HasPrefix(raw, []byte("\xEF\xBB\xBF")) {
		return &RequestError{http.StatusBadRequest, "UNICODE_REJECTED", "Request body must not start with a byte order mark.", nil}
	}
	dec := json.NewDecoder(bytes.NewReader(raw))
	dec.DisallowUnknownFields()
	if err := dec.Decode(dst); err != nil {
		return &RequestError{http.StatusBadRequest, "VALIDATION_ERROR", "Request body is not a valid JSON object for this operation.",
			[]Detail{{Field: "body", Issue: err.Error()}}}
	}
	if err := dec.Decode(&struct{}{}); !errors.Is(err, io.EOF) {
		return &RequestError{http.StatusBadRequest, "VALIDATION_ERROR", "Request body must contain a single JSON object.", nil}
	}
	return nil
}
