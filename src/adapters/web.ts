import type { AdHooks, LeaderboardEntry, PlatformAdapter, PlatformConfig } from '../types.ts';
import { LocalPlatform } from './local.ts';

/**
 * Открытый веб без площадки (itch.io, Newgrounds, свой сайт): без рекламы, покупок и лидерборда —
 * их кнопок в игре нет (а не «пустая таблица» / «покупка всегда ошибка»). Сохранения — в браузере
 * (тот же безопасный localStorage, что у LocalPlatform). В отличие от LocalPlatform (разработка),
 * ничего не имитирует: награда за рекламу недоступна, межстраничной нет.
 */
export class WebPlatform implements PlatformAdapter {
  readonly name = 'web' as const;
  readonly supportsPurchases = false;
  readonly supportsLeaderboard = false;
  private readonly local: LocalPlatform;

  constructor(config: PlatformConfig) {
    this.local = new LocalPlatform(config);
  }

  async init(): Promise<void> {}

  getLocale(): string {
    return this.local.getLocale();
  }

  isRewardedAvailable(): boolean {
    return false;
  }

  async showRewarded(_hooks?: AdHooks): Promise<boolean> {
    return false;
  }

  async showInterstitial(_hooks?: AdHooks): Promise<void> {}

  onForcedMuteChange(listener: (muted: boolean) => void): void {
    listener(false);
  }

  celebrate(): void {}

  saveData(data: unknown): Promise<void> {
    return this.local.saveData(data);
  }

  loadData<T>(): Promise<T | null> {
    return this.local.loadData<T>();
  }

  signalLoadingFinished(): void {}
  signalGameplayStart(): void {}
  signalGameplayStop(): void {}

  async submitScore(_score: number): Promise<void> {}

  async getTopScores(_limit: number): Promise<LeaderboardEntry[]> {
    return [];
  }

  async purchase(_sku: string): Promise<boolean> {
    return false;
  }

  async restorePurchases(): Promise<string[]> {
    return [];
  }

  async getProductPrices(): Promise<null> {
    return null;
  }
}
