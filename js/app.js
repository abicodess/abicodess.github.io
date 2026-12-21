'use strict';

/* ===================== Konfigurasi OC ===================== */
/* Tambah / ubah OC di sini. `logo: null` akan tampil sebagai inisial nama. */
const OCS = [
  { id: 'dgm', name: 'DGM', logo: 'assets/logo-dgm.png', nikLabel: 'NIK Biznet' },
  { id: 'mku', name: 'MKU', logo: 'assets/logo-mitra-kerja.png', nikLabel: 'NIK Biznet' },
  { id: 'sigma', name: 'SIGMA', logo: null, nikLabel: 'NIK Biznet' },
];
const LEGACY_OC_IDS = { 'mitra-kerja': 'mku', 'oc-3': 'sigma' };
const BIZNET_LOGO = 'assets/logo-biznet.png';
const LOGO_CACHE = {};
const logoSrc = src => LOGO_CACHE[src] || src;

/* Logo di-cache sebagai data URL supaya cetakan (terutama Chrome mobile) tidak perlu memuat ulang gambar saat print. */
function warmLogos() {
  [BIZNET_LOGO, ...OCS.map(o => o.logo).filter(Boolean)].forEach(src => {
    if (LOGO_CACHE[src]) return;
    fetch(src)
      .then(r => { if (!r.ok) throw new Error(String(r.status)); return r.blob(); })
      .then(blob => new Promise((ok, err) => {
        const fr = new FileReader();
        fr.onload = () => ok(fr.result);
        fr.onerror = err;
        fr.readAsDataURL(blob);
      }))
      .then(dataUrl => { LOGO_CACHE[src] = dataUrl; })
      .catch(() => {});
  });
}
const LOKASI_OPTIONS = ['Branch Jakarta Ciracas'];

const BULAN = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
const HARI = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
const STORAGE_KEY = 'form-lembur-state-v1';

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const pad2 = n => String(n).padStart(2, '0');
const ESC_MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ESC_MAP[c]);

const TIME_OPTIONS = (() => {
  const out = [];
  for (let m = 0; m < 24 * 60; m += 30) out.push(`${pad2(Math.floor(m / 60))}:${pad2(m % 60)}`);
  return out;
})();

function timeSelectHtml(field, value, aria) {
  const v = value || '';
  const opts = !v || TIME_OPTIONS.includes(v) ? TIME_OPTIONS : [...TIME_OPTIONS, v].sort();
  return `<select data-field="${field}" aria-label="${esc(aria)}"><option value="">--:--</option>${opts.map(t => `<option value="${esc(t)}"${t === v ? ' selected' : ''}>${esc(t)}</option>`).join('')}</select>`;
}

/* ===================== State & penyimpanan ===================== */
function isoKey(d) {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}
function fmtDMY(d) {
  return `${pad2(d.getDate())}/${pad2(d.getMonth() + 1)}/${d.getFullYear()}`;
}
function fmtDMYFromISO(iso) {
  if (!iso) return '';
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
}

function defaultSpl(overrides) {
  return {
    nama: '', jabatan: '', hariTanggal: '',
    waktuMulai: '', waktuSelesai: '', keperluan: '',
    kota: 'Jakarta', tanggalSurat: '',
    ...(overrides || {}),
  };
}

function defaultState() {
  const now = new Date();
  return {
    ocId: null,
    identitas: { nama: '', posisi: '', lokasi: '', nik: '' },
    periode: { bulan: now.getMonth(), tahun: now.getFullYear() },
    rows: {},
    ttdImg: null,
    ttd: { pembuatNama: '', pembuatTanggal: '', atasanNama: '', atasanTanggal: '' },
  };
}

function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const s = JSON.parse(raw);
    if (!s || typeof s !== 'object') return null;
    if (LEGACY_OC_IDS[s.ocId]) s.ocId = LEGACY_OC_IDS[s.ocId];
    const d = defaultState();
    let ttdImg = typeof s.ttdImg === 'string' && s.ttdImg ? s.ttdImg : null;
    const rows = {};
    if (s.rows && typeof s.rows === 'object') {
      for (const [k, v] of Object.entries(s.rows)) {
        if (!v || typeof v !== 'object') continue;
        const row = { ...v };
        if (row.ttd) {
          if (!ttdImg) ttdImg = row.ttd;
          delete row.ttd;
        }
        rows[k] = row;
      }
    }
    return {
      ...d,
      ...s,
      identitas: { ...d.identitas, ...(s.identitas || {}) },
      periode: { ...d.periode, ...(s.periode || {}) },
      rows,
      ttdImg,
      ttd: { ...d.ttd, ...(s.ttd || {}) },
    };
  } catch {
    return null;
  }
}

