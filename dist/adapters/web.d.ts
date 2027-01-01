import type { AdHooks, LeaderboardEntry, PlatformAdapter, PlatformConfig } from '../types.ts';
/**
 * Открытый веб без площадки (itch.io, Newgrounds, свой сайт): без рекламы, покупок и лидерборда —
 * их кнопок в игре нет (а не «пустая таблица» / «покупка всегда ошибка»). Сохранения — в браузере
 * (тот же безопасный localStorage, что у LocalPlatform). В отличие от LocalPlatform (разработка),
 * ничего не имитирует: награда за рекламу недоступна, межстраничной нет.
 */
export declare class WebPlatform implements PlatformAdapter {
    readonly name: 'web';
    readonly supportsPurchases = false;
    readonly supportsLeaderboard = false;
    private readonly local;
    constructor(config: PlatformConfig);
    init(): Promise<void>;
    getLocale(): string;
    isRewardedAvailable(): boolean;
    showRewarded(_hooks?: AdHooks): Promise<boolean>;
    showInterstitial(_hooks?: AdHooks): Promise<void>;
    onForcedMuteChange(listener: (muted: boolean) => void): void;
    celebrate(): void;
    saveData(data: unknown): Promise<void>;
    loadData<T>(): Promise<T | null>;
    signalLoadingFinished(): void;
    signalGameplayStart(): void;
    signalGameplayStop(): void;
    submitScore(_score: number): Promise<void>;
    getTopScores(_limit: number): Promise<LeaderboardEntry[]>;
    purchase(_sku: string): Promise<boolean>;
    restorePurchases(): Promise<string[]>;
    getProductPrices(): Promise<null>;
}
