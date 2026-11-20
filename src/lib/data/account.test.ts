import { eq, sql } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import * as schema from "@/db/schema";
import { createAuth } from "@/lib/auth/config";
import { passwordMatches } from "@/lib/auth/password-check";
import { createTestDb } from "@/test/db";
import { testProfile } from "@/test/fixtures";
import { deleteAccountForOwner, renameOwner } from "./account";

type TestDb = Awaited<ReturnType<typeof createTestDb>>;
let db: TestDb;

// Shared by every owner, so deleting one owner leaves them alone
const SHARED_TABLES = ["search_cache", "rate_limits", "verifications"];

const bytes = (text: string) => new TextEncoder().encode(text);
const fileFields = (owner: string) => ({ mimeType: "image/png", byteSize: 4, width: 1, height: 1, data: bytes(`${owner}-file`) });

// One or more rows in every kind of owner table, file bytes included
async function seedOwner(db: TestDb, owner: string) {
  await db.insert(schema.users).values({ id: owner, name: `Owner ${owner}`, email: `${owner}@example.test` });
  await db.insert(schema.sessions).values({ token: `${owner}-token`, userId: owner, expiresAt: new Date(Date.now() + 60_000) });
  await db.insert(schema.accounts).values({ accountId: owner, providerId: "credential", userId: owner, password: "hash" });
  await db.insert(schema.verifications).values({ identifier: `reset-password:${owner}`, value: owner, expiresAt: new Date(Date.now() + 60_000) });
  await db.insert(schema.aiRequests).values({ userId: owner });
  await db.insert(schema.intakeDrafts).values({ userId: owner, mode: "edit", answers: {} as never, step: "owners" });
  const [business] = await db.insert(schema.businesses).values({ ownerId: owner, profile: testProfile() }).returning();
  const businessId = business.id;

  const [document] = await db
    .insert(schema.documents)
    .values({ businessId, title: "Lease", origin: "upload", mimeType: "application/pdf", byteSize: 4, data: bytes(`${owner}-pdf`), content: {} as never })
    .returning();
  await db.insert(schema.customerMessages).values({ businessId, sourceKey: "m1", source: "email", subject: "Order", documentId: document.id });
  await db.insert(schema.brandLibraryFiles).values({ businessId, group: "logos", title: "Logo", sha256: "x", ...fileFields(owner) });

  const [photo] = await db.insert(schema.productPhotos).values({ businessId, title: "Cake", sha256: "x", ...fileFields(owner) }).returning();
  await db.insert(schema.productPhotoVersions).values({
    photoId: photo.id, number: 1, look: "studio", crop: "square", instruction: "i", model: "m", simulated: true, requestKey: "r1", ...fileFields(owner),
  });

  const [product] = await db.insert(schema.products).values({ businessId, name: "Cookie" }).returning();
  await db.insert(schema.productPictures).values({ businessId, productId: product.id, prompt: "p", model: "m", simulated: true, requestKey: "r1", ...fileFields(owner) });
  const [order] = await db.insert(schema.orders).values({ businessId, customerName: "Pat", fulfillment: "pickup" }).returning();
  await db.insert(schema.orderLines).values({ orderId: order.id, productId: product.id, quantity: 1 });
  await db.insert(schema.stockMovements).values({ productId: product.id, orderId: order.id, delta: -1, reason: "sold" });
  await db.insert(schema.orderEvents).values({ orderId: order.id, actor: "owner", summary: "Made" });

  const [round] = await db.insert(schema.brandRounds).values({ businessId, requestKey: "r1", brief: {} as never, model: "m", simulated: true }).returning();
  const [concept] = await db.insert(schema.brandConcepts).values({ roundId: round.id, businessId, position: 0, concept: {} as never }).returning();
  await db.insert(schema.brandAssets).values({ businessId, kind: "logo", conceptId: concept.id, prompt: "p", model: "m", simulated: true, requestKey: "r1", ...fileFields(owner) });
  await db.insert(schema.journeyMarks).values({ businessId, key: "logo" });
  return businessId;
}

