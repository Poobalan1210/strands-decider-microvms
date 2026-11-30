"""Strands Decider on AWS Lambda MicroVMs.

One process, two listeners:

* ``:8080`` (``DECIDER_API_PORT``) serves the upstream strands-decider API, ``GET /health``
  and ``POST /v1/systemone``, plus ``GET /info``. Lambda routes endpoint traffic here by
  default, and the auth tokens handed to users are scoped to this port only.
* ``:9001`` (``DECIDER_HOOK_PORT``) answers the MicroVM lifecycle hooks under
  ``/aws/lambda-microvms/runtime/v1/``. No user token grants this port.

The model loads in a background thread while both listeners are already up. The ``/ready``
hook answers 503 until the weights are loaded and a warm-up request has run, so the image
snapshot captures a process with the model already in memory. Every MicroVM launched from
the image resumes warm instead of loading ~8 GB of weights.
"""

from __future__ import annotations

import asyncio
import contextlib
import gc
import logging
import os
import platform
import signal
import sys
import threading
import time
import traceback
from typing import Any

import uvicorn
from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse

log = logging.getLogger("decider")

CHECKPOINT = os.environ.get("DECIDER_CHECKPOINT", "/opt/decider/checkpoint")
MODEL_NAME = os.environ.get("DECIDER_MODEL_NAME", "strands-decider-2B-qwen3.5-v1-2610")
DEVICE = os.environ.get("DECIDER_DEVICE", "cpu")
HOST = os.environ.get("DECIDER_HOST", "0.0.0.0")
API_PORT = int(os.environ.get("DECIDER_API_PORT", "8080"))
HOOK_PORT = int(os.environ.get("DECIDER_HOOK_PORT", "9001"))
# 0 means one torch thread per CPU the process can use.
TORCH_THREADS = int(os.environ.get("DECIDER_TORCH_THREADS", "0"))
# Torso precision on CPU. "fp32": the upstream default, which upcasts the bf16 checkpoint
# (about 2x the memory). "bf16": keep the checkpoint's bf16 weights (Well-Architected
# review finding PERF02-BP03). The readout head stays fp32 either way.
PRECISION = os.environ.get("DECIDER_PRECISION", "fp32")

# An evaluation normally takes about a second. Past this the engine counts as stuck: /health
# answers 503 so the router replaces the MicroVM, and the stuck thread's stack is logged.
STUCK_SECONDS = int(os.environ.get("DECIDER_STUCK_SECONDS", "60"))

# In bf16 the checkpoint's dtype already matches, so transformers hands back tensors that are
# still memory-mapped from the safetensors files: file-backed pages the kernel may drop when
# the MicroVM is idle, and that then fault back in from the image disk on the next request.
# "1" copies every weight into anonymous memory once at load (fp32 did this as a side effect of
# the upcast). "0" keeps the memory-mapped tensors, for comparison.
ANON_WEIGHTS = os.environ.get("DECIDER_ANON_WEIGHTS", "1") == "1"
# A log line every this many seconds while the process runs (memory, page faults, engine busy),
# so a MicroVM that stops answering shows whether the process was still alive. 0 turns it off.
HEARTBEAT_SECONDS = int(os.environ.get("DECIDER_HEARTBEAT_SECONDS", "60"))
# Evaluations slower than this are logged with the major page faults they took.
SLOW_REQUEST_SECONDS = float(os.environ.get("DECIDER_SLOW_REQUEST_SECONDS", "5"))

HOOKS = "/aws/lambda-microvms/runtime/v1"

# Exercises all three question types and the shared-prefix path (several questions, one state).
WARMUP_REQUEST: dict[str, Any] = {
    "state": "Help! My payouts have been failing for 3 days!",
    "questions": {
        "is_urgent": {"type": "noul", "instructions": "Does this convey urgency?"},
        "team": {
            "type": "choice",
            "instructions": "Which team should handle this?",
            "criteria": {"billing": None, "sales": None, "retail": None},
        },
        "frustration": {
            "type": "score",
            "instructions": "How frustrated is the writer?",
            "criteria": ["calm", "frustrated", "depressed"],
        },
    },
}

# Arm "CPU part" ids from /proc/cpuinfo, for /info.
ARM_PARTS = {
    "0xd0c": "Neoverse N1 (Graviton2)",
    "0xd40": "Neoverse V1 (Graviton3)",
    "0xd4f": "Neoverse V2 (Graviton4)",
}


