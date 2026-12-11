#!/usr/bin/env bash

set -Eeuo pipefail

QUALITY_TEST_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

"${QUALITY_TEST_DIR}/run-resilience.sh"
"${QUALITY_TEST_DIR}/run-performance.sh"
