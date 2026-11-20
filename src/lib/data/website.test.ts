import { beforeEach, describe, expect, it } from "vitest";
import { createTestDb } from "@/test/db";
import { seedOwners } from "@/test/fixtures";
import { getWebsitePlanForOwner, saveWebsitePlanForOwner, updateWebsitePlanForOwner } from "./website";

type TestDb = Awaited<ReturnType<typeof createTestDb>>;

describe("website plan data access", () => {
  let db: TestDb;
  beforeEach(async () => {
    db = await createTestDb();
    await seedOwners(db);
  });

  it("creates the plan on first save, then updates only what changed", async () => {
    expect(await getWebsitePlanForOwner(db, "owner-a")).toBeNull();
    expect(await saveWebsitePlanForOwner(db, "owner-a", { domain: "risebakery.com" })).toBe(true);
    expect(await saveWebsitePlanForOwner(db, "owner-a", { contentApprovedAt: null })).toBe(true);
    expect(await getWebsitePlanForOwner(db, "owner-a")).toMatchObject({ domain: "risebakery.com", domainChecks: [], content: null });
  });

  it("merges updates made at the same time", async () => {
    await Promise.all(
      ["a", "b", "c"].map((key) =>
        updateWebsitePlanForOwner(db, "owner-a", (plan) => ({ domainChecks: [...(plan?.domainChecks ?? []), { domain: `${key}.com`, status: "available" as const, checkedAt: "2026-10-29T12:00:00Z" }] })),
      ),
    );
    expect((await getWebsitePlanForOwner(db, "owner-a"))?.domainChecks.map((check) => check.domain).toSorted()).toEqual(["a.com", "b.com", "c.com"]);
  });

  it("leaves the plan alone when the update says so", async () => {
    await saveWebsitePlanForOwner(db, "owner-a", { domain: "risebakery.com" });
    expect(await updateWebsitePlanForOwner(db, "owner-a", () => null)).toBe("unchanged");
    expect(await updateWebsitePlanForOwner(db, "nobody", () => ({ domain: "other.com" }))).toBe("no_business");
    expect((await getWebsitePlanForOwner(db, "owner-a"))?.domain).toBe("risebakery.com");
  });

  it("keeps each owner's plan to themselves", async () => {
    await saveWebsitePlanForOwner(db, "owner-a", { domain: "risebakery.com" });
    expect(await getWebsitePlanForOwner(db, "owner-b")).toBeNull();
    expect(await saveWebsitePlanForOwner(db, "nobody", { domain: "risebakery.com" })).toBe(false);
  });

  it("keeps the demo finish with the owner's plan", async () => {
    const finished = { at: "2026-10-29T12:00:00Z", signature: "abc" };
    await saveWebsitePlanForOwner(db, "owner-a", { finished });
    expect(await getWebsitePlanForOwner(db, "owner-a")).toMatchObject({ finished });
    expect(await getWebsitePlanForOwner(db, "owner-b")).toBeNull();
  });
});
