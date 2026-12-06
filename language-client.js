(() => {
  const languageNames = { en: "English", mr: "मराठी", hi: "हिन्दी" };
  const messages = {
    en: {
      label: "Language", working: "Translating page content…", done: "AI translated. Check medical decisions with official sources or a clinician.",
      doneStatic: "Translated. Some dynamic items may still use English or AI translation.",
      quota: "The translation provider reached a rate limit. Wait and retry. Original text is still shown.", busy: "The translation provider is temporarily busy. Wait briefly, then try again. Original text is still shown.", badResponse: "The translation provider returned an incomplete response. Try again; cached items remain translated.",
      missing: "Translation is not configured. The original page remains available.",
      general: "Some text could not be translated. Your language choice is saved; tap retry.", retry: "Try again"
    },
    mr: {
      label: "भाषा", working: "मजकूर भाषांतरित होत आहे…", done: "भाषांतर पूर्ण. वैद्यकीय निर्णयासाठी अधिकृत स्रोत किंवा डॉक्टरांचा सल्ला घ्या.",
      doneStatic: "भाषांतर पूर्ण झाले आहे.",
      quota: "भाषांतर सेवेची विनंती मर्यादा पूर्ण झाली आहे. थोड्या वेळाने पुन्हा प्रयत्न करा. मूळ मजकूर दिसत राहील.", busy: "भाषांतर सेवा सध्या व्यस्त आहे. थोड्या वेळाने पुन्हा प्रयत्न करा. मूळ मजकूर दिसत राहील.", badResponse: "भाषांतर सेवेकडून काही मजकूर अपूर्ण आला. पुन्हा प्रयत्न करा.",
      missing: "भाषांतर सेट केलेले नाही. मूळ पान वापरता येईल.",
      general: "काही मजकूर भाषांतरित झाला नाही. निवडलेली भाषा जतन आहे; पुन्हा प्रयत्न करा.", retry: "पुन्हा प्रयत्न करा"
    },
    hi: {
      label: "भाषा", working: "सामग्री अनुवाद हो रही है…", done: "अनुवाद पूर्ण. स्वास्थ्य निर्णय के लिए आधिकारिक स्रोत या डॉक्टर से सलाह लें.",
      doneStatic: "अनुवाद पूरा हो गया है.",
      quota: "अनुवाद सेवा की अनुरोध सीमा पूरी हो गई है. थोड़ी देर बाद फिर कोशिश करें. मूल पाठ दिखता रहेगा.", busy: "अनुवाद सेवा अभी व्यस्त है. थोड़ी देर बाद फिर कोशिश करें. मूल पाठ दिखता रहेगा.", badResponse: "अनुवाद सेवा से कुछ पाठ अधूरा मिला. फिर कोशिश करें.",
      missing: "अनुवाद सेट नहीं है. मूल पृष्ठ उपलब्ध रहेगा.",
      general: "कुछ पाठ का अनुवाद नहीं हो सका. चुनी भाषा सहेजी है; फिर कोशिश करें.", retry: "फिर कोशिश करें"
    }
  };
  const cacheKey = "hc-translation-cache-v5";
  const sourceText = new WeakMap();
  const translatedLanguage = new WeakMap();
  const lastAppliedText = new WeakMap();
  const trackedNodes = new Set();
  const sourcePlaceholders = new WeakMap();
  const placeholderLang = new WeakMap();
  const trackedPlaceholders = new Set();
  const blocks = new Map();
  const pendingNodes = new Set();
  const pendingPlaceholders = new Set();
  let targetLanguage = "en";
  let requestVersion = 0;
  let flushTimer = null;
  let isFlushing = false;
  let pausedForError = false;
  let fatalError = false;
  let usedAiInSession = false;
  let translationCache = {};
  try { translationCache = JSON.parse(localStorage.getItem(cacheKey) || "{}"); } catch {}

  function normalizeText(value) {
    return String(value || "").replace(/\s+/g, " ").trim();
  }

  function getStaticTranslation(language, text) {
    const dict = window.HC_STATIC_TRANSLATIONS?.[language];
    const norm = normalizeText(text);
    if (dict && (dict[norm] || dict[text])) return dict[norm] || dict[text];
    if (language !== "mr" && language !== "hi") return "";
    let m;
    if ((m = norm.match(/^Showing (\d+) of (\d+) topics$/))) {
      return language === "mr" ? `${m[2]} पैकी ${m[1]} विषय दाखवत आहे` : `${m[2]} में से ${m[1]} विषय दिखाए जा रहे हैं`;
    }
    if ((m = norm.match(/^(\d+) topics?$/))) {
      return language === "mr" ? `${m[1]} विषय` : `${m[1]} विषय`;
    }
    if ((m = norm.match(/^(\d+) camp listings?$/))) {
      return language === "mr" ? (m[1] === "1" ? "१ शिबिर नोंद" : `${m[1]} शिबिर नोंदी`) : (m[1] === "1" ? "1 शिविर सूची" : `${m[1]} शिविर सूचियाँ`);
    }
    if ((m = norm.match(/^(\d+) results?$/))) {
      return language === "mr" ? `${m[1]} निकाल` : `${m[1]} परिणाम`;
    }
    if ((m = norm.match(/^MODULE (\d+) OF (\d+)$/))) {
      return language === "mr" ? `विभाग ${m[1]} / ${m[2]}` : `मॉड्यूल ${m[1]} / ${m[2]}`;
    }
    if ((m = norm.match(/^(\d+) places remaining · (\d+) total(?: places)?$/))) {
      return language === "mr" ? `${m[1]} जागा शिल्लक · एकूण ${m[2]}` : `${m[1]} स्थान शेष · कुल ${m[2]}`;
    }
    if ((m = norm.match(/^No places available$/))) {
      return language === "mr" ? "जागा उपलब्ध नाहीत" : "कोई स्थान उपलब्ध नहीं";
    }
    if ((m = norm.match(/^([A-Za-z' ]+) HEALTH$/))) {
      const cat = dict?.[m[1]] || m[1];
      return language === "mr" ? `${cat} आरोग्य` : `${cat} स्वास्थ्य`;
    }
    if ((m = norm.match(/^Related health guide: (.+?) →$/))) {
      const topicName = dict?.[m[1]] || m[1];
      return language === "mr" ? `संबंधित आरोग्य मार्गदर्शक: ${topicName} →` : `संबंधित स्वास्थ्य गाइड: ${topicName} →`;
    }
    return "";
  }

  function init() {
    const control = document.createElement("aside");
    control.className = "hc-translation-control";
    control.setAttribute("aria-label", "Page translation controls");
    control.innerHTML = '<label><span class="hc-translation-label"></span><select class="hc-translation-select" aria-label="Choose page language"><option value="en">English</option><option value="mr">मराठी</option><option value="hi">हिन्दी</option></select></label><span class="hc-translation-status" role="status" aria-live="polite"></span><button type="button" class="hc-translation-retry" hidden></button>';
    const pageHeader = document.querySelector("header, nav.men-navbar");
    if (pageHeader) pageHeader.insertAdjacentElement("afterend", control);
    else document.body.prepend(control);
    const select = control.querySelector("select");
    const status = control.querySelector(".hc-translation-status");
    const label = control.querySelector(".hc-translation-label");
    const retry = control.querySelector(".hc-translation-retry");

    const style = document.createElement("style");
    style.textContent = `
      .hc-translation-control{position:relative;z-index:10;width:max-content;max-width:min(320px,calc(100vw - 28px));margin:8px max(14px,calc((100vw - 1160px)/2)) 8px auto;padding:6px 8px;border:1px solid #bfd7da;border-radius:10px;background:#fff;color:#183d49;box-shadow:0 5px 16px rgba(21,57,68,.14);font:600 12px/1.35 "DM Sans","Segoe UI",sans-serif}
      .hc-translation-control label{display:flex;align-items:center;justify-content:space-between;gap:8px}.hc-translation-label{font-weight:800;color:#234b58}
      .hc-translation-select{min-width:112px;padding:6px 8px;border:1px solid #c9dcdf;border-radius:8px;background:#f8fbfb;color:#183d49;font:600 12px "DM Sans","Segoe UI",sans-serif}
      .hc-translation-status{display:block;margin-top:5px;color:#526b75;font-size:10px;font-weight:500;line-height:1.35}.hc-translation-retry{margin-top:6px;padding:4px 9px;border:1px solid #b9d3d6;border-radius:7px;background:#f1f8f8;color:#126a72;font:700 10px "DM Sans","Segoe UI",sans-serif;cursor:pointer}.hc-translation-retry[hidden]{display:none}
      .hc-translation-status:empty{display:none}.hc-translation-status{max-width:300px;overflow-wrap:anywhere}
      @media(max-width:520px){.hc-translation-control{max-width:calc(100vw - 24px);margin:7px 12px 7px auto;padding:5px 7px}.hc-translation-status{font-size:9px}}
    `;
    document.head.append(style);

    function t(key) { return messages[targetLanguage]?.[key] || messages.en[key]; }
    function showStatus(key, detail = "") {
      label.textContent = t("label");
      status.textContent = detail ? String(detail).slice(0, 360) : key ? t(key) : "";
      retry.hidden = !["quota", "busy", "badResponse", "missing", "general"].includes(key);
      retry.textContent = t("retry");
    }

    function isExcluded(node) {
      const element = node.parentElement;
      if (!element || !element.isConnected) return true;
      if (element.closest("script,style,noscript,svg,canvas,iframe,video,audio,pre,code,input,textarea,[hidden],[data-no-translate],.hc-translation-control")) return true;
      if (element.closest("[contenteditable='true']")) return true;
      const selectEl = element.closest("select");
      if (selectEl && !element.closest("option")) return true;
      return false;
    }

    function getOriginal(node) {
      if (!sourceText.has(node)) {
        sourceText.set(node, node.nodeValue || "");
        trackedNodes.add(node);
      }
      return sourceText.get(node);
    }

    function isTranslatable(node) {
      const text = normalizeText(getOriginal(node));
      return text.length > 1 && /\p{L}{2}/u.test(text);
    }

    function blockFor(node) {
      const parent = node.parentElement;
      return parent.closest("p,li,h1,h2,h3,h4,h5,button,a,label,summary,blockquote,td,th,figcaption,option") || parent;
    }

    function isRendered(element) {
      if (!element?.isConnected) return false;
      if (element.closest("[hidden],[aria-hidden='true']")) return false;
      const st = getComputedStyle(element);
      return st.display !== "none" && st.visibility !== "hidden";
    }

    function visible(element) {
      if (!isRendered(element)) return false;
      const rect = element.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0 && rect.bottom > 0 && rect.top < innerHeight && rect.right > 0 && rect.left < innerWidth;
    }

    function preserveOptionValue(node) {
      const opt = node.parentElement?.closest("option");
      if (opt && !opt.hasAttribute("value")) {
        opt.setAttribute("value", opt.textContent);
      }
    }

    function translatedValue(original, translated) {
      const leading = original.match(/^\s*/)?.[0] || "";
      const trailing = original.match(/\s*$/)?.[0] || "";
      return `${leading}${translated}${trailing}`;
    }

    function applyCached(node, language) {
      const original = getOriginal(node);
      const norm = normalizeText(original);
      const cached = getStaticTranslation(language, norm) || translationCache[`${language}|${norm}`] || translationCache[`${language}|${original.trim()}`];
      if (!cached) return false;
      preserveOptionValue(node);
      node.nodeValue = translatedValue(original, cached);
      lastAppliedText.set(node, node.nodeValue);
      translatedLanguage.set(node, language);
      return true;
    }

    function applyPlaceholderCached(el, language) {
      if (!sourcePlaceholders.has(el)) {
        sourcePlaceholders.set(el, el.getAttribute("placeholder") || "");
        trackedPlaceholders.add(el);
      }
      const orig = sourcePlaceholders.get(el);
      const norm = normalizeText(orig);
      if (!norm) return true;
      const cached = getStaticTranslation(language, norm) || translationCache[`${language}|${norm}`];
      if (!cached) return false;
      el.setAttribute("placeholder", cached);
      placeholderLang.set(el, language);
      return true;
    }

    function enqueue(node) {
      if (pausedForError || fatalError || targetLanguage === "en" || !node.isConnected || !isTranslatable(node) || translatedLanguage.get(node) === targetLanguage) return;
      if (applyCached(node, targetLanguage)) return;
      pendingNodes.add(node);
      if (!flushTimer) flushTimer = setTimeout(flushQueue, 120);
    }

    function enqueuePlaceholder(el) {
      if (pausedForError || fatalError || targetLanguage === "en" || !el.isConnected) return;
      if (el.closest("[hidden],[data-no-translate],.hc-translation-control")) return;
      if (placeholderLang.get(el) === targetLanguage) return;
      if (applyPlaceholderCached(el, targetLanguage)) return;
      pendingPlaceholders.add(el);
      if (!flushTimer) flushTimer = setTimeout(flushQueue, 120);
    }

    function register(root) {
      if (!root) return;
      const nodes = [];
      if (root.nodeType === Node.TEXT_NODE) nodes.push(root);
      else {
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        while (walker.nextNode()) nodes.push(walker.currentNode);
      }
      for (const node of nodes) {
        if (isExcluded(node) || !isTranslatable(node)) continue;
        if (targetLanguage !== "en" && translatedLanguage.get(node) === targetLanguage) continue;
        const block = blockFor(node);
        if (!blocks.has(block)) blocks.set(block, new Set());
        blocks.get(block).add(node);
        if (intersectionObserver) intersectionObserver.observe(block);
        if (targetLanguage !== "en") {
          if (!applyCached(node, targetLanguage) && isRendered(block)) {
            if (visible(block)) enqueue(node);
          }
        }
      }
      if (root.nodeType === Node.ELEMENT_NODE) {
        const inputs = root.matches?.("input[placeholder],textarea[placeholder]") ? [root] : [];
        if (root.querySelectorAll) inputs.push(...root.querySelectorAll("input[placeholder],textarea[placeholder]"));
        for (const el of inputs) {
          if (el.closest("[data-no-translate],.hc-translation-control")) continue;
          if (!sourcePlaceholders.has(el)) {
            sourcePlaceholders.set(el, el.getAttribute("placeholder") || "");
            trackedPlaceholders.add(el);
          }
          if (targetLanguage !== "en") enqueuePlaceholder(el);
        }
      }
    }

    async function apiTranslate(texts, language) {
      let response;
      try {
        response = await fetch("/api/translate", {
          method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ targetLanguage: language, texts }), signal: AbortSignal.timeout(90_000)
        });
      } catch (cause) {
        const error = new Error(cause.name === "TimeoutError" ? "Translation request timed out. Try again." : "Could not reach the local translation API. Open this page from the Node server URL and restart node .\\server.mjs.");
        error.code = cause.name === "TimeoutError" ? "APP_TIMEOUT" : "APP_UNREACHABLE";
        throw error;
      }
      const raw = await response.text();
      let body;
      if (response.status === 405) {
        const server = await window.healthcareFindLocalServer?.();
        if (server && server.origin !== window.location.origin) {
          const destination = new URL(`${window.location.pathname}${window.location.search}${window.location.hash}`, server.base);
          window.location.replace(destination.href);
          const error = new Error("HealthCare server found. Opening this learning page on the database server…");
          error.code = "STATIC_PREVIEW_REDIRECT";
          throw error;
        }
        try { body = JSON.parse(raw); } catch {}
        const error = new Error(body?.error || "This learning page is on a static preview. Open it from the running HealthCare server so translations can use the API.");
        error.status = 405; error.code = "STATIC_PREVIEW"; throw error;
      }
      try { body = JSON.parse(raw); } catch { throw new Error(`Translation API returned an empty or invalid response (HTTP ${response.status}).`); }
      if (!response.ok) {
        const error = new Error(body.error || `Translation failed (HTTP ${response.status}).`);
        error.status = response.status;
        error.code = body.code || "TRANSLATION_ERROR";
        throw error;
      }
      if (!Array.isArray(body.translations) || body.translations.length !== texts.length) throw new Error("Translation API returned incomplete text.");
      const devanagari = /[\u0900-\u097F]/;
      let badCount = 0;
      texts.forEach((source, index) => {
        const original = normalizeText(source), translated = normalizeText(body.translations[index]);
        const looksLikeSentence = original.length >= 30 && /\s+\S+\s+\S+\s+\S+/.test(original) && /\b(?:the|and|for|your|you|from|with|about|learn|understand|explore|select|choose|find|discover|check|read|open|symptoms|treatment|prevention)\b/i.test(original);
        if (looksLikeSentence && !devanagari.test(translated) && original.toLocaleLowerCase() === translated.toLocaleLowerCase()) {
          badCount++;
        }
      });
      if (badCount > 0 && badCount >= Math.ceil(texts.length / 2)) {
        const error = new Error("Translation provider returned unchanged text.");
        error.code = "TRANSLATION_BAD_RESPONSE";
        throw error;
      }
      return body.translations;
    }

    function rememberBatch(language, sources, translations) {
      sources.forEach((source, index) => {
        const norm = normalizeText(source);
        if (norm && translations[index]) translationCache[`${language}|${norm}`] = translations[index];
      });
      const entries = Object.entries(translationCache);
      if (entries.length > 3000) translationCache = Object.fromEntries(entries.slice(-3000));
      try { localStorage.setItem(cacheKey, JSON.stringify(translationCache)); } catch {}
    }

    function buildBatches(nodes, placeholders) {
      const result = [], grouped = new Map();
      let batch = [], total = 0;
      for (const node of nodes) {
        if (!node.isConnected || !isTranslatable(node) || translatedLanguage.get(node) === targetLanguage) continue;
        if (applyCached(node, targetLanguage)) continue;
        const text = normalizeText(getOriginal(node));
        const key = `${targetLanguage}|${text}`;
        if (grouped.has(key)) { grouped.get(key).nodes.push(node); continue; }
        grouped.set(key, { text, nodes: [node], placeholders: [] });
      }
      for (const el of placeholders) {
        if (!el.isConnected || placeholderLang.get(el) === targetLanguage) continue;
        if (applyPlaceholderCached(el, targetLanguage)) continue;
        const text = normalizeText(sourcePlaceholders.get(el));
        if (!text || !/\p{L}{2}/u.test(text)) continue;
        const key = `${targetLanguage}|${text}`;
        if (grouped.has(key)) { grouped.get(key).placeholders.push(el); continue; }
        grouped.set(key, { text, nodes: [], placeholders: [el] });
      }
      for (const item of grouped.values()) {
        const length = item.text.length;
        if (batch.length >= 24 || total + length > 3200) { if (batch.length) result.push(batch); batch = []; total = 0; }
        batch.push(item); total += length;
      }
      if (batch.length) result.push(batch);
      return result;
    }

    function enqueueRemainingRendered() {
      if (pausedForError || fatalError || targetLanguage === "en") return;
      for (const [block, nodes] of blocks) {
        if (!isRendered(block)) continue;
        for (const node of nodes) {
          if (node.isConnected && isTranslatable(node) && translatedLanguage.get(node) !== targetLanguage) {
            if (!applyCached(node, targetLanguage)) pendingNodes.add(node);
          }
        }
      }
      for (const el of trackedPlaceholders) {
        if (el.isConnected && isRendered(el) && placeholderLang.get(el) !== targetLanguage) {
          if (!applyPlaceholderCached(el, targetLanguage)) pendingPlaceholders.add(el);
        }
      }
    }

    async function flushQueue() {
      flushTimer = null;
      if (isFlushing || targetLanguage === "en" || (pendingNodes.size === 0 && pendingPlaceholders.size === 0)) return;
      isFlushing = true;
      const version = requestVersion;
      const initialNodes = [...pendingNodes]; pendingNodes.clear();
      const initialPlaceholders = [...pendingPlaceholders]; pendingPlaceholders.clear();
      const work = buildBatches(initialNodes, initialPlaceholders);
      if (!work.length) {
        isFlushing = false;
        showStatus(usedAiInSession ? "done" : "doneStatic");
        return;
      }
      usedAiInSession = true;
      showStatus("working");
      let lastError = null;
      try {
        for (let offset = 0; offset < work.length; offset += 2) {
          if (version !== requestVersion || fatalError) break;
          const group = work.slice(offset, offset + 2);
          const settled = await Promise.allSettled(group.map(async batch => {
            const sources = batch.map(item => item.text);
            const results = await apiTranslate(sources, targetLanguage);
            if (version !== requestVersion) return;
            rememberBatch(targetLanguage, sources, results);
            batch.forEach((item, index) => {
              item.nodes.forEach(node => {
                if (!node.isConnected) return;
                preserveOptionValue(node);
                node.nodeValue = translatedValue(getOriginal(node), results[index]);
                lastAppliedText.set(node, node.nodeValue);
                translatedLanguage.set(node, targetLanguage);
              });
              item.placeholders.forEach(el => {
                if (!el.isConnected) return;
                el.setAttribute("placeholder", results[index]);
                placeholderLang.set(el, targetLanguage);
              });
            });
          }));
          for (const outcome of settled) {
            if (outcome.status === "rejected") {
              lastError = outcome.reason;
              const code = lastError?.code;
              if (["MISSING_TRANSLATION_KEY", "STATIC_PREVIEW", "STATIC_PREVIEW_REDIRECT", "TRANSLATION_AUTH", "TRANSLATION_CREDITS", "GEMINI_AUTH"].includes(code)) {
                fatalError = true;
                throw lastError;
              }
            }
          }
        }
        if (version === requestVersion) {
          if (lastError) {
            pausedForError = true;
            const code = lastError.code;
            if (code === "GEMINI_BUSY" || code === "TRANSLATION_BUSY") showStatus("busy");
            else if (code === "GEMINI_QUOTA" || code === "TRANSLATION_QUOTA" || code === "APP_RATE_LIMIT") showStatus("quota");
            else if (code === "TRANSLATION_BAD_RESPONSE") showStatus("badResponse");
            else showStatus("general");
          } else {
            enqueueRemainingRendered();
            if (!pendingNodes.size && !pendingPlaceholders.size) showStatus("done");
          }
        }
      } catch (error) {
        if (version === requestVersion) {
          pausedForError = true;
          if (error.code === "STATIC_PREVIEW_REDIRECT") showStatus("working");
          else if (error.code === "MISSING_TRANSLATION_KEY") showStatus("missing");
          else showStatus("general");
        }
      } finally {
        isFlushing = false;
        if ((pendingNodes.size || pendingPlaceholders.size) && targetLanguage !== "en" && version === requestVersion && !pausedForError && !fatalError && !flushTimer) {
          flushTimer = setTimeout(flushQueue, 220);
        }
      }
    }

    function changeLanguage(language) {
      targetLanguage = languageNames[language] ? language : "en";
      pausedForError = false;
      fatalError = false;
      usedAiInSession = false;
      requestVersion++;
      document.documentElement.lang = targetLanguage;
      try { localStorage.setItem("hc-dashboard-language", targetLanguage); } catch {}
      select.value = targetLanguage;
      pendingNodes.clear();
      pendingPlaceholders.clear();
      if (targetLanguage === "en") {
        for (const node of trackedNodes) {
          if (node.isConnected) {
            node.nodeValue = getOriginal(node);
            lastAppliedText.set(node, node.nodeValue);
            translatedLanguage.delete(node);
          }
        }
        for (const el of trackedPlaceholders) {
          if (el.isConnected && sourcePlaceholders.has(el)) {
            el.setAttribute("placeholder", sourcePlaceholders.get(el));
            placeholderLang.delete(el);
          }
        }
        showStatus("");
        return;
      }
      showStatus("working");
      register(document.body);
      for (const [block, nodes] of blocks) {
        if (!isRendered(block)) continue;
        for (const node of nodes) {
          if (!applyCached(node, targetLanguage) && visible(block)) enqueue(node);
        }
      }
      for (const el of trackedPlaceholders) {
        if (isRendered(el) && !applyPlaceholderCached(el, targetLanguage) && visible(el)) enqueuePlaceholder(el);
      }
      enqueueRemainingRendered();
      if (!pendingNodes.size && !pendingPlaceholders.size) showStatus("doneStatic");
      else if (!flushTimer) flushTimer = setTimeout(flushQueue, 80);
    }

    function scanVisibleContent() {
      if (targetLanguage === "en" || fatalError) return;
      register(document.body);
      for (const [block, nodes] of blocks) {
        if (isRendered(block)) {
          for (const node of nodes) {
            if (!applyCached(node, targetLanguage) && !pausedForError && visible(block)) enqueue(node);
          }
        }
      }
      for (const el of trackedPlaceholders) {
        if (isRendered(el) && !applyPlaceholderCached(el, targetLanguage) && !pausedForError && visible(el)) enqueuePlaceholder(el);
      }
      enqueueRemainingRendered();
      if (!pendingNodes.size && !pendingPlaceholders.size && !isFlushing && !pausedForError) {
        showStatus(usedAiInSession ? "done" : "doneStatic");
      } else if ((pendingNodes.size || pendingPlaceholders.size) && !isFlushing && !pausedForError && !flushTimer) {
        flushTimer = setTimeout(flushQueue, 80);
      }
    }

    let intersectionObserver = null;
    if ("IntersectionObserver" in window) {
      intersectionObserver = new IntersectionObserver(entries => {
        if (targetLanguage === "en" || pausedForError || fatalError) return;
        for (const entry of entries) if (entry.isIntersecting) {
          for (const node of blocks.get(entry.target) || []) enqueue(node);
        }
      }, { rootMargin: "200px 0px" });
    }

    let scanTimer = null;
    function scheduleScan() {
      if (scanTimer) clearTimeout(scanTimer);
      scanTimer = setTimeout(() => { scanTimer = null; scanVisibleContent(); }, 70);
    }

    const mutationObserver = new MutationObserver(records => {
      let needsVisibleScan = false;
      for (const record of records) {
        if (record.type === "characterData") {
          const node = record.target;
          if (lastAppliedText.has(node) && node.nodeValue === lastAppliedText.get(node)) continue;
          sourceText.set(node, node.nodeValue || "");
          lastAppliedText.delete(node);
          translatedLanguage.delete(node);
          trackedNodes.add(node);
          register(node);
          needsVisibleScan = true;
          continue;
        }
        if (record.type === "attributes") {
          const node = record.target;
          if (node === control || node.closest?.(".hc-translation-control")) continue;
          register(node);
          needsVisibleScan = true;
          continue;
        }
        for (const node of record.addedNodes) {
          if (node === control || (node.nodeType === Node.ELEMENT_NODE && node.closest?.(".hc-translation-control"))) continue;
          register(node);
          needsVisibleScan = true;
        }
      }
      if (needsVisibleScan && targetLanguage !== "en") scheduleScan();
    });
    mutationObserver.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ["class", "hidden", "aria-hidden", "style"] });

    document.addEventListener("click", event => {
      if (event.target.closest?.(".hc-translation-control")) return;
      if (targetLanguage !== "en" && !fatalError) {
        if (pausedForError) pausedForError = false;
        setTimeout(scanVisibleContent, 100);
        setTimeout(scanVisibleContent, 380);
      }
    }, true);

    register(document.body);
    showStatus("");
    let saved = "en";
    try { saved = localStorage.getItem("hc-dashboard-language") || "en"; } catch {}
    select.value = languageNames[saved] ? saved : "en";
    select.addEventListener("change", () => changeLanguage(select.value));
    retry.addEventListener("click", () => { pausedForError = false; fatalError = false; changeLanguage(targetLanguage); });
    if (!window.HC_STATIC_TRANSLATIONS && currentScriptSrc) {
      const staticScript = document.createElement("script");
      staticScript.src = new URL("translations-static.js", currentScriptSrc).href;
      const startSaved = () => { if (select.value !== "en") changeLanguage(select.value); };
      staticScript.onload = startSaved;
      staticScript.onerror = startSaved;
      document.head.append(staticScript);
    } else if (select.value !== "en") {
      changeLanguage(select.value);
    }
  }

  const currentScriptSrc = document.currentScript?.src || "";
  if (document.body) init();
  else document.addEventListener("DOMContentLoaded", init);
})();
