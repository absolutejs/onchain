import { afterEach, beforeEach, expect, test } from "bun:test";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createOnchain, localAdapter, onchainRefusal, type OnchainAdapters } from "../src/index";
import { clearOnchainHealthLog, createOnchainHealthChecks } from "../src/health";
import { onchainCounts, onchainHealthEvents } from "../src/healthLog";

const events = () => onchainHealthEvents("adapters").map(({ key, kind }) => [key, kind]);
const check = async () => {
  const [found] = createOnchainHealthChecks({ graceMs: 0 });
  if (!found) throw new Error("no check");
  return found.check();
};
const claim = { seed: "seed-1", fact: "github:commit:acme/app@abc1234", archetype: "crate", maxSupply: 1 };
let dir = "";
beforeEach(() => {
  clearOnchainHealthLog();
  dir = mkdtempSync(join(tmpdir(), "onchain-health-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

test("each step is recorded per adapter; a refusal counts as the adapter working", async () => {
  const oc = createOnchain(localAdapter());
  await oc.claim("alice", claim);
  await expect(oc.claim("bob", claim)).rejects.toThrow("already claimed");
  expect(events()).toEqual([
    ["read:local", "success"],
    ["wallet:local", "success"],
    ["attest:local", "success"],
    ["mint:local", "success"],
  ]);
  expect(onchainCounts("adapters", "read:local", 0)).toEqual({ failed: 0, ok: 2 });
  expect((await check()).status).toBe("pass");
});

test("an adapter that isn't configured fails at once, naming nothing private", async () => {
  const local = localAdapter();
  const adapters: OnchainAdapters = {
    ...local,
    wallet: {
      id: "base",
      ensureWallet: async () => {
        throw Object.assign(new Error("PRIVATE wallet not configured"), { onchainFailure: "configuration" });
      },
      addressFor: async () => null,
    },
  };
  await expect(createOnchain(adapters).claim("alice", claim)).rejects.toThrow();
  const result = await check();
  expect(result.status).toBe("fail");
  expect(result.message).toBe("On-chain steps failed: it isn't configured");
  expect(result.observed?.failing).toEqual(["wallet:base"]);
  expect(JSON.stringify(result)).not.toMatch(/PRIVATE|alice|seed-1|acme/);
});

test("an adapter's own refusal isn't a failure", async () => {
  const local = localAdapter();
  const adapters: OnchainAdapters = {
    ...local,
    attester: { ...local.attester, id: "strict", attest: async () => { throw onchainRefusal("fact doesn't check out"); } },
  };
  await expect(createOnchain(adapters).claim("alice", claim)).rejects.toThrow("fact doesn't check out");
  expect(events()).toContainEqual(["attest:strict", "success"]);
});

test("a corrupt ledger refuses to start instead of starting over it", () => {
  const file = join(dir, "ledger.json");
  writeFileSync(file, "{ not json");
  expect(() => localAdapter({ file })).toThrow("isn't valid JSON");
  expect(readFileSync(file, "utf8")).toBe("{ not json");
});

test("a missing ledger starts empty and keeps what it mints", async () => {
  const file = join(dir, "nested", "ledger.json");
  await createOnchain(localAdapter({ file })).claim("alice", claim);
  expect(await createOnchain(localAdapter({ file })).owns("seed-1")).toBe(true);
});

test("a mint that can't be saved fails, and isn't kept in memory", async () => {
  if (process.getuid?.() === 0) return; // root ignores the read-only directory
  const file = join(dir, "ledger.json");
  const oc = createOnchain(localAdapter({ file }));
  chmodSync(dir, 0o500);
  try {
    await expect(oc.claim("alice", claim)).rejects.toThrow();
    expect(await oc.owns("seed-1")).toBe(false);
    const mint = events().find(([key]) => key === "mint:local");
    expect(mint?.[1]).toBeDefined();
    expect(mint?.[1]).not.toBe("success");
  } finally {
    chmodSync(dir, 0o700);
  }
});
