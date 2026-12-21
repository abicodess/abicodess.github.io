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
const ROW_META_KEYS = new Set(['ttd', 'mulaiManual']);

const BULAN = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
const HARI = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
const STORAGE_KEY = 'form-lembur-state-v1';

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const pad2 = n => String(n).padStart(2, '0');
const ESC_MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ESC_MAP[c]);

/* Jam kerja per shift; Jam Mulai lembur otomatis = jam selesai shift yang dipilih. */
const JADWAL_SHIFTS = [
  { nama: 'Pagi', jamMulai: '07:00', jamSelesai: '15:00' },
  { nama: 'Siang', jamMulai: '15:00', jamSelesai: '23:00' },
  { nama: 'Malam', jamMulai: '23:00', jamSelesai: '07:00' },
];

function shiftSelesai(nama) {
  const sh = JADWAL_SHIFTS.find(s => s.nama === nama);
  return sh ? sh.jamSelesai : '';
}

function renderJamKerjaOptions() {
  $('#in-jamkerja').innerHTML = '<option value="">-</option>' + JADWAL_SHIFTS
    .map(s => `<option value="${esc(s.nama)}">${esc(s.nama)} (${s.jamMulai}–${s.jamSelesai})</option>`)
    .join('');
}

function timeInputHtml(field, value, aria) {
  return `<input type="time" data-field="${field}" value="${esc(value)}" step="60" aria-label="${esc(aria)}">`;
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
    jamKerja: '',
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
    delete s.ttdImg;
    const d = defaultState();
    let jamKerja = JADWAL_SHIFTS.some(j => j.nama === s.jamKerja) ? s.jamKerja : '';
    const rows = {};
    if (s.rows && typeof s.rows === 'object') {
      for (const [k, v] of Object.entries(s.rows)) {
        if (!v || typeof v !== 'object') continue;
        const row = { ...v };
        delete row.ttd;
        if (row.jadwal) {
          if (!jamKerja && JADWAL_SHIFTS.some(j => j.nama === row.jadwal)) jamKerja = row.jadwal;
          delete row.jadwal;
        }
        rows[k] = row;
      }
    }
    const auto = shiftSelesai(jamKerja);
    if (auto) Object.values(rows).forEach(r => { if (!r.mulaiManual && !r.mulai && rowHasContent(r)) r.mulai = auto; });
    return {
      ...d,
      ...s,
      identitas: { ...d.identitas, ...(s.identitas || {}) },
      periode: { ...d.periode, ...(s.periode || {}) },
      rows,
      jamKerja,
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

function whenAnyFilled(row) {
  return Object.entries(row || {}).some(([k, v]) => !ROW_META_KEYS.has(k) && String(v ?? '').trim() !== '');
}

function rowHasContent(row) {
  return Object.entries(row || {}).some(([k, v]) => !ROW_META_KEYS.has(k) && k !== 'mulai' && String(v ?? '').trim() !== '');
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
      <td>${timeInputHtml('mulai', r.mulai, `Jam mulai ${tgl}`)}</td>
      <td>${timeInputHtml('selesai', r.selesai, `Jam selesai ${tgl}`)}</td>
      <td><input type="text" data-field="parafKaryawan" value="${esc(r.parafKaryawan)}" autocomplete="off" aria-label="Paraf karyawan ${tgl}"></td>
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
  $('#in-jamkerja').value = state.jamKerja;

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
      <td class="tc">${esc(r.mulai)}</td>
      <td class="tc">${esc(r.selesai)}</td>
      <td class="tc">${esc(r.parafKaryawan)}</td>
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
        <div class="ttd-space"></div>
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

/* ===================== Event ===================== */
const IDENT_FIELDS = { 'in-nama': 'nama', 'in-posisi': 'posisi', 'in-lokasi': 'lokasi', 'in-nik': 'nik' };

function renderLokasiOptions() {
  $('#lokasi-options').innerHTML = LOKASI_OPTIONS.map(v => `<option value="${esc(v)}"></option>`).join('');
}

function init() {
  renderOCList();
  renderLokasiOptions();
  renderJamKerjaOptions();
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

  $('#in-jamkerja').addEventListener('change', e => {
    state.jamKerja = e.target.value;
    const auto = shiftSelesai(state.jamKerja);
    if (auto) {
      Object.values(state.rows).forEach(r => {
        if (r && !r.mulaiManual && rowHasContent(r)) r.mulai = auto;
      });
    }
    save(); renderRows(); renderSplList();
  });

  const onRowField = e => {
    const inp = e.target.closest('input[data-field], select[data-field]');
    if (!inp) return;
    const tr = inp.closest('tr');
    const key = tr.dataset.key;
    const row = state.rows[key] || (state.rows[key] = {});
    const field = inp.dataset.field;
    row[field] = inp.value;
    if (field === 'mulai') {
      row.mulaiManual = !!inp.value;
    } else if (!row.mulaiManual) {
      const content = rowHasContent(row);
      const next = content ? shiftSelesai(state.jamKerja) : '';
      const val = next || (content ? row.mulai : '');
      if (val !== row.mulai) {
        row.mulai = val;
        const mulaiInp = tr.querySelector('input[data-field="mulai"]');
        if (mulaiInp) mulaiInp.value = val;
      }
    }
    tr.classList.toggle('row-filled', whenAnyFilled(row));
    save();
    renderSplList();
  };
  $('#rows-body').addEventListener('input', onRowField);
  $('#rows-body').addEventListener('change', onRowField);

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
