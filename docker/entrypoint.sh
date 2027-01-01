#!/bin/sh
# Starts the API, or the worker when GIBE_ROLE=worker. Both first bring the
# database up to date; whichever comes second waits and finds nothing to do.
# When that fails nothing starts, so the previous version keeps running.
set -e
if [ "$#" -gt 0 ]; then exec "$@"; fi

node --enable-source-maps dist/database/migrate.js

case "${GIBE_ROLE:-api}" in
  api)
    # Test accounts for /docs, only while SWAGGER_PASSWORD is set.
    node --enable-source-maps dist/database/seed/reviewers.js || echo "The reviewer accounts could not be updated." >&2
    exec node --enable-source-maps dist/main.js ;;
  worker) exec node --enable-source-maps dist/worker.js ;;
  *) echo "GIBE_ROLE must be api or worker, not \"$GIBE_ROLE\"" >&2; exit 1 ;;
esac
