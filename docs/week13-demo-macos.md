# F. Kịch bản demo chi tiết trên macOS

Trạng thái: đã kiểm tra cú pháp zsh; **chưa thực thi full stack** vì Docker không khởi động được trong môi trường audit. Script không phải log test đã đạt. API tạm trong audit đã dừng; các endpoint DB bên dưới chỉ hoạt động sau khi chuẩn bị xong môi trường.

## 1. Chuẩn bị

Cần Docker Desktop hoạt động (`docker info` thành công), Node.js24, npm, Python3, curl, Git và Chrome. Trên máy audit Docker.app có lỗi thiếu executable; cần người quản trị/máy demo khôi phục cài đặt. Không dùng backend `legacy/server.py` hoặc giữ service khác ở cổng8000 khi demo.

```zsh
cd /Users/dung.ngo/PycharmProjects/shopee-extension
node --version                 # mục tiêu v24.x
npm --version
docker info
git rev-parse HEAD
```

Nếu clone mới, dùng repository URL https://github.com/laiquanghai2k6/shopee-extension rồi chuyển vào thư mục tương ứng. Không giả định tài khoản GitHub CLI của máy audit còn đăng nhập hợp lệ.

Tạo `.env` chỉ khi chưa tồn tại, không in bí mật. Cấu hình dưới đây dành cho **demo API qua Swagger**; ID toàn chữ a là giá trị hợp lệ về định dạng, phải thay bằng ID Chrome thực khi demo extension.

```zsh
python3 - <<'PY'
from pathlib import Path
import secrets
p=Path('.env')
if p.exists():
    print('.env đã tồn tại: giữ nguyên, kiểm tra cấu hình bằng trình soạn thảo.')
else:
    p.write_text('POSTGRES_PASSWORD='+secrets.token_hex(24)+'\n'
                 +'JWT_SECRET='+secrets.token_hex(32)+'\n'
                 +'EXTENSION_ID='+'a'*32+'\n')
    p.chmod(0o600)
    print('Đã tạo .env cho demo API; không commit tệp này.')
PY
docker compose config --quiet
```

Không dùng `.env` production. Script dùng Compose project `soa-t13-demo`, volume riêng, DB/Redis publish loopback15432/16379 bằng override của từng lần demo; backend giữ8000. Kiểm tra các cổng này không thuộc tiến trình khác trước chạy. Không thực hiện `down -v` vì sẽ xóa bằng chứng dữ liệu demo.

## 2. Chạy kịch bản có kiểm tra kết quả

```zsh
zsh -n docs/demo-week13-macos.sh
zsh docs/demo-week13-macos.sh
```

Các lệnh chính bên trong script, chạy tuần tự:

```zsh
# dc là hàm docker compose với project và override của script.
dc config --quiet
dc up -d postgres redis
dc build backend worker
dc exec -T postgres pg_isready -U app -d reviews
dc run --rm --no-deps backend node dist/migrate.js
# Chạy lần hai để kiểm tra runner không apply trùng migration.
dc run --rm --no-deps backend node dist/migrate.js
dc up -d backend worker
curl -fsS http://localhost:8000/readyz
dc exec -T backend node dist/seed.js
dc exec -T postgres psql -U app -d reviews -c 'SELECT name FROM schema_migrations;'
```

`dc` chỉ tồn tại trong script; không dán riêng các dòng này vào shell mới. Muốn thao tác stack sau script, dùng `docker compose -p soa-t13-demo -f docker-compose.yml ...`; với thao tác cần override ports thêm `-f output/demo-evidence/<run-id>/compose-ports.yml` sau `-f docker-compose.yml`. SQL và exec không cần override ports. Lệnh dừng không xóa volume:

```zsh
docker compose -p soa-t13-demo -f docker-compose.yml stop
```

Để xem Prometheus/Grafana ngoài phần demo chính:

```zsh
docker compose -p soa-t13-demo -f docker-compose.yml up -d --no-deps prometheus grafana
```

Mở http://localhost:9090 và http://localhost:3000; cấu hình Grafana data source `http://prometheus:9090`. Không báo p95 đã đạt khi chưa có tải và số đo.

## 3. Thứ tự API, input và bằng chứng

Response mong đợi dưới đây suy ra từ code; chỉ file do script tạo sau khi chạy thật mới là evidence. `BASE=http://localhost:8000`; prefix `/api/v1`.

| Bước | Method/endpoint và input | Mong đợi | Cách kiểm tra |
| --- | --- | --- | --- |
| 0 | GET /readyz, không body | 200 status=ok | ready.json; containers.txt; DB/Redis healthy |
| 1 | POST /auth/register với email mới/password; POST /auth/login cùng account | 201/200; token và user không có password_hash | register/login response đã che access_token; users SELECT |
| 2 | POST /reviews/ingest; JWT; body đầy đủ ở workflow, ID số mới, key mới | 202 accepted1,duplicated0 | ingest-input.json; ingest.json; before.sql.txt/after-ingest.sql.txt |
| 2b | POST ingest cùng key/payload, rồi key mới/cùng rating | Replay trả response cũ; key mới accepted0,duplicated1 | ingest-replay.json, ingest-duplicate.json; số row không tăng |
| 3 | GET /products/{ITEM_ID}/reviews?limit=1; JWT | 200, đúng rating_id, next_cursor=null khi chỉ1 row | list.json so với SQL |
| 4 | POST /products/{ITEM_ID}/analyses; không body; JWT/key mới | 202, UUID, queued, Location | create-analysis.json và headers |
| 5 | GET /analyses/{id}; JWT chủ sở hữu | 200, queued/running rồi done | analysis-N.json, after-analysis.sql.txt, worker log |
| 6 | GET reviews không token | 401 problem+json | missing-token.json/headers |
| 7 | Tạo tài khoản2; GET cùng analysis bằng token2 | 403, khác owner | forbidden.json/headers; không đổi dữ liệu |
| 8 | POST ingest JWT + rating_star6 | 422, không ghi row sai | validation.json; nếu429 thì đợi Retry-After rồi thực hiện lại |

