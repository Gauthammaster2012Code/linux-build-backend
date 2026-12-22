import { describe, expect, it } from "vitest";
import { parseInventory, parseTimings, releaseDigests } from "../src/manifest";

describe("artifact evidence", () => {
  it.each(["", "git\t\tamd64", "git\t1.0\tarm64", "git\t1.0", "git\t1.0\tall\ngit\t1.1\tamd64"])(
    "refuses malformed, incompatible or ambiguous installed records %j",
    (row) => expect(() => parseInventory(row)).toThrow(/inventory/),
  );

  it("keeps release identities without retaining local paths", () => {
    const sha256 = "e".repeat(64);
    expect(releaseDigests(sha256 + "  /tmp/build/var/lib/apt/lists/example_InRelease\n")).toEqual([{ file: "example_InRelease", sha256 }]);
    expect(() => releaseDigests("truncated")).toThrow(/digest/);
  });

  it("retains finite, nonnegative measurements", () => {
    expect(parseTimings("cacheHit\t1\nresolveSeconds\t0.4\ninstallSeconds\t-1\ninvalid\t99\n")).toEqual({ cacheHit: 1, resolveSeconds: 0.4 });
  });
});
