/* ===========================================================
   写真台帳メーカー
   写真を入れる → 撮影日時で並べる → 場所・説明を入れる → 台帳を印刷・PDF／名前を付け直したZIP／一覧のCSV
   写真はブラウザの中だけで扱い、どこにも送らない
   途中の内容は、この端末のブラウザ（IndexedDB）にだけ自動で保存し、次に開いたとき続きから使える（ledger-store.js。リセットで消える）
   画面と台帳には縮小した写真（blob: URL）を使い、ZIP には元の写真をそのまま入れる
   =========================================================== */
import { $, esc, svg, showMsgs, picker, download, stamp, safeName, reveal, reduceMotion } from "./common.js";
import { announce } from "../copy.js";
import { printHTML } from "./print.js";
import { store } from "./ledger-store.js";
import { makeZip } from "../../lib/zip.js";
import { exifDate, EXIF_BYTES } from "../../lib/exif.js";
import { MAX_PHOTOS, MAX_MB, MAX_ZIP_MB, fileIso, dateText, timeText, sortItems, parseNotes, clip, newName, uniqueNames, toCsv, paginate, splitBySize } from "../../lib/photo-ledger.js";

const THUMB = 1400;    // 台帳用の写真の長い辺（A4 に3枚並べて刷っても粗く見えない大きさ）
const MINI = 320;      // 一覧用の写真の長い辺（画面の 132px の枠に、高解像度の画面でもきれいに出る大きさ）
const PARALLEL = 3;    // 同時に読み込む写真の数
const MOBILE_SOFT = 100; // スマホ・タブレットで、これより多いと「パソコンのほうが安定します」と伝える

const el = {
  drop: $("#pl-drop"),
  file: $("#pl-file"),
  addDrop: $("#pl-add-drop"),
  addFile: $("#pl-add-file"),
  print2: $("#pl-print2"),
  saved: $("#pl-saved"),
  title: $("#pl-title"),
  by: $("#pl-by"),
  notes: $("#pl-notes"),
  notesApply: $("#pl-notes-apply"),
  notesMsgs: $("#pl-notes-msgs"),
  list: $("#pl-list"),
  sample: $("#pl-sample"),
  work: $("#pl-work"),
  outT: $("#pl-out-t"),
  outD: $("#pl-out-d"),
  print: $("#pl-print"),
  zip: $("#pl-zip"),
  csv: $("#pl-csv"),
  reset: $("#pl-reset"),
  prog: $("#pl-prog"),
  progT: $("#pl-prog-t"),
  progBar: $("#pl-prog .prog-bar i"),
  msgs: $("#pl-msgs"),
};

let items = [];
let seq = 0;
let busy = false;
let manual = false; // ↑↓ で並べ替えたら、撮影日時順などの自動の並べ替えをやめる

const order = picker($('[data-pick="order"]'), (v) => { manual = false; items = sortItems(items, v); draw(); saveState(); });
const per = picker($('[data-pick="per"]'), () => { items.forEach((it) => showOver(it)); summary(overNote()); saveState(); });

/* 読み上げ：ページに1つだけある、いつも出ている欄（Base.astro の #sr-status。copy.js の announce）に入れる。
   同じ文は続けて読まない。空の文は読まず、次に同じ文が来たら読むようにするだけ */
let said = "";
function say(text) {
  if (text === said) return;
  said = text;
  announce(text);
}
/* showMsgs のお知らせを、読み上げる文にする（showMsgs と同じく、エラー・注意は頭に添える） */
const spoken = (list) => list.map(([k, t]) => (k === "err" ? "エラー：" : k === "warn" ? "注意：" : "") + t).join(" ");

/* ---------- 台帳の枠に入りきるか ----------
   印刷の枠は高さが決まっていて（A4に収めるため）、入りきらない文字は紙では切れる。入れたそばで、その写真の下に知らせる。
   目安は index.astro の印刷の CSS（.pl-pr3・.pl-pr6）の寸法から出したもの。文字の幅は、全角＝1・半角＝0.5 で数える
   - 6枚：説明は3行まで（1行およそ25字）→ 約75字
   - 3枚：場所・部位と説明を合わせて11行まで（1行およそ15字）。どちらも100字までなので、両方が長いときだけ切れる */
