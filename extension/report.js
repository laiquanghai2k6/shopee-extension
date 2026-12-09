/* report.js - dựng + hiển thị báo cáo phân tích review (không gọi AI, thuần code).
   Dùng được trong Node (backend) lẫn trình duyệt/extension.
   buildReport(analysis) -> report (số liệu đã tính %, nhận định, cảnh báo)
   renderReport(report)  -> chuỗi HTML */
(function (root) {
  const nf = new Intl.NumberFormat('vi-VN');
  const num = (n) => nf.format(n);
  const pct = (n, d) => (d ? Math.round((n / d) * 1000) / 10 : 0);
  const fp = (v) => v.toLocaleString('vi-VN', { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + '%';
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const MIN_MENTIONS = 30; // khía cạnh ít hơn ngưỡng này thì không dùng để kết luận mạnh/yếu

  function aspectRow(a) {
    return { label: a.label, total: a.total,
      pos: a.pos, neu: a.neu, neg: a.neg,
      posPct: pct(a.pos, a.total), neuPct: pct(a.neu, a.total), negPct: pct(a.neg, a.total) };
  }

  function verdict(p, n) {
    if (n >= 20) return 'Thiên về tiêu cực';
    if (p >= 50 && n < 10) return 'Tích cực';
    if (p > n * 2) return 'Trung tính, thiên về tích cực';
    return 'Trung tính';
  }

  function buildReport(a) {
    const s = a.sentiment, sc = a.scope;
    const base = s.positive + s.neutral + s.negative + (s.insufficient || 0);
    const warnings = [];
    if (base !== sc.analyzed) warnings.push(`Tổng cảm xúc (${base}) khác số review phân tích (${sc.analyzed}).`);
    if (a.integrity && a.integrity.flaggedBase && a.integrity.flaggedBase !== sc.analyzed)
      warnings.push(`Mục kiểm tra dùng mẫu ${a.integrity.flaggedBase}, khác ${sc.analyzed}.`);

    const p = pct(s.positive, base), n = pct(s.negative, base), u = pct(s.neutral, base);
    const aspects = a.aspects.map(aspectRow);
    const reliable = aspects.filter((x) => x.total >= MIN_MENTIONS);
    const best = [...reliable].sort((x, y) => y.posPct - x.posPct || y.total - x.total)[0];
    const worstNeg = [...reliable].filter((x) => x.neg > 0);
    const mostNegCount = [...worstNeg].sort((x, y) => y.neg - x.neg)[0];
    const mostNegRate = [...worstNeg].sort((x, y) => y.negPct - x.negPct)[0];

    const notes = [];
    const starTotal = Object.values(sc.stars || {}).reduce((x, y) => x + y, 0);
    const topStar = Object.entries(sc.stars || {}).sort((x, y) => y[1] - x[1])[0];
    if (topStar && pct(topStar[1], starTotal) >= 70)
      notes.push(`${topStar[0]}★ chiếm ${fp(pct(topStar[1], starTotal))} số review thu thập.`);

    const ig = a.integrity || { flagged: 0, signals: [], groups: [] };
    return {
      title: a.title || 'Báo cáo phân tích đánh giá sản phẩm',
      scope: { ...sc, analyzedPct: pct(sc.analyzed, sc.collected) },
      sentiment: { positive: s.positive, neutral: s.neutral, negative: s.negative, insufficient: s.insufficient || 0,
        posPct: p, neuPct: u, negPct: n, insufficientPct: pct(s.insufficient || 0, base),
        verdict: base === (s.insufficient || 0) ? 'Chưa đủ thông tin' : verdict(p, n) },
      notes,
      aspects,
      productAspects: (a.productAspects || []).map(aspectRow),
      highlights: {
        strongest: best && { label: best.label, text: `${best.label} được đánh giá tốt nhất (${fp(best.posPct)} tích cực, ${num(best.total)} lượt đề cập).` },
        mostNegativeCount: mostNegCount && { label: mostNegCount.label, text: `${mostNegCount.label} có nhiều ý kiến tiêu cực nhất (${num(mostNegCount.neg)} lượt).` },
        mostNegativeRate: mostNegRate && mostNegRate.label !== (mostNegCount && mostNegCount.label)
          ? { label: mostNegRate.label, text: `${mostNegRate.label} có tỷ lệ tiêu cực cao nhất (${fp(mostNegRate.negPct)}).` } : null,
      },
      issues: a.issues || [],
      integrity: { flagged: ig.flagged, flaggedPct: pct(ig.flagged, sc.analyzed),
        signals: ig.signals, groups: ig.groups || [], offTopic: a.offTopic || 0,
        offTopicPct: pct(a.offTopic || 0, sc.analyzed) },
      samples: a.samples || {},
      warnings,
    };
  }

  const CSS = `.rv{font:14px/1.55 system-ui,sans-serif;color:#1f2937;max-width:760px;margin:auto}
.rv h2{font-size:15px;margin:22px 0 8px;padding-bottom:4px;border-bottom:1px solid #e5e7eb}
.rv h1{font-size:19px;margin:0 0 4px}.rv .muted{color:#6b7280;font-size:12.5px}
.rv .table-wrap{overflow-x:auto}.rv table{width:100%;border-collapse:collapse;font-size:12px}.rv th,.rv td{padding:6px 5px;border-bottom:1px solid #f0f0f0;text-align:left;overflow-wrap:anywhere}
.rv th{color:#6b7280;font-weight:600}.rv td.n,.rv th.n{text-align:right}
.rv .bar{display:flex;height:10px;border-radius:5px;overflow:hidden;background:#eee;margin:8px 0}
.rv .bar i{display:block}.rv .p{background:#16a34a}.rv .u{background:#9ca3af}.rv .g{background:#dc2626}.rv .i{background:#f2d48f}
.rv .verdict{font-size:16px;font-weight:600}.rv .note{background:#f9fafb;border-left:3px solid #d1d5db;padding:6px 10px;margin:8px 0;font-size:13px}
.rv .warn{background:#fffbeb;border-left-color:#f59e0b}.rv blockquote{margin:4px 0;padding-left:10px;border-left:3px solid #e5e7eb;color:#374151}`;

  function table(head, rows) {
    return `<div class="table-wrap"><table><thead><tr>${head.map((h, i) => `<th class="${i ? 'n' : ''}">${h}</th>`).join('')}</tr></thead><tbody>${rows
      .map((r) => `<tr>${r.map((c, i) => `<td class="${i ? 'n' : ''}">${c}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
  }
  const cell = (c, p) => `${num(c)} (${fp(p)})`;
  const aspRows = (list) => list.map((x) => [esc(x.label), num(x.total), cell(x.pos, x.posPct), cell(x.neu, x.neuPct), cell(x.neg, x.negPct)]);

  function renderReport(r) {
    const s = r.sentiment, sc = r.scope, ig = r.integrity, h = r.highlights;
    let o = `<style>${CSS}</style><div class="rv"><h1>${esc(r.title)}</h1>`;
    o += `<div class="muted">Số liệu chỉ phản ánh mẫu đã thu thập${sc.perStarCap ? `, tối đa ${num(sc.perStarCap)} review mỗi mức sao` : ''}.</div>`;
    r.warnings.forEach((w) => (o += `<div class="note warn">⚠ ${esc(w)}</div>`));

    o += `<h2>1. Phạm vi dữ liệu</h2>` + table(['Hạng mục', 'Số lượng'], [
      ...(sc.requested === undefined ? [] : [['Review yêu cầu', num(sc.requested)]]),
      ['Review thu thập', num(sc.collected)],
      ['Review được phân tích', `${num(sc.analyzed)} (${fp(sc.analyzedPct)})`],
      ['Bỏ qua do không có nội dung', num(sc.skippedEmpty)],
      ['Loại do không phù hợp', num(sc.excluded)]]);
    if (sc.stars) o += `<p class="muted">Phân bố số sao trong mẫu: ${Object.keys(sc.stars).sort((a, b) => b - a).map((k) => `${esc(k)}★ ${num(sc.stars[k])}`).join(' · ')}</p>`;

    o += `<h2>2. Tổng quan cảm xúc</h2><div class="verdict">${esc(s.verdict)}</div>
<div class="bar"><i class="p" style="width:${s.posPct}%"></i><i class="u" style="width:${s.neuPct}%"></i><i class="g" style="width:${s.negPct}%"></i><i class="i" style="width:${s.insufficientPct}%"></i></div>`
      + table(['Nhóm', 'Số review', 'Tỷ lệ'], [
        ['Tích cực', num(s.positive), fp(s.posPct)], ['Trung tính', num(s.neutral), fp(s.neuPct)], ['Tiêu cực', num(s.negative), fp(s.negPct)],
        ['Chưa đủ thông tin', num(s.insufficient), fp(s.insufficientPct)]]);
    r.notes.forEach((t) => (o += `<div class="note">${esc(t)}</div>`));

    o += `<h2>3. Cảm xúc theo khía cạnh</h2>` + table(['Khía cạnh', 'Lượt đề cập', 'Tích cực', 'Trung tính', 'Tiêu cực'], aspRows(r.aspects));
    if (r.productAspects.length) o += `<p class="muted">Khía cạnh riêng của ngành hàng</p>` + table(['Khía cạnh', 'Lượt đề cập', 'Tích cực', 'Trung tính', 'Tiêu cực'], aspRows(r.productAspects));
    o += `<p class="muted">Một review có thể đề cập nhiều khía cạnh nên tổng lượt đề cập có thể lớn hơn số review.</p>`;
    [h.strongest, h.mostNegativeCount, h.mostNegativeRate].filter(Boolean).forEach((x) => (o += `<div>• ${esc(x.text)}</div>`));

    if (r.issues.length) o += `<h2>4. Vấn đề người mua phản ánh</h2>` + r.issues.map((i) => `<div>• <b>${esc(i.aspect)}:</b> ${esc(i.text)}</div>`).join('');

    o += `<h2>5. Dấu hiệu cần kiểm tra</h2><p>${num(ig.flagged)}/${num(sc.analyzed)} review (${fp(ig.flaggedPct)}) có dấu hiệu cần kiểm tra.</p>`;
    if (ig.signals.length) o += table(['Dấu hiệu', 'Số review'], ig.signals.map((x) => [esc(x.label), num(x.count)]));
    if (ig.groups.length) o += `<p class="muted">Nhóm nội dung trùng lặp nổi bật</p>` + table(['Số bản sao', 'Nội dung đại diện'], ig.groups.map((g) => [num(g.copies), esc(g.summary)]));
    if (ig.offTopic) o += `<p>Nghi lạc đề: ${num(ig.offTopic)}/${num(sc.analyzed)} review (${fp(ig.offTopicPct)}).</p>`;

    const sm = r.samples;
    if (Object.values(sm).some((group) => group.length)) {
      o += `<h2>6. Review tiêu biểu</h2>`;
      [['Tích cực', sm.positive], ['Trung tính', sm.neutral], ['Tiêu cực', sm.negative], ['Chưa đủ thông tin', sm.insufficient]].forEach(([t, l]) => {
        if (l && l.length) o += `<b>${t}</b>` + l.map((x) => `<blockquote>${esc(x)}</blockquote>`).join('');
      });
    }
    return o + '</div>';
  }

  const api = { buildReport, renderReport };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.ReviewReport = api;
})(typeof self !== 'undefined' ? self : this);
