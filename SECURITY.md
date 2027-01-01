# Security policy

This policy covers the reusable client-side compatibility layer only. Private payment and feedback services, deployment configuration, game data and credentials are outside its scope.

## Reporting a vulnerability

For sensitive findings, use GitHub private vulnerability reporting if it is enabled for this repository. If unavailable, request a private reporting channel without revealing vulnerability details in a public issue. Do not attach tokens, signed launch parameters, player information, access keys, payment identifiers, personal save data, private repository links or live service addresses.

A useful report contains:

- the affected adapter and version or commit;
- a small reproduction using mock SDK responses or a disposable test profile;
- the expected and observed behavior;
- the potential security impact, with sensitive values redacted;
- any suggested fix and whether it requires a change in host SDK behavior.

Do not probe storefronts, production games, user accounts, or systems you do not own or have permission to test.

## Threat model and boundaries

The adapter runs in an untrusted browser. It is not an authorization or payment-verification boundary. Never embed private secrets in a browser build. Simulated monetization is disabled by default and should only be enabled in deliberate local tests. A development mock cannot verify real purchases or ad completions and must not be used to issue production entitlements.

The kit contains no private backend implementation. Treat platform SDK APIs, promise responses, network status, client storage and callback order as inputs that can fail or be unavailable. Use capability checks and fail closed for rewards and purchases. Applications remain responsible for game-save validation and any required server-side checks, privacy duties and platform terms.

No security-response SLA or external security certification is claimed.

