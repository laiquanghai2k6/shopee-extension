#!/bin/zsh
# Kịch bản có điều kiện; chỉ tạo evidence từ response/SQL thực, chưa chạy full stack trong audit.
set -euo pipefail
cd "${0:A:h:h}"
command -v docker >/dev/null
command -v curl >/dev/null
command -v python3 >/dev/null
[[ -f .env ]] || { print -u2 'Cần cấu hình .env theo week13-demo-macos.md'; exit 1; }
docker info >/dev/null
umask 077
RUN_ID="$(date +%Y%m%d-%H%M%S)-$$"
PRIVATE_DIR="$(mktemp -d /private/tmp/soa-t13-demo.XXXXXX)"
EVIDENCE_DIR="$PWD/output/demo-evidence/$RUN_ID"
mkdir -p "$EVIDENCE_DIR"
trap 'rm -rf "$PRIVATE_DIR"' EXIT
DEMO_OVERRIDE="$EVIDENCE_DIR/compose-ports.yml"
cat > "$DEMO_OVERRIDE" <<'YAML'
services:
  postgres:
    ports: ["127.0.0.1:15432:5432"]
  redis:
    ports: ["127.0.0.1:16379:6379"]
YAML
dc() { docker compose -p soa-t13-demo -f "$PWD/docker-compose.yml" -f "$DEMO_OVERRIDE" "$@"; }
# Dùng project/volume riêng. Không dùng down -v hoặc sửa database sẵn có.
dc config --quiet
dc up -d postgres redis
dc build backend worker
# Lệnh migrate retry chờ PostgreSQL healthy, không coi compose up là DB sẵn sàng.
for attempt in {1..30}; do
  if dc exec -T postgres pg_isready -U app -d reviews >/dev/null 2>&1; then break; fi
  sleep 1
done
dc exec -T postgres pg_isready -U app -d reviews
dc run --rm --no-deps backend node dist/migrate.js > "$EVIDENCE_DIR/migrate.log" 2>&1
dc run --rm --no-deps backend node dist/migrate.js > "$EVIDENCE_DIR/migrate-repeat.log" 2>&1
dc up -d backend worker
for attempt in {1..30}; do
  if curl -fsS --max-time 2 http://localhost:8000/readyz > "$PRIVATE_DIR/ready.json" 2>/dev/null; then break; fi
  sleep 1
