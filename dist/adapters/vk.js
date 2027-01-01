import { parseJson, safeStorage, withTimeout } from '../util.js';
/** Значение ключа VKWebAppStorage — до 4096 байт; запас. */
export const SAVE_CHUNK = 3000;
/** Облако — не чаще раза в N мс; скрытие игры сохраняет сразу. */
export const CLOUD_MIN_GAP_MS = 5_000;
/** Проверка доступности — быстрая; окно избранного — действие игрока, ему нужно время. */
const BOOKMARK_CAN_TIMEOUT_MS = 3_000;
const BOOKMARK_PROMPT_TIMEOUT_MS = 60_000;
/** JSON только из ASCII: символ = байт при подсчёте лимита ключа. */
export function toAsciiJson(value) {
    return JSON.stringify(value).replace(/[\u0080-￿]/g, (ch) => `\\u${ch.charCodeAt(0).toString(16).padStart(4, '0')}`);
}
export function splitChunks(text, size = SAVE_CHUNK) {
    const out = [];
    for (let i = 0; i < text.length; i += size)
        out.push(text.slice(i, i + size));
    return out.length ? out : [''];
}
/** Указатель «слот:число частей», например «b:3». */
export function parsePointer(raw) {
    const m = /^([ab]):(\d+)$/.exec(raw ?? '');
    return m ? { slot: m[1], count: Number(m[2]) } : null;
}
/** Параметры запуска VK (в URL игры). */
function launchParams() {
    return new URLSearchParams(typeof location !== 'undefined' ? location.search : '');
}
/** Игра VK открыта в Одноклассниках (`vk_client=ok`). */
export function isOkClient() {
    return launchParams().get('vk_client') === 'ok';
}
/** VK/OK Bridge adapter for storage, ads and supported social prompts. Payments are unavailable in this client-only preview. */
export class VkPlatform {
    name = 'vk';
    supportsPurchases = false;
    supportsLeaderboard = false;
    social;
    config;
    bridge;
    embedded;
    cloudSlot = 'a';
    lastCloudSaveAt = -Infinity;
    pending = null;
    cloudTimer;
    cloudWrite = Promise.resolve();
    pauseListeners = [];
    constructor(config, bridge, embedded) {
        this.config = config;
        this.bridge = bridge;
        this.embedded = embedded ?? (bridge.isWebView() || bridge.isIframe());
        this.social = { invite: () => this.invite() };
    }
    async init() {
        if (!this.embedded) {
            console.info('[VkPlatform] not inside VK — local storage only');
            return;
        }
        await this.bridge.send('VKWebAppInit');
        this.bridge.subscribe((e) => {
            const type = e?.detail?.type;
            if (type === 'VKWebAppViewHide') {
                this.emitPause(true);
                void this.flushCloud();
            }
            else if (type === 'VKWebAppViewRestore') {
                this.emitPause(false);
            }
        });
    }
    onPauseChange(listener) {
        this.pauseListeners.push(listener);
    }
    emitPause(hidden) {
        this.pauseListeners.forEach((l) => l(hidden));
    }
    getLocale() {
        const lang = launchParams().get('vk_language');
        if (lang)
            return ['ru', 'uk', 'ua', 'be', 'kz'].includes(lang) ? 'ru' : lang;
        return typeof navigator !== 'undefined' && navigator.language ? navigator.language : 'ru';
    }
    isRewardedAvailable() {
        return this.embedded;
    }
    onForcedMuteChange(listener) {
        listener(false);
    }
    celebrate() { }
    signalLoadingFinished() { }
    signalGameplayStart() { }
    signalGameplayStop() { }
    // ── Сохранения ────────────────────────────────────────────────────────────
    get ptrKey() {
        return `${this.config.saveKey}_ptr`;
    }
    chunkKey(slot, i) {
        return `${this.config.saveKey}_${slot}${i}`;
    }
    /** Облако — не чаще раза в CLOUD_MIN_GAP_MS; `flush: true` (0.6.1) — сразу (сворачивание, важное событие). */
    async saveData(data, options) {
        const env = { savedAt: Date.now(), data };
        safeStorage.set(this.config.saveKey, JSON.stringify(env));
        if (!this.embedded)
            return;
        this.pending = env;
        const wait = this.lastCloudSaveAt + CLOUD_MIN_GAP_MS - Date.now();
        if (options?.flush || wait <= 0) {
            clearTimeout(this.cloudTimer);
            this.cloudTimer = undefined;
            await this.flushCloud();
        }
        else if (this.cloudTimer === undefined) {
            this.cloudTimer = setTimeout(() => {
                this.cloudTimer = undefined;
                void this.flushCloud();
            }, wait);
        }
    }
    /** Записи по очереди: две параллельные писали бы в один слот. */
    flushCloud() {
        this.cloudWrite = this.cloudWrite.then(async () => {
            const env = this.pending;
            if (!env || !this.embedded)
                return;
            this.pending = null;
            const slot = this.cloudSlot === 'a' ? 'b' : 'a';
            const chunks = splitChunks(toAsciiJson(env));
            try {
                for (let i = 0; i < chunks.length; i++) {
                    await this.bridge.send('VKWebAppStorageSet', { key: this.chunkKey(slot, i), value: chunks[i] });
                }
                await this.bridge.send('VKWebAppStorageSet', { key: this.ptrKey, value: `${slot}:${chunks.length}` });
                this.cloudSlot = slot;
                this.lastCloudSaveAt = Date.now();
            }
            catch (e) {
                console.warn('[VkPlatform] cloud save failed', e);
            }
        });
        return this.cloudWrite;
    }
    async loadData(options) {
        const local = parseJson(safeStorage.get(this.config.saveKey));
        const cloud = this.embedded ? await this.loadCloud(options) : null;
        const pick = !cloud ? local : !local ? cloud : cloud.savedAt >= local.savedAt ? cloud : local;
        return pick && 'data' in pick ? pick.data : null;
    }
    async loadCloud(options) {
        try {
            const ptrRes = (await this.bridge.send('VKWebAppStorageGet', { keys: [this.ptrKey] }));
            const raw = ptrRes.keys.find((k) => k.key === this.ptrKey)?.value;
            if (raw === '')
                return null;
            const ptr = parsePointer(raw);
            if (!ptr || ptr.count < 1 || !Number.isSafeInteger(ptr.count))
                throw new Error('Invalid VK save pointer');
            this.cloudSlot = ptr.slot;
            const keys = Array.from({ length: ptr.count }, (_, i) => this.chunkKey(ptr.slot, i));
            const res = (await this.bridge.send('VKWebAppStorageGet', { keys }));
            const byKey = new Map(res.keys.map((k) => [k.key, k.value]));
            const env = parseJson(keys.map((k) => byKey.get(k) ?? '').join(''));
            if (!env || !Number.isFinite(env.savedAt) || !('data' in env))
                throw new Error('Invalid VK cloud save');
            return env;
        }
        catch (e) {
            if (options?.reportErrors)
                throw e;
            console.warn('[VkPlatform] cloud load failed', e);
            return null;
        }
    }
    // ── Реклама ───────────────────────────────────────────────────────────────
    async showNativeAd(format, hooks) {
        if (!this.embedded)
            return false;
        try {
            const check = (await this.bridge.send('VKWebAppCheckNativeAds', { ad_format: format }));
            if (!check?.result)
                return false;
        }
        catch {
            return false;
        }
        hooks?.onStart?.();
        try {
            const res = (await this.bridge.send('VKWebAppShowNativeAds', { ad_format: format }));
            return res?.result === true;
        }
        catch (e) {
            console.warn('[VkPlatform] ad failed', format, e);
            return false;
        }
    }
    showRewarded(hooks) {
        return this.showNativeAd('reward', hooks);
    }
    async showInterstitial(hooks) {
        await this.showNativeAd('interstitial', hooks);
    }
    // ── Соцсеть ───────────────────────────────────────────────────────────────
    /**
     * «Добавить в избранное» (0.8.0): `VKWebAppAddToFavorites`. Только ВКонтакте — в Одноклассниках метода нет.
     * Доступность — `bridge.supportsAsync` (на части клиентов метод не поддержан); нет `supportsAsync` → `false`.
     * Документация: https://dev.vk.com/ru/bridge/VKWebAppAddToFavorites
     */
    async canPromptBookmark() {
        if (!this.embedded || isOkClient() || !this.bridge.supportsAsync)
            return false;
        try {
            return (await withTimeout(this.bridge.supportsAsync('VKWebAppAddToFavorites'), BOOKMARK_CAN_TIMEOUT_MS, false, 'VK supportsAsync AddToFavorites')) === true;
        }
        catch {
            return false;
        }
    }
    /** Окно избранного (0.8.0): `{ result: true }` — добавлено; отказ игрока (бросает ошибку моста) → `false`. */
    async promptBookmark() {
        if (!this.embedded || isOkClient())
            return false;
        try {
            const res = (await withTimeout(this.bridge.send('VKWebAppAddToFavorites'), BOOKMARK_PROMPT_TIMEOUT_MS, null, 'VK AddToFavorites'));
            return res?.result === true;
        }
        catch {
            return false;
        }
    }
    async invite() {
        if (!this.embedded)
            return false;
        try {
            // В OK без message окно не откроется; во ВКонтакте параметр не нужен.
            const params = isOkClient() ? { message: this.config.vk?.inviteText ?? 'Play with me!' } : undefined;
            const res = (await this.bridge.send('VKWebAppShowInviteBox', params));
            return res?.success === true;
        }
        catch {
            return false;
        }
    }
    // Client-only preview: payments unavailable; signed launch fields never leave this adapter.
    async purchase(_sku) { return false; }
    async restorePurchases() { return []; }
    async getProductPrices() { return null; }
    async submitScore(_score) { }
    async getTopScores(_limit) {
        return [];
    }
}
