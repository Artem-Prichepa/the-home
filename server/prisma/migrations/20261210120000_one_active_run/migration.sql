-- At most one active run per player: the database itself refuses a second one (two `POST /runs` at the same moment,
-- two server processes). Prisma's schema language has no partial indexes, so this index lives only in SQL.

-- Runs left active next to a newer active one (only a race before this index could make them) are ended as abandoned,
-- the same way `force` ends a run; the newest active run of each player stays.
UPDATE "runs" AS r
SET "status" = 'dead', "mode" = 'dead', "death_cause" = 'abandoned', "ended_at" = COALESCE(r."ended_at", NOW())
WHERE r."status" = 'active'
  AND EXISTS (SELECT 1 FROM "runs" AS newer WHERE newer."user_id" = r."user_id" AND newer."status" = 'active' AND newer."id" > r."id");

CREATE UNIQUE INDEX "uq_runs_one_active" ON "runs"("user_id") WHERE "status" = 'active';
