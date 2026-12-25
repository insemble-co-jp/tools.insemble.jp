/* ===========================================================
   神経衰弱メーカー（/memory-game/）
   写真（または絵文字の絵柄）を選ぶ → 画面で遊ぶ（ひとりで／みんなで2〜4人）／印刷して手作りカードにする
   写真はブラウザの中だけで扱い、どこにも送らない（scripts/tools/pictures.js）
   スクリーンリーダーでも遊べるように：
   - カードの名前は「3枚目：うら」→ めくると「3枚目：ねこ」→ そろうと「3枚目：ねこ（そろった）」
   - めくった結果・手番・終わりは、作り直さない読み上げ欄（#mm-say）に書く
   =========================================================== */
import { $, showMsgs, picker, stepper, reveal } from "./common.js";
import { shuffle } from "../../lib/arrange.js";
import { PICTURE_SETS } from "../../data/picture-sets.js";
import { pictureInput, faceHTML } from "./pictures.js";
import { printHTML } from "./print.js";

const MAX_PAIRS = 24;
// そろわなかったとき、見せておく時間。動きを減らす設定でも短くしない。待たずに次のカードを押せば、すぐ戻して進む
const FLIP_BACK_MS = 1500;

const el = {
  photoBox: $("#mm-photo"),
  drop: $("#mm-drop"),
  file: $("#mm-file"),
  list: $("#mm-list"),
  picMsgs: $("#mm-pic-msgs"),
  sum: $("#mm-sum"),
  back: $("#mm-back"),
  start: $("#mm-start"),
  print: $("#mm-print"),
  msgs: $("#mm-msgs"),
  out: $("#mm-out"),
  sampleGo: $("#mm-sample-go"),
  stage: $("#mm-stage"),
  status: $("#mm-status"),
  say: $("#mm-say"),
  board: $("#mm-board"),
  end: $("#mm-end"),
  again: $("#mm-again"),
  full: $("#mm-full"),
};

const photos = pictureInput({ drop: el.drop, input: el.file, list: el.list, msgs: el.picMsgs, max: MAX_PAIRS, onChange: () => summary() });
const src = picker($('[data-pick="src"]'), (v) => { el.photoBox.hidden = v !== "photo"; summary(); });
/* 遊び方：ひとりで（回数と時間）／みんなで（2〜4人で順番に。人数はこのときだけ出す） */
const MODE_D = {
  solo: "ひとりで全部そろえる。めくった回数と時間が出ます",
  vs: "順番にめくって、そろえた数を競う。そろえた人はもう一回",
};
const mode = picker($('[data-pick="mode"]'), (v) => {
  $("#mm-players").hidden = v !== "vs";
  $("#mm-mode-d").textContent = MODE_D[v];
});
const players = picker($('[data-pick="players"]'));
const playerCount = () => (mode.get() === "vs" ? Number(players.get()) : 1);
const pairs = stepper($("#mm-pairs"), () => summary());

/* いま使える絵柄（写真か、絵文字のセット）。label は読み上げる名前 */
function pool() {
  const v = src.get();
  if (v === "photo") return photos.get().map((it, i) => ({ ...it, label: `写真${i + 1}` }));
  const set = PICTURE_SETS.find((s) => s.id === v) || PICTURE_SETS[0];
  return set.items.map(([t, label]) => ({ kind: "emoji", t, label }));
}
function chosen() {
  const all = pool();
  return shuffle(all).slice(0, Math.min(pairs.get(), all.length));
}
function summary() {
  const photo = src.get() === "photo", all = pool().length, n = Math.min(pairs.get(), all);
  const why = all < pairs.get() ? (photo ? `（写真が${all}枚なので）` : `（この絵柄は${all}種類なので）`) : "";
  el.sum.textContent = photo && !all ? "写真を入れると、ここに枚数が出ます" : `${n}ペア ・ カード${n * 2}枚${why}`;
}
summary();

/* ---------- 読み上げ（盤面の外の role="status"。作り直さず、中身だけ書き換える） ---------- */
let lastSay = "";
function say(text) {
  // 同じ文が続くと読まれないので、そのときは末尾に空白を足して変える
  lastSay = text && text === lastSay ? text + "\u00a0" : text;
  el.say.textContent = lastSay;
}

