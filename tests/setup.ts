/** Минимальное «браузерное» окружение для тестов адаптеров в Node. Импортировать первым. */
const mem = new Map<string, string>();
export let storageThrows = false;
export function setStorageThrows(v: boolean): void {
  storageThrows = v;
}
export function clearStorage(): void {
  mem.clear();
}

const g = globalThis as Record<string, unknown>;
g.window = globalThis;
g.localStorage = {
  getItem: (k: string) => {
    if (storageThrows) throw new Error('SecurityError');
    return mem.get(k) ?? null;
  },
  setItem: (k: string, v: string) => {
    if (storageThrows) throw new Error('QuotaExceededError');
    mem.set(k, v);
  },
  removeItem: (k: string) => void mem.delete(k),
};

export const config = {
  saveKey: 'testSave',
  localSaveKey: 'test-save-v1',
  localLeaderboardKey: 'test-lb-v1',
  localPurchasesKey: 'test-iap-v1',
  leaderboardName: 'bestScore',
  localPlayerName: 'Вы',
};

/** Ждать, пока отработают микрозадачи и короткие таймеры. */
export function tick(ms = 0): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}
