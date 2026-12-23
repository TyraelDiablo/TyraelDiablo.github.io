// ClasssRoom öğrenci arayüzü
(function () {
  const $app = document.getElementById("app");
  const S = {
    bundle: null,
    index: {},          // kod -> {grade, subject, subjectName, theme, title}
    status: null,
    access: null,
    settings: null,
    route: { name: "today" },
    test: null,
    task: null,         // açık görev {id, openedAt}
    lastActivity: Date.now(),
    sessionStart: new Date().toISOString(),
  };

  const KIND = { konu: "Konu", ornek: "Örnek", test: "Test", tekrar: "Tekrar", deneme: "Deneme" };
  const KIND_TAB = { konu: "konu", ornek: "ornekler", test: "test", tekrar: "konu", deneme: "test" };
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const md = (s) => Render.md(s);
  const mdi = (s) => Render.md(s, { inline: true });
  const todayStr = () => { const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 10); };

  // ---------------------------------------------------------- ses
  let audio;
  function beep(ok) {
    if (!S.settings?.sound) return;
    try {
      audio = audio || new AudioContext();
      const o = audio.createOscillator(), g = audio.createGain();
      o.frequency.value = ok ? 880 : 220;
      g.gain.setValueAtTime(0.12, audio.currentTime);
      g.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + 0.25);
      o.connect(g).connect(audio.destination);
      o.start(); o.stop(audio.currentTime + 0.25);
    } catch (_) {}
  }

  function toast(msg) {
    let t = document.getElementById("toast");
    if (!t) { t = document.createElement("div"); t.id = "toast"; document.body.appendChild(t); }
    t.textContent = msg; t.className = "show";
    clearTimeout(toast.h); toast.h = setTimeout(() => (t.className = ""), 2600);
  }

  // ---------------------------------------------------------- sesli okuma (cihazın sesleri)
  function speak(text, lang) {
    if (!("speechSynthesis" in window) || !text.trim()) return;
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text.trim());
    u.lang = lang; u.rate = lang.startsWith("en") ? 0.9 : 1;
    const v = speechSynthesis.getVoices().find((x) => x.lang.toLowerCase().startsWith(lang.slice(0, 2)));
    if (v) u.voice = v;
    speechSynthesis.speak(u);
  }
  // Seçim araç çubuğu: seçileni dinle; konu anlatımında vurgula / not ekle (code verilirse)
  function attachSpeaker(root, lang, code) {
    const canSpeak = "speechSynthesis" in window;
    if (!canSpeak && !code) return;
    const bar = document.createElement("div");
    bar.className = "speaker"; bar.hidden = true;
    bar.innerHTML = `${canSpeak ? `<button data-a="say">${ic("volume-2")} Dinle</button>` : ""}${lang.startsWith("en") ? `<button data-a="soz">${ic("book-open")} Sözlük</button>` : ""}${code ? `<button data-a="hl">${ic("highlighter")} Vurgula</button><button data-a="note">${ic("sticky-note")} Not</button>` : ""}`;
    document.body.appendChild(bar);
    let txt = "";
    const hide = () => (bar.hidden = true);
    const onSel = () => setTimeout(() => {
      const sel = getSelection(); txt = sel?.toString() || "";
      if (!txt.trim() || !root.contains(sel.anchorNode)) return hide();
      const r = sel.getRangeAt(0).getBoundingClientRect();
      bar.style.left = `${r.left + r.width / 2}px`; bar.style.top = `${Math.max(8, r.top - 44)}px`; bar.hidden = false;
    }, 10);
    bar.onclick = async (e) => {
      const a = e.target.closest("[data-a]")?.dataset.a; if (!a) return;
      const t = txt.replace(/\s+/g, " ").trim().slice(0, 300);
      hide(); getSelection()?.removeAllRanges();
      if (a === "say") return speak(t, lang);
      if (a === "soz") return sozluk(t.split(/\s+/).slice(0, 3).join(" ").replace(/[^a-zA-Z '’-]/g, ""));
      const note = a === "note" ? prompt("Notun:", "") : "";
      if (note === null) return;
      await hlAdd(code, t, (note || "").trim().slice(0, 500));
      toast(a === "note" ? "Not eklendi" : "Vurgulandı");
      if (S.route.name === "lesson") render();
    };
    root.addEventListener("mouseup", onSel); root.addEventListener("touchend", () => setTimeout(onSel, 300));
    const off = () => { bar.remove(); removeEventListener("mousedown", md); };
    const md = (e) => { if (!bar.contains(e.target)) hide(); if (!document.body.contains(root)) off(); };
    addEventListener("mousedown", md);
  }

  // ---------------------------------------------------------- vurgular ve notlar (student_state "hl")
  async function hlAll() { try { return (await Api.call("state_get", { key: "hl" })) || {}; } catch (_) { return {}; } }
  async function hlAdd(code, t, n) {
    const id = "h" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    await Api.call("state_merge", { key: "hl", patch: { [id]: { c: code, t, n, at: Date.now() } } });
  }
  async function hlDel(id) { await Api.call("state_merge", { key: "hl", patch: { [id]: { del: true, at: Date.now() } } }); }
  // Metni anlatımda bulup <mark> ile işaretler (tek metin düğümü içinde ilk eşleşme)
  function hlPaint(root, items) {
    for (const [id, h] of items) {
      const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      const needle = h.t.slice(0, 120);
      let node;
      while ((node = w.nextNode())) {
        const norm = node.nodeValue.replace(/\s+/g, " ");
        const i = norm.indexOf(needle);
        if (i < 0 || node.parentElement.closest("mark, .katex")) continue;
        // boşluk normalleşmesi yoksa doğrudan böl
        if (norm !== node.nodeValue) continue;
        const r = document.createRange(); r.setStart(node, i); r.setEnd(node, i + needle.length);
        const m = document.createElement("mark"); m.className = "hl" + (h.n ? " has-note" : ""); m.dataset.hl = id; if (h.n) m.title = h.n;
        try { r.surroundContents(m); } catch (_) {}
        break;
      }
    }
  }
  async function renderMyNotes(box, code, root) {
    const all = await hlAll();
    const items = Object.entries(all).filter(([, h]) => !h.del && h.c === code).sort((a, b) => a[1].at - b[1].at);
    if (!box.isConnected) return;
    hlPaint(root, items);
    box.innerHTML = items.length ? `<h2>${ic("notebook-pen")} Notların ve vurguların (${items.length})</h2><div class="stack">${items.map(([id, h]) =>
      `<div class="card row small"><span class="grow"><mark class="hl">${esc(h.t)}</mark>${h.n ? `<div style="margin-top:4px">${ic("sticky-note")} ${esc(h.n)}</div>` : ""}</span>
        <button class="btn ghost small" data-hldel="${id}" title="Sil">${ic("trash-2")}</button></div>`).join("")}</div>`
      : `<p class="muted small">${ic("highlighter")} İpucu: Anlatımda bir yeri seçip <b>Vurgula</b> ya da <b>Not</b> diyebilirsin.</p>`;
    box.querySelectorAll("[data-hldel]").forEach((b) => (b.onclick = async () => { await hlDel(b.dataset.hldel); render(); }));
    root.querySelectorAll("mark[data-hl]").forEach((m) => (m.onclick = () => { const h = all[m.dataset.hl]; if (h?.n) toast(h.n); }));
  }

  // ---------------------------------------------------------- başlangıç
  async function boot() {
    try {
      await loadBundle();
    } catch (e) {
      $app.innerHTML = `<div class="center"><div class="card"><b>İçerik paketi bulunamadı.</b><p class="muted">python tools/build_content.py komutunu çalıştırın.</p></div></div>`;
      return;
    }
    S.settings = await Api.call("get_settings");
    applySettings();
    S.status = await Api.call("status");
    S.access = await Api.call("access");
    setGrade();
    await loadState();
    netBadge();
    Api.on("queue_sent", (k) => { toast(k === "help" ? "Bekleyen sorun ailene gönderildi" : "Bekleyen ödev fotoğrafı gönderildi"); });
    Api.on("synced", async (rep) => {
      if (rep?.content_updated) { try { await loadBundle(); toast("Yeni içerik geldi"); } catch (_) {} }
      S.status = await Api.call("status");
      S.access = await Api.call("access");
      setGrade();
      S.settings = await Api.call("get_settings");
      applySettings();
      await loadState();
      if (["today", "progress"].includes(S.route.name)) render();
    });
    ["mousemove", "keydown", "click", "wheel", "touchstart", "scroll"].forEach((e) => addEventListener(e, () => (S.lastActivity = Date.now()), { passive: true, capture: true }));
    setInterval(tick, 60_000);
    setInterval(flushSession, 15 * 60_000);
    addEventListener("beforeunload", flushSession);
    $app.className = "";
    const ac = location.hash.slice(1);
    try { history.replaceState({ r: S.route, d: 0 }, "", location.pathname + location.search); } catch (_) {}
    render();
    navigator.serviceWorker?.addEventListener("message", (e) => { if (e.data?.ac) bildirimdenAc(e.data.ac); });
    if (ac === "basla" || ac === "odev") bildirimdenAc(ac);
    setTimeout(() => denetimKendi().catch(() => {}), 12_000);
  }
  // Hatırlatma bildirimi: ekran gezmeden günün çalışması. Süren bir test ya da görev varsa bölünmez.
  async function bildirimdenAc(ac) {
    if (!S.status?.configured || !S.access?.allowed || S.task || S.test || ["quiz", "paket", "acik", "oyun"].includes(S.route.name)) return;
    if (ac === "odev") return go("homework");
    const P = aktifPaket(), D = P && await paketDurum(P);
    if (D?.sira && !D.bugun) return go("paket", { kod: P.kod, gun: D.sira.g.no });
    const st = await gunlukState(), b = st[todayStr()], plan = !(b && !b.del && b.n) && gunlukPlan(st, 0);
    if (plan) gunlukBasla({ ...plan, kart: [] }, 0);
  }

  function setGrade() {
    if (!S.access?.grade) return;
    S.grade = S.access.grade;
    if (S.index?.["ENG.sozluk"]) S.index["ENG.sozluk"].grade = S.grade;
  }

  // İçerik: kurulumla gelen paket + sunucudan inen daha yeni paket (hangisi yeniyse)
  async function loadBundle() {
    let local = null, remote = null;
    try { local = await (await fetch("data/content.bundle.json")).json(); } catch (_) {}
    try { const r = await Api.call("content_bundle"); if (r) remote = JSON.parse(r); } catch (_) {}
    const pick = !remote ? local : !local ? remote : (remote.built_at || "") > (local.built_at || "") ? remote : local;
    if (!pick) throw new Error("içerik yok");
    S.bundle = pick; window.CR_BUNDLE_AT = pick.built_at || "";
    S.index = {};
    for (const c of S.bundle.curricula) {
      for (const th of c.themes) {
        for (const o of th.outcomes) {
          S.index[o.code] = { grade: c.grade, subject: c.subject, subjectName: c.subject_name, theme: th.name, title: o.title, ek: !!th.ek };
        }
      }
    }
    S.grade = S.access?.grade || S.grade || 7;  // sınıf, ailenin profildeki kaydından gelir
    S.qmap = {};
    for (const [code, L] of Object.entries(S.bundle.lessons)) for (const q of [...L.sorular, ...(L.zor || [])]) { q.oc = code; S.qmap[q.id] = q; }
    // Soru setleri (paragraf vb.): yanlış defteri ve sonuçlar için dizine eklenir
    const SN = { turkce: "Türkçe", matematik: "Matematik", fen: "Fen Bilimleri", sosyal: "Sosyal Bilgiler", ingilizce: "İngilizce", din: "Din Kültürü", inkilap: "T.C. İnkılap Tarihi" };
    S.index["ENG.sozluk"] = { grade: S.grade, subject: "ingilizce", subjectName: "İngilizce", theme: "Sözlük", title: "Sözlükten eklediklerim" };
    for (const st of S.bundle.setler || []) {
      S.index[st.kod] = { grade: st.sinif, subject: st.ders, subjectName: SN[st.ders] || st.ders, theme: "Soru seti", title: st.baslik, set: true };
      for (const q of st.sorular) { q.oc = st.kod; S.qmap[q.id] = q; }
    }
  }

  // Kartlar, hata etiketleri ve tercihler: cihazlar arası eşitlenen öğrenci durumu
  async function loadState() {
    try {
      const [p, e] = await Promise.all([Api.call("state_get", { key: "prefs" }), Api.call("state_get", { key: "etags" })]);
      S.prefs = p || {}; S.etags = e || {};
      loadSoz();
    } catch (_) { S.prefs = S.prefs || {}; S.etags = S.etags || {}; }
  }
  const pref = (k, def) => (S.prefs?.[k] && "v" in S.prefs[k] ? S.prefs[k].v : def);
  async function setPref(k, v) { S.prefs = await Api.call("state_merge", { key: "prefs", patch: { [k]: { v, at: Date.now() } } }); }

  async function tick() {
    if (!S.status?.configured || document.hidden) return;
    const active = Date.now() - S.lastActivity < 120_000 ? 60 : 0;
    eyeTick(active > 0);
    S.access = await Api.call("heartbeat", { activeSec: active });
    if (!S.access.allowed && S.route.name !== "lock") render();
    else updateMeter();
  }

  function flushSession() {
    if (!S.status?.configured) return;
    Api.call("end_session", { startedAt: S.sessionStart }).catch(() => {});
    S.sessionStart = new Date().toISOString();
  }

  function applySettings() {
    document.documentElement.dataset.theme = S.settings.theme;
    document.documentElement.style.setProperty("--scale", S.settings.font_scale);
  }

  // Gezinme geçmişi: telefonda geri tuşu / bilgisayarda fare geri tuşu bir önceki ekrana döner
  const depth = () => history.state?.d || 0;
  function pushRoute() { try { history.pushState({ r: S.route, d: depth() + 1 }, ""); } catch (_) {} }
  function go(name, params = {}) {
    stopTestHooks(); readStop(); if (OY.timer && name !== "oyun") oyunTick(true);
    if (S.task && name !== "lesson") closeTask(false);
    S.route = { name, ...params };
    pushRoute();
    render();
    document.querySelector(".main")?.scrollTo(0, 0);
  }
  // Ekrandaki "‹ geri" düğmeleri de geçmişi kullanır; geçmiş yoksa verilen yere gider
  function goBack(name, params) { if (depth() > 0) history.back(); else go(name, params); }
  function testRunning() { return S.test && !S.test.finished && S.test.ans?.some((a) => a != null); }
  addEventListener("popstate", (e) => {
    const r = e.state?.r;
    if (!r || !S.status?.configured) return;
    if (testRunning() && !confirm("Test yarım kalacak. Çıkmak istiyor musun?")) { pushRoute(); return; }
    stopTestHooks(); readStop();
    if (S.task && r.name !== "lesson") closeTask(false);
    if (r.name !== "quiz") S.test = null;
    S.route = r;
    render();
    document.querySelector(".main")?.scrollTo(0, 0);
  });

  // ---------------------------------------------------------- çatı
  function render() {
    if (!S.status.configured) return renderSetup();
    if (!S.access.allowed) return renderLock();
    const r = S.route;
    const nav = (id, ic, label, short) => `<button class="nav ${r.name === id || (id === "subjects" && ["subject", "lesson"].includes(r.name) && !S.task) ? "active" : ""}" data-go="${id}"><span class="ic">${ic}</span><span class="lg">${label}</span><span class="sh">${short}</span></button>`;
    $app.innerHTML = `
      <div class="shell">
        <aside class="side">
          <div class="brand">Classs<span>Room</span></div>
          ${nav("today", ic("calendar"), "Bugün", "Bugün")}
          ${nav("subjects", ic("book-open"), "Dersler", "Dersler")}
          ${nav("homework", ic("notebook-pen"), "Ödevler", "Ödev")}
          ${nav("reading", ic("book-open-text"), "Okuma", "Okuma")}
          ${nav("review", ic("rotate-ccw"), "Yanlış Defteri", "Defter")}
          ${nav("deneme", ic("clipboard-pen-line"), "Deneme", "Deneme")}
          ${nav("progress", ic("trending-up"), "Gelişimim", "Gelişim")}
          ${nav("settings", ic("settings"), "Ayarlar", "Ayar")}
          <div class="side-foot" id="meter"></div>
        </aside>
        <main class="main"><div class="wrap" id="view"></div></main>
      </div>`;
    $app.querySelectorAll("[data-go]").forEach((b) => (b.onclick = () => go(b.dataset.go)));
    updateMeter();
    const view = document.getElementById("view");
    ({ today: viewToday, subjects: viewSubjects, subject: viewSubject, lesson: viewLesson, settings: viewSettings,
       review: viewReview, deneme: viewDeneme, quiz: viewQuiz, homework: viewHomework, reading: viewReading,
       cards: viewCardReview, progress: viewProgress, exam: viewExam, words: viewWords, sozluk: viewSozluk, oyun: viewOyun, acik: viewAcik, paket: viewPaket, optik: viewOptik }[r.name] || viewToday)(view);
    focusPill();
    reportActivity();
  }

  function updateMeter() {
    const el = document.getElementById("meter");
    if (!el || !S.access) return;
    const lim = S.access.limit_min ?? S.access.controls.daily_limit_min;
    const used = Math.floor(S.access.used_sec / 60);
    el.innerHTML = lim > 0
      ? `Bugün ${used} / ${lim} dk<div class="meter"><i style="width:${Math.min(100, (used / lim) * 100)}%"></i></div>`
      : `Bugün ${used} dk`;
  }

  // ---------------------------------------------------------- kurulum
  function renderSetup() {
    $app.className = "";
    $app.innerHTML = `
      <div class="center"><div class="card" style="width:min(520px,100%)">
        <h1>Kurulum</h1>
        <p class="sub">Bu ekranı ebeveyn bir kez doldurur. Parola ${Api.web ? "cihazda" : "bilgisayarda"} saklanmaz.</p>
        <form id="f">
          ${Api.web ? "" : `<div class="field"><label>Sunucu adresi</label><input name="url" placeholder="https://xxxx.supabase.co" required></div>
          <div class="field"><label>Anon anahtar</label><input name="anon" required></div>`}
          <div class="field"><label>Öğrenci e-postası</label><input name="email" type="email" required></div>
          <div class="field"><label>Öğrenci parolası</label><input name="pw" type="password" required></div>
          <p class="err" id="e"></p>
          <button class="btn primary" id="b">Bağlan</button>
        </form>
      </div></div>`;
    document.getElementById("f").onsubmit = async (ev) => {
      ev.preventDefault();
      const f = new FormData(ev.target), b = document.getElementById("b");
      b.disabled = true; b.textContent = "Bağlanıyor…";
      try {
        await Api.call("setup", { url: f.get("url"), anonKey: f.get("anon"), email: f.get("email"), password: f.get("pw") });
        S.status = await Api.call("status");
        S.access = await Api.call("access");
        go("today");
      } catch (e) {
        document.getElementById("e").textContent = String(e);
        b.disabled = false; b.textContent = "Bağlan";
      }
    };
  }

  function renderLock() {
    $app.innerHTML = `
      <div class="center"><div class="lock">
        <div class="big">${ic("moon")}</div>
        <h1>Şimdilik bu kadar</h1>
        <p class="sub">${esc(S.access.reason)}</p>
        <button class="btn" id="r">Tekrar kontrol et</button>
      </div></div>`;
    document.getElementById("r").onclick = async (e) => {
      if ((S.syncCoolUntil || 0) > Date.now()) { toast(`Biraz bekle (${Math.ceil((S.syncCoolUntil - Date.now()) / 1000)} sn)`); return; }
      S.syncCoolUntil = Date.now() + 30_000;
      e.target.disabled = true;
      try { await Api.call("sync_now"); } catch (_) {}
      S.access = await Api.call("access");
      render();
    };
  }

  // ---------------------------------------------------------- bugün
  async function viewToday(v) {
    const d = new Date();
    const dayName = d.toLocaleDateString("tr-TR", { weekday: "long", day: "numeric", month: "long" });
    v.innerHTML = `<h1>Bugün</h1><p class="sub">${esc(dayName)}</p><div id="yeni"></div><div id="notes"></div><div id="ikihafta"></div><div id="odev"></div><div id="paket"></div><div id="gunluk"></div><div id="paragraf"></div><div id="tasks"></div><div id="pushban"></div><div id="takvim"></div>
      ${S.access.vacation ? `<div class="card row vac">${ic("palmtree")}<span class="grow"><b>Tatil modu</b><br><span class="muted small">Bugün en fazla ${S.access.limit_min} dk. Hafif tempo: okuma, kart tekrarı ve yanlış defteri yeter.</span></span></div>` : ""}
      <div id="fquiz"></div><div id="goal"></div><div id="examsoon"></div><div id="bursb"></div><div id="moti"></div><div id="srsdue"></div><div id="cardsdue"></div><div id="oyuncard"></div>
      <div class="card row focuscard"><span class="grow"><b>${ic("timer")} Odak modu</b><br><span class="muted small">${S.access.controls.focus_min || 25} dk çalış, ${S.access.controls.break_min || 5} dk mola. Telefonu/oyunu kenara koy!</span></span>
        <button class="btn primary" id="fstart">Başlat</button></div>
      <div id="help"></div>`;
    document.getElementById("tasks").innerHTML = `<div class="stack" id="list"></div>`;
    renderPaketCard(document.getElementById("paket")).then((aktif) => renderGunluk(document.getElementById("gunluk"), aktif));
    renderParagraf(document.getElementById("paragraf"));
    renderHelp(document.getElementById("help"));
    document.getElementById("fstart").onclick = () => focusStart();
    renderMotivation(document.getElementById("moti"));
    renderHomeworkToday(document.getElementById("odev"));
    renderOyunCard(document.getElementById("oyuncard"));
    checkRozet();
    renderPushBanner(document.getElementById("pushban"));
    renderYeni(document.getElementById("yeni")); renderTakvim(document.getElementById("takvim"));
    renderNotes(document.getElementById("notes")); renderDeneme(document.getElementById("ikihafta"));
    renderFamilyQuiz(document.getElementById("fquiz"));
    renderGoal(document.getElementById("goal"));
    renderCardsDue(document.getElementById("cardsdue"));
    renderSrsDue(document.getElementById("srsdue"));
    renderExamSoon(document.getElementById("examsoon")); renderBurs(document.getElementById("bursb"), true);
    const list = document.getElementById("list");
    const tasks = await Api.call("tasks", { from: todayStr(), to: todayStr() });
    if (!list.isConnected) return; // bu arada ekran yeniden çizildi
    if (!tasks.length) return;
    const done = tasks.filter((t) => t.progress?.status === "bitti").length;
    list.insertAdjacentHTML("beforebegin", `<h2>${ic("list-checks")} Bugünün görevi <span class="muted small">${done} / ${tasks.length} tamam</span></h2>`);
    // Sıradaki tek görev önde; kalanlar istenirse açılır
    const siradaki = tasks.find((t) => t.progress?.status !== "bitti") || tasks[0], sirali = [siradaki, ...tasks.filter((t) => t !== siradaki)];
    const kart = sirali.map((t) => {
      const meta = S.index[t.outcome_code] || {};
      const isDone = t.progress?.status === "bitti";
      const title = meta.title || (t.kind === "deneme" ? `${t.question_count || ""} soruluk ${t.subject === "karma" ? "karma " : ""}deneme`.trim() : subjName(t.subject));
      return `<div class="card task ${isDone ? "done" : ""}" data-t="${esc(t.id)}">
          <div class="when">${t.duration_min}<br><span class="small">dk</span></div>
          <div class="grow">
            <div class="row"><span class="badge ${t.kind}">${KIND[t.kind]}</span><span class="muted small">${esc(meta.subjectName || (t.subject === "karma" ? "Tüm dersler" : subjName(t.subject)))}${t.outcome_code ? " · " + esc(t.outcome_code) : ""}</span></div>
            <div class="title">${esc(title)}</div>
            ${t.note ? `<div class="muted small">${ic("sticky-note")} ${esc(t.note)}</div>` : ""}
          </div>
          ${isDone ? `<span class="badge bitti">${ic("check")} Bitti</span>` : `<span class="muted">›</span>`}
        </div>`;
    });
    list.innerHTML = kart[0] + (kart.length > 1 ? `<details class="kalan"><summary class="muted small">${kart.length - 1} görev daha</summary><div class="stack" style="margin-top:10px">${kart.slice(1).join("")}</div></details>` : "");
    list.querySelectorAll("[data-t]").forEach((el) => {
      el.onclick = () => {
        const t = tasks.find((x) => x.id === el.dataset.t);
        if (t.kind === "deneme" && !t.outcome_code) return openDenemeTask(t);
        if (!t.outcome_code || !S.bundle.lessons[t.outcome_code]) return alert("Bu görevin içeriği henüz hazır değil.");
        openTask(t);
      };
    });
  }


  // ---------------------------------------------------------- ebeveyn notları
  // ---------------------------------------------------------- kâğıt test: ailenin yazdırdığı testin şıkları buradan girilir
  // Not gövdesindeki "#KT:MAT:7.4.2=3,z1;7.4.3=2" → sorular (düz: konu testi, z: zor, g: görselli)
  function ktCoz(n) {
    const m = (n?.body || "").match(/\n#KT:([^:\s]+):(\S+)$/); if (!m) return null;
    const qs = m[2].split(";").flatMap((p) => { const [k, l] = p.split("="); return (l || "").split(",").map((x) => { const y = x.match(/^([gz]?)(\d+)$/); return y && S.qmap[`${m[1]}.${k}-${y[1] ? y[1].toUpperCase() + "-" : ""}S${y[2].padStart(2, "0")}`]; }); });
    return qs.length && qs.every(Boolean) ? { ad: S.index[qs[0].oc]?.subjectName || "Test", qs } : null;
  }
  async function viewOptik(v) {
    const n = (await Api.call("notes_list")).find((x) => x.id === S.route.id), T = ktCoz(n);
    if (!T) { toast("Bu test bulunamadı."); return go("deneme"); }
    const eski = ((await Api.call("state_get", { key: "kagit" }).catch(() => null)) || {})[n.id];
    const ans = (S.optik ||= {})[n.id] ||= T.qs.map(() => null);
    v.innerHTML = `<button class="btn ghost back" data-back>‹ Deneme</button><h1>${ic("clipboard-pen-line")} Kâğıt test</h1>
      <p class="sub">${esc(T.ad)} · ${T.qs.length} soru. Kâğıtta işaretlediğin şıklara dokun; boş bıraktığını boş geç.</p>
      ${eski?.n ? `<div class="card small">${ic("check-check")} Bu testi girdin: <b>${eski.ok} / ${eski.n}</b> doğru.</div>`
        : `<div class="card optik">${T.qs.map((_, i) => `<div class="oprow" data-i="${i}"><b>${i + 1}</b>${["A", "B", "C", "D"].map((h) => `<button class="opb ${ans[i] === h ? "on" : ""}" data-h="${h}" aria-label="${i + 1}. soru ${h}" aria-pressed="${ans[i] === h}">${h}</button>`).join("")}</div>`).join("")}</div>
      <button class="btn primary gbtn" id="opb" style="margin-top:14px"></button>`}`;
    v.querySelector("[data-back]").onclick = () => goBack("deneme");
    const b = v.querySelector("#opb"); if (!b) return;
    const say = () => (b.textContent = `Bitir ve sonucu gör (${ans.filter(Boolean).length} / ${T.qs.length} işaretli)`); say();
    v.querySelectorAll(".opb").forEach((x) => (x.onclick = () => {
      const i = +x.parentNode.dataset.i; ans[i] = ans[i] === x.dataset.h ? null : x.dataset.h;
      x.parentNode.querySelectorAll(".opb").forEach((y) => { const on = y.dataset.h === ans[i]; y.classList.toggle("on", on); y.setAttribute("aria-pressed", on); }); say();
    }));
    b.onclick = () => {
      const bos = ans.filter((x) => !x).length;
      if (!confirm(bos ? `${bos} soru boş. Sonuç görülünce değiştiremezsin. Bitirilsin mi?` : "Sonuç görülünce değiştiremezsin. Bitirilsin mi?")) return;
      S.quiz = { kod: "KAGIT-" + n.id, custom: true, exam: true, kagit: true, keepOrder: true, title: "Kâğıt test", sub: `${T.ad} · ${T.qs.length} soru`, sorular: T.qs, back: "deneme", backLabel: "Deneme",
        onFinish: (res) => { delete S.optik[n.id]; Api.call("state_merge", { key: "kagit", patch: { [n.id]: { ok: res.filter((r) => r.ok).length, n: res.length, at: Date.now() } } }).catch(() => {}); if (!n.seen_at) Api.call("note_seen", { id: n.id }).catch(() => {}); } };
      S.test = newTest(S.quiz); S.test.ans = ans.slice(); S.test.finished = true; go("quiz");
    };
  }
  async function renderKagit(el) {
    const L = (await Api.call("notes_list").catch(() => [])).map((n) => [n, ktCoz(n)]).filter((x) => x[1]).slice(0, 5); if (!L.length || !el?.isConnected) return;
    const st = (await Api.call("state_get", { key: "kagit" }).catch(() => null)) || {}; if (!el.isConnected) return;
    el.innerHTML = `<h2>${ic("clipboard-pen-line")} Kâğıt testler</h2><div class="stack">${L.map(([n, t]) => `<div class="card row"><span class="grow"><b>${esc(t.ad)}</b><br><span class="muted small">${esc(new Date(n.created_at).toLocaleDateString("tr-TR", { day: "numeric", month: "long" }))} · ${t.qs.length} soru</span></span>${st[n.id]?.n ? `<span class="badge bitti">${st[n.id].ok} / ${st[n.id].n}</span>` : `<button class="btn small" data-kt="${esc(n.id)}">Şıklarımı gir</button>`}</div>`).join("")}</div>`;
    el.querySelectorAll("[data-kt]").forEach((b) => (b.onclick = () => go("optik", { id: b.dataset.kt })));
  }
  // ---------------------------------------------------------- iki haftalık deneme: ebeveyn notla başlatır ("…\n#DN:2026-12-24"), 14 günde 10 gün hedefi
  // Bir gün sayılır: 10 dakika çalışma ya da "Bugünün 10 dakikası" ya da o günkü yazılı çalışması
  const dnBul = (list) => { for (const n of list) { const m = (n.body || "").match(/\n#DN:(\d{4}-\d{2}-\d{2})$/); if (m) return { n, bas: m[1], odul: (n.body.match(/\nÖdül: (.+)/) || [])[1] || "" }; } return null; };
  async function renderDeneme(el) {
    if (!el) return;
    const D = dnBul(await Promise.resolve(Api.call("notes_list")).catch(() => [])); if (!D) return;
    const t = todayStr(), no = 1 - daysTo(D.bas);
    if (no > 17) return;
    if (!D.n.seen_at) Promise.resolve(Api.call("note_seen", { id: D.n.id })).catch(() => {});
    const bas = `<b>${ic("flag")} İki haftalık deneme</b>`, od = D.odul ? `<div class="small" style="margin-top:8px">${ic("gift")} Ödül: <b>${esc(D.odul)}</b></div>` : "";
    if (no < 1) { el.innerHTML = `<div class="card">${bas}<div class="small" style="margin-top:4px">${daysTo(D.bas) === 1 ? "Yarın" : `${daysTo(D.bas)} gün sonra`} başlıyor. Günde 10 dakika, 14 günde 10 gün.</div>${od}</div>`; return; }
    const [ds, gl, pk] = await Promise.all([Promise.resolve(Api.call("daily_stats", { days: Math.min(no, 17) })).catch(() => []), gunlukState(), Promise.all((S.bundle.paketler || []).filter((p) => p.sinif === S.grade).map(paketDurum)).catch(() => [])]);
    if (!el.isConnected) return;
    const sn = Object.fromEntries(ds.map((d) => [d.day, d.used_sec])), pg = new Set(pk.flatMap((x) => x.gun.filter((g) => g.son).map((g) => new Date(g.son).toLocaleDateString("sv"))));
    const tamam = (d) => (sn[d] || 0) >= 600 || !!(gl[d]?.n && !gl[d].del) || pg.has(d);
    const gun = Array.from({ length: 14 }, (_, i) => { const d = addDays(D.bas, i); return { d, ok: d <= t && tamam(d), gecti: d < t, bugun: d === t }; }), say = gun.filter((g) => g.ok).length, dk = Math.floor((sn[t] || 0) / 60), bug = tamam(t);
    const izgara = `<div class="dngun" role="img" aria-label="14 günün ${say} günü tamam">${gun.map((g) => `<i class="${g.ok ? "ok" : g.gecti ? "bos" : ""} ${g.bugun ? "bugun" : ""}">${g.ok ? ic("check") : +g.d.slice(8)}</i>`).join("")}</div>`;
    if (no > 14) { el.innerHTML = `<div class="card">${bas}<div style="margin-top:4px">Bitti: 14 günün <b>${say}</b> gününde çalıştın.${say >= 10 ? " Hedefi tutturdun!" : ""}</div>${izgara}${od}</div>`; return; }
    el.innerHTML = `<div class="card"><div class="row"><span class="grow">${bas}</span><span class="muted small">${no}. gün</span></div>
      <div class="small" style="margin-top:4px">${bug ? "Bugün tamam." : dk ? `Bugün ${dk} / 10 dakika.` : "Bugün 10 dakika yeter."} <b>${say} / 10 gün</b>${say >= 10 ? ", hedef tamam!" : ""}</div>${izgara}${od}</div>`;
  }

  async function renderNotes(el) {
    let list = [];
    try { list = await Api.call("notes_list"); } catch (_) { return; }
    if (!el.isConnected) return;
    const recent = list.filter((n) => !/\n#DN:/.test(n.body || "")).filter((n) => !n.seen_at || Date.now() - Date.parse(n.created_at) < 2 * 864e5).slice(0, 3);
    if (!recent.length) { el.innerHTML = ""; return; }
    el.innerHTML = recent.map((n) => `<div class="card note ${n.seen_at ? "seen" : ""}">
        <div class="row"><b class="grow">${ic("message-circle-heart")} Ailenden not</b><span class="muted small">${esc(new Date(n.created_at).toLocaleString("tr-TR", { weekday: "short", hour: "2-digit", minute: "2-digit" }))}</span></div>
        <div class="nbody">${esc(n.body.split("\n#KT:")[0])}</div>
        ${ktCoz(n) ? `<button class="btn small" data-kt="${esc(n.id)}" style="margin:0 8px 0 0">${ic("clipboard-pen-line")} Şıklarımı gir</button>` : ""}
        ${n.seen_at ? `<div class="muted small">${ic("check-check")} Gördün</div>` : `<button class="btn small primary" data-seen="${esc(n.id)}">${ic("check")} Gördüm</button>`}
      </div>`).join("");
    el.querySelectorAll("[data-kt]").forEach((b) => (b.onclick = () => go("optik", { id: b.dataset.kt })));
    el.querySelectorAll("[data-seen]").forEach((b) => (b.onclick = async () => { await Api.call("note_seen", { id: b.dataset.seen }); beep(true); renderNotes(el); }));
  }

  // ---------------------------------------------------------- Faz H-45: LGS puan tahmini + hedef lise
  // student_state "lgs": { hedef: {okul, puan, at}, "<ts>": {p, k: "app"|"kagit", n: {ders: net}, at} }
  const LGS_W = (n) => (n === 20 ? 4 : 1);
  function lgsEstimate(by) {  // by: { ders: {d, y, b} }  → { p, nets } ya da null
    let W = 0, nets = {};
    for (const [s, n] of lgsList()) {
      const x = by[s]; if (!x) return null;
      const tot = x.d + x.y + x.b; if (!tot) return null;
      const net = Math.max(0, ((x.d - x.y / 3) / tot) * n);
      nets[s] = +net.toFixed(2); W += net * LGS_W(n);
    }
    return { p: Math.round(100 + (400 * W) / 270), nets };
  }
  async function lgsSave(est, kind) {
    if (!est) return;
    await Api.call("state_merge", { key: "lgs", patch: { [String(Date.now())]: { p: est.p, k: kind, n: est.nets, at: Date.now() } } }).catch(() => {});
  }
  async function renderLgs(el) {
    const st = (await Api.call("state_get", { key: "lgs" }).catch(() => null)) || {};
    if (!el.isConnected) return;
    const list = Object.entries(st).filter(([k, v]) => /^\d+$/.test(k) && v && !v.del && v.p).map(([, v]) => v).sort((a, b) => b.at - a.at);
    const h = st.hedef && !st.hedef.del ? st.hedef : null;
    const avg = list.length ? Math.round(list.slice(0, 3).reduce((a, x) => a + x.p, 0) / Math.min(3, list.length)) : null;
    const gap = h && avg !== null ? h.puan - avg : null;
    el.innerHTML = `<h2>${ic("graduation-cap")} LGS puan tahmini</h2>
      <div class="card">
        ${list.length ? `<div class="row"><span class="grow">Son 3 denemenin ortalaması</span><b class="big">${avg}</b></div>
          <div class="muted small">Son deneme: ${list[0].p} ${list[0].k === "kagit" ? "(kâğıt deneme)" : ""} · ${list.length} kayıt</div>
          <div class="sparkp">${list.slice(0, 10).reverse().map((x) => `<i style="height:${Math.max(4, ((x.p - 100) / 400) * 100)}%" title="${x.p}"></i>`).join("")}</div>`
          : `<p class="muted small">Karma deneme çözünce ya da okuldaki/kurstaki kâğıt denemenin sonucunu girince tahmini puanın burada görünür.</p>`}
        ${h ? `<div class="row" style="margin-top:8px"><span class="grow">${ic("target")} Hedef: <b>${esc(h.okul)}</b> (${h.puan})</span><button class="btn ghost small" id="lgsh">Değiştir</button></div>
          ${gap !== null ? `<div class="small" style="margin-top:4px">${gap <= 0 ? `Hedefin üzerindesin, +${-gap} puan. Bu düzeyi koru.` : `Hedefe <b>${gap} puan</b> kaldı. Bu yaklaşık <b>${Math.ceil(gap / (1600 / 270))} net</b> demek (Türkçe, Mat veya Fen'de).`}</div>` : ""}`
          : `<button class="btn ghost small" id="lgsh" style="margin-top:8px">${ic("target")} Hedef lise ekle</button>`}
        <div class="row" style="margin-top:10px"><button class="btn" id="lgsk">${ic("pencil")} Kâğıt deneme sonucu gir</button></div>
        <p class="muted small" style="margin:8px 0 0">Tahminidir: Gerçek LGS puanı o yılın soru ortalamalarına göre hesaplanır. Türkçe, Matematik ve Fen 4 kat ağırlıklıdır.</p>
      </div>`;
    el.querySelector("#lgsh").onclick = () => {
      const o = overlay(`<h2 style="margin-top:0">${ic("target")} Hedef lise</h2>
        <label class="fld">Lise adı<input id="ho" maxlength="80" value="${esc(h?.okul || "")}" placeholder="Örn. Kabataş Erkek Lisesi"></label>
        <label class="fld">Geçen yılki taban puanı<input id="hp" type="number" min="100" max="500" step="0.01" value="${h?.puan || ""}"></label>
        <p class="muted small">Taban puanı MEB'in yayımladığı listeden ya da okulun sitesinden bakabilirsin.</p>
        <div class="row" style="justify-content:flex-end;margin-top:10px"><button class="btn ghost" id="hx">Vazgeç</button><button class="btn primary" id="hs">Kaydet</button></div>`);
      o.querySelector("#hx").onclick = () => o.remove();
      o.querySelector("#hs").onclick = async () => {
        const okul = o.querySelector("#ho").value.trim().slice(0, 80), puan = Math.round(+o.querySelector("#hp").value || 0);
        if (!okul || puan < 100 || puan > 500) return toast("Lise adı ve 100–500 arası taban puanı gir.");
        await Api.call("state_merge", { key: "lgs", patch: { hedef: { okul, puan, at: Date.now() } } }); o.remove(); renderLgs(el);
      };
    };
    el.querySelector("#lgsk").onclick = () => {
      const name = (s) => S.bundle.curricula.find((c) => c.subject === s)?.subject_name || s;
      const o = overlay(`<h2 style="margin-top:0">${ic("pencil")} Kâğıt deneme sonucu</h2>
        <table class="nets"><thead><tr><th>Ders</th><th>Soru</th><th>D</th><th>Y</th></tr></thead><tbody>
        ${lgsList().map(([s, n]) => `<tr><td>${esc(s === "sosyal" ? "İnkılap / Sosyal" : name(s))}</td><td>${n}</td><td><input type="number" min="0" max="${n}" data-d="${s}" class="ni"></td><td><input type="number" min="0" max="${n}" data-y="${s}" class="ni"></td></tr>`).join("")}
        </tbody></table><div id="kout" class="small" style="margin-top:8px"></div>
        <div class="row" style="justify-content:flex-end;margin-top:10px"><button class="btn ghost" id="kx">Vazgeç</button><button class="btn primary" id="ks">Kaydet</button></div>`);
      const read = () => { const by = {}; for (const [s, n] of lgsList()) { const d = Math.min(n, +o.querySelector(`[data-d="${s}"]`).value || 0), y = Math.min(n - d, +o.querySelector(`[data-y="${s}"]`).value || 0); by[s] = { d, y, b: n - d - y }; } return by; };
      const upd = () => { const e = lgsEstimate(read()); o.querySelector("#kout").innerHTML = e ? `Toplam net <b>${Object.values(e.nets).reduce((a, x) => a + x, 0).toFixed(2).replace(".", ",")}</b> · tahmini puan <b>${e.p}</b>` : ""; };
      o.querySelectorAll(".ni").forEach((i) => i.addEventListener("input", upd)); upd();
      o.querySelector("#kx").onclick = () => o.remove();
      o.querySelector("#ks").onclick = async () => {
        const by = read(), e = lgsEstimate(by);
        const tot = Object.values(e.nets).reduce((a, x) => a + x, 0);
        if (!tot) return toast("Önce doğru ve yanlış sayılarını gir.");
        const nets = Object.fromEntries(Object.entries(by).map(([k, x]) => [k, { ...x, net: +(x.d - x.y / 3).toFixed(2) }]));
        await Api.call("record_deneme", { taskId: null, totalQ: 90, net: +tot.toFixed(2), nets }).catch(() => {});
        await lgsSave(e, "kagit"); o.remove(); toast(`Kaydedildi · tahmini ${e.p} puan`); renderLgs(el);
      };
    };
  }

  // ---------------------------------------------------------- Faz H-47: süre yönetimi · H-46: konu bazlı net
  function timeCard(T, res) {
    const sec = res.map((r) => r.sec || 0), avg = Math.round(sec.reduce((a, b) => a + b, 0) / sec.length);
    const tgt = T.qTarget || 90, slow = res.filter((r) => (r.sec || 0) > tgt * 1.5);
    const slowWrong = slow.filter((r) => !r.ok).length;
    const fl = [...(T.flagEver || [])].map((k) => res[k]).filter(Boolean), flOk = fl.filter((r) => r.ok).length;
    const tips = [];
    if (slow.length) tips.push(`${slow.length} soruda ${fmtSec(Math.round(tgt * 1.5))}'dan fazla kaldın${slowWrong ? `; bunların ${slowWrong} tanesi yine yanlış çıktı` : ""}. Takıldığında işaretleyip geçmek sana süre kazandırır.`);
    if (fl.length) tips.push(`İşaretleyip döndüğün ${fl.length} sorudan ${flOk} tanesini doğru yaptın.`);
    if (!fl.length && slow.length) tips.push(`Hiç "Sonra dön" kullanmadın. Bir dahaki sefere 1,5 dakikayı geçen soruyu işaretle, sona bırak.`);
    if (!tips.length) tips.push("Süreni dengeli kullandın. Böyle devam!");
    return `<div class="card"><h3 style="margin-top:0">${ic("timer")} Süre yönetimi</h3>
      <p class="small">Soru başına ortalama <b>${fmtSec(avg)}</b> (hedef ≈ ${fmtSec(tgt)}).</p>
      <div class="tbars">${res.map((r, i) => `<i title="Soru ${i + 1}: ${fmtSec(r.sec || 0)}" class="${(r.sec || 0) > tgt * 1.5 ? "slow" : ""} ${r.ok ? "ok" : "bad"}" style="height:${Math.min(100, ((r.sec || 0) / (tgt * 2)) * 100)}%"></i>`).join("")}</div>
      ${tips.map((x) => `<p class="small" style="margin:6px 0 0">• ${x}</p>`).join("")}</div>`;
  }
  async function denemeKonuLog(byOc) {
    try {
      const st = (await Api.call("state_get", { key: "denemekonu" })) || {};
      const keys = Object.keys(st).sort();
      const patch = { [String(Date.now())]: { o: byOc, at: Date.now() } };
      for (const k of keys.slice(0, Math.max(0, keys.length - 19))) patch[k] = { del: true, at: Date.now() };
      await Api.call("state_merge", { key: "denemekonu", patch });
    } catch (_) {}
  }
  async function konuNetLoss() {
    const st = (await Api.call("state_get", { key: "denemekonu" }).catch(() => null)) || {};
    const loss = {};
    for (const e of Object.values(st)) {
      if (!e || e.del || !e.o) continue;
      for (const [oc, [d, y, b]] of Object.entries(e.o)) { const x = (loss[oc] ||= { d: 0, y: 0, b: 0 }); x.d += d; x.y += y; x.b += b; }
    }
    return Object.entries(loss).map(([oc, x]) => ({ oc, ...x, kayip: +(x.y * (4 / 3) + x.b).toFixed(2), n: x.d + x.y + x.b })).filter((x) => x.kayip > 0).sort((a, b) => b.kayip - a.kayip);
  }
  async function renderKonuNet(el) {
    const L = await konuNetLoss();
    if (!el.isConnected) return;
    if (!L.length) { el.innerHTML = ""; return; }
    const top = L.slice(0, 8);
    el.innerHTML = `<h2>${ic("target")} Denemelerde net kaybettiğin konular</h2>
      <p class="sub">Son denemelerinde yanlış ve boşların hangi konulardan geldiği. Her yanlış 1⅓, her boş 1 net kaybettirir.</p>
      <div class="card">${top.map((x) => `<div class="row" style="padding:4px 0"><span class="grow small">${esc(S.index[x.oc]?.title || S.bundle.lessons[x.oc]?.baslik || x.oc)}<br><span class="muted">${esc(S.index[x.oc]?.subjectName || "")} · ${x.y} yanlış, ${x.b} boş / ${x.n} soru</span></span><b>−${String(x.kayip).replace(".", ",")}</b></div>`).join("")}
      <button class="btn primary" id="kn3" style="margin-top:10px">${ic("history")} En zayıf 3 konuyu bugünkü tekrara ekle</button></div>`;
    el.querySelector("#kn3").onclick = async () => {
      const codes = top.map((x) => x.oc).filter((c) => S.bundle.lessons[c]).slice(0, 3);
      if (!codes.length) return toast("Bu konuların ders içeriği henüz yok.");
      await Api.call("state_merge", { key: "tekrar", patch: Object.fromEntries(codes.map((c) => [c, { s: 1, d: todayStr(), at: Date.now() }])) });
      toast(`${codes.length} konu Bugün › Konu tekrarı'na eklendi.`); beep(true);
    };
  }
  function buildSureAntrenmani() {
    const grade = S.grade, per = lgsList().map(([s]) => shuffle(Object.values(S.bundle.lessons).filter((L) => S.index[L.kod]?.grade === grade && !S.index[L.kod].ek && S.index[L.kod].subject === s).flatMap((L) => L.sorular.map((q) => ({ ...q, oc: L.kod })))));
    const qs = []; let i = 0;
    while (qs.length < 15 && per.some((a) => a.length)) { const a = per[i++ % per.length]; if (a.length) qs.push(a.pop()); }
    return { kod: "SURE-" + Date.now(), custom: true, exam: true, keepOrder: true, limitSec: 20 * 60, qTarget: 80, title: "Süre antrenmanı",
             sub: "15 soru · 20 dk · soru başı hedef 80 sn. 1,5 dakikayı geçen soruyu \"Sonra dön\" ile işaretle, sona bırak.", sorular: qs, back: "deneme", backLabel: "Deneme",
             rebuild: () => buildSureAntrenmani() };
  }

  // ---------------------------------------------------------- Faz H-48: unutma eğrisine göre konu tekrarı (1-7-30 gün)
  // student_state "tekrar": { KOD: { s: aşama 1..3 (4 = kalıcı), d: "YYYY-AA-GG" | null, at, son: % } }
  const SRS_GUN = [1, 7, 30];
  async function srsState() { try { return (await Api.call("state_get", { key: "tekrar" })) || {}; } catch (_) { return {}; } }
  async function srsAfterTest(L, pct) {
    const code = L.srs || L.kod;
    if (!S.bundle.lessons[code]) return;
    const st = await srsState(), e = st[code];
    let v = null;
    if (L.srs) {
      const s = e?.s || 1;
      if (pct >= 80) v = s >= 3 ? { s: 4, d: null } : { s: s + 1, d: addDays(todayStr(), SRS_GUN[s]) };
      else if (pct < 60) v = { s: 1, d: addDays(todayStr(), 1) };
      else v = { s, d: addDays(todayStr(), 3) };
    } else if (!e && pct >= 60) v = { s: 1, d: addDays(todayStr(), 1) };
    if (v) await Api.call("state_merge", { key: "tekrar", patch: { [code]: { ...v, son: pct, at: Date.now() } } }).catch(() => {});
  }
  function srsQuiz(code, stage) {
    const L = S.bundle.lessons[code];
    const pool = shuffle(L.sorular.slice());
    const pick = [...pool.filter((q) => q.zorluk === 2).slice(0, 3), ...pool.filter((q) => q.zorluk !== 2).slice(0, 2)].slice(0, 5);
    return { kod: "SRS-" + code, srs: code, custom: true, exam: false, title: `Tekrar · ${L.baslik}`, sub: `${["", "1.", "7.", "30."][stage] || ""} gün tekrarı · 5 soru · %80 ve üstü bir sonraki aşamaya geçirir`,
             sorular: pick.map((q) => ({ ...q, oc: code })), back: "today", backLabel: "Bugün" };
  }
  async function renderSrsDue(el) {
    const st = await srsState(), t = todayStr();
    const due = Object.entries(st).filter(([k, v]) => v.d && v.d <= t && S.bundle.lessons[k]).sort((a, b) => (a[1].d < b[1].d ? -1 : 1));
    if (!el.isConnected) return;
    if (!due.length) { el.innerHTML = ""; return; }
    el.innerHTML = `<div class="card"><b>${ic("history")} Konu tekrarı</b> <span class="muted small">unutmamak için kısa test (5 soru)</span>
      ${due.slice(0, 3).map(([k, v]) => `<div class="row" style="margin-top:8px"><span class="grow">${esc(S.bundle.lessons[k].baslik)}<br><span class="muted small">${["", "1. gün", "7. gün", "30. gün"][v.s] || ""} tekrarı${v.d < t ? " · gecikti" : ""}</span></span><button class="btn small primary" data-srs="${esc(k)}">Başla</button></div>`).join("")}
      ${due.length > 3 ? `<div class="muted small" style="margin-top:6px">+${due.length - 3} konu daha bekliyor</div>` : ""}</div>`;
    el.querySelectorAll("[data-srs]").forEach((b) => (b.onclick = () => { S.quiz = srsQuiz(b.dataset.srs, st[b.dataset.srs].s); S.test = null; go("quiz"); }));
  }

  // ---------------------------------------------------------- Bugünün 10 dakikası
  // Okulda bu hafta işlenen iki konudan 3 hatırlatma + 6 soru. student_state "gunluk": { "YYYY-AA-GG": { n, ok, t: tur, q: [soru], k: [kod], at } }
  async function gunlukState() { try { return (await Api.call("state_get", { key: "gunluk" })) || {}; } catch (_) { return {}; } }
  const gunIdx = (d) => Math.round(Date.parse(d + "T12:00:00Z") / 864e5);
  // Dersin bugün için konusu: planda bugüne kadar başlayan son haftanın konusu (iki konu varsa gün aşırı)
  function gunlukKonu(subj, d) {
    const rows = (S.bundle.haftalik?.[S.grade]?.[subj] || []).filter((r) => r[0] <= d && r[1].some((k) => S.bundle.lessons[k]));
    const ks = rows.length ? rows[rows.length - 1][1].filter((k) => S.bundle.lessons[k]) : [];
    return ks.length ? ks[Math.floor(gunIdx(d) / 2) % ks.length] : null;
  }
  function gunlukPlan(st, tur = 0) {
    const d = todayStr(), subs = ["matematik", "fen", "turkce", "sosyal", "inkilap", "ingilizce", "din"].map((s) => [s, gunlukKonu(s, d)]).filter((x) => x[1]);
    if (!subs.length) return null;
    // sayısal ve sözel eşleşir; her gün bir çift ilerler, üç günde bütün dersler dolaşılır
    const say = subs.filter(([s]) => s === "matematik" || s === "fen"), soz = subs.filter(([s]) => s !== "matematik" && s !== "fen");
    const g = gunIdx(d) + tur, kodlar = [say.length && say[g % say.length][1], soz.length && soz[g % soz.length][1]].filter(Boolean);
    const eski = new Set(Object.entries(st).filter(([k, v]) => v && !v.del && gunIdx(k) > gunIdx(d) - 21).flatMap(([, v]) => v.q || []));
    const sorular = kodlar.flatMap((k) => {
      const hepsi = S.bundle.lessons[k].sorular, yeni = hepsi.filter((q) => !eski.has(q.id)), havuz = yeni.length >= 3 ? yeni : hepsi;
      const al = (z, n) => shuffle(havuz.filter((q) => q.zorluk === z)).slice(0, n);
      const sec = [...al(1, 1), ...al(2, 2)];
      for (const q of shuffle(havuz)) { if (sec.length >= 3) break; if (!sec.includes(q)) sec.push(q); }
      return sec.map((q) => ({ ...q, oc: k }));
    }).sort((a, b) => a.zorluk - b.zorluk);
    const kart = kodlar.flatMap((k, i) => (S.bundle.lessons[k].kartlar || []).slice().sort((a, b) => ((gunIdx(d) + a.on.length) % 7) - ((gunIdx(d) + b.on.length) % 7)).slice(0, i ? 1 : 2));
    return { kodlar, sorular, kart };
  }
  const tatilMi = (d) => (S.bundle.takvim?.gunler || []).some((x) => x.f <= d && d <= x.u);
  function gunlukSeri(st) {  // arka arkaya okul günleri; hafta sonu boş geçmek seriyi bozmaz
    let n = 0; const has = (k) => st[k] && !st[k].del && st[k].n;
    for (let i = 0, d = todayStr(); i < 400; i++, d = addDays(d, -1)) {
      if (has(d)) { n++; continue; }
      const g = new Date(d + "T12:00:00").getDay();
      if (i === 0 || g === 0 || g === 6 || tatilMi(d)) continue;
      break;
    }
    return n;
  }
  async function renderGunluk(el, paketVar) {
    if (!el || !S.access.allowed) return;
    const st = await gunlukState(), b = st[todayStr()], tamam = b && !b.del && b.n, plan = gunlukPlan(st, tamam ? b.t || 1 : 0);
    if (!el.isConnected || !plan) return;
    const seri = gunlukSeri(st), ad = plan.kodlar.map((k) => `<div class="small">${esc(S.index[k].subjectName)} · <b>${esc(S.bundle.lessons[k].baslik)}</b></div>`).join("");
    el.innerHTML = tamam
      ? `<div class="card gunluk done"><div class="row"><span class="grow"><b>${ic("check-check")} Bugünün 10 dakikası tamam</b><br><span class="muted small">${b.ok} / ${b.n} doğru${seri > 1 ? ` · ${seri} gündür aksatmadın` : ""}</span></span>
          <button class="btn small" id="gbas">Bir tur daha</button></div></div>`
      : paketVar ? `<div class="card gunluk done"><div class="row"><span class="grow"><b>${ic("zap")} Bugünün 10 dakikası</b><br><span class="muted small">İstersen: 3 hatırlatma, 6 soru</span></span><button class="btn small" id="gbas">Başla</button></div></div>`
      : `<div class="card gunluk"><b class="gt">${ic("zap")} Bugünün 10 dakikası</b>${ad}
          <div class="muted small" style="margin:6px 0 12px">3 hatırlatma, 6 soru.${seri ? ` ${seri} gündür aksatmadın.` : ""}</div>
          <button class="btn primary gbtn" id="gbas">Başla</button></div>`;
    el.querySelector("#gbas").onclick = () => gunlukBasla(plan, tamam ? b.t || 1 : 0);
  }
  function gunlukBasla(plan, tur) {
    const basla = () => {
      S.quiz = { kod: "GUNLUK-" + todayStr() + "-" + tur, gunluk: true, custom: true, exam: false, keepOrder: true, title: "Bugünün 10 dakikası",
        sub: plan.kodlar.map((k) => S.bundle.lessons[k].baslik).join(" · "), sorular: plan.sorular, back: "today", backLabel: "Bugün",
        onFinish: async (res) => {
          const d = todayStr(), e = (await gunlukState())[d], o = e && !e.del ? e : { n: 0, ok: 0, q: [], k: [] };
          await Api.call("state_merge", { key: "gunluk", patch: { [d]: { n: o.n + res.length, ok: o.ok + res.filter((r) => r.ok).length, t: tur + 1,
            q: [...new Set([...o.q, ...res.map((r) => r.q.id)])], k: [...new Set([...o.k, ...plan.kodlar])], at: Date.now() } } }).catch(() => {});
        } };
      S.test = null; go("quiz");
    };
    if (!plan.kart.length) return basla();
    const o = overlay(`<h2 style="margin-top:0">Önce hatırla</h2>
      ${plan.kart.map((k) => `<div class="gkart"><div class="prose">${md(k.on)}</div><div class="prose">${md(k.arka)}</div></div>`).join("")}
      <button class="btn primary gbtn" id="gsoru">Sorulara geç</button>`);
    o.querySelector("#gsoru").onclick = () => { o.remove(); basla(); };
  }

  // ---------------------------------------------------------- Faz F: takıldığım soru · haftalık hedef · aile yarışması
  const weekStart = (d = new Date()) => { const x = new Date(d); x.setHours(12, 0, 0, 0); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); x.setMinutes(x.getMinutes() - x.getTimezoneOffset()); return x.toISOString().slice(0, 10); };
  const isWeekend = () => [0, 6].includes(new Date().getDay());
  async function compressImage(file, max = 1280) {
    const url = URL.createObjectURL(file);
    try {
      const img = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = url; });
      const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement("canvas"); c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
      return await new Promise((ok) => c.toBlob(ok, "image/jpeg", 0.8));
    } finally { URL.revokeObjectURL(url); }
  }
  function overlay(html) {
    const o = document.createElement("div");
    o.className = "ovl";
    o.innerHTML = `<div class="ovl-box card">${html}</div>`;
    document.body.appendChild(o);
    o.addEventListener("click", (e) => { if (e.target === o) o.remove(); });
    return o;
  }
  function helpSheet({ questionId = null, outcome = null, prefill = "" } = {}) {
    const o = overlay(`<h2 style="margin-top:0">${ic("message-circle-question")} Takıldım, ailene sor</h2>
      <p class="muted small">Neyi anlamadığını yaz. İstersen kitaptaki sorunun fotoğrafını ekle.</p>
      <textarea id="hb" rows="4" maxlength="1500" placeholder="Örn. 5. soruda neden çıkarma yapılıyor anlamadım.">${esc(prefill)}</textarea>
      <label class="btn" style="margin-top:8px">${ic("camera")} Fotoğraf ekle<input id="hp" type="file" accept="image/*" capture="environment" hidden></label>
      <div id="hprev"></div>
      <div class="row" style="margin-top:12px;justify-content:flex-end"><button class="btn ghost" id="hx">Vazgeç</button><button class="btn primary" id="hs">${ic("send")} Gönder</button></div>`);
    let photo = null;
    o.querySelector("#hp").onchange = async (e) => {
      const f = e.target.files?.[0]; if (!f) return;
      try { photo = await compressImage(f); } catch (_) { photo = null; toast("Fotoğraf okunamadı."); return; }
      o.querySelector("#hprev").innerHTML = `<img src="${URL.createObjectURL(photo)}" class="hthumb" alt="">`;
    };
    o.querySelector("#hx").onclick = () => o.remove();
    o.querySelector("#hs").onclick = async (e) => {
      e.target.disabled = true;
      try { await Api.call("help_ask", { body: o.querySelector("#hb").value, outcome, questionId, photo }).then((r) => { o.remove(); toast(r?.queued ? "İnternet yok; bağlanınca kendiliğinden gönderilecek." : "Gönderildi. Ailen cevaplayınca bildirim gelecek."); }); const el = document.getElementById("help"); if (el) renderHelp(el); }
      catch (err) { e.target.disabled = false; toast(err.message || String(err)); }
    };
  }
  async function renderHelp(el) {
    let list = [];
    try { list = await Api.call("help_list"); } catch (_) {}
    if (!el.isConnected) return;
    const fresh = list.filter((h) => h.answer && !h.seen_at), waiting = list.filter((h) => !h.answer);
    el.innerHTML = `${fresh.map((h) => `<div class="card note">
        <div class="row"><b class="grow">${ic("message-circle-question")} Sorunun cevabı geldi</b></div>
        <div class="muted small">${esc(h.body.slice(0, 120))}</div>
        <div class="nbody">${esc(h.answer)}</div>
        <button class="btn small primary" data-hseen="${esc(h.id)}">${ic("check")} Anladım</button></div>`).join("")}
      <div class="card row"><span class="grow"><b>${ic("message-circle-question")} Takıldığın bir soru mu var?</b><br><span class="muted small">${waiting.length ? `${waiting.length} sorun cevap bekliyor` : "Ailene yaz, fotoğraf ekleyebilirsin."}</span></span>
        <button class="btn" id="hask">Sor</button></div>`;
    el.querySelector("#hask").onclick = () => helpSheet();
    el.querySelectorAll("[data-hseen]").forEach((b) => (b.onclick = async () => { await Api.call("help_seen", { id: b.dataset.hseen }); beep(true); renderHelp(el); }));
  }
  function helpFromQuestion(q, L) {
    const plain = String(q.soru || "").replace(/\$[^$]*\$/g, "…").replace(/[*_#>`]/g, "").slice(0, 300);
    helpSheet({ questionId: q.id, outcome: q.oc || L?.kod || null, prefill: `Bu soruyu anlamadım: "${plain}"\n` });
  }

  // haftalık hedef + öz değerlendirme (student_state "hafta": {ws: {dk, soru, metin, at, deg:{plan,anlama,odak}, not}})
  async function renderGoal(el) {
    const ws = weekStart();
    let H = {};
    try { H = (await Api.call("state_get", { key: "hafta" })) || {}; } catch (_) {}
    if (!el.isConnected) return;
    const g = H[ws];
    if (!g) {
      el.innerHTML = `<div class="card row"><span class="grow"><b>${ic("target")} Bu haftanın hedefi</b><br><span class="muted small">Kendine bir hedef koy; hafta sonunda nasıl geçtiğini değerlendir.</span></span><button class="btn primary" id="gset">Hedef koy</button></div>`;
      el.querySelector("#gset").onclick = () => goalSheet(ws, null, el);
      return;
    }
    const st = await Api.call("daily_stats", { days: 7 }).catch(() => []);
    const from = ws, mine = st.filter((d) => d.day >= from);
    const dk = Math.round(mine.reduce((a, d) => a + d.used_sec, 0) / 60), soru = mine.reduce((a, d) => a + d.answered, 0);
    const bar = (v, t) => `<div class="gbar"><i style="width:${Math.min(100, t ? (v / t) * 100 : 0)}%"></i></div>`;
    const canAssess = (isWeekend() || new Date().getDay() === 5) && !g.deg;
    el.innerHTML = `<div class="card"><div class="row"><b class="grow">${ic("target")} Haftalık hedefim</b><button class="btn ghost small" id="gedit">Düzenle</button></div>
      ${g.metin ? `<div class="nbody">“${esc(g.metin)}”</div>` : ""}
      <div class="small">Çalışma ${dk} / ${g.dk} dk</div>${bar(dk, g.dk)}
      <div class="small">Soru ${soru} / ${g.soru}</div>${bar(soru, g.soru)}
      ${g.deg ? `<div class="muted small" style="margin-top:6px">${ic("check-check")} Haftayı değerlendirdin: plan ${"★".repeat(g.deg.plan)}, anlama ${"★".repeat(g.deg.anlama)}, odak ${"★".repeat(g.deg.odak)}</div>`
        : canAssess ? `<button class="btn primary small" id="gass" style="margin-top:8px">${ic("star")} Haftamı değerlendir</button>` : ""}</div>`;
    el.querySelector("#gedit").onclick = () => goalSheet(ws, g, el);
    const a = el.querySelector("#gass"); if (a) a.onclick = () => assessSheet(ws, g, el, { dk, soru });
  }
  function goalSheet(ws, g, el) {
    const opt = (arr, v, u) => arr.map((x) => `<option value="${x}" ${x === v ? "selected" : ""}>${x} ${u}</option>`).join("");
    const o = overlay(`<h2 style="margin-top:0">${ic("target")} Bu haftanın hedefi</h2>
      <label class="fld">Çalışma süresi<select id="gd">${opt([60, 120, 180, 240, 300, 360, 420, 480, 600], g?.dk ?? 240, "dk")}</select></label>
      <label class="fld">Çözülecek soru<select id="gq">${opt([20, 40, 60, 80, 100, 150, 200, 300], g?.soru ?? 80, "soru")}</select></label>
      <label class="fld">Kendi hedefin (isteğe bağlı)<input id="gm" maxlength="140" placeholder="Örn. Kesirlerde hiç yanlış yapmamak" value="${esc(g?.metin || "")}"></label>
      <div class="row" style="margin-top:12px;justify-content:flex-end"><button class="btn ghost" id="gx">Vazgeç</button><button class="btn primary" id="gs">Kaydet</button></div>`);
    o.querySelector("#gx").onclick = () => o.remove();
    o.querySelector("#gs").onclick = async () => {
      const v = { ...(g || {}), dk: +o.querySelector("#gd").value, soru: +o.querySelector("#gq").value, metin: o.querySelector("#gm").value.trim().slice(0, 140), at: Date.now() };
      await Api.call("state_merge", { key: "hafta", patch: { [ws]: v } }); o.remove(); beep(true); renderGoal(el);
    };
  }
  function assessSheet(ws, g, el, got) {
    const Q = [["plan", "Planıma uydum"], ["anlama", "Konuları anladım"], ["odak", "Odaklanabildim"]], val = { plan: 3, anlama: 3, odak: 3 };
    const o = overlay(`<h2 style="margin-top:0">${ic("star")} Haftanı değerlendir</h2>
      <p class="muted small">Bu hafta ${got.dk} dk çalıştın (hedef ${g.dk}), ${got.soru} soru çözdün (hedef ${g.soru}).</p>
      ${Q.map(([k, l]) => `<div class="row"><span class="grow">${l}</span><span class="stars" data-k="${k}">${[1, 2, 3, 4, 5].map((n) => `<button class="star" data-n="${n}">★</button>`).join("")}</span></div>`).join("")}
      <label class="fld">Gelecek hafta neyi farklı yapacaksın?<input id="an" maxlength="200"></label>
      <div class="row" style="margin-top:12px;justify-content:flex-end"><button class="btn ghost" id="ax">Vazgeç</button><button class="btn primary" id="as">Kaydet</button></div>`);
    const paint = () => o.querySelectorAll(".stars").forEach((s) => s.querySelectorAll(".star").forEach((b) => b.classList.toggle("on", +b.dataset.n <= val[s.dataset.k])));
    o.querySelectorAll(".stars .star").forEach((b) => (b.onclick = () => { val[b.parentElement.dataset.k] = +b.dataset.n; paint(); }));
    paint();
    o.querySelector("#ax").onclick = () => o.remove();
    o.querySelector("#as").onclick = async () => {
      const v = { ...g, deg: { ...val }, not: o.querySelector("#an").value.trim().slice(0, 200), dk_got: got.dk, soru_got: got.soru, at: Date.now() };
      await Api.call("state_merge", { key: "hafta", patch: { [ws]: v } }); o.remove(); beep(true); toast("Değerlendirmen kaydedildi."); renderGoal(el);
    };
  }

  // aile yarışması: hafta sonu ailedeki herkes aynı 10 soruyu çözer
  function seededPick(seed, arr, n) {
    let h = 2166136261; for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
    const rnd = () => { h += 0x6d2b79f5; let t = h; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    const a = arr.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    return a.slice(0, n);
  }
  function familyQuestions(ws) {
    const SUB = ["matematik", "fen", "turkce", "sosyal", "ingilizce"], out = [];
    for (const s of SUB) {
      const qs = Object.values(S.bundle.lessons).filter((L) => S.index[L.kod]?.grade === 7 && S.index[L.kod]?.subject === s)
        .flatMap((L) => L.sorular.filter((q) => q.zorluk <= 2).map((q) => ({ ...q, oc: L.kod }))).sort((a, b) => (a.id < b.id ? -1 : 1));
      out.push(...seededPick("aile-" + ws + "-" + s, qs, 2));
    }
    return out;
  }
  async function renderFamilyQuiz(el) {
    const d = new Date().getDay();
    if (![5, 6, 0].includes(d)) { el.innerHTML = ""; return; }
    const ws = weekStart();
    let info = { rows: [], me: null };
    try { info = await Api.call("fq_get", { week: ws }); } catch (_) { el.innerHTML = ""; return; }
    if (!el.isConnected) return;
    const mine = info.rows.find((r) => r.user_id === info.me);
    const board = info.rows.slice().sort((a, b) => b.score - a.score || a.spent_sec - b.spent_sec);
    el.innerHTML = `<div class="card"><div class="row"><b class="grow">${ic("trophy")} Aile yarışması</b><span class="muted small">bu hafta sonu</span></div>
      <p class="muted small" style="margin:4px 0 8px">Ailedeki herkes aynı 10 soruyu çözer. Hız eşitlikte belirleyicidir.</p>
      ${board.length ? `<ol class="fqboard">${board.map((r) => `<li${r.user_id === info.me ? ' class="me"' : ""}><span class="grow">${esc(r.name)}</span><b>${r.score}/${r.total}</b><span class="muted small">${fmtSec(r.spent_sec)}</span></li>`).join("")}</ol>` : ""}
      ${mine ? "" : isWeekend() ? `<button class="btn primary" id="fqgo">${ic("play")} Başla</button>` : `<span class="muted small">Cumartesi açılır.</span>`}</div>`;
    const b = el.querySelector("#fqgo");
    if (b) b.onclick = () => {
      const first = info.rows[0]?.question_ids;
      const all = Object.fromEntries(Object.values(S.bundle.lessons).flatMap((L) => L.sorular.map((q) => [q.id, { ...q, oc: L.kod }])));
      let qs = first ? first.map((id) => all[id]).filter(Boolean) : [];
      if (qs.length < 5) qs = familyQuestions(ws);
      const t0 = Date.now();
      S.quiz = { kod: "AILE-" + ws, custom: true, exam: true, keepOrder: true, limitSec: 15 * 60, title: "Aile yarışması", sub: `${qs.length} soru · 15 dk · ailenle aynı sorular`, sorular: qs, back: "today", backLabel: "Bugün",
        onFinish: async (res) => {
          const answers = Object.fromEntries(res.map((r) => [r.q.id, r.a || null]));
          try { await Api.call("fq_submit", { week: ws, ids: qs.map((q) => q.id), answers, score: res.filter((r) => r.ok).length, total: res.length, spent: Math.round((Date.now() - t0) / 1000) }); toast("Sonucun ailene gönderildi!"); }
          catch (e) { toast("Sonuç gönderilemedi: " + (e.message || e)); }
        } };
      S.test = null; go("quiz");
    };
  }

  // ---------------------------------------------------------- kavram kartları: aralıklı tekrar (Leitner 1-3-7-14-30)
  const CARD_INT = [1, 3, 7, 14, 30];
  function cardById(id) {
    if (id.startsWith("w:") || id.startsWith("s:")) return wordCard(id);
    const i = id.lastIndexOf("#"), code = id.slice(0, i);
    const c = S.bundle.lessons[code]?.kartlar?.[+id.slice(i + 1)];
    return c ? { id, code, ...c } : null;
  }
  const cardItems = (code) => (S.bundle.lessons[code]?.kartlar || []).map((c, i) => ({ id: `${code}#${i}`, code, ...c }));
  async function cardsState() { try { return (await Api.call("state_get", { key: "cards" })) || {}; } catch (_) { return {}; } }
  async function cardsDue() {
    const st = await cardsState(), t = todayStr();
    return Object.entries(st).filter(([, v]) => !v.del && v.d && v.d <= t).map(([id]) => cardById(id)).filter(Boolean);
  }
  async function cardGrade(id, known, cur) {
    const b = cur?.b || 0;
    const nb = known ? b + 1 : 0;
    const d = known ? (nb > CARD_INT.length ? null : addDays(todayStr(), CARD_INT[nb - 1])) : addDays(todayStr(), 1);
    const st = await Api.call("state_merge", { key: "cards", patch: { [id]: { b: nb, d, at: Date.now() } } });
    return st[id];
  }
  async function renderCardsDue(el) {
    const due = await cardsDue();
    if (!el.isConnected || !due.length) { el.innerHTML = ""; return; }
    el.innerHTML = `<div class="card row"><span class="grow"><b>${ic("layers")} Kart tekrarı</b><br><span class="muted small">Bugün tekrar edilecek ${due.length} kart var (2–3 dakika).</span></span>
      <button class="btn primary" id="crev">Başla</button></div>`;
    el.querySelector("#crev").onclick = () => go("cards");
  }
  async function viewCardReview(v) {
    if (S.route.set && S.cardSet) {
      v.innerHTML = `<button class="btn ghost back" data-back>‹ Geri</button><h1>${esc(S.cardSet.title)}</h1><p class="sub">${S.cardSet.items.length} kart</p><div id="pane"></div>`;
      v.querySelector("[data-back]").onclick = () => goBack("today");
      return cardSession(v.querySelector("#pane"), S.cardSet.items, { showSource: true, again: true });
    }
    const due = await cardsDue();
    v.innerHTML = `<button class="btn ghost back" data-back>‹ Bugün</button><h1>Kart tekrarı</h1>
      <p class="sub">Bildiğin kart daha seyrek gelir: 1 → 3 → 7 → 14 → 30 gün. Bilemediğin kart yarın tekrar sorulur.</p><div id="pane"></div>`;
    v.querySelector("[data-back]").onclick = () => goBack("today");
    const pane = v.querySelector("#pane");
    if (!due.length) { pane.innerHTML = `<div class="card empty">${ic("party-popper")} Bugünlük tekrar edilecek kart kalmadı.</div>`; return; }
    cardSession(pane, shuffle(due).slice(0, 40), { showSource: true, done: "Bugünkü kart tekrarı bitti!" });
  }
  // Ortak kart oturumu: dokun → çevir; "Biliyorum" kutuyu yükseltir, "Bilemedim" kartı sona atar ve yarına kurar
  async function cardSession(pane, items, opt = {}) {
    let deck = items.slice(), flipped = false, known = 0;
    const total = deck.length, st = await cardsState();
    const eng = (c) => c.code.startsWith("ENG");
    const draw = () => {
      if (!pane.isConnected) return;
      if (!deck.length) {
        pane.innerHTML = `<div class="card empty">${ic("party-popper")} ${esc(opt.done || "Tüm kartları bildin!")}
          ${opt.again ? `<div style="margin-top:12px"><button class="btn primary" id="again">Baştan başla</button></div>` : ""}</div>`;
        pane.querySelector("#again")?.addEventListener("click", () => cardSession(pane, items, opt));
        if (opt.onEnd) opt.onEnd();
        return;
      }
      const c = deck[0], box = st[c.id]?.b || 0;
      const meta = S.index[c.code] || {};
      pane.innerHTML = `
        <div class="row small muted" style="margin-bottom:8px"><span class="grow">${known} / ${total} biliniyor${box ? ` · kutu ${Math.min(box, 5)}` : ""}</span>
          ${"speechSynthesis" in window ? `<button class="btn ghost small" id="say" title="Dinle">${ic("volume-2")}</button>` : ""}
          <button class="btn ghost small" id="mix">${ic("shuffle")} Karıştır</button></div>
        ${opt.showSource ? `<div class="muted small" style="margin-bottom:6px">${esc(meta.subjectName || "")} · ${esc(meta.title || c.code)}</div>` : ""}
        <div class="flash ${flipped ? "back" : ""}" id="fc" role="button" tabindex="0">
          <div class="fside">${flipped ? `<div class="prose">${md(c.arka)}</div>` : `<div class="prose front">${mdi(c.on)}</div><div class="muted small">Cevabı görmek için dokun</div>`}</div>
        </div>
        <div class="row" style="margin-top:12px;justify-content:center;gap:10px">
          ${flipped ? `<button class="btn" id="again1">${ic("refresh-cw")} Bilemedim</button><button class="btn primary" id="know">${ic("check")} Biliyorum</button>` : `<button class="btn primary" id="flip">Çevir</button>`}
        </div>`;
      const flip = () => { flipped = !flipped; draw(); };
      pane.querySelector("#fc").onclick = flip;
      pane.querySelector("#fc").onkeydown = (e) => { if (e.key === " " || e.key === "Enter") { e.preventDefault(); flip(); } };
      pane.querySelector("#flip")?.addEventListener("click", flip);
      pane.querySelector("#say")?.addEventListener("click", (e) => {
        e.stopPropagation();
        const txt = (pane.querySelector(".fside")?.innerText || "").replace(/Cevabı görmek için dokun/, "");
        speak(txt, eng(c) && !flipped ? "en-US" : langOf(txt, eng(c)));
      });
      pane.querySelector("#know")?.addEventListener("click", async () => { const x = deck.shift(); known++; flipped = false; beep(true); st[x.id] = await cardGrade(x.id, true, st[x.id]); draw(); });
      pane.querySelector("#again1")?.addEventListener("click", async () => { const x = deck.shift(); deck.push(x); flipped = false; st[x.id] = await cardGrade(x.id, false, st[x.id]); draw(); });
      pane.querySelector("#mix").onclick = () => { deck = shuffle(deck); flipped = false; draw(); };
    };
    draw();
  }

  // ---------------------------------------------------------- gelişimim
  const ETAGS = { islem: "İşlem hatası", kavram: "Kavramı bilmiyordum", dikkat: "Dikkatsizlik", anlama: "Soruyu anlamadım" };
  async function viewProgress(v) {
    const [days, cards, reading] = await Promise.all([Api.call("daily_stats", { days: 14 }), cardsState(), Api.call("reading_list").catch(() => [])]);
    const wk = (a, b) => days.slice(a, b).reduce((x, d) => ({ q: x.q + d.answered, ok: x.ok + d.correct, m: x.m + Math.round(d.used_sec / 60) }), { q: 0, ok: 0, m: 0 });
    const prev = wk(0, 7), cur = wk(7, 14);
    const delta = (a, b) => (b > a ? `<span class="up">${ic("trending-up")} ${b - a}</span>` : b < a ? `<span class="down">${ic("trending-down")} ${a - b}</span>` : `<span class="muted">aynı</span>`);
    const subs = S.bundle.curricula.filter((c) => c.grade === S.grade);
    const codes = subs.flatMap((c) => c.themes.flatMap((t) => t.outcomes.map((o) => o.code)));
    const stats = await Api.call("outcome_stats", { codes });
    const bySub = {}, outs = [];
    for (const [code, ok, n] of stats) {
      if (!n) continue;
      const m = S.index[code]; const k = m?.subjectName || "?";
      (bySub[k] ||= { ok: 0, n: 0 }); bySub[k].ok += ok; bySub[k].n += n;
      if (n >= 5) outs.push({ code, title: m?.title || code, sub: k, pct: Math.round((ok / n) * 100), n });
    }
    outs.sort((a, b) => a.pct - b.pct);
    const weak = outs.slice(0, 3), strong = outs.slice(-3).reverse().filter((x) => !weak.includes(x));
    const cv = Object.values(cards).filter((x) => !x.del);
    const learned = cv.filter((x) => x.b > CARD_INT.length).length, inbox = cv.length - learned, dueN = cv.filter((x) => x.d && x.d <= todayStr()).length;
    const tags = {}; for (const x of Object.values(S.etags || {})) if (x.t && !x.del) tags[x.t] = (tags[x.t] || 0) + 1;
    const month = todayStr().slice(0, 7), pages = reading.filter((r) => r.read_on.startsWith(month)).reduce((a, r) => a + (r.pages || 0), 0);
    const maxM = Math.max(30, ...days.map((d) => d.used_sec / 60)), maxQ = Math.max(10, ...days.map((d) => d.answered));
    const pct = (x) => (x.q ? Math.round((x.ok / x.q) * 100) : 0);
    const mcodes = Object.keys(S.bundle.lessons).filter((k) => S.index[k]?.grade === S.grade);
    const mm = Object.fromEntries((await Api.call("mastery", { codes: mcodes })).map(([k, m, n]) => [k, n ? m : null]));
    v.innerHTML = `<h1>Gelişimim</h1><p class="sub">Bu hafta ile geçen haftayı karşılaştır. Kendinle yarış!</p>
      <div id="rewards"></div><div id="sezon"></div><div id="saat"></div>
      <div class="moti">
        <div class="card mstat"><div class="big">${cur.q}</div><div class="muted small">bu hafta soru · ${delta(prev.q, cur.q)}</div></div>
        <div class="card mstat"><div class="big">%${pct(cur)}</div><div class="muted small">doğru oranı · geçen hafta %${pct(prev)}</div></div>
        <div class="card mstat"><div class="big">${cur.m}</div><div class="muted small">dk çalışma · ${delta(prev.m, cur.m)}</div></div>
      </div>
      <h2>Son 14 gün</h2>
      <div class="card"><div class="bars">${days.map((d) => `<div class="bar" title="${esc(d.day)}: ${Math.round(d.used_sec / 60)} dk, ${d.answered} soru">
          <i class="m" style="height:${Math.round((d.used_sec / 60 / maxM) * 100)}%"></i><i class="q" style="height:${Math.round((d.answered / maxQ) * 100)}%"></i>
          <span>${new Date(d.day + "T12:00:00").toLocaleDateString("tr-TR", { weekday: "narrow" })}</span></div>`).join("")}</div>
        <div class="row small muted" style="gap:14px;margin-top:6px"><span><i class="lg m"></i> dakika</span><span><i class="lg q"></i> soru</span></div></div>
      <h2>${ic("map")} Hâkimiyet haritası</h2>
      <div class="card"><div class="mmap">${subs.map((c) => { const ks = mcodes.filter((k) => S.index[k].subject === c.subject); return ks.length ? `<div class="mrow"><span class="mname">${esc(c.subject_name)}</span><span class="mcells">${ks.map((k) =>
          `<i class="mc ${mclass(mm[k])}" data-o="${esc(k)}" title="${esc(S.index[k].title)}: ${mm[k] == null ? "henüz çalışılmadı" : "%" + mm[k]}"></i>`).join("")}</span></div>` : ""; }).join("")}</div>
        <div class="row small muted" style="gap:12px;margin-top:8px;flex-wrap:wrap"><span><i class="mc hi"></i> %80+</span><span><i class="mc mid"></i> %50–79</span><span><i class="mc lo"></i> %50 altı</span><span><i class="mc none"></i> çalışılmadı</span></div></div>
      <h2>Derslerde başarı</h2>
      <div class="card stack">${Object.entries(bySub).map(([k, x]) => { const p = Math.round((x.ok / x.n) * 100);
        return `<div><div class="row small"><b class="grow">${esc(k)}</b><span>%${p} · ${x.n} soru</span></div><div class="meter"><i class="${p >= 70 ? "" : p >= 50 ? "mid" : "low"}" style="width:${p}%"></i></div></div>`; }).join("") || `<span class="muted">Henüz soru çözmedin.</span>`}</div>
      ${outs.length ? `<div class="two">
        <div class="card"><b>${ic("rocket")} En güçlü konuların</b>${strong.map((x) => `<div class="row small"><span class="grow">${esc(x.title)}</span><span class="badge bitti">%${x.pct}</span></div>`).join("") || `<div class="muted small">—</div>`}</div>
        <div class="card"><b>${ic("dumbbell")} Çalışman gerekenler</b>${weak.map((x) => `<div class="row small link" data-o="${esc(x.code)}"><span class="grow">${esc(x.title)}</span><span class="badge test">%${x.pct}</span><button class="btn ghost small" data-adw="${esc(x.code)}" title="Uyarlanabilir test">${ic("gauge")}</button></div>`).join("")}</div>
      </div>` : ""}
      <div class="two">
        <div class="card"><b>${ic("layers")} Kavram kartları</b><div class="small" style="margin-top:6px">${learned} kart öğrenildi · ${inbox} kart tekrarda · bugün ${dueN}</div></div>
        <div class="card"><b>${ic("book-open-text")} Okuma</b><div class="small" style="margin-top:6px">Bu ay ${pages} sayfa</div></div>
      </div>
      ${Object.keys(tags).length ? `<h2>Yanlışlarının nedeni</h2><div class="card stack">${Object.entries(ETAGS).filter(([k]) => tags[k]).map(([k, l]) => `<div class="row small"><span class="grow">${esc(l)}</span><b>${tags[k]}</b></div>`).join("")}
        <div class="muted small">${(tags.dikkat || 0) >= (tags.kavram || 0) && tags.dikkat ? "Dikkatsizlik önde: soruyu bitirince bir kez daha kontrol et." : tags.kavram ? "Kavram eksikleri önde: kartlarla ve konu anlatımıyla tekrar et." : ""}</div></div>` : ""}`;
    v.querySelectorAll("[data-o]").forEach((el) => (el.onclick = () => go("lesson", { code: el.dataset.o, tab: "konu" })));
    renderRewards(v.querySelector("#rewards"));
    renderSezon(v.querySelector("#sezon"));
    Api.call("attempt_times", { days: 60 }).then((rows) => { const el = v.querySelector("#saat"); if (el?.isConnected) el.innerHTML = saatAnalizHtml(rows, "Senin"); }).catch(() => {});
    v.querySelectorAll("[data-adw]").forEach((el) => (el.onclick = (e) => { e.stopPropagation(); go("lesson", { code: el.dataset.adw, tab: "test", adaptive: true }); }));
  }

  // ---------------------------------------------------------- göz molası (20-20-20)
  // Her 20 dakika aralıksız kullanımda 20 saniye 6 metre uzağa bakma hatırlatması
  function eyeTick(active) {
    if (!pref("eye", true)) { S.eyeMin = 0; return; }
    if (active) S.eyeMin = (S.eyeMin || 0) + 1;
    else if (Date.now() - S.lastActivity > 5 * 60_000) S.eyeMin = 0; // uzun ara: göz zaten dinlendi
    if ((S.eyeMin || 0) < 20) return;
    if (S.test && S.test.exam && !S.test.finished) return; // sınavı bölme, bitince gelsin
    S.eyeMin = 0; eyeBreak();
  }
  function eyeBreak() {
    if (document.getElementById("eyebreak")) return;
    const el = document.createElement("div"); el.id = "eyebreak";
    let left = 20;
    const draw = () => (el.innerHTML = `<div class="eb">${ic("eye")}<h2>Göz molası</h2><p>20 saniye ekrandan uzağa, 6 metre öteye bak. Gözlerini kırp.</p>
      <div class="score">${left}</div>${left <= 15 ? `<button class="btn ghost small" id="ebx">Atla</button>` : ""}</div>`);
    draw(); document.body.appendChild(el); beep(true);
    const h = setInterval(() => {
      left--;
      if (left <= 0) { clearInterval(h); el.remove(); beep(true); toast("Aferin, gözlerin dinlendi"); return; }
      draw(); el.querySelector("#ebx")?.addEventListener("click", () => { clearInterval(h); el.remove(); });
    }, 1000);
  }

  // ---------------------------------------------------------- canlı durum (ebeveyn panelinde görünür)
  function reportActivity(detail) {
    const r = S.route, L = r.code && S.bundle.lessons[r.code];
    const names = { today: "Bugün ekranı", subjects: "Dersler", subject: "Dersler", lesson: "Ders", homework: "Ödevler", reading: "Okuma günlüğü",
      review: "Yanlış defteri", deneme: "Deneme", quiz: S.quiz?.title || "Test", settings: "Ayarlar", cards: "Kart tekrarı", progress: "Gelişimim", exam: "Yazılı hazırlığı", words: "Kelime defteri", sozluk: "Sözlük", oyun: "Oyun alanı", acik: "Yazılı provası", paket: "Türkçe yazılı hazırlığı", optik: "Kâğıt test" };
    const tabs = { konu: "konu anlatımı", ornekler: "çözümlü örnekler", test: "test", kartlar: "kartlar" };
    const a = { screen: names[r.name] || r.name, title: L ? `${S.index[r.code]?.subjectName || ""} · ${L.baslik}` : r.name === "subject" ? subjName(r.subject) : "",
      detail: detail || (L ? tabs[r.tab || "konu"] || "" : "") + (S.focus?.phase === "calis" ? " · odak modunda" : "") };
    const k = JSON.stringify(a);
    if (k === S.lastAct) return;
    S.lastAct = k;
    Api.call("set_activity", { activity: a }).catch(() => {});
  }

  // ---------------------------------------------------------- konu anlatımını sesli dinleme
  const TR_CH = /[çğıöşüÇĞİÖŞÜ]|\b(ve|bir|bu|ile|için|olan|olarak|değil|cümle|kelime|anlamı|örnek|yani|şu)\b/i;
  const langOf = (txt, engLesson) => (engLesson && !TR_CH.test(txt) ? "en-US" : "tr-TR");
  let reader = null;
  function readStop() {
    try { PR.rec?.abort(); } catch (_) {}
    pratikFlush();
    if (!reader) return;
    reader.stop = true; try { speechSynthesis.cancel(); } catch (_) {}
    document.querySelectorAll(".reading").forEach((e) => e.classList.remove("reading"));
    reader = null;
  }
  function readAloud(root, engLesson, btn) {
    const blocks = [...root.querySelectorAll("p, li, h2, h3, h4, blockquote, td")].filter((b) => !b.closest("li li, td td") && (b.tagName !== "P" || !b.closest("li, blockquote, td")) && b.innerText.trim());
    const queue = [];
    for (const b of blocks) {
      const parts = b.innerText.replace(/\s+/g, " ").match(/[^.!?…]+[.!?…]*\s*/g) || [];
      let buf = "";
      for (const p of parts) { if ((buf + p).length > 220 && buf) { queue.push([b, buf]); buf = ""; } buf += p; }
      if (buf.trim()) queue.push([b, buf]);
    }
    const R = (reader = { i: 0, stop: false, paused: false, btn });
    const next = () => {
      if (R.stop) return;
      document.querySelectorAll(".reading").forEach((e) => e.classList.remove("reading"));
      if (R.i >= queue.length) { readStop(); setBtn(); return; }
      const [b, txt] = queue[R.i++];
      b.classList.add("reading");
      if (R.i === 1 || queue[R.i - 2][0] !== b) b.scrollIntoView({ block: "center", behavior: "smooth" });
      const lang = langOf(txt, engLesson);
      const u = new SpeechSynthesisUtterance(txt.trim());
      u.lang = lang; u.rate = lang.startsWith("en") ? 0.9 : 1;
      const voice = speechSynthesis.getVoices().find((x) => x.lang.toLowerCase().startsWith(lang.slice(0, 2)));
      if (voice) u.voice = voice;
      u.onend = next; u.onerror = () => { if (!R.stop) next(); };
      speechSynthesis.speak(u);
    };
    const setBtn = () => { if (btn.isConnected) btn.innerHTML = reader ? (reader.paused ? `${ic("play")} Devam` : `${ic("pause")} Duraklat`) : `${ic("headphones")} Dinle`; };
    btn.onclick = () => {
      if (!reader) return readAloud(root, engLesson, btn);
      if (reader.paused) { speechSynthesis.resume(); reader.paused = false; } else { speechSynthesis.pause(); reader.paused = true; }
      setBtn();
    };
    speechSynthesis.cancel(); next(); setBtn();
  }



  // ---------------------------------------------------------- İngilizce kelime defteri (kartlarla aynı aralıklı tekrar)
  function wordCard(id) {
    if (id.startsWith("s:")) { const w = S.soz?.[id.slice(2)]; return w && !w.del ? { id, code: "ENG.sozluk", word: w, on: `**${w.en}**`, arka: `**${w.tr}**${w.ex ? `\n\n*${w.ex}*` : ""}` } : null; }
    const i = id.lastIndexOf("#"), code = id.slice(2, i), w = S.bundle.lessons[code]?.kelimeler?.[+id.slice(i + 1)];
    return w ? { id, code, word: w, on: `**${w.en}**`, arka: `**${w.tr}**${w.ex ? `\n\n*${w.ex}*` : ""}` } : null;
  }
  const sayEn = (t) => speak(t, "en-US");
  async function paneWords(pane, L) {
    const st = await cardsState();
    const ids = L.kelimeler.map((_, i) => `w:${L.kod}#${i}`);
    const inBook = (id) => st[id] && !st[id].del;
    const added = ids.filter(inBook).length;
    pane.innerHTML = `
      <div class="row" style="gap:8px;margin-bottom:10px"><span class="grow muted small">${added} / ${ids.length} kelime defterinde. Defterdeki kelimeler kart tekrarına katılır.</span>
        <button class="btn" id="wall" ${added === ids.length ? "disabled" : ""}>${ic("book-plus")} Hepsini deftere ekle</button>
        <button class="btn primary" id="wstudy">${ic("layers")} Çalış</button></div>
      <div class="stack">${L.kelimeler.map((w, i) => `<div class="card row word">
        <button class="btn ghost small" data-say="${i}" title="Dinle">${ic("volume-2")}</button>
        <span class="grow"><b lang="en">${esc(w.en)}</b> — ${esc(w.tr)}${w.ex ? `<br><span class="muted small" lang="en">${esc(w.ex)}</span>` : ""}</span>
        ${inBook(ids[i]) ? `<span class="badge bitti">${ic("check")} defterde</span>` : `<button class="btn ghost small" data-add="${i}">${ic("plus")} Ekle</button>`}</div>`).join("")}</div>`;
    const add = async (list) => {
      const patch = {}; const t = todayStr(), now = Date.now();
      for (const id of list) if (!inBook(id)) patch[id] = { b: 0, d: t, at: now };
      if (Object.keys(patch).length) await Api.call("state_merge", { key: "cards", patch });
      paneWords(pane, L);
    };
    pane.querySelectorAll("[data-say]").forEach((b) => (b.onclick = () => { const w = L.kelimeler[+b.dataset.say]; sayEn(w.en + (w.ex ? ". " + w.ex : "")); }));
    pane.querySelectorAll("[data-add]").forEach((b) => (b.onclick = () => add([ids[+b.dataset.add]])));
    pane.querySelector("#wall").onclick = () => add(ids);
    pane.querySelector("#wstudy").onclick = () => cardSession(pane, shuffle(ids.map(wordCard)), { again: true, done: "Bütün kelimeleri bildin!" });
  }
  async function viewWords(v) {
    const st = await cardsState(), t = todayStr();
    await loadSoz();
    const ws = Object.entries(st).filter(([id, x]) => (id.startsWith("w:") || id.startsWith("s:")) && !x.del).map(([id, x]) => ({ ...wordCard(id), box: x.b, due: x.d })).filter((x) => x.word);
    const due = ws.filter((x) => x.due && x.due <= t);
    const by = {}; for (const w of ws) (by[w.code] ||= []).push(w);
    v.innerHTML = `<button class="btn ghost back" data-back>‹ Geri</button><h1>${ic("book-a")} Kelime defterim</h1>
      <p class="sub">${ws.length} kelime · bugün ${due.length} tekrar · ${ws.filter((x) => x.box > 5).length} öğrenildi</p>
      <div class="row" style="gap:8px;margin-bottom:12px"><button class="btn primary" id="wd" ${due.length ? "" : "disabled"}>Bugünkü tekrar (${due.length})</button>
        <button class="btn" id="wa" ${ws.length ? "" : "disabled"}>Hepsini çalış</button></div>
      <div id="pane">${Object.entries(by).map(([code, list]) => `<h2>${esc(S.bundle.lessons[code]?.baslik || "Sözlükten eklediklerim")}</h2><div class="stack">${list.map((w) =>
        `<div class="card row small"><button class="btn ghost small" data-say="${esc(w.id)}">${ic("volume-2")}</button><span class="grow"><b lang="en">${esc(w.word.en)}</b> — ${esc(w.word.tr)}</span>
          <span class="badge ${w.box > 5 ? "bitti" : ""}">${w.box > 5 ? "öğrenildi" : "kutu " + Math.max(0, w.box)}</span></div>`).join("")}</div>`).join("") ||
        `<div class="card empty">Henüz kelime eklemedin. İngilizce derslerindeki <b>Kelimeler</b> sekmesinden ekleyebilirsin.</div>`}</div>`;
    const eng = Object.keys(S.bundle.lessons).filter((k) => k.startsWith("ENG") && S.index[k]?.grade === S.grade && (S.bundle.lessons[k].kelimeler?.length || S.bundle.lessons[k].diyaloglar?.length)).sort((a, b) => S.index[a].order - S.index[b].order || a.localeCompare(b, "tr", { numeric: true }));
    v.querySelector(".sub").insertAdjacentHTML("afterend", `<button class="btn primary" id="soz" style="margin-bottom:10px">${ic("book-open")} İngilizce sözlük</button>`);
    v.querySelector("#soz").onclick = () => sozluk("");
    if (eng.length) v.querySelector("#soz").insertAdjacentHTML("afterend", `<div class="card" style="margin-bottom:12px"><b>${ic("mic")} Dinle & Konuş</b><p class="muted small" style="margin:4px 0 8px">Ünite seç: dinleme, sesli söyleme, yazma, eşleştirme ve diyalog alıştırmaları.</p>
      <div class="row" style="flex-wrap:wrap;gap:6px">${eng.map((k) => `<button class="btn small" data-pr="${k}">${esc(S.bundle.lessons[k].baslik)}</button>`).join("")}</div></div>`);
    v.querySelectorAll("[data-pr]").forEach((b) => (b.onclick = () => go("lesson", { code: b.dataset.pr, tab: "pratik" })));
    v.querySelector("[data-back]").onclick = () => goBack("review");
    v.querySelectorAll("[data-say]").forEach((b) => (b.onclick = () => { const w = wordCard(b.dataset.say); sayEn(w.word.en); }));
    const pane = v.querySelector("#pane");
    v.querySelector("#wd").onclick = () => cardSession(pane, shuffle(due), { done: "Bugünkü kelime tekrarı bitti!" });
    v.querySelector("#wa").onclick = () => cardSession(pane, shuffle(ws), { again: true });
  }

  // ---------------------------------------------------------- İngilizce pratik: dinleme, konuşma, yazma, eşleştirme, diyalog
  const SRec = window.SpeechRecognition || window.webkitSpeechRecognition;
  const PR = { rec: null, log: {} };
  const enVoices = () => { try { return speechSynthesis.getVoices().filter((x) => x.lang.toLowerCase().startsWith("en")); } catch (_) { return []; } };
  function sayEnP(text, { rate = 0.9, voice = 0, pitch = 1 } = {}) {
    return new Promise((ok) => {
      if (!("speechSynthesis" in window) || !String(text).trim()) return ok();
      speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(String(text).trim());
      u.lang = "en-US"; u.rate = rate; u.pitch = pitch;
      const vs = enVoices(); if (vs.length) u.voice = vs[Math.min(voice, vs.length - 1)];
      let done = false; const fin = () => { if (!done) { done = true; ok(); } };
      u.onend = fin; u.onerror = fin; setTimeout(fin, 4000 + String(text).length * 140);
      speechSynthesis.speak(u);
    });
  }
  const normEn = (s) => String(s || "").toLowerCase().replace(/[’`]/g, "'").replace(/[^a-z0-9' ]+/g, " ").replace(/\s+/g, " ").trim();
  function levSim(a, b) {
    if (a === b) return 1; if (!a || !b) return 0;
    const d = Array.from({ length: b.length + 1 }, (_, j) => j);
    for (let i = 1; i <= a.length; i++) {
      let prev = d[0]; d[0] = i;
      for (let j = 1; j <= b.length; j++) { const t = d[j]; d[j] = Math.min(d[j] + 1, d[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1)); prev = t; }
    }
    return 1 - d[b.length] / Math.max(a.length, b.length);
  }
  function wordSim(target, heard) {
    const x = normEn(target).split(" "), y = normEn(heard).split(" ");
    const dp = Array.from({ length: x.length + 1 }, () => new Array(y.length + 1).fill(0));
    for (let i = 1; i <= x.length; i++) for (let j = 1; j <= y.length; j++)
      dp[i][j] = levSim(x[i - 1], y[j - 1]) > 0.75 ? dp[i - 1][j - 1] + 1 : Math.max(dp[i - 1][j], dp[i][j - 1]);
    return dp[x.length][y.length] / Math.max(x.length, y.length);
  }
  const speechScore = (target, alts) => Math.max(0, ...alts.map((h) => (normEn(target).includes(" ") ? wordSim(target, h) : levSim(normEn(target), normEn(h)))));
  function listenEn() {
    return new Promise((ok, no) => {
      if (!SRec) return no(new Error("yok"));
      try { PR.rec?.abort(); } catch (_) {}
      const r = new SRec(); PR.rec = r;
      r.lang = "en-US"; r.maxAlternatives = 5; r.interimResults = false; r.continuous = false;
      let got = null;
      r.onresult = (e) => { got = [...e.results[0]].map((x) => x.transcript); };
      r.onerror = (e) => no(new Error(e.error || "hata"));
      r.onend = () => { PR.rec = null; got ? ok(got) : no(new Error("no-speech")); };
      try { speechSynthesis.cancel(); } catch (_) {}
      r.start();
    });
  }
  const micErr = (e) => ({ "not-allowed": "Mikrofon izni verilmedi. Telefon ayarlarından izin verebilirsin.", "service-not-allowed": "Mikrofon izni verilmedi.", "no-speech": "Ses duyulmadı, tekrar dene.", "network": "Konuşma tanıma için internet gerekiyor.", "audio-capture": "Mikrofon bulunamadı." }[e.message] || "Dinleyemedim, tekrar dene.");
  // Konuşma tanıma yoksa: kaydet – dinle – kendin değerlendir
  async function recordClip(sec = 4) {
    const s = await navigator.mediaDevices.getUserMedia({ audio: true });
    const mr = new MediaRecorder(s), parts = [];
    mr.ondataavailable = (e) => parts.push(e.data);
    const done = new Promise((ok) => (mr.onstop = ok));
    mr.start(); setTimeout(() => mr.state !== "inactive" && mr.stop(), sec * 1000);
    await done; s.getTracks().forEach((t) => t.stop());
    return URL.createObjectURL(new Blob(parts, { type: mr.mimeType || "audio/webm" }));
  }
  const canRecord = () => !!(navigator.mediaDevices?.getUserMedia && window.MediaRecorder);
  function pratikAdd(kind, n = 1) { PR.log[kind] = (PR.log[kind] || 0) + n; }
  async function pratikFlush() {
    const add = PR.log; PR.log = {};
    if (!Object.keys(add).length) return;
    try {
      const st = (await Api.call("state_get", { key: "pratik" })) || {};
      const day = todayStr(), cur = { ...(st[day] || {}) }; delete cur.at;
      for (const [k, v] of Object.entries(add)) cur[k] = (cur[k] || 0) + v;
      await Api.call("state_merge", { key: "pratik", patch: { [day]: { ...cur, at: Date.now() } } });
    } catch (_) {}
  }
  const stars = (s) => (s >= 0.85 ? 3 : s >= 0.6 ? 2 : 1);
  const starHtml = (n) => `<span class="stars">${[1, 2, 3].map((i) => `<span class="${i <= n ? "on" : ""}">${ic("star")}</span>`).join("")}</span>`;

  function panePratik(pane, L) {
    const ws = L.kelimeler || [], ds = L.diyaloglar || [];
    const tts = "speechSynthesis" in window;
    const items = [
      ws.length >= 4 && tts && ["dinle", "headphones", "Dinle ve bul", "Kelimeyi dinle, anlamını seç."],
      ws.length >= 4 && tts && ["yaz", "pencil", "Dinle ve yaz", "Duyduğun kelimeyi yaz."],
      ws.length && ["soyle", "mic", "Söyle", SRec ? "Kelimeleri ve cümleleri sesli söyle, telefon dinlesin." : "Söyle, kaydet ve kendi sesini dinle."],
      ws.length >= 6 && ["eslestir", "shuffle", "Eşleştir", "İngilizce kelimeyle anlamını eşleştir."],
      ds.length && ["diyalog", "messages-square", "Diyalog", "Karşılıklı konuşmayı dinle, sonra bir rolü sen konuş."],
    ].filter(Boolean);
    pane.innerHTML = `<div class="row" style="gap:8px;margin-bottom:6px"><p class="muted small grow" style="margin:0">Test değil, alıştırma: puan yok, istediğin kadar tekrar edebilirsin.</p><button class="btn small" id="psoz">${ic("book-open")} Sözlük</button></div>
      <div class="pgrid">${items.map(([k, i, t, d]) => `<button class="card pitem" data-p="${k}"><span class="pic">${ic(i)}</span><b>${t}</b><span class="muted small">${d}</span></button>`).join("")}</div>`;
    pane.querySelector("#psoz").onclick = () => sozluk("");
    pane.querySelectorAll("[data-p]").forEach((b) => (b.onclick = () => {
      const k = b.dataset.p, back = () => { pratikFlush(); panePratik(pane, L); };
      ({ dinle: prDinle, yaz: prYaz, soyle: prSoyle, eslestir: prEslestir, diyalog: prDiyalog })[k](pane, L, back);
    }));
  }
  const prHead = (t, back) => `<div class="row" style="margin-bottom:8px"><button class="btn ghost small" data-pb>‹ Pratik</button><b class="grow" style="text-align:center">${t}</b><span id="pcount" class="muted small"></span></div>`;
  const bindBack = (pane, back) => (pane.querySelector("[data-pb]").onclick = () => { try { PR.rec?.abort(); speechSynthesis.cancel(); } catch (_) {} back(); });
  function prEnd(pane, L, back, msg, again) {
    pratikFlush();
    pane.innerHTML = `<div class="card pc pdone"><div class="big">${ic("sparkles")}</div><h2>${msg}</h2>
      <div class="row" style="justify-content:center;gap:8px"><button class="btn" id="pa">${ic("rotate-ccw")} Tekrar</button><button class="btn primary" id="pb">Pratik menüsü</button></div></div>`;
    pane.querySelector("#pa").onclick = again; pane.querySelector("#pb").onclick = back;
  }

  function prDinle(pane, L, back) {
    const ws = L.kelimeler, rounds = shuffle(ws).slice(0, Math.min(10, ws.length));
    let i = 0, ok = 0;
    const step = () => {
      if (i >= rounds.length) return prEnd(pane, L, back, `${rounds.length} kelimeden ${ok} tanesini doğru buldun.`, () => prDinle(pane, L, back));
      const w = rounds[i], opts = shuffle([w, ...shuffle(ws.filter((x) => x !== w && x.tr !== w.tr)).slice(0, 3)]);
      pane.innerHTML = prHead("Dinle ve bul", back) + `<div class="card pc">
        <div class="row" style="justify-content:center;gap:8px"><button class="btn primary big" id="pl">${ic("volume-2")} Dinle</button><button class="btn" id="ps">Yavaş</button></div>
        <div id="pw" class="pword" hidden></div></div>
        <div class="stack popts">${opts.map((o, k) => `<button class="btn opt" data-o="${k}">${esc(o.tr)}</button>`).join("")}</div>`;
      bindBack(pane, back); pane.querySelector("#pcount").textContent = `${i + 1}/${rounds.length}`;
      const play = (r) => sayEnP(w.en, { rate: r });
      pane.querySelector("#pl").onclick = () => play(0.9); pane.querySelector("#ps").onclick = () => play(0.55);
      play(0.9);
      pane.querySelectorAll("[data-o]").forEach((b) => (b.onclick = () => {
        const right = opts[+b.dataset.o] === w;
        pane.querySelectorAll("[data-o]").forEach((x) => { x.disabled = true; if (opts[+x.dataset.o] === w) x.classList.add("good"); });
        if (!right) b.classList.add("bad"); else ok++;
        beep(right); pratikAdd("dinle");
        const pw = pane.querySelector("#pw"); pw.hidden = false; pw.innerHTML = `<b lang="en">${esc(w.en)}</b> — ${esc(w.tr)}${w.ex ? `<div class="muted small" lang="en">${esc(w.ex)}</div>` : ""}`;
        setTimeout(() => { i++; step(); }, right ? 1300 : 2600);
      }));
    };
    step();
  }

  function prYaz(pane, L, back) {
    const ws = L.kelimeler.filter((w) => !/\s/.test(w.en) || w.en.length <= 14), rounds = shuffle(ws).slice(0, Math.min(8, ws.length));
    let i = 0, ok = 0;
    const step = () => {
      if (i >= rounds.length) return prEnd(pane, L, back, `${rounds.length} kelimeden ${ok} tanesini doğru yazdın.`, () => prYaz(pane, L, back));
      const w = rounds[i]; let tries = 0;
      pane.innerHTML = prHead("Dinle ve yaz", back) + `<div class="card pc">
        <div class="row" style="justify-content:center;gap:8px"><button class="btn primary big" id="pl">${ic("volume-2")} Dinle</button><button class="btn" id="ps">Yavaş</button></div>
        <p class="muted small">İpucu: ${esc(w.tr)} · ${w.en.length} harf</p>
        <input id="pin" class="pinput" lang="en" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="Duyduğunu yaz">
        <div id="pf" class="pfb"></div>
        <div class="row" style="justify-content:center;gap:8px;margin-top:10px"><button class="btn ghost" id="pg">Bilmiyorum</button><button class="btn primary" id="pc">${ic("check")} Kontrol et</button></div></div>`;
      bindBack(pane, back); pane.querySelector("#pcount").textContent = `${i + 1}/${rounds.length}`;
      const inp = pane.querySelector("#pin"), fb = pane.querySelector("#pf");
      const play = (r) => sayEnP(w.en, { rate: r });
      pane.querySelector("#pl").onclick = () => play(0.9); pane.querySelector("#ps").onclick = () => play(0.5);
      play(0.9); setTimeout(() => inp.focus(), 50);
      const next = (d) => setTimeout(() => { i++; step(); }, d);
      const reveal = (cls, msg) => { fb.className = "pfb " + cls; fb.innerHTML = msg; inp.disabled = true; pane.querySelector("#pc").disabled = true; pane.querySelector("#pg").disabled = true; };
      const check = () => {
        const a = normEn(inp.value), t = normEn(w.en); if (!a) return;
        tries++; pratikAdd("yaz");
        if (a === t) { ok++; beep(true); reveal("good", `${ic("check")} Doğru: <b lang="en">${esc(w.en)}</b>`); return next(1300); }
        if (levSim(a, t) >= 0.75 && tries < 2) { beep(false); fb.className = "pfb warn"; fb.textContent = "Çok yaklaştın! Bir harf ya da iki harf farklı, tekrar dinle."; inp.select(); return; }
        beep(false); reveal("bad", `Doğrusu: <b lang="en">${esc(w.en)}</b> (sen: ${esc(inp.value)})`); next(2600);
      };
      pane.querySelector("#pc").onclick = check;
      inp.onkeydown = (e) => { if (e.key === "Enter") check(); };
      pane.querySelector("#pg").onclick = () => { pratikAdd("yaz"); reveal("bad", `Doğrusu: <b lang="en">${esc(w.en)}</b>`); play(0.7); next(2600); };
    };
    step();
  }

  function prSoyle(pane, L, back) {
    const ws = L.kelimeler || [];
    const list = [...shuffle(ws).slice(0, 6).map((w) => ({ en: w.en, tr: w.tr })), ...shuffle(ws.filter((w) => w.ex)).slice(0, 4).map((w) => ({ en: w.ex, tr: "Örnek cümle" }))];
    let i = 0; const best = {};
    const step = () => {
      if (i >= list.length) {
        const n = Object.values(best).filter((s) => s >= 0.85).length;
        return prEnd(pane, L, back, SRec ? `${list.length} ifadeden ${n} tanesini çok iyi söyledin.` : "Tebrikler, hepsini söyledin!", () => prSoyle(pane, L, back));
      }
      const it = list[i];
      pane.innerHTML = prHead("Söyle", back) + `<div class="card pc">
        <div class="psay" lang="en">${esc(it.en)}</div><div class="muted small">${esc(it.tr)}</div>
        <div class="row" style="justify-content:center;gap:8px;margin-top:12px">
          <button class="btn" id="pl">${ic("volume-2")} Önce dinle</button>
          <button class="btn primary big mic" id="pm">${ic("mic")} ${SRec ? "Söyle" : "Kaydet"}</button></div>
        <div id="pf" class="pfb"></div>
        <div class="row" style="justify-content:space-between;margin-top:12px"><button class="btn ghost" id="pp" ${i ? "" : "disabled"}>‹ Önceki</button><button class="btn" id="pn">Sonraki ›</button></div></div>`;
      bindBack(pane, back); pane.querySelector("#pcount").textContent = `${i + 1}/${list.length}`;
      const fb = pane.querySelector("#pf"), mic = pane.querySelector("#pm");
      pane.querySelector("#pl").onclick = () => sayEnP(it.en, { rate: 0.85 });
      pane.querySelector("#pp").onclick = () => { i--; step(); };
      pane.querySelector("#pn").onclick = () => { i++; step(); };
      if (SRec) mic.onclick = async () => {
        mic.disabled = true; mic.classList.add("live"); fb.className = "pfb"; fb.textContent = "Dinliyorum… şimdi söyle.";
        try {
          const alts = await listenEn(); const s = speechScore(it.en, alts), n = stars(s);
          best[i] = Math.max(best[i] || 0, s); pratikAdd("konus"); beep(n >= 2);
          fb.className = "pfb " + (n === 3 ? "good" : n === 2 ? "warn" : "bad");
          fb.innerHTML = `${starHtml(n)} <b>${n === 3 ? "Harika!" : n === 2 ? "İyi, bir daha dene." : "Tekrar dinle ve dene."}</b><div class="muted small">Duyduğum: <i lang="en">${esc(alts[0])}</i></div>`;
          if (n === 3) setTimeout(() => { if (pane.querySelector("#pm") === mic) { i++; step(); } }, 1800);
        } catch (e) { fb.className = "pfb bad"; fb.textContent = micErr(e); }
        mic.disabled = false; mic.classList.remove("live");
      };
      else if (canRecord()) mic.onclick = async () => {
        mic.disabled = true; mic.classList.add("live"); fb.className = "pfb"; fb.textContent = "Kaydediyorum (4 sn)… şimdi söyle.";
        try {
          const url = await recordClip(4); pratikAdd("konus");
          fb.innerHTML = `<audio src="${url}" controls></audio><div class="row" style="justify-content:center;gap:8px;margin-top:6px"><button class="btn small" id="pr2">${ic("volume-2")} Doğrusu</button></div><div class="muted small">Kendi sesinle doğrusunu karşılaştır.</div>`;
          fb.querySelector("#pr2").onclick = () => sayEnP(it.en, { rate: 0.85 });
        } catch (_) { fb.className = "pfb bad"; fb.textContent = "Mikrofon açılamadı. İzin vermen gerekiyor."; }
        mic.disabled = false; mic.classList.remove("live");
      };
      else { mic.hidden = true; fb.textContent = "Bu telefonda mikrofon kullanılamıyor; dinleyip yüksek sesle tekrar et."; }
    };
    step();
  }

  function prEslestir(pane, L, back) {
    const ws = shuffle(L.kelimeler).slice(0, 6);
    const left = shuffle(ws), right = shuffle(ws);
    let sel = null, done = 0, miss = 0; const t0 = Date.now();
    pane.innerHTML = prHead("Eşleştir", back) + `<div class="match"><div class="stack">${left.map((w, k) => `<button class="btn mt" data-l="${k}" lang="en">${esc(w.en)}</button>`).join("")}</div>
      <div class="stack">${right.map((w, k) => `<button class="btn mt" data-r="${k}">${esc(w.tr)}</button>`).join("")}</div></div>`;
    bindBack(pane, back);
    const cnt = () => (pane.querySelector("#pcount").textContent = `${done}/${ws.length}`); cnt();
    pane.querySelectorAll("[data-l]").forEach((b) => (b.onclick = () => {
      pane.querySelectorAll("[data-l]").forEach((x) => x.classList.remove("sel")); b.classList.add("sel"); sel = +b.dataset.l; sayEnP(left[sel].en);
    }));
    pane.querySelectorAll("[data-r]").forEach((b) => (b.onclick = () => {
      if (sel === null) return toast("Önce soldan İngilizce kelimeyi seç");
      const lb = pane.querySelector(`[data-l="${sel}"]`);
      if (left[sel] === right[+b.dataset.r]) {
        lb.disabled = b.disabled = true; lb.classList.remove("sel"); lb.classList.add("good"); b.classList.add("good"); beep(true); done++; cnt(); sel = null; pratikAdd("eslestir");
        if (done === ws.length) setTimeout(() => prEnd(pane, L, back, `Hepsini eşleştirdin! ${Math.round((Date.now() - t0) / 1000)} saniye, ${miss} hata.`, () => prEslestir(pane, L, back)), 600);
      } else { miss++; beep(false); b.classList.add("bad"); setTimeout(() => b.classList.remove("bad"), 500); }
    }));
  }

  function prDiyalog(pane, L, back) {
    const ds = L.diyaloglar;
    const pick = (d) => {
      pane.innerHTML = prHead(esc(d.baslik), back) + `<div class="card"><div class="dlg">${d.satirlar.map((l, k) => `<div class="dl ${l.k}" data-k="${k}"><span class="who">${l.k}</span><div><div lang="en">${esc(l.en)}</div><div class="muted small tr" hidden>${esc(l.tr)}</div></div></div>`).join("")}</div>
        <label class="row small" style="gap:6px;margin-top:8px"><input type="checkbox" id="ptr"> Türkçesini göster</label></div>
        <div class="row" style="gap:8px;flex-wrap:wrap"><button class="btn primary" id="pall">${ic("play")} Hepsini dinle</button>
        ${SRec ? `<button class="btn" data-role="A">${ic("mic")} A rolünü ben konuşayım</button><button class="btn" data-role="B">${ic("mic")} B rolünü ben konuşayım</button>` : ""}</div>
        <div id="pf" class="pfb"></div>`;
      bindBack(pane, ds.length > 1 ? () => prDiyalog(pane, L, back) : back);
      const rows = [...pane.querySelectorAll(".dl")];
      pane.querySelector("#ptr").onchange = (e) => pane.querySelectorAll(".tr").forEach((x) => (x.hidden = !e.target.checked));
      rows.forEach((r) => (r.onclick = () => { const l = d.satirlar[+r.dataset.k]; sayEnP(l.en, { voice: l.k === "A" ? 0 : 1, pitch: l.k === "A" ? 1 : 1.15 }); }));
      let stop = false;
      const hi = (k) => rows.forEach((r, j) => r.classList.toggle("now", j === k));
      pane.querySelector("#pall").onclick = async () => {
        stop = false;
        for (let k = 0; k < d.satirlar.length && !stop && pane.contains(rows[0]); k++) {
          hi(k); const l = d.satirlar[k]; await sayEnP(l.en, { voice: l.k === "A" ? 0 : 1, pitch: l.k === "A" ? 1 : 1.15, rate: 0.85 });
        }
        hi(-1); pratikAdd("diyalog");
      };
      pane.querySelectorAll("[data-role]").forEach((b) => (b.onclick = async () => {
        const me = b.dataset.role, fb = pane.querySelector("#pf"); let sum = 0, n = 0;
        pane.querySelectorAll("button").forEach((x) => (x.disabled = true)); pane.querySelector("[data-pb]").disabled = false;
        for (let k = 0; k < d.satirlar.length && pane.contains(rows[0]); k++) {
          hi(k); const l = d.satirlar[k];
          if (l.k !== me) { fb.className = "pfb"; fb.textContent = ""; await sayEnP(l.en, { voice: l.k === "A" ? 0 : 1, pitch: 1.1, rate: 0.85 }); continue; }
          let s = 0;
          for (let t = 0; t < 2 && s < 0.6; t++) {
            fb.className = "pfb"; fb.innerHTML = `${ic("mic")} Sıra sende${t ? " (bir daha)" : ""}: <b lang="en">${esc(l.en)}</b>`;
            try { const alts = await listenEn(); s = Math.max(s, speechScore(l.en, alts)); fb.className = "pfb " + (s >= 0.6 ? "good" : "warn"); fb.innerHTML = `${starHtml(stars(s))} <span class="muted small">Duyduğum: <i lang="en">${esc(alts[0])}</i></span>`; }
            catch (e) { fb.className = "pfb bad"; fb.textContent = micErr(e); if (/not-allowed|network|audio/.test(e.message)) { k = 99; break; } }
            await new Promise((r) => setTimeout(r, 900));
          }
          sum += s; n++; pratikAdd("konus");
        }
        hi(-1); pratikAdd("diyalog");
        pane.querySelectorAll("button").forEach((x) => (x.disabled = false));
        if (n) { const avg = sum / n; fb.className = "pfb " + (avg >= 0.85 ? "good" : avg >= 0.6 ? "warn" : "bad"); fb.innerHTML = `${starHtml(stars(avg))} <b>${avg >= 0.85 ? "Süper konuştun!" : avg >= 0.6 ? "Güzel! Bir tur daha dene." : "Önce dinle, sonra tekrar dene."}</b>`; }
        pratikFlush();
      }));
    };
    if (ds.length === 1) return pick(ds[0]);
    pane.innerHTML = prHead("Diyalog", back) + `<div class="stack">${ds.map((d, k) => `<button class="card pitem row" data-d="${k}">${ic("messages-square")} <b class="grow">${esc(d.baslik)}</b><span class="muted small">${d.satirlar.length} satır</span></button>`).join("")}</div>`;
    bindBack(pane, back);
    pane.querySelectorAll("[data-d]").forEach((b) => (b.onclick = () => pick(ds[+b.dataset.d])));
  }

  // ---------------------------------------------------------- İngilizce sözlük (Wiktionary tanımları + Türkçe karşılık)
  // Tanım/okunuş: dictionaryapi.dev (Wiktionary, CC BY-SA) · Türkçe: ders kelimeleri + MyMemory çevirisi · daha fazlası: Cambridge, Tureng
  const SOZ_POS = { noun: "isim", verb: "fiil", adjective: "sıfat", adverb: "zarf", pronoun: "zamir", preposition: "edat", conjunction: "bağlaç", interjection: "ünlem", determiner: "belirteç", phrase: "kalıp" };
  const sozKey = (w) => normEn(w).slice(0, 40);
  const lsGet = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch (_) { return d; } };
  const lsSet = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (_) {} };
  async function loadSoz() { try { S.soz = (await Api.call("state_get", { key: "sozluk" })) || {}; } catch (_) { S.soz = S.soz || {}; } }
  function lessonWord(w) {
    const k = sozKey(w);
    for (const [code, L] of Object.entries(S.bundle.lessons)) for (const x of L.kelimeler || []) if (sozKey(x.en) === k) return { ...x, code };
    return null;
  }
  async function sozLookup(word) {
    const k = sozKey(word), cache = lsGet("cr.soz.cache", {});
    if (cache[k] && Date.now() - cache[k].t < 30 * 864e5) return cache[k].r;
    const ctl = (ms) => { const c = new AbortController(); setTimeout(() => c.abort(), ms); return c.signal; };
    const [dict, tr] = await Promise.all([
      fetch(`https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(k)}`, { signal: ctl(8000) }).then((r) => (r.ok ? r.json() : r.status === 404 ? [] : Promise.reject(new Error("net")))).catch((e) => (e.message === "net" || e.name === "AbortError" || e instanceof TypeError ? null : [])),
      fetch(`https://api.mymemory.translated.net/get?q=${encodeURIComponent(k)}&langpair=en|tr`, { signal: ctl(8000) }).then((r) => r.json()).catch(() => null),
    ]);
    if (dict === null && tr === null) throw new Error("çevrimdışı");
    const e = Array.isArray(dict) ? dict : [];
    const audio = e.flatMap((x) => x.phonetics || []).map((p) => p.audio).find((a) => a && /-us\.mp3$/.test(a)) || e.flatMap((x) => x.phonetics || []).map((p) => p.audio).find(Boolean) || "";
    const phon = e.map((x) => x.phonetic).find(Boolean) || e.flatMap((x) => x.phonetics || []).map((p) => p.text).find(Boolean) || "";
    const means = [];
    for (const x of e) for (const m of x.meanings || []) {
      let g = means.find((y) => y.pos === m.partOfSpeech); if (!g) means.push((g = { pos: m.partOfSpeech, defs: [], syn: [] }));
      for (const d of m.definitions || []) if (g.defs.length < 3) g.defs.push({ d: d.definition, ex: d.example || "" });
      g.syn.push(...(m.synonyms || []));
    }
    means.forEach((g) => (g.syn = [...new Set(g.syn)].slice(0, 5)));
    const trs = [];
    const add = (t) => { t = String(t || "").trim().replace(/\s+/g, " ").replace(/[.!]$/, ""); if (!t || t.length > 40 || /[<>{}\d]/.test(t) || t.toLowerCase() === k || trs.some((y) => y.toLowerCase() === t.toLowerCase())) return; trs.push(t); };
    add(tr?.responseData?.translatedText);
    for (const m of (tr?.matches || []).sort((a, b) => (b.quality || 0) - (a.quality || 0))) if (trs.length < 4) add(m.translation);
    const r = { word: e[0]?.word || k, phon, audio, means: means.slice(0, 4), tr: trs.slice(0, 4), found: e.length > 0 };
    if (r.found || r.tr.length) { const keys = Object.keys(cache); if (keys.length > 300) delete cache[keys[0]]; cache[k] = { t: Date.now(), r }; lsSet("cr.soz.cache", cache); }
    return r;
  }
  function sozluk(word) { go("sozluk", { q: word || "" }); }
  async function viewSozluk(v) {
    await loadSoz();
    const recent = lsGet("cr.soz.son", []);
    const mine = Object.entries(S.soz).filter(([, x]) => x && !x.del).sort((a, b) => b[1].at - a[1].at);
    v.innerHTML = `<button class="btn ghost back" data-back>‹ Geri</button><h1>${ic("book-open")} İngilizce sözlük</h1>
      <form id="sf" class="row" style="gap:8px"><input id="sq" class="grow" lang="en" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="İngilizce kelime yaz… (ör. friendly)" value="${esc(S.route.q || "")}">
        <button class="btn primary">${ic("search")} Ara</button>${SRec ? `<button type="button" class="btn" id="smic" title="Söyleyerek ara">${ic("mic")}</button>` : ""}</form>
      <div id="sres" style="margin-top:12px"></div>
      <div id="sext"></div>`;
    v.querySelector("[data-back]").onclick = () => goBack("words");
    const res = v.querySelector("#sres"), ext = v.querySelector("#sext"), inp = v.querySelector("#sq");
    const showExtras = () => {
      ext.innerHTML = `${recent.length ? `<h2>Son aramalar</h2><div class="row" style="flex-wrap:wrap;gap:6px">${recent.map((w) => `<button class="btn small" data-w="${esc(w)}" lang="en">${esc(w)}</button>`).join("")}</div>` : ""}
        ${mine.length ? `<h2>Sözlükten deftere eklediklerim (${mine.length})</h2><div class="stack">${mine.slice(0, 30).map(([k, x]) => `<div class="card row small"><button class="btn ghost small" data-say="${esc(x.en)}">${ic("volume-2")}</button><span class="grow"><b lang="en">${esc(x.en)}</b> — ${esc(x.tr)}</span><button class="btn ghost small" data-w="${esc(x.en)}">${ic("search")}</button></div>`).join("")}</div>` : ""}
        <p class="muted small" style="margin-top:14px">İngilizce tanımlar ve okunuş: Wiktionary (CC BY-SA) · Türkçe karşılıklar: ders kelimeleri ve MyMemory çevirisi. İnternet gerekir; aradığın kelimeler telefonda saklanır.</p>`;
      ext.querySelectorAll("[data-w]").forEach((b) => (b.onclick = () => { inp.value = b.dataset.w; run(); }));
      ext.querySelectorAll("[data-say]").forEach((b) => (b.onclick = () => sayEnP(b.dataset.say)));
    };
    const run = async () => {
      const q = inp.value.trim(); if (!q) return;
      if (!/^[a-zA-Z][a-zA-Z '’-]{0,38}$/.test(q)) { res.innerHTML = `<div class="card empty">Lütfen yalnız İngilizce harflerle bir kelime yaz.</div>`; return; }
      S.route.q = q;
      res.innerHTML = `<div class="card muted">Aranıyor…</div>`;
      const own = lessonWord(q);
      let r;
      try { r = await sozLookup(q); }
      catch (_) { r = null; }
      if (!v.isConnected) return;
      if (!r && !own) { res.innerHTML = `<div class="card empty">İnternet bağlantısı yok gibi. Bağlanınca tekrar dene.</div>`; return; }
      r = r || { word: q, phon: "", audio: "", means: [], tr: [], found: false };
      const trs = [...new Set([...(own ? [own.tr] : []), ...(r.found ? r.tr : [])])].slice(0, 5);
      if (!r.found && !own) { res.innerHTML = `<div class="card empty">“${esc(q)}” bulunamadı. Yazımı kontrol et.</div>`; return; }
      const nr = [r.word, ...recent.filter((x) => sozKey(x) !== sozKey(r.word))].slice(0, 12); lsSet("cr.soz.son", nr); recent.splice(0, recent.length, ...nr);
      const key = sozKey(r.word), saved = S.soz[key] && !S.soz[key].del;
      const ex = own?.ex || r.means.flatMap((g) => g.defs).map((d) => d.ex).find(Boolean) || "";
      res.innerHTML = `<div class="card soz">
        <div class="row" style="gap:8px;align-items:center"><h2 style="margin:0" lang="en" class="grow">${esc(r.word)} ${r.phon ? `<span class="muted small">${esc(r.phon)}</span>` : ""}</h2>
          <button class="btn" id="sp">${ic("volume-2")}</button>${SRec ? `<button class="btn" id="sm" title="Sen söyle">${ic("mic")}</button>` : ""}</div>
        <div id="smf" class="pfb"></div>
        ${trs.length ? `<div class="sozt"><b>Türkçesi:</b> ${trs.map(esc).join(", ")}${own ? ` <span class="badge">${esc(S.bundle.lessons[own.code]?.baslik || "")} ünitesinde</span>` : ""}</div>` : ""}
        ${r.means.map((g) => `<div class="sozm"><span class="badge">${esc(SOZ_POS[g.pos] || g.pos)}</span><ol>${g.defs.map((d) => `<li lang="en">${esc(d.d)}${d.ex ? `<div class="muted small"><i>“${esc(d.ex)}”</i> <button class="btn ghost small" data-sx="${esc(d.ex)}">${ic("volume-2")}</button></div>` : ""}</li>`).join("")}</ol>${g.syn.length ? `<div class="small muted">Eş anlamlılar: ${g.syn.map((s) => `<a href="#" data-w2="${esc(s)}" lang="en">${esc(s)}</a>`).join(", ")}</div>` : ""}</div>`).join("")}
        <div class="row" style="gap:8px;flex-wrap:wrap;margin-top:10px">
          <button class="btn ${saved ? "" : "primary"}" id="sadd" ${saved || !trs.length ? "disabled" : ""}>${ic(saved ? "check" : "book-plus")} ${saved ? "Defterde" : "Kelime defterime ekle"}</button>
          <a class="btn ghost" href="https://dictionary.cambridge.org/dictionary/english-turkish/${encodeURIComponent(key.replace(/ /g, "-"))}" target="_blank" rel="noopener">Cambridge</a>
          <a class="btn ghost" href="https://tureng.com/tr/turkce-ingilizce/${encodeURIComponent(key)}" target="_blank" rel="noopener">Tureng</a></div></div>`;
      const play = () => { if (r.audio) { const a = new Audio(r.audio); a.play().catch(() => sayEnP(r.word)); } else sayEnP(r.word); };
      res.querySelector("#sp").onclick = play;
      res.querySelectorAll("[data-sx]").forEach((b) => (b.onclick = () => sayEnP(b.dataset.sx)));
      res.querySelectorAll("[data-w2]").forEach((a) => (a.onclick = (e) => { e.preventDefault(); inp.value = a.dataset.w2; run(); }));
      const sm = res.querySelector("#sm");
      if (sm) sm.onclick = async () => {
        const fb = res.querySelector("#smf"); sm.classList.add("live"); fb.className = "pfb"; fb.textContent = "Dinliyorum… şimdi söyle.";
        try { const alts = await listenEn(); const s = speechScore(r.word, alts), n = stars(s); pratikAdd("konus"); pratikFlush(); beep(n >= 2); fb.className = "pfb " + (n === 3 ? "good" : n === 2 ? "warn" : "bad"); fb.innerHTML = `${starHtml(n)} <span class="muted small">Duyduğum: <i lang="en">${esc(alts[0])}</i></span>`; }
        catch (e) { fb.className = "pfb bad"; fb.textContent = micErr(e); }
        sm.classList.remove("live");
      };
      res.querySelector("#sadd").onclick = async () => {
        const ent = { en: r.word, tr: trs.slice(0, 2).join(", "), ex, at: Date.now() };
        await Api.call("state_merge", { key: "sozluk", patch: { [key]: ent } });
        await Api.call("state_merge", { key: "cards", patch: { ["s:" + key]: { b: 0, d: todayStr(), at: Date.now() } } });
        S.soz[key] = ent; toast("Kelime defterine eklendi"); run(); showExtras();
      };
      showExtras();
      play();
    };
    v.querySelector("#sf").onsubmit = (e) => { e.preventDefault(); inp.blur(); run(); };
    const sm = v.querySelector("#smic");
    if (sm) sm.onclick = async () => {
      sm.classList.add("live");
      try { const alts = await listenEn(); inp.value = (alts[0] || "").split(" ").slice(0, 3).join(" "); run(); } catch (e) { toast(micErr(e)); }
      sm.classList.remove("live");
    };
    showExtras();
    if (S.route.q) run(); else inp.focus();
  }

  // ---------------------------------------------------------- Mini oyunlar (Faz I-52): görevler bitince açılır, günde 15 dk
  const OYUN_DK = 15; // ikon listesi: ic("zap") ic("spell-check") ic("brain")
  const OYUNLAR = [
    ["sprint", "zap", "İşlem Sprinti", "60 saniyede kaç işlem yapabilirsin?"],
    ["asmaca", "spell-check", "Kelime Asmaca", "İngilizce kelimeyi harf harf bul."],
    ["hafiza", "brain", "Kavram Hafızası", "Kartları çevir, kavramı anlamıyla eşleştir."],
  ];
  async function oyunState() { try { return (await Api.call("state_get", { key: "oyun" })) || {}; } catch (_) { return {}; } }
  async function oyunDurum() {
    const t = todayStr();
    const [tasks, hw, used, st] = await Promise.all([Api.call("tasks", { from: t, to: t }).catch(() => []), Api.call("homework_list").catch(() => []),
      Api.call("usage_today").catch(() => 0), oyunState()]);
    const left = tasks.filter((x) => x.progress?.status !== "bitti").length;
    const hwLate = hw.filter((h) => !h.done_at && h.due_date <= t).length;
    const studyMin = Math.floor((used || 0) / 60);
    let why = "";
    if (tasks.length && left) why = `Önce bugünkü görevlerini bitir (${left} görev kaldı).`;
    else if (!tasks.length && studyMin < 20) why = `Bugün görev yok; oyunlar 20 dk çalıştıktan sonra açılır (şu an ${studyMin} dk).`;
    else if (hwLate) why = `Teslimi bugün olan ${hwLate} ödevini bitirdiğinde açılır.`;
    const playedSec = st[t]?.sec || 0, kalan = Math.max(0, OYUN_DK * 60 - playedSec);
    return { open: !why && kalan > 0, why: why || (kalan ? "" : "Bugünkü oyun süren doldu, yarın görüşürüz!"), kalan, st };
  }
  async function renderOyunCard(el) {
    const d = await oyunDurum();
    if (!el.isConnected) return;
    el.innerHTML = `<div class="card row oyuncard ${d.open ? "on" : ""}"><span class="pic">${ic(d.open ? "gamepad-2" : "lock")}</span><span class="grow"><b>Oyun alanı</b><br>
      <span class="muted small">${d.open ? `Açıldı! Bugün ${Math.ceil(d.kalan / 60)} dk oyun hakkın var.` : esc(d.why)}</span></span>
      <button class="btn ${d.open ? "primary" : ""}" id="oyunbtn" ${d.open ? "" : "disabled"}>Oyna</button></div>`;
    el.querySelector("#oyunbtn").onclick = () => go("oyun");
  }
  const OY = { t0: 0, timer: null };
  function oyunTick(stop) {
    if (OY.t0) { const sec = Math.round((Date.now() - OY.t0) / 1000); OY.t0 = stop ? 0 : Date.now(); if (sec > 0) oyunSave({ sec }); }
    if (stop) { clearInterval(OY.timer); OY.timer = null; }
  }
  async function oyunSave({ sec = 0, game, score }) {
    const t = todayStr(), st = await oyunState(), day = { ...(st[t] || {}) }, patch = {};
    delete day.at; day.sec = (day.sec || 0) + sec; if (game) day[game] = (day[game] || 0) + 1;
    patch[t] = { ...day, at: Date.now() };
    if (game && score != null && score > (st["rekor_" + game]?.s || 0)) patch["rekor_" + game] = { s: score, at: Date.now() };
    await Api.call("state_merge", { key: "oyun", patch }).catch(() => {});
    return !!patch["rekor_" + game];
  }
  async function viewOyun(v) {
    const d = await oyunDurum();
    v.innerHTML = `<button class="btn ghost back" data-back>‹ Bugün</button><h1>${ic("gamepad-2")} Oyun alanı</h1>
      <p class="sub" id="oyleft">${d.open ? `Kalan süre: ${Math.ceil(d.kalan / 60)} dk` : esc(d.why)}</p><div id="opane"></div>`;
    v.querySelector("[data-back]").onclick = () => { oyunTick(true); goBack("today"); };
    const pane = v.querySelector("#opane");
    if (!d.open) { pane.innerHTML = `<div class="card empty">${ic("lock")} ${esc(d.why)}</div>`; return; }
    let kalan = d.kalan;
    OY.t0 = Date.now(); clearInterval(OY.timer);
    OY.timer = setInterval(() => {
      if (S.route.name !== "oyun") return oyunTick(true);
      if (document.hidden) { OY.t0 = Date.now(); return; }
      kalan -= 5; const el = document.getElementById("oyleft"); if (el) el.textContent = `Kalan süre: ${Math.max(0, Math.ceil(kalan / 60))} dk`;
      if (kalan <= 0) { oyunTick(true); pane.innerHTML = `<div class="card empty">${ic("clock")} Bugünkü oyun süren doldu. Yarın yeni hak!</div>`; }
      else if (Date.now() - OY.t0 > 30000) oyunTick(false);
    }, 5000);
    const menu = () => {
      const rek = (g) => d.st["rekor_" + g]?.s;
      pane.innerHTML = `<div class="pgrid">${OYUNLAR.map(([k, i, t, de]) => `<button class="card pitem" data-g="${k}"><span class="pic">${ic(i)}</span><b>${t}</b><span class="muted small">${de}</span>${rek(k) ? `<span class="badge">${ic("trophy")} rekor ${rek(k)}</span>` : ""}</button>`).join("")}</div>`;
      pane.querySelectorAll("[data-g]").forEach((b) => (b.onclick = () => ({ sprint: gSprint, asmaca: gAsmaca, hafiza: gHafiza })[b.dataset.g](pane, menu, d)));
    };
    menu();
  }
  async function oyunBitti(pane, menu, d, game, score, msg, again) {
    const rekor = await oyunSave({ game, score });
    if (rekor) d.st["rekor_" + game] = { s: score };
    beep(true);
    pane.innerHTML = `<div class="card pc pdone"><div class="big">${ic(rekor ? "trophy" : "party-popper")}</div><h2>${msg}</h2>${rekor ? `<p><b>Yeni rekor!</b></p>` : ""}
      <div class="row" style="justify-content:center;gap:8px"><button class="btn" id="ga">${ic("rotate-ccw")} Tekrar</button><button class="btn primary" id="gm">Oyunlar</button></div></div>`;
    pane.querySelector("#ga").onclick = again; pane.querySelector("#gm").onclick = menu;
  }
  const rnd = (a, b) => a + Math.floor(Math.random() * (b - a + 1));
  function sprintSoru(lv) {
    const g = S.grade;
    const kinds = g >= 8 ? ["topla", "cikar", "carp", "bol", "us", "kok"] : g >= 7 ? ["topla", "cikar", "carp", "bol", "kesir"] : ["topla", "cikar", "carp", "bol"];
    const k = kinds[rnd(0, Math.min(kinds.length - 1, 1 + Math.floor(lv / 3)))];
    const r = (g >= 7) ? () => rnd(-12 - lv, 12 + lv) || 3 : () => rnd(1, 12 + lv * 2);
    let q, a;
    if (k === "topla") { const x = r(), y = r(); q = `${x} + ${y < 0 ? `(${y})` : y}`; a = x + y; }
    else if (k === "cikar") { const x = r(), y = r(); q = `${x} − ${y < 0 ? `(${y})` : y}`; a = x - y; }
    else if (k === "carp") { const x = r() % 13 || 2, y = rnd(2, 9) * (g >= 7 && Math.random() < 0.4 ? -1 : 1); q = `${x} × ${y < 0 ? `(${y})` : y}`; a = x * y; }
    else if (k === "bol") { const y = rnd(2, 9) * (g >= 7 && Math.random() < 0.4 ? -1 : 1), z = r() % 11 || 4; q = `${y * z} ÷ ${y < 0 ? `(${y})` : y}`; a = z; }
    else if (k === "kesir") { const p = rnd(2, 6), x = rnd(1, p - 1), y = rnd(1, p - 1); q = `${x}/${p} + ${y}/${p} = ?/${p}`; a = x + y; }
    else if (k === "us") { const b = rnd(-4, 5) || 2, e = rnd(0, 3); q = `${b < 0 ? `(${b})` : b}^${e}`; a = b ** e; }
    else { const x = rnd(2, 15); q = `√${x * x}`; a = x; }
    const opts = new Set([a]); while (opts.size < 4) opts.add(a + (rnd(1, 5) * (Math.random() < 0.5 ? -1 : 1)) + (Math.random() < 0.2 ? -2 * a : 0));
    return { q: q.replace("^", "<sup>").replace(/<sup>(\d)/, "<sup>$1</sup>"), a, opts: shuffle([...opts]) };
  }
  function gSprint(pane, menu, d) {
    let score = 0, combo = 0, n = 0; const end = Date.now() + 60000;
    pane.innerHTML = `<div class="row" style="margin-bottom:8px"><button class="btn ghost small" id="gx">‹ Oyunlar</button><span class="grow"></span><b id="gt">60</b>&nbsp;sn · <b id="gs">0</b>&nbsp;puan</div>
      <div class="card pc"><div class="sprintq" id="gq"></div><div class="muted small" id="gc">&nbsp;</div></div><div class="sgrid" id="go"></div>`;
    let stop = false;
    pane.querySelector("#gx").onclick = () => { stop = true; menu(); };
    const tick = setInterval(() => {
      const s = Math.max(0, Math.ceil((end - Date.now()) / 1000)); const el = pane.querySelector("#gt"); if (!el || stop) return clearInterval(tick);
      el.textContent = s; if (s <= 0) { clearInterval(tick); stop = true; oyunBitti(pane, menu, d, "sprint", score, `${n} işlemde ${score} puan!`, () => gSprint(pane, menu, d)); }
    }, 250);
    const next = () => {
      if (stop) return;
      const s = sprintSoru(Math.floor(n / 3)); n++;
      pane.querySelector("#gq").innerHTML = s.q;
      pane.querySelector("#go").innerHTML = s.opts.map((o) => `<button class="btn opt big" data-a="${o}">${o}</button>`).join("");
      pane.querySelectorAll("[data-a]").forEach((b) => (b.onclick = () => {
        if (stop) return;
        const ok = +b.dataset.a === s.a; beep(ok);
        if (ok) { combo++; score += 1 + Math.floor(combo / 5); } else combo = 0;
        pane.querySelector("#gs").textContent = score;
        pane.querySelector("#gc").textContent = ok ? (combo >= 5 ? `Seri ×${combo}! +${1 + Math.floor(combo / 5)}` : " ") : `Doğrusu ${s.a}`;
        next();
      }));
    };
    next();
  }
  function gAsmaca(pane, menu, d) {
    const pool = Object.entries(S.bundle.lessons).filter(([k]) => k.startsWith("ENG") && S.index[k]?.grade <= S.grade)
      .flatMap(([, L]) => L.kelimeler || []).filter((w) => /^[a-z]{4,10}$/i.test(w.en));
    if (!pool.length) { pane.innerHTML = `<div class="card empty">Kelime bulunamadı.</div>`; return; }
    let round = 0, total = 0;
    const play = () => {
      const w = pool[rnd(0, pool.length - 1)], word = w.en.toLowerCase(); const got = new Set(); let miss = 0; const MAX = 6;
      const draw = () => {
        const shown = [...word].map((c) => (got.has(c) ? c : "_")).join(" ");
        const won = [...word].every((c) => got.has(c)), lost = miss >= MAX;
        pane.innerHTML = `<div class="row" style="margin-bottom:8px"><button class="btn ghost small" id="gx">‹ Oyunlar</button><span class="grow"></span>Tur ${round + 1}/5 · <b>${total}</b>&nbsp;puan</div>
          <div class="card pc"><div class="hearts">${Array.from({ length: MAX }, (_, i) => `<span class="${i < MAX - miss ? "on" : ""}">${ic("heart")}</span>`).join("")}</div>
          <div class="hangw" lang="en">${shown}</div><div class="muted">İpucu: ${esc(w.tr)}</div>
          ${won || lost ? `<p class="${won ? "good" : "bad"}"><b>${won ? "Buldun!" : "Bulamadın."}</b> <span lang="en">${esc(w.en)}</span> — ${esc(w.tr)}</p><button class="btn primary" id="gn">${round >= 4 ? "Bitir" : "Sonraki kelime"}</button>` : ""}</div>
          ${won || lost ? "" : `<div class="kbd">${[..."abcdefghijklmnopqrstuvwxyz"].map((c) => `<button class="btn" data-k="${c}" ${got.has(c) ? "disabled" : ""}>${c}</button>`).join("")}</div>`}`;
        pane.querySelector("#gx").onclick = menu;
        if (won || lost) {
          if (won) { total += MAX - miss + 2; sayEnP(w.en); }
          const nb = pane.querySelector("#gn");
          nb.onclick = () => { round++; if (round >= 5) oyunBitti(pane, menu, d, "asmaca", total, `5 kelimede ${total} puan!`, () => gAsmaca(pane, menu, d)); else play(); };
          return;
        }
        pane.querySelectorAll("[data-k]").forEach((b) => (b.onclick = () => { const c = b.dataset.k; got.add(c); if (!word.includes(c)) { miss++; beep(false); } else beep(true); draw(); }));
      };
      draw();
    };
    play();
  }
  function gHafiza(pane, menu, d) {
    const plain = (s) => String(s || "").replace(/\$[^$]*\$/g, "").replace(/[*_`#>]/g, "").replace(/\s+/g, " ").trim();
    const pool = Object.entries(S.bundle.lessons).filter(([k]) => S.index[k]?.grade === S.grade && !S.index[k].ek)
      .flatMap(([, L]) => (L.kartlar || []).map((c) => ({ a: plain(c.on).replace(/\s*—\s*[^—]*\?$/, "").replace(/\?$/, ""), b: plain(c.arka).replace(/\\'/g, "'") })))
      .filter((c) => c.a.length >= 3 && c.a.length <= 28 && c.b.length >= 3 && c.b.length <= 60 && !/\$/.test(c.a + c.b));
    if (pool.length < 6) { pane.innerHTML = `<div class="card empty">Yeterli kart yok.</div>`; return; }
    const pairs = shuffle(pool).slice(0, 6);
    const cards = shuffle(pairs.flatMap((p, i) => [{ i, t: p.a, k: "on" }, { i, t: p.b, k: "arka" }]));
    let open = [], found = 0, moves = 0, lock = false; const t0 = Date.now();
    pane.innerHTML = `<div class="row" style="margin-bottom:8px"><button class="btn ghost small" id="gx">‹ Oyunlar</button><span class="grow"></span><span id="gm2">0 hamle</span></div>
      <div class="memo">${cards.map((c, j) => `<button class="mcard ${c.k}" data-j="${j}"><span class="back">${ic("brain")}</span><span class="face">${esc(c.t)}</span></button>`).join("")}</div>
      <p class="muted small">Mavi kart kavram, yeşil kart açıklaması. Eşleşen ikiliyi bul.</p>`;
    pane.querySelector("#gx").onclick = menu;
    pane.querySelectorAll("[data-j]").forEach((b) => (b.onclick = () => {
      if (lock || b.classList.contains("up")) return;
      b.classList.add("up"); open.push(b);
      if (open.length < 2) return;
      moves++; pane.querySelector("#gm2").textContent = `${moves} hamle`;
      const [x, y] = open.map((e) => cards[+e.dataset.j]); open = open.slice();
      if (x.i === y.i && x.k !== y.k) {
        open.forEach((e) => e.classList.add("ok")); open = []; found++; beep(true);
        if (found === pairs.length) { const sec = Math.round((Date.now() - t0) / 1000), score = Math.max(10, 120 - moves * 4 - Math.floor(sec / 5));
          setTimeout(() => oyunBitti(pane, menu, d, "hafiza", score, `${moves} hamlede, ${sec} saniyede bitirdin! ${score} puan`, () => gHafiza(pane, menu, d)), 700); }
      } else { lock = true; beep(false); setTimeout(() => { open.forEach((e) => e.classList.remove("up")); open = []; lock = false; }, 1100); }
    }));
  }

  // ---------------------------------------------------------- Sezon (ay) meydan okumaları ve rozetler (Faz I-53)
  // ikon listesi: ic("snowflake") ic("sprout") ic("flower-2") ic("sun") ic("leaf") ic("calendar-check") ic("target") ic("list-checks") ic("badge-check") ic("medal") ic("flame") ic("map") ic("library") ic("languages") ic("award")
  const AYLAR = ["Ocak", "Şubat", "Mart", "Nisan", "Mayıs", "Haziran", "Temmuz", "Ağustos", "Eylül", "Ekim", "Kasım", "Aralık"];
  const ayAd = (m) => `${AYLAR[+m.slice(5, 7) - 1]} ${m.slice(0, 4)}`;
  const SEZON_ICON = (m) => ({ 12: "snowflake", 1: "snowflake", 2: "snowflake", 3: "sprout", 4: "flower-2", 5: "flower-2", 6: "sun", 7: "sun", 8: "sun", 9: "leaf", 10: "leaf", 11: "leaf" })[+m.slice(5, 7)];
  const MEYDAN = [
    ["gun", "calendar-check", "Düzenli çalış", "Ay içinde 15 gün en az 10 dk çalış", (s) => s.study_days, 15],
    ["soru", "target", "Soru avcısı", "Bu ay 200 soru çöz", (s) => s.answered, 200],
    ["gorev", "list-checks", "Görev ustası", "Bu ay 25 görevi bitir", (s) => s.tasks_done, 25],
    ["dil", "mic", "Dil kâşifi", "Bu ay 40 İngilizce Dinle & Konuş alıştırması yap", (s) => s.pratik, 40],
    ["kitap", "book-open", "Okuma yolcusu", "Bu ay 150 sayfa kitap oku", (s) => s.pages, 150],
  ];
  const KILOMETRE = [
    ["s100", "badge-check", "İlk 100 soru", (a) => a.answered >= 100],
    ["s1000", "medal", "1000 soru", (a) => a.answered >= 1000],
    ["seri7", "flame", "7 gün seri", (a) => a.best_streak >= 7],
    ["seri30", "flame", "30 gün seri", (a) => a.best_streak >= 30],
    ["konu50", "map", "50 konu", (a) => a.outcomes >= 50],
    ["kitap5", "library", "5 kitap bitirdi", (a) => a.books >= 5],
    ["dil100", "languages", "100 dil alıştırması", (a) => a.pratik >= 100],
    ["sprint30", "zap", "İşlem Sprinti 30 puan", (a) => a.sprint >= 30],
  ];
  async function sezonHesapla() {
    const month = todayStr().slice(0, 7);
    const [s, pr, oy, rz] = await Promise.all([Api.call("season_stats", { month }), Api.call("state_get", { key: "pratik" }).catch(() => ({})), oyunState(), Api.call("state_get", { key: "rozet" }).catch(() => ({}))]);
    const sum = (o, f) => Object.entries(o || {}).filter(([d, x]) => f(d) && x && !x.del).reduce((a, [, x]) => a + ["dinle", "yaz", "konus", "eslestir", "diyalog"].reduce((b, k) => b + (x[k] || 0), 0), 0);
    s.pratik = sum(pr, (d) => d.startsWith(month));
    s.all.pratik = sum(pr, (d) => /^\d{4}-/.test(d));
    s.all.sprint = oy.rekor_sprint?.s || 0;
    const kaz = {};
    for (const [k, , ad, , f, hedef] of MEYDAN) if (f(s) >= hedef) kaz[`${month}:${k}`] = `${ayAd(month)} · ${ad}`;
    for (const [k, , ad, f] of KILOMETRE) if (f(s.all)) kaz[k] = ad;
    const yeni = Object.keys(kaz).filter((id) => !(rz[id] && !rz[id].del));
    if (yeni.length) {
      await Api.call("state_merge", { key: "rozet", patch: Object.fromEntries(yeni.map((id) => [id, { ad: kaz[id], at: Date.now() }])) }).catch(() => {});
      yeni.forEach((id) => (rz[id] = { ad: kaz[id], at: Date.now() }));
    }
    return { s, month, rz, yeni: yeni.map((id) => kaz[id]) };
  }
  async function checkRozet() {
    try { const r = await sezonHesapla(); if (r.yeni.length) { beep(true); toast(`${r.yeni.length > 1 ? `${r.yeni.length} yeni rozet` : "Yeni rozet"}: ${r.yeni[0]}`); } } catch (_) {}
  }
  async function renderSezon(el) {
    let r; try { r = await sezonHesapla(); } catch (_) { return; }
    if (!el.isConnected) return;
    const { s, month, rz } = r;
    const gecmis = Object.entries(rz).filter(([id, x]) => /^\d{4}-\d{2}:/.test(id) && !id.startsWith(month) && x && !x.del).sort((a, b) => (a[0] < b[0] ? 1 : -1));
    const kalanGun = new Date(+month.slice(0, 4), +month.slice(5, 7), 0).getDate() - new Date().getDate();
    el.innerHTML = `<h2>${ic(SEZON_ICON(month))} ${ayAd(month)} meydan okumaları <span class="muted small">· ${kalanGun} gün kaldı</span></h2>
      <div class="stack">${MEYDAN.map(([k, i, ad, acik, f, hedef]) => {
        const v = f(s), ok = v >= hedef, p = Math.min(100, Math.round((v / hedef) * 100));
        return `<div class="card meydan ${ok ? "ok" : ""}"><div class="row" style="gap:10px"><span class="rz ${ok ? "on" : ""}">${ic(ok ? "award" : i)}</span>
          <span class="grow"><b>${ad}</b><br><span class="muted small">${acik}</span></span><b>${Math.min(v, hedef)}/${hedef}</b></div>
          <div class="mbar"><span style="width:${p}%"></span></div></div>`;
      }).join("")}</div>
      <h2>${ic("trophy")} Rozetlerim</h2>
      <div class="rzgrid">${KILOMETRE.map(([k, i, ad]) => { const on = rz[k] && !rz[k].del; return `<div class="rzitem ${on ? "on" : ""}" title="${esc(ad)}"><span class="rz ${on ? "on" : ""}">${ic(on ? i : "lock")}</span><span class="small">${esc(ad)}</span></div>`; }).join("")}</div>
      ${gecmis.length ? `<h3 class="muted">Önceki aylar</h3><div class="row" style="flex-wrap:wrap;gap:6px">${gecmis.map(([, x]) => `<span class="badge">${ic("award")} ${esc(x.ad)}</span>`).join("")}</div>` : ""}`;
  }

  // Faz I-54: en verimli saat analizi (yanıt saatlerine göre doğru oranı ve hız)
  function saatAnalizHtml(rows, kim) {
    const B = Array.from({ length: 9 }, (_, i) => ({ h: 6 + i * 2, n: 0, ok: 0, sec: 0, sn: 0 }));
    const GUN = ["Pzt", "Sal", "Çar", "Per", "Cum", "Cmt", "Paz"], W = GUN.map(() => ({ n: 0, ok: 0 }));
    for (const r of rows) {
      const d = new Date(r.at), h = d.getHours(); if (isNaN(h) || h < 6) continue;
      const b = B[Math.min(8, Math.floor((h - 6) / 2))]; b.n++; b.ok += r.ok ? 1 : 0;
      if (r.sec > 0) { b.sec += Math.min(r.sec, 300); b.sn++; }
      const w = W[(d.getDay() + 6) % 7]; w.n++; w.ok += r.ok ? 1 : 0;
    }
    const tot = B.reduce((s, b) => s + b.n, 0);
    if (tot < 30) return `<h2>${ic("clock")} En verimli saatler</h2><div class="card muted small">Analiz için en az 30 çözülmüş soru gerekiyor (şu an ${tot}).</div>`;
    const pct = (x) => (x.n ? Math.round((x.ok / x.n) * 100) : 0);
    const ok = B.filter((b) => b.n >= 10), maxN = Math.max(...B.map((b) => b.n));
    const best = ok.length ? ok.reduce((a, b) => (pct(b) > pct(a) || (pct(b) === pct(a) && b.n > a.n) ? b : a)) : null;
    const worst = ok.length > 1 ? ok.reduce((a, b) => (pct(b) < pct(a) ? b : a)) : null;
    const lbl = (b) => `${String(b.h).padStart(2, "0")}–${String(b.h + 2).padStart(2, "0")}`;
    const wOk = W.map((w, i) => ({ ...w, g: GUN[i] })).filter((w) => w.n >= 10);
    const bestW = wOk.length ? wOk.reduce((a, b) => (pct(b) > pct(a) ? b : a)) : null;
    const tip = best ? `${kim} en verimli saat aralığı <b>${lbl(best)}</b> (%${pct(best)} doğru, ${best.n} soru)${worst && worst !== best && pct(best) - pct(worst) >= 8 ? `; en zayıfı <b>${lbl(worst)}</b> (%${pct(worst)})` : ""}.${bestW ? ` En iyi gün: <b>${bestW.g}</b> (%${pct(bestW)}).` : ""}${worst && worst !== best && pct(best) - pct(worst) >= 8 ? ` Zor konuları ve denemeleri ${lbl(best)} arasına koymak iyi olabilir.` : ""}` : "Her saat aralığında en az 10 soru birikince en iyi saat belirlenecek.";
    return `<h2>${ic("clock")} En verimli saatler</h2><div class="card"><p class="small" style="margin-top:0">${tip}</p>
      ${B.filter((b) => b.n).map((b) => `<div class="saat ${b === best ? "best" : ""}"><span class="sl">${lbl(b)}</span><span class="sb"><span style="width:${Math.max(4, Math.round((b.n / maxN) * 100))}%"></span></span><span class="sp">%${pct(b)}</span><span class="muted small sn">${b.n} soru${b.sn ? ` · ${Math.round(b.sec / b.sn)} sn` : ""}</span></div>`).join("")}
      <div class="row small muted" style="gap:10px;flex-wrap:wrap;margin-top:8px">${W.map((w, i) => (w.n ? `<span>${GUN[i]} %${pct(w)} (${w.n})</span>` : "")).join("")}</div>
      <p class="muted small" style="margin-bottom:0">Çubuk: çözülen soru sayısı · yüzde: doğru oranı · sn: soru başına ortalama süre. Son 60 gün.</p></div>`;
  }

  // ---------------------------------------------------------- Faz J: okul takvimi, "Ne yeni?", çevrimdışı göstergesi, ödev fotoğrafı
  const gunFark = (a, b) => Math.round((new Date(b + "T12:00:00") - new Date(a + "T12:00:00")) / 864e5);
  function renderTakvim(el) {
    const T = S.bundle.takvim?.gunler || [], t = todayStr();
    const now = T.find((x) => t >= x.f && t <= x.u), next = T.find((x) => x.f > t);
    const n = next ? gunFark(t, next.f) : 99;
    if (now) el.innerHTML = `<div class="card row vac">${ic("palmtree")}<span class="grow"><b>${esc(now.ad)}</b><br><span class="muted small">${now.f === now.u ? "Bugün okul yok." : `Okul ${esc(dayLabel(addDays(now.u, 1)))} açılıyor.`} İyi tatiller!</span></span></div>`;
    else if (n <= 14) el.innerHTML = `<div class="card row small"><span>${ic("calendar-days")}</span><span class="grow"><b>${esc(next.ad)}</b>: ${n === 1 ? "yarın" : `${n} gün sonra`} (${esc(dayLabel(next.f))})</span></div>`;
  }
  const YENI_KEY = "crs.yeni";
  const YENI = [
    { v: 12, t: "23 Aralık", m: [["pen-line", "Yazılı provaları", "Yazılı sayfanda her sınav için 100 puanlık provalar var; ocak yazılılarına 64 yeni açık uçlu soru eklendi."]] },
    { v: 11, t: "23 Aralık", m: [["trending-up", "8. sınıfa görselli sorular", "Matematik ve fende 34 yeni soru; LGS provasında da çıkabilir."]] },
    { v: 10, t: "23 Aralık", m: [["clipboard-pen-line", "Kâğıt test", "Ailen testi yazdırır, kâğıtta çözersin, şıklarını buradan girersin."]] },
    { v: 9, t: "23 Aralık", m: [["trending-up", "Görselli sorular", "Matematik ve fende grafik, şekil ve çizim yorumlatan 35 yeni soru."]] },
    { v: 8, t: "23 Aralık", m: [["dumbbell", "Zor sorular", "Ocak yazılısının bütün derslerinde: deney, tablo ve çok adımlı problemler."]] },
    { v: 7, t: "23 Aralık", m: [["graduation-cap", "LGS provası", "Deneme sekmesinde gerçek sınavdaki gibi iki oturum: sözel 75, sayısal 80 dakika."], ["clipboard-pen-line", "Denemeler yenilendi", "Sorular yalnız okulda işlenen konulardan, her konudan eşit gelir."]] },
    { v: 6, t: "23 Aralık", m: [["zap", "Bildirimden başla", "Hatırlatmaya dokununca günün çalışması hemen açılır."], ["book-open-text", "Günün paragrafı", "Deneme sekmesinde: her gün 1 paragraf, 2 soru."]] },
    { v: 5, t: "23 Aralık", m: [["graduation-cap", "Türkçe yazılısına hazırlık", "5 Ocak'a kadar her gün bir metin ve üç soru. İki deneme de var."], ["notebook-pen", "Ödevlerin en üstte", "Başlamadan önce konusundan 5 soruyla ısınabilirsin."],
      ["check-check", "Bunu biliyorum", "Bildiğin konuyu 3 zor soruyla geç, anlatımı atla."]] },
    { v: 4, t: "23 Aralık", m: [["zap", "Bugünün 10 dakikası", "Bugün ekranının en üstünde: okulda bu hafta gördüğün iki konudan 3 hatırlatma ve 6 soru."]] },
    { v: 3, t: "23 Aralık", m: [["camera", "Ödev fotoğrafı", "Ödevini bitirince kamera düğmesiyle fotoğrafını ekle, ailen görsün."], ["calendar-days", "Okul takvimi", "Tatiller yaklaşınca Bugün ekranında görünür."],
      ["wifi-off", "İnternetsiz çalışma", "Dersler, testler ve ödevler internetsiz de çalışır; yazdıkların bağlanınca gönderilir."]] },
    { v: 2, t: "23 Aralık", m: [["award", "Meydan okumalar ve rozetler", "Gelişim ekranında her ay 5 hedef ve kalıcı rozetler."], ["clock", "En verimli saatler", "Hangi saatte daha iyi çalıştığını gör."]] },
    { v: 1, t: "17 Aralık", m: [["mic", "Dinle & Konuş", "İngilizce derslerinde dinleme, söyleme, yazma ve diyalog."], ["book-open", "İngilizce sözlük", "Defter › Kelime defterim'den aç."],
      ["gamepad-2", "Oyun alanı", "Görevlerini bitirince günde 15 dakika."], ["target", "LGS puan tahmini", "Deneme ekranında."]] },
  ];
  function yeniSheet() {
    try { localStorage.setItem(YENI_KEY, YENI[0].v); } catch (_) {}
    const o = overlay(`<h2 style="margin-top:0">${ic("sparkles")} Ne yeni?</h2><div class="yeni">${YENI.map((y) => `<h3>${esc(y.t)}</h3>${y.m.map(([i, b, d]) => `<div class="row" style="gap:10px;margin:8px 0"><span>${ic(i)}</span><span class="grow"><b>${esc(b)}</b><br><span class="muted small">${esc(d)}</span></span></div>`).join("")}`).join("")}</div>
      <button class="btn primary" id="yx" style="margin-top:12px">Tamam</button>`);
    o.querySelector("#yx").onclick = () => o.remove();
  }
  function renderYeni(el) {
    let seen = 0; try { seen = +localStorage.getItem(YENI_KEY) || 0; } catch (_) {}
    if (seen >= YENI[0].v) return;
    const n = YENI.filter((y) => y.v > seen).reduce((a, y) => a + y.m.length, 0);
    el.innerHTML = `<div class="card row"><span>${ic("sparkles")}</span><span class="grow"><b>Uygulamada ${n} yenilik var</b></span><button class="btn small primary" id="yg">Bak</button></div>`;
    el.querySelector("#yg").onclick = () => { el.innerHTML = ""; yeniSheet(); };
  }
  function netBadge() {
    let b = document.getElementById("netb");
    if (navigator.onLine) return b?.remove();
    if (!b) { b = document.createElement("div"); b.id = "netb"; document.body.appendChild(b); }
    b.innerHTML = `${ic("wifi-off")} İnternet yok; çalışmaya devam edebilirsin`;
  }
  addEventListener("online", netBadge); addEventListener("offline", netBadge);
  async function hwPhoto(id, file, after) {
    let photo; try { photo = await compressImage(file); } catch (_) { return toast("Fotoğraf okunamadı."); }
    toast("Fotoğraf gönderiliyor…");
    try { const r = await Api.call("hw_photo", { id, photo }); toast(r?.queued ? "Fotoğraf internet gelince gönderilecek" : "Fotoğraf eklendi"); after(); }
    catch (e) { toast(e.message || String(e)); }
  }
  async function hwPhotoShow(id) {
    const x = ((await Api.call("state_get", { key: "odevfoto" })) || {})[id];
    const u = x && (await Api.call("help_photo", { path: x.p }).catch(() => null));
    if (!u) return toast("Fotoğraf için internet gerekiyor.");
    const o = overlay(`<img src="${esc(u)}" style="max-width:100%;border-radius:10px;display:block" alt="Ödev fotoğrafı"><button class="btn" id="yx" style="margin-top:10px">Kapat</button>`);
    o.querySelector("#yx").onclick = () => o.remove();
  }

  // ---------------------------------------------------------- yazılı tipi açık uçlu sorular (öz değerlendirme)
  async function paneAcik(pane, qs, opt = {}) {
    let all = {};
    try { all = (await Api.call("state_get", { key: "acik" })) || {}; } catch (_) {}
    const SC = [["0", "Yanlış", "test"], ["1", "Kısmen", ""], ["2", "Tam", "bitti"]];
    const got = qs.reduce((a, q) => a + (all[q.id] ? (+all[q.id].s / 2) * q.puan : 0), 0), tot = qs.reduce((a, q) => a + q.puan, 0);
    const done = qs.filter((q) => all[q.id]).length;
    pane.innerHTML = `
      <div class="card hintbox"><div>${ic("pen-line")} <b>Yazılı provası:</b> Cevabını önce kâğıda (ya da aşağıdaki kutuya) yaz, sonra cevap anahtarına bak ve kendini dürüstçe puanla.</div>
        <div class="small">${done} / ${qs.length} soru değerlendirildi · tahmini puanın <b>${Math.round(got)}</b> / ${tot}</div></div>
      <div class="stack">${qs.map((q, i) => { const s = all[q.id]?.s;
        return `<div class="card acik" data-id="${esc(q.id)}">
          <div class="row"><b class="grow">Soru ${i + 1}${opt.showSource ? ` · <span class="muted small">${esc(S.index[q.oc]?.title || q.oc)}</span>` : ""}</b><span class="badge">${q.puan} puan</span></div>
          <div class="prose">${md(q.soru)}</div>
          <textarea rows="3" placeholder="Cevabını buraya yazabilirsin (kaydedilmez)"></textarea>
          <details ${s != null ? "open" : ""}><summary class="muted">Cevap anahtarını göster</summary><div class="prose keybox">${md(q.anahtar)}</div>
            <div class="row" style="gap:6px;margin-top:8px"><span class="muted small grow">Kendini puanla:</span>${SC.map(([v, l, c]) => `<button class="chip ${s != null && String(s) === v ? "on" : ""}" data-s="${v}">${l}</button>`).join("")}</div></details>
        </div>`; }).join("")}</div>`;
    pane.querySelectorAll(".acik").forEach((card) => card.querySelectorAll("[data-s]").forEach((b) => (b.onclick = async () => {
      await Api.call("state_merge", { key: "acik", patch: { [card.dataset.id]: { s: +b.dataset.s, at: Date.now() } } });
      const ta = [...pane.querySelectorAll(".acik")].map((c) => [c.dataset.id, c.querySelector("textarea").value]); await paneAcik(pane, qs, opt); opt.onScore?.();
      for (const [id, x] of ta) { const nc = pane.querySelector(`.acik[data-id="${CSS.escape(id)}"] textarea`); if (nc) nc.value = x; }  // yazdıkları silinmesin
    })));
  }

  // ---------------------------------------------------------- MEB kaynakları (resmî bağlantılar)
  const MEB_LINKS = [
    { t: "Ortak yazılı sınav kitapçıkları ve cevap anahtarları (ÖDSGM)", u: "https://odsgm.meb.gov.tr/", d: "Ortak Yazılı Sınavlar bölümünden dönem, sınıf ve ders seçilir." },
    { t: "7. sınıf beceri temelli testler (MEB)", u: "https://www.meb.gov.tr/destekleme-ve-yetistirme-kurslarina-soru-paket-destegi/haber/19453/tr", d: "Tüm derslerden beceri temelli test paketleri." },
    { t: "Türkiye Yüzyılı Maarif Modeli – öğretim programları ve kitaplar", u: "https://tymm.meb.gov.tr/", d: "Resmî öğretim programları, ders kitapları ve etkinlikler." },
  ];
  const MEB_BY_SUBJECT = {
    matematik: [{ t: "Matematik 7. sınıf farklılaştırma etkinlikleri (TYMM)", u: "https://tymm.meb.gov.tr/kitap/373/ortaokul-matematik-dersi-7sinif-farklilastirma-etkinlikleri", d: "Konuları pekiştiren ek etkinlikler." }],
  };
  async function openUrl(u) {
    try { window.open(u, "_blank", "noopener"); }
    catch (e) { toast("Bağlantı açılamadı: " + e); }
  }
  function mebLinksHtml(subject, grade) {
    const L = [...(grade ? [mebiLink(grade, subject), ...kitapLinks(grade, subject)] : []), ...(MEB_BY_SUBJECT[subject] || []), ...MEB_LINKS];
    return `<h2>${ic("landmark")} MEB kaynakları</h2><div class="stack">${L.map((x) => `<div class="card row link" data-url="${esc(x.u)}"><span class="grow"><b>${esc(x.t)}</b><br><span class="muted small">${esc(x.d)}</span></span>${ic("external-link")}</div>`).join("")}</div>`;
  }
  function bindLinks(root) { root.querySelectorAll("[data-url]").forEach((el) => (el.onclick = () => openUrl(el.dataset.url))); }

  // ---------------------------------------------------------- Video ve kaynaklar (Faz I-51): MEBİ, MEB ders kitabı, ailenin eklediği videolar
  const KITAP = { "5:matematik": [25, 26], "5:fen": [19], "5:sosyal": [46, 47], "5:turkce": [33], "6:matematik": [54], "6:fen": [48, 49],
    "7:matematik": [280, 281], "7:fen": [272, 273], "7:turkce": [287, 288], "7:sosyal": [289, 290], "7:ingilizce": [135], "7:din": [516] };
  const DERS_AD = { matematik: "Matematik", fen: "Fen Bilimleri", turkce: "Türkçe", sosyal: "Sosyal Bilgiler", ingilizce: "İngilizce", din: "Din Kültürü", inkilap: "T.C. İnkılap Tarihi" };
  const kitapLinks = (grade, subject) => {
    const ids = KITAP[`${grade}:${subject}`];
    if (ids) return ids.map((id, i) => ({ t: `${grade}. sınıf ${DERS_AD[subject] || subject} ders kitabı${ids.length > 1 ? ` (${i + 1}. kitap)` : ""}`, u: `https://tymm.meb.gov.tr/kitap/${id}`, d: "MEB'in resmî ders kitabı (PDF). Konuyu kitaptan da okuyabilirsin." }));
    return [{ t: `${grade}. sınıf ders kitapları (MEB)`, u: "https://tymm.meb.gov.tr/ders-kitaplari/temel-egitim", d: "Listeden sınıfını ve dersini seç." }];
  };
  const mebiLink = (grade, subject, theme) => ({ t: "MEBİ – konu anlatım videoları (MEB)", u: "https://mebi.eba.gov.tr/",
    d: `EBA şifrenle gir → ${grade === 8 ? "LGS Hazırlık ya da " : ""}Okul Dersleri → ${grade}. sınıf ${DERS_AD[subject] || subject}${theme ? ` → “${theme}”` : ""}. Konu anlatım videosu, özet ve çözümlü sorular var.` });
  const ytId = (u) => { const m = String(u).match(/(?:youtube\.com\/(?:watch\?(?:.*&)?v=|embed\/|shorts\/|live\/)|youtu\.be\/)([A-Za-z0-9_-]{11})/); return m ? m[1] : null; };
  function playVideo(v) {
    const id = ytId(v.url);
    if (!id) return openUrl(v.url);
    const o = overlay(`<div class="row" style="margin-bottom:8px"><b class="grow">${esc(v.title)}</b><button class="btn ghost small" id="vx">${ic("x")}</button></div>
      <div class="vbox"><iframe src="https://www.youtube-nocookie.com/embed/${id}?rel=0&modestbranding=1&playsinline=1" title="${esc(v.title)}" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen></iframe></div>`);
    o.classList.add("vovl");
    o.querySelector("#vx").onclick = () => o.remove();
  }
  async function renderResources(el, code) {
    const meta = S.index[code] || {}, grade = meta.grade, subject = meta.subject;
    const vids = await Api.call("videos_list", { code }).catch(() => []);
    if (!el.isConnected) return;
    const links = [mebiLink(grade, subject, meta.theme), ...kitapLinks(grade, subject)];
    el.innerHTML = `<h2>${ic("play")} Video ve kaynaklar</h2>
      ${vids.length ? `<div class="stack" style="margin-bottom:8px">${vids.map((v, i) => `<div class="card row link" data-v="${i}"><span class="vthumb">${ytId(v.url) ? `<img src="https://i.ytimg.com/vi/${ytId(v.url)}/mqdefault.jpg" alt="" loading="lazy">` : ic("play")}</span><span class="grow"><b>${esc(v.title)}</b><br><span class="muted small">Ailenin önerdiği video</span></span>${ic("play")}</div>`).join("")}</div>` : ""}
      <div class="stack">${links.map((x) => `<div class="card row link" data-url="${esc(x.u)}"><span class="grow"><b>${esc(x.t)}</b><br><span class="muted small">${esc(x.d)}</span></span>${ic("external-link")}</div>`).join("")}</div>`;
    el.querySelectorAll("[data-v]").forEach((b) => (b.onclick = () => playVideo(vids[+b.dataset.v])));
    bindLinks(el);
  }

  // ---------------------------------------------------------- hâkimiyet (0–100)
  const mclass = (m) => (m == null ? "none" : m >= 80 ? "hi" : m >= 50 ? "mid" : "lo");
  const mchip = (m) => `<span class="mchip ${mclass(m)}" title="Hâkimiyet puanı (son 10 cevap)">${m == null ? "—" : "%" + m}</span>`;
  async function fillSubjectMastery(v) {
    await null;
    const els = [...v.querySelectorAll("[data-ms]")];
    for (const el of els) {
      const c = S.bundle.curricula.find((x) => x.grade === +el.dataset.mg && x.subject === el.dataset.ms);
      const codes = c.themes.flatMap((t) => t.outcomes.map((o) => o.code)).filter((k) => S.bundle.lessons[k]);
      if (!codes.length) continue;
      const ms = (await Api.call("mastery", { codes })).filter((x) => x[2] > 0);
      if (!ms.length || !el.isConnected) continue;
      const avg = Math.round(ms.reduce((a, x) => a + x[1], 0) / codes.length);
      el.innerHTML = ` · hâkimiyet <b class="m-${mclass(avg)}">%${avg}</b>`;
    }
  }

  // ---------------------------------------------------------- ön koşul: önceki sınıflardaki temel konular
  const STOP = new Set("ve ile bir bu için olara ilgil yapab edebi açıkl kavra eder yapar kulla arası çeşit farkl temel ilişk model üzeri yapıl önemi sağla görev araç tekno matem yarar belir karşı ortay sorgu değer yorum analiz örnek günlü hayat süreç etkil durum katkı bilim konu".split(" "));
  const stem = (w) => w.toLocaleLowerCase("tr").replace(/[^a-zçğıöşü0-9]/g, "").slice(0, 5);
  const toks = (t) => new Set(String(t).split(/\s+/).map(stem).filter((w) => w.length >= 3 && !STOP.has(w)));
  const overlap = (a, b) => { let n = 0; for (const w of a) if (b.has(w)) n++; return n; };
  function prereqs(code, n = 3) {
    const m = S.index[code];
    if (!m || m.grade <= 5) return [];
    const mine = toks(m.title), mth = toks(m.theme), out = [];
    for (const c of S.bundle.curricula) {
      if (c.subject !== m.subject || c.grade >= m.grade || c.grade < m.grade - 2) continue;
      for (const th of c.themes) {
        const tho = overlap(toks(th.name), mth);
        for (const o of th.outcomes) {
          const sc = overlap(toks(o.title), mine);
          if (sc >= 2 || (sc >= 1 && tho >= 1))
            out.push({ code: o.code, title: o.title, grade: c.grade, sc: sc + 0.3 * tho + (c.grade === m.grade - 1 ? 0.2 : 0), ready: !!S.bundle.lessons[o.code] });
        }
      }
    }
    return out.sort((a, b) => b.sc - a.sc).slice(0, n);
  }
  async function renderPrereq(el, code) {
    const ps = prereqs(code);
    if (!ps.length) return;
    const [[, m, n]] = await Api.call("mastery", { codes: [code] });
    if (!el.isConnected) return;
    const weak = n >= 4 && m < 60;
    el.innerHTML = `<details class="card prereq ${weak ? "warn" : ""}" ${weak ? "open" : ""}><summary><b>${ic("git-branch")} Bu konunun temelleri</b>${weak ? ` <span class="small">· zorlanıyorsan önce bunlara bak</span>` : ""}</summary>
      ${ps.map((p) => `<div class="row small" ${p.ready ? `data-pre="${esc(p.code)}" style="cursor:pointer"` : ""}><span class="badge">${p.grade}. sınıf</span><span class="grow">${esc(p.title)}</span>${p.ready ? `<span class="muted">›</span>` : `<span class="muted">içerik yakında</span>`}</div>`).join("")}</details>`;
    el.querySelectorAll("[data-pre]").forEach((r) => (r.onclick = () => go("lesson", { code: r.dataset.pre, tab: "konu" })));
  }

  // ---------------------------------------------------------- yazılı modu (yaklaşan okul sınavına hazırlık)
  // Ailenin girdiği yazılılar + MEB'in ülke geneli ortak yazılıları (aynı ders ve yakın tarih girildiyse tekrar eklenmez)
  async function sinavlar() {
    const db = (await Api.call("school_exams")).filter((e) => e.subject !== "bursluluk");
    const meb = (S.bundle.takvim?.yazili || []).filter((y) => y.sinif === S.grade && y.t >= todayStr() && !db.some((e) => e.subject === y.ders && Math.abs(gunIdx(e.exam_date) - gunIdx(y.t)) <= 10))
      .map((y) => ({ id: `meb:${y.ders}:${y.t}`, exam_date: y.t, subject: y.ders, title: y.ad, outcome_codes: [] }));
    return [...db, ...meb].sort((a, b) => (a.exam_date < b.exam_date ? -1 : 1));
  }
  function examOutcomes(e) {
    const codes = (e.outcome_codes || []).filter((k) => S.bundle.lessons[k]);
    if (codes.length) return codes;
    // Konu seçilmediyse: sınavdan önceki 60 günde işlenenler ve o sırada süren konu
    const rows = (S.bundle.haftalik?.[S.grade]?.[e.subject] || []).filter((r) => r[0] <= e.exam_date), ilk = rows.findIndex((r) => gunIdx(r[0]) >= gunIdx(e.exam_date) - 60);
    const yakin = [...new Set((ilk < 0 ? rows.slice(-1) : rows.slice(Math.max(0, ilk - 1))).flatMap((r) => r[1]))].filter((k) => S.bundle.lessons[k]);
    if (yakin.length) return yakin;
    return Object.keys(S.bundle.lessons).filter((k) => S.index[k]?.subject === e.subject && S.index[k]?.grade === S.grade);
  }
  const daysTo = (d) => Math.round((new Date(d + "T12:00:00") - new Date(todayStr() + "T12:00:00")) / 864e5);
  async function renderExamSoon(el) {
    let exams = [];
    try { exams = await sinavlar(); } catch (_) { return; }
    const soon = exams.filter((e) => e.exam_date >= todayStr() && daysTo(e.exam_date) <= 7);
    if (!el.isConnected || !soon.length) return;
    el.innerHTML = soon.map((e) => `<div class="card row examsoon"><span class="grow"><b>${ic("graduation-cap")} ${esc(e.title)}</b><br>
      <span class="small">${daysTo(e.exam_date) === 0 ? "Bugün!" : daysTo(e.exam_date) + " gün kaldı"} · ${examOutcomes(e).length} konu</span></span>
      <button class="btn primary" data-ex="${esc(e.id)}">Yazılı modu</button></div>`).join("");
    el.querySelectorAll("[data-ex]").forEach((b) => (b.onclick = () => go("exam", { id: b.dataset.ex })));
  }
  // ---------------------------------------------------------- yazılı hazırlık paketi: her gün kısa bir çalışma
  const paketBul = (kod) => (S.bundle.paketler || []).find((p) => p.kod === kod);
  async function paketDurum(P) {
    const st = (await Api.call("state_get", { key: "acik" }).catch(() => null)) || {}, t = todayStr();
    const gun = P.gunler.map((g) => { const r = g.acik.map((q) => st[q.id]).filter((x) => x && !x.del);
      const son = r.length === g.acik.length ? Math.max(...r.map((x) => x.at)) : 0;
      return { g, son, bitti: !!son, bugun: !!son && new Date(son).toLocaleDateString("sv") === t, puan: g.acik.reduce((a, q) => a + (st[q.id] ? (+st[q.id].s / 2) * q.puan : 0), 0), tam: g.acik.reduce((a, q) => a + q.puan, 0) }; });
    return { gun, sira: gun.find((x) => !x.bitti), biten: gun.filter((x) => x.bitti).length, bugun: gun.some((x) => x.bugun) };
  }
  const aktifPaket = () => (S.bundle.paketler || []).find((p) => p.sinif === S.grade && p.sinav >= todayStr() && daysTo(p.sinav) <= 21);
  // Kart çizildiyse ve bugünkü çalışma bekliyorsa true döner (o gün öteki günlük kart küçülür)
  async function renderPaketCard(el) {
    const P = aktifPaket();
    if (!P || !S.access.allowed) return false;
    const D = await paketDurum(P), kalan = daysTo(P.sinav);
    if (!el.isConnected) return false;
    const ust = `<div class="muted small" style="margin:4px 0 12px">${kalan === 0 ? "Yazılı bugün, başarılar!" : `Yazılıya ${kalan} gün`} · ${D.biten} / ${P.gunler.length} çalışma tamam</div>`;
    el.innerHTML = D.bugun || !D.sira
      ? `<div class="card gunluk done"><div class="row"><span class="grow"><b>${ic("check-check")} ${D.sira ? "Bugünkü yazılı çalışması tamam" : "Yazılı hazırlığı bitti"}</b><br><span class="muted small">${kalan ? `Yazılıya ${kalan} gün` : "Yazılı bugün"} · ${D.biten} / ${P.gunler.length}</span></span><button class="btn small" id="pkac">Aç</button></div></div>`
      : `<div class="card gunluk"><b class="gt">${ic("graduation-cap")} ${esc(P.baslik)}</b><div><b>${D.sira.g.no}. çalışma:</b> ${esc(D.sira.g.baslik)} <span class="muted small">· ${D.sira.g.acik.length} soru</span></div>${ust}
          <button class="btn primary gbtn" id="pkbas">Başla</button><button class="btn ghost small" id="pkac" style="margin-top:8px">Bütün çalışmalar</button></div>`;
    el.querySelector("#pkbas")?.addEventListener("click", () => go("paket", { kod: P.kod, gun: D.sira.g.no }));
    el.querySelector("#pkac").onclick = () => go("paket", { kod: P.kod });
    return !D.bugun && !!D.sira;
  }
  async function viewPaket(v) {
    const P = paketBul(S.route.kod); if (!P) return go("today");
    const g = S.route.gun && P.gunler.find((x) => x.no === S.route.gun);
    if (!g) {
      const D = await paketDurum(P);
      v.innerHTML = `<button class="btn ghost back" data-back>‹ Bugün</button><h1>${ic("graduation-cap")} ${esc(P.baslik)}</h1><p class="sub">${esc(P.aciklama)}</p>
        <div class="stack">${D.gun.map((x) => `<div class="card row link" data-g="${x.g.no}"><span class="grow"><b>${x.g.no}. ${esc(x.g.baslik)}</b><br><span class="muted small">${x.g.acik.length} soru</span></span>${x.bitti ? `<span class="badge bitti">${ic("check")} ${Math.round(x.puan)} / ${x.tam}</span>` : `<span class="muted">${x === D.sira ? "Sıradaki ›" : "›"}</span>`}</div>`).join("")}</div>`;
      v.querySelector("[data-back]").onclick = () => goBack("today");
      v.querySelectorAll("[data-g]").forEach((el) => (el.onclick = () => go("paket", { kod: P.kod, gun: +el.dataset.g })));
      return;
    }
    v.innerHTML = `<button class="btn ghost back" data-back>‹ ${esc(P.baslik)}</button><h1>${g.no}. ${esc(g.baslik)}</h1>
      <div class="card prose paketmetin">${md(g.metin)}</div><div id="pane"></div><div id="pkson"></div>`;
    v.querySelector("[data-back]").onclick = () => goBack("paket", { kod: P.kod });
    const bak = async () => { const x = (await paketDurum(P)).gun.find((y) => y.g === g), el = v.querySelector("#pkson"); if (!el) return;
      el.innerHTML = x.bitti ? `<div class="card" style="text-align:center"><div class="score">${Math.round(x.puan)} / ${x.tam}</div><p class="sub">Bu çalışma tamam.</p><button class="btn primary" id="pkdon">Bugün'e dön</button></div>` : "";
      el.querySelector("#pkdon")?.addEventListener("click", () => go("today")); };
    await paneAcik(v.querySelector("#pane"), g.acik, { onScore: bak }); bak();
  }

  // ---------------------------------------------------------- günün paragrafı: 1 paragraf, 2 soru
  // student_state "paragraf": { "YYYY-AA-GG": { n, ok, i, at } } – i: kaçıncı paragraf çözüldü
  const paragrafSet = () => (S.bundle.setler || []).find((x) => x.gunluk && x.sinif === S.grade);
  async function paragrafDurum() {
    const st = (await Api.call("state_get", { key: "paragraf" }).catch(() => null)) || {}, g = Object.values(st).filter((x) => x && !x.del && x.n);
    return { bugun: !!st[todayStr()]?.n, sira: g.length ? Math.max(...g.map((x) => x.i)) + 1 : 0, gun: g.length };
  }
  // Türkçe yazılı paketi sürerken her gün zaten bir metin var; kart paket bitince görünür
  async function renderParagraf(el) {
    const T = paragrafSet(), P = aktifPaket(); if (!el || !T || !S.access.allowed) return;
    if (P && (await paketDurum(P)).sira) return;
    const D = await paragrafDurum(); if (D.bugun || !el.isConnected) return;
    el.innerHTML = `<div class="card row"><span class="grow"><b>${ic("book-open-text")} Günün paragrafı</b><br><span class="muted small">1 paragraf, 2 soru · yaklaşık 3 dakika</span></span><button class="btn small" id="pgbas">Başla</button></div>`;
    el.querySelector("#pgbas").onclick = () => paragrafBasla("today", "Bugün");
  }
  async function paragrafBasla(back, backLabel) {
    const T = paragrafSet(), D = await paragrafDurum(), top = T.sorular.length / 2, i = D.sira;
    S.quiz = { kod: "PARAGRAF-" + Date.now(), gunluk: true, custom: true, exam: false, keepOrder: true, title: "Günün paragrafı", sub: `${(i % top) + 1}. paragraf · 2 soru`,
               sorular: T.sorular.slice((i % top) * 2, (i % top) * 2 + 2), back, backLabel, onFinish: async (res) => {
        const e = ((await Api.call("state_get", { key: "paragraf" }).catch(() => null)) || {})[todayStr()], o = e && !e.del ? e : { n: 0, ok: 0 };
        await Api.call("state_merge", { key: "paragraf", patch: { [todayStr()]: { n: o.n + res.length, ok: o.ok + res.filter((r) => r.ok).length, i, at: Date.now() } } }).catch(() => {});
      } };
    S.test = null; go("quiz");
  }

  // ---------------------------------------------------------- "Bunu biliyorum": 3 zor soru, hepsi doğruysa konu geçilir (günde bir deneme)
  // student_state "biliyor": { KOD: { ok: 1|0, at } }
  async function renderBiliyor(el, L) {
    if (!el || L.sorular.length < 3) return;
    const x = ((await Api.call("state_get", { key: "biliyor" }).catch(() => null)) || {})[L.kod];
    if (!el.isConnected) return;
    const bugun = x && new Date(x.at).toLocaleDateString("sv") === todayStr();
    el.innerHTML = x?.ok ? `<div class="card small">${ic("check-check")} Bu konuyu 3 zor soruyla geçtin.</div>`
      : bugun ? `<div class="card small muted">${ic("clock")} Bugün denedin. Yarın yeniden deneyebilirsin; o zamana kadar anlatıma göz at.</div>`
      : `<div class="card row"><span class="grow"><b>Bu konuyu biliyor musun?</b><br><span class="muted small">3 zor soruyu ipucusuz çöz; hepsi doğruysa anlatımı atla.</span></span><button class="btn small primary" id="bilb">Dene</button></div>`;
    el.querySelector("#bilb")?.addEventListener("click", () => {
      const al = (z) => shuffle(L.sorular.filter((q) => q.zorluk === z)), qs = [...al(3), ...al(2), ...al(1)].slice(0, 3);
      S.quiz = { kod: "BILIYOR-" + Date.now(), gunluk: true, custom: true, exam: true, limitSec: 540, title: "Bunu biliyorum", sub: `${L.baslik} · 3 soru, ipucu yok`, sorular: qs.map((q) => ({ ...q, oc: L.kod })),
                 back: "today", backLabel: "Bugün", onFinish: async (res) => {
          const ok = res.every((r) => r.ok);
          await Api.call("state_merge", { key: "biliyor", patch: { [L.kod]: { ok: ok ? 1 : 0, at: Date.now() } } }).catch(() => {});
          if (ok) for (const t of await Api.call("tasks", { from: addDays(todayStr(), -7), to: addDays(todayStr(), 7) }).catch(() => []))
            if (t.outcome_code === L.kod && ["konu", "ornek", "tekrar"].includes(t.kind) && t.progress?.status !== "bitti") await Api.call("task_progress", { taskId: t.id, status: "bitti", addSec: 0 }).catch(() => {});
          toast(ok ? "Konuyu geçtin! Anlatım ve örnek görevleri tamamlandı sayıldı." : "Bu kez olmadı. Yanlışlarına bak, yarın yeniden dene.");
        } };
      S.test = null; go("quiz");
    });
  }

  const gorselli = (q) => /<svg/.test(q.baglam || "");
  const zorAd = (L) => (L.zor.some(gorselli) ? "Zor ve görselli sorular" : "Zor sorular");
  function zorQuiz(qs, title, sub, back, backLabel) {
    S.quiz = { kod: "ZOR-" + Date.now(), custom: true, exam: false, keepOrder: true, title, sub: `${sub} · ${qs.length} soru`, sorular: qs, back, backLabel };
    S.test = null;
  }
  async function viewExam(v) {
    const e = (await sinavlar()).find((x) => x.id === S.route.id);
    if (!e) return go("today");
    const codes = examOutcomes(e), dl = Math.max(0, daysTo(e.exam_date));
    const ms = Object.fromEntries((await Api.call("mastery", { codes })).map(([k, m, n]) => [k, n ? m : null]));
    // Kalan günlere böl: en zayıf konular öne; son gün karma test
    const order = codes.slice().sort((a, b) => (ms[a] ?? -1) - (ms[b] ?? -1));
    const studyDays = Math.max(1, dl - 1), per = Math.ceil(order.length / studyDays);
    const todays = dl <= 1 ? [] : order.slice(0, per);
    const avg = codes.length ? Math.round(codes.reduce((a, k) => a + (ms[k] || 0), 0) / codes.length) : 0;
    const PR_ = provalar(e), acikSt = (await Promise.resolve(Api.call("state_get", { key: "acik" })).catch(() => null)) || {}, provaKal = PR_.findIndex((qs) => provaPuan(qs, acikSt).n < qs.length);
    v.innerHTML = `<button class="btn ghost back" data-back>‹ Bugün</button>
      <h1>${ic("graduation-cap")} ${esc(e.title)}</h1>
      <p class="sub">${dl === 0 ? "Sınav bugün, başarılar!" : `${dl} gün kaldı`} · ${esc(new Date(e.exam_date + "T12:00:00").toLocaleDateString("tr-TR", { weekday: "long", day: "numeric", month: "long" }))}</p>
      <div class="card"><div class="row"><b class="grow">Hazırlık durumu</b>${mchip(avg)}</div><div class="meter"><i class="${avg >= 80 ? "" : avg >= 50 ? "mid" : "low"}" style="width:${avg}%"></i></div></div>
      <div class="card"><b>${ic("calendar-check")} Bugün ne yapmalı?</b>
        ${dl <= 1 ? `<div class="small" style="margin-top:6px">Son gün: karma testi çöz, yanlışlarına bak, kartları hızlıca gözden geçir. Erken uyu!</div>`
          : `<div class="small" style="margin-top:6px">Bugün şu konuları çalış (konu anlatımı → kartlar → test):</div>${todays.map((k) => `<div class="row small link" data-o="${esc(k)}"><span class="grow">${esc(S.index[k]?.title || k)}</span>${mchip(ms[k])}</div>`).join("")}`}
        ${dl > 0 && dl <= 6 && provaKal >= 0 ? `<div class="row small link" data-pv="${provaKal}"><span class="grow">${ic("pen-line")} ${PR_.length > 1 ? `${provaKal + 1}. yazılı provasını` : "Yazılı provasını"} çöz</span>›</div>` : ""}</div>
      <div class="row gap wrap" style="margin:12px 0">
        <button class="btn primary" id="xt">${ic("clipboard-pen-line")} Karma test (${Math.min(15, codes.length * 3)} soru)</button>
        <button class="btn" id="xc">${ic("layers")} Kartlar</button>
        <button class="btn" id="xr">${ic("rotate-ccw")} Bu konulardaki yanlışlarım</button>
        ${codes.some((k) => S.bundle.lessons[k].zor) ? `<button class="btn" id="xz">${ic("dumbbell")} Zor sorular</button>` : ""}</div>
      ${PR_.length ? `<h2>${ic("pen-line")} Yazılı provası</h2><p class="sub">Gerçek yazılıdaki gibi açık uçlu sorular. Kâğıda yaz, sonra cevap anahtarıyla kendini puanla.</p>
      <div class="stack">${PR_.map((qs, i) => { const x = provaPuan(qs, acikSt); return `<div class="card row"><span class="grow"><b>${PR_.length > 1 ? `${i + 1}. prova` : "Kısa prova"}</b><br><span class="muted small">${qs.length} soru · ${qs.length * 4} dk${x.n ? ` · ${x.n} soru puanlandı` : ""}</span></span>${x.n ? mchip(x.p) : ""}<button class="btn ${x.n === qs.length ? "" : "primary"}" data-pv="${i}">${x.n ? (x.n === qs.length ? "Bak" : "Devam et") : "Başla"}</button></div>`; }).join("")}</div>` : ""}
      <h2>Yazılı konuları</h2>
      <div class="stack">${order.map((k) => `<div class="card row link" data-o="${esc(k)}"><span class="grow">${esc(S.index[k]?.title || k)}<br><span class="muted small">${esc(k)}</span></span>${mchip(ms[k])}</div>`).join("")}</div>`;
    v.querySelector("[data-back]").onclick = () => goBack("today");
    v.querySelectorAll("[data-o]").forEach((el) => (el.onclick = () => go("lesson", { code: el.dataset.o, tab: "konu" })));
    v.querySelector("#xt").onclick = () => {
      const pool = shuffle(codes.flatMap((k) => S.bundle.lessons[k].sorular));
      const qs = pool.slice(0, Math.min(15, codes.length * 3, pool.length));
      S.quiz = { kod: "YAZILI-" + Date.now(), custom: true, exam: true, title: e.title + " · karma test", sub: `${qs.length} soru · ${Math.ceil(qs.length * 1.5)} dk`,
                 limitSec: Math.ceil(qs.length * 90), sorular: qs, back: "exam", backLabel: "Yazılı modu" };
      S.test = null; go("quiz", { id: e.id });
    };
    v.querySelector("#xz")?.addEventListener("click", () => {
      const el = shuffle(codes.filter((k) => S.bundle.lessons[k].zor).map((k) => shuffle(S.bundle.lessons[k].zor.slice()))), qs = [];
      while (qs.length < 10 && el.some((a) => a.length)) for (const a of el) if (qs.length < 10 && a.length) qs.push(a.pop());
      zorQuiz(qs, e.title + " · zor sorular", "Her konudan karışık", "exam", "Yazılı modu"); go("quiz", { id: e.id });
    });
    v.querySelectorAll("[data-pv]").forEach((b) => (b.onclick = () => go("acik", { id: e.id, p: +b.dataset.pv })));
    v.querySelector("#xc").onclick = () => { S.cardSet = { title: e.title + " · kartlar", items: shuffle(codes.flatMap(cardItems)) }; go("cards", { set: 1, id: e.id }); };
    v.querySelector("#xr").onclick = async () => {
      const due = (await Api.call("review", { dueOnly: false })).filter((x) => codes.includes(x.outcome_code) && S.qmap[x.question_id]);
      if (!due.length) return toast("Bu konularda yanlışın yok, harika!");
      S.quiz = { kod: "YZYAN-" + Date.now(), custom: true, exam: false, title: "Yazılı · yanlışlarım", sub: `${due.length} soru`,
                 sorular: shuffle(due.map((x) => S.qmap[x.question_id])).slice(0, 25), back: "exam", backLabel: "Yazılı modu" };
      S.test = null; go("quiz", { id: e.id });
    };
  }

  // Sınav konularının açık uçlu soruları yaklaşık onar soruluk provalara bölünür; aynı konunun soruları provalara dağılır
  function provalar(e) {
    const qs = examOutcomes(e).flatMap((k) => (S.bundle.lessons[k].acik || []).map((q) => ({ ...q, oc: k }))), n = Math.max(1, Math.round(qs.length / 10)), P = Array.from({ length: n }, () => []);
    qs.forEach((q, i) => P[i % n].push(q)); return P.filter((x) => x.length);
  }
  function provaPuan(qs, st) {
    const g = qs.filter((q) => st[q.id] && !st[q.id].del), tam = qs.reduce((a, q) => a + q.puan, 0);
    return { n: g.length, p: Math.round((g.reduce((a, q) => a + (+st[q.id].s / 2) * q.puan, 0) / tam) * 100) };
  }
  async function viewAcik(v) {
    const e = (await sinavlar()).find((x) => x.id === S.route.id);
    if (!e) return go("today");
    const PR_ = provalar(e), p = PR_[S.route.p] ? S.route.p : 0, qs = PR_[p] || [];
    v.innerHTML = `<button class="btn ghost back" data-back>‹ Yazılı modu</button><h1>${ic("pen-line")} ${PR_.length > 1 ? `${p + 1}. yazılı provası` : "Yazılı provası"}</h1><p class="sub">${esc(e.title)} · ${qs.length} soru · ${qs.length * 4} dakika</p><div id="pane"></div>`;
    v.querySelector("[data-back]").onclick = () => goBack("exam", { id: e.id });
    // Sonuç ebeveynin Özet'inde görünsün diye saklanır (state "prova")
    paneAcik(v.querySelector("#pane"), qs, { showSource: true, onScore: async () => {
      const x = provaPuan(qs, (await Api.call("state_get", { key: "acik" })) || {});
      Api.call("state_merge", { key: "prova", patch: { [`${e.subject}:${e.exam_date}:${p + 1}`]: { d: e.subject, t: e.exam_date, no: p + 1, top: PR_.length, p: x.p, n: x.n, s: qs.length, at: Date.now() } } }).catch(() => {});
    } });
  }

  // ---------------------------------------------------------- puan, seviye ve ödül mağazası
  const LEVELS = ["Çırak", "Meraklı", "Kâşif", "Araştırmacı", "Usta", "Bilge", "Uzman", "Üstat", "Efsane"];
  const levelName = (n) => LEVELS[Math.min(LEVELS.length - 1, Math.max(0, n - 1))];
  async function renderRewards(el) {
    let R = null;
    try { R = await Api.call("rewards"); } catch (_) {}
    if (!el.isConnected) return;
    const p = R?.points;
    if (!p) { el.innerHTML = `<div class="card muted small">${ic("trophy")} Puanların ilk eşitlemeden sonra burada görünecek.</div>`; return; }
    const span = Math.max(1, p.next_at - p.level_at), into = p.earned - p.level_at;
    const PART = { gorev: "Görevler", dogru: "Doğru cevaplar", odak: "Odak turları", odev: "Ödevler", okuma: "Okuma", deneme: "Denemeler" };
    el.innerHTML = `
      <div class="card levelcard"><div class="row"><div class="lvl">${p.level}</div><div class="grow"><b>Seviye ${p.level} · ${esc(levelName(p.level))}</b>
          <div class="meter"><i style="width:${Math.min(100, (into / span) * 100)}%"></i></div>
          <div class="muted small">${p.next_at - p.earned} puan sonra seviye ${p.level + 1} (${esc(levelName(p.level + 1))})</div></div>
        <div class="pts"><b>${p.balance}</b><span class="muted small">harcanabilir puan</span></div></div>
        <details class="small" style="margin-top:8px"><summary class="muted">Puanlar nereden geldi? (toplam ${p.earned})</summary>
          ${Object.entries(p.parts || {}).filter(([, v]) => v).map(([k, v]) => `<div class="row"><span class="grow">${PART[k] || k}</span><b>${v}</b></div>`).join("")}
          <div class="muted" style="margin-top:4px">Görev 20 · doğru cevap 2 (ipucuyla 1) · odak turu 10 · ödev 10 · okuma 5 dk'da 1 · deneme 15</div></details></div>
      <h2>${ic("gift")} Ödül mağazası</h2>
      ${R.items.length ? `<div class="shop">${R.items.map((it) => `<div class="card shopitem"><b>${esc(it.title)}</b><div class="cost">${it.cost} puan</div>
          <button class="btn ${p.balance >= it.cost ? "primary" : ""}" data-buy="${esc(it.id)}" ${p.balance >= it.cost ? "" : "disabled"}>${p.balance >= it.cost ? "İste" : `${it.cost - p.balance} puan eksik`}</button></div>`).join("")}</div>`
        : `<div class="card muted small">Ailen henüz ödül eklemedi.</div>`}
      ${R.requests.length ? `<h2>Taleplerim</h2><div class="stack">${R.requests.slice(0, 10).map((r) => `<div class="card row small"><span class="grow"><b>${esc(r.title)}</b> · ${r.cost} puan<br><span class="muted">${esc(new Date(r.created_at).toLocaleDateString("tr-TR", { day: "numeric", month: "short" }))}</span></span>
          <span class="badge ${r.status === "onaylandi" ? "bitti" : r.status === "reddedildi" ? "test" : ""}">${{ bekliyor: "Onay bekliyor", onaylandi: "Onaylandı", reddedildi: "Reddedildi" }[r.status]}</span>
          ${r.status === "bekliyor" ? `<button class="btn ghost small" data-cancel="${esc(r.id)}">Vazgeç</button>` : ""}</div>`).join("")}</div>` : ""}`;
    el.querySelectorAll("[data-buy]").forEach((b) => (b.onclick = async () => {
      const it = R.items.find((x) => x.id === b.dataset.buy);
      if (!confirm(`"${it.title}" için ${it.cost} puan harcansın mı? Ailen onaylayınca ödülün hazır.`)) return;
      b.disabled = true; b.textContent = "Gönderiliyor…";
      try { await Api.call("reward_request", { itemId: it.id }); beep(true); toast("Talebin ailene gitti"); }
      catch (e) { toast(String(e.message || e)); }
      renderRewards(el);
    }));
    el.querySelectorAll("[data-cancel]").forEach((b) => (b.onclick = async () => {
      try { await Api.call("reward_cancel", { id: b.dataset.cancel }); toast("Talep geri alındı"); } catch (e) { toast(String(e.message || e)); }
      renderRewards(el);
    }));
  }
  // ---------------------------------------------------------- seri, rozetler, ödül, okul sınavları
  const BADGES = [
    ["ilk", "sprout", "İlk adım", (m) => m.answered >= 1],
    ["s100", "medal", "100 soru", (m) => m.answered >= 100],
    ["s500", "trophy", "500 soru", (m) => m.answered >= 500],
    ["nisan", "target", "Keskin nişancı (%80+, 50+ soru)", (m) => m.answered >= 50 && m.correct / m.answered >= 0.8],
    ["seri3", "flame", "3 gün seri", (m) => m.best_streak >= 3],
    ["seri7", "zap", "7 gün seri", (m) => m.best_streak >= 7],
    ["seri30", "crown", "30 gün seri", (m) => m.best_streak >= 30],
    ["konu10", "library", "10 konu çalıştı", (m) => m.outcomes >= 10],
    ["konu25", "brain", "25 konu çalıştı", (m) => m.outcomes >= 25],
  ];
  async function renderMotivation(el) {
    let m, exams = [];
    let pts = null;
    try { m = await Api.call("motivation"); exams = await sinavlar(); pts = (await Api.call("rewards").catch(() => null))?.points; } catch (_) { return; }
    const got = BADGES.filter((b) => b[3](m));
    const upcoming = exams.filter((e) => e.exam_date >= todayStr()).slice(0, 3);
    const days = (d) => Math.round((new Date(d) - new Date(todayStr())) / 864e5);
    const goal = m.reward_goal;
    el.innerHTML = `
      <div class="moti">
        <div class="card mstat"><div class="big">${ic("flame", "fire")} ${m.streak}</div><div class="muted small">gün seri · en iyi ${m.best_streak}</div></div>
        <div class="card mstat"><div class="big">${m.answered}</div><div class="muted small">çözülen soru · %${m.answered ? Math.round((m.correct / m.answered) * 100) : 0} doğru</div></div>
        ${pts ? `<div class="card mstat link" id="lvl"><div class="big">${ic("trophy")} ${pts.level}</div><div class="muted small">${esc(levelName(pts.level))} · ${pts.balance} puan</div></div>` : ""}
        ${goal > 0 ? `<div class="card mstat grow2"><div class="row"><b class="grow">${ic("gift")} ${esc(m.reward_text || "Haftalık ödül")}</b><span class="small">${Math.min(m.week_done, goal)} / ${goal} görev</span></div>
          <div class="meter"><i style="width:${Math.min(100, (m.week_done / goal) * 100)}%"></i></div>
          <div class="muted small">${m.reward_approved ? "Ailen ödülü onayladı!" : m.week_done >= goal ? "Hedefe ulaştın! Ailen onaylayınca ödülün hazır." : `${goal - m.week_done} görev kaldı`}</div></div>` : ""}
      </div>
      ${got.length ? `<div class="badges">${got.map((b) => `<span class="bdg" title="${esc(b[2])}">${ic(b[1])} ${esc(b[2])}</span>`).join("")}</div>` : ""}
      ${"" /* yaklaşan yazılılar */}${upcoming.length ? `<div class="card exams"><b>${ic("calendar-days")} Yaklaşan yazılılar</b>${upcoming.map((e) => `<div class="row"><span class="grow">${esc(e.title)}</span>
        <span class="badge ${days(e.exam_date) <= 3 ? "test" : ""}">${days(e.exam_date) === 0 ? "Bugün" : days(e.exam_date) + " gün"}</span></div>`).join("")}</div>` : ""}`;
    el.querySelector("#lvl")?.addEventListener("click", () => go("progress"));
  }

  function openTask(t) {
    S.task = { id: t.id, kind: t.kind, count: t.question_count, duration: t.duration_min, openedAt: Date.now(), done: t.progress?.status === "bitti",
               prevSec: t.progress?.spent_sec || 0, read: false, ex: new Set() };
    if (!S.task.done) Api.call("task_progress", { taskId: t.id, status: "basladi", addSec: 0 });
    S.test = null;
    S.route = { name: "lesson", code: t.outcome_code, tab: KIND_TAB[t.kind] };
    pushRoute();
    render();
  }

  async function closeTask(finish) {
    const t = S.task;
    if (!t) return;
    S.task = null;
    const sec = Math.round((Date.now() - t.openedAt) / 1000);
    await Api.call("task_progress", { taskId: t.id, status: finish ? "bitti" : "basladi", addSec: sec });
  }

  // ---------------------------------------------------------- görev tamamlama koşulları
  // Konu/tekrar: anlatımın sonuna kadar inmek + en az süre. Örnek: tüm örneklerin cevabını açmak + en az süre.
  // Test/deneme: test bitince görev kendiliğinden tamamlanır (elle işaretleme yok).
  function taskReq(t) {
    const L = S.bundle.lessons[S.route.code];
    const elapsed = t.prevSec + (Date.now() - t.openedAt) / 1000;
    const plan = (t.duration || 20) * 60;
    const out = [];
    if (t.kind === "konu" || t.kind === "tekrar") {
      out.push({ ok: t.read, text: "Konu anlatımını sonuna kadar oku" });
      const min = Math.min(plan * 0.5, 600);
      out.push({ ok: elapsed >= min, text: elapsed >= min ? `En az ${Math.round(min / 60)} dk çalış` : `En az ${Math.round(min / 60)} dk çalış (${Math.max(1, Math.ceil((min - elapsed) / 60))} dk kaldı)` });
    } else if (t.kind === "ornek") {
      const n = L?.ornekler.length || 0;
      out.push({ ok: t.ex.size >= n, text: `Tüm çözümlü örneklerin cevabına kadar ilerle (${Math.min(t.ex.size, n)}/${n})` });
      const min = Math.min(plan * 0.3, 300);
      out.push({ ok: elapsed >= min, text: elapsed >= min ? `En az ${Math.round(min / 60)} dk çalış` : `En az ${Math.round(min / 60)} dk çalış (${Math.max(1, Math.ceil((min - elapsed) / 60))} dk kaldı)` });
    }
    return out;
  }
  function renderFinish() {
    const box = document.getElementById("finbox"), t = S.task;
    if (!box) return;
    if (!t) { box.innerHTML = ""; return; }
    if (t.done) { box.innerHTML = `<div class="card row finok">${ic("circle-check")}<span class="grow">Bu görev tamamlandı.</span></div>`; return; }
    if (t.kind === "test" || t.kind === "deneme") {
      box.innerHTML = `<div class="card row finreq">${ic("clipboard-pen-line")}<span class="grow">Testi bitirdiğinde görev kendiliğinden tamamlanır.</span></div>`;
      return;
    }
    const req = taskReq(t), all = req.every((r) => r.ok);
    box.innerHTML = `<div class="card finreq">
        <b>Görevi tamamlamak için</b>
        ${req.map((r) => `<div class="row small ${r.ok ? "okline" : "muted"}">${ic(r.ok ? "circle-check" : "circle")}<span>${esc(r.text)}</span></div>`).join("")}
        <button class="btn primary" id="fin" ${all ? "" : "disabled"} style="margin-top:10px">${ic("check")} Görevi tamamla</button>
      </div>`;
    box.querySelector("#fin").onclick = async () => { if (!taskReq(S.task).every((r) => r.ok)) return; await closeTask(true); beep(true); toast("Görev tamamlandı"); goBack("today"); };
  }
  setInterval(() => { if (S.task && !S.task.done && S.route.name === "lesson" && !document.hidden) renderFinish(); }, 15000);
  function watchReadEnd(el) {
    if (!el || !S.task || S.task.read) return;
    const root = document.querySelector(".main");
    const io = new IntersectionObserver((es) => {
      if (es.some((e) => e.isIntersecting) && S.task) { S.task.read = true; io.disconnect(); renderFinish(); }
    }, { root: root && root.scrollHeight > root.clientHeight ? root : null, threshold: 0 });
    io.observe(el);
  }
  async function markTaskDone() {
    const t = S.task;
    if (!t || t.done) return;
    t.done = true;
    const sec = Math.round((Date.now() - t.openedAt) / 1000);
    t.openedAt = Date.now(); t.prevSec += sec;
    await Api.call("task_progress", { taskId: t.id, status: "bitti", addSec: sec });
    toast("Görev tamamlandı");
  }

  // ---------------------------------------------------------- tarih yardımcıları
  const addDays = (d, n) => { const x = new Date(d + "T12:00:00"); x.setDate(x.getDate() + n); return x.toISOString().slice(0, 10); };
  const dayLabel = (d) => {
    const n = Math.round((new Date(d + "T12:00:00") - new Date(todayStr() + "T12:00:00")) / 864e5);
    if (n === 0) return "Bugün"; if (n === 1) return "Yarın"; if (n === -1) return "Dün";
    if (n < 0) return `${-n} gün gecikti`;
    return new Date(d + "T12:00:00").toLocaleDateString("tr-TR", { weekday: "short", day: "numeric", month: "short" });
  };
  const subjName = (code) => (S.bundle.curricula.find((c) => c.subject === code)?.subject_name) || code || "";

  // ---------------------------------------------------------- okul ödevleri
  function hwCard(h) {
    const late = !h.done_at && h.due_date < todayStr();
    return `<div class="card hw ${h.done_at ? "done" : ""}">
      <button class="chk" data-hwdone="${esc(h.id)}" data-v="${h.done_at ? 0 : 1}" title="Tamamlandı">${h.done_at ? ic("square-check-big") : ic("square")}</button>
      <div class="grow">
        <div class="row">${h.subject ? `<span class="badge">${esc(subjName(h.subject))}</span>` : ""}<span class="small ${late ? "err" : "muted"}">${esc(dayLabel(h.due_date))}</span></div>
        <div class="title">${esc(h.title)}</div>${h.details ? `<div class="muted small">${esc(h.details)}</div>` : ""}
      </div>
      ${S.hwFoto?.[h.id] ? `<button class="btn ghost small" data-hwsee="${esc(h.id)}" title="Fotoğrafı gör">${ic("image")}</button>` : ""}
      <label class="btn ghost small" title="Ödev fotoğrafı ekle">${ic("camera")}<input type="file" accept="image/*" capture="environment" data-hwph="${esc(h.id)}" hidden></label>
      ${h.mine ? `<button class="btn ghost small" data-hwdel="${esc(h.id)}" title="Sil">${ic("trash-2")}</button>` : ""}
    </div>`;
  }
  function bindHw(root, after) {
    root.querySelectorAll("[data-hwph]").forEach((b) => (b.onchange = () => b.files?.[0] && hwPhoto(b.dataset.hwph, b.files[0], after)));
    root.querySelectorAll("[data-hwsee]").forEach((b) => (b.onclick = () => hwPhotoShow(b.dataset.hwsee)));
    root.querySelectorAll("[data-hwdone]").forEach((b) => (b.onclick = async (e) => {
      e.stopPropagation();
      const done = b.dataset.v === "1";
      await Api.call("homework_done", { id: b.dataset.hwdone, done });
      if (done) { beep(true); toast("Aferin! Ödev tamamlandı"); }
      after();
    }));
    root.querySelectorAll("[data-hwdel]").forEach((b) => (b.onclick = async (e) => {
      e.stopPropagation();
      if (!confirm("Bu ödevi silmek istiyor musun?")) return;
      await Api.call("homework_delete", { id: b.dataset.hwdel }); after();
    }));
  }
  // Ödevin konusu: başlıktaki sözcükler bir ders başlığıyla eşleşirse o ders, yoksa dersin okulda bu hafta işlenen konusu
  function hwKonu(h) {
    if (!h.subject) return null;
    const kok = (s) => (s || "").toLocaleLowerCase("tr").match(/[a-zçğıöşü]{5,}/g)?.map((w) => w.slice(0, 5)) || [];
    const w = new Set(kok(`${h.title} ${h.details || ""}`));
    let en = null, puan = 0;
    if (w.size) for (const k of Object.keys(S.bundle.lessons)) {
      const m = S.index[k]; if (m?.subject !== h.subject || m.grade !== S.grade) continue;
      const p = new Set(kok(S.bundle.lessons[k].baslik).filter((x) => w.has(x))).size;
      if (p > puan) { en = k; puan = p; }
    }
    return en || gunlukKonu(h.subject, todayStr());
  }
  function isinma(code) {
    const L = S.bundle.lessons[code], al = (z, n) => shuffle(L.sorular.filter((q) => q.zorluk === z)).slice(0, n);
    const qs = [...al(1, 2), ...al(2, 3)];
    S.quiz = { kod: "ISINMA-" + Date.now(), gunluk: true, custom: true, exam: false, keepOrder: true, title: "Isınma", sub: L.baslik, sorular: qs.map((q) => ({ ...q, oc: code })),
               back: "today", backLabel: "Bugün", onFinish: () => {} };
    S.test = null; go("quiz");
  }
  async function renderHomeworkToday(el) {
    let list = [];
    try { list = await Api.call("homework_list"); S.hwFoto = (await Api.call("state_get", { key: "odevfoto" })) || {}; } catch (_) { return; }
    if (!el.isConnected) return;
    const acik = list.filter((h) => !h.done_at && h.due_date >= addDays(todayStr(), -7)).sort((a, b) => (a.due_date < b.due_date ? -1 : 1)), due = acik.slice(0, 3);
    el.innerHTML = `<div class="row"><h2 class="grow">${ic("notebook-pen")} Ödevlerim</h2><button class="btn ghost small" id="hwyeni">＋ Ödev ekle</button></div>
      <div class="stack">${due.length ? due.map((h) => { const k = hwKonu(h); return hwCard(h) + (k ? `<button class="btn small isin" data-isin="${esc(k)}">${ic("zap")} Önce ısın: ${esc(S.bundle.lessons[k].baslik)} (5 soru)</button>` : ""); }).join("")
        : `<div class="card muted small">Yazılı ödev yok. Okuldan ödev geldiyse ekle, bitirince işaretle.</div>`}
        ${acik.length > 3 ? `<button class="btn ghost small" id="hwhepsi">${acik.length - 3} ödev daha</button>` : ""}</div>`;
    el.querySelector("#hwyeni").onclick = () => go("homework", { ekle: 1 });
    el.querySelector("#hwhepsi")?.addEventListener("click", () => go("homework"));
    el.querySelectorAll("[data-isin]").forEach((b) => (b.onclick = () => isinma(b.dataset.isin)));
    bindHw(el, () => renderHomeworkToday(el));
  }
  async function viewHomework(v) {
    const list = await Api.call("homework_list");
    S.hwFoto = (await Api.call("state_get", { key: "odevfoto" }).catch(() => null)) || {};
    const t = todayStr(), t1 = addDays(t, 1);
    const open = list.filter((h) => !h.done_at);
    const groups = [
      [`${ic("alarm-clock")} Geciken`, open.filter((h) => h.due_date < t)],
      [`${ic("pin")} Bugün ve yarın`, open.filter((h) => h.due_date >= t && h.due_date <= t1)],
      [`${ic("calendar")} Sonra`, open.filter((h) => h.due_date > t1)],
      [`${ic("check-check")} Tamamlanan (son 2 hafta)`, list.filter((h) => h.done_at).sort((a, b) => (a.done_at < b.done_at ? 1 : -1))],
    ];
    const subs = S.bundle.curricula.filter((c) => c.grade === S.grade);
    v.innerHTML = `<h1>Ödevler</h1><p class="sub">Okuldan gelen ödevlerini buraya yaz; bitince işaretle. Ailen de ödev ekleyebilir.</p>
      <details class="card" id="hwform"><summary><b>＋ Ödev ekle</b></summary>
        <form id="hf" class="stack" style="margin-top:12px">
          <div class="field"><label>Ders</label><select name="subject"><option value="">—</option>${subs.map((c) => `<option value="${esc(c.subject)}">${esc(c.subject_name)}</option>`).join("")}</select></div>
          <div class="field"><label>Ödev</label><input name="title" maxlength="200" required placeholder="Örn. Sayfa 42, 1–10. sorular"></div>
          <div class="field"><label>Açıklama (isteğe bağlı)</label><textarea name="details" maxlength="2000" rows="2"></textarea></div>
          <div class="field"><label>Teslim tarihi</label><input name="due" type="date" required value="${t1}"></div>
          <p class="err" id="he"></p><button class="btn primary">Kaydet</button>
        </form></details>
      ${groups.map(([name, xs]) => xs.length ? `<h2>${name}</h2><div class="stack">${xs.map(hwCard).join("")}</div>` : "").join("")}
      ${list.length ? "" : `<div class="card empty">Henüz ödev yok.</div>`}`;
    if (S.route.ekle) { v.querySelector("#hwform").open = true; v.querySelector("#hf [name=title]").focus(); }
    bindHw(v, () => render());
    v.querySelector("#hf").onsubmit = async (e) => {
      e.preventDefault();
      const f = new FormData(e.target);
      try {
        await Api.call("homework_add", { subject: f.get("subject") || null, title: f.get("title"), details: f.get("details") || null, dueDate: f.get("due") });
        toast("Ödev eklendi"); render();
      } catch (err) { document.getElementById("he").textContent = String(err); }
    };
  }

  // ---------------------------------------------------------- okuma günlüğü
  async function viewReading(v) {
    const list = await Api.call("reading_list");
    const mon = (() => { const d = new Date(todayStr() + "T12:00:00"); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return d.toISOString().slice(0, 10); })();
    const week = list.filter((r) => r.read_on >= mon);
    const pages = week.reduce((a, r) => a + (r.pages || 0), 0), mins = week.reduce((a, r) => a + (r.minutes || 0), 0);
    const finished = new Set(list.filter((r) => r.finished).map((r) => r.book_title.toLocaleLowerCase("tr"))).size;
    const books = [...new Map(list.map((r) => [r.book_title.toLocaleLowerCase("tr"), r])).values()];
    const current = books.find((b) => !list.some((r) => r.finished && r.book_title.toLocaleLowerCase("tr") === b.book_title.toLocaleLowerCase("tr")));
    v.innerHTML = `<h1>Okuma</h1><p class="sub">Her gün biraz oku, buraya yaz. Ailen okuduklarını görür.</p>
      <div class="moti">
        <div class="card mstat"><div class="big">${ic("file-text")} ${pages}</div><div class="muted small">bu hafta sayfa</div></div>
        <div class="card mstat"><div class="big">${ic("timer")} ${mins}</div><div class="muted small">bu hafta dakika</div></div>
        <div class="card mstat"><div class="big">${ic("library")} ${finished}</div><div class="muted small">bitirilen kitap</div></div>
      </div>
      <div class="card"><form id="rf" class="stack">
        <b>Bugün ne okudun?</b>
        <div class="field"><label>Kitap</label><input name="book" list="books" maxlength="200" required value="${esc(current?.book_title || "")}">
          <datalist id="books">${books.map((b) => `<option value="${esc(b.book_title)}">`).join("")}</datalist></div>
        <div class="field"><label>Yazar</label><input name="author" maxlength="120" value="${esc(current?.author || "")}"></div>
        <div class="row"><div class="field grow"><label>Sayfa</label><input name="pages" type="number" min="0" max="2000" value="10"></div>
          <div class="field grow"><label>Dakika</label><input name="minutes" type="number" min="0" max="600" value="20"></div></div>
        <div class="field"><label>Kısa not / özet (isteğe bağlı)</label><textarea name="note" rows="2" maxlength="1000" placeholder="Bugün okuduğun bölümde ne oldu?"></textarea></div>
        <label class="row small"><input type="checkbox" name="fin"> Kitabı bitirdim</label>
        <p class="err" id="re"></p><button class="btn primary">Kaydet</button>
      </form></div>
      <h2>Son okumalar</h2>
      <div class="stack">${list.slice(0, 40).map((r) => `<div class="card row"><span class="grow"><b>${esc(r.book_title)}</b>${r.author ? ` <span class="muted small">· ${esc(r.author)}</span>` : ""}
        ${r.note ? `<br><span class="small">${esc(r.note)}</span>` : ""}</span>
        <span class="small muted" style="text-align:right">${esc(dayLabel(r.read_on))}<br>${r.pages} sf · ${r.minutes} dk ${r.finished ? "· bitti" : ""}</span></div>`).join("") || `<div class="card empty">Henüz kayıt yok.</div>`}</div>`;
    const bookIn = v.querySelector("[name=book]"), authIn = v.querySelector("[name=author]");
    bookIn.onchange = () => { const b = books.find((x) => x.book_title === bookIn.value); if (b && b.author) authIn.value = b.author; };
    v.querySelector("#rf").onsubmit = async (e) => {
      e.preventDefault();
      const f = new FormData(e.target);
      try {
        await Api.call("reading_add", { bookTitle: f.get("book"), author: f.get("author") || null, pages: +f.get("pages") || 0,
          minutes: +f.get("minutes") || 0, note: f.get("note") || null, finished: !!f.get("fin"), readOn: todayStr() });
        beep(true); toast(f.get("fin") ? "Tebrikler, bir kitap daha bitti!" : "Okuma kaydedildi"); render();
      } catch (err) { document.getElementById("re").textContent = String(err); }
    };
  }

  // ---------------------------------------------------------- odak modu (pomodoro)
  // S.focus: { phase: "calis" | "mola" | "bitti", startedAt, endsAt, workMin, breakMin, taskId }
  function focusStart() {
    const c = S.access.controls;
    const workMin = c.focus_min || 25, breakMin = c.break_min || 5;
    S.focus = { phase: "calis", startedAt: Date.now(), endsAt: Date.now() + workMin * 60000, workMin, breakMin, taskId: S.task?.id || null, intr: 0 };
    toast(`Odak modu: ${workMin} dakika. Başarılar!`);
    focusPill(); reportActivity();
  }
  function focusStop() {
    const f = S.focus;
    if (f && f.phase === "calis") {
      const min = Math.floor((Date.now() - f.startedAt) / 60000);
      if (min >= 1) Api.call("focus_record", { startedAt: new Date(f.startedAt).toISOString(), minutes: min, completed: false, taskId: f.taskId, interruptions: f.intr || 0 });
    }
    S.focus = null; focusPill(); reportActivity();
  }
  function focusTick() {
    const f = S.focus;
    if (!f || f.phase === "bitti" || Date.now() < f.endsAt) return;
    if (f.phase === "calis") {
      Api.call("focus_record", { startedAt: new Date(f.startedAt).toISOString(), minutes: f.workMin, completed: true, taskId: f.taskId, interruptions: f.intr || 0 });
      beep(true); setTimeout(() => beep(true), 300);
      toast(`Süper! ${f.breakMin} dakika mola zamanı`);
      S.focus = { ...f, phase: "mola", endsAt: Date.now() + f.breakMin * 60000 };
    } else {
      beep(true);
      toast("Mola bitti. Yeni tura hazır mısın?");
      S.focus = { ...f, phase: "bitti" };
    }
  }
  function focusPill() {
    let el = document.getElementById("focuspill");
    if (!S.focus) { if (el) el.remove(); return; }
    if (!el) { el = document.createElement("div"); el.id = "focuspill"; document.body.appendChild(el); }
    const f = S.focus;
    const left = Math.max(0, Math.ceil((f.endsAt - Date.now()) / 1000));
    const mm = String(Math.floor(left / 60)).padStart(2, "0"), ss = String(left % 60).padStart(2, "0");
    const label = f.phase === "calis" ? `${ic("target")} Odak ${mm}:${ss}${f.intr ? ` <small>· ${f.intr} kesinti</small>` : ""}` : f.phase === "mola" ? `${ic("coffee")} Mola ${mm}:${ss}` : `${ic("circle-check")} Tur bitti`;
    el.className = f.phase;
    el.innerHTML = `<span>${label}</span>${f.phase === "bitti" ? `<button data-f="again">${ic("play")} Yeni tur</button>` : ""}<button data-f="stop" title="Durdur">${ic("x")}</button>`;
    el.querySelector("[data-f=stop]").onclick = focusStop;
    const again = el.querySelector("[data-f=again]"); if (again) again.onclick = focusStart;
  }
  setInterval(() => { if (S.focus) { focusTick(); focusPill(); } }, 1000);
  // Odak sırasında pencereden/uygulamadan çıkma = kesinti (5 sn'den uzun)
  let awayAt = 0;
  const away = () => { if (S.focus?.phase === "calis" && !awayAt) awayAt = Date.now(); };
  const back = () => {
    if (!awayAt) return;
    const sec = (Date.now() - awayAt) / 1000; awayAt = 0;
    if (S.focus?.phase === "calis" && sec >= 5) { S.focus.intr = (S.focus.intr || 0) + 1; toast(`Odak kesildi (${S.focus.intr}). Hadi devam!`); }
  };
  addEventListener("blur", away); addEventListener("focus", back);
  document.addEventListener("visibilitychange", () => (document.hidden ? away() : back()));

  // ---------------------------------------------------------- telefon denetimi (state "denetim": tel = kendiliğinden, el = elle denenenler; ebeveyn Kontrol'de görür)
  async function denetimSessiz() {
    const r = { at: Date.now(), b: "hata", i: 0, d: 0, kur: matchMedia("(display-mode: standalone)").matches ? 1 : 0 };
    const sure = (p) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error("süre")), 8000))]);
    try { r.b = await sure(Api.push(false)); } catch (_) {}
    try {
      const k = (await caches.keys()).filter((x) => x.startsWith("cr-student-"));
      for (const n of k) { const c = await caches.open(n); if ((await c.match("index.html")) && (await c.match("data/content.bundle.json"))) r.i = 1; }
      if (!navigator.serviceWorker?.controller) r.i = 0;
    } catch (_) {}
    try { r.d = (await navigator.storage.persisted()) || (await sure(navigator.storage.persist())) ? 1 : 0; } catch (_) {}
    try { const e = await navigator.storage.estimate(); r.bos = Math.round((e.quota - e.usage) / 1048576); } catch (_) {}
    return r;
  }
  const denetimOku = async () => (await Promise.resolve(Api.call("state_get", { key: "denetim" })).catch(() => null)) || {};
  async function denetimKendi() {  // değişince ya da 3 günde bir yazılır
    if (!Api.web || !Api.push) return;
    const r = await denetimSessiz(), e = (await denetimOku()).tel, oz = (x) => x && [x.b, x.i, x.d, x.kur].join();
    if (!navigator.onLine && r.b === "hata") return;
    if (oz(e) !== oz(r) || Date.now() - e.at > 3 * 864e5) await Api.call("state_merge", { key: "denetim", patch: { tel: r } });
  }
  async function denetimSheet() {
    const o = overlay(`<h2 style="margin-top:0">${ic("smartphone")} Telefon denetimi</h2><div id="dn">Bakılıyor…</div><div class="row" style="margin-top:14px;justify-content:flex-end"><button class="btn primary" id="dnx">Kapat</button></div>`);
    o.querySelector("#dnx").onclick = () => o.remove();
    const r = await denetimSessiz(), el = { ...((await denetimOku()).el || {}) }; if (!o.isConnected) return;
    Promise.resolve(Api.call("state_merge", { key: "denetim", patch: { tel: r } })).catch(() => {});
    const yaz = (k, v) => { el[k] = v; el.at = Date.now(); Promise.resolve(Api.call("state_merge", { key: "denetim", patch: { el: { ...el } } })).catch(() => {}); };
    const sat = (id, ad, durum, not, btn) => `<div class="dnr" data-r="${id}"><div class="row"><span class="dni ${durum === 1 ? "ok" : durum === 0 ? "bad" : ""}">${durum === 1 ? ic("check") : durum === 0 ? "!" : "?"}</span><span class="grow"><b>${ad}</b><br><span class="muted small" data-n>${not}</span></span>${btn ? `<button class="btn small" data-b>${btn}</button>` : ""}</div><div data-k></div></div>`;
    const B = { acik: [1, "İzin var. Gerçekten geliyor mu, dene."], "izin-yok": [0, "Kapalı."], engelli: [0, "Telefon ayarlarından ClasssRoom bildirimlerine izin ver."], desteklenmiyor: [0, "Bu tarayıcı bildirim göstermiyor."] }[r.b] || [null, "İnternet yokken bakılamadı."];
    o.querySelector("#dn").innerHTML = sat("b", "Bildirim", el.b === 0 ? 0 : B[0], B[1], r.b === "izin-yok" ? "Aç" : r.b === "acik" ? "Dene" : "")
      + sat("i", "İnternetsiz çalışma", r.i, r.i ? "Dersler telefona indi." : "Dersler henüz inmedi. İnternete bağlıyken uygulamayı kapatıp yeniden aç.", "")
      + sat("m", "Mikrofon", el.m ?? null, el.m === 1 ? "Çalışıyor." : "İngilizce konuşma için.", "Dene")
      + sat("s", "İngilizce ses", el.s ?? null, el.s === 1 ? "Çalışıyor." : "Dinleme alıştırmaları için.", "Dinle")
      + sat("f", "Ödev fotoğrafı", el.f ?? null, el.f === 1 ? "Çalışıyor." : "Bir şeyin fotoğrafını çek; hiçbir yere gönderilmez.", "Dene");
    const R = (k) => o.querySelector(`[data-r="${k}"]`), son = (k, ok, not) => { if (!o.isConnected) return; const x = R(k), i = x.querySelector(".dni"); i.className = "dni " + (ok ? "ok" : "bad"); i.innerHTML = ok ? ic("check") : "!"; x.querySelector("[data-n]").textContent = not; x.querySelector("[data-k]").innerHTML = ""; yaz(k, ok ? 1 : 0); };
    const sor = (k, soru, evet, hayir) => { const d = R(k).querySelector("[data-k]"); d.innerHTML = `<div class="row small" style="margin:8px 0 0 38px"><span class="grow">${soru}</span><button class="btn small" data-h>Hayır</button><button class="btn small primary" data-e>Evet</button></div>`; d.querySelector("[data-e]").onclick = () => son(k, true, evet); d.querySelector("[data-h]").onclick = () => son(k, false, hayir); };
    const bas = (k, f) => { const b = R(k).querySelector("[data-b]"); if (b) b.onclick = async () => { b.disabled = true; try { await f(b); } finally { b.disabled = false; } }; };
    bas("b", async () => {
      if (r.b === "izin-yok") { let s = "engelli"; try { s = await Api.push(true); } catch (_) {} if (s === "acik") { o.remove(); return denetimSheet(); } return son("b", false, "İzin verilmedi. Telefon ayarlarından açabilirsin."); }
      try { const reg = await navigator.serviceWorker.ready; await reg.showNotification("Deneme bildirimi", { body: "Bunu görüyorsan bildirimler çalışıyor.", icon: "icon-192.png", badge: "icon-192.png", tag: "deneme" }); sor("b", "Ekranın üstünde bildirim çıktı mı?", "Çalışıyor.", "Rahatsız etme açık mı, bak. Telefon ayarlarında Pil › Arka plan kullanım sınırları bölümünden ClasssRoom'u uyutulmayan uygulamalara ekle."); }
      catch (_) { son("b", false, "Bildirim gösterilemedi. Telefon ayarlarından izinleri kontrol et."); }
    });
    bas("m", async (b) => {
      if (!navigator.mediaDevices?.getUserMedia) return son("m", false, "Bu telefonda mikrofona ulaşılamıyor.");
      let s; try { s = await navigator.mediaDevices.getUserMedia({ audio: true }); } catch (_) { return son("m", false, "Mikrofon izni verilmedi. Telefon ayarlarından izin verebilirsin."); }
      R("m").querySelector("[data-n]").textContent = "Şimdi bir şey söyle…";
      const C = new (window.AudioContext || window.webkitAudioContext)(), an = C.createAnalyser(), d = new Uint8Array(an.fftSize); let en = 0;
      try { await C.resume(); C.createMediaStreamSource(s).connect(an); for (let t = Date.now(); Date.now() - t < 4000 && en < 14; ) { await new Promise((x) => setTimeout(x, 60)); an.getByteTimeDomainData(d); for (const y of d) en = Math.max(en, Math.abs(y - 128)); } }
      finally { s.getTracks().forEach((t) => t.stop()); C.close().catch(() => {}); }
      son("m", en >= 14, en >= 14 ? "Çalışıyor, sesin duyuldu." : "Ses duyulmadı. Mikrofona daha yakın konuşup yeniden dene.");
    });
    bas("s", async () => { if (!("speechSynthesis" in window)) return son("s", false, "Bu telefonda sesli okuma yok."); await sayEnP("Hello! Can you hear me?"); sor("s", "İngilizce cümleyi duydun mu?", "Çalışıyor.", "Medya sesini aç. Yine olmazsa telefon ayarlarından metin okuma için İngilizce dilini indir."); });
    bas("f", async () => { const f = document.createElement("input"); f.type = "file"; f.accept = "image/*"; f.setAttribute("capture", "environment"); f.onchange = async () => { const x = f.files[0]; if (!x) return; try { const m = await createImageBitmap(x); son("f", m.width > 0, "Çalışıyor. Fotoğraf saklanmadı."); m.close(); } catch (_) { son("f", false, "Fotoğraf okunamadı. Kamera ayarında biçimi JPEG yapmayı dene."); } }; f.click(); });
  }

  // ---------------------------------------------------------- telefon bildirimleri
  async function renderPushBanner(el) {
    if (!Api.web || !Api.pushState) return;
    const st = Api.pushState();
    if (st === "granted") { Api.push(false).catch(() => {}); return; }
    if (st !== "default") return;
    el.innerHTML = `<div class="card row"><span class="grow">${ic("bell")} Ödev ve çalışma hatırlatmaları için bildirimleri aç.</span><button class="btn primary" id="pb">Aç</button></div>`;
    el.querySelector("#pb").onclick = async () => {
      try { const r = await Api.push(true); toast(r === "acik" ? "Bildirimler açık" : "Bildirim izni verilmedi"); } catch (e) { toast(String(e)); }
      el.innerHTML = "";
    };
  }

  // ---------------------------------------------------------- dersler
  function viewSubjects(v) {
    if (!S.access.controls.allow_free_study) {
      v.innerHTML = `<h1>Dersler</h1><div class="card empty">Serbest çalışma şu an kapalı.<br>Bugün sekmesindeki görevlerinle devam et.</div>`;
      return;
    }
    const card = (c) => {
      const codes = c.themes.flatMap((t) => t.outcomes.map((o) => o.code));
      const ready = codes.filter((k) => S.bundle.lessons[k]).length;
      return `<div class="card subject" data-g="${c.grade}" data-s="${esc(c.subject)}">
        <div class="muted small">${c.grade}. sınıf</div>
        <div class="name">${esc(c.subject_name)}</div>
        <div class="muted small">${ready} / ${codes.length} konu hazır<span class="mval" data-mg="${c.grade}" data-ms="${esc(c.subject)}"></span></div>
        <div class="meter"><i style="width:${codes.length ? (ready / codes.length) * 100 : 0}%"></i></div>
      </div>`;
    };
    const mine = S.bundle.curricula.filter((c) => c.grade === S.grade);
    const others = [...new Set(S.bundle.curricula.filter((c) => c.grade !== S.grade).map((c) => c.grade))].sort();
    fillSubjectMastery(v);
    v.innerHTML = `<h1>Dersler</h1><p class="sub">${S.grade}. sınıf derslerin.</p><div class="subjects">${mine.map(card).join("")}</div>
      ${others.map((g) => `<details class="card theme" style="margin-top:16px"><summary><span class="grow">${g}. sınıf müfredatı</span><span class="badge">tekrar / ön çalışma</span></summary>
        <div class="subjects" style="margin-top:12px">${S.bundle.curricula.filter((c) => c.grade === g).map(card).join("")}</div></details>`).join("")}`;
    v.querySelectorAll("[data-s]").forEach((el) => (el.onclick = () => go("subject", { grade: +el.dataset.g, subject: el.dataset.s })));
  }

  async function viewSubject(v) {
    const c = S.bundle.curricula.find((x) => x.grade === S.route.grade && x.subject === S.route.subject);
    const codes = c.themes.flatMap((t) => t.outcomes.map((o) => o.code));
    const stats = Object.fromEntries((await Api.call("outcome_stats", { codes })).map(([k, ok, n]) => [k, { ok, n }]));
    const mast = Object.fromEntries((await Api.call("mastery", { codes })).map(([k, m, n]) => [k, n ? m : null]));
    v.innerHTML = `
      <button class="btn ghost back" data-back>‹ Dersler</button>
      <h1>${esc(c.subject_name)} · ${c.grade}. sınıf</h1><p class="sub">${esc(c.program)}</p>
      ${c.themes.map((th) => `
        <details class="card theme" ${th.outcomes.some((o) => S.bundle.lessons[o.code]) ? "open" : ""}>
          <summary><span class="grow">${esc(th.name)}</span>${th.hours ? `<span class="badge">${th.hours} saat</span>` : ""}</summary>
          ${th.outcomes.map((o) => {
            const ready = !!S.bundle.lessons[o.code];
            const st = stats[o.code];
            return `<div class="outcome ${ready ? "ready" : "soon"}" ${ready ? `data-o="${o.code}"` : ""}>
              <span class="code">${o.code}</span><span class="grow">${esc(o.title)}</span>
              ${ready ? (st?.n ? `<span class="muted small">${st.ok}/${st.n}</span>${mchip(mast[o.code])}` : `<span class="muted">›</span>`) : `<span class="badge">yakında</span>`}
            </div>`;
          }).join("")}
        </details>`).join("")}
      ${mebLinksHtml(c.subject, c.grade)}`;
    bindLinks(v);
    v.querySelector("[data-back]").onclick = () => goBack("subjects");
    v.querySelectorAll("[data-o]").forEach((el) => (el.onclick = () => go("lesson", { code: el.dataset.o, tab: "konu" })));
  }

  // ---------------------------------------------------------- ders ekranı
  function viewLesson(v) {
    const L = S.bundle.lessons[S.route.code];
    const meta = S.index[S.route.code];
    const tab = S.route.tab || "konu";
    const backLabel = S.task ? "‹ Bugün" : `‹ ${esc(meta.subjectName)}`;
    v.innerHTML = `
      <button class="btn ghost back" data-back>${backLabel}</button>
      <div class="muted small">${esc(meta.subjectName)} · ${esc(meta.theme)} · ${L.kod}</div>
      <h1>${esc(L.baslik)}</h1>
      <div class="tabs">
        ${[["konu", "Konu Anlatımı"], ...(L.kelimeler?.length ? [["kelimeler", `Kelimeler (${L.kelimeler.length})`]] : []), ...(L.kod.startsWith("ENG") && (L.kelimeler?.length || L.diyaloglar?.length) ? [["pratik", "Dinle & Konuş"]] : []), ...(L.kartlar?.length ? [["kartlar", `Kartlar (${L.kartlar.length})`]] : []), ["ornekler", `Çözümlü Örnekler (${L.ornekler.length})`], ["test", `Test (${L.sorular.length})`], ...(L.acik?.length ? [["acik", `Yazılı (${L.acik.length})`]] : [])]
          .map(([k, l]) => `<button class="tab ${tab === k ? "active" : ""}" data-tab="${k}">${l}</button>`).join("")}
      </div>
      <div id="pane"></div>
      <div id="finbox"></div>`;
    v.querySelector("[data-back]").onclick = () => (S.task ? goBack("today") : goBack("subject", { grade: meta.grade, subject: meta.subject }));
    v.querySelectorAll("[data-tab]").forEach((b) => (b.onclick = () => { S.route.tab = b.dataset.tab; stopTestHooks(); readStop(); render(); }));
    renderFinish();
    const pane = v.querySelector("#pane");
    attachSpeaker(v, L.kod.startsWith("ENG") ? "en-US" : "tr-TR", tab === "konu" ? L.kod : null);
    if (tab === "konu") {
      const can = "speechSynthesis" in window;
      pane.innerHTML = `${can ? `<div class="row readbar"><button class="btn small" id="listen">${ic("headphones")} Dinle</button><button class="btn ghost small" id="lstop" title="Durdur">${ic("square")}</button><span class="muted small grow">Anlatımı baştan sona sesli dinle${L.kod.startsWith("ENG") ? " (İngilizce cümleler İngilizce okunur)" : ""}.</span></div>` : ""}
        <div id="biliyor"></div><div id="prereq"></div><div class="prose" id="konu">${md(L.konu)}</div><div id="readend" style="height:1px"></div><div id="mynotes"></div><div id="kaynak"></div>`;
      watchReadEnd(pane.querySelector("#readend"));
      renderMyNotes(pane.querySelector("#mynotes"), L.kod, pane.querySelector("#konu"));
      renderPrereq(pane.querySelector("#prereq"), L.kod); renderBiliyor(pane.querySelector("#biliyor"), L);
      renderResources(pane.querySelector("#kaynak"), L.kod);
      if (can) {
        const lb = pane.querySelector("#listen");
        lb.onclick = () => readAloud(pane.querySelector("#konu"), L.kod.startsWith("ENG"), lb);
        pane.querySelector("#lstop").onclick = () => { readStop(); lb.innerHTML = `${ic("headphones")} Dinle`; lb.onclick = () => readAloud(pane.querySelector("#konu"), L.kod.startsWith("ENG"), lb); };
      }
    }
    else if (tab === "ornekler") paneExamples(pane, L);
    else if (tab === "kartlar" && L.kartlar?.length) paneCards(pane, L);
    else if (tab === "kelimeler" && L.kelimeler?.length) paneWords(pane, L);
    else if (tab === "pratik") panePratik(pane, L);
    else if (tab === "acik" && L.acik?.length) paneAcik(pane, L.acik.map((q) => ({ ...q, oc: L.kod })));
    else if (tab === "test" && !S.task) {
      const ad = !!S.route.adaptive;
      pane.insertAdjacentHTML("beforebegin", `<div class="seg testmode"><button data-ad="0" class="${ad ? "" : "on"}">Normal test</button><button data-ad="1" class="${ad ? "on" : ""}">${ic("gauge")} Uyarlanabilir (10 soru)</button></div>${L.zor?.length ? `<div class="card row"><span class="grow"><b>${ic("dumbbell")} ${zorAd(L)}</b><br><span class="muted small">${L.zor.length} soru: ${L.zor.some(gorselli) ? "grafik, şekil, çok adımlı problem" : "çok adımlı, yorum isteyen sorular"}</span></span><button class="btn small" id="zorb">Dene</button></div>` : ""}`);
      v.querySelector("#zorb")?.addEventListener("click", () => {
        if (testRunning() && !confirm("Başladığın test sıfırlanacak. Değiştirilsin mi?")) return;
        zorQuiz(L.zor, zorAd(L), L.baslik, "lesson", "Konu"); go("quiz", { code: L.kod, tab: "test" });
      });
      v.querySelectorAll("[data-ad]").forEach((b) => (b.onclick = () => {
        if (testRunning() && !confirm("Başladığın test sıfırlanacak. Değiştirilsin mi?")) return;
        S.route.adaptive = b.dataset.ad === "1"; S.test = null; render();
      }));
      paneTest(pane, ad ? adaptiveLesson(L) : L);
    }
    else paneTest(pane, L);
  }

  // ---------------------------------------------------------- uyarlanabilir test: doğru → daha zor, yanlış → daha kolay
  function adaptiveLesson(L) {
    S.adL ||= {};
    return (S.adL[L.kod] ||= { ...L, kod: L.kod + "~AD", adaptive: true, exam: false, target: Math.min(10, L.sorular.length), base: L });
  }
  function adaptivePick(L, used, level) {
    const left = L.sorular.filter((q) => !used.has(q.id));
    if (!left.length) return null;
    const dist = (q) => Math.abs(q.zorluk - level) * 10 + Math.random();
    return left.sort((a, b) => dist(a) - dist(b))[0];
  }

  // Kavram kartları: dersin tüm kartları; cevaplar aralıklı tekrar kutularına işlenir
  function paneCards(pane, L) {
    cardSession(pane, cardItems(L.kod), { again: true });
  }

  function paneExamples(pane, L) {
    pane.innerHTML = L.ornekler.map((ex, i) => `
      <div class="card" style="margin-bottom:16px" data-ex="${i}">
        <div class="muted small">Örnek ${i + 1}</div>
        <h3 style="margin-top:2px">${esc(ex.baslik)}</h3>
        <div class="prose">${md(ex.soru)}</div>
        <div class="steps"></div>
        <div class="row" style="margin-top:10px">
          <button class="btn" data-next>Adım 1'i göster</button>
          <button class="btn ghost" data-all>Tümünü göster</button>
        </div>
      </div>`).join("");
    pane.querySelectorAll("[data-ex]").forEach((card) => {
      const ex = L.ornekler[+card.dataset.ex];
      let shown = 0;
      const steps = card.querySelector(".steps"), next = card.querySelector("[data-next]"), all = card.querySelector("[data-all]");
      const show = () => {
        if (shown < ex.adimlar.length) {
          steps.insertAdjacentHTML("beforeend", `<div class="step"><div class="n">ADIM ${shown + 1}</div><div class="prose">${md(ex.adimlar[shown])}</div></div>`);
          shown++;
          next.textContent = shown < ex.adimlar.length ? `Adım ${shown + 1}'i göster` : "Cevabı göster";
        } else {
          steps.insertAdjacentHTML("beforeend", `<div class="answer"><b>Cevap</b><div class="prose">${md(ex.cevap)}</div></div>`);
          next.remove(); all.remove();
          if (S.task) { S.task.ex.add(+card.dataset.ex); renderFinish(); }
        }
      };
      next.onclick = show;
      all.onclick = () => { while (card.querySelector("[data-next]")) show(); };
    });
  }

  // ---------------------------------------------------------- test motoru
  // İki mod:
  //  • alıştırma (serbest çalışma): her soruda "Kontrol et", anında geri bildirim
  //  • sınav (test/deneme görevi): süre sayar, cevaplar sonda değerlendirilir, boş bırakılabilir
  const shuffle = (a) => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  const fmtSec = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
  let testTimer = null, testKeys = null;
  function stopTestHooks() {
    clearInterval(testTimer); testTimer = null;
    if (testKeys) { removeEventListener("keydown", testKeys); testKeys = null; }
  }

  function newTest(L, { reshuffle = false } = {}) {
    if (L.adaptive) {
      const q0 = adaptivePick(L, new Set(), 2);
      return { code: L.kod, exam: false, adaptive: true, level: 2, levels: [2], qs: [q0], i: 0, ans: [null], checked: [false], spent: [0], hint: [0], elim: [[]],
               qT0: Date.now(), t0: Date.now(), limit: 0, finished: false, saved: false, target: L.target };
    }
    const exam = L.exam ?? (!!S.task && ["test", "deneme"].includes(S.task.kind));
    const n = !L.custom && S.task?.count ? Math.min(S.task.count, L.sorular.length) : L.sorular.length;
    // İlk denemede kolaydan zora; tekrar çözümde karışık sıra (deneme: ders sırası korunur)
    let qs = L.keepOrder ? L.sorular.slice() : reshuffle ? shuffle(L.sorular) : L.sorular.slice().sort((x, y) => x.zorluk - y.zorluk);
    qs = qs.slice(0, n);
    const limit = L.limitSec ?? (exam && S.task?.duration ? S.task.duration * 60 : 0);
    return { code: L.kod, exam, qs, i: 0, ans: qs.map(() => null), checked: qs.map(() => false), spent: qs.map(() => 0), hint: qs.map(() => 0), elim: qs.map(() => []),
             qT0: Date.now(), t0: Date.now(), limit, qTarget: L.qTarget || 0, finished: false, saved: false };
  }

  function noteTime(T) {
    T.spent[T.i] += Math.round((Date.now() - T.qT0) / 1000);
    T.qT0 = Date.now();
  }

  function paneTest(pane, L) {
    stopTestHooks();
    if (!S.test || S.test.code !== L.kod) S.test = newTest(L);
    const T = S.test;
    if (T.finished) return paneTestEnd(pane, L);
    const q = T.qs[T.i];
    const sel = T.ans[T.i], checked = T.checked[T.i];
    const showAns = S.access.controls.show_answers;
    const dots = T.qs.map((qq, k) => {
      let c = k === T.i ? "cur" : "";
      if (T.exam) { if (T.ans[k]) c += " sel"; if (T.flag?.[k]) c += " flag"; }
      else if (T.checked[k]) c += T.ans[k] === qq.dogru ? " ok" : " bad";
      return `<i class="${c}" data-dot="${k}" title="Soru ${k + 1}"></i>`;
    }).join("");
    const answered = T.ans.filter(Boolean).length;
    const hl = T.hint?.[T.i] || 0, elim = T.elim?.[T.i] || [];
    const firstStep = (q.cozum || "").split(/\n\s*\n|(?<=[.!?])\s+/).find((x) => x.trim()) || "";
    reportActivity(`soru ${T.i + 1}/${T.qs.length}${T.exam ? " (sınav)" : ""}`);
    pane.innerHTML = `
      <div class="card">
        <div class="qhead">
          <b>Soru ${T.i + 1} / ${T.adaptive ? T.target : T.qs.length}</b>${T.adaptive ? `<span class="badge">${ic("gauge")} seviye ${T.level}</span>` : ""}
          <span class="muted small">${"●".repeat(q.zorluk)}${"○".repeat(3 - q.zorluk)}</span>
          ${T.exam ? `<span class="badge test" id="clock">${ic("clock")} ${T.limit ? fmtSec(T.limit) : "0:00"}</span>` : ""}
          ${T.exam && T.qTarget ? `<span class="badge" id="qclock">${ic("timer")} 0:00</span>` : ""}
          <div class="dots">${dots}</div>
        </div>
        ${q.baglam ? `<div class="context prose">${md(q.baglam)}</div>` : ""}
        <div class="prose">${md(q.soru)}</div>
        <div class="options">
          ${Object.entries(q.secenekler).map(([k, txt]) => {
            let cls = sel === k ? "sel" : "";
            if (checked) cls = k === q.dogru ? "right" : sel === k ? "wrong" : "";
            const out = !checked && elim.includes(k);
            return `<button class="opt ${cls} ${out ? "elim" : ""}" data-k="${k}" ${checked || out ? "disabled" : ""}><span class="L">${k}</span><span>${mdi(txt)}</span></button>`;
          }).join("")}
        </div>
        ${!T.exam && hl ? `<div class="hintbox">${hl >= 1 ? `<div>${ic("lightbulb")} İki yanlış şık elendi.</div>` : ""}
          ${hl >= 2 && showAns ? `<div class="prose"><b>İlk adım:</b> ${md(firstStep)}</div>` : ""}
          ${hl >= 3 && showAns && !checked ? `<div class="prose"><b>Çözüm:</b> ${md(q.cozum)}</div>` : ""}</div>` : ""}
        ${!T.exam && S.index[q.oc || L.kod]?.subject === "matematik" ? `<details class="mysol" ${T.sol?.[T.i] ? "open" : ""}><summary>${ic("pencil")} Çözümümü yaz <span class="muted small">(isteğe bağlı · ailen görebilir)</span></summary>
          <textarea id="sol" rows="3" maxlength="800" placeholder="Adım adım nasıl çözdüğünü yaz…" ${checked ? "readonly" : ""}>${esc(T.sol?.[T.i] || "")}</textarea></details>` : ""}
        <div id="fb"></div>
        <div class="row">
          ${T.exam
            ? `<button class="btn ghost" id="pv" ${T.i ? "" : "disabled"}>‹ Önceki</button>
               <button class="btn ghost small ${T.flag?.[T.i] ? "on" : ""}" id="flag" title="Bu soruyu işaretle, sonra dön">${ic("bookmark")} ${T.flag?.[T.i] ? "İşaretli" : "Sonra dön"}</button>
               <span class="grow muted small" style="text-align:center">${answered} / ${T.qs.length} cevaplandı${T.flag?.some(Boolean) ? ` · ${T.flag.filter(Boolean).length} işaretli` : ""}</span>
               ${T.i + 1 < T.qs.length ? `<button class="btn" id="nx">${sel ? "Sonraki ›" : "Boş bırak ›"}</button>` : ""}
               <button class="btn primary" id="end">Testi bitir</button>`
            : `<span class="grow"></span>
               ${!checked && hl < (showAns ? 3 : 1) ? `<button class="btn ghost" id="hint">${ic("lightbulb")} ${["İpucu", "Daha fazla ipucu", "Çözümü göster"][hl]}</button>` : ""}
               ${checked ? `<button class="btn primary" id="nx">${T.i + 1 < (T.adaptive ? T.target : T.qs.length) ? "Sonraki soru ›" : "Sonucu gör"}</button>`
                         : `<button class="btn primary" id="ck" ${sel ? "" : "disabled"}>Kontrol et</button>`}`}
        </div>
        <div class="row" style="margin-top:8px"><span class="muted small grow">Kısayol: A–D seçer, Enter ilerler.</span>
          ${T.exam ? "" : `<button class="btn ghost small" id="hq" title="Anlamadıysan ailene sor">${ic("message-circle-question")} Takıldım</button>`}
          <button class="btn ghost small" id="rq" title="Bu soruda hata olduğunu düşünüyorsan ailene bildir">${ic("flag")} Hata bildir</button></div>
      </div>`;

    if (!T.exam && checked) {
      const ok = sel === q.dogru;
      pane.querySelector("#fb").innerHTML = `
        <div class="verdict ${ok ? "ok" : "bad"}">${ok ? (hl ? "Doğru! (ipucuyla)" : "Doğru!") : `Yanlış. Doğru cevap ${q.dogru}.`}</div>
        ${!ok && q.yanilgi?.[sel] ? `<div class="yan">${ic("lightbulb")} ${esc(q.yanilgi[sel][1])}</div>` : ""}
        ${!ok ? etagChips(q.id) : ""}
        ${showAns ? `<div class="prose muted">${md(q.cozum)}</div>` : ""}<br>`;
      bindEtags(pane.querySelector("#fb"));
    }

    const choose = (k) => { if (checked) return; T.ans[T.i] = k; paneTest(pane, L); };
    const moveTo = (k) => { noteTime(T); T.i = k; paneTest(pane, L); };
    const check = async () => {
      if (!sel || checked) return;
      noteTime(T);
      const ok = sel === q.dogru;
      const solTxt = pane.querySelector("#sol")?.value.trim();
      if (solTxt) { (T.sol ||= [])[T.i] = solTxt; Api.call("state_merge", { key: "cozum", patch: { [q.id]: { t: solTxt.slice(0, 800), oc: q.oc || L.kod, ch: sel, ok, at: Date.now() } } }).catch(() => {}); }
      T.checked[T.i] = true; beep(ok);
      paneTest(pane, L);
      await Api.call("record_attempt", { taskId: S.task?.id ?? null, outcomeCode: q.oc || L.kod, questionId: q.id, chosen: sel, correct: ok, spentSec: T.spent[T.i], hintUsed: T.hint[T.i] || 0 });
    };
    const next = () => {
      if (T.adaptive && T.i + 1 >= T.qs.length && T.qs.length < T.target) {
        const ok = T.ans[T.i] === T.qs[T.i].dogru;
        T.level = Math.max(1, Math.min(3, T.level + (ok && !T.hint[T.i] ? 1 : ok ? 0 : -1)));
        const q2 = adaptivePick(L, new Set(T.qs.map((x) => x.id)), T.level);
        if (q2) { T.qs.push(q2); T.ans.push(null); T.checked.push(false); T.spent.push(0); T.hint.push(0); T.elim.push([]); T.levels.push(T.level); }
      }
      if (T.i + 1 < T.qs.length) return moveTo(T.i + 1);
      noteTime(T); T.finished = true; paneTest(pane, L);
    };
    const finish = async (auto) => {
      const back = (T.flag || []).map((f, k) => (f ? k : -1)).filter((k) => k >= 0 && k !== T.i);
      if (!auto && back.length && !T.flagAsked) {
        T.flagAsked = true;
        if (confirm(`İşaretlediğin ${back.length} soru var. Önce onlara dönmek ister misin?`)) { noteTime(T); return moveTo(back[0]); }
      }
      const empty = T.ans.filter((a) => !a).length;
      if (!auto && empty && !confirm(`${empty} soru boş. Yine de bitirilsin mi?`)) return;
      noteTime(T); T.finished = true; stopTestHooks();
      paneTest(pane, L);
    };

    pane.querySelector("#hq")?.addEventListener("click", () => helpFromQuestion(q, L));
    pane.querySelector("#sol")?.addEventListener("input", (e) => { (T.sol ||= [])[T.i] = e.target.value; });
    pane.querySelector("#rq").onclick = async () => {
      const note = prompt("Bu soruda ne yanlış? (isteğe bağlı)", "");
      if (note === null) return;
      await Api.call("report_question", { questionId: q.id, note: note.trim() || null });
      toast("Teşekkürler! Ailene iletildi.");
    };
    pane.querySelectorAll("[data-k]").forEach((b) => (b.onclick = () => choose(b.dataset.k)));
    pane.querySelector("#ck")?.addEventListener("click", check);
    pane.querySelector("#hint")?.addEventListener("click", () => {
      if (T.hint[T.i] === 0) {
        const wrong = shuffle(Object.keys(q.secenekler).filter((k) => k !== q.dogru)).slice(0, 2);
        T.elim[T.i] = wrong; if (wrong.includes(T.ans[T.i])) T.ans[T.i] = null;
      }
      T.hint[T.i]++; paneTest(pane, L);
    });
    pane.querySelector("#nx")?.addEventListener("click", next);
    pane.querySelector("#pv")?.addEventListener("click", () => moveTo(T.i - 1));
    pane.querySelector("#end")?.addEventListener("click", () => finish(false));
    pane.querySelector("#flag")?.addEventListener("click", () => { T.flag ||= []; T.flag[T.i] = !T.flag[T.i]; if (T.flag[T.i]) (T.flagEver ||= new Set()).add(T.i); paneTest(pane, L); });
    if (T.exam) pane.querySelectorAll("[data-dot]").forEach((d) => (d.onclick = () => moveTo(+d.dataset.dot)));

    testKeys = (e) => {
      if (e.target.closest?.("input,textarea")) return;
      const k = e.key.toUpperCase();
      if ("ABCD".includes(k) && k.length === 1) choose(k);
      else if (e.key === "Enter") { e.preventDefault(); T.exam ? (T.i + 1 < T.qs.length ? next() : finish(false)) : (checked ? next() : check()); }
      else if (T.exam && e.key === "ArrowRight" && T.i + 1 < T.qs.length) moveTo(T.i + 1);
      else if (T.exam && e.key === "ArrowLeft" && T.i > 0) moveTo(T.i - 1);
    };
    addEventListener("keydown", testKeys);

    if (T.exam) {
      const clock = pane.querySelector("#clock");
      const upd = () => {
        if (!document.body.contains(clock)) return stopTestHooks();
        const el = Math.floor((Date.now() - T.t0) / 1000);
        if (T.limit) {
          const left = T.limit - el;
          clock.innerHTML = `${ic("clock")} ${fmtSec(Math.max(0, left))}`;
          clock.classList.toggle("bad", left <= 60);
          if (left <= 0) finish(true);
        } else clock.innerHTML = `${ic("clock")} ${fmtSec(el)}`;
        const qc = pane.querySelector("#qclock");
        if (qc) { const qs = (T.spent[T.i] || 0) + Math.floor((Date.now() - T.qT0) / 1000); qc.innerHTML = `${ic("timer")} ${fmtSec(qs)}`; qc.classList.toggle("warn", qs > T.qTarget); }
      };
      upd(); testTimer = setInterval(upd, 1000);
    }
  }

  // Hata türü etiketi: yanlışın nedeni (öğrenci seçer, yanlış defterinde ve gelişimde görünür)
  function etagChips(qid) {
    const cur = S.etags?.[qid]?.t;
    return `<div class="etags" data-q="${esc(qid)}"><span class="muted small">Neden yanlış oldu?</span>${Object.entries(ETAGS).map(([k, l]) =>
      `<button class="chip ${cur === k ? "on" : ""}" data-et="${k}">${esc(l)}</button>`).join("")}</div>`;
  }
  function bindEtags(root) {
    root.querySelectorAll(".etags").forEach((box) => box.querySelectorAll("[data-et]").forEach((b) => (b.onclick = async () => {
      S.etags = await Api.call("state_merge", { key: "etags", patch: { [box.dataset.q]: { t: b.dataset.et, at: Date.now() } } });
      box.querySelectorAll("[data-et]").forEach((x) => x.classList.toggle("on", x === b));
    })));
  }

  async function paneTestEnd(pane, L) {
    stopTestHooks();
    const T = S.test;
    const res = T.qs.map((q, k) => ({ q, a: T.ans[k], ok: T.ans[k] === q.dogru, sec: T.spent[k] }));
    const ok = res.filter((r) => r.ok).length;
    const empty = res.filter((r) => !r.a).length;
    const wrong = res.length - ok - empty;
    const pct = Math.round((ok / res.length) * 100);
    const totalSec = Math.round((Date.now() - T.t0) / 1000);

    // Sınav modunda cevaplar burada kaydedilir (bir kez)
    if (T.exam && !T.saved) {
      T.saved = true;
      for (const r of res) {
        await Api.call("record_attempt", { taskId: S.task?.id ?? null, outcomeCode: r.q.oc || L.kod, questionId: r.q.id, chosen: r.a, correct: r.ok, spentSec: r.sec });
      }
      beep(pct >= 70);
    }
    const autoDone = S.task && !S.task.done && ["test", "deneme"].includes(S.task.kind);
    if (autoDone) await markTaskDone();
    if ((L.deneme || L.oturum) && !T.denemeSaved) {
      T.denemeSaved = true;
      const by = {}, ilk = L.oturum === 2 ? await provaDurum() : null;
      if (ilk) Object.assign(by, ilk.by);
      for (const r of res) { const k = S.index[r.q.oc]?.subject || "?"; (by[k] ||= { d: 0, y: 0, b: 0 }); if (!r.a) by[k].b++; else if (r.ok) by[k].d++; else by[k].y++; }
      T.by = by;
      const nets = Object.fromEntries(Object.entries(by).map(([k, x]) => [k, { ...x, net: +(x.d - x.y / 3).toFixed(2) }]));
      const net = Object.values(nets).reduce((a, x) => a + x.net, 0), topS = Object.values(by).reduce((a, x) => a + x.d + x.y + x.b, 0);
      if (L.oturum) await Api.call("state_merge", { key: "lgsprova", patch: { aktif: L.oturum === 1 ? { by, at: Date.now() } : { del: 1, at: Date.now() } } }).catch(() => {});
      if (L.oturum !== 1) Api.call("record_deneme", { taskId: S.task?.id ?? null, totalQ: topS, net, nets }).catch(() => {});
      const byOc = {};
      for (const r of res) { if (!r.q.oc) continue; const x = (byOc[r.q.oc] ||= [0, 0, 0]); x[!r.a ? 2 : r.ok ? 0 : 1]++; }
      denemeKonuLog(byOc);
      if (L.oturum !== 1) { T.lgsEst = lgsEstimate(by); lgsSave(T.lgsEst, "app"); }
    }

    if (L.onFinish && !T.finSaved) { T.finSaved = true; L.onFinish(res); }
    if (!T.srsSaved && (L.srs || (!L.custom && S.bundle.lessons[L.kod]))) { T.srsSaved = true; srsAfterTest(L, pct); }
    const adMsg = T.adaptive ? ` Ulaştığın zorluk: ${"●".repeat(T.level)}${"○".repeat(3 - T.level)} (${["", "temel", "orta", "ileri"][T.level]}).` : "";
    const msg = (pct >= 90 ? "Harika! Bu konuya hâkimsin." : pct >= 70 ? "Güzel! Yanlışlarının çözümüne bir göz at." : pct >= 50 ? "Fena değil. Çözümlü örnekleri tekrar et." : "Konu anlatımını tekrar okuyup yeniden dene.") + adMsg;
    const showAns = S.access.controls.show_answers;
    const review = res.filter((r) => !r.ok);
    pane.innerHTML = `
      <div class="card" style="text-align:center;padding:36px">
        <div class="score">${ok} / ${res.length}</div>
        <p class="sub" style="margin:6px 0 4px">%${pct} · ${msg}</p>
        <p class="muted small">${ok} doğru · ${wrong} yanlış · ${empty} boş${L.kagit ? "" : ` · ${ic("clock")} ${fmtSec(totalSec)}`}</p>
        <div class="row" style="justify-content:center;margin-top:16px">
          ${L.gunluk ? `<button class="btn primary" id="gbk">Bugün'e dön</button>` : ""}
          ${L.onFinish ? "" : `<button class="btn" id="again">Tekrar çöz (karışık)</button>`}
          ${S.task?.done ? `<button class="btn primary" id="fin2">${ic("check")} Görev tamamlandı · Bugün'e dön</button>` : ""}
        </div>
      </div>
      ${L.oturum === 1 ? `<div class="card" style="text-align:center"><b>${ic("coffee")} 1. oturum bitti</b><p class="muted small" style="margin:6px 0 12px">45 dakika ara ver. 2. oturum Deneme sekmesinde 3 gün seni bekler.</p><button class="btn primary" id="ot2">Deneme sekmesine dön</button></div>` : ""}
      ${L.deneme || L.oturum ? netTable(res, T.by) : ""}
      ${(L.deneme || L.oturum) && T.lgsEst ? `<div class="card row"><span class="grow">${ic("graduation-cap")} Bu denemeye göre tahmini LGS puanın</span><b class="big">${T.lgsEst.p}</b></div>` : ""}
      ${T.exam && !L.kagit && res.length >= 5 ? timeCard(T, res) : ""}
      ${review.length ? `<h2>Yanlış ve boş sorular (${review.length})</h2>
        ${review.map((r) => `
          <div class="card review" style="margin-bottom:14px">
            <div class="row"><b class="grow">Soru ${T.qs.indexOf(r.q) + 1}${L.custom ? ` <span class="muted small">· ${esc(S.index[r.q.oc]?.subjectName || "")} · ${esc(S.index[r.q.oc]?.title || "")}</span>` : ""}</b>
              <span class="badge ${r.a ? "test" : ""}">${r.a ? `Senin cevabın: ${r.a}` : "Boş"}</span>
              <span class="badge bitti">Doğru: ${r.q.dogru}</span></div>
            ${r.q.baglam ? `<div class="context prose">${md(r.q.baglam)}</div>` : ""}
            <div class="prose">${md(r.q.soru)}</div>
            <div class="options">${Object.entries(r.q.secenekler).map(([k, txt]) =>
              `<div class="opt ${k === r.q.dogru ? "right" : k === r.a ? "wrong" : ""}"><span class="L">${k}</span><span>${mdi(txt)}</span></div>`).join("")}</div>
            ${r.a && r.q.yanilgi?.[r.a] ? `<div class="yan">${ic("lightbulb")} ${esc(r.q.yanilgi[r.a][1])}</div>` : ""}
            ${r.a ? etagChips(r.q.id) : ""}
            ${L.kod?.startsWith("AILE-") ? "" : `<button class="btn ghost small" data-hq="${esc(r.q.id)}">${ic("message-circle-question")} Takıldım, sor</button>`}
            ${showAns ? `<details><summary class="muted">Çözümü göster</summary><div class="prose">${md(r.q.cozum)}</div></details>` : ""}
          </div>`).join("")}` : ""}`;
    bindEtags(pane);
    pane.querySelectorAll("[data-hq]").forEach((b) => (b.onclick = () => { const r = res.find((x) => x.q.id === b.dataset.hq); if (r) helpFromQuestion(r.q, L); }));
    const againBtn = pane.querySelector("#again");
    if (againBtn) againBtn.onclick = () => {
      if (L.rebuild) { const L2 = L.rebuild(); S.quiz = L2; S.test = newTest(L2); return render(); }
      S.test = newTest(L, { reshuffle: true }); paneTest(pane, L);
    };
    pane.querySelector("#ot2")?.addEventListener("click", () => { S.test = null; go("deneme"); });
    pane.querySelector("#gbk")?.addEventListener("click", () => { S.test = null; go("today"); });
    const f = pane.querySelector("#fin2");
    if (f) f.onclick = () => goBack("today");
  }

  // ---------------------------------------------------------- serbest sınav ekranı (tekrar / deneme)
  function viewQuiz(v) {
    const L = S.quiz;
    if (!L) return go("today");
    v.innerHTML = `
      <button class="btn ghost back" data-back>‹ ${esc(L.backLabel)}</button>
      <h1>${esc(L.title)}</h1><p class="sub">${esc(L.sub || "")}</p><div id="pane"></div>`;
    v.querySelector("[data-back]").onclick = () => { S.test = null; go(L.back, L.back === "exam" ? { id: S.route.id } : L.back === "lesson" ? { code: S.route.code, tab: "test" } : {}); };
    const pane = v.querySelector("#pane");
    attachSpeaker(v, "tr-TR");
    if (!S.test || S.test.code !== L.kod) S.test = newTest(L);
    paneTest(pane, L);
  }

  // ---------------------------------------------------------- yanlış defteri
  async function viewReview(v) {
    const [due, all] = await Promise.all([Api.call("review", { dueOnly: true }), Api.call("review", { dueOnly: false })]);
    const usable = (xs) => xs.filter((x) => S.qmap[x.question_id]);
    const d = usable(due), a = usable(all);
    setTimeout(() => v.querySelector("#wbook")?.addEventListener("click", () => go("words")));
    const bySubj = {};
    for (const x of a) { const m = S.index[x.outcome_code] || {}; (bySubj[m.subjectName || "?"] ||= []).push(x); }
    v.innerHTML = `
      <div class="row"><h1 class="grow">Yanlış Defteri</h1><button class="btn" id="wbook">${ic("book-a")} Kelime defterim</button></div>
      <p class="sub">Yanlış ya da boş bıraktığın sorular burada birikir. Doğru bildikçe daha seyrek sorulur: 1 → 3 → 7 → 14 → 30 gün, sonra defterden çıkar.</p>
      <div class="card row"><div class="grow"><b>Bugün tekrar edilecek: ${d.length} soru</b><div class="muted small">Defterde toplam ${a.length} soru</div></div>
        <button class="btn primary" id="go" ${d.length ? "" : "disabled"}>Tekrara başla</button></div>
      ${Object.entries(bySubj).map(([name, xs]) => `
        <h2>${esc(name)} <span class="muted small">(${xs.length})</span></h2>
        <div class="stack">${xs.map((x) => `<div class="card row"><div class="grow"><div>${esc(S.index[x.outcome_code]?.title || x.outcome_code)}</div>
          <div class="muted small">${esc(x.question_id)} · ${x.wrong_count} kez yanlış${S.etags?.[x.question_id]?.t ? ` · <span class="etag">${esc(ETAGS[S.etags[x.question_id].t] || "")}</span>` : ""}</div></div>
          <span class="badge ${x.due <= todayStr() ? "test" : ""}">${x.due <= todayStr() ? "Bugün" : "Kutu " + x.box_no + " · " + esc(new Date(x.due).toLocaleDateString("tr-TR", { day: "numeric", month: "short" }))}</span></div>`).join("")}</div>`).join("")
        || `<div class="card empty">Defterin boş. Harika!</div>`}`;
    const btn = v.querySelector("#go");
    if (btn) btn.onclick = () => {
      const qs = shuffle(d.map((x) => S.qmap[x.question_id])).slice(0, 30);
      S.quiz = { kod: "TEKRAR-" + Date.now(), custom: true, exam: false, title: "Yanlış defteri tekrarı", sub: `${qs.length} soru`,
                 sorular: qs, back: "review", backLabel: "Yanlış Defteri" };
      S.test = null; go("quiz");
    };
  }

  // ---------------------------------------------------------- deneme sınavı (LGS biçimi)
  const lgsList = () => (S.grade >= 8 ? LGS.map(([s, n]) => [s === "sosyal" ? "inkilap" : s, n]) : LGS);
  const LGS = [  // [ders, LGS soru sayısı]
    ["turkce", 20], ["sosyal", 10], ["din", 10], ["ingilizce", 10], ["matematik", 20], ["fen", 20],
  ];
  function denemePool(grade) {
    return lgsList().map(([subj, n]) => {
      let dersler = Object.values(S.bundle.lessons).filter((L) => S.index[L.kod]?.subject === subj && S.index[L.kod].grade === grade && !S.index[L.kod].ek);
      // Yalnız okulda bugüne kadar işlenen konular (en az 2 ders varsa)
      const bitmis = new Set((S.bundle.haftalik?.[grade]?.[subj] || []).filter((r) => r[0] <= todayStr()).flatMap((r) => r[1])), isl = dersler.filter((L) => bitmis.has(L.kod));
      if (isl.length >= 2) dersler = isl;
      const qs = dersler.flatMap((L) => L.sorular);
      return { subj, n, dersler, qs, name: S.bundle.curricula.find((c) => c.subject === subj)?.subject_name || subj };
    }).filter((p) => p.qs.length);
  }
  // Konulara dengeli seçim: her turda her konudan bir soru; zorluklar karışık (yaklaşık 1 kolay, 3 orta, 2 zor)
  function dengeliSec(p, want) {
    const z = [2, 3, 2, 1, 3, 2], el = shuffle(p.dersler.map((L) => shuffle([...L.sorular, ...(L.zor || [])].map((q) => ({ ...q, oc: L.kod }))))), out = [];
    while (out.length < want && el.some((a) => a.length)) for (const a of el) {
      if (out.length >= want || !a.length) continue;
      const i = a.findIndex((q) => q.zorluk === z[out.length % z.length]);
      out.push(...a.splice(i < 0 ? 0 : i, 1));
    }
    return out;
  }
  // LGS provası: gerçek sınavdaki gibi iki oturum. 1. oturumun sonucu saklanır, 2. oturum bitince birlikte hesaplanır.
  const OTURUM = { 1: { ad: "Sözel", dk: 75, ders: (s) => !["matematik", "fen"].includes(s) }, 2: { ad: "Sayısal", dk: 80, ders: (s) => ["matematik", "fen"].includes(s) } };
  function buildOturum(no) {
    const O = OTURUM[no], pool = denemePool(S.grade).filter((p) => O.ders(p.subj)), sorular = pool.flatMap((p) => dengeliSec(p, p.n)), tam = pool.reduce((a, p) => a + p.n, 0);
    return { kod: `LGS${no}-` + Date.now(), custom: true, exam: true, oturum: no, keepOrder: true, limitSec: Math.round((sorular.length / tam) * O.dk * 60), title: `LGS provası · ${no}. oturum`,
             sub: `${O.ad} · ${sorular.length} soru · ${Math.round((sorular.length / tam) * O.dk)} dk · 3 yanlış 1 doğruyu götürür`, sorular, back: "deneme", backLabel: "Deneme", onFinish: () => {} };
  }
  async function provaDurum() { const x = ((await Api.call("state_get", { key: "lgsprova" }).catch(() => null)) || {}).aktif; return x && !x.del && Date.now() - x.at < 3 * 864e5 ? x : null; }
  async function renderProva(el) {
    const x = await provaDurum(); if (!el?.isConnected) return;
    const say = (no) => denemePool(S.grade).filter((p) => OTURUM[no].ders(p.subj)).reduce((a, p) => a + p.n, 0);
    el.innerHTML = `<h2>${ic("graduation-cap")} LGS provası</h2><div class="card">
      <div class="row"><span class="grow"><b>1. oturum · Sözel</b><br><span class="muted small">${say(1)} soru · 75 dk</span></span>${x ? `<span class="badge bitti">${ic("check")} Bitti</span>` : `<button class="btn primary" data-ot="1">Başla</button>`}</div>
      <div class="muted small" style="margin:8px 0">45 dakika ara ver: su iç, bir şeyler ye, yürü.</div>
      <div class="row"><span class="grow"><b>2. oturum · Sayısal</b><br><span class="muted small">${say(2)} soru · 80 dk</span></span>${x ? `<button class="btn primary" data-ot="2">Başla</button>` : `<span class="muted small">1. oturumdan sonra</span>`}</div>
      ${x ? `<button class="btn ghost small" data-ot="1" style="margin-top:8px">Baştan başla</button>` : ""}</div>`;
    el.querySelectorAll("[data-ot]").forEach((b) => (b.onclick = () => { S.quiz = buildOturum(+b.dataset.ot); S.test = null; go("quiz"); }));
  }
  // Bursluluk (İOKBS) denemesi: ebeveyn takvime "bursluluk" sınavını ekleyince açılır. 4 deneme, sorular denemeler arasında tekrarlanmaz (state "bursluluk")
  const BURS_GUN = [70, 35, 21, 7];  // sınavdan kaç gün önce
  async function bursDurum() {
    const T = S.bundle.takvim?.bursluluk; if (!T || S.grade > 7) return null;
    const e = (await Promise.resolve(Api.call("school_exams")).catch(() => [])).find((x) => x.subject === "bursluluk" && x.exam_date >= todayStr()); if (!e) return null;
    const st = (await Promise.resolve(Api.call("state_get", { key: "bursluluk" })).catch(() => null)) || {};
    const yap = Object.entries(st).filter(([, x]) => x && !x.del && x.at > Date.now() - 200 * 864e5).sort((a, b) => a[1].at - b[1].at).map(([, x]) => x);
    const gun = BURS_GUN.map((n) => addDays(e.exam_date, -n)), no = yap.length + 1;
    return { T, e, yap, no, gun: gun[no - 1] || null, kalan: daysTo(e.exam_date) };
  }
  function buildBurs(D) {
    const eski = new Set(D.yap.flatMap((x) => x.ids || [])), P = denemePool(S.grade), sorular = [];
    const taze = (p) => ({ ...p, dersler: p.dersler.map((L) => ({ ...L, sorular: L.sorular.filter((q) => !eski.has(q.id)), zor: (L.zor || []).filter((q) => !eski.has(q.id)) })) });
    for (const [subj, n] of Object.entries(D.T.test)) {
      const p = P.find((x) => x.subj === subj); if (!p) continue;
      const al = [];
      if (subj === "turkce") {  // yarısı paragraf: 6 set sorusu + 2 kısa paragraf (ikişer soru)
        const sets = (S.bundle.setler || []).filter((x) => x.ders === "turkce" && x.sinif === S.grade);
        const par = shuffle(sets.filter((x) => !x.gunluk).flatMap((x) => x.sorular).filter((q) => !eski.has(q.id))).slice(0, 6);
        const g = sets.find((x) => x.gunluk)?.sorular || [], cift = []; for (let i = 0; i + 1 < g.length; i += 2) if (!eski.has(g[i].id) && !eski.has(g[i + 1].id)) cift.push([g[i], g[i + 1]]);
        al.push(...par, ...shuffle(cift).slice(0, 2).flat());
      }
      al.unshift(...dengeliSec(taze(p), n - al.length));
      if (al.length < n) { const v = new Set(al.map((q) => q.id)); al.push(...dengeliSec(p, n * 2).filter((q) => !v.has(q.id)).slice(0, n - al.length)); }
      sorular.push(...al);
    }
    const tam = Object.values(D.T.test).reduce((a, x) => a + x, 0), dk = Math.round((sorular.length / tam) * D.T.sure);
    const L = { kod: "BURS-" + Date.now(), custom: true, exam: true, deneme: true, burs: true, keepOrder: true, limitSec: dk * 60, title: D.no <= 4 ? `Bursluluk denemesi ${D.no}` : "Bursluluk denemesi",
      sub: `${sorular.length} soru · ${dk} dk · 3 yanlış 1 doğruyu götürür`, sorular, back: "deneme", backLabel: "Deneme" };
    L.onFinish = (res) => { const by = {}; for (const r of res) { const x = (by[S.index[r.q.oc]?.subject || "?"] ||= [0, 0, 0]); x[!r.a ? 2 : r.ok ? 0 : 1]++; }
      const net = +Object.values(by).reduce((a, x) => a + x[0] - x[1] / 3, 0).toFixed(2), at = Date.now();
      Promise.resolve(Api.call("state_merge", { key: "bursluluk", patch: { ["d" + at]: { at, net, n: res.length, by, ids: res.map((r) => r.q.id) } } })).catch(() => {}); };
    return L;
  }
  const bursBasla = (D) => { S.quiz = buildBurs(D); S.test = null; go("quiz"); };
  const gunAd = (d) => new Date(d + "T12:00:00").toLocaleDateString("tr-TR", { day: "numeric", month: "long" });
  async function renderBurs(el, bugun) {  // bugun=true → Bugün ekranında yalnız denemenin haftası gelince
    const D = await bursDurum(); if (!D || !el?.isConnected) return;
    const net = (x) => String(x).replace(".", ","), vakit = D.gun && D.gun <= todayStr() && !D.yap.some((x) => new Date(x.at).toLocaleDateString("sv") >= addDays(D.gun, -3));
    if (bugun) {
      if (!vakit || !S.access.allowed) return;
      el.innerHTML = `<div class="card row"><span class="grow"><b>${ic("award")} Bursluluk denemesi ${D.no}</b><br><span class="muted small">Sınava ${D.kalan} gün · 80 soru, ${D.T.sure} dakika. Boş bir vaktinde başla.</span></span><button class="btn" id="bba">Deneme'ye git</button></div>`;
      el.querySelector("#bba").onclick = () => go("deneme"); return;
    }
    el.innerHTML = `<h2>${ic("award")} Bursluluk hazırlığı</h2><div class="card"><div class="row"><span class="grow"><b>${D.no <= 4 ? `${D.no}. deneme` : "Ek deneme"}</b><br><span class="muted small">80 soru · ${D.T.sure} dk · Türkçe, matematik, fen, sosyal ve din</span></span><button class="btn primary" id="bbs">Başla</button></div>
      <div class="muted small" style="margin-top:8px">${D.kalan === 0 ? "Sınav bugün, başarılar!" : `Sınav ${gunAd(D.e.exam_date)}, ${D.kalan} gün kaldı.`}${D.gun ? ` ${D.no}. deneme için önerilen gün: ${gunAd(D.gun)}.` : ""} Emin olmadığın soruyu boş bırak; 3 yanlış 1 doğruyu götürür.</div>
      ${D.yap.length ? `<table class="nets" style="margin-top:10px"><tbody>${D.yap.map((x, i) => `<tr><td>${i + 1}. deneme <span class="muted small">${gunAd(new Date(x.at).toLocaleDateString("sv"))}</span></td><td><b>${net(x.net)}</b> net / ${x.n}</td></tr>`).join("")}</tbody></table>` : ""}</div>`;
    el.querySelector("#bbs").onclick = () => { if (confirm(`Süre ${D.T.sure} dakika ve durmaz. Hazır mısın?`)) bursBasla(D); };
  }
  function buildDeneme(scale) {
    const grade = S.grade;
    const pool = denemePool(grade);
    const sorular = [];
    let lgsTotal = 0;
    for (const p of pool) {
      const want = Math.max(1, Math.round(p.n * scale));
      sorular.push(...dengeliSec(p, want));
      lgsTotal += p.n;
    }
    // LGS: 90 soru / 155 dk (iki oturum). Süreyi soru sayısına oranla.
    const limitSec = Math.round((sorular.length * 155 * 60) / 90);
    return { kod: "DENEME-" + Date.now(), custom: true, exam: true, deneme: true, keepOrder: true, limitSec,
             title: scale >= 1 ? "Tam deneme" : scale < 0.4 ? "Kısa deneme" : "Mini deneme", sub: `${sorular.length} soru · ${Math.round(limitSec / 60)} dk · LGS puanlaması (3 yanlış 1 doğruyu götürür)`,
             sorular, back: S.task ? "today" : "deneme", backLabel: S.task ? "Bugün" : "Deneme", rebuild: () => buildDeneme(scale) };
  }
  // Yeni nesil (LGS tarzı): bağlamlı ya da zorluk 3 sorular; soru başı 2 dk
  const isYeniNesil = (q) => q.zorluk === 3 || !!q.baglam;
  function ynPool(grade, subj) {
    const sets = (S.bundle.setler || []).filter((x) => !x.gunluk && x.sinif === grade && (subj === "karma" || x.ders === subj)).flatMap((x) => x.sorular.filter(isYeniNesil));
    return Object.values(S.bundle.lessons).filter((L) => S.index[L.kod]?.grade === grade && !S.index[L.kod].ek && (subj === "karma" || S.index[L.kod]?.subject === subj)).flatMap((L) => [...L.sorular, ...(L.zor || [])].filter(isYeniNesil)).concat(sets);
  }
  function buildYeniNesil(subj, n = 10) {
    const grade = S.grade;
    let sorular;
    if (subj === "karma") {
      const per = lgsList().map(([s]) => shuffle(ynPool(grade, s))).filter((a) => a.length);
      sorular = []; let i = 0;
      while (sorular.length < n && per.some((a) => a.length)) { const a = per[i++ % per.length]; if (a.length) sorular.push(a.pop()); }
    } else sorular = shuffle(ynPool(grade, subj)).slice(0, n);
    const name = subj === "karma" ? "Karma" : (S.bundle.curricula.find((c) => c.subject === subj)?.subject_name || subj);
    return { kod: "YN-" + subj + "-" + Date.now(), custom: true, exam: true, keepOrder: true, limitSec: sorular.length * 120,
             title: `Yeni nesil · ${name}`, sub: `${sorular.length} soru · ${sorular.length * 2} dk · metni ve tabloyu dikkatle oku`,
             sorular, back: "deneme", backLabel: "Deneme", rebuild: () => buildYeniNesil(subj, n) };
  }
  function viewDeneme(v) {
    const grade = S.grade;
    const pool = denemePool(grade);
    const ynSubj = lgsList().map(([s]) => [s, ynPool(grade, s).length]).filter(([, c]) => c);
    v.innerHTML = `
      <h1>Deneme Sınavı</h1>
      <p class="sub">LGS biçiminde, işlenen konulardan karışık sorular. Süre sayar, sonunda ders ders net hesaplanır.</p>
      <div class="card stack">
        ${pool.map((p) => `<div class="row"><span class="grow">${esc(p.name)}</span><span class="muted small">${p.qs.length} soru havuzu</span></div>`).join("") || "<span class='muted'>Henüz soru yok.</span>"}
      </div>
      <div class="row" style="margin-top:16px;gap:12px">
        <button class="btn" data-sc="0.25" ${pool.length ? "" : "disabled"}>Kısa deneme (çeyrek)</button>
        <button class="btn" data-sc="0.5" ${pool.length ? "" : "disabled"}>Mini deneme (yarım)</button>
      </div>
      <p class="muted small">Sorular okulda bugüne kadar işlenen konulardan, konulara dengeli dağıtılarak seçilir.</p>
      <div id="kagit"></div><div id="burs"></div><div id="prova"></div>
      <div id="lgsbox"></div>
      <h2>${ic("timer")} Süre antrenmanı</h2>
      <p class="sub">15 karışık soru, 20 dakika. Her sorunun kendi saati var; takıldığın soruyu işaretleyip sona bırakmayı öğren.</p>
      <button class="btn" id="sure">${ic("play")} Başla</button>
      <div id="konunet"></div>
      ${ynSubj.length ? `<h2>${ic("sparkles")} Yeni nesil soru antrenmanı</h2>
      <p class="sub">LGS tarzı: metin, tablo ve grafik yorumlatan sorular. 10 soru, soru başına 2 dakika.</p>
      <div class="row" style="flex-wrap:wrap;gap:8px"><button class="btn primary" data-yn="karma">Karma</button>${ynSubj.map(([s, c]) =>
        `<button class="btn" data-yn="${s}">${esc(S.bundle.curricula.find((x) => x.subject === s)?.subject_name || s)} <span class="muted small">${c}</span></button>`).join("")}</div>` : ""}
      ${(S.bundle.setler || []).filter((x) => x.sinif === grade).length ? `<h2>${ic("book-open-check")} Soru setleri</h2><div class="stack">${S.bundle.setler.filter((x) => x.sinif === grade).sort((a, b) => (b.gunluk || 0) - (a.gunluk || 0)).map((x) =>
        `<div class="card row"><span class="grow"><b>${esc(x.baslik)}</b><br><span class="muted small">${esc(x.aciklama || "")}</span></span><button class="btn" data-set="${esc(x.kod)}">Başla</button></div>`).join("")}</div>` : ""}`;
    v.querySelectorAll("[data-set]").forEach((b) => (b.onclick = () => {
      const st = S.bundle.setler.find((x) => x.kod === b.dataset.set);
      if (st.gunluk) return paragrafBasla("deneme", "Deneme");
      S.quiz = { kod: st.kod + "~" + Date.now(), custom: true, exam: false, title: st.baslik, sub: `${st.sorular.length} soru · alıştırma`, sorular: st.sorular.slice(), back: "deneme", backLabel: "Deneme" };
      S.test = null; go("quiz");
    }));
    v.querySelectorAll("[data-sc]").forEach((b) => (b.onclick = () => { S.quiz = buildDeneme(+b.dataset.sc); S.test = null; go("quiz"); }));
    v.querySelectorAll("[data-yn]").forEach((b) => (b.onclick = () => { S.quiz = buildYeniNesil(b.dataset.yn); S.test = null; go("quiz"); }));
    v.querySelector("#sure").onclick = () => { S.quiz = buildSureAntrenmani(); S.test = null; go("quiz"); };
    renderKonuNet(v.querySelector("#konunet"));
    renderLgs(v.querySelector("#lgsbox")); renderProva(v.querySelector("#prova")); renderBurs(v.querySelector("#burs")); renderKagit(v.querySelector("#kagit"));
  }
  function openDenemeTask(t) {
    S.task = { id: t.id, kind: t.kind, count: t.question_count, duration: t.duration_min, openedAt: Date.now(), done: t.progress?.status === "bitti" };
    if (!S.task.done) Api.call("task_progress", { taskId: t.id, status: "basladi", addSec: 0 });
    const grade = S.grade;
    const total = denemePool(grade).reduce((a, p) => a + p.n, 0) || 90;
    const L = buildDeneme(t.question_count ? Math.min(1, t.question_count / total) : 0.5);
    if (t.duration_min) L.limitSec = t.duration_min * 60;
    S.quiz = L; S.test = null; S.route = { name: "quiz" }; pushRoute(); render();
  }
  function netTable(res, hazir) {
    const by = {};
    if (hazir) for (const [k, x] of Object.entries(hazir)) by[S.bundle.curricula.find((c) => c.subject === k)?.subject_name || k] = x;
    else for (const r of res) {
      const m = S.index[r.q.oc] || {};
      const k = m.subjectName || "?";
      (by[k] ||= { d: 0, y: 0, b: 0 });
      if (!r.a) by[k].b++; else if (r.ok) by[k].d++; else by[k].y++;
    }
    let tn = 0;
    const rows = Object.entries(by).map(([k, x]) => { const net = x.d - x.y / 3; tn += net;
      return `<tr><td>${esc(k)}</td><td>${x.d}</td><td>${x.y}</td><td>${x.b}</td><td><b>${net.toFixed(2).replace(".", ",")}</b></td></tr>`; }).join("");
    return `<h2>Ders ders net</h2><div class="card"><table class="nets"><thead><tr><th>Ders</th><th>D</th><th>Y</th><th>B</th><th>Net</th></tr></thead>
      <tbody>${rows}<tr class="tot"><td>Toplam</td><td colspan="3"></td><td><b>${tn.toFixed(2).replace(".", ",")}</b></td></tr></tbody></table></div>`;
  }

  // ---------------------------------------------------------- ayarlar
  function viewSettings(v) {
    const st = S.settings;
    const last = S.status.last_sync ? new Date(S.status.last_sync).toLocaleString("tr-TR") : "henüz yok";
    v.innerHTML = `
      <h1>Ayarlar</h1><p class="sub">Bunları sen değiştirebilirsin. Program ve süreleri ailen belirler.</p>
      <div class="card stack">
        <div class="row"><span class="grow"><b>Tema</b></span>
          <div class="seg"><button data-th="acik" class="${st.theme === "acik" ? "on" : ""}">${ic("sun")} Açık</button><button data-th="koyu" class="${st.theme === "koyu" ? "on" : ""}">${ic("moon")} Koyu</button></div></div>
        <div class="row"><span class="grow"><b>Yazı boyutu</b> <span class="muted">(%${Math.round(st.font_scale * 100)})</span></span>
          <input type="range" min="0.8" max="1.6" step="0.1" value="${st.font_scale}" id="fs" style="width:200px"></div>
        <div class="row"><span class="grow"><b>Ses</b></span>
          <div class="seg"><button data-snd="1" class="${st.sound ? "on" : ""}">Açık</button><button data-snd="0" class="${!st.sound ? "on" : ""}">Kapalı</button></div></div>
        <div class="row"><span class="grow"><b>Göz molası</b><br><span class="muted small">20 dakikada bir, 20 saniye uzağa bak</span></span>
          <div class="seg"><button data-pf="eye" data-v="1" class="${pref("eye", true) ? "on" : ""}">Açık</button><button data-pf="eye" data-v="0" class="${!pref("eye", true) ? "on" : ""}">Kapalı</button></div></div>
      </div>
      ${Api.web && Api.pushState ? `<h2>Bildirimler</h2>
      <div class="card row"><span class="grow">Hatırlatmalar: <b>${{ granted: "açık", denied: "engelli (telefon ayarlarından izin ver)", default: "kapalı" }[Api.pushState()] || "desteklenmiyor"}</b></span>
        ${Api.pushState() === "default" ? `<button class="btn" id="pn">Aç</button>` : ""}</div>` : ""}
      <div class="row" style="gap:8px;flex-wrap:wrap">${Api.web && Api.push ? `<button class="btn" id="telden">${ic("smartphone")} Telefon denetimi</button>` : ""}<button class="btn" id="yenib">${ic("sparkles")} Ne yeni?</button></div>
      <h2>Eşitleme</h2>
      <div class="card row"><span class="grow">Son eşitleme: <b>${esc(last)}</b><br><span class="muted small">Gönderilmeyi bekleyen kayıt: ${S.status.pending}</span></span>
        <button class="btn" id="sy">Şimdi eşitle</button></div>
      <p class="err" id="se"></p>`;
    const save = async (patch) => {
      S.settings = await Api.call("set_settings", { settings: { ...S.settings, ...patch } });
      applySettings(); render();
    };
    v.querySelector("#yenib").onclick = yeniSheet;
    v.querySelector("#telden")?.addEventListener("click", denetimSheet);
    v.querySelectorAll("[data-th]").forEach((b) => (b.onclick = () => save({ theme: b.dataset.th })));
    v.querySelectorAll("[data-snd]").forEach((b) => (b.onclick = () => save({ sound: b.dataset.snd === "1" })));
    v.querySelector("#fs").onchange = (e) => save({ font_scale: +e.target.value });
    v.querySelectorAll("[data-pf]").forEach((b) => (b.onclick = async () => { await setPref(b.dataset.pf, b.dataset.v === "1"); render(); }));
    const pn = v.querySelector("#pn");
    if (pn) pn.onclick = async () => { try { await Api.push(true); } catch (e) { toast(String(e)); } render(); };
    const sy = v.querySelector("#sy");
    const cool = () => {
      const left = Math.ceil((S.syncCoolUntil || 0) - Date.now()) / 1000;
      if (left > 0) { sy.disabled = true; sy.textContent = `Tekrar: ${Math.ceil(left)} sn`; setTimeout(() => sy.isConnected && cool(), 1000); }
      else { sy.disabled = false; sy.textContent = "Şimdi eşitle"; }
    };
    cool();
    sy.onclick = async (e) => {
      if ((S.syncCoolUntil || 0) > Date.now()) return;
      S.syncCoolUntil = Date.now() + 60_000; // elle eşitleme en fazla dakikada bir
      e.target.disabled = true; e.target.textContent = "Eşitleniyor…";
      try {
        await Api.call("sync_now");
        S.status = await Api.call("status");
        S.access = await Api.call("access");
        render();
      } catch (err) {
        document.getElementById("se").textContent = String(err);
        cool();
      }
    };
  }

  boot();
})();
