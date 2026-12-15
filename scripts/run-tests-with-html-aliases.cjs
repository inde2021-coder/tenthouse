/**
 * DEVELOPER NOTE (हिंदी): Root test orchestration script।
 * यह पहले temporary HTML aliases prepare करता है, फिर Node test suite या Firebase emulator
 * suite चलाता है और अंत में aliases cleanup करता है। Exit code CI को test success/failure देता है।
 * Temporary aliases के ownership marker और cleanup behavior को सुरक्षित रखें।
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const aliasHelper = path.join(__dirname, 'test-html-aliases.cjs');

function runNode(args) {
  const result = spawnSync(process.execPath, args, { cwd: root, stdio: 'inherit' });
  if (result.error) throw result.error;
  return result.status === null ? 1 : result.status;
}

function runFirebaseEmulator() {
  const command = process.platform === 'win32' ? 'npx.cmd' : 'npx';
  const result = spawnSync(command, [
    '--yes', 'firebase-tools@14', 'emulators:exec', '--only', 'database',
    '--project', 'demo-rk-tenthouse', 'node --test tests/firebase-emulator.cjs'
  ], {
    cwd: root,
    stdio: 'inherit',
    shell: process.platform === 'win32'
  });
  if (result.error) throw result.error;
  return result.status === null ? 1 : result.status;
}

function main() {
  const mode = process.argv[2];
  if (mode !== 'test' && mode !== 'firebase-emulator') {
    throw new Error('Expected test or firebase-emulator mode.');
  }

  const prepared = runNode([aliasHelper, 'prepare']);
  if (prepared !== 0) {
    process.exitCode = prepared;
    return;
  }

  let status = 1;
  try {
    if (mode === 'test') {
      const testFiles = [
        ...fs.readdirSync(path.join(root, 'tests'))
          .filter(name => name.endsWith('.test.cjs'))
          .map(name => path.join('tests', name)),
        ...fs.readdirSync(path.join(root, 'backend', 'test'))
          .filter(name => name.endsWith('.test.js'))
          .map(name => path.join('backend', 'test', name))
      ].sort();
      status = runNode(['--test', ...testFiles]);
    } else {
      status = runFirebaseEmulator();
    }
  } finally {
    const cleanupStatus = runNode([aliasHelper, 'cleanup']);
    if (status === 0 && cleanupStatus !== 0) status = cleanupStatus;
  }

  process.exitCode = status;
}

try {
  main();
} catch (error) {
  process.stderr.write((error && error.stack) ? error.stack + '\n' : String(error) + '\n');
  process.exitCode = 1;
}
