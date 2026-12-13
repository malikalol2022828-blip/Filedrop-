'use strict';

const $ = (s) => document.querySelector(s);
const drop = $('#drop');
const fileInput = $('#fileInput');
const queueEl = $('#queue');
const grid = $('#grid');
const emptyEl = $('#empty');
const countEl = $('#count');
const searchEl = $('#search');
const viewer = $('#viewer');
const viewerBody = $('#viewerBody');

const canShare = typeof navigator.share === 'function' && window.matchMedia('(pointer: coarse)').matches;

let files = [];
let filter = 'all';
let config = { maxFileSizeMB: 500, deleteRequiresPassword: false };

// ---------- Вспомогательное ----------
function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function fmtSize(b) {
  if (b < 1024) return b + ' Б';
  const u = ['КБ', 'МБ', 'ГБ', 'ТБ'];
  let i = -1;
  do { b /= 1024; i++; } while (b >= 1024 && i < u.length - 1);
  return b.toFixed(b < 10 ? 1 : 0) + ' ' + u[i];
}

function fmtDate(ts) {
  return new Date(ts).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' });
}

let toastTimer;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), 2500);
}

function extOf(name) {
  const m = /\.([a-z0-9]{1,5})$/i.exec(name);
  return m ? m[1].toUpperCase() : 'FILE';
}

// ---------- Тема ----------
const savedTheme = localStorage.getItem('theme');
if (savedTheme) document.documentElement.dataset.theme = savedTheme;
$('#themeBtn').addEventListener('click', () => {
  const dark = document.documentElement.dataset.theme === 'dark';
  const next = dark ? 'light' : 'dark';
  document.documentElement.dataset.theme = next;
  localStorage.setItem('theme', next);
});

// ---------- Список файлов ----------
async function loadFiles() {
  const r = await fetch('/api/files');
  files = await r.json();
  render();
}

function matches(f) {
  const q = searchEl.value.trim().toLowerCase();
  if (q && !f.name.toLowerCase().includes(q)) return false;
  if (filter === 'all') return true;
  if (filter === 'other') return !['image', 'video', 'audio'].includes(f.kind);
  return f.kind === filter;
}

function thumbHtml(f) {
  if (f.kind === 'image' && f.previewable) {
    return `<img loading="lazy" src="/f/${f.id}" alt="${esc(f.name)}">`;
  }
  if (f.kind === 'video' && f.previewable) {
    return `<video preload="metadata" muted src="/f/${f.id}#t=0.5"></video><span class="play">▶</span>`;
  }
  if (f.kind === 'audio') return '<span class="ext">♪ AUDIO</span>';
  return `<span class="ext">${esc(extOf(f.name))}</span>`;
}

function render() {
  const shown = files.filter(matches);
  countEl.textContent = files.length;
  emptyEl.hidden = shown.length > 0;
  emptyEl.textContent = files.length ? 'Ничего не найдено' : 'Пока нет файлов. Загрузите первый!';

  grid.innerHTML = shown.map((f) => `
    <article class="card" data-id="${f.id}">
      <div class="thumb" data-act="open">${thumbHtml(f)}</div>
      <div class="info">
        <div class="fname" title="${esc(f.name)}">${esc(f.name)}</div>
        <div class="fmeta">${fmtSize(f.size)} · ${fmtDate(f.uploadedAt)} · ⬇ ${f.downloads}</div>
      </div>
      <div class="actions">
        <a class="btn" href="/d/${f.id}" data-act="dl">Скачать</a>
        <button class="btn" data-act="${canShare ? 'share' : 'copy'}">${canShare ? 'Поделиться' : 'Ссылка'}</button>
        <button class="btn danger" data-act="del" title="Удалить">🗑</button>
      </div>
    </article>`).join('');
}

