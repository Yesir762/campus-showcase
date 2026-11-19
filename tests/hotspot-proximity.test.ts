import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hotspotProximity } from '../lib/hotspot-proximity.ts';

test('hotspot sizing clamps and decreases continuously as camera distance increases', () => {
  for (const [indoor, near, far] of [[false, 4, 14], [true, 1.5, 6]] as const) {
    const size = (distance: number) => 8 + 16 * hotspotProximity(distance, indoor);
    assert.equal(size(near - 1), 24);
    assert.equal(size(near), 24);
    assert.equal(size((near + far) / 2), 16);
    assert.equal(size(far), 8);
    assert.equal(size(far + 1), 8);
    const samples = Array.from({length: 101}, (_, i) => size(near + (far - near) * i / 100));
    assert.ok(samples.slice(1).every((value, i) => value < samples[i] && samples[i] - value < .25));
  }
});
