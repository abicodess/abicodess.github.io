'use strict';

/* ===================== Konfigurasi OC ===================== */
/* Tambah / ubah OC di sini. `logo: null` akan tampil sebagai inisial nama. */
const OCS = [
  { id: 'dgm', name: 'DGM', logo: 'assets/logo-dgm.png', nikLabel: 'NIK Biznet' },
  { id: 'mku', name: 'MKU', logo: 'assets/logo-mitra-kerja.png', nikLabel: 'NIK Biznet' },
  { id: 'sigma', name: 'SIGMA', logo: 'assets/logo-sigma.png', nikLabel: 'NIK Biznet' },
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
const ROW_META_KEYS = new Set(['ttd', 'ttdKaryawan', 'kategori', 'shift']);

/* Jadwal kerja per entri: jam mulai terisi otomatis sesuai shift, jam selesai tetap manual. */
const SHIFTS = [
  { nama: 'Pagi', autoMulai: '18:00' },
  { nama: 'Sore', autoMulai: '00:30' },
  { nama: 'Malam', autoMulai: '08:30' },
];
const LEGACY_SHIFT_NAMES = { Siang: 'Sore' };

function shiftAuto(nama) {
  const s = SHIFTS.find(x => x.nama === nama);
  return s ? s.autoMulai : '';
}

const BULAN = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
const BULAN_SINGKAT = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
const HARI = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
const STORAGE_KEY = 'form-lembur-state-v1';
const FORM_TYPES = ['lembur', 'cuti'];
const CUTI_JENIS = ['Cuti Tahunan', 'Sakit', 'Cuti Khusus'];
const CUTI_SIG_KEY = '__cuti__';

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const pad2 = n => String(n).padStart(2, '0');
const ESC_MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ESC_MAP[c]);

/* Keterangan Kegiatan Kerja: dropdown kategori Troubleshoot / Gamas / Instalasi (tercetak "Kategori#<nomor tiket>") atau Manual (bebas). */
const KET_KATEGORI = ['Troubleshoot', 'Gamas', 'Instalasi', 'Manual'];

function ketKategori(k) {
  return KET_KATEGORI.includes(k) ? k : '';
}

function ketParts(row) {
  const ket = String((row && row.keterangan) || '');
  const stored = ketKategori(row && row.kategori);
  if (!stored) {
    const pref = KET_KATEGORI.find(k => k !== 'Manual' && ket.startsWith(k + '#'));
    if (pref) return { kat: pref, ticket: ket.slice(pref.length + 1) };
    return ket ? { kat: 'Manual', ticket: ket } : { kat: '', ticket: '' };
  }
  if (stored === 'Manual') return { kat: stored, ticket: ket };
  const pre = stored + '#';
  return { kat: stored, ticket: ket.startsWith(pre) ? ket.slice(pre.length) : ket };
}

function ketValue(kat, ticket) {
  if (!kat || !ketKategori(kat)) return '';
  if (kat === 'Manual') return ticket;
  return ticket.trim() ? kat + '#' + ticket : '';
}

const KET_HINT = {
  Troubleshoot: 'nomor tiket',
  Gamas: 'Daerah/nomor tiket/outage',
  Instalasi: 'ORD/Akun/nama pelanggan',
  Manual: 'keterangan manual',
};

function ketPlaceholder(kat) {
  return KET_HINT[kat] || 'pilih kategori / ketik manual';
}

function syncKetCell(root, kat) {
  const prefix = root.querySelector('.ket-prefix');
  const inp = root.querySelector('[data-entry-field="keterangan"]');
  const pre = kat && kat !== 'Manual' ? kat + '#' : '';
  prefix.textContent = pre;
  prefix.hidden = !pre;
  inp.placeholder = ketPlaceholder(kat);
}

/* Tanda tangan digital Paraf Karyawan: satu tanda tangan di baris terisi pertama yang ditandatangani, otomatis dipakai baris itu dan baris-baris terisi di bawahnya (baris kosong tidak diberi paraf). */
const SIG_ICON = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>';
const SIG_TEXT_FALLBACK = { ttdKaryawan: 'parafKaryawan' };
const isSig = v => typeof v === 'string' && v.startsWith('data:image/');

function parafAnchor() {
  for (const d of periodeDates(state.periode.bulan, state.periode.tahun)) {
    const key = isoKey(d);
    const r = state.rows[key];
    if (!r) continue;
    if (isSig(r.ttdKaryawan)) return { key, sig: r.ttdKaryawan, text: '' };
    const legacy = String(r.parafKaryawan || '').trim();
    if (legacy) return { key, sig: '', text: legacy };
  }
  return null;
}

function parafUsed(anchor) {
  if (!anchor) return false;
  return periodeDates(state.periode.bulan, state.periode.tahun)
    .some(d => { const k = isoKey(d); return k >= anchor.key && whenAnyFilled(state.rows[k]); });
}

function sigCellHtml(key, anchor) {
  const tgl = fmtDMYFromISO(key);
  if (!whenAnyFilled(state.rows[key])) {
    const hint = anchor && key >= anchor.key
      ? `Paraf karyawan otomatis terisi setelah data lembur hari ini diisi (ikut tanda tangan ${esc(fmtDMYFromISO(anchor.key))}).`
      : 'Isi data lembur hari ini dulu, paraf karyawan baru bisa ditandatangani.';
    return `<div class="sig-hint">${hint}</div>`;
  }
  if (anchor && key >= anchor.key) {
    const title = `Ubah Paraf Karyawan ${esc(fmtDMYFromISO(anchor.key))}`;
    const img = anchor.sig
      ? `<img src="${anchor.sig}" alt="Paraf Karyawan ${esc(fmtDMYFromISO(anchor.key))}">`
      : `<span class="sig-text">${esc(anchor.text)}</span>`;
    return `<button type="button" class="sig-btn sig-signed" data-sig-row="${anchor.key}" data-sig-field="ttdKaryawan" title="${title}">${img}</button>`;
  }
  return `<button type="button" class="sig-btn" data-sig-row="${key}" data-sig-field="ttdKaryawan" aria-label="Tanda tangan Paraf karyawan ${esc(tgl)}">${SIG_ICON}Tanda tangan</button>`;
}

