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
  const timers = new Map();
  let timerId = 0;
  function media() {
    const listeners = new Map();
    return {
      paused: false, ended: false, plays: 0, currentSrc: 'blob:stream', stalls: false,
      play() { this.plays++; if (!this.stalls) this.paused = false; },
      addEventListener(event, fn) { listeners.set(event, fn); },
      removeEventListener(event, fn) { if (listeners.get(event) === fn) listeners.delete(event); },
      dispatch(event) { listeners.get(event)?.(); }
    };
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
    setTimeout(fn, delay) { const id = ++timerId; if (delay === 2000) timers.set(id, fn); return id; },
    clearTimeout(id) { timers.delete(id); }, setInterval() {}, console: { log() {}, warn() {} }
  }, { timeout: 1000 });
  return {
    get video() { return video; },
    setChannel() { location.pathname = '/other_channel'; },
    timerCount: () => timers.size,
    tick() {
      const queued = [...timers.entries()];
      for (const [id, callback] of queued) if (timers.delete(id)) callback();
    },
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

for (const [format, source] of Object.entries(formats)) {
  function stalledReturn() {
    const s = simulate(source);
    s.visibility(true);
    s.video.stalls = s.video.paused = true;
    s.visibility(false);
    assert.equal(s.video.plays, 1);
    return s;
  }
  test(format + ': an unchanged interrupted video gets just one bounded focus retry', () => {
    const s = stalledReturn();
    s.tick();
    assert.equal(s.video.plays, 2);
    s.tick();
    assert.equal(s.video.plays, 2);
  });
  test(format + ': focus recovery never retries after playback or a later pause', () => {
    for (const event of ['playing', 'pause']) {
      const s = stalledReturn();
      s.video.dispatch(event);
      assert.equal(s.timerCount(), 0);
      s.tick();
      assert.equal(s.video.plays, 1);
    }
  });
  test(format + ': focus recovery cannot transfer to another source, player or channel', () => {
    for (const change of [s => s.video.currentSrc = 'blob:other', s => s.replaceVideo(), s => s.setChannel()]) {
      const s = stalledReturn();
      const old = s.video;
      change(s);
      s.tick();
      assert.equal(old.plays, 1);
      if (s.video !== old) assert.equal(s.video.plays, 0);
    }
  });
  test(format + ': another window blur cancels the queued focus retry', () => {
    const s = stalledReturn();
    s.blur();
    s.tick();
    assert.equal(s.video.plays, 1);
  });
}
