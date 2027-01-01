/**
 * Контракт площадки для веб-игр. Один игровой код — разные адаптеры за этим
 * интерфейсом. Ничего игрового здесь нет: язык игры, ключи сохранений,
 * имена лидербордов передаются через PlatformConfig.
 */
/** Supported client platform targets. */
export type PlatformName = 'local' | 'yandex' | 'crazygames' | 'vk' | 'playgama' | 'web';
/**
 * Колбэки показа рекламы. `onStart` — ролик РЕАЛЬНО начался (CrazyGames
 * adStarted, Яндекс onOpen, Poki колбэк старта), а не запрос: требование
 * CrazyGames — глушить звук именно тут (реклама может не заполниться вовсе).
 */
export interface AdHooks {
    onStart?: () => void;
}
export interface LeaderboardEntry {
    name: string;
    score: number;
    /** Место в таблице (0.6.0; если площадка его отдаёт). */
    rank?: number;
    /** Это текущий игрок (0.6.0; если площадка умеет определить). */
    isSelf?: boolean;
}
/** Ответ на просьбу оценить игру (0.6.0): оценку отправили / закрыли окно / уже оценено или спрошено / сейчас нельзя. */
export type ReviewResult = 'sent' | 'declined' | 'rated' | 'unavailable';
/** Параметры сохранения (0.6.0). */
export interface SaveOptions {
    /**
     * true — сразу записать в облако площадки (Яндекс `setData(…, flush)`); false — площадка
     * отправит сама позже (чаще сохраняться без упора в лимит частоты). По умолчанию true.
     */
    flush?: boolean;
}
export interface LoadOptions {
    /** При ошибке чтения отклонить промис. Успешное чтение пустого слота возвращает null. */
    reportErrors?: boolean;
}
/** Цена товара из каталога площадки: число + (если есть) иконка валюты площадки. */
export interface ProductPrice {
    /** Готовая подпись, если иконку показать не удалось («99 YAN»). */
    label: string;
    /** Только число — показывается рядом с иконкой валюты. */
    value: string;
    currencyIconUrl?: string;
}
/** Игровые настройки адаптеров — всё, что раньше было зашито в каждом проекте. */
export interface PlatformConfig {
    /** Ключ сохранения в хранилище площадки (облако Яндекса, CG Data, localStorage на Poki). */
    saveKey: string;
    /** Ключи localStorage для LocalPlatform (разработка / запуск вне площадки). */
    localSaveKey: string;
    localLeaderboardKey: string;
    localPurchasesKey: string;
    /** Имя лидерборда в консоли площадки (Яндекс: только [a-zA-Z0-9]). */
    leaderboardName: string;
    /** Имя игрока в локальном лидерборде LocalPlatform (по умолчанию «You»). */
    localPlayerName?: string;
    /** Настройки VK Игр (ВКонтакте + Одноклассники). */
    vk?: VkConfig;
}
export interface VkConfig {
    /** Текст приглашения друзей — в Одноклассниках без него окно не откроется. */
    inviteText?: string;
}
/** Соцфункции площадки (VK/OK): приглашение друзей и пост о прогрессе. */
export interface PlatformSocial {
    /** Окно приглашения друзей; true — кого-то пригласили. */
    invite(): Promise<boolean>;
    /** Пост в ленту; нет метода — площадка не умеет (кнопку скрыть). */
    share?(text: string): Promise<boolean>;
}
export interface SafeAreaInsets {
    top: number;
    bottom: number;
    left: number;
    right: number;
}
export interface PlatformAdapter {
    readonly name: PlatformName;
    /** Есть ли у площадки покупки и лидерборд — иначе их кнопок в игре нет (а не «всегда пусто / всегда ошибка»). */
    readonly supportsPurchases: boolean;
    readonly supportsLeaderboard: boolean;
    init(): Promise<void>;
    /** Язык/локаль площадки как есть («ru», «en-US»); игра сама сводит его к своим языкам. */
    getLocale(): string;
    /** Безопасные отступы в CSS px окна; null — SDK их не сообщает. Читать заново при resize. */
    getSafeArea?(): SafeAreaInsets | null;
    /** true, если реклама досмотрена до конца и награда должна быть выдана. */
    showRewarded(hooks?: AdHooks): Promise<boolean>;
    showInterstitial(hooks?: AdHooks): Promise<void>;
    /** false — реклама за награду сейчас недоступна (adblock, CG Basic Launch): кнопки прячем (реестр C3). */
    isRewardedAvailable(): boolean;
    /** Площадка требует тишины (CG `game.settings.muteAudio`); слушатель зовётся сразу и при каждом изменении. */
    onForcedMuteChange(listener: (muted: boolean) => void): void;
    /** Повод для радости (CG `happytime`); остальным площадкам — no-op. */
    celebrate(): void;
    saveData(data: unknown, options?: SaveOptions): Promise<void>;
    loadData<T>(options?: LoadOptions): Promise<T | null>;
    /** Ассеты загружены, игра готова (Яндекс LoadingAPI.ready, CG loadingStop, Poki gameLoadingFinished). Один раз. */
    signalLoadingFinished(): void;
    signalGameplayStart(): void;
    signalGameplayStop(): void;
    submitScore(score: number): Promise<void>;
    getTopScores(limit: number): Promise<LeaderboardEntry[]>;
    /** true при успешной покупке; при любой неясности — false (fail-closed). */
    purchase(sku: string): Promise<boolean>;
    /** Все SKU, которыми игрок владеет на площадке (вместе с ещё не потреблёнными расходуемыми). */
    restorePurchases(): Promise<string[]>;
    /**
     * Потребить расходуемый товар (0.6.0): после выдачи награды игрой. Без потребления он остаётся
     * в restorePurchases() — игра выдаст его снова при следующем запуске (защита от сбоя между
     * оплатой и выдачей). Нет метода — у площадки нет расходуемых. true — потреблён.
     */
    consumePurchase?(sku: string): Promise<boolean>;
    /**
     * Цены из каталога площадки по SKU. null — каталога у площадки нет (игра
     * показывает свою подпись цены); пустой объект — каталог есть, но недоступен.
     */
    getProductPrices(): Promise<Record<string, ProductPrice> | null>;
    /** Соцфункции — только у соцсетей (VK/OK); нет — кнопок «пригласить/поделиться» нет. */
    readonly social?: PlatformSocial;
    /**
     * Площадка свернула/вернула игру своим событием (VK `VKWebAppViewHide/Restore`
     * в мобильном клиенте, где visibilitychange приходит не всегда; Яндекс `game_api_pause/resume` —
     * реклама, в т.ч. своя стартовая, окно покупки, сворачивание, с 0.7.0). Игра должна
     * поставить паузу, заглушить звук и сохраниться. true — скрыта.
     */
    onPauseChange?(listener: (hidden: boolean) => void): void;
    /** Итог уровня/забега (Playgama `level_completed` / `level_failed`). Следующий старт — новый уровень. */
    signalLevelResult?(won: boolean): void;
    /**
     * Окно оценки игры площадки (0.6.0; Яндекс `feedback.requestReview`). Вызывать в момент успеха,
     * не чаще раза за игру; паузу и тишину на время окна ставит игра. Нет метода — площадка не умеет.
     */
    requestReview?(): Promise<ReviewResult>;
    /**
     * Можно ли сейчас показать окно «закрепить игру» — ярлык / избранное / главный экран (0.8.0;
     * Яндекс `shortcut.canShowPrompt`, VK `VKWebAppAddToFavorites`, Playgama `social.isAddToFavoritesSupported`
     * или `isAddToHomeScreenSupported`). Никогда не бросает; при сомнении и по таймауту (~3 с) `false`.
     * Нет метода — площадка не умеет: кнопку и окно игра не показывает.
     */
    canPromptBookmark?(): Promise<boolean>;
    /**
     * Показать окно «закрепить игру» (0.8.0). `true` — игрок согласился / игра добавлена; `false` — отказ,
     * ошибка или недоступно. Вызывать после `canPromptBookmark()` и по действию игрока (кнопка), не чаще
     * раза за сессию; пауза и тишина на время окна — в игре. Никогда не бросает.
     */
    promptBookmark?(): Promise<boolean>;
}
