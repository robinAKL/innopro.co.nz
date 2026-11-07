(() => {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const state = {
    boxes: [], mailbox: "", folder: "inbox", query: "", page: 1, unread: false,
    items: [], selectedId: "", message: null, request: 0, messageRequest: 0,
    composeMessageId: "", composeMode: "new", aiDrafted: false, sending: false,
    draftBusy: false, revealRemote: true, remoteImages: 0, listenersBound: false, boxesLoaded: false,
    plainText: false
  };

  // Plain-text view: the message text only, written with textContent (never parsed into this page's DOM).
  function plainTextOf(detail) {
    if (detail.body_type !== "html") return String(detail.body || "").trim();
    const doc = new DOMParser().parseFromString(detail.body || "", "text/html");
    doc.querySelectorAll("script,style,head,title,noscript,template,svg,math,iframe,object,embed,form,select,textarea,button")
      .forEach((node) => node.remove());
    doc.querySelectorAll("[style]").forEach((node) => {            // drop hidden preheaders / tracking blocks
      if (/display\s*:\s*none|visibility\s*:\s*hidden|max-height\s*:\s*0|font-size\s*:\s*0/i.test(node.getAttribute("style") || "")) node.remove();
    });
    doc.querySelectorAll("[hidden]").forEach((node) => node.remove());
    doc.querySelectorAll("br").forEach((node) => node.replaceWith("\n"));
    doc.querySelectorAll("p,div,tr,li,h1,h2,h3,h4,h5,h6,table,blockquote,section,article,header,footer")
      .forEach((node) => node.append("\n"));
    return (doc.body ? doc.body.textContent : "")
      .replace(/ |​|‌|‍|﻿/g, " ")
      .split("\n").map((line) => line.replace(/[ \t]+/g, " ").trim()).join("\n")
      .replace(/\n{3,}/g, "\n\n").trim();
  }

  function applyBodyView(detail) {
    const plain = state.plainText;
    $("mail-plain-body").textContent = plain ? (plainTextOf(detail) || "(This message has no text content.)") : "";
    $("mail-plain-body").hidden = !plain;
    $("mail-body-frame").hidden = plain;
    $("mail-plain-toggle").textContent = plain ? "Formatted" : "Plain text";
    $("mail-plain-toggle").setAttribute("aria-pressed", String(plain));
    if (plain) $("mail-remote-control").hidden = true;
  }
  const folders = { inbox: "Inbox", sent: "Sent", drafts: "Drafts", archive: "Archive", junk: "Junk" };
  const MAX_FILES = 10, MAX_FILE = 25 * 1024 * 1024, MAX_TOTAL = 30 * 1024 * 1024;

  async function api(path, options) {
    const response = await fetch(path, Object.assign({ credentials: "same-origin" }, options || {}));
    if (!response.ok) {
      let detail = response.status + "";
      try { detail = (await response.json()).detail || detail; } catch (_) { /* no JSON body */ }
      throw new Error(detail);
    }
    if (response.status === 204) return null;
    const type = response.headers.get("content-type") || "";
    return type.includes("json") ? response.json() : response;
  }

  function setStatus(message, error = false) {
    const el = $("mail-status");
    el.textContent = message || "";
    el.dataset.state = error ? "error" : "";
  }

  function timeLabel(value) {
    const date = new Date(value || "");
    return Number.isNaN(date.getTime()) ? "" : new Intl.DateTimeFormat("en-NZ", { dateStyle: "medium", timeStyle: "short" }).format(date);
  }

  function mailboxName(key) {
    return state.boxes.find((box) => box.key === key)?.address || key;
  }

  function messageUrl(key, id) {
    return "/api/mail/" + encodeURIComponent(key) + "/messages/" + encodeURIComponent(id);
  }

  function attachmentUrl(key, messageId, attachmentId) {
    return messageUrl(key, messageId) + "/attachments/" + encodeURIComponent(attachmentId);
  }

  function clearReader() {
    state.selectedId = "";
    state.message = null;
    state.revealRemote = true;                 // Outlook-like: remote images on by default (Robin, T-50)
    state.remoteImages = 0;
    state.plainText = false;
    $("mail-plain-body").textContent = "";
    $("mail-plain-body").hidden = true;
    $("mail-body-frame").hidden = false;
    $("mail-reader-empty").hidden = false;
    $("mail-message").hidden = true;
    $("mail-remote-control").hidden = true;
    $("mail-attachments").hidden = true;
    $("mail-body-frame").replaceChildren();
  }

  function clearCompose() {
    const form = $("mail-compose-form");
    form.reset();
    state.composeMessageId = "";
    state.composeMode = "new";
    state.aiDrafted = false;
    state.sending = false;
    state.draftBusy = false;
    $("mail-compose-error").textContent = "";
    $("mail-send").disabled = false;
    $("mail-ai-draft").disabled = false;
  }

  function renderMailboxes() {
    const select = $("mail-mailbox");
    select.replaceChildren();
    state.boxes.filter((box) => box.key === "me" || box.key === "hello").forEach((box) => {
      const option = document.createElement("option");
      option.value = box.key;
      option.textContent = box.shared ? "Shared · " + box.address : "My mailbox · " + (box.address || "signed-in account");
      select.append(option);
    });
    if (!state.boxes.some((box) => box.key === state.mailbox)) state.mailbox = state.boxes.find((box) => box.key === "me")?.key || state.boxes[0]?.key || "";
    select.value = state.mailbox;
  }

  function renderMessages() {
    const list = $("mail-list");
    list.replaceChildren();
    $("mail-list-label").textContent = folders[state.folder] || "Messages";
    const total = state.query ? state.items.length : state.total;
    $("mail-list-count").textContent = total == null ? "" : total + (total === 1 ? " message" : " messages");
    if (!state.items.length) {
      const empty = document.createElement("p");
      empty.className = "mail-empty-list";
      empty.textContent = state.query || state.unread ? "No messages match these filters." : "This folder is empty.";
      list.append(empty);
    }
    state.items.forEach((item) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "mail-list-item" + (item.is_read ? "" : " is-unread") + (item.id === state.selectedId ? " is-selected" : "");
      button.dataset.mailId = item.id;
      const top = document.createElement("span"); top.className = "mail-item-top";
      const sender = document.createElement("strong"); sender.textContent = item.from?.name || item.from?.address || "Unknown sender";
      const time = document.createElement("time"); time.textContent = timeLabel(item.received);
      top.append(sender, time);
      const subject = document.createElement("span"); subject.className = "mail-item-subject"; subject.textContent = item.subject || "(no subject)";
      const preview = document.createElement("span"); preview.className = "mail-item-preview"; preview.textContent = item.preview || "";
      const flags = document.createElement("span"); flags.className = "mail-item-flags";
      if (item.has_attachments) flags.textContent = "Attachment";
      if (item.flagged) flags.textContent += (flags.textContent ? " · " : "") + "Flagged";
      button.append(top, subject, preview, flags);
      list.append(button);
    });
    const pageCount = state.query || !state.total ? 1 : Math.max(1, Math.ceil(state.total / 25));
    const pager = $("mail-pager");
    pager.hidden = pageCount <= 1 && state.page === 1;
    $("mail-page-label").textContent = "Page " + state.page + " of " + pageCount;
    $("mail-prev").disabled = state.page <= 1;
    $("mail-next").disabled = state.query || !state.hasMore || state.page >= pageCount;
  }

  async function loadMessages() {
    if (!state.mailbox) return;
    const request = ++state.request;
    const params = new URLSearchParams({ folder: state.folder, page: String(state.page), unread: String(state.unread) });
    if (state.query) params.set("q", state.query);
    $("mail-list").textContent = "Loading messages…";
    try {
      const result = await api("/api/mail/" + encodeURIComponent(state.mailbox) + "/messages?" + params.toString());
      if (request !== state.request) return;
      state.items = Array.isArray(result.items) ? result.items : [];
      if (state.query && state.unread) state.items = state.items.filter((item) => !item.is_read);
      state.total = state.query && state.unread ? state.items.length : result.total == null ? state.items.length : Number(result.total);
      state.hasMore = Boolean(result.has_more);
      if (state.selectedId && !state.items.some((item) => item.id === state.selectedId)) clearReader();
      renderMessages();
      setStatus("");
    } catch (error) {
      if (request !== state.request) return;
      state.items = [];
      renderMessages();
      setStatus(error.message.includes("401") || error.message.toLowerCase().includes("sign") ? "Sign in with your INNOPRO account to open mail." : "Could not load mail: " + error.message, true);
    }
  }

  async function loadMailboxes() {
    if (state.boxesLoaded) { await loadMessages(); return; }
    try {
      const boxes = await api("/api/mail/mailboxes");
      state.boxes = Array.isArray(boxes) ? boxes.filter((box) => box && (box.key === "me" || box.key === "hello")) : [];
      if (!state.boxes.length) throw new Error("No mailbox is available for this account.");
      state.boxesLoaded = true;
      renderMailboxes();
      await loadMessages();
    } catch (error) {
      setStatus(error.message.includes("401") || error.message.toLowerCase().includes("sign") ? "Sign in with your INNOPRO account to open mail." : "Could not connect to mail: " + error.message, true);
      { const box = $("mail-list"); const note = document.createElement("p"); note.className = "mail-empty-list"; note.textContent = "Mailbox unavailable."; box.replaceChildren(note); }
    }
  }

  function normalizeContentId(value) { return String(value || "").trim().replace(/^<|>$/g, "").replace(/^cid:/i, "").toLowerCase(); }

  // Formatted view (T-46): the message is parsed inertly and REBUILT node by node from an allow-list.
  // Nothing from the email is ever assigned as HTML; only allow-listed tags and attributes survive.
  const KEEP_TAGS = new Set(["P", "BR", "DIV", "SPAN", "TABLE", "THEAD", "TBODY", "TFOOT", "TR", "TD", "TH", "CAPTION",
    "B", "STRONG", "I", "EM", "U", "S", "SMALL", "SUB", "SUP", "UL", "OL", "LI", "H1", "H2", "H3", "H4", "H5", "H6",
    "BLOCKQUOTE", "HR", "PRE", "CODE", "CENTER", "A", "IMG", "FONT"]);
  const DROP_TAGS = new Set(["SCRIPT", "STYLE", "HEAD", "TITLE", "IFRAME", "FRAME", "FRAMESET", "OBJECT", "EMBED", "APPLET",
    "FORM", "INPUT", "BUTTON", "SELECT", "TEXTAREA", "SVG", "MATH", "TEMPLATE", "NOSCRIPT", "CANVAS", "VIDEO", "AUDIO",
    "SOURCE", "TRACK", "LINK", "META", "BASE", "PORTAL", "DIALOG"]);
  const MAX_NODES = 20000, MAX_DEPTH = 120;

  function numericAttr(value, max) {
    const v = String(value || "").trim();
    return /^\d{1,4}%?$/.test(v) && parseInt(v, 10) <= max ? v : null;
  }

  function hiddenByStyle(el) {
    return /display\s*:\s*none|visibility\s*:\s*hidden|max-height\s*:\s*0(?!\.)|font-size\s*:\s*0(?!\.)|mso-hide\s*:\s*all/i
      .test(el.getAttribute("style") || "");
  }

  // T-47: the email's own look, through a CSS-property allow-list. The browser parses the style attribute on a
  // detached element (no layout, no fetches); only allow-listed properties with safe values are copied, one by one.
  const STYLE_PROPS = ["color", "background-color", "font-family", "font-size", "font-weight", "font-style", "font-variant",
    "line-height", "letter-spacing", "word-spacing", "text-align", "text-decoration-line", "text-decoration-color",
    "text-decoration-style", "text-transform", "text-indent", "vertical-align", "white-space", "word-break", "overflow-wrap",
    "padding-top", "padding-right", "padding-bottom", "padding-left", "margin-top", "margin-right", "margin-bottom", "margin-left",
    "border-top-width", "border-right-width", "border-bottom-width", "border-left-width",
    "border-top-style", "border-right-style", "border-bottom-style", "border-left-style",
    "border-top-color", "border-right-color", "border-bottom-color", "border-left-color",
    "border-top-left-radius", "border-top-right-radius", "border-bottom-left-radius", "border-bottom-right-radius",
    "border-collapse", "border-spacing", "table-layout", "list-style-type", "list-style-position",
    "width", "max-width", "min-width", "height", "min-height", "max-height", "display"];
  const DISPLAY_OK = new Set(["block", "inline", "inline-block", "table", "inline-table", "table-row", "table-cell",
    "table-row-group", "table-header-group", "table-footer-group", "table-caption", "list-item", "none"]);
  const BAD_CSS = /url\s*\(|expression|var\s*\(|attr\s*\(|image-set|image\s*\(|element\s*\(|-moz-binding|behaviou?r|javascript|vbscript|@import|env\s*\(|\\/i;
  const SIZE_RE = /^(-?\d+(?:\.\d+)?)(px|%|em|rem|pt|vw)?$|^(auto|none|fit-content|max-content|min-content|normal)$/;
  const COLOR_RE = /^(#[0-9a-f]{3,8}|[a-z]{3,20}|rgba?\([\d\s.,%]+\)|hsla?\([\d\s.,%deg]+\))$/i;
  const SIZED_PROP = /(^|-)(width|height|spacing|indent|radius)$|^(padding|margin|line-height|font-size|letter-spacing|word-spacing)/;
  const styleProbe = document.createElement("div");                  // never attached to the document

  function sizeOk(prop, part) {
    const m = SIZE_RE.exec(part.trim());
    if (!m) return false;
    if (m[3]) return true;                                            // auto / none / *-content / normal
    const n = parseFloat(m[1]), unit = m[2] || "px";
    if (n < 0) return false;                                          // no negative sizes / pull-overs
    if (unit === "%" || unit === "vw") return n <= 100;
    const px = unit === "px" ? n : unit === "pt" ? n * 1.34 : n * 16;
    if (/^(font-size|line-height)$/.test(prop)) return px <= 96;
    if (/^(padding|margin|border|letter|word|text-indent)/.test(prop)) return px <= 200;
    return px <= 2400;
  }

  function applySafeStyle(source, target, extra) {
    const raw = source.getAttribute("style") || "";
    styleProbe.removeAttribute("style");
    if (raw && raw.length <= 6000) styleProbe.setAttribute("style", raw);
    for (const [prop, value] of Object.entries(extra || {})) if (value) styleProbe.style.setProperty(prop, value);
    for (const prop of STYLE_PROPS) {
      const value = styleProbe.style.getPropertyValue(prop).trim();
      if (!value || value.length > 300 || BAD_CSS.test(value)) continue;
      if (prop === "display" && !DISPLAY_OK.has(value)) continue;
      const keyword = /-width$/.test(prop) && /^(thin|medium|thick)$/.test(value);
      if (SIZED_PROP.test(prop) && !/-style$/.test(prop) && !keyword && !value.split(/\s+/).every((part) => sizeOk(prop, part))) continue;
      if (/color$/.test(prop) && !COLOR_RE.test(value) && !/^(transparent|currentcolor)$/i.test(value)) continue;
      if (prop === "font-family" && !/^[\w\s,'"().-]{1,200}$/.test(value)) continue;
      target.style.setProperty(prop, value);
    }
    styleProbe.removeAttribute("style");
  }

  function legacyStyle(node, tag) {
    const out = {};
    const color = (v) => (v && COLOR_RE.test(v.trim()) ? v.trim() : "");
    const bg = color(node.getAttribute("bgcolor")); if (bg) out["background-color"] = bg;
    if (tag === "FONT") {
      const c = color(node.getAttribute("color")); if (c) out.color = c;
      const face = (node.getAttribute("face") || "").trim(); if (/^[\w\s,'"-]{1,120}$/.test(face)) out["font-family"] = face;
      const size = { 1: "10px", 2: "13px", 3: "16px", 4: "18px", 5: "24px", 6: "32px", 7: "48px" }[(node.getAttribute("size") || "").trim()];
      if (size) out["font-size"] = size;
    }
    const valign = (node.getAttribute("valign") || "").toLowerCase();
    if (["top", "middle", "bottom", "baseline"].includes(valign)) out["vertical-align"] = valign;
    const h = numericAttr(node.getAttribute("height"), 2000);
    if (h && /^(TD|TH|TR|TABLE)$/.test(tag)) out.height = h.endsWith("%") ? h : h + "px";
    return out;
  }

  function buildSafeBody(detail, allowRemote) {
    const fragment = document.createDocumentFragment();
    let remoteCount = 0, budget = MAX_NODES;
    if (detail.body_type !== "html") {
      const pre = document.createElement("pre");
      pre.style.whiteSpace = "pre-wrap"; pre.style.margin = "0"; pre.style.font = "inherit";
      pre.textContent = String(detail.body || "");
      fragment.append(pre);
      return { fragment, remoteCount };
    }
    const doc = new DOMParser().parseFromString(detail.body || "", "text/html");     // inert: no scripts, no loads
    const attachmentFor = (value) => {
      const cid = /^cid:/i.test(value) ? normalizeContentId(value) : "";
      return cid && (detail.attachments || []).find((item) => normalizeContentId(item.content_id) === cid);
    };
    const copy = (source, target, depth) => {
      for (const node of source.childNodes) {
        if (--budget <= 0) return;
        if (node.nodeType === Node.TEXT_NODE) { target.append(document.createTextNode(node.nodeValue)); continue; }
        if (node.nodeType !== Node.ELEMENT_NODE) continue;                           // comments, PIs: dropped
        const tag = node.tagName.toUpperCase();
        if (DROP_TAGS.has(tag) || hiddenByStyle(node) || node.hasAttribute("hidden")) continue;
        if (depth > MAX_DEPTH || !KEEP_TAGS.has(tag)) { copy(node, target, depth + 1); continue; }   // unwrap
        if (tag === "IMG") {
          const src = node.getAttribute("src") || "", alt = (node.getAttribute("alt") || "").slice(0, 200);
          const attachment = attachmentFor(src);
          if (attachment || (allowRemote && /^https:\/\//i.test(src))) {
            const img = document.createElement("img");
            img.src = attachment ? attachmentUrl(state.mailbox, detail.id, attachment.id) : src;
            img.alt = alt; img.referrerPolicy = "no-referrer"; img.loading = "lazy"; img.decoding = "async";
            const w = numericAttr(node.getAttribute("width"), 2000), h = numericAttr(node.getAttribute("height"), 2000);
            if (w && !w.endsWith("%")) img.width = parseInt(w, 10);
            if (h && !h.endsWith("%")) img.height = parseInt(h, 10);
            applySafeStyle(node, img);
            img.style.maxWidth = "100%"; img.style.height = "auto";
            target.append(img);
          } else {
            if (/^https?:\/\//i.test(src)) remoteCount += 1;
            if (alt) { const label = document.createElement("span"); label.textContent = "[" + alt + "]"; target.append(label); }
          }
          continue;
        }
        const el = document.createElement(tag === "FONT" ? "span" : tag.toLowerCase());
        applySafeStyle(node, el, legacyStyle(node, tag));
        if (tag === "TABLE") {
          for (const name of ["cellpadding", "cellspacing", "border"]) {
            const v = numericAttr(node.getAttribute(name), 40); if (v && !v.endsWith("%")) el.setAttribute(name, v);
          }
        }
        if (tag === "A") {
          const href = (node.getAttribute("href") || "").trim();
          const attachment = attachmentFor(href);
          if (attachment) el.href = attachmentUrl(state.mailbox, detail.id, attachment.id);
          else if (/^(https?:|mailto:|tel:)/i.test(href)) el.href = href;
          if (el.hasAttribute("href")) { el.target = "_blank"; el.rel = "noopener noreferrer"; }
        }
        if (tag === "TD" || tag === "TH") {
          for (const name of ["colspan", "rowspan"]) { const v = numericAttr(node.getAttribute(name), 50); if (v && !v.endsWith("%")) el.setAttribute(name, v); }
        }
        if (tag === "TABLE" || tag === "TD" || tag === "TH") {
          // Fluid layout guard (applied after the email's styles): fixed pixel widths would force sideways
          // scrolling in a narrow reader, so a table becomes "100% wide, at most N px" and cells drop fixed widths.
          const w = numericAttr(node.getAttribute("width"), 1200);
          const cssPx = /^(\d+(?:\.\d+)?)px$/.exec(el.style.width || "");
          const px = cssPx ? parseFloat(cssPx[1]) : (w && !w.endsWith("%") ? parseInt(w, 10) : null);
          if (tag === "TABLE" && px) { el.style.width = "100%"; el.style.maxWidth = Math.min(px, 1200) + "px"; }
          else if (px) { el.style.removeProperty("width"); el.style.removeProperty("min-width"); }
          else if (w) el.setAttribute("width", w);
          if (tag !== "TABLE" || !px) el.style.maxWidth = "100%";
          el.style.removeProperty("min-width");
          if (tag === "TABLE" && !el.style.borderCollapse) el.style.borderCollapse = "collapse";
        }
        if (["P", "DIV", "TD", "TH", "TABLE", "H1", "H2", "H3", "H4", "H5", "H6", "CENTER"].includes(tag)) {
          const align = (node.getAttribute("align") || "").toLowerCase(); if (["left", "center", "right"].includes(align)) el.setAttribute("align", align);
        }
        copy(node, el, depth + 1);
        target.append(el);
      }
    };
    const wrapper = document.createElement("div");
    if (doc.body) applySafeStyle(doc.body, wrapper, legacyStyle(doc.body, "BODY"));
    copy(doc.body || doc.documentElement, wrapper, 0);
    fragment.append(wrapper);
    return { fragment, remoteCount };
  }

  function renderMessage() {
    const detail = state.message;
    if (!detail) return clearReader();
    $("mail-reader-empty").hidden = true;
    $("mail-message").hidden = false;
    $("mail-from").textContent = (detail.from?.name ? detail.from.name + " · " : "") + (detail.from?.address || "Unknown sender") + (detail.received ? " · " + timeLabel(detail.received) : "");
    $("mail-subject").textContent = detail.subject || "(no subject)";
    $("mail-to").textContent = "To: " + (detail.to || []).map((person) => person.name ? person.name + " <" + person.address + ">" : person.address).join(", ");
    const cc = (detail.cc || []).map((person) => person.name ? person.name + " <" + person.address + ">" : person.address).join(", ");
    $("mail-cc").textContent = cc ? "Cc: " + cc : "";
    $("mail-cc").hidden = !cc;
    const safe = buildSafeBody(detail, state.revealRemote);
    state.remoteImages = safe.remoteCount;
    $("mail-body-frame").replaceChildren(safe.fragment);
    $("mail-body-frame").scrollTop = 0;
    $("mail-remote-control").hidden = state.revealRemote || safe.remoteCount === 0;
    $("mail-remote-count").textContent = state.revealRemote ? "Remote images are shown." : safe.remoteCount + " remote image" + (safe.remoteCount === 1 ? " is" : "s are") + " hidden to protect your privacy.";
    $("mail-show-remote").hidden = state.revealRemote || safe.remoteCount === 0;
    applyBodyView(detail);
    const attachments = detail.attachments || [];
    const section = $("mail-attachments"), list = $("mail-attachment-list");
    list.replaceChildren();
    section.hidden = attachments.length === 0;
    attachments.forEach((item) => {
      const li = document.createElement("li"), link = document.createElement("a");
      link.href = attachmentUrl(state.mailbox, detail.id, item.id);
      link.textContent = (item.name || "Download attachment") + (item.size ? " · " + Math.ceil(item.size / 1024) + " KB" : "");
      link.target = "_blank"; link.rel = "noopener noreferrer";
      li.append(link); list.append(li);
    });
  }

  async function openMessage(id) {
    const request = ++state.messageRequest;
    state.selectedId = id;
    state.message = null;
    state.revealRemote = true;                 // Outlook-like: remote images on by default (Robin, T-50)
    state.plainText = false;
    renderMessages();
    $("mail-reader-empty").hidden = false;
    $("mail-reader-empty").textContent = "Loading message…";
    $("mail-message").hidden = true;
    try {
      state.message = await api(messageUrl(state.mailbox, id));
      if (request !== state.messageRequest) return;
      state.message.is_read = true;
      state.items = state.items.map((item) => item.id === id ? Object.assign({}, item, { is_read: true }) : item);
      renderMessages(); renderMessage(); setStatus("");
    } catch (error) {
      if (request !== state.messageRequest) return;
      clearReader();
      $("mail-reader-empty").textContent = "Could not open message: " + error.message;
      setStatus("Could not open message.", true);
    }
  }

  function startCompose(mode = "new") {
    clearCompose();
    state.composeMode = mode;
    state.composeMessageId = mode === "new" ? "" : (state.message?.id || "");
    $("mail-compose-mode").value = mode;
    $("mail-compose-title").textContent = mode === "new" ? "New message" : ({ reply: "Reply", replyAll: "Reply all", forward: "Forward" }[mode] || "New message");
    $("mail-compose-context").textContent = "Sending from " + mailboxName(state.mailbox) + ". Review every recipient and message before sending.";
    $("mail-subject-input").parentElement.hidden = mode !== "new";
    if (state.message && mode === "reply") $("mail-to-input").value = state.message.from?.address || "";
    if (state.message && mode === "forward") $("mail-subject-input").value = "Fwd: " + (state.message.subject || "");
    $("mail-ai-draft").hidden = mode === "new";
    $("mail-compose-dialog").showModal();
    $("mail-to-input").focus();
  }

  async function draftWithAi() {
    const mode = $("mail-compose-mode").value;
    if (!state.message || mode === "new" || state.draftBusy) return;
    state.draftBusy = true;
    $("mail-ai-draft").disabled = true;
    $("mail-compose-error").textContent = "Drafting a reply…";
    try {
      const result = await api(messageUrl(state.mailbox, state.composeMessageId) + "/draft", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ instruction: $("mail-ai-instruction").value, mode })
      });
      $("mail-compose-body").value = result.draft || "";
      state.aiDrafted = true;
      $("mail-compose-error").textContent = "AI draft ready. Review and edit it before sending.";
      $("mail-compose-body").focus();
    } catch (error) {
      $("mail-compose-error").textContent = "Could not draft a reply: " + error.message;
    } finally {
      state.draftBusy = false;
      $("mail-ai-draft").disabled = false;
    }
  }

  async function sendMessage(event) {
    event.preventDefault();
    if (state.sending) return;
    const mode = $("mail-compose-mode").value;
    const files = [...$("mail-compose-files").files];
    const body = $("mail-compose-body").value;
    const total = files.reduce((sum, file) => sum + file.size, 0);
    if (files.length > MAX_FILES) return $("mail-compose-error").textContent = "Choose no more than 10 files.";
    if (files.some((file) => file.size > MAX_FILE)) return $("mail-compose-error").textContent = "Each file must be 25 MB or smaller.";
    if (total > MAX_TOTAL) return $("mail-compose-error").textContent = "Attachments must total 30 MB or less.";
    if (!body.trim() && !files.length) return $("mail-compose-error").textContent = "Write a message or attach a file before sending.";
    if ((mode === "new" || mode === "forward") && !$("mail-to-input").value.trim()) return $("mail-compose-error").textContent = "Add at least one recipient.";
    if (mode === "new" && !$("mail-subject-input").value.trim()) return $("mail-compose-error").textContent = "Add a subject.";
    const data = new FormData();
    data.append("mode", mode); data.append("body", body);
    if (state.composeMessageId && mode !== "new") data.append("message_id", state.composeMessageId);
    data.append("to", $("mail-to-input").value); data.append("cc", $("mail-cc-input").value);
    data.append("subject", $("mail-subject-input").value); data.append("ai_drafted", String(state.aiDrafted));
    files.forEach((file) => data.append("files", file, file.name));
    state.sending = true;
    $("mail-send").disabled = true;
    $("mail-send").textContent = "Sending…";
    $("mail-compose-error").textContent = "";
    try {
      await api("/api/mail/" + encodeURIComponent(state.mailbox) + "/send", { method: "POST", body: data });
      $("mail-compose-dialog").close(); clearCompose();
      setStatus("Message sent from " + mailboxName(state.mailbox) + ".");
      state.page = 1; await loadMessages();
    } catch (error) {
      $("mail-compose-error").textContent = "Message was not confirmed as sent: " + error.message + ". Check Sent before trying again.";
    } finally {
      state.sending = false;
      $("mail-send").disabled = false;
      $("mail-send").textContent = "Send";
    }
  }

  function changeMailbox() {
    state.mailbox = $("mail-mailbox").value;
    state.folder = "inbox"; state.page = 1; state.query = ""; state.unread = false;
    $("mail-folder").value = "inbox"; $("mail-search").value = ""; $("mail-unread").checked = false;
    state.items = []; state.total = null; state.hasMore = false;
    ++state.request; ++state.messageRequest;
    clearReader(); clearCompose();
    if ($("mail-compose-dialog").open) $("mail-compose-dialog").close();
    renderMessages(); loadMessages();
  }

  function init() {
    if (state.listenersBound) return;
    $("mail-list").addEventListener("click", (event) => {
      const button = event.target.closest("[data-mail-id]");
      if (button) openMessage(button.dataset.mailId);
    });
    $("mail-mailbox").addEventListener("change", changeMailbox);
    $("mail-folder").addEventListener("change", () => { state.folder = $("mail-folder").value; state.page = 1; state.query = ""; $("mail-search").value = ""; loadMessages(); });
    $("mail-search-form").addEventListener("submit", (event) => { event.preventDefault(); state.query = $("mail-search").value.trim(); state.page = 1; loadMessages(); });
    $("mail-unread").addEventListener("change", () => { state.unread = $("mail-unread").checked; state.page = 1; loadMessages(); });
    $("mail-refresh").addEventListener("click", loadMessages);
    $("mail-prev").addEventListener("click", () => { if (state.page > 1) { state.page -= 1; loadMessages(); } });
    $("mail-next").addEventListener("click", () => { if (state.hasMore && !state.query) { state.page += 1; loadMessages(); } });
    $("mail-compose-new").addEventListener("click", () => startCompose("new"));
    $("mail-reply").addEventListener("click", () => startCompose("reply"));
    $("mail-reply-all").addEventListener("click", () => startCompose("replyAll"));
    $("mail-forward").addEventListener("click", () => startCompose("forward"));
    $("mail-compose-mode").addEventListener("change", () => {
      state.composeMode = $("mail-compose-mode").value;
      state.composeMessageId = state.composeMode === "new" ? "" : (state.message?.id || "");
      $("mail-compose-title").textContent = ({ new: "New message", reply: "Reply", replyAll: "Reply all", forward: "Forward" }[state.composeMode] || "New message");
      $("mail-subject-input").parentElement.hidden = state.composeMode !== "new";
      $("mail-ai-draft").hidden = state.composeMode === "new" || !state.composeMessageId;
    });
    $("mail-ai-draft").addEventListener("click", draftWithAi);
    $("mail-compose-form").addEventListener("submit", sendMessage);
    $("mail-compose-close").addEventListener("click", () => { $("mail-compose-dialog").close(); clearCompose(); });
    $("mail-compose-cancel").addEventListener("click", () => { $("mail-compose-dialog").close(); clearCompose(); });
    $("mail-show-remote").addEventListener("click", () => { state.revealRemote = true; renderMessage(); });
    $("mail-plain-toggle").addEventListener("click", () => { if (!state.message) return; state.plainText = !state.plainText; renderMessage(); });
    $("mail-compose-dialog").addEventListener("close", () => { if (!state.sending) clearCompose(); });
    state.listenersBound = true;
  }

  function activateIfNeeded() {
    if (window.location.hash !== "#/mail") return;
    init();
    if (!state.boxesLoaded) loadMailboxes();
    else loadMessages();
  }

  window.addEventListener("hashchange", activateIfNeeded);
  activateIfNeeded();
})();