const NOTE6 = 75, LINE3 = 15, ROWS3 = 11;
const textWidth = (s) => [...String(s || "")].reduce((w, ch) => w + (/[\u0020-\u007e\uff61-\uff9f]/.test(ch) ? 0.5 : 1), 0);
function overText(it) {
  if (per.get() === "6") {
    const w = Math.ceil(textWidth(it.note));
    return w > NOTE6 ? `6枚の台帳では、説明は約${NOTE6}字までしか入りません（いま約${w}字）。長い分は紙で切れるので、3枚の台帳にするか、短くしてください。` : "";
  }
  const lines = (s) => Math.max(1, Math.ceil(textWidth(s) / LINE3));
  return lines(it.place) + lines(it.note) > ROWS3 ? "場所・部位と説明が長く、台帳の枠に入りきりません。長い分は紙で切れるので、どちらかを短くしてください。" : "";
}
function showOver(it, li = nodes.get(it.id)) {
  const p = li?.querySelector(".pl-over");
  const t = overText(it);
  if (p && p.textContent !== t) p.textContent = t;
}
/* 「1ページの枚数」を変えたときに、入りきらなくなった枚数を添えて伝える */
function overNote() {
  const k = items.filter((it) => overText(it)).length;
  return k ? `${k}枚は、説明などが長くて台帳の枠に入りきりません（その写真の下に出ています）` : "";
}

/* ---------- 撮影日時の欄 ----------
   ふつうは日時の欄で、値は "YYYY-MM-DDTHH:MM" か空。日時の欄がない古いブラウザでは文字の欄になるので、
   2026-11-18 09:30／2026/11/18 9:30 などを "2026-11-18T09:30" にそろえて受け取る。読めなければ null */
const DATE_ERR = "日時を読み取れませんでした。「2026-11-18 09:30」の形（年-月-日 時:分）で入れてください。";
function parseDate(v) {
  const m = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})[ T](\d{1,2}):(\d{2})/.exec(v);
  if (!m) return null;
  const [y, mo, d, h, mi] = m.slice(1).map(Number);
  const t = new Date(y, mo - 1, d, h, mi);
  if (t.getFullYear() !== y || t.getMonth() !== mo - 1 || t.getDate() !== d || h > 23 || mi > 59) return null;
  const p2 = (x) => String(x).padStart(2, "0");
  return `${y}-${p2(mo)}-${p2(d)}T${p2(h)}:${p2(mi)}`;
}
/* 日時の欄の下に、理由を文字で出す（色だけで示さない。空にすると消える）。欄とは aria-describedby で結んである */
function dateError(inp, row, text) {
  const p = row.querySelector(".pl-err");
  if (p && p.textContent !== text) p.textContent = text;
  if (text) inp.setAttribute("aria-invalid", "true");
  else inp.removeAttribute("aria-invalid");
}

/* ---------- 途中保存（この端末のブラウザにだけ） ---------- */
let storeOk = true;  // 一度失敗したら、それ以降は保存しない（ツールはそのまま使える）
function storeFailed() {
  if (!storeOk) return;
  storeOk = false;
  el.saved.textContent = "途中の保存ができませんでした（ブラウザの保存できる量を超えたか、プライベートブラウズ中です）。台帳づくりはそのまま続けられますが、ページを閉じると消えます。";
  el.saved.classList.add("ng");
  // 使っている途中で保存できなくなったときは、読み上げでも伝える（保存できたことは、毎回は読まない）
  if (items.length) say("途中の保存ができませんでした。台帳づくりは続けられますが、ページを閉じると、入れた写真と説明は消えます。");
}
const saving = (p) => { if (storeOk) p.then(savedNote, storeFailed); };
function savedNote() {
  if (!storeOk) return;
  const d = new Date();
  // 元の写真もそのまま保存しているので、使っている大きさを数字で見せる（容量を使っていることに気づけるように）
  const mb = items.reduce((s, it) => s + (it.size || 0), 0) / 1048576;
  const size = mb >= 1024 ? `約${(mb / 1024).toFixed(1)}GB` : `約${Math.max(1, Math.round(mb))}MB`;
  el.saved.textContent = `写真${items.length}枚・${size}を、この端末のブラウザにだけ自動で保存しています（${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")} 保存）。次に開いたときも続きから使えます。使い終わったら「リセット」で消してください。`;
}
let stateTimer = 0;
function saveState() {
  if (!storeOk) return;
  clearTimeout(stateTimer);
  stateTimer = setTimeout(() => saving(store.putState({ v: 1, ids: items.map((it) => it.id), seq, manual, order: order.get(), per: per.get(), title: el.title.value, by: el.by.value })), 300);
}
const metaTimers = new Map();
function saveMeta(it) {
  if (!storeOk) return;
  clearTimeout(metaTimers.get(it.id));
  metaTimers.set(it.id, setTimeout(() => { metaTimers.delete(it.id); saving(store.putMeta([it])); }, 400));
}

