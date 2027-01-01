import { clearStorage, config, setStorageThrows, tick } from './setup.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LocalPlatform } from '../src/adapters/local.ts';
import { YandexPlatform, type YaSdk } from '../src/adapters/yandex.ts';
import { CrazyGamesPlatform, type CgSdk } from '../src/adapters/crazygames.ts';
import { createPlatform } from '../src/create.ts';
import { withTimeout } from '../src/util.ts';

const w = globalThis as unknown as Window & Record<string, unknown>;

// ── Local ───────────────────────────────────────────────────────────────────

test('local: сохранение, битые данные, недоступный localStorage', async () => {
  clearStorage();
  const p = new LocalPlatform(config, { simulateMonetization: true });
  assert.equal(await p.loadData(), null);
  await p.saveData({ a: 1 });
  assert.deepEqual(await p.loadData(), { a: 1 });
  localStorage.setItem(config.localSaveKey, '{broken');
  assert.equal(await p.loadData(), null);
  setStorageThrows(true);
  await p.saveData({ b: 2 }); // не бросает
  assert.equal(await p.loadData(), null);
  setStorageThrows(false);
});

test('local: лидерборд по убыванию, имя из конфига, покупки', async () => {
  clearStorage();
  const p = new LocalPlatform(config, { simulateMonetization: true });
  await p.submitScore(5);
  await p.submitScore(9);
  await p.submitScore(7);
  assert.deepEqual((await p.getTopScores(2)).map((e) => e.score), [9, 7]);
  assert.equal((await p.getTopScores(1))[0].name, 'Вы');
  assert.equal(await p.purchase('skin'), true);
  await p.purchase('skin');
  assert.deepEqual(await p.restorePurchases(), ['skin']);
  let started = false;
  assert.equal(await p.showRewarded({ onStart: () => (started = true) }), true);
  assert.equal(started, true);
});

// ── Яндекс ──────────────────────────────────────────────────────────────────

function yaSdk(opts: { player?: boolean; payments?: boolean; catalog?: string[] } = {}) {
  const cloud: Record<string, unknown> = {};
  const calls: string[] = [];
  const sdk: YaSdk = {
    environment: { i18n: { lang: 'tr' } },
    adv: {
      showRewardedVideo: ({ callbacks }) => {
        callbacks.onOpen?.();
        callbacks.onRewarded?.();
        callbacks.onClose?.(true);
      },
      showFullscreenAdv: ({ callbacks }) => {
        callbacks.onOpen?.();
        callbacks.onClose?.();
      },
    },
    features: {
      LoadingAPI: { ready: () => calls.push('ready') },
      GameplayAPI: { start: () => calls.push('start'), stop: () => calls.push('stop') },
    },
    getPlayer: opts.player === false ? undefined : async () => ({
      getData: async (keys?: string[]) => Object.fromEntries((keys ?? []).map((k) => [k, cloud[k]])),
      setData: async (data: Record<string, unknown>) => void Object.assign(cloud, data),
    }),
    leaderboards: {
      setScore: async (name: string, score: number) => void calls.push(`score:${name}:${score}`),
      getLeaderboardEntries: async () => ({ entries: [{ score: 10, rank: 1, player: { publicName: 'A' } }, { score: 3, rank: 2 }] }),
    },
    getPayments: opts.payments === false ? undefined : async () => ({
      getCatalog: async () => (opts.catalog ?? ['skin']).map((id) => ({ id, price: '99 YAN', priceValue: '99', priceCurrencyCode: 'YAN' })),
      purchase: async ({ id }: { id: string }) => ({ productID: id }),
      getPurchases: async () => [{ productID: 'skin' }],
    }),
  };
  return { sdk, cloud, calls };
}

test('yandex: init без игрока и платежей = не настоящая сессия', async () => {
  const { sdk } = yaSdk({ player: false, payments: false });
  w.YaGames = { init: async () => sdk };
  await assert.rejects(new YandexPlatform(config).init());
});