function parafPrintHtml(key, anchor) {
  if (!anchor || key < anchor.key || !whenAnyFilled(state.rows[key])) return '';
  if (anchor.sig) return `<img class="sig-img" src="${anchor.sig}" alt="">`;
  return esc(anchor.text);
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

function fmtLongDate(d) {
  return `${d.getDate()} ${BULAN[d.getMonth()]} ${d.getFullYear()}`;
}

function fmtLongDateFromISO(iso) {
  if (!iso) return '';
  const [y, m, d] = iso.split('-');
  return `${Number(d)} ${BULAN[Number(m) - 1]} ${y}`;
}

function defaultSpl(overrides) {
  return {
    nama: '', jabatan: '', hariTanggal: '',
    waktuMulai: '', waktuSelesai: '', keperluan: '',
    kota: 'Jakarta', tanggalSurat: '',
    ...(overrides || {}),
  };
}

function defaultCuti() {
  return {
    jenis: '', tanggalMulai: '', tanggalSelesai: '', jumlah: '', keterangan: '',
    mulaiManual: false, selesaiManual: false, tanggalMulaiTeks: '', tanggalSelesaiTeks: '',
    saldo: '', diambil: '', sisa: '', sisaManual: false, paraf: '',
  };
}

function defaultState() {
  const now = new Date();
  return {
    ocId: null,
    formType: 'lembur',
    identitas: { nama: '', posisi: '', lokasi: '', nik: '' },
    periode: { bulan: now.getMonth(), tahun: now.getFullYear() },
    rows: {},
    ttd: { pembuatNama: '', pembuatTanggal: '', atasanNama: '', atasanTanggal: '' },
    fotos: [],
    fileName: '',
    cuti: defaultCuti(),
  };
}

function normalizeState(s) {
  if (!s || typeof s !== 'object') return null;
  if (LEGACY_OC_IDS[s.ocId]) s.ocId = LEGACY_OC_IDS[s.ocId];
  delete s.ttdImg;
  delete s.jamKerja;
  const d = defaultState();
  const rows = {};
  if (s.rows && typeof s.rows === 'object') {
    for (const [k, v] of Object.entries(s.rows)) {
      if (!v || typeof v !== 'object') continue;
      const row = { ...v };
      delete row.ttd;
      delete row.ttdUser;
      const rawShift = row.shift || row.jadwal || '';
      const sh = LEGACY_SHIFT_NAMES[rawShift] || rawShift;
      if (SHIFTS.some(x => x.nama === sh)) row.shift = sh;
      else delete row.shift;
      delete row.jadwal;
      delete row.mulaiManual;
      const kp = ketParts(row);
      row.kategori = kp.kat;
      row.keterangan = ketValue(kp.kat, kp.ticket);
      rows[k] = row;
    }
  }
  const signed = Object.keys(rows).filter(k => isSig(rows[k].ttdKaryawan) || String(rows[k].parafKaryawan || '').trim()).sort();
  for (const k of signed.slice(1)) { delete rows[k].ttdKaryawan; delete rows[k].parafKaryawan; }
  const rawCuti = s.cuti && typeof s.cuti === 'object' ? s.cuti : {};
  const cuti = {
    ...defaultCuti(), ...rawCuti,
    sisaManual: !!rawCuti.sisaManual,
    mulaiManual: !!rawCuti.mulaiManual,
    selesaiManual: !!rawCuti.selesaiManual,
    tanggalMulaiTeks: String(rawCuti.tanggalMulaiTeks || ''),
    tanggalSelesaiTeks: String(rawCuti.tanggalSelesaiTeks || ''),
  };
  if (!CUTI_JENIS.includes(cuti.jenis)) cuti.jenis = '';
  if (!isSig(cuti.paraf)) cuti.paraf = '';
  return {
    ...d,
    ...s,
    formType: FORM_TYPES.includes(s.formType) ? s.formType : 'lembur',
    identitas: { ...d.identitas, ...(s.identitas || {}) },
    periode: { ...d.periode, ...(s.periode || {}) },
    rows,
    ttd: { ...d.ttd, ...(s.ttd || {}) },
    fotos: Array.isArray(s.fotos) ? s.fotos.filter(isSig) : [],
    cuti,
  };
}

function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    return normalizeState(JSON.parse(raw));
  } catch {
    return null;
  }
}

let state = loadState() || defaultState();

function save() {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); return true; } catch { return false; }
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
  $('#screen-home').hidden = name !== 'home';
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

function whenAnyFilled(row) {
  return Object.entries(row || {}).some(([k, v]) => !ROW_META_KEYS.has(k) && String(v ?? '').trim() !== '');
}

let selectedKey = '';

function entryDates() {
  return periodeDates(state.periode.bulan, state.periode.tahun);
}

function entryDateLabel(d) {
  return `${HARI[d.getDay()]}, ${d.getDate()} ${BULAN_SINGKAT[d.getMonth()]} ${d.getFullYear()}`;
}

function defaultSelectedKey() {
  const dates = entryDates();
  const today = isoKey(new Date());
  if (dates.some(d => isoKey(d) === today)) return today;
  return isoKey(dates[0]);
}

function ensureSelectedKey() {
  if (!entryDates().some(d => isoKey(d) === selectedKey)) selectedKey = defaultSelectedKey();
}

function syncMulaiState(row) {
  const shift = SHIFTS.some(s => s.nama === row.shift) ? row.shift : '';
  const auto = shift ? shiftAuto(shift) : '';
  const isAuto = !!auto && String(row.mulai || '') === auto;
  $('#mulai-badge').hidden = !isAuto;
  $('.time-auto-wrap').classList.toggle('is-auto', isAuto);
  const hint = $('#mulai-hint');
  hint.textContent = shift
    ? `Jam mulai otomatis ${auto} untuk shift ${shift}. Tetap tercatat di tanggal shift.`
    : 'Pilih jadwal kerja agar jam mulai terisi otomatis, atau ketik manual.';
}

function syncDateOptionMarks() {
  const sel = $('#in-tanggal');
  if (!sel) return;
  const dates = entryDates();
  [...sel.options].forEach((opt, i) => {
    const d = dates[i];
    if (!d) return;
    opt.textContent = entryDateLabel(d) + (whenAnyFilled(state.rows[isoKey(d)]) ? ' \u2022 terisi' : '');
  });
}

function renderEntry() {
  ensureSelectedKey();
  const dates = entryDates();
  const sel = $('#in-tanggal');
  sel.innerHTML = dates.map(d => {
    const key = isoKey(d);
    const filled = whenAnyFilled(state.rows[key]);
    return `<option value="${key}">${esc(entryDateLabel(d))}${filled ? ' \u2022 terisi' : ''}</option>`;
  }).join('');
  sel.value = selectedKey;

  const row = state.rows[selectedKey] || {};
  const shift = SHIFTS.some(s => s.nama === row.shift) ? row.shift : '';
  $$('#shift-group .shift-btn').forEach(btn => {
    const on = btn.dataset.shift === shift;
    btn.classList.toggle('active', on);
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
  });

  $('#in-mulai').value = row.mulai || '';
  syncMulaiState(row);
  $('#in-selesai').value = row.selesai || '';
  $('#in-lokasi-harian').value = row.lokasi || '';
  $('#in-paraf-user').value = row.parafUser || '';

  const kp = ketParts(row);
  $('#entry-ket select[data-ket-kategori]').value = kp.kat;
  syncKetCell($('#entry-ket'), kp.kat);
  $('#in-keterangan').value = kp.ticket;

  refreshEntryParaf();
}