/* ---------- 写真を受け取る ---------- */
const isImage = (f) => f.type.startsWith("image/") || /\.(jpe?g|png|webp|gif|bmp|avif|heic|heif)$/i.test(f.name);
const isJpeg = (f) => f.type === "image/jpeg" || /\.jpe?g$/i.test(f.name);

/* 元の写真から、2つの大きさの JPEG（blob: URL）を作る。写真の向き（Exif）はブラウザが合わせて描く
   - src：長い辺 THUMB。台帳の印刷に使う
   - mini：長い辺 MINI。画面の一覧に使う（300枚並べても、ブラウザのメモリーを食わない） */
function shrink(source, w, h, long, quality) {
  const k = Math.min(1, long / Math.max(w, h));
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(w * k));
  c.height = Math.max(1, Math.round(h * k));
  const cx = c.getContext("2d");
  cx.fillStyle = "#fff";
  cx.fillRect(0, 0, c.width, c.height);
  cx.drawImage(source, 0, 0, c.width, c.height);
  return new Promise((res, rej) => c.toBlob((b) => { const size = { w: c.width, h: c.height }; c.width = c.height = 0; b ? res({ blob: b, ...size }) : rej(new Error("toBlob")); }, "image/jpeg", quality));
}
async function thumb(file) {
  const url = URL.createObjectURL(file), img = new Image();
  try {
    img.src = url;
    await img.decode();
    const big = await shrink(img, img.naturalWidth, img.naturalHeight, THUMB, 0.85);
    img.src = ""; // 元の大きな写真を早めに手放す
    const bigUrl = URL.createObjectURL(big.blob);
    // 一覧用は、縮めた写真からさらに縮める（元の写真をもう一度読まない）
    const mid = new Image();
    mid.src = bigUrl;
    await mid.decode();
    const mini = await shrink(mid, big.w, big.h, MINI, 0.8);
    return { src: bigUrl, mini: URL.createObjectURL(mini.blob), bigBlob: big.blob, miniBlob: mini.blob, w: big.w, h: big.h };
  } finally {
    URL.revokeObjectURL(url);
  }
}
const release = (it) => { URL.revokeObjectURL(it.src); URL.revokeObjectURL(it.mini); };

async function readDate(file) {
  if (isJpeg(file)) {
    try { const d = exifDate(await file.slice(0, EXIF_BYTES).arrayBuffer()); if (d) return { date: d, from: "exif" }; } catch (e) {}
  }
  const d = file.lastModified ? fileIso(file.lastModified) : null;
  return { date: d, from: d ? "file" : null };
}

