// Prepares the content editor: copies its script from node_modules into the site (the strict
// Content-Security-Policy blocks CDNs) and writes the small start-up files that point its sign-in
// at this site's own /api/oauth addresses.
import { copyFileSync, writeFileSync } from "node:fs";
import { siteOrigin } from "./lib/site-origin.mjs";

const folder = "public/admin/editor";
copyFileSync("node_modules/decap-cms/dist/decap-cms.js", `${folder}/decap-cms.js`);
writeFileSync(`${folder}/boot.js`, "// written by tools/build-admin.mjs\nwindow.CMS_MANUAL_INIT = true;\n");
writeFileSync(`${folder}/init.js`, `// written by tools/build-admin.mjs\nCMS.init({ config: { backend: { base_url: ${JSON.stringify(siteOrigin)}, auth_endpoint: "api/oauth/auth" } } });\n`);
console.log(`admin ok: editor script copied, sign-in via ${siteOrigin}/api/oauth/auth`);
