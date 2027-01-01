import { config } from './setup.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PlaygamaPlatform, type PlaygamaBridgeLike } from '../src/adapters/playgama.ts';
import { createPlatform } from '../src/create.ts';

const EV = {
  INTERSTITIAL_STATE_CHANGED: 'interstitial_state_changed',
  REWARDED_STATE_CHANGED: 'rewarded_state_changed',
  AUDIO_STATE_CHANGED: 'audio_state_changed',
  PAUSE_STATE_CHANGED: 'pause_state_changed',
};

test('Playgama reports current safe area without inventing an offset for old SDKs', () => {
  const { bridge } = mockBridge();
  const adapter = new PlaygamaPlatform(config, bridge);
  assert.equal(adapter.getSafeArea(), null);
  const area = { top: 100, bottom: 0, left: 12, right: 0 };
  bridge.device = { safeArea: area };
  assert.deepEqual(adapter.getSafeArea(), area);
  area.top = 0;
  assert.equal(adapter.getSafeArea()?.top, 0);
  const result = adapter.getSafeArea()!;
  result.top = 999;
  assert.equal(area.top, 0);
});

test('Playgama safe area rejects invalid and throwing SDK values', () => {
  const { bridge } = mockBridge();
  const adapter = new PlaygamaPlatform(config, bridge);
  for (const top of [-1, NaN, Infinity]) {
    bridge.device = { safeArea: { top, bottom: 0, left: 0, right: 0 } };
    assert.equal(adapter.getSafeArea(), null);
  }
  Object.defineProperty(bridge, 'device', { get() { throw new Error('unavailable'); } });
  assert.equal(adapter.getSafeArea(), null);
});

function mockBridge(opts: { rewardedFlow?: string[]; interstitialFlow?: string[]; adsSupported?: boolean } = {}) {
  const listeners = new Map<string, Set<(v: never) => void>>();
  const on = (e: string, cb: (v: never) => void) => {
    if (!listeners.has(e)) listeners.set(e, new Set());
    listeners.get(e)!.add(cb);
  };
  const emit = (e: string, v: unknown) => [...(listeners.get(e) ?? [])].forEach((cb) => cb(v as never));
  const store = new Map<string, unknown>();
  const messages: string[] = [];
  const bridge: PlaygamaBridgeLike = {
    initialize: async () => {},
    EVENT_NAME: EV,
    platform: {
      id: 'playgama',
      language: 'tr',
      isAudioEnabled: true,
      sendMessage: (m) => void messages.push(m),
      on: (e, cb) => on(e, cb as never),
    },
    advertisement: {
      isInterstitialSupported: opts.adsSupported !== false,
      isRewardedSupported: opts.adsSupported !== false,
      showRewarded: () => setTimeout(() => (opts.rewardedFlow ?? ['loading', 'opened', 'rewarded', 'closed']).forEach((s) => emit(EV.REWARDED_STATE_CHANGED, s)), 5),
      showInterstitial: () => {
        const flow = opts.interstitialFlow ?? ['loading', 'opened', 'closed'];
        setTimeout(() => flow.forEach((s) => emit(EV.INTERSTITIAL_STATE_CHANGED, s)), 5);
      },
      on: (e, cb) => on(e, cb as never),
      off: (e, cb) => {
        if (cb) listeners.get(e)?.delete(cb as never);
        else listeners.delete(e);
      },
    },
    storage: {
      get: async (keys) => keys.map((k) => store.get(k) ?? null),
      set: async (keys, values) => keys.forEach((k, i) => store.set(k, values[i])),
    },
  };
  return { bridge, emit, store, messages, listeners };
}

test('playgama: opt-in separates empty storage from failed reads', async () => {
  const { bridge } = mockBridge();
  const platform = new PlaygamaPlatform(config, bridge);
  assert.equal(await platform.loadData({ reportErrors: true }), null);
  bridge.storage.get = async () => { throw new Error('read failed'); };
  assert.equal(await platform.loadData(), null);
  await assert.rejects(platform.loadData({ reportErrors: true }), /read failed/);
});

test('playgama: награда только в состоянии rewarded; хук старта на opened; отписка после показа', async () => {
  const m = mockBridge();
  const p = new PlaygamaPlatform(config, m.bridge);
  let started = 0;
  assert.equal(await p.showRewarded({ onStart: () => started++ }), true);
  assert.equal(started, 1);
  assert.equal(m.listeners.get(EV.REWARDED_STATE_CHANGED)?.size ?? 0, 0, 'слушатель снят');

  const closedEarly = mockBridge({ rewardedFlow: ['loading', 'opened', 'closed'] });
  assert.equal(await new PlaygamaPlatform(config, closedEarly.bridge).showRewarded(), false);
  const failed = mockBridge({ rewardedFlow: ['loading', 'failed'] });
  assert.equal(await new PlaygamaPlatform(config, failed.bridge).showRewarded(), false);
});

