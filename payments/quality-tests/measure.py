"""Empirical performance, idempotency, and resilience benchmark for Payments Service.

Usage (from payments/ or repository root):
    python -B quality-tests/measure.py --env-file D:\\Software2\\.venvs\\payments.bench.env
    python -B quality-tests/measure.py --skip-resilience --workers 15

Standard library + httpx only. Never logs GATEWAY_SHARED_SECRET.
Exit code: 0 if every performance, idempotency, and resilience assertion passes; 1 otherwise.
"""
import argparse
import json
import math
import os
import platform
import queue
import subprocess
import sys
import threading
import time
import uuid
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Callable

import httpx

SERVICE_DIR = Path(__file__).resolve().parent.parent


@dataclass
class ScenarioResult:
    name: str
    total: int
    success: int
    errors: int
    wall_seconds: float
    latencies_ms: list[float] = field(default_factory=list)
    error_samples: list[str] = field(default_factory=list)
    extra: dict[str, object] = field(default_factory=dict)

    @property
    def success_rate_pct(self) -> float:
        return (self.success / self.total * 100.0) if self.total else 0.0

    @property
    def rps(self) -> float:
        return (self.total / self.wall_seconds) if self.wall_seconds > 0 else 0.0

    def percentile(self, percent: float) -> float | None:
        if not self.latencies_ms:
            return None
        ordered = sorted(self.latencies_ms)
        idx = max(0, min(len(ordered) - 1, math.ceil(percent / 100.0 * len(ordered)) - 1))
        return ordered[idx]

    @property
    def min_ms(self) -> float | None:
        return min(self.latencies_ms) if self.latencies_ms else None

    @property
    def max_ms(self) -> float | None:
        return max(self.latencies_ms) if self.latencies_ms else None

    def to_dict(self) -> dict[str, object]:
        return {
            "name": self.name,
            "total": self.total,
            "success": self.success,
            "errors": self.errors,
            "success_rate_pct": round(self.success_rate_pct, 4),
            "wall_seconds": round(self.wall_seconds, 4),
            "rps": round(self.rps, 2),
            "min_ms": round(self.min_ms, 2) if self.min_ms is not None else None,
            "p50_ms": round(p50, 2) if (p50 := self.percentile(50)) is not None else None,
            "p95_ms": round(p95, 2) if (p95 := self.percentile(95)) is not None else None,
            "p99_ms": round(p99, 2) if (p99 := self.percentile(99)) is not None else None,
            "max_ms": round(self.max_ms, 2) if self.max_ms is not None else None,
            "extra": self.extra,
            "error_samples": self.error_samples[:10],
        }


@dataclass
class ResilienceResult:
    pre_health_status: int
    pre_health_value: str
    detection_status: int
    detection_code: str
    detection_seconds: float
    recovery_status: int
    recovery_value: str
    mttr_seconds: float
    mttr_after_start_seconds: float
    container_id_before: str
    container_id_after: str
    restarts_before: int
    restarts_after: int
    post_recovery_total: int
    post_recovery_success: int
    post_recovery_errors: list[str] = field(default_factory=list)

    @property
    def restarts_delta(self) -> int:
        return self.restarts_after - self.restarts_before

    @property
    def passed(self) -> bool:
        return (
            self.pre_health_status == 200
            and self.pre_health_value == "UP"
            and self.detection_status == 503
            and self.detection_code == "SERVICE_NOT_READY"
            and self.recovery_status == 200
            and self.recovery_value == "UP"
            and self.container_id_before == self.container_id_after
            and self.restarts_delta == 0
            and self.post_recovery_success == self.post_recovery_total
        )

    def to_dict(self) -> dict[str, object]:
        return {
            "pre_health_status": self.pre_health_status,
            "pre_health_value": self.pre_health_value,
            "detection_status": self.detection_status,
            "detection_code": self.detection_code,
            "detection_seconds": round(self.detection_seconds, 3),
            "recovery_status": self.recovery_status,
            "recovery_value": self.recovery_value,
            "mttr_seconds": round(self.mttr_seconds, 3),
            "mttr_after_start_seconds": round(self.mttr_after_start_seconds, 3),
            "container_id_match": self.container_id_before == self.container_id_after,
            "restarts_before": self.restarts_before,
            "restarts_after": self.restarts_after,
            "restarts_delta": self.restarts_delta,
            "post_recovery_total": self.post_recovery_total,
            "post_recovery_success": self.post_recovery_success,
            "post_recovery_errors": self.post_recovery_errors[:10],
            "passed": self.passed,
        }


