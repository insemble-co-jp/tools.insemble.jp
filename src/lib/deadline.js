/* ===========================================================
   あと何日？ — 時間の計算・表示の言い方・貼り付けの読み取り・保存データの整理
   画面（DOM）には触らない。動きは src/scripts/tools/deadline.js
   残り時間は毎回「期限 − いまの時刻」で出す（タイマーで足し算しない）
   =========================================================== */

export const DAY = 864e5, HOUR = 36e5, MIN = 6e4;
export const WD = ["日", "月", "火", "水", "木", "金", "土"];
export const STORE_KEY = "atonannichi.v1";
export const VERSION = 1;
const MAX_ITEMS = 300;
const MAX_TEXT = 120;
export const MAX_WHO = 30;
export const MAX_TAG = 30;
const MAX_TAGS = 8;

export const pad2 = (n) => String(n).padStart(2, "0");
/** その日の 0:00 */
export const sod = (t) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };
export const ymd = (t) => { const d = new Date(t); return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`; };
export const md = (t) => { const d = new Date(t); return `${d.getMonth() + 1}月${d.getDate()}日(${WD[d.getDay()]})`; };
export const hm = (t) => { const d = new Date(t); return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`; };
export const uid = () => (globalThis.crypto?.randomUUID ? crypto.randomUUID().slice(0, 12) : Math.random().toString(36).slice(2, 11));

/* ---------- 期限の日時 ----------
   日付だけなら、その日の 23:59:59 まで（ローカル時刻）。23:59 を選んだときも 59秒まで含める */
export function dueAt(dateStr, timeStr) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr || "");
  if (!m) return null;
  const [h, mi] = /^\d{1,2}:\d{2}$/.test(timeStr || "") ? timeStr.split(":").map(Number) : [23, 59];
  const d = new Date(+m[1], +m[2] - 1, +m[3], h, mi, h === 23 && mi === 59 ? 59 : 0, 0);
  // 2月30日 などは別の日にずれるので、はじく
  if (d.getFullYear() !== +m[1] || d.getMonth() !== +m[2] - 1 || d.getDate() !== +m[3] || h > 23 || mi > 59) return null;
  return d.getTime();
}
/** 時刻が「その日いっぱい（23:59）」か */
export const isEndOfDay = (t) => { const d = new Date(t); return d.getHours() === 23 && d.getMinutes() === 59; };

/* ---------- 残り時間の言い方（日 → 時間 → 分） ----------
   7日以上「8日」／1〜7日「2日14時間」／10〜24時間「18時間」／1〜10時間「9時間12分」／1時間未満「48分」 */
export function parts(diff) {
  const d = Math.floor(diff / DAY), h = Math.floor((diff % DAY) / HOUR), m = Math.floor((diff % HOUR) / MIN);
  if (d >= 7) return { g: "d", p: [{ v: d, u: "日" }] };
  if (d >= 1) return { g: "dh", p: h ? [{ v: d, u: "日" }, { v: h, u: "時間" }] : [{ v: d, u: "日" }] };
  if (h >= 10) return { g: "h", p: [{ v: h, u: "時間" }] };
  if (h >= 1) return { g: "hm", p: m ? [{ v: h, u: "時間" }, { v: m, u: "分" }] : [{ v: h, u: "時間" }] };
  if (m >= 1) return { g: "m", p: [{ v: m, u: "分" }] };
  return { g: "s", p: [{ v: 1, u: "分未満" }] };
}
export const ptext = (p) => p.map((x) => x.v + x.u).join("");
/** 期限を過ぎてからの時間 */
export function elapsed(diff) {
  const d = Math.floor(diff / DAY), h = Math.floor((diff % DAY) / HOUR), m = Math.floor((diff % HOUR) / MIN);
  if (d >= 1) return `${d}日${h ? h + "時間" : ""}`;
  if (h >= 1) return `${h}時間${m ? m + "分" : ""}`;
  return `${Math.max(m, 1)}分`;
}

