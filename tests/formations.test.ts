import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { FORMATIONS } from '../src/data/formations';
import { SERVER_FORMATIONS } from '../functions/src/formations';

describe('Paritate formații client <-> server', () => {
  it('are exact aceleași chei de formații ca clientul', () => {
    const clientKeys = Object.keys(FORMATIONS).sort();
    const serverKeys = Object.keys(SERVER_FORMATIONS).sort();
    assert.deepEqual(serverKeys, clientKeys);
  });

  it('are exact aceleași slotId-uri și poziții pentru fiecare formație', () => {
    for (const [key, clientCfg] of Object.entries(FORMATIONS)) {
      const serverCfg = SERVER_FORMATIONS[key as keyof typeof SERVER_FORMATIONS];
      assert.ok(serverCfg, `Formația ${key} lipsește de pe server`);
      assert.equal(serverCfg.name, clientCfg.name);
      assert.equal(serverCfg.slots.length, 11, `Formația ${key} trebuie să aibă 11 sloturi`);
      assert.equal(serverCfg.slots.length, clientCfg.slots.length);

      const clientSlots = clientCfg.slots.map((s) => ({
        slotId: s.slotId,
        label: s.label,
        position: s.position,
      }));
      const serverSlots = serverCfg.slots.map((s) => ({
        slotId: s.slotId,
        label: s.label,
        position: s.position,
      }));

      assert.deepEqual(serverSlots, clientSlots, `Sloturile formației ${key} diferă între client și server`);
    }
  });
});
