-- What opens after entering a location: the plan with spots (every existing location) or battle maps.
CREATE TYPE "LocationMode" AS ENUM ('plan', 'map');

ALTER TABLE "locations"
  ADD COLUMN "mode" "LocationMode" NOT NULL DEFAULT 'plan',
  ADD COLUMN "maps_json" TEXT,
  ADD COLUMN "start_map" TEXT,
  ADD COLUMN "start_entry" TEXT;