test('yandex: сохранение по ключу из конфига, язык, сигналы, лидерборд', async () => {
  const { sdk, cloud, calls } = yaSdk();
  w.YaGames = { init: async () => sdk };
  const p = new YandexPlatform(config);
  await p.init();
  await p.saveData({ lvl: 3 });
  assert.equal(typeof cloud.testSave, 'string');
  assert.deepEqual(await p.loadData(), { lvl: 3 });
  assert.equal(p.getLocale(), 'tr');
  p.signalLoadingFinished();
  p.signalGameplayStart();
  p.signalGameplayStop();
  await p.submitScore(12.7);
  assert.deepEqual(calls, ['ready', 'start', 'stop', 'score:bestScore:12']);
  assert.deepEqual(await p.getTopScores(5), [
    { name: 'A', score: 10, rank: 1 },
    { name: '—', score: 3, rank: 2 },
  ]);
});

test('yandex 0.7.0: game_api_pause / game_api_resume → onPauseChange', async () => {
  const { sdk } = yaSdk();
  const handlers: Record<string, () => void> = {};
  (sdk as YaSdk).on = (event: string, cb: () => void) => void (handlers[event] = cb);
  w.YaGames = { init: async () => sdk };
  const p = new YandexPlatform(config);
  await p.init();
  const seen: boolean[] = [];
  p.onPauseChange((hidden) => seen.push(hidden));
  handlers.game_api_pause();
  handlers.game_api_resume();
  assert.deepEqual(seen, [true, false]);
});

test('yandex: пауза во время загрузки игрока доходит до поздней подписки', async () => {
  const { sdk } = yaSdk();
  const handlers: Record<string, () => void> = {};
  (sdk as YaSdk).on = (event, cb) => { handlers[event] = cb; };
  w.YaGames = { init: async () => sdk };
  const p = new YandexPlatform(config);
  await p.init();
  handlers.game_api_pause();
  const seen: boolean[] = [];
  p.onPauseChange(hidden => seen.push(hidden));
  handlers.game_api_resume();
  p.onPauseChange(() => assert.fail('Снятая пауза не воспроизводится'));
  assert.deepEqual(seen, [true, false]);
});

test('yandex 0.7.0: SDK без on() — init не падает', async () => {
  const { sdk } = yaSdk();
  (sdk as YaSdk).on = () => {
    throw new Error('old sdk');
  };
  w.YaGames = { init: async () => sdk };
  await new YandexPlatform(config).init();
});

test('yandex 0.6.0: flush в saveData, «это вы» в лидерборде', async () => {
  const { sdk } = yaSdk();
  const flushes: (boolean | undefined)[] = [];
  const player = await sdk.getPlayer!();
  sdk.getPlayer = async () => ({
    ...player,
    setData: async (data: Record<string, unknown>, flush?: boolean) => {
      flushes.push(flush);
      return player.setData(data, flush);
    },
    getUniqueID: () => 'me',
  });
  sdk.leaderboards!.getLeaderboardEntries = async () => ({
    entries: [{ score: 10, rank: 1, player: { publicName: 'A', uniqueID: 'x' } }, { score: 5, rank: 7, player: { publicName: '', uniqueID: 'me' } }],
  });
  w.YaGames = { init: async () => sdk };
  const p = new YandexPlatform(config);
  await p.init();
  await p.saveData({ a: 1 });
  await p.saveData({ a: 2 }, { flush: false });
  assert.deepEqual(flushes, [true, false]);
  const top = await p.getTopScores(5);
  assert.deepEqual(top[1], { name: '—', score: 5, rank: 7, isSelf: true });
  assert.equal(top[0].isSelf, undefined);
});

test('yandex 0.6.1: старый сейв объектом в setData читается как есть', async () => {
  const { sdk, cloud } = yaSdk();
  w.YaGames = { init: async () => sdk };
  const p = new YandexPlatform(config);
  await p.init();
  cloud.testSave = { version: 8, data: { credits: 5 } };
  assert.deepEqual(await p.loadData(), { version: 8, data: { credits: 5 } });
  await p.saveData({ a: 1 });
  assert.equal(typeof cloud.testSave, 'string', 'запись — по-прежнему строкой');
});

