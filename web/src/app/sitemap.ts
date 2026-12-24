import type { MetadataRoute } from "next";
import { availabilityOf } from "@/server/litespm/availability";
import { getD1, isCloudflareWorkersRuntime, readPrecomputedJson } from "@/server/litespm/d1-catalog";
import { getDataset } from "@/server/litespm/dataset";
import { HOSTS } from "@/server/litespm/hosts";

export const revalidate = 3600;

const SITE_ORIGIN = process.env.NEXT_PUBLIC_SITE_ORIGIN || "https://litespm-web.sarveshbh-2022.workers.dev";

const DOC_SECTIONS = [
  "introduction",
  "glossary",
  "getting-started",
  "commands",
  "install-flow",
  "hosts",
  "in-agent-marketplace",
  "agent-compatibility",
  "security",
  "methodology",
  "publishing",
  "troubleshooting",
];

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const baseUrl = SITE_ORIGIN;
  const useWorkers = isCloudflareWorkersRuntime();
  let releaseDate = new Date();

  if (!useWorkers) {
    try {
      const ds = await getDataset();
      if (ds.release?.createdAt) {
        const parsed = new Date(ds.release.createdAt);
        if (!Number.isNaN(parsed.getTime())) releaseDate = parsed;
      }
    } catch {}
  } else {
    try {
      const meta = await readPrecomputedJson<{ release?: { createdAt?: string } }>("meta.json");
      if (meta?.release?.createdAt) {
        const parsed = new Date(meta.release.createdAt);
        if (!Number.isNaN(parsed.getTime())) releaseDate = parsed;
      }
    } catch {}
  }

  // Core primary routes
  const routes: MetadataRoute.Sitemap = [
    {
      url: `${baseUrl}/`,
      lastModified: releaseDate,
      changeFrequency: "daily",
      priority: 1.0,
    },
    {
      url: `${baseUrl}/marketplace`,
      lastModified: releaseDate,
      changeFrequency: "daily",
      priority: 0.9,
    },
    {
      url: `${baseUrl}/bundles`,
      lastModified: releaseDate,
      changeFrequency: "weekly",
      priority: 0.8,
    },
    {
      url: `${baseUrl}/agents`,
      lastModified: releaseDate,
      changeFrequency: "weekly",
      priority: 0.8,
    },
    {
      url: `${baseUrl}/docs`,
      lastModified: releaseDate,
      changeFrequency: "weekly",
      priority: 0.8,
    },
    {
      url: `${baseUrl}/insights`,
      lastModified: releaseDate,
      changeFrequency: "weekly",
      priority: 0.7,
    },
    {
      url: `${baseUrl}/compare`,
      lastModified: releaseDate,
      changeFrequency: "weekly",
      priority: 0.7,
    },
    {
      url: `${baseUrl}/publish`,
      lastModified: releaseDate,
      changeFrequency: "monthly",
      priority: 0.5,
    },
  ];

  // Documentation sections are real, linkable pages.
  for (const id of DOC_SECTIONS) {
    routes.push({
      url: `${baseUrl}/docs/${id}`,
      lastModified: releaseDate,
      changeFrequency: "weekly",
      priority: 0.6,
    });
  }

  try {
    if (useWorkers) {
      const hostsJson = await readPrecomputedJson<{ hosts?: Array<{ id: string }> }>("hosts.json").catch(() => null);
      const workerHosts = hostsJson?.hosts?.length ? hostsJson.hosts : HOSTS;
      for (const host of workerHosts) {
        routes.push({
          url: `${baseUrl}/agent/${encodeURIComponent(host.id)}`,
          lastModified: releaseDate,
          changeFrequency: "weekly",
          priority: 0.7,
        });
      }

      // Read precomputed top 5,000 installable package keys from static assets (0 D1 reads).
      const prePackages = await readPrecomputedJson<string[]>("sitemap-packages.json").catch(() => null);
      if (prePackages && prePackages.length > 0) {
        for (const key of prePackages) {
          routes.push({
            url: `${baseUrl}/package/${encodeURIComponent(key).replace(/%3A/g, ":")}`,
            lastModified: releaseDate,
            changeFrequency: "weekly",
            priority: 0.6,
          });
        }
      } else {
        const d1 = getD1();
        if (d1) {
          const res = await d1
            .prepare("SELECT linkKey, slug, id FROM CatalogListing WHERE installable = 1 ORDER BY rankScore DESC LIMIT 5000")
            .all<{ linkKey?: string | null; slug?: string | null; id: string }>();
          for (const pkg of res.results ?? []) {
            routes.push({
              url: `${baseUrl}/package/${encodeURIComponent(pkg.linkKey || pkg.slug || pkg.id).replace(/%3A/g, ":")}`,
              lastModified: releaseDate,
              changeFrequency: "weekly",
              priority: 0.6,
            });
          }
        }
      }
      return routes;
    }

    const dataset = await getDataset();

    // Index popular agent hosts
    for (const host of dataset.hosts) {
      routes.push({
        url: `${baseUrl}/agent/${encodeURIComponent(host.id)}`,
        lastModified: releaseDate,
        changeFrequency: "weekly",
        priority: 0.7,
      });
    }

    // Index top 5,000 installable listings `litespm install` can actually complete
    // (excludes discovery-only stubs so crawl budget stays on high-value pages).
    const topPackages = dataset.rows
      .filter((r) => availabilityOf(r).installable)
      .sort((a, b) => (b.rankScore ?? 0) - (a.rankScore ?? 0))
      .slice(0, 5000);

    for (const pkg of topPackages) {
      routes.push({
        url: `${baseUrl}/package/${encodeURIComponent(pkg.linkKey || pkg.slug || pkg.id).replace(/%3A/g, ":")}`,
        lastModified: releaseDate,
        changeFrequency: "weekly",
        priority: 0.6,
      });
    }
  } catch (e) {
    console.error("Failed to augment sitemap with catalog packages", e);
  }

  return routes;
}
