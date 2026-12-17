// Markdown + KaTeX + :::kutu::: oluşturucu
(function () {
  marked.setOptions({ gfm: true, breaks: true });

  const CALLOUTS = { bilgi: "Bilgi", dikkat: "Dikkat", ipucu: "İpucu" };

  function renderMath(tex, display) {
    try {
      return katex.renderToString(tex, { displayMode: display, throwOnError: false, strict: "ignore" });
    } catch (e) {
      return `<code>${tex}</code>`;
    }
  }

  // Matematiği markdown'dan önce yer tutucuya al (marked \, _ ve * karakterlerini bozmasın)
  function protectMath(src, store) {
    src = src.replace(/\$\$([\s\S]+?)\$\$/g, (_, t) => {
      store.push(renderMath(t.trim(), true));
      return `\n\nMATHBLOCK${store.length - 1}END\n\n`;
    });
    src = src.replace(/(^|[^\\])\$([^\n$]+?)\$/g, (_, pre, t) => {
      store.push(renderMath(t, false));
      return `${pre}MATHINLINE${store.length - 1}END`;
    });
    return src;
  }

  function restoreMath(html, store) {
    return html
      .replace(/<p>MATHBLOCK(\d+)END<\/p>/g, (_, i) => `<div class="math-block">${store[+i]}</div>`)
      .replace(/MATHBLOCK(\d+)END/g, (_, i) => `<div class="math-block">${store[+i]}</div>`)
      .replace(/MATHINLINE(\d+)END/g, (_, i) => store[+i]);
  }

  function md(src, { inline = false } = {}) {
    if (!src) return "";
    const store = [];
    // [[ix:tür a=1]] → etkileşimli şekil kutusu (ix.js kurar)
    src = src.replace(/\[\[ix:([a-z]+)([^\]]*)\]\]/g, (_, k, p) => `\n\n<div class="ix" data-ix="${k}" data-p="${p.trim().replace(/[^\w=. -]/g, "")}"></div>\n\n`);
    // :::tür ... ::: kutuları
    src = src.replace(/^:::(\w+)\s*\n([\s\S]*?)\n:::\s*$/gm, (_, kind, body) => {
      const inner = md(body);
      const title = CALLOUTS[kind] || kind;
      return `\n\n<div class="callout ${kind}"><div class="callout-title">${title}</div>${inner}</div>\n\n`;
    });
    const prot = protectMath(src, store);
    let html = inline ? marked.parseInline(prot) : marked.parse(prot);
    html = DOMPurify.sanitize(html, { ADD_ATTR: ["class"] });
    return restoreMath(html, store);
  }

  window.Render = { md };
})();
