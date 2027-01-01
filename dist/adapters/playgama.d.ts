import type { AdHooks, LeaderboardEntry, LoadOptions, PlatformAdapter, PlatformConfig, ProductPrice, SafeAreaInsets } from '../types.ts';
/** Нужная часть Playgama Bridge v2 (глобал `bridge` из playgama-bridge.js; в тестах — подделка). */
export interface PlaygamaBridgeLike {
    device?: {
        readonly safeArea?: SafeAreaInsets | null;
    };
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
        getEntries(id: string): Promise<{
            name?: string;
            score?: number;
            rank?: number;
        }[]>;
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
        getPurchases(): Promise<{
            id?: string;
        }[]>;
        getCatalog(): Promise<{
            id?: string;
            price?: string;
            priceValue?: string | number;
            priceCurrencyCode?: string;
        }[]>;
    };
}
declare global {
    interface Window {
        bridge?: PlaygamaBridgeLike;
    }
}
/**
 * Playgama Bridge v2: свой каталог Playgama и раздача на MSN / Microsoft Store,
 * GameDistribution, YouTube Playables и др. Обязательные шаги Playgama:
 * initialize → язык из platform.language → сохранения только через storage →
 * события звука и паузы → `game_ready` на первом интерактивном кадре → межстраничная
 * реклама на естественных паузах; награда — только в состоянии `rewarded`.
 */
export declare class PlaygamaPlatform implements PlatformAdapter {
    readonly name: 'playgama';
    private readonly config;
    private readonly bridge;
    private levelStarted;
    private gameplayOn;
    private readonly initTimeoutMs;
    constructor(config: PlatformConfig, bridge: PlaygamaBridgeLike, opts?: {
        initTimeoutMs?: number;
    });
    /** Зависший initialize — ошибка: createPlatform откатится на Web, игра стартует. */
    init(): Promise<void>;
    /** Покупки — где Bridge их поддерживает (Playgama, MSN, Microsoft Store…); известно после initialize. */
    get supportsPurchases(): boolean;
    /** Таблица в игре — только `in_game` (на Playgama — SaaS); при `native*` очки уходят, но таблицу рисует площадка. */
    get supportsLeaderboard(): boolean;
    getLocale(): string;
    getSafeArea(): SafeAreaInsets | null;
    isRewardedAvailable(): boolean;
    /** Площадка глушит звук (вкладка скрыта, реклама, кнопка звука на площадке). Слушатель — сразу и при изменении. */
    onForcedMuteChange(listener: (muted: boolean) => void): void;
    onPauseChange(listener: (hidden: boolean) => void): void;
    celebrate(): void;
    signalLoadingFinished(): void;
    /** Рекомендованные события жизненного цикла: первый старт — level_started, дальше — паузы/продолжения. */
    signalGameplayStart(): void;
    signalGameplayStop(): void;
    /** Победа/поражение закрывают уровень: следующий старт геймплея — снова level_started, без level_paused. */
    signalLevelResult(won: boolean): void;
    private message;
    /** Какой способ закрепления есть у площадки: избранное предпочтительнее главного экрана (0.8.0). */
    private bookmarkMethod;
    /** Есть ли способ закрепить игру (0.8.0): `social.isAddToFavoritesSupported`, иначе `isAddToHomeScreenSupported`. */
    canPromptBookmark(): Promise<boolean>;
    /**
     * Закрепить игру (0.8.0): `social.addToFavorites()`, иначе `addToHomeScreen()`. Промис без ошибки — `true`,
     * отказ/ошибка/таймаут — `false`. Документация: https://wiki.playgama.com/playgama/bridge-sdk/api/social
     */
    promptBookmark(): Promise<boolean>;
    showRewarded(hooks?: AdHooks): Promise<boolean>;
    showInterstitial(hooks?: AdHooks): Promise<void>;
    /** Требование Playgama: сохранения только через storage (облако площадки, где оно есть). */
    saveData(data: unknown): Promise<void>;
    loadData<T>(options?: LoadOptions): Promise<T | null>;
    submitScore(score: number): Promise<void>;
    getTopScores(limit: number): Promise<LeaderboardEntry[]>;
    /** true — только когда Bridge вернул покупку этого товара; отмена, ошибка, таймаут — false (fail-closed). */
    purchase(sku: string): Promise<boolean>;
    restorePurchases(): Promise<string[]>;
    /** Цены из каталога площадки (валюта площадки); без покупок — null (кнопок покупок нет). */
    getProductPrices(): Promise<Record<string, ProductPrice> | null>;
}