/* ---------- 誰の締切か（who：空なら自分） ----------
   絞り込みの値（ui.who）は null＝すべて／""＝自分／それ以外＝その人 */
export const matchWho = (d, who) => who == null || (d.who || "") === who;
/** 締切に出てくる人（多い順。同じ数なら先に出てきた順） */
export function people(deadlines) {
  const n = new Map();
  for (const d of deadlines) if (d.who) n.set(d.who, (n.get(d.who) || 0) + 1);
  return [...n.keys()].sort((a, b) => n.get(b) - n.get(a));
}
/** お知らせ・完了リストで使う名前（人の締切は「田中：サイト公開」） */
export const label = (d) => (d.who ? `${d.who}：${d.title}` : d.title);

/* ---------- 状態：通常 → 注意（72時間以内）→ 緊急（24時間以内）→ 超過 ---------- */
export const RANK = { over: 0, urgent: 1, caution: 2, normal: 3 };
export function view(d, now) {
  const diff = d.dueDate - now, over = diff < 0;
  const st = over ? "over" : diff <= DAY ? "urgent" : diff <= 3 * DAY ? "caution" : "normal";
  const dd = Math.round((sod(d.dueDate) - sod(now)) / DAY); // カレンダーで何日後か
  let pill = { over: "期限オーバー", urgent: "24時間以内", caution: "まもなく", normal: "余裕あり" }[st];
  if (!over && dd === 0) pill = "今日が期限";
  else if (!over && dd === 1) pill = "明日が期限";
  const pr = over ? null : parts(diff);
  const span = Math.max(d.dueDate - d.createdAt, HOUR);
  return {
    st, pill, dd, over,
    g: pr ? pr.g : "over",
    parts: pr ? pr.p : [],
    short: over ? "期限オーバー" : "あと" + ptext(pr.p),
    overText: over ? `${elapsed(-diff)} 超過` : "",
    bar: Math.max(0, Math.min(1, diff / span)),
    dateLabel: `${md(d.dueDate)} ${hm(d.dueDate)}`,
  };
}

/* ---------- 今週の振り返り（月曜はじまり） ----------
   完了した締切は30日残る（tidy）ので、今週と先週の分は数えられる。サンプルは数えない
   期限内＝期限の日時より前に「完了」を押したもの */
export function weekStart(now) {
  const d = new Date(sod(now));
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return d.getTime();
}
export function weekly(deadlines, now) {
  const w0 = weekStart(now), p0 = weekStart(w0 - 1);
  const mine = deadlines.filter((d) => d.done && !d.sample);
  const count = (from, to) => { const l = mine.filter((d) => d.doneAt >= from && d.doneAt < to); return { n: l.length, ok: l.filter((d) => d.doneAt <= d.dueDate).length }; };
  const tw = count(w0, Infinity), lw = count(p0, w0);
  const say = (w, { n, ok }) =>
    ok === n ? (n === 1 ? `${w}は1件、期限内に終えました` : `${w}は${n}件、ぜんぶ期限内に終えました`)
    : ok ? `${w}は${n}件終えて、${ok}件が期限内でした`
    : `${w}は${n}件、終えました`;
  if (tw.n) return { n: tw.n, msg: say("今週", tw), sub: lw.ok && tw.ok > lw.ok ? `先週の${lw.ok}件をこえました` : "" };
  if (lw.n) return { n: 0, msg: say("先週", lw), sub: "" };
  return null;
}

/** お知らせの1行：いちばん近い（いちばん緊急な）締切を代表にする */
/** 絞り込んで、まだ終わっていない締切が0件のときの文言（who：null＝すべて／""＝自分／名前）。ほかの人の締切まで無いように見せない */
export const noneFor = (who) => (who == null ? "" : `${who ? `「${who}」` : "自分"}のまだ終わっていない締切はありません`);

