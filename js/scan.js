/* Scan Dokumen: multi-halaman -> 1 PDF, crop/putar manual, filter & auto level.
   Semua diproses lokal di browser (canvas), tidak ada upload. */
(function () {
  'use strict';

  const $ = (sel, root = document) => root.querySelector(sel);

  const BULAN = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
  const MAX_ORIG = 2000;
  const MAX_OUT = 1600;
  const MAX_PREVIEW = 1000;
  const MIN_CROP = 0.08;
  const HANDOFF_KEY = 'form-lembur-scan-v1';

  let pages = [];      // { id, orig, rot, crop:{x,y,w,h}, filter, auto, final, w, h }
  let queue = [];      // item { orig, work } menunggu diatur
  let edit = null;     // state editor: { orig, work, page, rot, crop, filter, auto }
  let nextId = 1;
  let busy = false;
  let lastDefault = '';

  /* ---------- util ---------- */
  function clamp(v, lo, hi) { return Math.min(hi, Math.max(lo, v)); }

  function setMsg(text, type) {
    const el = $('#scan-msg');
    if (!text) { el.hidden = true; el.textContent = ''; el.classList.remove('is-info'); return; }
    el.textContent = text;
    el.classList.toggle('is-info', type === 'info');
    el.hidden = false;
  }

  function defaultName() {
    const d = new Date();
    return `Scan Dokumen - ${d.getDate()} ${BULAN[d.getMonth()]} ${d.getFullYear()}`;
  }

  function safeFileName(name) {
    return String(name || '')
      .replace(/\.pdf$/i, '')
      .replace(/[\\/:*?"<>|\r\n]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim() || 'Scan Dokumen';
  }

  function dataUrlToU8(dataUrl) {
    const bin = atob(dataUrl.split(',')[1] || '');
    const u8 = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
    return u8;
  }

  function loadImage(src) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('gambar tidak bisa dibaca'));
      img.src = src;
    });
  }

  function fileToDataUrl(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('gagal membaca file'));
      reader.readAsDataURL(file);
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
    setTimeout(() => URL.revokeObjectURL(url), 15000);
  }

  /* ---------- gambar: kerja, rotasi, filter ---------- */
  function workFromImage(img) {
    const scale = Math.min(1, MAX_ORIG / Math.max(img.width, img.height));
    const w = Math.max(1, Math.round(img.width * scale));
    const h = Math.max(1, Math.round(img.height * scale));
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);
    return c;
  }

  async function workFromOrig(origDataUrl) {
    return workFromImage(await loadImage(origDataUrl));
  }

  async function prepareFile(file) {
    if (!file || !/^image\//i.test(file.type || '')) throw new Error('bukan gambar');
    const dataUrl = await fileToDataUrl(file);
    const work = await workFromImage(await loadImage(dataUrl));
    return { orig: work.toDataURL('image/jpeg', 0.92), work };
  }

  function rotatedCanvas(src, rot, scale) {
    const swap = rot % 180 !== 0;
    const w = Math.max(1, Math.round((swap ? src.height : src.width) * scale));
    const h = Math.max(1, Math.round((swap ? src.width : src.height) * scale));
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);
    const dw = src.width * scale, dh = src.height * scale;
    ctx.save();
    ctx.translate(w / 2, h / 2);
    ctx.rotate((rot * Math.PI) / 180);
    ctx.drawImage(src, -dw / 2, -dh / 2, dw, dh);
    ctx.restore();
    return c;
  }

  function otsuLevel(hist, total) {
    let sum = 0;
    for (let i = 0; i < 256; i++) sum += i * hist[i];
    let sumB = 0, wB = 0, best = 0, thr = 127;
    for (let t = 0; t < 256; t++) {
      wB += hist[t];
      if (!wB) continue;
      const wF = total - wB;
      if (!wF) break;
      sumB += t * hist[t];
      const mB = sumB / wB, mF = (sum - sumB) / wF;
      const between = wB * wF * (mB - mF) * (mB - mF);
      if (between > best) { best = between; thr = t; }
    }
    return thr;
  }

  function applyFilter(canvas, filter, auto) {
    const ctx = canvas.getContext('2d');
    const w = canvas.width, h = canvas.height;
    if (w < 1 || h < 1) return;
    const imgData = ctx.getImageData(0, 0, w, h);
    const d = imgData.data;
    const n = w * h;
    const lut = new Uint8ClampedArray(256);
    for (let i = 0; i < 256; i++) lut[i] = i;

    if (auto) {
      const hist = new Uint32Array(256);
      for (let p = 0; p < d.length; p += 4) {
        hist[Math.round(0.299 * d[p] + 0.587 * d[p + 1] + 0.114 * d[p + 2])]++;
      }
      const cut = n * 0.02;
      let lo = 0, acc = 0;
      for (; lo < 255; lo++) { acc += hist[lo]; if (acc >= cut) break; }
      let hi = 255, accH = 0;
      for (; hi > 0; hi--) { accH += hist[hi]; if (accH >= cut) break; }
      if (hi - lo >= 24) {
        for (let i = 0; i < 256; i++) {
          lut[i] = i <= lo ? 0 : i >= hi ? 255 : Math.round(((i - lo) * 255) / (hi - lo));
        }
      }
    }

    if (filter === 'color') {
      for (let p = 0; p < d.length; p += 4) {
        d[p] = lut[d[p]]; d[p + 1] = lut[d[p + 1]]; d[p + 2] = lut[d[p + 2]];
      }
    } else if (filter === 'gray') {
      for (let p = 0; p < d.length; p += 4) {
        const v = lut[Math.round(0.299 * d[p] + 0.587 * d[p + 1] + 0.114 * d[p + 2])];
        d[p] = v; d[p + 1] = v; d[p + 2] = v;
      }
    } else {
      const mapped = new Uint32Array(256);
      const lum = (p) => lut[Math.round(0.299 * d[p] + 0.587 * d[p + 1] + 0.114 * d[p + 2])];
      for (let p = 0; p < d.length; p += 4) mapped[lum(p)]++;
      const thr = auto ? otsuLevel(mapped, n) : 128;
      for (let p = 0; p < d.length; p += 4) {
        const v = lum(p) > thr ? 255 : 0;
        d[p] = v; d[p + 1] = v; d[p + 2] = v;
      }
    }
    ctx.putImageData(imgData, 0, 0);
  }

  /* ---------- editor ---------- */
  function modalOpen() { return !$('#scan-modal').hidden; }

  function updateSub() {
    $('#sc-sub').textContent = queue.length
      ? `Masih ada ${queue.length} foto yang menunggu diatur.`
      : 'Geser kotak putih untuk memotong bagian kertas yang diinginkan.';
  }

  function positionCrop() {
    if (!edit) return;
    const el = $('#sc-crop');
    const c = edit.crop;
    el.style.left = (c.x * 100) + '%';
    el.style.top = (c.y * 100) + '%';
    el.style.width = (c.w * 100) + '%';
    el.style.height = (c.h * 100) + '%';
  }

  function updateFilterUI() {
    if (!edit) return;
    $('#sc-filters').querySelectorAll('button[data-filter]').forEach((b) => {
      b.classList.toggle('is-on', b.dataset.filter === edit.filter);
    });
    $('#sc-auto').checked = edit.auto;
  }

  function renderPreview() {
    if (!edit) return;
    const scale = Math.min(1, MAX_PREVIEW / Math.max(edit.work.width, edit.work.height));
    const prev = rotatedCanvas(edit.work, edit.rot, scale);
    applyFilter(prev, edit.filter, edit.auto);
    const c = $('#sc-canvas');
    c.width = prev.width;
    c.height = prev.height;
    c.getContext('2d').drawImage(prev, 0, 0);
    positionCrop();
  }

  function openEditor(item) {
    const page = item.page || null;
    edit = {
      orig: item.orig,
      work: item.work,
      page,
      rot: page ? page.rot : 0,
      crop: page ? { ...page.crop } : { x: 0, y: 0, w: 1, h: 1 },
      filter: page ? page.filter : 'color',
      auto: page ? page.auto : true,
    };
    setMsg('');
    $('#sc-title').textContent = page ? `Atur Halaman ${pages.indexOf(page) + 1}` : 'Atur Halaman Baru';
    updateSub();
    updateFilterUI();
    $('#scan-modal').hidden = false;
    renderPreview();
  }

  function closeEditor() {
    edit = null;
    $('#scan-modal').hidden = true;
  }

  function advanceQueue() {
    if (!edit && queue.length) {
      openEditor(queue.shift());
      return true;
    }
    return false;
  }

  function renderFinal(e) {
    const scale = Math.min(1, MAX_OUT / Math.max(e.work.width, e.work.height));
    const rotC = rotatedCanvas(e.work, e.rot, scale);
    const rw = rotC.width, rh = rotC.height;
    const sx = Math.round(e.crop.x * rw);
    const sy = Math.round(e.crop.y * rh);
    const sw = Math.max(8, Math.min(rw - sx, Math.round(e.crop.w * rw)));
    const sh = Math.max(8, Math.min(rh - sy, Math.round(e.crop.h * rh)));
    const out = document.createElement('canvas');
    out.width = sw; out.height = sh;
    const ctx = out.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, sw, sh);
    ctx.drawImage(rotC, sx, sy, sw, sh, 0, 0, sw, sh);
    applyFilter(out, e.filter, e.auto);
    return { dataUrl: out.toDataURL('image/jpeg', 0.85), w: sw, h: sh };
  }

  /* ---------- daftar halaman ---------- */
  function syncOutName(force) {
    const input = $('#in-scan-out');
    const d = defaultName();
    if (force || !input.value.trim() || input.value === lastDefault) input.value = d;
    lastDefault = d;
  }

  function renderPages() {
    const wrap = $('#scan-pages');
    wrap.innerHTML = '';
    pages.forEach((p, i) => {
      const item = document.createElement('div');
      item.className = 'scan-page-item';
      item.dataset.id = String(p.id);

      const thumb = document.createElement('div');
      thumb.className = 'scan-thumb';
      const img = document.createElement('img');
      img.src = p.final;
      img.alt = `Halaman ${i + 1}`;
      const num = document.createElement('span');
      num.className = 'scan-num';
      num.textContent = String(i + 1);
      thumb.append(img, num);

      const actions = document.createElement('div');
      actions.className = 'scan-page-actions';
      const mk = (key, label, title, disabled) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'btn-outline';
        if (key === 'scanDel') b.classList.add('scan-del');
        b.dataset[key] = String(p.id);
        b.textContent = label;
        b.title = title;
        b.disabled = !!disabled;
        b.setAttribute('aria-label', title);
        return b;
      };
      actions.append(
        mk('scanEdit', 'Edit', `Edit halaman ${i + 1}`),
        mk('scanUp', '\u2191', `Naikkan halaman ${i + 1}`, i === 0),
        mk('scanDown', '\u2193', `Turunkan halaman ${i + 1}`, i === pages.length - 1),
        mk('scanDel', 'Hapus', `Hapus halaman ${i + 1}`)
      );
      item.append(thumb, actions);
      wrap.appendChild(item);
    });
    const has = pages.length > 0;
    $('#card-pages').hidden = !has;
    $('#scan-export').hidden = !has;
    syncOutName(false);
  }

  async function editPage(page) {
    if (busy || edit) return;
    try {
      setMsg('');
      const work = await workFromOrig(page.orig);
      openEditor({ orig: page.orig, work, page });
    } catch (err) {
      setMsg('Halaman tidak bisa dibuka ulang. Coba hapus lalu scan lagi.', '');
    }
  }

  /* ---------- input foto ---------- */
  async function addFiles(files) {
    if (!files || !files.length || busy) return;
    busy = true;
    setMsg('Menyiapkan foto\u2026', 'info');
    let failed = 0;
    for (const f of files) {
      try {
        queue.push(await prepareFile(f));
      } catch (err) {
        failed++;
      }
    }
    busy = false;
    if (failed) setMsg(`${failed} file dilewati karena bukan gambar yang bisa dibaca.`, '');
    if (!edit && !modalOpen() && queue.length) {
      openEditor(queue.shift());
    }
  }

  /* ---------- ekspor ---------- */
  async function buildPdfBlob() {
    const pdfDoc = await PDFLib.PDFDocument.create();
    const pw = 595.28, ph = 841.89, margin = 12;
    for (const p of pages) {
      const u8 = dataUrlToU8(p.final);
      const img = /^data:image\/png/i.test(p.final) ? await pdfDoc.embedPng(u8) : await pdfDoc.embedJpg(u8);
      const pg = pdfDoc.addPage([pw, ph]);
      const scale = Math.min((pw - margin * 2) / img.width, (ph - margin * 2) / img.height);
      const w = img.width * scale;
      const h = img.height * scale;
      pg.drawImage(img, { x: (pw - w) / 2, y: (ph - h) / 2, width: w, height: h });
    }
    const bytes = await pdfDoc.save();
    return new Blob([bytes], { type: 'application/pdf' });
  }

  async function onDownloadPdf() {
    if (!pages.length) return;
    const btn = $('#btn-scan-pdf');
    if (btn.disabled) return;
    const label = btn.textContent;
    btn.disabled = true;
    btn.textContent = 'Menyiapkan PDF\u2026';
    setMsg('');
    try {
      await new Promise((r) => setTimeout(r, 30));
      const blob = await buildPdfBlob();
      downloadBlob(blob, safeFileName($('#in-scan-out').value) + '.pdf');
      setMsg(`PDF ${pages.length} halaman berhasil dibuat. Cek folder Download.`, 'info');
    } catch (err) {
      setMsg('Gagal membuat PDF. Coba kurangi jumlah halaman lalu unduh lagi.', '');
    }
    btn.disabled = false;
    btn.textContent = label;
  }

  function onSendToParaf() {
    if (!pages.length) return;
    const payload = {
      name: safeFileName($('#in-scan-out').value) + '.pdf',
      pages: pages.map((p) => p.final),
    };
    try {
      sessionStorage.setItem(HANDOFF_KEY, JSON.stringify(payload));
    } catch (err) {
      setMsg('Halaman terlalu besar untuk dibawa sekaligus. Coba unduh PDF, atau kurangi jumlah halaman.', '');
      return;
    }
    location.href = 'paraf.html?from=scan';
  }

  /* ---------- event ---------- */
  function onRotate(dir) {
    if (!edit) return;
    edit.rot = (edit.rot + (dir > 0 ? 90 : 270)) % 360;
    edit.crop = { x: 0, y: 0, w: 1, h: 1 };
    renderPreview();
  }

  function cancelEdit() {
    if (!edit) return;
    closeEditor();
    if (!advanceQueue() && !pages.length) setMsg('');
  }

  function onCropPointerDown(e) {
    if (!edit) return;
    if (e.button !== undefined && e.button !== 0 && e.pointerType === 'mouse') return;
    const handle = e.target.closest ? e.target.closest('.sc-handle') : null;
    const mode = handle ? handle.dataset.handle : 'move';
    const stage = $('#sc-stage').getBoundingClientRect();
    if (!stage.width || !stage.height) return;
    const el = $('#sc-crop');
    const c0 = { ...edit.crop };
    const sx = e.clientX, sy = e.clientY;
    e.preventDefault();
    try { el.setPointerCapture(e.pointerId); } catch (err) { /* noop */ }

    const onMove = (ev) => {
      const dx = (ev.clientX - sx) / stage.width;
      const dy = (ev.clientY - sy) / stage.height;
      const left0 = c0.x, top0 = c0.y, right0 = c0.x + c0.w, bottom0 = c0.y + c0.h;
      let left = left0, top = top0, right = right0, bottom = bottom0;
      if (mode === 'move') {
        left = clamp(left0 + dx, 0, 1 - c0.w);
        top = clamp(top0 + dy, 0, 1 - c0.h);
        right = left + c0.w;
        bottom = top + c0.h;
      } else {
        if (mode.indexOf('w') >= 0) left = clamp(left0 + dx, 0, right0 - MIN_CROP);
        if (mode.indexOf('e') >= 0) right = clamp(right0 + dx, left0 + MIN_CROP, 1);
        if (mode.indexOf('n') >= 0) top = clamp(top0 + dy, 0, bottom0 - MIN_CROP);
        if (mode.indexOf('s') >= 0) bottom = clamp(bottom0 + dy, top0 + MIN_CROP, 1);
      }
      edit.crop = { x: left, y: top, w: right - left, h: bottom - top };
      positionCrop();
    };
    const onUp = (ev) => {
      el.removeEventListener('pointermove', onMove);
      el.removeEventListener('pointerup', onUp);
      el.removeEventListener('pointercancel', onUp);
      try { el.releasePointerCapture(ev.pointerId); } catch (err) { /* noop */ }
    };
    el.addEventListener('pointermove', onMove);
    el.addEventListener('pointerup', onUp);
    el.addEventListener('pointercancel', onUp);
  }

  function init() {
    syncOutName(true);
    renderPages();

    $('#btn-scan-cam').addEventListener('click', () => $('#in-scan-cam').click());
    $('#btn-scan-gal').addEventListener('click', () => $('#in-scan-gal').click());

    const onPick = (e) => {
      const list = Array.from(e.target.files || []);
      e.target.value = '';
      addFiles(list);
    };
    $('#in-scan-cam').addEventListener('change', onPick);
    $('#in-scan-gal').addEventListener('change', onPick);

    $('#scan-pages').addEventListener('click', (e) => {
      const btn = e.target.closest ? e.target.closest('button') : null;
      if (!btn || btn.disabled) return;
      const id = Number(btn.dataset.scanEdit || btn.dataset.scanUp || btn.dataset.scanDown || btn.dataset.scanDel || 0);
      const i = pages.findIndex((p) => p.id === id);
      if (i < 0) return;
      if (btn.dataset.scanEdit) { editPage(pages[i]); return; }
      if (btn.dataset.scanUp && i > 0) {
        const tmp = pages[i - 1]; pages[i - 1] = pages[i]; pages[i] = tmp;
        setMsg('');
      } else if (btn.dataset.scanDown && i < pages.length - 1) {
        const tmp = pages[i + 1]; pages[i + 1] = pages[i]; pages[i] = tmp;
        setMsg('');
      } else if (btn.dataset.scanDel) {
        pages.splice(i, 1);
        setMsg('');
      }
      renderPages();
    });

    $('#btn-scan-pdf').addEventListener('click', onDownloadPdf);
    $('#btn-scan-to-paraf').addEventListener('click', onSendToParaf);

    $('#sc-rot-l').addEventListener('click', () => onRotate(-1));
    $('#sc-rot-r').addEventListener('click', () => onRotate(1));
    $('#sc-crop-reset').addEventListener('click', () => {
      if (!edit) return;
      edit.crop = { x: 0, y: 0, w: 1, h: 1 };
      positionCrop();
    });
    $('#sc-filters').addEventListener('click', (e) => {
      const btn = e.target.closest ? e.target.closest('button[data-filter]') : null;
      if (!btn || !edit) return;
      edit.filter = btn.dataset.filter;
      updateFilterUI();
      renderPreview();
    });
    $('#sc-auto').addEventListener('change', (e) => {
      if (!edit) return;
      edit.auto = e.target.checked;
      renderPreview();
    });
    $('#sc-crop').addEventListener('pointerdown', onCropPointerDown);
    $('#sc-cancel').addEventListener('click', cancelEdit);
    $('#scan-backdrop').addEventListener('click', cancelEdit);
    $('#sc-save').addEventListener('click', () => {
      if (!edit) return;
      const res = renderFinal(edit);
      const data = {
        orig: edit.orig,
        rot: edit.rot,
        crop: { ...edit.crop },
        filter: edit.filter,
        auto: edit.auto,
        final: res.dataUrl,
        w: res.w,
        h: res.h,
      };
      const wasEdit = !!edit.page;
      if (edit.page) Object.assign(edit.page, data);
      else pages.push({ id: nextId++, ...data });
      closeEditor();
      renderPages();
      if (!advanceQueue() && !wasEdit) {
        setMsg(`${pages.length} halaman siap. Atur urutan atau edit, lalu unduh PDF.`, 'info');
      }
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && modalOpen()) {
        e.preventDefault();
        cancelEdit();
      }
    });
  }

  init();
})();