Script dùng curl thật, kiểm tra status và dừng nếu sai; JWT/password chỉ giữ trong thư mục `/private/tmp` quyền riêng và xóa khi thoát. `output/demo-evidence/<run-id>/` lưu response đã che token, SQL snapshots, headers, commit và log. Không bật `set -x` hay chụp raw token. Nếu script dừng do rate limit, đọc Retry-After, đợi rồi chạy lại với run-id mới; không chỉnh ảnh429 thành422.

## 4. Trình diễn bằng Swagger (phần bắt buộc trên lớp)

```zsh
open http://localhost:8000/docs
```

1. POST register hoặc login, giữ token trong phiên cá nhân; không đưa token vào slide.
2. Bấm **Authorize**, nhập Bearer token theo UI.
3. POST ingest với input từ file `ingest-input.json` của lần demo; dùng Idempotency-Key mới nếu muốn thêm/cập nhật theo payload mới. Swagger runtime chưa khai header này, có thể demo ingest không key hoặc dùng curl cho phần idempotency; ghi rõ hạn chế UI.
4. GET reviews cùng item_id, đối chiếu SQL. POST create analysis, copy ID/Location, GET đến done.
5. Bỏ Authorize để có401; hoặc đổi token tài khoản2 để có403. Chụp status/body thật, che thông tin xác thực.

Tối thiểu register → ingest → list tương tác `users`, `products`, `reviews`, đủ3 thao tác API liên quan khi DB thật. Luồng mở rộng thêm create/poll analysis chứng minh Redis/worker. Không lấy response ví dụ trong báo cáo để thay cho demo.

SQL kiểm tra trực tiếp trong terminal (thay ID bằng chuỗi số từ input thật):

```zsh
docker compose -p soa-t13-demo -f docker-compose.yml exec -T postgres \
  psql -U app -d reviews -v ON_ERROR_STOP=1 \
  -c "SELECT p.item_id,r.rating_id,r.comment FROM products p JOIN reviews r ON r.product_id=p.id WHERE p.item_id='<ITEM_ID>';"
docker compose -p soa-t13-demo -f docker-compose.yml exec -T postgres \
  psql -U app -d reviews -v ON_ERROR_STOP=1 \
  -c "SELECT id,owner_id,status,result FROM analyses WHERE id='<ANALYSIS_UUID>';"
```

Trước ingest không có rating mới; sau ingest có đúng1 row; gửi trùng không tăng row; sau worker result/status lưu trong PostgreSQL khớp GET. Mock fake_score0 không phải kết luận review thật/giả.

## 5. Chạy test và build trên macOS

Sau script, DB/Redis của project audit được expose15432/16379; không dùng nhầm PostgreSQL sẵn ở5432. Trong shell mới từ repo root:

```zsh
# Dữ liệu test tạo trong DB demo riêng; không dùng database production.
export PGHOST=127.0.0.1 PGPORT=15432 PGDATABASE=reviews PGUSER=app
export PGPASSWORD="$(docker compose -p soa-t13-demo -f docker-compose.yml exec -T postgres printenv POSTGRES_PASSWORD)"
# db.ts ưu tiên PGHOST; biến DATABASE_URL dưới đây đáp ứng precondition của E2E.
export DATABASE_URL='postgres://unused:unused@127.0.0.1:15432/reviews'
export REDIS_URL='redis://127.0.0.1:16379'
export JWT_SECRET="$(docker compose -p soa-t13-demo -f docker-compose.yml exec -T backend printenv JWT_SECRET)"
export EXTENSION_ID="$(docker compose -p soa-t13-demo -f docker-compose.yml exec -T backend printenv EXTENSION_ID)"
mkdir -p output/demo-test-logs
(cd backend && npm install --no-package-lock && npm run db:migrate && npm run lint && npm test && npm run build) \
  > output/demo-test-logs/backend.log 2>&1
(cd extension && npm ci && npm run lint && npm run build) \
  > output/demo-test-logs/extension.log 2>&1
unset PGPASSWORD JWT_SECRET
```

Đọc exit code và log, không ghi “đạt” nếu command thất bại. Giữ dependencies/runtime/version và commit trong evidence. Test hiện tại không chờ worker done; bổ sung evidence script hoặc test phù hợp ở đợt sửa source được giao riêng.

## 6. Mở rộng demo Chrome và Google OAuth

```zsh
(cd extension && npm ci && npm run build)
open -a 'Google Chrome' chrome://extensions
```

Bật Developer mode, Load unpacked `extension/dist`, lấy ID thực và điền EXTENSION_ID trong `.env`; sau đó rebuild/recreate backend/worker theo cùng project. Đăng ký/đăng nhập popup, mở sản phẩm Shopee, lấy đánh giá, xác nhận sentCount và phân tích/poll. Lưu video/ảnh nguồn, request và SQL; dữ liệu tự tạo của script chưa chứng minh extension thu thập review Shopee.

Google OAuth cần client Chrome Extension đúng ID, consent/test users, GOOGLE_CLIENT_ID phía backend và VITE_GOOGLE_CLIENT_ID trong `extension/.env.local` khi build. Chưa thử thật Google trong audit; không đưa access token/client secret vào evidence. HttpAiClient cần cấu hình truyền AI_SERVICE_URL/TOKEN vào worker; Compose hiện chưa có wiring này, ghi là việc cần sửa thay vì chỉ thêm .env rồi tuyên bố AI đã chạy.