test('yandex 0.6.0: requestReview — отправлено / закрыто / уже оценено / нельзя', async () => {
  const { sdk } = yaSdk();
  w.YaGames = { init: async () => sdk };
  const p = new YandexPlatform(config);
  await p.init();
  assert.equal(await p.requestReview(), 'unavailable');
  const calls: string[] = [];
  const feedback = (can: { value: boolean; reason?: string }, sent = true) => ({
    canReview: async () => (calls.push('can'), can),
    requestReview: async () => (calls.push('req'), { feedbackSent: sent }),
  });
  sdk.feedback = feedback({ value: true }, true);
  assert.equal(await p.requestReview(), 'sent');
  sdk.feedback = feedback({ value: true }, false);
  assert.equal(await p.requestReview(), 'declined');
  sdk.feedback = feedback({ value: false, reason: 'GAME_RATED' });
  assert.equal(await p.requestReview(), 'rated');
  sdk.feedback = feedback({ value: false, reason: 'REVIEW_ALREADY_REQUESTED' });
  assert.equal(await p.requestReview(), 'rated');
  sdk.feedback = feedback({ value: false, reason: 'NO_AUTH' });
  assert.equal(await p.requestReview(), 'unavailable');
  assert.equal(calls.filter((c) => c === 'req').length, 2, 'окно — только когда можно');
});

test('yandex 0.6.0: consumePurchase потребляет непотреблённую покупку SKU', async () => {
  const { sdk } = yaSdk({ catalog: ['credits_pack'] });
  const consumed: string[] = [];
  let owned = [{ productID: 'credits_pack', purchaseToken: 't1' }];
  const base = await sdk.getPayments!();
  sdk.getPayments = async () => ({
    ...base,
    getPurchases: async () => owned,
    consumePurchase: async (token: string) => {
      consumed.push(token);
      owned = owned.filter((x) => x.purchaseToken !== token);
    },
  });
  w.YaGames = { init: async () => sdk };
  const p = new YandexPlatform(config);
  await p.init();
  assert.deepEqual(await p.restorePurchases(), ['credits_pack']);
  assert.equal(await p.consumePurchase('credits_pack'), true);
  assert.deepEqual(consumed, ['t1']);
  assert.deepEqual(await p.restorePurchases(), []);
  assert.equal(await p.consumePurchase('credits_pack'), false, 'нечего потреблять');
});

test('yandex: награда только после onRewarded; ошибка = без награды', async () => {
  const { sdk } = yaSdk();
  w.YaGames = { init: async () => sdk };
  const p = new YandexPlatform(config);
  await p.init();
  let opened = 0;
  assert.equal(await p.showRewarded({ onStart: () => opened++ }), true);
  sdk.adv!.showRewardedVideo = ({ callbacks }) => callbacks.onClose?.(false);
  assert.equal(await p.showRewarded(), false);
  sdk.adv!.showRewardedVideo = ({ callbacks }) => callbacks.onError?.(new Error('x'));
  assert.equal(await p.showRewarded(), false);
  assert.equal(opened, 1);
});

test('yandex: клиент получает список покупок и выдаёт только запрошенный товар', async () => {
  const { sdk } = yaSdk({ catalog: ['skin'] });
  const client = await sdk.getPayments!();
  const modes: boolean[] = [];
  sdk.getPayments = async (options) => {
    modes.push(Boolean(options?.signed));
    return client;
  };
  w.YaGames = { init: async () => sdk };
  const p = new YandexPlatform(config);
  await p.init();
  assert.deepEqual(modes, [false]);
  assert.deepEqual(await p.restorePurchases(), ['skin']);
  client.purchase = async () => ({ productID: 'another' });
  assert.equal(await p.purchase('skin'), false);
});

test('yandex: покупка fail-closed для SKU вне каталога, цены и восстановление', async () => {
  const { sdk } = yaSdk({ catalog: ['skin'] });
  w.YaGames = { init: async () => sdk };
  const p = new YandexPlatform(config);
  await p.init();
  assert.equal(await p.purchase('skin'), true);
  assert.equal(await p.purchase('unknown'), false);
  assert.deepEqual(await p.restorePurchases(), ['skin']);
  const prices = await p.getProductPrices();
  assert.equal(prices?.skin.value, '99');
});

