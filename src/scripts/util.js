/* ===========================================================
   どのページからも使う小さな部品（読み込んでも何も起きない。呼んだときだけ DOM を見る）
   =========================================================== */

export const $ = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => [...r.querySelectorAll(s)];

/* あとから差し込む HTML に、外から来た値（入力・チェックしたページの中身など）を入れるときは必ず通す */
export const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

/* 端末の「視差効果を減らす（動きを減らす）」設定がオンか */
export const reduceMotion = () => !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
