"use server";

import { isDemoSession } from "@/lib/auth/server";
import { DEMO_REFUSAL } from "@/lib/demo";
import { refresh } from "next/cache";
import { z } from "zod";
import type { ActionResult } from "@/app/(app)/business/actions";
import { defaultDesign } from "@/lib/website/site/design";
import { designBrandTheme } from "@/lib/website/site/theme";
import { themeFacts } from "./theme-input";
import { getModel, getWebsiteDesignModel } from "@/lib/ai";
import {
  createMyDocument,
  getMyBusiness,
  getMyDetails,
  getMyWebsitePlan,
  listMyDocuments,
  listMyProducts,
  myAiKey,
  saveMyWebsitePlan,
  updateMyDocument,
  updateMyWebsitePlan,
} from "@/lib/data/my-business";
import { DETAILS, type DetailKey, displayDetail, looksLikeIdNumber } from "@/lib/details";
import { knownNumbers } from "@/lib/documents/business-plan";
import { writePdf } from "@/lib/documents/pdf-writer";
import { EMPTY_CONTENT } from "@/lib/documents/types";
import { OwnerFacingError } from "@/lib/errors";
import { claimConflicts } from "@/lib/website/claims";
import { copyFlags, copyOf, draftWebsite, factsMessage, websiteCopySchema } from "@/lib/website/content";
import { checkDomain, normalizeDomain } from "@/lib/website/domains";
import type { WebsiteContent } from "@/lib/website/types";
import { SNAPSTART_SITE } from "@/data/snapstart-site";
import { finishStands } from "@/lib/website/site/finish";
import { claimRecords } from "@/lib/website/site/check";
import { loadSite } from "./site-data";
import { runWorkflow } from "@/lib/workflow-runner";
import { optionsSummary, priceLabel } from "@/lib/rules/products";

const NO_BUSINESS = "Tell us about your business first.";

// Per owner, so the shared registry doesn't throttle everyone's checks
const RECHECK_AFTER_MS = 10 * 60_000;
const CHECK_WINDOW_MS = 2 * 60_000;
const CHECKS_PER_WINDOW = 8;
// Newest first, repeats included so they count
const MAX_CHECKS = 20;

// Asks the official .com/.net registry whether a web address is registered
export async function checkDomainAction(input: unknown): Promise<ActionResult> {
  if (await isDemoSession()) return DEMO_REFUSAL;
  const domain = typeof input === "string" ? normalizeDomain(input) : null;
  if (!domain) return { ok: false, message: "Type a web address ending in .com or .net, like yourbusiness.com. Letters, numbers and dashes only." };
  const age = (checkedAt: string) => Date.now() - Date.parse(checkedAt);
  const earlier = (await getMyWebsitePlan())?.domainChecks ?? [];
  if (earlier.some((each) => each.domain === domain && each.status !== "unknown" && age(each.checkedAt) < RECHECK_AFTER_MS)) {
    return { ok: true, value: null };
  }
  // A placeholder holds this check's place in the count, so checks sent at once can't all get through
  const placeholder = { domain, status: "unknown" as const, checkedAt: new Date().toISOString() };
  const reserved = await updateMyWebsitePlan((plan) => {
    const checks = plan?.domainChecks ?? [];
    if (checks.filter((each) => age(each.checkedAt) < CHECK_WINDOW_MS).length >= CHECKS_PER_WINDOW) return null;
    return { domainChecks: [placeholder, ...checks].slice(0, MAX_CHECKS) };
  });
  if (reserved === "no_business") return { ok: false, message: NO_BUSINESS };
  if (reserved === "unchanged") {
    return { ok: false, message: "You’ve checked a lot of addresses in the last couple of minutes. Wait a minute, then try again." };
  }
  const check = await checkDomain(domain);
  await updateMyWebsitePlan((plan) => ({
    domainChecks: (plan?.domainChecks ?? []).map((each) => (each.domain === domain && each.checkedAt === placeholder.checkedAt ? check : each)),
  }));
  refresh();
  return check.status === "unknown"
    ? { ok: false, message: "We couldn’t reach the registry just now. Try again in a minute." }
    : { ok: true, value: null };
}

