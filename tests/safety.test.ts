import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clearStorage, config } from './setup.ts';
import { createPlatform, LocalPlatform, VkPlatform, YandexPlatform } from '../src/index.ts';
test('default local has no synthetic monetization', async () => {
  clearStorage();
  const p = new LocalPlatform(config);
  let calls = 0;
  assert.equal(p.supportsPurchases, false);
  assert.equal(p.isRewardedAvailable(), false);
  assert.equal(await p.showRewarded({ onStart: () => calls++ }), false);
  await p.showInterstitial({ onStart: () => calls++ });
  assert.equal(await p.purchase('demo-sku'), false);
  assert.deepEqual(await p.restorePurchases(), []);
  assert.equal(calls, 0);
});
test('explicit simulator must not be selected by missing SDK', async () => {
  clearStorage();
  const p = new LocalPlatform(config, { simulateMonetization: true });
  assert.equal(await p.purchase('demo-sku'), true);
  assert.equal(await p.showRewarded(), true);
  const g = globalThis as unknown as Record<string, unknown>;
  delete g.CrazyGames;
  const web = await createPlatform('crazygames', config, { skipScript: true, sdkWaitMs: 5 });
  assert.equal(web.name, 'web');
  assert.equal(web.supportsPurchases, false);
  assert.equal(await web.purchase('other'), false);
  assert.equal(await web.showRewarded(), false);
  assert.deepEqual(await web.restorePurchases(), []);
});
test('VK outside embedding never simulates ad, invite or purchase', async () => {
  const attempted: string[] = [];
  const p = new VkPlatform(config, {
    send: async (method: string) => { attempted.push(method); throw new Error('unexpected'); },
    subscribe: () => {}, isWebView: () => false, isIframe: () => false,
  });
  await p.init();
  assert.equal(p.isRewardedAvailable(), false);
  let started = 0;
  assert.equal(await p.showRewarded({ onStart: () => started++ }), false);
  await p.showInterstitial({ onStart: () => started++ });
  assert.equal(await p.social.invite(), false);
  assert.equal(await p.purchase('demo-sku'), false);
  assert.equal(started, 0);
  assert.deepEqual(attempted, []);
});
test('uninitialized Yandex adapter has no purchase or rewarded provider', async () => {
  const p = new YandexPlatform(config);
  assert.equal(p.supportsPurchases, false);
  assert.equal(p.isRewardedAvailable(), false);
  assert.equal(await p.purchase('demo-sku'), false);
  assert.equal(await p.showRewarded(), false);
});
test('caller-specific storage keys isolate local saves', async () => {
  clearStorage();
  const a = new LocalPlatform(config);
  const b = new LocalPlatform({ ...config, localSaveKey: 'other-game-save' });
  await a.saveData({ level: 7 });
  assert.equal(await b.loadData(), null);
  await b.saveData({ level: 2 });
  assert.deepEqual(await a.loadData(), { level: 7 });
});
