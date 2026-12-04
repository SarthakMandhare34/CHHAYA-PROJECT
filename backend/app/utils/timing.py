"""Non-invasive timing instrumentation for performance measurement."""
import logging
import time
from contextlib import contextmanager
from typing import Any

logger = logging.getLogger(__name__)


class TimingCollector:
    """Thread-local timing collector for a single request."""

    def __init__(self):
        self.phases: dict[str, float] = {}
        self.start_time = time.perf_counter()

    @contextmanager
    def measure(self, phase_name: str):
        """Context manager to time a phase."""
        t0 = time.perf_counter()
        try:
            yield
        finally:
            elapsed_ms = (time.perf_counter() - t0) * 1000.0
            self.phases[phase_name] = round(elapsed_ms, 2)

    def get_total_ms(self) -> float:
        """Total elapsed time since collector was created."""
        return round((time.perf_counter() - self.start_time) * 1000.0, 2)

    def to_server_timing_header(self) -> str:
        """Format for Server-Timing HTTP header."""
        entries = [f'{name};dur={ms}' for name, ms in self.phases.items()]
        return ', '.join(entries)

    def to_dict(self) -> dict[str, Any]:
        """Return phases and total as a dict."""
        return {
            "phases": self.phases,
            "total_ms": self.get_total_ms(),
        }


# Request-local storage (use FastAPI dependency or threading.local in production)
_current_timing: TimingCollector | None = None


def start_timing() -> TimingCollector:
    """Start a new timing collector for the current request."""
    global _current_timing
    _current_timing = TimingCollector()
    return _current_timing


def get_timing() -> TimingCollector | None:
    """Get the current timing collector, if any."""
    return _current_timing


def clear_timing():
    """Clear the current timing collector."""
    global _current_timing
    _current_timing = None
