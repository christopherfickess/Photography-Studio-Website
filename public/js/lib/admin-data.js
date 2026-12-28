// Works out what the admin page shows from the requests and sessions it has: who the
// clients are, what is on the calendar, what needs attention, and the spreadsheets.
const DAY = 24 * 3600 * 1000;

// Days are written as "2027-06-12" and handled as UTC, so no time zone can move them.
export const addDays = (day, count) => new Date(Date.parse(`${day}T00:00:00Z`) + count * DAY).toISOString().slice(0, 10);
export function today(now = new Date()) {
  return [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((part) => String(part).padStart(2, "0")).join("-");
}
export const dayInWords = (day, parts = { weekday: "short", month: "long", day: "numeric" }) => new Date(`${day}T00:00:00Z`).toLocaleDateString("en-US", { ...parts, timeZone: "UTC" });
export const fullDay = (day) => dayInWords(day, { weekday: "long", month: "long", day: "numeric", year: "numeric" });

export const clientHash = (email) => `#client=${encodeURIComponent(email.toLowerCase())}`;
export const sessionHash = ({ date }) => `#session=${date}`;

// One entry for every email address, the newest first.
export function clientsOf({ requests, sessions }) {
  const clients = new Map();
  const add = (address, name, account, kind, item) => {
    if (!address) return;
    const email = address.toLowerCase();
    if (!clients.has(email)) clients.set(email, { email, name: "", account: "", latest: "", requests: [], sessions: [] });
    const client = clients.get(email);
    client[kind].push(item);
    client.name ||= name;
    client.account ||= account ?? "";
    const day = kind === "sessions" ? item.date : today(new Date(item.createdAt * 1000));
    if (day > client.latest) client.latest = day;
  };
  for (const session of sessions) add(session.email, session.name, "", "sessions", session);
  for (const request of requests) add(request.email, request.name, request.account, "requests", request);
  return [...clients.values()].sort((one, other) => (one.latest > other.latest ? -1 : 1));
}

const inDays = (from, to) => Math.round((Date.parse(to) - Date.parse(from)) / DAY);

// Where a session stands: ahead, then photos to finish, then delivered.
export function stageOf({ date, stage }, day = today()) {
  if (stage === "delivered") return "delivered";
  return stage === "editing" || date < day ? "editing" : "ahead";
}

// "In 12 days", "Today" or "3 days ago".
export function countdown({ date }, day = today()) {
  const until = inDays(day, date);
  if (until === 0) return "Today";
  if (Math.abs(until) === 1) return until > 0 ? "Tomorrow" : "Yesterday";
  return until > 0 ? `In ${until} days` : `${-until} days ago`;
}

// "today", "yesterday", "5 days ago", and then the date.
export function ago(seconds, now = new Date()) {
  const days = inDays(today(new Date(seconds * 1000)), today(now));
  if (days < 1) return "today";
  if (days === 1) return "yesterday";
  return days < 30 ? `${days} days ago` : new Date(seconds * 1000).toLocaleDateString("en-US", { dateStyle: "medium" });
}

export const money = (amount) => `$${amount.toLocaleString("en-US")}`;

// What the client has paid and still owes, in words.
export function paymentOf({ depositPaid, balancePaid, balance }) {
  if (balance === null) return "The package is no longer offered, so the price isn't known";
  if (balancePaid) return "Paid in full";
  return depositPaid ? `Deposit paid, ${money(balance)} to pay` : `Nothing paid yet, ${money(balance)} to pay`;
}
export const owes = ({ balancePaid, balance }) => !balancePaid && balance > 0;

const isOpen = ({ status }) => status === "new" || status === "answered";

// Everything with a day: sessions, the days open requests ask for, days off and reminders.
export function eventsOf({ requests, sessions, reminders = [], hours = { daysOff: [] } }) {
  const booked = sessions.map((session) => ({ day: session.date, kind: "session", text: `${session.name}, ${session.package}`, hash: sessionHash(session) }));
  const asked = requests.filter((request) => request.date && isOpen(request)).map(({ date, name, email }) => ({ day: date, kind: "asked", text: `${name} asks for this day`, hash: clientHash(email) }));
  const off = hours.daysOff.flatMap(({ from, until, reason }) => Array.from({ length: inDays(from, until) + 1 }, (_, index) => ({ day: addDays(from, index), kind: "off", text: reason || "Day off", hash: "#settings" })));
  const notes = reminders.filter(({ day, done }) => day && !done).map(({ day, text }) => ({ day, kind: "reminder", text, hash: "#reminders" }));
  return [...booked, ...asked, ...notes, ...off].sort((one, other) => (one.day < other.day ? -1 : one.day > other.day ? 1 : 0));
}

export const requestHash = ({ id }) => `#requests=${id}`;
// A new request, or one whose sender wrote back since.
export const needsAnswer = ({ status, waiting }) => status === "new" || waiting;
const shorten = (text) => (text.length > 80 ? `${text.slice(0, 80).trimEnd()}\u2026` : text);

// What the first screen lists, as groups of links. Empty groups are left out.
export function needsYou(data, day = today()) {
  const { requests, sessions } = data;
  const link = (session, note) => ({ text: session.name, note, hash: sessionHash(session) });
  return [
    { title: "New requests", items: requests.filter(({ status, waiting }) => status === "new" && !waiting).map((request) => ({ text: request.name, note: [request.session, request.date && dayInWords(request.date)].filter(Boolean).join(", "), hash: requestHash(request) })) },
    { title: "New replies by email", items: requests.filter(({ waiting }) => waiting).map((request) => ({ text: request.name, note: shorten(request.conversation.findLast(({ fromVisitor }) => fromVisitor)?.text ?? ""), hash: requestHash(request) })) },
    { title: "Reminders due", items: eventsOf(data).filter((event) => event.kind === "reminder" && event.day <= day).map(({ day: when, text, hash }) => ({ text, note: when === day ? "Today" : `Since ${dayInWords(when)}`, hash })) },
    { title: "Sessions in the next 14 days", items: sessions.filter((session) => stageOf(session, day) === "ahead" && session.date <= addDays(day, 14)).map((session) => link(session, [dayInWords(session.date), session.slot, owes(session) && `${money(session.balance)} to pay`].filter(Boolean).join(", "))) },
    { title: "Photos to finish", items: sessions.filter((session) => stageOf(session, day) === "editing").map((session) => link(session, `${session.package}, ${countdown(session, day).toLowerCase()}`)) },
    { title: "Not paid in full after the session", items: sessions.filter((session) => session.date < day && owes(session)).map((session) => link(session, `${money(session.balance)} to pay`)) },
  ].filter(({ items }) => items.length);
}

const fold = (text) => String(text).normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
// Whether every word that was typed is somewhere in the texts.
export function matches(typed, texts) {
  const all = fold(texts.filter(Boolean).join(" "));
  return fold(typed).split(/\s+/).filter(Boolean).every((word) => all.includes(word));
}

// A spreadsheet file. A cell that starts like a formula gets a ' in front, because visitors write some of these texts.
export function spreadsheet(columns, rows) {
  const cell = (value) => {
    const text = String(value ?? "");
    return `"${(/^[=+\-@\t\r]/.test(text) ? `'${text}` : text).replaceAll('"', '""')}"`;
  };
  return `\ufeff${[Object.values(columns), ...rows.map((row) => Object.keys(columns).map((name) => row[name]))].map((cells) => cells.map(cell).join(",")).join("\r\n")}\r\n`;
}

// "Pat Lee" as "PL", for the round badge next to a client.
export const initials = (name) => name.replace(/@.*/, "").split(/[\s._-]+/).filter(Boolean).slice(0, 2).map((word) => [...word][0].toUpperCase()).join("") || "?";

// "{name}" in a saved reply becomes the client's first name.
export const fillReply = (text, name) => text.replaceAll("{name}", name.trim().split(/\s+/)[0] || "there");
export const mailLink = (email, subject, text) => `mailto:${encodeURIComponent(email)}?subject=${encodeURIComponent(subject)}${text ? `&body=${encodeURIComponent(text)}` : ""}`;
