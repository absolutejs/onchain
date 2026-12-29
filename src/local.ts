// The built-in LOCAL adapter — a complete, in-memory (optionally file-backed) implementation
// of the contract. Use it for development, tests, and fully off-chain play: real editions,
// seed uniqueness, soulbound by default. It is the only
// adapter you can run with zero setup.
//
// ⚠️ Integrity note: the local Attester does NOT independently verify `fact` (it trusts the
// caller and signs with a local key you control) — so it is fakeable BY DESIGN, for dev only.
// Un-forgeable ownership ("can't be faked even by us") requires a real adapter
// (@absolutejs/onchain-base) whose Attester re-checks `fact` against the source of truth
// (e.g. the GitHub commit actually exists and you authored it) before signing.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { onchainRefusal } from "./healthLog";
import type { Attestation, Attester, MintProvider, MintReceipt, OnchainAdapters, ProvenanceEvent, RandomnessProvider, TransferReceipt, WalletProvider } from "./adapter-kit/index";

const fnv = (str: string) => { let h = 2166136261 >>> 0; for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(16).padStart(8, "0"); };
const hashHex = (str: string) => fnv(str) + fnv(str + "1") + fnv(str + "2") + fnv(str + "3");   // 32 hex chars

type Ledger = { receipts: Record<string, MintReceipt>; seeds: Record<string, string>; counts: Record<string, number>; provenance: Record<string, ProvenanceEvent[]>; transfers: Record<string, TransferReceipt> };

