import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { readUblockScriptlet } from '../scripts/lib/ublock-resource.mjs';

const formats = {
  userscript: readFileSync('atomicttv/atomicttv.user.js', 'utf8'),
  uBlock: readUblockScriptlet(readFileSync('atomicttv/atomicttv-ublock-origin.js', 'utf8'))
};
const first = 'https://media.example/a.m3u8';
const alternate = 'https://media.example/b.m3u8';
const ad = 'https://media.example/ad.ts';
const preroll = [
  '#EXTM3U', '#EXT-X-TARGETDURATION:2', '#EXT-X-MEDIA-SEQUENCE:42',
  '#EXT-X-DATERANGE:ID="break-1",CLASS="twitch-stitched-ad"',
  '#EXTINF:2,ad', ad, ''
].join('\n');
const clear = [
  '#EXTM3U', '#EXT-X-TARGETDURATION:2', '#EXT-X-MEDIA-SEQUENCE:43',
  '#EXT-X-TWITCH-LIVE-SEQUENCE:800',
  '#EXTINF:2,live', 'https://media.example/800.ts',
  '#EXTINF:2,live', 'https://media.example/801.ts', ''
].join('\n');

function simulate(script) {
  const marker = 'const WORKER_SOURCE = ';
  const start = script.indexOf(marker) + marker.length;
  const end = script.indexOf('\n`;\n', start);
  const source = runInNewContext(script.slice(start, end + 2));
  let now = 100000;
  let delay = 0;
  let onMessage;
  const messages = [];
  const media = new Map([[first, preroll], [alternate, preroll], [ad, 'original-segment']]);
  const self = {
    addEventListener(name, fn) { if (name === 'message') onMessage = fn; },
    postMessage(data) { messages.push(data); },
    fetch(url) { return Promise.resolve(new Response(media.get(url), { headers: { 'X-Original': 'true' } })); }
  };
  const ctx = {
    self, URL, Response, VAFT2_INIT: { config: { backupPlayerTypes: [], traceContinuity: false }, gql: {} },
    Date: class extends Date { static now() { return now; } },
    setTimeout(fn, ms) { delay += ms; now += ms; queueMicrotask(fn); }
  };
  runInNewContext(source, ctx);
  const master = [
    '#EXTM3U', '#EXT-X-STREAM-INF:BANDWIDTH=2000000,RESOLUTION=1280x720', first,
    '#EXT-X-STREAM-INF:BANDWIDTH=2000000,RESOLUTION=640x360', alternate, ''
  ].join('\n');
  ctx.onMasterPlaylist('https://media.example/channel/hls/synthetic.m3u8', master);
  return {
    ctx, media, master, messages, self,
    get delay() { return delay; },
    leave() { onMessage({ data: { key: 'ChannelChanged', value: 'synthetic' }, stopImmediatePropagation() {} }); }
  };
}
for (const [label, script] of Object.entries(formats)) {
  test(label + ': blocked startup returns playable original instead of empty ad segments', async () => {
    const s = simulate(script);
    const response = await s.self.fetch(first);
    assert.equal(await response.text(), preroll);
    assert.equal(await (await s.self.fetch(ad)).text(), 'original-segment');
    assert.equal(s.delay, 3000);
    assert.equal(s.messages.filter(x => x.key === 'NativeStartupFallback').length, 1);
  });

  test(label + ': fallback stays native across quality changes until navigation', async () => {
    const s = simulate(script);
    assert.equal(await (await s.self.fetch(first)).text(), preroll);
    s.media.set(alternate, clear);
    const direct = await s.self.fetch(alternate);
    assert.equal(direct.headers.get('X-Original'), 'true');
    assert.equal(await direct.text(), clear);
    assert.equal(s.delay, 3000);
    s.leave();
    assert.notEqual(await (await s.self.fetch(alternate)).text(), clear);
  });

  test(label + ': an established custom timeline does not suddenly revert', async () => {
    const s = simulate(script);
    s.media.set(first, clear);
    assert.notEqual(await (await s.self.fetch(first)).text(), clear);
    const fallback = await s.self.fetch(alternate);
    assert.notEqual(await fallback.text(), preroll);
    assert.equal(s.messages.some(x => x.key === 'NativeStartupFallback'), false);
  });

  test(label + ': an available media window still wins before the timeout', async () => {
    const s = simulate(script);
    const inFlight = s.ctx.onMediaPlaylist(first, preroll, s.self.fetch);
    const stream = s.ctx.streamsByPlaylistUrl[first];
    s.ctx.ledgerAbsorb(stream.lanes[first].ledger, s.ctx.parsePlaylist(clear), 'backup');
    const result = await inFlight;
    assert.ok(result.includes('https://media.example/800.ts'));
    assert.equal(s.delay, 100);
    assert.equal(s.messages.some(x => x.key === 'NativeStartupFallback'), false);
  });

  test(label + ': parallel cold requests switch to original playback only once', async () => {
    const s = simulate(script);
    const replies = await Promise.all([
      s.ctx.onMediaPlaylist(first, preroll, s.self.fetch),
      s.ctx.onMediaPlaylist(alternate, preroll, s.self.fetch)
    ]);
    assert.deepEqual(replies, [preroll, preroll]);
    assert.equal(s.messages.filter(x => x.key === 'NativeStartupFallback').length, 1);
  });

  test(label + ': a late startup from the previous visit cannot switch this visit', async () => {
    const s = simulate(script);
    const inFlight = s.ctx.onMediaPlaylist(first, preroll, s.self.fetch);
    s.leave();
    assert.equal(await inFlight, preroll);
    assert.equal(s.messages.some(x => x.key === 'NativeStartupFallback'), false);
    assert.notEqual(await s.ctx.onMediaPlaylist(alternate, clear, s.self.fetch), clear);
  });
}
