#!/bin/sh
set -eu
cd "$(dirname "$0")"
if command -v node >/dev/null && command -v pacat >/dev/null; then
    exec node server.js "$@"
fi
echo 'node または pacat が見つからないためブラウザで再生します。' >&2
exec xdg-open "$PWD/index.html"
