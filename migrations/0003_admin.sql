-- The admin page (worker/admin/). Times are Unix seconds. The sessions, days off and the pause switch
-- are in the records table, with the bookings.

-- Who may open the admin page. Rows only come from .github/workflows/admins.yml, never from the site.
CREATE TABLE admins (
  user_id TEXT PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
  since INTEGER NOT NULL
);

-- Every booking request, for the admins to work from. user_id is set when it was sent while
-- signed in. session_requests holds the sender's own list, which they can clear.
CREATE TABLE inquiries (
  id INTEGER PRIMARY KEY,
  user_id TEXT REFERENCES users (id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  session TEXT NOT NULL,
  date TEXT NOT NULL,
  slot TEXT NOT NULL,
  location TEXT NOT NULL,
  travel TEXT NOT NULL,
  message TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'new',
  created_at INTEGER NOT NULL
);
CREATE INDEX inquiries_by_user ON inquiries (user_id);
CREATE INDEX inquiries_by_time ON inquiries (created_at);

-- What admins did, for the activity list. It holds no names: who and what are looked up when it is shown.
CREATE TABLE admin_activity (
  id INTEGER PRIMARY KEY,
  user_id TEXT REFERENCES users (id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  subject TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

-- An admin's own notes about a client, by email address in lower case.
CREATE TABLE client_notes (
  email TEXT PRIMARY KEY,
  text TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE saved_replies (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  text TEXT NOT NULL
);

-- Things the admins want to remember, shared between them. day may be empty.
CREATE TABLE reminders (
  id INTEGER PRIMARY KEY,
  text TEXT NOT NULL,
  day TEXT NOT NULL,
  done_at INTEGER
);
