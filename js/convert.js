(function () {
  'use strict';

  const $ = (sel) => document.querySelector(sel);
  const MAX_PDF_PAGES = 40;
  const A4 = { w: 595.28, h: 841.89 };
  const TXT = PDFLib.rgb(0.08, 0.1, 0.14);

  const KINDS = {
    pdf: { label: 'PDF', targets: ['xlsx', 'docx', 'jpg'] },
    docx: { label: 'Word (.docx)', targets: ['pdf'] },
    sheet: { label: 'Excel/CSV', targets: ['pdf', 'csv'] },
    image: { label: 'Gambar', targets: ['pdf'] }
  };

  const TARGETS = {
    pdf: { ext: 'pdf', label: 'PDF (.pdf)', desc: 'Dokumen siap cetak & simpan, ukuran A4.' },
    xlsx: { ext: 'xlsx', label: 'Excel (.xlsx)', desc: 'Teks & tabel dari PDF jadi sheet Excel.' },
    docx: { ext: 'docx', label: 'Word (.docx)', desc: 'Teks PDF jadi paragraf Word yang bisa diedit.' },
    csv: { ext: 'csv', label: 'CSV (.csv)', desc: 'Sheet pertama dijadikan file CSV.' },
    jpg: { ext: 'jpg', label: 'Gambar JPG', desc: 'Satu file JPG untuk tiap halaman PDF.' }
  };

  let state = { file: null, kind: null, base: '', target: null };
  let busy = false;
  let lastDefault = '';
  let jpgResults = null;

  /* ---------- util ---------- */
  function userErr(msg) {
    const e = new Error(msg);
    e.friendly = true;
    return e;
  }

  function setMsg(text, type) {
    const el = $('#conv-msg');
    if (!text) { el.hidden = true; el.textContent = ''; el.classList.remove('is-info'); return; }
    el.textContent = text;
    el.classList.toggle('is-info', type === 'info');
    el.hidden = false;
  }

  function friendlyError(err) {
    if (err && (err.name === 'PasswordException' || /password|encrypt/i.test(String(err.message || '')))) {
      return 'PDF ini terkunci/terenkripsi, jadi belum bisa dikonversi. Buka dulu di aplikasi PDF tanpa kata sandi lalu simpan ulang.';
    }
    if (err && err.friendly) return err.message;
    return 'Gagal mengonversi file. Coba cek file-nya atau ulangi lagi.';
  }

  function fmtSize(n) {
    if (n < 1024) return n + ' B';
    if (n < 1024 * 1024) return (n / 1024).toFixed(0) + ' KB';
    return (n / 1024 / 1024).toFixed(1) + ' MB';
  }

  function sanitizeName(s) {
    return String(s || '').replace(/[\\/:*?"<>|\r\n]+/g, ' ').replace(/\s+/g, ' ').trim();
  }

  function pdfSafe(s) {
    return String(s == null ? '' : s)
      .replace(/[\u2018\u2019\u201A\u201B]/g, "'")
      .replace(/[\u201C\u201D\u201E\u201F]/g, '"')
      .replace(/[\u2013\u2014\u2212]/g, '-')
      .replace(/\u2026/g, '...')
      .replace(/[\u00A0\u2000-\u200B\u202F\u205F\u3000]/g, ' ')
      .replace(/\t/g, ' ')
      .replace(/[^\x20-\x7E\xA0-\xFF]/g, ' ')
      .replace(/\s+/g, ' ');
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

  function readFileDataUrl(file) {
    return new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result));
      r.onerror = () => reject(userErr('File tidak bisa dibaca.'));
      r.readAsDataURL(file);
    });
  }

  function loadImage(src) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(userErr('Gambar tidak bisa dibaca.'));
      img.src = src;
    });
  }

  /* ---------- text wrapping ---------- */
  function wrapPlain(text, font, size, maxW, maxLines) {
    const words = pdfSafe(text).trim().split(' ').filter(Boolean);
    const lines = [];
    let cur = '';
    for (const word of words) {
      const test = cur ? cur + ' ' + word : word;
      if (font.widthOfTextAtSize(test, size) <= maxW) { cur = test; continue; }
      if (cur) { lines.push(cur); cur = ''; }
      if (font.widthOfTextAtSize(word, size) <= maxW) { cur = word; continue; }
      let buf = '';
      for (const ch of word) {
        if (buf && font.widthOfTextAtSize(buf + ch, size) > maxW) { lines.push(buf); buf = ch; }
        else buf += ch;
      }
      cur = buf;
    }
    if (cur) lines.push(cur);
    if (!lines.length) lines.push('');
    if (maxLines && lines.length > maxLines) {
      const cut = lines.slice(0, maxLines);
      let last = cut[maxLines - 1];
      while (last && font.widthOfTextAtSize(last + '...', size) > maxW) last = last.slice(0, -1);
      cut[maxLines - 1] = last + '...';
      return cut;
    }
    return lines;
  }

  /* ---------- image -> PDF ---------- */
  async function imageToPdfBlob(file) {
    const dataUrl = await readFileDataUrl(file);
    const img = await loadImage(dataUrl);
    const iw = img.naturalWidth || img.width;
    const ih = img.naturalHeight || img.height;
    if (!iw || !ih) throw userErr('Gambar tidak bisa dibaca.');
    const scale = Math.min(1, 2400 / Math.max(iw, ih));
    const w = Math.max(1, Math.round(iw * scale));
    const h = Math.max(1, Math.round(ih * scale));
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);
    const jpgUrl = c.toDataURL('image/jpeg', 0.92);
    const pdfDoc = await PDFLib.PDFDocument.create();
    const emb = await pdfDoc.embedJpg(dataUrlToU8(jpgUrl));
    const pg = pdfDoc.addPage([A4.w, A4.h]);
    const margin = 12;
    const s = Math.min((A4.w - margin * 2) / emb.width, (A4.h - margin * 2) / emb.height);
    const dw = emb.width * s, dh = emb.height * s;
    pg.drawImage(emb, { x: (A4.w - dw) / 2, y: (A4.h - dh) / 2, width: dw, height: dh });
    return new Blob([await pdfDoc.save()], { type: 'application/pdf' });
  }

  /* ---------- Excel/CSV -> PDF ---------- */
  function addSheetToPdf({ pdfDoc, fonts, pages, name, rows, cols, showTitle }) {
    const landscape = cols >= 6;
    const W = landscape ? A4.h : A4.w;
    const H = landscape ? A4.w : A4.h;
    const M = 28;
    const usableW = W - M * 2;
    const fontSize = cols > 12 ? 5.5 : cols > 9 ? 6.5 : cols > 6 ? 7.5 : 8.5;
    const lineH = fontSize * 1.3;
    const pad = 3;
    const bottom = 26;
    const border = PDFLib.rgb(0.74, 0.77, 0.82);
    const headerFill = PDFLib.rgb(0.92, 0.945, 0.985);
    let page = null, y = 0;

    const newPage = () => {
      page = pdfDoc.addPage([W, H]);
      pages.push(page);
      y = H - M;
      if (showTitle) {
        page.drawText(pdfSafe('Sheet: ' + name), { x: M, y: y - 12, size: 11, font: fonts.bold, color: TXT });
        y -= 20;
      }
    };

    newPage();
    if (!rows.length || !cols) {
      page.drawText('(Sheet kosong)', { x: M, y: y - 10, size: 9, font: fonts.regular, color: TXT });
      return;
    }

    const weights = [];
    for (let c = 0; c < cols; c++) {
      let mx = 4;
      for (const r of rows) mx = Math.max(mx, Math.min(40, (r[c] || '').length));
      weights.push(mx);
    }
    const wsum = weights.reduce((a, b) => a + b, 0) || 1;
    const widths = weights.map(w => Math.max(22, (usableW * w) / wsum));
    const realSum = widths.reduce((a, b) => a + b, 0);
    if (realSum > usableW) {
      const k = usableW / realSum;
      for (let i = 0; i < widths.length; i++) widths[i] *= k;
    }
    const colX = [M];
    for (let c = 0; c < cols; c++) colX.push(colX[c] + widths[c]);

    const hasHeader = cols >= 2 && rows.length >= 1;

    const drawRow = (row, isHeader) => {
      const font = isHeader ? fonts.bold : fonts.regular;
      const wrapped = [];
      let maxLines = 1;
      for (let c = 0; c < cols; c++) {
        const lines = wrapPlain(row[c] || '', font, fontSize, widths[c] - pad * 2, 4);
        wrapped.push(lines);
        maxLines = Math.max(maxLines, lines.length);
      }
      const rowH = maxLines * lineH + pad * 2;
      if (y - rowH < bottom) {
        newPage();
        if (hasHeader && !isHeader) drawRow(rows[0], true);
      }
      const yTop = y;
      if (isHeader) {
        page.drawRectangle({ x: M, y: yTop - rowH, width: usableW, height: rowH, color: headerFill });
      }
      for (let c = 0; c < cols; c++) {
        const lines = wrapped[c];
        for (let li = 0; li < lines.length; li++) {
          const txt = lines[li];
          if (txt) {
            page.drawText(txt, {
              x: colX[c] + pad,
              y: yTop - pad - fontSize - li * lineH + 1.5,
              size: fontSize, font, color: TXT
            });
          }
        }
      }
      page.drawLine({ start: { x: M, y: yTop }, end: { x: M + usableW, y: yTop }, thickness: 0.5, color: border });
      page.drawLine({ start: { x: M, y: yTop - rowH }, end: { x: M + usableW, y: yTop - rowH }, thickness: 0.5, color: border });
      for (let c = 0; c <= cols; c++) {
        page.drawLine({ start: { x: colX[c], y: yTop }, end: { x: colX[c], y: yTop - rowH }, thickness: 0.5, color: border });
      }
      y -= rowH;
    };

    rows.forEach((r, i) => drawRow(r, hasHeader && i === 0));
  }

  async function sheetToPdfBlob(ab) {
    let wb;
    try {
      wb = XLSX.read(new Uint8Array(ab), { type: 'array' });
    } catch (e) {
      throw userErr('File Excel/CSV tidak bisa dibaca. Coba simpan ulang sebagai .xlsx, lalu convert lagi.');
    }
    const names = wb.SheetNames || [];
    if (!names.length) throw userErr('File Excel kosong.');
    const pdfDoc = await PDFLib.PDFDocument.create();
    const fonts = {
      regular: await pdfDoc.embedFont(PDFLib.StandardFonts.Helvetica),
      bold: await pdfDoc.embedFont(PDFLib.StandardFonts.HelveticaBold)
    };
    const pages = [];
    for (const nm of names) {
      const ws = wb.Sheets[nm];
      let rows = [];
      try {
        rows = XLSX.utils.sheet_to_json(ws, { header: 1, raw: false, defval: '', blankrows: false });
      } catch (e) { rows = []; }
      const clean = rows.map(r => (r || []).map(c => pdfSafe(c == null ? '' : c).trim()));
      while (clean.length && clean[clean.length - 1].every(c => !c)) clean.pop();
      let cols = 0;
      clean.forEach(r => { cols = Math.max(cols, r.length); });
      while (cols > 0 && clean.every(r => !(r[cols - 1] || ''))) cols--;
      clean.forEach(r => { while (r.length < cols) r.push(''); });
      addSheetToPdf({ pdfDoc, fonts, pages, name: nm, rows: clean, cols, showTitle: names.length > 1 });
    }
    const total = pages.length;
    pages.forEach((pg, i) => {
      const t = (i + 1) + ' / ' + total;
      const w = fonts.regular.widthOfTextAtSize(t, 7.5);
      pg.drawText(t, { x: (pg.getWidth() - w) / 2, y: 14, size: 7.5, font: fonts.regular, color: PDFLib.rgb(0.55, 0.58, 0.63) });
    });
    return new Blob([await pdfDoc.save()], { type: 'application/pdf' });
  }

  function sheetToCsv(ab) {
    let wb;
    try {
      wb = XLSX.read(new Uint8Array(ab), { type: 'array' });
    } catch (e) {
      throw userErr('File Excel/CSV tidak bisa dibaca. Coba simpan ulang sebagai .xlsx, lalu convert lagi.');
    }
    const names = wb.SheetNames || [];
    if (!names.length) throw userErr('File Excel kosong.');
    const first = names[0];
    const csv = XLSX.utils.sheet_to_csv(wb.Sheets[first]);
    return { csv, sheetName: first, sheetCount: names.length };
  }

  /* ---------- PDF text extraction (pdf.js) ---------- */
  async function loadPdf(ab) {
    try {
      return await pdfjsLib.getDocument({ data: ab.slice(0), standardFontDataUrl: 'vendor/standard_fonts/' }).promise;
    } catch (err) {
      if (err && (err.name === 'PasswordException' || /password/i.test(String(err.message || '')))) {
        throw userErr('PDF ini terkunci/terenkripsi, jadi belum bisa dikonversi. Buka dulu di aplikasi PDF tanpa kata sandi lalu simpan ulang.');
      }
      throw userErr('File PDF rusak atau tidak bisa dibaca.');
    }
  }

  function itemsToLines(items) {
    const clean = [];
    for (const it of items) {
      const str = String(it.str || '');
      if (!str.trim()) continue;
      const tr = it.transform || [1, 0, 0, 1, 0, 0];
      const h = Math.hypot(tr[2], tr[3]) || Math.abs(tr[3]) || 10;
      const x = tr[4];
      const y = tr[5];
      const w = typeof it.width === 'number' ? it.width : str.length * h * 0.5;
      clean.push({ str, x, y, w, h });
    }
    clean.sort((a, b) => b.y - a.y || a.x - b.x);
    const groups = [];
    for (const it of clean) {
      let placed = false;
      for (const g of groups) {
        const tol = Math.max(2.5, 0.5 * Math.min(g.h, it.h));
        if (Math.abs(g.y - it.y) <= tol) {
          g.items.push(it);
          g.h = Math.min(g.h, it.h);
          placed = true;
          break;
        }
      }
      if (!placed) groups.push({ y: it.y, h: it.h, items: [it] });
    }
    groups.sort((a, b) => b.y - a.y);
    const lines = [];
    for (const g of groups) {
      g.items.sort((a, b) => a.x - b.x);
      const cells = [];
      let cur = '';
      let prevEnd = null;
      for (const it of g.items) {
        if (prevEnd === null) { cur = it.str; }
        else {
          const gap = it.x - prevEnd;
          if (gap > g.h * 1.0) { cells.push(cur); cur = it.str; }
          else if (gap > g.h * 0.18) { cur += ' ' + it.str; }
          else cur += it.str;
        }
        prevEnd = it.x + it.w;
      }
      if (cur) cells.push(cur);
      const norm = cells.map(c => c.replace(/\s+/g, ' ').trim()).filter(Boolean);
      if (norm.length) lines.push({ cells: norm, y: g.y, h: g.h });
    }
    return lines;
  }

  async function extractPdfText(ab) {
    const pdf = await loadPdf(ab);
    const total = pdf.numPages;
    const n = Math.min(total, MAX_PDF_PAGES);
    const pages = [];
    try {
      for (let i = 1; i <= n; i++) {
        const page = await pdf.getPage(i);
        const tc = await page.getTextContent();
        pages.push({ lines: itemsToLines(tc.items || []) });
      }
    } finally {
      try { await pdf.destroy(); } catch (e) { /* noop */ }
    }
    return { pages, total, rendered: n };
  }

  const NO_TEXT_MSG = 'PDF ini tidak berisi teks yang bisa diambil (mungkin hasil scan/foto). Untuk PDF hasil scan, pakai menu Scan Dokumen atau convert ke JPG.';

  /* ---------- PDF -> XLSX ---------- */
  async function pdfToXlsxBlob(ab) {
    const data = await extractPdfText(ab);
    const rows = [];
    for (const pg of data.pages) {
      for (const ln of pg.lines) {
        const r = ln.cells.slice();
        while (r.length && !r[r.length - 1]) r.pop();
        if (r.length) rows.push(r);
      }
    }
    if (!rows.length) throw userErr(NO_TEXT_MSG);
    const ws = XLSX.utils.aoa_to_sheet(rows);
    const colW = [];
    rows.forEach(r => r.forEach((v, c) => { colW[c] = Math.max(colW[c] || 0, String(v).length); }));
    ws['!cols'] = colW.map(w => ({ wch: Math.min(60, Math.max(8, w + 2)) }));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Hasil');
    const out = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
    return new Blob([out], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  }

  /* ---------- minimal DOCX writer (stored zip) ---------- */
  let CRC_TABLE = null;
  function crc32(u8) {
    if (!CRC_TABLE) {
      CRC_TABLE = new Uint32Array(256);
      for (let n = 0; n < 256; n++) {
        let c = n;
        for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
        CRC_TABLE[n] = c >>> 0;
      }
    }
    let crc = 0xFFFFFFFF;
    for (let i = 0; i < u8.length; i++) crc = CRC_TABLE[(crc ^ u8[i]) & 0xFF] ^ (crc >>> 8);
    return (crc ^ 0xFFFFFFFF) >>> 0;
  }

  function zipStore(files) {
    const enc = new TextEncoder();
    const parts = [];
    const central = [];
    let offset = 0;
    const now = new Date();
    const dosTime = ((now.getHours() & 31) << 11) | ((now.getMinutes() & 63) << 5) | ((now.getSeconds() >> 1) & 31);
    const dosDate = (((now.getFullYear() - 1980) & 127) << 9) | (((now.getMonth() + 1) & 15) << 5) | (now.getDate() & 31);
    for (const f of files) {
      const name = enc.encode(f.name);
      const data = typeof f.data === 'string' ? enc.encode(f.data) : f.data;
      const crc = crc32(data);
      const lh = new DataView(new ArrayBuffer(30));
      lh.setUint32(0, 0x04034b50, true);
      lh.setUint16(4, 20, true);
      lh.setUint16(6, 0x0800, true);
      lh.setUint16(8, 0, true);
      lh.setUint16(10, dosTime, true);
      lh.setUint16(12, dosDate, true);
      lh.setUint32(14, crc, true);
      lh.setUint32(18, data.length, true);
      lh.setUint32(22, data.length, true);
      lh.setUint16(26, name.length, true);
      lh.setUint16(28, 0, true);
      parts.push(new Uint8Array(lh.buffer), name, data);
      const ch = new DataView(new ArrayBuffer(46));
      ch.setUint32(0, 0x02014b50, true);
      ch.setUint16(4, 20, true);
      ch.setUint16(6, 20, true);
      ch.setUint16(8, 0x0800, true);
      ch.setUint16(10, 0, true);
      ch.setUint16(12, dosTime, true);
      ch.setUint16(14, dosDate, true);
      ch.setUint32(16, crc, true);
      ch.setUint32(20, data.length, true);
      ch.setUint32(24, data.length, true);
      ch.setUint16(28, name.length, true);
      ch.setUint16(30, 0, true);
      ch.setUint16(32, 0, true);
      ch.setUint16(34, 0, true);
      ch.setUint16(36, 0, true);
      ch.setUint32(38, 0, true);
      ch.setUint32(42, offset, true);
      central.push(new Uint8Array(ch.buffer), name);
      offset += 30 + name.length + data.length;
    }
    const cdStart = offset;
    let cdSize = 0;
    for (const c of central) cdSize += c.length;
    const eocd = new DataView(new ArrayBuffer(22));
    eocd.setUint32(0, 0x06054b50, true);
    eocd.setUint16(4, 0, true);
    eocd.setUint16(6, 0, true);
    eocd.setUint16(8, files.length, true);
    eocd.setUint16(10, files.length, true);
    eocd.setUint32(12, cdSize, true);
    eocd.setUint32(16, cdStart, true);
    eocd.setUint16(20, 0, true);
    return new Blob([...parts, ...central, new Uint8Array(eocd.buffer)], {
      type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    });
  }

  function xmlEsc(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function buildDocx(paras) {
    const body = paras.map(p => {
      if (!p) return '<w:p/>';
      return '<w:p><w:r><w:t xml:space="preserve">' + xmlEsc(p) + '</w:t></w:r></w:p>';
    }).join('');
    const docXml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
      + '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
      + '<w:body>' + body
      + '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr>'
      + '</w:body></w:document>';
    const ct = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
      + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
      + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
      + '<Default Extension="xml" ContentType="application/xml"/>'
      + '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>'
      + '</Types>';
    const rels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
      + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
      + '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>'
      + '</Relationships>';
    return zipStore([
      { name: '[Content_Types].xml', data: ct },
      { name: '_rels/.rels', data: rels },
      { name: 'word/document.xml', data: docXml }
    ]);
  }

  async function pdfToDocxBlob(ab) {
    const data = await extractPdfText(ab);
    const paras = [];
    data.pages.forEach((pg, pi) => {
      if (pi > 0 && paras.length) paras.push('');
      let prev = null;
      for (const ln of pg.lines) {
        if (prev && prev.y - ln.y > Math.max(prev.h, ln.h) * 2.1) paras.push('');
        const text = ln.cells.filter(Boolean).join('   ').trim();
        if (text) paras.push(text);
        prev = ln;
      }
    });
    if (!paras.length) throw userErr(NO_TEXT_MSG);
    return buildDocx(paras);
  }

  /* ---------- PDF -> JPG ---------- */
  async function pdfToJpgGallery(ab) {
    const pdf = await loadPdf(ab);
    const total = pdf.numPages;
    const n = Math.min(total, MAX_PDF_PAGES);
    const base = outBase();
    const files = [];
    try {
      for (let i = 1; i <= n; i++) {
        setMsg('Merender halaman ' + i + ' dari ' + n + '\u2026', 'info');
        const page = await pdf.getPage(i);
        const v0 = page.getViewport({ scale: 1 });
        const scale = Math.min(3, 1400 / v0.width);
        const viewport = page.getViewport({ scale });
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.floor(viewport.width));
        canvas.height = Math.max(1, Math.floor(viewport.height));
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({ canvasContext: ctx, viewport }).promise;
        files.push({ name: base + ' - hal ' + i + '.jpg', dataUrl: canvas.toDataURL('image/jpeg', 0.9) });
      }
    } finally {
      try { await pdf.destroy(); } catch (e) { /* noop */ }
    }
    jpgResults = files;
    renderJpgGallery(files, total > n ? total - n : 0);
    setMsg('Selesai: ' + files.length + ' gambar JPG siap diunduh di kartu Hasil.', 'info');
  }

  function renderJpgGallery(files, moreCount) {
    const wrap = $('#conv-files');
    wrap.innerHTML = '';
    $('#conv-result-desc').textContent = files.length + ' halaman dirender jadi JPG'
      + (moreCount ? ' (' + moreCount + ' halaman sisanya belum dirender, maksimal ' + MAX_PDF_PAGES + ' halaman per konversi)' : '')
      + '. Klik Unduh di tiap halaman.';
    files.forEach((f, i) => {
      const card = document.createElement('div');
      card.className = 'conv-file';
      const img = document.createElement('img');
      img.src = f.dataUrl;
      img.alt = 'Halaman ' + (i + 1);
      const name = document.createElement('span');
      name.className = 'conv-file-name';
      name.textContent = f.name;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn-outline conv-file-dl';
      btn.textContent = 'Unduh';
      btn.dataset.jpgIndex = String(i);
      card.append(img, name, btn);
      wrap.appendChild(card);
    });
    if (files.length > 1) {
      const all = document.createElement('button');
      all.type = 'button';
      all.id = 'btn-conv-all';
      all.className = 'btn-primary conv-all';
      all.textContent = 'Unduh Semua (' + files.length + ' file)';
      all.style.gridColumn = '1 / -1';
      wrap.prepend(all);
    }
    $('#card-result').hidden = false;
    try { $('#card-result').scrollIntoView({ behavior: 'smooth', block: 'start' }); } catch (e) { /* noop */ }
  }

  /* ---------- DOCX -> PDF ---------- */
  function collectInline(nodes, style, out) {
    for (const ch of Array.from(nodes)) {
      if (ch.nodeType === 3) {
        const t = pdfSafe(ch.nodeValue);
        if (t.trim()) out.push({ text: t, bold: style.bold, italic: style.italic });
      } else if (ch.nodeType === 1) {
        const tag = ch.tagName.toLowerCase();
        if (tag === 'br') out.push({ br: true });
        else if (tag === 'img') out.push({ img: ch.getAttribute('src') || '' });
        else if (tag === 'strong' || tag === 'b') collectInline(ch.childNodes, { bold: true, italic: style.italic }, out);
        else if (tag === 'em' || tag === 'i') collectInline(ch.childNodes, { bold: style.bold, italic: true }, out);
        else collectInline(ch.childNodes, style, out);
      }
    }
  }

  function layoutRich(runs, size, maxW) {
    const lines = [];
    let line = [];
    let lineW = 0;
    const newLine = () => { if (line.length) lines.push(line); line = []; lineW = 0; };
    const addText = (text, font) => {
      if (!text) return;
      const w = font.widthOfTextAtSize(text, size);
      line.push({ text, font, w });
      lineW += w;
    };
    for (const r of runs) {
      if (!r.text) continue;
      const font = r.font || (r.italic ? (r.bold ? P.F.boldItalic : P.F.italic) : (r.bold ? P.F.bold : P.F.regular));
      const parts = r.text.match(/\S+|\s+/g) || [];
      for (const part of parts) {
        if (/^\s+$/.test(part)) {
          if (lineW > 0) addText(' ', font);
          continue;
        }
        const w = font.widthOfTextAtSize(part, size);
        if (lineW + w <= maxW) { addText(part, font); continue; }
        if (lineW > 0) newLine();
        if (w <= maxW) { addText(part, font); continue; }
        let buf = '';
        for (const ch of part) {
          if (buf && font.widthOfTextAtSize(buf + ch, size) > maxW) {
            addText(buf, font);
            newLine();
            buf = ch;
          } else {
            buf += ch;
          }
        }
        if (buf) addText(buf, font);
      }
    }
    if (line.length) lines.push(line);
    return lines;
  }

  let P = null;

  function newDocPage() {
    P.page = P.pdfDoc.addPage([A4.w, A4.h]);
    P.pages.push(P.page);
    P.y = A4.h - P.mt;
  }

  function ensureSpace(h) {
    if (P.y - h < P.mb) newDocPage();
  }

  function drawRichLines(lines, size, lineH, x0) {
    for (const line of lines) {
      ensureSpace(lineH);
      let x = x0;
      const yBase = P.y - size;
      for (const p of line) {
        P.page.drawText(p.text, { x, y: yBase, size, font: p.font, color: TXT });
        x += p.w;
      }
      P.y -= lineH;
    }
  }

  function drawDocImage(src, x0, maxW) {
    const img = P.images.get(src);
    if (!img) return;
    let sc = Math.min(maxW / img.width, 420 / img.height);
    if (sc > 2) sc = 2;
    const w = img.width * sc, h = img.height * sc;
    ensureSpace(h + 8);
    P.page.drawImage(img, { x: x0, y: P.y - h, width: w, height: h });
    P.y -= h + 8;
  }

  function drawInlineRuns(runs, size, lineH, x0, maxW) {
    let seg = [];
    const flush = () => {
      if (!seg.length) return;
      const lines = layoutRich(seg, size, maxW);
      drawRichLines(lines, size, lineH, x0);
      seg = [];
    };
    for (const r of runs) {
      if (r.img) { flush(); drawDocImage(r.img, x0, maxW); }
      else if (r.br) { flush(); ensureSpace(lineH); P.y -= lineH; }
      else seg.push(r);
    }
    flush();
  }

  function renderList(listEl, ordered, depth) {
    let idx = 1;
    for (const li of Array.from(listEl.children)) {
      if (li.tagName.toLowerCase() !== 'li') continue;
      const nested = [];
      const runs = [];
      for (const ch of Array.from(li.childNodes)) {
        if (ch.nodeType === 1 && /^(ul|ol)$/i.test(ch.tagName)) { nested.push(ch); continue; }
        collectInline([ch], { bold: false, italic: false }, runs);
      }
      const indent = depth * 18;
      const x0 = P.left + indent;
      const size = 10.5, lineH = 14.5;
      P.y -= 2;
      if (runs.length) {
        ensureSpace(lineH);
        const bullet = ordered ? (idx + '.') : '\u2022';
        P.page.drawText(bullet, { x: x0, y: P.y - size, size, font: P.F.regular, color: TXT });
        drawInlineRuns(runs, size, lineH, x0 + 16, P.width - indent - 16);
      }
      P.y -= 3;
      for (const sub of nested) {
        const t = sub.tagName.toLowerCase();
        renderList(sub, t === 'ol', depth + 1);
      }
      idx++;
    }
  }

  function renderDocTable(table, depth) {
    const trs = Array.from(table.querySelectorAll('tr')).filter(tr => tr.closest('table') === table);
    const rows = [];
    for (const tr of trs) {
      const cellEls = Array.from(tr.children).filter(c => /^(td|th)$/i.test(c.tagName));
      if (!cellEls.length) continue;
      const cells = cellEls.map(c => pdfSafe(c.textContent).trim());
      const header = cellEls.every(c => c.tagName.toLowerCase() === 'th');
      rows.push({ cells, header });
    }
    if (!rows.length) return;
    const cols = Math.max(...rows.map(r => r.cells.length));
    if (!cols) return;
    const indent = depth * 18;
    const x0 = P.left + indent;
    const tableW = P.width - indent;
    const size = 9, lineH = 11.5, pad = 4;
    const weights = [];
    for (let c = 0; c < cols; c++) {
      let w = 4;
      rows.forEach(r => { w = Math.max(w, Math.min(36, (r.cells[c] || '').length)); });
      weights.push(w);
    }
    const sum = weights.reduce((a, b) => a + b, 0) || 1;
    const widths = weights.map(w => (tableW * w) / sum);
    const colX = [x0];
    for (let c = 0; c < cols; c++) colX.push(colX[c] + widths[c]);
    const firstHeader = rows[0].header ? rows[0] : null;
    const border = PDFLib.rgb(0.74, 0.77, 0.82);
    P.y -= 4;

    const drawRow = (row, isHeader) => {
      const font = isHeader ? P.F.bold : P.F.regular;
      const wrapped = [];
      let maxLines = 1;
      for (let c = 0; c < cols; c++) {
        const lines = wrapPlain(row.cells[c] || '', font, size, widths[c] - pad * 2, 8);
        wrapped.push(lines);
        maxLines = Math.max(maxLines, lines.length);
      }
      const rowH = maxLines * lineH + pad * 2;
      if (P.y - rowH < P.mb) {
        newDocPage();
        if (firstHeader && !isHeader) drawRow(firstHeader, true);
      }
      const yTop = P.y;
      if (isHeader) {
        P.page.drawRectangle({ x: x0, y: yTop - rowH, width: tableW, height: rowH, color: PDFLib.rgb(0.93, 0.95, 0.99) });
      }
      for (let c = 0; c < cols; c++) {
        const lines = wrapped[c];
        for (let li = 0; li < lines.length; li++) {
          const txt = lines[li];
          if (txt) {
            P.page.drawText(txt, {
              x: colX[c] + pad,
              y: yTop - pad - size - li * lineH + 1.5,
              size, font, color: TXT
            });
          }
        }
      }
      P.page.drawLine({ start: { x: x0, y: yTop }, end: { x: x0 + tableW, y: yTop }, thickness: 0.5, color: border });
      P.page.drawLine({ start: { x: x0, y: yTop - rowH }, end: { x: x0 + tableW, y: yTop - rowH }, thickness: 0.5, color: border });
      for (let c = 0; c <= cols; c++) {
        P.page.drawLine({ start: { x: colX[c], y: yTop }, end: { x: colX[c], y: yTop - rowH }, thickness: 0.5, color: border });
      }
      P.y -= rowH;
    };

    rows.forEach((r, i) => drawRow(r, r.header || r === firstHeader));
    P.y -= 8;
  }

  function renderBlocks(container, depth) {
    for (const node of Array.from(container.childNodes)) {
      if (node.nodeType === 3) {
        const t = pdfSafe(node.nodeValue);
        if (t.trim()) {
          P.y -= 3;
          drawInlineRuns([{ text: t.trim(), bold: false, italic: false }], 10.5, 14.5, P.left, P.width);
          P.y -= 5;
        }
        continue;
      }
      if (node.nodeType !== 1) continue;
      const tag = node.tagName.toLowerCase();
      if (/^h[1-6]$/.test(tag)) {
        const sizes = { h1: 20, h2: 17, h3: 14.5, h4: 12.5, h5: 11.5, h6: 11 };
        const size = sizes[tag];
        const runs = [];
        collectInline(node.childNodes, { bold: true, italic: false }, runs);
        if (!runs.length) continue;
        P.y -= 10;
        drawInlineRuns(runs, size, size * 1.35, P.left, P.width);
        P.y -= 6;
      } else if (tag === 'p') {
        const runs = [];
        collectInline(node.childNodes, { bold: false, italic: false }, runs);
        if (!runs.length) { P.y -= 6; continue; }
        P.y -= 3;
        drawInlineRuns(runs, 10.5, 14.5, P.left, P.width);
        P.y -= 5;
      } else if (tag === 'ul' || tag === 'ol') {
        renderList(node, tag === 'ol', depth);
      } else if (tag === 'table') {
        renderDocTable(node, depth);
      } else if (tag === 'hr') {
        ensureSpace(10);
        P.page.drawLine({ start: { x: P.left, y: P.y - 4 }, end: { x: P.left + P.width, y: P.y - 4 }, thickness: 0.8, color: PDFLib.rgb(0.75, 0.78, 0.82) });
        P.y -= 10;
      } else if (tag === 'img') {
        drawDocImage(node.getAttribute('src') || '', P.left, P.width);
      } else {
        renderBlocks(node, depth);
      }
    }
  }

  async function docxToPdfBlob(ab) {
    let html;
    try {
      const res = await mammoth.convertToHtml({ arrayBuffer: ab });
      html = res && res.value ? res.value : '';
    } catch (e) {
      throw userErr('File Word (.docx) tidak bisa dibaca. Pastikan file bukan .doc lama dan tidak rusak.');
    }
    const root = document.createElement('div');
    root.innerHTML = html;
    if (!root.textContent.trim() && !root.querySelector('img')) {
      throw userErr('Isi file Word kosong atau tidak terbaca.');
    }
    const pdfDoc = await PDFLib.PDFDocument.create();
    const ST = PDFLib.StandardFonts;
    const F = {
      regular: await pdfDoc.embedFont(ST.Helvetica),
      bold: await pdfDoc.embedFont(ST.HelveticaBold),
      italic: await pdfDoc.embedFont(ST.HelveticaOblique),
      boldItalic: await pdfDoc.embedFont(ST.HelveticaBoldOblique)
    };
    P = {
      pdfDoc, F, page: null, y: 0, pages: [],
      images: new Map(),
      left: 54, mt: 50, mb: 50,
      width: A4.w - 54 * 2
    };
    for (const im of Array.from(root.querySelectorAll('img'))) {
      const src = im.getAttribute('src') || '';
      if (!/^data:image\//i.test(src)) continue;
      try {
        const u8 = dataUrlToU8(src);
        let emb = null;
        if (/^data:image\/png/i.test(src)) emb = await pdfDoc.embedPng(u8);
        else if (/^data:image\/jpe?g/i.test(src)) emb = await pdfDoc.embedJpg(u8);
        if (emb) P.images.set(src, emb);
      } catch (e) { /* skip bad image */ }
    }
    newDocPage();
    renderBlocks(root, 0);
    const total = P.pages.length;
    P.pages.forEach((pg, i) => {
      const t = (i + 1) + ' / ' + total;
      const w = F.regular.widthOfTextAtSize(t, 8);
      pg.drawText(t, { x: (A4.w - w) / 2, y: 24, size: 8, font: F.regular, color: PDFLib.rgb(0.55, 0.58, 0.63) });
    });
    const out = await pdfDoc.save();
    P = null;
    return new Blob([out], { type: 'application/pdf' });
  }

  /* ---------- UI state ---------- */
  function detectKind(name, type) {
    const ext = (name.split('.').pop() || '').toLowerCase();
    if (ext === 'pdf' || type === 'application/pdf') return { kind: 'pdf', ext };
    if (ext === 'docx') return { kind: 'docx', ext };
    if (ext === 'xlsx' || ext === 'xls' || ext === 'csv') return { kind: 'sheet', ext };
    if (/^(png|jpe?g|webp)$/.test(ext) || /^image\/(png|jpeg|webp)$/.test(type || '')) return { kind: 'image', ext };
    return { kind: null, ext };
  }

  function defaultOutName() {
    if (state.target === 'jpg') return state.base + ' - JPG';
    return state.base + '.' + TARGETS[state.target].ext;
  }

  function syncOutName(force) {
    const inp = $('#in-conv-out');
    const def = defaultOutName();
    if (force || !inp.value.trim() || inp.value === lastDefault) inp.value = def;
    lastDefault = def;
  }

  function outName() {
    const t = TARGETS[state.target];
    let v = sanitizeName($('#in-conv-out').value) || defaultOutName();
    v = v.replace(new RegExp('\\.' + t.ext + '$', 'i'), '').trim();
    return (v || state.base) + '.' + t.ext;
  }

  function outBase() {
    let v = sanitizeName($('#in-conv-out').value) || (state.base + ' - JPG');
    v = v.replace(/\.(jpe?g|pdf|xlsx?|docx|csv)$/i, '').trim();
    return v || state.base;
  }

  function updateUI() {
    const go = $('#btn-conv-go');
    go.disabled = !state.file || !state.target || busy;
    go.textContent = busy ? 'Mengonversi\u2026' : 'Convert & Unduh';
    $('#btn-conv-pick').disabled = busy;
    $('#in-conv-out').disabled = busy;
    document.querySelectorAll('.conv-target').forEach(b => { b.disabled = busy; });
  }

  function renderTargets() {
    const wrap = $('#conv-targets');
    wrap.innerHTML = '';
    const targets = KINDS[state.kind].targets;
    targets.forEach(t => {
      const meta = TARGETS[t];
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'conv-target' + (t === state.target ? ' is-on' : '');
      b.dataset.target = t;
      const ti = document.createElement('span');
      ti.className = 'conv-target-title';
      ti.textContent = meta.label;
      const de = document.createElement('span');
      de.className = 'conv-target-desc';
      de.textContent = meta.desc;
      b.append(ti, de);
      b.addEventListener('click', () => {
        if (busy) return;
        state.target = t;
        syncOutName(true);
        renderTargets();
        updateUI();
      });
      wrap.appendChild(b);
    });
    $('#conv-detect').textContent = 'Format asal: ' + KINDS[state.kind].label + '. Pilih format tujuan:';
  }

  function onPick(file) {
    if (!file || busy) return;
    jpgResults = null;
    $('#card-result').hidden = true;
    $('#conv-files').innerHTML = '';
    const { kind, ext } = detectKind(file.name, file.type);
    if (!kind) {
      state = { file: null, kind: null, base: '', target: null };
      $('#card-target').hidden = true;
      $('#conv-export').hidden = true;
      $('#conv-info').textContent = '';
      if (ext === 'doc') setMsg('Format .doc (Word lama) belum bisa dibaca langsung. Simpan dulu sebagai .docx di Word, lalu convert lagi.');
      else if (ext === 'ppt' || ext === 'pptx') setMsg('PowerPoint belum didukung. Simpan dulu sebagai PDF atau Word (.docx), lalu convert lagi.');
      else setMsg('Format .' + (ext || '?') + ' belum didukung. Gunakan Word (.docx), Excel/CSV (.xlsx/.xls/.csv), PDF, atau gambar (JPG/PNG/WEBP).');
      updateUI();
      return;
    }
    const base = sanitizeName(file.name.replace(/\.[^.]+$/, '')) || 'Dokumen';
    state = { file, kind, base, target: KINDS[kind].targets[0] };
    setMsg('');
    $('#conv-info').textContent = file.name + ' \u2022 ' + fmtSize(file.size) + ' \u2022 ' + KINDS[kind].label;
    renderTargets();
    $('#card-target').hidden = false;
    $('#conv-export').hidden = false;
    syncOutName(true);
    updateUI();
  }

  async function convert() {
    if (!state.file || !state.target || busy) return;
    busy = true;
    updateUI();
    setMsg('Mengonversi\u2026', 'info');
    $('#card-result').hidden = true;
    $('#conv-files').innerHTML = '';
    jpgResults = null;
    try {
      const ab = await state.file.arrayBuffer();
      if (state.target === 'jpg') {
        await pdfToJpgGallery(ab);
        return;
      }
      if (state.target === 'csv') {
        const res = sheetToCsv(ab);
        const name = outName();
        downloadBlob(new Blob(['\ufeff' + res.csv], { type: 'text/csv;charset=utf-8' }), name);
        setMsg(res.sheetCount > 1
          ? 'File tersimpan: ' + name + ' (sheet pertama: "' + res.sheetName + '")'
          : 'File tersimpan: ' + name, 'info');
        return;
      }
      let blob;
      if (state.target === 'pdf') {
        if (state.kind === 'image') blob = await imageToPdfBlob(state.file);
        else if (state.kind === 'docx') blob = await docxToPdfBlob(ab);
        else blob = await sheetToPdfBlob(ab);
      } else if (state.target === 'xlsx') {
        blob = await pdfToXlsxBlob(ab);
      } else if (state.target === 'docx') {
        blob = await pdfToDocxBlob(ab);
      } else {
        throw userErr('Format tujuan belum didukung.');
      }
      const name = outName();
      downloadBlob(blob, name);
      setMsg('File tersimpan: ' + name, 'info');
    } catch (err) {
      setMsg(friendlyError(err));
    } finally {
      busy = false;
      updateUI();
    }
  }

  function init() {
    pdfjsLib.GlobalWorkerOptions.workerSrc = 'vendor/pdf.worker.min.js';
    $('#btn-conv-pick').addEventListener('click', () => $('#in-conv').click());
    $('#in-conv').addEventListener('change', (e) => {
      const f = (e.target.files || [])[0];
      e.target.value = '';
      if (f) onPick(f);
    });
    $('#btn-conv-go').addEventListener('click', convert);
    $('#conv-files').addEventListener('click', async (e) => {
      const btn = e.target.closest('button');
      if (!btn || !jpgResults) return;
      if (btn.id === 'btn-conv-all') {
        btn.disabled = true;
        for (const f of jpgResults) {
          const blob = await (await fetch(f.dataUrl)).blob();
          downloadBlob(blob, f.name);
          await new Promise(r => setTimeout(r, 350));
        }
        btn.disabled = false;
        return;
      }
      if (btn.dataset.jpgIndex != null) {
        const f = jpgResults[Number(btn.dataset.jpgIndex)];
        if (!f) return;
        const blob = await (await fetch(f.dataUrl)).blob();
        downloadBlob(blob, f.name);
      }
    });
    updateUI();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
