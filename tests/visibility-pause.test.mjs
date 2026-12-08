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
  const handlers = new Map(), docHandlers = new Map();
  let tabHidden = false;
  function media() {
    return { paused: false, ended: false, plays: 0, play() { this.plays++; this.paused = false; } };
  }
  let video = media();
  const location = new URL('https://www.twitch.tv/local_test');
  const window = {
    addEventListener(name, fn) { handlers.set(name, fn); },
    fetch() { assert.fail('Unexpected network request'); },
    Worker: class {}
  };
  window.self = window.top = window;
  runInNewContext(source, {
    window, location, URL,
    document: {
      location, readyState: 'loading', visibilityState: 'visible',
      get hidden() { return tabHidden; },
      addEventListener(name, fn) { docHandlers.set(name, fn); },
      getElementsByTagName: () => [video],
      querySelector: () => null, querySelectorAll: () => []
    },
    navigator: { userAgent: 'Chromium' },
    history: { pushState() {}, replaceState() {} },
    localStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
    setTimeout() {}, clearTimeout() {}, setInterval() {}, console: { log() {}, warn() {} }
  }, { timeout: 1000 });
  return {
    get video() { return video; },
    replaceVideo() { video = media(); return video; },
    blur: () => handlers.get('blur')(),
    focus: () => handlers.get('focus')(),
    visibility(hidden) {
      tabHidden = hidden;
      docHandlers.get('visibilitychange')({type:'visibilitychange',preventDefault(){},stopPropagation(){},stopImmediatePropagation(){}});
    }
  };
}

for (const [format, source] of Object.entries(formats)) {
  test(format + ': manual pause survives a later window focus', () => {
    const s = simulate(source);
    s.blur();
    s.focus(); // Already playing, so it leaves no pending resume behind.
    s.video.paused = true;
    s.blur();
    s.focus();
    assert.equal(s.video.plays, 0);
    assert.equal(s.video.paused, true);
  });
  test(format + ': a new player is not resumed from an earlier player’s state', () => {
    const s = simulate(source);
    s.visibility(true);
    const next = s.replaceVideo();
    next.paused = true;
    s.visibility(false);
    s.focus();
    assert.equal(next.plays, 0);
  });
  test(format + ': a return consumes the same-player recovery once', () => {
    const s = simulate(source);
    s.visibility(true);
    s.video.paused = true;
    s.visibility(false);
    s.focus();
    assert.equal(s.video.plays, 1);
    s.video.paused = true;
    s.focus();
    assert.equal(s.video.plays, 1);
  });
}
