import type { PlatformAdapter, PlatformConfig, PlatformName } from './types.ts';
import { type VkBridgeLike } from './adapters/vk.ts';
/** Площадки, под которые собирается отдельная сборка (local — не таргет, а запасной вариант). */
export type PlatformTarget = Exclude<PlatformName, 'local'>;
/**
 * Адреса SDK, которые грузятся скриптом. Яндекс — относительный `/sdk.js`
 * (площадка отдаёт со своего домена; абсолютный ломался на международных доменах).
 * VK Bridge скриптом не грузится — его передаёт игра (`options.vkBridge`, npm `@vkontakte/vk-bridge`):
 * правила VK — без обращений к сторонним хостам.
 */
export declare const SDK_URLS: Partial<Record<PlatformTarget, string>>;
export interface CreatePlatformOptions {
    /** Сколько ждать появления глобала SDK после загрузки скрипта (по умолчанию 1500 мс). */
    sdkWaitMs?: number;
    /** Не грузить скрипт SDK (он уже подключён в index.html или подменён в тестах). */
    skipScript?: boolean;
    /** VK Bridge для таргета 'vk' (`import bridge from '@vkontakte/vk-bridge'`). */
    vkBridge?: VkBridgeLike;
}
export declare function createAdapter(target: PlatformTarget, config: PlatformConfig, options?: CreatePlatformOptions): PlatformAdapter;
/** Initialize the requested SDK; unavailable SDKs fall back to WebPlatform without simulated rewards or purchases. */
export declare function createPlatform(target: PlatformTarget, config: PlatformConfig, options?: CreatePlatformOptions): Promise<PlatformAdapter>;
