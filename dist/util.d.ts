/** Общие мелочи адаптеров. Без DOM-зависимостей сверх `window`/`document`, которые есть в браузере. */
/** Ждёт появления глобала SDK коротким пуллингом (скрипт SDK грузится асинхронно). */
export declare function waitForGlobal(check: () => boolean, timeoutMs: number, stepMs?: number): Promise<boolean>;
/** Подключает скрипт SDK; ошибка загрузки не блокирует игру (вне площадки скрипта нет → откат на local). */
export declare function loadScript(src: string): Promise<void>;
/**
 * Обещание с защитным таймаутом: SDK — сторонний код, в непредвиденном
 * окружении может не резолвиться никогда; UI не должен зависать навсегда.
 */
export declare function withTimeout<T>(promise: Promise<T>, timeoutMs: number, fallback: T, label: string): Promise<T>;
/** localStorage, который не роняет игру в инкогнито / при квоте (требование Poki, реестр). */
export declare const safeStorage: {
    get(key: string): string | null;
    set(key: string, value: string): void;
};
/** JSON.parse без исключений: битые данные = нет данных. */
export declare function parseJson<T>(raw: string | null | undefined): T | null;
/** Локаль браузера (вне браузера — запасная). */
export declare function browserLocale(fallback: string): string;
