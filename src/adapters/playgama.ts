import type { AdHooks, LeaderboardEntry, LoadOptions, PlatformAdapter, PlatformConfig, ProductPrice, SafeAreaInsets } from '../types.ts';
import { withTimeout } from '../util.ts';

/** Нужная часть Playgama Bridge v2 (глобал `bridge` из playgama-bridge.js; в тестах — подделка). */
export interface PlaygamaBridgeLike {
  device?: { readonly safeArea?: SafeAreaInsets | null };
  initialize(): Promise<void>;
  EVENT_NAME: {
    INTERSTITIAL_STATE_CHANGED: string;
    REWARDED_STATE_CHANGED: string;
    AUDIO_STATE_CHANGED: string;
    PAUSE_STATE_CHANGED: string;
  };
  platform: {
    id: string;
    language: string;
    isAudioEnabled: boolean;
    sendMessage(message: string, data?: Record<string, unknown>): unknown;
    on(event: string, cb: (value: boolean) => void): void;
  };
  advertisement: {
    isInterstitialSupported: boolean;
    isRewardedSupported: boolean;
    showInterstitial(placement?: string | null): void;
    showRewarded(placement?: string | null): void;
    on(event: string, cb: (state: string) => void): void;
    off(event: string, cb?: (state: string) => void): void;
  };
  storage: {
    get(keys: string[]): Promise<unknown[]>;
    set(keys: string[], values: unknown[]): Promise<void>;
  };
  /**
   * `type`: not_available — нет; in_game — свои очки + своя таблица (getEntries); native/native_popup —
   * только setScore, таблицу рисует площадка. На самом Playgama — серверные (SaaS) лидерборды из
   * playgama-bridge-config.json (`saas.leaderboards.platforms`), они работают как in_game.
   */
  leaderboards?: {
    type: string;
    setScore(id: string, score: number): Promise<unknown>;
    getEntries(id: string): Promise<{ name?: string; score?: number; rank?: number }[]>;
  };
  /**
   * Соцфункции (Bridge 2.x; на каждой площадке свой набор — флаги `is*Supported`). Избранное: tiktok, vk;
   * главный экран: samsung, tiktok, vk, yandex (по документации Bridge). На самом Playgama нет ни того, ни другого.
   */
  social?: {
    isAddToFavoritesSupported?: boolean;
    isAddToHomeScreenSupported?: boolean;
    addToFavorites?(): Promise<unknown>;
    addToHomeScreen?(): Promise<unknown>;
  };
  /** Товары — id из `payments` в playgama-bridge-config.json, цены — в кабинете каждой площадки. */
  payments?: {
    isSupported: boolean;
    purchase(id: string): Promise<unknown>;
    getPurchases(): Promise<{ id?: string }[]>;
    getCatalog(): Promise<{ id?: string; price?: string; priceValue?: string | number; priceCurrencyCode?: string }[]>;
  };
}

declare global {
  interface Window {
    bridge?: PlaygamaBridgeLike;
  }
}

/**
 * Вне оболочки Playgama (например, страница с ?platform_id=playgama напрямую) initialize
 * не резолвится никогда. С запасом на медленную оболочку на телефоне.
 */
const INIT_TIMEOUT_MS = 15_000;
const REWARDED_TIMEOUT_MS = 45_000;
/** Список покупок и каталог читаются при старте — не держим игру дольше этого. */
const STORE_READ_TIMEOUT_MS = 5_000;
/** Окно оплаты — действие игрока, ему нужно время; дольше — считаем отменой (fail-closed). */
const PURCHASE_TIMEOUT_MS = 180_000;
const INTERSTITIAL_TIMEOUT_MS = 20_000;
/** Окно «в избранное» / «на главный экран» — действие игрока, ему нужно время. */
const BOOKMARK_PROMPT_TIMEOUT_MS = 60_000;
/** Bridge сам выдерживает интервал и может молча пропустить показ — не ждём событий дольше этого. */
const INTERSTITIAL_START_WAIT_MS = 1_500;

