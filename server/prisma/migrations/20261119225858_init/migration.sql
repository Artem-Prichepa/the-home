-- CreateEnum
CREATE TYPE "LocationKind" AS ENUM ('hub', 'point');

-- CreateEnum
CREATE TYPE "EventContext" AS ENUM ('scenario', 'spot', 'road', 'friendly');

-- CreateEnum
CREATE TYPE "WeaponClass" AS ENUM ('melee', 'ranged');

-- CreateEnum
CREATE TYPE "RunStatus" AS ENUM ('active', 'dead');

-- CreateEnum
CREATE TYPE "PointStateKind" AS ENUM ('fresh', 'in_progress', 'recovering');

-- CreateEnum
CREATE TYPE "CampState" AS ENUM ('active', 'vacant');

-- CreateEnum
CREATE TYPE "UnitState" AS ENUM ('idle', 'moving', 'holding', 'returning');

-- CreateTable
CREATE TABLE "users" (
    "id" SERIAL NOT NULL,
    "login" TEXT NOT NULL,
    "login_key" TEXT NOT NULL,
    "password_hash" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "locations" (
    "id" TEXT NOT NULL,
    "kind" "LocationKind" NOT NULL,
    "type" TEXT NOT NULL,
    "danger" INTEGER NOT NULL,
    "x" DOUBLE PRECISION NOT NULL,
    "y" DOUBLE PRECISION NOT NULL,
    "icon_key" TEXT NOT NULL,
    "sort" INTEGER NOT NULL,

    CONSTRAINT "locations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "location_spots" (
    "location_id" TEXT NOT NULL,
    "id" TEXT NOT NULL,
    "x" DOUBLE PRECISION NOT NULL,
    "y" DOUBLE PRECISION NOT NULL,
    "search_minutes" INTEGER,
    "cover" INTEGER,
    "npc" TEXT,
    "icon_key" TEXT,
    "sort" INTEGER NOT NULL,

    CONSTRAINT "location_spots_pkey" PRIMARY KEY ("location_id","id")
);

-- CreateTable
CREATE TABLE "location_links" (
    "a_id" TEXT NOT NULL,
    "b_id" TEXT NOT NULL,
    "distance" DOUBLE PRECISION NOT NULL,
    "hours" INTEGER NOT NULL,
    "sort" INTEGER NOT NULL,

    CONSTRAINT "location_links_pkey" PRIMARY KEY ("a_id","b_id")
);

-- CreateTable
CREATE TABLE "scenarios" (
    "id" TEXT NOT NULL,
    "location_id" TEXT NOT NULL,
    "level" INTEGER NOT NULL,
    "is_anomaly" BOOLEAN NOT NULL DEFAULT false,
    "first_event_id" TEXT NOT NULL,
    "sort" INTEGER NOT NULL,

    CONSTRAINT "scenarios_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "events" (
    "id" TEXT NOT NULL,
    "scenario_id" TEXT,
    "context" "EventContext" NOT NULL,
    "kind" TEXT,
    "category" TEXT,
    "weight_day" DOUBLE PRECISION NOT NULL DEFAULT 1,
    "weight_night" DOUBLE PRECISION NOT NULL DEFAULT 1,
    "sort" INTEGER NOT NULL,

    CONSTRAINT "events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "event_choices" (
    "event_id" TEXT NOT NULL,
    "id" TEXT NOT NULL,
    "check_stat" TEXT,
    "check_dc_mod" INTEGER,
    "is_save" BOOLEAN NOT NULL DEFAULT false,
    "requires_json" TEXT,
    "sort" INTEGER NOT NULL,

    CONSTRAINT "event_choices_pkey" PRIMARY KEY ("event_id","id")
);

-- CreateTable
CREATE TABLE "event_outcomes" (
    "id" SERIAL NOT NULL,
    "event_id" TEXT NOT NULL,
    "choice_id" TEXT NOT NULL,
    "degree" TEXT NOT NULL,
    "effects_json" TEXT,
    "win_effects_json" TEXT,
    "combat_json" TEXT,
    "next_event_id" TEXT,
    "exit_flag" BOOLEAN NOT NULL DEFAULT false,
    "travel" TEXT,

    CONSTRAINT "event_outcomes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "enemies" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "level" INTEGER NOT NULL,
    "hp" INTEGER NOT NULL,
    "ac" INTEGER NOT NULL,
    "attack_bonus" INTEGER NOT NULL,
    "damage_dice" TEXT NOT NULL,
    "saves_json" TEXT NOT NULL,
    "xp" INTEGER NOT NULL,
    "weight_day" DOUBLE PRECISION NOT NULL,
    "weight_night" DOUBLE PRECISION NOT NULL,
    "icon_key" TEXT NOT NULL,
    "sort" INTEGER NOT NULL,

    CONSTRAINT "enemies_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "weapons" (
    "id" TEXT NOT NULL,
    "class" "WeaponClass" NOT NULL,
    "damage_dice" TEXT NOT NULL,
    "potency" INTEGER NOT NULL,
    "ammo_item_id" TEXT,
    "price" INTEGER NOT NULL,
    "rarity" TEXT NOT NULL,
    "icon_key" TEXT NOT NULL,
    "sort" INTEGER NOT NULL,

    CONSTRAINT "weapons_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "items" (
    "id" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "price" INTEGER NOT NULL,
    "rarity" TEXT NOT NULL,
    "icon_key" TEXT NOT NULL,
    "data_json" TEXT NOT NULL,
    "sort" INTEGER NOT NULL,

    CONSTRAINT "items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "hubs" (
    "hub_id" TEXT NOT NULL,
    "buy_mult" DOUBLE PRECISION NOT NULL,
    "sell_mult" DOUBLE PRECISION NOT NULL,

    CONSTRAINT "hubs_pkey" PRIMARY KEY ("hub_id")
);

-- CreateTable
CREATE TABLE "hub_stock" (
    "hub_id" TEXT NOT NULL,
    "item_id" TEXT NOT NULL,
    "price_mult" DOUBLE PRECISION NOT NULL,
    "sort" INTEGER NOT NULL,

    CONSTRAINT "hub_stock_pkey" PRIMARY KEY ("hub_id","item_id")
);

-- CreateTable
CREATE TABLE "runs" (
    "id" SERIAL NOT NULL,
    "user_id" INTEGER NOT NULL,
    "status" "RunStatus" NOT NULL,
    "mode" TEXT NOT NULL,
    "elapsed_minutes" INTEGER NOT NULL,
    "paused" BOOLEAN NOT NULL,
    "speed" INTEGER NOT NULL,
    "auto_pause" TEXT,
    "rng_seed" INTEGER NOT NULL,
    "tick_counter" INTEGER NOT NULL,
    "level" INTEGER NOT NULL,
    "xp" INTEGER NOT NULL,
    "hp" INTEGER NOT NULL,
    "pending_level_ups" INTEGER NOT NULL,
    "str" INTEGER NOT NULL,
    "dex" INTEGER NOT NULL,
    "con" INTEGER NOT NULL,
    "per" INTEGER NOT NULL,
    "cha" INTEGER NOT NULL,
    "food" INTEGER NOT NULL,
    "coupons" INTEGER NOT NULL,
    "coupons_earned_total" INTEGER NOT NULL,
    "kills" INTEGER NOT NULL,
    "clears" INTEGER NOT NULL,
    "clear_score" INTEGER NOT NULL,
    "location_id" TEXT NOT NULL,
    "prev_location_id" TEXT,
    "edge_json" TEXT,
    "scene_json" TEXT,
    "combat_json" TEXT,
    "last_outcome_json" TEXT,
    "modal" TEXT,
    "visited_json" TEXT NOT NULL,
    "misc_json" TEXT NOT NULL,
    "death_cause" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ended_at" TIMESTAMP(3),

    CONSTRAINT "runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "run_items" (
    "run_id" INTEGER NOT NULL,
    "item_id" TEXT NOT NULL,
    "qty" INTEGER NOT NULL,
    "equipped_slot" TEXT NOT NULL DEFAULT '',

    CONSTRAINT "run_items_pkey" PRIMARY KEY ("run_id","item_id","equipped_slot")
);

-- CreateTable
CREATE TABLE "run_points" (
    "run_id" INTEGER NOT NULL,
    "location_id" TEXT NOT NULL,
    "state" "PointStateKind" NOT NULL,
    "scenario_id" TEXT,
    "refresh_at_minutes" INTEGER NOT NULL,
    "cleared" BOOLEAN NOT NULL DEFAULT false,
    "spots_json" TEXT NOT NULL,

    CONSTRAINT "run_points_pkey" PRIMARY KEY ("run_id","location_id")
);

-- CreateTable
CREATE TABLE "run_camps" (
    "run_id" INTEGER NOT NULL,
    "id" INTEGER NOT NULL,
    "kind" TEXT NOT NULL,
    "location_id" TEXT NOT NULL,
    "pop" INTEGER NOT NULL,
    "state" "CampState" NOT NULL,
    "vacant_until_minutes" INTEGER NOT NULL,
    "spawn_ready_minutes" INTEGER NOT NULL,

    CONSTRAINT "run_camps_pkey" PRIMARY KEY ("run_id","id")
);

-- CreateTable
CREATE TABLE "run_units" (
    "run_id" INTEGER NOT NULL,
    "id" INTEGER NOT NULL,
    "kind" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "home_camp_id" INTEGER,
    "at_location_id" TEXT,
    "edge_from" TEXT,
    "edge_to" TEXT,
    "edge_elapsed" INTEGER,
    "edge_total" INTEGER,
    "state" "UnitState" NOT NULL,
    "target_location_id" TEXT,
    "wait_until_minutes" INTEGER NOT NULL,
    "hold_since_minutes" INTEGER NOT NULL,
    "stops" INTEGER NOT NULL,
    "born_at_minutes" INTEGER NOT NULL,

    CONSTRAINT "run_units_pkey" PRIMARY KEY ("run_id","id")
);

-- CreateTable
CREATE TABLE "run_location_control" (
    "run_id" INTEGER NOT NULL,
    "location_id" TEXT NOT NULL,
    "controlled_by" TEXT NOT NULL,
    "unit_id" INTEGER NOT NULL,
    "since_minutes" INTEGER NOT NULL,

    CONSTRAINT "run_location_control_pkey" PRIMARY KEY ("run_id","location_id")
);

-- CreateTable
CREATE TABLE "run_actions" (
    "run_id" INTEGER NOT NULL,
    "type" TEXT NOT NULL,
    "elapsed_minutes" INTEGER NOT NULL,
    "duration_minutes" INTEGER NOT NULL,
    "started_at_minutes" INTEGER NOT NULL,
    "payload_json" TEXT NOT NULL,

    CONSTRAINT "run_actions_pkey" PRIMARY KEY ("run_id")
);

-- CreateTable
CREATE TABLE "run_events" (
    "id" SERIAL NOT NULL,
    "run_id" INTEGER NOT NULL,
    "minute" INTEGER NOT NULL,
    "type" TEXT NOT NULL,
    "data_json" TEXT NOT NULL,

    CONSTRAINT "run_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "run_exposure_cooldowns" (
    "run_id" INTEGER NOT NULL,
    "source_key" TEXT NOT NULL,
    "until_minutes" INTEGER NOT NULL,

    CONSTRAINT "run_exposure_cooldowns_pkey" PRIMARY KEY ("run_id","source_key")
);

-- CreateIndex
CREATE UNIQUE INDEX "users_login_key_key" ON "users"("login_key");

-- CreateIndex
CREATE INDEX "events_context_kind_idx" ON "events"("context", "kind");

-- CreateIndex
CREATE UNIQUE INDEX "event_outcomes_event_id_choice_id_degree_key" ON "event_outcomes"("event_id", "choice_id", "degree");

-- CreateIndex
CREATE INDEX "idx_runs_user" ON "runs"("user_id", "status");

-- CreateIndex
CREATE INDEX "idx_runs_board_days" ON "runs"("status", "elapsed_minutes" DESC);

-- CreateIndex
CREATE INDEX "idx_runs_board_coupons" ON "runs"("status", "coupons_earned_total" DESC);

-- CreateIndex
CREATE INDEX "idx_runs_board_kills" ON "runs"("status", "kills" DESC);

-- CreateIndex
CREATE INDEX "idx_runs_board_clears" ON "runs"("status", "clear_score" DESC);

-- CreateIndex
CREATE INDEX "idx_run_events_run" ON "run_events"("run_id", "id");

-- AddForeignKey
ALTER TABLE "location_spots" ADD CONSTRAINT "location_spots_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "locations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "location_links" ADD CONSTRAINT "location_links_a_id_fkey" FOREIGN KEY ("a_id") REFERENCES "locations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "location_links" ADD CONSTRAINT "location_links_b_id_fkey" FOREIGN KEY ("b_id") REFERENCES "locations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "scenarios" ADD CONSTRAINT "scenarios_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "locations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "events" ADD CONSTRAINT "events_scenario_id_fkey" FOREIGN KEY ("scenario_id") REFERENCES "scenarios"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "event_choices" ADD CONSTRAINT "event_choices_event_id_fkey" FOREIGN KEY ("event_id") REFERENCES "events"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "event_outcomes" ADD CONSTRAINT "event_outcomes_event_id_choice_id_fkey" FOREIGN KEY ("event_id", "choice_id") REFERENCES "event_choices"("event_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "event_outcomes" ADD CONSTRAINT "event_outcomes_next_event_id_fkey" FOREIGN KEY ("next_event_id") REFERENCES "events"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hubs" ADD CONSTRAINT "hubs_hub_id_fkey" FOREIGN KEY ("hub_id") REFERENCES "locations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hub_stock" ADD CONSTRAINT "hub_stock_hub_id_fkey" FOREIGN KEY ("hub_id") REFERENCES "locations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "runs" ADD CONSTRAINT "runs_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "run_items" ADD CONSTRAINT "run_items_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "run_points" ADD CONSTRAINT "run_points_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "run_camps" ADD CONSTRAINT "run_camps_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "run_units" ADD CONSTRAINT "run_units_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "run_location_control" ADD CONSTRAINT "run_location_control_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "run_actions" ADD CONSTRAINT "run_actions_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "run_events" ADD CONSTRAINT "run_events_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "run_exposure_cooldowns" ADD CONSTRAINT "run_exposure_cooldowns_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Added by hand (Prisma schema has no CHECK constraints): a road takes at least one hour.
ALTER TABLE "location_links" ADD CONSTRAINT "location_links_hours_check" CHECK ("hours" >= 1);
