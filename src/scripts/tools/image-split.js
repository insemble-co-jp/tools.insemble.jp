/* ===========================================================
   画像ばらし屋（/image-split/）
   画像を選ぶ → 区切りを自動で見つける → 画像を押して直す（または「区切りを1本ずつ直す」で選んで動かす）
   → ZIP（1枚ずつ＋番号付きの全体図＋区切り線の全体図）
   画像処理は src/lib/image-split.js。すべてブラウザの中で行い、画像はどこにも送らない
   =========================================================== */
import { $, showMsgs, safeName, download, picker, canvasToBlob, FONT, sampleFile, SAMPLE_ERR } from "./common.js";
import { announce } from "../copy.js";
import { makeZip } from "../../lib/zip.js";
import * as L from "../../lib/image-split.js";

const MAX_MB = 50;
const WORK_PIXELS = 16e6; // 端末で一度に扱う画素数の上限（iPhone の canvas の上限＝約1670万画素に収める）。切り出しは原寸
const PREVIEW_MAX = 2000; // 画面に出す確認用の画像の長い辺
const MAX_PIECES = 400;
const LINE = { long: "#00b8d4", end: "#e6007e", out: "#e60028", sel: "#ffd400", selEdge: "#1c2a33" };

const el = {
  pick: $('[data-stage="pick"]'),
  work: $('[data-stage="work"]'),
  drop: $("#isp-drop"),
  file: $("#isp-file"),
  opening: $("#isp-opening"),
  pickMsgs: $("#isp-pick-msgs"),
  name: $("#isp-name"),
  meta: $("#isp-meta"),
  reset: $("#isp-reset"),
  sens: $("#isp-sens"),
  sensOut: $("#isp-sens-out"),
  fig: $("#isp-fig"),
  canvas: $("#isp-canvas"),
  outT: $("#isp-out-t"),
  outD: $("#isp-out-d"),
  msgs: $("#isp-msgs"),
  save: $("#isp-save"),
  redo: $("#isp-redo"),
  prog: $("#isp-prog"),
  progT: $("#isp-prog-t"),
  progBar: $("#isp-prog .prog-bar i"),
  fix: $("#isp-fix"),
  line: $("#isp-line"),
  pos: $("#isp-pos"),
  posOut: $("#isp-pos-out"),
  add: $("#isp-add"),
  addT: $("#isp-add-t"),
  del: $("#isp-del"),
};

let st = null; // { img, url, W, H, s, sw, sh, ws, rgb, cache, base, fileName, res, pieces, pre, stripsDirty, notes }
let busy = false;
/* 「区切りを1本ずつ直す」で選んでいる区切り。kind：L＝段の区切り／E＝段の中の区切り、i：段（E のとき）、j：何本目（区切りがない段は null） */
let sel = null;

const mode = picker($('[data-pick="mode"]'), () => st && detectAll());
const orient = picker($('[data-pick="orient"]'), () => st && detectAll());
const edit = picker($('[data-pick="edit"]'));
const fmt = picker($('[data-pick="fmt"]'));
const pad = (n) => String(n).padStart(2, "0");
const label = (pc) => `${pad(pc.row)}-${pad(pc.col)}`; // ファイル名の番号と同じ表記
const fmtSize = (b) => (b >= 1048576 ? (b / 1048576).toFixed(1) + "MB" : Math.max(1, Math.round(b / 1024)) + "KB");
const nextFrame = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
const MODE_LABEL = { gap: "すき間あり", tile: "敷き詰め" };

/* 読み上げ：ページに1つだけある、いつも出ている欄（Base.astro の #sr-status。copy.js の announce）に入れる。
   同じ文は続けて読まない（force のときは、同じ文でももう一度読む）。空の文は読まず、次に同じ文が来たら読むようにするだけ */
