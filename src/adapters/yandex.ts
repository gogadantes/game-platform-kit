import { withTimeout } from '../util.ts';
import type { AdHooks, LeaderboardEntry, LoadOptions, PlatformAdapter, PlatformConfig, ProductPrice, ReviewResult, SaveOptions } from '../types.ts';

type YaPurchase = { productID: string; purchaseToken?: string };
type YaProduct = {
  id: string;
  title?: string;
  price?: string;
  priceValue?: string;
  priceCurrencyCode?: string;
  getPriceCurrencyImage?: (size?: 'small' | 'medium' | 'svg') => string;
};
type YaPayments = {
  getCatalog?: () => Promise<YaProduct[]>;
  purchase?: (opts: { id: string; developerPayload?: string }) => Promise<YaPurchase>;
  getPurchases?: () => Promise<YaPurchase[]>;
  consumePurchase?: (purchaseToken: string) => Promise<void>;
};
type YaLeaderboardEntry = { score: number; rank: number; player?: { publicName?: string; uniqueID?: string } };
type YaLeaderboards = {
  setScore?: (name: string, score: number) => Promise<void>;
  getLeaderboardEntries?: (
    name: string,
    opts?: { quantityTop?: number; includeUser?: boolean; quantityAround?: number }
  ) => Promise<{ entries: YaLeaderboardEntry[] }>;
};
type YaPlayer = {
  getData: (keys?: string[]) => Promise<Record<string, unknown>>;
  setData: (data: Record<string, unknown>, flush?: boolean) => Promise<void>;
  getUniqueID?: () => string;
};
type YaFeedback = {
  canReview: () => Promise<{ value: boolean; reason?: string }>;
  requestReview: () => Promise<{ feedbackSent: boolean }>;
};

type YaShortcut = {
  canShowPrompt: () => Promise<{ canShow: boolean }>;
  showPrompt: () => Promise<{ outcome?: string }>;
};

/** Проверка и окно ярлыка — действие игрока/системы, но зависшему SDK не даём держать кнопку. */
const BOOKMARK_CAN_TIMEOUT_MS = 3_000;
const BOOKMARK_PROMPT_TIMEOUT_MS = 60_000;

export type YaSdk = {
  environment?: { i18n?: { lang?: string } };
  adv?: {
    showRewardedVideo?: (opts: {
      callbacks: { onOpen?: () => void; onRewarded?: () => void; onClose?: (ok?: boolean) => void; onError?: (e: unknown) => void };
    }) => void;
    showFullscreenAdv?: (opts: { callbacks: { onOpen?: () => void; onClose?: () => void; onError?: () => void } }) => void;
  };
  features?: {
    LoadingAPI?: { ready: () => void };
    GameplayAPI?: { start: () => void; stop: () => void };
  };
  getPlayer?: (opts?: { scopes?: boolean }) => Promise<YaPlayer>;
  leaderboards?: YaLeaderboards;
  getPayments?: (opts?: { signed?: boolean }) => Promise<YaPayments>;
  feedback?: YaFeedback;
  /** Ярлык игры на рабочем столе / в каталоге Яндекс Игр (0.8.0). */
  shortcut?: YaShortcut;
  /** События площадки (`game_api_pause` / `game_api_resume` — реклама или окно Яндекса поверх игры). */
  on?: (event: string, cb: () => void) => void;
};

declare global {
  interface Window {
    YaGames?: { init: () => Promise<YaSdk> };
  }
}

/** Таймаут YaGames.init — дольше ждать нельзя, игрок видит пустой экран (G22). */
const INIT_TIMEOUT_MS = 20_000;

/**
 * Яндекс Игры (SDK v2). При недоступности любого модуля — тихий фоллбэк
 * (fail-closed для покупок, no-op для рекламы/сигналов), а не падение игры.
 */
export class YandexPlatform implements PlatformAdapter {
  readonly name = 'yandex' as const;
  get supportsPurchases(): boolean { return typeof this.payments?.purchase === 'function'; }
  readonly supportsLeaderboard = true;
  private readonly config: PlatformConfig;
  private ysdk: YaSdk | null = null;
  private player: YaPlayer | null = null;
  private payments: YaPayments | null = null;
  private catalogPromise: Promise<YaProduct[]> | null = null;
  private readonly pauseListeners: Array<(hidden: boolean) => void> = [];
  private paused = false;

  constructor(config: PlatformConfig) {
    this.config = config;
  }

