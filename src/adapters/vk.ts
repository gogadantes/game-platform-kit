import type { AdHooks, LeaderboardEntry, LoadOptions, PlatformAdapter, PlatformConfig, PlatformSocial, ProductPrice, SaveOptions } from '../types.ts';
import { parseJson, safeStorage, withTimeout } from '../util.ts';

/** Нужная часть VK Bridge (`@vkontakte/vk-bridge` передаёт игра; в тестах — подделка). */
export interface VkBridgeLike {
  send(method: string, params?: Record<string, unknown>): Promise<unknown>;
  subscribe(listener: (e: { detail: { type: string; data: unknown } }) => void): void;
  isWebView(): boolean;
  isIframe(): boolean;
  /** Есть у `@vkontakte/vk-bridge` ≥ 2.x; нужен для `canPromptBookmark` (нет — считаем «нельзя»). */
  supportsAsync?(method: string): Promise<boolean>;
}

/** Значение ключа VKWebAppStorage — до 4096 байт; запас. */
export const SAVE_CHUNK = 3000;
/** Облако — не чаще раза в N мс; скрытие игры сохраняет сразу. */
export const CLOUD_MIN_GAP_MS = 5_000;

/** Проверка доступности — быстрая; окно избранного — действие игрока, ему нужно время. */
const BOOKMARK_CAN_TIMEOUT_MS = 3_000;
const BOOKMARK_PROMPT_TIMEOUT_MS = 60_000;

interface Envelope {
  savedAt: number;
  data: unknown;
}

/** JSON только из ASCII: символ = байт при подсчёте лимита ключа. */
export function toAsciiJson(value: unknown): string {
  return JSON.stringify(value).replace(/[\u0080-￿]/g, (ch) => `\\u${ch.charCodeAt(0).toString(16).padStart(4, '0')}`);
}

export function splitChunks(text: string, size = SAVE_CHUNK): string[] {
  const out: string[] = [];
  for (let i = 0; i < text.length; i += size) out.push(text.slice(i, i + size));
  return out.length ? out : [''];
}

/** Указатель «слот:число частей», например «b:3». */
export function parsePointer(raw: string | undefined): { slot: 'a' | 'b'; count: number } | null {
  const m = /^([ab]):(\d+)$/.exec(raw ?? '');
  return m ? { slot: m[1] as 'a' | 'b', count: Number(m[2]) } : null;
}

/** Параметры запуска VK (в URL игры). */
function launchParams(): URLSearchParams {
  return new URLSearchParams(typeof location !== 'undefined' ? location.search : '');
}

/** Игра VK открыта в Одноклассниках (`vk_client=ok`). */
export function isOkClient(): boolean {
  return launchParams().get('vk_client') === 'ok';
}

/** VK/OK Bridge adapter for storage, ads and supported social prompts. Payments are unavailable in this client-only preview. */
export class VkPlatform implements PlatformAdapter {
  readonly name = 'vk' as const;
  readonly supportsPurchases = false;
  readonly supportsLeaderboard = false;
  readonly social: PlatformSocial;

  private readonly config: PlatformConfig;
  private readonly bridge: VkBridgeLike;
  private readonly embedded: boolean;
  private cloudSlot: 'a' | 'b' = 'a';
  private lastCloudSaveAt = -Infinity;
  private pending: Envelope | null = null;
  private cloudTimer: ReturnType<typeof setTimeout> | undefined;
  private cloudWrite: Promise<void> = Promise.resolve();
  private pauseListeners: ((hidden: boolean) => void)[] = [];

  constructor(config: PlatformConfig, bridge: VkBridgeLike, embedded?: boolean) {
    this.config = config;
    this.bridge = bridge;
    this.embedded = embedded ?? (bridge.isWebView() || bridge.isIframe());
    this.social = { invite: () => this.invite() };
  }

  async init(): Promise<void> {
    if (!this.embedded) {
      console.info('[VkPlatform] not inside VK — local storage only');
      return;
    }
    await this.bridge.send('VKWebAppInit');
    this.bridge.subscribe((e) => {
      const type = e?.detail?.type;
      if (type === 'VKWebAppViewHide') {
        this.emitPause(true);
        void this.flushCloud();
      } else if (type === 'VKWebAppViewRestore') {
        this.emitPause(false);
      }
    });
  }

