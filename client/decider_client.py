"""Call the hosted Strands Decider.

Same surface as the upstream example client (strands-decider examples/strands/_client.py):
build questions with Decider.noul / choice / score and send them with ask().

Through the shared router URL (what participants use), pass an API key:

    from decider_client import Decider

    d = Decider(os.environ["DECIDER_URL"], api_key=os.environ["DECIDER_API_KEY"])
    d.ask("Help! My payouts have been failing!", {"urgent": Decider.noul("Is this urgent?")})

Straight to one MicroVM endpoint (organizers, debugging), pass a MicroVM auth token instead.
Tokens last at most 60 minutes, so long-running code should pass a token_provider callable;
the client calls it again when the endpoint answers 403.

Standard library only, so it drops into any project, a Strands agent included.
"""

from __future__ import annotations

import json
import ssl
import time
import urllib.error
import urllib.request
from collections.abc import Callable, Mapping
from typing import Any


def default_ssl_context() -> ssl.SSLContext:
    """certifi's CA bundle when it is installed, else the system trust store. python.org
    builds of Python on macOS have no CA certificates until "Install Certificates.command"
    has run, so without certifi every HTTPS call fails certificate verification."""
    try:
        import certifi
    except ImportError:
        return ssl.create_default_context()
    return ssl.create_default_context(cafile=certifi.where())


class DeciderError(RuntimeError):
    """The endpoint or the model refused the request."""

    def __init__(self, message: str, status: int | None = None) -> None:
        super().__init__(message)
        self.status = status


class Decider:
    """One state, many typed questions, one round trip. Ask everything you need at once."""

    def __init__(
        self,
        url: str,
        api_key: str | None = None,
        token: str | None = None,
        token_provider: Callable[[], str] | None = None,
        timeout: float = 180.0,
        ssl_context: ssl.SSLContext | None = None,
    ) -> None:
        if not url.startswith(("http://", "https://")):
            url = f"https://{url}"
        self.url = url.rstrip("/")
        self._api_key = api_key
        self._token = token
        self._token_provider = token_provider
        self.timeout = timeout
        self._ssl = ssl_context or default_ssl_context()
        self.last_latency_ms: float | None = None  # model time, reported by the server
        self.last_round_trip_ms: float | None = None  # what the caller waited
        self.last_headers: dict[str, str] = {}

    # ---- questions -------------------------------------------------------

    @staticmethod
    def noul(instructions: str, criteria: Mapping[str, str] | None = None) -> dict[str, Any]:
        """Yes/no. The answer is P(true)."""
        question: dict[str, Any] = {"type": "noul", "instructions": instructions}
        if criteria:
            question["criteria"] = dict(criteria)
        return question

    @staticmethod
    def choice(instructions: str, criteria: Mapping[str, str | None]) -> dict[str, Any]:
        """Pick one of N. `criteria` maps option name -> what the option means (or None)."""
        return {"type": "choice", "instructions": instructions, "criteria": dict(criteria)}

    @staticmethod
    def score(instructions: str, criteria: list[str]) -> dict[str, Any]:
        """Rate against an ordered rubric, lowest level first."""
        return {"type": "score", "instructions": instructions, "criteria": list(criteria)}

    # ---- asking ----------------------------------------------------------

    def ask(self, state: Any, questions: Mapping[str, dict[str, Any]]) -> dict[str, Any]:
        """Evaluate `state` against `questions`; answers come back under the same keys."""
        payload = self.request("POST", "/v1/systemone", {"state": state, "questions": dict(questions)})
        self.last_latency_ms = payload.get("latency_ms")
        return payload["answers"]

    def health(self) -> dict[str, Any]:
        return self.request("GET", "/health")

    def request(self, method: str, path: str, body: Any = None) -> Any:
        for attempt in (1, 2):
            headers = {"content-type": "application/json"}
            if self._api_key:
                headers["x-api-key"] = self._api_key
            token = self._current_token()
            if token:
                headers["X-aws-proxy-auth"] = token
            data = None if body is None else json.dumps(body).encode()
            req = urllib.request.Request(self.url + path, data=data, headers=headers, method=method)
            started = time.perf_counter()
            try:
                with urllib.request.urlopen(req, timeout=self.timeout, context=self._ssl) as response:
                    payload = json.loads(response.read())
                    self.last_headers = {k.lower(): v for k, v in response.headers.items()}
                self.last_round_trip_ms = round((time.perf_counter() - started) * 1000, 1)
                return payload
            except urllib.error.HTTPError as exc:
                detail = exc.read().decode(errors="replace")[:500]
                if exc.code == 403 and attempt == 1 and self._token_provider:
                    self._token = None  # expired or revoked: fetch a fresh token and retry once
                    continue
                raise DeciderError(f"{method} {path} -> HTTP {exc.code}: {detail}", exc.code) from exc
            except urllib.error.URLError as exc:
                raise DeciderError(f"{method} {path} -> {exc.reason}") from exc
        raise AssertionError("unreachable")

    def _current_token(self) -> str | None:
        if self._token is None and self._token_provider is not None:
            self._token = self._token_provider()
        return self._token
