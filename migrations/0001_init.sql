CREATE TABLE IF NOT EXISTS surveys (
  id TEXT PRIMARY KEY,
  admin_token TEXT NOT NULL,
  size TEXT,
  industry TEXT,
  depts TEXT NOT NULL,
  headcount INTEGER DEFAULT 0,
  created_at INTEGER NOT NULL,
  closed_at INTEGER
);
CREATE TABLE IF NOT EXISTS responses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  survey_id TEXT NOT NULL,
  dept TEXT,
  job TEXT,
  ai_use INTEGER,
  tasks TEXT,
  worries TEXT,
  wish TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_responses_survey ON responses(survey_id);
CREATE TABLE IF NOT EXISTS counters (
  day TEXT NOT NULL,
  key TEXT NOT NULL,
  n INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, key)
);