let said = "";
function say(text, force = false) {
  if (text === said && !force) return;
  said = text;
  announce(text);
}
/* お知らせの欄（#isp-msgs）。中身が変わらないときは書き直さない（スライダーを動かすたびに同じお知らせが読まれないように）。
   書き直したら true（showMsgs が読み上げにも入れる） */
function setMsgs(list) {
  const key = JSON.stringify(list);
  if (el.msgs._key === key) return false;
  el.msgs._key = key;
  showMsgs(el.msgs, list);
  return true;
}

/* 見つけやすさ（0〜100）から、検出の値を決める。大きさは画像の大きさに合わせる（900px で板の幅40px が目安） */
function params() {
  const v = Number(el.sens.value), kk = Math.max(st.W, st.H) / 900;
  return {
    // 初期値 50 → k=7。実写のフローリングで、本物の継ぎ目は8以上・木目のノイズは6以下だったので、その間
    k: 12 - v / 10,           // 敷き詰め：区切りとみなすスコアの下限
    tol: 24 + v * 0.8,        // すき間あり：背景色とみなす色の差（初期値で 64）
    minWidth: Math.round(40 * kk),
    minLength: Math.round(60 * kk),
    gapMin: Math.max(4, Math.round(Math.max(st.W, st.H) / 200)),
  };
}
const analysis = (o) => (st.cache[o] ||= L.orientRGB(st.rgb, st.sw, st.sh, o));

/* ---------- 画像を受け取る ---------- */
["dragover", "drop"].forEach((t) => window.addEventListener(t, (e) => { if (e.dataTransfer?.types?.includes("Files")) e.preventDefault(); }));
el.drop.addEventListener("dragenter", (e) => { e.preventDefault(); el.drop.classList.add("over"); });
el.drop.addEventListener("dragover", (e) => { e.preventDefault(); el.drop.classList.add("over"); });
el.drop.addEventListener("dragleave", (e) => { if (!el.drop.contains(e.relatedTarget)) el.drop.classList.remove("over"); });
el.drop.addEventListener("drop", (e) => {
  e.preventDefault();
  el.drop.classList.remove("over");
  const files = [...(e.dataTransfer?.files || [])];
  if (files[0] && !busy) take(files[0], files.length > 1);
});
el.file.addEventListener("change", () => { if (el.file.files[0] && !busy) take(el.file.files[0]); el.file.value = ""; });

/* 見本で試す：見本の画像を開いて、区切りを見つけるところまで進める */
$("#isp-sample")?.addEventListener("click", async (e) => {
  const b = e.currentTarget;
  if (busy) return;
  b.disabled = true;
  try {
    await take(await sampleFile(b, "image/webp"));
  } catch (err) {
    showMsgs(el.pickMsgs, [["err", SAMPLE_ERR]]);
    say("");
  } finally {
    b.disabled = false;
  }
});

function loadImage(file) {
  const url = URL.createObjectURL(file), img = new Image();
  return new Promise((resolve, reject) => {
    img.onload = () => resolve({ img, url });
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("decode")); };
    img.src = url;
  });
}

/* 開いていた画像を手放す（確認用の画像の土台も） */
function release() {
  if (st?.url) URL.revokeObjectURL(st.url);
  if (st?.pre) st.pre.width = st.pre.height = 0;
}

