import { test } from 'node:test';
import assert from 'node:assert/strict';
import { panelsFor } from '../src/lib/visitor-panels.ts';

test('a colleague made a visitor while the Vault is open: it and everything under it a visitor may not see close (S10)', () => {
  const back = [{ panel: 'projects', arg: null }, { panel: 'team', arg: null }];
  assert.deepEqual(panelsFor('visitor', { panel: 'vault', panelArg: null, panelBack: back }), { panel: 'team', panelArg: null, panelBack: [] }, 'what is left under it comes to the front');
  assert.deepEqual(panelsFor('visitor', { panel: 'vault', panelArg: null, panelBack: [] }), { panel: null, panelArg: null, panelBack: [] });
  const same = { panel: 'team', panelArg: 'x', panelBack: back };
  assert.equal(panelsFor('colleague', same), same, 'nothing to close: the same object');
  assert.deepEqual(panelsFor('visitor', same).panelBack, [{ panel: 'team', arg: null }]);
});
