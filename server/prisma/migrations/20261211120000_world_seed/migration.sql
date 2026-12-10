-- One shared world per season (engine/worldSeed): every run keeps the seed and the season it was made in, so a new
-- season never changes the runs already going. Runs made before keep their own seed as the world seed and the season
-- `legacy`: their random streams stay exactly as they were.
ALTER TABLE "runs" ADD COLUMN "world_seed" INTEGER;
UPDATE "runs" SET "world_seed" = "rng_seed";
ALTER TABLE "runs" ALTER COLUMN "world_seed" SET NOT NULL;

ALTER TABLE "runs" ADD COLUMN "season" TEXT NOT NULL DEFAULT 'legacy';

-- Leaderboards are per season.
CREATE INDEX "idx_runs_season" ON "runs"("season", "status");
