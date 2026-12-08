import test from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

test('Chromium package includes the synced runtime, license and offline instructions', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'atomicttv-package-'));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  for (const file of ['atomicttv', 'manifest.json', 'package.json', 'scripts', 'LICENSE', 'THIRD_PARTY_NOTICES.md']) {
    cpSync(file, join(root, file), { recursive: true });
  }
  const manifest = JSON.parse(readFileSync('manifest.json', 'utf8'));
  const dest = join(root, 'dist', 'AtomicTTV-Chromium-' + manifest.version);
  const build = () => spawnSync(process.execPath, ['scripts/package-extension.mjs'], { cwd: root, encoding: 'utf8' });
  const result = build();
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(readdirSync(dest).sort(),
    ['INSTALL.txt', 'LICENSE', 'THIRD_PARTY_NOTICES.md', 'atomicttv', 'manifest.json'].sort());
  assert.deepEqual(readdirSync(join(dest, 'atomicttv')), ['atomicttv.user.js']);
  assert.deepEqual(readFileSync(join(dest, 'atomicttv/atomicttv.user.js')), readFileSync('atomicttv/atomicttv.user.js'));
  const help = readFileSync(join(dest, 'INSTALL.txt'), 'utf8');
  assert.ok(help.includes(manifest.version));
  assert.ok(help.includes('brave://extensions'));
  assert.ok(help.includes('manifest.json'));
  writeFileSync(join(root, 'package.json'), JSON.stringify({ version: '0.0.0' }));
  const invalid = build();
  assert.notEqual(invalid.status, 0);
  assert.match(invalid.stderr, /package\.json and extension versions must match/);
});