export async function chooseDomainAction(input: unknown): Promise<ActionResult> {
  if (await isDemoSession()) return DEMO_REFUSAL;
  if (input === null) {
    if (!(await saveMyWebsitePlan({ domain: null }))) return { ok: false, message: NO_BUSINESS };
    refresh();
    return { ok: true, value: null };
  }
  const domain = typeof input === "string" ? normalizeDomain(input) : null;
  const plan = await getMyWebsitePlan();
  const check = plan?.domainChecks.find((each) => each.domain === domain);
  if (!domain || !check) return { ok: false, message: "Check the web address first." };
  if (check.status === "taken") return { ok: false, message: "Someone already owns that web address. Try another." };
  if (check.status !== "available") return { ok: false, message: "We couldn’t check that web address. Check it again first." };
  if (!(await saveMyWebsitePlan({ domain }))) return { ok: false, message: NO_BUSINESS };
  refresh();
  return { ok: true, value: null };
}

// Only what belongs on a public site; owner names, home addresses and tax choices stay out
const PUBLIC_DETAILS: DetailKey[] = ["business_email", "business_phone", "business_purpose"];

async function publicDetails() {
  return (await getMyDetails())
    .filter((detail) => PUBLIC_DETAILS.includes(detail.key))
    .map((detail) => ({ label: DETAILS[detail.key].label, value: displayDetail(detail.key, detail.value) }));
}

// Costs, funding, goals and help needed stay private
const PUBLIC_PLAN_ANSWERS = ["customers", "different", "prices"];

async function planAnswers(): Promise<Record<string, string>> {
  const plan = (await listMyDocuments()).find((doc) => doc.generatedKind === "business_plan");
  return Object.fromEntries(Object.entries(plan?.draft?.inputs ?? {}).filter(([key]) => PUBLIC_PLAN_ANSWERS.includes(key)));
}

// Selling prices only; what each product costs the owner stays out
async function siteProducts() {
  return (await listMyProducts()).map((product) => ({
    name: product.name,
    description: product.description,
    priceCents: product.priceCents,
    price: priceLabel(product),
    options: optionsSummary(product.options),
  }));
}

export async function draftWebsiteAction(): Promise<ActionResult> {
  if (await isDemoSession()) return DEMO_REFUSAL;
  const [business, plan] = await Promise.all([getMyBusiness(), getMyWebsitePlan()]);
  if (!business?.profile) return { ok: false, message: NO_BUSINESS };
  const profile = business.profile;

  const result = await runWorkflow("website_copy", null, async () => {
    const facts = { profile, details: await publicDetails(), planAnswers: await planAnswers(), products: await siteProducts() };
    const content = await draftWebsite(getModel(), facts, new Date(), await myAiKey());
    // New words need approving and finishing again
    if (!(await saveMyWebsitePlan({ content, contentApprovedAt: null, finished: null }))) throw new OwnerFacingError(NO_BUSINESS);
    if (!plan?.design?.theme) {
      const site = await loadSite();
      if (site) {
        const proposal = await designBrandTheme(getWebsiteDesignModel(), await themeFacts(site, "Create a complete website direction from my saved brand."), await myAiKey());
        const image = site.library.find((image) => image.id === proposal.heroId);
        await updateMyWebsitePlan((latest) => latest?.content?.generatedAt === content.generatedAt && !latest.design?.theme ? { design: { ...site.design, theme: proposal.theme, color: proposal.theme.accent, ...(image ? { heroImage: { photoId: image.photoId, versionId: image.id } } : {}) } } : null);
      }
    }
  });
  refresh();
  return result.ok ? { ok: true, value: null } : result;
}