export function notice(cards, who = null) {
  if (!cards.length && who != null) return { st: "normal", key: `none:${who}`, msg: noneFor(who), sub: "「すべて」を押すと、ほかの人の締切も表示します", dismissable: false };
  if (!cards.length) return { st: "normal", key: "none", msg: "締切はまだありません", sub: "「締切を追加」から入れると、いちばん近い締切の残り時間をここで知らせます", dismissable: false };
  const c = cards[0], t = c.title, v = c.v;
  // サンプルは落ち着いた色で。初めて開いた人に、自分の何かが期限切れになりそうな警告に見えないように
  if (c.sample) return { st: "normal", key: "sample", msg: `サンプル：「${t}」まで ${v.short}`, sub: "自分の締切を入れると、ここで知らせます", dismissable: false };
  const near = cards.filter((x) => x.v.st !== "normal").length;
  const more = near > 1 ? `ほか${near - 1}件も近づいています` : "";
  let msg, sub;
  if (v.st === "over") { msg = `「${t}」の期限を過ぎています`; sub = v.overText; }
  else if (v.pill === "今日が期限") { msg = `「${t}」は今日が期限です`; sub = v.short; }
  else if (v.st === "urgent") { msg = `「${t}」まで ${v.short}`; sub = v.pill; }
  else if (v.pill === "明日が期限") { msg = `「${t}」は明日が期限です`; sub = v.short; }
  else if (v.st === "caution") { msg = `「${t}」まで ${v.short}`; sub = ""; }
  else { msg = `次の締切「${t}」まで ${v.short}`; sub = "3日以内の締切はありません"; }
  if (more) sub = sub ? `${sub} · ${more}` : more;
  return { st: v.st, key: `${c.id}:${v.st}:${v.pill}`, msg, sub, dismissable: v.st !== "normal" };
}

/* ---------- Excel・スプレッドシートの関数（その締切の日付入り） ---------- */
export function formulas(due) {
  const d = new Date(due);
  const DATE = `DATE(${d.getFullYear()},${d.getMonth() + 1},${d.getDate()})`;
  return [
    { label: "今日から期限まで（日）", code: `=${DATE}-TODAY()` },
    { label: "DATEDIFで日数", code: `=DATEDIF(TODAY(),${DATE},"D")`, note: "期限を過ぎるとエラーになります" },
    { label: "残り時間（時間）", code: `=ROUNDDOWN((${DATE}+TIME(${d.getHours()},${d.getMinutes()},0)-NOW())*24,0)` },
    { label: "A2の日付まで（日）", code: "=A2-TODAY()", note: "A2のセルに期限日を入れて使います" },
  ];
}

/* ---------- 書き出し ---------- */
const fmtDate = (t) => ymd(t) + (isEndOfDay(t) ? "" : " " + hm(t));
const oneLine = (s) => String(s).replace(/[\t\r\n]+/g, " ").trim();
/** = + - @ で始まる名前は、Excel・スプレッドシートに貼ったとき数式として動かないよう ' を付ける */
const noFormula = (s) => (/^[=+\-@]/.test(s) ? "'" + s : s);
/** Notion・Excel・スプレッドシートに貼れる「タスク名<TAB>期限」。人の締切があれば3列目に担当 */
export function toTsv(deadlines) {
  const withWho = deadlines.some((d) => d.who);
  return deadlines.map((d) => `${noFormula(oneLine(d.title))}\t${fmtDate(d.dueDate)}${withWho ? "\t" + noFormula(oneLine(d.who || "")) : ""}`).join("\n");
}