let state = loadState() || defaultState();

function save() {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch { /* storage penuh / diblokir */ }
}

/* ===================== Util ===================== */
const getOC = id => OCS.find(o => o.id === id) || null;

function initials(name) {
  const words = String(name || '').replace(/[^A-Za-z0-9 ]/g, '').trim().split(/\s+/).filter(Boolean);
  if (!words.length) return 'OC';
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return (words[0][0] + words[1][0]).toUpperCase();
}

function periodeDates(bulan, tahun) {
  const dates = [];
  const d = new Date(tahun, bulan, 16);
  const end = new Date(tahun, bulan + 1, 15);
  while (d <= end) {
    dates.push(new Date(d));
    d.setDate(d.getDate() + 1);
  }
  return dates;
}

function periodeLabel() {
  const { bulan, tahun } = state.periode;
  const nb = (bulan + 1) % 12;
  const nt = bulan === 11 ? tahun + 1 : tahun;
  return `16 ${BULAN[bulan]} ${tahun} s/d 15 ${BULAN[nb]} ${nt}`;
}

function showScreen(name) {
  $('#screen-oc').hidden = name !== 'oc';
  $('#screen-form').hidden = name !== 'form';
}

/* ===================== Layar pilih OC ===================== */
function renderOCList() {
  $('#oc-list').innerHTML = OCS.map(oc => `
    <button type="button" class="oc-card" data-oc="${esc(oc.id)}">
      <div class="oc-logo-box">
        ${oc.logo
          ? `<img src="${esc(oc.logo)}" alt="Logo ${esc(oc.name)}">`
          : `<span class="oc-initials">${esc(initials(oc.name))}</span>`}
      </div>
      <div class="oc-name">${esc(oc.name)}</div>
      <div class="oc-cta">Pilih &rarr;</div>
    </button>
  `).join('');
}

function openOC(id) {
  if (!getOC(id)) return;
  state.ocId = id;
  save();
  openForm();
}

/* ===================== Layar form ===================== */
function populatePeriodeSelects() {
  const bulanSel = $('#in-bulan');
  bulanSel.innerHTML = BULAN.map((b, i) => `<option value="${i}">${b}</option>`).join('');

  const tahunSel = $('#in-tahun');
  const nowYear = new Date().getFullYear();
  const years = new Set();
  for (let y = nowYear - 1; y <= nowYear + 4; y++) years.add(y);
  years.add(Number(state.periode.tahun));
  tahunSel.innerHTML = [...years].filter(Boolean).sort((a, b) => a - b)
    .map(y => `<option value="${y}">${y}</option>`).join('');
}

const SIG_ICON = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>';

function sigCellHtml(r, key) {
  if (state.ttdImg) {
    if (!whenAnyFilled(r)) return '';
    return `<button type="button" class="sig-btn sig-signed" data-sig-row="${key}" title="Ubah tanda tangan"><img src="${state.ttdImg}" alt="Tanda tangan ${fmtDMYFromISO(key)}"></button>`;
  }
  return `<button type="button" class="sig-btn" data-sig-row="${key}" aria-label="Tanda tangan ${fmtDMYFromISO(key)}">${SIG_ICON}Tanda tangan</button>`;
}

function sigPrintHtml(r) {
  if (state.ttdImg && whenAnyFilled(r)) return `<img class="sig-img" src="${state.ttdImg}" alt="">`;
  return esc(r.parafKaryawan);
}

function whenAnyFilled(row) {
  return Object.entries(row || {}).some(([k, v]) => k !== 'ttd' && String(v ?? '').trim() !== '');
}

function syncRowHighlight() {
  $$('#rows-body tr').forEach(tr => {
    tr.classList.toggle('row-filled', whenAnyFilled(state.rows[tr.dataset.key]));
  });
}

