import { unstable_doesMiddlewareMatch as doesProxyMatch } from "next/experimental/testing/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { config } from "@/proxy";
import robots from "./robots";
import sitemap from "./sitemap";

afterEach(() => vi.unstubAllEnvs());

describe("robots and sitemap", () => {
  it("allows only the public pages", () => {
    vi.stubEnv("BETTER_AUTH_URL", "https://app.example.com/");
    const { rules, sitemap: map } = robots();
    expect(rules).toEqual({ userAgent: "*", allow: ["/login$", "/signup$", "/demo$"], disallow: "/" });
    expect(map).toBe("https://app.example.com/sitemap.xml");
  });

  it("lists absolute public URLs, falling back to Vercel's address", () => {
    vi.stubEnv("BETTER_AUTH_URL", "");
    vi.stubEnv("VERCEL_PROJECT_PRODUCTION_URL", "snap.example.com");
    expect(sitemap().map((entry) => entry.url)).toEqual([
      "https://snap.example.com/login",
      "https://snap.example.com/signup",
      "https://snap.example.com/demo",
    ]);
  });

  it("keeps the proxy off robots, sitemap and the health check only", () => {
    const matches = (url: string) => doesProxyMatch({ config, url });
    expect(matches("/robots.txt")).toBe(false);
    expect(matches("/sitemap.xml")).toBe(false);
    expect(matches("/api/health")).toBe(false);
    expect(matches("/api/healthz")).toBe(true);
    expect(matches("/dashboard")).toBe(true);
  });
});
