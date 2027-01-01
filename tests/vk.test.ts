import { clearStorage, config } from './setup.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { VkPlatform, splitChunks, toAsciiJson, parsePointer, SAVE_CHUNK, type VkBridgeLike } from '../src/adapters/vk.ts';
import { createPlatform } from '../src/create.ts';

const g = globalThis as Record<string, unknown>;
function setSearch(search: string): void {
  g.location = { search };
}
setSearch('?vk_language=ru&vk_app_id=123&vk_user_id=7&sign=abc');

const vkConfig = { ...config, vk: { inviteText: 'Заходи!' } };

function mockBridge(opts: { adFill?: boolean; failSetAfter?: number } = {}) {
  const storage = new Map<string, string>();
  const calls: string[] = [];
  const sent: Record<string, unknown>[] = [];
  let listener: ((e: { detail: { type: string; data: unknown } }) => void) | undefined;
  let sets = 0;
  const bridge: VkBridgeLike = {
    async send(method, params) {
      calls.push(method);
      const p = (params ?? {}) as Record<string, unknown>;
      sent.push(p);
      switch (method) {
        case 'VKWebAppInit':
          return { result: true };
        case 'VKWebAppStorageSet': {
          sets++;
          if (opts.failSetAfter !== undefined && sets > opts.failSetAfter) throw new Error('network');
          const v = String(p.value);
          if (new TextEncoder().encode(v).length > 4096) throw new Error('value too long');
          storage.set(String(p.key), v);
          return { result: true };
        }
        case 'VKWebAppStorageGet':
          return { keys: (p.keys as string[]).map((key) => ({ key, value: storage.get(key) ?? '' })) };
        case 'VKWebAppCheckNativeAds':
          return { result: opts.adFill !== false };
        case 'VKWebAppShowNativeAds':
          return { result: true };
        case 'VKWebAppShowInviteBox':
          return { success: true };
        default:
          throw new Error(`unexpected ${method}`);
      }
    },
    subscribe(l) {
      listener = l;
    },
    isWebView: () => false,
    isIframe: () => true,
  };
  return { bridge, storage, calls, sent, fire: (type: string) => listener?.({ detail: { type, data: {} } }) };
}

test('vk: чистые функции частей сохранения', () => {
  assert.equal(toAsciiJson({ s: 'Привет' }), '{"s":"\\u041f\\u0440\\u0438\\u0432\\u0435\\u0442"}');
  assert.equal(JSON.parse(toAsciiJson({ s: 'Привет' })).s, 'Привет');
  assert.equal(splitChunks('abcdef', 4).join('|'), 'abcd|ef');
  assert.equal(splitChunks('', 4).length, 1);
  assert.deepEqual(parsePointer('b:3'), { slot: 'b', count: 3 });
  assert.equal(parsePointer('x:1'), null);
});

test('vk: большое сохранение частями ≤ лимита, чтение из облака, чередование слотов', async () => {
  clearStorage();
  const { bridge, storage } = mockBridge();
  const vk = new VkPlatform(vkConfig, bridge, true);
  await vk.init();
  const big = { name: 'Земля'.repeat(2000), n: 1 };
  await vk.saveData(big);
  const ptr = storage.get('testSave_ptr')!;
  assert.ok(ptr.startsWith('b:'));
  const count = Number(ptr.split(':')[1]);
  assert.ok(count > 1);
  for (let i = 0; i < count; i++) assert.ok(storage.get(`testSave_b${i}`)!.length <= SAVE_CHUNK);
  clearStorage(); // читаем именно облако
  const vk2 = new VkPlatform(vkConfig, bridge, true);
  assert.deepEqual(await vk2.loadData(), big);
});

