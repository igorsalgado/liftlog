"""In-memory sliding-window rate limiter for write routes (ADR-11).

Best-effort and per process: serverless instances do not share memory, so the effective
ceiling is `limit` times the number of warm instances. It exists to stop a runaway client
(a sync loop with a bug), not to stop a determined attacker.
"""

import math
import threading
import time
from collections import deque
from collections.abc import Callable

WINDOW_SECONDS = 60.0
# Above this many tracked keys, `hit` also drops keys whose window has fully expired.
_SWEEP_THRESHOLD = 1024


class SlidingWindowLimiter:
    def __init__(
        self,
        limit: int,
        window_seconds: float = WINDOW_SECONDS,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self._limit = limit
        self._window = window_seconds
        self._clock = clock
        self._hits: dict[str, deque[float]] = {}
        self._lock = threading.Lock()

    def hit(self, key: str) -> int | None:
        """Count one request for `key`.

        Returns None when allowed, or the whole seconds (at least 1) to wait when the key is
        over the limit. Rejected requests are not counted, so waiting is always enough.
        """
        now = self._clock()
        cutoff = now - self._window
        with self._lock:
            if len(self._hits) > _SWEEP_THRESHOLD:
                self._sweep(cutoff)
            hits = self._hits.setdefault(key, deque())
            while hits and hits[0] <= cutoff:
                hits.popleft()
            if len(hits) >= self._limit:
                return max(1, math.ceil(hits[0] + self._window - now))
            hits.append(now)
            return None

    def _sweep(self, cutoff: float) -> None:
        for key in [k for k, hits in self._hits.items() if not hits or hits[-1] <= cutoff]:
            del self._hits[key]
