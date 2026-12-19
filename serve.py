# Lokalny serwer dla Kadr. Uruchom: python serve.py  (potem http://localhost:5173)
# Przeglądarka wymaga http://localhost (a nie file://), żeby działały moduły JS, WebCodecs i WebGPU.
import http.server, socketserver, webbrowser, os, sys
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
socketserver.TCPServer.allow_reuse_address = True
with socketserver.ThreadingTCPServer(('127.0.0.1', PORT), H) as httpd:
    url = f'http://localhost:{PORT}/'
    print(f'Kadr działa: {url}  (zamknij to okno, aby zatrzymać)')
    if '--no-browser' not in sys.argv: webbrowser.open(url)
    httpd.serve_forever()
