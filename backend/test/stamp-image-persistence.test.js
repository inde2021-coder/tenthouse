import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');

test('stamp image compression preserves WebP output and caps dimensions before persistence', async () => {
  const start = html.indexOf('async function rkCompressStampImageSource(source)');
  const end = html.indexOf('async function handleImageUpload(event, fieldName)', start);
  assert.ok(start >= 0 && end > start, 'stamp compressor must be defined before the upload handler');
  const code = html.slice(start, end);
  let canvasSize;
  const sandbox = {
    Image: class {
      set src(value) { this.naturalWidth = 2400; this.naturalHeight = 1600; this.onload(); }
    },
    document: {
      createElement(tag) {
        assert.equal(tag, 'canvas');
        return {
          set width(value) { this._width = value; },
          get width() { return this._width; },
          set height(value) { this._height = value; },
          get height() { return this._height; },
          getContext() { return { clearRect() {}, drawImage() {} }; },
          toDataURL(type, quality) {
            canvasSize = { width: this.width, height: this.height, type, quality };
            return 'data:image/webp;base64,' + 'A'.repeat(1200);
          }
        };
      }
    }
  };
  vm.createContext(sandbox);
  vm.runInContext(code + '\nthis.compressStamp = rkCompressStampImageSource;', sandbox);
  const result = await sandbox.compressStamp('data:image/png;base64,ORIGINAL');
  assert.match(result, /^data:image\/webp;base64,/);
  assert.ok(result.length <= 380000);
  assert.ok(canvasSize.width <= 700 && canvasSize.height <= 700);
  assert.equal(canvasSize.type, 'image/webp');
});

test('adding a stamp re-compresses all existing stamp fields before one confirmed settings save', () => {
  const start = html.indexOf('async function handleImageUpload(event, fieldName)');
  const end = html.indexOf('// Compress hero photos before local/cloud persistence', start);
  assert.ok(start >= 0 && end > start);
  const handler = html.slice(start, end);
  assert.match(handler, /const stampKeys = \['dispatchStamp', 'returnStamp', 'paidStamp'\]/);
  assert.match(handler, /for \(const key of stampKeys\)/);
  assert.match(handler, /settings\[key\] = await rkCompressStampImageSource\(settings\[key\]\)/);
  assert.match(handler, /safeSetStorageBatchAndConfirmCloud\(\[\['softwareSettings', settings\]\]\)/);
  assert.match(handler, /savedSettings\[fieldName\] !== settings\[fieldName\]/);
  assert.match(handler, /Firebase sync बाकी है/);
});