function renderRows() {
  const dates = periodeDates(state.periode.bulan, state.periode.tahun);
  $('#rows-body').innerHTML = dates.map((d, i) => {
    const key = isoKey(d);
    const r = state.rows[key] || {};
    const tgl = fmtDMY(d);
    return `<tr data-key="${key}">
      <td class="c">${i + 1}</td>
      <td class="c"><div class="tgl">${tgl}</div><div class="hari">${HARI[d.getDay()]}</div></td>
      <td><input type="text" data-field="lokasi" list="lokasi-options" value="${esc(r.lokasi)}" autocomplete="off" aria-label="Lokasi ${tgl}"></td>
      <td><input type="text" data-field="jadwal" value="${esc(r.jadwal)}" autocomplete="off" aria-label="Jadwal kerja ${tgl}"></td>
      <td>${timeSelectHtml('mulai', r.mulai, `Jam mulai ${tgl}`)}</td>
      <td>${timeSelectHtml('selesai', r.selesai, `Jam selesai ${tgl}`)}</td>
      <td class="sig-cell">${sigCellHtml(r, key)}</td>
      <td><input type="text" data-field="parafUser" value="${esc(r.parafUser)}" autocomplete="off" aria-label="Paraf user ${tgl}"></td>
      <td><input type="text" data-field="keterangan" value="${esc(r.keterangan)}" autocomplete="off" aria-label="Keterangan ${tgl}"></td>
    </tr>`;
  }).join('');
  syncRowHighlight();
}

function updatePeriodeText() {
  $('#periode-text').textContent = periodeLabel();
}

function bindTtdValues() {
  $$('[data-ttd]').forEach(el => { el.value = state.ttd[el.dataset.ttd] ?? ''; });
  renderTtdPreview();
}

function renderTtdPreview() {
  const box = $('#ttd-pembuat-preview');
  if (!box) return;
  box.innerHTML = state.ttdImg
    ? `<img src="${state.ttdImg}" alt="Tanda tangan karyawan"><span>Memakai paraf digital dari tabel lembur</span>`
    : `<span>Belum ada tanda tangan &mdash; tanda tangani di kolom Paraf Karyawan pada tabel lembur (bagian 2), otomatis dipakai di sini.</span>`;
  box.classList.toggle('has-sig', !!state.ttdImg);
}

function deriveSpls() {
  const { bulan, tahun } = state.periode;
  const id = state.identitas;
  return periodeDates(bulan, tahun)
    .filter(d => whenAnyFilled(state.rows[isoKey(d)]))
    .map(d => {
      const r = state.rows[isoKey(d)] || {};
      return {
        nama: id.nama,
        jabatan: id.posisi,
        hariTanggal: `${HARI[d.getDay()]}, ${fmtDMY(d)}`,
        waktuMulai: r.mulai || '',
        waktuSelesai: r.selesai || '',
        keperluan: r.keterangan || '',
        kota: 'Jakarta',
        tanggalSurat: isoKey(d),
      };
    });
}

function renderSplList() {
  const spls = deriveSpls();
  if (!spls.length) {
    $('#spl-list').innerHTML = '<div class="spl-empty">Belum ada baris lembur yang diisi. SPL akan otomatis muncul di sini sesuai data tabel di langkah 2.</div>';
    return;
  }
  $('#spl-list').innerHTML = spls.map((sp, i) => `
    <div class="spl-card">
      <div class="spl-card-head">
        <span class="spl-num">SPL ${i + 1}</span>
        <span class="spl-tag">Otomatis dari tabel lembur</span>
      </div>
      <dl class="spl-preview">
        <div><dt>Nama</dt><dd>${esc(sp.nama)}</dd></div>
        <div><dt>Jabatan</dt><dd>${esc(sp.jabatan)}</dd></div>
        <div><dt>Hari / Tanggal</dt><dd>${esc(sp.hariTanggal)}</dd></div>
        <div><dt>Waktu</dt><dd>${esc(sp.waktuMulai)}${sp.waktuMulai && sp.waktuSelesai ? ' s/d ' : ''}${esc(sp.waktuSelesai)}</dd></div>
        <div><dt>Keperluan Lembur</dt><dd>${esc(sp.keperluan)}</dd></div>
      </dl>
    </div>`).join('');
}