async function publicTables(db: TestDb): Promise<string[]> {
  const result = await db.execute(sql`select tablename from pg_tables where schemaname = 'public' order by tablename`);
  return (result.rows as { tablename: string }[]).map((row) => row.tablename);
}

async function rowCounts(db: TestDb): Promise<Record<string, number>> {
  const counts: Record<string, number> = {};
  for (const table of await publicTables(db)) {
    const result = await db.execute(sql`select count(*)::int as n from ${sql.identifier(table)}`);
    counts[table] = (result.rows[0] as { n: number }).n;
  }
  return counts;
}

beforeEach(async () => {
  db = await createTestDb();
});

describe("deleting an account", () => {
  it("removes every row the owner has and leaves another owner's untouched", async () => {
    await seedOwner(db, "owner-b");
    const before = await rowCounts(db);
    await seedOwner(db, "owner-a");
    const seeded = await rowCounts(db);

    expect(await deleteAccountForOwner(db, "owner-a")).toBe(true);

    // Every table seeding touched grew, so each one's removal is checked
    const touched = Object.keys(seeded).filter((table) => seeded[table] > before[table]);
    expect(touched.length).toBeGreaterThan(20);
    expect(await rowCounts(db)).toEqual(before);
    expect(await db.select().from(schema.users).where(eq(schema.users.id, "owner-a"))).toEqual([]);
    const [other] = await db.select().from(schema.documents);
    expect(new TextDecoder().decode(other.data!)).toBe("owner-b-pdf");
  });

  it("is false for an owner that doesn't exist", async () => {
    expect(await deleteAccountForOwner(db, "nobody")).toBe(false);
  });

  // Catches a new table that would outlive its owner
  it("reaches every owner table through required cascading links", async () => {
    const result = await db.execute(sql`
      select c.conrelid::regclass::text as child, c.confrelid::regclass::text as parent, c.confdeltype as action, bool_and(a.attnotnull) as required
      from pg_constraint c join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any (c.conkey)
      where c.contype = 'f' group by 1, 2, 3`);
    const links = result.rows as { child: string; parent: string; action: string; required: boolean }[];
    const removed = new Set(["users"]);
    for (let grew = true; grew; ) {
      grew = false;
      for (const link of links) {
        if (!removed.has(link.child) && removed.has(link.parent) && link.action === "c" && link.required) {
          removed.add(link.child);
          grew = true;
        }
      }
    }
    const left = (await publicTables(db)).filter((table) => !removed.has(table) && !SHARED_TABLES.includes(table));
    expect(left).toEqual([]);
  });
});

describe("renaming", () => {
  beforeEach(async () => {
    await db.insert(schema.users).values({ id: "owner-a", name: "Owner A", email: "a@example.test" });
  });

  it("saves a trimmed name", async () => {
    expect(await renameOwner(db, "owner-a", "  Pat Lee  ")).toBe(true);
    const [row] = await db.select().from(schema.users);
    expect(row.name).toBe("Pat Lee");
  });

  it.each([["an empty name", "   "], ["a name over 100 characters", "x".repeat(101)], ["a non-string", 42]])("refuses %s", async (_label, name) => {
    expect(await renameOwner(db, "owner-a", name)).toBe(false);
    const [row] = await db.select().from(schema.users);
    expect(row.name).toBe("Owner A");
  });
});

describe("password check", () => {
  const SETTINGS = { secret: "test-secret-that-is-at-least-thirty-two-chars", baseURL: "http://localhost:3000" };

  it("accepts only the owner's own password", async () => {
    const auth = createAuth(db, SETTINGS);
    const { user } = await auth.api.signUpEmail({ body: { name: "Pat", email: "pat@example.test", password: "correct horse battery" } });
    expect(await passwordMatches(auth, user.id, "correct horse battery")).toBe(true);
    expect(await passwordMatches(auth, user.id, "not the password")).toBe(false);
    expect(await passwordMatches(auth, user.id, "")).toBe(false);
    expect(await passwordMatches(auth, "someone-else", "correct horse battery")).toBe(false);
  });
});
