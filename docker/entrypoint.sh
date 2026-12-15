#!/usr/bin/env bash
# Container entrypoint. Shows the same banner and status as ./start.sh (colours when the container has a terminal: docker run -t),
# registers the Voicebox MCP server with Claude (from VOICEBOX_URL), starts the backend and the frontend, waits until both answer,
# and prints where to open the editor. Meant to run in the foreground (docker run -it): Ctrl+C or closing the terminal stops it cleanly. The servers' own output goes to <data>/logs/backend.out and frontend.out; set
# SCENECLAW_DEBUG=1 to stream it here as well ([backend] / [frontend] lines). Also readable with:  docker logs sceneclaw
set -uo pipefail

APP="${APP_DIR:-/app}"
export LANG="${LANG:-C.UTF-8}"   # the block-letter banner needs a UTF-8 locale (banner.sh falls back to ASCII otherwise)
# shellcheck source=../scripts/banner.sh
. "$APP/scripts/banner.sh"

DEBUG=0; case "${SCENECLAW_DEBUG:-}" in 1|true|yes|on|TRUE|YES|ON) DEBUG=1 ;; esac
LOGDIR="$SCENECLAW_HOME/logs"
mkdir -p "$SCENECLAW_HOME" "$CLAUDE_CONFIG_DIR" "$LOGDIR"

# an empty ANTHROPIC_API_KEY= line in .env must not reach Claude as an (invalid) empty key
for v in ANTHROPIC_API_KEY CLAUDE_CODE_OAUTH_TOKEN VOICEBOX_URL; do [ -z "${!v:-}" ] && unset "$v"; done

ok()   { printf '   %s%s%s %s\n' "$GRN" "$OKM" "$RST" "$1"; }
warn() { printf '   %s!%s %s\n' "$RED" "$RST" "$1"; }
dim()  { printf '   %s%s%s\n' "$DIM" "$1" "$RST"; }

banner

# --- Claude authentication ------------------------------------------------------------------------------------------------
if [ -n "${ANTHROPIC_API_KEY:-}${CLAUDE_CODE_OAUTH_TOKEN:-}" ]; then
  ok "Claude: using the API key / token from your settings"
elif [ -f "$CLAUDE_CONFIG_DIR/.credentials.json" ]; then
  ok "Signed in to Claude"
else
  warn "Claude is not signed in: the agents will fail until you run  ${BOLD}docker exec -it sceneclaw claude login${RST}  (or set ANTHROPIC_API_KEY / CLAUDE_CODE_OAUTH_TOKEN in .env and recreate the container)."
fi

# --- Voicebox MCP (lives outside this container; its address comes from .env) ---------------------------------------------
if [ -n "${VOICEBOX_URL:-}" ]; then
  claude mcp remove voicebox --scope user >/dev/null 2>&1 || true
  if claude mcp add --scope user --transport http voicebox "$VOICEBOX_URL" --header "X-Voicebox-Client-Id: ${VOICEBOX_CLIENT_ID:-claude-code}" >/dev/null 2>&1; then
    if curl -s -o /dev/null -m 5 "${VOICEBOX_URL%/}/"; then ok "Voicebox: $VOICEBOX_URL"
    else
      warn "Voicebox is registered but not reachable at $VOICEBOX_URL right now."
      dim "If it runs on the host, use http://host.docker.internal:17493/mcp, start the container with --add-host=host.docker.internal:host-gateway,"
      dim "and make Voicebox listen on 0.0.0.0 (not only 127.0.0.1)."
    fi
  else
    warn "Could not register the Voicebox MCP server with Claude (speech 'Through Claude' mode will not work)."
  fi
else
  dim "Speech is off: VOICEBOX_URL is empty."
fi

# --- Fish Audio (a cloud API: nothing is installed for it; only says where the key comes from, never the key itself) -------------
# A key saved in the studio (Fish Audio node's side panel) lives in <data>/fish.json and WINS over FISH_API_KEY from .env.
if grep -Eqs '"apiKey"[[:space:]]*:[[:space:]]*"[^"]' "$SCENECLAW_HOME/fish.json"; then
  ok "Fish Audio: using the key saved in the studio"
  [ -n "${FISH_API_KEY:-}" ] && dim "(it wins over FISH_API_KEY from your settings; press “Remove saved key” in a Fish Audio node to use that one)"
elif [ -n "${FISH_API_KEY:-}" ]; then
  ok "Fish Audio: using FISH_API_KEY from your settings"