  onPauseChange(listener: (hidden: boolean) => void): void {
    this.pauseListeners.push(listener);
  }

  private emitPause(hidden: boolean): void {
    this.pauseListeners.forEach((l) => l(hidden));
  }

  getLocale(): string {
    const lang = launchParams().get('vk_language');
    if (lang) return ['ru', 'uk', 'ua', 'be', 'kz'].includes(lang) ? 'ru' : lang;
    return typeof navigator !== 'undefined' && navigator.language ? navigator.language : 'ru';
  }

  isRewardedAvailable(): boolean {
    return this.embedded;
  }

  onForcedMuteChange(listener: (muted: boolean) => void): void {
    listener(false);
  }

  celebrate(): void {}
  signalLoadingFinished(): void {}
  signalGameplayStart(): void {}
  signalGameplayStop(): void {}

  // ── Сохранения ────────────────────────────────────────────────────────────

  private get ptrKey(): string {
    return `${this.config.saveKey}_ptr`;
  }

  private chunkKey(slot: 'a' | 'b', i: number): string {
    return `${this.config.saveKey}_${slot}${i}`;
  }

  /** Облако — не чаще раза в CLOUD_MIN_GAP_MS; `flush: true` (0.6.1) — сразу (сворачивание, важное событие). */
  async saveData(data: unknown, options?: SaveOptions): Promise<void> {
    const env: Envelope = { savedAt: Date.now(), data };
    safeStorage.set(this.config.saveKey, JSON.stringify(env));
    if (!this.embedded) return;
    this.pending = env;
    const wait = this.lastCloudSaveAt + CLOUD_MIN_GAP_MS - Date.now();
    if (options?.flush || wait <= 0) {
      clearTimeout(this.cloudTimer);
      this.cloudTimer = undefined;
      await this.flushCloud();
    } else if (this.cloudTimer === undefined) {
      this.cloudTimer = setTimeout(() => {
        this.cloudTimer = undefined;
        void this.flushCloud();
      }, wait);
    }
  }

  /** Записи по очереди: две параллельные писали бы в один слот. */
  private flushCloud(): Promise<void> {
    this.cloudWrite = this.cloudWrite.then(async () => {
      const env = this.pending;
      if (!env || !this.embedded) return;
      this.pending = null;
      const slot = this.cloudSlot === 'a' ? 'b' : 'a';
      const chunks = splitChunks(toAsciiJson(env));
      try {
        for (let i = 0; i < chunks.length; i++) {
          await this.bridge.send('VKWebAppStorageSet', { key: this.chunkKey(slot, i), value: chunks[i] });
        }
        await this.bridge.send('VKWebAppStorageSet', { key: this.ptrKey, value: `${slot}:${chunks.length}` });
        this.cloudSlot = slot;
        this.lastCloudSaveAt = Date.now();
      } catch (e) {
        console.warn('[VkPlatform] cloud save failed', e);
      }
    });
    return this.cloudWrite;
  }

  async loadData<T>(options?: LoadOptions): Promise<T | null> {
    const local = parseJson<Envelope>(safeStorage.get(this.config.saveKey));
    const cloud = this.embedded ? await this.loadCloud(options) : null;
    const pick = !cloud ? local : !local ? cloud : cloud.savedAt >= local.savedAt ? cloud : local;
    return pick && 'data' in pick ? (pick.data as T) : null;
  }