test('playgama: межстраничная — хук на opened; пропущенный показ не вешает игру', async () => {
  const m = mockBridge();
  let started = 0;
  await new PlaygamaPlatform(config, m.bridge).showInterstitial({ onStart: () => started++ });
  assert.equal(started, 1);
  const skipped = mockBridge({ interstitialFlow: [] });
  const t0 = Date.now();
  await new PlaygamaPlatform(config, skipped.bridge).showInterstitial();
  assert.ok(Date.now() - t0 < 3000, 'не ждём 20 с, если Bridge пропустил показ');
});

test('playgama: без поддержки рекламы — кнопки награды скрыты', async () => {
  const p = new PlaygamaPlatform(config, mockBridge({ adsSupported: false }).bridge);
  assert.equal(p.isRewardedAvailable(), false);
  assert.equal(await p.showRewarded(), false);
});

test('playgama: сохранения через storage, game_ready, события уровня, язык', async () => {
  const m = mockBridge();
  const p = new PlaygamaPlatform(config, m.bridge);
  await p.init();
  await p.saveData({ lvl: 2 });
  assert.equal(typeof m.store.get('testSave'), 'string');
  assert.deepEqual(await p.loadData(), { lvl: 2 });
  assert.equal(p.getLocale(), 'tr');
  p.signalLoadingFinished();
  p.signalGameplayStart();
  p.signalGameplayStop();
  p.signalGameplayStop();
  p.signalGameplayStart();
  assert.deepEqual(m.messages, ['game_ready', 'level_started', 'level_paused', 'level_resumed']);
});

test('playgama: звук и пауза площадки доходят до игры', () => {
  const m = mockBridge();
  const p = new PlaygamaPlatform(config, m.bridge);
  const muted: boolean[] = [];
  const paused: boolean[] = [];
  p.onForcedMuteChange((v) => muted.push(v));
  p.onPauseChange((v) => paused.push(v));
  m.emit(EV.AUDIO_STATE_CHANGED, false);
  m.emit(EV.PAUSE_STATE_CHANGED, true);
  m.emit(EV.PAUSE_STATE_CHANGED, false);
  assert.deepEqual(muted, [false, true]);
  assert.deepEqual(paused, [true, false]);
});

test('init: зависший initialize → ошибка по таймауту, обычный — без изменений', async () => {
  const hung = mockBridge();
  hung.bridge.initialize = () => new Promise<void>(() => {});
  await assert.rejects(new PlaygamaPlatform(config, hung.bridge, { initTimeoutMs: 20 }).init(), /initialize timeout/);
  let calls = 0;
  const ok = mockBridge();
  ok.bridge.initialize = async () => void calls++;
  await new PlaygamaPlatform(config, ok.bridge, { initTimeoutMs: 20 }).init();
  assert.equal(calls, 1);
  const failed = mockBridge();
  failed.bridge.initialize = async () => {
    throw new Error('boom');
  };
  await assert.rejects(new PlaygamaPlatform(config, failed.bridge).init(), /boom/);
});

test('createPlatform playgama: глобал bridge → адаптер, нет — Web', async () => {
  const w = globalThis as unknown as Window;
  delete w.bridge;
  assert.equal((await createPlatform('playgama', config, { skipScript: true, sdkWaitMs: 30 })).name, 'web');
  w.bridge = mockBridge().bridge;
  assert.equal((await createPlatform('playgama', config, { skipScript: true, sdkWaitMs: 30 })).name, 'playgama');
  delete w.bridge;
});

test('playgama: итог уровня закрывает уровень — следующий старт снова level_started', () => {
  const m = mockBridge();
  const p = new PlaygamaPlatform(config, m.bridge);
  p.signalLevelResult(true); // уровня ещё не было — тишина
  p.signalGameplayStart();
  p.signalLevelResult(false);
  p.signalGameplayStop(); // после итога пауза не нужна
  p.signalGameplayStart();
  p.signalLevelResult(true);
  assert.deepEqual(m.messages, ['level_started', 'level_failed', 'level_started', 'level_completed']);
});

function withStore(m: ReturnType<typeof mockBridge>, opts: { lbType?: string; paymentsSupported?: boolean; purchaseFails?: boolean } = {}) {
  const scores: [string, number][] = [];
  const bought: string[] = [];
  m.bridge.leaderboards = {
    type: opts.lbType ?? 'in_game',
    setScore: async (id, score) => void scores.push([id, score]),
    getEntries: async () => [
      { name: 'B', score: 5, rank: 2 },
      { name: 'A', score: 9, rank: 1 },
      { name: '', score: 1, rank: 3 },
    ],
  };
  m.bridge.payments = {
    isSupported: opts.paymentsSupported !== false,
    purchase: async (id) => {
      if (opts.purchaseFails) throw new Error('cancelled');
      bought.push(id);
      return { id };
    },
    getPurchases: async () => bought.map((id) => ({ id })),
    getCatalog: async () => [{ id: 'remove_ads', price: '$1.49', priceValue: '1.49', priceCurrencyCode: 'USD' }],
  };
  return { scores, bought };
}

