'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.UPLOAD_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'filedrop-'));

const app = require('../server');
let server;
let base;

before(async () => {
  await new Promise((resolve) => {
    server = app.listen(0, resolve);
  });
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  // дать отложенному сохранению метаданных завершиться до удаления папки
  await new Promise((r) => setTimeout(r, 300));
  server.close();
  fs.rmSync(process.env.UPLOAD_DIR, { recursive: true, force: true });
});

async function upload(name, content, type = 'text/plain') {
  const fd = new FormData();
  fd.append('files', new Blob([content], { type }), name);
  return fetch(base + '/api/upload', { method: 'POST', body: fd });
}

test('загрузка, список, скачивание и удаление', async () => {
  const up = await upload('привет.txt', 'hello world');
  assert.strictEqual(up.status, 201);
  const [file] = await up.json();
  assert.strictEqual(file.name, 'привет.txt');
  assert.strictEqual(file.size, 11);

  const list = await (await fetch(base + '/api/files')).json();
  assert.ok(list.some((f) => f.id === file.id));

  const dl = await fetch(base + '/d/' + file.id);
  assert.strictEqual(dl.status, 200);
  assert.match(dl.headers.get('content-disposition'), /^attachment/);
  assert.strictEqual(await dl.text(), 'hello world');

  const del = await fetch(base + '/api/files/' + file.id, { method: 'DELETE' });
  assert.strictEqual(del.status, 200);

  const after404 = await fetch(base + '/d/' + file.id);
  assert.strictEqual(after404.status, 404);
});

test('HTML никогда не отдаётся как страница', async () => {
  const up = await upload('x.html', '<script>alert(1)</script>', 'text/html');
  const [file] = await up.json();
  const r = await fetch(base + '/f/' + file.id);
  assert.strictEqual(r.headers.get('content-type'), 'application/octet-stream');
  assert.match(r.headers.get('content-disposition'), /^attachment/);
});

test('картинка открывается inline', async () => {
  const up = await upload('p.png', Buffer.from([0x89, 0x50, 0x4e, 0x47]), 'image/png');
  const [file] = await up.json();
  const r = await fetch(base + '/f/' + file.id);
  assert.strictEqual(r.headers.get('content-type'), 'image/png');
  assert.match(r.headers.get('content-disposition'), /^inline/);
});

test('неверный id не пускает за пределы папки', async () => {
  const r = await fetch(base + '/d/..%2F..%2Fetc%2Fpasswd');
  assert.strictEqual(r.status, 404);
});

test('PWA: манифест, service worker и иконки отдаются', async () => {
  const m = await fetch(base + '/manifest.webmanifest');
  assert.strictEqual(m.status, 200);
  const json = await m.json();
  assert.strictEqual(json.display, 'standalone');
  for (const icon of json.icons) {
    const r = await fetch(base + icon.src);
    assert.strictEqual(r.status, 200, icon.src);
  }
  const sw = await fetch(base + '/sw.js');
  assert.strictEqual(sw.status, 200);
});

test('меню «Поделиться» на телефоне: файл принимается и идёт редирект', async () => {
  const fd = new FormData();
  fd.append('files', new Blob(['shared'], { type: 'text/plain' }), 'shared.txt');
  const r = await fetch(base + '/share-target', { method: 'POST', body: fd, redirect: 'manual' });
  assert.strictEqual(r.status, 303);
  const list = await (await fetch(base + '/api/files')).json();
  assert.ok(list.some((f) => f.name === 'shared.txt'));
});
