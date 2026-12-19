// Cloudflare origin for the catalog release tree.
//
// The website is a Next.js standalone app deployed on Cloudflare Workers. The old
// static-export Worker (which rewrote /package/* shell HTML) depended on
// modules that no longer exist and described a build that `next build` does
// not produce. This Worker keeps the one thing this origin still owns — the
// signed /v1 catalog tree under pages-dist/ — and sends every website request
// to the app origin.
//
// Deployment: `scripts/deploy-pages.sh` materializes the catalog tree into
// pages-dist/; `wrangler deploy` uploads it. Set WEB_ORIGIN in wrangler.toml
// (or the dashboard) to the app production origin.

const DEFAULT_WEB_ORIGIN = "";

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    // The catalog tree is public, immutable release data. Serve it from the
    // asset binding exactly as uploaded; do not proxy it through the app origin.
    if (url.pathname === "/v1" || url.pathname.startsWith("/v1/")) {
      return env.ASSETS.fetch(request);
    }

    const rawOrigin = (env.WEB_ORIGIN || DEFAULT_WEB_ORIGIN).trim().replace(/\/+$/, "");
    if (!rawOrigin) {
      return new Response("Not Found\n", {
        status: 404,
        headers: { "content-type": "text/plain; charset=utf-8" },
      });
    }

    let targetOrigin;
    try {
      targetOrigin = new URL(rawOrigin).origin;
    } catch {
      return new Response("Not Found\n", {
        status: 404,
        headers: { "content-type": "text/plain; charset=utf-8" },
      });
    }

    if (targetOrigin === url.origin) {
      return new Response("Not Found\n", {
        status: 404,
        headers: { "content-type": "text/plain; charset=utf-8" },
      });
    }

    const target = `${targetOrigin}${url.pathname}${url.search}`;
    return Response.redirect(target, 302);
  },
};
