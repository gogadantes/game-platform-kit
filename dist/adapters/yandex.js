import { withTimeout } from '../util.js';
/** Проверка и окно ярлыка — действие игрока/системы, но зависшему SDK не даём держать кнопку. */
const BOOKMARK_CAN_TIMEOUT_MS = 3_000;
const BOOKMARK_PROMPT_TIMEOUT_MS = 60_000;
/** Таймаут YaGames.init — дольше ждать нельзя, игрок видит пустой экран (G22). */
const INIT_TIMEOUT_MS = 20_000;
/**
 * Яндекс Игры (SDK v2). При недоступности любого модуля — тихий фоллбэк
 * (fail-closed для покупок, no-op для рекламы/сигналов), а не падение игры.
 */
export class YandexPlatform {
    name = 'yandex';
    get supportsPurchases() { return typeof this.payments?.purchase === 'function'; }
    supportsLeaderboard = true;
    config;
    ysdk = null;
    player = null;
    payments = null;
    catalogPromise = null;
    pauseListeners = [];
    paused = false;
    constructor(config) {
        this.config = config;
    }
    async init() {
        if (!window.YaGames)
            throw new Error('YaGames missing');
        this.ysdk = await Promise.race([
            window.YaGames.init(),
            new Promise((_, reject) => setTimeout(() => reject(new Error('YaGames timeout')), INIT_TIMEOUT_MS)),
        ]);
        // Яндекс сам показывает рекламу (в т.ч. межстраничную сразу после «Играть» на телефоне) и шлёт
        // Pause and resume on SDK events.
        try {
            this.ysdk.on?.('game_api_pause', () => this.emitPause(true));
            this.ysdk.on?.('game_api_resume', () => this.emitPause(false));
        }
        catch {
            // старый SDK без событий — паузу даёт только visibilitychange
        }
        try {
            if (this.ysdk.getPlayer)
                this.player = await this.ysdk.getPlayer({ scopes: false });
        }
        catch {
            this.player = null;
        }
        try {
            // Клиентская обработка (реестр Y9). Серверный режим возвращает ISign,
            // тогда как этот адаптер работает с IPurchase и списком IPurchase[].
            if (this.ysdk.getPayments)
                this.payments = await this.ysdk.getPayments();
        }
        catch (e) {
            console.warn('[YandexPlatform] getPayments unavailable', e);
            this.payments = null;
        }
        // SDK-скрипт грузится и вне настоящего iframe Яндекса — тогда init() резолвится,
        // но SDK деградирован. На площадке getPlayer есть всегда (даже анонимно): если нет
        // ни игрока, ни платежей — это не настоящая сессия, откат на WebPlatform.
        if (!this.player && !this.payments) {
            throw new Error('YandexPlatform: no player/payments — not a real Yandex Games session');
        }
    }
    onPauseChange(listener) {
        this.pauseListeners.push(listener);
        if (this.paused)
            listener(true);
    }
    emitPause(hidden) {
        this.paused = hidden;
        this.pauseListeners.forEach((l) => l(hidden));
    }
    /** Game Ready API (требование 1.19.2): когда игра реально готова, а не в init(). */
    signalLoadingFinished() {
        this.ysdk?.features?.LoadingAPI?.ready();
    }
    getLocale() {
        return this.ysdk?.environment?.i18n?.lang ?? 'ru';
    }
    isRewardedAvailable() {
        return typeof this.ysdk?.adv?.showRewardedVideo === 'function';
    }
    onForcedMuteChange(listener) {
        listener(false);
    }
    celebrate() { }
    async showRewarded(hooks) {
        const adv = this.ysdk?.adv;
        if (!adv?.showRewardedVideo)
            return false;
        return new Promise((resolve) => {
            let rewarded = false;
            adv.showRewardedVideo({
                callbacks: {
                    onOpen: () => hooks?.onStart?.(),
                    onRewarded: () => {
                        rewarded = true;
                    },
                    onClose: () => resolve(rewarded),
                    onError: () => resolve(false),
                },
            });
        });
    }
    async showInterstitial(hooks) {
        const adv = this.ysdk?.adv;
        if (!adv?.showFullscreenAdv)
            return;
        await new Promise((resolve) => {
            adv.showFullscreenAdv({ callbacks: { onOpen: () => hooks?.onStart?.(), onClose: () => resolve(), onError: () => resolve() } });
        });
    }
    async saveData(data, options) {
        if (!this.player)
            return;
        try {
            await this.player.setData({ [this.config.saveKey]: JSON.stringify(data) }, options?.flush ?? true);
        }
        catch {
            // облако недоступно — лучше проиграть сохранение, чем упасть
        }
    }
    async loadData(options) {
        try {
            if (!this.player)
                throw new Error('Yandex player unavailable');
            const data = await this.player.getData([this.config.saveKey]);
            const raw = data[this.config.saveKey];
            if (typeof raw === 'string')
                return JSON.parse(raw);
            if (options?.reportErrors && raw != null && typeof raw !== 'object')
                throw new Error('Invalid Yandex save');
            // Legacy object-format save data is read as-is.
            return raw && typeof raw === 'object' ? raw : null;
        }
        catch (error) {
            if (options?.reportErrors)
                throw error;
            return null;
        }
    }
    signalGameplayStart() {
        this.ysdk?.features?.GameplayAPI?.start();
    }
    signalGameplayStop() {
        this.ysdk?.features?.GameplayAPI?.stop();
    }
    async submitScore(score) {
        try {
            await this.ysdk?.leaderboards?.setScore?.(this.config.leaderboardName, Math.floor(score));
        }
        catch {
            // лидерборд не обязателен для прогресса
        }
    }
    /** Топ и (0.6.0) строка игрока рядом: место и «это вы», если SDK их отдаёт. */
    async getTopScores(limit) {
        try {
            const result = await this.ysdk?.leaderboards?.getLeaderboardEntries?.(this.config.leaderboardName, {
                quantityTop: limit,
                includeUser: true,
                quantityAround: 1,
            });
            if (!result)
                return [];
            let selfId;
            try {
                selfId = this.player?.getUniqueID?.();
            }
            catch {
                selfId = undefined;
            }
            return result.entries.map((e) => {
                const entry = { name: e.player?.publicName || '—', score: e.score };
                if (typeof e.rank === 'number')
                    entry.rank = e.rank;
                if (selfId && e.player?.uniqueID === selfId)
                    entry.isSelf = true;
                return entry;
            });
        }
        catch {
            return [];
        }
    }
    /**
     * Окно оценки (0.6.0). canReview: NO_AUTH / UNKNOWN — «сейчас нельзя» (спросить позже);
     * GAME_RATED / REVIEW_ALREADY_REQUESTED — «уже» (больше не спрашивать).
     */
    async requestReview() {
        const feedback = this.ysdk?.feedback;
        if (!feedback)
            return 'unavailable';
        try {
            const can = await feedback.canReview();
            if (!can.value) {
                return can.reason === 'GAME_RATED' || can.reason === 'REVIEW_ALREADY_REQUESTED' ? 'rated' : 'unavailable';
            }
            const res = await feedback.requestReview();
            return res.feedbackSent ? 'sent' : 'declined';
        }
        catch {
            return 'unavailable';
        }
    }
    /**
     * Можно ли показать окно ярлыка (0.8.0): `shortcut.canShowPrompt().canShow`. Зависит от устройства и
     * внутренних правил Яндекса; нет модуля, ошибка, таймаут 3 с → `false`.
     * Документация: https://yandex.com/dev/games/doc/en/sdk/sdk-shortcut
     */
    async canPromptBookmark() {
        const shortcut = this.ysdk?.shortcut;
        if (!shortcut?.canShowPrompt)
            return false;
        try {
            const res = await withTimeout(shortcut.canShowPrompt(), BOOKMARK_CAN_TIMEOUT_MS, null, 'Yandex shortcut.canShowPrompt');
            return res?.canShow === true;
        }
        catch {
            return false;
        }
    }
    /** Окно ярлыка (0.8.0): `shortcut.showPrompt()`, согласие — `outcome === 'accepted'`; всё остальное — `false`. */
    async promptBookmark() {
        const shortcut = this.ysdk?.shortcut;
        if (!shortcut?.showPrompt)
            return false;
        try {
            const res = await withTimeout(shortcut.showPrompt(), BOOKMARK_PROMPT_TIMEOUT_MS, null, 'Yandex shortcut.showPrompt');
            return res?.outcome === 'accepted';
        }
        catch {
            return false;
        }
    }
    /** Потребить расходуемый товар (0.6.0): первую непотреблённую покупку этого SKU. */
    async consumePurchase(sku) {
        const payments = this.payments;
        if (!payments?.getPurchases || !payments.consumePurchase)
            return false;
        try {
            const list = await payments.getPurchases();
            const hit = list.find((p) => p.productID === sku && p.purchaseToken);
            if (!hit?.purchaseToken)
                return false;
            await payments.consumePurchase(hit.purchaseToken);
            return true;
        }
        catch (e) {
            console.warn('[YandexPlatform] consumePurchase failed', sku, e);
            return false;
        }
    }
    /**
     * Покупка НЕ потребляется (consumePurchase): товары считаются постоянными —
     * непотреблённая покупка остаётся в getPurchases() и восстанавливает владение
     * на другом устройстве и после сбоя между оплатой и выдачей. Расходуемые
     * товары — отдельным методом, когда понадобятся.
     */
    async purchase(sku) {
        const payments = this.payments;
        const buy = payments?.purchase;
        if (!payments || !buy) {
            console.warn('[YandexPlatform] payments unavailable — fail closed', sku);
            return false;
        }
        try {
            if (payments.getCatalog) {
                const catalog = await this.getCatalog();
                if (!catalog.some((p) => p.id === sku)) {
                    console.warn('[YandexPlatform] SKU not in catalog — fail closed', sku);
                    return false;
                }
            }
            const purchase = await buy.call(payments, { id: sku });
            return purchase?.productID === sku;
        }
        catch (e) {
            console.warn('[YandexPlatform] purchase failed', sku, e);
            return false;
        }
    }
    async restorePurchases() {
        if (!this.payments?.getPurchases)
            return [];
        try {
            const list = await this.payments.getPurchases();
            return list.map((p) => p.productID).filter(Boolean);
        }
        catch {
            return [];
        }
    }
    /** Требование Яндекса: цена — из каталога, в валюте площадки и с её иконкой. */
    async getProductPrices() {
        if (!this.payments?.getCatalog)
            return {};
        const prices = {};
        for (const p of await this.getCatalog()) {
            const value = p.priceValue ?? '';
            let currencyIconUrl;
            try {
                currencyIconUrl = p.getPriceCurrencyImage?.('small');
            }
            catch {
                currencyIconUrl = undefined;
            }
            prices[p.id] = { label: p.price ?? `${value} ${p.priceCurrencyCode ?? ''}`.trim(), value, currencyIconUrl };
        }
        return prices;
    }
    /** Каталог — один раз за сессию; при ошибке — пустой, следующий вызов попробует снова. */
    getCatalog() {
        if (!this.catalogPromise) {
            this.catalogPromise = (this.payments?.getCatalog?.() ?? Promise.resolve([])).catch((e) => {
                console.warn('[YandexPlatform] getCatalog failed', e);
                this.catalogPromise = null;
                return [];
            });
        }
        return this.catalogPromise;
    }
}
