#!/bin/sh
# Container start for single-service hosting (Render): apply database
# migrations, then replace this shell with the API process so it receives
# stop signals directly. docker compose runs migrate as its own service instead.
set -e
node dist/migrate.js
exec node dist/api.js
