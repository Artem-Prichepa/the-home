-- Chosen class specializations of the hero (levels 4 and 8): a JSON array of ids; existing runs have chosen none.
ALTER TABLE "runs" ADD COLUMN "specializations_json" TEXT NOT NULL DEFAULT '[]';
