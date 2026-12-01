function getIds() {
  const m = location.pathname.match(/i\.(\d+)\.(\d+)/);
  return m ? { shopid: m[1], itemid: m[2] } : null;
}

function ensureButton() {
  let btn = document.getElementById("sra-btn");
  const ids = getIds();
  if (!ids) { btn?.remove(); return; }   // không phải trang sản phẩm
  if (btn) return;

  btn = document.createElement("button");
  btn.id = "sra-btn";
  btn.textContent = "Lấy đánh giá";
  Object.assign(btn.style, {
    position: "fixed", right: "20px", bottom: "160px", zIndex: 2147483647,
    padding: "10px 16px", background: "#0a7cff", color: "#fff", border: 0,
    borderRadius: "6px", cursor: "pointer", fontSize: "14px"
  });
  document.body.appendChild(btn);

  btn.onclick = () => {
    const cur = getIds();
    if (!cur) return;
    btn.textContent = "Đang lấy đánh giá...";
    window.postMessage({ type: "SRA_FETCH", ...cur, max: 200 }, "*");
  };
}

window.addEventListener("message", (e) => {
  if (e.source !== window || e.data?.type !== "SRA_RESULT") return;
  const btn = document.getElementById("sra-btn");
  if (!btn) return;

  if (!e.data.ok) {
    btn.textContent = "Lỗi: " + e.data.error;
    console.error("Lỗi lấy review:", e.data.error);
    return;
  }

  const ratings = e.data.ratings;
  const ids = getIds();
  console.log("Số review:", ratings.length, ratings[0]);
  btn.textContent = `Đã lấy ${ratings.length} review, đang gửi...`;

  chrome.runtime.sendMessage({ type: "SEND_LOCAL", ...ids, ratings }, (resp) => {
    btn.textContent = resp?.ok
      ? `Đã gửi ${ratings.length} review về server`
      : "Lỗi gửi server (đã chạy server.py chưa?)";
    console.log("Server trả về:", resp);
  });
});

ensureButton();
setInterval(ensureButton, 1000);   // bắt chuyển trang kiểu SPA