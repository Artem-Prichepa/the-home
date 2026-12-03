-- Free characteristic points of the hero (from level-ups); existing runs start with none.
ALTER TABLE "runs" ADD COLUMN "stat_points" INTEGER NOT NULL DEFAULT 0;
