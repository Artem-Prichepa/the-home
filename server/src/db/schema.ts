/** SQLite schema. Catalog tables are filled by the seed; run_* tables hold one run aggregate. */
export const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  login TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- ---------- catalog ----------
CREATE TABLE IF NOT EXISTS locations (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('hub','point')),
  type TEXT NOT NULL,
  danger INTEGER NOT NULL,
  x REAL NOT NULL,
  y REAL NOT NULL,
  icon_key TEXT NOT NULL,
  sort INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS location_spots (
  location_id TEXT NOT NULL REFERENCES locations(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  x REAL NOT NULL,
  y REAL NOT NULL,
  search_minutes INTEGER,
  cover INTEGER,
  npc TEXT,
  icon_key TEXT,
  sort INTEGER NOT NULL,
  PRIMARY KEY (location_id, id)
);
CREATE TABLE IF NOT EXISTS location_links (
  a_id TEXT NOT NULL REFERENCES locations(id) ON DELETE CASCADE,
  b_id TEXT NOT NULL REFERENCES locations(id) ON DELETE CASCADE,
  distance REAL NOT NULL,
  hours INTEGER NOT NULL CHECK (hours >= 1),
  sort INTEGER NOT NULL,
  PRIMARY KEY (a_id, b_id)
);
CREATE TABLE IF NOT EXISTS scenarios (
  id TEXT PRIMARY KEY,
  location_id TEXT NOT NULL REFERENCES locations(id) ON DELETE CASCADE,
  level INTEGER NOT NULL,
  is_anomaly INTEGER NOT NULL DEFAULT 0,
  first_event_id TEXT NOT NULL,
  sort INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS events (
  id TEXT PRIMARY KEY,
  scenario_id TEXT REFERENCES scenarios(id) ON DELETE CASCADE,
  context TEXT NOT NULL CHECK (context IN ('scenario','spot','road','friendly')),
  kind TEXT,
  category TEXT,
  weight_day REAL NOT NULL DEFAULT 1,
  weight_night REAL NOT NULL DEFAULT 1,
  sort INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_events_context ON events(context, kind);
CREATE TABLE IF NOT EXISTS event_choices (
  event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  check_stat TEXT,
  check_dc_mod INTEGER,
  is_save INTEGER NOT NULL DEFAULT 0,
  requires_json TEXT,
  sort INTEGER NOT NULL,
  PRIMARY KEY (event_id, id)
);
CREATE TABLE IF NOT EXISTS event_outcomes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id TEXT NOT NULL,
  choice_id TEXT NOT NULL,
  degree TEXT NOT NULL,
  effects_json TEXT,
  win_effects_json TEXT,
  combat_json TEXT,
  next_event_id TEXT REFERENCES events(id),
  exit_flag INTEGER NOT NULL DEFAULT 0,
  travel TEXT,
  FOREIGN KEY (event_id, choice_id) REFERENCES event_choices(event_id, id) ON DELETE CASCADE,
  UNIQUE (event_id, choice_id, degree)
);
CREATE TABLE IF NOT EXISTS enemies (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  level INTEGER NOT NULL,
  hp INTEGER NOT NULL,
  ac INTEGER NOT NULL,
  attack_bonus INTEGER NOT NULL,
  damage_dice TEXT NOT NULL,
  saves_json TEXT NOT NULL,
  xp INTEGER NOT NULL,
  weight_day REAL NOT NULL,
  weight_night REAL NOT NULL,
  icon_key TEXT NOT NULL,
  sort INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS weapons (
  id TEXT PRIMARY KEY,
  class TEXT NOT NULL CHECK (class IN ('melee','ranged')),
  damage_dice TEXT NOT NULL,
  potency INTEGER NOT NULL,
  ammo_item_id TEXT,
  price INTEGER NOT NULL,
  rarity TEXT NOT NULL,
  icon_key TEXT NOT NULL,
  sort INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS items (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL,
  price INTEGER NOT NULL,
  rarity TEXT NOT NULL,
  icon_key TEXT NOT NULL,
  data_json TEXT NOT NULL,
  sort INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS hubs (
  hub_id TEXT PRIMARY KEY REFERENCES locations(id) ON DELETE CASCADE,
  buy_mult REAL NOT NULL,
  sell_mult REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS hub_stock (
  hub_id TEXT NOT NULL REFERENCES locations(id) ON DELETE CASCADE,
  item_id TEXT NOT NULL,
  price_mult REAL NOT NULL,
  sort INTEGER NOT NULL,
  PRIMARY KEY (hub_id, item_id)
);

-- ---------- runs ----------
CREATE TABLE IF NOT EXISTS runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK (status IN ('active','dead')),
  mode TEXT NOT NULL,
  elapsed_minutes INTEGER NOT NULL,
  paused INTEGER NOT NULL,
  speed INTEGER NOT NULL,
  auto_pause TEXT,
  rng_seed INTEGER NOT NULL,
  tick_counter INTEGER NOT NULL,
  level INTEGER NOT NULL,
  xp INTEGER NOT NULL,
  hp INTEGER NOT NULL,
  pending_level_ups INTEGER NOT NULL,
  str INTEGER NOT NULL,
  dex INTEGER NOT NULL,
  con INTEGER NOT NULL,
  per INTEGER NOT NULL,
  cha INTEGER NOT NULL,
  food INTEGER NOT NULL,
  coupons INTEGER NOT NULL,
  coupons_earned_total INTEGER NOT NULL,
  kills INTEGER NOT NULL,
  clears INTEGER NOT NULL,
  clear_score INTEGER NOT NULL,
  location_id TEXT NOT NULL,
  prev_location_id TEXT,
  edge_json TEXT,
  scene_json TEXT,
  combat_json TEXT,
  last_outcome_json TEXT,
  modal TEXT,
  visited_json TEXT NOT NULL,
  misc_json TEXT NOT NULL,
  death_cause TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  ended_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_runs_user ON runs(user_id, status);
CREATE INDEX IF NOT EXISTS idx_runs_board_days ON runs(status, elapsed_minutes DESC);
CREATE INDEX IF NOT EXISTS idx_runs_board_coupons ON runs(status, coupons_earned_total DESC);
CREATE INDEX IF NOT EXISTS idx_runs_board_kills ON runs(status, kills DESC);
CREATE INDEX IF NOT EXISTS idx_runs_board_clears ON runs(status, clear_score DESC);

CREATE TABLE IF NOT EXISTS run_items (
  run_id INTEGER NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  item_id TEXT NOT NULL,
  qty INTEGER NOT NULL,
  equipped_slot TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (run_id, item_id, equipped_slot)
);
CREATE TABLE IF NOT EXISTS run_points (
  run_id INTEGER NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  location_id TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('fresh','in_progress','recovering')),
  scenario_id TEXT,
  refresh_at_minutes INTEGER NOT NULL,
  cleared INTEGER NOT NULL DEFAULT 0,
  spots_json TEXT NOT NULL,
  PRIMARY KEY (run_id, location_id)
);
CREATE TABLE IF NOT EXISTS run_camps (
  run_id INTEGER NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  id INTEGER NOT NULL,
  kind TEXT NOT NULL,
  location_id TEXT NOT NULL,
  pop INTEGER NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('active','vacant')),
  vacant_until_minutes INTEGER NOT NULL,
  spawn_ready_minutes INTEGER NOT NULL,
  PRIMARY KEY (run_id, id)
);
CREATE TABLE IF NOT EXISTS run_units (
  run_id INTEGER NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  id INTEGER NOT NULL,
  kind TEXT NOT NULL,
  size INTEGER NOT NULL,
  home_camp_id INTEGER,
  at_location_id TEXT,
  edge_from TEXT,
  edge_to TEXT,
  edge_elapsed INTEGER,
  edge_total INTEGER,
  state TEXT NOT NULL CHECK (state IN ('idle','moving','holding','returning')),
  target_location_id TEXT,
  wait_until_minutes INTEGER NOT NULL,
  hold_since_minutes INTEGER NOT NULL,
  stops INTEGER NOT NULL,
  born_at_minutes INTEGER NOT NULL,
  PRIMARY KEY (run_id, id)
);
CREATE TABLE IF NOT EXISTS run_location_control (
  run_id INTEGER NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  location_id TEXT NOT NULL,
  controlled_by TEXT NOT NULL,
  unit_id INTEGER NOT NULL,
  since_minutes INTEGER NOT NULL,
  PRIMARY KEY (run_id, location_id)
);
CREATE TABLE IF NOT EXISTS run_actions (
  run_id INTEGER PRIMARY KEY REFERENCES runs(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  elapsed_minutes INTEGER NOT NULL,
  duration_minutes INTEGER NOT NULL,
  started_at_minutes INTEGER NOT NULL,
  payload_json TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS run_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id INTEGER NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  minute INTEGER NOT NULL,
  type TEXT NOT NULL,
  data_json TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_run_events_run ON run_events(run_id, id);
CREATE TABLE IF NOT EXISTS run_exposure_cooldowns (
  run_id INTEGER NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  source_key TEXT NOT NULL,
  until_minutes INTEGER NOT NULL,
  PRIMARY KEY (run_id, source_key)
);
`;