test('yandex: opt-in separates empty storage from failed reads', async () => {
  const { sdk, cloud } = yaSdk();
  w.YaGames = { init: async () => sdk };
  const platform = new YandexPlatform(config);
  await platform.init();
  assert.equal(await platform.loadData({ reportErrors: true }), null);
  cloud[config.saveKey] = '{';
  assert.equal(await platform.loadData(), null);
  await assert.rejects(platform.loadData({ reportErrors: true }), SyntaxError);
});

// ── CrazyGames ──────────────────────────────────────────────────────────────

function cgSdk(opts: { adblock?: boolean } = {}) {
  const store = new Map<string, string>();
  const calls: string[] = [];
  let settingsListener: ((s: { muteAudio?: boolean }) => void) | undefined;
  let next: (cb: Parameters<CgSdk['ad']['requestAd']>[1]) => void = (cb) => {
    cb.adStarted?.();
    cb.adFinished?.();
  };
  const sdk: CgSdk = {
    init: async () => {},
    ad: {
      requestAd: (_type, cb) => next(cb),
      hasAdblock: async () => opts.adblock === true,
    },
    data: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => void store.set(k, v), removeItem: (k) => void store.delete(k) },
    game: {
      settings: { muteAudio: false },
      addSettingsChangeListener: (l) => (settingsListener = l),
      gameplayStart: () => calls.push('start'),
      gameplayStop: () => calls.push('stop'),
      loadingStart: () => calls.push('loadingStart'),
      loadingStop: () => calls.push('loadingStop'),
      happytime: () => calls.push('happy'),
    },
    user: { systemInfo: { locale: 'de-DE' } },
  };
  return {
    sdk,
    calls,
    store,
    setNext: (f: typeof next) => (next = f),
    mute: (m: boolean) => settingsListener?.({ muteAudio: m }),
  };
}

test('crazygames: opt-in separates empty storage from failed reads', async () => {
  const { sdk } = cgSdk();
  w.CrazyGames = { SDK: sdk };
  const platform = new CrazyGamesPlatform(config);
  await platform.init();
  assert.equal(await platform.loadData({ reportErrors: true }), null);
  sdk.data.getItem = () => { throw new Error('read failed'); };
  assert.equal(await platform.loadData(), null);
  await assert.rejects(platform.loadData({ reportErrors: true }), /read failed/);
});

test('crazygames: adblock прячет награды; adError adsDisabledBasicLaunch тоже', async () => {
  const a = cgSdk({ adblock: true });
  w.CrazyGames = { SDK: a.sdk };
  const p1 = new CrazyGamesPlatform(config);
  await p1.init();
  assert.equal(p1.isRewardedAvailable(), false);
  assert.equal(await p1.showRewarded(), false);

  const b = cgSdk();
  w.CrazyGames = { SDK: b.sdk };
  const p2 = new CrazyGamesPlatform(config);
  await p2.init();
  assert.equal(p2.isRewardedAvailable(), true);
  b.setNext((cb) => cb.adError?.({ code: 'adsDisabledBasicLaunch' }));
  assert.equal(await p2.showRewarded(), false);
  assert.equal(p2.isRewardedAvailable(), false);
});

test('crazygames: звук глушится на adStarted, награда на adFinished', async () => {
  const c = cgSdk();
  w.CrazyGames = { SDK: c.sdk };
  const p = new CrazyGamesPlatform(config);
  await p.init();
  const order: string[] = [];
  c.setNext((cb) => {
    order.push('requested');
    cb.adStarted?.();
    cb.adFinished?.();
  });
  assert.equal(await p.showRewarded({ onStart: () => order.push('mute') }), true);
  assert.deepEqual(order, ['requested', 'mute']);
});

test('crazygames: muteAudio — слушатель сразу и при изменении; сохранение; locale', async () => {
  const c = cgSdk();
  w.CrazyGames = { SDK: c.sdk };
  const p = new CrazyGamesPlatform(config);
  await p.init();
  const seen: boolean[] = [];
  p.onForcedMuteChange((m) => seen.push(m));
  c.mute(true);
  c.mute(false);
  assert.deepEqual(seen, [false, true, false]);
  await p.saveData({ x: 1 });
  assert.equal(c.store.has('testSave'), true);
  assert.deepEqual(await p.loadData(), { x: 1 });
  assert.equal(p.getLocale(), 'de-DE');
});