def usable_cpus() -> int:
    if hasattr(os, "sched_getaffinity"):
        return len(os.sched_getaffinity(0))
    return os.cpu_count() or 1


def apply_torch_threads() -> int:
    import torch

    wanted = TORCH_THREADS or usable_cpus()
    if torch.get_num_threads() != wanted:
        torch.set_num_threads(wanted)
    return torch.get_num_threads()


def process_memory() -> dict[str, float | int]:
    """RSS split into anonymous and file-backed pages, and the process's page faults.

    A major fault means the page had to be read from disk. Many of them during a request
    point to weights that were dropped from memory while the MicroVM was idle."""
    out: dict[str, float | int] = {}
    with contextlib.suppress(OSError):
        with open("/proc/self/status") as fh:
            status = dict(line.split(":", 1) for line in fh if ":" in line)
        for key, name in (("VmRSS", "rss_gb"), ("VmHWM", "peak_rss_gb"),
                          ("RssAnon", "rss_anon_gb"), ("RssFile", "rss_file_gb")):
            if key in status:
                out[name] = round(int(status[key].split()[0]) / 1024 / 1024, 2)
    with contextlib.suppress(OSError, IndexError, ValueError):
        with open("/proc/self/stat") as fh:
            # Fields after the ")" that ends the command name: minflt is the 8th, majflt the 10th.
            fields = fh.read().rsplit(")", 1)[1].split()
        out["minor_faults"], out["major_faults"] = int(fields[7]), int(fields[9])
    return out


def system_stats() -> dict[str, float]:
    """Guest-wide counters: CPU time stolen by the host or spent waiting on I/O, and memory.

    Steal or iowait rising during a slow request points to waits outside the process, which
    its own page-fault counters cannot show."""
    out: dict[str, float] = {}
    with contextlib.suppress(OSError, ValueError, IndexError):
        with open("/proc/stat") as fh:
            cpu = fh.readline().split()  # cpu user nice system idle iowait irq softirq steal ...
        hz = os.sysconf("SC_CLK_TCK")
        out["iowait_seconds"] = round(int(cpu[5]) / hz, 2)
        out["steal_seconds"] = round(int(cpu[8]) / hz, 2)
    with contextlib.suppress(OSError, ValueError):
        with open("/proc/meminfo") as fh:
            meminfo = {line.split(":")[0]: int(line.split()[1]) for line in fh if ":" in line}
        out["page_cache_gb"] = round(meminfo.get("Cached", 0) / 1024 / 1024, 2)
        out["mem_available_gb"] = round(meminfo.get("MemAvailable", 0) / 1024 / 1024, 2)
    return out


def drop_weight_files_from_page_cache(*roots: str) -> int:
    """Ask the kernel to drop the safetensors files from its page cache, once the weights live
    in anonymous memory. Otherwise the image snapshot also carries a second, cached copy of them
    (v7: 7.5 GB of snapshot memory against 4.4-4.8 GB for v6). Returns the bytes advised."""
    if not hasattr(os, "posix_fadvise"):
        return 0
    advised = 0
    for root in roots:
        for dirpath, _, files in os.walk(root):
            for name in files:
                if not name.endswith(".safetensors"):
                    continue
                path = os.path.join(dirpath, name)
                with contextlib.suppress(OSError):
                    fd = os.open(path, os.O_RDONLY)
                    try:
                        os.posix_fadvise(fd, 0, 0, os.POSIX_FADV_DONTNEED)
                        advised += os.fstat(fd).st_size
                    finally:
                        os.close(fd)
    return advised


def copy_weights_to_anonymous_memory(model: Any) -> None:
    """Replace every parameter and buffer with a private copy of itself, same dtype.

    Run under inference_mode, like the upstream upcast, because load_engine builds the model
    there and inference tensors cannot be modified outside it."""
    import torch

    with torch.inference_mode():
        model._apply(lambda t: t.clone())
    gc.collect()


