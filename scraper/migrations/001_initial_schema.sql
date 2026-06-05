-- NHL Player Graph — initial schema (v3: directed edges + season filtering)
-- Target: Postgres 14+ (pg_trgm, generated columns, JSONB)
--
-- Design pillars:
--   * `appearances` is the source of truth for who-played-where.
--   * `goals` is the source of truth for scoring events (populated in phase 6).
--   * `edges` is ONE table for all relationship types, directed or undirected.
--     The `edge_types` registry says which is which.
--     - Undirected edges (teammate, opponent, point_connection): builder
--       enforces canonical ordering (a < b) so each pair appears once.
--     - Directed edges (goal_assist): a=from (assister), b=to (scorer).
--   * `edge_seasons` is a per-season breakdown of every edge, enabling
--     filtering by season or season range without losing the fast
--     top-level "career totals" view in `edges`.
--   * Edge derivation rules live in application code (one builder per
--     edge_type), not in the schema.

CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- =========================================================================
-- Teams & team-seasons
-- =========================================================================

CREATE TABLE teams (
    team_id          INTEGER PRIMARY KEY,
    current_name     TEXT NOT NULL,
    current_abbrev   TEXT NOT NULL,
    active           BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE TABLE team_seasons (
    team_id   INTEGER NOT NULL REFERENCES teams(team_id),
    season    INTEGER NOT NULL,
    name      TEXT NOT NULL,
    abbrev    TEXT NOT NULL,
    PRIMARY KEY (team_id, season)
);

CREATE INDEX idx_team_seasons_season ON team_seasons(season);

-- =========================================================================
-- Players
-- =========================================================================

CREATE TABLE players (
    player_id           INTEGER PRIMARY KEY,
    first_name          TEXT NOT NULL,
    last_name           TEXT NOT NULL,
    full_name           TEXT GENERATED ALWAYS AS (first_name || ' ' || last_name) STORED,
    birth_date          DATE,
    nationality         TEXT,
    primary_position    TEXT,
    is_goalie           BOOLEAN NOT NULL DEFAULT FALSE,
    shoots_catches      TEXT,
    active              BOOLEAN NOT NULL DEFAULT FALSE,
    first_season        INTEGER,
    last_season         INTEGER,
    headshot_url        TEXT,
    metadata_fetched_at TIMESTAMPTZ
);

CREATE INDEX idx_players_full_name_trgm  ON players USING GIN (full_name gin_trgm_ops);
CREATE INDEX idx_players_last_name_trgm  ON players USING GIN (last_name gin_trgm_ops);
CREATE INDEX idx_players_active          ON players(active) WHERE active;
CREATE INDEX idx_players_need_metadata   ON players(player_id) WHERE metadata_fetched_at IS NULL;

-- =========================================================================
-- Games
-- =========================================================================

CREATE TABLE games (
    game_id        BIGINT PRIMARY KEY,
    season         INTEGER NOT NULL,
    game_type      SMALLINT NOT NULL,             -- 1 pre / 2 reg / 3 playoff / 4 all-star
    game_date      DATE NOT NULL,
    home_team_id   INTEGER NOT NULL REFERENCES teams(team_id),
    away_team_id   INTEGER NOT NULL REFERENCES teams(team_id),
    home_score     SMALLINT,
    away_score     SMALLINT,
    raw_boxscore   JSONB,
    parsed_at      TIMESTAMPTZ,
    raw_pbp        JSONB,
    pbp_parsed_at  TIMESTAMPTZ
);

CREATE INDEX idx_games_season         ON games(season);
CREATE INDEX idx_games_season_type    ON games(season, game_type);
CREATE INDEX idx_games_date           ON games(game_date);
CREATE INDEX idx_games_to_fetch       ON games(game_id) WHERE raw_boxscore IS NULL;
CREATE INDEX idx_games_to_parse       ON games(game_id) WHERE raw_boxscore IS NOT NULL AND parsed_at IS NULL;
CREATE INDEX idx_games_to_fetch_pbp   ON games(game_id) WHERE raw_pbp IS NULL;
CREATE INDEX idx_games_to_parse_pbp   ON games(game_id) WHERE raw_pbp IS NOT NULL AND pbp_parsed_at IS NULL;

-- =========================================================================
-- Appearances
-- =========================================================================

CREATE TABLE appearances (
    game_id            BIGINT  NOT NULL REFERENCES games(game_id) ON DELETE CASCADE,
    player_id          INTEGER NOT NULL REFERENCES players(player_id),
    team_id            INTEGER NOT NULL REFERENCES teams(team_id),
    dressed_only       BOOLEAN NOT NULL DEFAULT FALSE,
    -- Skater stats
    goals              SMALLINT,
    assists            SMALLINT,
    points             SMALLINT GENERATED ALWAYS AS (COALESCE(goals,0) + COALESCE(assists,0)) STORED,
    plus_minus         SMALLINT,
    pim                SMALLINT,
    shots              SMALLINT,
    hits               SMALLINT,
    blocked_shots      SMALLINT,
    toi_seconds        INTEGER,
    -- Goalie stats
    saves              SMALLINT,
    shots_against      SMALLINT,
    goals_against      SMALLINT,
    decision           TEXT,
    PRIMARY KEY (game_id, player_id)
);

CREATE INDEX idx_appearances_player        ON appearances(player_id);
CREATE INDEX idx_appearances_game_team     ON appearances(game_id, team_id);
CREATE INDEX idx_appearances_player_team   ON appearances(player_id, team_id);

-- =========================================================================
-- Goals (populated in phase 6 — play-by-play ingestion)
-- =========================================================================

CREATE TABLE goals (
    goal_id            BIGSERIAL PRIMARY KEY,
    game_id            BIGINT NOT NULL REFERENCES games(game_id) ON DELETE CASCADE,
    team_id            INTEGER NOT NULL REFERENCES teams(team_id),
    period             SMALLINT NOT NULL,
    time_in_period     TEXT,
    scorer_id          INTEGER NOT NULL REFERENCES players(player_id),
    assist1_id         INTEGER REFERENCES players(player_id),
    assist2_id         INTEGER REFERENCES players(player_id),
    strength           TEXT,
    empty_net          BOOLEAN NOT NULL DEFAULT FALSE
);

CREATE INDEX idx_goals_game        ON goals(game_id);
CREATE INDEX idx_goals_scorer      ON goals(scorer_id);
CREATE INDEX idx_goals_assist1     ON goals(assist1_id) WHERE assist1_id IS NOT NULL;
CREATE INDEX idx_goals_assist2     ON goals(assist2_id) WHERE assist2_id IS NOT NULL;

-- =========================================================================
-- Edge types registry
-- =========================================================================
-- Drives the API's discovery endpoint and the frontend's filter UI.
-- `is_directed`:
--   * false: undirected. Builders enforce player_a_id < player_b_id.
--           Each pair stored once.
--   * true:  directed. player_a_id = "from", player_b_id = "to".
--           A pair can have two rows: A→B and B→A.

CREATE TABLE edge_types (
    edge_type     TEXT PRIMARY KEY,
    display_name  TEXT NOT NULL,
    description   TEXT,
    is_directed   BOOLEAN NOT NULL DEFAULT FALSE,
    is_built      BOOLEAN NOT NULL DEFAULT FALSE,
    last_built_at TIMESTAMPTZ
);

INSERT INTO edge_types (edge_type, display_name, description, is_directed) VALUES
  ('teammate',
   'Teammates',
   'Played in at least one game on the same team.',
   FALSE),
  ('opponent',
   'Opponents',
   'Played in at least one game on opposing teams.',
   FALSE),
  ('goal_assist',
   'Goal feeds (directed)',
   'A assisted on a goal scored by B. Counts primary and secondary assists separately in attributes.',
   TRUE),
  ('point_connection',
   'Point connections',
   'Both players were credited on the same goal: G-A1, G-A2, or A1-A2.',
   FALSE);

-- =========================================================================
-- Edges — ONE TABLE for all relationship types, directed or undirected.
-- =========================================================================
-- Columns:
--   edge_type            — discriminator, FK to edge_types
--   player_a_id          — for undirected: the LOWER of the pair (canonical)
--                           for directed:   the "from" side (e.g. the assister)
--   player_b_id          — for undirected: the HIGHER of the pair
--                           for directed:   the "to" side (e.g. the scorer)
--   regular_season_count — number of qualifying events in regular-season games
--   playoff_count        — same, for playoffs
--   preseason_count      — same, for preseason (always 0 for scoring types)
--   total_count          — computed sum
--   first_season         — earliest season this edge has any count
--   last_season          — latest season this edge has any count
--   attributes           — JSONB for edge-type-specific metadata.
--                          teammate/opponent: {"dressed_only_edge": bool}
--                          goal_assist:       {"primary_assists": int, "secondary_assists": int}
--                          point_connection:  {"as_g_a1": int, "as_g_a2": int, "as_a1_a2": int}
--
-- Note: no CHECK constraint enforcing a<b — builders enforce the rule per
-- edge type. Undirected builders use LEAST/GREATEST in the INSERT; directed
-- builders preserve direction. The reason for not putting a conditional
-- CHECK here is that Postgres doesn't allow CHECK constraints that reference
-- other tables (we'd need a trigger), and the application-level discipline
-- is sufficient.

CREATE TABLE edges (
    edge_type              TEXT NOT NULL REFERENCES edge_types(edge_type),
    player_a_id            INTEGER NOT NULL REFERENCES players(player_id),
    player_b_id            INTEGER NOT NULL REFERENCES players(player_id),
    regular_season_count   INTEGER NOT NULL DEFAULT 0,
    playoff_count          INTEGER NOT NULL DEFAULT 0,
    preseason_count        INTEGER NOT NULL DEFAULT 0,
    total_count            INTEGER GENERATED ALWAYS AS
                              (regular_season_count + playoff_count + preseason_count) STORED,
    first_season           INTEGER NOT NULL,
    last_season            INTEGER NOT NULL,
    attributes             JSONB NOT NULL DEFAULT '{}'::JSONB,
    PRIMARY KEY (edge_type, player_a_id, player_b_id),
    CHECK (player_a_id <> player_b_id)
);

-- Neighbor lookups by either endpoint, filtered by type.
CREATE INDEX idx_edges_type_a       ON edges(edge_type, player_a_id);
CREATE INDEX idx_edges_type_b       ON edges(edge_type, player_b_id);
-- Top-N partners by total count for a given type — drives leaderboards.
CREATE INDEX idx_edges_type_total   ON edges(edge_type, total_count DESC);

-- =========================================================================
-- Edge seasons — per-season breakdown of every edge.
-- =========================================================================
-- Used when a season or season-range filter is applied. For unfiltered
-- queries we just hit `edges` and ignore this table entirely.
--
-- Storage estimate: ~tens of millions of rows at full historical scale.
-- This is large but well within Postgres comfort range; the partial-table
-- pattern means we touch it only when needed.

CREATE TABLE edge_seasons (
    edge_type              TEXT NOT NULL,
    player_a_id            INTEGER NOT NULL,
    player_b_id            INTEGER NOT NULL,
    season                 INTEGER NOT NULL,
    regular_season_count   INTEGER NOT NULL DEFAULT 0,
    playoff_count          INTEGER NOT NULL DEFAULT 0,
    preseason_count        INTEGER NOT NULL DEFAULT 0,
    total_count            INTEGER GENERATED ALWAYS AS
                              (regular_season_count + playoff_count + preseason_count) STORED,
    attributes             JSONB NOT NULL DEFAULT '{}'::JSONB,
    PRIMARY KEY (edge_type, player_a_id, player_b_id, season),
    FOREIGN KEY (edge_type, player_a_id, player_b_id)
      REFERENCES edges(edge_type, player_a_id, player_b_id) ON DELETE CASCADE
);

-- Lookup patterns:
--   (1) "edges of type T for player X in season S":
--       use idx_edge_seasons_type_season_a or _b.
--   (2) "edges of type T for player X across a season range":
--       same indexes, range scan on season.
--   (3) "who played in season S, type T":
--       use idx_edge_seasons_type_season for the season-first lookup.
CREATE INDEX idx_edge_seasons_type_season_a
    ON edge_seasons(edge_type, player_a_id, season);
CREATE INDEX idx_edge_seasons_type_season_b
    ON edge_seasons(edge_type, player_b_id, season);
CREATE INDEX idx_edge_seasons_season_type
    ON edge_seasons(season, edge_type);

-- =========================================================================
-- Scrape error log
-- =========================================================================

CREATE TABLE scrape_errors (
    id            SERIAL PRIMARY KEY,
    occurred_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    phase         TEXT NOT NULL,
    game_id       BIGINT,
    player_id     INTEGER,
    endpoint      TEXT,
    error_message TEXT
);

CREATE INDEX idx_scrape_errors_phase ON scrape_errors(phase, occurred_at DESC);