let parafHtml = '';
function refreshEntryParaf() {
  const el = $('#entry-paraf');
  if (!el) return;
  const html = sigCellHtml(selectedKey, parafAnchor());
  if (parafHtml !== html) {
    parafHtml = html;
    el.innerHTML = html;
  }
}

function updatePeriodeText() {
  $('#periode-text').textContent = periodeLabel();
}

function bindTtdValues() {
  $$('[data-ttd]').forEach(el => { el.value = state.ttd[el.dataset.ttd] ?? ''; });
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
        hariTanggal: `${HARI[d.getDay()]}, ${fmtLongDate(d)}`,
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

/* ===================== Foto lembur ===================== */
const FOTO_PER_PAGE = 4;
const FOTO_MAX_DIM = 1280;

function fileToFoto(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, FOTO_MAX_DIM / Math.max(img.naturalWidth, img.naturalHeight));
      const w = Math.max(1, Math.round(img.naturalWidth * scale));
      const h = Math.max(1, Math.round(img.naturalHeight * scale));
      const c = document.createElement('canvas');
      c.width = w; c.height = h;
      const ctx = c.getContext('2d');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);
      URL.revokeObjectURL(url);
      resolve(c.toDataURL('image/jpeg', 0.75));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Gagal membaca foto')); };
    img.src = url;
  });
}

function renderFotos() {
  const list = state.fotos || [];
  $('#foto-count').textContent = list.length ? `${list.length} foto` : '';
  $('#foto-list').innerHTML = list.length
    ? list.map((src, i) => `<div class="foto-item"><img src="${src}" alt="Foto lembur ${i + 1}"><button type="button" class="foto-del" data-foto-del="${i}" aria-label="Hapus foto ${i + 1}">&times;</button></div>`).join('')
    : '<div class="foto-empty">Belum ada foto lembur. Klik &ldquo;Pilih Foto dari Galeri&rdquo; untuk menambahkan.</div>';
}

function renderFotoSheets() {
  const fotos = state.fotos || [];
  const pages = [];
  for (let i = 0; i < fotos.length; i += FOTO_PER_PAGE) {
    const items = fotos.slice(i, i + FOTO_PER_PAGE);
    pages.push(`<section class="sheet sheet-foto">
      <h1 class="foto-title">LAMPIRAN FOTO LEMBUR</h1>
      <div class="foto-grid">${items.map(src => `<div class="foto-box"><img src="${src}" alt=""></div>`).join('')}</div>
    </section>`);
  }
  return pages.join('');
}

/* Nama file PDF: bisa diganti user sebelum cetak; default otomatis dari nama & periode. */
function defaultFileName() {
  const nama = (state.identitas.nama || '').trim() || 'Karyawan';
  if (state.formType === 'cuti') {
    const c = state.cuti;
    const mulai = c.mulaiManual
      ? String(c.tanggalMulaiTeks || '').trim()
      : (c.tanggalMulai ? fmtLongDateFromISO(c.tanggalMulai) : '');
    const tgl = mulai ? ` - ${mulai}` : '';
    return `Form Cuti - ${nama}${tgl}`;
  }
  const { bulan, tahun } = state.periode;
  const nextBulan = (bulan + 1) % 12;
  const nextTahun = bulan === 11 ? tahun + 1 : tahun;
  return `Form Lembur - ${nama} - 16 ${BULAN[bulan]} ${tahun} s.d. 15 ${BULAN[nextBulan]} ${nextTahun}`;
}