class Decider:
    """Loads the model once, in the background, and serialises every evaluation."""

    def __init__(self) -> None:
        self.status = "loading"  # loading -> ready | failed
        self.error: str | None = None
        self.app: Any = None  # the upstream FastAPI app, set once the model is warm
        self.engine: Any = None
        self.load_seconds: float | None = None
        self.last_warmup_ms: float | None = None
        self.microvm_id: str | None = None
        self.run_payload: str | None = None
        self.validation = "not-started"  # not-started -> running -> passed | failed
        self._engine_lock = threading.Lock()
        self._hook_lock = threading.Lock()
        # Set while an evaluation holds the engine lock: when it started and which thread.
        self.busy_since: float | None = None
        self.busy_thread: int | None = None

    def start(self) -> None:
        threading.Thread(target=self._load, name="decider-load", daemon=True).start()
        threading.Thread(target=self._watchdog, name="stuck-watchdog", daemon=True).start()
        if HEARTBEAT_SECONDS > 0:
            threading.Thread(target=self._heartbeat, name="heartbeat", daemon=True).start()

    def _heartbeat(self) -> None:
        """One line a minute. A gap longer than a minute means the process did not run:
        suspended, or frozen. Rising major faults with rss_file falling point to page-ins."""
        last_faults = None
        while True:
            time.sleep(HEARTBEAT_SECONDS)
            mem = {**process_memory(), **system_stats()}
            faults = mem.get("major_faults")
            delta = None if last_faults is None or faults is None else faults - last_faults
            last_faults = faults
            log.info("heartbeat status=%s busy=%.0fs rss_anon=%s rss_file=%s major_faults=%s (+%s) "
                     "page_cache=%s steal=%ss iowait=%ss",
                     self.status, self.busy_seconds(), mem.get("rss_anon_gb"), mem.get("rss_file_gb"),
                     faults, delta, mem.get("page_cache_gb"), mem.get("steal_seconds"), mem.get("iowait_seconds"))

    def busy_seconds(self) -> float:
        since = self.busy_since
        return 0.0 if since is None else time.monotonic() - since

    def busy_stack(self) -> list[str]:
        """The stack of the thread holding the engine lock, for diagnosing a hang."""
        frame = sys._current_frames().get(self.busy_thread or -1)
        return [line.rstrip() for line in traceback.format_stack(frame)][-30:] if frame else []

    def _watchdog(self) -> None:
        """Log the stuck thread's stack once per hang, so the logs show where it hangs."""
        logged_for: float | None = None
        while True:
            time.sleep(15)
            since = self.busy_since
            if since is not None and since != logged_for and self.busy_seconds() > STUCK_SECONDS:
                logged_for = since
                log.error("engine stuck for %.0f s; stack:\n%s", self.busy_seconds(), "\n".join(self.busy_stack()))

    def _load(self) -> None:
        started = time.perf_counter()
        try:
            threads = apply_torch_threads()
            log.info(
                "loading %s from %s on %s with %d threads, precision %s",
                MODEL_NAME, CHECKPOINT, DEVICE, threads, PRECISION,
            )
            from strands_decider.server import create_app, get_engine

            if PRECISION == "bf16":
                from strands_decider.infer import SystemOneEngine

                # Upstream upcasts a bf16 torso to fp32 on every CPU (measured faster on an
                # M3 Pro). Graviton3/4 have native bf16 instructions, so keep bf16 here, but
                # in anonymous memory (see ANON_WEIGHTS).
                def keep_bf16(engine: Any) -> None:
                    if ANON_WEIGHTS:
                        before = process_memory()
                        copy_weights_to_anonymous_memory(engine.model)
                        cache_before = system_stats().get("page_cache_gb")
                        advised = drop_weight_files_from_page_cache(CHECKPOINT, os.environ.get("HF_HOME", "/opt/hf"))
                        log.info("dropped %.1f GB of weight files from the page cache: %s -> %s GB cached",
                                 advised / 1024**3, cache_before, system_stats().get("page_cache_gb"))
                        log.info("weights copied to anonymous memory: rss_file %s -> %s GB, rss_anon %s -> %s GB",
                                 before.get("rss_file_gb"), process_memory().get("rss_file_gb"),
                                 before.get("rss_anon_gb"), process_memory().get("rss_anon_gb"))

                SystemOneEngine._upcast_torso_for_cpu = keep_bf16
            elif PRECISION != "fp32":
                raise ValueError(f"DECIDER_PRECISION must be fp32 or bf16, not {PRECISION!r}")

            app = create_app(CHECKPOINT, device=DEVICE, model_name=MODEL_NAME)
            engine = get_engine()
            # The upstream engine keeps per-request state on itself, and its behaviour under
            # concurrent requests is not verified (docs/inference.md). FastAPI runs the sync
            # route in a thread pool, so serialise every evaluation through one lock.
            unlocked = engine.evaluate

            def evaluate(request: Any) -> Any:
                with self._engine_lock:
                    self.busy_since, self.busy_thread = time.monotonic(), threading.get_ident()
                    faults = process_memory().get("major_faults")
                    try:
                        return unlocked(request)
                    finally:
                        took = self.busy_seconds()
                        self.busy_since = self.busy_thread = None
                        if took > SLOW_REQUEST_SECONDS:
                            after = {**process_memory(), **system_stats()}
                            log.warning("slow evaluation %.1f s, major faults +%s, rss_anon %s GB, rss_file %s GB, "
                                        "steal %ss, iowait %ss (totals)",
                                        took, None if faults is None else after.get("major_faults", 0) - faults,
                                        after.get("rss_anon_gb"), after.get("rss_file_gb"),
                                        after.get("steal_seconds"), after.get("iowait_seconds"))

            engine.evaluate = evaluate
            self.engine = engine
            self.warm_up()
            gc.collect()
            self.load_seconds = round(time.perf_counter() - started, 1)
            self.app = app
            self.status = "ready"
            log.info("ready in %.1f s (warm-up %.0f ms)", self.load_seconds, self.last_warmup_ms)
        except Exception as exc:  # reported through /ready so the image build fails fast
            log.exception("model load failed")
            self.error = f"{type(exc).__name__}: {exc}"
            self.status = "failed"

    def warm_up(self) -> dict[str, Any]:
        from strands_decider.schema import SystemOneRequest

        started = time.perf_counter()
        response = self.engine.evaluate(SystemOneRequest.model_validate(WARMUP_REQUEST))
        self.last_warmup_ms = round((time.perf_counter() - started) * 1000, 1)
        return response.model_dump()

    def warm_up_in_background(self, reason: str) -> None:
        def run() -> None:
            try:
                self.warm_up()
                log.info("%s warm-up took %.0f ms", reason, self.last_warmup_ms)
            except Exception:
                log.exception("%s warm-up failed", reason)

        threading.Thread(target=run, name=f"warm-up-{reason}", daemon=True).start()

    def validate(self) -> str:
        """Start the validation run on the first call; report its progress on later calls."""
        with self._hook_lock:
            if self.validation == "not-started" and self.status == "ready":
                self.validation = "running"
                threading.Thread(target=self._validate, name="validate", daemon=True).start()
            return self.validation

    def _validate(self) -> None:
        try:
            answers = self.warm_up()["answers"]
            assert set(answers) == set(WARMUP_REQUEST["questions"]), answers
            log.info("validation passed in %.0f ms: %s", self.last_warmup_ms, answers)
            self.validation = "passed"
        except Exception:
            log.exception("validation failed")
            self.validation = "failed"