test('playgama: лидерборд in_game (SaaS) — очки в таблицу из конфига, топ по рангу', async () => {
  const m = mockBridge();
  const store = withStore(m);
  const p = new PlaygamaPlatform(config, m.bridge);
  assert.equal(p.supportsLeaderboard, true);
  await p.submitScore(7);
  assert.deepEqual(store.scores, [[config.leaderboardName, 7]]);
  assert.deepEqual(await p.getTopScores(2), [{ name: 'A', score: 9 }, { name: 'B', score: 5 }]);
  assert.equal((await p.getTopScores(5))[2].name, '—', 'пустое имя не ломает таблицу');
});

test('playgama: лидерборд native — очки уходят, своей таблицы нет; not_available — тишина', async () => {
  const native = mockBridge();
  const nStore = withStore(native, { lbType: 'native' });
  const p = new PlaygamaPlatform(config, native.bridge);
  assert.equal(p.supportsLeaderboard, false);
  await p.submitScore(3);
  assert.equal(nStore.scores.length, 1);
  assert.deepEqual(await p.getTopScores(5), []);
  const none = mockBridge();
  const noneStore = withStore(none, { lbType: 'not_available' });
  await new PlaygamaPlatform(config, none.bridge).submitScore(3);
  assert.equal(noneStore.scores.length, 0);
});

test('playgama: покупки — успех, восстановление, цены; отмена и нет поддержки — fail-closed', async () => {
  const m = mockBridge();
  withStore(m);
  const p = new PlaygamaPlatform(config, m.bridge);
  assert.equal(p.supportsPurchases, true);
  assert.equal(await p.purchase('remove_ads'), true);
  assert.deepEqual(await p.restorePurchases(), ['remove_ads']);
  assert.deepEqual(await p.getProductPrices(), { remove_ads: { label: '$1.49', value: '1.49' } });

  const cancelled = mockBridge();
  withStore(cancelled, { purchaseFails: true });
  assert.equal(await new PlaygamaPlatform(config, cancelled.bridge).purchase('remove_ads'), false);

  const off = mockBridge();
  withStore(off, { paymentsSupported: false });
  const q = new PlaygamaPlatform(config, off.bridge);
  assert.equal(q.supportsPurchases, false);
  assert.equal(await q.purchase('remove_ads'), false);
  assert.equal(await q.getProductPrices(), null);
  assert.deepEqual(await new PlaygamaPlatform(config, mockBridge().bridge).restorePurchases(), [], 'без модуля покупок — пусто');
});


test('playgama: only a matching receipt id can report purchase success', async () => {
  for (const response of [false, '', 0, true, null, undefined, {}, { id: 'other' }, { id: '' }, [{ id: 'demo-sku' }]]) {
    const m = mockBridge();
    withStore(m);
    m.bridge.payments!.purchase = async () => response;
    assert.equal(await new PlaygamaPlatform(config, m.bridge).purchase('demo-sku'), false);
  }
  const m = mockBridge();
  withStore(m);
  m.bridge.payments!.purchase = async () => ({ id: 'demo-sku' });
  assert.equal(await new PlaygamaPlatform(config, m.bridge).purchase('demo-sku'), true);
});

test('playgama 0.8.0: закрепить игру — избранное приоритетнее главного экрана, отказ/ошибка → false', async () => {
  const m = mockBridge();
  const p = new PlaygamaPlatform(config, m.bridge);
  assert.equal(await p.canPromptBookmark(), false, 'нет social');
  assert.equal(await p.promptBookmark(), false);
  const calls: string[] = [];
  let favFails = false;
  m.bridge.social = {
    isAddToFavoritesSupported: true,
    isAddToHomeScreenSupported: true,
    addToFavorites: async () => {
      calls.push('fav');
      if (favFails) throw new Error('rejected');
    },
    addToHomeScreen: async () => void calls.push('home'),
  };
  assert.equal(await p.canPromptBookmark(), true);
  assert.equal(await p.promptBookmark(), true);
  assert.deepEqual(calls, ['fav']);
  favFails = true;
  assert.equal(await p.promptBookmark(), false, 'отказ — false, без запасного варианта');
  // только главный экран
  m.bridge.social.isAddToFavoritesSupported = false;
  assert.equal(await p.canPromptBookmark(), true);
  assert.equal(await p.promptBookmark(), true);
  assert.equal(calls.at(-1), 'home');
  // ничего не поддержано
  m.bridge.social.isAddToHomeScreenSupported = false;
  assert.equal(await p.canPromptBookmark(), false);
  assert.equal(await p.promptBookmark(), false);
});