export async function startWebsiteCopyAction(): Promise<ActionResult> {
  if (await isDemoSession()) return DEMO_REFUSAL;
  const [business, plan] = await Promise.all([getMyBusiness(), getMyWebsitePlan()]);
  if (!business?.profile) return { ok: false, message: NO_BUSINESS };
  if (plan?.content) return { ok: false, message: "Your website draft is ready to edit." };
  const content: WebsiteContent = {
    headline: (business.profile.name ?? "").slice(0, 80), subheadline: "", intro: "", about: "", offerings: [],
    howToBuy: "", contact: "", faq: [], seoTitle: (business.profile.name ?? "").slice(0, 60), seoDescription: "",
    flags: [], generatedAt: new Date().toISOString(), simulated: false,
  };
  const saved = await updateMyWebsitePlan((current) => current?.content ? null : { content, contentApprovedAt: null, finished: null });
  if (saved === "no_business") return { ok: false, message: NO_BUSINESS };
  refresh();
  return { ok: true, value: null };
}

// draftedAt: which draft the edits belong to, so a newer draft isn't overwritten
const saveSchema = z.object({ copy: websiteCopySchema, approve: z.boolean(), draftedAt: z.string().max(40) });

// The owner's edits. Approving also saves a printable copy of the words to Documents.
export async function saveWebsiteCopyAction(input: unknown): Promise<ActionResult> {
  if (await isDemoSession()) return DEMO_REFUSAL;
  const parsed = saveSchema.safeParse(input);
  if (!parsed.success) return { ok: false, message: "Some of the text is too long. Shorten it and try again." };
  const [business, plan] = await Promise.all([getMyBusiness(), getMyWebsitePlan()]);
  if (!business?.profile || !plan?.content) return { ok: false, message: "Draft your website words first." };
  const copy = copyOf(parsed.data.copy);
  if (looksLikeIdNumber(JSON.stringify(copy))) return { ok: false, message: "Leave Social Security and tax ID numbers off your website." };

  // A flagged number stays flagged until it's changed or removed
  const known = knownNumbers(
    factsMessage({ profile: business.profile, details: await publicDetails(), planAnswers: await planAnswers(), products: await siteProducts() }),
  );
  // Price and ordering claims that disagree with saved prices or answers wait for the owner to settle
  if (parsed.data.approve) {
    const site = await loadSite();
    const conflicts = site ? claimConflicts(copy, claimRecords({ ...site, content: { ...plan.content, ...copy } })) : [];
    if (conflicts.length) return { ok: false, message: `Before approving: ${conflicts.join(" ")}` };
  }
  const flags = copyFlags(copy, known).filter((flag) => plan.content!.flags.includes(flag));
  const now = new Date();
  const content = { ...plan.content, ...copy, flags };
  const approvedAt = parsed.data.approve ? now : null;
  // Checked again under the lock, so a draft made meanwhile isn't overwritten
  let problem = null as string | null;
  const saved = await updateMyWebsitePlan((latest) => {
    const before = latest?.content;
    if (!latest || before?.generatedAt !== parsed.data.draftedAt) problem = "Your words were drafted again since this page loaded. Reload the page to see them.";
    if (problem || !latest || !before) return null;
    // Changed or unapproved words need finishing again
    const stands = finishStands({ copy: copyOf(before), approved: Boolean(latest.contentApprovedAt), design: null }, { copy, approved: Boolean(approvedAt), design: null });
    return { content, contentApprovedAt: approvedAt, ...(stands ? {} : { finished: null }) };
  });
  if (saved === "no_business") return { ok: false, message: NO_BUSINESS };
  if (problem) return { ok: false, message: problem };
  // Approval stands only once the printable copy is in Documents
  if (approvedAt) {
    const pdf = await saveWebsitePdf(content, now);
    if (!pdf.ok) {
      await updateMyWebsitePlan((latest) => (latest?.contentApprovedAt?.getTime() === approvedAt.getTime() ? { contentApprovedAt: null } : null));
      refresh();
      return pdf;
    }
  }
  refresh();
  return { ok: true, value: null };
}