/* ---------- 画面で遊ぶ ---------- */
let game = null; // { deck, open, done, turn, scores, flips, players, lock, back, t0, tEnd, timer }

function check() {
  const n = Math.min(pairs.get(), pool().length);
  if (src.get() === "photo" && pool().length < 2) return [["err", "写真を2枚以上入れてください。1枚の写真から、同じカードが2枚できます。"]];
  if (n < 2) return [["err", "ペアの数は2以上にしてください。"]];
  return [];
}

function start(e) {
  const errs = check();
  // 見本の盤面や「もう一回」から押したときは、お知らせが離れた所に出るので、「画面で遊ぶ」のそばへ移る
  // （大きく表示のあいだは、先に元に戻して、お知らせの欄を見える・読める状態にしてから出す）
  const away = errs.length > 0 && e?.currentTarget && e.currentTarget !== el.start;
  if (away && el.stage.classList.contains("full")) setFull(false);
  showMsgs(el.msgs, errs);
  if (errs.length) {
    if (away) { el.start.focus({ preventScroll: true }); reveal(el.msgs); }
    return;
  }
  const items = chosen();
  const deck = shuffle(items.flatMap((item, id) => [{ item, id }, { item, id }]));
  stopTimer();
  if (game) clearTimeout(game.back);
  game = { deck, open: [], done: new Map(), turn: 0, scores: Array(playerCount()).fill(0), flips: 0, players: playerCount(), lock: false, back: 0, t0: 0, tEnd: 0, timer: 0 };
  const n = deck.length;
  const cols = n <= 12 ? 4 : n <= 20 ? 5 : n <= 30 ? 6 : 8;
  // スマホでは、子どもの指で押せる大きさ（1枚 44px 以上）を保つ。カードが多いときは列を増やさず、縦に長くする
  const colsSm = Math.min(cols, n <= 24 ? 4 : 5);
  el.board.style.setProperty("--cols", cols);
  el.board.style.setProperty("--cols-sm", colsSm);
  el.board.style.setProperty("--cols-xs", Math.min(cols, 4)); // 320px 前後の画面は4列まで
  // 大きく表示のとき、盤面が画面の高さに収まる幅（列 ÷ 段）
  el.stage.style.setProperty("--ratio", cols / Math.ceil(n / cols));
  el.stage.style.setProperty("--ratio-sm", colsSm / Math.ceil(n / colsSm));
  // 絵（.mm-in）は aria-hidden。読み上げはボタンの aria-label だけにして、うらのときに中身が読まれないようにする
  el.board.innerHTML = deck.map((c, i) => `<button type="button" class="mm-card" data-i="${i}" aria-label="${i + 1}枚目：うら"><span class="mm-in" aria-hidden="true"><span class="mm-back"></span><span class="mm-face">${faceHTML(c.item)}</span></span></button>`).join("");
  el.board.inert = false;
  el.stage.hidden = false;
  el.out.querySelector(".sample")?.remove(); // 見本の盤面を外す
  el.end.hidden = true;
  say("");
  drawStatus();
  // 押したボタン（「もう一回」・見本の盤面）は隠れたり消えたりするので、盤面の1枚目へフォーカスを移す
  card(0).focus({ preventScroll: true });
  if (!el.stage.classList.contains("full")) reveal(el.stage);
}

function drawStatus() {
  if (!game) return;
  if (game.players === 1) {
    el.status.innerHTML = `<span class="mm-st">めくった回数 <b>${game.flips}</b></span><span class="mm-st">じかん <b id="mm-time">${clock()}</b></span><span class="mm-st">そろった <b>${game.done.size / 2}</b> / ${game.deck.length / 2}</span>`;
    return;
  }
  el.status.innerHTML = game.scores.map((s, i) => `<span class="mm-pl hue-${i}${i === game.turn ? " on" : ""}"${i === game.turn ? ' aria-current="true"' : ""}><i aria-hidden="true"></i>プレイヤー${i + 1}<b>${s}</b></span>`).join("");
}

