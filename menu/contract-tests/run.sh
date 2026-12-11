#!/usr/bin/env bash

set -Eeuo pipefail

CONTRACT_TEST_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
MENU_PROJECT_DIR="$(cd "${CONTRACT_TEST_DIR}/.." && pwd)"
COMPOSE_PROJECT_NAME="menu-contract-${$}"
CONTRACT_PORT="${MENU_CONTRACT_PORT:-18081}"
MAVEN_BIN="${MENU_MAVEN_BIN:-${MENU_PROJECT_DIR}/mvnw}"
REPORT_DIR="${MENU_PROJECT_DIR}/target/schemathesis"
APPLICATION_LOG="${REPORT_DIR}/menu-service.log"
APPLICATION_PID=""
COMPOSE=(docker compose
    --project-name "${COMPOSE_PROJECT_NAME}"
    --file "${CONTRACT_TEST_DIR}/docker-compose.yml")

case "${CONTRACT_PORT}" in
    ''|*[!0-9]*)
        echo "MENU_CONTRACT_PORT must be a numeric TCP port." >&2
        exit 2
        ;;
esac

if (( CONTRACT_PORT < 1024 || CONTRACT_PORT > 65535 )); then
    echo "MENU_CONTRACT_PORT must be between 1024 and 65535." >&2
    exit 2
fi

for required_command in docker curl java "${MAVEN_BIN}"; do
    if ! command -v "${required_command}" >/dev/null 2>&1; then
        echo "Required command not found: ${required_command}" >&2
        exit 2
    fi
done

cleanup() {
    local exit_code=$?
    trap - EXIT INT TERM

    if [[ -n "${APPLICATION_PID}" ]] && kill -0 "${APPLICATION_PID}" >/dev/null 2>&1; then
        kill "${APPLICATION_PID}" >/dev/null 2>&1 || true
        wait "${APPLICATION_PID}" >/dev/null 2>&1 || true
    fi

    "${COMPOSE[@]}" down --volumes --remove-orphans >/dev/null 2>&1 || true
    exit "${exit_code}"
}
trap cleanup EXIT INT TERM

mkdir -p "${REPORT_DIR}"
chmod a+rwx "${REPORT_DIR}"

echo "Building the Menu Service executable..."
"${MAVEN_BIN}" --quiet -DskipTests package

echo "Starting an isolated PostgreSQL instance..."
"${COMPOSE[@]}" up --detach --wait postgres
POSTGRES_ENDPOINT="$("${COMPOSE[@]}" port postgres 5432)"
POSTGRES_PORT="${POSTGRES_ENDPOINT##*:}"

echo "Starting the Menu Service on localhost:${CONTRACT_PORT}..."
DB_URL="jdbc:postgresql://127.0.0.1:${POSTGRES_PORT}/menu_contract" \
DB_USERNAME="menu_contract" \
DB_PASSWORD="menu_contract_password" \
GATEWAY_SHARED_SECRET="contract-test-secret" \
SERVER_PORT="${CONTRACT_PORT}" \
java -jar "${MENU_PROJECT_DIR}/target/menu-service-0.0.1-SNAPSHOT.jar" \
    >"${APPLICATION_LOG}" 2>&1 &
APPLICATION_PID=$!

SERVICE_READY=false
for _ in {1..60}; do
    if ! kill -0 "${APPLICATION_PID}" >/dev/null 2>&1; then
        echo "The Menu Service stopped before becoming ready." >&2
        tail -n 80 "${APPLICATION_LOG}" >&2
        exit 1
    fi

    if grep -q "Started MenuServiceApplication" "${APPLICATION_LOG}" \
            && curl --fail --silent --show-error \
                "http://127.0.0.1:${CONTRACT_PORT}/health" >/dev/null; then
        SERVICE_READY=true
        break
    fi
    sleep 1
done

if [[ "${SERVICE_READY}" != true ]]; then
    echo "The Menu Service did not become ready within 60 seconds." >&2
    tail -n 80 "${APPLICATION_LOG}" >&2
    exit 1
fi

echo "Running deterministic black-box contract tests..."
"${COMPOSE[@]}" --profile contract run --rm schemathesis \
    run /app/openapi.yaml \
    --url "http://host.docker.internal:${CONTRACT_PORT}" \
    --header "Authorization: Bearer contract-test-token" \
    --header "X-Gateway-Secret: contract-test-secret" \
    --header "X-User-ID: 57adca9e-8c5b-4df5-86c8-1d45dd5ee05e" \
    --header "X-User-Role: ADMIN" \
    --checks all \
    --exclude-checks ignored_auth,object_level_authorization,missing_required_header,unsupported_method \
    --workers 1 \
    --max-examples 20 \
    --generation-deterministic \
    --continue-on-failure \
    --report junit \
    --report-junit-path /app/reports/junit.xml

echo "Contract report: ${REPORT_DIR}/junit.xml"
