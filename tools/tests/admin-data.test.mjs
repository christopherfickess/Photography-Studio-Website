// Tests of what the admin page works out by itself (public/js/lib/admin-data.js). Run: npm test
import assert from "node:assert/strict";
import { test } from "node:test";
import { ago, clientsOf, countdown, eventsOf, fillReply, initials, matches, needsYou, paymentOf, spreadsheet, stageOf } from "../../public/js/lib/admin-data.js";

const request = (more) => ({ id: 1, name: "Pat Lee", email: "pat@example.com", session: "Half day", date: "2027-06-14", status: "new", createdAt: Date.UTC(2027, 5, 1, 12) / 1000, ...more });
const session = (more) => ({ date: "2027-06-20", name: "Pat", email: "Pat@example.com", package: "Half day", slot: "Morning", stage: "booked", depositPaid: true, balancePaid: false, balance: 450, ...more });
const data = (more) => ({ requests: [request()], sessions: [session()], ...more });

test("a client is one email address, however it is typed, and the latest comes first", () => {
  const clients = clientsOf(data({ requests: [request(), request({ id: 2, email: "x@example.com" })], sessions: [session(), session({ email: "" })] }));
  assert.deepEqual(clients.map(({ email, requests, sessions }) => [email, requests.length, sessions.length]), [["pat@example.com", 1, 1], ["x@example.com", 1, 0]]);
});

test("the calendar has sessions, days asked for, reminders and every day off", () => {
  const reminders = [{ day: "2027-06-15", text: "Order prints" }, { day: "", text: "No day" }, { day: "2027-06-15", text: "Done", done: true }];
  const hours = { daysOff: [{ from: "2027-06-30", until: "2027-07-01", reason: "" }] };
  assert.deepEqual(eventsOf(data({ reminders, hours })).map(({ day, kind }) => [day, kind]), [["2027-06-14", "asked"], ["2027-06-15", "reminder"], ["2027-06-20", "session"], ["2027-06-30", "off"], ["2027-07-01", "off"]]);
  assert.equal(eventsOf(data({ requests: [request({ status: "booked" }), request({ status: "closed" })], sessions: [] })).length, 0);
});

test("the overview lists only what needs someone", () => {
  const titles = (day, more) => needsYou(data(more), day).map(({ title }) => title);
  assert.deepEqual(titles("2027-06-01", { requests: [] }), []);
  assert.deepEqual(titles("2027-06-10"), ["New requests", "Sessions in the next 14 days"]);
  assert.deepEqual(titles("2027-06-21", { requests: [] }), ["Photos to finish", "Not paid in full after the session"]);
  assert.deepEqual(titles("2027-06-21", { requests: [request({ status: "answered" })], sessions: [session({ stage: "delivered", balancePaid: true })] }), []);
  assert.deepEqual(titles("2027-06-16", { requests: [], sessions: [], reminders: [{ day: "2027-06-15", text: "Order prints" }] }), ["Reminders due"]);
});

test("a session says where it stands, how long until it, and what is paid", () => {
  const on = (day, more) => [stageOf(session(more), day), countdown(session(), day)];
  assert.deepEqual(on("2027-06-10"), ["ahead", "In 10 days"]);
  assert.deepEqual(on("2027-06-19"), ["ahead", "Tomorrow"]);
  assert.deepEqual(on("2027-06-20"), ["ahead", "Today"]);
  assert.deepEqual(on("2027-06-21"), ["editing", "Yesterday"]);
  assert.deepEqual(on("2027-06-25", { stage: "delivered" }), ["delivered", "5 days ago"]);
  assert.deepEqual([{}, { depositPaid: false, balance: 1600 }, { balancePaid: true }].map((more) => paymentOf(session(more))), ["Deposit paid, $450 to pay", "Nothing paid yet, $1,600 to pay", "Paid in full"]);
  assert.match(paymentOf(session({ balance: null })), /no longer offered/);
  const now = new Date(2027, 5, 10, 9);
  assert.deepEqual([0, 1, 5].map((days) => ago(now / 1000 - days * 86400, now)), ["today", "yesterday", "5 days ago"]);
  assert.deepEqual(["Pat Lee", "pat@example.com", ""].map(initials), ["PL", "P", "?"]);
});

test("search ignores accents and word order, and replies use the first name", () => {
  assert.ok(matches("jose lee", ["Lee", null, "José"]));
  assert.ok(!matches("rome", ["Pat Lee"]));
  assert.equal(fillReply("Hi {name}!", " Pat Lee"), "Hi Pat!");
  assert.equal(fillReply("Hi {name}!", ""), "Hi there!");
});

test("a spreadsheet can't run what a visitor typed", () => {
  assert.equal(spreadsheet({ a: "A", b: "B" }, [{ a: '=HYPERLINK("x")', b: 'Say "hi"\nthere', c: "left out" }]), '\ufeff"A","B"\r\n"\'=HYPERLINK(""x"")","Say ""hi""\nthere"\r\n');
});
