import { NextResponse } from "next/server";
import path from "node:path";
import { readLocalOrAssetBytes } from "@/server/litespm/assets";

export async function GET() {
  let content = "";
  try {
    const bytes = await readLocalOrAssetBytes("install.ps1", [
      path.join(process.cwd(), "public", "install.ps1"),
    ]);
    if (bytes) content = bytes.toString("utf8").replace(/^\uFEFF/, "");
  } catch {
    /* retain explicit 500 response */
  }

  if (!content) {
    return new NextResponse("Write-Error 'LiteSPM installer temporarily unavailable'; exit 1\n", {
      status: 500,
      headers: {
        "Content-Type": "text/plain",
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  }

  return new NextResponse(content, {
    status: 200,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Content-Security-Policy": "default-src 'none'",
      "Strict-Transport-Security": "max-age=63072000; includeSubDomains; preload",
      "X-Frame-Options": "SAMEORIGIN",
      "Referrer-Policy": "strict-origin-when-cross-origin",
      "Cache-Control": "public, max-age=300, stale-while-revalidate=86400",
      "Access-Control-Allow-Origin": "*",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