decider = Decider()


def platform_info() -> dict[str, Any]:
    info: dict[str, Any] = {
        "status": decider.status,
        "error": decider.error,
        "model": MODEL_NAME,
        "device": DEVICE,
        "load_seconds": decider.load_seconds,
        "last_warmup_ms": decider.last_warmup_ms,
        "microvm_id": decider.microvm_id,
        "python": platform.python_version(),
        "machine": platform.machine(),
        "cpus": usable_cpus(),
    }
    info["precision"] = PRECISION
    info["engine_busy_seconds"] = round(decider.busy_seconds(), 1)
    if decider.busy_seconds() > 30:
        info["engine_stack"] = decider.busy_stack()
    torch = __import__("sys").modules.get("torch")
    if torch is not None:
        info["torch"] = torch.__version__
        info["torch_threads"] = torch.get_num_threads()
    if decider.engine is not None:
        with contextlib.suppress(StopIteration, AttributeError):
            info["torso_dtype"] = str(next(decider.engine.model.torso.parameters()).dtype)
    # Process memory and CPU time, for the cost estimate in `mvm.py loadtest`, plus the
    # anonymous/file split and page faults that show weights being paged back in.
    info.update(process_memory())
    info.update(system_stats())
    info["anon_weights"] = ANON_WEIGHTS
    times = os.times()
    info["cpu_seconds"] = round(times.user + times.system, 2)
    with contextlib.suppress(OSError):
        with open("/proc/meminfo") as fh:
            total_kb = next(int(line.split()[1]) for line in fh if line.startswith("MemTotal:"))
        info["mem_total_gb"] = round(total_kb / 1024 / 1024, 1)
    with contextlib.suppress(OSError):
        with open("/proc/cpuinfo") as fh:
            cpuinfo = fh.read()
        for line in cpuinfo.splitlines():
            key, _, value = line.partition(":")
            key, value = key.strip(), value.strip()
            if key == "CPU part":
                info["cpu"] = ARM_PARTS.get(value, f"arm part {value}")
            elif key == "Features":
                wanted = {"sve", "sve2", "bf16", "i8mm", "asimddp"}
                info["cpu_features"] = sorted(wanted & set(value.split()))
            elif key == "model name" and "cpu" not in info:
                info["cpu"] = value
    return info


