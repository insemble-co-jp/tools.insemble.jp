/* ===========================================================
   あと何日？ — 画面の動き
   ・タイマーは1つだけ（1秒ごと）。残り時間は毎回「期限 − Date.now()」で計算し直し、変わったところだけ書き換える
   ・データは localStorage（キー atonannichi.v1）だけ。壊れていても止まらない（壊れた中身は .broken に退避）
   ・ユーザーが入れた文字は textContent で入れる（HTML として解釈させない）
   =========================================================== */
import {
  DAY, HOUR, MIN, WD, STORE_KEY, VERSION, pad2, sod, ymd, md, hm, uid, dueAt, parts, ptext,
  view, notice, isEndOfDay, weekly, formulas, toTsv, toCsv, parseBulk, decodeText, sameKey, MAX_FILE, normalize, tidy, samples, matchWho, people, label, noneFor, MAX_WHO, MAX_TAG, splitTag, pushTag, groupTasks,
} from "../../lib/deadline.js";
import { $, copyText, download, reduceMotion } from "./common.js";

const root = $("#an");
if (root) init();

function init() {
  /* ---------- 要素 ---------- */
  const el = {
    clock: $("#an-clock"), install: $("#an-install"), miniBtn: $("#an-mini-btn"),
    nwrap: $("#an-nwrap"), notice: $("#an-notice"), nmsg: $("#an-nmsg"), nsub: $("#an-nsub"), later: $("#an-later"), live: $("#an-live"),
    mini: $("#an-mini"), mtoday: $(".an-mtoday"), mlist: $("#an-mlist"), mempty: $("#an-mempty"), mfil: $("#an-mfil"), mcount: $("#an-mcount"), mnext: $("#an-mnext"),
    full: $("#an-full"), dlN: $("#an-dl-n"), open: $("#an-open"), samples: $("#an-samples"), clearSamples: $("#an-clear-samples"),
    backup: $("#an-backup"), backupT: $("#an-backup-t"), backupNo: $("#an-backup-no"), backupYes: $("#an-backup-yes"),
    place: $("#an-place"), placeT: $("#an-place-t"), placeNo: $("#an-place-no"), placeYes: $("#an-place-yes"),
    composer: $("#an-composer"), cmodeT: $("#an-cmode-t"), mode: $("#an-mode"), one: $("#an-one"), bulk: $("#an-bulk"),
    title: $("#an-title"), titleErr: $("#an-title-err"), dateErr: $("#an-date-err"), who: $("#an-who"), wchips: $("#an-wchips"), filter: $("#an-filter"), fempty: $("#an-fempty"), dchips: $("#an-dchips"), date: $("#an-date"), tchips: $("#an-tchips"), time: $("#an-time"),
    kj: $("#an-kj"), eg: $("#an-eg"), bulkIn: $("#an-bulk-in"), file: $("#an-file"), fname: $("#an-fname"), bres: $("#an-bres"), preview: $("#an-preview"), prevL: $("#an-prev-l"), cancel: $("#an-cancel"), submit: $("#an-submit"),
    cards: $("#an-cards"), empty: $("#an-empty"), first: $("#an-first"),
    done: $("#an-done"), week: $("#an-week"), weekT: $("#an-week-t"), weekS: $("#an-week-s"), dtoggle: $("#an-dtoggle"), dn: $("#an-dn"), dlist: $("#an-dlist"),
    todayBtn: $("#an-today-btn"), tdate: $("#an-tdate"), tcount: $("#an-tcount"), tbody: $("#an-tbody"), tbar: $("#an-tbar"),
    task: $("#an-task"), tasks: $("#an-tasks"), alldone: $("#an-alldone"), notasks: $("#an-notasks"),
    tag: $("#an-tag"), gchips: $("#an-gchips"), split: $("#an-split"), splitT: $("#an-split-t"), splitNo: $("#an-split-no"), splitYes: $("#an-split-yes"),
    later2: $("#an-ltr"), laterBtn: $("#an-ltr-btn"), laterN: $("#an-ltr-n"), laterBody: $("#an-ltr-body"),
    tsv: $("#an-tsv"), csv: $("#an-csv"), store: $("#an-store"), toast: $("#an-toast"), toastT: $("#an-toast-t"), undo: $("#an-undo"), tclose: $("#an-tclose"),
  };
  const motion = !reduceMotion();
  const standalone = () => window.matchMedia?.("(display-mode: standalone)").matches || navigator.standalone === true;
  if (standalone()) document.documentElement.classList.add("an-app");
  // アプリとしての置き方を、ブラウザごとに分ける（下の「アプリとして置く」で使う）
  const ua = navigator.userAgent;
  const isIOS = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1); // iPadOS は Mac と名乗る
  const isMacSafari = !isIOS && /Macintosh/.test(ua) && /Safari\//.test(ua) && !/Chrome|Chromium|Edg|Firefox|OPR/.test(ua);
  const isAndroid = /Android/.test(ua);
  const isChromium = !isIOS && !isAndroid && /Chrome\/|Edg\//.test(ua); // パソコンの Chrome・Edge など
  const baseTitle = document.title;
  // タブ名は残り時間で変わるので、アクセス解析（GA）にはページ本来のタイトルだけを送る
  window.gtag?.("set", { page_title: baseTitle });

  /* ---------- 保存 ---------- */
  let canStore = true;
  function load() {
    let raw = null;
    try { raw = localStorage.getItem(STORE_KEY); } catch (e) { canStore = false; return null; }
    if (!raw) return null;
    try { return JSON.parse(raw); }
    catch (e) {
      try { localStorage.setItem(STORE_KEY + ".broken", raw); } catch (e2) {} // 読めない中身は消さずに退避
      return null;
    }
  }
  function persist() {
    // 「元に戻す」を出したあとに、ほかの変更が入ったら下げる（戻すと、その変更まで消えてしまうので）
    if (undoAt && (data.tasks !== undoAt.tasks || data.deadlines !== undoAt.deadlines)) hideToast();
    if (!canStore) return;
    try { localStorage.setItem(STORE_KEY, JSON.stringify({ version: VERSION, tasks: data.tasks, deadlines: data.deadlines, ui: data.ui })); }
    catch (e) { canStore = false; renderStoreNote(); }
  }

  const t0 = Date.now();
  const stored = load();
  let data = stored ? tidy(normalize(stored, t0), t0) : { ...normalize(null, t0), ...samples(t0) };
  if (!stored) data.ui.mini = standalone(); // アプリとして開いた初回はミニから
  const ui = { composer: false, edit: null, mode: "one", dDate: "", dTime: "23:59", showDone: false, noticeOff: "", fresh: null, fx: new Set(), bip: null, placeGuide: false, addTo: null, lastDay: ymd(t0) };

  /* ---------- 小さな道具 ---------- */
  const h = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
  const setText = (n, t) => { if (n.textContent !== t) n.textContent = t; };
  const replay = (n, cls) => { if (!motion) return; n.classList.remove(cls); void n.offsetWidth; n.classList.add(cls); clearTimeout(n["_" + cls]); n["_" + cls] = setTimeout(() => n.classList.remove(cls), 1000); };
  const own = () => data.deadlines.filter((d) => !d.sample);
  const hasSamples = () => data.tasks.some((t) => t.sample) || data.deadlines.some((d) => d.sample);
  const snap = () => ({ tasks: [...data.tasks], deadlines: [...data.deadlines] });
  function dropSamples() {
    if (!hasSamples()) return null;
    const prev = snap();
    data.tasks = data.tasks.filter((t) => !t.sample);
    data.deadlines = data.deadlines.filter((d) => !d.sample);
    return prev;
  }
  const ICON = {
    check: '<svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true"><path d="M2.5 6.2l2.3 2.3 4.7-5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    trash: '<svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true"><path d="M2 3.2h8M4.6 3.2V2h2.8v1.2M3.2 3.2l.5 6.8h4.6l.5-6.8" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    fx: '<svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true"><rect x="1.5" y="1.5" width="9" height="9" rx="1.5" stroke="currentColor" stroke-width="1.2"/><path d="M1.5 4.5h9M4.5 4.5v6" stroke="currentColor" stroke-width="1.2"/></svg>',
    x: '<svg width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden="true"><path d="M2 2l6 6M8 2l-6 6" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>',
    tick: '<svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true"><path d="M2.5 6.2l2.3 2.3 4.7-5" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    pen: '<svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true"><path d="M7.4 2.6l2 2M2 10l.5-2.3 5.6-5.6a1 1 0 0 1 1.4 0l.4.4a1 1 0 0 1 0 1.4L4.3 9.5 2 10Z" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/></svg>',
  };

  /* 名前をその場で書き換える（締切・今日やること）。名前のボタンを入力欄に差し替え、
     Enter・欄の外を押すと保存、Esc で取り消し。空にしたときは元の名前のまま */
  function rename(btn, value, save) {
    if (btn.hidden) return;
    const inp = h("input", "an-edit");
    inp.type = "text"; inp.value = value; inp.maxLength = 120; inp.autocomplete = "off"; inp.enterKeyHint = "done";
    inp.setAttribute("aria-label", "新しい名前");
    btn.hidden = true; btn.after(inp);
    inp.focus({ preventScroll: true }); inp.select();
    let ended = false;
    const end = (ok, back) => {
      if (ended) return; ended = true; // 欄を消すと blur も来るので、2回目は何もしない
      const v = inp.value.trim().slice(0, 120);
      inp.remove(); btn.hidden = false;
      if (back) btn.focus({ preventScroll: true });
      if (ok && v && v !== value) save(v);
    };
    inp.addEventListener("keydown", (e) => {
      if (e.isComposing) return; // 変換を決める Enter では保存しない
      if (e.key === "Enter") { e.preventDefault(); end(true, true); }
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); end(false, true); }
    });
    inp.addEventListener("blur", () => end(true, false));
  }

  /* キーごとに要素を使い回して、並び順だけ合わせる（毎回作り直さない） */
  function sync(box, items, map, make, update) {
    const keep = new Set(items.map((x) => x.id));
    for (const [id, n] of map) if (!keep.has(id)) { if (n.contains(document.activeElement)) focusAfter = true; n.remove(); map.delete(id); }
    let prev = null;
    for (const it of items) {
      let n = map.get(it.id);
      if (!n) { n = make(it); map.set(it.id, n); }
      update(n, it);
      const want = prev ? prev.nextSibling : box.firstChild;
      if (want !== n) box.insertBefore(n, want);
      prev = n;
    }
  }
  let focusAfter = false; // フォーカスしていた行が消えたら、近くのボタンへ移す

  /* ---------- トースト（削除は確認なし。かわりに「元に戻す」） ----------
     ・お知らせだけのもの：8秒で消える（マウスが乗っている・フォーカスが中にあるあいだは待つ）
     ・「元に戻す」付き：時間では消さない（キーボードや読み上げでも、急がずにたどり着けるように）。
       「元に戻す」・閉じる（Esc）・ミニにしたとき・ほかの変更をしたとき（persist）に消える
     ・画面の下に固定で出るので、出ているあいだはスクロールの余白（scroll-padding-bottom）をとり、
       フォーカスした要素がトーストの裏に隠れないようにする
     ・読み上げは、いつも画面にある an-live で行う（隠れていた欄に入れた文字は、読まれないことがあるため） */
  let toastTimer = 0, undoSnap = null, undoAt = null, toastBack = null, toastFrom = null;
  const say = (msg) => { el.live.textContent = ""; setTimeout(() => { el.live.textContent = msg; }, 60); }; // 同じ文でも読み上げ直す
  const shown = (n) => !!n && n.isConnected && !n.disabled && n.getClientRects().length > 0;
  function hideToast() {
    clearTimeout(toastTimer);
    el.toast.hidden = true;
    undoSnap = undoAt = toastBack = toastFrom = null;
    document.documentElement.style.removeProperty("scroll-padding-bottom");
  }
  function waitToast(ms = 8000) {
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (el.toast.matches(":hover, :focus-within") ? waitToast(1500) : hideToast()), ms);
  }
  // undo：戻すときの内容（snap）。back：戻したあとにフォーカスを置く場所（関数）
  function toast(msg, undo, back) {
    const active = document.activeElement;
    toastFrom = root.contains(active) && !el.toast.contains(active) ? active : toastFrom;
    undoSnap = undo || null;
    undoAt = undo ? { tasks: data.tasks, deadlines: data.deadlines } : null;
    toastBack = back || null;
    el.toastT.textContent = msg;
    el.undo.hidden = !undo;
    el.toast.hidden = false;
    say(msg);
    document.documentElement.style.scrollPaddingBottom = `${el.toast.offsetHeight + 28}px`;
    if (undo) clearTimeout(toastTimer); else waitToast();
  }
  // 閉じたあとのフォーカス（トーストの中にあったときだけ）：戻したものがあればそこ、なければトーストを出す前の場所、なければ「締切を追加」
  function closeToast(restore) {
    const snap = restore ? undoSnap : null, back = toastBack, from = toastFrom;
    const had = el.toast.contains(document.activeElement);
    hideToast();
    if (snap) { data.tasks = snap.tasks; data.deadlines = snap.deadlines; persist(); renderAll(); say("元に戻しました"); }
    if (had) [snap && back?.(), from, el.open].find(shown)?.focus();
  }
  el.undo.addEventListener("click", () => closeToast(true));
  el.tclose.addEventListener("click", () => closeToast(false));
  el.toast.addEventListener("keydown", (e) => { if (e.key === "Escape") { e.preventDefault(); closeToast(false); } });

  /* ---------- 締切のカード ---------- */
  const cardEls = new Map();
  function makeCard(c) {
    const n = h("article", "an-card");
    n.dataset.id = c.d.id;
    n.tabIndex = -1; // 完了を押したあと、はんこを見せているあいだフォーカスを置いておく場所
    n.innerHTML = `<div class="an-ctop2"><span class="an-pill"><span class="an-dot"></span><span data-r="pill"></span></span><span class="an-who" data-r="who" hidden></span><span class="an-smp" data-r="smp" hidden>サンプル</span><button type="button" class="an-date an-ren" data-a="due" title="押すと期限の日時を変えられます"><span data-r="date"></span>${ICON.pen}<span class="sr-only">（期限を変える）</span></button></div>
<h3 class="an-ttl"><button type="button" class="an-ren" data-a="ren" title="押すと名前を変えられます"><span data-r="title"></span>${ICON.pen}<span class="sr-only">（名前を変える）</span></button></h3>
<div class="an-left" data-r="left"></div><div class="an-bar" data-r="barw" aria-hidden="true"><i data-r="bar"></i></div>
<div class="an-over" data-r="over" hidden><b>期限オーバー</b><span data-r="overt"></span></div>
<div class="an-acts"><button type="button" class="an-act" data-a="done">${ICON.check}完了</button><button type="button" class="an-act" data-a="fx" aria-expanded="false">${ICON.fx}Excelで計算</button><button type="button" class="an-act is-del" data-a="del">${ICON.trash}</button></div>
<div class="an-fx" data-r="fx" hidden></div>`;
    n.querySelector('[data-a="del"]').title = "削除";
    if (ui.fresh === c.d.id) replay(n, "is-in");
    return n;
  }
  function updateCard(n, c) {
    const { d, v, featured } = c, prev = n._v;
    const q = (r) => n.querySelector(`[data-r="${r}"]`);
    if (n._t !== d.title) { // 名前（あとから変えられるので、作るときではなくここで入れる）
      const t = n._t = d.title;
      q("title").textContent = t;
      n.querySelector('[data-a="done"]').setAttribute("aria-label", `「${t}」を完了にする`);
      // 見えている文字（Excelで計算）を先頭に入れる（音声操作で「Excelで計算」と言っても押せるように）
      n.querySelector('[data-a="fx"]').setAttribute("aria-label", `Excelで計算（「${t}」の残り日数を出す関数を表示）`);
      n.querySelector('[data-a="del"]').setAttribute("aria-label", `「${t}」を削除する`);
    }
    if (n.dataset.st !== v.st) {
      n.dataset.st = v.st;
      if (prev) replay(n, v.st === "over" ? "is-nudge" : "is-settle");
    }
    n.classList.toggle("is-featured", featured);
    n.classList.toggle("is-done", d.done);
    n.classList.toggle("is-editing", ui.edit === d.id);
    setText(q("pill"), v.pill);
    q("who").hidden = !d.who; setText(q("who"), d.who || "");
    setText(q("date"), v.dateLabel);
    q("smp").hidden = !d.sample;
    q("left").hidden = q("barw").hidden = v.over;
    q("over").hidden = !v.over;
    if (!prev || prev.short !== v.short) {
      const left = q("left");
      left.replaceChildren(h("span", "an-ato", "あと"), ...v.parts.map((p) => { const s = h("span", "an-p"); s.append(h("span", "an-n", String(p.v)), h("span", "an-u", p.u)); return s; }));
      if (prev && prev.g !== v.g) replay(v.over ? q("over") : left, "is-flip");
    }
    if (prev && prev.over !== v.over) replay(q("over"), "is-flip");
    setText(q("overt"), v.overText);
    const w = (v.bar * 100).toFixed(2) + "%";
    if (q("bar").style.width !== w) q("bar").style.width = w;
    // 完了のはんこ
    let st = n.querySelector(".an-stamp");
    if (d.done && !st) {
      st = h("div", "an-stamp"); st.setAttribute("aria-hidden", "true");
      const t = new Date(d.doneAt); st.append(h("b", null, "完了"), h("span", null, `${t.getMonth() + 1}.${t.getDate()}`));
      n.append(st);
    }
    n.querySelectorAll("button").forEach((b) => (b.disabled = d.done));
    // Excel の関数（開いているときだけ中身を作る）
    const fx = q("fx"), open = ui.fx.has(d.id) && !d.done;
    n.querySelector('[data-a="fx"]').setAttribute("aria-expanded", String(open));
    if (open && fx.hidden) {
      fx.replaceChildren(...formulas(d.dueDate).map((f) => {
        const r = h("div", "an-fxr");
        const l = h("span", "an-fxl", f.label);
        if (f.note) l.append(h("small", null, f.note));
        const b = h("button", "an-fxb", "コピー"); b.type = "button"; b.dataset.code = f.code; b.setAttribute("aria-label", `${f.label}の関数をコピー`);
        r.append(l, h("code", "an-fxc", f.code), b);
        return r;
      }), h("p", "an-fxn", "Excel・Googleスプレッドシートのどちらでも使えます。"));
    }
    fx.hidden = !open;
    n._v = v;
  }
  el.cards.addEventListener("click", async (e) => {
    const b = e.target.closest("button"); if (!b) return;
    const id = b.closest(".an-card")?.dataset.id; if (!id) return;
    if (b.dataset.code) {
      const ok = await copyText(b.dataset.code, b);
      if (ok !== false) { b.classList.add("is-ok"); setTimeout(() => b.classList.remove("is-ok"), 1600); }
      return;
    }
    const a = b.dataset.a;
    if (a === "ren") {
      const d = data.deadlines.find((x) => x.id === id); if (!d) return;
      rename(b, d.title, (title) => { data.deadlines = data.deadlines.map((x) => (x.id === id ? { ...x, title } : x)); persist(); renderAll(); });
    }
    if (a === "due") openComposer(id);
    if (a === "fx") { ui.fx.has(id) ? ui.fx.delete(id) : ui.fx.add(id); renderDeadlines(); }
    if (a === "done") {
      b.closest(".an-card").focus({ preventScroll: true });
      data.deadlines = data.deadlines.map((d) => (d.id === id ? { ...d, done: true, doneAt: Date.now() } : d));
      persist(); renderAll();
      setTimeout(renderAll, 1500); // はんこを見せてから、完了リストへ
    }
    if (a === "del") {
      const prev = snap(); const d = data.deadlines.find((x) => x.id === id);
      data.deadlines = data.deadlines.filter((x) => x.id !== id);
      persist(); renderAll(); toast(`「${d?.title ?? ""}」を削除しました`, prev, () => cardEls.get(id)?.querySelector('[data-a="del"]'));
    }
  });

  /* ---------- 締切の一覧・お知らせ・ミニ ---------- */
  let live = []; // まだ完了していない締切（近い順）
  let lastNoticeKey = null, lastDoneSig = "", lastWeekN = -1;
  function renderDeadlines(now = Date.now()) {
    renderFilter();
    const who = data.ui.who;
    const sorted = data.deadlines.filter((d) => matchWho(d, who)).sort((a, b) => a.dueDate - b.dueDate);
    const act = sorted.filter((d) => !d.done || now - d.doneAt < 1400);
    const doneArr = sorted.filter((d) => d.done && now - d.doneAt >= 1400).sort((a, b) => b.doneAt - a.doneAt);
    const cards = act.map((d, i) => ({ id: d.id, d, v: view(d, now), featured: i === 0 && !d.done }));
    live = cards.filter((c) => !c.d.done).map((c) => ({ id: c.id, title: label(c.d), name: c.d.title, who: c.d.who, v: c.v, sample: c.d.sample }));
    sync(el.cards, cards, cardEls, makeCard, updateCard);
    if (focusAfter) { focusAfter = false; (el.cards.querySelector('[data-a="done"]:not(:disabled)') || el.open).focus(); }
    setText(el.dlN, `${live.length}件`);
    // 絞り込んで0件のときは「最初の締切を入れる」ではなく、その人の締切がないことを伝える
    const filtered = cards.length === 0 && who != null && data.deadlines.length > 0;
    el.empty.hidden = cards.length > 0 || ui.composer || filtered;
    el.fempty.hidden = !filtered || ui.composer;
    if (filtered) setText(el.fempty, noneFor(who));
    el.samples.hidden = !hasSamples();
    // 完了した締切
    el.done.hidden = !doneArr.length;
    setText(el.dn, String(doneArr.length));
    el.dtoggle.setAttribute("aria-expanded", String(ui.showDone));
    el.dlist.hidden = !ui.showDone;
    const sig = doneArr.map((d) => d.id + d.who).join() + ui.showDone;
    if (sig !== lastDoneSig) {
      lastDoneSig = sig;
      el.dlist.replaceChildren(...doneArr.map((d) => {
        const li = h("li");
        const s = h("span", "an-sumi", "済"); s.setAttribute("aria-hidden", "true");
        const b = h("button", null, "戻す"); b.type = "button"; b.dataset.id = d.id; b.setAttribute("aria-label", `「${label(d)}」を未完了に戻す`);
        li.append(s, h("span", "an-dt", label(d)), h("small", null, md(d.doneAt) + " 完了"), b);
        return li;
      }));
    }
    // 今週の振り返り（完了が増えたら、はんこを弾ませる）
    const wk = weekly(doneArr, now); // 完了リストに移ったものだけ数える（はんこを見せているあいだは数えない）
    el.week.hidden = !wk;
    if (wk) {
      setText(el.weekT, wk.msg); setText(el.weekS, wk.sub);
      if (lastWeekN >= 0 && wk.n > lastWeekN) replay(el.week, "is-pop");
    }
    lastWeekN = wk ? wk.n : 0;
    // バックアップの声かけ（自分の締切が5件になったら一度だけ）
    const ownN = own().length;
    el.backup.hidden = !(canStore && !data.ui.backupAsked && ownN >= 5);
    if (!el.backup.hidden) setText(el.backupT, `締切が${ownN}件になりました。`);
    renderPlace(ownN);
    renderNotice(); renderMini(); renderTitle();
  }
  function renderNotice() {
    const n = notice(live, data.ui.who);
    el.nwrap.hidden = ui.noticeOff === n.key;
    if (el.notice.dataset.st !== n.st) el.notice.dataset.st = n.st;
    setText(el.nmsg, n.msg); setText(el.nsub, n.sub);
    el.later.hidden = !n.dismissable;
    el.later.dataset.key = n.key;
    if (n.key !== lastNoticeKey) {
      if (lastNoticeKey !== null) { replay(el.notice, "is-in"); el.live.textContent = n.msg; } // 読み上げは状態が変わったときだけ
      lastNoticeKey = n.key;
    }
  }
  const miniEls = new Map();
  function renderMini() {
    sync(el.mlist, live, miniEls, (c) => {
      const li = h("li");
      const dot = h("span", "an-dot"); dot.style.cssText = "width:7px;height:7px;flex:none;border-radius:50%;background:var(--dot)";
      li.append(dot, h("span", "an-mwho"), h("span", "an-mt"), h("span", "an-mshort"));
      return li;
    }, (li, c) => {
      li.dataset.st = c.v.st;
      li.children[1].hidden = !c.who; setText(li.children[1], c.who || "");
      setText(li.children[2], c.name); setText(li.lastChild, c.v.short);
    });
    el.mempty.hidden = live.length > 0;
    setText(el.mempty, noneFor(data.ui.who) || "締切はまだありません");
    // 絞り込んだままミニにしても、ほかの人の締切が消えたと思わないように
    const who = data.ui.who;
    el.mfil.hidden = who == null;
    if (who != null) setText(el.mfil, who ? `「${who}」の締切だけ表示中` : "自分の締切だけ表示中");
  }
  // タブ名（タスクバー）とアプリのバッジ：自分の締切があるとき・アプリで開いたときだけ（サンプルを検索エンジンのタイトルにしない）
  // タブ名には残り時間だけを出し、締切の名前は入れない（タイトルは計測タグや画面の録画に渡ることがあるため）
  let lastBadge = -1;
  function renderTitle() {
    const mine = live.filter((c) => !c.sample);
    const show = mine.length ? mine : standalone() ? live : [];
    const c = show[0];
    const t = c ? `${c.v.st === "over" ? "期限オーバー" : c.v.short} | あと何日？` : baseTitle;
    if (document.title !== t) document.title = t;
    const badge = standalone() ? show.filter((x) => x.v.st === "urgent" || x.v.st === "over").length : 0;
    if (badge !== lastBadge && "setAppBadge" in navigator) {
      lastBadge = badge;
      try { (badge ? navigator.setAppBadge(badge) : navigator.clearAppBadge()).catch(() => {}); } catch (e) {}
    }
  }
  el.later.addEventListener("click", () => { ui.noticeOff = el.later.dataset.key; renderNotice(); });
  el.dtoggle.addEventListener("click", () => { ui.showDone = !ui.showDone; renderDeadlines(); });
  el.dlist.addEventListener("click", (e) => {
    const b = e.target.closest("button[data-id]"); if (!b) return;
    data.deadlines = data.deadlines.map((d) => (d.id === b.dataset.id ? { ...d, done: false, doneAt: 0 } : d));
    persist(); renderAll();
  });
  el.clearSamples.addEventListener("click", () => { const prev = dropSamples(); if (prev) { persist(); renderAll(); toast("サンプルを片づけました", prev, () => el.clearSamples); } });

  /* ---------- 誰の締切を見るか（すべて／自分／人ごと） ----------
     絞り込むと、カード・お知らせ・ミニ・タブ名がその人の締切だけで数える。人の締切が1件もなければ出さない */
  function renderFilter() {
    const ppl = people(data.deadlines);
    if (data.ui.who && !ppl.includes(data.ui.who)) data.ui.who = null; // その人の締切がなくなったら「すべて」に戻す
    el.filter.hidden = !ppl.length;
    if (!ppl.length) { data.ui.who = null; return; }
    const opts = [["すべて", null], ["自分", ""], ...ppl.map((p) => [p, p])];
    const sig = ppl.join("\n");
    if (el.filter.dataset.sig !== sig) { // 人が増えたり減ったりしたときだけ作り直す（押したボタンからフォーカスが外れないように）
      el.filter.dataset.sig = sig;
      el.filter.replaceChildren(...opts.map(([l, v]) => { const b = chip(l, v ?? "", false); if (v === null) b.dataset.all = "1"; return b; }));
    }
    for (const b of el.filter.children) b.setAttribute("aria-pressed", String(b.dataset.all ? data.ui.who == null : b.dataset.v === data.ui.who));
  }
  el.filter.addEventListener("click", (e) => {
    const b = e.target.closest("button"); if (!b) return;
    data.ui.who = b.dataset.all ? null : b.dataset.v;
    persist(); renderDeadlines();
  });

  /* ---------- 締切を追加 ---------- */
  const DCHIPS = () => {
    const t = sod(Date.now()), dow = new Date(t).getDay();
    const at = (n) => new Date(t + n * DAY + 2 * HOUR); // 夏時間のある地域でも日がずれないよう、少し進めて日付を取る
    const list = [["今日", 0], ["明日", 1], ["明後日", 2]];
    const toFri = (5 - dow + 7) % 7 || 7, toMon = (1 - dow + 7) % 7 || 7;
    if (toFri > 2) list.push([`金曜 ${at(toFri).getMonth() + 1}/${at(toFri).getDate()}`, toFri]);
    if (toMon > 2) list.push([`来週月曜 ${at(toMon).getMonth() + 1}/${at(toMon).getDate()}`, toMon]);
    return list.map(([label, n]) => [label, ymd(at(n))]);
  };
  const TCHIPS = ["12:00", "15:00", "18:00", "23:59"];
  function chip(label, v, pressed, time) {
    const b = h("button", "an-chip" + (time ? " is-time" : ""), label); b.type = "button"; b.dataset.v = v; b.setAttribute("aria-pressed", String(pressed));
    return b;
  }
  function renderComposer() {
    el.composer.hidden = !ui.composer;
    if (!ui.composer) return;
    const bulk = ui.mode === "bulk", edit = !!ui.edit;
    el.one.hidden = bulk; el.bulk.hidden = !bulk;
    el.mode.hidden = edit;
    setText(el.cmodeT, edit ? "締切を直す" : bulk ? "まとめて貼り付け" : "1件ずつ入れる");
    setText(el.prevL, edit ? "直すと" : "追加すると");
    setText(el.submit, edit ? "保存する" : "追加する");
    setText(el.mode, bulk ? "1件ずつ入れる" : "Notion・Excelからまとめて貼り付け");
    // ボタンは日付が変わったときだけ作り直す（押したボタンからフォーカスが外れないように）
    const dl = DCHIPS(), sig = dl.map((x) => x.join()).join();
    if (el.dchips.dataset.sig !== sig) { el.dchips.dataset.sig = sig; el.dchips.replaceChildren(...dl.map(([l, v]) => chip(l, v, false))); }
    if (!el.tchips.children.length) el.tchips.replaceChildren(...TCHIPS.map((v) => chip(v, v, false, true)));
    for (const c of el.dchips.children) c.setAttribute("aria-pressed", String(c.dataset.v === ui.dDate));
    for (const c of el.tchips.children) c.setAttribute("aria-pressed", String(c.dataset.v === ui.dTime));
    renderWho();
    if (el.date.value !== ui.dDate) el.date.value = ui.dDate;
    if (el.time.value !== ui.dTime) el.time.value = ui.dTime;
    if (!el.dateErr.hidden && dueAt(ui.dDate, ui.dTime)) fieldErr(el.date, el.dateErr, ""); // 日付を選び直したら、誤りの表示を消す
    renderPreview();
  }
  // 「誰の締切」：入れたことのある名前をボタンで出す（空欄なら自分）
  function renderWho() {
    const ppl = people(data.deadlines.filter((d) => !d.sample)).slice(0, 8);
    const sig = ppl.join("\n");
    if (el.wchips.dataset.sig !== sig) { el.wchips.dataset.sig = sig; el.wchips.replaceChildren(...(ppl.length ? [chip("自分", "", false), ...ppl.map((p) => chip(p, p, false))] : [])); }
    const v = el.who.value.trim();
    for (const c of el.wchips.children) c.setAttribute("aria-pressed", String(c.dataset.v === v));
  }
  let fileNote = ""; // CSV ファイルを読めなかったときのお知らせ（貼り付けの確認の欄に出す）
  let bulkNote = ""; // 何も貼らずに「追加する」を押したときのお知らせ（同じ欄に出す）
  let bresSig = "";
  /* 貼り付けの確認（an-bres は aria-live）：中身が変わったときだけ作り直す。
     毎秒の tick からは呼ばない（同じ文を何度も読み上げない・大きな貼り付けを毎秒読み直さない） */
  function renderBres(r) {
    const sig = JSON.stringify([fileNote, bulkNote, r.ok.length, r.ok.filter((x) => x.done).length, r.dup, r.ok.slice(0, 3).map((x) => [x.title, x.dueDate, x.who]), r.bad.slice(0, 4).map((b) => b.line)]);
    if (sig === bresSig) return;
    bresSig = sig;
    el.bres.replaceChildren();
    if (fileNote) el.bres.append(h("span", "is-bad", fileNote + " "));
    if (bulkNote && !r.ok.length && !r.bad.length && !r.dup) el.bres.append(h("span", "is-bad", bulkNote));
    if (r.dup && !r.ok.length) el.bres.append(h("b", null, `${r.dup}件とも、すでに入っています。`));
    if (r.ok.length) {
      const nDone = r.ok.filter((x) => x.done).length;
      el.bres.append(h("b", null, `${r.ok.length}件を追加できます。`), nDone ? `うち${nDone}件は完了として入れます。` : "", r.dup ? `すでに入っている${r.dup}件は飛ばします。` : "");
      // どう読み取ったか（名前・期限・担当）を先頭の3件だけ見せる。担当の列がずれていたら、ここで気づける
      const ul = h("ul", "an-bprev");
      ul.append(...r.ok.slice(0, 3).map((x) => {
        const li = h("li"); li.append(h("span", "an-bpt", x.title), h("span", null, md(x.dueDate) + (isEndOfDay(x.dueDate) ? "" : " " + hm(x.dueDate))));
        if (x.who) li.append(h("span", "an-who", x.who));
        return li;
      }));
      el.bres.append(ul);
    }
    if (r.bad.length) el.bres.append(h("span", "is-bad", ` ${r.bad.slice(0, 3).map((b) => b.line + "行目").join("・")}${r.bad.length > 3 ? "ほか" : ""}は読み取れないため、追加されません。タスク名と期限（例：10月10日）を1行に並べてください。`));
  }
  function renderPreview(now = Date.now()) {
    if (!ui.composer) return;
    let text, cls = "", ok;
    if (ui.mode === "bulk") {
      const r = bulkItems(now);
      renderBres(r);
      text = r.ok.length ? `${r.ok.length}件` : r.dup ? "追加するものはありません" : "貼り付けてください"; cls = r.ok.length ? "" : "is-mute"; ok = r.ok.length > 0;
    } else {
      const due = dueAt(ui.dDate, ui.dTime);
      if (!due) { text = "日付を選んでください"; cls = "is-mute"; }
      else if (due < now) { text = "その日時は過ぎています"; cls = "is-past"; }
      else text = "あと " + ptext(parts(due - now).p);
      ok = !!due && !!el.title.value.trim();
      // 1か月以上先なら、メールで知らせる「きじかん」を1行だけ案内（きじかんが扱える1年先まで）
      el.kj.hidden = !(due && due - now >= 30 * DAY && due - now <= 365 * DAY);
    }
    setText(el.preview, text);
    if (el.preview.className !== cls) el.preview.className = cls;
    if (el.submit.getAttribute("aria-disabled") !== String(!ok)) el.submit.setAttribute("aria-disabled", String(!ok));
  }
  /* 入力の誤り：欄の下に文字で出し、aria-invalid と aria-describedby で欄と結ぶ（揺らすだけにしない）。
     欄にフォーカスしたまま Enter を押したときは、フォーカスが動かず読み上げられないので an-live で知らせる */
  function fieldErr(inp, box, msg) {
    setText(box, msg); box.hidden = !msg;
    if (msg) inp.setAttribute("aria-invalid", "true"); else inp.removeAttribute("aria-invalid");
  }
  function showErr(inp, box, msg) {
    fieldErr(inp, box, msg);
    if (document.activeElement === inp) say(msg); else inp.focus();
  }
  // 引数に締切の id を渡すと「締切を直す」：同じ入力欄に、その締切の名前と期限を入れて開く
  function openComposer(editId) {
    if (data.ui.mini) setMini(false);
    const d = typeof editId === "string" ? data.deadlines.find((x) => x.id === editId && !x.done) : null;
    ui.composer = true; ui.mode = "one"; ui.edit = d ? d.id : null;
    ui.dDate = d ? ymd(d.dueDate) : ymd(sod(Date.now()) + DAY + 2 * HOUR); ui.dTime = d ? hm(d.dueDate) : "23:59";
    el.title.value = d ? d.title : ""; el.bulkIn.value = ""; el.fname.textContent = ""; fileNote = bulkNote = "";
    fieldErr(el.title, el.titleErr, ""); fieldErr(el.date, el.dateErr, "");
    el.who.value = d ? d.who : data.ui.who || ""; // 新しく足すときは、いま見ている人の締切として
    renderComposer(); renderDeadlines();
    el.title.focus({ preventScroll: true });
    el.composer.scrollIntoView?.({ block: "nearest", behavior: motion ? "smooth" : "auto" });
  }
  function closeComposer() {
    const id = ui.edit;
    ui.composer = false; ui.edit = null; renderComposer(); renderDeadlines();
    backTo(id);
  }
  // 閉じたあとのフォーカス：直していた締切があれば、そのカードの日時へ。なければ「締切を追加」へ
  function backTo(id) {
    const card = id && cardEls.get(id);
    if (!card) { el.open.focus(); return; }
    card.scrollIntoView?.({ block: "nearest", behavior: motion ? "smooth" : "auto" });
    card.querySelector('[data-a="due"]').focus({ preventScroll: true });
  }
  function saveEdit(title, dueDate, who) {
    const id = ui.edit;
    data.deadlines = data.deadlines.map((d) => (d.id === id ? { ...d, title, dueDate, who, createdAt: Math.min(d.createdAt, dueDate - HOUR) } : d));
    ui.composer = false; ui.edit = null;
    persist(); renderComposer(); renderAll();
    const card = cardEls.get(id); if (card) replay(card, "is-settle");
    backTo(id);
  }
  function addDeadlines(list) {
    const now = Date.now();
    const prev = dropSamples();
    // 完了の印つき（バックアップの CSV など）は、そのまま「完了した締切」に入れる（完了のときの動きは出さない）
    const made = list.map((x) => ({ id: uid(), title: x.title, dueDate: x.dueDate, createdAt: Math.min(now, x.dueDate - HOUR), done: !!x.done, doneAt: x.done ? now - 2000 : 0, who: x.who || "", sample: false }));
    // 見ている人と違う締切を足したら、足したものが見えるよう「すべて」に戻す
    if (data.ui.who != null && made.some((m) => m.who !== data.ui.who)) data.ui.who = null;
    data.deadlines = [...data.deadlines, ...made];
    ui.fresh = made.length === 1 ? made[0].id : null;
    ui.composer = false;
    persist(); renderComposer(); renderAll();
    ui.fresh = null;
    if (made.length > 1) toast(`${made.length}件の締切を追加しました`, prev || snapWithout(made));
    else if (prev) toast("サンプルを片づけました", prev);
    el.open.focus();
  }
  const BULK_EMPTY = "貼り付けた締切がありません。1行に1件ずつ、タスク名と期限を並べて貼り付けてください。";
  const snapWithout = (made) => { const ids = new Set(made.map((m) => m.id)); return { tasks: [...data.tasks], deadlines: data.deadlines.filter((d) => !ids.has(d.id)) }; };
  function submit() {
    if (ui.mode === "bulk") {
      const r = bulkItems(Date.now());
      if (!r.ok.length) {
        // 読めない行・重複は確認の欄に出ている。何も貼っていないときだけ、ここで文字を足す（欄は aria-describedby で確認の欄と結んである）
        if (!el.bulkIn.value.trim()) { bulkNote = BULK_EMPTY; renderPreview(); }
        el.bulkIn.focus(); return;
      }
      return addDeadlines(r.ok);
    }
    const title = el.title.value.trim().slice(0, 120);
    const due = dueAt(ui.dDate, ui.dTime);
    const who = el.who.value.trim().slice(0, MAX_WHO);
    if (!title) { replay(el.title, "is-nudge"); showErr(el.title, el.titleErr, "締切の名前を入れてください（例：サイト公開）。"); return; }
    if (!due) { showErr(el.date, el.dateErr, "日付を選んでください。上のボタンか、日付の欄で選べます。"); return; }
    if (ui.edit) return saveEdit(title, due, who);
    addDeadlines([{ title, dueDate: due, who }]);
  }
  el.open.addEventListener("click", () => openComposer());
  el.first.addEventListener("click", () => openComposer());
  el.cancel.addEventListener("click", closeComposer);
  el.submit.addEventListener("click", submit);
  el.title.addEventListener("input", () => { if (el.title.value.trim()) fieldErr(el.title, el.titleErr, ""); renderPreview(); });
  el.composer.addEventListener("keydown", (e) => {
    if (e.key === "Escape") { e.preventDefault(); closeComposer(); }
    if (e.key === "Enter" && !e.isComposing && (e.target === el.title || e.target === el.who)) { e.preventDefault(); submit(); }
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && e.target === el.bulkIn) { e.preventDefault(); submit(); }
  });
  el.wchips.addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) { el.who.value = b.dataset.v; renderWho(); } });
  el.who.addEventListener("input", renderWho);
  el.dchips.addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) { ui.dDate = b.dataset.v; renderComposer(); } });
  el.tchips.addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) { ui.dTime = b.dataset.v; renderComposer(); } });
  el.date.addEventListener("change", () => { ui.dDate = el.date.value; renderComposer(); });
  el.time.addEventListener("change", () => { ui.dTime = el.time.value || "23:59"; renderComposer(); });
  // 打っているあいだは少し待ってから読み直す（1文字ごとに確認の欄を読み上げないように）
  let bulkTimer = 0;
  el.bulkIn.addEventListener("input", () => { fileNote = bulkNote = ""; clearTimeout(bulkTimer); bulkTimer = setTimeout(() => renderPreview(), 300); });

  /* ---------- CSV ファイルを読み込む（選ぶ・貼り付け欄にドロップ）----------
     中身は貼り付け欄に入れて、貼り付けと同じ確認（何件・どう読んだか）を通す。ファイルはどこにも送らない */
  // 貼り付け欄に入っているもののうち、追加するもの（すでに同じ締切があるものは飛ばす）
  function bulkItems(now) {
    const r = parseBulk(el.bulkIn.value, now);
    const have = new Set(data.deadlines.filter((d) => !d.sample).map(sameKey));
    const ok = r.ok.filter((x) => !have.has(sameKey(x)));
    return { ok, bad: r.bad, dup: r.ok.length - ok.length };
  }
  async function readFile(f) {
    if (!f) return;
    fileNote = bulkNote = "";
    if (/\.(xlsx?|numbers)$/i.test(f.name)) fileNote = "Excel・Numbers のファイルはそのまま読めません。表をコピーして貼り付けるか、「CSV UTF-8」の形式で保存し直してから選んでください。";
    else if (f.size > MAX_FILE) fileNote = "ファイルが大きすぎます（1MBまで）。必要な行だけをコピーして貼り付けてください。";
    else {
      try { el.bulkIn.value = decodeText(await f.arrayBuffer()); el.fname.textContent = f.name; }
      catch (e) { fileNote = "ファイルを読み込めませんでした。CSV（.csv）のファイルか確かめて、もう一度選んでください。"; }
    }
    renderPreview();
  }
  el.file.addEventListener("change", () => { readFile(el.file.files[0]); el.file.value = ""; });
  el.bulkIn.addEventListener("dragover", (e) => { if (e.dataTransfer?.types?.includes("Files")) { e.preventDefault(); el.bulkIn.classList.add("is-over"); } });
  el.bulkIn.addEventListener("dragleave", () => el.bulkIn.classList.remove("is-over"));
  el.bulkIn.addEventListener("drop", (e) => {
    const f = e.dataTransfer?.files?.[0];
    el.bulkIn.classList.remove("is-over");
    if (!f) return; // 文字のドロップは、ふつうの貼り付けとして入れる
    e.preventDefault();
    readFile(f);
  });
  el.mode.addEventListener("click", () => setMode(ui.mode === "bulk" ? "one" : "bulk"));
  function setMode(mode) {
    ui.mode = mode; bulkNote = "";
    if (ui.mode === "bulk") {
      const y = new Date().getFullYear(), m = new Date().getMonth() + 1, d2 = (n) => `${y}-${pad2(m)}-${pad2(n)}`;
      el.eg.textContent = `サイト公開\t${d2(28)}\t田中\n原稿確認\t${d2(20)} 18:00\n見積提出, 10月31日`;
    }
    renderComposer();
    (ui.mode === "bulk" ? el.bulkIn : el.title).focus();
  }

  /* ---------- 今日やること・あとで ----------
     「今日」には選んだものだけを並べ、残りは「あとで」に案件ごとにまとめる。
     終わらなかったものは、日付が変わると「あとで」に戻る（lib の tidy） */
  const taskEls = new Map(), groupEls = new Map();
  let countPulse = 0;
  const settled = (t, now) => t.completed && now - t.completedAt > 800; // 線を引いて見せる時間が終わったか
  // 「あとで」のまま完了にしたものは、線を引いて見せてから「今日」の完了に加える（チェックを外すと「あとで」に戻る）
  const isToday = (t, now) => !t.later || settled(t, now);
  const setTask = (id, patch) => { data.tasks = data.tasks.map((t) => (t.id === id ? { ...t, ...patch } : t)); };
  const cleanTag = (v) => v.replace(/[_＿]+/g, " ").trim().slice(0, MAX_TAG).trim(); // 「_」は案件と内容の区切りに使うので、名前には入れない
  const knownTags = () => [...new Set([...data.ui.tags, ...data.tasks.filter((t) => t.tag && !t.sample).map((t) => t.tag)])];

  function makeTask({ t }) {
    const li = h("li", "an-task");
    li.innerHTML = `<button type="button" class="an-chk" data-a="chk">${ICON.tick}</button><div class="an-tw"><span class="an-tg" hidden></span><span class="an-tx"><button type="button" class="an-ren" data-a="ren" title="押すと書き換えられます"><span class="an-rt"></span>${ICON.pen}<span class="sr-only">（書き換える）</span></button><i></i></span></div><span class="an-tag" hidden>サンプル</span><button type="button" class="an-mv" data-a="mv"></button><button type="button" class="an-x" data-a="x">${ICON.x}</button>`;
    if (ui.fresh === t.id) replay(li, "is-in");
    return li;
  }
  function updateTask(li, { t, today, now }) {
    li.dataset.id = t.id;
    const c = li.querySelector(".an-chk"), mv = li.querySelector(".an-mv"), tg = li.querySelector(".an-tg");
    if (li._t !== t.text) { // 文字（あとから変えられるので、ここで入れる）
      li._t = t.text;
      li.querySelector(".an-rt").textContent = t.text;
      c.setAttribute("aria-label", `「${t.text}」を完了にする`);
      li.querySelector(".an-x").setAttribute("aria-label", `「${t.text}」を削除する`);
      mv.setAttribute("aria-label", today ? `あとで：「${t.text}」を「あとで」に戻す` : `今日へ：「${t.text}」を「今日やること」に移す`);
    }
    li.classList.toggle("is-done", t.completed);
    if (c.getAttribute("aria-pressed") !== String(t.completed)) { c.setAttribute("aria-pressed", String(t.completed)); if (t.completed && now - t.completedAt < 600) replay(c, "is-pop"); }
    tg.hidden = !(today && t.tag); setText(tg, t.tag); // 「あとで」では見出しに出ているので、行には出さない
    setText(mv, today ? "あとで" : "今日へ");
    mv.hidden = t.completed;
    li.querySelector(".an-tag").hidden = !t.sample;
  }
  let ginN = 0; // 案件ごとの入力欄の id（ラベルと結ぶため）
  function makeGroup({ g }) {
    const n = h("section", "an-grp"), id = `an-gin-${++ginN}`;
    // 入力欄には見えるラベルを付ける（placeholder は書き始めると消えるので）
    n.innerHTML = `<div class="an-gh"><h3><button type="button" class="an-ren" data-a="gren" title="押すと案件の名前を変えられます"><span class="an-gt"></span>${ICON.pen}<span class="sr-only">（案件の名前を変える）</span></button></h3><span class="an-gn"></span><button type="button" class="an-gadd" data-a="gadd"><svg width="12" height="12" viewBox="0 0 11 11" fill="none" aria-hidden="true"><path d="M5.5 1.5v8M1.5 5.5h8" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg></button></div><div class="an-gf" hidden><label class="an-lbl" for="${id}">やることを足す（Enter で追加）</label><input class="an-gin" id="${id}" type="text" maxlength="120" autocomplete="off" enterkeyhint="done" /></div><ul class="an-tasks"></ul>`;
    n._els = new Map();
    n.dataset.tag = g.tag;
    n.querySelector(".an-gt").textContent = g.tag || "案件なし";
    n.querySelector(".an-ren").disabled = !g.tag;
    n.querySelector(".an-gadd").setAttribute("aria-label", `${g.tag ? `「${g.tag}」` : "案件なし"}のやることを足す`);
    const inp = n.querySelector(".an-gin");
    inp.placeholder = "例：見積書を送る";
    // 読み上げの名前は、見えるラベルの文字をそのまま含める（どの案件に足すかを前に付ける）
    inp.setAttribute("aria-label", `${g.tag ? `「${g.tag}」` : "案件なし"}に、やることを足す（Enter で追加）`);
    return n;
  }
  function updateGroup(n, { g, now }) {
    setText(n.querySelector(".an-gn"), String(g.items.filter((t) => !t.completed).length));
    const open = ui.addTo === g.tag;
    n.querySelector(".an-gf").hidden = !open;
    n.querySelector(".an-gadd").setAttribute("aria-expanded", String(open));
    sync(n.querySelector(".an-tasks"), g.items.map((t) => ({ id: t.id, t, today: false, now })), n._els, makeTask, updateTask);
  }

  function renderTasks(now = Date.now()) {
    const today = ymd(now);
    const vis = data.tasks.filter((t) => !t.completed || ymd(t.completedAt) === today);
    const tdy = vis.filter((t) => isToday(t, now)), later = vis.filter((t) => !isToday(t, now));
    const list = [...tdy.filter((t) => !settled(t, now)), ...tdy.filter((t) => settled(t, now))].map((t) => ({ id: t.id, t, today: true, now }));
    sync(el.tasks, list, taskEls, makeTask, updateTask);
    // あとで：案件ごと
    const groups = groupTasks(later);
    if (!groups.some((g) => g.tag === ui.addTo)) ui.addTo = null;
    sync(el.laterBody, groups.map((g) => ({ id: "g:" + g.tag, g, now })), groupEls, makeGroup, updateGroup);
    const laterN = later.filter((t) => !t.completed).length;
    el.later2.hidden = !later.length;
    setText(el.laterN, `${laterN}件`);
    el.laterBtn.setAttribute("aria-expanded", String(data.ui.laterOpen));
    el.laterBody.hidden = !data.ui.laterOpen;
    if (focusAfter) { focusAfter = false; (el.later2.hidden ? el.todayBtn : el.laterBtn).focus({ preventScroll: true }); }
    renderTags(); renderSplit();

    const doneN = tdy.filter((t) => t.completed).length;
    const dNow = new Date(now);
    setText(el.tdate, `${dNow.getMonth() + 1}/${dNow.getDate()}(${WD[dNow.getDay()]})`);
    el.tcount.innerHTML = `${doneN}<small> / ${tdy.length}</small>`;
    el.tcount.setAttribute("aria-label", `${tdy.length}件中${doneN}件完了`);
    if (now - countPulse < 500) replay(el.tcount, "is-pop");
    el.tbar.style.width = tdy.length ? (doneN / tdy.length) * 100 + "%" : "0%";
    el.alldone.hidden = !(tdy.length && doneN === tdy.length);
    el.notasks.hidden = tdy.length > 0;
    setText(el.notasks, laterN ? "今日やるものを、下の「あとで」から「今日へ」を押して選んでください。上の欄に新しく書くこともできます。" : "やることを1行書いて Enter キーを押すと、ここに並びます。終わったものにチェックを付けると、線が引かれます。");
    const next = tdy.find((t) => !t.completed);
    setText(el.mcount, `今日 ${doneN}/${tdy.length}`);
    setText(el.mnext, next ? "次：" + next.text : tdy.length ? "ぜんぶ完了" : laterN ? `あとで ${laterN}件` : "予定なし");
  }

  // 案件：使ったことのある名前をボタンで出す（空欄ならなし）。選んだままなので、同じ案件を続けて入れられる
  function renderTags() {
    const tags = knownTags().slice(0, 8), sig = tags.join("\n");
    if (el.gchips.dataset.sig !== sig) { el.gchips.dataset.sig = sig; el.gchips.replaceChildren(...tags.map((x) => chip(x, x, false))); }
    const v = el.tag.value.trim();
    for (const c of el.gchips.children) c.setAttribute("aria-pressed", String(c.dataset.v === v));
  }
  el.gchips.addEventListener("click", (e) => {
    const b = e.target.closest("button"); if (!b) return;
    el.tag.value = el.tag.value.trim() === b.dataset.v ? "" : b.dataset.v; // もう一度押すと外れる
    renderTags(); el.task.focus({ preventScroll: true });
  });
  el.tag.addEventListener("input", renderTags);
  el.tag.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); el.task.focus({ preventScroll: true }); } });

  // 「案件_内容」の形で書いてきたものを、一度だけ「分けますか」と声をかける（勝手には変えない）
  const splittable = () => data.tasks.filter((t) => !t.tag && !t.sample && splitTag(t.text, knownTags()));
  function renderSplit() {
    const list = data.ui.splitAsked ? [] : splittable();
    el.split.hidden = list.length < 2;
    if (el.split.hidden) return;
    const names = [...new Set(list.map((t) => splitTag(t.text, knownTags()).tag))];
    el.splitT.replaceChildren(h("b", null, `「案件_内容」の形のものが${list.length}件あります。`), `案件ごとにまとめますか？（${names.slice(0, 4).join("・")}${names.length > 4 ? " ほか" : ""}）`);
  }
  el.splitYes.addEventListener("click", () => {
    const prev = snap(), known = knownTags(), ids = new Set(splittable().map((t) => t.id));
    data.tasks = data.tasks.map((t) => (ids.has(t.id) ? { ...t, ...splitTag(t.text, known) } : t));
    for (const t of data.tasks) if (ids.has(t.id) && !data.ui.tags.includes(t.tag)) data.ui.tags = pushTag(data.ui.tags, t.tag);
    data.ui.splitAsked = true; persist(); renderAll();
    toast(`${ids.size}件を案件ごとに分けました`, prev);
    el.todayBtn.focus({ preventScroll: true });
  });
  el.splitNo.addEventListener("click", () => { data.ui.splitAsked = true; persist(); renderTasks(); el.todayBtn.focus({ preventScroll: true }); });

  function addTask(inp, picked, later) {
    const raw = inp.value.trim().slice(0, 120); if (!raw) return;
    const known = knownTags(), sp = splitTag(raw, known);
    // 案件を選んであるときは、知っている案件の名前で始まるときだけ分ける
    const cut = sp && (!picked || known.includes(sp.tag)) ? sp : null;
    const now = Date.now(), prev = dropSamples();
    const t = { id: uid(), text: cut ? cut.text : raw, tag: cut ? cut.tag : picked, later, completed: false, createdAt: now, completedAt: 0, day: ymd(now), sample: false };
    data.tasks = [t, ...data.tasks];
    data.ui.tags = pushTag(data.ui.tags, t.tag);
    inp.value = "";
    ui.fresh = t.id; persist(); renderAll(); ui.fresh = null;
    if (cut && !known.includes(cut.tag)) { // はじめての案件として読み取ったときは、元の文字に戻せるように
      const plain = snap(); plain.tasks = plain.tasks.map((x) => (x.id === t.id ? { ...x, text: raw, tag: picked } : x));
      toast(`案件「${cut.tag}」として入れました`, plain);
    } else if (prev) toast("サンプルを片づけました", prev);
  }
  el.task.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); addTask(el.task, cleanTag(el.tag.value), false); } });

  function onTask(e) {
    const b = e.target.closest("button"), a = b?.dataset.a; if (!a) return;
    const id = b.closest(".an-task")?.dataset.id, t = data.tasks.find((x) => x.id === id);
    if (a === "gadd") {
      const g = b.closest(".an-grp");
      ui.addTo = ui.addTo === g.dataset.tag ? null : g.dataset.tag;
      renderTasks();
      if (ui.addTo !== null) g.querySelector(".an-gin").focus({ preventScroll: true });
    } else if (a === "gren") {
      const from = b.closest(".an-grp").dataset.tag;
      rename(b, from, (v) => { // 同じ名前の案件があれば、1つにまとまる
        const to = cleanTag(v); if (!to) return;
        data.tasks = data.tasks.map((x) => (x.tag === from ? { ...x, tag: to } : x));
        data.ui.tags = [...new Set(data.ui.tags.map((x) => (x === from ? to : x)))];
        if (el.tag.value.trim() === from) el.tag.value = to;
        persist(); renderTasks();
      });
    } else if (!t) return;
    else if (a === "chk") {
      const now = Date.now(); countPulse = now;
      setTask(id, { completed: !t.completed, completedAt: t.completed ? 0 : now });
      persist(); renderTasks();
      setTimeout(() => renderTasks(), 850); // 線を引いてから、下へ
    } else if (a === "ren") {
      // 案件つきのものは「案件_内容」の形で直す（案件もここで変えられる）
      const full = t.tag ? `${t.tag}_${t.text}` : t.text;
      rename(b, full, (v) => {
        const known = knownTags(), was = t.tag ? null : splitTag(full, known), sp = splitTag(v, t.tag ? [...known, v.split(/[_＿]/)[0].trim()] : known);
        const keep = !sp || (was && was.tag === sp.tag); // 分けないと決めてある文字は、分けないまま
        setTask(id, keep ? { text: v, tag: "" } : sp);
        if (!keep) data.ui.tags = pushTag(data.ui.tags, sp.tag);
        persist(); renderTasks();
      });
    } else if (a === "mv") {
      const box = b.closest(".an-tasks"), i = [...box.querySelectorAll(".an-mv:not([hidden])")].indexOf(b);
      const now = Date.now();
      setTask(id, t.later ? { later: false, day: ymd(now) } : { later: true });
      persist(); renderTasks();
      // 続けて選べるように、同じ場所の次のボタンへ
      const rest = box.isConnected ? [...box.querySelectorAll(".an-mv:not([hidden])")] : [];
      const to = rest[Math.min(i, rest.length - 1)] || (t.later && !el.later2.hidden ? el.laterBtn : el.todayBtn);
      to.focus({ preventScroll: true });
      el.live.textContent = t.later ? `「${t.text}」を今日やることに移しました` : `「${t.text}」をあとでに戻しました`;
    } else if (a === "x") {
      const prev = snap();
      data.tasks = data.tasks.filter((x) => x.id !== id);
      persist(); renderAll(); toast(`「${t.text}」を削除しました`, prev, () => root.querySelector(`.an-task[data-id="${CSS.escape(id)}"] .an-x`));
    }
  }
  el.tasks.addEventListener("click", onTask);
  el.laterBody.addEventListener("click", onTask);
  el.laterBody.addEventListener("keydown", (e) => {
    if (!e.target.classList.contains("an-gin") || e.isComposing) return;
    const g = e.target.closest(".an-grp");
    if (e.key === "Enter") { e.preventDefault(); addTask(e.target, g.dataset.tag, true); }
    if (e.key === "Escape") { e.target.value = ""; ui.addTo = null; renderTasks(); g.querySelector(".an-gadd").focus({ preventScroll: true }); }
  });
  el.laterBtn.addEventListener("click", () => { data.ui.laterOpen = !data.ui.laterOpen; persist(); renderTasks(); });
  el.todayBtn.addEventListener("click", () => { data.ui.todayOpen = !data.ui.todayOpen; persist(); renderChrome(); });

  /* ---------- 書き出し ---------- */
  el.tsv.addEventListener("click", async () => {
    const list = own().filter((d) => !d.done).sort((a, b) => a.dueDate - b.dueDate);
    if (!list.length) return toast(hasSamples() ? "自分の締切を追加すると、コピーできます" : "締切を追加すると、ここからコピーできます");
    const ok = await copyText(toTsv(list), null);
    toast(ok === false ? "コピーできませんでした。「Excelに書き出す」なら、ファイルで持ち出せます" : `${list.length}件をコピーしました。Notion・Excelに貼れます`);
  });
  function exportCsv() {
    const list = own();
    if (!list.length) return toast("締切を追加すると、書き出せます");
    download(new Blob([toCsv(list)], { type: "text/csv" }), `締切一覧_${ymd(Date.now())}.csv`);
    toast("書き出しました。開くたびに残り日数が更新されます");
  }
  el.csv.addEventListener("click", exportCsv);
  el.backupYes.addEventListener("click", () => { data.ui.backupAsked = true; persist(); exportCsv(); renderDeadlines(); });
  el.backupNo.addEventListener("click", () => { data.ui.backupAsked = true; persist(); renderDeadlines(); });

  /* ---------- ミニ・開閉・保存の案内 ---------- */
  function renderChrome() {
    root.classList.toggle("is-mini", data.ui.mini);
    el.mini.hidden = !data.ui.mini;
    el.miniBtn.setAttribute("aria-pressed", String(data.ui.mini));
    el.todayBtn.setAttribute("aria-expanded", String(data.ui.todayOpen));
    el.tbody.hidden = !data.ui.todayOpen;
  }
  el.miniBtn.addEventListener("click", () => setMini(!data.ui.mini));
  /* アプリとして置いたとき：ミニにするとウィンドウを計器の大きさまで縮め、戻すと元の大きさに戻す
     （大きさは data.ui.win に保存。ブラウザのタブで開いているときは、ウィンドウには触らない） */
  function setMini(on) {
    if (on) hideToast(); // 小さな窓ではトーストが計器に重なるので、ミニにするときは下げる
    if (on && !data.ui.mini && standalone()) data.ui.win = { w: window.outerWidth, h: window.outerHeight };
    data.ui.mini = on; persist(); renderChrome();
    requestAnimationFrame(fitWindow);
  }
  function fitWindow() {
    if (!standalone() || typeof window.resizeTo !== "function") return;
    try {
      if (data.ui.mini) {
        const frameW = Math.max(0, window.outerWidth - window.innerWidth), frameH = Math.max(0, window.outerHeight - window.innerHeight);
        // ミニの欄は画面いっぱいに伸びるので、中身（いちばん下の「今日」の行）までの高さで測る
        const ft = root.querySelector(".an-ft");
        const h = el.mtoday.getBoundingClientRect().bottom - root.getBoundingClientRect().top + 8 + (ft?.offsetHeight || 0);
        window.resizeTo(320 + frameW, Math.ceil(Math.min(h + frameH + 8, screen.availHeight)));
      } else {
        const w = data.ui.win || { w: 440, h: 780 }; // デザインの基本サイズ（420×720）＋ウィンドウの枠
        window.resizeTo(w.w, w.h);
      }
    } catch (e) {} // 大きさを変えられないブラウザでは何もしない
  }
  function renderStoreNote() {
    setText(el.store, canStore ? "データはこのブラウザの中だけに保存されます" : "このブラウザでは保存できないため、ページを閉じると内容が消えます。残したい締切は「Excelに書き出す」で保存してください");
  }

  /* ---------- 時計と、時間の経過（タイマーは1つ） ---------- */
  // 「:」は点滅させない（止める手段のない動きを置かない）
  function renderClock(now) {
    const d = new Date(now);
    setText(el.clock, `${d.getMonth() + 1}月${d.getDate()}日(${WD[d.getDay()]}) ${pad2(d.getHours())}:${pad2(d.getMinutes())}`);
  }
  function tick() {
    const now = Date.now();
    renderClock(now);
    if (ymd(now) !== ui.lastDay) { // 日付が変わった：完了済みを片づけて、今日の欄を作り直す
      ui.lastDay = ymd(now);
      data = tidy(data, now); persist(); renderTasks(now);
      if (ui.composer) renderComposer();
    }
    renderDeadlines(now);
    if (ui.mode !== "bulk") renderPreview(now); // 貼り付けの確認は、貼り付け欄が変わったときだけ（毎秒は読み直さない）
  }
  function renderAll() { renderChrome(); renderDeadlines(); renderTasks(); }

  /* 1文字だけのキーボードショートカット（N・T）は置かない（音声入力やうっかり押したキーで動いてしまうため。WCAG 2.1.4）
     すぐ開きたいときは、アプリのアイコンの右クリック（manifest の shortcuts）と、読みものの操作リンクから */

  /* ---------- ほかのタブで変えたとき・画面に戻ったとき ---------- */
  window.addEventListener("storage", (e) => {
    if (e.key !== STORE_KEY) return;
    if (undoAt) hideToast(); // ほかのタブの変更のあとで「元に戻す」と、その変更が消えてしまうので下げる
    try { data = tidy(normalize(JSON.parse(e.newValue || "null"), Date.now()), Date.now()); renderAll(); } catch (x) {}
  });
  document.addEventListener("visibilitychange", () => { if (!document.hidden) tick(); });

  /* ---------- アプリとして置く（PWA） ----------
     Chrome・Edge はインストールの確認をそのまま出す。確認を出せないブラウザ（iPhone・iPad、Mac の Safari、
     Android のほかのブラウザ、Windows の Firefox）は、置き方を案内する
     Firefox は Windows 版の 143 以降だけ、タスクバーに置ける（Firefox 143 のリリースノート）。ほかのパソコンの Firefox は置けないので、ボタンごと出さない
     自分の締切が2件になったら一度だけ「置けます」と声をかける（バックアップの声かけと重なるときは、そちらを先に） */
  const isFirefoxWin = /Windows/.test(ua) && Number(/Firefox\/(\d+)/.exec(ua)?.[1]) >= 143;
  const HOWTO = {
    firefox: "アドレスバーに出るウェブアプリのボタンを押すと、タスクバーに置けます（Windows の Firefox 143 以降）。ボタンが出ないときは、Chrome か Edge で開いてください。",
    ios: "画面の共有ボタン（四角に上向きの矢印）を押して、「ホーム画面に追加」を選んでください。",
    mac: "メニューバーの「ファイル」から「Dockに追加」を選んでください。macOS 14 以降の Safari で置けます。置いたあとは、Dock からアプリのように開けます。",
    android: "ブラウザのメニュー（︙）を開いて、「ホーム画面に追加」または「アプリをインストール」を選んでください。",
    chrome: "アドレスバーの右端にあるインストールのボタン（画面に下向き矢印のマーク）を押すか、メニュー（︙）の「キャスト、保存、共有」から「ページをアプリとしてインストール」を選んでください。すでに置いてあるときは、パソコンのアプリ一覧から開けます。",
    edge: "アドレスバーの右端にあるアプリのボタンを押すか、メニュー（…）の「アプリ」から「このサイトをアプリとしてインストール」を選んでください。すでに置いてあるときは、パソコンのアプリ一覧から開けます。",
  };
  function placeWay() {
    if (standalone()) return null;
    if (ui.bip) return "prompt";
    return isIOS ? "ios" : isMacSafari ? "mac" : isAndroid ? "android" : isChromium ? (/Edg\//.test(ua) ? "edge" : "chrome") : isFirefoxWin ? "firefox" : null;
  }
  function renderPlace(ownN = own().length) {
    const way = placeWay();
    el.install.hidden = !way;
    const guide = ui.placeGuide && way && way !== "prompt";
    const offer = !data.ui.placeAsked && ownN >= 2 && el.backup.hidden;
    el.place.hidden = !(way && (guide || offer));
    if (el.place.hidden) return;
    const phone = isIOS || isAndroid;
    el.placeT.replaceChildren(...(guide
      ? [h("b", null, phone ? "ホーム画面への置き方：" : way === "mac" ? "Dock への置き方：" : "アプリとしての置き方："), HOWTO[way]]
      : [h("b", null, phone ? "この付箋は、ホーム画面に置けます。" : "この付箋は、画面の隅に置いておけます。"),
        phone ? "アプリのようにすぐ開けて、ネットにつながっていなくても使えます。" : "アプリとして置くと、ブラウザを開かなくても残り時間が目に入ります。"]));
    setText(el.placeNo, guide ? "閉じる" : "今はいい");
    el.placeYes.hidden = guide;
    setText(el.placeYes, way === "prompt" ? "置く" : "置き方を見る");
  }
  async function place() {
    data.ui.placeAsked = true; persist();
    const e = ui.bip;
    if (e) {
      ui.bip = null;
      e.prompt();
      try { await e.userChoice; } catch (x) {}
    } else ui.placeGuide = true;
    renderPlace();
  }
  window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); ui.bip = e; renderPlace(); });
  window.addEventListener("appinstalled", () => { ui.bip = null; renderPlace(); });
  // ヘッダーのボタンと、読みもの（使い方・FAQ）の「アプリとして置く」から
  async function placeNow(scroll = true) {
    if (!placeWay()) { toast(standalone() ? "すでにアプリとして開いています" : "Chrome・Edge・Safariで開くと、アプリとして置けます"); return; }
    if (data.ui.mini) setMini(false); // 置き方の案内は本体の欄に出す
    await place();
    if (scroll && !el.place.hidden) { el.place.scrollIntoView?.({ block: "nearest", behavior: motion ? "smooth" : "auto" }); el.placeNo.focus({ preventScroll: true }); }
  }
  el.install.addEventListener("click", () => placeNow());
  el.placeYes.addEventListener("click", place);
  el.placeNo.addEventListener("click", () => { data.ui.placeAsked = true; ui.placeGuide = false; persist(); renderPlace(); });
  if ("serviceWorker" in navigator && import.meta.env.PROD) {
    navigator.serviceWorker.register("/deadline/sw.js", { scope: "/deadline/" }).catch(() => {});
  }

  /* ---------- アイコンを右クリックしたときのショートカット（manifest の shortcuts：?do=add / ?do=today） ---------- */
  function openToday() {
    if (data.ui.mini) setMini(false);
    data.ui.todayOpen = true; persist(); renderChrome();
    el.task.focus({ preventScroll: true });
    el.task.scrollIntoView?.({ block: "nearest" });
  }
  const runAction = (kind) => {
    if (kind === "add") openComposer();
    else if (kind === "bulk") { openComposer(); setMode("bulk"); }
    else if (kind === "today") openToday();
    else if (kind === "place") placeNow();
  };
  // 読みもの（使い方・FAQ）の操作リンク（ToolPage の cta）：その操作を始めて、操作する場所を画面の真ん中へ
  // （スクロールはここで1回だけ。各操作の中のスクロールと重ねると、なめらかなスクロール同士で打ち消し合う）
  document.addEventListener("click", async (e) => {
    const a = e.target.closest?.("[data-tool-do]");
    if (!a || e.button || e.metaKey || e.ctrlKey || e.shiftKey) return;
    e.preventDefault();
    const kind = a.dataset.toolDo;
    if (kind === "place") await placeNow(false); else runAction(kind);
    const target = kind === "place" ? (el.place.hidden ? root : el.place) : kind === "today" ? el.tbody.closest(".an-today") : kind === "bulk" ? el.bulkIn : el.composer;
    target.scrollIntoView({ block: "center", behavior: motion ? "smooth" : "instant" }); // auto だと html の scroll-behavior:smooth が効いてしまう
  });

  renderStoreNote();
  renderAll();
  renderClock(Date.now());
  root.classList.add("is-ready"); // ここで本体を見せる（CSS の .an:not(.is-ready)）

  const firstUrl = location.href;
  const action = new URLSearchParams(location.search).get("do");
  if (action) { history.replaceState(null, "", location.pathname + location.hash); runAction(action); }
  // すでに開いているウィンドウでショートカットを押したとき（manifest の launch_handler: focus-existing）
  if ("launchQueue" in window) {
    let first = true;
    window.launchQueue.setConsumer((p) => {
      const skip = first && p.targetURL === firstUrl; // 起動したときの URL は上で処理ずみ
      first = false;
      if (p.targetURL && !skip) runAction(new URL(p.targetURL).searchParams.get("do"));
    });
  }
  // アプリとして初めて開いたとき（ミニから始まる）は、ウィンドウをミニの大きさに
  if (!stored && data.ui.mini) requestAnimationFrame(fitWindow);
  setInterval(tick, 1000);
}