export const localAdapter = (opts: { file?: string; attesterKey?: string } = {}): OnchainAdapters => {
  const key = opts.attesterKey ?? "local-dev-key";
  const empty = (): Ledger => ({ receipts: {}, seeds: {}, counts: {}, provenance: {}, transfers: {} });
  // A missing ledger starts empty. One that can't be read or parsed refuses to start:
  // starting empty would overwrite every recorded mint on the next save.
  const load = (file: string): Ledger => {
    let text: string;
    try { text = readFileSync(file, "utf8"); }
    catch (error) {
      if (error instanceof Error && Reflect.get(error, "code") === "ENOENT") return empty();
      throw new Error("onchain: the local ledger file can't be read", { cause: error });
    }
    try { return { ...empty(), ...JSON.parse(text) }; }
    catch (error) { throw new Error("onchain: the local ledger file isn't valid JSON; refusing to start over it", { cause: error }); }
  };
  // Written whole to a temporary file, then renamed over the ledger, so a crash never
  // leaves half a ledger. A failed write throws: the change it carried didn't happen.
  const save = (l: Ledger) => {
    if (!opts.file) return;
    mkdirSync(dirname(opts.file), { recursive: true });
    const temporary = `${opts.file}.${process.pid}.tmp`;
    writeFileSync(temporary, JSON.stringify(l));
    renameSync(temporary, opts.file);
  };
  // JSON parsing and structuredClone both restore Object.prototype. Keep every
  // index a dictionary so arbitrary identifiers survive saves and restarts.
  const dictionaries = (ledger: Ledger) => {
    for (const index of [ledger.receipts, ledger.seeds, ledger.counts, ledger.provenance, ledger.transfers])
      Object.setPrototypeOf(index, null);
    return ledger;
  };
  const mem = dictionaries(opts.file ? load(opts.file) : empty());
  // Apply a change to a copy, save it, and only then make it the ledger.
  const commit = (change: (ledger: Ledger) => void) => {
    const next = dictionaries(structuredClone(mem));
    change(next);
    save(next);
    Object.assign(mem, next);
  };

  const wallet: WalletProvider = {
    id: "local",
    ensureWallet: async (userId) => ({ address: `0xL${hashHex(userId)}` }),
    addressFor: async (userId) => `0xL${hashHex(userId)}`
  };

  const attester: Attester = {
    id: "local",
    attest: async (input) => ({ ...input, signature: hashHex(`${input.subject}|${input.seed}|${input.fact}|${input.archetype}|${input.issuedAt}|${key}`) }),
    verify: async (att) => att.signature === hashHex(`${att.subject}|${att.seed}|${att.fact}|${att.archetype}|${att.issuedAt}|${key}`)
  };

  const mint: MintProvider = {
    id: "local",
    mint: async (att, mintOpts) => {
      if (!(await attester.verify(att))) throw onchainRefusal("onchain: invalid attestation (refusing to mint)");
      if (mem.seeds[att.seed]) throw onchainRefusal("onchain: seed already minted (each is one-and-done)");
      const serial = (mem.counts[att.archetype] ?? 0) + 1;
      const supply = mintOpts.maxSupply ?? serial;             // no cap ⇒ open edition (supply = count so far)
      if (mintOpts.maxSupply !== undefined && serial > mintOpts.maxSupply) throw onchainRefusal("onchain: edition sold out");
      const tokenId = `${att.archetype}#${serial}`;
      const receipt: MintReceipt = { tokenId, archetype: att.archetype, seed: att.seed, owner: att.subject, originOwner: att.subject, serial, supply, soulbound: mintOpts.soulbound ?? true, mintedAt: Date.now() };
      commit((ledger) => {
        ledger.counts[att.archetype] = serial;
        ledger.receipts[tokenId] = receipt; ledger.seeds[att.seed] = tokenId;
        ledger.provenance[tokenId] = [{ tokenId, sequence: 1, kind: "mint", from: null, to: att.subject, reason: "earned", occurredAt: receipt.mintedAt }];
      });
      return { ...receipt };
    },
    ownerOf: async (tokenId) => mem.receipts[tokenId]?.owner ?? null,
    isSeedUsed: async (seed) => Boolean(mem.seeds[seed]),
    ownedBy: async (owner) => Object.values(mem.receipts).filter((r) => r.owner === owner).map((r) => ({ ...r })),
    transfer: async (input) => {
      const previous = mem.transfers[input.settlementRef];
      if (previous) {
        if (previous.tokenId !== input.tokenId || previous.from !== input.from ||
            previous.to !== input.to || previous.reason !== input.reason)
          throw onchainRefusal("onchain: settlement reference already used for another transfer");
        return { ...previous };
      }
      const receipt = mem.receipts[input.tokenId];
      if (!receipt) throw onchainRefusal("onchain: token not found");
      if (receipt.soulbound) throw onchainRefusal("onchain: soulbound token cannot be transferred");
      if (receipt.owner !== input.from) throw onchainRefusal("onchain: transfer owner mismatch");
      if (input.from === input.to) throw onchainRefusal("onchain: cannot transfer to current owner");
      const transferredAt = Date.now();
      const result: TransferReceipt = { ...input, transferredAt };
      const history = [...(mem.provenance[input.tokenId] ?? [{ tokenId: input.tokenId, sequence: 1, kind: "mint" as const, from: null, to: receipt.originOwner ?? receipt.owner, reason: "earned" as const, occurredAt: receipt.mintedAt }])];
      history.push({ tokenId: input.tokenId, sequence: history.length + 1, kind: "transfer", from: input.from, to: input.to, reason: input.reason, settlementRef: input.settlementRef, occurredAt: transferredAt });
      commit((ledger) => {
        ledger.receipts[input.tokenId] = { ...receipt, owner: input.to, originOwner: receipt.originOwner ?? receipt.owner };
        ledger.provenance[input.tokenId] = history; ledger.transfers[input.settlementRef] = result;
      });
      return { ...result };
    },
    provenance: async (tokenId) => (mem.provenance[tokenId] ?? []).map((event) => ({ ...event }))
  };

  const randomness: RandomnessProvider = {
    id: "local",
    random: async (salt) => ({ value: BigInt(`0x${hashHex(salt)}`) })
  };

  return { wallet, attester, mint, randomness };
};
