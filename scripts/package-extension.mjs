import assert from 'node:assert/strict';
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const get = (file) => readFileSync(join(root, file), 'utf8');
const manifest = JSON.parse(get('manifest.json'));
const packageVersion = JSON.parse(get('package.json')).version;
assert.equal(packageVersion, manifest.version, 'package.json and extension versions must match');
const script = get('atomicttv/atomicttv.user.js');
const userscriptVersion = script.match(/^\/\/ @version\s+(\d+\.\d+\.\d+)$/m)?.[1];
assert.ok(userscriptVersion, 'Missing semver @version');
assert.equal(userscriptVersion, manifest.version, 'Userscript and extension versions must match');
assert.equal(manifest.manifest_version, 3);
assert.equal(manifest.content_scripts?.[0]?.world, 'MAIN');
assert.deepEqual(manifest.content_scripts?.[0]?.matches, ['https://*.twitch.tv/*']);

const distRoot = join(root, 'dist');
const extensionRoot = join(distRoot, 'AtomicTTV-Chromium-' + manifest.version);
rmSync(extensionRoot, { recursive: true, force: true });
mkdirSync(join(extensionRoot, 'atomicttv'), { recursive: true });
for (const path of ['manifest.json', 'atomicttv/atomicttv.user.js', 'LICENSE', 'THIRD_PARTY_NOTICES.md']) {
  mkdirSync(dirname(join(extensionRoot, path)), { recursive: true });
  cpSync(join(root, path), join(extensionRoot, path));
}
writeFileSync(join(extensionRoot, 'INSTALL.txt'), [
  'AtomicTTV ' + manifest.version + ' (Chromium MV3)',
  '1) Öffne brave://extensions, chrome://extensions oder edge://extensions.',
  '2) Aktiviere den Entwicklermodus.',
  '3) Klicke auf „Entpackte Erweiterung laden“ und wähle den Ordner mit manifest.json.',
  '4) Nutze nicht gleichzeitig eine andere Twitch-spezifische Blocker-Installation.',
  '5) Lade den Twitch-Tab neu. Aktuelle Hilfe und Anleitungen:',
  '   https://github.com/MarcelloAtomic/AtomicTTV/blob/master/docs/INSTALL.md',
  '',
  'Zum Entfernen: Erweiterung in der Erweiterungsverwaltung deaktivieren oder entfernen.',
  'Experimentell. Keine Garantie für Werbefilterung oder unterbrechungsfreie Wiedergabe.'
].join('\n') + '\n');
console.log('Built extension folder:', extensionRoot);