grid.addEventListener('click', async (e) => {
  const el = e.target.closest('[data-act]');
  if (!el) return;
  const id = el.closest('.card').dataset.id;
  const f = files.find((x) => x.id === id);
  const act = el.dataset.act;

  if (act === 'open') openViewer(f);
  if (act === 'share') {
    try {
      await navigator.share({ title: f.name, url: location.origin + '/d/' + id });
    } catch {} // пользователь закрыл окно «Поделиться»
  }
  if (act === 'copy') {
    const url = location.origin + '/d/' + id;
    try {
      await navigator.clipboard.writeText(url);
      toast('Ссылка скопирована');
    } catch {
      prompt('Скопируйте ссылку:', url);
    }
  }
  if (act === 'del') {
    if (!confirm(`Удалить «${f.name}»?`)) return;
    const headers = {};
    if (config.deleteRequiresPassword) {
      const pw = prompt('Пароль администратора:');
      if (pw === null) return;
      headers['x-admin-password'] = pw;
    }
    const r = await fetch('/api/files/' + id, { method: 'DELETE', headers });
    if (r.ok) { toast('Удалено'); loadFiles(); }
    else toast((await r.json()).error || 'Ошибка удаления');
  }
});

// ---------- Просмотр ----------
let viewList = [];
let viewIndex = -1;

function canView(f) {
  return (f.previewable && (f.kind === 'image' || f.kind === 'video')) || f.kind === 'audio' || f.kind === 'pdf';
}

function showViewer() {
  const f = viewList[viewIndex];
  let html;
  if (f.kind === 'image') html = `<img src="/f/${f.id}" alt="${esc(f.name)}">`;
  else if (f.kind === 'video') html = `<video src="/f/${f.id}" controls autoplay playsinline></video>`;
  else if (f.kind === 'audio') html = `<audio src="/f/${f.id}" controls autoplay></audio>`;
  else html = `<iframe src="/f/${f.id}" title="${esc(f.name)}"></iframe>`;
  viewerBody.innerHTML = html;
  $('#viewerPrev').hidden = viewIndex <= 0;
  $('#viewerNext').hidden = viewIndex >= viewList.length - 1;
  viewer.hidden = false;
}

function openViewer(f) {
  if (!canView(f)) { location.href = '/d/' + f.id; return; }
  viewList = files.filter((x) => matches(x) && canView(x));
  viewIndex = viewList.findIndex((x) => x.id === f.id);
  showViewer();
}

function stepViewer(d) {
  const n = viewIndex + d;
  if (n < 0 || n >= viewList.length) return;
  viewIndex = n;
  showViewer();
}

function closeViewer() {
  viewer.hidden = true;
  viewerBody.innerHTML = ''; // останавливает видео и звук
}
$('#viewerClose').addEventListener('click', closeViewer);
$('#viewerPrev').addEventListener('click', () => stepViewer(-1));
$('#viewerNext').addEventListener('click', () => stepViewer(1));
viewer.addEventListener('click', (e) => { if (e.target === viewer) closeViewer(); });
document.addEventListener('keydown', (e) => {
  if (viewer.hidden) return;
  if (e.key === 'Escape') closeViewer();
  if (e.key === 'ArrowLeft') stepViewer(-1);
  if (e.key === 'ArrowRight') stepViewer(1);
});

// Свайп влево/вправо на телефоне (только по фото — у видео свои жесты)
let touchX = null;
viewer.addEventListener('touchstart', (e) => { touchX = e.touches[0].clientX; }, { passive: true });
viewer.addEventListener('touchend', (e) => {
  if (touchX === null) return;
  const dx = e.changedTouches[0].clientX - touchX;
  touchX = null;
  if (Math.abs(dx) > 60 && !e.target.closest('video, audio, iframe')) stepViewer(dx < 0 ? 1 : -1);
});

