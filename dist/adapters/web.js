import { LocalPlatform } from './local.js';
/**
 * Открытый веб без площадки (itch.io, Newgrounds, свой сайт): без рекламы, покупок и лидерборда —
 * их кнопок в игре нет (а не «пустая таблица» / «покупка всегда ошибка»). Сохранения — в браузере
 * (тот же безопасный localStorage, что у LocalPlatform). В отличие от LocalPlatform (разработка),
 * ничего не имитирует: награда за рекламу недоступна, межстраничной нет.
 */
export class WebPlatform {
    name = 'web';
    supportsPurchases = false;
    supportsLeaderboard = false;
    local;
    constructor(config) {
        this.local = new LocalPlatform(config);
    }
    async init() { }
    getLocale() {
        return this.local.getLocale();
    }
    isRewardedAvailable() {
        return false;
    }
    async showRewarded(_hooks) {
        return false;
    }
    async showInterstitial(_hooks) { }
    onForcedMuteChange(listener) {
        listener(false);
    }
    celebrate() { }
    saveData(data) {
        return this.local.saveData(data);
    }
    loadData() {
        return this.local.loadData();
    }
    signalLoadingFinished() { }
    signalGameplayStart() { }
    signalGameplayStop() { }
    async submitScore(_score) { }
    async getTopScores(_limit) {
        return [];
    }
    async purchase(_sku) {
        return false;
    }
    async restorePurchases() {
        return [];
    }
    async getProductPrices() {
        return null;
    }
}