async function add(files) {
  if (busy) return;
  const all = [...files];
  if (!all.length) return;
  const imgs = all.filter(isImage);
  const notes = [];
  if (imgs.length < all.length) notes.push(["warn", `画像ではないファイル（${all.length - imgs.length}件）は飛ばしました。`]);
  const room = MAX_PHOTOS - items.length;
  if (imgs.length > room) notes.push(["warn", room > 0 ? `写真は${MAX_PHOTOS}枚までなので、はじめの${room}枚を入れました。` : `写真はもう${MAX_PHOTOS}枚入っています。台帳を分けて作ってください。`]);
  const todo = imgs.slice(0, Math.max(0, room));

  busy = true;
  el.drop.setAttribute("aria-busy", "true");
  progress(0, todo.length);
  // 読み上げは始まりと終わりだけ（1枚ごとの数は読まない）
  if (todo.length > 1) say(`写真を${todo.length}枚読み込んでいます…`);
  let failed = 0, big = 0, noExif = 0, done = 0, next = 0;
  const got = new Array(todo.length);
  // 同時に読むのは数枚まで（全部を一度に開くと、大きな写真でメモリーがあふれる）
  const worker = async () => {
    while (next < todo.length) {
      const i = next++, f = todo[i];
      if (f.size === 0) failed++;
      else if (f.size > MAX_MB * 1048576) big++;
      else {
        try {
          const [t, d] = await Promise.all([thumb(f), readDate(f)]);
          if (d.from !== "exif") noExif++;
          got[i] = { id: ++seq, file: f, name: f.name, size: f.size, ...d, ...t, place: "", note: "" };
        } catch (e) { failed++; }
      }
      progress(++done, todo.length);
    }
  };
  await Promise.all(Array.from({ length: Math.min(PARALLEL, todo.length) }, worker));
  const added = got.filter(Boolean);
  items.push(...added); // 入れた順を保つ
  if (!manual) items = sortItems(items, order.get());
  if (added.length) { saving(store.addPhotos(added)); saveState(); }
  busy = false;
  el.drop.setAttribute("aria-busy", "false");
  el.prog.hidden = true;

  if (big) notes.push(["warn", `${big}枚は${MAX_MB}MBより大きいため、入れませんでした。`]);
  if (failed) notes.push(["warn", `${failed}枚の写真を開けませんでした。JPEG か PNG で保存し直すと使えます（iPhone の HEIC は、Safari 以外では開けないことがあります）。`]);
  if (noExif) notes.push(["info", `${noExif}枚は写真の中に撮影日時が入っていなかったので、ファイルの日時を使いました（LINE などで送られた写真によくあります）。日付は台帳を作る前に直せます。`]);
  if (items.length > MOBILE_SOFT && small() && !warnedMobile) {
    warnedMobile = true;
    notes.push(["info", `写真が${MOBILE_SOFT}枚を超えました。スマホやタブレットでは、写真が多いと動きが重くなったり、ページが閉じたりすることがあります。たくさんの写真で台帳を作るときは、パソコンのほうが安定します。`]);
  }
  showMsgs(el.msgs, notes);
  draw(spoken(notes)); // 読み上げは、枚数とお知らせをまとめて1回に
  // 次にやること（場所・説明を書く）へ：入れた写真のうち、いちばん前に並んだものの「場所・部位」欄へ
  const first = items.find((it) => added.includes(it));
  const inp = first && nodes.get(first.id)?.querySelector('[data-f="place"]');
  if (inp) { reveal(nodes.get(first.id)); inp.focus({ preventScroll: true }); }
  else if (todo.length) reveal(el.work);
}
/* スマホ・タブレット（指で操作する画面）か */
const small = () => window.matchMedia?.("(pointer: coarse)").matches;
let warnedMobile = false;

function progress(done, total) {
  el.prog.hidden = total < 2;
  el.progT.textContent = `写真を読み込んでいます… ${done} / ${total}`;
  el.progBar.style.width = total ? `${Math.round((done / total) * 100)}%` : "0";
}

/* ---------- 一覧（1枚ずつ、場所・説明・日時を直せる） ---------- */
/* 欄の名前は「No.3の場所・部位」のように番号から読む（どの行も同じ「場所・部位」だと、読み上げでどの写真か分からない）。
   番号は見た目では行の頭に出ているので、名前の「No.3の」は読み上げ用だけ */
function rowHTML(it, i) {
  const n = i + 1, last = i === items.length - 1;
  const date = it.date ? it.date.slice(0, 16) : "";
  const no = `<span class="sr-only pl-no">No.${n}の</span>`;
  return `<li class="pl-row" data-id="${it.id}">
    <img class="pl-th" src="${esc(it.mini)}" alt="No.${n}の写真" width="${it.w}" height="${it.h}" loading="lazy" decoding="async" />
    <div class="pl-main">
      <div class="pl-top">
        <span class="pl-n">No.${n}</span>
        <label class="pl-date"><span class="sr-only pl-no-date">No.${n}の撮影日時</span><input type="datetime-local" class="inp" data-f="date" value="${esc(date)}" aria-describedby="pl-derr-${it.id}" /></label>
        ${it.from === "file" ? `<span class="pl-src" title="写真の中に撮影日時がなかったので、ファイルの日時を入れています">ファイルの日時</span>` : ""}
      </div>
      <p class="pl-err" id="pl-derr-${it.id}"></p>
      <label class="pl-f"><span class="pl-l">${no}場所・部位</span><input type="text" class="inp" data-f="place" maxlength="100" value="${esc(it.place)}" placeholder="例：1階 廊下" aria-describedby="pl-over-${it.id}" /></label>
      <label class="pl-f"><span class="pl-l">${no}説明</span><input type="text" class="inp" data-f="note" maxlength="100" value="${esc(it.note)}" placeholder="例：配管の保温 施工後" aria-describedby="pl-over-${it.id}" /></label>
      <p class="pl-over" id="pl-over-${it.id}"></p>
      <p class="pl-file">${esc(it.name)}</p>
    </div>
    <div class="pl-ctl">
      <button type="button" class="btn btn-ghost btn-sm" data-act="up" aria-label="No.${n}をひとつ前へ"${i === 0 ? " disabled" : ""}>${svg("up", 15)}</button>
      <button type="button" class="btn btn-ghost btn-sm" data-act="down" aria-label="No.${n}をひとつ後ろへ"${last ? " disabled" : ""}>${svg("down", 15)}</button>
      <button type="button" class="btn btn-ghost btn-sm" data-act="del" aria-label="No.${n}を外す">${svg("x", 15)}</button>
    </div>
  </li>`;
}

