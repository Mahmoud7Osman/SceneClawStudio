#!/usr/bin/env bash
# Container entrypoint: registers the Voicebox MCP server with Claude (from VOICEBOX_URL), then starts the backend and the frontend.
set -uo pipefail

mkdir -p "$SCENEFLOW_HOME" "$CLAUDE_CONFIG_DIR"

# an empty ANTHROPIC_API_KEY= line in .env must not reach Claude as an (invalid) empty key
for v in ANTHROPIC_API_KEY CLAUDE_CODE_OAUTH_TOKEN VOICEBOX_URL; do [ -z "${!v:-}" ] && unset "$v"; done

# --- Voicebox MCP (lives outside this container; its address comes from .env) --------------------------------------------
if [ -n "${VOICEBOX_URL:-}" ]; then
  claude mcp remove voicebox --scope user >/dev/null 2>&1 || true
  if claude mcp add --scope user --transport http voicebox "$VOICEBOX_URL" --header "X-Voicebox-Client-Id: ${VOICEBOX_CLIENT_ID:-claude-code}" >/dev/null 2>&1; then
    echo "[entrypoint] Voicebox MCP registered with Claude: $VOICEBOX_URL"
  else
    echo "[entrypoint] WARNING: could not register the Voicebox MCP server with Claude (speech 'Through Claude' mode will not work)."
  fi
  if ! curl -s -o /dev/null -m 5 "${VOICEBOX_URL%/}/" ; then
    echo "[entrypoint] NOTE: Voicebox is not reachable at $VOICEBOX_URL right now. If it runs on the host, use http://host.docker.internal:17493/mcp,"
    echo "             start the container with --add-host=host.docker.internal:host-gateway, and make Voicebox listen on 0.0.0.0 (not only 127.0.0.1)."
  fi
else
  echo "[entrypoint] VOICEBOX_URL is empty: speech generation is disabled."
fi

# --- Claude authentication hint ------------------------------------------------------------------------------------------
if [ -z "${ANTHROPIC_API_KEY:-}" ] && [ -z "${CLAUDE_CODE_OAUTH_TOKEN:-}" ] && [ ! -f "$CLAUDE_CONFIG_DIR/.credentials.json" ]; then
  echo "[entrypoint] NOTE: Claude is not authenticated. Set ANTHROPIC_API_KEY (or CLAUDE_CODE_OAUTH_TOKEN) in .env, or run:  docker exec -it <container> claude login"
fi

# --- start both servers; if one dies, stop the other and exit --------------------------------------------------------------
(cd /app/backend && exec node src/index.js) & BACK=$!
(cd /app/frontend && exec ./node_modules/.bin/vite preview) & FRONT=$!
trap 'kill "$BACK" "$FRONT" 2>/dev/null; wait; exit 0' INT TERM
echo "[entrypoint] SceneFlow: frontend :$FRONTEND_PORT, backend :$PORT, data in $SCENEFLOW_HOME"
wait -n "$BACK" "$FRONT"
code=$?
kill "$BACK" "$FRONT" 2>/dev/null; wait 2>/dev/null
exit "$code"