async function take(file, many = false) {
  showMsgs(el.pickMsgs, []);
  const isImg = file.type.startsWith("image/") || /\.(jpe?g|png|webp|gif|bmp|avif|heic|heif)$/i.test(file.name);
  if (!isImg) return showMsgs(el.pickMsgs, [["err", "選んだファイルは画像ではないようです。JPEG・PNG などの画像を選び直してください。PDFは「PDFばらし屋」で画像にしてから使えます。"]]);
  if (file.size === 0) return showMsgs(el.pickMsgs, [["err", "このファイルは中身が空（0バイト）です。別のファイルを選んでください。"]]);
  if (file.size > MAX_MB * 1048576) return showMsgs(el.pickMsgs, [["err", `このファイルは${fmtSize(file.size)}あります。読み込めるのは${MAX_MB}MBまでなので、写真アプリなどで小さくしてから選んでください。`]]);
  busy = true;
  el.opening.hidden = false;
  el.file.disabled = true;
  say("画像を調べています…");
  let ok = false;
  try {
    let loaded;
    try {
      loaded = await loadImage(file);
    } catch (e) {
      const heic = /\.(heic|heif)$/i.test(file.name) || /heic|heif/i.test(file.type);
      return showMsgs(el.pickMsgs, [["err", heic
        ? "このブラウザでは HEIC（iPhone の写真の形式）を開けませんでした。写真を JPEG で書き出すか、Safari で開き直してください。"
        : "画像を開けませんでした。壊れているか、このブラウザが読めない形式かもしれません。JPEG か PNG で保存し直してお試しください。"]]);
    }
    const { img, url } = loaded, W = img.naturalWidth, H = img.naturalHeight;
    if (W < 40 || H < 40) { URL.revokeObjectURL(url); return showMsgs(el.pickMsgs, [["err", `この画像は ${W}×${H}px と小さすぎて、区切りを見つけられません。元の大きさの画像を選んでください。`]]); }
    await nextFrame(); // 「画像を調べています…」を先に出してから重い処理に入る
    // 画素を読み、解析用（長い辺 2400px）まで自前で縮める。ブラウザに縮めさせると結果が変わるので、
    // 端末の上限を超える大きな画像のときだけ、先にブラウザで上限まで縮める
    const ws = Math.min(1, Math.sqrt(WORK_PIXELS / (W * H))), iw = Math.round(W * ws), ih = Math.round(H * ws);
    const c = document.createElement("canvas");
    c.width = iw; c.height = ih;
    const cx = c.getContext("2d", { willReadFrequently: true });
    cx.drawImage(img, 0, 0, iw, ih);
    const s = Math.min(1, L.MAX_ANALYSIS / Math.max(W, H)), sw = Math.round(W * s), sh = Math.round(H * s);
    const rgb = L.downscaleRGB(cx.getImageData(0, 0, iw, ih).data, iw, ih, sw, sh);
    c.width = c.height = 0;
    release();
    st = { img, url, W, H, s, sw, sh, ws, rgb, cache: {}, fileName: file.name, base: safeName(file.name.replace(/\.[^.]+$/, ""), "image"), res: null, pieces: [], pre: null, stripsDirty: false, notes: [] };
    sel = null;
    el.name.textContent = file.name;
    el.meta.textContent = `${W}×${H}px ・ ${fmtSize(file.size)}`;
    el.pick.hidden = true;
    el.work.hidden = false;
    const ps = Math.min(1, PREVIEW_MAX / Math.max(W, H));
    el.canvas.width = Math.round(W * ps);
    el.canvas.height = Math.round(H * ps);
    // 開いたときは「画像を調べています…」が出ているので、そのまま続けて探す
    runDetect(many ? [["info", "画像は1枚ずつ読み取るため、最初の1枚を開きました。ほかの画像は「別の画像にする」を押してから選んでください。"]] : []);
    ok = true;
  } catch (e) {
    showMsgs(el.pickMsgs, [["err", "画像を読み取れませんでした。画像が大きすぎるかもしれません。小さくしてから、もう一度お試しください。"]]);
  } finally {
    busy = false;
    el.opening.hidden = true;
    el.file.disabled = false;
    if (!ok) say("");
  }
}

/* ---------- 区切りを見つける ---------- */
function runDetect(notes = []) {
  runId++; // 待っている探し直しがあれば取りやめる
  setWaiting(false);
  const p = params(), mv = mode.get(), ov = orient.get();
  st.res = L.detect(analysis, st.s, st, p, { mode: mv, orient: ov });
  st.res.autoMode = mv === "auto";
  st.stripsDirty = false;
  st.notes = notes;
  sel = null;
  update();
}

