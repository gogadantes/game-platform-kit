import type { AdHooks, LeaderboardEntry, PlatformAdapter, PlatformConfig } from '../types.ts';
/** Local storage and leaderboard; monetization simulation is explicit developer opt-in only. */
export declare class LocalPlatform implements PlatformAdapter {
    readonly name: 'local';
    get supportsPurchases(): boolean;
    readonly supportsLeaderboard = true;
    private readonly config;
    private readonly simulateMonetization;
    constructor(config: PlatformConfig, options?: {
        simulateMonetization?: boolean;
    });
    init(): Promise<void>;
    getLocale(): string;
    isRewardedAvailable(): boolean;
    onForcedMuteChange(listener: (muted: boolean) => void): void;
    celebrate(): void;
    showRewarded(hooks?: AdHooks): Promise<boolean>;
    showInterstitial(hooks?: AdHooks): Promise<void>;
    saveData(data: unknown): Promise<void>;
    loadData<T>(): Promise<T | null>;
    signalLoadingFinished(): void;
    signalGameplayStart(): void;
    signalGameplayStop(): void;
    submitScore(score: number): Promise<void>;
    getTopScores(limit: number): Promise<LeaderboardEntry[]>;
    private readLeaderboard;
    purchase(sku: string): Promise<boolean>;
    restorePurchases(): Promise<string[]>;
    private readOwned;
    getProductPrices(): Promise<null>;
}
