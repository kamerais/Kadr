# Lokalny serwer dla Kadr. Uruchom: python serve.py  (potem http://localhost:5173)
# Przeglądarka wymaga http://localhost (a nie file://), żeby działały moduły JS, WebCodecs i WebGPU.
import http.server, socketserver, webbrowser, os, sys, re, urllib.request, urllib.parse
PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 5173
os.chdir(os.path.dirname(os.path.abspath(__file__)))
class H(http.server.SimpleHTTPRequestHandler):
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map, '.js': 'text/javascript', '.mjs': 'text/javascript', '.wasm': 'application/wasm', '.json': 'application/json'}
    def end_headers(self):
        self.send_header('Cache-Control', 'no-store')
        self.send_header('Cross-Origin-Opener-Policy', 'same-origin')
        self.send_header('Cross-Origin-Embedder-Policy', 'require-corp')
        super().end_headers()
    def log_message(self, *a): pass
    # /remote?url=… – biblioteka dźwięków (Wikimedia Commons, Freesound) bez ograniczeń CORS; tylko te serwisy.
    def do_GET(self):
        if not self.path.startswith('/remote?'): return super().do_GET()
        url = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query).get('url', [''])[0]
        host = urllib.parse.urlparse(url).hostname or ''
        if not url.startswith('https://') or not re.search(r'(^|\.)(wikimedia\.org|freesound\.org)$', host):
            self.send_error(403); return
        try:
            req = urllib.request.Request(url, headers={'User-Agent': 'Kadr (edytor wideo)'})
            with urllib.request.urlopen(req, timeout=60) as r:
                if not re.search(r'(^|\.)(wikimedia\.org|freesound\.org)$', urllib.parse.urlparse(r.geturl()).hostname or ''):
                    self.send_error(403); return
                data = r.read(300 * 1024 * 1024)
                self.send_response(200)
                self.send_header('Content-Type', r.headers.get('Content-Type', 'application/octet-stream'))
                self.send_header('Content-Length', str(len(data)))
                self.end_headers(); self.wfile.write(data)
        except Exception as e:
            self.send_error(502, str(e)[:200])
socketserver.TCPServer.allow_reuse_address = True
with socketserver.ThreadingTCPServer(('127.0.0.1', PORT), H) as httpd:
    url = f'http://localhost:{PORT}/'
    print(f'Kadr działa: {url}  (zamknij to okno, aby zatrzymać)')
    if '--no-browser' not in sys.argv: webbrowser.open(url)
    httpd.serve_forever()
