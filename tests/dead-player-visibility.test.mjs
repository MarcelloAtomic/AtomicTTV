import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { readUblockScriptlet } from '../scripts/lib/ublock-resource.mjs';

for (const [label, source] of [
  ['userscript', readFileSync('atomicttv/atomicttv.user.js', 'utf8')],
  ['uBlock', readUblockScriptlet(readFileSync('atomicttv/atomicttv-ublock-origin.js','utf8'))]
]) {
  const block = source.slice(source.indexOf('const DEAD_PLAYER_SECONDS'), source.indexOf('// Octagon with'));
  function fixture(installed = true) {
    let hidden = false, torn = false, time = 3000, probe, reloads = 0, onVisibility;
    const location = { pathname: '/first' };
    const Visibility = { installed, isReallyHidden: () => hidden };
    runInNewContext(block + '\nstartDeadPlayerWatch();', {
      Config: { RecoverDeadPlayer: true }, Visibility, location,
      document: { get hidden(){ return hidden; }, addEventListener(_name, fn){ onVisibility = fn; } },
      State: { counters: { deadPlayers: 0, recoveries: 0 } },
      setInterval(fn){ probe = fn; }, mediaIsTornDown: () => torn,
      Date: { now: () => time }, reloadPlayer(){ reloads++; }, log(){}
    });
    return { get reloads(){ return reloads; }, location, torn(){ torn = true; },
      visible(value){ hidden = !value; Visibility.onHidden?.(); onVisibility?.(); },
      tick(count = 1){ for(let i=0;i<count;i++){ time += 3000; probe(); } }
    };
  }
  test(label + ': background time does not spend the visible recovery grace period', () => {
    for (const installed of [true, false]) {
      const f = fixture(installed); f.tick(); f.torn(); f.tick();
      f.visible(false); f.tick(8);
      assert.equal(f.reloads, 0);
      f.visible(true); f.tick(4); assert.equal(f.reloads, 0);
      f.tick(); assert.equal(f.reloads, 1);
    }
  });
  test(label + ': brief backgrounding and channel change invalidate previous evidence', () => {
    const f = fixture(); f.tick(); f.torn(); f.tick(4);
    f.visible(false); f.visible(true); f.tick();
    assert.equal(f.reloads, 0);
    f.location.pathname='/second'; f.tick(9);
    assert.equal(f.reloads, 0);
  });
}