class PublicAPI:
    """ASGI app on the public port: 503 while the model loads, then the upstream app."""

    async def __call__(self, scope: dict, receive: Any, send: Any) -> None:
        if scope["type"] != "http":
            return
        if scope["path"] == "/info":
            response = JSONResponse(platform_info())
        elif scope["path"] == "/health":
            # Answered here, not by the upstream app: its sync route runs in a thread pool that
            # requests stuck behind a hung evaluation can exhaust (review finding M11).
            busy = decider.busy_seconds()
            if decider.app is None:
                response = JSONResponse({"status": decider.status}, status_code=503)
            elif busy > STUCK_SECONDS:
                response = JSONResponse({"status": "stuck", "engine_busy_seconds": round(busy)}, status_code=503)
            else:
                response = JSONResponse({"status": "ok", "model": MODEL_NAME})
        elif decider.app is None:
            response = JSONResponse(
                {"status": decider.status, "error": decider.error},
                status_code=503,
                headers={"retry-after": "5"},
            )
        else:
            await decider.app(scope, receive, send)
            return
        await response(scope, receive, send)


hooks = FastAPI(title="Lambda MicroVM lifecycle hooks", docs_url=None, redoc_url=None, openapi_url=None)


@hooks.post(f"{HOOKS}/ready")
def ready_hook() -> JSONResponse:
    """Build time. 200 lets Lambda take the snapshot; 503 asks it to retry."""
    if decider.status == "ready":
        return JSONResponse({"status": "ready", "load_seconds": decider.load_seconds})
    if decider.status == "failed":
        return JSONResponse({"status": "failed", "error": decider.error}, status_code=500)
    return JSONResponse({"status": "loading"}, status_code=503)


@hooks.post(f"{HOOKS}/validate")
def validate_hook() -> JSONResponse:
    """Build time, on a MicroVM restored from the new snapshot. Runs a real request, which
    also shows Lambda which snapshot pages to prefetch at launch."""
    if decider.status == "failed":
        return JSONResponse({"validation": "failed", "error": decider.error}, status_code=500)
    state = decider.validate()
    if state == "passed":
        return JSONResponse({"validation": "passed", "warmup_ms": decider.last_warmup_ms})
    if state == "failed":
        return JSONResponse({"validation": "failed"}, status_code=500)
    return JSONResponse({"validation": state}, status_code=503)


@hooks.post(f"{HOOKS}/run")
async def run_hook(request: Request) -> JSONResponse:
    """Every launch. Traffic starts once this returns, so it stays fast."""
    with contextlib.suppress(Exception):
        body = await request.json()
        decider.microvm_id = body.get("microvmId")
        decider.run_payload = body.get("runHookPayload")
    threads = apply_torch_threads()
    log.info("run: microvm=%s payload=%r threads=%d", decider.microvm_id, decider.run_payload, threads)
    if decider.status == "ready":
        # Page the weights back in from the snapshot before the first user request needs them.
        decider.warm_up_in_background("launch")
    return JSONResponse({"status": decider.status})


@hooks.post(f"{HOOKS}/resume")
@hooks.post(f"{HOOKS}/suspend")
@hooks.post(f"{HOOKS}/terminate")
def lifecycle_hook(request: Request) -> JSONResponse:
    log.info("lifecycle hook %s", request.url.path.rsplit("/", 1)[-1])
    return JSONResponse({"status": decider.status})


class Server(uvicorn.Server):
    """Two servers share one event loop, so signals are handled once, in main()."""

    @contextlib.contextmanager
    def capture_signals(self):  # type: ignore[override]
        yield

    def install_signal_handlers(self) -> None:  # older uvicorn
        pass


async def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
    servers = [
        Server(uvicorn.Config(PublicAPI(), host=HOST, port=API_PORT, lifespan="off")),
        Server(uvicorn.Config(hooks, host=HOST, port=HOOK_PORT, lifespan="off", access_log=False)),
    ]
    loop = asyncio.get_running_loop()
    for sig in (signal.SIGINT, signal.SIGTERM):
        loop.add_signal_handler(sig, lambda: [setattr(s, "should_exit", True) for s in servers])
    decider.start()
    await asyncio.gather(*(s.serve() for s in servers))


if __name__ == "__main__":
    asyncio.run(main())
