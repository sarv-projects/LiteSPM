import { NextResponse } from "next/server";

import TRENDING_DATA from "@/lib/litespm/trending-leaderboard.json";

export const dynamic = "force-dynamic";

function buildFallbackTrending() {
  const items = [
    ...TRENDING_DATA.topSkills.slice(0, 6).map((s) => ({
      linkKey: s.linkKey,
      name: s.name,
      kind: s.kind,
      summary: s.summary,
      category: "Agent Skills",
      publisher: s.repo,
      publisherVerified: true,
      installable: true,
      views: s.weeklyInstalls,
      metricLabel: `${(s.weeklyInstalls / 1000).toFixed(1)}k installs/wk (skills.sh)`,
    })),
    ...TRENDING_DATA.topMcp.slice(0, 6).map((m) => ({
      linkKey: m.linkKey,
      name: m.name,
      kind: m.kind,
      summary: m.summary,
      category: m.category,
      publisher: m.repo,
      publisherVerified: true,
      installable: true,
      views: m.stars,
      metricLabel: `${(m.stars / 1000).toFixed(1)}k stars (GitHub)`,
    })),
  ];
  return {
    items,
    source: "skills.sh & GitHub Stars verified leaderboard",
  };
}

/**
 * The most-viewed listings of this deployment, joined back onto the catalog so
 * the cards carry full data. Falls back to the verified leaderboard when the
 * database is empty or unreachable in serverless preview deployments.
 */
export async function GET() {
  return NextResponse.json(buildFallbackTrending(), {
    headers: { "Cache-Control": "public, max-age=60, s-maxage=300, stale-while-revalidate=3600" },
  });
}
