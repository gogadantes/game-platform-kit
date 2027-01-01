# Contributing

This project aims to make platform integrations predictable without tying a game to one storefront.

By contributing, you agree that your contribution is available under the project’s [MIT License](LICENSE). Do not submit a patch containing code you do not have rights to contribute, storefront SDK binaries, private game logic, production credentials, backend deployment configuration or player data.

## Changes

- Keep changes specific to the shared contract, reusable adapters, helpers, examples or tests.
- Preserve capability detection and fail-closed behavior; do not turn unavailable rewards or purchases into success in production adapters.
- Document platform-specific behavior and reference the official relevant SDK documentation where needed.
- Add an offline mock test that reproduces the bug or new contract; include rejection, cancellation and missing-capability cases as appropriate.
- Run `npm install`, `npm run build`, `npm run check:types`, `npm test`, and `npm run example` from a clean checkout before opening a pull request.
- State what was tested with mocks, and separately what was observed in an official SDK/QA environment. Do not claim platform acceptance based on mocks.

For non-security bugs, a reproducible report should list the adapter, version, environment, expected and actual behavior, and a minimal mock fixture. For sensitive security reports, follow [SECURITY.md](SECURITY.md).

## Style

Use TypeScript, keep the public interface small, and avoid coupling adapters to game-specific modules. Use explicit outcome values and deterministic tests. Keep SDK access at the adapter boundary.

## Release checklist

Maintainers should review the change's compatibility implications, tests, documentation, provenance/licenses, privacy and secret-scan results before merging. Releases should note any breaking contract changes and distinguish verified mock behavior from hosted platform behavior.

