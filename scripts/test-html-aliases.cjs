/**
 * DEVELOPER NOTE (हिंदी): Test-only HTML alias lifecycle helper।
 * Canonical source backend/public/index.html है; tests के लिए root/public aliases temporary
 * copies के रूप में बनते हैं। Ownership marker के बिना existing files delete/overwrite नहीं करता।
 * Production HTML copies को इस script से manually synchronize न करें।
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const canonical = path.resolve(root, 'backend', 'public', 'index.html');
const rootAlias = path.resolve(root, 'index.html');
const publicAlias = path.resolve(root, 'public', 'index.html');
const marker = path.resolve(root, '.test-html-aliases-ready');

function cleanup() {
  if (!fs.existsSync(marker)) return;
  const ownership = fs.readFileSync(marker, 'utf8');
  if (ownership !== 'temporary test aliases prepared') {
    throw new Error('Refusing to remove HTML aliases without a valid ownership marker.');
  }
  if (fs.existsSync(rootAlias)) fs.unlinkSync(rootAlias);
  if (fs.existsSync(publicAlias)) fs.unlinkSync(publicAlias);
  fs.unlinkSync(marker);
}

function prepare() {
  if (!fs.existsSync(canonical)) throw new Error('Canonical deployed HTML is missing: ' + canonical);
  cleanup();
  if (fs.existsSync(rootAlias)) throw new Error('Refusing to overwrite existing root HTML test path.');
  if (fs.existsSync(publicAlias)) throw new Error('Refusing to overwrite existing public HTML test path.');
  fs.mkdirSync(path.dirname(publicAlias), { recursive: true });
  fs.writeFileSync(marker, 'temporary test aliases prepared', 'utf8');
  try {
    fs.copyFileSync(canonical, rootAlias);
    fs.copyFileSync(canonical, publicAlias);
  } catch (error) {
    cleanup();
    throw error;
  }
}

const action = process.argv[2];
if (action === 'prepare') prepare();
else if (action === 'cleanup') cleanup();
else throw new Error('Expected prepare or cleanup action.');
