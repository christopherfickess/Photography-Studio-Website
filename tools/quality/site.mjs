// What the quality and security checks look at: which pages exist, which ones Lighthouse runs on, and how heavy a page may be.
import { readdirSync, statSync, existsSync } from "node:fs";
import { join } from "node:path";

export const SITE = {
  name: "Fox & Fern Photography",
  lighthouse: ["/", "/privacy/"],
  minimum: {},
  // Links whose # part is read by a script, so no element has that id.
  scriptAnchors: ["/account/#sign-up", "/account/#sign-in"],
  // The most a page may download at 1440 px, with every image loaded.
  budgetKB: 500,
  // The home page is a photo gallery and its photos rotate: 850 to 1250 KB.
  budgetOverrides: { "/": 1500 },
};
// The content editor is an app of its own for the owner, behind a GitHub sign-in.
const SKIPPED = ["/admin/editor/"];

// The check servers only serve files, so they answer /api/ themselves, the way the real site does once it takes payments.
const API_ANSWERS = {
  "/api/availability": { configured: true, payments: true, minLeadDays: 7, closedWeekdays: [0], unavailable: ["2099-01-05"], depositNote: "Deposit is credited to your final balance.", slots: ["Morning", "Afternoon"], travelNote: "Travel over 60 miles is quoted first.", travel: { homeBase: "Oklahoma City, OK", freeMiles: 60 } },
  "/api/manage": { date: "2099-02-02", package: "Half day", deposit: 150, balance: 450, balancePaid: false, canRefund: true, paidOnline: true, refundFullDays: 14, rescheduled: false, payments: true },
  "/api/collect": {},
  "/api/account": { signedIn: false }, // a signed-out visitor
};
export function apiAnswer(url) {
  const path = Object.keys(API_ANSWERS).find((start) => url.startsWith(start));
  return path && { body: JSON.stringify(API_ANSWERS[path]), type: "application/json" };
}

// Every page (a folder with index.html) as a URL path like /packing/. root is the published folder.
export function allPages(root) {
  const pages = [];
  const walk = (folder) => {
    if (existsSync(join(root, folder, "index.html"))) pages.push(`/${folder ? folder + "/" : ""}`);
    for (const entry of readdirSync(join(root, folder))) if (statSync(join(root, folder, entry)).isDirectory()) walk(folder ? `${folder}/${entry}` : entry);
  };
  walk("");
  return pages.filter((page) => !SKIPPED.includes(page)).sort();
}