/* 一覧の行は写真ごとに1回だけ作り、あとは並べ替え・番号の付け直しだけをする
   （300行を毎回作り直すと、並べ替えのたびに数秒かかり、一覧の写真も読み込み直しになる） */
const nodes = new Map(); // id → <li>
function rowNode(it) {
  let li = nodes.get(it.id);
  if (!li) {
    const t = document.createElement("template");
    t.innerHTML = rowHTML(it, 0).trim();
    li = t.content.firstElementChild;
    nodes.set(it.id, li);
    showOver(it, li); // 続きから開いたときも、入りきらない説明があれば知らせる
  }
  return li;
}
function renumber(li, i) {
  const n = i + 1;
  const [up, down, del] = li.querySelectorAll("[data-act]");
  if (li._n !== n) { // 番号が変わった行だけ書き直す（写真を足すたびに、全部の行を書き換えないように）
    li._n = n;
    li.querySelector(".pl-n").textContent = `No.${n}`;
    li.querySelector(".pl-no-date").textContent = `No.${n}の撮影日時`;
    li.querySelectorAll(".pl-no").forEach((s) => { s.textContent = `No.${n}の`; });
    li.querySelector(".pl-th").alt = `No.${n}の写真`;
    up.setAttribute("aria-label", `No.${n}をひとつ前へ`);
    down.setAttribute("aria-label", `No.${n}をひとつ後ろへ`);
    del.setAttribute("aria-label", `No.${n}を外す`);
  }
  up.disabled = i === 0;
  down.disabled = i === items.length - 1;
}
/* 場所・説明の欄を、items の中身に合わせる（まとめて入れたあと） */
function refreshFields() {
  items.forEach((it) => {
    const li = nodes.get(it.id);
    if (!li) return;
    li.querySelector('[data-f="place"]').value = it.place;
    li.querySelector('[data-f="note"]').value = it.note;
  });
}

function draw(extra = "") {
  const keep = new Set(items.map((it) => it.id));
  for (const [id, li] of nodes) if (!keep.has(id)) { li.remove(); nodes.delete(id); }
  const frag = document.createDocumentFragment();
  items.forEach((it, i) => { const li = rowNode(it); renumber(li, i); frag.appendChild(li); });
  el.list.appendChild(frag); // すでにある行は、作り直さずに並びだけ変わる
  el.sample.hidden = items.length > 0;
  el.work.hidden = items.length === 0;
  summary(extra);
}

/* 枚数とページ数。変わったときは読み上げでも伝える（extra は、いっしょに読むお知らせ）。
   以前は #pl-out-t を role="status" にしていたが、写真が0枚のあいだ隠れている欄の中では読まれないことがあるため */
function summary(extra = "") {
  const n = items.length, pages = Math.ceil(n / Number(per.get()));
  el.outT.textContent = n ? `写真 ${n}枚 → 台帳 ${pages}ページ` : "";
  el.outD.textContent = manual ? "並べ替えた順で台帳にします" : order.get() === "date" ? "撮影日時の古い順に並んでいます" : "ファイル名の順に並んでいます";
  say([n ? `写真 ${n}枚、台帳 ${pages}ページ` : "", extra].filter(Boolean).join("。"));
}

el.list.addEventListener("input", (e) => {
  const f = e.target.dataset.f, row = e.target.closest(".pl-row");
  if (!f || !row) return;
  const it = items.find((x) => x.id === Number(row.dataset.id));
  if (!it) return;
  if (f === "date") {
    // 形が合うときだけ受け取る。合わないあいだは前の日時のまま（理由は、欄を離れたときに出す）
    const v = e.target.value.trim(), d = v ? parseDate(v) : "";
    if (d === null) return;
    dateError(e.target, row, "");
    it.date = d ? `${d}:00` : null;
    it.from = d ? "manual" : null;
    row.querySelector(".pl-src")?.remove();
  } else {
    it[f] = clip(e.target.value);
    // 台帳の枠に入りきらなくなったら、その場で知らせる（読み上げは、出たときに1回だけ）
    const p = row.querySelector(".pl-over"), was = p?.textContent;
    showOver(it, row);
    if (!was && p?.textContent) say(p.textContent);
  }
  saveMeta(it);
});
/* 文字の欄になった日時の欄で、読めない形のまま離れたら、欄の下に理由を出す */
el.list.addEventListener("change", (e) => {
  if (e.target.dataset.f !== "date") return;
  const v = e.target.value.trim(), row = e.target.closest(".pl-row");
  if (!row || !v || parseDate(v)) return;
  dateError(e.target, row, DATE_ERR);
  say(`${row.querySelector(".pl-n").textContent}の撮影日時：${DATE_ERR}`);
});

