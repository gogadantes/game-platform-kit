/** Общие мелочи адаптеров. Без DOM-зависимостей сверх `window`/`document`, которые есть в браузере. */

/** Ждёт появления глобала SDK коротким пуллингом (скрипт SDK грузится асинхронно). */
export function waitForGlobal(check: () => boolean, timeoutMs: number, stepMs = 50): Promise<boolean> {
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
      } else if (Date.now() - start > timeoutMs) {
        clearInterval(id);
        resolve(false);
      }
    }, stepMs);
  });
}

/** Подключает скрипт SDK; ошибка загрузки не блокирует игру (вне площадки скрипта нет → откат на local). */
export function loadScript(src: string): Promise<void> {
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
export function withTimeout<T>(promise: Promise<T>, timeoutMs: number, fallback: T, label: string): Promise<T> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value: T) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    const timer = setTimeout(() => {
      console.warn(`[platform-kit] ${label} did not resolve within ${timeoutMs}ms — timing out`);
      finish(fallback);
    }, timeoutMs);
    promise.then(
      (value) => {
        clearTimeout(timer);
        finish(value);
      },
      () => {
        clearTimeout(timer);
        finish(fallback);
      },
    );
  });
}

/** localStorage, который не роняет игру в инкогнито / при квоте (требование Poki, реестр). */
export const safeStorage = {
  get(key: string): string | null {
    try {
      return localStorage.getItem(key);
    } catch (e) {
      console.warn('[platform-kit] localStorage read failed', e);
      return null;
    }
  },
  set(key: string, value: string): void {
    try {
      localStorage.setItem(key, value);
    } catch (e) {
      console.warn('[platform-kit] localStorage write failed', e);
    }
  },
};

/** JSON.parse без исключений: битые данные = нет данных. */
export function parseJson<T>(raw: string | null | undefined): T | null {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

/** Локаль браузера (вне браузера — запасная). */
export function browserLocale(fallback: string): string {
  return typeof navigator !== 'undefined' && navigator.language ? navigator.language : fallback;
}
