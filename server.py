import http.server
import socketserver
import urllib.request
import urllib.parse
import urllib.error
import json
import sys

PORT = 8000

class ProxyHTTPRequestHandler(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        # Add CORS headers to all responses
        self.send_header('Access-Control-Allow-Origin', '*')
        super().end_headers()

    def do_GET(self):
        # Handle the custom API proxy endpoint
        if self.path.startswith('/api/twse?'):
            query = urllib.parse.urlparse(self.path).query
            params = urllib.parse.parse_qs(query)
            target_url = params.get('url', [''])[0]
            
            if target_url:
                try:
                    # Forward request to the official TWSE API
                    req = urllib.request.Request(target_url, headers={
                        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
                        'Accept': 'application/json'
                    })
                    with urllib.request.urlopen(req, timeout=10) as response:
                        data = response.read()
                        
                    self.send_response(200)
                    self.send_header('Content-type', 'application/json')
                    self.end_headers()
                    self.wfile.write(data)
                except Exception as e:
                    self.send_response(500)
                    self.send_header('Content-type', 'application/json')
                    self.end_headers()
                    self.wfile.write(json.dumps({"error": str(e)}).encode('utf-8'))
            else:
                self.send_response(400)
                self.send_header('Content-type', 'application/json')
                self.end_headers()
                self.wfile.write(b'{"error": "Missing url parameter"}')
            return
            
        # Serve static files (HTML, CSS, JS)
        return super().do_GET()

print(f"啟動本地代理伺服器...")
print(f"請在瀏覽器中開啟: http://localhost:{PORT}")
print(f"按 Ctrl+C 關閉伺服器")

try:
    with socketserver.TCPServer(("", PORT), ProxyHTTPRequestHandler) as httpd:
        httpd.serve_forever()
except OSError as e:
    print(f"啟動失敗: 連接埠 {PORT} 已被占用，請稍後再試或關閉其他程式。")
    input("按 Enter 鍵結束...")
