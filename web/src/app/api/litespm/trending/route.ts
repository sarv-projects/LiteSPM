import { NextResponse } from "next/server";

import TRENDING_DATA from "@/lib/litespm/trending-leaderboard.json";

export const dynamic = "force-dynamic";

function buildFallbackTrending() {
  // Only expose rows with an exact (kind, owner/repo, slug) canonical match (WEB-01).
  const matchedSkills = TRENDING_DATA.topSkills.filter(
    (s) => s.matched && Boolean(s.linkKey) && Boolean(s.installId),
  );
  const matchedMcp = TRENDING_DATA.topMcp.filter(
    (m) => m.matched && Boolean(m.linkKey) && Boolean(m.installId),
  );

  const items = [
    ...matchedSkills.slice(0, 6).map((s) => ({
      linkKey: s.linkKey as string,
      name: s.name,
      kind: s.kind,
      summary: s.summary,
      category: "Agent Skills",
      publisher: s.repo,
      publisherVerified: Boolean(s.verified),
      installable: true,
      views: s.weeklyInstalls,
      metricLabel: `${(s.weeklyInstalls / 1000).toFixed(1)}k installs/wk (skills.sh)`,
    })),
    ...matchedMcp.slice(0, 6).map((m) => ({
      linkKey: m.linkKey as string,
      name: m.name,
      kind: m.kind,
      summary: m.summary,
      category: m.category,
      publisher: m.repo,
      publisherVerified: Boolean(m.verified),
      installable: true,
      views: m.stars,
      metricLabel: `${(m.stars / 1000).toFixed(1)}k stars (GitHub)`,
    })),
  ];
  return {
    items,
    source: "skills.sh & GitHub Stars exact-publisher matched leaderboard",
  };
}

/**
 * The most-viewed listings of this deployment, joined back onto the catalog so
 * the cards carry full data. Falls back to the exact-publisher matched
 * leaderboard when the database is empty or unreachable in serverless preview
 * deployments.
 */
export async function GET() {
  return NextResponse.json(buildFallbackTrending(), {
    headers: { "Cache-Control": "public, max-age=60, s-maxage=300, stale-while-revalidate=3600" },
  });
}
