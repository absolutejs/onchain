// Source only. Never execute application code or include option values.
const from = "@absolutejs/onchain";
const targets = [
  { from, name: "localAdapter" },
  {
    from,
    name: "createOnchain",
    methods: ["claim", "inventory", "owns", "transfer", "provenance"],
  },
  { from, name: "edition" },
  { from: from + "/health", name: "createOnchainHealthChecks" },
];
function inspectOnchain(r, { absent, unknown }) {
  const { call: c, get, errors, pending, warnings } = r;
  function check(i, k, valid, label, optional = false) {
    const value = c.argumentLiteral(i, k);
    if (optional && value === absent) return;
    if (value === unknown && c.argumentField(i, k).callback === unknown)
      pending.add(k);
    else if (!valid(value)) errors.add("Provide " + label + " for " + k);
  }
  const text = (v) => typeof v === "string" && v.trim().length > 0;
  const identifier = (i, name) => {
    const v = c.argumentLiteral(i);
    if (v === unknown) pending.add(name);
    else if (!text(v)) errors.add("Provide nonblank " + name);
  };
  if (c.method) {
    if (c.method === "transfer") {
      identifier(0, "fromUserId");
      identifier(1, "toUserId");
      if (
        text(c.argumentLiteral(0)) &&
        c.argumentLiteral(0) === c.argumentLiteral(1)
      )
        errors.add("Transfer to a different user");
      for (const key of ["settlementRef", "tokenId"])
        check(2, key, text, "nonblank text");
      check(
        2,
        "reason",
        (v) => ["sale", "trade", "gift", "recovery"].includes(v),
        "a supported transfer reason",
      );
    } else if (c.method === "claim") {
      identifier(0, "userId");
      for (const key of ["seed", "fact", "archetype"])
        check(1, key, text, "nonblank text");
      check(
        1,
        "maxSupply",
        (v) => Number.isSafeInteger(v) && v > 0,
        "a positive safe integer",
        true,
      );
      check(1, "soulbound", (v) => typeof v === "boolean", "a boolean", true);
    } else
      identifier(
        0,
        { owns: "seed", inventory: "userId", provenance: "tokenId" }[c.method],
      );
    return;
  }
  switch (c.name) {
    case "localAdapter":
      for (const key of ["file", "attesterKey"])
        check(0, key, text, "nonblank text", true);
      if (r.prod) {
        warnings.add(
          "The local adapter trusts caller facts. Use independent verification for production claims",
        );
        if (text(get("attesterKey")))
          warnings.add("Keep attesterKey out of source");
      }
      break;
    case "createOnchain": {
      const f = c.argumentAdapters(0, false)?.[0];
      if (
        (f?.from === from && f.name === "localAdapter") ||
        (f?.from === "@absolutejs/onchain-base" && f.name === "baseAdapter")
      )
        break;
      for (const [name, methods] of Object.entries({
        wallet: ["addressFor", "ensureWallet"],
        mint: ["mint", "ownerOf", "ownedBy", "isSeedUsed"],
        attester: ["attest", "verify"],
        randomness: ["random"],
      })) {
        if (name === "randomness" && get(name) === absent) continue;
        if (r.object(name)) {
          r.text(name + ".id");
          for (const method of methods) r.callback(name + "." + method);
          if (name === "mint")
            for (const method of ["transfer", "provenance"])
              r.callback("mint." + method, true);
        }
      }
      break;
    }
    case "edition":
      for (const key of ["serial", "supply"]) {
        r.required(key);
        r.limit(key);
      }
      if (
        typeof get("serial") === "number" &&
        typeof get("supply") === "number" &&
        get("serial") > get("supply")
      )
        errors.add("Keep serial within supply");
      break;
    case "createOnchainHealthChecks":
      r.optionalText("group");
      r.callback("now", true);
      r.limit("failAfter");
      r.limit("windowMs");
      r.limit("graceMs", 0);
      if (get("exclude") !== absent) {
        const items = c.members("exclude", "list");
        if (items)
          for (const item of items) {
            const name = item.literal("$self");
            if (name === unknown) pending.add("exclude");
            else if (name !== "onchain_adapters")
              errors.add("Use a known Onchain health check in exclude");
          }
        else if (get("exclude") === unknown) pending.add("exclude");
        else errors.add("Use a list for exclude");
      }
  }
}
export default {
  contract: 1,
  check(context) {
    if (!context.reviewSource)
      return [
        {
          id: "source",
          label: "onchain diagnostics",
          status: "skip",
          detail: "Use Doctor 0.147.0 or later for package source checks.",
        },
      ];
    return context.reviewSource(targets, inspectOnchain);
  },
};