function printFileName() {
  const raw = String(state.fileName || '').trim() || defaultFileName();
  const fallback = state.formType === 'cuti' ? 'Form Cuti' : 'Form Lembur';
  return raw.replace(/[\\/:*?"<>|\r\n]+/g, ' ').replace(/\s+/g, ' ').trim() || fallback;
}

function syncFileNameInput() {
  const inp = $('#in-filename');
  if (!inp) return;
  inp.placeholder = defaultFileName();
  inp.value = state.fileName || defaultFileName();
  document.title = printFileName();
}

/* ===================== Data tersimpan & reset ===================== */
const SAVED_KEY = 'form-lembur-saved-v1';
let saveStatusTimer = 0;

function loadSaved() {
  try {
    const raw = localStorage.getItem(SAVED_KEY);
    const list = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list.filter(e => e && e.id && e.state) : [];
  } catch { return []; }
}
function writeSaved(list) {
  try { localStorage.setItem(SAVED_KEY, JSON.stringify(list)); return true; } catch { return false; }
}
function fmtSavedAt(iso) {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  return `${fmtDMY(d)} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}
function savedPeriodLabel(p) {
  const bulan = Number(p.bulan) || 0;
  const tahun = Number(p.tahun) || new Date().getFullYear();
  const nb = (bulan + 1) % 12;
  const nt = bulan === 11 ? tahun + 1 : tahun;
  return `16 ${BULAN[bulan]} ${tahun} s.d. 15 ${BULAN[nb]} ${nt}`;
}
function savedDefaultName() {
  const nama = (state.identitas.nama || '').trim() || 'Tanpa Nama';
  return `${nama} - ${savedPeriodLabel(state.periode)}`;
}
function showSaveStatus(msg, isErr) {
  const el = $('#save-status');
  if (!el) return;
  el.textContent = msg || '';
  el.hidden = !msg;
  el.classList.toggle('is-err', !!isErr);
  clearTimeout(saveStatusTimer);
  if (msg) saveStatusTimer = setTimeout(() => { el.hidden = true; }, 4000);
}
/* Konfirmasi in-page (bukan confirm() bawaan) supaya tetap merespons di browser mobile yang memblokir dialog JS. */
let confirmCb = null;
function askConfirm(title, msg, okLabel, danger, onOk, cancelLabel) {
  confirmCb = onOk;
  $('#confirm-title').textContent = title;
  $('#confirm-msg').textContent = msg;
  const okBtn = $('#confirm-ok');
  okBtn.textContent = okLabel;
  okBtn.className = danger ? 'btn-danger' : 'btn-primary';
  $('#confirm-cancel').hidden = false;
  $('#confirm-cancel').textContent = cancelLabel || 'Batal';
  $('#confirm-modal').hidden = false;
  document.body.style.overflow = 'hidden';
}
function askNotice(title, msg) {
  confirmCb = null;
  $('#confirm-title').textContent = title;
  $('#confirm-msg').textContent = msg;
  const okBtn = $('#confirm-ok');
  okBtn.textContent = 'Mengerti';
  okBtn.className = 'btn-primary';
  $('#confirm-cancel').hidden = true;
  $('#confirm-modal').hidden = false;
  document.body.style.overflow = 'hidden';
}
function closeConfirm(ok) {
  const cb = confirmCb;
  confirmCb = null;
  $('#confirm-modal').hidden = true;
  if ($('#sig-modal').hidden) document.body.style.overflow = '';
  if (ok && cb) cb();
}
function renderSaved() {
  const box = $('#saved-list');
  if (!box) return;
  const list = loadSaved();
  if (!list.length) {
    box.innerHTML = '<div class="saved-empty">Belum ada data tersimpan. Isi form lalu klik &ldquo;Simpan Data&rdquo;.</div>';
    return;
  }
  box.innerHTML = list.map(e => {
    const s = e.state || {};
    const p = s.periode || {};
    const dates = periodeDates(Number(p.bulan) || 0, Number(p.tahun) || new Date().getFullYear());
    const hari = dates.filter(d => whenAnyFilled((s.rows || {})[isoKey(d)])).length;
    const foto = Array.isArray(s.fotos) ? s.fotos.length : 0;
    const oc = getOC(s.ocId);
    const nama = String((s.identitas || {}).nama || '').trim() || 'Tanpa nama';
    const isCuti = s.formType === 'cuti';
    const meta = isCuti
      ? [oc ? oc.name : '-', 'Form Cuti', String((s.cuti || {}).jenis || 'Tanpa jenis')]
      : [oc ? oc.name : '-', savedPeriodLabel(p), `${hari} hari terisi`];
    if (!isCuti && foto) meta.push(`${foto} foto`);
    return `<div class="saved-item" data-saved-id="${esc(e.id)}">
      <div class="saved-info">
        <div class="saved-name">${esc(e.name || 'Tanpa nama')}</div>
        <div class="saved-sub">${esc(nama)} &middot; ${esc(meta.join(' \u00b7 '))}</div>
        <div class="saved-sub">Disimpan ${esc(fmtSavedAt(e.savedAt))}</div>
      </div>
      <div class="saved-item-actions">
        <button type="button" class="btn-outline" data-saved-load="${esc(e.id)}">Muat</button>
        <button type="button" class="btn-danger" data-saved-delete="${esc(e.id)}">Hapus</button>
      </div>
    </div>`;
  }).join('');
}
function saveCurrentData() {
  const name = ($('#in-save-name').value || '').trim() || savedDefaultName();
  const entry = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    name,
    savedAt: new Date().toISOString(),
    state: JSON.parse(JSON.stringify(state)),
  };
  const list = loadSaved();
  list.unshift(entry);
  if (!writeSaved(list)) {
    showSaveStatus('Gagal menyimpan: penyimpanan browser penuh. Hapus data tersimpan atau foto lalu coba lagi.', true);
    return;
  }
  $('#in-save-name').value = '';
  renderSaved();
  showSaveStatus(`Tersimpan: ${name}`);
}
function loadSavedData(id) {
  const entry = loadSaved().find(e => e.id === id);
  if (!entry) return;
  askConfirm('Muat data tersimpan?', `Muat data "${entry.name}"? Isian form saat ini akan diganti.`, 'Muat', false, () => {
    let next = null;
    try { next = normalizeState(JSON.parse(JSON.stringify(entry.state))); } catch { next = null; }
    if (!next || !getOC(next.ocId)) { showSaveStatus('Data tersimpan tidak bisa dimuat (rusak).', true); return; }
    closeSigModal();
    selectedKey = '';
    parafHtml = '';
    state = next;
    save();
    openForm();
    renderSaved();
    showSaveStatus(`Dimuat: ${entry.name}`);
  });
}
function deleteSavedData(id) {
  const entry = loadSaved().find(e => e.id === id);
  if (!entry) return;
  askConfirm('Hapus data tersimpan?', `Hapus data tersimpan "${entry.name}"?`, 'Hapus', true, () => {
    if (!writeSaved(loadSaved().filter(e => e.id !== id))) { showSaveStatus('Gagal menghapus data tersimpan.', true); return; }
    renderSaved();
    showSaveStatus(`Terhapus: ${entry.name}`);
  });
}
function resetForm() {
  askConfirm('Reset semua isian?', 'Reset semua isian form? Identitas, rincian lembur, data cuti, tanda tangan, dan foto akan dikosongkan. Data yang sudah disimpan tidak ikut terhapus.', 'Reset', true, () => {
    closeSigModal();
    const fresh = defaultState();
    fresh.ocId = state.ocId;
    fresh.periode = { ...state.periode };
    selectedKey = '';
    parafHtml = '';
    state = fresh;
    save();
    openForm();
    renderSaved();
    showSaveStatus('Semua isian form sudah direset.');
  });
}

/* ===================== Form Cuti ===================== */
function cutiAutoSisa() {
  const s = String(state.cuti.saldo ?? '').trim().replace(',', '.');
  const d = String(state.cuti.diambil ?? '').trim().replace(',', '.');
  if (s === '' || d === '') return '';
  const sn = Number(s), dn = Number(d);
  if (!isFinite(sn) || !isFinite(dn)) return '';
  return String(Math.round((sn - dn) * 100) / 100);
}

function renderCutiSisaInput() {
  const c = state.cuti;
  const auto = cutiAutoSisa();
  const manual = !!c.sisaManual;
  if (!manual) c.sisa = auto;
  const inp = $('#c-sisa');
  if (!manual || document.activeElement !== inp) inp.value = c.sisa || '';
  const isAuto = !manual && auto !== '';
  $('#c-sisa-badge').hidden = !isAuto;
  $('#c-sisa-wrap').classList.toggle('is-auto', isAuto);
  const hint = $('#c-sisa-hint');
  if (manual) hint.textContent = 'Sisa Cuti tahunan diisi manual. Kosongkan kolom Sisa Cuti untuk kembali menghitung otomatis (Saldo Cuti - Cuti yang diambil).';
  else if (isAuto) hint.textContent = 'Sisa Cuti tahunan dihitung otomatis: Saldo Cuti - Cuti yang diambil.';
  else hint.textContent = 'Isi Saldo Cuti dan Cuti yang diambil agar Sisa Cuti tahunan terhitung otomatis, atau ketik manual.';
}

function renderCutiParaf() {
  const el = $('#c-paraf');
  if (!el) return;
  const paraf = state.cuti.paraf;
  el.innerHTML = isSig(paraf)
    ? `<button type="button" class="sig-btn sig-signed" data-cuti-sig title="Ubah Paraf Karyawan"><img src="${paraf}" alt="Paraf Karyawan"></button>`
    : `<button type="button" class="sig-btn" data-cuti-sig>${SIG_ICON}Tanda tangan</button>`;
}

function renderCuti() {
  const c = state.cuti;
  $('#c-jenis').value = CUTI_JENIS.includes(c.jenis) ? c.jenis : '';
  $('#c-mulai').hidden = !!c.mulaiManual;
  $('#c-mulai-manual').hidden = !c.mulaiManual;
  $('#c-mulai').value = c.tanggalMulai || '';
  $('#c-mulai-manual').value = c.tanggalMulaiTeks || '';
  $('#c-mulai-lbl').htmlFor = c.mulaiManual ? 'c-mulai-manual' : 'c-mulai';
  $('#c-selesai').hidden = !!c.selesaiManual;
  $('#c-selesai-manual').hidden = !c.selesaiManual;
  $('#c-selesai').value = c.tanggalSelesai || '';
  $('#c-selesai-manual').value = c.tanggalSelesaiTeks || '';
  $('#c-selesai-lbl').htmlFor = c.selesaiManual ? 'c-selesai-manual' : 'c-selesai';
  $$('[data-cuti-date-mode]').forEach(btn => {
    const on = btn.dataset.cutiDateMode === 'mulai' ? !!c.mulaiManual : !!c.selesaiManual;
    btn.textContent = on ? 'Pakai kalender' : 'Isi manual';
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    btn.classList.toggle('is-on', on);
  });
  $('#c-jumlah').value = c.jumlah || '';
  $('#c-keterangan').value = c.keterangan || '';
  $('#c-saldo').value = c.saldo || '';
  $('#c-diambil').value = c.diambil || '';
  renderCutiSisaInput();
  renderCutiParaf();
}

function toggleCutiDateMode(key) {
  const c = state.cuti;
  if (key === 'mulai') {
    c.mulaiManual = !c.mulaiManual;
    if (c.mulaiManual && !String(c.tanggalMulaiTeks || '').trim() && c.tanggalMulai) {
      c.tanggalMulaiTeks = fmtDMYFromISO(c.tanggalMulai);
    }
  } else if (key === 'selesai') {
    c.selesaiManual = !c.selesaiManual;
    if (c.selesaiManual && !String(c.tanggalSelesaiTeks || '').trim() && c.tanggalSelesai) {
      c.tanggalSelesaiTeks = fmtDMYFromISO(c.tanggalSelesai);
    }
  } else {
    return;
  }
  save();
  renderCuti();
  if (!state.fileName) syncFileNameInput();
}

function renderIdentInputs() {
  $$('[data-ident]').forEach(el => { el.value = state.identitas[el.dataset.ident] ?? ''; });
}

function switchView(type) {
  if (!FORM_TYPES.includes(type) || state.formType === type) return;
  state.formType = type;
  state.fileName = '';
  save();
  openForm();
}

function openForm() {
  const oc = getOC(state.ocId);
  if (!oc) { showScreen('oc'); return; }
  const isCuti = state.formType === 'cuti';

  $('#topbar-logo').innerHTML = oc.logo
    ? `<img src="${esc(oc.logo)}" alt="">`
    : `<span class="oc-initials">${esc(initials(oc.name))}</span>`;
  $('#topbar-name').textContent = oc.name;
  $('#lbl-nik').textContent = oc.nikLabel;
  $('#c-lbl-nik').textContent = oc.nikLabel;

  $('#view-lembur').hidden = isCuti;
  $('#view-cuti').hidden = !isCuti;
  $$('.form-tab').forEach(tab => {
    const on = tab.dataset.view === state.formType;
    tab.classList.toggle('is-active', on);
    tab.setAttribute('aria-selected', on ? 'true' : 'false');
  });

  renderIdentInputs();
  populatePeriodeSelects();
  $('#in-bulan').value = String(state.periode.bulan);
  $('#in-tahun').value = String(state.periode.tahun);

  renderSplList();
  bindTtdValues();
  renderEntry();
  renderFotos();
  renderSaved();
  renderCuti();
  syncFileNameInput();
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

/* Tanda tangan "Karyawan yang membuat absensi" mengikuti Paraf Karyawan di tabel. */
function bottomPembuatSigHtml() {
  const anchor = parafAnchor();
  if (!parafUsed(anchor)) return '';
  return anchor.sig
    ? `<img class="sig-img ttd-bottom-img" src="${anchor.sig}" alt="">`
    : `<span class="sig-text">${esc(anchor.text)}</span>`;
}

/* Rentang tanggal cuti tercetak: mode kalender (dd/mm/yyyy) atau teks manual bebas. */
function cutiTanggalRange() {
  const c = state.cuti;
  const blankRange = 'mulai _________ sampai _________';
  const mulaiRaw = c.mulaiManual ? String(c.tanggalMulaiTeks || '').trim() : (c.tanggalMulai ? fmtDMYFromISO(c.tanggalMulai) : '');
  const selesaiRaw = c.selesaiManual ? String(c.tanggalSelesaiTeks || '').trim() : (c.tanggalSelesai ? fmtDMYFromISO(c.tanggalSelesai) : '');
  if (!mulaiRaw && !selesaiRaw) return blankRange;
  const mulai = esc(mulaiRaw), selesai = esc(selesaiRaw);
  if (c.mulaiManual || c.selesaiManual) {
    if (selesaiRaw) return `mulai ${mulaiRaw ? mulai : '_________'} sampai ${selesai}`;
    return `mulai ${mulai}`;
  }
  return `mulai ${mulaiRaw ? mulai : '_________'} sampai ${selesaiRaw ? selesai : '_________'}`;
}

function cutiSheetHtml(oc) {
  const id = state.identitas;
  const ttd = state.ttd;
  const c = state.cuti;
  const logoOC = oc.logo
    ? `<img class="cuti-logo cuti-logo-oc" src="${esc(logoSrc(oc.logo))}" alt="">`
    : `<span class="cuti-logo cuti-logo-oc oc-text-logo">${esc(oc.name)}</span>`;
  const sel = CUTI_JENIS.includes(c.jenis) ? c.jenis : '';
  const blankRange = 'mulai _________ sampai _________';
  const range = cutiTanggalRange();
  const jumlah = String(c.jumlah ?? '').trim();
  const rows = CUTI_JENIS.map(j => {
    const on = j === sel;
    const isTahunan = j === 'Cuti Tahunan';
    const tanggal = on ? range : (isTahunan ? '' : blankRange);
    const hari = on ? (jumlah ? `${esc(jumlah)} Hari` : '______ Hari') : (isTahunan ? '' : '______ Hari');
    return `<tr>
        <td>${esc(j)}</td>
        <td>${tanggal}</td>
        <td>${hari}</td>
        <td class="ket">${on ? esc(c.keterangan) : ''}</td>
      </tr>`;
  }).join('');
  const tglLong = iso => (iso ? fmtLongDateFromISO(iso) : '________________');
  const paraf = isSig(c.paraf) ? `<img class="sig-img" src="${c.paraf}" alt="">` : '';
  const auto = cutiAutoSisa();
  const sisa = !c.sisaManual && auto !== '' ? auto : c.sisa;
  return `
  <section class="sheet sheet-cuti">
    <div class="cuti-head">
      <h1>FORM KETERANGAN ABSENSI</h1>
      ${logoOC}
      <img class="cuti-logo cuti-logo-biznet" src="${esc(logoSrc(BIZNET_LOGO))}" alt="">
    </div>
    <table class="cuti-ident">
      <colgroup><col style="width:21.3%"><col style="width:29.3%"><col style="width:17.8%"><col style="width:31.6%"></colgroup>
      <tbody>
        <tr><th>Nama Lengkap:</th><td>${esc(id.nama)}</td><th>Lokasi :</th><td>${esc(id.lokasi)}</td></tr>
        <tr><th>Posisi :</th><td>${esc(id.posisi)}</td><th>${esc(oc.nikLabel)} :</th><td>${esc(id.nik)}</td></tr>
      </tbody>
    </table>
    <table class="cuti-tbl">
      <colgroup><col style="width:30.7%"><col style="width:35.7%"><col style="width:21.3%"><col style="width:12.3%"></colgroup>
      <thead>
        <tr><th>Jenis Cuti</th><th>Tanggal</th><th>Jumlah Cuti</th><th class="ket">Keterangan</th></tr>
      </thead>
      <tbody>${rows}</tbody>
    </table>
    <div class="cuti-mid">
      <table class="cuti-saldo">
        <colgroup><col style="width:69.4%"><col style="width:30.6%"></colgroup>
        <tbody>
          <tr><th>Saldo Cuti :</th><td>${esc(c.saldo)}</td></tr>
          <tr><th>Cuti yang diambil :</th><td>${esc(c.diambil)}</td></tr>
          <tr><th>Sisa Cuti tahunan:</th><td>${esc(sisa)}</td></tr>
        </tbody>
      </table>
      <div class="cuti-notes">
        <p>Keterangan:</p>
        <p class="n">1. Ketidakhadiran karena sakit, wajib melampirakan surat dokter</p>
      </div>
    </div>
    <div class="cuti-ttd">
      <div></div>
      <div>
        <div class="role">Karyawan yang bersangkutan,</div>
        <div class="space">${paraf}</div>
        <div class="nama">${parenName(id.nama)}</div>
        <div class="tgl">Tanggal: ${tglLong(ttd.pembuatTanggal)}</div>
      </div>
      <div></div>
      <div>
        <div class="role">Mengetahui atasan,</div>
        <div class="space"></div>
        <div class="nama">${parenName(ttd.atasanNama)}</div>
        <div class="tgl">Tanggal: ${tglLong(ttd.atasanTanggal)}</div>
      </div>
    </div>
  </section>`;
}

function renderPrint() {
  const oc = getOC(state.ocId);
  if (!oc) return;
  if (state.formType === 'cuti') {
    $('#print-root').innerHTML = cutiSheetHtml(oc);
    return;
  }

  const { bulan, tahun } = state.periode;
  const dates = periodeDates(bulan, tahun);
  const nextBulan = (bulan + 1) % 12;
  const nextTahun = bulan === 11 ? tahun + 1 : tahun;
  const id = state.identitas;
  const ttd = state.ttd;

  const logoOC = cls => oc.logo
    ? `<img class="${cls}" src="${esc(logoSrc(oc.logo))}" alt="">`
    : `<span class="${cls} oc-text-logo">${esc(oc.name)}</span>`;

  const anchor = parafAnchor();
  const rowHtml = dates.map((d, i) => {
    const key = isoKey(d);
    const r = state.rows[key] || {};
    return `<tr>
      <td class="tc">${i + 1}</td>
      <td class="tc">${fmtDMY(d)}</td>
      <td>${esc(r.lokasi)}</td>
      <td class="tc">${esc(r.mulai)}</td>
      <td class="tc">${esc(r.selesai)}</td>
      <td class="tc">${parafPrintHtml(key, anchor)}</td>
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
        <col style="width:3.8%"><col style="width:11.9%"><col style="width:18.6%">
        <col style="width:8.5%"><col style="width:8.5%"><col style="width:11.3%"><col style="width:8.5%"><col style="width:28.9%">
      </colgroup>
      <thead>
        <tr class="h1">
          <th rowspan="2">No</th><th rowspan="2">Tanggal</th><th rowspan="2">Lokasi</th>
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
        <div class="ttd-space">${bottomPembuatSigHtml()}</div>
        <div class="ttd-name">${parenName(id.nama)}</div>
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
    const tglSurat = spl.tanggalSurat ? fmtLongDateFromISO(spl.tanggalSurat) : '____/____/______';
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

  $('#print-root').innerHTML = page1 + splPages.join('') + renderFotoSheets();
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

/* Validasi ringan sebelum cetak: peringatan, bukan larangan mencetak. */
const TIME_RE = /^([01]?\d|2[0-3])[:.]([0-5]\d)$/;

function timeMinutes(v) {
  const m = TIME_RE.exec(String(v || '').trim());
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

function collectPrintIssues() {
  const issues = [];
  const id = state.identitas;
  const oc = getOC(state.ocId);
  const missing = [];
  if (!String(id.nama || '').trim()) missing.push('Nama Lengkap');
  if (!String(id.posisi || '').trim()) missing.push('Posisi');
  if (!String(id.lokasi || '').trim()) missing.push('Lokasi');
  if (!String(id.nik || '').trim()) missing.push(oc ? oc.nikLabel : 'NIK');
  if (missing.length) issues.push(`Identitas belum diisi: ${missing.join(', ')}.`);

  if (state.formType === 'cuti') {
    const c = state.cuti;
    if (!CUTI_JENIS.includes(c.jenis)) issues.push('Jenis cuti belum dipilih.');
    const mulaiKosong = c.mulaiManual ? !String(c.tanggalMulaiTeks || '').trim() : !c.tanggalMulai;
    const selesaiKosong = c.selesaiManual ? !String(c.tanggalSelesaiTeks || '').trim() : !c.tanggalSelesai;
    if (mulaiKosong || selesaiKosong) {
      const which = mulaiKosong && selesaiKosong ? '' : (mulaiKosong ? ' (tanggal mulai)' : ' (tanggal selesai)');
      issues.push(`Tanggal cuti belum lengkap${which}.`);
    }
    if (!c.mulaiManual && !c.selesaiManual && c.tanggalMulai && c.tanggalSelesai && c.tanggalSelesai < c.tanggalMulai) {
      issues.push('Tanggal selesai cuti lebih awal dari tanggal mulai.');
    }
    if (!String(c.jumlah ?? '').trim()) issues.push('Jumlah cuti belum diisi.');
    const auto = cutiAutoSisa();
    const sisaRaw = String((!c.sisaManual && auto !== '' ? auto : c.sisa) ?? '').trim();
    const sisaNum = Number(sisaRaw.replace(',', '.'));
    if (sisaRaw !== '' && isFinite(sisaNum) && sisaNum < 0) {
      issues.push(`Sisa cuti minus (${sisaRaw} hari) — cek lagi Saldo Cuti dan Cuti yang diambil.`);
    }
    return issues;
  }

  let terisi = 0;
  for (const d of periodeDates(state.periode.bulan, state.periode.tahun)) {
    const r = state.rows[isoKey(d)];
    if (!whenAnyFilled(r)) continue;
    terisi++;
    const tgl = fmtDMY(d);
    const mulai = String(r.mulai || '').trim();
    const selesai = String(r.selesai || '').trim();
    if (!mulai && !selesai) {
      issues.push(`${tgl}: Jam Mulai dan Jam Selesai belum diisi.`);
      continue;
    }
    if (!mulai) issues.push(`${tgl}: Jam Mulai belum diisi.`);
    else if (timeMinutes(mulai) === null) issues.push(`${tgl}: Jam Mulai "${mulai}" formatnya aneh (contoh benar 18:00).`);
    if (!selesai) issues.push(`${tgl}: Jam Selesai belum diisi.`);
    else if (timeMinutes(selesai) === null) issues.push(`${tgl}: Jam Selesai "${selesai}" formatnya aneh (contoh benar 19:30).`);
    const mm = timeMinutes(mulai);
    const sm = timeMinutes(selesai);
    if (mm !== null && sm !== null && mm === sm) issues.push(`${tgl}: Jam Mulai dan Jam Selesai sama (${mulai}).`);
  }
  if (!terisi) issues.push('Belum ada hari lembur yang diisi di periode ini.');
  return issues;
}

function printIssuesMessage(issues) {
  const MAX = 8;
  const lines = issues.slice(0, MAX).map(s => '• ' + s);
  if (issues.length > MAX) lines.push(`• …dan ${issues.length - MAX} lainnya.`);
  return lines.join('\n') + '\n\nTetap cetak sekarang?';
}

async function doPrintNow() {
  renderPrint();
  await waitPrintImages();
  document.title = printFileName();
  window.print();
}

async function doPrint() {
  if (!getOC(state.ocId)) return;
  const issues = collectPrintIssues();
  if (issues.length) {
    askConfirm('Ada yang perlu dicek sebelum cetak', printIssuesMessage(issues), 'Tetap Cetak', false, doPrintNow, 'Perbaiki');
    return;
  }
  doPrintNow();
}

/* ===================== Modal tanda tangan ===================== */
const sig = { key: null, field: null, canvas: null, ctx: null, dpr: 1, drawing: false, hasInk: false, last: null, lastMid: null, bbox: null };

function sigPos(e) {
  const rect = sig.canvas.getBoundingClientRect();
  return { x: e.clientX - rect.left, y: e.clientY - rect.top };
}

function sigExtend(p) {
  const b = sig.bbox;
  if (!b) { sig.bbox = { minX: p.x, minY: p.y, maxX: p.x, maxY: p.y }; return; }
  if (p.x < b.minX) b.minX = p.x;
  if (p.y < b.minY) b.minY = p.y;
  if (p.x > b.maxX) b.maxX = p.x;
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

function sigLabel(field) {
  return 'Paraf Karyawan';
}

function openSigModal(key, field) {
  const isCuti = key === CUTI_SIG_KEY && field === 'paraf';
  if (!isCuti && !SIG_TEXT_FALLBACK[field]) return;
  sig.key = key;
  sig.field = field;
  const r = isCuti ? state.cuti : (state.rows[key] || {});
  $('#sig-sub').textContent = isCuti
    ? `${sigLabel(field)} — Form Cuti (Form Keterangan Absensi). Tanda tangan ini tercetak di atas nama Karyawan yang bersangkutan.`
    : `${sigLabel(field)} — ${fmtDMYFromISO(key)}. Tanda tangan ini otomatis dipakai untuk baris ini dan baris-baris terisi di bawahnya.`;
  $('#sig-delete').hidden = !isSig(r[field]) && !String(r[SIG_TEXT_FALLBACK[field]] || '').trim();
  $('#sig-modal').hidden = false;
  document.body.style.overflow = 'hidden';
  sigSetupCanvas();
}

function closeSigModal() {
  $('#sig-modal').hidden = true;
  document.body.style.overflow = '';
  sig.key = null;
  sig.field = null;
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

function clearParafRows(exceptKey) {
  for (const [k, r] of Object.entries(state.rows)) {
    if (k === exceptKey || !r) continue;
    delete r.ttdKaryawan;
    delete r.parafKaryawan;
  }
}

function saveSignature() {
  if (!sig.hasInk || !sig.key || !sig.field) return;
  if (sig.key === CUTI_SIG_KEY) {
    state.cuti.paraf = exportSignature();
    save();
    closeSigModal();
    renderCuti();
    return;
  }
  clearParafRows(sig.key);
  const row = state.rows[sig.key] || (state.rows[sig.key] = {});
  row[sig.field] = exportSignature();
  delete row[SIG_TEXT_FALLBACK[sig.field]];
  save();
  closeSigModal();
  renderEntry();
  renderSplList();
}

function deleteSignature() {
  if (sig.key === CUTI_SIG_KEY) {
    state.cuti.paraf = '';
    save();
    closeSigModal();
    renderCuti();
    return;
  }
  clearParafRows(null);
  if (sig.key && sig.field) save();
  closeSigModal();
  renderEntry();
  renderSplList();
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
    if (e.key !== 'Escape') return;
    if (!$('#sig-modal').hidden) closeSigModal();
    else if (!$('#confirm-modal').hidden) closeConfirm(false);
  });
}

/* ===================== Event ===================== */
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

  $('#menu-lembur').addEventListener('click', () => {
    showScreen('oc');
    window.scrollTo(0, 0);
  });

  $('#btn-home-back').addEventListener('click', () => {
    showScreen('home');
    document.title = 'Form Lembur';
    window.scrollTo(0, 0);
  });

  $('#btn-back').addEventListener('click', () => {
    showScreen('oc');
    document.title = 'Form Lembur Online';
    window.scrollTo(0, 0);
  });

  $$('.btn-print').forEach(btn => btn.addEventListener('click', doPrint));

  $$('.form-tab').forEach(tab => tab.addEventListener('click', () => switchView(tab.dataset.view)));

  $('#screen-form').addEventListener('input', e => {
    const inp = e.target.closest('[data-ident]');
    if (!inp) return;
    const key = inp.dataset.ident;
    state.identitas[key] = inp.value;
    save();
    $$(`[data-ident="${key}"]`).forEach(el => { if (el !== inp) el.value = inp.value; });
    renderSplList();
    if (key === 'nama' && !state.fileName) syncFileNameInput();
  });

  const onCutiField = e => {
    const inp = e.target.closest('[data-cuti-field]');
    if (!inp) return;
    const field = inp.dataset.cutiField;
    const c = state.cuti;
    if (field === 'sisa') {
      const v = inp.value;
      c.sisa = v;
      c.sisaManual = v.trim() !== '' && v.trim() !== cutiAutoSisa();
    } else if (field === 'saldo' || field === 'diambil') {
      c[field] = inp.value;
    } else {
      c[field] = inp.value;
    }
    save();
    if (field === 'saldo' || field === 'diambil' || field === 'sisa') renderCutiSisaInput();
    if (!state.fileName && (field === 'tanggalMulai' || field === 'tanggalSelesai' || field === 'tanggalMulaiTeks' || field === 'tanggalSelesaiTeks')) syncFileNameInput();
  };
  $('#view-cuti').addEventListener('input', onCutiField);
  $('#view-cuti').addEventListener('change', onCutiField);
  $('#view-cuti').addEventListener('click', e => {
    const modeBtn = e.target.closest('[data-cuti-date-mode]');
    if (modeBtn) { toggleCutiDateMode(modeBtn.dataset.cutiDateMode); return; }
    if (e.target.closest('[data-cuti-sig]')) openSigModal(CUTI_SIG_KEY, 'paraf');
  });

  $('#in-filename').addEventListener('input', e => {
    const v = e.target.value;
    state.fileName = v.trim() === defaultFileName().trim() ? '' : v;
    save();
    document.title = printFileName();
  });

  $('#in-bulan').addEventListener('change', e => {
    state.periode.bulan = Number(e.target.value);
    selectedKey = '';
    save(); renderEntry(); updatePeriodeText(); renderSplList();
    if (!state.fileName) syncFileNameInput();
  });
  $('#in-tahun').addEventListener('change', e => {
    state.periode.tahun = Number(e.target.value);
    selectedKey = '';
    save(); renderEntry(); updatePeriodeText(); renderSplList();
    if (!state.fileName) syncFileNameInput();
  });

  $('#in-tanggal').addEventListener('change', e => {
    selectedKey = e.target.value;
    renderEntry();
  });

  const onEntryField = e => {
    const inp = e.target.closest('[data-entry-field]');
    if (!inp || !inp.isConnected) return;
    ensureSelectedKey();
    const row = state.rows[selectedKey] || (state.rows[selectedKey] = {});
    const field = inp.dataset.entryField;
    if (field === 'keterangan') {
      let kat = ketKategori(row.kategori);
      if (!kat && e.type === 'input' && inp.value.trim()) {
        kat = 'Manual';
        row.kategori = kat;
        $('#entry-ket select[data-ket-kategori]').value = kat;
        syncKetCell($('#entry-ket'), kat);
      }
      if (kat && kat !== 'Manual') {
        const pre = kat + '#';
        if (inp.value.startsWith(pre)) inp.value = inp.value.slice(pre.length);
      }
      row.keterangan = ketValue(kat, inp.value);
    } else {
      row[field] = inp.value;
    }
    if (field === 'mulai') syncMulaiState(row);
    save();
    syncDateOptionMarks();
    renderSplList();
    refreshEntryParaf();
  };
  $('#entry-form').addEventListener('input', onEntryField);
  $('#entry-form').addEventListener('change', onEntryField);

  $('#entry-form').addEventListener('change', e => {
    const sel = e.target.closest('select[data-ket-kategori]');
    if (!sel) return;
    ensureSelectedKey();
    const row = state.rows[selectedKey] || (state.rows[selectedKey] = {});
    const { ticket } = ketParts(row);
    const kat = ketKategori(sel.value);
    row.kategori = kat;
    row.keterangan = ketValue(kat, ticket);
    save();
    renderEntry();
    renderSplList();
  });

  $('#entry-form').addEventListener('click', e => {
    const shiftBtn = e.target.closest('.shift-btn');
    if (shiftBtn) {
      ensureSelectedKey();
      const row = state.rows[selectedKey] || (state.rows[selectedKey] = {});
      const nama = shiftBtn.dataset.shift;
      row.shift = nama;
      row.mulai = shiftAuto(nama);
      save();
      syncDateOptionMarks();
      renderSplList();
      renderEntry();
      return;
    }
    const btn = e.target.closest('.sig-btn');
    if (btn) openSigModal(btn.dataset.sigRow, btn.dataset.sigField);
  });

  initSigPad();

  $('#btn-foto').addEventListener('click', () => $('#in-foto').click());
  $('#in-foto').addEventListener('change', async e => {
    const files = [...(e.target.files || [])].filter(f => /^image\//.test(f.type));
    e.target.value = '';
    if (!files.length) return;
    const before = state.fotos.length;
    for (const f of files) {
      try { state.fotos.push(await fileToFoto(f)); } catch { /* lewati file rusak */ }
    }
    if (!save()) {
      state.fotos.length = before;
      save();
      askNotice('Penyimpanan browser penuh', 'Penyimpanan browser penuh. Hapus beberapa foto lalu coba lagi.');
    }
    renderFotos();
  });
  $('#foto-list').addEventListener('click', e => {
    const btn = e.target.closest('[data-foto-del]');
    if (!btn) return;
    state.fotos.splice(Number(btn.dataset.fotoDel), 1);
    save();
    renderFotos();
  });

  $('#saved-list').addEventListener('click', e => {
    const loadBtn = e.target.closest('[data-saved-load]');
    if (loadBtn) { loadSavedData(loadBtn.dataset.savedLoad); return; }
    const delBtn = e.target.closest('[data-saved-delete]');
    if (delBtn) deleteSavedData(delBtn.dataset.savedDelete);
  });
  $('#btn-save-data').addEventListener('click', saveCurrentData);
  $('#btn-reset').addEventListener('click', resetForm);
  $('#confirm-ok').addEventListener('click', () => closeConfirm(true));
  $('#confirm-cancel').addEventListener('click', () => closeConfirm(false));
  $('#confirm-backdrop').addEventListener('click', () => closeConfirm(false));

  const onTtd = e => {
    const t = e.target;
    if (t.dataset && t.dataset.ttd) {
      state.ttd[t.dataset.ttd] = t.value;
      save();
      $$(`[data-ttd="${t.dataset.ttd}"]`).forEach(el => { if (el !== t) el.value = t.value; });
    }
  };
  document.addEventListener('input', onTtd);
  document.addEventListener('change', onTtd);

  showScreen('home');
}

init();
