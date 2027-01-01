/** Общие мелочи адаптеров. Без DOM-зависимостей сверх `window`/`document`, которые есть в браузере. */
/** Ждёт появления глобала SDK коротким пуллингом (скрипт SDK грузится асинхронно). */
export function waitForGlobal(check, timeoutMs, stepMs = 50) {
    return new Promise((resolve) => {
        if (check()) {
            resolve(true);
            return;
        }
        const start = Date.now();
        const id = setInterval(() => {
            if (check()) {
                clearInterval(id);
                resolve(true);
            }
            else if (Date.now() - start > timeoutMs) {
                clearInterval(id);
                resolve(false);
            }
        }, stepMs);
    });
}
/** Подключает скрипт SDK; ошибка загрузки не блокирует игру (вне площадки скрипта нет → откат на local). */
export function loadScript(src) {
    return new Promise((resolve) => {
        const script = document.createElement('script');
        script.src = src;
        script.async = true;
        script.onload = () => resolve();
        script.onerror = () => resolve();
        document.head.appendChild(script);
    });
}
/**
 * Обещание с защитным таймаутом: SDK — сторонний код, в непредвиденном
 * окружении может не резолвиться никогда; UI не должен зависать навсегда.
 */
export function withTimeout(promise, timeoutMs, fallback, label) {
    return new Promise((resolve) => {
        let settled = false;
        const finish = (value) => {
            if (settled)
                return;
            settled = true;
            resolve(value);
        };
        const timer = setTimeout(() => {
            console.warn(`[platform-kit] ${label} did not resolve within ${timeoutMs}ms — timing out`);
            finish(fallback);
        }, timeoutMs);
        promise.then((value) => {
            clearTimeout(timer);
            finish(value);
        }, () => {
            clearTimeout(timer);
            finish(fallback);
        });
    });
}
/** localStorage, который не роняет игру в инкогнито / при квоте (требование Poki, реестр). */
export const safeStorage = {
    get(key) {
        try {
            return localStorage.getItem(key);
        }
        catch (e) {
            console.warn('[platform-kit] localStorage read failed', e);
            return null;
        }
    },
    set(key, value) {
        try {
            localStorage.setItem(key, value);
        }
        catch (e) {
            console.warn('[platform-kit] localStorage write failed', e);
        }
    },
};
/** JSON.parse без исключений: битые данные = нет данных. */
export function parseJson(raw) {
    if (!raw)
        return null;
    try {
        return JSON.parse(raw);
    }
    catch {
        return null;
    }
}
/** Локаль браузера (вне браузера — запасная). */
export function browserLocale(fallback) {
    return typeof navigator !== 'undefined' && navigator.language ? navigator.language : fallback;
}
