import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  poweredByHeader: false,
  /* config options here */
  reactStrictMode: false,
  allowedDevOrigins: ["localhost", "127.0.0.1"],
  outputFileTracingRoot: __dirname,
  turbopack: {
    root: __dirname,
  },
  // One catalog surface. Query strings are forwarded; the app maps the old
  // `?kind=` spelling onto the tab. `/agents/<id>` was what the sitemap used to
  // emit; the router has always served `/agent/<id>`.
  async redirects() {
    return [
      { source: "/explore", destination: "/marketplace", permanent: true },
      { source: "/agents/:id", destination: "/agent/:id", permanent: true },
      { source: "/installed", destination: "/marketplace?tab=installed", permanent: true },
      { source: "/docs/security-model", destination: "/docs/security", permanent: true },
      { source: "/glossary", destination: "/docs/glossary", permanent: true },
    ];
  },
  // Baseline security response headers, including tightened Content-Security-Policy (no unsafe-eval)
  // and scoped CORS strictly for public read-only API endpoints.
  async headers() {
    const cspDirectives = [
      "default-src 'self'",
      "script-src 'self' 'unsafe-inline'",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: https: blob:",
      "font-src 'self' data:",
      "connect-src 'self' https: wss:",
      "frame-ancestors 'self'",
      "base-uri 'self'",
      "form-action 'self'",
    ];

    return [
      {
        source: "/:path*",
        headers: [
          { key: "Content-Security-Policy", value: cspDirectives.join("; ") },
          { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
        ],
      },
      {
        source: "/",
        headers: [
          { key: "Cache-Control", value: "public, max-age=60, s-maxage=300, stale-while-revalidate=3600" },
        ],
      },
      {
        source: "/(docs|agents|bundles|insights)/:path*",
        headers: [
          { key: "Cache-Control", value: "public, max-age=60, s-maxage=3600, stale-while-revalidate=86400" },
        ],
      },
      {
        source: "/(package|agent)/:path*",
        headers: [
          { key: "Cache-Control", value: "public, max-age=60, s-maxage=3600, stale-while-revalidate=86400" },
        ],
      },
      {
        source: "/marketplace",
        headers: [
          { key: "Cache-Control", value: "public, max-age=60, s-maxage=300, stale-while-revalidate=3600" },
        ],
      },
      {
        // Scope wildcard CORS strictly to read-only GET catalog/info routes;
        // POST endpoints (/assistant, /feedback, /view) must not allow arbitrary cross-origin reads.
        source: "/api/litespm/(list|stats|featured|trending|bundles|insights|agents|agent|compare|package|source|search-catalog|search-index)/:path*",
        headers: [
          { key: "Access-Control-Allow-Origin", value: "*" },
          { key: "Access-Control-Allow-Methods", value: "GET, OPTIONS" },
        ],
      },
      {
        source: "/api/litespm/(list|stats|featured|trending|bundles|insights|agents|compare|search-catalog|search-index)",
        headers: [
          { key: "Access-Control-Allow-Origin", value: "*" },
          { key: "Access-Control-Allow-Methods", value: "GET, OPTIONS" },
        ],
      },
    ];
  },
  outputFileTracingIncludes: {
    "/api/**/*": ["./data/**/*"],
    "/*": ["./data/**/*"],
  },
  // Keep full data available on catalog consumers (including degraded compact
  // fallback), but do not duplicate it into handlers that never read it.
  outputFileTracingExcludes: {
    "/api/litespm/feedback": ["./data/**/*"],
    "/api/litespm/view": ["./data/**/*"],
    "/api/litespm/installed": ["./data/**/*"],
    "/api/litespm/llm": ["./data/**/*"],
    "/api/litespm/search-index": ["./data/**/*"],
    "/api/litespm/search-catalog": ["./data/**/*"],
    "/robots.txt": ["./data/**/*"],
    "/icon.svg": ["./data/**/*"],
    "/favicon.ico": ["./data/**/*"],
    "/install.sh": ["./data/**/*"],
    "/install.ps1": ["./data/**/*"],
  },
};

export default nextConfig;