/** 残り日数・状態の関数入り CSV（Excelで開くたびに更新される）。タイトルは数式として動かないようにする */
export function toCsv(deadlines) {
  const q = (v) => '"' + String(v).replace(/"/g, '""') + '"';
  const safe = noFormula;
  const fmt = (t) => { const d = new Date(t); return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()} ${hm(t)}`; };
  const withWho = deadlines.some((d) => d.who); // 担当は右端に足す（関数の参照する列がずれないように）
  const rows = [["締切", "期限", "残り日数", "残り時間（時間）", "状態", "完了", ...(withWho ? ["担当"] : [])]];
  [...deadlines].sort((a, b) => a.dueDate - b.dueDate).forEach((d, i) => {
    const r = i + 2;
    rows.push([safe(oneLine(d.title)), fmt(d.dueDate), `=IF(F${r}="済","",INT(B${r})-TODAY())`, `=IF(F${r}="済","",ROUNDDOWN((B${r}-NOW())*24,0))`,
      `=IF(F${r}="済","完了",IF(B${r}<NOW(),"期限オーバー",IF(B${r}-NOW()<=1,"緊急",IF(B${r}-NOW()<=3,"注意","通常"))))`, d.done ? "済" : "", ...(withWho ? [safe(oneLine(d.who || ""))] : [])]);
  });
  return "﻿" + rows.map((r) => r.map(q).join(",")).join("\r\n");
}

/* ---------- まとめて貼り付け（Notion・Excel・スプレッドシート・メモから） ----------
   1行に1件。「タスク名」と「期限」をタブ・カンマ・2つ以上の空白で区切る（順番はどちらでもよい）。もう1つあれば担当（誰の締切か）
   期限は 2026-10-10 / 2026/10/10 / 2026年10月10日 / 10/10 / 10月10日。後ろに 18:00 を付けると時刻も
   Notion の期間（2026年11月20日 → 2026年11月22日）は、終わりの日を期限にする
   1行目が見出し（タスク名・担当者・期限…）なら、列の名前で読み分け、ステータスなどほかの列は読み飛ばす */
const toHalf = (s) => s.replace(/[０-９：／－．，]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0)).replace(/　/g, " ");
export function parseDate(text, now) {
  const s = toHalf(String(text).split(/\s*(?:→|->|～|〜)\s*/).pop()).trim().replace(/\s*[（(][日月火水木金土][)）]\s*/g, " ").trim();
  let m = /^(\d{4})\s*[-/.年]\s*(\d{1,2})\s*[-/.月]\s*(\d{1,2})\s*日?(?:\s+|T)?(?:(\d{1,2})\s*[:時]\s*(\d{2})?\s*分?)?$/.exec(s);
  let y, mo, d, h, mi;
  if (m) [, y, mo, d, h, mi] = m;
  else {
    m = /^(\d{1,2})\s*[/月]\s*(\d{1,2})\s*日?(?:\s+(\d{1,2})\s*[:時]\s*(\d{2})?\s*分?)?$/.exec(s);
    if (!m) return null;
    [, mo, d, h, mi] = m;
    // 年がないときは今年。30日以上前の日付なら来年のこととみなす
    y = new Date(now).getFullYear();
    const guess = dueAt(`${y}-${pad2(mo)}-${pad2(d)}`);
    if (guess && guess < sod(now) - 30 * DAY) y += 1;
  }
  const time = h != null ? `${pad2(h)}:${pad2(mi || 0)}` : "";
  return dueAt(`${y}-${pad2(mo)}-${pad2(d)}`, time);
}
function splitLine(line) {
  if (line.includes("\t")) return line.split("\t");
  if (/[,，]/.test(line)) {
    // かんたんな CSV（"…" で囲んだカンマは区切らない。囲みの中の "" は " 1文字）
    const out = []; let cur = "", inQ = false;
    const src = line.replace(/，/g, ",");
    for (let i = 0; i < src.length; i++) {
      const ch = src[i];
      if (ch === '"') { if (inQ && src[i + 1] === '"') { cur += '"'; i++; } else inQ = !inQ; }
      else if (ch === "," && !inQ) { out.push(cur); cur = ""; }
      else cur += ch;
    }
    return [...out, cur];
  }
  const wide = line.split(/ {2,}|　+/);
  if (wide.length > 1) return wide;
  // 1つの空白しかないときは、末尾か先頭の日付らしいところで分ける
  const m = /^(.*\S)\s+(\S+(?:\s+\d{1,2}:\d{2})?)$/.exec(line) || [];
  return m.length ? [m[1], m[2]] : [line];
}
/* 見出しの言葉 → 列の役割（担当 → 期限 → 名前 の順に見る。「締切」だけなら名前、「締切日」なら期限） */
const H_WHO = /担当|誰|メンバー|assign|owner|person/i;
const H_DUE = /期限|期日|日付|日時|締切日|〆切日|due|date|deadline/i;
const H_TITLE = /タスク|件名|タイトル|名前|名称|締切|〆切|案件|やること|^(?:name|title|task)$/i;
/* 「完了」の列（「Excelに書き出す」の CSV など）。「状態」の列は関数なので見ない */
const H_DONE = /^(?:完了|済|済み|完了済み|done|completed)$/i;
const DONE_V = /^(?:済|済み|完了|完了済み|done|true|yes|✓|✔|☑|x|1)$/i;
function headerMap(cells, now) {
  if (cells.length < 2 || cells.some((c) => c.length > 20 || parseDate(c, now))) return null;
  const m = { who: -1, due: -1, title: -1, done: -1 };
  cells.forEach((c, j) => {
    if (m.who < 0 && H_WHO.test(c)) m.who = j;
    else if (m.due < 0 && H_DUE.test(c)) m.due = j;
    else if (m.title < 0 && H_TITLE.test(c)) m.title = j;
    else if (m.done < 0 && H_DONE.test(c)) m.done = j;
  });
  return m.who >= 0 || m.due >= 0 || m.title >= 0 ? m : null;
}
// 書き出すときに数式よけで付けた先頭の ' を外す（'=A1 → =A1）
const cut = (s, n) => s.replace(/^'(?=[=+\-@])/, "").slice(0, n).trim();
export function parseBulk(text, now) {
  const ok = [], bad = [];
  let head = null;
  String(text || "").split(/\r?\n/).slice(0, MAX_ITEMS).forEach((raw, i) => {
    // 極端に長い行で読み取りが重くならないように切る。タブは残す（先頭の空のセルを消すと、見出しと列がずれる）
    const line = raw.replace(/^ +|[ \r]+$/g, "").slice(0, 400);
    if (!line.trim()) return;
    const all = splitLine(line).map((c) => c.trim().replace(/^"|"$/g, "").trim());
    if (!ok.length && !bad.length && !head && (head = headerMap(all, now))) return; // 見出しの行
    if (head) {
      // 見出しがあるときは列の位置で読む（空のセルも数えたまま）
      const get = (j) => (j >= 0 ? all[j] || "" : "");
      let due = head.due >= 0 ? parseDate(get(head.due), now) : null;
      let at = head.due;
      if (!due) for (let j = all.length - 1; j >= 0; j--) { if (j === head.who || j === head.title) continue; const t = parseDate(all[j], now); if (t) { due = t; at = j; break; } }
      const title = cut(head.title >= 0 ? get(head.title) : all.find((c, j) => c && j !== at && j !== head.who) || "", MAX_TEXT);
      if (due && title) ok.push({ title, dueDate: due, who: cut(get(head.who), MAX_WHO), done: DONE_V.test(get(head.done)) });
      else bad.push({ line: i + 1, text: line.slice(0, 40) });
      return;
    }
    const cells = all.filter(Boolean);
    let at = -1, due = null;
    for (let j = cells.length - 1; j >= 0; j--) { const t = parseDate(cells[j], now); if (t) { at = j; due = t; break; } }
    if (at < 0 && cells.length === 1) {
      // 「サイト公開 10/10」のように、先頭が日付のことも
      const m = /^(\S+)\s+(.+)$/.exec(cells[0]);
      const t = m && parseDate(m[1], now);
      if (t) return ok.push({ title: cut(m[2], MAX_TEXT), dueDate: t, who: "" });
    }
    // 日付以外の1つ目が名前、2つ目が担当（短いときだけ。長ければ名前の続きとみなす）
    const rest = cells.filter((_, j) => j !== at);
    const who = rest.length === 2 && rest[1].length <= MAX_WHO ? rest.pop() : "";
    const title = cut(rest.join(" "), MAX_TEXT);
    if (due && title) ok.push({ title, dueDate: due, who });
    else if (i === 0 && cells.length > 1) return; // 1行目が「タスク名 / 期限」のような見出しなら飛ばす
    else bad.push({ line: i + 1, text: line.slice(0, 40) });
  });
  return { ok, bad };
}

/* ---------- CSV ファイルの読み込み ----------
   「Excelに書き出す」の CSV（UTF-8）も、日本語版の Excel で保存し直した CSV（Shift_JIS）も読めるように、
   UTF-8 で読めなければ Shift_JIS で読み直す */
export const MAX_FILE = 1024 * 1024; // 1MB（締切 300件には十分）
export function decodeText(buf) {
  try { return new TextDecoder("utf-8", { fatal: true }).decode(buf).replace(/^\uFEFF/, ""); }
  catch (e) { return new TextDecoder("shift_jis").decode(buf); }
}
/** すでにある締切と同じもの（名前・期限・担当が同じ）。バックアップを読み戻したときに二重にしない */
export const sameKey = (d) => `${d.title}\n${d.dueDate}\n${d.who || ""}`;

/* ---------- 今日やることの「案件」（tag：空ならなし） ---------- */
/** 「自社サイト_事例の掲載」を案件と内容に分ける。分けられなければ null。
    「logo_v2.png」のような英数字だけの文字はファイル名などのことが多いので、知っている案件のときだけ分ける */
export function splitTag(text, known = []) {
  const m = /^([^_＿]+)[_＿]+(.+)$/.exec(text.trim());
  if (!m) return null;
  const tag = m[1].trim(), rest = m[2].trim();
  if (!tag || !rest || tag.length > MAX_TAG) return null;
  if (!known.includes(tag) && !/[^\x00-\x7F＿]/.test(text)) return null;
  return { tag, text: rest };
}
/** 最近使った案件に足す（新しい順。古いものから忘れる） */
export const pushTag = (tags, tag) => (tag ? [tag, ...tags.filter((x) => x !== tag)].slice(0, MAX_TAGS) : tags);
/** 案件ごとにまとめる。先に作った案件から順（足しても並びが動かないように）。案件なしは最後 */
export function groupTasks(tasks) {
  const g = new Map();
  for (const t of tasks) {
    const x = g.get(t.tag) || { tag: t.tag, first: Infinity, items: [] };
    x.first = Math.min(x.first, t.createdAt); x.items.push(t);
    g.set(t.tag, x);
  }
  return [...g.values()].sort((a, b) => !a.tag - !b.tag || a.first - b.first);
}

/* ---------- 保存データ：読み込み・古い形の変換・壊れたものの除外 ---------- */
const str = (v) => (typeof v === "string" ? v.trim().slice(0, MAX_TEXT) : "");
const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && v ? Date.parse(v) || NaN : NaN);
export function normalize(raw, now) {
  const src = raw && typeof raw === "object" ? raw : {};
  const tasks = (Array.isArray(src.tasks) ? src.tasks : []).slice(0, MAX_ITEMS).map((t) => {
    if (!t || typeof t !== "object") return null;
    const text = str(t.text);
    if (!text) return null;
    const completed = !!(t.completed ?? t.done);
    const createdAt = num(t.createdAt);
    const completedAt = num(t.completedAt ?? t.doneE ?? t.doneAt);
    return {
      id: str(t.id) || uid(), text, completed,
      createdAt: Number.isFinite(createdAt) ? createdAt : now,
      completedAt: completed && Number.isFinite(completedAt) && completedAt > 0 ? completedAt : completed ? now : 0,
      day: /^\d{4}-\d{2}-\d{2}$/.test(t.day) ? t.day : ymd(Number.isFinite(createdAt) ? createdAt : now),
      tag: str(t.tag).slice(0, MAX_TAG).trim(),
      later: !!t.later, // true＝「あとで」に置いてある
      sample: !!t.sample,
    };
  }).filter(Boolean);
  const deadlines = (Array.isArray(src.deadlines) ? src.deadlines : []).slice(0, MAX_ITEMS).map((d) => {
    if (!d || typeof d !== "object") return null;
    const title = str(d.title);
    const dueDate = num(d.dueDate ?? d.due);
    if (!title || !Number.isFinite(dueDate)) return null;
    const createdAt = num(d.createdAt ?? d.created);
    const doneAt = num(d.doneAt);
    return {
      id: str(d.id) || uid(), title, dueDate,
      createdAt: Number.isFinite(createdAt) ? Math.min(createdAt, dueDate - HOUR) : Math.min(now, dueDate - HOUR),
      done: !!d.done, doneAt: d.done && Number.isFinite(doneAt) ? doneAt : d.done ? now : 0,
      who: str(d.who).slice(0, MAX_WHO).trim(),
      sample: !!d.sample,
    };
  }).filter(Boolean);
  const ui = src.ui && typeof src.ui === "object" ? src.ui : src; // 試作版は ui を分けずに持っていた
  // win：アプリとして置いたときの、ミニにする前のウィンドウの大きさ
  const okSize = (v) => Number.isFinite(v) && v >= 200 && v <= 8000;
  const win = ui.win && okSize(ui.win.w) && okSize(ui.win.h) ? { w: Math.round(ui.win.w), h: Math.round(ui.win.h) } : null;
  // who：一覧の絞り込み（null＝すべて／""＝自分／名前）
  const who = typeof ui.who === "string" ? str(ui.who).slice(0, MAX_WHO).trim() : null;
  // tags：最近使った案件（やることが全部片づいても、次に選べるように）
  const tags = [...new Set((Array.isArray(ui.tags) ? ui.tags : []).map((x) => str(x).slice(0, MAX_TAG).trim()).filter(Boolean))].slice(0, MAX_TAGS);
  return { version: VERSION, tasks, deadlines, ui: { mini: !!ui.mini, todayOpen: !!ui.todayOpen, backupAsked: !!ui.backupAsked, placeAsked: !!ui.placeAsked, laterOpen: !!ui.laterOpen, splitAsked: !!ui.splitAsked, tags, win, who } };
}

/** 片づけ：前の日までに完了した「今日やること」と、30日より前に完了した締切を消す。
    前の日に終わらなかったものは「あとで」に戻し、今日の分を選べるように「あとで」を開いておく */
export function tidy(data, now) {
  const today = ymd(now);
  const left = (t) => !t.completed && !t.later && !t.sample && t.day < today;
  return {
    ...data,
    ui: data.tasks.some(left) ? { ...data.ui, laterOpen: true } : data.ui,
    tasks: data.tasks.filter((t) => !t.completed || ymd(t.completedAt) === today).map((t) => (left(t) ? { ...t, later: true } : t)),
    deadlines: data.deadlines.filter((d) => !d.done || now - d.doneAt < 30 * DAY),
  };
}

/* ---------- はじめて開いたときのサンプル（自分の予定を入れると片づく） ---------- */
export function samples(now) {
  const r5 = (t) => Math.round(t / (5 * MIN)) * 5 * MIN;
  const T = (text, done) => ({ id: uid(), text, completed: !!done, createdAt: now - 2 * HOUR, completedAt: done ? now - HOUR : 0, day: ymd(now), tag: "", later: false, sample: true });
  const D = (title, offs, len, who = "") => ({ id: uid(), title, dueDate: r5(now + offs), createdAt: now + offs - len, done: false, doneAt: 0, who, sample: true });
  return {
    tasks: [T("山田さんに確認メール"), T("ワイヤー修正"), T("見積書送付", true)],
    deadlines: [D("見積書の提出", 5 * HOUR + 20 * MIN, 3 * DAY), D("サイト公開", 2 * DAY + 4 * HOUR, 14 * DAY), D("月次レポート", 9 * DAY, 30 * DAY, "田中")],
  };
}
