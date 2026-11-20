import { describe, expect, it } from "vitest";
import { findPendingMigrations } from "../../scripts/check-migrations.mjs";

const entries = [
  { tag: "0000_init", when: 1000 },
  { tag: "0001_next", when: 2000 },
  { tag: "0002_last", when: 3000 },
];

describe("findPendingMigrations", () => {
  it("reports nothing when every migration is applied", () => {
    expect(findPendingMigrations(entries, ["1000", "2000", "3000"])).toEqual({ pending: [], unknown: [] });
  });

  it("lists the migration newer than the last applied one", () => {
    expect(findPendingMigrations(entries, [1000, 2000]).pending).toEqual(["0002_last"]);
  });

  it("treats an empty or missing table as nothing applied", () => {
    expect(findPendingMigrations(entries, []).pending).toEqual(["0000_init", "0001_next", "0002_last"]);
  });

  it("follows drizzle: only the newest applied created_at counts", () => {
    expect(findPendingMigrations(entries, [1000, 3000]).pending).toEqual([]);
  });

  it("flags applied rows the journal does not know", () => {
    expect(findPendingMigrations(entries, [1000, 2000, 3000, 4000])).toEqual({ pending: [], unknown: [4000] });
    expect(findPendingMigrations(entries, [1000, 1500])).toEqual({ pending: ["0001_next", "0002_last"], unknown: [1500] });
  });

  it("ignores null created_at rows", () => {
    expect(findPendingMigrations(entries, [null, 1000]).pending).toEqual(["0001_next", "0002_last"]);
  });
});
