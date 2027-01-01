import type { AdHooks, LeaderboardEntry, PlatformAdapter, PlatformConfig } from '../types.ts';
import { browserLocale, parseJson, safeStorage } from '../util.ts';

/** Local storage and leaderboard; monetization simulation is explicit developer opt-in only. */
export class LocalPlatform implements PlatformAdapter {
  readonly name = 'local' as const;
  get supportsPurchases(): boolean { return this.simulateMonetization; }
  readonly supportsLeaderboard = true;
  private readonly config: PlatformConfig;
  private readonly simulateMonetization: boolean;

  constructor(config: PlatformConfig, options: { simulateMonetization?: boolean } = {}) {
    this.config = config;
    this.simulateMonetization = options.simulateMonetization === true;
  }

  async init(): Promise<void> {}

  getLocale(): string {
    return browserLocale('ru');
  }

  isRewardedAvailable(): boolean {
    return this.simulateMonetization;
  }

  onForcedMuteChange(listener: (muted: boolean) => void): void {
    listener(false);
  }

  celebrate(): void {}

  async showRewarded(hooks?: AdHooks): Promise<boolean> {
    if (!this.simulateMonetization) return false;
    hooks?.onStart?.();
    return true;
  }

  async showInterstitial(hooks?: AdHooks): Promise<void> {
    if (this.simulateMonetization) hooks?.onStart?.();
  }

  async saveData(data: unknown): Promise<void> {
    safeStorage.set(this.config.localSaveKey, JSON.stringify(data));
  }

  async loadData<T>(): Promise<T | null> {
    return parseJson<T>(safeStorage.get(this.config.localSaveKey));
  }

  signalLoadingFinished(): void {}
  signalGameplayStart(): void {}
  signalGameplayStop(): void {}

  async submitScore(score: number): Promise<void> {
    const entries = this.readLeaderboard();
    entries.push({ name: this.config.localPlayerName ?? 'You', score });
    entries.sort((a, b) => b.score - a.score);
    safeStorage.set(this.config.localLeaderboardKey, JSON.stringify(entries.slice(0, 10)));
  }

  async getTopScores(limit: number): Promise<LeaderboardEntry[]> {
    return this.readLeaderboard().slice(0, limit);
  }

  private readLeaderboard(): LeaderboardEntry[] {
    const list = parseJson<LeaderboardEntry[]>(safeStorage.get(this.config.localLeaderboardKey));
    return Array.isArray(list) ? list : [];
  }

  async purchase(sku: string): Promise<boolean> {
    if (!this.simulateMonetization) return false;
    const owned = this.readOwned();
    if (!owned.includes(sku)) owned.push(sku);
    safeStorage.set(this.config.localPurchasesKey, JSON.stringify(owned));
    return true;
  }

  async restorePurchases(): Promise<string[]> {
    return this.simulateMonetization ? this.readOwned() : [];
  }

  private readOwned(): string[] {
    const list = parseJson<string[]>(safeStorage.get(this.config.localPurchasesKey));
    return Array.isArray(list) ? list : [];
  }

  async getProductPrices(): Promise<null> {
    return null;
  }
}
