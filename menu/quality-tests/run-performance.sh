#!/usr/bin/env bash

set -Eeuo pipefail

QUALITY_TEST_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
MENU_PROJECT_DIR="$(cd "${QUALITY_TEST_DIR}/.." && pwd)"
COMPOSE_PROJECT_NAME="menu-performance-${$}"
PERFORMANCE_PORT="${MENU_PERFORMANCE_PORT:-18083}"
LOAD_VUS="${MENU_LOAD_VUS:-10}"
LOAD_DURATION="${MENU_LOAD_DURATION:-20s}"
K6_IMAGE="grafana/k6:2.2.0"
RESULT_DIR="${MENU_PROJECT_DIR}/target/quality"
COMPOSE=(docker compose
    --project-name "${COMPOSE_PROJECT_NAME}"
    --env-file "${MENU_PROJECT_DIR}/.env.example"
    --file "${MENU_PROJECT_DIR}/compose.yml")

case "${PERFORMANCE_PORT}" in
    ''|*[!0-9]*)
        echo "MENU_PERFORMANCE_PORT must be a numeric TCP port." >&2
        exit 2
        ;;
esac

if (( PERFORMANCE_PORT < 1024 || PERFORMANCE_PORT > 65535 )); then
    echo "MENU_PERFORMANCE_PORT must be between 1024 and 65535." >&2
    exit 2
fi

case "${LOAD_VUS}" in
    ''|*[!0-9]*)
        echo "MENU_LOAD_VUS must be a positive integer." >&2
        exit 2
        ;;
esac

if (( LOAD_VUS < 1 )); then
    echo "MENU_LOAD_VUS must be a positive integer." >&2
    exit 2
fi

if ! command -v docker >/dev/null 2>&1; then
    echo "Required command not found: docker" >&2
    exit 2
fi

cleanup() {
    local exit_code=$?
    trap - EXIT INT TERM
    "${COMPOSE[@]}" down --volumes --remove-orphans >/dev/null 2>&1 || true
    exit "${exit_code}"
}
trap cleanup EXIT INT TERM

mkdir -p "${RESULT_DIR}"
chmod a+rwx "${RESULT_DIR}"

export MENU_PORT="${PERFORMANCE_PORT}"
export MENU_DB_PASSWORD="performance-db-password"
export GATEWAY_SHARED_SECRET="performance-gateway-secret"

echo "Starting an isolated Menu environment for the performance measurement..."
"${COMPOSE[@]}" up --detach --build --wait

echo "Running ${LOAD_VUS} virtual users for ${LOAD_DURATION}..."
docker run --rm \
    --network "${COMPOSE_PROJECT_NAME}_menu-edge" \
    --env MENU_BASE_URL=http://menu:8081 \
    --env GATEWAY_SHARED_SECRET="${GATEWAY_SHARED_SECRET}" \
    --env LOAD_VUS="${LOAD_VUS}" \
    --env LOAD_DURATION="${LOAD_DURATION}" \
    --volume "${QUALITY_TEST_DIR}/catalog-read.js:/scripts/catalog-read.js:ro" \
    --volume "${RESULT_DIR}:/results" \
    "${K6_IMAGE}" run /scripts/catalog-read.js

echo "Performance reports:"
echo "  ${RESULT_DIR}/performance-summary.md"
echo "  ${RESULT_DIR}/performance-summary.json"
