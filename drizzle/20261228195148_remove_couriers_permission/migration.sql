-- The couriers screen is gone. `drivers.read` and `drivers.write` replace this
-- permission, and the seed gives them to the same roles. Its grants go with it.
DELETE FROM "permissions" WHERE "code" = 'couriers.write';
