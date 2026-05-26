import http.server
import socketserver
import urllib.request
import urllib.parse
import urllib.error
import json
import sys
import ssl

PORT = 8000

# 建立忽略 SSL 憑證驗證的 context（台灣政府 / 交易所網站常有這個問題）
ssl_context = ssl.create_default_context()
ssl_context.check_hostname = False
ssl_context.verify_mode = ssl.CERT_NONE

class ProxyHTTPRequestHandler(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        # Add CORS headers to all responses
        self.send_header('Access-Control-Allow-Origin', '*')
        self.send_header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
        self.send_header('Access-Control-Allow-Headers', 'Content-Type')
        super().end_headers()

    def do_OPTIONS(self):
        self.send_response(200)
        self.end_headers()

    def do_GET(self):
        # Handle the custom API proxy endpoint
        if self.path.startswith('/api/twse?') or self.path.startswith('/api/proxy?'):
            query = urllib.parse.urlparse(self.path).query
            params = urllib.parse.parse_qs(query)
            target_url = params.get('url', [''])[0]
            
            if target_url:
                try:
                    # Set browser-like headers to avoid being blocked
                    req = urllib.request.Request(target_url, headers={
                        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
                        'Accept': 'application/json, text/plain, */*',
                        'Accept-Language': 'zh-TW,zh;q=0.9,en;q=0.8',
                        'Referer': 'https://www.twse.com.tw/',
                        'Origin': 'https://www.twse.com.tw',
                    })
                    # 使用忽略 SSL 驗證的 context（解決 TWSE/TPEX 憑證問題）
                    with urllib.request.urlopen(req, timeout=15, context=ssl_context) as response:
                        data = response.read()
                        content_type = response.headers.get('Content-Type', 'application/json')
                        
                    self.send_response(200)
                    self.send_header('Content-type', content_type)
                    self.end_headers()
                    self.wfile.write(data)
                except urllib.error.HTTPError as e:
                    try:
                        error_body = e.read()
                    except:
                        error_body = b''
                    self.send_response(e.code)
                    self.send_header('Content-type', 'application/json')
                    self.end_headers()
                    self.wfile.write(json.dumps({"error": f"HTTP {e.code}: {str(e)}"}).encode('utf-8'))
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

    def log_message(self, format, *args):
        # Only show errors
        pass

print("啟動本地代理伺服器 (SSL 憑證驗證已停用，以相容 TWSE/TPEX)...")
print(f"請在瀏覽器中開啟: http://localhost:{PORT}")
print("按 Ctrl+C 關閉伺服器")

try:
    with socketserver.TCPServer(("", PORT), ProxyHTTPRequestHandler) as httpd:
        httpd.serve_forever()
except OSError as e:
    print(f"啟動失敗: 連接埠 {PORT} 已被占用，請稍後再試或關閉其他程式。")
    input("按 Enter 鍵結束...")
