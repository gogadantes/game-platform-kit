import type { AdHooks, LeaderboardEntry, LoadOptions, PlatformAdapter, PlatformConfig, PlatformSocial, ProductPrice, SaveOptions } from '../types.ts';
/** Нужная часть VK Bridge (`@vkontakte/vk-bridge` передаёт игра; в тестах — подделка). */
export interface VkBridgeLike {
    send(method: string, params?: Record<string, unknown>): Promise<unknown>;
    subscribe(listener: (e: {
        detail: {
            type: string;
            data: unknown;
        };
    }) => void): void;
    isWebView(): boolean;
    isIframe(): boolean;
    /** Есть у `@vkontakte/vk-bridge` ≥ 2.x; нужен для `canPromptBookmark` (нет — считаем «нельзя»). */
    supportsAsync?(method: string): Promise<boolean>;
}
/** Значение ключа VKWebAppStorage — до 4096 байт; запас. */
export declare const SAVE_CHUNK = 3000;
/** Облако — не чаще раза в N мс; скрытие игры сохраняет сразу. */
export declare const CLOUD_MIN_GAP_MS = 5000;
/** JSON только из ASCII: символ = байт при подсчёте лимита ключа. */
export declare function toAsciiJson(value: unknown): string;
export declare function splitChunks(text: string, size?: number): string[];
/** Указатель «слот:число частей», например «b:3». */
export declare function parsePointer(raw: string | undefined): {
    slot: 'a' | 'b';
    count: number;
} | null;
/** Игра VK открыта в Одноклассниках (`vk_client=ok`). */
export declare function isOkClient(): boolean;
/** VK/OK Bridge adapter for storage, ads and supported social prompts. Payments are unavailable in this client-only preview. */
export declare class VkPlatform implements PlatformAdapter {
    readonly name: 'vk';
    readonly supportsPurchases = false;
    readonly supportsLeaderboard = false;
    readonly social: PlatformSocial;
    private readonly config;
    private readonly bridge;
    private readonly embedded;
    private cloudSlot;
    private lastCloudSaveAt;
    private pending;
    private cloudTimer;
    private cloudWrite;
    private pauseListeners;
    constructor(config: PlatformConfig, bridge: VkBridgeLike, embedded?: boolean);
    init(): Promise<void>;
    onPauseChange(listener: (hidden: boolean) => void): void;
    private emitPause;
    getLocale(): string;
    isRewardedAvailable(): boolean;
    onForcedMuteChange(listener: (muted: boolean) => void): void;
    celebrate(): void;
    signalLoadingFinished(): void;
    signalGameplayStart(): void;
    signalGameplayStop(): void;
    private get ptrKey();
    private chunkKey;
    /** Облако — не чаще раза в CLOUD_MIN_GAP_MS; `flush: true` (0.6.1) — сразу (сворачивание, важное событие). */
    saveData(data: unknown, options?: SaveOptions): Promise<void>;
    /** Записи по очереди: две параллельные писали бы в один слот. */
    private flushCloud;
    loadData<T>(options?: LoadOptions): Promise<T | null>;
    private loadCloud;
    private showNativeAd;
    showRewarded(hooks?: AdHooks): Promise<boolean>;
    showInterstitial(hooks?: AdHooks): Promise<void>;
    /**
     * «Добавить в избранное» (0.8.0): `VKWebAppAddToFavorites`. Только ВКонтакте — в Одноклассниках метода нет.
     * Доступность — `bridge.supportsAsync` (на части клиентов метод не поддержан); нет `supportsAsync` → `false`.
     * Документация: https://dev.vk.com/ru/bridge/VKWebAppAddToFavorites
     */
    canPromptBookmark(): Promise<boolean>;
    /** Окно избранного (0.8.0): `{ result: true }` — добавлено; отказ игрока (бросает ошибку моста) → `false`. */
    promptBookmark(): Promise<boolean>;
    private invite;
    purchase(_sku: string): Promise<boolean>;
    restorePurchases(): Promise<string[]>;
    getProductPrices(): Promise<Record<string, ProductPrice> | null>;
    submitScore(_score: number): Promise<void>;
    getTopScores(_limit: number): Promise<LeaderboardEntry[]>;
}
