CREATE TABLE rules (
 id TEXT PRIMARY KEY, name TEXT NOT NULL COLLATE NOCASE UNIQUE, topic TEXT NOT NULL,
 minimum INTEGER NOT NULL CHECK(minimum BETWEEN 0 AND 99999999),
 action TEXT NOT NULL CHECK(action IN ('notify','reserve','credit','reorder')),
 review INTEGER NOT NULL CHECK(review IN (0,1)),
 enabled INTEGER NOT NULL CHECK(enabled IN (0,1)), version INTEGER NOT NULL DEFAULT 1,
 updated INTEGER NOT NULL,
 CHECK(action<>'credit' OR review=1)
) STRICT;

CREATE TABLE sessions (
 sid TEXT PRIMARY KEY, role TEXT NOT NULL CHECK(role IN ('operator','reviewer')),
 csrf TEXT NOT NULL, expires INTEGER NOT NULL
) STRICT;

CREATE TABLE events (
 id TEXT PRIMARY KEY, source TEXT NOT NULL CHECK(source IN ('webhook','simulator','schedule')),
 topic TEXT NOT NULL, reference TEXT NOT NULL, amount INTEGER NOT NULL,
 mode TEXT NOT NULL, fingerprint TEXT NOT NULL, object_key TEXT NOT NULL,
 creation_token TEXT NOT NULL, created INTEGER NOT NULL
) STRICT;

-- Immutable rule snapshot and per-generation state. A replay increments
-- generation without creating a different effect key.
CREATE TABLE runs (
 id TEXT PRIMARY KEY,
 event_id TEXT NOT NULL REFERENCES events(id),
 rule_id TEXT NOT NULL REFERENCES rules(id),
 version INTEGER NOT NULL, name TEXT NOT NULL, action TEXT NOT NULL,
 minimum INTEGER NOT NULL, review INTEGER NOT NULL CHECK(review IN (0,1)),
 generation INTEGER NOT NULL DEFAULT 1 CHECK(generation BETWEEN 1 AND 10),
 mode TEXT NOT NULL CHECK(mode IN ('ready','flaky','lost_ack','down')),
 state TEXT NOT NULL CHECK(state IN ('queued','waiting','approved','rejected','running','succeeded','dead','skipped')),
 created INTEGER NOT NULL, updated INTEGER NOT NULL,
 UNIQUE(event_id,rule_id),
 CHECK (action<>'credit' OR review=1)
) STRICT;
CREATE INDEX runs_order ON runs(created DESC);
CREATE INDEX active_states ON runs(state,updated);

CREATE TABLE dispatch (
 run_id TEXT NOT NULL REFERENCES runs(id), generation INTEGER NOT NULL,
 kind TEXT NOT NULL CHECK(kind IN ('start','signal','terminal')),
 state TEXT NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','queued','handled')),
 updated INTEGER NOT NULL,
 PRIMARY KEY(run_id,generation,kind)
) STRICT;
CREATE INDEX outstanding ON dispatch(state,updated);

CREATE TABLE decisions (
 run_id TEXT NOT NULL REFERENCES runs(id),generation INTEGER NOT NULL,
 decision TEXT NOT NULL CHECK(decision IN ('approved','rejected')),
 decided INTEGER NOT NULL, reviewer TEXT NOT NULL CHECK(reviewer='reviewer'),
 PRIMARY KEY(run_id,generation)
) STRICT;

CREATE TABLE attempts (
 run_id TEXT NOT NULL REFERENCES runs(id),generation INTEGER NOT NULL,number INTEGER NOT NULL,
 result TEXT NOT NULL CHECK(result IN ('503','timeout','created','reused')),
 started INTEGER NOT NULL,
 PRIMARY KEY(run_id,generation,number)
) STRICT;
CREATE TABLE effects (
 run_id TEXT PRIMARY KEY REFERENCES runs(id), action TEXT NOT NULL,reference TEXT NOT NULL,
 amount INTEGER NOT NULL,created INTEGER NOT NULL, generation INTEGER NOT NULL
) STRICT;
CREATE TABLE failures (
 run_id TEXT NOT NULL REFERENCES runs(id), generation INTEGER NOT NULL, reason TEXT NOT NULL,
 recorded INTEGER NOT NULL, parked INTEGER, replayed INTEGER,
 PRIMARY KEY(run_id,generation)
) STRICT;
CREATE TABLE journal (
 seq INTEGER PRIMARY KEY AUTOINCREMENT, run_id TEXT NOT NULL REFERENCES runs(id), generation INTEGER NOT NULL,
 label TEXT NOT NULL, at INTEGER NOT NULL
) STRICT;
CREATE INDEX journal_run ON journal(run_id,seq);