  async init(): Promise<void> {
    if (!window.YaGames) throw new Error('YaGames missing');
    this.ysdk = await Promise.race([
      window.YaGames.init(),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error('YaGames timeout')), INIT_TIMEOUT_MS)),
    ]);
    // Яндекс сам показывает рекламу (в т.ч. межстраничную сразу после «Играть» на телефоне) и шлёт
    // Pause and resume on SDK events.
    try {
      this.ysdk.on?.('game_api_pause', () => this.emitPause(true));
      this.ysdk.on?.('game_api_resume', () => this.emitPause(false));
    } catch {
      // старый SDK без событий — паузу даёт только visibilitychange
    }

    try {
      if (this.ysdk.getPlayer) this.player = await this.ysdk.getPlayer({ scopes: false });
    } catch {
      this.player = null;
    }
    try {
      // Клиентская обработка (реестр Y9). Серверный режим возвращает ISign,
      // тогда как этот адаптер работает с IPurchase и списком IPurchase[].
      if (this.ysdk.getPayments) this.payments = await this.ysdk.getPayments();
    } catch (e) {
      console.warn('[YandexPlatform] getPayments unavailable', e);
      this.payments = null;
    }
    // SDK-скрипт грузится и вне настоящего iframe Яндекса — тогда init() резолвится,
    // но SDK деградирован. На площадке getPlayer есть всегда (даже анонимно): если нет
    // ни игрока, ни платежей — это не настоящая сессия, откат на WebPlatform.
    if (!this.player && !this.payments) {
      throw new Error('YandexPlatform: no player/payments — not a real Yandex Games session');
    }
  }

  onPauseChange(listener: (hidden: boolean) => void): void {
    this.pauseListeners.push(listener);
    if (this.paused) listener(true);
  }

  private emitPause(hidden: boolean): void {
    this.paused = hidden;
    this.pauseListeners.forEach((l) => l(hidden));
  }

  /** Game Ready API (требование 1.19.2): когда игра реально готова, а не в init(). */
  signalLoadingFinished(): void {
    this.ysdk?.features?.LoadingAPI?.ready();
  }

  getLocale(): string {
    return this.ysdk?.environment?.i18n?.lang ?? 'ru';
  }

  isRewardedAvailable(): boolean {
    return typeof this.ysdk?.adv?.showRewardedVideo === 'function';
  }

  onForcedMuteChange(listener: (muted: boolean) => void): void {
    listener(false);
  }

  celebrate(): void {}

  async showRewarded(hooks?: AdHooks): Promise<boolean> {
    const adv = this.ysdk?.adv;
    if (!adv?.showRewardedVideo) return false;
    return new Promise((resolve) => {
      let rewarded = false;
      adv.showRewardedVideo!({
        callbacks: {
          onOpen: () => hooks?.onStart?.(),
          onRewarded: () => {
            rewarded = true;
          },
          onClose: () => resolve(rewarded),
          onError: () => resolve(false),
        },
      });
    });
  }

  async showInterstitial(hooks?: AdHooks): Promise<void> {
    const adv = this.ysdk?.adv;
    if (!adv?.showFullscreenAdv) return;
    await new Promise<void>((resolve) => {
      adv.showFullscreenAdv!({ callbacks: { onOpen: () => hooks?.onStart?.(), onClose: () => resolve(), onError: () => resolve() } });
    });
  }

  async saveData(data: unknown, options?: SaveOptions): Promise<void> {
    if (!this.player) return;
    try {
      await this.player.setData({ [this.config.saveKey]: JSON.stringify(data) }, options?.flush ?? true);
    } catch {
      // облако недоступно — лучше проиграть сохранение, чем упасть
    }
  }

  async loadData<T>(options?: LoadOptions): Promise<T | null> {
    try {
      if (!this.player) throw new Error('Yandex player unavailable');
      const data = await this.player.getData([this.config.saveKey]);
      const raw = data[this.config.saveKey];
      if (typeof raw === 'string') return JSON.parse(raw) as T;
      if (options?.reportErrors && raw != null && typeof raw !== 'object') throw new Error('Invalid Yandex save');
      // Legacy object-format save data is read as-is.
      return raw && typeof raw === 'object' ? (raw as T) : null;
    } catch (error) {
      if (options?.reportErrors) throw error;
      return null;
    }
  }

  signalGameplayStart(): void {
    this.ysdk?.features?.GameplayAPI?.start();
  }

  signalGameplayStop(): void {
    this.ysdk?.features?.GameplayAPI?.stop();
  }

  async submitScore(score: number): Promise<void> {
    try {
      await this.ysdk?.leaderboards?.setScore?.(this.config.leaderboardName, Math.floor(score));
    } catch {
      // лидерборд не обязателен для прогресса
    }
  }

  /** Топ и (0.6.0) строка игрока рядом: место и «это вы», если SDK их отдаёт. */
  async getTopScores(limit: number): Promise<LeaderboardEntry[]> {
    try {
      const result = await this.ysdk?.leaderboards?.getLeaderboardEntries?.(this.config.leaderboardName, {
        quantityTop: limit,
        includeUser: true,
        quantityAround: 1,
      });
      if (!result) return [];
      let selfId: string | undefined;
      try {
        selfId = this.player?.getUniqueID?.();
      } catch {
        selfId = undefined;
      }
      return result.entries.map((e) => {
        const entry: LeaderboardEntry = { name: e.player?.publicName || '—', score: e.score };
        if (typeof e.rank === 'number') entry.rank = e.rank;
        if (selfId && e.player?.uniqueID === selfId) entry.isSelf = true;
        return entry;
      });
    } catch {
      return [];
    }
  }

  /**
   * Окно оценки (0.6.0). canReview: NO_AUTH / UNKNOWN — «сейчас нельзя» (спросить позже);
   * GAME_RATED / REVIEW_ALREADY_REQUESTED — «уже» (больше не спрашивать).
   */
  async requestReview(): Promise<ReviewResult> {
    const feedback = this.ysdk?.feedback;
    if (!feedback) return 'unavailable';
    try {
      const can = await feedback.canReview();
      if (!can.value) {
        return can.reason === 'GAME_RATED' || can.reason === 'REVIEW_ALREADY_REQUESTED' ? 'rated' : 'unavailable';
      }
      const res = await feedback.requestReview();
      return res.feedbackSent ? 'sent' : 'declined';
    } catch {
      return 'unavailable';
    }
  }

  /**
   * Можно ли показать окно ярлыка (0.8.0): `shortcut.canShowPrompt().canShow`. Зависит от устройства и
   * внутренних правил Яндекса; нет модуля, ошибка, таймаут 3 с → `false`.
   * Документация: https://yandex.com/dev/games/doc/en/sdk/sdk-shortcut
   */
  async canPromptBookmark(): Promise<boolean> {
    const shortcut = this.ysdk?.shortcut;
    if (!shortcut?.canShowPrompt) return false;
    try {
      const res = await withTimeout(shortcut.canShowPrompt(), BOOKMARK_CAN_TIMEOUT_MS, null, 'Yandex shortcut.canShowPrompt');
      return res?.canShow === true;
    } catch {
      return false;
    }
  }

  /** Окно ярлыка (0.8.0): `shortcut.showPrompt()`, согласие — `outcome === 'accepted'`; всё остальное — `false`. */
  async promptBookmark(): Promise<boolean> {
    const shortcut = this.ysdk?.shortcut;
    if (!shortcut?.showPrompt) return false;
    try {
      const res = await withTimeout(shortcut.showPrompt(), BOOKMARK_PROMPT_TIMEOUT_MS, null, 'Yandex shortcut.showPrompt');
      return res?.outcome === 'accepted';
    } catch {
      return false;
    }
  }

  /** Потребить расходуемый товар (0.6.0): первую непотреблённую покупку этого SKU. */
  async consumePurchase(sku: string): Promise<boolean> {
    const payments = this.payments;
    if (!payments?.getPurchases || !payments.consumePurchase) return false;
    try {
      const list = await payments.getPurchases();
      const hit = list.find((p) => p.productID === sku && p.purchaseToken);
      if (!hit?.purchaseToken) return false;
      await payments.consumePurchase(hit.purchaseToken);
      return true;
    } catch (e) {
      console.warn('[YandexPlatform] consumePurchase failed', sku, e);
      return false;
    }
  }

  /**
   * Покупка НЕ потребляется (consumePurchase): товары считаются постоянными —
   * непотреблённая покупка остаётся в getPurchases() и восстанавливает владение
   * на другом устройстве и после сбоя между оплатой и выдачей. Расходуемые
   * товары — отдельным методом, когда понадобятся.
   */
  async purchase(sku: string): Promise<boolean> {
    const payments = this.payments;
    const buy = payments?.purchase;
    if (!payments || !buy) {
      console.warn('[YandexPlatform] payments unavailable — fail closed', sku);
      return false;
    }
    try {
      if (payments.getCatalog) {
        const catalog = await this.getCatalog();
        if (!catalog.some((p) => p.id === sku)) {
          console.warn('[YandexPlatform] SKU not in catalog — fail closed', sku);
          return false;
        }
      }
      const purchase = await buy.call(payments, { id: sku });
      return purchase?.productID === sku;
    } catch (e) {
      console.warn('[YandexPlatform] purchase failed', sku, e);
      return false;
    }
  }

  async restorePurchases(): Promise<string[]> {
    if (!this.payments?.getPurchases) return [];
    try {
      const list = await this.payments.getPurchases();
      return list.map((p) => p.productID).filter(Boolean);
    } catch {
      return [];
    }
  }

  /** Требование Яндекса: цена — из каталога, в валюте площадки и с её иконкой. */
  async getProductPrices(): Promise<Record<string, ProductPrice> | null> {
    if (!this.payments?.getCatalog) return {};
    const prices: Record<string, ProductPrice> = {};
    for (const p of await this.getCatalog()) {
      const value = p.priceValue ?? '';
      let currencyIconUrl: string | undefined;
      try {
        currencyIconUrl = p.getPriceCurrencyImage?.('small');
      } catch {
        currencyIconUrl = undefined;
      }
      prices[p.id] = { label: p.price ?? `${value} ${p.priceCurrencyCode ?? ''}`.trim(), value, currencyIconUrl };
    }
    return prices;
  }

  /** Каталог — один раз за сессию; при ошибке — пустой, следующий вызов попробует снова. */
  private getCatalog(): Promise<YaProduct[]> {
    if (!this.catalogPromise) {
      this.catalogPromise = (this.payments?.getCatalog?.() ?? Promise.resolve([])).catch((e: unknown) => {
        console.warn('[YandexPlatform] getCatalog failed', e);
        this.catalogPromise = null;
        return [] as YaProduct[];
      });
    }
    return this.catalogPromise;
  }
}
