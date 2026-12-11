#!/usr/bin/env bash

set -Eeuo pipefail

QUALITY_TEST_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
MENU_PROJECT_DIR="$(cd "${QUALITY_TEST_DIR}/.." && pwd)"
COMPOSE_PROJECT_NAME="menu-resilience-${$}"
RESILIENCE_PORT="${MENU_RESILIENCE_PORT:-18082}"
RESULT_DIR="${MENU_PROJECT_DIR}/target/quality"
RESULT_FILE="${RESULT_DIR}/resilience-summary.md"
OUTAGE_BODY_FILE="${RESULT_DIR}/resilience-outage-response.json"
COMPOSE=(docker compose
    --project-name "${COMPOSE_PROJECT_NAME}"
    --env-file "${MENU_PROJECT_DIR}/.env.example"
    --file "${MENU_PROJECT_DIR}/compose.yml")

case "${RESILIENCE_PORT}" in
    ''|*[!0-9]*)
        echo "MENU_RESILIENCE_PORT must be a numeric TCP port." >&2
        exit 2
        ;;
esac

if (( RESILIENCE_PORT < 1024 || RESILIENCE_PORT > 65535 )); then
    echo "MENU_RESILIENCE_PORT must be between 1024 and 65535." >&2
    exit 2
fi

for required_command in docker curl; do
    if ! command -v "${required_command}" >/dev/null 2>&1; then
        echo "Required command not found: ${required_command}" >&2
        exit 2
    fi
done

cleanup() {
    local exit_code=$?
    trap - EXIT INT TERM
    "${COMPOSE[@]}" down --volumes --remove-orphans >/dev/null 2>&1 || true
    exit "${exit_code}"
}
trap cleanup EXIT INT TERM

mkdir -p "${RESULT_DIR}"

export MENU_PORT="${RESILIENCE_PORT}"
export MENU_DB_PASSWORD="resilience-db-password"
export GATEWAY_SHARED_SECRET="resilience-gateway-secret"

health_status() {
    curl --silent --show-error \
        --max-time 5 \
        --output "${OUTAGE_BODY_FILE}" \
        --write-out '%{http_code}' \
        "http://127.0.0.1:${RESILIENCE_PORT}/health" || true
}

echo "Starting an isolated Menu environment for the resilience test..."
"${COMPOSE[@]}" up --detach --build --wait

MENU_CONTAINER_ID="$("${COMPOSE[@]}" ps --quiet menu)"
INITIAL_RESTART_COUNT="$(docker inspect "${MENU_CONTAINER_ID}" --format '{{.RestartCount}}')"

if [[ "$(health_status)" != "200" ]]; then
    echo "Menu was not ready before the database outage." >&2
    exit 1
fi

echo "Stopping Menu's PostgreSQL container..."
OUTAGE_STARTED_AT="${SECONDS}"
"${COMPOSE[@]}" stop menu-db

OUTAGE_STATUS=""
for _ in {1..15}; do
    OUTAGE_STATUS="$(health_status)"
    if [[ "${OUTAGE_STATUS}" == "503" ]]; then
        break
    fi
    sleep 1
done
OUTAGE_DETECTION_SECONDS=$((SECONDS - OUTAGE_STARTED_AT))

if [[ "${OUTAGE_STATUS}" != "503" ]]; then
    echo "Expected /health to return 503 after stopping PostgreSQL; got ${OUTAGE_STATUS}." >&2
    exit 1
fi

if ! grep -q '"code":"SERVICE_NOT_READY"' "${OUTAGE_BODY_FILE}"; then
    echo "The 503 response did not contain SERVICE_NOT_READY." >&2
    cat "${OUTAGE_BODY_FILE}" >&2
    exit 1
fi

echo "Starting PostgreSQL again without restarting Menu..."
RECOVERY_STARTED_AT="${SECONDS}"
"${COMPOSE[@]}" start menu-db

RECOVERY_STATUS=""
for _ in {1..30}; do
    RECOVERY_STATUS="$(health_status)"
    if [[ "${RECOVERY_STATUS}" == "200" ]]; then
        break
    fi
    sleep 1
done
RECOVERY_SECONDS=$((SECONDS - RECOVERY_STARTED_AT))

if [[ "${RECOVERY_STATUS}" != "200" ]]; then
    echo "Menu did not recover within 30 seconds; last status was ${RECOVERY_STATUS}." >&2
    exit 1
fi

FINAL_CONTAINER_ID="$("${COMPOSE[@]}" ps --quiet menu)"
FINAL_RESTART_COUNT="$(docker inspect "${FINAL_CONTAINER_ID}" --format '{{.RestartCount}}')"
if [[ "${MENU_CONTAINER_ID}" != "${FINAL_CONTAINER_ID}" \
        || "${INITIAL_RESTART_COUNT}" != "${FINAL_RESTART_COUNT}" ]]; then
    echo "Menu restarted during the database outage; recovery was not autonomous." >&2
    exit 1
fi

CATALOG_STATUS="$(curl --silent --show-error \
    --output /dev/null \
    --write-out '%{http_code}' \
    --header 'Authorization: Bearer local-resilience-test' \
    --header "X-Gateway-Secret: ${GATEWAY_SHARED_SECRET}" \
    --header 'X-User-ID: 57adca9e-8c5b-4df5-86c8-1d45dd5ee05e' \
    --header 'X-User-Role: CUSTOMER' \
    "http://127.0.0.1:${RESILIENCE_PORT}/api/v1/products?isAvailable=true")"
if [[ "${CATALOG_STATUS}" != "200" ]]; then
    echo "The catalog did not respond after recovery; got ${CATALOG_STATUS}." >&2
    exit 1
fi

printf '%s\n' \
    '# Resultado de resiliencia de Menú' \
    '' \
    '| Comprobación | Resultado |' \
    '|---|---:|' \
    '| Salud antes de la caída | 200 UP |' \
    "| Detección de PostgreSQL caído | 503 SERVICE_NOT_READY en ${OUTAGE_DETECTION_SECONDS} s |" \
    "| Recuperación de PostgreSQL | 200 UP en ${RECOVERY_SECONDS} s |" \
    '| Reinicios del proceso de Menú | 0 |' \
    '| Catálogo después de recuperar | 200 |' \
    >"${RESULT_FILE}"

cat "${RESULT_FILE}"
echo "Resilience report: ${RESULT_FILE}"
