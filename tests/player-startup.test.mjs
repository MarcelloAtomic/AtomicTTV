import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { readUblockScriptlet } from '../scripts/lib/ublock-resource.mjs';

const formats = {
  userscript: readFileSync('atomicttv/atomicttv.user.js', 'utf8'),
  uBlock: readUblockScriptlet(readFileSync('atomicttv/atomicttv-ublock-origin.js', 'utf8'))
};

function simulate(source) {
  const handlers = new Map(), pendingTimers = [];
  let video, fiber, lookups = 0, subscriptions = 0;
  // Count this particular player lookup, not separate overlay diagnostics.
  const root = {
    get _reactRootContainer() {
      lookups++;
      return fiber ? { _internalRoot: { current: fiber } } : null;
    }
  };
  const location = new URL('https://www.twitch.tv/directory');
  const window = {
    addEventListener(name, fn) { handlers.set('window:' + name, { fn }); },
    fetch() { assert.fail('Unexpected network request'); },
    Worker: class {}
  };
  window.self = window.top = window;
  runInNewContext(source, {
    window, location, URL,
    document: {
      location, readyState: 'loading', visibilityState: 'visible',
      addEventListener(name, fn, capture) { handlers.set('document:' + name, { fn, capture }); },
      getElementsByTagName: (name) => name === 'video' && video ? [video] : [],
      querySelector: (query) => query === '#root' ? root : null,
      querySelectorAll: () => []
    },
    navigator: { userAgent: 'Chromium' },
    history: { pushState() {}, replaceState() {} },
    localStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
    setTimeout(fn, delay) { pendingTimers.push({ fn, delay }); },
    clearTimeout() {}, setInterval() {}, console: { log() {}, warn() {} }
  }, { timeout: 1000 });
  return {
    ready: () => handlers.get('window:DOMContentLoaded').fn(),
    click: () => handlers.get('document:click')?.fn({ target: { localName: 'a' } }),
    metadata: (target = video) => handlers.get('document:loadedmetadata')?.fn({ target }),
    get capturesMetadata() { return handlers.get('document:loadedmetadata')?.capture === true; },
    runBackstop: () => pendingTimers.find(({ delay }) => delay === 5000).fn(),
    get lookups() { return lookups; },
    get subscriptions() { return subscriptions; },
    mountPlayer() {
      if (video) video.isConnected = false;
      video = { localName: 'video', isConnected: true, getBoundingClientRect: () => ({ width: 640, height: 360 }) };
      const ownVideo = video;
      const player = {
        getHTMLVideoElement: () => ownVideo,
        addEventListener() { subscriptions++; }
      };
      fiber = {
        stateNode: { setPlayerActive() {}, props: { mediaPlayerInstance: player } },
        child: { stateNode: { setSrc() {}, setInitialPlaybackSettings() {} } }
      };
    }
  };
}

for (const [format, source] of Object.entries(formats)) {
  test(format + ': directory clicks do not search for a player before the channel opens', () => {
    const s = simulate(source);
    s.ready();
    // Model an existing video and an invalidated player cache during SPA navigation.
    s.mountPlayer();
    const before = s.lookups;
    for (let i = 0; i < 10; i++) s.click();
    assert.equal(s.lookups, before);
    assert.equal(s.subscriptions, 0);
  });

  test(format + ': media metadata attaches once and rewires a replacement', () => {
    const s = simulate(source);
    s.ready();
    s.mountPlayer();
    const before = s.lookups;
    s.metadata({ localName: 'audio' });
    assert.equal(s.lookups, before);
    assert.equal(s.capturesMetadata, true);
    s.metadata();
    const first = s.subscriptions;
    assert.ok(first > 0);
    s.metadata();
    assert.equal(s.subscriptions, first);
    s.mountPlayer();
    s.metadata();
    assert.equal(s.subscriptions, 2 * first);
  });

  test(format + ': startup and polling avoid player scans with no video', () => {
    const s = simulate(source);
    const before = s.lookups;
    s.ready();
    s.runBackstop();
    assert.equal(s.lookups, before);
    s.mountPlayer();
    s.runBackstop();
    assert.ok(s.subscriptions > 0);
    const alreadyMounted = simulate(source);
    alreadyMounted.mountPlayer();
    alreadyMounted.ready();
    assert.ok(alreadyMounted.subscriptions > 0);
  });
}