/* 設定を変えたとき：押したボタンや「区切りを探しています…」を先に描いてから、次のフレームで探す（重い処理で画面が止まって見えないように）。
   続けて押されたときは、最後の1回だけ探す */
let runId = 0;
let waiting = false;
function setWaiting(on) {
  waiting = on;
  el.fig.classList.toggle("is-busy", on);
}
async function detectAll(notes = []) {
  if (!st) return;
  const id = ++runId;
  setWaiting(true);
  el.outD.textContent = "区切りを探しています…";
  await nextFrame();
  if (id !== runId) return; // あとから別の探し直し（または別の画像）が始まった。そちらが片づける
  setWaiting(false);
  if (st) runDetect(notes);
}

/* 段を手で足し引きしたとき：境目が変わらない段は手直しを残し、新しくできた段だけ探し直す */
function rebuildStrips() {
  const p = params(), res = st.res, Hk = res.orient === "h" ? st.H : st.W;
  res.longJ.sort((x, y) => x - y);
  const B = [0, ...res.longJ, Hk], old = res.strips;
  res.strips = B.slice(0, -1).map((top, i) => old.find((o) => o.top === top && o.bottom === B[i + 1])
    || { top, bottom: B[i + 1], joints: L.detectStripEnds(analysis(res.orient), st.s, top, B[i + 1], p, res) });
}
const syncStrips = () => { if (st?.stripsDirty) { rebuildStrips(); st.stripsDirty = false; } };

/* 手で直したあとの描き直し：押した直後の画面を先に出し、重い計算は次のフレームで1回だけ行う */
let queued = false;
let queuedSaid = "";
function later(text = "") {
  if (text) queuedSaid = text;
  if (queued) return;
  queued = true;
  nextFrame().then(() => {
    queued = false;
    const t = queuedSaid;
    queuedSaid = "";
    if (st?.res) update(t);
  });
}

function update(done = "") {
  syncStrips();
  st.pieces = L.piecesOf(analysis(st.res.orient), st.s, st, params(), st.res).map((pc) => ({ ...pc, rect: L.toRect(pc, st.res.orient) }));
  render();
  const n = st.pieces.length, rows = new Set(st.pieces.map((pc) => pc.row)).size;
  el.outT.innerHTML = n ? `<b>${n}</b>個に分けました` : "区切りが見つかりませんでした";
  el.outD.textContent = `${rows}段 ・ 並べ方：${MODE_LABEL[st.res.mode]}${st.res.autoMode ? "（自動で判定）" : ""}`;
  el.canvas.setAttribute("aria-label", n ? `見つけた区切りと番号を重ねた画像（${n}個・${rows}段）` : "読み込んだ画像（区切りは見つかっていません）");
  const msgs = [...st.notes];
  if (n <= 1) msgs.push(["warn", "区切りが見つかりませんでした。「並べ方」を切り替えるか、「細かく調整する」で見つけやすさを上げてください。画像を押すか、「区切りを1本ずつ直す」から、区切りを足すこともできます。"]);
  if (n > MAX_PIECES) msgs.push(["warn", `${n}個に分かれています。細かすぎるときは、「細かく調整する」で見つけやすさを下げてください（保存できるのは${MAX_PIECES}個までです）。`]);
  const changed = setMsgs(msgs);
  el.save.disabled = n === 0 || n > MAX_PIECES;
  fillFix();
  // 読み上げは1回にまとめる（お知らせが変わったときは、その文も続けて。あとから入れたほうが読まれる）。
  // 区切りがないときは、お知らせ（注意）が同じことを言うので、見出しは重ねない
  const extra = changed ? msgs.map(([kind, t]) => (kind === "warn" ? "注意：" : "") + t).join(" ") : "";
  const head = n ? `${n}個に分けました（${rows}段）` : extra ? "" : "区切りが見つかりませんでした";
  say([done, head, extra].filter(Boolean).join("。"), !!done);
}

