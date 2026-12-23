# @absolutejs/onchain

Tasteful, **optional** on-chain provenance for AbsoluteJS apps. Let users **earn**
gasless, **seed-is-asset** collectibles with **real editions**, immutable origin ownership,
and auditable application-controlled sale, trade, gift, and recovery transfers.

Provider-agnostic: swap adapters for any chain/wallet/randomness. Ships a **working local
adapter** so it runs with zero setup; real chains live in `@absolutejs/onchain-adapters`.

## Principles (the whole point)

- **The seed is the asset.** Items are deterministic functions of a seed — tiny to store,
  re-derivable forever by anyone. The on-chain record is just the seed.
- **Earned origin never changes.** `originOwner` and the mint event survive every transfer.
- **Transferability is explicit.** Badges stay soulbound; market items opt in at mint.
- **Gasless + walletless.** Users never touch crypto (embedded wallet + paymaster).
- **Real editions, literal numbers.** `edition()` returns `"1 of 1"` or `"#3 of 50"` —
  never a probability. (A "≈ 1 in N" generator preview is *not* ownership.)
- **Un-forgeable.** A mint requires an `Attestation` bound to an **externally verifiable
  fact** (e.g. a real GitHub commit). No fact, no token — the operator can't conjure one.

## Quick start (local adapter, no setup)

```ts
import { createOnchain, edition, localAdapter } from "@absolutejs/onchain";

const onchain = createOnchain(localAdapter({ file: "~/.myapp/ledger.json" }));

// the ONLY path to ownership: earn → attest(verifiable fact) → mint(soulbound, real serial)
const token = await onchain.claim("user-id", {
  seed: "wild:acme/app@abc123",            // the deterministic asset
  fact: "github:commit:acme/app@abc123",   // the real interaction it's earned from
  archetype: "wild-creature",
  maxSupply: 1                              // ⇒ a literal 1-of-1
});
edition(token); // "1 of 1"
await onchain.inventory("user-id");         // what they've earned
```

Marketable assets use `soulbound: false`. After the application's off-chain wallet
settles atomically, it calls `transfer()` with an idempotent settlement reference. Public
provenance contains ownership and settlement references—not card or identity data.

Swap `localAdapter()` for `baseAdapter({...})` (`@absolutejs/onchain-base`) for real,
gasless, soulbound mints on Base — same `claim` API.

## Adapter contract

Implement `@absolutejs/onchain/adapter-kit`: `WalletProvider`, `Attester` (the integrity
gate — verify the fact, then sign), `MintProvider` (uniqueness + serials), and optionally
`RandomnessProvider` (VRF for true 1-of-1 rolls). Market-capable mint providers also
implement `transfer` and `provenance`. See `@absolutejs/onchain-adapters`.

> The local adapter's Attester does **not** verify facts (it's fakeable, for dev only).
> Real integrity comes from a chain adapter whose Attester re-checks the fact.

## Health

`@absolutejs/onchain/health` gives `@absolutejs/health` one check,
`onchain_adapters`, and there is nothing to wire: every step of
`createOnchain` records its outcome, keyed by step and adapter id
(`wallet:base`, `attest:base`, `mint:local`, `transfer:local`, `read:local`).

```ts
import { createHealthChecker } from "@absolutejs/health";
import { createOnchainHealthChecks } from "@absolutejs/onchain/health";

const checker = createHealthChecker({ checks: createOnchainHealthChecks() });
```

Each step of each adapter is judged by itself. An adapter that isn't
configured, or a refused token, fails at once; outages, timeouts and a ledger
that can't be saved fail after repeated failures. A refusal by the rules
(already claimed, sold out, soulbound, an attestation or fact that doesn't
check out) is the adapter working: throw `onchainRefusal(message)` from your
own adapter to say so. Any other error counts as a failure, and an error with
an `onchainFailure` property (`"configuration"`, `"credentials"`, `"down"`,
`"timeout"` …) says its kind. The check keeps steps, adapter ids and outcome
kinds only: never a user, address, seed, fact or key.

The file-backed local ledger refuses to start over a file it can't read or
parse (it used to start empty and overwrite it), writes each change whole to a
temporary file and renames it into place, and fails a mint or transfer whose
write fails instead of keeping it only in memory.

`@absolutejs/health` 0.6 or 0.7 is an optional peer, used for types only.
