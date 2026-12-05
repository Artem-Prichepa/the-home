-- State of the battle maps of `map` locations in a run (one row per visited map); deleted with the run.
CREATE TABLE "run_map_states" (
    "run_id" INTEGER NOT NULL,
    "map_id" TEXT NOT NULL,
    "state_json" TEXT NOT NULL,

    CONSTRAINT "run_map_states_pkey" PRIMARY KEY ("run_id","map_id")
);

ALTER TABLE "run_map_states" ADD CONSTRAINT "run_map_states_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;
