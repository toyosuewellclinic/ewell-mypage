// 検査結果を項目ごとに表示する画面と、項目ごとの解説画面 (bead clinic-servers-g5xu)。
// データ (1 報告書) の形:
//   { document_id, sample_date, report_date, has_pdf,
//     items: [{ seq, kind: "num"|"qual"|"allergen", name, value_text, value_num, value_op, unit,
//               ref_text, ref_low, ref_high, direction: "H"|"L"|null, is_abnormal, allergen_class, is_pending }],
//     history: { [name]: [{ sample_date, value_num, value_text, direction, allergen_class }] } }  // 公開済みの過去分のみ
// 文字は textContent でだけ入れる (innerHTML に検査値を入れない)。
(function () {
  "use strict";
  const G = window.LabGuide;
  const SVG_NS = "http://www.w3.org/2000/svg";

  let ctx = null;      // { show(id), openPdf(documentId, btn, title), $ }
  let current = null;  // 表示中の報告書
  let onlyAbnormal = false;

  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  function svg(tag, attrs) {
    const e = document.createElementNS(SVG_NS, tag);
    for (const k in attrs) e.setAttribute(k, attrs[k]);
    return e;
  }
  function fmtDate(iso) {
    const [y, m, d] = iso.split("-").map(Number);
    return `${y}年${m}月${d}日`;
  }
  function fmtShort(iso) {
    const [y, m, d] = iso.split("-").map(Number);
    return `${String(y).slice(2)}/${m}/${d}`;
  }
  function fmtNum(n) {
    if (n == null) return "";
    return String(n);
  }

  function categoryOf(item) {
    if (item.kind === "allergen") return "allergen";
    const g = G.lookup(item.name);
    return g ? g.cat : (item.kind === "qual" ? "infection_or_other" : "other");
  }
  function titleOf(item) {
    const g = G.lookup(item.name);
    if (g && g.title) return g.title;
    const a = item.kind === "allergen" ? G.allergenInfo(item.name) : null;
    if (a && a.title) return a.title;
    return item.name;
  }

  // ---- 範囲バー -------------------------------------------------------------
  // 一般の数値: 基準範囲を中央の帯にして、値の位置に丸印。上下だけの基準 (〜以下 / 〜以上) は片側に寄せる
  // 帯の外は基準範囲の幅を物差しにして端まで伸ばす (それ以上は端に止めて「›」を付ける)
  function numericLayout(item) {
    const lo = item.ref_low, hi = item.ref_high, v = item.value_num;
    if (v == null || (lo == null && hi == null)) return null;
    let band, pos;
    if (lo != null && hi != null) {
      band = [25, 75];
      const w = hi - lo || 1;
      if (v < lo) pos = 25 - 25 * Math.min(1, (lo - v) / w);
      else if (v > hi) pos = 75 + 25 * Math.min(1, (v - hi) / w);
      else pos = 25 + 50 * ((v - lo) / w);
    } else if (hi != null) {
      band = [0, 65];
      pos = v <= hi ? 65 * Math.max(0, v) / (hi || 1) : 65 + 35 * Math.min(1, (v - hi) / (hi || 1));
    } else {
      band = [35, 100];
      pos = v >= lo ? 35 + 65 * Math.min(1, (v - lo) / (lo || 1)) : 35 * Math.max(0, v) / (lo || 1);
    }
    return { band, pos: Math.max(1.5, Math.min(98.5, pos)), clipped: pos <= 0 || pos >= 100 };
  }

  function numericBar(item, large) {
    const lay = numericLayout(item);
    if (!lay) return null;
    const wrap = el("div", "rbar" + (large ? " large" : ""));
    wrap.setAttribute("aria-hidden", "true");
    const track = el("div", "track");
    const band = el("div", "band");
    band.style.left = lay.band[0] + "%";
    band.style.width = (lay.band[1] - lay.band[0]) + "%";
    track.appendChild(band);
    const dot = el("div", "dot" + (item.direction === "H" ? " hi" : item.direction === "L" ? " lo" : ""));
    dot.style.left = lay.pos + "%";
    track.appendChild(dot);
    wrap.appendChild(track);
    const labels = el("div", "rlabels");
    const l = el("span", null, lay.band[0] > 0 ? "低" : "");
    const c = el("span", "mid", "基準範囲");
    c.style.left = ((lay.band[0] + lay.band[1]) / 2) + "%";
    const r = el("span", null, lay.band[1] < 100 ? "高" : "");
    labels.append(l, c, r);
    wrap.appendChild(labels);
    return wrap;
  }

  // アレルゲン: クラス 0 (陰性) / 1 (判定保留) / 2〜6 (陽性)。位置はクラスで決める (値の換算はしない)
  const CLASS_POS = { 0: 13, 1: 37, 2: 55, 3: 64, 4: 73, 5: 82, 6: 93 };
  function allergenBar(item, large) {
    const cls = item.allergen_class;
    if (cls == null) return null;
    const wrap = el("div", "abar" + (large ? " large" : ""));
    const head = el("div", "alabels");
    head.setAttribute("aria-hidden", "true");
    head.append(el("span", "neg", "陰性"), el("span", "pos", "陽性"));
    const track = el("div", "atrack");
    track.setAttribute("aria-hidden", "true");
    track.append(el("div", "seg s0"), el("div", "seg s1"), el("div", "seg s2"));
    let p = CLASS_POS[Math.max(0, Math.min(6, cls))];
    if (cls === 0 && item.value_op === "<") p = 5;
    const dot = el("div", "dot");
    dot.style.left = p + "%";
    const bubble = el("div", "bubble", item.value_text || "");
    bubble.style.left = p + "%";
    if (p < 12) bubble.style.transform = "translateX(-12px)";   // 左端で切れないように
    else if (p > 88) bubble.style.transform = "translateX(calc(-100% + 12px))";
    track.append(dot);
    wrap.append(bubble, head, track);
    return wrap;
  }

  function classBadge(cls) {
    const b = el("div", "cls");
    b.append(el("div", "cls-label", "クラス"));
    const n = el("div", "cls-num " + (cls >= 2 ? "c-pos" : cls === 1 ? "c-mid" : "c-neg"), String(cls));
    b.append(n);
    return b;
  }

  function hlTag(item) {
    if (item.direction === "H") return el("span", "tag hi", "高");
    if (item.direction === "L") return el("span", "tag lo", "低");
    if (item.is_abnormal) return el("span", "tag hi", "要確認");
    return null;
  }

  function refLine(item) {
    if (!item.ref_text) return null;
    return el("div", "ref", "基準 " + item.ref_text.replace(/\s*~\s*/g, "〜"));
  }

  // ---- 一覧の 1 行 --------------------------------------------------------------
  function itemRow(item) {
    const row = el("button", "lrow");
    row.type = "button";
    row.addEventListener("click", () => openItem(item));
    const name = el("div", "lname", titleOf(item));
    if (item.kind === "allergen") {
      row.classList.add("allergen");
      const main = el("div", "lmain");
      main.appendChild(name);
      const bar = allergenBar(item, false);
      if (bar) main.appendChild(bar);
      row.append(main, classBadge(item.allergen_class));
      row.setAttribute("aria-label", `${titleOf(item)} クラス${item.allergen_class} ${item.value_text || ""} UA/mL`);
    } else if (item.kind === "qual" || item.value_num == null) {
      const top = el("div", "ltop");
      const val = el("div", "lval");
      if (item.is_pending) val.appendChild(el("span", "chip", "検査中"));
      else val.appendChild(el("span", "chip" + (item.is_abnormal ? " abn" : ""), item.value_text || "—"));
      top.append(name, val);
      row.appendChild(top);
      const ref = refLine(item); if (ref) row.appendChild(ref);
    } else {
      const top = el("div", "ltop");
      const val = el("div", "lval");
      const t = hlTag(item); if (t) val.appendChild(t);
      val.appendChild(el("span", "num", item.value_text));
      if (item.unit) val.appendChild(el("span", "unit", item.unit));
      top.append(name, val);
      row.appendChild(top);
      const bar = numericBar(item, false); if (bar) row.appendChild(bar);
      const ref = refLine(item); if (ref) row.appendChild(ref);
    }
    row.appendChild(el("span", "chev", "›"));
    return row;
  }

  // ---- 報告書の画面 --------------------------------------------------------------
  function renderReport() {
    const r = current;
    const $ = ctx.$;
    $("lab-title").textContent = "検査結果";
    const body = $("lab-body");
    body.replaceChildren();

    const head = el("div", "lhead");
    head.append(el("div", "ldate", `採取日 ${fmtDate(r.sample_date)}`));
    if (r.report_date) head.append(el("div", "lsub", `報告日 ${fmtDate(r.report_date)}`));
    const items = r.items.filter((i) => !G.SPECIMEN.has(i.name));
    const abn = items.filter((i) => i.is_abnormal);
    head.append(el("div", "lsum", abn.length ? `基準範囲から外れた項目　${abn.length}件` : "基準範囲から外れた項目はありません"));

    const seg = el("div", "segctl");
    seg.setAttribute("role", "tablist");
    for (const [v, label] of [[false, "すべて"], [true, `範囲外のみ（${abn.length}）`]]) {
      const b = el("button", v === onlyAbnormal ? "on" : "", label);
      b.type = "button";
      b.setAttribute("role", "tab");
      b.setAttribute("aria-selected", String(v === onlyAbnormal));
      b.addEventListener("click", () => { onlyAbnormal = v; renderReport(); });
      seg.appendChild(b);
    }
    head.appendChild(seg);
    body.appendChild(head);

    const shown = onlyAbnormal ? abn : items;
    const groups = new Map();
    for (const it of shown) {
      let c = categoryOf(it);
      if (c === "infection_or_other") c = "other";
      if (!groups.has(c)) groups.set(c, []);
      groups.get(c).push(it);
    }
    if (!shown.length) body.appendChild(el("p", "empty", "該当する項目はありません。"));
    for (const [key, label] of G.CATEGORIES) {
      const list = groups.get(key);
      if (!list) continue;
      list.sort((a, b) => a.seq - b.seq);
      const sec = el("section", "lsec");
      sec.appendChild(el("h2", "lsec-title", label));
      if (key === "allergen") sec.appendChild(el("p", "lsec-note", "単位は UA/mL。クラス0が陰性、クラス1が判定保留、クラス2以上が陽性です。"));
      const box = el("div", "lbox");
      for (const it of list) box.appendChild(itemRow(it));
      sec.appendChild(box);
      body.appendChild(sec);
    }

    const sp = r.items.filter((i) => G.SPECIMEN.has(i.name) && i.value_text);
    if (sp.length) body.appendChild(el("p", "specimen", "検体の状態：" + sp.map((i) => `${i.name} ${i.value_text}`).join("・")));

    body.appendChild(disclaimer());
    if (r.has_pdf) {
      const b = el("button", "secondary pdfbtn", "報告書の原本（PDF）を見る");
      b.type = "button";
      b.addEventListener("click", () => ctx.openPdf(r.document_id, b, `検査結果（${fmtDate(r.sample_date)}）`));
      body.appendChild(b);
    }
  }

  function disclaimer() {
    const d = el("div", "ldisc");
    d.append(
      el("p", null, "検査の値は、年齢・体質・お薬・採血前の食事や運動などでも変わります。"),
      el("p", null, "結果の意味は、診察での医師の説明を優先してください。気になる点は次回の診察でお尋ねください。"),
    );
    return d;
  }

  // ---- 推移グラフ (1 系列) --------------------------------------------------------
  function trendChart(item, points) {
    // 画面の実寸で描く (viewBox を固定にすると幅に合わせて文字まで拡大される)
    const W = Math.max(280, Math.min(560, (ctx.$("lab-item-body").clientWidth || 340))), H = 180, L = 40, R = 30, T = 22, B = 30;
    const vals = points.map((p) => p.value_num);
    let lo = Math.min(...vals), hi = Math.max(...vals);
    if (item.ref_low != null) lo = Math.min(lo, item.ref_low);
    if (item.ref_high != null) hi = Math.max(hi, item.ref_high);
    const pad = (hi - lo) * 0.15 || Math.abs(hi) * 0.1 || 1;
    lo -= pad; hi += pad;
    if (lo < 0 && Math.min(...vals) >= 0) lo = 0;
    const x = (i) => points.length === 1 ? (L + W - R) / 2 : L + (W - L - R) * (i / (points.length - 1));
    const y = (v) => T + (H - T - B) * (1 - (v - lo) / (hi - lo));

    const fig = el("figure", "trend");
    const s = svg("svg", { viewBox: `0 0 ${W} ${H}`, role: "img",
      "aria-label": `${titleOf(item)}の推移。` + points.map((p) => `${fmtDate(p.sample_date)} ${p.value_num}`).join("、") });
    // 基準範囲の帯
    if (item.ref_low != null || item.ref_high != null) {
      const y1 = y(item.ref_high != null ? item.ref_high : hi), y2 = y(item.ref_low != null ? item.ref_low : lo);
      s.appendChild(svg("rect", { x: L, y: Math.min(y1, y2), width: W - L - R, height: Math.abs(y2 - y1), class: "tband" }));
      for (const v of [item.ref_low, item.ref_high]) {
        if (v == null) continue;
        const t = svg("text", { x: L - 6, y: y(v) + 4, "text-anchor": "end", class: "tax" });
        t.textContent = String(v);
        s.appendChild(t);
      }
    }
    s.appendChild(svg("line", { x1: L, x2: W - R, y1: H - B, y2: H - B, class: "tbase" }));
    if (points.length > 1) {
      const d = points.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p.value_num).toFixed(1)}`).join(" ");
      s.appendChild(svg("path", { d, class: "tline" }));
    }
    const tip = el("div", "ttip");
    tip.hidden = true;
    points.forEach((p, i) => {
      const last = i === points.length - 1;
      const cx = x(i), cy = y(p.value_num);
      const anchor = points.length > 1 && i === 0 ? "start" : points.length > 1 && last ? "end" : "middle";
      const lab = svg("text", { x: anchor === "end" ? W - 4 : anchor === "start" ? cx - 8 : cx, y: H - B + 18, "text-anchor": anchor, class: "tax" });
      lab.textContent = fmtShort(p.sample_date);
      s.appendChild(lab);
      if (last) {
        const v = svg("text", { x: cx, y: cy - 10, "text-anchor": "middle", class: "tval" });
        v.textContent = String(p.value_num);
        s.appendChild(v);
      }
      s.appendChild(svg("circle", { cx, cy, r: last ? 5 : 4, class: "tpt" + (last ? " last" : "") + (p.direction ? " abn" : "") }));
      // 触れる範囲は印より大きく
      const hit = svg("circle", { cx, cy, r: 18, class: "thit", tabindex: "0" });
      const showTip = () => {
        tip.textContent = `${fmtDate(p.sample_date)}　${p.value_num}${item.unit ? " " + item.unit : ""}${p.direction === "H" ? "（高）" : p.direction === "L" ? "（低）" : ""}`;
        tip.hidden = false;
        tip.style.left = (cx / W * 100) + "%";
        tip.style.transform = `translate(${cx > W * 0.7 ? "-100%" : cx < W * 0.3 ? "0" : "-50%"}, -130%)`;
        tip.style.top = (cy / H * 100) + "%";
      };
      hit.addEventListener("pointerenter", showTip);
      hit.addEventListener("click", showTip);
      hit.addEventListener("focus", showTip);
      hit.addEventListener("pointerleave", () => { tip.hidden = true; });
      hit.addEventListener("blur", () => { tip.hidden = true; });
      s.appendChild(hit);
    });
    fig.append(s, tip);
    if (item.ref_low != null || item.ref_high != null) {
      const cap = el("figcaption", "tcap");
      cap.append(el("span", "swatch"), document.createTextNode("基準範囲"));
      fig.appendChild(cap);
    }
    return fig;
  }

  function historyTable(item, points) {
    const t = el("table", "htable");
    const tb = el("tbody");
    for (const p of points.slice().reverse()) {
      const tr = el("tr");
      tr.append(el("th", null, fmtDate(p.sample_date)));
      const td = el("td");
      if (item.kind === "allergen" && p.allergen_class != null) td.textContent = `クラス${p.allergen_class}（${p.value_text}）`;
      else td.textContent = (p.value_text != null ? p.value_text : fmtNum(p.value_num)) + (item.unit && p.value_num != null ? " " + item.unit : "");
      const tag = p.direction === "H" ? "高" : p.direction === "L" ? "低" : "";
      if (tag) { const s = el("span", "tag " + (p.direction === "H" ? "hi" : "lo"), tag); td.append(" ", s); }
      tr.appendChild(td);
      tb.appendChild(tr);
    }
    t.appendChild(tb);
    return t;
  }

  // ---- 項目の画面 (値 + 推移 + 解説) ----------------------------------------------
  function openItem(item) {
    history.pushState({ mp: "lab-item" }, "");
    ctx.show("lab-item");   // 先に表示する (グラフは表示中の幅で描く)
    renderItem(item);
    window.scrollTo(0, 0);
  }

  function renderItem(item) {
    const $ = ctx.$;
    $("lab-item-title").textContent = titleOf(item);
    const body = $("lab-item-body");
    body.replaceChildren();

    const cur = el("section", "icur");
    cur.append(el("div", "lsub", `採取日 ${fmtDate(current.sample_date)}`));
    if (item.kind === "allergen") {
      const top = el("div", "ival");
      top.append(el("span", "num", item.value_text || ""), el("span", "unit", "UA/mL"));
      const row = el("div", "iarow");
      const main = el("div", "lmain");
      main.append(top);
      const bar = allergenBar(item, true); if (bar) main.appendChild(bar);
      row.append(main, classBadge(item.allergen_class));
      cur.appendChild(row);
    } else {
      const top = el("div", "ival");
      if (item.is_pending) top.append(el("span", "chip", "検査中"));
      else if (item.kind === "qual" || item.value_num == null) top.append(el("span", "chip big" + (item.is_abnormal ? " abn" : ""), item.value_text || "—"));
      else {
        const t = hlTag(item); if (t) top.appendChild(t);
        top.append(el("span", "num", item.value_text));
        if (item.unit) top.append(el("span", "unit", item.unit));
      }
      cur.appendChild(top);
      const bar = numericBar(item, true); if (bar) cur.appendChild(bar);
      const ref = refLine(item); if (ref) cur.appendChild(ref);
    }
    body.appendChild(cur);

    // 推移 (公開済みの過去分 + 今回)
    // 項目名をそのまま鍵にするので、自分のプロパティで配列のときだけ使う (Fable L8: "__proto__" 等の名前)
    const h = current.history;
    const past = h && typeof h === "object" && Object.prototype.hasOwnProperty.call(h, item.name) && Array.isArray(h[item.name])
      ? h[item.name].filter((x) => x && typeof x.sample_date === "string") : [];
    const mine = { sample_date: current.sample_date, value_num: item.value_num, value_text: item.value_text,
                   direction: item.direction, allergen_class: item.allergen_class };
    const all = past.filter((p) => p.sample_date !== current.sample_date).concat([mine])
      .sort((a, b) => a.sample_date.localeCompare(b.sample_date));
    if (all.length > 1) {
      const sec = el("section", "isec");
      sec.appendChild(el("h2", "isec-title", "これまでの結果"));
      const numeric = item.kind === "num" && all.every((p) => p.value_num != null && p.value_num === p.value_num);
      if (numeric) sec.appendChild(trendChart(item, all));
      sec.appendChild(historyTable(item, all));
      body.appendChild(sec);
    }

    // 解説
    const sec = el("section", "isec");
    sec.appendChild(el("h2", "isec-title", "この検査について"));
    if (item.kind === "allergen") {
      const a = G.allergenInfo(item.name);
      const C = G.ALLERGEN_COMMON;
      if (a) sec.appendChild(el("div", "igroup", a.groupLabel));
      sec.appendChild(el("p", null, `${titleOf(item)}に対する${C.about.replace(/^その物質に対する/, "")}`));
      if (a && a.note) sec.appendChild(el("p", null, a.note));
      const tbl = el("table", "ctable");
      const tb = el("tbody");
      for (const [c, label] of C.classes) {
        const tr = el("tr", Number(c) === item.allergen_class ? "here" : "");
        const th = el("th");
        th.append(el("span", "cls-num sm " + (c >= 2 ? "c-pos" : c === "1" ? "c-mid" : "c-neg"), c));
        tr.append(th, el("td", null, label + (Number(c) === item.allergen_class ? "（今回）" : "")));
        tb.appendChild(tr);
      }
      tbl.appendChild(tb);
      sec.appendChild(tbl);
      sec.appendChild(el("p", null, C.caution));
      if (a && a.group === "food") sec.appendChild(el("p", null, C.food));
    } else {
      const g = G.lookup(item.name);
      if (g) {
        sec.appendChild(el("p", null, g.about));
        const showHigh = g.high && (item.direction !== "L");
        const showLow = g.low && (item.direction !== "H");
        if (showHigh) { sec.appendChild(el("h3", "isub", item.kind === "qual" ? "陽性・高いとき" : "高いとき")); sec.appendChild(el("p", null, g.high)); }
        if (showLow) { sec.appendChild(el("h3", "isub", "低いとき")); sec.appendChild(el("p", null, g.low)); }
      } else {
        sec.appendChild(el("p", "muted", "この項目の解説は準備中です。結果は診察で医師がご説明します。"));
      }
    }
    body.appendChild(sec);
    body.appendChild(disclaimer());
  }

  // ---- 入口 ----------------------------------------------------------------
  function open(report) {
    current = report;
    onlyAbnormal = false;
    history.pushState({ mp: "lab" }, "");
    renderReport();
    ctx.show("lab");
    window.scrollTo(0, 0);
  }

  // 戻る (端末の戻る・画面の戻る) で呼ばれる。true を返したら処理済み
  function onPop(state) {
    if (!current) return false;
    if (state && state.mp === "lab") { ctx.show("lab"); return true; }
    if (state && state.mp === "lab-item") { ctx.show("lab-item"); return true; }
    current = null;
    return false;
  }

  window.LabView = { init(c) { ctx = c; }, open, onPop };
})();