/* Enter で次の欄へ：場所・部位 → 説明 → 次の写真の場所・部位。最後の写真の説明なら「写真を追加」へ */
el.list.addEventListener("keydown", (e) => {
  if (e.key !== "Enter" || e.isComposing || e.keyCode === 229) return; // 日本語の変換を確定する Enter は使わない
  const f = e.target.dataset.f, row = e.target.closest(".pl-row");
  if (!row || (f !== "place" && f !== "note")) return;
  e.preventDefault();
  if (f === "place") return row.querySelector('[data-f="note"]').focus();
  const next = row.nextElementSibling?.querySelector('[data-f="place"]');
  if (next) { next.focus({ preventScroll: true }); next.scrollIntoView({ block: "nearest", behavior: reduceMotion() ? "auto" : "smooth" }); }
  else el.addDrop.focus();
});

el.list.addEventListener("click", (e) => {
  const b = e.target.closest("[data-act]");
  if (!b) return;
  const id = Number(b.closest(".pl-row").dataset.id), act = b.dataset.act;
  const i = items.findIndex((x) => x.id === id);
  if (i < 0) return;
  if (act === "del") {
    release(items[i]);
    items.splice(i, 1);
    saving(store.remove(id));
    saveState();
    draw();
    // 外したあとは、次の写真（なければ前の写真）の×にフォーカスを移す
    const next = items[Math.min(i, items.length - 1)];
    if (next) el.list.querySelector(`[data-id="${next.id}"] [data-act="del"]`)?.focus();
    else el.file.focus();
    return;
  }
  const j = act === "up" ? i - 1 : i + 1;
  if (j < 0 || j >= items.length) return;
  [items[i], items[j]] = [items[j], items[i]];
  manual = true;
  clearOrderMark();
  draw();
  saveState();
  // 動かした写真の同じボタンに、もう一度フォーカスを戻す（続けて押せるように）
  const again = el.list.querySelector(`[data-id="${id}"] [data-act="${act}"]`);
  if (again && !again.disabled) again.focus();
  else el.list.querySelector(`[data-id="${id}"] [data-act]:not([disabled])`)?.focus();
});

/* 手で並べ替えたら、「撮影日時順」などの押された印を外す */
function clearOrderMark() {
  document.querySelectorAll('[data-pick="order"] button').forEach((x) => x.setAttribute("aria-pressed", "false"));
}

/* ---------- 説明をまとめて入れる ---------- */
el.notesApply.addEventListener("click", () => {
  if (!items.length) return showMsgs(el.notesMsgs, [["err", "先に写真を入れてください。説明は、並んでいる写真の No.1 から順に入ります。"]]);
  const rows = parseNotes(el.notes.value);
  if (!rows.length) return showMsgs(el.notesMsgs, [["err", "説明が入っていません。1行に1枚ずつ書くか、Excel の「場所」「説明」の2列をコピーして貼り付けてください。"]]);
  rows.slice(0, items.length).forEach((r, i) => {
    if (r.place != null) items[i].place = r.place;
    items[i].note = r.note;
  });
  const notes = [["ok", `No.1〜No.${Math.min(rows.length, items.length)} に説明を入れました。`]];
  if (rows.length > items.length) notes.push(["warn", `写真より説明が${rows.length - items.length}行多かったので、あまった行は使っていません。`]);
  showMsgs(el.notesMsgs, notes);
  refreshFields();
  saving(store.putMeta(items));
});

/* ---------- 持ち出す ---------- */
const need = () => {
  if (items.length) return true;
  showMsgs(el.msgs, [["err", "写真が入っていません。「写真を選ぶ」から写真を入れてください。"]]);
  return false;
};
const title = () => clip(el.title.value) || "写真台帳";