function openForm() {
  const oc = getOC(state.ocId);
  if (!oc) { showScreen('oc'); return; }

  $('#topbar-logo').innerHTML = oc.logo
    ? `<img src="${esc(oc.logo)}" alt="">`
    : `<span class="oc-initials">${esc(initials(oc.name))}</span>`;
  $('#topbar-name').textContent = oc.name;
  $('#lbl-nik').textContent = oc.nikLabel;

  $('#in-nama').value = state.identitas.nama;
  $('#in-posisi').value = state.identitas.posisi;
  $('#in-lokasi').value = state.identitas.lokasi;
  $('#in-nik').value = state.identitas.nik;

  populatePeriodeSelects();
  $('#in-bulan').value = String(state.periode.bulan);
  $('#in-tahun').value = String(state.periode.tahun);

  renderSplList();
  bindTtdValues();
  renderRows();
  updatePeriodeText();
  showScreen('form');
  window.scrollTo(0, 0);
}

/* ===================== Cetak ===================== */
function parenName(name) {
  const n = String(name || '').trim();
  return n ? `( ${esc(n)} )` : `(${'\u00A0'.repeat(36)})`;
}

function tanggalTtd(iso) {
  return iso ? fmtDMYFromISO(iso) : '_'.repeat(32);
}

function renderPrint() {
  const oc = getOC(state.ocId);
  if (!oc) return;

  const { bulan, tahun } = state.periode;
  const dates = periodeDates(bulan, tahun);
  const nextBulan = (bulan + 1) % 12;
  const nextTahun = bulan === 11 ? tahun + 1 : tahun;
  const id = state.identitas;
  const ttd = state.ttd;

  const logoOC = cls => oc.logo
    ? `<img class="${cls}" src="${esc(logoSrc(oc.logo))}" alt="">`
    : `<span class="${cls} oc-text-logo">${esc(oc.name)}</span>`;

  const rowHtml = dates.map((d, i) => {
    const r = state.rows[isoKey(d)] || {};
    return `<tr>
      <td class="tc">${i + 1}</td>
      <td class="tc">${fmtDMY(d)}</td>
      <td>${esc(r.lokasi)}</td>
      <td>${esc(r.jadwal)}</td>
      <td class="tc">${esc(r.mulai)}</td>
      <td class="tc">${esc(r.selesai)}</td>
      <td class="tc">${sigPrintHtml(r)}</td>
      <td class="tc">${esc(r.parafUser)}</td>
      <td>${esc(r.keterangan)}</td>
    </tr>`;
  }).join('');

  const page1 = `
  <section class="sheet sheet-form">
    <div class="doc-head">
      <h1>FORM TUNJANGAN KERJA</h1>
      <div class="logos">${logoOC('logo-oc')}<img class="logo-biznet" src="${esc(logoSrc(BIZNET_LOGO))}" alt=""></div>
      <table class="identitas">
        <tbody>
          <tr><th>Nama Lengkap:</th><td>${esc(id.nama)}</td></tr>
          <tr><th>Posisi :</th><td>${esc(id.posisi)}</td></tr>
          <tr><th>Lokasi :</th><td>${esc(id.lokasi)}</td></tr>
          <tr><th>${esc(oc.nikLabel)} :</th><td>${esc(id.nik)}</td></tr>
        </tbody>
      </table>
    </div>
    <div class="periode-line">Periode : 16 ${BULAN[bulan]} ${tahun} s/d 15 ${BULAN[nextBulan]} ${nextTahun}</div>
    <table class="lembur">
      <colgroup>
        <col style="width:3.4%"><col style="width:10.5%"><col style="width:16.5%"><col style="width:11.5%">
        <col style="width:7.5%"><col style="width:7.5%"><col style="width:10%"><col style="width:7.5%"><col style="width:25.6%">
      </colgroup>
      <thead>
        <tr class="h1">
          <th rowspan="2">No</th><th rowspan="2">Tanggal</th><th rowspan="2">Lokasi</th><th rowspan="2">Jadwal Kerja</th>
          <th colspan="2">Jam Lembur</th><th rowspan="2">Paraf Karyawan</th><th rowspan="2">Paraf User</th><th rowspan="2">Keterangan Kegiatan Kerja</th>
        </tr>
        <tr class="h2"><th>Mulai</th><th>Selesai</th></tr>
      </thead>
      <tbody>${rowHtml}</tbody>
    </table>
    <div class="catatan">
      <p>Keterangan :</p>
      <p>1. Harap diisi dengan jelas dan benar untuk kelancaran pembayaran gaji/upah lembur.</p>
      <p>2. Bila lembar absensi ini tidak diisi lengkap, termasuk tugas kerja lembur dan tandatangan superior, lemburan tidak akan diproses.</p>
    </div>
    <div class="ttd-grid">
      <div class="ttd-block">
        <div class="ttd-role">Karyawan yang membuat absensi,</div>
        <div class="ttd-space">${state.ttdImg ? `<img class="ttd-sign-img" src="${state.ttdImg}" alt="">` : ''}</div>
        <div class="ttd-name">${parenName(ttd.pembuatNama)}</div>
        <div class="ttd-date">Tanggal : ${tanggalTtd(ttd.pembuatTanggal)}</div>
      </div>
      <div class="ttd-block">
        <div class="ttd-role">Mengetahui atasan,</div>
        <div class="ttd-space"></div>
        <div class="ttd-name">${parenName(ttd.atasanNama)}</div>
        <div class="ttd-date">Tanggal : ${tanggalTtd(ttd.atasanTanggal)}</div>
      </div>
    </div>
  </section>`;

  const splBlock = spl => {
    const tempat = esc(String(spl.kota || '').trim() || 'Jakarta');
    const tglSurat = spl.tanggalSurat ? fmtDMYFromISO(spl.tanggalSurat) : '____/____/______';
    return `
    <div class="spl-block">
      <div class="spl-box">
        <h1 class="spl-title">Surat Perintah Lembur</h1>
        ${logoOC('spl-logo')}
        <div class="spl-rows">
          <div class="spl-line"><span class="spl-label">Dengan ini menginstruksikan kepada</span><span class="spl-colon">:</span><span class="spl-fill"></span></div>
          <div class="spl-line"><span class="spl-label">Nama</span><span class="spl-colon">:</span><span class="spl-fill">${esc(spl.nama)}</span></div>
          <div class="spl-line"><span class="spl-label">Jabatan</span><span class="spl-colon">:</span><span class="spl-fill">${esc(spl.jabatan)}</span></div>
          <div class="spl-line"><span class="spl-label">Hari / Tanggal</span><span class="spl-colon">:</span><span class="spl-fill">${esc(spl.hariTanggal)}</span></div>
          <div class="spl-line"><span class="spl-label">Waktu</span><span class="spl-colon">:</span><span class="spl-time"><span class="t1">${esc(spl.waktuMulai)}</span><em>s/d</em><span class="t2">${esc(spl.waktuSelesai)}</span></span></div>
          <div class="spl-line"><span class="spl-label">Keperluan Lembur</span><span class="spl-colon">:</span><span class="spl-fill">${esc(spl.keperluan)}</span></div>
        </div>
        <p class="spl-after">Demikian Surat Perintah Lembur (SPL) ini dibuat untuk dijalankan dengan baik.</p>
        <p class="spl-place">${tempat}, ${tglSurat}</p>
        <p class="spl-approve">Mengetahui / Menyetujui</p>
        <div class="spl-sign-space"></div>
        <div class="spl-sign-line"></div>
        <p class="spl-sign-role">Departement Head / Branch Leader</p>
      </div>
      <div class="spl-note"><span class="k">Keterangan</span><span class="c">:</span><span>1. Pastikan Minimal Jam Lembur karyawan dan jam mulai lemburnya.</span></div>
    </div>`;
  };

  const SPL_PER_PAGE = 4;
  const spls = deriveSpls();
  if (!spls.length) {
    spls.push(defaultSpl({
      nama: id.nama, jabatan: id.posisi,
      kota: 'Jakarta', tanggalSurat: isoKey(new Date()),
    }));
  }
  const splPages = [];
  for (let i = 0; i < spls.length; i += SPL_PER_PAGE) {
    splPages.push(`<section class="sheet sheet-spl">${spls.slice(i, i + SPL_PER_PAGE).map(splBlock).join('')}</section>`);
  }

  $('#print-root').innerHTML = page1 + splPages.join('');
}