/* ---------- 確認用の画像を描く（画面・ZIP の全体図で共通） ---------- */
function drawLines(ctx, k, longColor, endColor, res = st.res) {
  const Wk = res.orient === "h" ? st.W : st.H;
  const line = (u0, v0, u1, v1) => {
    const [x0, y0, x1, y1] = res.orient === "h" ? [u0, v0, u1, v1] : [v0, u0, v1, u1];
    ctx.beginPath(); ctx.moveTo(x0 * k, y0 * k); ctx.lineTo(x1 * k, y1 * k); ctx.stroke();
  };
  ctx.lineWidth = Math.max(2, Math.round(Math.max(st.W, st.H) * k / 570));
  ctx.strokeStyle = longColor;
  res.longJ.forEach((v) => line(0, v, Wk, v));
  ctx.strokeStyle = endColor;
  res.strips.forEach((s) => s.joints.forEach((u) => line(u, s.top, u, s.bottom)));
}

function drawLabels(ctx, k, outline, pieces = st.pieces) {
  const base = Math.max(12, Math.round(Math.max(st.W, st.H) * k / 42));
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  for (const pc of pieces) {
    const r = pc.rect, x = r.x * k, y = r.y * k, w = r.w * k, h = r.h * k, t = label(pc);
    if (outline) {
      ctx.lineWidth = Math.max(2, Math.round(Math.max(st.W, st.H) * k / 760));
      ctx.strokeStyle = "rgba(255,255,255,.9)";
      ctx.strokeRect(x, y, w, h);
    }
    const fs = Math.max(10, Math.min(base, Math.round(Math.min(w, h) * 0.3)));
    ctx.font = `700 ${fs}px ${FONT}`;
    const tw = ctx.measureText(t).width + fs * 0.6;
    ctx.fillStyle = "rgba(0,0,0,.66)";
    ctx.fillRect(x + w / 2 - tw / 2, y + h / 2 - fs * 0.7, tw, fs * 1.4);
    ctx.fillStyle = "#fff";
    ctx.fillText(t, x + w / 2, y + h / 2);
  }
}

/* 「区切りを1本ずつ直す」を開いているときは、選んでいる区切りを太い黄色の線（ふちは濃い色）で示す */
function drawSel(ctx, k) {
  if (!el.fix.open || sel?.j == null) return;
  const res = st.res, h = res.orient === "h", Wk = h ? st.W : st.H;
  let seg = null;
  if (sel.kind === "L") { const v = res.longJ[sel.j]; if (v != null) seg = [0, v, Wk, v]; }
  else { const s = res.strips[sel.i], u = s?.joints[sel.j]; if (u != null) seg = [u, s.top, u, s.bottom]; }
  if (!seg) return;
  const [u0, v0, u1, v1] = seg, [x0, y0, x1, y1] = h ? [u0, v0, u1, v1] : [v0, u0, v1, u1];
  const w = Math.max(4, Math.round(Math.max(st.W, st.H) * k / 280));
  ctx.save();
  ctx.lineCap = "round";
  for (const [lw, color] of [[w + 4, LINE.selEdge], [w, LINE.sel]]) {
    ctx.lineWidth = lw;
    ctx.strokeStyle = color;
    ctx.beginPath(); ctx.moveTo(x0 * k, y0 * k); ctx.lineTo(x1 * k, y1 * k); ctx.stroke();
  }
  ctx.restore();
}

/* 確認用の画像の土台（元の画像を画面の大きさに縮めたもの）。直すたびに元の大きな画像から縮め直さないよう、1回だけ作る */
function preview() {
  if (st.pre) return st.pre;
  const c = document.createElement("canvas");
  c.width = el.canvas.width;
  c.height = el.canvas.height;
  c.getContext("2d").drawImage(st.img, 0, 0, c.width, c.height);
  return (st.pre = c);
}