  private async loadCloud(options?: LoadOptions): Promise<Envelope | null> {
    try {
      const ptrRes = (await this.bridge.send('VKWebAppStorageGet', { keys: [this.ptrKey] })) as { keys: { key: string; value: string }[] };
      const raw = ptrRes.keys.find((k) => k.key === this.ptrKey)?.value;
      if (raw === '') return null;
      const ptr = parsePointer(raw);
      if (!ptr || ptr.count < 1 || !Number.isSafeInteger(ptr.count)) throw new Error('Invalid VK save pointer');
      this.cloudSlot = ptr.slot;
      const keys = Array.from({ length: ptr.count }, (_, i) => this.chunkKey(ptr.slot, i));
      const res = (await this.bridge.send('VKWebAppStorageGet', { keys })) as { keys: { key: string; value: string }[] };
      const byKey = new Map(res.keys.map((k) => [k.key, k.value]));
      const env = parseJson<Envelope>(keys.map((k) => byKey.get(k) ?? '').join(''));
      if (!env || !Number.isFinite(env.savedAt) || !('data' in env)) throw new Error('Invalid VK cloud save');
      return env;
    } catch (e) {
      if (options?.reportErrors) throw e;
      console.warn('[VkPlatform] cloud load failed', e);
      return null;
    }
  }

  // ── Реклама ───────────────────────────────────────────────────────────────

  private async showNativeAd(format: 'reward' | 'interstitial', hooks?: AdHooks): Promise<boolean> {
    if (!this.embedded) return false;
    try {
      const check = (await this.bridge.send('VKWebAppCheckNativeAds', { ad_format: format })) as { result?: boolean };
      if (!check?.result) return false;
    } catch {
      return false;
    }
    hooks?.onStart?.();
    try {
      const res = (await this.bridge.send('VKWebAppShowNativeAds', { ad_format: format })) as { result?: boolean };
      return res?.result === true;
    } catch (e) {
      console.warn('[VkPlatform] ad failed', format, e);
      return false;
    }
  }

  showRewarded(hooks?: AdHooks): Promise<boolean> {
    return this.showNativeAd('reward', hooks);
  }

  async showInterstitial(hooks?: AdHooks): Promise<void> {
    await this.showNativeAd('interstitial', hooks);
  }

  // ── Соцсеть ───────────────────────────────────────────────────────────────

  /**
   * «Добавить в избранное» (0.8.0): `VKWebAppAddToFavorites`. Только ВКонтакте — в Одноклассниках метода нет.
   * Доступность — `bridge.supportsAsync` (на части клиентов метод не поддержан); нет `supportsAsync` → `false`.
   * Документация: https://dev.vk.com/ru/bridge/VKWebAppAddToFavorites
   */
  async canPromptBookmark(): Promise<boolean> {
    if (!this.embedded || isOkClient() || !this.bridge.supportsAsync) return false;
    try {
      return (await withTimeout(this.bridge.supportsAsync('VKWebAppAddToFavorites'), BOOKMARK_CAN_TIMEOUT_MS, false, 'VK supportsAsync AddToFavorites')) === true;
    } catch {
      return false;
    }
  }

  /** Окно избранного (0.8.0): `{ result: true }` — добавлено; отказ игрока (бросает ошибку моста) → `false`. */
  async promptBookmark(): Promise<boolean> {
    if (!this.embedded || isOkClient()) return false;
    try {
      const res = (await withTimeout(this.bridge.send('VKWebAppAddToFavorites'), BOOKMARK_PROMPT_TIMEOUT_MS, null, 'VK AddToFavorites')) as { result?: boolean } | null;
      return res?.result === true;
    } catch {
      return false;
    }
  }

  private async invite(): Promise<boolean> {
    if (!this.embedded) return false;
    try {
      // В OK без message окно не откроется; во ВКонтакте параметр не нужен.
      const params = isOkClient() ? { message: this.config.vk?.inviteText ?? 'Play with me!' } : undefined;
      const res = (await this.bridge.send('VKWebAppShowInviteBox', params)) as { success?: boolean };
      return res?.success === true;
    } catch {
      return false;
    }
  }

  // Client-only preview: payments unavailable; signed launch fields never leave this adapter.
  async purchase(_sku: string): Promise<boolean> { return false; }
  async restorePurchases(): Promise<string[]> { return []; }
  async getProductPrices(): Promise<Record<string, ProductPrice> | null> { return null; }

  async submitScore(_score: number): Promise<void> {}

  async getTopScores(_limit: number): Promise<LeaderboardEntry[]> {
    return [];
  }
}
