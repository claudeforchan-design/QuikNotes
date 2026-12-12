/* Quick Notes v1 — app.js
 * Vanilla JS, no build step. Notes are saved in localStorage on this device.
 *
 * Note shape:
 *   { id, created, modified, title, preview,
 *     kind: 'list'|'idea'|'blank',          (the template it was made from)
 *     folder: folderId|null,                (null = sits in the Notes root)
 *     deleted: timestamp|null,              (set = in the Recycle Bin)
 *     binF: folderId|null,                  (recycled together with that folder)
 *     blocks: [ { type: 'title'|'header'|'body',
 *                 list: 'none'|'bullet'|'check',
 *                 checked: bool, indent: 0-4,
 *                 runs: [ { t: 'text', b: bool, u: bool } ] } ] }
 * Folder shape: { id, name, created, deleted: timestamp|null }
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
  const KINDS = { list: 'List', idea: 'Idea', blank: 'Blank' };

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

  // Notes made before types were saved: work out the template from the content.
  function guessKind(blocks) {
    if (blocks.some((b) => b.list === 'check')) return 'list';
    if (blocks.some((b) => b.type === 'header' && /^What is/.test(blockText(b)))) return 'idea';
    return 'blank';
  }
  const idOrNull = (v) => (typeof v === 'string' && v ? v : null);

  function cleanFolder(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const name = typeof raw.name === 'string' ? raw.name.trim().slice(0, 40) : '';
    if (!name) return null;
    return {
      id: idOrNull(raw.id) || uid(),
      name,
      created: Number(raw.created) || Date.now(),
      deleted: Number(raw.deleted) || null,
    };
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
      kind: KINDS[raw.kind] ? raw.kind : guessKind(blocks),
      folder: idOrNull(raw.folder),
      deleted: Number(raw.deleted) || null,
      binF: idOrNull(raw.binF),
      blocks,
    };
    return Object.assign(n, noteMeta(n));
  }

  /* =====================================================================
   * Storage (localStorage — synchronous, so a save is finished the instant
   * it returns, and the editor can open + focus inside the same tap).
   * ===================================================================== */
  function loadData() {
    let raw = null;
    try {
      raw = localStorage.getItem(STORE_KEY);
      if (!raw) return { notes: [], folders: [] };
      const d = JSON.parse(raw);
      const arr = Array.isArray(d) ? d : d && d.notes;
      const fs = d && Array.isArray(d.folders) ? d.folders : [];
      return {
        notes: Array.isArray(arr) ? arr.map(cleanNote).filter(Boolean) : [],
        folders: fs.map(cleanFolder).filter(Boolean),
      };
    } catch (e) {
      console.error(e);
      // Keep a copy of whatever was there rather than overwriting it.
      try { if (raw) localStorage.setItem(STORE_KEY + '.unreadable-' + Date.now(), raw); } catch (_) {}
      return { notes: [], folders: [] };
    }
  }

  function persist() {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify({ version: 2, notes, folders }));
      return true;
    } catch (e) {
      console.error(e);
      alert('Could not save. Storage may be full — export your notes from the All Notes screen.');
      return false;
    }
  }

  let { notes, folders } = loadData();

  // Point notes away from folders that no longer exist.
  function fixFolderRefs() {
    const ids = new Set(folders.map((f) => f.id));
    for (const n of notes) {
      if (n.folder && !ids.has(n.folder)) n.folder = null;
      if (n.binF && !ids.has(n.binF)) n.binF = null;
    }
  }
  {
    const before = notes.length;
    notes = notes.filter(hasText); // never keep empty notes around
    fixFolderRefs();
    if (notes.length !== before) persist();
  }
  const liveNotes = () => notes.filter((n) => !n.deleted);
  const sortedNotes = () => liveNotes().sort((a, b) => b.modified - a.modified);
  const liveFolders = () => folders.filter((f) => !f.deleted);
  const folderById = (id) => folders.find((f) => f.id === id);
  const folderLive = (id) => liveFolders().some((f) => f.id === id);
  const esc = (v) => String(v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const FOLDER_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 7.5A1.5 1.5 0 0 1 4.5 6h4.2l2 2.2h8.8A1.5 1.5 0 0 1 21 9.7v8.8a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18.5z"/></svg>';
  const BIN_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M9 7V4.5h6V7M6.5 7l1 13h9l1-13M10 11v6M14 11v6"/></svg>';

  if (navigator.storage && navigator.storage.persist) {
    navigator.storage.persist().catch(() => {});
  }

  /* =====================================================================
   * Time formatting
   * ===================================================================== */
  function rel(ts) {
    const s = (Date.now() - ts) / 1000;
    if (s < 60) return 'just now';
    const m = Math.floor(s / 60);
    if (m < 60) return `${m}m ago`;
    const h = Math.floor(m / 60);
    if (h < 24) return `${h}h ago`;
    const d = Math.floor(h / 24);
    if (d === 1) return 'yesterday';
    if (d < 7) return `${d}d ago`;
    return new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  }
  const ago = (ts) => 'edited ' + rel(ts);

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
      b.innerHTML = `<span class="ttl-row"><span class="ttl">${esc(n.title || 'Untitled')}</span>` +
        `<span class="tag">${KINDS[n.kind]}</span></span><span class="sub">${ago(n.modified)}</span>`;
      b.addEventListener('click', () => { viewFolder = null; openNote(n.id); });
      box.append(b);
    }
    const fb = document.createElement('button');
    fb.type = 'button';
    fb.className = 'fold-link';
    fb.innerHTML = FOLDER_SVG + '<span>Folder</span>';
    fb.addEventListener('click', () => { viewFolder = null; openIndex(); });
    box.append(fb);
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

  let chooserFolder = null;
  // From the Notes root the chooser also offers Folder; inside a folder the note goes there.
  function openChooser(from, folder) {
    chooserReturn = from;
    chooserFolder = folder || null;
    $('#tplFolder').hidden = !(from === 'index' && !viewFolder);
    show('chooser');
  }
  $('#chooserBack').addEventListener('click', () => (chooserReturn === 'index' ? openIndex() : openQuick()));
  $('#chooser').addEventListener('click', (e) => {
    const b = e.target.closest('[data-tpl]');
    if (!b) return;
    if (b.dataset.tpl === 'folder') newFolder(() => openIndex());
    else createNote(b.dataset.tpl);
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
    const n = {
      id: uid(), created: now, modified: now, title: '', preview: '',
      kind: tpl, folder: chooserFolder, deleted: null, binF: null, blocks: TEMPLATES[tpl](),
    };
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

  /* ---------- Move: to the root, a folder, a new folder, or the Recycle Bin ---------- */
  $('#edMove').addEventListener('click', () => {
    if (!current) return;
    flushSave();
    ed.blur(); // close the keyboard while the sheet is up
    const here = current.folder || null;
    const opts = [{ id: null, name: 'Notes (no folder)' }, ...liveFolders()];
    openSheet(
      '<h2>Move to</h2>' +
      opts.map((f) => `<button class="opt${here === f.id ? ' sel' : ''}" type="button" data-f="${f.id || ''}">` +
        `<span>${esc(f.name)}</span>${here === f.id ? '<small>Current</small>' : ''}</button>`).join('') +
      '<button class="opt" type="button" data-new="1"><span>+ New folder</span></button>' +
      '<button class="opt danger" type="button" data-bin="1"><span>Recycle Bin</span></button>' +
      '<button class="cancel" type="button">Cancel</button>',
      (b) => {
        if (b.dataset.new) {
          newFolder((f) => { current.folder = f.id; if (curPersisted) persist(); });
          return;
        }
        if (b.dataset.bin) {
          closeSheet();
          if (curPersisted && hasText(current)) { current.deleted = Date.now(); persist(); }
          leaveEditor('index');
          return;
        }
        if (b.classList.contains('opt')) {
          current.folder = b.dataset.f || null;
          if (curPersisted) persist();
          closeSheet();
        }
      });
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
  // Uses the element the finger actually landed on (event target), not
  // elementFromPoint: on iPhone, with the keyboard open the page is shifted and
  // elementFromPoint could return the line ABOVE the one tapped.
  function checkZoneHit(target, x) {
    const blk = target && blockOf(target.nodeType === 1 ? target : target.parentNode);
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
    const blk = e.touches.length === 1 ? checkZoneHit(e.target, t.clientX) : null;
    touchCheck = blk ? { blk, x: t.clientX, y: t.clientY } : null;
  }, { passive: true });
  ed.addEventListener('touchmove', (e) => {
    if (!touchCheck) return;
    const t = e.touches[0];
    if (Math.abs(t.clientX - touchCheck.x) > 10 || Math.abs(t.clientY - touchCheck.y) > 10) touchCheck = null;
  }, { passive: true });
  let lastTouchToggle = 0;
  ed.addEventListener('touchend', (e) => {
    if (!touchCheck) return;
    e.preventDefault(); // don't move the caret or pop the keyboard
    toggleCheck(touchCheck.blk);
    lastTouchToggle = Date.now();
    touchCheck = null;
  }, { passive: false });
  ed.addEventListener('mousedown', (e) => {
    // A tap also fires a mouse event afterwards; without this guard the same
    // circle could toggle twice (undoing the tap).
    if (Date.now() - lastTouchToggle < 800) { e.preventDefault(); return; }
    const blk = checkZoneHit(e.target, e.clientX);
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
   * Screen 4: Notes directory
   *   root   (viewFolder null)  folders, then notes with no folder, then
   *                             the Recycle Bin. Search + Type look through
   *                             every note.
   *   folder (viewFolder id)    that folder's notes
   *   bin    (viewFolder 'bin') recycled folders and notes
   * ===================================================================== */
  const searchEl = $('#search');
  const typeEl = $('#typeFilter');
  const listEl = $('#noteList');
  const listMsg = $('#listMsg');
  let viewFolder = null;
  let selecting = false;
  const sel = new Set();
  let shown = [];

  // Bin items: whole folders recycled together, plus notes recycled on their own.
  const binItems = () => [
    ...folders.filter((f) => f.deleted).map((f) => ({ ...f, isFolder: true })),
    ...notes.filter((n) => n.deleted && !n.binF),
  ].sort((a, b) => b.deleted - a.deleted);

  function openIndex() {
    if (viewFolder && viewFolder !== 'bin' && !folderLive(viewFolder)) viewFolder = null;
    selecting = false;
    sel.clear();
    closeSwipe();
    show('index');
    renderIndex();
    $('#idxScroll').scrollTop = 0;
  }
  const openRoot = () => { viewFolder = null; openIndex(); };
  const openFolder = (id) => { viewFolder = id; openIndex(); };

  function noteRow(n, opts) {
    const bin = viewFolder === 'bin';
    const acts = bin
      ? '<button class="a-res" type="button">Restore</button><button class="a-del" type="button">Delete</button>'
      : '<button class="a-rec" type="button">Recycle</button>';
    let sub;
    if (bin) {
      const from = n.folder && folderLive(n.folder) ? ' · from ' + esc(folderById(n.folder).name) : '';
      sub = `<span class="row-prev">Deleted ${rel(n.deleted)}${from}</span>`;
    } else {
      const where = opts && opts.showFolder && n.folder && folderLive(n.folder) ? esc(folderById(n.folder).name) + ' · ' : '';
      sub = `<span class="row-date">${where}${listDate(n.modified)}</span><span class="row-prev">${esc(n.preview || 'No additional text')}</span>`;
    }
    return `<li class="sw" data-id="${esc(n.id)}"><div class="acts">${acts}</div>` +
      `<button class="row" type="button"><span class="pick${sel.has(n.id) ? ' on' : ''}"></span><span class="row-main">` +
      `<span class="row-top"><span class="row-title">${esc(n.title || 'Untitled')}</span><span class="tag">${KINDS[n.kind]}</span></span>` +
      `<span class="row-sub">${sub}</span></span></button></li>`;
  }

  function binFolderRow(f) {
    const k = notes.filter((n) => n.binF === f.id).length;
    return `<li class="sw" data-id="${esc(f.id)}"><div class="acts"><button class="a-res" type="button">Restore</button><button class="a-del" type="button">Delete</button></div>` +
      `<button class="row" type="button"><span class="pick${sel.has(f.id) ? ' on' : ''}"></span><span class="row-main">` +
      `<span class="row-top"><span class="row-title">${esc(f.name)}</span><span class="tag">Folder</span></span>` +
      `<span class="row-sub"><span class="row-prev">${k} ${k === 1 ? 'note' : 'notes'} · Deleted ${rel(f.deleted)}</span></span></span></button></li>`;
  }

  const folderRow = (f) => `<li><button class="frow" type="button" data-f="${esc(f.id)}">${FOLDER_SVG}` +
    `<span class="frow-name">${esc(f.name)}</span><em>${liveNotes().filter((n) => n.folder === f.id).length}</em></button></li>`;

  function renderIndex() {
    const root = !viewFolder;
    const bin = viewFolder === 'bin';
    const q = root ? searchEl.value.trim().toLowerCase() : '';
    const f = root ? typeEl.value : '';
    let html = '', msg = '', count = '';

    if (bin) {
      shown = binItems();
      html = shown.map((x) => (x.isFolder ? binFolderRow(x) : noteRow(x))).join('');
      msg = shown.length ? '' : 'The Recycle Bin is empty.';
      count = shown.length ? 'Restore items, or delete them forever.' : '';
    } else if (root && (q || f)) {
      const all = sortedNotes();
      shown = all.filter((n) => (!f || n.kind === f) && (!q || noteText(n).toLowerCase().includes(q)));
      html = shown.map((n) => noteRow(n, { showFolder: true })).join('');
      msg = shown.length ? '' : f ? `No ${KINDS[f].toLowerCase()} notes match.` : 'No matching notes.';
      count = `${shown.length} of ${all.length} notes`;
    } else if (root) {
      shown = sortedNotes().filter((n) => !n.folder || !folderLive(n.folder));
      const nb = binItems().length;
      html = liveFolders().map(folderRow).join('') + shown.map((n) => noteRow(n)).join('') +
        `<li><button class="frow bin" type="button" data-f="bin">${BIN_SVG}<span class="frow-name">Recycle Bin</span><em>${nb}</em></button></li>`;
      const total = liveNotes().length;
      count = total === 1 ? '1 note' : `${total} notes`;
      if (!total && !liveFolders().length) msg = 'No notes yet. Tap + New to start one.';
    } else {
      shown = sortedNotes().filter((n) => n.folder === viewFolder);
      html = shown.map((n) => noteRow(n)).join('');
      msg = shown.length ? '' : 'This folder is empty. Tap + New to add a note.';
      count = shown.length === 1 ? '1 note' : `${shown.length} notes`;
    }

    listEl.innerHTML = html;
    listEl.classList.toggle('selm', selecting);
    listMsg.textContent = msg;
    listMsg.hidden = !msg;
    $('#noteCount').textContent = count;

    $('#idxTitle').textContent = root ? 'Notes' : bin ? 'Recycle Bin' : folderById(viewFolder).name;
    $('#idxBackLbl').textContent = root ? 'Quick' : 'Notes';
    $('#searchRow').hidden = !root;
    $('#dataBox').hidden = !root;
    $('#typWrap').classList.toggle('act', !!typeEl.value);
    $('#idxSel').hidden = !shown.length && (root || bin);
    $('#idxSel').textContent = selecting ? 'Done' : 'Select';
    $('#idxNew').hidden = bin || selecting;
    $('#idxEmpty').hidden = !bin || !shown.length || selecting;
    renderBar();
  }

  function renderBar() {
    const bin = viewFolder === 'bin';
    const k = sel.size;
    $('#abar').hidden = !selecting;
    $('#aFold').hidden = !(selecting && viewFolder && !bin);
    $('#aRec').textContent = (bin ? 'Restore' : 'Recycle') + (k ? ` (${k})` : '');
    $('#aDel').textContent = 'Delete forever' + (k ? ` (${k})` : '');
    $('#aRec').disabled = $('#aDel').disabled = !k;
  }

  searchEl.addEventListener('input', renderIndex);
  searchEl.addEventListener('keydown', (e) => { if (e.key === 'Enter') searchEl.blur(); });
  typeEl.addEventListener('change', renderIndex);
  $('#toQuick').addEventListener('click', () => {
    if (viewFolder) { openRoot(); return; }
    searchEl.value = '';
    openQuick();
  });
  $('#idxNew').addEventListener('click', () => openChooser('index', viewFolder));
  $('#idxSel').addEventListener('click', () => { selecting = !selecting; sel.clear(); closeSwipe(); renderIndex(); });
  $('#idxEmpty').addEventListener('click', () => confirmDelete(binItems().map((x) => x.id)));
  $('#aRec').addEventListener('click', () => { const ids = [...sel]; if (viewFolder === 'bin') restore(ids); else recycle(ids); });
  $('#aDel').addEventListener('click', () => confirmDelete([...sel]));
  $('#aFold').addEventListener('click', () => recycleFolder(viewFolder));

  /* ---------- Recycle, restore, delete forever ---------- */
  function done() { selecting = false; sel.clear(); persist(); renderIndex(); }

  function recycle(ids) {
    const t = Date.now();
    for (const id of ids) { const n = notes.find((x) => x.id === id); if (n) n.deleted = t; }
    done();
  }

  function recycleFolder(id) {
    const f = folderById(id);
    if (!f) return;
    const t = Date.now();
    f.deleted = t;
    for (const n of notes) if (n.folder === id && !n.deleted) { n.deleted = t; n.binF = id; }
    persist();
    openRoot();
  }

  function restore(ids) {
    for (const id of ids) {
      const f = folders.find((x) => x.id === id && x.deleted);
      if (f) {
        f.deleted = null;
        for (const n of notes) if (n.binF === id) { n.deleted = null; n.binF = null; }
        continue;
      }
      const n = notes.find((x) => x.id === id);
      if (n) { n.deleted = null; if (n.folder && !folderLive(n.folder)) n.folder = null; }
    }
    done();
  }

  function confirmDelete(ids) {
    if (!ids.length) return;
    const fids = ids.filter((id) => folders.some((f) => f.id === id && f.deleted));
    const inside = notes.filter((n) => n.binF && fids.includes(n.binF)).length;
    const what = ids.length === 1 ? (fids.length ? 'this folder' : 'this note') : `${ids.length} items`;
    openSheet(
      `<h2>Delete ${what} forever?</h2><p class="sheet-p">` +
      (inside ? `This includes ${inside} ${inside === 1 ? 'note' : 'notes'} inside. ` : '') +
      'You can’t undo this.</p>' +
      '<button class="sheet-btn del" type="button" data-ok="1">Delete forever</button>' +
      '<button class="cancel" type="button">Cancel</button>',
      (b) => {
        if (!b.dataset.ok) return;
        const set = new Set(ids);
        notes = notes.filter((n) => !set.has(n.id) && !(n.binF && set.has(n.binF)));
        folders = folders.filter((f) => !set.has(f.id));
        closeSheet();
        done();
      });
  }

  /* ---------- Swipe a row left to show its actions ---------- */
  let sw = null, openRow = null, eatClick = false;
  const actW = () => (viewFolder === 'bin' ? 176 : 88);
  function closeSwipe() {
    if (openRow) { openRow.style.transform = ''; openRow = null; }
  }
  listEl.addEventListener('pointerdown', (e) => {
    const r = e.target.closest('.row');
    if (!r || selecting) return;
    if (openRow && openRow !== r) closeSwipe();
    sw = { r, x: e.clientX, y: e.clientY, base: r === openRow ? -actW() : 0, dx: 0, lock: null, id: e.pointerId };
  });
  listEl.addEventListener('pointermove', (e) => {
    if (!sw || e.pointerId !== sw.id) return;
    const dx = e.clientX - sw.x, dy = e.clientY - sw.y;
    if (!sw.lock && (Math.abs(dx) > 8 || Math.abs(dy) > 8)) {
      sw.lock = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
      if (sw.lock === 'x') { try { sw.r.setPointerCapture(e.pointerId); } catch (_) {} sw.r.classList.add('drag'); }
    }
    if (sw.lock !== 'x') return;
    sw.dx = dx;
    sw.r.style.transform = `translateX(${Math.min(0, Math.max(-actW() - 30, sw.base + dx))}px)`;
  });
  function endSwipe(e) {
    if (!sw || e.pointerId !== sw.id) return;
    const s = sw;
    sw = null;
    if (s.lock !== 'x') return;
    s.r.classList.remove('drag');
    eatClick = true;
    setTimeout(() => { eatClick = false; }, 400);
    if (s.base + s.dx < -actW() / 2) { s.r.style.transform = `translateX(${-actW()}px)`; openRow = s.r; }
    else { s.r.style.transform = ''; if (openRow === s.r) openRow = null; }
  }
  listEl.addEventListener('pointerup', endSwipe);
  listEl.addEventListener('pointercancel', endSwipe);

  listEl.addEventListener('click', (e) => {
    if (eatClick) { eatClick = false; return; }
    const wrap = e.target.closest('.sw');
    const id = wrap && wrap.dataset.id;
    if (e.target.closest('.a-rec')) { recycle([id]); return; }
    if (e.target.closest('.a-res')) { restore([id]); return; }
    if (e.target.closest('.a-del')) { confirmDelete([id]); return; }
    const fr = e.target.closest('.frow');
    if (fr) { closeSwipe(); openFolder(fr.dataset.f); return; }
    if (!wrap) return;
    if (openRow) { closeSwipe(); return; }
    if (selecting) {
      if (sel.has(id)) sel.delete(id); else sel.add(id);
      wrap.querySelector('.pick').classList.toggle('on', sel.has(id));
      renderBar();
      return;
    }
    if (viewFolder === 'bin') {
      const it = binItems().find((x) => x.id === id);
      if (!it) return;
      openSheet(
        `<h2>${esc(it.isFolder ? it.name + ' (folder)' : it.title || 'Untitled')}</h2>` +
        '<button class="opt" type="button" data-a="res"><span>Restore</span></button>' +
        '<button class="opt danger" type="button" data-a="del"><span>Delete forever</span></button>' +
        '<button class="cancel" type="button">Cancel</button>',
        (b) => {
          if (b.dataset.a === 'res') { closeSheet(); restore([id]); }
          else if (b.dataset.a === 'del') confirmDelete([id]);
        });
      return;
    }
    openNote(id);
  });

  /* ---------- Bottom sheet ---------- */
  const scrim = $('#scrim');
  const sheetEl = $('#sheet');
  let onPick = null;
  function openSheet(html, fn) { sheetEl.innerHTML = html; onPick = fn; scrim.hidden = false; }
  function closeSheet() { scrim.hidden = true; sheetEl.innerHTML = ''; onPick = null; }
  scrim.addEventListener('click', (e) => {
    if (e.target === scrim) { closeSheet(); return; }
    const b = e.target.closest('button');
    if (!b) return;
    if (b.classList.contains('cancel')) { closeSheet(); return; }
    if (onPick) onPick(b);
  });

  // New folder: the input is focused inside the tap, so iOS raises the keyboard.
  function newFolder(after) {
    openSheet(
      '<h2>New folder</h2><input id="folderName" type="text" maxlength="40" placeholder="Folder name" ' +
      'autocomplete="off" enterkeyhint="done" aria-label="Folder name">' +
      '<button class="sheet-btn" type="button" data-ok="1">Create</button>' +
      '<button class="cancel" type="button">Cancel</button>',
      (b) => { if (b.dataset.ok) create(); });
    const input = $('#folderName');
    function create() {
      const name = input.value.trim().slice(0, 40);
      if (!name) { input.focus(); return; }
      const f = { id: uid(), name, created: Date.now(), deleted: null };
      folders.push(f);
      persist();
      closeSheet();
      if (after) after(f);
    }
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); create(); } });
    input.focus();
  }

  /* ---------- Export / Import ---------- */
  $('#exportBtn').addEventListener('click', () => {
    const stamp = new Date();
    const pad = (x) => String(x).padStart(2, '0');
    const name = `quick-notes-${stamp.getFullYear()}-${pad(stamp.getMonth() + 1)}-${pad(stamp.getDate())}.json`;
    const data = JSON.stringify({ app: 'quick-notes', version: 2, exported: stamp.toISOString(), notes, folders }, null, 2);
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
    for (const raw of (obj && Array.isArray(obj.folders) ? obj.folders : [])) {
      const f = cleanFolder(raw);
      if (f && !folders.some((x) => x.id === f.id)) folders.push(f);
    }
    for (const raw of incoming) {
      const n = cleanNote(raw);
      if (!n || !hasText(n)) continue;
      const i = notes.findIndex((x) => x.id === n.id);
      if (i < 0) { notes.push(n); added++; }
      else if (n.modified > notes[i].modified) { notes[i] = n; updated++; }
      else same++;
    }
    fixFolderRefs();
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
