// ClasssRoom öğrenci (telefon) – service worker: çevrimdışı açılabilsin
const CACHE = "cr-student-53d8c5ed5b";
const SHELL = ["./", "api-web.js", "app.css", "app.js", "config.js", "data/content.bundle.json", "icon-192.png", "icon-512.png", "index.html", "ix.js", "manifest.webmanifest", "render.js", "vendor/icons.js", "vendor/katex/fonts/KaTeX_AMS-Regular.woff2", "vendor/katex/fonts/KaTeX_Main-Bold.woff2", "vendor/katex/fonts/KaTeX_Main-Regular.woff2", "vendor/katex/fonts/KaTeX_Math-Italic.woff2", "vendor/katex/fonts/KaTeX_Size1-Regular.woff2", "vendor/katex/fonts/KaTeX_Size2-Regular.woff2", "vendor/katex/katex.min.css", "vendor/katex/katex.min.js", "vendor/marked.min.js", "vendor/purify.min.js"];
self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL.map((f) => new Request(f, { cache: "reload" })))).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith("cr-student-") && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
// Önce ağ (güncellemeler hemen gelsin); 5 sn içinde yanıt yoksa ya da bağlantı kopuksa önbellek. Supabase istekleri karışmaz.
self.addEventListener("fetch", (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== "GET" || u.origin !== location.origin || u.pathname.startsWith("/__")) return;
  const nav = e.request.mode === "navigate";
  const cached = () => caches.match(e.request, { ignoreSearch: true }).then((r) => r || (nav ? caches.match("index.html") : undefined));
  const net = fetch(e.request).then((r) => {
    if (r.ok) { const c = r.clone(); caches.open(CACHE).then((x) => x.put(e.request, c)); return r; }
    return cached().then((k) => k || r); // sunucu hatası önbelleği bozmasın
  });
  net.catch(() => {});
  const slow = new Promise((ok) => setTimeout(ok, 5000)).then(cached);
  e.respondWith(Promise.race([net.catch(cached), slow.then((r) => r || net)]).then((r) => r || net));
});
// Hatırlatma bildirimleri
self.addEventListener("push", (e) => {
  let d = {}; try { d = e.data.json(); } catch (_) { d = { title: "ClasssRoom", body: e.data?.text() }; }
  e.waitUntil(self.registration.showNotification(d.title || "ClasssRoom", { body: String(d.body || "").replace(/\n#[A-Z][\s\S]*$/, ""), icon: "icon-192.png", badge: "icon-192.png", tag: d.tag,
    // Günlük hatırlatma: dokununca ya da "Başla" ile ilk soru, "Ödevlerim" ile ödevler açılır
    ...(String(d.tag || "").startsWith("remind-") ? { data: { ac: "basla" }, actions: [{ action: "basla", title: "Başla" }, { action: "odev", title: "Ödevlerim" }] } : {}) }));
});
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const ac = e.notification.data?.ac ? e.action || e.notification.data.ac : "";
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((cs) => {
    for (const c of cs) if ("focus" in c) { if (ac) c.postMessage({ ac }); return c.focus(); }
    return self.clients.openWindow(ac ? "./#" + ac : "./");
  }));
});
