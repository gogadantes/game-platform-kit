import type { PlatformAdapter, PlatformConfig, PlatformName } from './types.ts';
import { loadScript, waitForGlobal } from './util.ts';
import { YandexPlatform } from './adapters/yandex.ts';
import { CrazyGamesPlatform } from './adapters/crazygames.ts';
import { VkPlatform, type VkBridgeLike } from './adapters/vk.ts';
import { PlaygamaPlatform } from './adapters/playgama.ts';
import { WebPlatform } from './adapters/web.ts';

/** Площадки, под которые собирается отдельная сборка (local — не таргет, а запасной вариант). */
export type PlatformTarget = Exclude<PlatformName, 'local'>;

/**
 * Адреса SDK, которые грузятся скриптом. Яндекс — относительный `/sdk.js`
 * (площадка отдаёт со своего домена; абсолютный ломался на международных доменах).
 * VK Bridge скриптом не грузится — его передаёт игра (`options.vkBridge`, npm `@vkontakte/vk-bridge`):
 * правила VK — без обращений к сторонним хостам.
 */
export const SDK_URLS: Partial<Record<PlatformTarget, string>> = {
  yandex: '/sdk.js',
  crazygames: 'https://sdk.crazygames.com/crazygames-sdk-v3.js',
  // Playgama Bridge — своим файлом рядом с index.html (без внешних запросов: требование YouTube Playables).
  playgama: './playgama-bridge.js',
};

export interface CreatePlatformOptions {
  /** Сколько ждать появления глобала SDK после загрузки скрипта (по умолчанию 1500 мс). */
  sdkWaitMs?: number;
  /** Не грузить скрипт SDK (он уже подключён в index.html или подменён в тестах). */
  skipScript?: boolean;
  /** VK Bridge для таргета 'vk' (`import bridge from '@vkontakte/vk-bridge'`). */
  vkBridge?: VkBridgeLike;
}

export function createAdapter(target: PlatformTarget, config: PlatformConfig, options: CreatePlatformOptions = {}): PlatformAdapter {
  switch (target) {
    case 'yandex':
      return new YandexPlatform(config);
    case 'crazygames':
      return new CrazyGamesPlatform(config);
    case 'playgama':
      if (!window.bridge) throw new Error('Playgama Bridge missing');
      return new PlaygamaPlatform(config, window.bridge);
    case 'vk':
      if (!options.vkBridge) throw new Error('vkBridge option is required for target vk');
      return new VkPlatform(config, options.vkBridge);
    case 'web':
      return new WebPlatform(config);
  }
}

async function sdkAvailable(target: PlatformTarget, options: CreatePlatformOptions): Promise<boolean> {
  if (target === 'vk') return !!options.vkBridge;
  if (target === 'web') return true; // SDK нет — открытый веб (itch.io, Newgrounds)
  const url = SDK_URLS[target];
  if (url && !options.skipScript && typeof document !== "undefined") await loadScript(url);
  const check =
    target === 'yandex'
      ? () => typeof window !== 'undefined' && !!window.YaGames
      : target === 'playgama'
        ? () => typeof window !== 'undefined' && !!window.bridge
        : () => typeof window !== 'undefined' && !!window.CrazyGames?.SDK;
  return waitForGlobal(check, options.sdkWaitMs ?? 1500);
}

/** Initialize the requested SDK; unavailable SDKs fall back to WebPlatform without simulated rewards or purchases. */
export async function createPlatform(
  target: PlatformTarget,
  config: PlatformConfig,
  options: CreatePlatformOptions = {},
): Promise<PlatformAdapter> {
  if (await sdkAvailable(target, options)) {
    try {
      const adapter = createAdapter(target, config, options);
      await adapter.init();
      return adapter;
    } catch (e) {
      console.warn(`[platform-kit] ${target} init failed, Web fallback`, e);
    }
  }
  const web = new WebPlatform(config);
  await web.init();
  return web;
}
