/* ================= Halaman Paraf Dokumen (terpisah dari form lembur/cuti) ================= */
(() => {
  'use strict';

  const $ = s => document.querySelector(s);
  const $$ = s => [...document.querySelectorAll(s)];
  const DOCSIG_KEY = 'form-lembur-docsig-v1';
  const SCAN_KEY = 'form-lembur-scan-v1';
  const APP_STATE_KEY = 'form-lembur-state-v1';
  const MAX_PDF_PAGES = 40;
  const DEFAULT_STAMP = { fx: 0.6, fy: 0.66, fw: 0.28 };
  const ESC_MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  const esc = s => String(s).replace(/[&<>"']/g, c => ESC_MAP[c]);

  let doc = null;
  let docSig = '';
  let sigAspect = 0;
  let formSig = '';
  let stamp = { ...DEFAULT_STAMP };
  let drag = null;
  let lastOut = null;
  let busy = false;

  const stampEl = document.createElement('div');
  stampEl.className = 'doc-stamp';
  stampEl.hidden = true;
  stampEl.innerHTML = '<img alt="Paraf" draggable="false">';

  function setMsg(text, type) {
    const el = $('#doc-msg');
    el.hidden = !text;
    el.className = 'doc-msg' + (type === 'info' ? ' is-info' : '');
    el.textContent = text || '';
  }

  function fmtSize(n) {
    if (!n && n !== 0) return '';
    if (n < 1024) return n + ' B';
    if (n < 1024 * 1024) return (n / 1024).toFixed(0) + ' KB';
    return (n / 1024 / 1024).toFixed(1) + ' MB';
  }

  function baseName(name) {
    return name.replace(/\.[^.]+$/, '');
  }

  function loadImage(src) {
    return new Promise((res, rej) => {
      const im = new Image();
      im.onload = () => res(im);
      im.onerror = () => rej(new Error('Gambar tidak bisa dibaca'));
      im.src = src;
    });
  }

  function readDataUrl(file) {
    return new Promise((res, rej) => {
      const r = new FileReader();
      r.onload = () => res(String(r.result));
      r.onerror = () => rej(new Error('File tidak bisa dibaca'));
      r.readAsDataURL(file);
    });
  }

  function dataUrlToU8(dataUrl) {
    const bin = atob(dataUrl.split(',')[1] || '');
    const u8 = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
    return u8;
  }

  function sanitizeHtml(html) {
    const tpl = document.createElement('template');
    tpl.innerHTML = html;
    tpl.content.querySelectorAll('script,style,iframe,object,embed,link,meta').forEach(n => n.remove());
    tpl.content.querySelectorAll('*').forEach(el => {
      [...el.attributes].forEach(a => {
        const n = a.name.toLowerCase();
        if (n.startsWith('on')) el.removeAttribute(a.name);
        else if ((n === 'href' || n === 'src' || n === 'xlink:href') && /^\s*(javascript|vbscript|data:text\/html)/i.test(a.value)) el.removeAttribute(a.name);
      });
      if (el.tagName === 'IMG' && /^data:image\/svg/i.test(el.getAttribute('src') || '')) el.remove();
    });
    return tpl.innerHTML;
  }

  /* ===================== Tanda tangan (modal pad) ===================== */
  const pad = { canvas: null, ctx: null, dpr: 1, drawing: false, hasInk: false, last: null, lastMid: null, bbox: null };

  function padPos(e) {
    const r = pad.canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  function padExtend(p) {
    const b = pad.bbox;
    if (!b) { pad.bbox = { minX: p.x, minY: p.y, maxX: p.x, maxY: p.y }; return; }
    if (p.x < b.minX) b.minX = p.x;
    if (p.y < b.minY) b.minY = p.y;
    if (p.x > b.maxX) b.maxX = p.x;
    if (p.y > b.maxY) b.maxY = p.y;
  }

  function padUpdateUI() {
    $('#sig-save').disabled = !pad.hasInk;
    $('#sig-hint').hidden = pad.hasInk;
  }

  function padResetCanvas() {
    pad.ctx.clearRect(0, 0, pad.canvas.width, pad.canvas.height);
    pad.drawing = false; pad.hasInk = false; pad.last = null; pad.lastMid = null; pad.bbox = null;
    padUpdateUI();
  }

  function padSetupCanvas() {
    const canvas = $('#sig-canvas');
    const rect = canvas.getBoundingClientRect();
    const dpr = Math.max(1, window.devicePixelRatio || 1);
    canvas.width = Math.max(1, Math.round(rect.width * dpr));
    canvas.height = Math.max(1, Math.round(rect.height * dpr));
    pad.canvas = canvas;
    pad.dpr = dpr;
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.lineWidth = 2.6;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = '#0f1c3f';
    ctx.fillStyle = '#0f1c3f';
    pad.ctx = ctx;
    padResetCanvas();
  }

  function openSigModal() {
    $('#sig-delete').hidden = !docSig;
    $('#sig-modal').hidden = false;
    document.body.style.overflow = 'hidden';
    padSetupCanvas();
  }

  function closeSigModal() {
    $('#sig-modal').hidden = true;
    document.body.style.overflow = '';
  }

  function exportPadSignature() {
    const canvas = pad.canvas;
    const dpr = pad.dpr;
    const b = pad.bbox;
    const p = 5;
    const x0 = Math.max(0, Math.floor(b.minX - p));
    const y0 = Math.max(0, Math.floor(b.minY - p));
    const x1 = Math.min(canvas.width / dpr, Math.ceil(b.maxX + p));
    const y1 = Math.min(canvas.height / dpr, Math.ceil(b.maxY + p));
    const out = document.createElement('canvas');
    out.width = Math.max(1, Math.round((x1 - x0) * dpr));
    out.height = Math.max(1, Math.round((y1 - y0) * dpr));
    out.getContext('2d').drawImage(canvas, Math.round(x0 * dpr), Math.round(y0 * dpr), out.width, out.height, 0, 0, out.width, out.height);
    return out.toDataURL('image/png');
  }

  function savePadSignature() {
    if (!pad.hasInk) return;
    setDocSig(exportPadSignature());
    try { localStorage.setItem(DOCSIG_KEY, docSig); } catch { /* penyimpanan penuh: tetap dipakai di sesi ini */ }
    closeSigModal();
    renderSigUI();
  }

  function deleteDocSig() {
    setDocSig('');
    try { localStorage.removeItem(DOCSIG_KEY); } catch { /* abaikan */ }
    closeSigModal();
    renderSigUI();
  }

  function initSigPad() {
    const canvas = $('#sig-canvas');

    canvas.addEventListener('pointerdown', e => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      e.preventDefault();
      canvas.setPointerCapture(e.pointerId);
      const p = padPos(e);
      pad.drawing = true;
      pad.last = p;
      pad.lastMid = p;
      pad.ctx.beginPath();
      pad.ctx.arc(p.x, p.y, 1.3, 0, Math.PI * 2);
      pad.ctx.fill();
      padExtend(p);
      if (!pad.hasInk) { pad.hasInk = true; padUpdateUI(); }
    });

    canvas.addEventListener('pointermove', e => {
      if (!pad.drawing) return;
      e.preventDefault();
      const p = padPos(e);
      const mid = { x: (pad.last.x + p.x) / 2, y: (pad.last.y + p.y) / 2 };
      pad.ctx.beginPath();
      pad.ctx.moveTo(pad.lastMid.x, pad.lastMid.y);
      pad.ctx.quadraticCurveTo(pad.last.x, pad.last.y, mid.x, mid.y);
      pad.ctx.stroke();
      pad.lastMid = mid;
      pad.last = p;
      padExtend(mid);
      padExtend(p);
    });

    const endStroke = () => {
      if (!pad.drawing) return;
      pad.drawing = false;
      pad.ctx.beginPath();
      pad.ctx.moveTo(pad.lastMid.x, pad.lastMid.y);
      pad.ctx.lineTo(pad.last.x, pad.last.y);
      pad.ctx.stroke();
    };
    canvas.addEventListener('pointerup', endStroke);
    canvas.addEventListener('pointercancel', endStroke);

    $('#sig-clear').addEventListener('click', padResetCanvas);
    $('#sig-cancel').addEventListener('click', closeSigModal);
    $('#sig-backdrop').addEventListener('click', closeSigModal);
    $('#sig-save').addEventListener('click', savePadSignature);
    $('#sig-delete').addEventListener('click', deleteDocSig);
  }

  /* ===================== State tanda tangan ===================== */
  function setDocSig(dataUrl) {
    docSig = dataUrl || '';
    if (!docSig) {
      sigAspect = 0;
      syncStamp();
      updateExportUI();
      return;
    }
    const im = new Image();
    im.onload = () => {
      sigAspect = im.naturalWidth ? (im.naturalHeight / im.naturalWidth) : 0.4;
      syncStamp();
    };
    im.onerror = () => { sigAspect = 0.4; syncStamp(); };
    im.src = docSig;
    syncStamp();
    updateExportUI();
  }

  function findFormSig() {
    try {
      const raw = JSON.parse(localStorage.getItem(APP_STATE_KEY) || 'null');
      if (!raw) return '';
      if (raw.cuti && /^data:image\/png/.test(raw.cuti.paraf || '')) return raw.cuti.paraf;
      for (const r of Object.values(raw.rows || {})) {
        if (r && /^data:image\/png/.test(r.ttdKaryawan || '')) return r.ttdKaryawan;
      }
    } catch { /* abaikan */ }
    return '';
  }

  function renderSigUI() {
    const prev = $('#docsig-preview');
    if (docSig) prev.innerHTML = `<img src="${docSig}" alt="Tanda tangan kamu">`;
    else prev.innerHTML = '<span class="docsig-empty">Belum ada paraf &mdash; gambar tanda tanganmu dulu.</span>';
    $('#btn-docsig').textContent = docSig ? 'Ganti tanda tangan' : 'Tanda tangani di sini';
    $('#btn-docsig-del').hidden = !docSig;
    $('#btn-docsig-form').hidden = !formSig;
    updateExportUI();
  }

  /* ===================== Stamp (paraf di atas dokumen) ===================== */
  function syncStamp() {
    if (!doc || !doc.pages.length) { stampEl.remove(); return; }
    const page = doc.pages[doc.active];
    if (!page) return;
    if (docSig) {
      if (stampEl.parentElement !== page.el) page.el.appendChild(stampEl);
      stampEl.hidden = false;
      const img = stampEl.querySelector('img');
      if (img.getAttribute('src') !== docSig) img.src = docSig;
    } else {
      stampEl.hidden = true;
      stampEl.remove();
    }
    doc.pages.forEach((p, i) => p.el.classList.toggle('is-active', i === doc.active));
    const el = page.el;
    const W = el.clientWidth || 1;
    const H = el.clientHeight || 1;
    const aspect = sigAspect || 0.4;
    stamp.fw = Math.min(0.85, Math.max(0.03, stamp.fw));
    const fh = (stamp.fw * W * aspect) / H;
    stamp.fx = Math.min(1 - stamp.fw, Math.max(0, stamp.fx));
    stamp.fy = Math.min(1 - fh, Math.max(0, stamp.fy));
    stampEl.style.left = (stamp.fx * 100).toFixed(3) + '%';
    stampEl.style.top = (stamp.fy * 100).toFixed(3) + '%';
    stampEl.style.width = (stamp.fw * 100).toFixed(3) + '%';
    const info = $('#doc-page-info');
    if (doc.pages.length > 1) info.textContent = `Paraf di halaman ${doc.active + 1} dari ${doc.pages.length} — ketuk halaman lain untuk memindahkan`;
    else info.textContent = 'Paraf ada di halaman ini — geser untuk memindahkan';
  }

  function initStampDrag() {
    stampEl.addEventListener('pointerdown', e => {
      if (!doc || !docSig) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      stampEl.setPointerCapture(e.pointerId);
      const el = doc.pages[doc.active].el;
      drag = { id: e.pointerId, x: e.clientX, y: e.clientY, fx: stamp.fx, fy: stamp.fy, w: el.clientWidth || 1, h: el.clientHeight || 1 };
    });
    stampEl.addEventListener('pointermove', e => {
      if (!drag || e.pointerId !== drag.id) return;
      e.preventDefault();
      stamp.fx = drag.fx + (e.clientX - drag.x) / drag.w;
      stamp.fy = drag.fy + (e.clientY - drag.y) / drag.h;
      syncStamp();
    });
    const endDrag = e => { if (drag && e.pointerId === drag.id) drag = null; };
    stampEl.addEventListener('pointerup', endDrag);
    stampEl.addEventListener('pointercancel', endDrag);

    $('#doc-view').addEventListener('click', e => {
      if (!doc || !doc.pages.length) return;
      if (e.target.closest('.doc-stamp')) return;
      const sheet = e.target.closest('.doc-sheet');
      if (!sheet) return;
      const idx = doc.pages.findIndex(p => p.el === sheet);
      if (idx < 0 || idx === doc.active) return;
      doc.active = idx;
      syncStamp();
    });
  }

  /* ===================== Import file ===================== */
  function clearDoc() {
    doc = null;
    lastOut = null;
    drag = null;
    stampEl.remove();
    stampEl.hidden = true;
    $('#doc-view').innerHTML = '';
    $('#card-pos').hidden = true;
    $('#doc-export').hidden = true;
    $('#doc-info').textContent = '';
  }

  async function loadPdfDoc(file, bytes) {
    const pdf = await pdfjsLib.getDocument({
      data: bytes.slice(0),
      standardFontDataUrl: 'vendor/standard_fonts/'
    }).promise;
    const total = pdf.numPages;
    const n = Math.min(total, MAX_PDF_PAGES);
    const pages = [];
    for (let i = 1; i <= n; i++) {
      const page = await pdf.getPage(i);
      const vp = page.getViewport({ scale: 1.6 });
      const canvas = document.createElement('canvas');
      canvas.width = Math.floor(vp.width);
      canvas.height = Math.floor(vp.height);
      const sheet = document.createElement('div');
      sheet.className = 'doc-sheet doc-pdf';
      sheet.dataset.page = String(i - 1);
      sheet.appendChild(canvas);
      $('#doc-view').appendChild(sheet);
      pages.push({ el: sheet });
      await page.render({ canvasContext: canvas.getContext('2d'), viewport: vp }).promise;
    }
    try { await pdf.destroy(); } catch { /* abaikan */ }
    doc = {
      kind: 'pdf', name: file.name, base: baseName(file.name), bytes,
      pages, active: 0,
      info: `${n} halaman` + (total > n ? ` (menampilkan ${n} dari ${total})` : '')
    };
  }

  async function loadImageDoc(file) {
    const dataUrl = await readDataUrl(file);
    const im = await loadImage(dataUrl);
    const sheet = document.createElement('div');
    sheet.className = 'doc-sheet doc-image';
    sheet.dataset.page = '0';
    const imgEl = document.createElement('img');
    imgEl.alt = file.name;
    imgEl.src = dataUrl;
    sheet.appendChild(imgEl);
    $('#doc-view').appendChild(sheet);
    const isJpg = /jpe?g$/i.test(file.name) || file.type === 'image/jpeg';
    doc = {
      kind: 'image', name: file.name, base: baseName(file.name), dataUrl,
      outExt: isJpg ? 'jpg' : 'png', outMime: isJpg ? 'image/jpeg' : 'image/png',
      pages: [{ el: sheet }], active: 0,
      info: `${im.naturalWidth} × ${im.naturalHeight} px`
    };
  }

  async function loadDocxDoc(file) {
    const ab = await file.arrayBuffer();
    let res;
    try {
      res = await mammoth.convertToHtml({ arrayBuffer: ab });
    } catch {
      throw new Error('File Word tidak bisa dibaca. Coba simpan ulang sebagai .docx atau PDF, lalu import lagi.');
    }
    const html = sanitizeHtml(res.value || '');
    if (!html.trim()) throw new Error('Isi file Word kosong atau tidak dikenali.');
    const sheet = document.createElement('div');
    sheet.className = 'doc-sheet doc-flow';
    sheet.dataset.page = '0';
    sheet.innerHTML = `<div class="doc-docx"><div class="docx-body">${html}</div></div>`;
    $('#doc-view').appendChild(sheet);
    doc = {
      kind: 'docx', name: file.name, base: baseName(file.name),
      pages: [{ el: sheet }], active: 0,
      info: 'dokumen Word (tampilan disederhanakan)'
    };
  }

  function sheetTableHtml(ws) {
    const raw = XLSX.utils.sheet_to_html(ws);
    const parsed = new DOMParser().parseFromString(raw, 'text/html');
    parsed.body.querySelectorAll('script,style').forEach(n => n.remove());
    parsed.body.querySelectorAll('*').forEach(el => {
      [...el.attributes].forEach(a => { if (a.name.toLowerCase().startsWith('on')) el.removeAttribute(a.name); });
    });
    return parsed.body.innerHTML;
  }

  async function loadSheetDoc(file) {
    const ab = await file.arrayBuffer();
    let wb;
    try {
      wb = XLSX.read(new Uint8Array(ab), { type: 'array' });
    } catch {
      throw new Error('File Excel/CSV tidak bisa dibaca. Coba simpan ulang sebagai .xlsx atau PDF, lalu import lagi.');
    }
    const names = wb.SheetNames || [];
    if (!names.length) throw new Error('File Excel kosong.');
    const pages = [];
    names.forEach((nm, i) => {
      const sheet = document.createElement('div');
      sheet.className = 'doc-sheet doc-flow';
      sheet.dataset.page = String(i);
      const label = names.length > 1 ? `<p class="doc-sheet-label">Sheet: ${esc(nm)}</p>` : '';
      sheet.innerHTML = `<div class="doc-xlsx">${label}<div class="xlsx-scroll">${sheetTableHtml(wb.Sheets[nm])}</div></div>`;
      $('#doc-view').appendChild(sheet);
      pages.push({ el: sheet });
    });
    doc = {
      kind: 'sheet', name: file.name, base: baseName(file.name),
      pages, active: 0,
      info: names.length > 1 ? `${names.length} sheet (tampilan disederhanakan)` : 'tabel Excel/CSV (tampilan disederhanakan)'
    };
  }

  async function importFile(file) {
    const name = file.name || 'dokumen';
    const ext = (name.split('.').pop() || '').toLowerCase();
    clearDoc();
    setMsg('Memuat ' + name + '…', 'info');
    $('#btn-doc').disabled = true;
    try {
      if (ext === 'pdf' || file.type === 'application/pdf') {
        const bytes = await file.arrayBuffer();
        await loadPdfDoc(file, bytes);
      } else if (/^(png|jpe?g|webp)$/.test(ext) || /^image\/(png|jpeg|webp)$/.test(file.type || '')) {
        await loadImageDoc(file);
      } else if (ext === 'docx') {
        await loadDocxDoc(file);
      } else if (ext === 'xlsx' || ext === 'xls' || ext === 'csv') {
        await loadSheetDoc(file);
      } else if (ext === 'doc') {
        throw new Error('Format .doc (Word lama) belum bisa dibaca langsung. Simpan dulu sebagai .docx atau PDF, lalu import lagi.');
      } else if (ext === 'ppt' || ext === 'pptx') {
        throw new Error('PowerPoint belum didukung. Simpan dulu sebagai PDF, lalu import PDF-nya.');
      } else {
        throw new Error('Format .' + ext + ' belum didukung. Gunakan PDF, gambar, Word (.docx), Excel (.xlsx/.xls), atau CSV.');
      }
      doc.name = name;
      $('#doc-info').textContent = `${name} • ${fmtSize(file.size)} • ${doc.info}`;
      setMsg('');
      stamp = { ...DEFAULT_STAMP };
      const sizePct = Math.round(stamp.fw * 100);
      $('#in-doc-size').value = String(sizePct);
      $('#doc-size-val').textContent = sizePct + '%';
      $('#in-doc-out').value = defaultOutName();
      $('#card-pos').hidden = false;
      $('#doc-export').hidden = false;
      syncStamp();
      updateExportUI();
    } catch (err) {
      clearDoc();
      setMsg(err && err.message ? err.message : 'File gagal dibaca.', 'err');
    } finally {
      $('#btn-doc').disabled = false;
    }
  }

  /* ===================== Import hasil Scan Dokumen (sessionStorage) ===================== */
  function loadScanHandoff() {
    let data = null;
    try {
      const raw = sessionStorage.getItem(SCAN_KEY);
      if (!raw) return;
      sessionStorage.removeItem(SCAN_KEY);
      data = JSON.parse(raw);
    } catch { return; }
    const pages = data && Array.isArray(data.pages)
      ? data.pages.filter(u => typeof u === 'string' && /^data:image\/(jpeg|jpg|png);base64,/i.test(u))
      : [];
    if (!pages.length) return;
    clearDoc();
    const base = baseName(String(data.name || 'Scan Dokumen')) || 'Scan Dokumen';
    const sheets = [];
    pages.forEach((dataUrl, i) => {
      const sheet = document.createElement('div');
      sheet.className = 'doc-sheet doc-image';
      sheet.dataset.page = String(i);
      const img = document.createElement('img');
      img.alt = 'Scan halaman ' + (i + 1);
      img.src = dataUrl;
      sheet.appendChild(img);
      $('#doc-view').appendChild(sheet);
      sheets.push({ el: sheet, dataUrl });
    });
    doc = {
      kind: 'scan', name: base + '.pdf', base,
      pages: sheets, active: 0,
      info: `${pages.length} halaman hasil scan`
    };
    $('#doc-info').textContent = `Scan Dokumen • ${pages.length} halaman • ketuk halaman untuk memilih tempat paraf`;
    stamp = { ...DEFAULT_STAMP };
    const sizePct = Math.round(stamp.fw * 100);
    $('#in-doc-size').value = String(sizePct);
    $('#doc-size-val').textContent = sizePct + '%';
    $('#in-doc-out').value = defaultOutName();
    $('#card-pos').hidden = false;
    $('#doc-export').hidden = false;
    syncStamp();
    updateExportUI();
    setMsg('Dokumen scan dimuat. Geser paraf ke posisi yang diinginkan, lalu unduh PDF.', 'info');
  }

  /* ===================== Ekspor hasil ===================== */
  function outExt() {
    if (!doc) return 'pdf';
    if (doc.kind === 'image') return doc.outExt;
    return 'pdf';
  }

  function defaultOutName() {
    return `${doc ? doc.base : 'dokumen'} - paraf.${outExt()}`;
  }

  function outName() {
    const ext = outExt();
    let v = ($('#in-doc-out').value || '').trim() || defaultOutName();
    v = v.replace(/[\\/:*?"<>|\r\n]+/g, ' ').trim();
    if (!new RegExp('\\.' + ext + '$', 'i').test(v)) v += '.' + ext;
    return v;
  }

  function updateExportUI() {
    const btn = $('#btn-doc-export');
    const share = $('#btn-doc-share');
    if (!doc) { btn.disabled = true; share.hidden = true; return; }
    const flow = doc.kind === 'docx' || doc.kind === 'sheet';
    btn.textContent = flow ? 'Cetak / Simpan PDF' : (doc.kind === 'image' ? 'Unduh Gambar' : 'Unduh PDF');
    btn.disabled = !docSig || busy;
    const canShare = !flow && !!(navigator.canShare && navigator.share);
    share.hidden = !canShare;
    share.disabled = !docSig || busy;
  }

  async function exportPdfBlob() {
    const pdfDoc = await PDFLib.PDFDocument.load(doc.bytes);
    const pages = pdfDoc.getPages();
    const page = pages[doc.active] || pages[0];
    const { width: pw, height: ph } = page.getSize();
    const png = await pdfDoc.embedPng(dataUrlToU8(docSig));
    const w = stamp.fw * pw;
    const h = w * (png.height / png.width);
    const x = stamp.fx * pw;
    const y = ph - stamp.fy * ph - h;
    page.drawImage(png, { x, y, width: w, height: h });
    const out = await pdfDoc.save();
    return new Blob([out], { type: 'application/pdf' });
  }

  async function exportScanPdfBlob() {
    const pdfDoc = await PDFLib.PDFDocument.create();
    const pw = 595.28, ph = 841.89, margin = 12;
    const png = await pdfDoc.embedPng(dataUrlToU8(docSig));
    let target = null;
    for (let i = 0; i < doc.pages.length; i++) {
      const dataUrl = doc.pages[i].dataUrl;
      const u8 = dataUrlToU8(dataUrl);
      const img = /^data:image\/png/i.test(dataUrl) ? await pdfDoc.embedPng(u8) : await pdfDoc.embedJpg(u8);
      const page = pdfDoc.addPage([pw, ph]);
      const s = Math.min((pw - margin * 2) / img.width, (ph - margin * 2) / img.height);
      const w = img.width * s, h = img.height * s;
      page.drawImage(img, { x: (pw - w) / 2, y: (ph - h) / 2, width: w, height: h });
      if (i === doc.active) target = page;
    }
    if (target) {
      const w = stamp.fw * pw;
      const h = w * (png.height / png.width);
      const x = stamp.fx * pw;
      const y = ph - stamp.fy * ph - h;
      target.drawImage(png, { x, y, width: w, height: h });
    }
    const out = await pdfDoc.save();
    return new Blob([out], { type: 'application/pdf' });
  }

  async function buildOutBlob() {
    if (doc.kind === 'scan') return exportScanPdfBlob();
    if (doc.kind === 'pdf') return exportPdfBlob();
    return exportImageBlob();
  }

  async function exportImageBlob() {
    const base = await loadImage(doc.dataUrl);
    const W = base.naturalWidth || base.width;
    const H = base.naturalHeight || base.height;
    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    const ctx = c.getContext('2d');
    ctx.drawImage(base, 0, 0, W, H);
    const sig = await loadImage(docSig);
    const w = stamp.fw * W;
    const h = w * (sig.naturalHeight / sig.naturalWidth);
    ctx.drawImage(sig, stamp.fx * W, stamp.fy * H, w, h);
    return await new Promise((res, rej) => {
      c.toBlob(b => b ? res(b) : rej(new Error('Gagal membuat gambar')), doc.outMime, 0.92);
    });
  }

  function downloadBlob(blob, name) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 8000);
  }

  async function onExportClick() {
    if (!doc || !docSig || busy) return;
    if (doc.kind === 'docx' || doc.kind === 'sheet') {
      document.title = outName();
      window.print();
      return;
    }
    busy = true;
    updateExportUI();
    setMsg('Membuat file hasil…', 'info');
    try {
      const blob = await buildOutBlob();
      const name = outName();
      lastOut = { blob, name, mime: doc.kind === 'image' ? doc.outMime : 'application/pdf' };
      downloadBlob(blob, name);
      setMsg('File tersimpan: ' + name, 'info');
    } catch (err) {
      const msg = err && /encrypt/i.test(String(err.message || ''))
        ? 'PDF ini terkunci/terenkripsi, jadi belum bisa diparaf. Buka dulu di aplikasi PDF tanpa kata sandi lalu simpan ulang.'
        : 'Gagal membuat file: ' + (err && err.message ? err.message : 'coba lagi');
      setMsg(msg, 'err');
    } finally {
      busy = false;
      updateExportUI();
    }
  }

  async function onShareClick() {
    if (!doc || !docSig || busy) return;
    busy = true;
    updateExportUI();
    try {
      const blob = await buildOutBlob();
      const name = outName();
      const file = new File([blob], name, { type: lastOut ? lastOut.mime : (doc.kind === 'image' ? doc.outMime : 'application/pdf') });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], title: name });
      } else {
        downloadBlob(blob, name);
        setMsg('File tersimpan: ' + name, 'info');
      }
    } catch (err) {
      if (!err || err.name !== 'AbortError') setMsg('Gagal membagikan file: ' + (err && err.message ? err.message : 'coba lagi'), 'err');
    } finally {
      busy = false;
      updateExportUI();
    }
  }

  /* ===================== Init ===================== */
  function init() {
    pdfjsLib.GlobalWorkerOptions.workerSrc = 'vendor/pdf.worker.min.js';

    try { docSig = localStorage.getItem(DOCSIG_KEY) || ''; } catch { docSig = ''; }
    formSig = findFormSig();

    renderSigUI();
    if (docSig) {
      const im = new Image();
      im.onload = () => { sigAspect = im.naturalWidth ? (im.naturalHeight / im.naturalWidth) : 0.4; syncStamp(); };
      im.src = docSig;
    }

    $('#btn-docsig').addEventListener('click', openSigModal);
    $('#btn-docsig-del').addEventListener('click', deleteDocSig);
    $('#btn-docsig-form').addEventListener('click', () => {
      if (!formSig) return;
      setDocSig(formSig);
      try { localStorage.setItem(DOCSIG_KEY, docSig); } catch { /* abaikan */ }
      renderSigUI();
    });

    $('#btn-doc').addEventListener('click', () => $('#in-doc').click());
    $('#in-doc').addEventListener('change', e => {
      const f = (e.target.files || [])[0];
      e.target.value = '';
      if (f) importFile(f);
    });

    $('#in-doc-size').addEventListener('input', e => {
      stamp.fw = Number(e.target.value) / 100;
      $('#doc-size-val').textContent = e.target.value + '%';
      syncStamp();
    });

    $('#btn-doc-export').addEventListener('click', onExportClick);
    $('#btn-doc-share').addEventListener('click', onShareClick);

    initSigPad();
    initStampDrag();

    document.addEventListener('keydown', e => {
      if (e.key === 'Escape' && !$('#sig-modal').hidden) closeSigModal();
    });

    window.addEventListener('resize', () => { if (doc) syncStamp(); });

    loadScanHandoff();
  }

  init();
})();