function waitPrintImages() {
  const imgs = $$('#print-root img');
  return Promise.all(imgs.map(img => {
    const loaded = img.complete && img.naturalWidth
      ? Promise.resolve()
      : new Promise(res => { img.onload = res; img.onerror = res; });
    return loaded.then(() => (img.decode ? img.decode().catch(() => {}) : null));
  }));
}

async function doPrint() {
  if (!getOC(state.ocId)) return;
  renderPrint();
  await waitPrintImages();
  window.print();
}

/* ===================== Tanda tangan digital ===================== */
const sig = { key: null, canvas: null, ctx: null, dpr: 1, drawing: false, hasInk: false, last: null, lastMid: null, bbox: null };

function sigPos(e) {
  const rect = sig.canvas.getBoundingClientRect();
  return { x: e.clientX - rect.left, y: e.clientY - rect.top };
}

function sigExtend(p) {
  const b = sig.bbox;
  if (!b) { sig.bbox = { minX: p.x, minY: p.y, maxX: p.x, maxY: p.y }; return; }
  if (p.x < b.minX) b.minX = p.x;
  if (p.x > b.maxX) b.maxX = p.x;
  if (p.y < b.minY) b.minY = p.y;
  if (p.y > b.maxY) b.maxY = p.y;
}

function sigUpdateUI() {
  $('#sig-save').disabled = !sig.hasInk;
  $('#sig-hint').hidden = sig.hasInk;
}