function print() {
  if (!need()) return;
  // 台帳の枠に入りきらない説明があれば、刷る前に確かめる（紙では切れて読めなくなるため）。やめたら、直す欄へ
  const over = items.flatMap((it, i) => (overText(it) ? [i] : []));
  if (over.length) {
    const nos = over.slice(0, 10).map((i) => `No.${i + 1}`).join("、") + (over.length > 10 ? ` ほか${over.length - 10}枚` : "");
    const what = per.get() === "6" ? "説明が長く" : "場所・部位と説明が長く";
    if (!window.confirm(`${nos} は、${what}、台帳の枠に入りきりません。このまま印刷すると、長い分は紙で切れます。\n\nこのまま印刷しますか？（「キャンセル」で、直す欄に移ります）`)) {
      const li = nodes.get(items[over[0]].id);
      reveal(li);
      li?.querySelector('[data-f="note"]')?.focus({ preventScroll: true });
      return;
    }
  }
  const n = Number(per.get()), pages = paginate(items.map((it, i) => ({ it, no: i + 1 })), n);
  const by = clip(el.by.value);
  const head = (p) => `<header class="pl-pr-head"><h1>${esc(title())}</h1><p>${by ? esc(by) + "　" : ""}${p + 1} / ${pages.length}</p></header>`;
  const meta = ({ it, no }) => `<dl>
      <div><dt>No.</dt><dd>${no}</dd></div>
      <div><dt>撮影日</dt><dd>${esc(dateText(it.date))} ${esc(timeText(it.date))}</dd></div>
      <div><dt>場所・部位</dt><dd>${esc(it.place)}</dd></div>
      <div class="pl-pr-note"><dt>説明</dt><dd>${esc(it.note)}</dd></div>
    </dl>`;
  const html = pages.map((list, p) => n === 3
    ? `<section class="pr-page pl-pr pl-pr3">${head(p)}${list.map((x) => `<div class="pl-pr-row"><div class="pl-pr-ph"><img src="${esc(x.it.src)}" alt="" /></div>${meta(x)}</div>`).join("")}</section>`
    : `<section class="pr-page pl-pr pl-pr6">${head(p)}<div class="pl-pr-grid">${list.map((x) => `<div class="pl-pr-cell"><div class="pl-pr-ph"><img src="${esc(x.it.src)}" alt="" /></div>${meta(x)}</div>`).join("")}</div></section>`
  ).join("");
  printHTML(html);
}
el.print.addEventListener("click", print);
el.print2.addEventListener("click", print);

el.csv.addEventListener("click", () => {
  if (!need()) return;
  download(new Blob([toCsv(items, names())], { type: "text/csv;charset=utf-8" }), `${safeName(title(), "写真台帳")}_一覧_${stamp()}.csv`);
});

const names = () => uniqueNames(items.map((it, i) => newName(it, i + 1, items.length >= 1000 ? 4 : 3)));

el.zip.addEventListener("click", async () => {
  if (!need() || busy) return;
  busy = true;
  el.zip.disabled = true;
  el.prog.hidden = false;
  say("写真をZIPにまとめています…"); // できたときは、下のお知らせ（showMsgs）が読み上げにも入る
  try {
    const n = names(), csv = toCsv(items, n);
    // ZIP はブラウザのメモリーの中で組み立てるので、MAX_ZIP_MB ごとに分けて、1つずつ作っては保存する
    const parts = splitBySize(items.map((it, i) => ({ it, name: n[i] })), MAX_ZIP_MB * 1048576);
    const base = `${safeName(title(), "写真台帳")}_写真_${stamp()}`;
    for (let k = 0; k < parts.length; k++) {
      el.progT.textContent = parts.length > 1 ? `ZIPにまとめています… ${k + 1} / ${parts.length}` : "ZIPにまとめています…";
      el.progBar.style.width = `${Math.round(((k + 0.5) / parts.length) * 100)}%`;
      // 写真（JPEG など）はもう圧縮されているので、そのまま入れる（速く、大きさもほぼ変わらない）。一覧はどのZIPにも入れる
      const files = parts[k].map((x) => ({ name: x.name, data: x.it.file, compress: false }));
      files.push({ name: "一覧.csv", data: csv });
      download(await makeZip(files), parts.length > 1 ? `${base}_${k + 1}of${parts.length}.zip` : `${base}.zip`);
      if (k < parts.length - 1) await new Promise((r) => setTimeout(r, 1000)); // 保存が始まってから次へ（前のZIPを手放してから作る）
    }
    showMsgs(el.msgs, [["ok", parts.length > 1
      ? `写真が多いので、ZIPを${parts.length}つに分けて保存しました（1つ${MAX_ZIP_MB}MBまで）。ブラウザによっては、複数のファイルを保存してよいかの確認が出ます。どのZIPにも、全体の一覧（一覧.csv）が入っています。`
      : `名前を「001_撮影日_場所」の形に付け直した写真${items.length}枚と、一覧のCSVをZIPで保存しました。`]]);
  } catch (e) {
    showMsgs(el.msgs, [["err", "ZIPを作れませんでした。ほかのタブやアプリを閉じてから、もう一度試してください。"]]);
  } finally {
    busy = false;
    el.zip.disabled = false;
    el.prog.hidden = true;
    say("");
  }
});