test('vk: оборванная запись не портит прошлый сейв', async () => {
  clearStorage();
  const a = mockBridge();
  await new VkPlatform(vkConfig, a.bridge, true).saveData({ v: 'old' });
  const ptr = a.storage.get('testSave_ptr');
  const broken = mockBridge({ failSetAfter: 1 });
  for (const [k, v] of a.storage) broken.storage.set(k, v);
  const vkB = new VkPlatform(vkConfig, broken.bridge, true);
  await vkB.loadData();
  await vkB.saveData({ v: 'new'.repeat(3000) });
  assert.equal(broken.storage.get('testSave_ptr'), ptr);
  clearStorage();
  assert.deepEqual(await new VkPlatform(vkConfig, broken.bridge, true).loadData(), { v: 'old' });
});

test('vk: строгое чтение различает пустой слот, ошибку Bridge и неполный сейв', async () => {
  clearStorage();
  const m = mockBridge();
  let offline = false;
  const bridge = { ...m.bridge, send: async (...args: Parameters<typeof m.bridge.send>) => {
    if (offline && args[0] === 'VKWebAppStorageGet') throw new Error('offline');
    return m.bridge.send(...args);
  } };
  const vk = new VkPlatform(vkConfig, bridge, true);
  const strict = { reportErrors: true };
  assert.equal(await vk.loadData(strict), null);
  await vk.saveData({ n: 1 });
  offline = true;
  await assert.rejects(vk.loadData(strict), /offline/);
  offline = false;
  assert.deepEqual(await vk.loadData(strict), { n: 1 });
  m.storage.delete('testSave_b0');
  await assert.rejects(vk.loadData(strict), /Invalid VK cloud save/);
  m.storage.set('testSave_ptr', 'invalid');
  await assert.rejects(vk.loadData(strict), /Invalid VK save pointer/);
  assert.deepEqual(await new VkPlatform(vkConfig, bridge, false).loadData(strict), { n: 1 });
});

test('vk: облако не чаще раза в 5 с, скрытие игры дописывает отложенное', async () => {
  clearStorage();
  const m = mockBridge();
  const vk = new VkPlatform(vkConfig, m.bridge, true);
  await vk.init();
  const hidden: boolean[] = [];
  vk.onPauseChange((h) => hidden.push(h));
  await vk.saveData({ n: 1 });
  const sets = () => m.calls.filter((c) => c === 'VKWebAppStorageSet').length;
  const first = sets();
  await vk.saveData({ n: 2 });
  assert.equal(sets(), first, 'второе сохранение отложено');
  m.fire('VKWebAppViewHide');
  await new Promise((r) => setTimeout(r, 10));
  assert.ok(sets() > first, 'скрытие — сразу в облако');
  m.fire('VKWebAppViewRestore');
  assert.deepEqual(hidden, [true, false]);
  clearStorage();
  assert.deepEqual(await new VkPlatform(vkConfig, m.bridge, true).loadData(), { n: 2 });
});

test('vk: реклама — проверка заполнения, хук старта только при показе', async () => {
  const m = mockBridge();
  const vk = new VkPlatform(vkConfig, m.bridge, true);
  let started = 0;
  assert.equal(await vk.showRewarded({ onStart: () => started++ }), true);
  assert.equal(started, 1);
  const noFill = mockBridge({ adFill: false });
  const vk2 = new VkPlatform(vkConfig, noFill.bridge, true);
  assert.equal(await vk2.showRewarded({ onStart: () => started++ }), false);
  assert.equal(started, 1);
  assert.ok(!noFill.calls.includes('VKWebAppShowNativeAds'));
});

test('vk: no payment provider or order request in client-only preview', async () => {
  const m = mockBridge();
  const p = new VkPlatform(vkConfig, m.bridge, true);
  assert.equal(p.supportsPurchases, false);
  assert.equal(await p.purchase('demo-sku'), false);
  assert.deepEqual(await p.restorePurchases(), []);
  assert.equal(await p.getProductPrices(), null);
  assert.deepEqual(m.calls, []);
});

