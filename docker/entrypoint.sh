#!/bin/sh
# Starts the API, or the worker when GIBE_ROLE=worker. Both first bring the
# database up to date; whichever comes second waits and finds nothing to do.
# When that fails nothing starts, so the previous version keeps running.
set -e
if [ "$#" -gt 0 ]; then exec "$@"; fi

node --enable-source-maps dist/database/migrate.js

case "${GIBE_ROLE:-api}" in
  api) exec node --enable-source-maps dist/main.js ;;
  worker) exec node --enable-source-maps dist/worker.js ;;
  *) echo "GIBE_ROLE must be api or worker, not \"$GIBE_ROLE\"" >&2; exit 1 ;;
esac
