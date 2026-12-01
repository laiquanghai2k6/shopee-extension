import json, os, time
from http.server import BaseHTTPRequestHandler, HTTPServer

os.makedirs("received", exist_ok=True)

class Handler(BaseHTTPRequestHandler):
    def _cors(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.send_header("Access-Control-Allow-Methods", "POST, OPTIONS")

    def do_OPTIONS(self):
        self.send_response(204); self._cors(); self.end_headers()

    def do_POST(self):
        if self.path != "/collect":
            self.send_response(404); self.end_headers(); return
        body = self.rfile.read(int(self.headers.get("Content-Length", 0)))
        data = json.loads(body)
        ratings = data.get("ratings", [])

        print(f"\n=== Nhận dữ liệu: shopid={data.get('shopid')} itemid={data.get('itemid')} | {len(ratings)} review ===")
        for r in ratings[:5]:
            print(f"  [{r.get('rating_star')}★] {(r.get('comment') or '')[:80]}")
        if ratings:
            print("  Field của review đầu tiên:", list(ratings[0].keys()))

        fname = f"received/{data.get('itemid')}_{int(time.time())}.json"
        with open(fname, "w", encoding="utf-8") as f:
            json.dump(data, f, ensure_ascii=False, indent=2)
        print("  Đã lưu:", fname)

        self.send_response(200); self._cors()
        self.send_header("Content-Type", "application/json"); self.end_headers()
        self.wfile.write(json.dumps({"ok": True, "received": len(ratings)}).encode())

if __name__ == "__main__":
    print("Server chạy tại http://localhost:8000  (Ctrl+C để dừng)")
    HTTPServer(("127.0.0.1", 8000), Handler).serve_forever()