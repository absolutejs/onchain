import { describe, expect, test } from "bun:test";
import { Type } from "typebox";
import { manifest } from "../src/manifest";

describe("manifest schemas are typebox 1.x", () => {
  test("settings is a typebox 1.x object schema", () => {
    expect(Type.IsObject(manifest.settings)).toBe(true);
  });

  for (const [name, tool] of Object.entries(manifest.tools ?? {})) {
    test(`tool ${name} input is a typebox 1.x object or union schema`, () => {
      expect({
        name,
        typebox1: Type.IsObject(tool.input) || Type.IsUnion(tool.input),
      }).toEqual({ name, typebox1: true });
    });
  }

  for (const implementation of manifest.implements ?? []) {
    test(`implementation ${implementation.factory} settings is a typebox 1.x object schema`, () => {
      expect(Type.IsObject(implementation.settings)).toBe(true);
    });
  }
});
