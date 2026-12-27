// Writes the search and sharing files:
//   public/sitemap.xml, public/robots.txt, and the block of <meta> tags and
//   structured data between the "seo:start" and "seo:end" markers in index.html.
// Runs in every build. The address comes from wrangler.jsonc.
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { content } from "../public/js/data.js";
import { siteOrigin as origin } from "./lib/site-origin.mjs";
import { allPages } from "./quality/site.mjs";

const base = `${origin}/`;
const s = content.site;
const desc = "Landscape and wildlife photography sessions, with packages and online booking.";
const esc = (v) => String(v).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

const ld = {
  "@context": "https://schema.org",
  "@type": s.business?.type || "ProfessionalService",
  name: s.name,
  url: base,
  image: `${base}img/og.jpg`,
  description: desc,
  priceRange: s.business?.priceRange,
  address: { "@type": "PostalAddress", addressLocality: s.location.place.split(",")[0], addressRegion: s.business?.region, addressCountry: s.business?.country },
  geo: { "@type": "GeoCoordinates", latitude: s.location.lat, longitude: s.location.lon },
};
if (s.business?.phone) ld.telephone = s.business.phone;

const block = `<!-- seo:start (written by tools/build-seo.mjs) -->
  <link rel="canonical" href="${base}" />
  <meta property="og:type" content="website" />
  <meta property="og:site_name" content="${esc(s.name)}" />
  <meta property="og:title" content="${esc(s.name)} | Landscape and wildlife photographer" />
  <meta property="og:description" content="${esc(desc)}" />
  <meta property="og:url" content="${base}" />
  <meta property="og:image" content="${base}img/og.jpg" />
  <meta property="og:image:width" content="1200" />
  <meta property="og:image:height" content="630" />
  <meta name="twitter:card" content="summary_large_image" />
  <script type="application/ld+json">${JSON.stringify(ld)}</script>
  <!-- seo:end -->`;

// The header and hero are also written straight into the HTML, so the browser
// can paint them before any script runs. The components keep the markup as is
// (data-prerendered) and only attach their behaviour.
globalThis.HTMLElement ??= class {};
const { setStore } = await import("../public/js/core.js");
const { SiteHeader } = await import("../public/js/components/layout.js");
const { Hero } = await import("../public/js/components/sections.js");
setStore(content);
const prerender = (html, tag, C, data) =>
  html.replace(new RegExp(`(<${tag}[^>]*data-prerendered[^>]*>)[\\s\\S]*?(</${tag}>)`), (_, open, close) => `${open}<!-- pre:start -->${String(C.prototype.render.call({}, data))}<!-- pre:end -->${close}`);

const file = new URL("../public/index.html", import.meta.url);
let html = readFileSync(file, "utf8");
html = /<!-- seo:start[\s\S]*?seo:end -->/.test(html)
  ? html.replace(/<!-- seo:start[\s\S]*?seo:end -->/, block)
  : html.replace("</head>", `  ${block}\n</head>`);
html = prerender(prerender(html, "fx-header", SiteHeader, content.site), "fx-hero", Hero, content.hero);
writeFileSync(file, html);

// The other pages for visitors carry a canonical link too.
for (const path of ["/privacy/", "/terms/"]) {
  const page = new URL(`../public${path}index.html`, import.meta.url);
  writeFileSync(page, readFileSync(page, "utf8").replace(/(<link rel="canonical" href=")[^"]*(")/, `$1${origin}${path}$2`));
}

// Every page meant to be found. Pages marked noindex are left out.
const publicDir = fileURLToPath(new URL("../public", import.meta.url));
const pages = allPages(publicDir).filter((path) => !/<meta name="robots" content="noindex/.test(readFileSync(`${publicDir}${path}index.html`, "utf8")));
const entries = pages.map((path) => `  <url><loc>${origin}${path}</loc></url>`).join("\n");
writeFileSync(`${publicDir}/sitemap.xml`, `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${entries}\n</urlset>\n`);
writeFileSync(`${publicDir}/robots.txt`, `User-agent: *\nAllow: /\nDisallow: /admin/\n\nSitemap: ${origin}/sitemap.xml\n`);
console.log("SEO files written for", base);
