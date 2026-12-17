// ClasssRoom öğrenci (telefon) – service worker: çevrimdışı açılabilsin
const CACHE = "cr-student-525aa9051d";
const SHELL = ["./", "api-web.js", "app.css", "app.js", "config.js", "data/content.bundle.json", "icon-192.png", "icon-512.png", "index.html", "ix.js", "manifest.webmanifest", "render.js", "vendor/icons.js", "vendor/katex/fonts/KaTeX_AMS-Regular.woff2", "vendor/katex/fonts/KaTeX_Main-Bold.woff2", "vendor/katex/fonts/KaTeX_Main-Regular.woff2", "vendor/katex/fonts/KaTeX_Math-Italic.woff2", "vendor/katex/fonts/KaTeX_Size1-Regular.woff2", "vendor/katex/fonts/KaTeX_Size2-Regular.woff2", "vendor/katex/katex.min.css", "vendor/katex/katex.min.js", "vendor/marked.min.js", "vendor/purify.min.js"];
self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith("cr-student-") && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
// Önce ağ (güncellemeler hemen gelsin), olmazsa önbellek. Supabase istekleri karışmaz.
self.addEventListener("fetch", (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== "GET" || u.origin !== location.origin || u.pathname.startsWith("/__")) return;
  e.respondWith(
    fetch(e.request).then((r) => { const c = r.clone(); caches.open(CACHE).then((x) => x.put(e.request, c)); return r; })
      .catch(() => caches.match(e.request).then((r) => r || caches.match("index.html")))
  );
});
// Hatırlatma bildirimleri
self.addEventListener("push", (e) => {
  let d = {}; try { d = e.data.json(); } catch (_) { d = { title: "ClasssRoom", body: e.data?.text() }; }
  e.waitUntil(self.registration.showNotification(d.title || "ClasssRoom", { body: d.body || "", icon: "icon-192.png", badge: "icon-192.png", tag: d.tag }));
});
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((cs) => {
    for (const c of cs) if ("focus" in c) return c.focus();
    return self.clients.openWindow("./");
  }));
});