function render() {
  const ctx = el.canvas.getContext("2d"), k = el.canvas.width / st.W;
  ctx.drawImage(preview(), 0, 0);
  drawLines(ctx, k, LINE.long, LINE.end);
  drawLabels(ctx, k, false);
  drawSel(ctx, k);
}

/* ---------- 画像を押して区切りを直す ---------- */
el.canvas.addEventListener("click", (e) => {
  if (!st?.res || busy || waiting) return;
  syncStrips();
  const r = el.canvas.getBoundingClientRect(), k = st.W / r.width;
  const x = (e.clientX - r.left) * k, y = (e.clientY - r.top) * k, tol = 14 * k;
  const res = st.res, [u, v] = res.orient === "h" ? [x, y] : [y, x];
  let done;
  if (e.shiftKey || edit.get() === "long") {
    const i = res.longJ.findIndex((p) => Math.abs(p - v) < tol);
    if (i >= 0) { res.longJ.splice(i, 1); sel = null; done = "段の区切りを消しました"; }
    else { res.longJ.push(v); res.longJ.sort((a, b) => a - b); sel = { kind: "L", i: null, j: res.longJ.indexOf(v) }; done = "段の区切りを足しました"; }
    st.stripsDirty = true;
  } else {
    const si = res.strips.findIndex((s) => v >= s.top && v < s.bottom);
    if (si < 0) return;
    const strip = res.strips[si];
    const i = strip.joints.findIndex((p) => Math.abs(p - u) < tol);
    if (i >= 0) { strip.joints.splice(i, 1); sel = null; done = `${si + 1}段目の区切りを消しました`; }
    else { strip.joints.push(u); strip.joints.sort((a, b) => a - b); sel = { kind: "E", i: si, j: strip.joints.indexOf(u) }; done = `${si + 1}段目に区切りを足しました`; }
  }
  st.notes = [];
  later(done);
});

/* ---------- 区切りを1本ずつ直す（キーボード・読み上げ・指での細かい調整） ----------
   一覧から区切りを選ぶ → 「位置」のスライダーで動かす（1目盛り＝画像の0.1%）→ 足す・消す。
   区切りがない段・段の区切りがないときは、「（区切りはありません）」を選んで「足す」 */
const isH = () => st.res.orient === "h";
const extent = (kind) => (kind === "L" ? (isH() ? st.H : st.W) : (isH() ? st.W : st.H)); // L＝段を積む向きの長さ／E＝段の向きの長さ
const dirOf = (kind) => ((kind === "L") === isH() ? "上から" : "左から");
const pctOf = (pos, kind) => `${((pos / extent(kind)) * 100).toFixed(1)}%`;
const posText = (pos, kind) => `${dirOf(kind)}${pctOf(pos, kind)}`;
const keyOf = (s) => `${s.kind}:${s.i ?? ""}:${s.j ?? ""}`;
const linesOf = (kind, i) => (kind === "L" ? st.res.longJ : st.res.strips[i]?.joints);

function lineList() {
  const res = st.res, out = [];
  if (res.longJ.length) res.longJ.forEach((v, j) => out.push({ kind: "L", i: null, j, text: `段の区切り ${j + 1}本目（${posText(v, "L")}）` }));
  else out.push({ kind: "L", i: null, j: null, text: "段の区切り（いまはありません）" });
  res.strips.forEach((s, i) => {
    if (s.joints.length) s.joints.forEach((u, j) => out.push({ kind: "E", i, j, text: `${i + 1}段目 ${j + 1}本目（${posText(u, "E")}）` }));
    else out.push({ kind: "E", i, j: null, text: `${i + 1}段目（区切りはありません）` });
  });
  return out;
}