else
  dim "Fish Audio is off: no key (set FISH_API_KEY in .env, or paste it in a Fish Audio node)."
fi
echo

# --- start both servers ---------------------------------------------------------------------------------------------------
cleanup() {
  trap '' INT TERM HUP   # a second signal (tini forwards Ctrl+C too) must not interrupt the shutdown
  [ -t 1 ] && printf '\r\033[K'
  printf '\n   %sStopping SceneClaw…%s\n' "$DIM" "$RST"
  kill "$BACK" "$FRONT" 2>/dev/null; wait 2>/dev/null
  printf '   %sBye!%s\n\n' "$DIM" "$RST"
  exit 0
}
BACK=; FRONT=
trap cleanup INT TERM HUP   # HUP: the terminal running `docker run -it` was closed
if [ "$DEBUG" = 1 ]; then
  (cd "$APP/backend"  && exec node src/index.js)                  > >(tee "$LOGDIR/backend.out"  | sed -u 's/^/[backend]  /') 2>&1 & BACK=$!
  (cd "$APP/frontend" && exec ./node_modules/.bin/vite preview)   > >(tee "$LOGDIR/frontend.out" | sed -u 's/^/[frontend] /') 2>&1 & FRONT=$!
else
  (cd "$APP/backend"  && exec node src/index.js)                  > "$LOGDIR/backend.out"  2>&1 & BACK=$!
  (cd "$APP/frontend" && exec ./node_modules/.bin/vite preview)   > "$LOGDIR/frontend.out" 2>&1 & FRONT=$!
fi

# wait until both answer (up to 60 s); a spinner shows when there is a terminal
SPIN=0; [ -t 1 ] && [ "$DEBUG" = 0 ] && SPIN=1
up() { curl -s -o /dev/null -m 2 "http://127.0.0.1:$1"; }
ready=0; n=0
while [ "$n" -lt 600 ]; do
  if [ $((n % 5)) = 0 ]; then
    up "$PORT" && up "$FRONTEND_PORT" && { ready=1; break; }
    kill -0 "$BACK" 2>/dev/null && kill -0 "$FRONT" 2>/dev/null || break
  fi
  [ "$SPIN" = 1 ] && printf '\r   %s%s%s Starting SceneClaw…' "$C1" "${frames:$((n % NF)):1}" "$RST"
  n=$((n + 1)); sleep 0.1
done
[ "$SPIN" = 1 ] && printf '\r\033[K'

show_tails() {
  local f
  for f in backend frontend; do
    printf '   %s── last lines of %s.out ──%s\n' "$DIM" "$f" "$RST"; tail -n 15 "$LOGDIR/$f.out" 2>/dev/null | sed 's/^/   /'
  done
  printf '\n   Full logs: %s/backend.out and frontend.out (inside the container; the data volume keeps them).\n\n' "$LOGDIR"
}

if [ "$ready" != 1 ]; then
  printf '   %s%s%s %sSceneClaw did NOT start%s (backend :%s, editor :%s).\n\n' "$RED" "$BADM" "$RST" "$BOLD" "$RST" "$PORT" "$FRONTEND_PORT"
  [ "$DEBUG" = 1 ] || show_tails
  kill "$BACK" "$FRONT" 2>/dev/null; wait 2>/dev/null
  exit 1
fi

printf '   %s%s%s %sSceneClaw Studio is running%s\n\n' "$GRN" "$OKM" "$RST" "$BOLD" "$RST"
printf '     %sEditor%s    %shttp://localhost:%s%s   %s(use the host port you published with -p)%s\n' "$DIM" "$RST" "$LINK" "$FRONTEND_PORT" "$RST" "$DIM" "$RST"
[ "$DEBUG" = 1 ] || printf '     %sOutput%s    add %s-e SCENECLAW_DEBUG=1%s to stream the backend / frontend output here\n' "$DIM" "$RST" "$BOLD" "$RST"
printf '     %sStop%s      %sCtrl+C%s or close this terminal   %s(or: docker stop sceneclaw)%s\n\n' "$DIM" "$RST" "$BOLD" "$RST" "$DIM" "$RST"
support_note

# if one server dies, stop the other and exit with its code
wait -n "$BACK" "$FRONT"
code=$?
printf '\n   %s%s%s A SceneClaw server stopped unexpectedly (exit code %s).\n\n' "$RED" "$BADM" "$RST" "$code"
[ "$DEBUG" = 1 ] || show_tails
trap - INT TERM HUP
kill "$BACK" "$FRONT" 2>/dev/null; wait 2>/dev/null
exit "$code"
