// ClasssRoom öğrenci – telefon/tarayıcı sürümü için komut köprüsü.
// PC'deki Rust çekirdeğinin (crates/core) davranışını taklit eder: yerel depo (localStorage),
// gönderim kuyruğu (outbox) ve 2 dakikada bir Supabase senkronu.
(function () {
  "use strict";
  const CFG = window.CR_CONFIG;
  const P = "crs."; // anahtar öneki (aynı alan adındaki ebeveyn paneliyle çakışmasın)
  const INTERVALS = [1, 3, 7, 14, 30]; // Leitner kutu aralıkları (gün) – db.rs ile aynı
  const DEVICE = "Telefon";

  // ------------------------------------------------------------ yerel depo
  const get = (k, d = null) => { try { const v = localStorage.getItem(P + k); return v == null ? d : JSON.parse(v); } catch (_) { return d; } };
  const set = (k, v) => localStorage.setItem(P + k, JSON.stringify(v));
  const del = (k) => localStorage.removeItem(P + k);

  const pad = (n) => String(n).padStart(2, "0");
  const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const today = () => ymd(new Date());
  const addDays = (s, n) => { const [y, m, d] = s.slice(0, 10).split("-").map(Number); return ymd(new Date(y, m - 1, d + n)); };
  const mondayOf = (d) => { const x = new Date(d.getFullYear(), d.getMonth(), d.getDate()); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return ymd(x); };
  const nowIso = () => new Date().toISOString();
  const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : "10000000-1000-4000-8000-100000000000".replace(/[018]/g, (c) => (c ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (c / 4)))).toString(16)));
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v | 0));

  const DEF_CONTROLS = { daily_limit_min: 120, allowed_from: "08:00:00", allowed_until: "21:30:00", allow_free_study: true, show_answers: true, reward_goal_tasks: 0, reward_text: null, focus_min: 25, break_min: 5, vacation_from: null, vacation_until: null, vacation_limit_min: 60 };
  const DEF_SETTINGS = { theme: "acik", font_scale: 1.0, sound: true };

  function outboxAdd(kind, payload) {
    const ob = get("outbox", []);
    ob.push({ id: (get("outbox_seq", 0) + 1), kind, payload });
    set("outbox_seq", ob[ob.length - 1].id);
    set("outbox", ob);
  }

  // Cevap günlüğü: client_id -> [question_id, outcome_code, correct(0/1), answered_at]
  // Sunucudan çekilen (PC'de verilenler dahil) + bu cihazda verilenler.
  function logAdd(cid, a) {
    const log = get("log", {});
    if (log[cid]) return;
    log[cid] = [a.question_id, a.outcome_code, a.correct ? 1 : 0, a.answered_at, a.spent_sec || 0];
    set("log", log);
    reviewCache = null;
  }
  let reviewCache = null;

  // Öğrenci durumu (student_state): { girdi: {..., at} } – girdi başına en yeni "at" kazanır (db.rs merge_entries ile aynı)
  function mergeEntries(a, b) {
    a = a && typeof a === "object" ? a : {};
    for (const [k, v] of Object.entries(b || {})) if (!a[k] || (+(v && v.at) || 0) > (+(a[k] && a[k].at) || 0)) a[k] = v;
    return a;
  }
  const stateGet = (k) => get("state." + k, {});
  function markDirty(k) { const d = get("state_dirty", []); if (!d.includes(k)) { d.push(k); set("state_dirty", d); } }
  // Yanlış defteri: tüm cevaplar zaman sırasıyla yeniden oynatılır (db.rs record_attempt ile aynı kural).
  function reviewMap() {
    if (reviewCache) return reviewCache;
    const rows = Object.values(get("log", {})).sort((a, b) => (a[3] < b[3] ? -1 : 1));
    const R = {};
    for (const [q, oc, ok, at] of rows) {
      const day = ymd(new Date(at));
      if (!ok) {
        const cur = R[q];
        R[q] = { question_id: q, outcome_code: oc, box_no: 1, due: addDays(day, INTERVALS[0]), wrong_count: (cur ? cur.wrong_count : 0) + 1 };
      } else if (R[q] && R[q].due <= day) {
        const b = R[q].box_no;
        if (b >= INTERVALS.length) delete R[q];
        else { R[q].box_no = b + 1; R[q].due = addDays(day, INTERVALS[b]); }
      }
    }
    return (reviewCache = R);
  }

  // ------------------------------------------------------------ sunucu
  async function authToken(grant, body) {
    const r = await fetch(`${CFG.url}/auth/v1/token?grant_type=${grant}`, {
      method: "POST", headers: { apikey: CFG.anonKey, "Content-Type": "application/json" }, body: JSON.stringify(body),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { const e = new Error(j.error_description || j.msg || "Giriş başarısız"); e.status = r.status; throw e; }
    return { access_token: j.access_token, refresh_token: j.refresh_token, user_id: j.user.id, expires_at: Math.floor(Date.now() / 1000) + j.expires_in };
  }
  async function session() {
    const s = get("session");
    if (!s) throw new Error("Oturum yok");
    if (s.expires_at - 60 > Date.now() / 1000) return s;
    try { const n = await authToken("refresh_token", { refresh_token: s.refresh_token }); set("session", n); return n; }
    catch (e) { if (e.status === 400 || e.status === 401) del("session"); throw e; }
  }
  async function rest(s, path, { method = "GET", body, prefer, read } = {}) {
    const h = { apikey: CFG.anonKey, Authorization: `Bearer ${s.access_token}` };
    if (body !== undefined) h["Content-Type"] = "application/json";
    if (prefer) h.Prefer = prefer;
    const r = await fetch(`${CFG.url}/rest/v1/${path}`, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
    if (!r.ok) { const t = await r.text().catch(() => ""); const e = new Error(`sunucu ${r.status}: ${t.slice(0, 300)}`); e.status = r.status; throw e; }
    return r.status === 204 || (method !== "GET" && !read) ? null : r.json();
  }
  const soft = (p) => p.catch(() => null);

  // İçerik paketi localStorage'a sığmayabilir → Cache API
  async function bundleSave(v, json) {
    try { const c = await caches.open("crs-content"); await c.put("/__bundle", new Response(json)); set("content_version", v); } catch (_) {}
  }
  async function bundleLoad() {
    try { const c = await caches.open("crs-content"); const r = await c.match("/__bundle"); return r ? await r.text() : null; } catch (_) { return null; }
  }

  let syncing = false;
  // ------------------------------------------------------------ çevrimdışı gönderim kuyruğu (fotoğraflı işler; IndexedDB)
  function qdb() {
    return new Promise((ok, no) => {
      const r = indexedDB.open("crs-kuyruk", 1);
      r.onupgradeneeded = () => r.result.createObjectStore("q", { keyPath: "id" });
      r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
    });
  }
  async function qRun(mode, fn) {
    const db = await qdb();
    try { return await new Promise((ok, no) => { const tx = db.transaction("q", mode), rq = fn(tx.objectStore("q")); tx.oncomplete = () => ok(rq && rq.result); tx.onerror = tx.onabort = () => no(tx.error); }); }
    finally { db.close(); }
  }
  const qAll = async () => ((await qRun("readonly", (st) => st.getAll())) || []).filter((x) => x.uid === get("uid"));
  async function sendJob(j) {
    const s = await session();
    if (s.user_id !== j.uid) throw Object.assign(new Error("başka hesap"), { status: 403 });
    if (j.photo && !j.sent) {
      const r = await fetch(`${CFG.url}/storage/v1/object/yardim/${j.path}`, { method: "POST", headers: { apikey: CFG.anonKey, Authorization: `Bearer ${s.access_token}`, "Content-Type": j.photo.type || "image/jpeg" }, body: j.photo });
      // yanıtı kaybolmuş önceki deneme aynı dosyayı yüklemiş olabilir
      const dup = !r.ok && /Duplicate|already exists/i.test(await r.text().catch(() => ""));
      if (!r.ok && !dup) throw Object.assign(new Error("Fotoğraf yüklenemedi (" + r.status + ")"), { status: r.status });
      j.sent = true;
    }
    if (j.kind === "help") {
      try { await rest(s, "help_requests", { method: "POST", body: [{ id: j.id, body: j.body, outcome_code: j.outcome, question_id: j.questionId, photo_path: j.path }], prefer: "return=minimal" }); }
      catch (e) { if (e.status !== 409) throw e; }
    } else if (j.kind === "hwfoto") { H.state_merge({ key: "odevfoto", patch: { [j.hw]: { p: j.path, at: Date.now() } } }); later(); }
  }
  const tempFail = (e) => !e.status || e.status === 429 || e.status >= 500;
  async function trySend(j) {
    j.uid = get("uid"); j.at = Date.now();
    try { await sendJob(j); return { sent: true }; }
    catch (e) { if (!tempFail(e)) throw e; await qRun("readwrite", (st) => st.put(j)); return { queued: true }; }
  }
  let qBusy = false;
  async function qFlush() {
    if (qBusy || !get("session")) return;
    qBusy = true;
    try {
      for (const j of (await qAll()).sort((a, b) => a.at - b.at)) {
        try { await sendJob(j); await qRun("readwrite", (st) => st.delete(j.id)); emit("queue_sent", j.kind); }
        catch (e) { if (tempFail(e) || e.status === 401 || !get("session")) break; await qRun("readwrite", (st) => st.delete(j.id)); logError("kuyruk: " + e.message, j.kind); }
      }
    } catch (_) {} finally { qBusy = false; }
  }

  async function sync() {
    if (syncing) throw new Error("eşitleme zaten sürüyor, birazdan tekrar deneyin");
    syncing = true;
    try {
      const s = await session();
      const uid = s.user_id;
      const d0 = new Date();
      const from = addDays(today(), -7), to = addDays(today(), 35);
      const rep = { pushed_attempts: 0, pushed_sessions: 0, pushed_progress: 0, pushed_settings: false, pulled_tasks: 0, content_updated: false, at: "" };

      // --- push: ayarlar
      const st = get("settings");
      if (st && st.dirty) {
        await rest(s, `student_settings?student_id=eq.${uid}`, { method: "PATCH", body: st.json, prefer: "return=minimal" });
        const cur = get("settings"); if (cur && JSON.stringify(cur.json) === JSON.stringify(st.json)) set("settings", { json: cur.json, dirty: false });
        rep.pushed_settings = true;
      }
      // --- push: outbox (cevaplar ilerlemeden önce)
      for (const [kind, table] of [["attempt", "attempts"], ["session", "study_sessions"], ["deneme", "deneme_results"], ["report", "question_reports"], ["reading", "reading_log"], ["focus", "focus_sessions"]]) {
        for (;;) {
          const batch = get("outbox", []).filter((x) => x.kind === kind).slice(0, 200);
          if (!batch.length) break;
          const rows = batch.map((x) => ({ ...x.payload, student_id: uid, ...(kind === "report" ? { reporter_id: uid } : {}) }));
          if (kind === "report") await rest(s, table, { method: "POST", body: rows, prefer: "return=minimal" });
          else await rest(s, `${table}?on_conflict=client_id`, { method: "POST", body: rows, prefer: "resolution=ignore-duplicates,return=minimal" });
          const ids = new Set(batch.map((x) => x.id));
          set("outbox", get("outbox", []).filter((x) => !ids.has(x.id)));
          if (kind === "attempt") rep.pushed_attempts += batch.length;
          if (kind === "session") rep.pushed_sessions += batch.length;
        }
      }
      // --- push: okul ödevi işlemleri (sırayla)
      for (;;) {
        const op = get("outbox", []).find((x) => x.kind === "homework");
        if (!op) break;
        const o = op.payload;
        if (o.op === "add") {
          const row = { ...o.row, id: o.id, student_id: uid, created_by: uid }; delete row.done_at;
          await rest(s, "homework?on_conflict=id", { method: "POST", body: [row], prefer: "resolution=ignore-duplicates,return=minimal" });
        } else if (o.op === "done") await rest(s, `homework?id=eq.${o.id}`, { method: "PATCH", body: { done_at: o.done_at }, prefer: "return=minimal" });
        else if (o.op === "delete") await rest(s, `homework?id=eq.${o.id}`, { method: "DELETE", prefer: "return=minimal" });
        set("outbox", get("outbox", []).filter((x) => x.id !== op.id));
      }
      // --- push: görülen notlar
      for (const op of get("outbox", []).filter((x) => x.kind === "note_seen")) {
        await soft(rest(s, `parent_notes?id=eq.${op.payload.id}`, { method: "PATCH", body: { seen_at: op.payload.seen_at }, prefer: "return=minimal" }));
        set("outbox", get("outbox", []).filter((x) => x.id !== op.id));
      }
      // --- öğrenci durumu: önce sunucudakini kat, sonra farkı gönder
      const srv = await soft(rest(s, `student_state?select=key,value&student_id=eq.${uid}`));
      for (const r of srv || []) {
        const merged = mergeEntries(stateGet(r.key), r.value);
        set("state." + r.key, merged);
        if (JSON.stringify(merged) !== JSON.stringify(r.value)) markDirty(r.key);
      }
      for (const k of get("state_dirty", [])) {
        const v = stateGet(k);
        await rest(s, "student_state?on_conflict=student_id,key", { method: "POST", prefer: "resolution=merge-duplicates,return=minimal",
          body: [{ student_id: uid, key: k, value: v, updated_at: nowIso() }] });
        if (JSON.stringify(stateGet(k)) === JSON.stringify(v)) set("state_dirty", get("state_dirty", []).filter((x) => x !== k));
      }
      // --- push: ilerleme
      const prog = get("progress", {});
      const dirty = Object.values(prog).filter((x) => x.dirty).map((x) => x.p);
      if (dirty.length) {
        await rest(s, "task_progress?on_conflict=task_id", { method: "POST", prefer: "resolution=merge-duplicates,return=minimal",
          body: dirty.map((p) => ({ task_id: p.task_id, student_id: uid, status: p.status, started_at: p.started_at, finished_at: p.finished_at, spent_sec: p.spent_sec })) });
        const cur = get("progress", {});
        for (const p of dirty) if (cur[p.task_id] && JSON.stringify(cur[p.task_id].p) === JSON.stringify(p)) cur[p.task_id].dirty = false;
        set("progress", cur);
        rep.pushed_progress = dirty.length;
      }

      // --- günlük süre: PC ile telefon aynı kotayı paylaşır (büyük olan geçerli)
      const day = today();
      const pres = await soft(rest(s, `presence?select=used_sec_today,usage_day&student_id=eq.${uid}`));
      const usage = get("usage", {});
      if (pres && pres[0] && pres[0].usage_day === day && (pres[0].used_sec_today || 0) > (usage[day] || 0)) { usage[day] = pres[0].used_sec_today; set("usage", usage); }
      await soft(rest(s, "presence?on_conflict=student_id", { method: "POST", prefer: "resolution=merge-duplicates,return=minimal",
        body: [{ student_id: uid, last_seen: nowIso(), device_name: DEVICE, app_version: "web-1.0", used_sec_today: usage[day] || 0, usage_day: day, activity: get("activity") }] }));

      // --- pull
      const prof = await soft(rest(s, `profiles?select=grade&id=eq.${uid}`));
      if (prof && prof[0] && prof[0].grade) set("grade", prof[0].grade);
      const ctl = await rest(s, `controls?select=daily_limit_min,allowed_from,allowed_until,allow_free_study,show_answers,reward_goal_tasks,reward_text,focus_min,break_min,vacation_from,vacation_until,vacation_limit_min&student_id=eq.${uid}`);
      const sst = await rest(s, `student_settings?select=theme,font_scale,sound&student_id=eq.${uid}`);
      const tasks = await rest(s, `tasks?select=id,plan_id,due_date,slot_order,kind,subject,outcome_code,duration_min,question_count,note&student_id=eq.${uid}&due_date=gte.${from}&due_date=lte.${to}&order=due_date,slot_order`);
      const tp = tasks.length ? await rest(s, `task_progress?select=task_id,status,started_at,finished_at,spent_sec&task_id=in.(${tasks.map((t) => t.id).join(",")})`) : [];
      const exams = (await soft(rest(s, `school_exams?select=id,exam_date,subject,title,outcome_codes&student_id=eq.${uid}&exam_date=gte.${from}&order=exam_date`))) || [];
      const week = mondayOf(d0);
      const claimed = (await soft(rest(s, `reward_claims?select=week_start&student_id=eq.${uid}&week_start=eq.${week}`))) || [];
      const since = new Date(Date.now() - 14 * 86400000).toISOString();
      const homework = await rest(s, `homework?select=id,subject,title,details,due_date,created_by,done_at&student_id=eq.${uid}&or=(done_at.is.null,done_at.gte.${encodeURIComponent(since)})&order=due_date`);
      const reading = await rest(s, `reading_log?select=client_id,read_on,book_title,author,pages,minutes,note,finished&student_id=eq.${uid}&order=read_on.desc,id.desc&limit=200`);
      const points = await soft(rest(s, "rpc/points_summary", { method: "POST", body: { p_student: uid }, read: true }));
      const rItems = await soft(rest(s, `reward_items?select=id,title,cost&student_id=eq.${uid}&active=eq.true&order=cost`));
      const rReqs = await soft(rest(s, `reward_requests?select=id,title,cost,status,created_at,decided_at&student_id=eq.${uid}&order=created_at.desc&limit=30`));
      const notes = await soft(rest(s, `parent_notes?select=id,body,created_at,seen_at,author_id&student_id=eq.${uid}&order=created_at.desc&limit=20`));
      // İki haftalık denemenin notu, araya 20'den çok not girse de kaybolmasın
      if (notes) { const dn = await soft(rest(s, `parent_notes?select=id,body,created_at,seen_at,author_id&student_id=eq.${uid}&body=like.*%23DN:*&order=created_at.desc&limit=1`)); for (const n of dn || []) if (/\n#DN:/.test(n.body) && !notes.some((x) => x.id === n.id)) notes.push(n); }
      // Cevap geçmişi (PC'de verilenler de gelsin → yanlış defteri ve istatistik ortak)
      let cursor = get("att_cursor", 0);
      for (;;) {
        const rows = await rest(s, `attempts?select=id,client_id,question_id,outcome_code,correct,answered_at,spent_sec&student_id=eq.${uid}&id=gt.${cursor}&order=id&limit=1000`);
        for (const a of rows) logAdd(a.client_id, a);
        if (rows.length) { cursor = rows[rows.length - 1].id; set("att_cursor", cursor); }
        if (rows.length < 1000) break;
      }
      // İçerik yayını
      const latest = await soft(rest(s, "content_releases?select=version&order=created_at.desc&limit=1"));
      const v = latest && latest[0] && latest[0].version;
      if (v && v !== get("content_version")) {
        const r = await rest(s, `content_releases?select=bundle&version=eq.${v}`);
        if (r[0]) { await bundleSave(v, JSON.stringify(r[0].bundle)); rep.content_updated = true; }
      }

      // --- uygula
      if (ctl[0]) set("controls", { ...DEF_CONTROLS, ...ctl[0] });
      const curSt = get("settings");
      if (sst[0] && !(curSt && curSt.dirty)) set("settings", { json: { ...DEF_SETTINGS, ...sst[0] }, dirty: false });
      const T = get("tasks", {});
      for (const id of Object.keys(T)) if (T[id].due_date >= from && T[id].due_date <= to) delete T[id];
      for (const t of tasks) T[t.id] = t;
      // pencere dışında kalan eski görevleri at
      for (const id of Object.keys(T)) if (T[id].due_date < addDays(today(), -60)) delete T[id];
      set("tasks", T);
      const P2 = get("progress", {});
      for (const p of tp) if (!(P2[p.task_id] && P2[p.task_id].dirty)) P2[p.task_id] = { p, dirty: false };
      set("progress", P2);
      set("exams", exams);
      set("homework", homework);
      set("reading", reading);
      if (points && rItems && rReqs) set("rewards", { points, items: rItems, requests: rReqs });
      if (notes) {
        const local = get("notes", []);
        for (const n of notes) if (!n.seen_at) { const l = local.find((x) => x.id === n.id); if (l && l.seen_at) n.seen_at = l.seen_at; }
        set("notes", notes);
      }
      set("reward_week", claimed.length ? week : null);
      rep.pulled_tasks = tasks.length;
      rep.at = nowIso();
      set("last_sync", rep.at);
      return rep;
    } finally { syncing = false; }
  }

  function hwOp(o) {
    let list = get("homework", []);
    if (o.op === "add") list.push({ ...o.row, id: o.id });
    else if (o.op === "done") list.forEach((h) => { if (h.id === o.id) h.done_at = o.done_at; });
    else if (o.op === "delete") list = list.filter((h) => h.id !== o.id);
    set("homework", list);
    outboxAdd("homework", o);
  }

  // Bildirim aboneliği (telefon): VAPID anahtarı Edge Function'dan
  async function pushSubscribe(ask) {
    if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) return "desteklenmiyor";
    if (Notification.permission === "denied") return "engelli";
    if (Notification.permission !== "granted") {
      if (!ask) return "izin-yok";
      if ((await Notification.requestPermission()) !== "granted") return "engelli";
    }
    const reg = await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (!sub) {
      const r = await fetch(`${CFG.url}/functions/v1/push`);
      const { publicKey } = await r.json();
      const pad = "=".repeat((4 - (publicKey.length % 4)) % 4);
      const raw = atob((publicKey + pad).replace(/-/g, "+").replace(/_/g, "/"));
      sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: Uint8Array.from(raw, (c) => c.charCodeAt(0)) });
    }
    const j = sub.toJSON();
    const s = await session();
    await rest(s, "push_subscriptions?on_conflict=endpoint", { method: "POST", prefer: "resolution=merge-duplicates,return=minimal",
      body: [{ user_id: s.user_id, endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth }] });
    return "acik";
  }

  // ------------------------------------------------------------ erişim
  function access() {
    const c = get("controls", DEF_CONTROLS);
    const used = get("usage", {})[today()] || 0;
    const d = new Date(), hm = `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
    const norm = (t) => (t || "").length === 5 ? t + ":00" : t || "";
    let reason = null;
    const t = today();
    const vacation = !!c.vacation_from && t >= c.vacation_from && t <= (c.vacation_until || c.vacation_from);
    const limit = vacation ? (c.vacation_limit_min | 0) : c.daily_limit_min;
    const f = norm(c.allowed_from), u = norm(c.allowed_until);
    if (f && u && (hm < f || hm > u)) reason = `Çalışma saatleri ${f.slice(0, 5)}–${u.slice(0, 5)} arası.`;
    if (!reason && limit > 0 && used >= limit * 60) reason = `Bugünkü ${limit} dakikalık süre doldu.`;
    return { controls: c, used_sec: used, allowed: !reason, reason, vacation, limit_min: limit, grade: get("grade", null) };
  }

  // ------------------------------------------------------------ komutlar
  const H = {
    status: () => {
      const signed = !!get("session");
      return { configured: signed, signed_in: signed, last_sync: get("last_sync"), pending: get("outbox", []).length };
    },
    setup: async ({ email, password }) => {
      const s = await authToken("password", { email: String(email).trim(), password });
      const r = await fetch(`${CFG.url}/rest/v1/profiles?select=role&id=eq.${s.user_id}`, { headers: { apikey: CFG.anonKey, Authorization: `Bearer ${s.access_token}` } });
      const rows = r.ok ? await r.json() : [];
      const role = rows[0] && rows[0].role;
      if (role !== "student") throw new Error(role ? "Bu bir ebeveyn hesabı. Buraya yalnız öğrenci hesabıyla giriş yapılır." : "Hesap bir aileye bağlı değil.");
      // Başka bir öğrenci hesabından kalan yerel veriyi temizle
      if (get("uid") && get("uid") !== s.user_id) for (const k of Object.keys(localStorage)) if (k.startsWith(P)) localStorage.removeItem(k);
      set("uid", s.user_id);
      set("session", s);
      await sync();
      emit("synced", null);
      return null;
    },
    sync_now: async () => { const r = await sync(); emit("synced", r); return r; },
    tasks: ({ from, to } = {}) => {
      from = from || today(); to = to || from;
      const pr = get("progress", {});
      return Object.values(get("tasks", {})).filter((t) => t.due_date >= from && t.due_date <= to)
        .sort((a, b) => (a.due_date === b.due_date ? a.slot_order - b.slot_order : a.due_date < b.due_date ? -1 : 1))
        .map((t) => ({ ...t, progress: pr[t.id] ? pr[t.id].p : null }));
    },
    task_progress: ({ taskId, status, addSec }) => {
      if (!["basladi", "bitti"].includes(status)) throw new Error("geçersiz durum");
      if (!get("tasks", {})[taskId]) throw new Error("görev bulunamadı");
      const pr = get("progress", {});
      const now = nowIso();
      const p = pr[taskId] ? { ...pr[taskId].p } : { task_id: taskId, status: "bekliyor", started_at: null, finished_at: null, spent_sec: 0 };
      if (!p.started_at) p.started_at = now;
      if (p.status !== "bitti") p.status = status;
      if (status === "bitti" && !p.finished_at) p.finished_at = now;
      p.spent_sec += clamp(addSec, 0, 4 * 3600);
      pr[taskId] = { p, dirty: true };
      set("progress", pr);
      if (status === "bitti") later(); // ebeveyne bildirim hemen gitsin
      return p;
    },
    record_attempt: ({ taskId, outcomeCode, questionId, chosen, correct, spentSec, hintUsed }) => {
      const a = { client_id: uuid(), task_id: taskId || null, outcome_code: outcomeCode, question_id: questionId, chosen: chosen ?? null,
        correct: !!correct, spent_sec: clamp(spentSec, 0, 3600), answered_at: nowIso(), hint_used: clamp(hintUsed || 0, 0, 3) };
      outboxAdd("attempt", a);
      logAdd(a.client_id, a);
      return null;
    },
    outcome_stats: ({ codes }) => {
      const acc = {};
      for (const [, oc, ok] of Object.values(get("log", {}))) { const x = (acc[oc] = acc[oc] || [0, 0]); x[0] += ok; x[1]++; }
      return codes.map((c) => [c, (acc[c] || [0, 0])[0], (acc[c] || [0, 0])[1]]);
    },
    get_settings: () => (get("settings") || { json: DEF_SETTINGS }).json,
    set_settings: ({ settings }) => {
      const s = { theme: settings.theme === "koyu" ? "koyu" : "acik", font_scale: Math.min(1.6, Math.max(0.8, +settings.font_scale || 1)), sound: !!settings.sound };
      set("settings", { json: s, dirty: true });
      return s;
    },
    access: () => access(),
    usage_today: () => get("usage", {})[today()] || 0,
    heartbeat: ({ activeSec }) => { const u = get("usage", {}); const d = today(); u[d] = (u[d] || 0) + clamp(activeSec, 0, 120); set("usage", u); return access(); },
    end_session: ({ startedAt }) => { outboxAdd("session", { client_id: uuid(), started_at: startedAt, ended_at: nowIso(), device_name: DEVICE }); return null; },
    review: ({ dueOnly }) => {
      const t = today();
      return Object.values(reviewMap()).filter((r) => !dueOnly || r.due <= t)
        .sort((a, b) => (a.due === b.due ? (a.outcome_code < b.outcome_code ? -1 : 1) : a.due < b.due ? -1 : 1));
    },
    content_bundle: () => (get("content_version") ? bundleLoad() : null),
    school_exams: () => get("exams", []),
    record_deneme: ({ taskId, totalQ, net, nets }) => {
      outboxAdd("deneme", { client_id: uuid(), task_id: taskId || null, taken_at: nowIso(), total_q: clamp(totalQ, 0, 500), net: Math.round(net * 100) / 100, nets });
      return null;
    },
    report_question: ({ questionId, note }) => { outboxAdd("report", { question_id: questionId, note: note ? String(note).slice(0, 300) : null }); return null; },
    homework_list: () => { const uid = get("uid"); return get("homework", []).map((h) => ({ ...h, mine: h.created_by === uid })); },
    homework_add: ({ subject, title, details, dueDate }) => {
      title = String(title || "").trim().slice(0, 200);
      if (!title || !/^\d{4}-\d{2}-\d{2}$/.test(dueDate || "")) throw new Error("Ödev adı ve teslim tarihi gerekli");
      hwOp({ op: "add", id: uuid(), row: { subject: (subject || "").trim().slice(0, 40) || null, title, details: (details || "").trim().slice(0, 2000) || null, due_date: dueDate, created_by: get("uid"), done_at: null } });
      return null;
    },
    homework_done: ({ id, done }) => { hwOp({ op: "done", id, done_at: done ? nowIso() : null }); if (done) later(); return null; },
    homework_delete: ({ id }) => { hwOp({ op: "delete", id }); return null; },
    reading_list: () => get("reading", []),
    reading_add: ({ bookTitle, author, pages, minutes, note, finished, readOn }) => {
      const t = String(bookTitle || "").trim().slice(0, 200);
      if (!t) throw new Error("Kitap adı gerekli");
      const row = { client_id: uuid(), read_on: /^\d{4}-\d{2}-\d{2}$/.test(readOn || "") ? readOn : today(), book_title: t,
        author: (author || "").trim().slice(0, 120) || null, pages: clamp(pages, 0, 2000), minutes: clamp(minutes, 0, 600),
        note: (note || "").trim().slice(0, 1000) || null, finished: !!finished };
      const list = get("reading", []); list.unshift(row); set("reading", list.slice(0, 200));
      outboxAdd("reading", row);
      return null;
    },
    focus_record: ({ startedAt, minutes, completed, taskId, interruptions }) => {
      if ((minutes | 0) < 1) return null;
      outboxAdd("focus", { client_id: uuid(), started_at: startedAt, minutes: clamp(minutes, 1, 180), completed: !!completed, task_id: taskId || null,
        interruptions: clamp(interruptions || 0, 0, 500) });
      return null;
    },
    rewards: () => get("rewards", { points: null, items: [], requests: [] }),
    reward_request: async ({ itemId }) => {
      const s = await session();
      try { await rest(s, "reward_requests", { method: "POST", body: [{ student_id: s.user_id, item_id: itemId }], prefer: "return=minimal" }); }
      catch (e) { if (/puan yetmiyor/.test(e.message)) throw new Error("Puanın bu ödül için yetmiyor."); if (!e.status) throw new Error("İnternet bağlantısı yok; ödül talebi için çevrimiçi olmalısın."); throw e; }
      await soft(sync()); emit("synced", null); return null;
    },
    reward_cancel: async ({ id }) => {
      const s = await session();
      await rest(s, `reward_requests?id=eq.${id}&status=eq.bekliyor`, { method: "DELETE", prefer: "return=minimal" });
      await soft(sync()); emit("synced", null); return null;
    },
    mastery: ({ codes }) => {
      const by = {};
      for (const [, oc, ok, at] of Object.values(get("log", {}))) (by[oc] = by[oc] || []).push([at, ok]);
      return codes.map((c) => {
        const v = (by[c] || []).sort((a, b) => (a[0] < b[0] ? 1 : -1)).slice(0, 10).map((x) => x[1]);
        if (!v.length) return [c, 0, 0];
        let w = 0, sc = 0; v.forEach((ok, i) => { const k = 1 - i * 0.05; w += k; sc += k * ok; });
        return [c, Math.round((sc / w) * Math.min(1, v.length / 6) * 100), v.length];
      });
    },
    state_get: ({ key }) => { if (!/^[a-z_]{1,32}$/.test(key || "")) throw new Error("geçersiz anahtar"); return stateGet(key); },
    state_merge: ({ key, patch }) => {
      if (!/^[a-z_]{1,32}$/.test(key || "") || !patch || typeof patch !== "object") throw new Error("geçersiz durum");
      const v = mergeEntries(stateGet(key), patch); set("state." + key, v); markDirty(key); return v;
    },
    notes_list: () => get("notes", []),
    // ---- Takıldığım soru (çevrimiçi; liste önbelleğe alınır)
    videos_list: async ({ code }) => {
      if (!/^[A-Z]{2,4}(\.[0-9]{1,2}){2,4}$/.test(code || "")) return [];
      const all = get("videos", {});
      try {
        const s = await session();
        const rows = await rest(s, `lesson_videos?select=id,title,url,created_at&outcome_code=eq.${code}&order=created_at.desc&limit=20`);
        all[code] = rows; set("videos", all); return rows;
      } catch (_) { return all[code] || []; }
    },
    help_list: async () => {
      try {
        const s = await session();
        const rows = await rest(s, `help_requests?select=id,outcome_code,question_id,body,photo_path,created_at,answer,answered_at,seen_at&student_id=eq.${s.user_id}&order=created_at.desc&limit=30`);
        set("help", rows); return rows;
      } catch (_) { return get("help", []); }
    },
    help_ask: async ({ body, outcome, questionId, photo }) => {
      const text = String(body || "").trim().slice(0, 1500);
      if (!text) throw new Error("Sorunu birkaç kelimeyle yaz.");
      return trySend({ kind: "help", id: uuid(), body: text, outcome: outcome || null, questionId: questionId || null, photo: photo || null, path: photo ? `${get("uid")}/${uuid()}.jpg` : null });
    },
    // Ödev kanıtı fotoğrafı: özel "yardim" kovası + student_state "odevfoto" {ödev: {p, at}}
    hw_photo: async ({ id, photo }) => {
      if (!photo) throw new Error("Fotoğraf yok");
      return trySend({ kind: "hwfoto", id: uuid(), hw: id, photo, path: `${get("uid")}/${uuid()}.jpg` });
    },
    queue_count: async () => { try { return (await qAll()).length; } catch (_) { return 0; } },
    help_seen: async ({ id }) => {
      const s = await session();
      await soft(rest(s, `help_requests?id=eq.${id}`, { method: "PATCH", body: { seen_at: nowIso() }, prefer: "return=minimal" }));
      const l = get("help", []); l.forEach((h) => { if (h.id === id) h.seen_at = nowIso(); }); set("help", l); return null;
    },
    help_photo: async ({ path }) => {
      const s = await session();
      const r = await fetch(`${CFG.url}/storage/v1/object/sign/yardim/${path}`, { method: "POST", headers: { apikey: CFG.anonKey, Authorization: `Bearer ${s.access_token}`, "Content-Type": "application/json" }, body: JSON.stringify({ expiresIn: 3600 }) });
      if (!r.ok) return null;
      const j = await r.json(); return j.signedURL ? `${CFG.url}/storage/v1${j.signedURL}` : null;
    },
    // ---- Aile yarışması
    fq_get: async ({ week }) => {
      const s = await session();
      const [rows, people] = await Promise.all([
        rest(s, `family_quiz?select=user_id,question_ids,score,total,spent_sec,finished_at&week_start=eq.${week}`),
        soft(rest(s, "profiles?select=id,display_name,role")),
      ]);
      const names = Object.fromEntries((people || []).map((p) => [p.id, p.display_name]));
      return { me: s.user_id, rows: rows.map((r) => ({ ...r, name: names[r.user_id] || "Aile" })) };
    },
    fq_submit: async ({ week, ids, answers, score, total, spent }) => {
      const s = await session();
      await rest(s, "family_quiz", { method: "POST", body: [{ week_start: week, question_ids: ids, answers, score, total, spent_sec: clamp(spent | 0, 0, 36000) }], prefer: "return=minimal" });
      return null;
    },
    note_seen: ({ id }) => {
      const at = nowIso(); const list = get("notes", []);
      list.forEach((n) => { if (n.id === id && !n.seen_at) n.seen_at = at; }); set("notes", list);
      outboxAdd("note_seen", { id, seen_at: at }); later(); return null;
    },
    set_activity: ({ activity }) => {
      const a = {}; for (const k of ["screen", "title", "detail"]) if (activity && activity[k] != null) a[k] = String(activity[k]).slice(0, 120);
      a.at = nowIso(); set("activity", a); return null;
    },
    daily_stats: ({ days = 14 } = {}) => {
      const n = clamp(days, 1, 90), from = addDays(today(), -(n - 1));
      const out = Array.from({ length: n }, (_, i) => ({ day: addDays(from, i), answered: 0, correct: 0, used_sec: 0 }));
      const ix = Object.fromEntries(out.map((x, i) => [x.day, i]));
      for (const [, , ok, at] of Object.values(get("log", {}))) { const d = ymd(new Date(at)); if (d in ix) { out[ix[d]].answered++; out[ix[d]].correct += ok; } }
      const u = get("usage", {}); for (const d of Object.keys(u)) if (d in ix) out[ix[d]].used_sec = u[d];
      return out;
    },
    fullscreen: async ({ on }) => {
      try { if (on && !document.fullscreenElement) await document.documentElement.requestFullscreen(); else if (!on && document.fullscreenElement) await document.exitFullscreen(); } catch (_) {}
      return null;
    },
    attempt_times: ({ days = 60 } = {}) => {
      const since = Date.now() - clamp(days, 1, 365) * 864e5;
      return Object.values(get("log", {})).filter((x) => new Date(x[3]).getTime() >= since).map((x) => ({ at: x[3], ok: !!x[2], sec: x[4] || 0 }));
    },
    season_stats: ({ month }) => {
      const m = /^\d{4}-\d{2}$/.test(month || "") ? month : today().slice(0, 7);
      const usage = get("usage", {}), log = Object.values(get("log", {})), pr = get("progress", {});
      const inM = (d) => String(d || "").startsWith(m);
      const mlog = log.filter((x) => inM(ymd(new Date(x[3]))));
      const days = Object.keys(usage).filter((d) => usage[d] >= 600).sort();
      let best = 0, run = 0; days.forEach((d, i) => { run = i > 0 && addDays(days[i - 1], 1) === d ? run + 1 : 1; best = Math.max(best, run); });
      return {
        month: m, study_days: days.filter(inM).length, study_min: Math.round(Object.entries(usage).filter(([d]) => inM(d)).reduce((s, [, v]) => s + v, 0) / 60),
        answered: mlog.length, correct: mlog.reduce((s, x) => s + x[2], 0),
        tasks_done: Object.values(pr).filter((x) => x.p?.status === "bitti" && inM(x.p.finished_at && ymd(new Date(x.p.finished_at)))).length,
        pages: get("reading", []).filter((r) => inM(r.read_on)).reduce((s, r) => s + (r.pages || 0), 0),
        all: { answered: log.length, correct: log.reduce((s, x) => s + x[2], 0), outcomes: new Set(log.map((x) => x[1])).size, best_streak: best, active_days: days.length,
          books: get("reading", []).filter((r) => r.finished).length },
      };
    },
    motivation: () => {
      const usage = get("usage", {});
      const days = Object.keys(usage).filter((d) => usage[d] >= 600).sort();
      let best = 0, run = 0;
      days.forEach((d, i) => { run = i > 0 && addDays(days[i - 1], 1) === d ? run + 1 : 1; best = Math.max(best, run); });
      const t = today(), last = days[days.length - 1];
      const streak = last && (last === t || last === addDays(t, -1)) ? run : 0;
      const log = Object.values(get("log", {}));
      const mon = mondayOf(new Date());
      const pr = get("progress", {});
      const weekDone = Object.values(get("tasks", {})).filter((x) => x.due_date >= mon && x.due_date <= addDays(mon, 6) && pr[x.id] && pr[x.id].p.status === "bitti").length;
      const c = get("controls", DEF_CONTROLS);
      return { streak, best_streak: best, active_days: days.length, answered: log.length, correct: log.reduce((s, x) => s + x[2], 0),
        outcomes: new Set(log.map((x) => x[1])).size, week_done: weekDone, reward_goal: c.reward_goal_tasks || 0,
        reward_text: c.reward_text || null, reward_approved: get("reward_week") === mon };
    },
  };

  // ------------------------------------------------------------ olaylar ve arka plan senkronu
  const listeners = {};
  function emit(ev, payload) { (listeners[ev] || []).forEach((fn) => { try { fn(payload); } catch (_) {} }); }
  async function bg() {
    if (!get("session") || syncing) return;
    try { emit("synced", await sync()); } catch (_) {}
    qFlush();
  }
  let laterH = null;
  function later() { clearTimeout(laterH); laterH = setTimeout(bg, 1500); }
  setTimeout(bg, 3000);
  setInterval(bg, 120000);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) bg(); });
  addEventListener("online", bg);

  // hata kaydı (Faz F-44): yakalanmamış hatalar sunucuya; oturum başına en çok 10, aynı mesaj bir kez
  const errSeen = new Set();
  async function logError(message, detail) {
    try {
      const msg = String(message || "hata").slice(0, 500);
      if (errSeen.has(msg) || errSeen.size >= 10 || !get("session")) return;
      errSeen.add(msg);
      const s = await session();
      await rest(s, "client_errors", { method: "POST", body: [{ app: "ogrenci", message: msg, detail: String(detail || "").slice(0, 4000) || null,
        url: location.hash.slice(0, 300) || null, ua: navigator.userAgent.slice(0, 300), version: String(window.CR_BUNDLE_AT || "").slice(0, 40) || null }], prefer: "return=minimal" });
    } catch (_) {}
  }
  addEventListener("error", (e) => logError(e.message, `${e.filename || ""}:${e.lineno || ""}:${e.colno || ""}\n${e.error?.stack || ""}`));
  addEventListener("unhandledrejection", (e) => logError("Promise: " + (e.reason?.message || e.reason), e.reason?.stack || ""));
  H.log_error = ({ message, detail }) => logError(message, detail);

  window.Api = {
    call: async (cmd, args = {}) => {
      if (!H[cmd]) throw new Error("bilinmeyen komut " + cmd);
      const r = await H[cmd](args);
      return r == null ? null : JSON.parse(JSON.stringify(r));
    },
    on: (ev, fn) => { (listeners[ev] = listeners[ev] || []).push(fn); },
    native: false,
    web: true,
    logout: () => { del("session"); },
    push: (ask) => pushSubscribe(ask),
    pushState: () => ("Notification" in window ? Notification.permission : "desteklenmiyor"),
  };
})();
