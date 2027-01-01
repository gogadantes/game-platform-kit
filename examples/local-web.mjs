import assert from 'node:assert/strict';
import { createPlatform, LocalPlatform } from '../dist/index.js';

// A process-local storage double. No browser profile, service, SDK or network.
const values = new Map();
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: (key) => values.delete(key),
  },
});

const configFor = (namespace) => ({
  saveKey: `${namespace}:save`,
  localSaveKey: `${namespace}:local-save`,
  localLeaderboardKey: `${namespace}:local-scores`,
  localPurchasesKey: `${namespace}:local-items`,
  leaderboardName: 'bestScore',
});

const web = await createPlatform('web', configFor('offline-web'), { skipScript: true });
assert.equal(web.name, 'web');
assert.equal(await web.loadData(), null);
await web.saveData({ coins: 3 });
assert.deepEqual(await web.loadData(), { coins: 3 });
assert.equal(web.isRewardedAvailable(), false);
assert.equal(web.supportsPurchases, false);
assert.equal(web.supportsLeaderboard, false);
assert.equal(await web.showRewarded(), false);
console.log('Web: save round trip passed; rewarded ads and purchases unavailable.');

const local = new LocalPlatform(configFor('offline-local'));
await local.init();
assert.equal(local.isRewardedAvailable(), false);
assert.equal(local.supportsPurchases, false);
assert.equal(await local.showRewarded(), false);

// Explicit development simulation; not evidence of actual ad completion.
const simulator = new LocalPlatform(configFor('offline-simulator'), { simulateMonetization: true });
await simulator.init();
await simulator.saveData({ coins: 5 });
assert.deepEqual(await simulator.loadData(), { coins: 5 });
let started = false;
assert.equal(await simulator.showRewarded({ onStart: () => { started = true; } }), true);
assert.equal(started, true);
assert.deepEqual(await web.loadData(), { coins: 3 });
console.log('Local simulator: isolated save and explicitly simulated callback passed.');