el.reset.addEventListener("click", () => {
  if (busy) return;
  if (items.length && !window.confirm(`入れた写真${items.length}枚と説明を消して、最初からにします。この端末に保存している途中の内容も消えます。よろしいですか？`)) return;
  items.forEach(release);
  saving(store.clear());
  el.saved.textContent = "";
  warnedMobile = false;
  items = [];
  manual = false;
  order.set("date", false);
  el.title.value = el.by.value = el.notes.value = "";
  showMsgs(el.msgs, []);
  showMsgs(el.notesMsgs, []);
  draw();
  el.file.focus(); // 押した「リセット」は隠れるので、写真を選ぶ欄へ
});

/* ---------- ファイル置き場（左の大きな置き場と、一覧の下の「写真を追加」） ---------- */
["dragover", "drop"].forEach((t) => window.addEventListener(t, (e) => { if (e.dataTransfer?.types?.includes("Files")) e.preventDefault(); }));
function bindDrop(zone, input) {
  zone.addEventListener("dragenter", (e) => { e.preventDefault(); zone.classList.add("over"); });
  zone.addEventListener("dragover", (e) => { e.preventDefault(); zone.classList.add("over"); });
  zone.addEventListener("dragleave", (e) => { if (!zone.contains(e.relatedTarget)) zone.classList.remove("over"); });
  zone.addEventListener("drop", (e) => { e.preventDefault(); zone.classList.remove("over"); add(e.dataTransfer?.files || []); });
  input.addEventListener("change", () => { add(input.files || []); input.value = ""; });
}
bindDrop(el.drop, el.file);
bindDrop(el.addDrop, el.addFile);
// 「写真を追加」はふつうのボタン（キーボード・読み上げでもそのまま押せる）。押したら、隠してあるファイルの欄を開く
el.addDrop.addEventListener("click", () => el.addFile.click());
el.title.addEventListener("input", saveState);
el.by.addEventListener("input", saveState);

/* ---------- 開いたとき：前回の続きがあれば戻す ---------- */
async function restore() {
  let saved = null;
  try { saved = await store.load(); } catch (e) { storeFailed(); return; } // 保存の仕組みが使えない環境では、保存なしで動く（そのことは一覧の下に出す）
  if (!saved || items.length) return;
  const { state: s, photos } = saved;
  for (const p of photos) {
    items.push({ ...p, bigBlob: p.big, miniBlob: p.mini, src: URL.createObjectURL(p.big), mini: URL.createObjectURL(p.mini) });
  }
  seq = Math.max(s.seq || 0, ...items.map((it) => it.id));
  manual = !!s.manual;
  el.title.value = s.title || "";
  el.by.value = s.by || "";
  if (s.per) per.set(s.per, false);
  if (s.order) order.set(s.order, false);
  if (manual) clearOrderMark();
  draw();
  const when = s.savedAt ? new Date(s.savedAt) : null;
  const at = when ? `${when.getMonth() + 1}月${when.getDate()}日 ${String(when.getHours()).padStart(2, "0")}:${String(when.getMinutes()).padStart(2, "0")}` : "前回";
  showMsgs(el.msgs, [["ok", `${at}に保存した続き（写真${items.length}枚）を開きました。最初からにするときは「リセット」を押してください。`]]);
  savedNote();
  // 開いたとたんにページの途中の欄へ飛ばさない（読み上げでは、どこにいるか分からなくなる）。
  // 説明がまだの写真があれば、そこへ移るボタンをお知らせの下に添える（次にお知らせを出すときに消える）
  if (items.some((it) => !it.place && !it.note)) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "btn btn-ghost btn-sm pl-jump";
    b.textContent = "説明がまだの写真へ移る";
    b.addEventListener("click", () => {
      const it = items.find((x) => !x.place && !x.note) || items[0];
      const li = it && nodes.get(it.id);
      if (!li) return b.remove();
      reveal(li);
      li.querySelector('[data-f="place"]').focus({ preventScroll: true });
      b.remove();
    });
    el.msgs.append(b);
  }
}

draw();
restore();
