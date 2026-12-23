(function () {
  'use strict';

  const $ = (sel) => document.querySelector(sel);
  const MAX_PAGES = 60;
  const BULAN = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
  const LOCKED_MSG = 'PDF ini terkunci/terenkripsi, jadi belum bisa diproses. Buka dulu di aplikasi PDF tanpa kata sandi lalu simpan ulang.';
  const GENERIC_MSG = 'Gagal memproses file. Coba cek file-nya atau ulangi lagi.';
  const LEVELS = {
    low: { w: 900, q: 0.45 },
    mid: { w: 1240, q: 0.62 },
    high: { w: 1650, q: 0.8 }
  };

  let activeTool = 'merge';
  let busy = false;
  let nextId = 1;
  const lastDefaults = { merge: '', split: '', compress: '' };
  const state = {
    merge: { files: [] },
    split: { file: null, base: '', ab: null, pdf: null, pages: [], pageObjs: new Map(), files: [] },
    compress: { file: null, base: '', ab: null, pdf: null, pages: 0 },
    level: 'mid'
  };

  /* ---------- util ---------- */
  function userErr(msg) {
    const e = new Error(msg);
    e.friendly = true;
    return e;
  }

  function friendlyError(err) {
    if (err && err.friendly) return err.message;
    if (err && (err.name === 'EncryptedPDFError' || err.name === 'PasswordException')) return LOCKED_MSG;
    const m = String((err && err.message) || '');
    if (/encrypt|password/i.test(m)) return LOCKED_MSG;
    return GENERIC_MSG;
  }

  function setMsg(sel, text, info) {
    const el = $(sel);
    if (!text) { el.hidden = true; el.textContent = ''; el.classList.remove('is-info'); return; }
    el.textContent = text;
    el.classList.toggle('is-info', !!info);
    el.hidden = false;
  }

  function fmtSize(n) {
    if (n < 1024) return n + ' B';
    if (n < 1024 * 1024) return (n / 1024).toFixed(0) + ' KB';
    return (n / 1024 / 1024).toFixed(2).replace(/\.?0+$/, '') + ' MB';
  }

  function sanitizeName(s) {
    return String(s || '').replace(/[\\/:*?"<>|\r\n]+/g, ' ').replace(/\s+/g, ' ').trim();
  }

  function downloadBlob(blob, name) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 15000);
  }

  function dataUrlToU8(dataUrl) {
    const bin = atob(dataUrl.split(',')[1]);
    const u8 = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
    return u8;
  }

  function isPdfFile(f) {
    return /\.pdf$/i.test(f.name) || f.type === 'application/pdf';
  }

  async function openPdfJs(ab) {
    try {
      return await pdfjsLib.getDocument({ data: ab.slice(0), standardFontDataUrl: 'vendor/standard_fonts/' }).promise;
    } catch (err) {
      if (err && (err.name === 'PasswordException' || /password/i.test(String(err.message || '')))) throw userErr(LOCKED_MSG);
      throw userErr('File PDF rusak atau tidak bisa dibaca.');
    }
  }

  function syncDefault(key, inputSel) {
    const inp = $(inputSel);
    const def = key === 'merge' ? mergeDefaultName()
      : key === 'split' ? ((state.split.base || 'Dokumen') + ' - atur.pdf')
      : ((state.compress.base || 'Dokumen') + ' - kompres.pdf');
    if (!inp.value.trim() || inp.value === lastDefaults[key]) inp.value = def;
    lastDefaults[key] = def;
  }

  function outNameFrom(inputSel, fallback, ext) {
    let v = sanitizeName($(inputSel).value) || fallback;
    v = v.replace(new RegExp('\\.' + ext + '$', 'i'), '').trim();
    return (v || 'Dokumen') + '.' + ext;
  }

  /* ---------- UI umum ---------- */
  function showTool(name) {
    if (busy || name === activeTool) return;
    activeTool = name;
    document.querySelectorAll('.tool-tab').forEach(b => b.classList.toggle('is-on', b.dataset.tool === name));
    document.querySelectorAll('.tool-view').forEach(v => { v.hidden = v.id !== 'tool-' + name; });
    window.scrollTo(0, 0);
  }

  function updateUI() {
    document.querySelectorAll('.tool-tab').forEach(b => { b.disabled = busy; });
    document.querySelectorAll('.pt-pick-row .btn-primary').forEach(b => { b.disabled = busy; });
    ['#in-merge', '#in-split', '#in-compress', '#in-merge-out', '#in-split-out', '#in-compress-out'].forEach(id => { $(id).disabled = busy; });
    const mg = $('#btn-merge-go');
    mg.disabled = busy || !state.merge.files.length;
    mg.textContent = busy && activeTool === 'merge' ? 'Menggabungkan\u2026' : 'Gabung & Unduh';
    $('#btn-split-save').disabled = busy || !state.split.pages.length;
    $('#btn-split-separate').disabled = busy || !state.split.pages.length;
    const cg = $('#btn-compress-go');
    cg.disabled = busy || !state.compress.pdf;
    cg.textContent = busy && activeTool === 'compress' ? 'Mengompres\u2026' : 'Kompres & Unduh';
    document.querySelectorAll('#compress-opts .pt-target').forEach(b => { b.disabled = busy; });
  }

  /* ---------- GABUNG PDF ---------- */
  function mergeDefaultName() {
    const files = state.merge.files;
    if (files.length === 1) return (files[0].base || 'Dokumen') + ' - gabungan.pdf';
    const d = new Date();
    return 'Gabungan - ' + d.getDate() + ' ' + BULAN[d.getMonth()] + ' ' + d.getFullYear() + '.pdf';
  }

  async function onMergePick(files) {
    if (busy || !files || !files.length) return;
    busy = true;
    updateUI();
    let added = 0, skipped = 0;
    for (const f of files) {
      if (!isPdfFile(f)) { skipped++; continue; }
      try {
        const ab = await f.arrayBuffer();
        const doc = await PDFLib.PDFDocument.load(ab, { updateMetadata: false });
        const pages = doc.getPageCount();
        if (!pages) { skipped++; continue; }
        state.merge.files.push({
          id: nextId++,
          name: f.name,
          base: sanitizeName(f.name.replace(/\.pdf$/i, '')) || 'Dokumen',
          size: f.size,
          pages,
          ab
        });
        added++;
      } catch (e) {
        skipped++;
      }
    }
    busy = false;
    renderMergeList();
    syncDefault('merge', '#in-merge-out');
    updateUI();
    if (skipped) {
      setMsg('#merge-msg', skipped + ' file dilewati karena bukan PDF, rusak, atau terkunci.' + (added ? '' : ' Tidak ada file PDF yang bisa dibaca.'), false);
    } else {
      setMsg('#merge-msg', '');
    }
  }

  function renderMergeList() {
    const wrap = $('#merge-list');
    wrap.innerHTML = '';
    const files = state.merge.files;
    $('#card-merge-list').hidden = !files.length;
    $('#merge-export').hidden = !files.length;
    const total = files.reduce((a, f) => a + f.pages, 0);
    $('#merge-info').textContent = files.length ? files.length + ' file \u2022 ' + total + ' halaman' : '';
    files.forEach((f, i) => {
      const row = document.createElement('div');
      row.className = 'pdf-item';
      const num = document.createElement('span');
      num.className = 'pdf-item-num';
      num.textContent = String(i + 1);
      const info = document.createElement('div');
      info.className = 'pdf-item-info';
      const nm = document.createElement('span');
      nm.className = 'pdf-item-name';
      nm.textContent = f.name;
      const meta = document.createElement('span');
      meta.className = 'pdf-item-meta';
      meta.textContent = f.pages + ' halaman \u2022 ' + fmtSize(f.size);
      info.append(nm, meta);
      const acts = document.createElement('div');
      acts.className = 'pdf-item-actions';
      const mk = (label, title, act, dis, cls) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'pdf-mini' + (cls ? ' ' + cls : '');
        b.textContent = label;
        b.title = title;
        b.setAttribute('aria-label', title);
        b.dataset.act = act;
        b.dataset.idx = String(i);
        b.disabled = dis;
        return b;
      };
      acts.append(
        mk('\u2191', 'Geser ke atas', 'up', i === 0),
        mk('\u2193', 'Geser ke bawah', 'down', i === files.length - 1),
        mk('\u2715', 'Hapus file', 'del', false, 'is-del')
      );
      row.append(num, info, acts);
      wrap.appendChild(row);
    });
  }

  async function onMergeGo() {
    const files = state.merge.files;
    if (busy || !files.length) return;
    busy = true;
    updateUI();
    setMsg('#merge-msg', 'Menggabungkan\u2026', true);
    try {
      const out = await PDFLib.PDFDocument.create();
      for (const f of files) {
        const src = await PDFLib.PDFDocument.load(f.ab, { updateMetadata: false });
        const copied = await out.copyPages(src, src.getPageIndices());
        copied.forEach(p => out.addPage(p));
      }
      const bytes = await out.save();
      const total = files.reduce((a, f) => a + f.pages, 0);
      const name = outNameFrom('#in-merge-out', mergeDefaultName(), 'pdf');
      downloadBlob(new Blob([bytes], { type: 'application/pdf' }), name);
      setMsg('#merge-msg', 'File tersimpan: ' + name + ' (' + total + ' halaman dari ' + files.length + ' file)', true);
    } catch (err) {
      setMsg('#merge-msg', friendlyError(err), false);
    } finally {
      busy = false;
      updateUI();
    }
  }

  /* ---------- PECAH & ATUR HALAMAN ---------- */
  function resetSplit(destroy) {
    const s = state.split;
    if (destroy && s.pdf) { try { s.pdf.destroy(); } catch (e) { /* noop */ } }
    s.file = null; s.base = ''; s.ab = null; s.pdf = null; s.pages = []; s.pageObjs = new Map(); s.files = [];
    $('#card-split-pages').hidden = true;
    $('#card-split-result').hidden = true;
    $('#split-files').innerHTML = '';
    $('#split-pages').innerHTML = '';
    $('#split-export').hidden = true;
    $('#split-info').textContent = '';
  }

  async function thumbFor(s, srcIdx, rot) {
    let page = s.pageObjs.get(srcIdx);
    if (!page) {
      page = await s.pdf.getPage(srcIdx + 1);
      s.pageObjs.set(srcIdx, page);
    }
    const rotation = (((page.rotate || 0) + rot) % 360 + 360) % 360;
    const vp1 = page.getViewport({ scale: 1, rotation });
    const scale = Math.min(2, 220 / vp1.width);
    const vp = page.getViewport({ scale, rotation });
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(vp.width));
    c.height = Math.max(1, Math.round(vp.height));
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, c.width, c.height);
    await page.render({ canvasContext: ctx, viewport: vp }).promise;
    return c.toDataURL('image/jpeg', 0.82);
  }

  async function onSplitPick(file) {
    if (busy || !file) return;
    if (!isPdfFile(file)) { setMsg('#split-msg', 'File ini bukan PDF. Pilih file .pdf.', false); return; }
    busy = true;
    updateUI();
    resetSplit(true);
    setMsg('#split-msg', 'Membaca file PDF\u2026', true);
    try {
      const ab = await file.arrayBuffer();
      const pdf = await openPdfJs(ab);
      const total = pdf.numPages;
      if (!total) { try { await pdf.destroy(); } catch (e) { /* noop */ } throw userErr('File PDF kosong.'); }
      if (total > MAX_PAGES) {
        try { await pdf.destroy(); } catch (e) { /* noop */ }
        throw userErr('PDF ini punya ' + total + ' halaman. Maksimal ' + MAX_PAGES + ' halaman untuk diatur di sini.');
      }
      const s = state.split;
      s.file = file;
      s.base = sanitizeName(file.name.replace(/\.pdf$/i, '')) || 'Dokumen';
      s.ab = ab;
      s.pdf = pdf;
      s.pages = [];
      for (let i = 0; i < total; i++) s.pages.push({ id: nextId++, srcIdx: i, rot: 0, thumb: '' });
      for (let i = 0; i < s.pages.length; i++) {
        setMsg('#split-msg', 'Memuat halaman ' + (i + 1) + ' dari ' + total + '\u2026', true);
        s.pages[i].thumb = await thumbFor(s, s.pages[i].srcIdx, 0);
      }
      $('#split-info').textContent = file.name + ' \u2022 ' + fmtSize(file.size) + ' \u2022 ' + total + ' halaman';
      renderSplitPages();
      $('#split-export').hidden = false;
      syncDefault('split', '#in-split-out');
      setMsg('#split-msg', '');
    } catch (err) {
      resetSplit(false);
      setMsg('#split-msg', friendlyError(err), false);
    } finally {
      busy = false;
      updateUI();
    }
  }

  function renderSplitPages() {
    const wrap = $('#split-pages');
    wrap.innerHTML = '';
    const pages = state.split.pages;
    $('#card-split-pages').hidden = !pages.length;
    pages.forEach((p, i) => {
      const item = document.createElement('div');
      item.className = 'pdf-page-item';
      item.dataset.id = String(p.id);
      const th = document.createElement('div');
      th.className = 'pdf-page-thumb';
      const img = document.createElement('img');
      img.src = p.thumb;
      img.alt = 'Halaman ' + (i + 1);
      const num = document.createElement('span');
      num.className = 'pdf-num';
      num.textContent = String(i + 1);
      th.append(img, num);
      const acts = document.createElement('div');
      acts.className = 'pdf-page-actions';
      const mk = (label, title, act, dis, cls) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'pdf-mini' + (cls ? ' ' + cls : '');
        b.textContent = label;
        b.title = title;
        b.setAttribute('aria-label', title);
        b.dataset.act = act;
        b.dataset.id = String(p.id);
        b.disabled = dis;
        return b;
      };
      acts.append(
        mk('\u21ba', 'Putar kiri', 'rotl', false),
        mk('\u21bb', 'Putar kanan', 'rotr', false),
        mk('\u2715', 'Hapus halaman', 'del', false, 'is-del'),
        mk('\u2191', 'Geser ke atas', 'up', i === 0),
        mk('\u2193', 'Geser ke bawah', 'down', i === pages.length - 1)
      );
      item.append(th, acts);
      wrap.appendChild(item);
    });
  }

  function hideSplitResult() {
    const s = state.split;
    s.files = [];
    $('#card-split-result').hidden = true;
    $('#split-files').innerHTML = '';
  }

  async function onSplitAction(btn) {
    if (busy) return;
    const s = state.split;
    const id = Number(btn.dataset.id);
    const i = s.pages.findIndex(p => p.id === id);
    if (i < 0) return;
    const act = btn.dataset.act;
    if (act === 'up' && i > 0) {
      const t = s.pages[i - 1]; s.pages[i - 1] = s.pages[i]; s.pages[i] = t;
      hideSplitResult();
    } else if (act === 'down' && i < s.pages.length - 1) {
      const t = s.pages[i + 1]; s.pages[i + 1] = s.pages[i]; s.pages[i] = t;
      hideSplitResult();
    } else if (act === 'del') {
      s.pages.splice(i, 1);
      hideSplitResult();
      if (!s.pages.length) setMsg('#split-msg', 'Semua halaman sudah dihapus. Pilih ulang file PDF untuk mulai lagi.', false);
      else setMsg('#split-msg', '');
    } else if (act === 'rotl' || act === 'rotr') {
      const p = s.pages[i];
      const delta = act === 'rotr' ? 90 : 270;
      busy = true;
      updateUI();
      try {
        p.rot = (p.rot + delta) % 360;
        p.thumb = await thumbFor(s, p.srcIdx, p.rot);
      } catch (e) { /* keep old thumb */ }
      busy = false;
      hideSplitResult();
    } else {
      return;
    }
    renderSplitPages();
    updateUI();
  }

  function applyRotation(cp, rot) {
    if (!rot) return;
    cp.setRotation(PDFLib.degrees((((cp.getRotation().angle || 0) + rot) % 360 + 360) % 360));
  }

  async function onSplitSave() {
    const s = state.split;
    if (busy) return;
    if (!s.pages.length) { setMsg('#split-msg', 'Belum ada halaman. Pilih file PDF dulu.', false); return; }
    busy = true;
    updateUI();
    setMsg('#split-msg', 'Menyimpan PDF\u2026', true);
    try {
      const out = await PDFLib.PDFDocument.create();
      const src = await PDFLib.PDFDocument.load(s.ab, { updateMetadata: false });
      for (const p of s.pages) {
        const [cp] = await out.copyPages(src, [p.srcIdx]);
        applyRotation(cp, p.rot);
        out.addPage(cp);
      }
      const bytes = await out.save();
      const name = outNameFrom('#in-split-out', (s.base || 'Dokumen') + ' - atur.pdf', 'pdf');
      downloadBlob(new Blob([bytes], { type: 'application/pdf' }), name);
      setMsg('#split-msg', 'File tersimpan: ' + name + ' (' + s.pages.length + ' halaman)', true);
    } catch (err) {
      setMsg('#split-msg', friendlyError(err), false);
    } finally {
      busy = false;
      updateUI();
    }
  }

  async function onSplitSeparate() {
    const s = state.split;
    if (busy) return;
    if (!s.pages.length) { setMsg('#split-msg', 'Belum ada halaman. Pilih file PDF dulu.', false); return; }
    busy = true;
    updateUI();
    setMsg('#split-msg', 'Memecah halaman\u2026', true);
    try {
      const src = await PDFLib.PDFDocument.load(s.ab, { updateMetadata: false });
      let base = sanitizeName($('#in-split-out').value) || ((s.base || 'Dokumen') + ' - atur');
      base = base.replace(/\.pdf$/i, '').trim() || (s.base || 'Dokumen');
      const files = [];
      let n = 1;
      for (const p of s.pages) {
        setMsg('#split-msg', 'Memecah halaman ' + n + ' dari ' + s.pages.length + '\u2026', true);
        const out = await PDFLib.PDFDocument.create();
        const [cp] = await out.copyPages(src, [p.srcIdx]);
        applyRotation(cp, p.rot);
        out.addPage(cp);
        const bytes = await out.save();
        files.push({ name: base + ' - hal ' + n + '.pdf', blob: new Blob([bytes], { type: 'application/pdf' }) });
        n++;
      }
      s.files = files;
      renderSplitFiles();
      setMsg('#split-msg', 'Selesai: ' + files.length + ' file PDF siap diunduh di kartu Hasil.', true);
    } catch (err) {
      setMsg('#split-msg', friendlyError(err), false);
    } finally {
      busy = false;
      updateUI();
    }
  }

  function renderSplitFiles() {
    const wrap = $('#split-files');
    wrap.innerHTML = '';
    const files = state.split.files;
    $('#split-result-desc').textContent = files.length + ' halaman dipecah jadi ' + files.length + ' file PDF (1 halaman per file). Klik Unduh di tiap file.';
    if (files.length > 1) {
      const all = document.createElement('button');
      all.type = 'button';
      all.id = 'btn-split-all';
      all.className = 'btn-primary pdf-all';
      all.textContent = 'Unduh Semua (' + files.length + ' file)';
      wrap.appendChild(all);
    }
    files.forEach((f, i) => {
      const row = document.createElement('div');
      row.className = 'pdf-file';
      const nm = document.createElement('span');
      nm.className = 'pdf-file-name';
      nm.textContent = f.name;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn-outline pdf-file-dl';
      btn.textContent = 'Unduh';
      btn.dataset.fileIndex = String(i);
      row.append(nm, btn);
      wrap.appendChild(row);
    });
    $('#card-split-result').hidden = false;
    try { $('#card-split-result').scrollIntoView({ behavior: 'smooth', block: 'start' }); } catch (e) { /* noop */ }
  }

  async function onSplitFilesClick(e) {
    const btn = e.target.closest('button');
    if (!btn) return;
    const files = state.split.files;
    if (!files.length) return;
    if (btn.id === 'btn-split-all') {
      btn.disabled = true;
      for (const f of files) {
        downloadBlob(f.blob, f.name);
        await new Promise(r => setTimeout(r, 350));
      }
      btn.disabled = false;
      return;
    }
    if (btn.dataset.fileIndex != null) {
      const f = files[Number(btn.dataset.fileIndex)];
      if (f) downloadBlob(f.blob, f.name);
    }
  }

  /* ---------- KOMPRES PDF ---------- */
  async function onCompressPick(file) {
    if (busy || !file) return;
    if (!isPdfFile(file)) { setMsg('#compress-msg', 'File ini bukan PDF. Pilih file .pdf.', false); return; }
    busy = true;
    updateUI();
    const c = state.compress;
    if (c.pdf) { try { c.pdf.destroy(); } catch (e) { /* noop */ } }
    c.file = null; c.base = ''; c.ab = null; c.pdf = null; c.pages = 0;
    $('#card-compress-opts').hidden = true;
    $('#compress-export').hidden = true;
    $('#compress-info').textContent = '';
    setMsg('#compress-msg', 'Membaca file PDF\u2026', true);
    try {
      const ab = await file.arrayBuffer();
      const pdf = await openPdfJs(ab);
      const total = pdf.numPages;
      if (!total) { try { await pdf.destroy(); } catch (e) { /* noop */ } throw userErr('File PDF kosong.'); }
      if (total > MAX_PAGES) {
        try { await pdf.destroy(); } catch (e) { /* noop */ }
        throw userErr('PDF ini punya ' + total + ' halaman. Maksimal ' + MAX_PAGES + ' halaman per kompres di sini.');
      }
      c.file = file;
      c.base = sanitizeName(file.name.replace(/\.pdf$/i, '')) || 'Dokumen';
      c.ab = ab;
      c.pdf = pdf;
      c.pages = total;
      $('#compress-info').textContent = file.name + ' \u2022 ' + fmtSize(file.size) + ' \u2022 ' + total + ' halaman';
      $('#card-compress-opts').hidden = false;
      $('#compress-export').hidden = false;
      renderCompressOpts();
      syncDefault('compress', '#in-compress-out');
      setMsg('#compress-msg', '');
    } catch (err) {
      $('#card-compress-opts').hidden = true;
      $('#compress-export').hidden = true;
      setMsg('#compress-msg', friendlyError(err), false);
    } finally {
      busy = false;
      updateUI();
    }
  }

  function renderCompressOpts() {
    document.querySelectorAll('#compress-opts .pt-target').forEach(b => {
      b.classList.toggle('is-on', b.dataset.level === state.level);
      b.disabled = busy;
    });
  }

  async function onCompressGo() {
    const c = state.compress;
    if (busy || !c.pdf) return;
    const lv = LEVELS[state.level];
    busy = true;
    updateUI();
    setMsg('#compress-msg', 'Mengompres halaman 1 dari ' + c.pages + '\u2026', true);
    try {
      const out = await PDFLib.PDFDocument.create();
      for (let i = 1; i <= c.pages; i++) {
        setMsg('#compress-msg', 'Mengompres halaman ' + i + ' dari ' + c.pages + '\u2026', true);
        const page = await c.pdf.getPage(i);
        const vp1 = page.getViewport({ scale: 1 });
        const scale = Math.min(2.5, lv.w / vp1.width);
        const vp = page.getViewport({ scale });
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(vp.width));
        canvas.height = Math.max(1, Math.round(vp.height));
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({ canvasContext: ctx, viewport: vp }).promise;
        const dataUrl = canvas.toDataURL('image/jpeg', lv.q);
        const img = await out.embedJpg(dataUrlToU8(dataUrl));
        const pg = out.addPage([vp1.width, vp1.height]);
        pg.drawImage(img, { x: 0, y: 0, width: vp1.width, height: vp1.height });
      }
      const bytes = await out.save();
      const blob = new Blob([bytes], { type: 'application/pdf' });
      const name = outNameFrom('#in-compress-out', (c.base || 'Dokumen') + ' - kompres.pdf', 'pdf');
      downloadBlob(blob, name);
      const inSize = c.file.size, outSize = blob.size;
      if (outSize < inSize) {
        const pct = Math.max(1, Math.round((1 - outSize / inSize) * 100));
        setMsg('#compress-msg', 'File tersimpan: ' + name + ' \u2014 ukuran turun dari ' + fmtSize(inSize) + ' jadi ' + fmtSize(outSize) + ' (' + pct + '% lebih kecil).', true);
      } else {
        setMsg('#compress-msg', 'File tersimpan: ' + name + ' \u2014 ukuran ' + fmtSize(inSize) + ' \u2192 ' + fmtSize(outSize) + '. File asli sudah cukup kecil, coba tingkat Ringan kalau mau lebih kecil lagi.', true);
      }
    } catch (err) {
      setMsg('#compress-msg', friendlyError(err), false);
    } finally {
      busy = false;
      updateUI();
    }
  }

  /* ---------- init ---------- */
  function init() {
    pdfjsLib.GlobalWorkerOptions.workerSrc = 'vendor/pdf.worker.min.js';

    document.querySelectorAll('.tool-tab').forEach(b => b.addEventListener('click', () => showTool(b.dataset.tool)));

    // gabung
    $('#btn-merge-pick').addEventListener('click', () => $('#in-merge').click());
    $('#in-merge').addEventListener('change', (e) => {
      const files = Array.from(e.target.files || []);
      e.target.value = '';
      onMergePick(files);
    });
    $('#merge-list').addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-act]');
      if (!btn || busy) return;
      const i = Number(btn.dataset.idx);
      const arr = state.merge.files;
      const act = btn.dataset.act;
      if (act === 'up' && i > 0) { const t = arr[i - 1]; arr[i - 1] = arr[i]; arr[i] = t; }
      else if (act === 'down' && i < arr.length - 1) { const t = arr[i + 1]; arr[i + 1] = arr[i]; arr[i] = t; }
      else if (act === 'del') arr.splice(i, 1);
      renderMergeList();
      syncDefault('merge', '#in-merge-out');
      updateUI();
      if (!arr.length) setMsg('#merge-msg', '');
    });
    $('#btn-merge-go').addEventListener('click', onMergeGo);

    // pecah & atur
    $('#btn-split-pick').addEventListener('click', () => $('#in-split').click());
    $('#in-split').addEventListener('change', (e) => {
      const f = (e.target.files || [])[0];
      e.target.value = '';
      if (f) onSplitPick(f);
    });
    $('#split-pages').addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-act]');
      if (btn) onSplitAction(btn);
    });
    $('#btn-split-save').addEventListener('click', onSplitSave);
    $('#btn-split-separate').addEventListener('click', onSplitSeparate);
    $('#split-files').addEventListener('click', onSplitFilesClick);

    // kompres
    $('#btn-compress-pick').addEventListener('click', () => $('#in-compress').click());
    $('#in-compress').addEventListener('change', (e) => {
      const f = (e.target.files || [])[0];
      e.target.value = '';
      if (f) onCompressPick(f);
    });
    $('#compress-opts').addEventListener('click', (e) => {
      const btn = e.target.closest('.pt-target');
      if (!btn || busy) return;
      state.level = btn.dataset.level;
      renderCompressOpts();
    });
    $('#btn-compress-go').addEventListener('click', onCompressGo);

    updateUI();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
