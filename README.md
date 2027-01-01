# game-platform-kit

A small TypeScript compatibility layer for browser games that target more than one storefront. Keep gameplay code separate from platform SDK details; choose a platform adapter at your application's entry point.

> **Preview release:** Version `0.10.9-oss.preview.0` is an initial MIT-licensed source release. Storefront integrations remain mock-tested rather than certified.

## Why this exists

Browser-game platforms expose different APIs for saves, ads, locale, startup and gameplay state, purchases, and player-facing features. The kit gives game code a shared `PlatformAdapter` contract, platform-specific adapters, and explicit capability checks. A game can implement its game loop once and keep SDK-specific calls near the integration boundary.

It grew out of practical integration work in a small indie game studio. It is not a platform SDK, a substitute for platform documentation, a certification, or a guarantee of moderation acceptance.

## What is inside

- A common `PlatformAdapter` and `PlatformConfig` interface.
- Adapter factory and browser integrations for Yandex Games, CrazyGames SDK v3, VK Bridge, Playgama Bridge, plus a plain Web adapter.
- An explicit `LocalPlatform` for development; simulated monetization is off by default and requires an explicit opt-in. Never use simulated success as proof of a live ad or purchase.
- JSON save/load, locale lookup, loading/gameplay signals and optional hooks, subject to each adapter's capabilities.
- Offline tests using controlled SDK and storage doubles, not real ads, payments, accounts, or partner portals.

## Quick start

Prerequisite: Node.js 22 with native TypeScript type stripping (development version: Node 22.22.1). The package builds JavaScript and TypeScript declarations into `dist/`; TypeScript is a development dependency.

From the repository checkout:

```sh
npm install
npm run build
npm run check:types
npm test
npm run example
```

The offline example runs in Node with a memory-backed storage double. It writes and reads a tiny save, and shows that the Web adapter does not claim rewarded ads or purchases. It never contacts a storefront. Dependency installation requires access to the dependency registry. This project has no published npm package; run it from the local checkout. The example does not require network access after building. An offline development build is not proof of registry availability or a fresh install.

For a browser game:

```ts
import { createPlatform, type PlatformConfig } from './dist/index.js';

const config: PlatformConfig = {
  saveKey: 'demo-save',
  localSaveKey: 'demo-local-save',
  localLeaderboardKey: 'demo-local-scores',
  localPurchasesKey: 'demo-local-items',
  leaderboardName: 'bestScore',
};

const platform = await createPlatform('web', config);

// Load before marking ready; validate your own versioned save schema.
const saved = await platform.loadData<{ coins: number }>();
const state = { coins: saved?.coins ?? 0 };
platform.signalLoadingFinished();
platform.signalGameplayStart();

// Call this from an explicit user action in your game.
async function onRewardButton() {
  if (!platform.isRewardedAvailable()) return;
  let pausedByAd = false;
  try {
    const granted = await platform.showRewarded({
      onStart: () => {
        pausedByAd = true;
        platform.signalGameplayStop();
      },
    });
    // Grant only on positive completion, never on attempted playback.
    if (granted) {
      state.coins += 10;
      await platform.saveData(state);
    }
  } finally {
    if (pausedByAd) platform.signalGameplayStart();
  }
}
```

When changing the target, initialize the corresponding official SDK exactly as required by its documentation. The factory may try the configured target and fall back to a non-monetizing Web adapter if initialization is unavailable. Check `platform.name` rather than assuming the requested target was selected. During a production platform integration, show an explicit unavailable/retry state when the expected SDK is absent; follow the platform's launch rules rather than silently relying on fallback.

Use the Local adapter explicitly for development. For example, `new LocalPlatform(config, { simulateMonetization: true })` deliberately simulates successful interactions. The default is non-monetizing, and the factory never silently selects the monetization simulator.

## Adapter support

| Adapter | Integration shape | Scope and limits |
| --- | --- | --- |
| Web | Browser storage; no platform SDK | Local saves. Rewards, purchases and leaderboards are unavailable. |
| Local | Explicit development simulator | Local save and local leaderboard. Mock rewards/purchases only with explicit simulation opt-in. Test only. |
| Yandex Games | Yandex Games SDK | Save/load, ad callbacks, locale and gameplay signals, with platform-dependent optional features. |
| CrazyGames | CrazyGames SDK v3 | Save/load, ads, locale and loading/gameplay/audio events. Purchase and leaderboard integration are not provided by this adapter. |
| VK | Injected VK Bridge | Locale, save/load, ads and supported social/visibility features in the embedded host; purchases are unavailable. Outside the host, rewards and invitation actions are unavailable. |
| Playgama | Injected or loaded Playgama Bridge | Save/load, ads, locale and lifecycle; optional support depends on the Bridge and host capabilities. |

Playgama purchase success is accepted only when the SDK resolves with an object whose product ID matches the requested SKU, following the [official Bridge Payments Plain JS example](https://wiki.playgama.com/playgama/bridge-sdk/api/payments). The preview does not implement Playgama consumable purchase consumption; use only permanent items after integration-specific validation, and do not enable consumables until durable grant-and-consume handling is implemented. The SDK result is not independent transaction verification.

The table describes code paths, not test or commercial approval on each storefront. SDK behavior and service requirements can change, and host support varies. The test suite runs against mocks; verify each target in its official development or QA environment before releasing a game. Third-party SDK files and platform branding are not bundled.

## Integration practices

1. Provide a distinct save key and local namespace for each game. Validate stored shapes and preserve migrations.
2. Mark loading finished only when the player can actually interact. Start and stop gameplay according to the real session state and host requirements.
3. Disable unavailable features in the UI. Use `isRewardedAvailable()`, `supportsPurchases`, `supportsLeaderboard`, and optional-method checks. Treat `false`, `null` and failed promises as unavailable or unsuccessful, not as completed transactions.
4. Pause audio and simulation consistently during real host interruptions; combine the relevant platform callbacks with your own pause state.
5. Never send credentials, signed launch data, user identifiers or other personal data in logs or bug reports. Arbitrary analytics payload forwarding is omitted from this release; fixed SDK lifecycle signals are distinct from arbitrary event telemetry.
6. Keep real payment integration, entitlement verification, compliance and private backends within the application. A client adapter alone is not a secure purchase system. The kit deliberately excludes any private payment or feedback service.

## Development

`src/` contains the contract, factory, reusable adapters and helpers. `tests/` contains mock-based contract tests. `examples/` contains the small offline sample. See [CONTRIBUTING.md](CONTRIBUTING.md) and [SECURITY.md](SECURITY.md).

## License and status

Released under the [MIT License](LICENSE). The package is marked private in package.json to prevent accidental publication to npm. No game assets or third-party SDK binaries are included; platform SDKs remain subject to their own terms.

