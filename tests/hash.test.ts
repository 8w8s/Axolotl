import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { hashConfig, sha256, stableJson } from "../src/core/hash.js";

describe("hashing", () => {
  it("matches standard SHA-256 vectors", () => {
    expect(sha256("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    expect(sha256("")).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
  });

  it("matches Node across block boundaries and Unicode", () => {
    for (const value of ["a".repeat(55), "a".repeat(56), "a".repeat(64), "a".repeat(1000), "axolotl-\u0000-\ud83d\ude00"]) {
      expect(sha256(value)).toBe(createHash("sha256").update(value, "utf8").digest("hex"));
    }
  });

  it("hashes object keys in stable order", () => {
    expect(stableJson({ b: [2, 3], a: 1 })).toBe('{"a":1,"b":[2,3]}');
    expect(hashConfig({ b: 2, a: 1 })).toBe(hashConfig({ a: 1, b: 2 }));
  });
});