def parse_env_file(path: Path) -> dict[str, str]:
    values: dict[str, str] = {}
    for raw_line in path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, val = line.split("=", 1)
        values[key.strip()] = val.strip().strip('"').strip("'")
    return values


def run_concurrent(
    name: str,
    base_url: str,
    workers: int,
    items: list[object],
    task_fn: Callable[[httpx.Client, object], tuple[bool, str | None]],
) -> ScenarioResult:
    work_queue: queue.Queue[object] = queue.Queue()
    for item in items:
        work_queue.put(item)

    active_workers = max(1, min(workers, len(items)))
    latencies: list[float] = []
    errors: list[str] = []
    lock = threading.Lock()
    timing: dict[str, float] = {}

    def on_barrier() -> None:
        timing["start"] = time.perf_counter()

    barrier = threading.Barrier(active_workers, action=on_barrier)

    def worker() -> None:
        local_latencies: list[float] = []
        local_errors: list[str] = []
        with httpx.Client(base_url=base_url, timeout=15.0) as client:
            barrier.wait(timeout=15.0)
            while True:
                try:
                    item = work_queue.get_nowait()
                except queue.Empty:
                    break
                started = time.perf_counter()
                try:
                    ok, err = task_fn(client, item)
                except Exception as exc:
                    ok, err = False, f"{type(exc).__name__}: {exc}"
                elapsed_ms = (time.perf_counter() - started) * 1000.0
                if ok:
                    local_latencies.append(elapsed_ms)
                else:
                    local_errors.append(err or "unknown error")
                work_queue.task_done()
        with lock:
            latencies.extend(local_latencies)
            errors.extend(local_errors)

    threads = [threading.Thread(target=worker, daemon=True) for _ in range(active_workers)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    wall_seconds = time.perf_counter() - timing.get("start", time.perf_counter())

    return ScenarioResult(
        name=name,
        total=len(items),
        success=len(latencies),
        errors=len(errors),
        wall_seconds=wall_seconds,
        latencies_ms=latencies,
        error_samples=errors,
    )


def run_cmd(cmd: list[str], cwd: Path) -> str:
    proc = subprocess.run(cmd, cwd=str(cwd), capture_output=True, text=True, check=True)
    return proc.stdout.strip()


def compose_base_cmd(compose_file: Path, env_file: Path | None) -> list[str]:
    cmd = ["docker", "compose", "-f", str(compose_file)]
    if env_file is not None:
        cmd.extend(["--env-file", str(env_file)])
    return cmd


def inspect_service_container(compose_cmd: list[str], app_service: str, cwd: Path) -> tuple[str, int]:
    cid = run_cmd([*compose_cmd, "ps", "-q", app_service], cwd)
    if not cid:
        raise RuntimeError(f"Container for service '{app_service}' is not running")
    info = run_cmd(["docker", "inspect", cid, "--format", "{{.Id}} {{.RestartCount}}"], cwd)
    full_id, restarts = info.split()
    return full_id, int(restarts)


def poll_health(base_url: str, timeout: float = 15.0) -> tuple[int, dict]:
    with httpx.Client(base_url=base_url, timeout=timeout) as client:
        resp = client.get("/health")
        try:
            body = resp.json()
        except ValueError:
            body = {}
        return resp.status_code, body


def measure_resilience(
    base_url: str,
    secret: str,
    compose_file: Path,
    env_file: Path | None,
    db_service: str,
    app_service: str,
    post_requests: int,
) -> ResilienceResult:
    compose_cmd = compose_base_cmd(compose_file, env_file)
    pre_status, pre_body = poll_health(base_url, timeout=5.0)
    cid_before, restarts_before = inspect_service_container(compose_cmd, app_service, SERVICE_DIR)

    # 1. Stop DB without restarting app service
    t_stop_started = time.perf_counter()
    run_cmd([*compose_cmd, "stop", db_service], SERVICE_DIR)

    det_status = 0
    det_code = ""
    det_seconds = 0.0
    deadline = time.perf_counter() + 25.0
    while time.perf_counter() < deadline:
        try:
            status, body = poll_health(base_url, timeout=15.0)
            if status == 503:
                det_status = status
                det_code = str(body.get("code", ""))
                det_seconds = time.perf_counter() - t_stop_started
                break
        except httpx.HTTPError:
            pass
        time.sleep(0.1)

    # 2. Start DB without restarting app service and measure MTTR
    t_rec_started = time.perf_counter()
    run_cmd([*compose_cmd, "start", db_service], SERVICE_DIR)
    t_start_cmd_done = time.perf_counter()

    rec_status = 0
    rec_value = ""
    mttr_seconds = 0.0
    mttr_after_start = 0.0
    deadline = time.perf_counter() + 30.0
    while time.perf_counter() < deadline:
        try:
            status, body = poll_health(base_url, timeout=5.0)
            if status == 200 and body.get("status") == "UP":
                now = time.perf_counter()
                rec_status = status
                rec_value = str(body.get("status", ""))
                mttr_seconds = now - t_rec_started
                mttr_after_start = now - t_start_cmd_done
                break
        except httpx.HTTPError:
            pass
        time.sleep(0.1)

    cid_after, restarts_after = inspect_service_container(compose_cmd, app_service, SERVICE_DIR)

    # 3. Verify 20 real operations after recovery
    post_errors: list[str] = []
    post_ok = 0
    svc_id = str(uuid.uuid4())
    half = post_requests // 2
    created_users: list[str] = []
    with httpx.Client(base_url=base_url, timeout=10.0) as client:
        for idx in range(half):
            uid = str(uuid.uuid4())
            oid = f"resilience-pay-{uuid.uuid4().hex[:8]}-{idx}"
            resp = client.post(
                "/api/v1/payments",
                headers={
                    "X-Gateway-Secret": secret,
                    "X-User-ID": svc_id,
                    "X-User-Role": "SERVICE",
                    "X-Correlation-ID": str(uuid.uuid4()),
                },
                json={"orderId": oid, "userId": uid, "amount": 16000},
            )
            if resp.status_code == 201 and resp.json().get("status") == "APPROVED":
                post_ok += 1
                created_users.append(uid)
            else:
                post_errors.append(f"POST /payments -> HTTP {resp.status_code}")

        remaining = post_requests - half
        for idx in range(remaining):
            uid = created_users[idx % len(created_users)] if created_users else str(uuid.uuid4())
            resp = client.get(
                "/api/v1/wallets/me",
                headers={
                    "X-Gateway-Secret": secret,
                    "X-User-ID": uid,
                    "X-User-Role": "CUSTOMER",
                    "X-Correlation-ID": str(uuid.uuid4()),
                },
            )
            if resp.status_code == 200 and resp.json().get("userId") == uid:
                post_ok += 1
            else:
                post_errors.append(f"GET /wallets/me -> HTTP {resp.status_code}")

    return ResilienceResult(
        pre_health_status=pre_status,
        pre_health_value=str(pre_body.get("status", "")),
        detection_status=det_status,
        detection_code=det_code,
        detection_seconds=det_seconds,
        recovery_status=rec_status,
        recovery_value=rec_value,
        mttr_seconds=mttr_seconds,
        mttr_after_start_seconds=mttr_after_start,
        container_id_before=cid_before,
        container_id_after=cid_after,
        restarts_before=restarts_before,
        restarts_after=restarts_after,
        post_recovery_total=post_requests,
        post_recovery_success=post_ok,
        post_recovery_errors=post_errors,
    )


def format_ms(value: float | None) -> str:
    return f"{value:.2f}" if value is not None else "—"


def build_markdown_report(
    base_url: str,
    workers: int,
    scenarios: list[ScenarioResult],
    resilience: ResilienceResult | None,
    docker_info_text: str,
) -> str:
    lines = [
        f"- **Fecha (UTC):** {datetime.now(timezone.utc):%Y-%m-%d %H:%M:%S} UTC",
        f"- **Host:** {platform.system()} {platform.release()} ({platform.machine()}), {os.cpu_count()} CPU lógicos",
        f"- **Docker:** {docker_info_text}",
        f"- **Target:** `{base_url}` (`workers={workers}`)",
        "",
        "| Escenario | Total | Éxitos | Tasa éxito | RPS | Min (ms) | p50 (ms) | p95 (ms) | p99 (ms) | Max (ms) |",
        "|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|",
    ]
    for s in scenarios:
        lines.append(
            f"| {s.name} | {s.total} | {s.success} | {s.success_rate_pct:.2f} % | {s.rps:.2f} | "
            f"{format_ms(s.min_ms)} | {format_ms(s.percentile(50))} | {format_ms(s.percentile(95))} | "
            f"{format_ms(s.percentile(99))} | {format_ms(s.max_ms)} |"
        )
    lines.append("")
    b = scenarios[1]
    lines.append(
        f"- **Verificación idempotencia (Escenario B):** cobros dobles = `{b.extra.get('double_charges')}`, "
        f"`paymentId` únicos = `{b.extra.get('unique_payment_ids')}`, saldo final = `{b.extra.get('final_wallet_balance')} COP`."
    )
    if resilience is not None:
        lines.extend(
            [
                "",
                "| Comprobación de Resiliencia (`payments-db`) | Resultado |",
                "|---|---|",
                f"| Salud inicial | `{resilience.pre_health_status} {resilience.pre_health_value}` |",
                f"| Detección de caída | `{resilience.detection_status} {resilience.detection_code}` en `{resilience.detection_seconds:.2f} s` |",
                f"| Recuperación automática (MTTR) | `{resilience.recovery_status} {resilience.recovery_value}` en `{resilience.mttr_seconds:.2f} s` (`{resilience.mttr_after_start_seconds:.2f} s` tras `start`) |",
                f"| Reinicios de `payments-service` | `{resilience.restarts_delta}` (mismo contenedor `{resilience.container_id_before[:12]}`) |",
                f"| Peticiones posteriores | `{resilience.post_recovery_success}/{resilience.post_recovery_total}` (`{resilience.post_recovery_success / resilience.post_recovery_total * 100:.2f} %`) |",
            ]
        )
    return "\n".join(lines) + "\n"


def get_docker_summary() -> str:
    try:
        return run_cmd(
            ["docker", "info", "--format", "Engine {{.ServerVersion}}, {{.NCPU}} CPU, {{.MemTotal}} B RAM"],
            SERVICE_DIR,
        )
    except Exception:
        return "Docker Engine (local)"


def positive_int(value: str) -> int:
    parsed = int(value)
    if parsed < 1:
        raise argparse.ArgumentTypeError("must be >= 1")
    return parsed


def main() -> int:
    parser = argparse.ArgumentParser(description="Empirical quality benchmark for Payments Service.")
    parser.add_argument("--base-url", default="http://127.0.0.1:8083")
    parser.add_argument("--secret", default=None, help="X-Gateway-Secret (overrides --env-file value)")
    parser.add_argument("--env-file", type=Path, default=None, help="Optional env file with GATEWAY_SHARED_SECRET")
    parser.add_argument("--compose-file", type=Path, default=SERVICE_DIR / "docker-compose.yml")
    parser.add_argument("--db-service", default="payments-db")
    parser.add_argument("--app-service", default="payments-service")
    parser.add_argument("--workers", type=positive_int, default=15)
    parser.add_argument("--scenario-a", type=positive_int, default=300)
    parser.add_argument("--scenario-b", type=positive_int, default=200)
    parser.add_argument("--scenario-c", type=positive_int, default=200)
    parser.add_argument("--amount", type=positive_int, default=16000)
    parser.add_argument("--post-recovery-requests", type=positive_int, default=20)
    parser.add_argument("--skip-resilience", action="store_true")
    parser.add_argument("--output", type=Path, default=None)
    parser.add_argument("--json-output", type=Path, default=None)
    args = parser.parse_args()

    secret = args.secret
    if secret is None and args.env_file is not None:
        env_values = parse_env_file(args.env_file)
        secret = env_values.get("GATEWAY_SHARED_SECRET")
    if not secret:
        secret = "dev-gateway-secret"

    base_url = args.base_url.rstrip("/")
    pre_status, pre_body = poll_health(base_url)
    if pre_status != 200 or pre_body.get("status") != "UP":
        print(f"Service not ready at {base_url}/health: HTTP {pre_status} {pre_body}", file=sys.stderr)
        return 1

    run_id = uuid.uuid4().hex[:8]
    svc_user_id = str(uuid.uuid4())

    # Scenario A: 300 new payments to distinct users
    items_a = [(str(uuid.uuid4()), f"bench-pay-a-{run_id}-{i:04d}") for i in range(args.scenario_a)]
    expected_balance = 50000 - args.amount

    def task_a(client: httpx.Client, item: object) -> tuple[bool, str | None]:
        uid, oid = item  # type: ignore[misc]
        resp = client.post(
            "/api/v1/payments",
            headers={
                "X-Gateway-Secret": secret,
                "X-User-ID": svc_user_id,
                "X-User-Role": "SERVICE",
                "X-Correlation-ID": str(uuid.uuid4()),
            },
            json={"orderId": oid, "userId": uid, "amount": args.amount},
        )
        if resp.status_code != 201:
            return False, f"HTTP {resp.status_code}: {resp.text[:160]}"
        body = resp.json()
        if (
            body.get("status") != "APPROVED"
            or body.get("userId") != uid
            or body.get("orderId") != oid
            or body.get("amount") != args.amount
            or body.get("remainingBalance") != expected_balance
        ):
            return False, f"Unexpected payload: {body}"
        return True, None

    res_a = run_concurrent(
        "Escenario A: `POST /api/v1/payments` (pagos nuevos)",
        base_url,
        args.workers,
        items_a,
        task_a,
    )

    # Scenario B: 200 idempotent retries of the same orderId (0 double charges)
    idem_user_id = str(uuid.uuid4())
    idem_order_id = f"bench-pay-b-{run_id}"
    with httpx.Client(base_url=base_url, timeout=15.0) as setup_client:
        init_resp = setup_client.post(
            "/api/v1/payments",
            headers={
                "X-Gateway-Secret": secret,
                "X-User-ID": svc_user_id,
                "X-User-Role": "SERVICE",
                "X-Correlation-ID": str(uuid.uuid4()),
            },
            json={"orderId": idem_order_id, "userId": idem_user_id, "amount": args.amount},
        )
    if init_resp.status_code != 201:
        print(f"Scenario B setup failed: HTTP {init_resp.status_code} {init_resp.text}", file=sys.stderr)
        return 1
    expected_payment_id = init_resp.json()["id"]

    seen_payment_ids: set[str] = set()
    id_lock = threading.Lock()

    def task_b(client: httpx.Client, _item: object) -> tuple[bool, str | None]:
        resp = client.post(
            "/api/v1/payments",
            headers={
                "X-Gateway-Secret": secret,
                "X-User-ID": svc_user_id,
                "X-User-Role": "SERVICE",
                "X-Correlation-ID": str(uuid.uuid4()),
            },
            json={"orderId": idem_order_id, "userId": idem_user_id, "amount": args.amount},
        )
        if resp.status_code != 201:
            return False, f"HTTP {resp.status_code}: {resp.text[:160]}"
        body = resp.json()
        pid = body.get("id", "")
        with id_lock:
            seen_payment_ids.add(pid)
        if (
            pid != expected_payment_id
            or body.get("status") != "APPROVED"
            or body.get("remainingBalance") != expected_balance
        ):
            return False, f"Idempotency mismatch: {body}"
        return True, None

    res_b = run_concurrent(
        "Escenario B: `POST /api/v1/payments` (reintentos idempotentes)",
        base_url,
        args.workers,
        list(range(args.scenario_b)),
        task_b,
    )

    with httpx.Client(base_url=base_url, timeout=15.0) as verify_client:
        wallet_resp = verify_client.get(
            "/api/v1/wallets/me",
            headers={
                "X-Gateway-Secret": secret,
                "X-User-ID": idem_user_id,
                "X-User-Role": "CUSTOMER",
                "X-Correlation-ID": str(uuid.uuid4()),
            },
        )
    final_balance = wallet_resp.json().get("balance") if wallet_resp.status_code == 200 else None
    double_charges = 0 if (final_balance == expected_balance and seen_payment_ids == {expected_payment_id}) else 1
    res_b.extra = {
        "expected_payment_id": expected_payment_id,
        "unique_payment_ids": len(seen_payment_ids),
        "final_wallet_balance": final_balance,
        "expected_wallet_balance": expected_balance,
        "double_charges": double_charges,
    }

    # Scenario C: 200 GET /api/v1/wallets/me queries
    users_pool = [uid for uid, _ in items_a]
    items_c = [users_pool[i % len(users_pool)] for i in range(args.scenario_c)]

    def task_c(client: httpx.Client, item: object) -> tuple[bool, str | None]:
        uid = str(item)
        resp = client.get(
            "/api/v1/wallets/me",
            headers={
                "X-Gateway-Secret": secret,
                "X-User-ID": uid,
                "X-User-Role": "CUSTOMER",
                "X-Correlation-ID": str(uuid.uuid4()),
            },
        )
        if resp.status_code != 200:
            return False, f"HTTP {resp.status_code}: {resp.text[:160]}"
        body = resp.json()
        if body.get("userId") != uid or body.get("balance") != expected_balance:
            return False, f"Unexpected wallet payload: {body}"
        return True, None

    res_c = run_concurrent(
        "Escenario C: `GET /api/v1/wallets/me` (consultas)",
        base_url,
        args.workers,
        items_c,
        task_c,
    )

    # Resilience: stop/start DB without restarting payments-service
    resilience: ResilienceResult | None = None
    if not args.skip_resilience:
        resilience = measure_resilience(
            base_url=base_url,
            secret=secret,
            compose_file=args.compose_file,
            env_file=args.env_file,
            db_service=args.db_service,
            app_service=args.app_service,
            post_requests=args.post_recovery_requests,
        )

    scenarios = [res_a, res_b, res_c]
    docker_summary = get_docker_summary()
    md_report = build_markdown_report(base_url, args.workers, scenarios, resilience, docker_summary)

    sys.stdout.reconfigure(encoding="utf-8")
    print(md_report)

    if args.output:
        args.output.parent.mkdir(parents=True, exist_ok=True)
        args.output.write_text(md_report, encoding="utf-8", newline="\n")

    if args.json_output:
        args.json_output.parent.mkdir(parents=True, exist_ok=True)
        payload = {
            "measured_at_utc": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
            "base_url": base_url,
            "workers": args.workers,
            "docker": docker_summary,
            "scenarios": [s.to_dict() for s in scenarios],
            "resilience": resilience.to_dict() if resilience is not None else None,
        }
        args.json_output.write_text(json.dumps(payload, indent=2), encoding="utf-8", newline="\n")

    all_ok = (
        all(s.errors == 0 for s in scenarios)
        and double_charges == 0
        and (resilience is None or resilience.passed)
    )
    return 0 if all_ok else 1


if __name__ == "__main__":
    sys.exit(main())
