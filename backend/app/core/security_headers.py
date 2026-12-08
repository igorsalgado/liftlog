"""Security headers on every API response (CONTRACT section 11).

The API only returns JSON/Markdown, so its policy is the strictest one. The SPA is served
by Vercel static hosting and gets its own policy (with Google Identity Services) from
`vercel.json` (docs/DEPLOY.md).
"""

from starlette.datastructures import MutableHeaders
from starlette.types import ASGIApp, Message, Receive, Scope, Send

_API_CSP = "default-src 'none'; frame-ancestors 'none'"
_HSTS = "max-age=31536000"


class SecurityHeadersMiddleware:
    """Pure ASGI middleware (no BaseHTTPMiddleware: no extra task or body buffering)."""

    def __init__(self, app: ASGIApp, *, hsts: bool, csp_exempt_prefixes: tuple[str, ...] = ()):
        self.app = app
        self._csp_exempt_prefixes = csp_exempt_prefixes
        self._static: list[tuple[str, str]] = [
            ("Referrer-Policy", "strict-origin-when-cross-origin"),
            ("X-Content-Type-Options", "nosniff"),
            ("X-Frame-Options", "DENY"),
        ]
        if hsts:
            self._static.append(("Strict-Transport-Security", _HSTS))

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        path: str = scope["path"]
        with_csp = not path.startswith(self._csp_exempt_prefixes)

        async def send_with_headers(message: Message) -> None:
            if message["type"] == "http.response.start":
                headers = MutableHeaders(scope=message)
                for name, value in self._static:
                    headers[name] = value
                if with_csp:
                    headers["Content-Security-Policy"] = _API_CSP
            await send(message)

        await self.app(scope, receive, send_with_headers)
