/** SDK троттлит gameplayStart/Stop чаще ~1 раза в секунду и пишет ошибку в консоль (реестр C1). */
const GAMEPLAY_SIGNAL_GAP_MS = 1050;
/** Коды adError, после которых реклама недоступна до конца сессии — rewarded-кнопки прячем (реестр C3). */
const ADS_UNAVAILABLE_CODES = new Set(['adblock', 'adsDisabledBasicLaunch']);
const ADBLOCK_CHECK_MS = 1500;
const REWARDED_TIMEOUT_MS = 45_000;
const MIDGAME_TIMEOUT_MS = 20_000;
/**
 * CrazyGames SDK v3. Сверено с docs.crazygames.com/requirements и реестром
 * - звук глушится на `adStarted` (не на запросе), награда — только на `adFinished`;
 * - adblock / Basic Launch → `isRewardedAvailable() === false`;
 * - `game.settings.muteAudio` → принудительная тишина;
 * - gameplayStart/Stop схлопываются (не чаще ~1 раза в секунду).
 * Лидерборда и покупок (Xsolla — по приглашению) нет.
 */
export class CrazyGamesPlatform {
    name = 'crazygames';
    supportsPurchases = false;
    supportsLeaderboard = false;
    config;
    sdk = null;
    adsUnavailable = false;
    muteListeners = [];
    wantGameplay = false;
    sentGameplay = null;
    lastGameplayCallAt = -Infinity;
    gameplayTimer;
    constructor(config) {
        this.config = config;
    }
    async init() {
        if (!window.CrazyGames?.SDK)
            throw new Error('CrazyGames SDK missing');
        this.sdk = window.CrazyGames.SDK;
        await this.sdk.init();
        // Загрузка ассетов идёт после init(); конец — signalLoadingFinished().
        this.safe(() => this.sdk.game.loadingStart());
        this.safe(() => this.sdk.game.addSettingsChangeListener?.((settings) => this.emitMute(settings)));
        await this.detectAdblock();
    }
    /** С adblock rewarded-кнопки прячем сразу, а не после первого «пустого» нажатия. */
    async detectAdblock() {
        let timer;
        try {
            const blocked = await Promise.race([
                this.sdk.ad.hasAdblock(),
                new Promise((resolve) => {
                    timer = setTimeout(() => resolve(false), ADBLOCK_CHECK_MS);
                }),
            ]);
            if (blocked)
                this.adsUnavailable = true;
        }
        catch {
            // не узнали — узнаем по adError
        }
        finally {
            if (timer !== undefined)
                clearTimeout(timer);
        }
    }
    isRewardedAvailable() {
        return this.sdk !== null && !this.adsUnavailable;
    }
    onForcedMuteChange(listener) {
        this.muteListeners.push(listener);
        listener(this.sdk?.game.settings?.muteAudio === true);
    }
    emitMute(settings) {
        const muted = settings?.muteAudio === true;
        this.muteListeners.forEach((l) => l(muted));
    }
    celebrate() {
        this.safe(() => this.sdk?.game.happytime?.());
    }
    signalLoadingFinished() {
        this.safe(() => this.sdk?.game.loadingStop());
    }
    getLocale() {
        return this.sdk?.user.systemInfo?.locale ?? 'en';
    }
    /**
     * Защитный таймаут: вне настоящего хостинга CG SDK шлёт adStarted, но
     * adFinished/adError может не прийти вообще. На площадке один из колбэков
     * приходит всегда — таймаут только страхует UI от вечного ожидания.
     */
    requestAd(type, timeoutMs, hooks) {
        const sdk = this.sdk;
        if (!sdk)
            return Promise.resolve(false);
        return new Promise((resolve) => {
            let settled = false;
            const finish = (ok) => {
                if (settled)
                    return;
                settled = true;
                clearTimeout(timer);
                resolve(ok);
            };
            const timer = setTimeout(() => {
                console.warn(`[CrazyGamesPlatform] ${type} ad did not resolve within ${timeoutMs}ms — timing out`);
                finish(false);
            }, timeoutMs);
            try {
                sdk.ad.requestAd(type, {
                    adStarted: () => hooks?.onStart?.(),
                    adFinished: () => finish(true),
                    adError: (error) => {
                        if (error?.code && ADS_UNAVAILABLE_CODES.has(error.code))
                            this.adsUnavailable = true;
                        finish(false);
                    },
                });
            }
            catch (e) {
                console.warn('[CrazyGamesPlatform] requestAd failed', e);
                finish(false);
            }
        });
    }
    async showRewarded(hooks) {
        if (this.adsUnavailable)
            return false;
        return this.requestAd('rewarded', REWARDED_TIMEOUT_MS, hooks);
    }
    async showInterstitial(hooks) {
        if (this.adsUnavailable)
            return;
        await this.requestAd('midgame', MIDGAME_TIMEOUT_MS, hooks);
    }
    async saveData(data) {
        this.safe(() => this.sdk?.data.setItem(this.config.saveKey, JSON.stringify(data)));
    }
    async loadData(options) {
        try {
            if (!this.sdk && options?.reportErrors)
                throw new Error('CrazyGames SDK unavailable');
            const raw = this.sdk?.data.getItem(this.config.saveKey);
            return raw ? JSON.parse(raw) : null;
        }
        catch (e) {
            if (options?.reportErrors)
                throw e;
            console.warn('[CrazyGamesPlatform] load failed', e);
            return null;
        }
    }
    signalGameplayStart() {
        this.setGameplay(true);
    }
    signalGameplayStop() {
        this.setGameplay(false);
    }
    /** Быстрые «пауза → продолжить» схлопываем: в SDK уходит итоговое состояние не чаще раза в ~1 с. */
    setGameplay(run) {
        this.wantGameplay = run;
        this.flushGameplay();
    }
    flushGameplay() {
        if (this.wantGameplay === this.sentGameplay)
            return;
        const wait = this.lastGameplayCallAt + GAMEPLAY_SIGNAL_GAP_MS - performance.now();
        if (wait > 0) {
            if (this.gameplayTimer === undefined) {
                this.gameplayTimer = setTimeout(() => {
                    this.gameplayTimer = undefined;
                    this.flushGameplay();
                }, wait);
            }
            return;
        }
        this.sentGameplay = this.wantGameplay;
        this.lastGameplayCallAt = performance.now();
        this.safe(() => (this.wantGameplay ? this.sdk?.game.gameplayStart() : this.sdk?.game.gameplayStop()));
    }
    safe(fn) {
        try {
            fn();
        }
        catch (e) {
            console.warn('[CrazyGamesPlatform] SDK call failed', e);
        }
    }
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
