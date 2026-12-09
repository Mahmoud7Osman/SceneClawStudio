#!/usr/bin/env bash
# Installs https://github.com/arielshad/3d-asset-server (Apache-2.0) at a pinned commit: the 3D asset search/download MCP server the ThreeD agent uses.
# Only the server part is built (the website is skipped). Idempotent: does nothing when the pinned commit is already built.
#   scripts/install-asset-server.sh [target-dir]      default: $ASSET_SERVER_DIR, else <data home>/tools/3d-asset-server
set -euo pipefail
REF="${ASSET_SERVER_REF:-d7c1fc11a1a2940bb00e22298ae9f24f6cce4230}"
DIR="${1:-${ASSET_SERVER_DIR:-${SCENECLAW_HOME:-$HOME/sceneclaw-studio}/tools/3d-asset-server}}"
if [ -f "$DIR/dist/cli.js" ] && [ "$(cat "$DIR/.sceneclaw-ref" 2>/dev/null)" = "$REF" ]; then echo "3d-asset-server $REF already installed in $DIR"; exit 0; fi
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
echo "installing 3d-asset-server $REF into $DIR …"
curl -fsSL "https://codeload.github.com/arielshad/3d-asset-server/tar.gz/$REF" | tar xz -C "$TMP" --strip-components=1
( cd "$TMP" && npm ci --include=dev --no-audit --no-fund --loglevel=error && npm run build:server --loglevel=error && npm prune --omit=dev --loglevel=error )
# replace the contents, not the folder itself: its parent may not be writable (Docker: /opt) or it may be a mount point
mkdir -p "$DIR"; find "$DIR" -mindepth 1 -delete; cp -a "$TMP"/. "$DIR"/; rm -rf "$TMP"; trap - EXIT
echo "$REF" > "$DIR/.sceneclaw-ref"
echo "3d-asset-server installed: $DIR/dist/cli.js"