// ---------- Загрузка ----------
function uploadFile(file) {
  const item = document.createElement('div');
  item.className = 'q-item';
  item.innerHTML = `
    <div class="q-row"><span class="q-name">${esc(file.name)}</span><span class="q-pct">0%</span></div>
    <div class="bar"><i></i></div>`;
  queueEl.appendChild(item);
  queueEl.hidden = false;
  const pct = item.querySelector('.q-pct');
  const bar = item.querySelector('.bar > i');

  const fail = (msg) => {
    item.classList.add('err');
    pct.textContent = msg;
    setTimeout(() => item.remove(), 6000);
  };

  if (file.size > config.maxFileSizeMB * 1024 * 1024) {
    fail(`больше ${config.maxFileSizeMB} МБ`);
    return Promise.resolve();
  }

  return new Promise((resolve) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/upload');
    xhr.upload.onprogress = (e) => {
      if (!e.lengthComputable) return;
      const p = Math.round((e.loaded / e.total) * 100);
      pct.textContent = p + '%';
      bar.style.width = p + '%';
    };
    xhr.onload = () => {
      if (xhr.status === 201) {
        pct.textContent = 'готово';
        bar.style.width = '100%';
        setTimeout(() => item.remove(), 1200);
      } else {
        let msg = 'ошибка';
        try { msg = JSON.parse(xhr.responseText).error || msg; } catch {}
        fail(msg);
      }
      resolve();
    };
    xhr.onerror = () => { fail('сеть недоступна'); resolve(); };
    const fd = new FormData();
    fd.append('files', file);
    xhr.send(fd);
  });
}

async function handleFiles(list) {
  const arr = Array.from(list);
  if (!arr.length) return;
  // Загружаем по 3 файла параллельно
  const pool = arr.slice();
  const worker = async () => { while (pool.length) await uploadFile(pool.shift()); };
  await Promise.all([worker(), worker(), worker()]);
  await loadFiles();
  toast('Загрузка завершена');
}

const cameraInput = $('#cameraInput');

drop.addEventListener('click', (e) => {
  if (e.target.closest('button')) return; // у кнопок свои обработчики
  fileInput.click();
});
drop.addEventListener('keydown', (e) => { if (e.target === drop && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); fileInput.click(); } });
$('#pickBtn').addEventListener('click', () => fileInput.click());
$('#cameraBtn').addEventListener('click', () => cameraInput.click());
$('#fab').addEventListener('click', () => fileInput.click());
fileInput.addEventListener('change', () => { handleFiles(fileInput.files); fileInput.value = ''; });
cameraInput.addEventListener('change', () => { handleFiles(cameraInput.files); cameraInput.value = ''; });

['dragenter', 'dragover'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add('over'); }));
['dragleave', 'drop'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove('over'); }));
drop.addEventListener('drop', (e) => handleFiles(e.dataTransfer.files));

// Вставка из буфера (Ctrl+V) — удобно для скриншотов
document.addEventListener('paste', (e) => {
  const fl = Array.from(e.clipboardData?.files || []);
  if (fl.length) handleFiles(fl);
});

// Drag&drop по всей странице не должен открывать файл в браузере
['dragover', 'drop'].forEach((ev) => window.addEventListener(ev, (e) => e.preventDefault()));

// ---------- Фильтры ----------
$('#filters').addEventListener('click', (e) => {
  const b = e.target.closest('.chip');
  if (!b) return;
  document.querySelectorAll('.chip').forEach((c) => c.classList.remove('active'));
  b.classList.add('active');
  filter = b.dataset.kind;
  render();
});
searchEl.addEventListener('input', render);

// ---------- Старт ----------
(async () => {
  try {
    config = await (await fetch('/api/config')).json();
    $('#limitHint').textContent = `Максимальный размер файла — ${config.maxFileSizeMB} МБ` +
      (config.expireDays ? ` · файлы хранятся ${config.expireDays} дн.` : '');
  } catch {}
  loadFiles();
})();

// ---------- PWA: установка и офлайн-оболочка ----------
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));
}

let installEvent = null;
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  installEvent = e;
  $('#installBtn').hidden = false;
});
$('#installBtn').addEventListener('click', async () => {
  if (!installEvent) return;
  installEvent.prompt();
  await installEvent.userChoice;
  installEvent = null;
  $('#installBtn').hidden = true;
});
window.addEventListener('appinstalled', () => { $('#installBtn').hidden = true; });
