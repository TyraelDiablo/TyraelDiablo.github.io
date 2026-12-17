// Etkileşimli şekiller: konu metninde [[ix:tür a=1 b=2]] → <div class="ix" data-ix="tür" data-p="a=1 b=2">
// Render.md yer tutucuyu üretir; burada sayfaya eklenen .ix kutuları otomatik kurulur.
(function () {
  const NS = "http://www.w3.org/2000/svg";
  const R = (x, d = 0) => { const k = 10 ** d; return Math.round(x * k) / k; };
  const tr = (x, d = 1) => String(R(x, d)).replace(".", ",");
  const rad = (a) => (a * Math.PI) / 180;

  function params(s) {
    const o = {};
    String(s || "").split(/\s+/).filter(Boolean).forEach((kv) => { const [k, v] = kv.split("="); o[k] = v === undefined ? true : isNaN(+v) ? v : +v; });
    return o;
  }
  function frame(el, title, hint) {
    el.innerHTML = `<div class="ix-head">${title}<span class="ix-tag">Kendin dene</span></div><svg class="ix-svg"></svg><div class="ix-ctl"></div><div class="ix-out"></div>${hint ? `<div class="ix-hint">${hint}</div>` : ""}`;
    return { svg: el.querySelector(".ix-svg"), ctl: el.querySelector(".ix-ctl"), out: el.querySelector(".ix-out") };
  }
  function slider(ctl, label, min, max, step, val, fmt, on) {
    const w = document.createElement("label");
    w.className = "ix-sl";
    w.innerHTML = `<span>${label}</span><input type="range" min="${min}" max="${max}" step="${step}" value="${val}"><b></b>`;
    const inp = w.querySelector("input"), b = w.querySelector("b");
    const f = () => { b.textContent = fmt ? fmt(+inp.value) : inp.value; on(); };
    inp.addEventListener("input", f);
    ctl.appendChild(w);
    b.textContent = fmt ? fmt(+inp.value) : inp.value;
    return () => +inp.value;
  }
  function buttons(ctl, list) {
    const w = document.createElement("div");
    w.className = "ix-btns";
    list.forEach(([t, fn]) => { const b = document.createElement("button"); b.className = "btn small"; b.type = "button"; b.textContent = t; b.onclick = fn; w.appendChild(b); });
    ctl.appendChild(w);
    return w;
  }
  function select(ctl, label, opts, on) {
    const w = document.createElement("label");
    w.className = "ix-sl";
    w.innerHTML = `<span>${label}</span><select>${opts.map(([v, t]) => `<option value="${v}">${t}</option>`).join("")}</select>`;
    const s = w.querySelector("select");
    s.addEventListener("change", on);
    ctl.appendChild(w);
    return () => s.value;
  }
  const S = (svg, vb) => { svg.setAttribute("viewBox", vb); svg.setAttribute("xmlns", NS); };

  const W = {};

  // ---------------------------------------------------------------- Paralel doğrular ve kesen
  W.aci = (el) => {
    const f = frame(el, "Paralel doğrular ve kesen", "Kaydırıcıyla kesenin açısını değiştir: aynı renkteki açılar hep eşit kalıyor, farklı renkteki iki açının toplamı hep 180°.");
    S(f.svg, "0 0 320 220");
    const a = slider(f.ctl, "Açı", 25, 155, 1, 60, (v) => v + "°", draw);
    function draw() {
      const t = a(), y1 = 70, y2 = 150, dx = 40 / Math.tan(rad(t));
      const L = 120, ux = Math.cos(rad(t)), uy = -Math.sin(rad(t));
      const dar = Math.min(t, 180 - t), gen = 180 - dar;
      const cA = "var(--accent)", cB = "var(--warn)";
      // t: kesenin sağ-yukarı yönüyle doğru arasındaki açı
      const lab = (x, y, ang, ofs, val, col) => {
        const r = 22, m = rad(ang);
        return `<text x="${x + Math.cos(m) * r}" y="${y - Math.sin(m) * r + 4}" text-anchor="middle" font-size="11" fill="${col}" font-weight="700">${val}°</text>`;
      };
      const quad = (x, y) => [
        lab(x, y, t / 2, 0, t, t <= 90 ? cA : cB),
        lab(x, y, t + (180 - t) / 2, 0, 180 - t, t <= 90 ? cB : cA),
        lab(x, y, 180 + t / 2, 0, t, t <= 90 ? cA : cB),
        lab(x, y, 180 + t + (180 - t) / 2, 0, 180 - t, t <= 90 ? cB : cA),
      ].join("");
      f.svg.innerHTML = `
        <line x1="10" y1="${y1}" x2="310" y2="${y1}" stroke="currentColor" stroke-width="2"/>
        <line x1="10" y1="${y2}" x2="310" y2="${y2}" stroke="currentColor" stroke-width="2"/>
        <text x="300" y="${y1 - 6}" font-size="11" text-anchor="end" fill="var(--muted)">d₁</text>
        <text x="300" y="${y2 - 6}" font-size="11" text-anchor="end" fill="var(--muted)">d₂ ∥ d₁</text>
        <line x1="${160 - ux * L * 1.4}" y1="${110 - uy * L * 1.4}" x2="${160 + ux * L * 1.4}" y2="${110 + uy * L * 1.4}" stroke="var(--bad)" stroke-width="2"/>
        ${quad(160 + dx, y1)}${quad(160 - dx, y2)}`;
      f.out.innerHTML = `Dar açılar: <b style="color:${cA}">${dar}°</b> · Geniş açılar: <b style="color:${cB}">${gen}°</b> · Toplam: <b>${dar} + ${gen} = 180°</b>`;
    }
    draw();
  };

  // ---------------------------------------------------------------- Çemberin uzunluğu
  W.cember = (el) => {
    const f = frame(el, "Çemberin uzunluğu", "Yarıçapı değiştir: çevre / çap oranı hep aynı (π).");
    S(f.svg, "0 0 320 200");
    const r = slider(f.ctl, "Yarıçap", 1, 7, 0.5, 3, (v) => tr(v) + " cm", draw);
    const p = select(f.ctl, "π", [["3", "3 (yaklaşık)"], ["3.14", "3,14"]], draw);
    function draw() {
      const rv = r(), pv = +p(), s = 11, cx = 80, cy = 90, C = 2 * pv * rv;
      const len = Math.min(300, 2 * Math.PI * rv * s * 0.6);
      f.svg.innerHTML = `
        <circle cx="${cx}" cy="${cy}" r="${rv * s}" fill="var(--accent-soft)" stroke="var(--accent)" stroke-width="2"/>
        <line x1="${cx}" y1="${cy}" x2="${cx + rv * s}" y2="${cy}" stroke="var(--bad)" stroke-width="2"/>
        <circle cx="${cx}" cy="${cy}" r="2.5" fill="currentColor"/>
        <text x="${cx + (rv * s) / 2}" y="${cy - 5}" font-size="11" text-anchor="middle" fill="var(--bad)">r</text>
        <line x1="10" y1="185" x2="${10 + len}" y2="185" stroke="var(--accent)" stroke-width="4" stroke-linecap="round"/>
        <text x="10" y="172" font-size="11" fill="var(--muted)">açılmış çember (ölçekli)</text>`;
      f.out.innerHTML = `Çap = 2 · ${tr(rv)} = <b>${tr(2 * rv)} cm</b> · Çevre = 2 · ${tr(pv, 2)} · ${tr(rv)} = <b>${tr(C, 2)} cm</b> · Çevre : çap = <b>${tr(pv, 2)}</b>`;
    }
    draw();
  };

  // ---------------------------------------------------------------- Kesir karşılaştırma
  W.kesir = (el) => {
    const f = frame(el, "Kesirleri karşılaştır", "Pay ve paydaları değiştir; şeritler aynı bütünü gösterir.");
    S(f.svg, "0 0 320 110");
    const a = slider(f.ctl, "1. pay", 0, 12, 1, 2, null, draw), b = slider(f.ctl, "1. payda", 1, 12, 1, 3, null, draw);
    const c = slider(f.ctl, "2. pay", 0, 12, 1, 3, null, draw), d = slider(f.ctl, "2. payda", 1, 12, 1, 5, null, draw);
    const bar = (y, n, dn, col) => {
      let s = "";
      for (let i = 0; i < dn; i++) s += `<rect x="${10 + (300 / dn) * i}" y="${y}" width="${300 / dn}" height="30" fill="${i < n ? col : "var(--panel)"}" stroke="currentColor" stroke-width="1"/>`;
      return s;
    };
    function draw() {
      const p1 = a(), q1 = b(), p2 = c(), q2 = d(), v1 = p1 / q1, v2 = p2 / q2;
      f.svg.innerHTML = bar(10, Math.min(p1, q1), q1, "var(--accent)") + bar(60, Math.min(p2, q2), q2, "var(--warn)") +
        (p1 > q1 || p2 > q2 ? `<text x="160" y="105" font-size="10" text-anchor="middle" fill="var(--muted)">Pay paydadan büyükse kesir 1 bütünden büyüktür (şerit yalnız 1 bütünü gösterir).</text>` : "");
      const ok = (x, y) => x * y;
      const sign = Math.abs(v1 - v2) < 1e-9 ? "=" : v1 > v2 ? "&gt;" : "&lt;";
      f.out.innerHTML = `<b style="color:var(--accent)">${p1}/${q1}</b> ${sign} <b style="color:var(--warn)">${p2}/${q2}</b> · ortak payda: ${p1}/${q1} = ${ok(p1, q2)}/${q1 * q2}, ${p2}/${q2} = ${ok(p2, q1)}/${q1 * q2}`;
    }
    draw();
  };

  // ---------------------------------------------------------------- Sayı doğrusunda toplama
  W.sayidogrusu = (el) => {
    const f = frame(el, "Tam sayılarla toplama", "Pozitif sayı sağa, negatif sayı sola gidilir.");
    S(f.svg, "0 0 320 90");
    const a = slider(f.ctl, "a", -10, 10, 1, -3, null, draw), b = slider(f.ctl, "b", -10, 10, 1, 7, null, draw);
    const X = (v) => 160 + v * 7.5, uid = "ah" + Math.random().toString(36).slice(2, 7);
    function draw() {
      const av = a(), bv = b(), s = av + bv;
      let ticks = "";
      for (let i = -20; i <= 20; i++) ticks += `<line x1="${X(i)}" y1="60" x2="${X(i)}" y2="${i % 5 ? 64 : 68}" stroke="currentColor"/>` + (i % 5 ? "" : `<text x="${X(i)}" y="82" font-size="9" text-anchor="middle">${i}</text>`);
      const arc = (x1, x2, y, col, id) => `<path d="M${X(x1)} 60 Q ${(X(x1) + X(x2)) / 2} ${y} ${X(x2)} 60" fill="none" stroke="${col}" stroke-width="2.5" marker-end="url(#${id})"/>`;
      const mk = (id, col) => `<marker id="${id}" markerWidth="8" markerHeight="8" refX="6" refY="3" orient="auto"><path d="M0,0 L6,3 L0,6" fill="${col}"/></marker>`;
      f.svg.innerHTML = `<defs>${mk(uid + "a", "var(--accent)")}${mk(uid + "b", "var(--bad)")}</defs>
        <line x1="5" y1="60" x2="315" y2="60" stroke="currentColor"/>${ticks}
        ${av ? arc(0, av, 25, "var(--accent)", uid + "a") : ""}${bv ? arc(av, s, 10, "var(--bad)", uid + "b") : ""}
        <circle cx="${X(s)}" cy="60" r="4.5" fill="var(--ok)"/>`;
      f.out.innerHTML = `(${av}) + (${bv}) = <b>${s}</b>`;
    }
    draw();
  };

  // ---------------------------------------------------------------- Olasılık deneyi
  W.olasilik = (el, p) => {
    const zar = p.tur === "zar", k = zar ? 6 : 2, names = zar ? ["1", "2", "3", "4", "5", "6"] : ["Yazı", "Tura"];
    const f = frame(el, zar ? "Zar atma deneyi" : "Yazı–tura deneyi", "Atış sayısı arttıkça deneysel olasılık 1/" + k + " değerine yaklaşır.");
    S(f.svg, "0 0 320 150");
    let cnt = Array(k).fill(0), n = 0;
    const roll = (m) => { for (let i = 0; i < m; i++) { cnt[Math.floor(Math.random() * k)]++; n++; } draw(); };
    buttons(f.ctl, [["1 kez", () => roll(1)], ["10 kez", () => roll(10)], ["100 kez", () => roll(100)], ["1000 kez", () => roll(1000)], ["Sıfırla", () => { cnt = Array(k).fill(0); n = 0; draw(); }]]);
    function draw() {
      const bw = 280 / k, th = 120 - 100 / k;
      let s = `<line x1="20" y1="120" x2="310" y2="120" stroke="currentColor"/><line x1="20" y1="${th}" x2="310" y2="${th}" stroke="var(--bad)" stroke-dasharray="4 3"/><text x="310" y="${th - 3}" font-size="9" text-anchor="end" fill="var(--bad)">beklenen 1/${k}</text>`;
      cnt.forEach((c, i) => {
        const h = n ? (c / n) * 100 : 0;
        s += `<rect x="${25 + i * bw + bw * 0.15}" y="${120 - h}" width="${bw * 0.7}" height="${h}" fill="var(--accent)"/><text x="${25 + i * bw + bw / 2}" y="134" font-size="10" text-anchor="middle">${names[i]}</text><text x="${25 + i * bw + bw / 2}" y="${116 - h}" font-size="9" text-anchor="middle" fill="var(--muted)">${c}</text>`;
      });
      f.svg.innerHTML = s;
      f.out.innerHTML = n ? `${n} atış · ${names[0]}: ${cnt[0]}/${n} ≈ <b>${tr(cnt[0] / n, 3)}</b> (beklenen ${tr(1 / k, 3)})` : "Atmak için bir düğmeye bas.";
    }
    draw();
  };

  // ---------------------------------------------------------------- Işığın kırılması
  W.kirilma = (el) => {
    const f = frame(el, "Işığın kırılması", "Az yoğun ortamdan çok yoğun ortama geçen ışık normale yaklaşır.");
    S(f.svg, "0 0 320 220");
    const a = slider(f.ctl, "Gelme açısı", 0, 80, 1, 40, (v) => v + "°", draw);
    const m = select(f.ctl, "Yön", [["1.33", "Hava → Su"], ["1.5", "Hava → Cam"], ["0.75", "Su → Hava"]], draw);
    function draw() {
      const i = a(), n = +m(), s = Math.sin(rad(i)) / n, tot = s > 1, r = tot ? 0 : (Math.asin(s) * 180) / Math.PI;
      const cx = 160, cy = 110, L = 100;
      const top = n < 1 ? "Su" : "Hava", bot = n < 1 ? "Hava" : n > 1.4 ? "Cam" : "Su";
      f.svg.innerHTML = `
        <rect x="0" y="${cy}" width="320" height="110" fill="var(--accent-soft)"/>
        <text x="8" y="20" font-size="11" fill="var(--muted)">${top}</text><text x="8" y="${cy + 18}" font-size="11" fill="var(--muted)">${bot}</text>
        <line x1="${cx}" y1="10" x2="${cx}" y2="210" stroke="var(--muted)" stroke-dasharray="4 3"/>
        <line x1="${cx - Math.sin(rad(i)) * L}" y1="${cy - Math.cos(rad(i)) * L}" x2="${cx}" y2="${cy}" stroke="var(--warn)" stroke-width="3"/>
        ${tot ? `<line x1="${cx}" y1="${cy}" x2="${cx + Math.sin(rad(i)) * L}" y2="${cy - Math.cos(rad(i)) * L}" stroke="var(--warn)" stroke-width="3"/>` :
        `<line x1="${cx}" y1="${cy}" x2="${cx + Math.sin(rad(r)) * L}" y2="${cy + Math.cos(rad(r)) * L}" stroke="var(--warn)" stroke-width="3"/>`}
        <text x="${cx + 4}" y="22" font-size="10" fill="var(--muted)">normal</text>`;
      f.out.innerHTML = tot ? `Gelme açısı ${i}° → ışık kırılmıyor, <b>tamamen yansıyor</b> (tam yansıma).` :
        `Gelme açısı <b>${i}°</b> · Kırılma açısı <b>${tr(r)}°</b> · ${i === 0 ? "dik gelen ışın kırılmaz" : n > 1 ? "normale yaklaştı" : "normalden uzaklaştı"}`;
    }
    draw();
  };

  // ---------------------------------------------------------------- Mercekler
  W.mercek = (el) => {
    const f = frame(el, "İnce ve kalın kenarlı mercek", "İnce kenarlı mercek ışınları odakta toplar; kalın kenarlı mercek dağıtır.");
    S(f.svg, "0 0 320 180");
    const t = select(f.ctl, "Mercek", [["ince", "İnce kenarlı"], ["kalin", "Kalın kenarlı"]], draw);
    const fo = slider(f.ctl, "Odak uzaklığı", 40, 130, 5, 80, (v) => v, draw);
    function draw() {
      const ince = t() === "ince", F = fo(), cx = 140, cy = 90;
      let s = ince ? `<path d="M${cx} 20 Q ${cx + 22} 90 ${cx} 160 Q ${cx - 22} 90 ${cx} 20" fill="var(--accent-soft)" stroke="var(--accent)" stroke-width="2"/>`
        : `<path d="M${cx - 12} 20 L${cx + 12} 20 Q ${cx + 2} 90 ${cx + 12} 160 L${cx - 12} 160 Q ${cx - 2} 90 ${cx - 12} 20" fill="var(--accent-soft)" stroke="var(--accent)" stroke-width="2"/>`;
      s += `<line x1="0" y1="${cy}" x2="320" y2="${cy}" stroke="var(--muted)" stroke-dasharray="4 3"/>`;
      [-50, -25, 0, 25, 50].forEach((h) => {
        s += `<line x1="5" y1="${cy + h}" x2="${cx}" y2="${cy + h}" stroke="var(--warn)" stroke-width="2"/>`;
        if (ince) { const k = (320 - cx) / F; s += `<line x1="${cx}" y1="${cy + h}" x2="320" y2="${cy + h - h * k}" stroke="var(--warn)" stroke-width="2"/>`; }
        else { const k = (320 - cx) / F; s += `<line x1="${cx}" y1="${cy + h}" x2="320" y2="${cy + h + h * k}" stroke="var(--warn)" stroke-width="2"/><line x1="${cx}" y1="${cy + h}" x2="${cx - F}" y2="${cy}" stroke="var(--warn)" stroke-width="1" stroke-dasharray="3 3"/>`; }
      });
      s += `<circle cx="${ince ? cx + F : cx - F}" cy="${cy}" r="4" fill="var(--bad)"/><text x="${ince ? cx + F : cx - F}" y="${cy + 16}" font-size="11" text-anchor="middle" fill="var(--bad)">F</text>`;
      f.svg.innerHTML = s;
      f.out.innerHTML = ince ? "Işınlar odakta (F) <b>toplandı</b>: gerçek odak. Büyüteç, göz merceği, hipermetrop gözlüğü." : "Işınlar <b>dağıldı</b>; uzantıları F'de birleşir: sanal odak. Miyop gözlüğü, kapı dürbünü.";
    }
    draw();
  };

  // ---------------------------------------------------------------- Yoğunluk: yüzer mi batar mı?
  W.yogunluk = (el) => {
    const f = frame(el, "Yüzer mi, batar mı?", "Belirleyici olan kütle değil, yoğunluktur (kütle : hacim).");
    S(f.svg, "0 0 320 180");
    const m = slider(f.ctl, "Kütle", 10, 300, 10, 80, (v) => v + " g", draw), v = slider(f.ctl, "Hacim", 10, 200, 10, 100, (x) => x + " cm³", draw);
    const sv = select(f.ctl, "Sıvı", [["1", "Su (1 g/cm³)"], ["0.9", "Zeytinyağı (0,9 g/cm³)"], ["1.2", "Tuzlu su (1,2 g/cm³)"]], draw);
    function draw() {
      const d = m() / v(), ds = +sv(), side = 20 + Math.cbrt(v()) * 7, top = 60;
      let y;
      if (d >= ds) y = 170 - side; else { const sub = d / ds; y = top - side * (1 - sub); }
      f.svg.innerHTML = `<rect x="60" y="20" width="200" height="150" fill="none" stroke="currentColor" stroke-width="2"/>
        <rect x="61" y="${top}" width="198" height="109" fill="var(--accent-soft)"/>
        <rect x="${160 - side / 2}" y="${y}" width="${side}" height="${side}" fill="var(--warn)" stroke="currentColor"/>
        <text x="${160}" y="${y + side / 2 + 4}" font-size="10" text-anchor="middle">${tr(d, 2)}</text>`;
      f.out.innerHTML = `Yoğunluk = ${m()} : ${v()} = <b>${tr(d, 2)} g/cm³</b> → ${Math.abs(d - ds) < 1e-9 ? "sıvıyla eşit: <b>askıda kalır</b>" : d > ds ? "sıvıdan büyük: <b>batar</b>" : "sıvıdan küçük: <b>yüzer</b>"}`;
    }
    draw();
  };

  // ---------------------------------------------------------------- Devre: ampul parlaklığı
  W.devre = (el) => {
    const f = frame(el, "Ampulün parlaklığı", "Seri bağlı pil arttıkça parlaklık artar; seri bağlı ampul arttıkça her ampul sönükleşir.");
    S(f.svg, "0 0 320 150");
    const p = slider(f.ctl, "Pil sayısı", 0, 4, 1, 1, null, draw), a = slider(f.ctl, "Ampul sayısı", 1, 4, 1, 1, null, draw);
    function draw() {
      const pv = p(), av = a(), br = pv === 0 ? 0 : Math.min(1, pv / av / 2);
      let s = `<rect x="20" y="20" width="280" height="110" rx="8" fill="none" stroke="currentColor" stroke-width="2"/>`;
      for (let i = 0; i < pv; i++) s += `<rect x="${40 + i * 30}" y="122" width="24" height="16" fill="var(--panel)" stroke="currentColor"/><text x="${52 + i * 30}" y="134" font-size="9" text-anchor="middle">+ −</text>`;
      for (let i = 0; i < av; i++) {
        const x = 300 - (av - i) * 64 + 20;
        s += `<circle cx="${x}" cy="20" r="${10 + 14 * br}" fill="rgba(250,204,21,${br})"/><circle cx="${x}" cy="20" r="10" fill="${br ? "#facc15" : "var(--panel)"}" stroke="currentColor"/>`;
      }
      f.svg.innerHTML = s;
      f.out.innerHTML = pv === 0 ? "Pil yok: devrede enerji kaynağı yok, ampul <b>yanmaz</b>." : `Her ampulün parlaklığı: <b>${["çok sönük", "sönük", "orta", "parlak", "çok parlak"][Math.min(4, Math.round(br * 4))]}</b> (pil ${pv}, ampul ${av})`;
    }
    draw();
  };

  // ---------------------------------------------------------------- Enerji dönüşümü (sarkaç)
  W.enerji = (el) => {
    const f = frame(el, "Potansiyel ve kinetik enerji", "Sürtünme yokken toplam enerji sabittir: biri azalırken diğeri artar.");
    S(f.svg, "0 0 320 190");
    const h = slider(f.ctl, "Konum", -1, 1, 0.05, -1, (v) => (Math.abs(v) > 0.95 ? "en yüksek" : Math.abs(v) < 0.05 ? "en alçak" : "arada"), draw);
    function draw() {
      const x = h(), th = x * 50, L = 120, px = 110 + Math.sin(rad(th)) * L, py = 20 + Math.cos(rad(th)) * L;
      const pe = 1 - Math.cos(rad(th)), pmax = 1 - Math.cos(rad(50)), P = pe / pmax, K = 1 - P;
      f.svg.innerHTML = `<line x1="60" y1="20" x2="160" y2="20" stroke="currentColor" stroke-width="3"/>
        <line x1="110" y1="20" x2="${px}" y2="${py}" stroke="currentColor"/><circle cx="${px}" cy="${py}" r="11" fill="var(--accent)"/>
        <rect x="230" y="${170 - 140 * P}" width="30" height="${140 * P}" fill="var(--warn)"/><rect x="270" y="${170 - 140 * K}" width="30" height="${140 * K}" fill="var(--ok)"/>
        <text x="245" y="184" font-size="10" text-anchor="middle">Pot.</text><text x="285" y="184" font-size="10" text-anchor="middle">Kin.</text>`;
      f.out.innerHTML = `Potansiyel <b>%${R(P * 100)}</b> · Kinetik <b>%${R(K * 100)}</b> · Toplam <b>%100</b>`;
    }
    draw();
  };

  // ---------------------------------------------------------------- Doğru orantı grafiği
  W.oranti = (el) => {
    const f = frame(el, "Doğru orantı", "Doğru orantılı iki çokluğun grafiği başlangıç noktasından geçen bir doğrudur; eğim = orantı sabiti.");
    S(f.svg, "0 0 320 200");
    const k = slider(f.ctl, "Orantı sabiti k", 0.5, 4, 0.5, 2, (v) => tr(v), draw);
    function draw() {
      const kv = k(), X = (x) => 30 + x * 26, Y = (y) => 180 - y * 8;
      let s = `<line x1="30" y1="180" x2="310" y2="180" stroke="currentColor"/><line x1="30" y1="180" x2="30" y2="10" stroke="currentColor"/>`;
      for (let i = 1; i <= 10; i++) s += `<text x="${X(i)}" y="193" font-size="9" text-anchor="middle">${i}</text>`;
      for (let j = 5; j <= 20; j += 5) s += `<text x="25" y="${Y(j) + 3}" font-size="9" text-anchor="end">${j}</text><line x1="30" y1="${Y(j)}" x2="310" y2="${Y(j)}" stroke="var(--line)"/>`;
      const xe = Math.min(10, 20 / kv);
      s += `<line x1="${X(0)}" y1="${Y(0)}" x2="${X(xe)}" y2="${Y(kv * xe)}" stroke="var(--accent)" stroke-width="3"/>`;
      for (let i = 1; i <= Math.floor(xe); i++) s += `<circle cx="${X(i)}" cy="${Y(kv * i)}" r="3.5" fill="var(--bad)"/>`;
      f.svg.innerHTML = s;
      f.out.innerHTML = `y = ${tr(kv)} · x · Tablo: ${[1, 2, 3, 4].map((i) => `(${i}, ${tr(kv * i)})`).join(" ")} · y : x = <b>${tr(kv)}</b>`;
    }
    draw();
  };

  function mount(root) {
    (root || document).querySelectorAll(".ix:not([data-on])").forEach((el) => {
      el.dataset.on = "1";
      const fn = W[el.dataset.ix];
      if (!fn) { el.textContent = ""; return; }
      try { fn(el, params(el.dataset.p)); } catch (e) { el.textContent = ""; console.error("ix", e); }
    });
  }
  new MutationObserver(() => mount()).observe(document.documentElement, { childList: true, subtree: true });
  window.Ix = { mount, types: Object.keys(W) };
})();