const seconds = () => (game?.t0 ? Math.floor(((game.tEnd || Date.now()) - game.t0) / 1000) : 0);
const clock = () => { const s = seconds(); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };
const spokenTime = () => { const s = seconds(), m = Math.floor(s / 60); return m ? `${m}分${s % 60}秒` : `${s}秒`; }; // 読み上げ用（「1:05」は時刻に聞こえる）
function stopTimer() { if (game?.timer) clearInterval(game.timer); }

const card = (i) => el.board.querySelector(`[data-i="${i}"]`);
/* カードの名前：「3枚目：うら」「3枚目：ねこ」「3枚目：ねこ（そろった）」。みんなでのときは誰がそろえたかも入れる */
function nameCard(i) {
  const who = game.done.get(i);
  const up = who !== undefined || game.open.includes(i);
  const got = who === undefined ? "" : game.players > 1 ? `（プレイヤー${who + 1}がそろえた）` : "（そろった）";
  card(i).setAttribute("aria-label", `${i + 1}枚目：${up ? game.deck[i].item.label : "うら"}${got}`);
}
function flip(i, up) {
  card(i).classList.toggle("up", up);
  nameCard(i);
}

/* そろわなかった2枚を戻して、次の人へ */
function settle() {
  clearTimeout(game.back);
  const shown = game.open;
  game.open = [];
  game.lock = false;
  shown.forEach((k) => flip(k, false));
  game.turn = (game.turn + 1) % game.players;
  drawStatus();
}

el.board.addEventListener("click", (e) => {
  const b = e.target.closest(".mm-card");
  if (!b || !game) return;
  const i = Number(b.dataset.i);
  if (game.done.has(i) || game.open.includes(i)) return; // そろったカード・めくってあるカード（二度押しも）は何もしない
  if (game.lock) settle(); // そろわなかった2枚を見せている途中でも、待たずに次のカードをめくれる
  if (!game.t0) {
    game.t0 = Date.now();
    if (game.players === 1) game.timer = setInterval(() => { const t = $("#mm-time"); if (t) t.textContent = clock(); }, 1000);
  }
  game.open.push(i);
  flip(i, true);
  const label = game.deck[i].item.label;
  if (game.open.length < 2) { say(label); return; }
  game.flips++;
  const [a, c] = game.open;
  if (game.deck[a].id === game.deck[c].id) {
    // そろった：同じ人がもう一回。disabled にするとフォーカスが外れるので、aria-disabled にしてフォーカスを残す
    [a, c].forEach((k) => {
      game.done.set(k, game.turn);
      const got = card(k);
      got.classList.add("got", `hue-${game.players > 1 ? game.turn : 0}`);
      got.setAttribute("aria-disabled", "true");
      // 枠の色だけに頼らないよう、みんなでのときはカードの隅にプレイヤーの番号を出す
      if (game.players > 1) got.querySelector(".mm-face").insertAdjacentHTML("beforeend", `<span class="mm-who">${game.turn + 1}</span>`);
    });
    game.open = [];
    nameCard(a); nameCard(c);
    game.scores[game.turn]++;
    drawStatus();
    if (game.done.size === game.deck.length) { finish(label); return; }
    say(game.players > 1 ? `${label}。そろいました。プレイヤー${game.turn + 1}がもう一回` : `${label}。そろいました。のこり${(game.deck.length - game.done.size) / 2}ペア`);
    return;
  }
  // そろわない：少し見せてから戻して、次の人へ
  game.lock = true;
  drawStatus();
  say(`${label}。そろいませんでした${game.players > 1 ? `。プレイヤー${(game.turn + 1) % game.players + 1}の番です` : ""}`);
  game.back = setTimeout(settle, FLIP_BACK_MS);
});

