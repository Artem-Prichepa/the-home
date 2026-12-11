-- The second hub moved to the south end of the map and its id changed from `east` to `south` (docs/DECISIONS.md,
-- "Два хаби на різних кінцях карти"). Saved runs keep location ids in plain columns and inside JSON text; both are
-- renamed here so old runs load with the new id. Inside JSON only the quoted string "east" is replaced: location ids
-- are always JSON strings, and no other value in the run state is the bare word `east`.

-- Catalog (the server rewrites it from server/content on start anyway); ON UPDATE CASCADE carries spots, links,
-- scenarios and the hub's stock along.
UPDATE "locations" SET "id" = 'south' WHERE "id" = 'east';

-- Runs.
UPDATE "runs" SET "location_id" = 'south' WHERE "location_id" = 'east';
UPDATE "runs" SET "prev_location_id" = 'south' WHERE "prev_location_id" = 'east';
UPDATE "runs" SET
  "edge_json" = REPLACE("edge_json", '"east"', '"south"'),
  "scene_json" = REPLACE("scene_json", '"east"', '"south"'),
  "combat_json" = REPLACE("combat_json", '"east"', '"south"'),
  "last_outcome_json" = REPLACE("last_outcome_json", '"east"', '"south"'),
  "visited_json" = REPLACE("visited_json", '"east"', '"south"'),
  "misc_json" = REPLACE("misc_json", '"east"', '"south"')
WHERE "edge_json" LIKE '%"east"%'
   OR "scene_json" LIKE '%"east"%'
   OR "combat_json" LIKE '%"east"%'
   OR "last_outcome_json" LIKE '%"east"%'
   OR "visited_json" LIKE '%"east"%'
   OR "misc_json" LIKE '%"east"%';

-- The world of each run.
UPDATE "run_points" SET "location_id" = 'south' WHERE "location_id" = 'east';
UPDATE "run_camps" SET "location_id" = 'south' WHERE "location_id" = 'east';
UPDATE "run_units" SET "at_location_id" = 'south' WHERE "at_location_id" = 'east';
UPDATE "run_units" SET "edge_from" = 'south' WHERE "edge_from" = 'east';
UPDATE "run_units" SET "edge_to" = 'south' WHERE "edge_to" = 'east';
UPDATE "run_units" SET "target_location_id" = 'south' WHERE "target_location_id" = 'east';
UPDATE "run_location_control" SET "location_id" = 'south' WHERE "location_id" = 'east';

-- The running action (a travel route), the journal and the battle map states.
UPDATE "run_actions" SET "payload_json" = REPLACE("payload_json", '"east"', '"south"') WHERE "payload_json" LIKE '%"east"%';
UPDATE "run_events" SET "data_json" = REPLACE("data_json", '"east"', '"south"') WHERE "data_json" LIKE '%"east"%';
UPDATE "run_map_states" SET "state_json" = REPLACE("state_json", '"east"', '"south"') WHERE "state_json" LIKE '%"east"%';