function sigResetCanvas() {
  sig.ctx.clearRect(0, 0, sig.canvas.width, sig.canvas.height);
  sig.drawing = false; sig.hasInk = false; sig.last = null; sig.lastMid = null; sig.bbox = null;
  sigUpdateUI();
}

function sigSetupCanvas() {
  const canvas = $('#sig-canvas');
  const rect = canvas.getBoundingClientRect();
  const dpr = Math.max(1, window.devicePixelRatio || 1);
  canvas.width = Math.max(1, Math.round(rect.width * dpr));
  canvas.height = Math.max(1, Math.round(rect.height * dpr));
  sig.canvas = canvas;
  sig.dpr = dpr;
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.lineWidth = 2.6;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = '#0f1c3f';
  ctx.fillStyle = '#0f1c3f';
  sig.ctx = ctx;
  sigResetCanvas();
}

function openSigModal(key) {
  sig.key = key;
  $('#sig-sub').textContent = `Paraf Karyawan — tanda tangan ini otomatis dipakai di semua baris lembur yang diisi.`;
  $('#sig-delete').hidden = !state.ttdImg;
  $('#sig-modal').hidden = false;
  document.body.style.overflow = 'hidden';
  sigSetupCanvas();
}

function closeSigModal() {
  $('#sig-modal').hidden = true;
  document.body.style.overflow = '';
  sig.key = null;
}

function exportSignature() {
  const canvas = sig.canvas;
  const dpr = sig.dpr;
  const b = sig.bbox;
  const pad = 5;
  const x0 = Math.max(0, Math.floor(b.minX - pad));
  const y0 = Math.max(0, Math.floor(b.minY - pad));
  const x1 = Math.min(canvas.width / dpr, Math.ceil(b.maxX + pad));
  const y1 = Math.min(canvas.height / dpr, Math.ceil(b.maxY + pad));
  const out = document.createElement('canvas');
  out.width = Math.max(1, Math.round((x1 - x0) * dpr));
  out.height = Math.max(1, Math.round((y1 - y0) * dpr));
  out.getContext('2d').drawImage(canvas, Math.round(x0 * dpr), Math.round(y0 * dpr), out.width, out.height, 0, 0, out.width, out.height);
  return out.toDataURL('image/png');
}

function saveSignature() {
  if (!sig.hasInk || !sig.key) return;
  state.ttdImg = exportSignature();
  Object.values(state.rows).forEach(r => { if (r) delete r.ttd; });
  save();
  closeSigModal();
  renderRows();
  renderSplList();
  renderTtdPreview();
}

function deleteSignature() {
  if (state.ttdImg) {
    state.ttdImg = null;
    save();
  }
  closeSigModal();
  renderRows();
  renderSplList();
  renderTtdPreview();
}

