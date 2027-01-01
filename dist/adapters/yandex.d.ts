import type { AdHooks, LeaderboardEntry, LoadOptions, PlatformAdapter, PlatformConfig, ProductPrice, ReviewResult, SaveOptions } from '../types.ts';
type YaPurchase = {
    productID: string;
    purchaseToken?: string;
};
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
    purchase?: (opts: {
        id: string;
        developerPayload?: string;
    }) => Promise<YaPurchase>;
    getPurchases?: () => Promise<YaPurchase[]>;
    consumePurchase?: (purchaseToken: string) => Promise<void>;
};
type YaLeaderboardEntry = {
    score: number;
    rank: number;
    player?: {
        publicName?: string;
        uniqueID?: string;
    };
};
type YaLeaderboards = {
    setScore?: (name: string, score: number) => Promise<void>;
    getLeaderboardEntries?: (name: string, opts?: {
        quantityTop?: number;
        includeUser?: boolean;
        quantityAround?: number;
    }) => Promise<{
        entries: YaLeaderboardEntry[];
    }>;
};
type YaPlayer = {
    getData: (keys?: string[]) => Promise<Record<string, unknown>>;
    setData: (data: Record<string, unknown>, flush?: boolean) => Promise<void>;
    getUniqueID?: () => string;
};
type YaFeedback = {
    canReview: () => Promise<{
        value: boolean;
        reason?: string;
    }>;
    requestReview: () => Promise<{
        feedbackSent: boolean;
    }>;
};
type YaShortcut = {
    canShowPrompt: () => Promise<{
        canShow: boolean;
    }>;
    showPrompt: () => Promise<{
        outcome?: string;
    }>;
};
export type YaSdk = {
    environment?: {
        i18n?: {
            lang?: string;
        };
    };
    adv?: {
        showRewardedVideo?: (opts: {
            callbacks: {
                onOpen?: () => void;
                onRewarded?: () => void;
                onClose?: (ok?: boolean) => void;
                onError?: (e: unknown) => void;
            };
        }) => void;
        showFullscreenAdv?: (opts: {
            callbacks: {
                onOpen?: () => void;
                onClose?: () => void;
                onError?: () => void;
            };
        }) => void;
    };
    features?: {
        LoadingAPI?: {
            ready: () => void;
        };
        GameplayAPI?: {
            start: () => void;
            stop: () => void;
        };
    };
    getPlayer?: (opts?: {
        scopes?: boolean;
    }) => Promise<YaPlayer>;
    leaderboards?: YaLeaderboards;
    getPayments?: (opts?: {
        signed?: boolean;
    }) => Promise<YaPayments>;
    feedback?: YaFeedback;
    /** Ярлык игры на рабочем столе / в каталоге Яндекс Игр (0.8.0). */
    shortcut?: YaShortcut;
    /** События площадки (`game_api_pause` / `game_api_resume` — реклама или окно Яндекса поверх игры). */
    on?: (event: string, cb: () => void) => void;
};
declare global {
    interface Window {
        YaGames?: {
            init: () => Promise<YaSdk>;
        };
    }
}
/**
 * Яндекс Игры (SDK v2). При недоступности любого модуля — тихий фоллбэк
 * (fail-closed для покупок, no-op для рекламы/сигналов), а не падение игры.
 */
export declare class YandexPlatform implements PlatformAdapter {
    readonly name: 'yandex';
    get supportsPurchases(): boolean;
    readonly supportsLeaderboard = true;
    private readonly config;
    private ysdk;
    private player;
    private payments;
    private catalogPromise;
    private readonly pauseListeners;
    private paused;
    constructor(config: PlatformConfig);
    init(): Promise<void>;
    onPauseChange(listener: (hidden: boolean) => void): void;
    private emitPause;
    /** Game Ready API (требование 1.19.2): когда игра реально готова, а не в init(). */
    signalLoadingFinished(): void;
    getLocale(): string;
    isRewardedAvailable(): boolean;
    onForcedMuteChange(listener: (muted: boolean) => void): void;
    celebrate(): void;
    showRewarded(hooks?: AdHooks): Promise<boolean>;
    showInterstitial(hooks?: AdHooks): Promise<void>;
    saveData(data: unknown, options?: SaveOptions): Promise<void>;
    loadData<T>(options?: LoadOptions): Promise<T | null>;
    signalGameplayStart(): void;
    signalGameplayStop(): void;
    submitScore(score: number): Promise<void>;
    /** Топ и (0.6.0) строка игрока рядом: место и «это вы», если SDK их отдаёт. */
    getTopScores(limit: number): Promise<LeaderboardEntry[]>;
    /**
     * Окно оценки (0.6.0). canReview: NO_AUTH / UNKNOWN — «сейчас нельзя» (спросить позже);
     * GAME_RATED / REVIEW_ALREADY_REQUESTED — «уже» (больше не спрашивать).
     */
    requestReview(): Promise<ReviewResult>;
    /**
     * Можно ли показать окно ярлыка (0.8.0): `shortcut.canShowPrompt().canShow`. Зависит от устройства и
     * внутренних правил Яндекса; нет модуля, ошибка, таймаут 3 с → `false`.
     * Документация: https://yandex.com/dev/games/doc/en/sdk/sdk-shortcut
     */
    canPromptBookmark(): Promise<boolean>;
    /** Окно ярлыка (0.8.0): `shortcut.showPrompt()`, согласие — `outcome === 'accepted'`; всё остальное — `false`. */
    promptBookmark(): Promise<boolean>;
    /** Потребить расходуемый товар (0.6.0): первую непотреблённую покупку этого SKU. */
    consumePurchase(sku: string): Promise<boolean>;
    /**
     * Покупка НЕ потребляется (consumePurchase): товары считаются постоянными —
     * непотреблённая покупка остаётся в getPurchases() и восстанавливает владение
     * на другом устройстве и после сбоя между оплатой и выдачей. Расходуемые
     * товары — отдельным методом, когда понадобятся.
     */
    purchase(sku: string): Promise<boolean>;
    restorePurchases(): Promise<string[]>;
    /** Требование Яндекса: цена — из каталога, в валюте площадки и с её иконкой. */
    getProductPrices(): Promise<Record<string, ProductPrice> | null>;
    /** Каталог — один раз за сессию; при ошибке — пустой, следующий вызов попробует снова. */
    private getCatalog;
}
export {};
