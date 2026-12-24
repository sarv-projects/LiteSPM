import { NextRequest, NextResponse } from "next/server";

import { getPackageDetail } from "@/server/litespm/package-detail";

export const dynamic = "force-dynamic";

const PKG_ISOLATE_CACHE = new Map<string, { ts: number; body: unknown }>();
const PKG_ISOLATE_TTL_MS = 10 * 60_000;

export async function GET(request: NextRequest, ctx: { params: Promise<{ key: string }> }) {
  const cfCaches = (globalThis as unknown as { caches?: { default?: Cache } }).caches?.default;
  const cacheKey = new Request(request.url, { method: "GET" });
  if (cfCaches) {
    try {
      const cached = await cfCaches.match(cacheKey);
      if (cached) return cached;
    } catch {
      // Edge cache unavailable in local dev or workers.dev; continue.
    }
  }

  try {
    const { key } = await ctx.params;
    const hit = PKG_ISOLATE_CACHE.get(key);
    if (hit && Date.now() - hit.ts < PKG_ISOLATE_TTL_MS) {
      return NextResponse.json(hit.body, {
        headers: { "Cache-Control": "public, max-age=300, s-maxage=86400, stale-while-revalidate=604800" },
      });
    }

    const response = await getPackageDetail(key);
    if (!response.found) {
      return NextResponse.json(
        { found: false },
        { status: 404, headers: { "Cache-Control": "public, max-age=60, s-maxage=600" } },
      );
    }

    if (PKG_ISOLATE_CACHE.size >= 150) {
      const oldest = PKG_ISOLATE_CACHE.keys().next().value;
      if (oldest !== undefined) PKG_ISOLATE_CACHE.delete(oldest);
    }
    PKG_ISOLATE_CACHE.set(key, { ts: Date.now(), body: response });

    const res = NextResponse.json(response, {
      headers: { "Cache-Control": "public, max-age=300, s-maxage=86400, stale-while-revalidate=604800" },
    });
    if (cfCaches) {
      try {
        await cfCaches.put(cacheKey, res.clone());
      } catch {
        // Ignore cache write errors.
      }
    }
    return res;
  } catch (error) {
    console.error("litespm package failed", error);
    const msg = error instanceof Error ? error.message : String(error);
    if (msg.includes("D1_ERROR") || msg.includes("row read limit")) {
      return NextResponse.json(
        { error: "Catalog temporarily hit the daily database read quota. Please retry shortly." },
        { status: 503, headers: { "Retry-After": "60" } },
      );
    }
    return NextResponse.json({ error: "Failed to load the package" }, { status: 500 });
  }
}