done
curl -fsS --max-time 5 http://localhost:8000/readyz > "$EVIDENCE_DIR/ready.json"
dc exec -T backend node dist/seed.js > "$EVIDENCE_DIR/seed.log" 2>&1
dc exec -T postgres psql -U app -d reviews -v ON_ERROR_STOP=1 -c "SELECT name, applied_at FROM schema_migrations ORDER BY name; SELECT item_id,name FROM products WHERE item_id='67890'; SELECT rating_id,rating_star FROM reviews WHERE rating_id='1000001';" > "$EVIDENCE_DIR/schema-seed.txt"
git rev-parse HEAD > "$EVIDENCE_DIR/commit.txt"
dc ps > "$EVIDENCE_DIR/containers.txt"
BASE='http://localhost:8000'
ITEM_ID="$(python3 -c 'import time; print(time.time_ns()//1000)')"
RATING_ID="$(python3 -c 'import time; print(time.time_ns())')"
EMAIL="demo-$RUN_ID@example.com"
PASSWORD="$(python3 -c 'import secrets; print(secrets.token_hex(16))')"
python3 - "$EMAIL" "$PASSWORD" "$PRIVATE_DIR/register-input.json" <<'PY'
import json,sys
json.dump({'email':sys.argv[1],'password':sys.argv[2]},open(sys.argv[3],'w'))
PY
redact_json() {
  python3 - "$1" "$2" <<'PY'
import json,sys
from pathlib import Path
s=Path(sys.argv[1]).read_text()
try:d=json.loads(s)
except ValueError:d={'raw_response':s}
def redact(x):
 if isinstance(x,dict):return {k:('[REDACTED]' if k.lower() in ['access_token','password','authorization','id_token','jwt'] else redact(v)) for k,v in x.items()}
 if isinstance(x,list):return [redact(v) for v in x]
 return x
Path(sys.argv[2]).write_text(json.dumps(redact(d),ensure_ascii=False,indent=2))
PY
}
api() {
  local label="$1" expected="$2" method="$3" req_path="$4" bearer="${5:-}" body_file="${6:-}" idem_key="${7:-}"
  local http_code
  local -a req_args
  req_args=(-sS --max-time 15 -D "$EVIDENCE_DIR/$label.headers.txt" -o "$PRIVATE_DIR/$label.json" -w '%{http_code}' -X "$method" "$BASE$req_path")
  [[ -z "$bearer" ]] || req_args+=(-H "Authorization: Bearer $bearer")
  [[ -z "$body_file" ]] || req_args+=(-H 'Content-Type: application/json' --data-binary "@$body_file")
  [[ -z "$idem_key" ]] || req_args+=(-H "Idempotency-Key: $idem_key")
  http_code="$(curl "${req_args[@]}")"
  redact_json "$PRIVATE_DIR/$label.json" "$EVIDENCE_DIR/$label.json"
  print "$label $method $req_path HTTP=$http_code EXPECTED=$expected" | tee -a "$EVIDENCE_DIR/steps.log"
  [[ "$http_code" == "$expected" ]] || { print -u2 "Dừng: xem $EVIDENCE_DIR/$label.json"; exit 1; }
}
db_snapshot() {
 dc exec -T postgres psql -U app -d reviews -v ON_ERROR_STOP=1 -c "SELECT p.item_id,r.rating_id,r.rating_star,r.comment FROM products p JOIN reviews r ON r.product_id=p.id WHERE p.item_id='$ITEM_ID'; SELECT a.id,a.status,a.result FROM analyses a JOIN products p ON a.product_id=p.id WHERE p.item_id='$ITEM_ID';" > "$EVIDENCE_DIR/$1.sql.txt"
}
db_snapshot before
api register 201 POST /api/v1/auth/register '' "$PRIVATE_DIR/register-input.json"
TOKEN="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["access_token"])' "$PRIVATE_DIR/register.json")"
# Tạo login input riêng; raw JWT chỉ giữ trong private dir.
python3 - "$EMAIL" "$PASSWORD" "$PRIVATE_DIR/login-input.json" <<'PY'
import json,sys
json.dump({'email':sys.argv[1],'password':sys.argv[2]},open(sys.argv[3],'w'))
PY
api login 200 POST /api/v1/auth/login '' "$PRIVATE_DIR/login-input.json"
python3 - "$ITEM_ID" "$RATING_ID" "$PRIVATE_DIR/ingest-input.json" <<'PY'
import json,sys,time
r={'shop_id':'12345','item_id':sys.argv[1],'rating_id':sys.argv[2],'rating_star':5,'comment':'Đóng gói tốt - dữ liệu demo','author_username':'demo-buyer','ctime':int(time.time()),'has_media':False,'like_count':0,'variation':None}
json.dump({'reviews':[r]},open(sys.argv[3],'w'),ensure_ascii=False)
PY
cp "$PRIVATE_DIR/ingest-input.json" "$EVIDENCE_DIR/ingest-input.json"
api ingest 202 POST /api/v1/reviews/ingest "$TOKEN" "$PRIVATE_DIR/ingest-input.json" "ingest-$RUN_ID"
python3 - "$PRIVATE_DIR/ingest.json" <<'PY'
import json,sys
assert json.load(open(sys.argv[1]))=={'accepted':1,'duplicated':0},'Expected first insert'
PY
api ingest-replay 202 POST /api/v1/reviews/ingest "$TOKEN" "$PRIVATE_DIR/ingest-input.json" "ingest-$RUN_ID"
api ingest-duplicate 202 POST /api/v1/reviews/ingest "$TOKEN" "$PRIVATE_DIR/ingest-input.json" "duplicate-$RUN_ID"
python3 - "$PRIVATE_DIR/ingest-duplicate.json" <<'PY'
import json,sys
assert json.load(open(sys.argv[1]))=={'accepted':0,'duplicated':1},'Expected duplicate'
PY
api list 200 GET "/api/v1/products/$ITEM_ID/reviews?limit=1" "$TOKEN"
python3 - "$PRIVATE_DIR/list.json" "$RATING_ID" <<'PY'
import json,sys
r=json.load(open(sys.argv[1]));assert r['data'][0]['rating_id']==sys.argv[2] and r['next_cursor'] is None
PY
db_snapshot after-ingest
api create-analysis 202 POST "/api/v1/products/$ITEM_ID/analyses" "$TOKEN" '' "analysis-$RUN_ID"
ANALYSIS_ID="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["id"])' "$PRIVATE_DIR/create-analysis.json")"
for attempt in {1..20}; do
 api "analysis-$attempt" 200 GET "/api/v1/analyses/$ANALYSIS_ID" "$TOKEN"
 JOB_STATE="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["status"])' "$PRIVATE_DIR/analysis-$attempt.json")"
 [[ "$JOB_STATE" != failed ]] || { print -u2 'Worker failed'; exit 1; }
 [[ "$JOB_STATE" != done ]] || break
 sleep 1
done
[[ "$JOB_STATE" == done ]] || { print -u2 'Chưa done sau 20 lượt; giữ log, không báo pass'; exit 1; }
db_snapshot after-analysis
api missing-token 401 GET "/api/v1/products/$ITEM_ID/reviews"
python3 - "$PRIVATE_DIR/second-input.json" "$RUN_ID" "$PASSWORD" <<'PY'
import json,sys
json.dump({'email':'second-'+sys.argv[2]+'@example.com','password':sys.argv[3]},open(sys.argv[1],'w'))
PY
api second-register 201 POST /api/v1/auth/register '' "$PRIVATE_DIR/second-input.json"
SECOND_TOKEN="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["access_token"])' "$PRIVATE_DIR/second-register.json")"
api forbidden 403 GET "/api/v1/analyses/$ANALYSIS_ID" "$SECOND_TOKEN"
python3 - "$PRIVATE_DIR/ingest-input.json" "$PRIVATE_DIR/invalid-input.json" <<'PY'
import json,sys
v=json.load(open(sys.argv[1]));v['reviews'][0]['rating_star']=6
json.dump(v,open(sys.argv[2],'w'),ensure_ascii=False)
PY
api validation 422 POST /api/v1/reviews/ingest "$TOKEN" "$PRIVATE_DIR/invalid-input.json"
dc logs --no-color backend worker > "$EVIDENCE_DIR/backend-worker.log"
curl -fsS --max-time 5 "$BASE/docs-json" > "$EVIDENCE_DIR/swagger.json"
print "Đã ghi response và SQL thật tại $EVIDENCE_DIR"
print 'Mở http://localhost:8000/docs để lặp lại luồng trong Swagger và chụp màn hình.'
print 'Container demo được giữ để trình bày. Dừng bằng docker compose -p soa-t13-demo stop.'