function finish(label) {
  game.tEnd = Date.now();
  stopTimer();
  drawStatus();
  let html, text;
  if (game.players === 1) {
    html = `<p class="mm-end-t">ぜんぶ そろいました！</p><p class="mm-end-d">${game.flips}回めくって、${clock()}でクリア</p>`;
    text = `${game.flips}回めくって、${spokenTime()}でクリア`;
  } else {
    const best = Math.max(...game.scores);
    const rank = game.scores.map((s, i) => ({ s, i })).sort((x, y) => y.s - x.s);
    const winners = rank.filter((r) => r.s === best).map((r) => `プレイヤー${r.i + 1}`);
    const head = winners.length > 1 ? `${winners.join("と")}の引き分け` : `${winners[0]}の勝ち`;
    html = `<p class="mm-end-t">${head}！</p>`
      + `<ol class="mm-rank">${rank.map((r) => `<li class="hue-${r.i}"><i aria-hidden="true"></i>プレイヤー${r.i + 1}<b>${r.s}ペア</b></li>`).join("")}</ol>`;
    text = `${head}。${rank.map((r) => `プレイヤー${r.i + 1}は${r.s}ペア`).join("、")}`;
  }
  el.end.querySelector(".mm-end-body").innerHTML = html;
  el.end.hidden = false;
  el.again.focus(); // 最後にそろえたカードのフォーカスを、次に押す「もう一回」へ
  el.board.inert = true; // 結果の下に隠れたカードへ Tab で移らないように
  say(`${label}。ぜんぶそろいました。${text}`);
}

[el.start, el.again, el.sampleGo].forEach((b) => b?.addEventListener("click", start));

/* ---------- 大きく表示（タブレットを机に置いて遊ぶときなど） ----------
   iPhone の Safari は要素の全画面表示（requestFullscreen）ができないので、CSS（.full）で画面いっぱいに出す。
   全画面にできるブラウザでは、あわせて全画面にする。表示中は裏のページを inert にして、Tab で見えない所へ移らないようにする。
   読み上げの欄（Base.astro の #sr-status など）は inert にすると読まれなくなるので外す（roulette.js と同じ） */
const LIVE = '[role="status"],[role="alert"],[aria-live]';
let inerted = [];
function inertOutside(node, on) {
  if (!on) { inerted.forEach((n) => { n.inert = false; }); inerted = []; return; }
  for (let n = node; n.parentElement && n !== document.body; n = n.parentElement) {
    for (const s of n.parentElement.children) if (s !== n && !s.inert && !s.matches(LIVE)) { s.inert = true; inerted.push(s); }
  }
}
function setFull(on) {
  el.stage.classList.toggle("full", on);
  document.body.classList.toggle("mm-lock", on);
  inertOutside(el.stage, on);
  el.full.querySelector("span").textContent = on ? "元に戻す" : "大きく表示";
  if (on) el.stage.requestFullscreen?.().catch(() => {});
  else if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
}
el.full.addEventListener("click", () => setFull(!el.stage.classList.contains("full")));
document.addEventListener("fullscreenchange", () => { if (!document.fullscreenElement && el.stage.classList.contains("full")) setFull(false); });
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && el.stage.classList.contains("full")) setFull(false); });

/* ---------- 印刷 ---------- */
const PER_PAGE = 12; // A4 に 6cm 角のカードを 3列×4段
el.print.addEventListener("click", () => {
  const errs = check();
  showMsgs(el.msgs, errs);
  if (errs.length) return;
  const items = chosen();
  const cards = shuffle(items.flatMap((it) => [it, it]));
  const pages = [];
  for (let p = 0; p < cards.length; p += PER_PAGE) {
    const chunk = cards.slice(p, p + PER_PAGE);
    pages.push(`<section class="pr-page mm-pr"><div class="mm-pr-grid">${chunk.map((it) => `<div class="mm-pr-card"><div class="mm-pr-face">${faceHTML(it)}</div></div>`).join("")}</div><p class="mm-pr-foot">点線で切りはなしてください ・ 神経衰弱メーカー（insemble tools）</p></section>`);
    if (el.back.checked) pages.push(`<section class="pr-page mm-pr"><div class="mm-pr-grid">${chunk.map(() => `<div class="mm-pr-card back"><div class="mm-pr-back"></div></div>`).join("")}</div><p class="mm-pr-foot">うら面 ・ おもて面のうらに刷るか、貼り合わせてください</p></section>`);
  }
  printHTML(pages.join(""));
});