test('vk: язык из vk_language, приглашение доступно без публикации на стене', async () => {
  const m = mockBridge();
  const vk = new VkPlatform(vkConfig, m.bridge, true);
  assert.equal(vk.getLocale(), 'ru');
  assert.equal(await vk.social.invite(), true);
  assert.equal(vk.social.share, undefined);
  assert.deepEqual(m.calls, ['VKWebAppShowInviteBox']);
});

test('vk в Одноклассниках: приглашение с текстом, поста на стену нет', async () => {
  setSearch('?vk_client=ok&vk_language=ru&vk_platform=desktop_web_ok');
  const m = mockBridge();
  const vk = new VkPlatform(vkConfig, m.bridge, true);
  assert.equal(vk.social.share, undefined);
  assert.equal(await vk.social.invite(), true);
  assert.deepEqual(m.sent[m.calls.indexOf('VKWebAppShowInviteBox')], { message: 'Заходи!' });
  setSearch('?vk_language=ru&vk_app_id=123&vk_user_id=7&sign=abc');
});

test('createPlatform vk: без моста — Web, с мостом — VK', async () => {
  const p1 = await createPlatform('vk', vkConfig);
  assert.equal(p1.name, 'web');
  const p2 = await createPlatform('vk', vkConfig, { vkBridge: mockBridge().bridge });
  assert.equal(p2.name, 'vk');
});

test('vk 0.6.1: flush — в облако сразу, без 20-секундного окна', async () => {
  clearStorage();
  const m = mockBridge();
  const vk = new VkPlatform(vkConfig, m.bridge, true);
  await vk.init();
  const sets = () => m.calls.filter((c) => c === 'VKWebAppStorageSet').length;
  await vk.saveData({ n: 1 });
  const first = sets();
  await vk.saveData({ n: 2 }, { flush: true });
  assert.ok(sets() > first, 'flush пишет сразу');
  clearStorage();
  assert.deepEqual(await new VkPlatform(vkConfig, m.bridge, true).loadData(), { n: 2 });
});

test('vk 0.8.0: избранное — доступность через supportsAsync, согласие и отказ', async () => {
  const m = mockBridge();
  const base = m.bridge.send.bind(m.bridge);
  let supported = true;
  let denied = false;
  const bridge: VkBridgeLike = {
    ...m.bridge,
    send: async (method, params) => {
      if (method === 'VKWebAppAddToFavorites') {
        m.calls.push(method);
        if (denied) throw new Error('User denied');
        return { result: true };
      }
      return base(method, params);
    },
    supportsAsync: async (method) => method === 'VKWebAppAddToFavorites' && supported,
  };
  const vk = new VkPlatform(vkConfig, bridge, true);
  assert.equal(await vk.canPromptBookmark(), true);
  assert.equal(await vk.promptBookmark(), true);
  assert.ok(m.calls.includes('VKWebAppAddToFavorites'));
  denied = true;
  assert.equal(await vk.promptBookmark(), false, 'отказ — false, не бросает');
  supported = false;
  assert.equal(await vk.canPromptBookmark(), false, 'метод не поддержан клиентом');
  // без supportsAsync в мосту — «нельзя»
  assert.equal(await new VkPlatform(vkConfig, m.bridge, true).canPromptBookmark(), false);
  // вне VK (заглушка) — нельзя
  assert.equal(await new VkPlatform(vkConfig, bridge, false).canPromptBookmark(), false);
});

test('vk в Одноклассниках 0.8.0: избранного нет — окно не показываем', async () => {
  setSearch('?vk_client=ok&vk_language=ru&vk_platform=desktop_web_ok');
  const m = mockBridge();
  const bridge: VkBridgeLike = { ...m.bridge, supportsAsync: async () => true };
  const vk = new VkPlatform(vkConfig, bridge, true);
  assert.equal(await vk.canPromptBookmark(), false);
  assert.equal(await vk.promptBookmark(), false);
  assert.ok(!m.calls.includes('VKWebAppAddToFavorites'));
  setSearch('?vk_language=ru&vk_app_id=123&vk_user_id=7&sign=abc');
});
