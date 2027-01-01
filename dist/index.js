export { createPlatform, createAdapter, SDK_URLS } from './create.js';
export { LocalPlatform } from './adapters/local.js';
export { YandexPlatform } from './adapters/yandex.js';
export { CrazyGamesPlatform } from './adapters/crazygames.js';
export { VkPlatform, isOkClient } from './adapters/vk.js';
export { PlaygamaPlatform } from './adapters/playgama.js';
export { WebPlatform } from './adapters/web.js';
export { waitForGlobal, loadScript, withTimeout, safeStorage, parseJson } from './util.js';
