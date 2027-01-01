import type { AdHooks, LeaderboardEntry, LoadOptions, PlatformAdapter, PlatformConfig } from '../types.ts';
type CgAdError = {
    code?: string;
    message?: string;
};
type CgAdCallbacks = {
    adStarted?: () => void;
    adError?: (error: CgAdError) => void;
    adFinished?: () => void;
};
type CgGameSettings = {
    muteAudio?: boolean;
    disableChat?: boolean;
};
export type CgSdk = {
    init: () => Promise<void>;
    ad: {
        requestAd: (type: 'rewarded' | 'midgame', callbacks: CgAdCallbacks) => void;
        hasAdblock: () => Promise<boolean>;
    };
    data: {
        getItem: (key: string) => string | null;
        setItem: (key: string, value: string) => void;
        removeItem: (key: string) => void;
    };
    game: {
        settings?: CgGameSettings;
        addSettingsChangeListener?: (listener: (settings: CgGameSettings) => void) => void;
        gameplayStart: () => void;
        gameplayStop: () => void;
        loadingStart: () => void;
        loadingStop: () => void;
        happytime?: () => void;
    };
    user: {
        systemInfo?: {
            locale?: string;
        };
    };
};
declare global {
    interface Window {
        CrazyGames?: {
            SDK: CgSdk;
        };
    }
}
/**
 * CrazyGames SDK v3. Сверено с docs.crazygames.com/requirements и реестром
 * - звук глушится на `adStarted` (не на запросе), награда — только на `adFinished`;
 * - adblock / Basic Launch → `isRewardedAvailable() === false`;
 * - `game.settings.muteAudio` → принудительная тишина;
 * - gameplayStart/Stop схлопываются (не чаще ~1 раза в секунду).
 * Лидерборда и покупок (Xsolla — по приглашению) нет.
 */
export declare class CrazyGamesPlatform implements PlatformAdapter {
    readonly name: 'crazygames';
    readonly supportsPurchases = false;
    readonly supportsLeaderboard = false;
    private readonly config;
    private sdk;
    private adsUnavailable;
    private muteListeners;
    private wantGameplay;
    private sentGameplay;
    private lastGameplayCallAt;
    private gameplayTimer;
    constructor(config: PlatformConfig);
    init(): Promise<void>;
    /** С adblock rewarded-кнопки прячем сразу, а не после первого «пустого» нажатия. */
    private detectAdblock;
    isRewardedAvailable(): boolean;
    onForcedMuteChange(listener: (muted: boolean) => void): void;
    private emitMute;
    celebrate(): void;
    signalLoadingFinished(): void;
    getLocale(): string;
    /**
     * Защитный таймаут: вне настоящего хостинга CG SDK шлёт adStarted, но
     * adFinished/adError может не прийти вообще. На площадке один из колбэков
     * приходит всегда — таймаут только страхует UI от вечного ожидания.
     */
    private requestAd;
    showRewarded(hooks?: AdHooks): Promise<boolean>;
    showInterstitial(hooks?: AdHooks): Promise<void>;
    saveData(data: unknown): Promise<void>;
    loadData<T>(options?: LoadOptions): Promise<T | null>;
    signalGameplayStart(): void;
    signalGameplayStop(): void;
    /** Быстрые «пауза → продолжить» схлопываем: в SDK уходит итоговое состояние не чаще раза в ~1 с. */
    private setGameplay;
    private flushGameplay;
    private safe;
    submitScore(_score: number): Promise<void>;
    getTopScores(_limit: number): Promise<LeaderboardEntry[]>;
    purchase(_sku: string): Promise<boolean>;
    restorePurchases(): Promise<string[]>;
    getProductPrices(): Promise<null>;
}
export {};
