#!/usr/bin/env sh
# UpZe Web: starts the local server and opens the app.
cd "$(dirname "$0")" || exit 1
if ! command -v node >/dev/null 2>&1; then
  echo "Node.js is not installed. Get the LTS version from https://nodejs.org (or: pkg install nodejs on Termux)."
  exit 1
fi
( sleep 1; (xdg-open http://localhost:8787 || open http://localhost:8787 || termux-open-url http://localhost:8787) >/dev/null 2>&1 ) &
node server.js