/**
 * Playgama Bridge v2: свой каталог Playgama и раздача на MSN / Microsoft Store,
 * GameDistribution, YouTube Playables и др. Обязательные шаги Playgama:
 * initialize → язык из platform.language → сохранения только через storage →
 * события звука и паузы → `game_ready` на первом интерактивном кадре → межстраничная
 * реклама на естественных паузах; награда — только в состоянии `rewarded`.
 */
export class PlaygamaPlatform implements PlatformAdapter {
  readonly name = 'playgama' as const;
  private readonly config: PlatformConfig;
  private readonly bridge: PlaygamaBridgeLike;
  private levelStarted = false;
  private gameplayOn = false;

  private readonly initTimeoutMs: number;

  constructor(config: PlatformConfig, bridge: PlaygamaBridgeLike, opts: { initTimeoutMs?: number } = {}) {
    this.config = config;
    this.bridge = bridge;
    this.initTimeoutMs = opts.initTimeoutMs ?? INIT_TIMEOUT_MS;
  }

  /** Зависший initialize — ошибка: createPlatform откатится на Web, игра стартует. */
  async init(): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        this.bridge.initialize(),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error('Playgama Bridge initialize timeout')), this.initTimeoutMs);
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  }

  /** Покупки — где Bridge их поддерживает (Playgama, MSN, Microsoft Store…); известно после initialize. */
  get supportsPurchases(): boolean {
    return this.bridge.payments?.isSupported === true;
  }

  /** Таблица в игре — только `in_game` (на Playgama — SaaS); при `native*` очки уходят, но таблицу рисует площадка. */
  get supportsLeaderboard(): boolean {
    return this.bridge.leaderboards?.type === 'in_game';
  }

  getLocale(): string {
    return this.bridge.platform.language || 'en';
  }

  getSafeArea(): SafeAreaInsets | null {
    try {
      const area = this.bridge.device?.safeArea;
      if (!area || ![area.top, area.bottom, area.left, area.right].every((v) => Number.isFinite(v) && v >= 0)) return null;
      return { top: area.top, bottom: area.bottom, left: area.left, right: area.right };
    } catch {
      return null;
    }
  }

  isRewardedAvailable(): boolean {
    return this.bridge.advertisement.isRewardedSupported;
  }

  /** Площадка глушит звук (вкладка скрыта, реклама, кнопка звука на площадке). Слушатель — сразу и при изменении. */
  onForcedMuteChange(listener: (muted: boolean) => void): void {
    listener(!this.bridge.platform.isAudioEnabled);
    this.bridge.platform.on(this.bridge.EVENT_NAME.AUDIO_STATE_CHANGED, (enabled) => listener(!enabled));
  }

  onPauseChange(listener: (hidden: boolean) => void): void {
    this.bridge.platform.on(this.bridge.EVENT_NAME.PAUSE_STATE_CHANGED, (paused) => listener(paused));
  }

  celebrate(): void {
    this.message('player_got_achievement');
  }

  signalLoadingFinished(): void {
    this.message('game_ready');
  }

  /** Рекомендованные события жизненного цикла: первый старт — level_started, дальше — паузы/продолжения. */
  signalGameplayStart(): void {
    if (this.gameplayOn) return;
    this.gameplayOn = true;
    this.message(this.levelStarted ? 'level_resumed' : 'level_started');
    this.levelStarted = true;
  }

  signalGameplayStop(): void {
    if (!this.gameplayOn) return;
    this.gameplayOn = false;
    this.message('level_paused');
  }

  /** Победа/поражение закрывают уровень: следующий старт геймплея — снова level_started, без level_paused. */
  signalLevelResult(won: boolean): void {
    if (!this.levelStarted) return;
    this.message(won ? 'level_completed' : 'level_failed');
    this.levelStarted = false;
    this.gameplayOn = false;
  }


  private message(name: string): void {
    try {
      this.bridge.platform.sendMessage(name);
    } catch (e) {
      console.warn('[PlaygamaPlatform] sendMessage failed', name, e);
    }
  }

  /** Какой способ закрепления есть у площадки: избранное предпочтительнее главного экрана (0.8.0). */
  private bookmarkMethod(): 'addToFavorites' | 'addToHomeScreen' | null {
    const s = this.bridge.social;
    if (!s) return null;
    if (s.isAddToFavoritesSupported === true && typeof s.addToFavorites === 'function') return 'addToFavorites';
    if (s.isAddToHomeScreenSupported === true && typeof s.addToHomeScreen === 'function') return 'addToHomeScreen';
    return null;
  }

  /** Есть ли способ закрепить игру (0.8.0): `social.isAddToFavoritesSupported`, иначе `isAddToHomeScreenSupported`. */
  async canPromptBookmark(): Promise<boolean> {
    try {
      return this.bookmarkMethod() !== null;
    } catch {
      return false;
    }
  }

  /**
   * Закрепить игру (0.8.0): `social.addToFavorites()`, иначе `addToHomeScreen()`. Промис без ошибки — `true`,
   * отказ/ошибка/таймаут — `false`. Документация: https://wiki.playgama.com/playgama/bridge-sdk/api/social
   */
  async promptBookmark(): Promise<boolean> {
    try {
      const method = this.bookmarkMethod();
      if (!method) return false;
      const social = this.bridge.social!;
      const call = method === 'addToFavorites' ? social.addToFavorites!() : social.addToHomeScreen!();
      const done = call.then(() => true, () => false);
      return await withTimeout(done, BOOKMARK_PROMPT_TIMEOUT_MS, false, 'Playgama ' + method);
    } catch {
      return false;
    }
  }

  async showRewarded(hooks?: AdHooks): Promise<boolean> {
    const ads = this.bridge.advertisement;
    if (!ads.isRewardedSupported) return false;
    const event = this.bridge.EVENT_NAME.REWARDED_STATE_CHANGED;
    let rewarded = false;
    let handler: ((state: string) => void) | undefined;
    const done = new Promise<boolean>((resolve) => {
      handler = (state) => {
        if (state === 'opened') hooks?.onStart?.();
        else if (state === 'rewarded') rewarded = true;
        else if (state === 'closed') resolve(rewarded);
        else if (state === 'failed') resolve(false);
      };
      ads.on(event, handler);
    });
    try {
      ads.showRewarded();
    } catch (e) {
      console.warn('[PlaygamaPlatform] showRewarded failed', e);
      ads.off(event, handler);
      return false;
    }
    const result = await withTimeout(done, REWARDED_TIMEOUT_MS, false, 'Playgama rewarded');
    ads.off(event, handler);
    return result;
  }

  async showInterstitial(hooks?: AdHooks): Promise<void> {
    const ads = this.bridge.advertisement;
    if (!ads.isInterstitialSupported) return;
    const event = this.bridge.EVENT_NAME.INTERSTITIAL_STATE_CHANGED;
    let started = false;
    let handler: ((state: string) => void) | undefined;
    const done = new Promise<void>((resolve) => {
      handler = (state) => {
        if (state === 'loading') started = true;
        else if (state === 'opened') {
          started = true;
          hooks?.onStart?.();
        } else if (state === 'closed' || state === 'failed') resolve();
      };
      ads.on(event, handler);
      // Показ мог быть пропущен (интервал Bridge) — тогда событий не будет вовсе.
      setTimeout(() => {
        if (!started) resolve();
      }, INTERSTITIAL_START_WAIT_MS);
    });
    try {
      ads.showInterstitial();
    } catch (e) {
      console.warn('[PlaygamaPlatform] showInterstitial failed', e);
      ads.off(event, handler);
      return;
    }
    await withTimeout(done, INTERSTITIAL_TIMEOUT_MS, undefined, 'Playgama interstitial');
    ads.off(event, handler);
  }

  /** Требование Playgama: сохранения только через storage (облако площадки, где оно есть). */
  async saveData(data: unknown): Promise<void> {
    try {
      await this.bridge.storage.set([this.config.saveKey], [JSON.stringify(data)]);
    } catch (e) {
      console.warn('[PlaygamaPlatform] save failed', e);
    }
  }

  async loadData<T>(options?: LoadOptions): Promise<T | null> {
    try {
      const [raw] = await this.bridge.storage.get([this.config.saveKey]);
      if (raw === null || raw === undefined) return null;
      return (typeof raw === 'string' ? JSON.parse(raw) : raw) as T;
    } catch (e) {
      if (options?.reportErrors) throw e;
      console.warn('[PlaygamaPlatform] load failed', e);
      return null;
    }
  }

  async submitScore(score: number): Promise<void> {
    const lb = this.bridge.leaderboards;
    if (!lb || lb.type === 'not_available') return;
    try {
      await withTimeout(lb.setScore(this.config.leaderboardName, score), STORE_READ_TIMEOUT_MS, undefined, 'Playgama setScore');
    } catch (e) {
      console.warn('[PlaygamaPlatform] setScore failed', e);
    }
  }

  async getTopScores(limit: number): Promise<LeaderboardEntry[]> {
    if (!this.supportsLeaderboard) return [];
    try {
      const entries = await withTimeout(this.bridge.leaderboards!.getEntries(this.config.leaderboardName), STORE_READ_TIMEOUT_MS, [], 'Playgama getEntries');
      return entries
        .slice()
        .sort((a, b) => (a.rank ?? Infinity) - (b.rank ?? Infinity))
        .slice(0, limit)
        .map((e) => ({ name: e.name || '—', score: Number(e.score) || 0 }));
    } catch (e) {
      console.warn('[PlaygamaPlatform] getEntries failed', e);
      return [];
    }
  }

  /** true — только когда Bridge вернул покупку этого товара; отмена, ошибка, таймаут — false (fail-closed). */
  async purchase(sku: string): Promise<boolean> {
    if (!this.supportsPurchases) return false;
    try {
      const result = await withTimeout(this.bridge.payments!.purchase(sku), PURCHASE_TIMEOUT_MS, null, 'Playgama purchase');
      // Bridge Plain JS resolves with a purchase object containing the product id.
      // This is a client-side signal only; applications must verify durable entitlements.
      return typeof result === 'object' && result !== null && !Array.isArray(result)
        && 'id' in result && result.id === sku && sku.length > 0;
    } catch (e) {
      console.warn('[PlaygamaPlatform] purchase failed', sku, e);
      return false;
    }
  }

  async restorePurchases(): Promise<string[]> {
    if (!this.supportsPurchases) return [];
    try {
      const list = await withTimeout(this.bridge.payments!.getPurchases(), STORE_READ_TIMEOUT_MS, [], 'Playgama getPurchases');
      return list.map((p) => p.id).filter((id): id is string => typeof id === 'string' && id.length > 0);
    } catch (e) {
      console.warn('[PlaygamaPlatform] getPurchases failed', e);
      return [];
    }
  }

  /** Цены из каталога площадки (валюта площадки); без покупок — null (кнопок покупок нет). */
  async getProductPrices(): Promise<Record<string, ProductPrice> | null> {
    if (!this.supportsPurchases) return null;
    const prices: Record<string, ProductPrice> = {};
    try {
      const catalog = await withTimeout(this.bridge.payments!.getCatalog(), STORE_READ_TIMEOUT_MS, [], 'Playgama getCatalog');
      for (const item of catalog) {
        if (!item.id) continue;
        const value = item.priceValue !== undefined ? String(item.priceValue) : '';
        prices[item.id] = { label: item.price || `${value} ${item.priceCurrencyCode ?? ''}`.trim(), value };
      }
    } catch (e) {
      console.warn('[PlaygamaPlatform] getCatalog failed', e);
    }
    return prices;
  }
}
