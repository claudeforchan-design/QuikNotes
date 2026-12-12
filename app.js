/* Quick Notes v1 — app.js
 * Vanilla JS, no build step. Notes are saved in localStorage on this device.
 *
 * Note shape:
 *   { id, created, modified, title, preview,
 *     blocks: [ { type: 'title'|'header'|'body',
 *                 list: 'none'|'bullet'|'check',
 *                 checked: bool, indent: 0-4,
 *                 runs: [ { t: 'text', b: bool, u: bool } ] } ] }
 *
 * The editor is ONE contenteditable <div id="ed">. Each direct child is a
 * block <div class="blk"> whose line settings live in data- attributes and
 * whose text is plain text nodes wrapped in <b>/<u>. We let the browser handle
 * ordinary typing (so iOS autocorrect/dictation work) and take over Enter,
 * Backspace-at-line-start, Tab, paste and all formatting ourselves.
 * No document.execCommand anywhere.
 */
(() => {
  'use strict';

  const STORE_KEY = 'quicknotes.v1';
  const MAX_INDENT = 4;
  const INDENT_PX = 24;
  const SAVE_DELAY_MS = 400;
  const TYPES = ['title', 'header', 'body'];
  const LISTS = ['none', 'bullet', 'check'];

  const $ = (s) => document.querySelector(s);
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const isIOS = /iP(hone|ad|od)/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

  /* =====================================================================
   * Data helpers
   * ===================================================================== */
  function mkBlock(type, extra) {
    return Object.assign({ type, list: 'none', checked: false, indent: 0, runs: [] }, extra || {});
  }
  const plain = (t) => [{ t, b: false, u: false }];
  const blockText = (b) => b.runs.map((r) => r.t).join('');
  const noteText = (n) => n.blocks.map(blockText).join('\n');
  const hasText = (n) => n.blocks.some((b) => blockText(b).trim() !== '');

  function noteMeta(n) {
    let ti = n.blocks.findIndex((b) => b.type === 'title' && blockText(b).trim());
    if (ti < 0) ti = n.blocks.findIndex((b) => blockText(b).trim());
    const title = ti >= 0 ? blockText(n.blocks[ti]).trim() : '';
    // Preview = first Body text; if there is none, the first other line with text.
    let preview = '';
    let fallback = '';
    for (let i = 0; i < n.blocks.length; i++) {
      if (i === ti || n.blocks[i].type === 'title') continue;
      const t = blockText(n.blocks[i]).trim();
      if (!t) continue;
      if (n.blocks[i].type === 'body') { preview = t; break; }
      if (!fallback) fallback = t;
    }
    preview = preview || fallback;
    return { title: title.slice(0, 120), preview: preview.slice(0, 160) };
  }

  function cleanNote(raw) {
    if (!raw || typeof raw !== 'object' || !Array.isArray(raw.blocks)) return null;
    const blocks = raw.blocks.filter((b) => b && typeof b === 'object').map((b) => ({
      type: TYPES.includes(b.type) ? b.type : 'body',
      list: LISTS.includes(b.list) ? b.list : 'none',
      checked: !!b.checked,
      indent: clamp(parseInt(b.indent, 10) || 0, 0, MAX_INDENT),
      runs: Array.isArray(b.runs)
        ? b.runs.filter((r) => r && typeof r.t === 'string' && r.t)
            .map((r) => ({ t: r.t.replace(/[\r\n]+/g, ' '), b: !!r.b, u: !!r.u }))
        : [],
    }));
    if (!blocks.length) blocks.push(mkBlock('title'));
    const now = Date.now();
    const n = {
      id: typeof raw.id === 'string' && raw.id ? raw.id : uid(),
      created: Number(raw.created) || now,
      modified: Number(raw.modified) || now,
      blocks,
    };
    return Object.assign(n, noteMeta(n));
  }

  /* =====================================================================
   * Storage (localStorage — synchronous, so a save is finished the instant
   * it returns, and the editor can open + focus inside the same tap).
   * ===================================================================== */
  function loadNotes() {
    let raw = null;
    try {
      raw = localStorage.getItem(STORE_KEY);
      if (!raw) return [];
      const d = JSON.parse(raw);
      const arr = Array.isArray(d) ? d : d && d.notes;
      return Array.isArray(arr) ? arr.map(cleanNote).filter(Boolean) : [];
    } catch (e) {
      console.error(e);
      // Keep a copy of whatever was there rather than overwriting it.
      try { if (raw) localStorage.setItem(STORE_KEY + '.unreadable-' + Date.now(), raw); } catch (_) {}
      return [];
    }
  }

  function persist() {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify({ version: 1, notes }));
      return true;
    } catch (e) {
      console.error(e);
      alert('Could not save. Storage may be full — export your notes from the All Notes screen.');
      return false;
    }
  }

  let notes = loadNotes();
  {
    const before = notes.length;
    notes = notes.filter(hasText); // never keep empty notes around
    if (notes.length !== before) persist();
  }
  const sortedNotes = () => notes.slice().sort((a, b) => b.modified - a.modified);

  if (navigator.storage && navigator.storage.persist) {
    navigator.storage.persist().catch(() => {});
  }

  /* =====================================================================
   * Time formatting
   * ===================================================================== */
  function ago(ts) {
    const s = (Date.now() - ts) / 1000;
    if (s < 60) return 'edited just now';
    const m = Math.floor(s / 60);
    if (m < 60) return `edited ${m}m ago`;
    const h = Math.floor(m / 60);
    if (h < 24) return `edited ${h}h ago`;
    const d = Math.floor(h / 24);
    if (d === 1) return 'edited yesterday';
    if (d < 7) return `edited ${d}d ago`;
    return 'edited ' + new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  }

  function listDate(ts) {
    const d = new Date(ts);
    const now = new Date();
    if (d.toDateString() === now.toDateString()) {
      return d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
    }
    const y = new Date(now);
    y.setDate(now.getDate() - 1);
    if (d.toDateString() === y.toDateString()) return 'Yesterday';
    if (now - d < 6 * 864e5) return d.toLocaleDateString(undefined, { weekday: 'long' });
    return d.toLocaleDateString(undefined, { month: 'numeric', day: 'numeric', year: '2-digit' });
  }

  /* =====================================================================
   * Screens
   * ===================================================================== */
  const screens = { quick: $('#quick'), chooser: $('#chooser'), editor: $('#editor'), index: $('#index') };
  let screen = 'quick';
  let chooserReturn = 'quick';

  function show(name) {
    for (const k in screens) screens[k].classList.toggle('active', k === name);
    screen = name;
  }

  /* ---------- Screen 1: Quick home ---------- */
  function renderQuick() {
    const box = $('#quickList');
    box.textContent = '';
    const recent = sortedNotes().slice(0, 3);
    if (!recent.length) {
      const p = document.createElement('p');
      p.className = 'empty-line';
      p.textContent = 'No notes yet.';
      box.append(p);
    }
    for (const n of recent) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'big-btn';
      const t = document.createElement('span');
      t.className = 'ttl';
      t.textContent = n.title || 'Untitled';
      const s = document.createElement('span');
      s.className = 'sub';
      s.textContent = ago(n.modified);
      b.append(t, s);
      b.addEventListener('click', () => openNote(n.id));
      box.append(b);
    }
    const nb = document.createElement('button');
    nb.type = 'button';
    nb.className = 'big-btn new-btn';
    nb.innerHTML = '<span class="ttl">+ New</span>';
    nb.addEventListener('click', () => openChooser('quick'));
    box.append(nb);
  }

  function openQuick() { renderQuick(); show('quick'); }

  /* ---------- Screen 2: Template chooser ---------- */
  const TEMPLATES = {
    list: () => [mkBlock('title'), mkBlock('body', { list: 'check' })],
    idea: () => [
      mkBlock('title'),
      mkBlock('header', { runs: plain('What is...') }), mkBlock('body'),
      mkBlock('header', { runs: plain('Remember I need to...') }), mkBlock('body'),
      mkBlock('header', { runs: plain('How does this work...') }), mkBlock('body'),
    ],
    blank: () => [mkBlock('title'), mkBlock('header'), mkBlock('body')],
  };

  function openChooser(from) { chooserReturn = from; show('chooser'); }
  $('#chooserBack').addEventListener('click', () => (chooserReturn === 'index' ? openIndex() : openQuick()));
  $('#chooser').addEventListener('click', (e) => {
    const b = e.target.closest('[data-tpl]');
    if (b) createNote(b.dataset.tpl);
  });

  /* =====================================================================
   * Screen 3: Editor
   * ===================================================================== */
  const ed = $('#ed');
  const edScroll = $('#edScroll');
  const toolbar = $('#toolbar');
  const saveStateEl = $('#saveState');

  let current = null;        // the note being edited
  let curPersisted = false;  // is it in `notes` yet?
  let curIsNew = false;
  let curTemplateSig = '';
  let dirty = false;
  let saveTimer = 0;
  let lastSel = null;        // last known selection inside the editor
  let pending = null;        // {blk, off, b?, u?} — bold/underline for next typed text
  let curBlockEl = null;

  const sig = (n) => n.blocks.map((b) => blockText(b) + (b.checked ? '✓' : '')).join('\n');

  function createNote(tpl) {
    const now = Date.now();
    const n = { id: uid(), created: now, modified: now, title: '', preview: '', blocks: TEMPLATES[tpl]() };
    openEditor(n, true);
  }

  function openNote(id) {
    const n = notes.find((x) => x.id === id);
    if (n) openEditor(n, false);
  }

  // Runs synchronously inside the tap handler so iOS will raise the keyboard.
  function openEditor(n, isNew) {
    current = n;
    curIsNew = isNew;
    curPersisted = !isNew;
    curTemplateSig = isNew ? sig(n) : '';
    dirty = false;
    pending = null;
    lastSel = null;
    curBlockEl = null;
    ed.textContent = '';
    for (const b of n.blocks) ed.append(newBlockEl(b));
    setSaveState('');
    show('editor');
    edScroll.scrollTop = 0;
    ed.focus({ preventScroll: true });
    if (isNew) {
      setCaret(ed.firstElementChild, 0);
    } else {
      const last = ed.lastElementChild;
      setCaret(last, blockLen(last));
      last.scrollIntoView({ block: 'nearest' });
    }
    refreshToolbar();
  }

  function leaveEditor(to) {
    flushSave();
    if (current) {
      const n = current;
      const untouched = curIsNew && sig(n) === curTemplateSig;
      if (curPersisted && (!hasText(n) || untouched)) {
        notes = notes.filter((x) => x.id !== n.id);
        persist();
      }
    }
    current = null;
    ed.blur();
    ed.textContent = '';
    if (to === 'index') openIndex(); else openQuick();
  }

  $('#edBack').addEventListener('click', () => leaveEditor('index'));

  $('#edTrash').addEventListener('click', () => {
    if (!current) return;
    if (!confirm('Delete this note? This can’t be undone.')) return;
    clearTimeout(saveTimer);
    dirty = false;
    if (curPersisted) {
      notes = notes.filter((x) => x.id !== current.id);
      persist();
    }
    current = null;
    ed.blur();
    ed.textContent = '';
    openIndex();
  });

  /* ---------- Saving ---------- */
  let saveStateTimer = 0;
  function setSaveState(text) {
    clearTimeout(saveStateTimer);
    saveStateEl.textContent = text;
    saveStateEl.classList.toggle('show', !!text);
    if (text === 'Saved') {
      saveStateTimer = setTimeout(() => saveStateEl.classList.remove('show'), 1800);
    }
  }

  function markDirty() {
    if (!current) return;
    dirty = true;
    setSaveState('Saving…');
    clearTimeout(saveTimer);
    saveTimer = setTimeout(flushSave, SAVE_DELAY_MS);
  }

  function flushSave() {
    clearTimeout(saveTimer);
    if (!current || !dirty) return;
    dirty = false;
    current.blocks = serialize();
    current.modified = Date.now();
    Object.assign(current, noteMeta(current));
    if (!curPersisted) { notes.push(current); curPersisted = true; }
    if (persist()) setSaveState('Saved');
  }

  // Save immediately if the app is backgrounded or closed.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushSave();
    else if (screen === 'quick') renderQuick(); // refresh "edited 2h ago"
  });
  window.addEventListener('pagehide', flushSave);

  /* ---------- Block DOM <-> data ---------- */
  function applyAttrs(el) {
    const t = TYPES.includes(el.dataset.type) ? el.dataset.type : 'body';
    const l = LISTS.includes(el.dataset.list) ? el.dataset.list : 'none';
    const ind = clamp(parseInt(el.dataset.indent, 10) || 0, 0, MAX_INDENT);
    el.dataset.type = t;
    el.dataset.list = l;
    el.dataset.indent = String(ind);
    if (l !== 'check') el.dataset.checked = '0';
    el.classList.add('blk');
    for (const x of TYPES) el.classList.toggle('t-' + x, t === x);
    for (const x of LISTS) el.classList.toggle('l-' + x, l === x);
    el.classList.toggle('checked', l === 'check' && el.dataset.checked === '1');
    el.style.setProperty('--ind', ind);
    el.dataset.ph = l !== 'none' ? 'List item' : t === 'title' ? 'Title' : t === 'header' ? 'Heading' : 'Type here';
  }

  function newBlockEl(b) {
    b = b || {};
    const el = document.createElement('div');
    el.dataset.type = b.type || 'body';
    el.dataset.list = b.list || 'none';
    el.dataset.checked = b.checked ? '1' : '0';
    el.dataset.indent = String(b.indent || 0);
    applyAttrs(el);
    fillRuns(el, b.runs || []);
    return el;
  }

  function fillRuns(el, runs) {
    el.textContent = '';
    for (const r of runs) {
      if (!r.t) continue;
      let node = document.createTextNode(r.t);
      if (r.u) { const u = document.createElement('u'); u.append(node); node = u; }
      if (r.b) { const b = document.createElement('b'); b.append(node); node = b; }
      el.append(node);
    }
    if (!el.firstChild) el.append(document.createElement('br'));
    updateEmpty(el);
  }

  function domToRuns(el) {
    const runs = [];
    const push = (t, b, u) => {
      const last = runs[runs.length - 1];
      if (last && last.b === b && last.u === u) last.t += t;
      else runs.push({ t, b, u });
    };
    (function walk(node, b, u) {
      for (const c of node.childNodes) {
        if (c.nodeType === 3) {
          // same length as the original so caret offsets stay valid
          const t = c.nodeValue.replace(/ /g, ' ').replace(/[\r\n]/g, ' ');
          if (t) push(t, b, u);
        } else if (c.nodeType === 1 && c.tagName !== 'BR') {
          let nb = b || c.tagName === 'B' || c.tagName === 'STRONG';
          let nu = u || c.tagName === 'U';
          const st = c.style;
          if (st) {
            const fw = st.fontWeight;
            if (fw === 'bold' || fw === 'bolder' || Number(fw) >= 600) nb = true;
            if (/underline/.test((st.textDecoration || '') + (st.textDecorationLine || ''))) nu = true;
          }
          walk(c, nb, nu);
        }
      }
    })(el, false, false);
    return runs;
  }

  function serialize() {
    return [...ed.children].filter((el) => el.classList.contains('blk')).map((el) => ({
      type: el.dataset.type,
      list: el.dataset.list,
      checked: el.dataset.checked === '1',
      indent: parseInt(el.dataset.indent, 10) || 0,
      runs: domToRuns(el),
    }));
  }

  const blockLen = (el) => el.textContent.length;
  const updateEmpty = (el) => el.classList.toggle('is-empty', el.textContent.length === 0);

  // Tidy a block after we've restructured it.
  function tidy(el) {
    el.querySelectorAll('b,u,strong,span,i,em,font').forEach((x) => { if (!x.textContent) x.remove(); });
    const has = el.textContent.length > 0;
    if (has) el.querySelectorAll('br').forEach((br) => br.remove());
    else if (!el.querySelector('br')) el.append(document.createElement('br'));
    updateEmpty(el);
  }

  /* ---------- Character-level helpers for formatting ---------- */
  function toChars(runs) {
    const a = [];
    for (const r of runs) for (let i = 0; i < r.t.length; i++) a.push({ c: r.t[i], b: !!r.b, u: !!r.u });
    return a;
  }
  function fromChars(a) {
    const runs = [];
    for (const ch of a) {
      const l = runs[runs.length - 1];
      if (l && l.b === ch.b && l.u === ch.u) l.t += ch.c;
      else runs.push({ t: ch.c, b: ch.b, u: ch.u });
    }
    return runs;
  }
  function marksAt(blk, off) {
    const chars = toChars(domToRuns(blk));
    const c = chars[off - 1] || chars[off];
    return c ? { b: c.b, u: c.u } : { b: false, u: false };
  }

  /* ---------- Selection helpers (positions = block + text offset) ---------- */
  function blockOf(node) {
    while (node && node !== ed) {
      if (node.parentNode === ed) {
        return node.nodeType === 1 && node.classList.contains('blk') ? node : null;
      }
      node = node.parentNode;
    }
    return null;
  }

  function textOffset(blk, node, off) {
    const r = document.createRange();
    r.selectNodeContents(blk);
    r.setEnd(node, off);
    return r.toString().length;
  }

  function resolvePoint(node, off) {
    if (node === ed) {
      const kids = ed.children;
      if (!kids.length) return null;
      if (off >= kids.length) { const b = kids[kids.length - 1]; return { blk: b, off: blockLen(b) }; }
      return { blk: kids[off], off: 0 };
    }
    const blk = blockOf(node);
    if (!blk) return null;
    return { blk, off: textOffset(blk, node, off) };
  }

  function readSel() {
    const s = window.getSelection();
    if (!s || !s.rangeCount) return null;
    const r = s.getRangeAt(0);
    if (!ed.contains(r.startContainer) || !ed.contains(r.endContainer)) return null;
    const a = resolvePoint(r.startContainer, r.startOffset);
    const b = resolvePoint(r.endContainer, r.endOffset);
    if (!a || !b) return null;
    return { sb: a.blk, so: a.off, eb: b.blk, eo: b.off, collapsed: r.collapsed };
  }

  function pointAt(blk, off) {
    const w = document.createTreeWalker(blk, NodeFilter.SHOW_TEXT);
    let n, last = null;
    while ((n = w.nextNode())) {
      const len = n.nodeValue.length;
      if (off <= len) return [n, off];
      off -= len;
      last = n;
    }
    if (last) return [last, last.nodeValue.length];
    return [blk, 0];
  }

  function setSel(sel) {
    const s = window.getSelection();
    const r = document.createRange();
    const [a, ao] = pointAt(sel.sb, Math.min(sel.so, blockLen(sel.sb)));
    const [b, bo] = pointAt(sel.eb, Math.min(sel.eo, blockLen(sel.eb)));
    r.setStart(a, ao);
    r.setEnd(b, bo);
    s.removeAllRanges();
    s.addRange(r);
  }
  const setCaret = (blk, off) => setSel({ sb: blk, so: off, eb: blk, eo: off });

  function touched(sel) {
    const kids = [...ed.children];
    let i = kids.indexOf(sel.sb), j = kids.indexOf(sel.eb);
    if (i > j) [i, j] = [j, i];
    // A selection ending at the very start of a line doesn't "touch" that line.
    if (!sel.collapsed && j > i && sel.eo === 0) j--;
    return kids.slice(i, j + 1);
  }

  function extractTail(blk, off) {
    const r = document.createRange();
    const [n, o] = pointAt(blk, off);
    r.setStart(n, o);
    r.setEnd(blk, blk.childNodes.length);
    return r.extractContents();
  }

  function deleteSel(sel) {
    const r = document.createRange();
    const [sn, so] = pointAt(sel.sb, sel.so);
    const [en, eo] = pointAt(sel.eb, sel.eo);
    r.setStart(sn, so);
    r.setEnd(en, eo);
    r.deleteContents();
    if (sel.sb !== sel.eb && sel.eb.parentNode === ed) {
      while (sel.eb.firstChild) sel.sb.append(sel.eb.firstChild);
      sel.eb.remove();
    }
    tidy(sel.sb);
    setCaret(sel.sb, sel.so);
  }

  function reveal(el) {
    if (el && el.scrollIntoView) el.scrollIntoView({ block: 'nearest' });
  }

  /* ---------- Structure fix-up after native typing ---------- */
  function fixBlock(el) {
    applyAttrs(el);
    if (!el.textContent && !el.querySelector('br')) el.append(document.createElement('br'));
    updateEmpty(el);
  }

  function normalize() {
    for (const node of [...ed.childNodes]) {
      if (node.nodeType === 1 && node.classList.contains('blk')) { fixBlock(node); continue; }
      if (node.nodeType === 3 && node.nodeValue === '') { node.remove(); continue; }
      if (node.nodeType === 1 && node.tagName === 'BR') { node.remove(); continue; }
      if (node.nodeType !== 1 && node.nodeType !== 3) { node.remove(); continue; }

      const s = window.getSelection();
      const hadCaret = s.anchorNode && node.contains(s.anchorNode);
      let target;
      if (node.nodeType === 1 && /^(DIV|P|LI|H[1-6]|BLOCKQUOTE|PRE)$/.test(node.tagName)) {
        target = newBlockEl({ type: 'body' });
        target.textContent = '';
        while (node.firstChild) target.append(node.firstChild);
        node.replaceWith(target);
      } else {
        const prev = node.previousSibling;
        if (prev && prev.nodeType === 1 && prev.classList.contains('blk')) {
          prev.querySelectorAll('br').forEach((b) => b.remove());
          prev.append(node);
          target = prev;
        } else {
          target = newBlockEl({ type: 'body' });
          target.textContent = '';
          node.replaceWith(target);
          target.append(node);
        }
      }
      fixBlock(target);
      if (hadCaret) setCaret(target, blockLen(target));
    }
    if (!ed.firstElementChild) {
      const b = newBlockEl({ type: 'title' });
      ed.append(b);
      setCaret(b, 0);
    }
  }

  function afterChange() {
    normalize();
    markDirty();
    refreshToolbar();
  }

  /* ---------- Enter ---------- */
  function handleEnter() {
    let sel = readSel();
    if (!sel) return;
    if (!sel.collapsed) { deleteSel(sel); sel = readSel(); if (!sel) return; }
    pending = null;

    const blk = sel.sb;
    const off = sel.so;
    const len = blockLen(blk);
    const type = blk.dataset.type;
    const list = blk.dataset.list;
    const indent = parseInt(blk.dataset.indent, 10) || 0;

    // Enter on an empty list item: leave the list, back to a plain Body line.
    if (list !== 'none' && len === 0) {
      blk.dataset.list = 'none';
      blk.dataset.checked = '0';
      blk.dataset.type = 'body';
      blk.dataset.indent = '0';
      applyAttrs(blk);
      afterChange();
      setCaret(blk, 0);
      return;
    }

    // Enter at the end of the Title: move to the next line (make one if needed).
    if (type === 'title' && list === 'none' && off === len) {
      let next = blk.nextElementSibling;
      if (!next) {
        next = newBlockEl({ type: 'body' });
        blk.after(next);
        afterChange();
      }
      setCaret(next, blockLen(next));
      reveal(next);
      refreshToolbar();
      return;
    }

    // Attributes for the new line.
    let attrs;
    if (list !== 'none') attrs = { type, list, indent };               // next item, same style
    else if (type === 'title') attrs = { type: 'body', list: 'none', indent: 0 };
    else attrs = { type: 'body', list: 'none', indent };               // header → body, body → body

    // Caret at the start of a non-empty line: open an empty line above it.
    if (off === 0 && len > 0 && type !== 'title') {
      const above = newBlockEl({ type, list, indent });
      blk.before(above);
      afterChange();
      setCaret(blk, 0);
      reveal(blk);
      return;
    }

    const tail = extractTail(blk, off);
    const nb = newBlockEl(attrs);
    nb.textContent = '';
    nb.append(tail);
    blk.after(nb);
    tidy(blk);
    tidy(nb);
    afterChange();
    setCaret(nb, 0);
    reveal(nb);
  }

  /* ---------- Backspace at the very start of a line ---------- */
  function handleBackspace() {
    const sel = readSel();
    if (!sel || !sel.collapsed || sel.so !== 0) return false; // let the browser handle it
    const blk = sel.sb;
    const prev = blk.previousElementSibling;
    pending = null;

    if (!prev) {
      // First line: just clear list/indent if any.
      if (blk.dataset.list !== 'none' || blk.dataset.indent !== '0') {
        blk.dataset.list = 'none';
        blk.dataset.indent = '0';
        applyAttrs(blk);
        afterChange();
        setCaret(blk, 0);
      }
      return true;
    }

    const len = blockLen(blk);
    const plen = blockLen(prev);

    if (len === 0) {                 // empty line: remove it
      blk.remove();
      afterChange();
      setCaret(prev, plen);
    } else if (plen === 0) {         // line above is empty: remove that, keep this line's formatting
      prev.remove();
      afterChange();
      setCaret(blk, 0);
    } else {                         // merge this line into the one above
      while (blk.firstChild) {
        const c = blk.firstChild;
        if (c.nodeType === 1 && c.tagName === 'BR') { c.remove(); continue; }
        prev.append(c);
      }
      blk.remove();
      tidy(prev);
      afterChange();
      setCaret(prev, plen);
    }
    return true;
  }

  /* ---------- Paste (plain text only, split into lines) ---------- */
  function insertPlainText(text) {
    let sel = readSel();
    if (!sel) return;
    if (!sel.collapsed) { deleteSel(sel); sel = readSel(); if (!sel) return; }
    pending = null;
    const lines = text.replace(/\r\n?/g, '\n').replace(/\t/g, '    ').split('\n');
    const blk = sel.sb;

    if (lines.length === 1) {
      if (!lines[0]) return;
      const [n, o] = pointAt(blk, sel.so);
      const r = document.createRange();
      r.setStart(n, o);
      r.collapse(true);
      r.insertNode(document.createTextNode(lines[0]));
      tidy(blk);
      afterChange();
      setCaret(blk, sel.so + lines[0].length);
      return;
    }

    const tail = extractTail(blk, sel.so);
    if (lines[0]) blk.append(document.createTextNode(lines[0]));
    tidy(blk);
    let cur = blk;
    const list = blk.dataset.list;
    const indent = parseInt(blk.dataset.indent, 10) || 0;
    for (let i = 1; i < lines.length; i++) {
      const nb = newBlockEl({ type: 'body', list, indent });
      nb.textContent = '';
      if (lines[i]) nb.append(document.createTextNode(lines[i]));
      tidy(nb);
      cur.after(nb);
      cur = nb;
    }
    const at = blockLen(cur);
    cur.append(tail);
    tidy(cur);
    afterChange();
    setCaret(cur, at);
    reveal(cur);
  }

  /* ---------- Formatting commands ---------- */
  function effectiveMarks(sel) {
    const base = marksAt(sel.sb, sel.so);
    if (pending && pending.blk === sel.sb && pending.off === sel.so) {
      if (pending.b !== undefined) base.b = pending.b;
      if (pending.u !== undefined) base.u = pending.u;
    }
    return base;
  }

  function rangeMarks(sel) {
    const res = { b: true, u: true };
    let any = false;
    for (const blk of touched(sel)) {
      const chars = toChars(domToRuns(blk));
      const s = blk === sel.sb ? sel.so : 0;
      const e = blk === sel.eb ? sel.eo : chars.length;
      for (let i = s; i < e; i++) {
        any = true;
        if (!chars[i].b) res.b = false;
        if (!chars[i].u) res.u = false;
      }
    }
    return any ? res : { b: false, u: false };
  }

  function applyMark(mark, sel) {
    const data = touched(sel).map((blk) => {
      const chars = toChars(domToRuns(blk));
      return {
        blk, chars,
        s: blk === sel.sb ? sel.so : 0,
        e: blk === sel.eb ? sel.eo : chars.length,
      };
    });
    let all = true, any = false;
    for (const d of data) for (let i = d.s; i < d.e; i++) { any = true; if (!d.chars[i][mark]) all = false; }
    if (!any) return false;
    for (const d of data) {
      for (let i = d.s; i < d.e; i++) d.chars[i][mark] = !all;
      fillRuns(d.blk, fromChars(d.chars));
    }
    return true;
  }

  function insertWithPending(text) {
    let sel = readSel();
    if (!sel) return;
    if (!sel.collapsed) { deleteSel(sel); sel = readSel(); if (!sel) return; }
    const marks = effectiveMarks(sel);
    const chars = toChars(domToRuns(sel.sb));
    const ins = [];
    for (let i = 0; i < text.length; i++) ins.push({ c: text[i], b: marks.b, u: marks.u });
    chars.splice(sel.so, 0, ...ins);
    fillRuns(sel.sb, fromChars(chars));
    pending = null;
    setCaret(sel.sb, sel.so + text.length);
    markDirty();
    refreshToolbar();
  }

  function pendingMatches() {
    if (!pending) return false;
    const s = readSel();
    return !!s && s.collapsed && s.sb === pending.blk && s.so === pending.off;
  }

  function runCmd(cmd) {
    if (!current) return;
    let sel = readSel();
    if (!sel && lastSel && lastSel.sb.isConnected && lastSel.eb.isConnected) {
      sel = lastSel;
      ed.focus({ preventScroll: true });
      setSel(sel);
    }
    if (!sel) return;
    const blks = touched(sel);

    if (cmd.startsWith('type:')) {
      const t = cmd.slice(5);
      blks.forEach((b) => { b.dataset.type = t; applyAttrs(b); });
    } else if (cmd === 'indent' || cmd === 'outdent') {
      const d = cmd === 'indent' ? 1 : -1;
      blks.forEach((b) => { b.dataset.indent = String(clamp((parseInt(b.dataset.indent, 10) || 0) + d, 0, MAX_INDENT)); applyAttrs(b); });
    } else if (cmd === 'bullet' || cmd === 'check') {
      const allOn = blks.every((b) => b.dataset.list === cmd);
      blks.forEach((b) => {
        b.dataset.list = allOn ? 'none' : cmd;
        if (!allOn && b.dataset.type === 'title') b.dataset.type = 'body';
        applyAttrs(b);
      });
    } else if (cmd === 'bold' || cmd === 'underline') {
      const mark = cmd === 'bold' ? 'b' : 'u';
      if (sel.collapsed) {
        const len = blockLen(sel.sb);
        if (len === 0 || sel.so === len) {
          // Empty line or caret at end of line: affects the next text you type.
          const cur = effectiveMarks(sel);
          if (!pendingMatches()) pending = { blk: sel.sb, off: sel.so };
          pending[mark] = !cur[mark];
          setSel(sel);
          refreshToolbar(sel);
          return; // nothing changed yet, nothing to save
        }
        // Caret inside existing text: toggle the whole line.
        applyMark(mark, { sb: sel.sb, so: 0, eb: sel.sb, eo: len, collapsed: false });
      } else {
        applyMark(mark, sel);
      }
    } else {
      return;
    }
    setSel(sel);
    afterChange();
    refreshToolbar(sel);
  }

  function refreshToolbar(sel) {
    if (screen !== 'editor') return;
    sel = sel || readSel() || lastSel;
    if (!sel || !sel.sb.isConnected) return;
    const blk = sel.sb;
    const marks = sel.collapsed ? effectiveMarks(sel) : rangeMarks(sel);
    toolbar.querySelectorAll('[data-cmd]').forEach((btn) => {
      const c = btn.dataset.cmd;
      let on = false;
      if (c.startsWith('type:')) on = blk.dataset.type === c.slice(5);
      else if (c === 'bold') on = marks.b;
      else if (c === 'underline') on = marks.u;
      else if (c === 'bullet' || c === 'check') on = blk.dataset.list === c;
      btn.classList.toggle('on', on);
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
  }

  /* ---------- Toolbar: act without stealing focus or the selection ---------- */
  toolbar.addEventListener('mousedown', (e) => e.preventDefault());
  toolbar.addEventListener('touchend', (e) => {
    const btn = e.target.closest('button[data-cmd]');
    if (!btn) return;
    e.preventDefault(); // stops the synthetic click + keeps keyboard/selection
    runCmd(btn.dataset.cmd);
  }, { passive: false });
  toolbar.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-cmd]');
    if (btn) runCmd(btn.dataset.cmd);
  });

  /* ---------- Checklist circle taps ---------- */
  function checkZoneHit(x, y) {
    const t = document.elementFromPoint(x, y);
    const blk = t && blockOf(t);
    if (!blk || blk.dataset.list !== 'check') return null;
    const r = blk.getBoundingClientRect();
    const left = r.left + (parseInt(blk.dataset.indent, 10) || 0) * INDENT_PX;
    return x >= left - 8 && x <= left + 34 ? blk : null;
  }
  function toggleCheck(blk) {
    blk.dataset.checked = blk.dataset.checked === '1' ? '0' : '1';
    applyAttrs(blk);
    markDirty();
  }
  let touchCheck = null;
  ed.addEventListener('touchstart', (e) => {
    const t = e.touches[0];
    const blk = e.touches.length === 1 ? checkZoneHit(t.clientX, t.clientY) : null;
    touchCheck = blk ? { blk, x: t.clientX, y: t.clientY } : null;
  }, { passive: true });
  ed.addEventListener('touchmove', (e) => {
    if (!touchCheck) return;
    const t = e.touches[0];
    if (Math.abs(t.clientX - touchCheck.x) > 10 || Math.abs(t.clientY - touchCheck.y) > 10) touchCheck = null;
  }, { passive: true });
  ed.addEventListener('touchend', (e) => {
    if (!touchCheck) return;
    e.preventDefault(); // don't move the caret or pop the keyboard
    toggleCheck(touchCheck.blk);
    touchCheck = null;
  }, { passive: false });
  ed.addEventListener('mousedown', (e) => {
    const blk = checkZoneHit(e.clientX, e.clientY);
    if (blk) { e.preventDefault(); toggleCheck(blk); }
  });

  /* ---------- Keyboard + input events ---------- */
  const BACKSPACE_TYPES = ['deleteContentBackward', 'deleteWordBackward', 'deleteSoftLineBackward', 'deleteHardLineBackward'];

  ed.addEventListener('keydown', (e) => {
    if (e.isComposing || e.keyCode === 229) return;
    const mod = e.metaKey || e.ctrlKey;
    if (e.key === 'Enter') {
      e.preventDefault();
      handleEnter();
    } else if (e.key === 'Backspace' && !mod && !e.altKey) {
      if (handleBackspace()) e.preventDefault();
    } else if (e.key === 'Tab') {
      e.preventDefault();
      runCmd(e.shiftKey ? 'outdent' : 'indent');
    } else if (mod && !e.altKey && (e.key === 'b' || e.key === 'B')) {
      e.preventDefault(); runCmd('bold');
    } else if (mod && !e.altKey && (e.key === 'u' || e.key === 'U')) {
      e.preventDefault(); runCmd('underline');
    } else if (mod && (e.key === 'i' || e.key === 'I')) {
      e.preventDefault(); // no italics in v1
    }
  });

  // Fallback path (e.g. iOS keyboard when keydown didn't identify the key).
  ed.addEventListener('beforeinput', (e) => {
    const t = e.inputType;
    if (t === 'insertParagraph' || t === 'insertLineBreak') { e.preventDefault(); handleEnter(); return; }
    if (BACKSPACE_TYPES.includes(t)) { if (handleBackspace()) e.preventDefault(); return; }
    if (t === 'formatBold') { e.preventDefault(); runCmd('bold'); return; }
    if (t === 'formatUnderline') { e.preventDefault(); runCmd('underline'); return; }
    if (t && t.startsWith('format')) { e.preventDefault(); return; }
    if (t === 'insertFromDrop') { e.preventDefault(); return; }
    if (t === 'insertText' && e.data && pendingMatches()) { e.preventDefault(); insertWithPending(e.data); }
  });

  ed.addEventListener('input', () => { normalize(); markDirty(); refreshToolbar(); });

  ed.addEventListener('paste', (e) => {
    e.preventDefault();
    const cd = e.clipboardData || window.clipboardData;
    insertPlainText(cd ? cd.getData('text/plain') || '' : '');
  });
  ed.addEventListener('drop', (e) => e.preventDefault());

  document.addEventListener('selectionchange', () => {
    if (screen !== 'editor') return;
    const s = readSel();
    if (!s) return;
    lastSel = s;
    if (curBlockEl !== s.sb) {
      if (curBlockEl) curBlockEl.classList.remove('cur');
      s.sb.classList.add('cur');
      curBlockEl = s.sb;
    }
    if (pending && !(s.collapsed && pending.blk === s.sb && pending.off === s.so)) pending = null;
    refreshToolbar(s);
  });

  /* =====================================================================
   * Screen 4: All notes
   * ===================================================================== */
  const searchEl = $('#search');
  const listEl = $('#noteList');
  const listMsg = $('#listMsg');

  function openIndex() { show('index'); renderIndex(); }

  function renderIndex() {
    const q = searchEl.value.trim().toLowerCase();
    const all = sortedNotes();
    const items = q ? all.filter((n) => noteText(n).toLowerCase().includes(q)) : all;
    listEl.textContent = '';
    for (const n of items) {
      const li = document.createElement('li');
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'row';
      const t = document.createElement('span');
      t.className = 'row-title';
      t.textContent = n.title || 'Untitled';
      const sub = document.createElement('span');
      sub.className = 'row-sub';
      const d = document.createElement('span');
      d.className = 'row-date';
      d.textContent = listDate(n.modified);
      const p = document.createElement('span');
      p.className = 'row-prev';
      p.textContent = n.preview || 'No additional text';
      sub.append(d, p);
      b.append(t, sub);
      b.addEventListener('click', () => openNote(n.id));
      li.append(b);
      listEl.append(li);
    }
    if (!all.length) { listMsg.textContent = 'No notes yet. Tap + New to start one.'; listMsg.hidden = false; }
    else if (!items.length) { listMsg.textContent = 'No matching notes.'; listMsg.hidden = false; }
    else listMsg.hidden = true;
    $('#noteCount').textContent = all.length === 1 ? '1 note' : `${all.length} notes`;
  }

  searchEl.addEventListener('input', renderIndex);
  searchEl.addEventListener('keydown', (e) => { if (e.key === 'Enter') searchEl.blur(); });
  $('#toQuick').addEventListener('click', () => { searchEl.value = ''; openQuick(); });
  $('#idxNew').addEventListener('click', () => openChooser('index'));

  /* ---------- Export / Import ---------- */
  $('#exportBtn').addEventListener('click', () => {
    const stamp = new Date();
    const pad = (x) => String(x).padStart(2, '0');
    const name = `quick-notes-${stamp.getFullYear()}-${pad(stamp.getMonth() + 1)}-${pad(stamp.getDate())}.json`;
    const data = JSON.stringify({ app: 'quick-notes', version: 1, exported: stamp.toISOString(), notes }, null, 2);
    const file = new File([data], name, { type: 'application/json' });

    // On iPhone the share sheet is the reliable way to "Save to Files".
    if (isIOS && navigator.canShare && navigator.canShare({ files: [file] })) {
      navigator.share({ files: [file], title: name }).catch((err) => {
        if (err && err.name !== 'AbortError') download(file, name);
      });
      return;
    }
    download(file, name);
  });

  function download(blob, name) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }

  const importFile = $('#importFile');
  $('#importBtn').addEventListener('click', () => importFile.click());
  importFile.addEventListener('change', async () => {
    const f = importFile.files && importFile.files[0];
    importFile.value = '';
    if (!f) return;
    let obj;
    try { obj = JSON.parse(await f.text()); } catch (e) { alert('That file isn’t a Quick Notes export.'); return; }
    const incoming = Array.isArray(obj) ? obj : obj && obj.notes;
    if (!Array.isArray(incoming)) { alert('That file isn’t a Quick Notes export.'); return; }
    let added = 0, updated = 0, same = 0;
    for (const raw of incoming) {
      const n = cleanNote(raw);
      if (!n || !hasText(n)) continue;
      const i = notes.findIndex((x) => x.id === n.id);
      if (i < 0) { notes.push(n); added++; }
      else if (n.modified > notes[i].modified) { notes[i] = n; updated++; }
      else same++;
    }
    persist();
    renderIndex();
    alert(`Import finished.\n${added} added, ${updated} updated, ${same} already up to date.`);
  });

  /* =====================================================================
   * iPhone viewport: keep the app pinned to the visible area so the top bar
   * and toolbar stay put when the keyboard opens.
   * ===================================================================== */
  const appEl = $('#app');
  function fitViewport() {
    const vv = window.visualViewport;
    if (!vv) return;
    appEl.style.height = vv.height + 'px';
    appEl.style.top = vv.offsetTop + 'px';
    if (screen === 'editor' && curBlockEl && document.activeElement === ed) reveal(curBlockEl);
  }
  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', fitViewport);
    window.visualViewport.addEventListener('scroll', fitViewport);
  }
  window.addEventListener('orientationchange', () => setTimeout(fitViewport, 300));
  document.addEventListener('gesturestart', (e) => e.preventDefault()); // no pinch-zoom

  /* =====================================================================
   * Start
   * ===================================================================== */
  fitViewport();
  openQuick();

  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./service-worker.js').catch((e) => console.warn('SW failed', e));
    });
  }
})();