async function saveWebsitePdf(content: WebsiteContent, now: Date): Promise<ActionResult> {
  const bytes = await websitePdf(content, SNAPSTART_SITE.name, now);
  const title = `Website words${content.simulated ? " (practice)" : ""}`;
  const existing = (await listMyDocuments()).find((doc) => doc.generatedKind === "website_copy");
  if (existing) {
    const updated = await updateMyDocument(existing.id, { title, data: bytes, mimeType: "application/pdf" });
    return updated ? { ok: true, value: null } : { ok: false, message: "Your business wasn’t found. Reload the page and try again." };
  }
  const created = await createMyDocument({
    title,
    origin: "generated",
    generatedKind: "website_copy",
    mimeType: "application/pdf",
    data: bytes,
    sha256: null,
    content: EMPTY_CONTENT,
  });
  if (!created.ok) {
    return {
      ok: false,
      message:
        created.reason === "too_many" || created.reason === "too_large"
          ? "Your document library is full. Delete a document you don’t need, then approve again."
          : "Your business wasn’t found. Reload the page and try again.",
    };
  }
  return { ok: true, value: null };
}

async function websitePdf(content: WebsiteContent, siteName: string, now: Date) {
  return writePdf({
    title: "Your website words",
    subtitle: `Approved ${now.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" })} · for ${siteName}`,
    notice: content.simulated ? "Practice draft: written from your answers by SnapStart, not by the AI service." : undefined,
    blocks: [
      { heading: "Home page", paragraphs: [content.headline, content.subheadline, content.intro] },
      { heading: "About", paragraphs: [content.about] },
      { heading: "What we sell", entries: content.offerings.map((item) => ({ label: item.name, value: item.description })) },
      { heading: "How to buy", paragraphs: [content.howToBuy] },
      { heading: "Contact", paragraphs: [content.contact] },
      { heading: "Questions and answers", entries: content.faq.map((entry) => ({ label: entry.question, value: entry.answer })) },
      { heading: "Search results", entries: [{ label: "Title", value: content.seoTitle }, { label: "Description", value: content.seoDescription }] },
    ],
    footer: "Website words made with SnapStart",
  });
}

export async function buildWebsiteAction(): Promise<ActionResult> {
  if (await isDemoSession()) return DEMO_REFUSAL;
  const site = await loadSite();
  if (!site) return { ok: false, message: NO_BUSINESS };
  // Null until the first save creates the plan
  const revision = site.plan?.updatedAt.toISOString() ?? null;
  const result = await runWorkflow("website_copy", null, async () => {
    const designFacts = await themeFacts(site, "Build a complete, distinctive website for this business from the saved brand, real products and available images.");
    const facts = { profile: site.profile, details: await publicDetails(), planAnswers: await planAnswers(), products: await siteProducts(), brand: designFacts.brief };
    const content = await draftWebsite(getModel(), facts, new Date(), await myAiKey());
    const proposal = await designBrandTheme(getWebsiteDesignModel(), { ...designFacts, currentCopy: copyOf(content) }, await myAiKey());
    const copy = { ...content, ...(proposal.heroCopy ?? {}) };
    const image = site.library.find((image) => image.id === proposal.heroId);
    const design = { ...defaultDesign(proposal.theme.accent), theme: proposal.theme, heroImage: image ? { photoId: image.photoId, versionId: image.id } : null, showHero: Boolean(image) };
    let stale = false;
    const saved = await updateMyWebsitePlan((latest) => {
      if ((latest?.updatedAt.toISOString() ?? null) !== revision) { stale = true; return null; }
      return { content: copy, design, contentApprovedAt: null, finished: null };
    });
    if (saved === "no_business") throw new OwnerFacingError(NO_BUSINESS);
    if (stale) throw new OwnerFacingError("Your website changed while this draft was being built. Reload before trying again; your newer work has been kept.");
  });
  refresh();
  return result.ok ? { ok: true, value: null } : result;
}
