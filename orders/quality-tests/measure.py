"""Measures latency and availability of the Orders Service (development compose).

    python quality-tests/measure.py --requests 50 --output quality-tests/results/normal.md

Requests are sequential. Every order belongs to a new user because the payments
mock gives each wallet 50000 COP. Standard library and httpx only.
Exit code: 0 if every request succeeded and every payment ended PAID, otherwise 1.
"""
import argparse
import math
import platform
import sys
import time
import uuid
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path

import httpx

LUNCH = "94e4c10e-1332-48f9-b50f-d8eeae97d2e0"
JUICE = "54363db5-b4cc-4191-b85f-08ed768d5a2b"
ORDER = {"items": [{"productId": LUNCH, "quantity": 1}, {"productId": JUICE, "quantity": 1}]}


@dataclass
class Operation:
    name: str
    latencies_ms: list[float] = field(default_factory=list)  # of the 2xx responses
    errors: int = 0

    @property
    def total(self) -> int:
        return len(self.latencies_ms) + self.errors

    def percentile(self, percent: int) -> float:
        """Nearest-rank percentile."""
        ordered = sorted(self.latencies_ms)
        return ordered[math.ceil(percent / 100 * len(ordered)) - 1]

    def row(self) -> str:
        return table_row(self.name, self.total, self.errors, self.latencies_ms, self.percentile)


def share(part: int, total: int) -> str:
    # Truncated, so that a single failure never shows as 100 %.
    return f"{math.floor(part / total * 10000) / 100:.2f} %" if total else "—"


def table_row(name, total, errors, latencies, percentile) -> str:
    times = [f"{value:.1f}" for value in (percentile(50), percentile(95), max(latencies))] if latencies else ["—"] * 3
    return f"| {name} | {total} | {errors} | {share(total - errors, total)} | {' | '.join(times)} |"


def call(http: httpx.Client, operation: Operation, method: str, path: str, headers: dict, json=None) -> dict | None:
    started = time.perf_counter()
    try:
        response = http.request(method, path, headers=headers, json=json)
        elapsed_ms = (time.perf_counter() - started) * 1000
        if response.is_success:
            body = response.json()
            operation.latencies_ms.append(elapsed_ms)
            return body
        cause = f"HTTP {response.status_code}: {response.text[:200]}"
    except (httpx.HTTPError, ValueError) as exc:
        cause = f"{type(exc).__name__}: {exc}"
    operation.errors += 1
    print(f"{method} {path} -> {cause}", file=sys.stderr)
    return None


def measure(base_url: str, requests: int, secret: str) -> tuple[list[Operation], int]:
    create = Operation("`POST /api/v1/orders`")
    read = Operation("`GET /api/v1/orders/{id}`")
    pay = Operation("`POST /api/v1/orders/{id}/pay`")
    paid = 0
    with httpx.Client(base_url=base_url, timeout=30) as http:
        for _ in range(requests):
            headers = {"X-Gateway-Secret": secret, "X-User-ID": str(uuid.uuid4()), "X-User-Role": "CUSTOMER"}
            order = call(http, create, "POST", "/api/v1/orders", headers, ORDER)
            if order is None:
                continue
            call(http, read, "GET", f"/api/v1/orders/{order['id']}", headers)
            result = call(http, pay, "POST", f"/api/v1/orders/{order['id']}/pay", headers)
            paid += bool(result and result.get("status") == "PAID")
    return [create, read, pay], paid


def report(operations: list[Operation], paid: int, base_url: str, requests: int) -> str:
    total = sum(o.total for o in operations)
    errors = sum(o.errors for o in operations)
    pay = operations[-1]
    return "\n".join([
        f"- **Fecha:** {datetime.now(timezone.utc):%Y-%m-%d %H:%M} UTC",
        f"- **Máquina:** {platform.system()} {platform.release()}, {platform.processor() or platform.machine()}",
        f"- **URL:** {base_url}",
        f"- **Pedidos por corrida:** {requests}, uno tras otro",
        "",
        "| Operación | N | Errores | Disponibilidad (2xx) | p50 (ms) | p95 (ms) | Máximo (ms) |",
        "|---|---|---|---|---|---|---|",
        *[o.row() for o in operations],
        f"| **Total** | {total} | {errors} | {share(total - errors, total)} | | | |",
        "",
        f"Pagos que terminaron en `PAID`: {paid} de {pay.total} ({share(paid, pay.total)}).",
        "",
    ])


def positive(value: str) -> int:
    number = int(value)
    if number < 1:
        raise argparse.ArgumentTypeError("must be 1 or more")
    return number


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--base-url", default="http://localhost:8082")
    parser.add_argument("--requests", type=positive, default=50)
    parser.add_argument("--secret", default="dev-gateway-secret", help="X-Gateway-Secret of the development compose")
    parser.add_argument("--output", type=Path, help="also save the table in this file")
    args = parser.parse_args()

    operations, paid = measure(args.base_url, args.requests, args.secret)
    text = report(operations, paid, args.base_url, args.requests)
    sys.stdout.reconfigure(encoding="utf-8")
    print(text)
    if args.output:
        args.output.parent.mkdir(parents=True, exist_ok=True)
        args.output.write_text(text, encoding="utf-8", newline="\n")
    return 0 if paid == args.requests and not any(o.errors for o in operations) else 1


if __name__ == "__main__":
    sys.exit(main())
