'use strict';

const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const canonical = path.join(root, 'backend', 'public', 'index.html');
const marker = path.join(root, '.test-html-aliases.json');
const aliases = ['index.html', path.join('public', 'index.html')];

function cleanup() {
  if (!fs.existsSync(marker)) return;
  let created = [];
  try { created = JSON.parse(fs.readFileSync(marker, 'utf8')); } catch {}
  for (const relative of created) {
    const target = path.join(root, relative);
    if (fs.existsSync(target)) fs.unlinkSync(target);
  }
  fs.unlinkSync(marker);
}

function prepare() {
  if (!fs.existsSync(canonical)) throw new Error('Canonical deployed HTML is missing: ' + canonical);
  cleanup();
  const created = [];
  for (const relative of aliases) {
    const target = path.join(root, relative);
    if (fs.existsSync(target)) {
      throw new Error('Refusing to overwrite existing path while preparing test aliases: ' + relative);
    }
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(canonical, target);
    created.push(relative);
  }
  fs.writeFileSync(marker, JSON.stringify(created), 'utf8');
}

const action = process.argv[2];
if (action === 'prepare') prepare();
else if (action === 'cleanup') cleanup();
else throw new Error('Expected prepare or cleanup action.');
