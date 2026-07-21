#!/bin/sh
# Container startup: load factor data (idempotent), then launch the API.
# The import script waits for Postgres and skips if data is already present.
set -e

node scripts/import-ademe.js
node scripts/import-defra.js
exec node src/server.js
