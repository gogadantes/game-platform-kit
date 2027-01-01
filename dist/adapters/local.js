import { browserLocale, parseJson, safeStorage } from '../util.js';
/** Local storage and leaderboard; monetization simulation is explicit developer opt-in only. */
export class LocalPlatform {
    name = 'local';
    get supportsPurchases() { return this.simulateMonetization; }
    supportsLeaderboard = true;
    config;
    simulateMonetization;
    constructor(config, options = {}) {
        this.config = config;
        this.simulateMonetization = options.simulateMonetization === true;
    }
    async init() { }
    getLocale() {
        return browserLocale('ru');
    }
    isRewardedAvailable() {
        return this.simulateMonetization;
    }
    onForcedMuteChange(listener) {
        listener(false);
    }
    celebrate() { }
    async showRewarded(hooks) {
        if (!this.simulateMonetization)
            return false;
        hooks?.onStart?.();
        return true;
    }
    async showInterstitial(hooks) {
        if (this.simulateMonetization)
            hooks?.onStart?.();
    }
    async saveData(data) {
        safeStorage.set(this.config.localSaveKey, JSON.stringify(data));
    }
    async loadData() {
        return parseJson(safeStorage.get(this.config.localSaveKey));
    }
    signalLoadingFinished() { }
    signalGameplayStart() { }
    signalGameplayStop() { }
    async submitScore(score) {
        const entries = this.readLeaderboard();
        entries.push({ name: this.config.localPlayerName ?? 'You', score });
        entries.sort((a, b) => b.score - a.score);
        safeStorage.set(this.config.localLeaderboardKey, JSON.stringify(entries.slice(0, 10)));
    }
    async getTopScores(limit) {
        return this.readLeaderboard().slice(0, limit);
    }
    readLeaderboard() {
        const list = parseJson(safeStorage.get(this.config.localLeaderboardKey));
        return Array.isArray(list) ? list : [];
    }
    async purchase(sku) {
        if (!this.simulateMonetization)
            return false;
        const owned = this.readOwned();
        if (!owned.includes(sku))
            owned.push(sku);
        safeStorage.set(this.config.localPurchasesKey, JSON.stringify(owned));
        return true;
    }
    async restorePurchases() {
        return this.simulateMonetization ? this.readOwned() : [];
    }
    readOwned() {
        const list = parseJson(safeStorage.get(this.config.localPurchasesKey));
        return Array.isArray(list) ? list : [];
    }
    async getProductPrices() {
        return null;
    }
}