/* 一覧を作り直す。選んでいた区切りがなくなったら、同じ段 → 区切りのある最初のもの、の順に選び直す */
function fillFix() {
  const list = lineList();
  let cur = sel && list.find((o) => keyOf(o) === keyOf(sel));
  if (!cur && sel) cur = list.find((o) => o.kind === sel.kind && (o.kind === "L" || o.i === sel.i));
  if (!cur) cur = list.find((o) => o.j != null) || list[0];
  sel = { kind: cur.kind, i: cur.i, j: cur.j };
  el.line.replaceChildren(...list.map((o) => {
    const op = document.createElement("option");
    op.value = keyOf(o);
    op.textContent = o.text;
    return op;
  }));
  el.line.value = keyOf(cur);
  syncFix();
}

/* 選んでいる区切りに合わせて、位置・足す・消すを整える */
function syncFix() {
  const has = sel.j != null;
  el.pos.disabled = !has;
  el.del.disabled = !has;
  if (has) {
    const pos = linesOf(sel.kind, sel.i)[sel.j];
    el.pos.value = String(Math.min(999, Math.max(1, Math.round((pos / extent(sel.kind)) * 1000))));
    showPos(pos);
  } else {
    el.pos.removeAttribute("aria-valuetext");
    el.posOut.textContent = "";
  }
  el.addT.textContent = sel.kind === "L" ? "段の区切りを足す" : `${sel.i + 1}段目に区切りを足す`;
}
function showPos(pos) {
  const t = posText(pos, sel.kind);
  el.pos.setAttribute("aria-valuetext", t);
  el.posOut.textContent = t;
}

el.line.addEventListener("change", () => {
  if (!st?.res) return;
  const [kind, i, j] = el.line.value.split(":");
  sel = { kind, i: i === "" ? null : Number(i), j: j === "" ? null : Number(j) };
  syncFix();
  render();
});

el.pos.addEventListener("input", () => {
  if (!st?.res || busy || waiting || sel?.j == null) return;
  const arr = linesOf(sel.kind, sel.i);
  if (!arr) return;
  const pos = (Number(el.pos.value) / 1000) * extent(sel.kind);
  arr[sel.j] = pos;
  arr.sort((a, b) => a - b); // ほかの区切りを越えて動かしたときは、並びが入れ替わる
  sel.j = arr.indexOf(pos);
  if (sel.kind === "L") st.stripsDirty = true;
  showPos(pos);
  st.notes = [];
  later();
});

el.add.addEventListener("click", () => {
  if (!st?.res || busy || waiting || !sel) return;
  syncStrips();
  const arr = linesOf(sel.kind, sel.i);
  if (!arr) return;
  // いちばん広いところ（区切りと区切りの間）の真ん中に足す。あとから「位置」で動かせる
  const E = [0, ...arr, extent(sel.kind)];
  let b = 0;
  for (let k = 1; k < E.length - 1; k++) if (E[k + 1] - E[k] > E[b + 1] - E[b]) b = k;
  const pos = (E[b] + E[b + 1]) / 2;
  arr.push(pos);
  arr.sort((a, c) => a - c);
  sel = { ...sel, j: arr.indexOf(pos) };
  if (sel.kind === "L") st.stripsDirty = true;
  st.notes = [];
  later(`${sel.kind === "L" ? "段の区切り" : `${sel.i + 1}段目に区切り`}を足しました（${posText(pos, sel.kind)}）`);
});

el.del.addEventListener("click", () => {
  if (!st?.res || busy || waiting || sel?.j == null) return;
  syncStrips();
  const arr = linesOf(sel.kind, sel.i);
  if (!arr) return;
  const what = sel.kind === "L" ? `段の区切り ${sel.j + 1}本目` : `${sel.i + 1}段目 ${sel.j + 1}本目の区切り`;
  arr.splice(sel.j, 1);
  sel = { ...sel, j: arr.length ? Math.min(sel.j, arr.length - 1) : null };
  if (sel.kind === "L") st.stripsDirty = true;
  if (sel.j == null) el.line.focus(); // 消すものがなくなり「消す」が押せなくなるので、一覧に戻す
  st.notes = [];
  later(`${what}を消しました`);
});

el.fix.addEventListener("toggle", () => { if (st?.res) render(); });

