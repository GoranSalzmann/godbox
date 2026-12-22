// node test/rewind.test.mjs : the living can be snapshotted and restored while a prayer is open.
import assert from 'node:assert/strict';
import { World } from '../js/world.js';
import { Life } from '../js/life.js';
import { generate } from '../js/worlds.js';

const world = new World(), life = new Life(world);
generate(world, life, 'eden', 7);
const tick = () => { world.step(); life.update(); world.events.length = 0; };

// a prayer that arrives by itself
for (let i = 0; i < 6000 && !life.cur; i++) tick();
assert(life.cur, 'no prayer');
const { def } = life.cur, a = life.snapshot(), b = life.snapshot();
assert.equal(life.cur.def, def, 'snapshot changed the open prayer');
life.close(); for (let i = 0; i < 60; i++) tick();
life.restore(a);
assert.equal(life.cur.def, def);
assert.deepStrictEqual(life.snapshot(), b); // a and b are separate copies, a is now the live state
for (const p of life.list) assert.equal(life.byId.get(p.id), p, 'byId and list no longer share creatures');

// every prayer comes back with its own def, and can still be answered
const by = life.kinds.villager[0];
assert(by, 'nobody left to pray');
for (const q of Life.PRAYERS) {
  life.pray(q, by);
  const cur = { ...life.cur }, prayer = { ...life.stats.prayer }, s = life.snapshot();
  life.close(); life.restore(s);
  assert.equal(life.cur.def, q, q.k);
  assert.deepStrictEqual(life.cur, cur, q.k);
  assert.deepStrictEqual(life.stats.prayer, prayer, q.k);
  if (q.note) life.notePower(q.note[0], by.x, by.y, by.z); else life.answer();
  assert.equal(life.stats.prayer, null, q.k + ' unanswered');
}

// the restored prayer is still checked by update()
life.pray(Life.PRAYERS.find(q => q.k === 'demon'), by);
const open = life.snapshot();
life.close(); life.restore(open);
for (let i = 0; i < 90 && life.cur; i++) tick(); // there is no demon, so it is answered at once
assert.equal(life.cur, null, 'update() did not finish the restored prayer');

// rewinding to before a prayer closes it
life.close(); const none = life.snapshot();
life.pray(Life.PRAYERS[0], by); life.restore(none);
assert.equal(life.cur, null); assert.equal(life.stats.prayer, null);
console.log('ok');
