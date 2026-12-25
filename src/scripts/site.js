/* ===========================================================
   サイト共通の動き（React なしのページ用）
   - スクロールするとヘッダーに背景（.hdr.on）
   - ページ内リンク（#〜）は、ブラウザの標準の動きに任せる（ここではクリックを横取りしない）。
     標準の動きなら、移動先にフォーカスの起点が移り（次の Tab が移動先から始まる）、URL の # も残る。
     固定ヘッダーの高さぶんは CSS の scroll-padding-top（global.css）で空け、
     なめらかに動かすかどうかも CSS（prefers-reduced-motion）で決める
   =========================================================== */

/* JS から移動させたいとき（⌘K で検索欄へ、など）。scroll-padding-top と「動きを減らす」設定に従う */
export function goTo(hash) {
  const el = document.querySelector(hash);
  if (!el) return false;
  const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  el.scrollIntoView({ block: "start", behavior: reduce ? "auto" : "smooth" });
  return true;
}

const hdr = document.querySelector(".hdr");
if (hdr) {
  const on = () => hdr.classList.toggle("on", window.scrollY > 8);
  on();
  window.addEventListener("scroll", on, { passive: true });
}
