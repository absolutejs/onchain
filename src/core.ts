// The provider-agnostic core. Compose any adapters into one `claim` flow: the single,
// guarded path to genuine ownership. There is intentionally NO "mint without earning" —
// claim always requires an Attestation tied to a verifiable fact.
import { onchainRefusal, onchainStep } from "./healthLog";
import type { MintReceipt, OnchainAdapters, ProvenanceEvent, TransferReason, TransferReceipt } from "./adapter-kit/index";

export type ClaimInput = {
  seed: string;       // the asset (deterministic creature/item seed)
  fact: string;       // the verifiable real interaction it's earned from (e.g. github:commit:repo@sha)
  archetype: string;  // edition bucket ("wild-creature", "crate:season1", ...)
  maxSupply?: number; // omit ⇒ open edition; 1 ⇒ a literal 1-of-1; N ⇒ limited "#k of N"
  soulbound?: boolean; // default true (earned, non-transferable)
};

// LITERAL edition string — never a probability. "1 of 1", or "#3 of 50".
export const edition = (r: { serial: number; supply: number }) =>
  r.supply === 1 ? "1 of 1" : `#${r.serial} of ${r.supply}`;

// Every adapter step is recorded for `@absolutejs/onchain/health`, keyed by step and
// adapter id (`mint:base`); a refusal by the rules counts as the adapter working.
export const createOnchain = (adapters: OnchainAdapters) => {
  const { wallet, attester, mint } = adapters;
  const step = <Result>(name: string, id: string, run: () => Promise<Result>) => onchainStep(name, id, run);
  return {
  adapters,

  // earn → attest (verifies the fact) → mint (soulbound, real serial). Throws if the seed
  // is already owned or the fact can't be verified. This is the only way to truly own one.
  async claim(userId: string, input: ClaimInput): Promise<MintReceipt> {
    if (await step("read", mint.id, () => mint.isSeedUsed(input.seed))) throw onchainRefusal("onchain: already claimed");
    const { address } = await step("wallet", wallet.id, () => wallet.ensureWallet(userId));
    const att = await step("attest", attester.id, () => attester.attest({ subject: address, seed: input.seed, fact: input.fact, archetype: input.archetype, issuedAt: Date.now() }));
    return step("mint", mint.id, () => mint.mint(att, { maxSupply: input.maxSupply, soulbound: input.soulbound ?? true }));
  },

  async owns(seed: string): Promise<boolean> {
    return step("read", mint.id, () => mint.isSeedUsed(seed));
  },

  async inventory(userId: string): Promise<MintReceipt[]> {
    const address = await step("wallet", wallet.id, () => wallet.addressFor(userId));
    return address ? step("read", mint.id, () => mint.ownedBy(address)) : [];
  },

  /** Authorized application transfer. Payment stays off-chain; only public provenance is recorded. */
  async transfer(fromUserId: string, toUserId: string, input: { tokenId: string; reason: TransferReason; settlementRef: string }): Promise<TransferReceipt> {
    const transfer = mint.transfer?.bind(mint);
    if (!transfer) throw new Error("onchain: configured mint adapter does not support transfers");
    if (!input.settlementRef.trim()) throw new Error("onchain: settlementRef is required");
    const from = await step("wallet", wallet.id, () => wallet.addressFor(fromUserId));
    if (!from) throw onchainRefusal("onchain: current owner wallet not found");
    const { address: to } = await step("wallet", wallet.id, () => wallet.ensureWallet(toUserId));
    if (from === to) throw onchainRefusal("onchain: cannot transfer to the current owner");
    return step("transfer", mint.id, () => transfer({ ...input, from, to }));
  },

  async provenance(tokenId: string): Promise<ProvenanceEvent[]> {
    const provenance = mint.provenance?.bind(mint);
    if (!provenance) throw new Error("onchain: configured mint adapter does not expose provenance");
    return step("read", mint.id, () => provenance(tokenId));
  }
  };
};

export type Onchain = ReturnType<typeof createOnchain>;