el.sens.addEventListener("input", () => { el.sensOut.value = el.sens.value; });
el.sens.addEventListener("change", () => st && detectAll());
el.redo.addEventListener("click", () => st && detectAll());

el.reset.addEventListener("click", () => {
  if (busy) return;
  release();
  st = null;
  sel = null;
  runId++;
  setWaiting(false);
  el.work.hidden = true;
  el.pick.hidden = false;
  setMsgs([]);
  showMsgs(el.pickMsgs, []);
  say("");
  el.file.focus(); // 押したボタンは隠れるので、画像を選ぶ欄へ
});

/* ---------- 保存（ZIP） ---------- */
function progress(i, n) {
  el.progT.textContent = `書き出しています… ${i} / ${n}`;
  el.progBar.style.width = `${Math.round((i / n) * 100)}%`;
}

el.save.addEventListener("click", async () => {
  if (!st || busy || waiting || !st.pieces.length) return;
  // 書き出しているあいだに設定が変わっても混ざらないよう、いまの区切りと切り出す範囲を控えておく
  const { pieces, res } = st;
  busy = true;
  el.save.disabled = true;
  el.prog.hidden = false;
  say("ZIPを書き出しています…");
  const jpg = fmt.get() === "jpg", type = jpg ? "image/jpeg" : "image/png", ext = jpg ? "jpg" : "png";
  const files = [], layout = [], n = pieces.length + 2;
  try {
    const c = document.createElement("canvas"), cx = c.getContext("2d");
    for (const [i, pc] of pieces.entries()) {
      progress(i, n);
      const r = pc.rect, f = Math.min(1, Math.sqrt(16e6 / (r.w * r.h))); // 1枚が大きすぎるときだけ縮める
      c.width = Math.round(r.w * f); c.height = Math.round(r.h * f);
      cx.drawImage(st.img, r.x, r.y, r.w, r.h, 0, 0, c.width, c.height);
      const name = `${st.base}_${label(pc)}.${ext}`;
      files.push({ name, data: await canvasToBlob(c, type, 0.92), compress: false });
      layout.push({ file: name, row: pc.row, col: pc.col, x: r.x, y: r.y, w: r.w, h: r.h });
      if (i % 8 === 7) await nextFrame();
    }
    // どれがどこかを確かめる全体図（番号付き・区切り線入り）。写真なので JPEG
    c.width = Math.round(st.W * st.ws); c.height = Math.round(st.H * st.ws);
    const k = st.ws;
    progress(n - 2, n);
    cx.drawImage(st.img, 0, 0, c.width, c.height); drawLabels(cx, k, true, pieces);
    files.push({ name: `${st.base}_番号付き.jpg`, data: await canvasToBlob(c, "image/jpeg", 0.9), compress: false });
    progress(n - 1, n);
    cx.drawImage(st.img, 0, 0, c.width, c.height); drawLines(cx, k, LINE.out, LINE.out, res);
    files.push({ name: `${st.base}_区切り線.jpg`, data: await canvasToBlob(c, "image/jpeg", 0.9), compress: false });
    c.width = c.height = 0;
    const json = { source: st.fileName, width: st.W, height: st.H, arrangement: res.mode, pieces: layout };
    files.push({ name: `${st.base}_位置.json`, data: JSON.stringify(json, null, 2) });
    progress(n, n);
    download(await makeZip(files), `${st.base}_ばらし.zip`);
    setMsgs([["ok", `${pieces.length}枚の画像と、番号付き・区切り線入りの全体図をZIPで保存しました。`]]);
  } catch (e) {
    setMsgs([["err", "保存の途中で止まりました。画像が大きすぎるか、分けた数が多すぎるかもしれません。パソコンでお試しいただくか、見つけやすさを下げて数を減らしてください。"]]);
  } finally {
    busy = false;
    el.prog.hidden = true;
    el.save.disabled = !st?.pieces.length || st.pieces.length > MAX_PIECES;
    say("");
  }
});
