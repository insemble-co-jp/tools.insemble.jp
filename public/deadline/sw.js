/* あと何日？ — オフラインで開けるようにするための Service Worker（範囲は /deadline/ だけ）
   ・ページ：ネットを先に見て、つながらなければ保存しておいたものを出す
   ・/_astro/ のファイル（名前にハッシュ付き＝中身が変わらない）とアイコン：保存しておいたものを先に使う
   ・文字（Google Fonts）：保存しておいたものを出しつつ、裏で新しくする。ページとは別の FONT_CACHE に入れ、
     件数に上限（MAX_FONTS。古いものから消す）を付ける。中身を確かめられない応答（opaque）は保存しない
   入力した締切などのデータは localStorage にあり、ここでは扱わない。計測タグ（GA・Clarity）にも触らない
   ページのフォント（index.astro の FONTS）を変えたら FONT_CACHE の数字を上げる（activate で古いフォントごと消える） */
const CACHE = "atonannichi-v4";
const FONT_CACHE = "atonannichi-fonts-v1";
const MAX_FONTS = 200; // 日本語のフォントは文字のまとまりごとに分かれたファイルになるので、1ページで数十〜百ほど使う
const PAGE = "/deadline/";
const FIXED = ["/deadline/manifest.webmanifest", "/deadline/icon-192.png", "/deadline/icon-512.png", "/deadline/icon-maskable-512.png", "/deadline/apple-touch-icon.png"];
const FONT_HOSTS = ["fonts.googleapis.com", "fonts.gstatic.com"];

/* ページの HTML から、使っている /_astro/ のファイルを集める（JS が読み込む別の JS も、たどって集める） */
async function assetsOf(html) {
  const found = new Set();
  const queue = [...html.matchAll(/(?:href|src)="(\/_astro\/[^"?#]+)"/g)].map((m) => m[1]);
  while (queue.length && found.size < 80) {
    const u = queue.shift();
    if (found.has(u)) continue;
    found.add(u);
    if (!u.endsWith(".js")) continue;
    try {
      const js = await (await fetch(u)).text();
      for (const m of js.matchAll(/["'](\.{1,2}\/[^"']+?\.(?:js|css))["']|["'](\/_astro\/[^"']+?\.(?:js|css))["']/g)) {
        queue.push(new URL(m[1] || m[2], self.location.origin + u).pathname);
      }
    } catch (e) {}
  }
  return [...found];
}

/* フォントの保存を MAX_FONTS 件までにする。使うたびに入れ直すので、keys() の前のほう（入れた順）ほど長く使っていない */
async function trimFonts() {
  const c = await caches.open(FONT_CACHE);
  const keys = await c.keys();
  for (const req of keys.slice(0, Math.max(0, keys.length - MAX_FONTS))) await c.delete(req);
}

/* ページを保存し直して、いま使っていない古い /_astro/ のファイルを消す。フォントの件数もここで整える */
async function refresh(res) {
  const c = await caches.open(CACHE);
  const html = await res.clone().text();
  await c.put(PAGE, res);
  const want = await assetsOf(html);
  await Promise.all([...want, ...FIXED].map(async (u) => { if (!(await c.match(u, { ignoreVary: true }))) await c.add(u).catch(() => {}); }));
  const keep = new Set(want);
  for (const req of await c.keys()) {
    const p = new URL(req.url).pathname;
    if (p.startsWith("/_astro/") && !keep.has(p)) await c.delete(req);
  }
  await trimFonts();
}

self.addEventListener("install", (e) => {
  e.waitUntil((async () => {
    const res = await fetch(PAGE, { cache: "no-cache" });
    if (res.ok) await refresh(res);
    await self.skipWaiting();
  })());
});

/* 前の版の保存（フォントが中に入っている atonannichi-v3 など）は、ここでまとめて消す */
self.addEventListener("activate", (e) => {
  e.waitUntil((async () => {
    const keep = [CACHE, FONT_CACHE];
    for (const k of await caches.keys()) if (k.startsWith("atonannichi-") && !keep.includes(k)) await caches.delete(k);
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  const same = url.origin === self.location.origin;

  if (req.mode === "navigate" && same && url.pathname.startsWith(PAGE)) {
    e.respondWith((async () => {
      try {
        const res = await fetch(req);
        if (res.ok && url.pathname === PAGE) e.waitUntil(refresh(res.clone()));
        return res;
      } catch (err) {
        return (await caches.match(PAGE, { ignoreVary: true })) || new Response("オフラインです。ネットにつながってから、もう一度開いてください。", { status: 503, headers: { "Content-Type": "text/plain; charset=utf-8" } });
      }
    })());
    return;
  }

  if (same && (url.pathname.startsWith("/_astro/") || FIXED.includes(url.pathname))) {
    e.respondWith((async () => {
      const hit = await caches.match(req, { ignoreSearch: true, ignoreVary: true }); // JS は CORS で読まれるので Vary を見ない（名前にハッシュ付き）
      if (hit) return hit;
      const res = await fetch(req);
      if (res.ok) { const c = await caches.open(CACHE); c.put(req, res.clone()); }
      return res;
    })());
    return;
  }

  if (FONT_HOSTS.includes(url.hostname)) {
    e.respondWith((async () => {
      const c = await caches.open(FONT_CACHE);
      const hit = await c.match(req, { ignoreVary: true });
      // フォントの CSS は <link> から no-cors で読まれ、そのままだと成否の分からない応答（opaque）になる。
      // CORS で取り直して、成功（res.ok）したものだけ保存する。CORS で取れないときは、保存せずにそのまま取る
      const get = req.mode === "no-cors" ? fetch(req.url, { mode: "cors", credentials: "omit" }).catch(() => fetch(req)) : fetch(req);
      const net = get.then((res) => {
        if (res.ok) e.waitUntil(c.put(req, res.clone()).catch(() => {}));
        return res;
      });
      if (hit) { e.waitUntil(net.catch(() => {})); return hit; } // 保存したものを先に出し、裏で新しくする
      return net;
    })());
  }
});