function initSigPad() {
  const canvas = $('#sig-canvas');

  canvas.addEventListener('pointerdown', e => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();
    canvas.setPointerCapture(e.pointerId);
    const p = sigPos(e);
    sig.drawing = true;
    sig.last = p;
    sig.lastMid = p;
    sig.ctx.beginPath();
    sig.ctx.arc(p.x, p.y, 1.3, 0, Math.PI * 2);
    sig.ctx.fill();
    sigExtend(p);
    if (!sig.hasInk) { sig.hasInk = true; sigUpdateUI(); }
  });

  canvas.addEventListener('pointermove', e => {
    if (!sig.drawing) return;
    e.preventDefault();
    const p = sigPos(e);
    const mid = { x: (sig.last.x + p.x) / 2, y: (sig.last.y + p.y) / 2 };
    sig.ctx.beginPath();
    sig.ctx.moveTo(sig.lastMid.x, sig.lastMid.y);
    sig.ctx.quadraticCurveTo(sig.last.x, sig.last.y, mid.x, mid.y);
    sig.ctx.stroke();
    sig.lastMid = mid;
    sig.last = p;
    sigExtend(mid);
    sigExtend(p);
  });

  const endStroke = () => {
    if (!sig.drawing) return;
    sig.drawing = false;
    sig.ctx.beginPath();
    sig.ctx.moveTo(sig.lastMid.x, sig.lastMid.y);
    sig.ctx.lineTo(sig.last.x, sig.last.y);
    sig.ctx.stroke();
  };
  canvas.addEventListener('pointerup', endStroke);
  canvas.addEventListener('pointercancel', endStroke);

  $('#sig-clear').addEventListener('click', sigResetCanvas);
  $('#sig-cancel').addEventListener('click', closeSigModal);
  $('#sig-backdrop').addEventListener('click', closeSigModal);
  $('#sig-save').addEventListener('click', saveSignature);
  $('#sig-delete').addEventListener('click', deleteSignature);

  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && !$('#sig-modal').hidden) closeSigModal();
  });
}

/* ===================== Event ===================== */
const IDENT_FIELDS = { 'in-nama': 'nama', 'in-posisi': 'posisi', 'in-lokasi': 'lokasi', 'in-nik': 'nik' };

function renderLokasiOptions() {
  $('#lokasi-options').innerHTML = LOKASI_OPTIONS.map(v => `<option value="${esc(v)}"></option>`).join('');
}

function init() {
  renderOCList();
  renderLokasiOptions();
  warmLogos();

  $('#oc-list').addEventListener('click', e => {
    const card = e.target.closest('.oc-card');
    if (card) openOC(card.dataset.oc);
  });

  $('#btn-back').addEventListener('click', () => {
    showScreen('oc');
    window.scrollTo(0, 0);
  });

  $$('.btn-print').forEach(btn => btn.addEventListener('click', doPrint));

  Object.entries(IDENT_FIELDS).forEach(([id, key]) => {
    $('#' + id).addEventListener('input', e => {
      state.identitas[key] = e.target.value;
      save();
      renderSplList();
    });
  });

  $('#in-bulan').addEventListener('change', e => {
    state.periode.bulan = Number(e.target.value);
    save(); renderRows(); updatePeriodeText(); renderSplList();
  });
  $('#in-tahun').addEventListener('change', e => {
    state.periode.tahun = Number(e.target.value);
    save(); renderRows(); updatePeriodeText(); renderSplList();
  });

  const onRowField = e => {
    const inp = e.target.closest('input[data-field], select[data-field]');
    if (!inp) return;
    const tr = inp.closest('tr');
    const key = tr.dataset.key;
    const row = state.rows[key] || (state.rows[key] = {});
    row[inp.dataset.field] = inp.value;
    tr.classList.toggle('row-filled', whenAnyFilled(row));
    const sigCell = tr.querySelector('.sig-cell');
    if (sigCell) sigCell.innerHTML = sigCellHtml(row, key);
    save();
    renderSplList();
  };
  $('#rows-body').addEventListener('input', onRowField);
  $('#rows-body').addEventListener('change', onRowField);

  $('#rows-body').addEventListener('click', e => {
    const btn = e.target.closest('.sig-btn');
    if (btn) openSigModal(btn.dataset.sigRow);
  });

  initSigPad();

  const onTtd = e => {
    const t = e.target;
    if (t.dataset && t.dataset.ttd) { state.ttd[t.dataset.ttd] = t.value; save(); }
  };
  document.addEventListener('input', onTtd);
  document.addEventListener('change', onTtd);

  if (state.ocId && getOC(state.ocId)) openForm();
  else showScreen('oc');
}

init();