test('crazygames: gameplayStart/Stop схлопываются, не чаще раза в ~1 с (C1)', async () => {
  const c = cgSdk();
  w.CrazyGames = { SDK: c.sdk };
  const p = new CrazyGamesPlatform(config);
  await p.init();
  p.signalGameplayStart();
  p.signalGameplayStop();
  p.signalGameplayStart();
  await tick(20);
  const gp = () => c.calls.filter((x) => x === 'start' || x === 'stop');
  assert.deepEqual(gp(), ['start']); // stop+start в окне схлопнулись в «без изменений»
  p.signalGameplayStop();
  await tick(20);
  assert.deepEqual(gp(), ['start']); // ещё не прошла секунда
  await tick(1100);
  assert.deepEqual(gp(), ['start', 'stop']);
});

test('withTimeout: зависший SDK не вешает игру', async () => {
  const never = new Promise<boolean>(() => {});
  assert.equal(await withTimeout(never, 30, false, 'test'), false);
  assert.equal(await withTimeout(Promise.reject(new Error('x')), 30, false, 'test'), false);
  assert.equal(await withTimeout(Promise.resolve(true), 30, false, 'test'), true);
});

// ── createPlatform ──────────────────────────────────────────────────────────

test('createPlatform: missing or failed SDK uses WebPlatform', async () => {
  delete w.CrazyGames;
  const p1 = await createPlatform('crazygames', config, { skipScript: true, sdkWaitMs: 30 });
  assert.equal(p1.name, 'web');

  w.YaGames = { init: async () => yaSdk({ player: false, payments: false }).sdk };
  const p2 = await createPlatform('yandex', config, { skipScript: true, sdkWaitMs: 30 });
  assert.equal(p2.name, 'web');

  w.YaGames = { init: async () => yaSdk().sdk };
  const p3 = await createPlatform('yandex', config, { skipScript: true, sdkWaitMs: 30 });
  assert.equal(p3.name, 'yandex');
});

test('web (itch.io/Newgrounds): без рекламы, покупок и лидерборда; сохранения в браузере', async () => {
  const { createPlatform } = await import('../src/create.ts');
  const p = await createPlatform('web', config);
  assert.equal(p.name, 'web');
  assert.equal(p.supportsPurchases, false);
  assert.equal(p.supportsLeaderboard, false);
  assert.equal(p.isRewardedAvailable(), false);
  let started = 0;
  assert.equal(await p.showRewarded({ onStart: () => started++ }), false);
  await p.showInterstitial({ onStart: () => started++ });
  assert.equal(started, 0, 'реклама не «показывается»');
  assert.equal(await p.purchase('remove_ads'), false);
  assert.equal(await p.getProductPrices(), null);
  await p.saveData({ night: 4 });
  assert.deepEqual(await p.loadData(), { night: 4 });
});


test('yandex 0.8.0: закрепить игру — согласие / отказ / ошибка / недоступно', async () => {
  const { sdk } = yaSdk();
  w.YaGames = { init: async () => sdk };
  const p = new YandexPlatform(config);
  await p.init();
  assert.equal(await p.canPromptBookmark(), false, 'нет модуля shortcut');
  assert.equal(await p.promptBookmark(), false);
  let outcome: string | undefined = 'accepted';
  let canShow = true;
  let throws = false;
  sdk.shortcut = {
    canShowPrompt: async () => {
      if (throws) throw new Error('boom');
      return { canShow };
    },
    showPrompt: async () => {
      if (throws) throw new Error('boom');
      return { outcome };
    },
  };
  assert.equal(await p.canPromptBookmark(), true);
  assert.equal(await p.promptBookmark(), true);
  outcome = 'rejected';
  assert.equal(await p.promptBookmark(), false, 'отказ игрока');
  canShow = false;
  assert.equal(await p.canPromptBookmark(), false);
  throws = true;
  assert.equal(await p.canPromptBookmark(), false, 'ошибка SDK — false, не бросает');
  assert.equal(await p.promptBookmark(), false);
});
