import http.server
import socketserver
import urllib.request
import urllib.parse
import urllib.error
import json
import sys
import ssl
import sqlite3
import os
import re
from datetime import datetime

PORT = 8000
DB_PATH = os.path.join(os.path.dirname(__file__), 'chat_history.db')

# ============================================
# SQLite 初始化
# ============================================
def init_db():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    c = conn.cursor()
    c.execute('''
        CREATE TABLE IF NOT EXISTS conversations (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            title TEXT NOT NULL DEFAULT '新對話',
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        )
    ''')
    c.execute('''
        CREATE TABLE IF NOT EXISTS messages (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            conversation_id INTEGER NOT NULL,
            role TEXT NOT NULL,
            content TEXT NOT NULL,
            created_at TEXT NOT NULL,
            FOREIGN KEY (conversation_id) REFERENCES conversations(id) ON DELETE CASCADE
        )
    ''')
    conn.commit()
    conn.close()

def get_db():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    return conn

def now_iso():
    return datetime.now().strftime('%Y-%m-%dT%H:%M:%S')

# ============================================
# SSL Context
# ============================================
ssl_context = ssl.create_default_context()
ssl_context.check_hostname = False
ssl_context.verify_mode = ssl.CERT_NONE

# ============================================
# HTTP Handler
# ============================================
class ProxyHTTPRequestHandler(http.server.SimpleHTTPRequestHandler):

    def end_headers(self):
        self.send_header('Access-Control-Allow-Origin', '*')
        self.send_header('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS')
        self.send_header('Access-Control-Allow-Headers', 'Content-Type')
        super().end_headers()

    def do_OPTIONS(self):
        self.send_response(200)
        self.end_headers()

    def send_json(self, code, data):
        body = json.dumps(data, ensure_ascii=False).encode('utf-8')
        self.send_response(code)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Content-Length', len(body))
        self.end_headers()
        self.wfile.write(body)

    def read_body(self):
        length = int(self.headers.get('Content-Length', 0))
        return json.loads(self.rfile.read(length)) if length else {}

    # ── 路由分發 ──────────────────────────────
    def do_GET(self):
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path

        # TWSE Proxy
        if path in ('/api/twse', '/api/proxy'):
            return self._handle_proxy(parsed.query)

        # 對話清單
        if path == '/api/conversations':
            return self._get_conversations()

        # 單一對話的訊息
        m = re.match(r'^/api/conversations/(\d+)/messages$', path)
        if m:
            return self._get_messages(int(m.group(1)))

        # 靜態檔案
        return super().do_GET()

    def do_POST(self):
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path

        # 新建對話
        if path == '/api/conversations':
            return self._create_conversation()

        # 新增訊息
        m = re.match(r'^/api/conversations/(\d+)/messages$', path)
        if m:
            return self._add_message(int(m.group(1)))

        # 匯入 localStorage 舊資料
        if path == '/api/conversations/import':
            return self._import_conversation()

        self.send_json(404, {'error': 'Not found'})

    def do_PUT(self):
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path

        m = re.match(r'^/api/conversations/(\d+)$', path)
        if m:
            return self._rename_conversation(int(m.group(1)))

        self.send_json(404, {'error': 'Not found'})

    def do_DELETE(self):
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path

        m = re.match(r'^/api/conversations/(\d+)$', path)
        if m:
            return self._delete_conversation(int(m.group(1)))

        self.send_json(404, {'error': 'Not found'})

    # ── TWSE Proxy ────────────────────────────
    def _handle_proxy(self, query):
        params = urllib.parse.parse_qs(query)
        target_url = params.get('url', [''])[0]
        if not target_url:
            return self.send_json(400, {'error': 'Missing url parameter'})
        try:
            req = urllib.request.Request(target_url, headers={
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
                'Accept': 'application/json, text/plain, */*',
                'Accept-Language': 'zh-TW,zh;q=0.9,en;q=0.8',
                'Referer': 'https://www.twse.com.tw/',
                'Origin': 'https://www.twse.com.tw',
            })
            with urllib.request.urlopen(req, timeout=15, context=ssl_context) as response:
                data = response.read()
                content_type = response.headers.get('Content-Type', 'application/json')
            self.send_response(200)
            self.send_header('Content-type', content_type)
            self.end_headers()
            self.wfile.write(data)
        except urllib.error.HTTPError as e:
            self.send_json(e.code, {'error': str(e)})
        except Exception as e:
            self.send_json(500, {'error': str(e)})

    # ── Conversations CRUD ────────────────────
    def _get_conversations(self):
        try:
            conn = get_db()
            rows = conn.execute(
                'SELECT id, title, created_at, updated_at FROM conversations ORDER BY updated_at DESC'
            ).fetchall()
            conn.close()
            self.send_json(200, [dict(r) for r in rows])
        except Exception as e:
            self.send_json(500, {'error': str(e)})

    def _create_conversation(self):
        try:
            body = self.read_body()
            title = body.get('title', '新對話')
            ts = now_iso()
            conn = get_db()
            cur = conn.execute(
                'INSERT INTO conversations (title, created_at, updated_at) VALUES (?, ?, ?)',
                (title, ts, ts)
            )
            conn.commit()
            row = conn.execute('SELECT * FROM conversations WHERE id=?', (cur.lastrowid,)).fetchone()
            conn.close()
            self.send_json(201, dict(row))
        except Exception as e:
            self.send_json(500, {'error': str(e)})

    def _rename_conversation(self, conv_id):
        try:
            body = self.read_body()
            title = body.get('title', '').strip()
            if not title:
                return self.send_json(400, {'error': 'title required'})
            ts = now_iso()
            conn = get_db()
            conn.execute('UPDATE conversations SET title=?, updated_at=? WHERE id=?', (title, ts, conv_id))
            conn.commit()
            row = conn.execute('SELECT * FROM conversations WHERE id=?', (conv_id,)).fetchone()
            conn.close()
            if not row:
                return self.send_json(404, {'error': 'Not found'})
            self.send_json(200, dict(row))
        except Exception as e:
            self.send_json(500, {'error': str(e)})

    def _delete_conversation(self, conv_id):
        try:
            conn = get_db()
            conn.execute('DELETE FROM conversations WHERE id=?', (conv_id,))
            conn.commit()
            conn.close()
            self.send_json(200, {'ok': True})
        except Exception as e:
            self.send_json(500, {'error': str(e)})

    # ── Messages ──────────────────────────────
    def _get_messages(self, conv_id):
        try:
            conn = get_db()
            rows = conn.execute(
                'SELECT id, role, content, created_at FROM messages WHERE conversation_id=? ORDER BY id ASC',
                (conv_id,)
            ).fetchall()
            conn.close()
            self.send_json(200, [dict(r) for r in rows])
        except Exception as e:
            self.send_json(500, {'error': str(e)})

    def _add_message(self, conv_id):
        try:
            body = self.read_body()
            role = body.get('role', 'user')
            content = body.get('content', '')
            ts = now_iso()
            conn = get_db()
            # 確認對話存在
            row = conn.execute('SELECT id FROM conversations WHERE id=?', (conv_id,)).fetchone()
            if not row:
                conn.close()
                return self.send_json(404, {'error': 'Conversation not found'})
            conn.execute(
                'INSERT INTO messages (conversation_id, role, content, created_at) VALUES (?,?,?,?)',
                (conv_id, role, content, ts)
            )
            # 更新 updated_at，自動命名（如果標題還是「新對話」且是第一則 user 訊息）
            if role == 'user':
                title_row = conn.execute('SELECT title FROM conversations WHERE id=?', (conv_id,)).fetchone()
                if title_row and title_row['title'] == '新對話':
                    auto_title = content[:20] + ('...' if len(content) > 20 else '')
                    conn.execute('UPDATE conversations SET title=?, updated_at=? WHERE id=?', (auto_title, ts, conv_id))
                else:
                    conn.execute('UPDATE conversations SET updated_at=? WHERE id=?', (ts, conv_id))
            else:
                conn.execute('UPDATE conversations SET updated_at=? WHERE id=?', (ts, conv_id))
            conn.commit()
            conn.close()
            self.send_json(201, {'ok': True})
        except Exception as e:
            self.send_json(500, {'error': str(e)})

    def _import_conversation(self):
        """匯入前端傳來的 localStorage 舊對話"""
        try:
            body = self.read_body()
            messages = body.get('messages', [])
            if not messages:
                return self.send_json(400, {'error': 'No messages'})
            ts = now_iso()
            # 自動標題：第一則 user 訊息
            first_user = next((m['content'] for m in messages if m['role'] == 'user'), '匯入對話')
            title = first_user[:20] + ('...' if len(first_user) > 20 else '')
            conn = get_db()
            cur = conn.execute(
                'INSERT INTO conversations (title, created_at, updated_at) VALUES (?,?,?)',
                (title, ts, ts)
            )
            conv_id = cur.lastrowid
            for msg in messages:
                conn.execute(
                    'INSERT INTO messages (conversation_id, role, content, created_at) VALUES (?,?,?,?)',
                    (conv_id, msg.get('role', 'user'), msg.get('content', ''), ts)
                )
            conn.commit()
            row = conn.execute('SELECT * FROM conversations WHERE id=?', (conv_id,)).fetchone()
            conn.close()
            self.send_json(201, dict(row))
        except Exception as e:
            self.send_json(500, {'error': str(e)})

    def log_message(self, format, *args):
        pass  # 靜音 access log

# ============================================
# 啟動
# ============================================
init_db()
print("✅ SQLite 資料庫已就緒：", DB_PATH)
print("🚀 啟動本地代理伺服器 (SSL 憑證驗證已停用)...")
print(f"📡 請在瀏覽器中開啟: http://localhost:{PORT}")
print("⌨️  按 Ctrl+C 關閉伺服器")

try:
    with socketserver.TCPServer(("", PORT), ProxyHTTPRequestHandler) as httpd:
        httpd.serve_forever()
except OSError as e:
    print(f"❌ 啟動失敗: 連接埠 {PORT} 已被占用，請稍後再試或關閉其他程式。")
    input("按 Enter 鍵結束...")
