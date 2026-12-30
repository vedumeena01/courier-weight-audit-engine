"""Hardened race-free local loopback launcher for WeightGuard (zero external dependencies)."""
from http.server import ThreadingHTTPServer, BaseHTTPRequestHandler
from pathlib import Path
from urllib.parse import urlsplit
import mimetypes
import threading
import webbrowser

ALLOWED_FILES = {
    "/": "index.html",
    "/index.html": "index.html",
    "/bundle.js": "bundle.js",
    "/styles.css": "styles.css",
}
CSP_VALUE = "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none';"


def make_handler(base_dir: Path, port: int):
    allowed_hosts = {f"127.0.0.1:{port}", f"localhost:{port}"}

    class HardenedHandler(BaseHTTPRequestHandler):
        def version_string(self):
            return "WeightGuard-Local"

        def log_message(self, fmt, *args):
            pass

        def _send_security_headers(self):
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("X-Frame-Options", "DENY")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Security-Policy", CSP_VALUE)

        def _handle(self, send_body: bool):
            host = (self.headers.get("Host") or "").strip().lower()
            if host not in allowed_hosts:
                self.send_response(403)
                self._send_security_headers()
                self.send_header("Content-Type", "text/plain; charset=utf-8")
                self.end_headers()
                if send_body:
                    self.wfile.write(b"Forbidden host header")
                return
            req_path = urlsplit(self.path).path
            filename = ALLOWED_FILES.get(req_path)
            if not filename:
                self.send_response(404)
                self._send_security_headers()
                self.send_header("Content-Type", "text/plain; charset=utf-8")
                self.end_headers()
                if send_body:
                    self.wfile.write(b"Not found")
                return
            target = (base_dir / filename).resolve()
            if target.parent != base_dir.resolve() or not target.is_file():
                self.send_response(404)
                self._send_security_headers()
                self.end_headers()
                return
            data = target.read_bytes()
            ctype = mimetypes.guess_type(filename)[0] or "application/octet-stream"
            if filename.endswith((".html", ".js", ".css")):
                ctype = f"{ctype}; charset=utf-8"
            self.send_response(200)
            self._send_security_headers()
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            if send_body:
                self.wfile.write(data)

        def do_GET(self):
            self._handle(True)

        def do_HEAD(self):
            self._handle(False)

    return HardenedHandler


def main():
    here = Path(__file__).resolve().parent
    # Bind port 0 first, then attach exact Host allowlist for that assigned port.
    server = ThreadingHTTPServer(("127.0.0.1", 0), BaseHTTPRequestHandler)
    port = server.server_address[1]
    server.RequestHandlerClass = make_handler(here, port)
    url = f"http://127.0.0.1:{port}/index.html"
    print(f"WeightGuard v2.0.0 running offline at {url} (Ctrl+C to stop)", flush=True)

    def open_browser():
        try:
            webbrowser.open(url)
        except Exception as exc:
            print(f"Could not auto-open browser ({exc}). Open {url} manually.", flush=True)

    threading.Timer(0.15, open_browser).start()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nStopped.", flush=True)
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
