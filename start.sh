#!/usr/bin/env bash
# Start SceneClaw: backend (127.0.0.1:9899, internal) + frontend = the editor (default 127.0.0.1:9898). Ctrl+C stops both.
#   ./start.sh            install missing dependencies, start both quietly: a startup banner, then the address to open
#   ./start.sh --debug    the same, but stream the backend and frontend output live ([backend] / [frontend] lines)
#   ./start.sh restart    stop whatever is already running first, then start (interrupts running renders!)
#   ./start.sh stop       stop both and exit
#   ./start.sh --allow-all-origins   let ANY host name / origin / client use the editor's API (also SCENECLAW_ALLOW_ALL_ORIGINS=1). There is NO login: only on a trusted network.
#   ./start.sh --host 0.0.0.0 --port 8080    where the editor listens (a flag wins over SCENECLAW_HOST / SCENECLAW_PORT, set in the
#                         environment or in .env; defaults 127.0.0.1 and 9898). The internal API stays on 127.0.0.1:9899.
# Quiet mode still writes everything to <data>/logs/backend.out and frontend.out (shown automatically if the start fails).
set -u
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_URL="https://www.github.com/Mahmoud7Osman/SceneClawStudio"

DEBUG=0; CMD=""; FHOST=""; FPORT=""; FALL=""
usage() { echo "usage: ./start.sh [--debug] [--host <address>] [--port <number>] [--allow-all-origins] [stop | restart]   (or SCENECLAW_HOST / SCENECLAW_PORT in the environment or .env)"; }
while [ $# -gt 0 ]; do
  case "$1" in
    --debug|-d) DEBUG=1 ;;
    stop|restart) CMD="$1" ;;
    --host) [ $# -ge 2 ] || { echo "--host needs an address"; usage; exit 2; }; FHOST="$2"; shift ;;
    --host=*) FHOST="${1#*=}" ;;
    --port|-p) [ $# -ge 2 ] || { echo "--port needs a number"; usage; exit 2; }; FPORT="$2"; shift ;;
    --port=*) FPORT="${1#*=}" ;;
    --allow-all-origins) FALL=1 ;;
    -h|--help) usage; exit 0 ;;
    *) echo "unknown option: $1"; usage; exit 2 ;;
  esac
  shift
done
# where the editor listens: flag > SCENECLAW_HOST / SCENECLAW_PORT in the environment > the same in .env > 127.0.0.1 : 9898
envfile() { grep -Es "^$1=" "$ROOT/.env" 2>/dev/null | tail -1 | cut -d= -f2- | sed -e 's/^["'\'']//' -e 's/["'\'']$//' -e 's/[[:space:]]*$//'; }
ED_HOST="${FHOST:-${SCENECLAW_HOST:-$(envfile SCENECLAW_HOST)}}"; ED_HOST="${ED_HOST:-127.0.0.1}"
ED_PORT="${FPORT:-${SCENECLAW_PORT:-$(envfile SCENECLAW_PORT)}}"; ED_PORT="${ED_PORT:-9898}"
case "$ED_PORT" in ''|*[!0-9]*) echo "invalid port: $ED_PORT (a number from 1 to 65535)"; exit 2 ;; esac
{ [ "$ED_PORT" -ge 1 ] && [ "$ED_PORT" -le 65535 ]; } || { echo "invalid port: $ED_PORT (a number from 1 to 65535)"; exit 2; }
[ "$ED_PORT" = 9899 ] && { echo "port 9899 is the internal API: pick another port for the editor."; exit 2; }
case "$ED_HOST" in *[!A-Za-z0-9.:_-]*|'') echo "invalid host: $ED_HOST"; exit 2 ;; esac
# the address to PROBE and to show: a wildcard bind answers on localhost
case "$ED_HOST" in 0.0.0.0|::|'[::]') SHOWHOST=localhost; PROBEHOST=127.0.0.1 ;; *) SHOWHOST="$ED_HOST"; PROBEHOST="$ED_HOST" ;; esac
EDITOR_URL="http://$SHOWHOST:$ED_PORT"
ALLOW_ALL="${FALL:-${SCENECLAW_ALLOW_ALL_ORIGINS:-$(envfile SCENECLAW_ALLOW_ALL_ORIGINS)}}"
case "$ALLOW_ALL" in 1|true|yes|on|TRUE|YES|ON) export SCENECLAW_ALLOW_ALL_ORIGINS=1 ;; *) unset SCENECLAW_ALLOW_ALL_ORIGINS; ALLOW_ALL= ;; esac
export VITE_HOST="$ED_HOST" FRONTEND_PORT="$ED_PORT" # read by the frontend server and the backend (webhook / page links)

# data folder: SCENECLAW_HOME (or the old SCENEFLOW_HOME), else ~/sceneclaw-studio. Installs from before the SceneClaw rename keep using
# ~/sceneflow-studio or ~/claude-sceneflow-studio (nothing is moved).
if [ -n "${SCENECLAW_HOME:-}" ]; then DATA="$SCENECLAW_HOME"; elif [ -n "${SCENEFLOW_HOME:-}" ]; then DATA="$SCENEFLOW_HOME"
elif [ -d "$HOME/sceneclaw-studio" ]; then DATA="$HOME/sceneclaw-studio"; elif [ -d "$HOME/sceneflow-studio" ]; then DATA="$HOME/sceneflow-studio"
elif [ -d "$HOME/claude-sceneflow-studio" ]; then DATA="$HOME/claude-sceneflow-studio"; else DATA="$HOME/sceneclaw-studio"; fi
LOGDIR="$DATA/logs"
mkdir -p "$LOGDIR"

# Match only OUR processes (other Vite/node apps on the machine must not be touched).
pids() {
  { pgrep -f "node src/index.js"; pgrep -f "$ROOT/frontend/node_modules/.bin/vite"; } | sort -u | while read -r pid; do
    case "$(readlink "/proc/$pid/cwd" 2>/dev/null)" in "$ROOT"/backend|"$ROOT"/frontend) echo "$pid";; esac
  done
}
stop() { local p; p=$(pids); [ -n "$p" ] && { echo "stopping: $p"; kill $p 2>/dev/null; sleep 1; }; return 0; }
up() { curl -s -o /dev/null "http://127.0.0.1:$1"; }      # the internal API
upf() { curl -s -o /dev/null "http://$PROBEHOST:$ED_PORT"; }   # the editor

case "$CMD" in
  stop) stop; exit 0 ;;
  restart) stop ;;
esac

# ---- colours and symbols ----------------------------------------------------------------------------------------------------------------
# Colour only on a terminal, never with NO_COLOR or TERM=dumb: 256 colours when the terminal has them, the basic 8 otherwise.
# Unicode symbols (block letters, spinner, ✔ ✘ ♥) only in a UTF-8 locale; any other gets plain ASCII.
C1=; C2=; GRN=; RED=; PINK=; LINK=; DIM=; BOLD=; RST=
if [ -t 1 ] && [ -z "${NO_COLOR:-}" ] && [ "${TERM:-dumb}" != dumb ]; then
  BOLD=$'\e[1m'; DIM=$'\e[2m'; RST=$'\e[0m'
  if [ "$(tput colors 2>/dev/null || echo 8)" -ge 256 ]; then
    C1=$'\e[38;5;45m'; C2=$'\e[38;5;141m'; GRN=$'\e[38;5;84m'; RED=$'\e[38;5;203m'; PINK=$'\e[38;5;205m'; LINK=$'\e[4;38;5;117m'
  else C1=$'\e[36m'; C2=$'\e[35m'; GRN=$'\e[32m'; RED=$'\e[31m'; PINK=$'\e[35m'; LINK=$'\e[4;36m'; fi
fi
case "${LC_ALL:-${LC_CTYPE:-${LANG:-}}}" in *[Uu][Tt][Ff]-8*|*[Uu][Tt][Ff]8*) UTF=1 ;; *) UTF=0 ;; esac
if [ "$UTF" = 1 ]; then OKM='✔'; BADM='✘'; HEART='♥'; ARROW='›'; frames='⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏'; NF=10
else OKM='OK'; BADM='X'; HEART='<3'; ARROW='>'; frames='|/-\'; NF=4; fi
SPIN=0; [ -t 1 ] && [ "$DEBUG" = 0 ] && SPIN=1

banner() {
  local row
  echo
  for row in \
    '  ______                                     @  ______  __' \
    ' /      \                                    @ /      \|  \' \
    '|  ▓▓▓▓▓▓\ _______  ______  _______   ______ @|  ▓▓▓▓▓▓\ ▓▓ ______  __   __   __' \
    '| ▓▓___\▓▓/       \/      \|       \ /      \@| ▓▓   \▓▓ ▓▓|      \|  \ |  \ |  \' \
    ' \▓▓    \|  ▓▓▓▓▓▓▓  ▓▓▓▓▓▓\ ▓▓▓▓▓▓▓\  ▓▓▓▓▓▓\@ ▓▓     | ▓▓ \▓▓▓▓▓▓\ ▓▓ | ▓▓ | ▓▓' \
    ' _\▓▓▓▓▓▓\ ▓▓     | ▓▓    ▓▓ ▓▓  | ▓▓ ▓▓    ▓▓@ ▓▓   __| ▓▓/      ▓▓ ▓▓ | ▓▓ | ▓▓' \
    '|  \__| ▓▓ ▓▓_____| ▓▓▓▓▓▓▓▓ ▓▓  | ▓▓ ▓▓▓▓▓▓▓▓@ ▓▓__/  \ ▓▓  ▓▓▓▓▓▓▓ ▓▓_/ ▓▓_/ ▓▓' \
    ' \▓▓    ▓▓\▓▓     \\▓▓     \ ▓▓  | ▓▓\▓▓     \@\▓▓    ▓▓ ▓▓\▓▓    ▓▓\▓▓   ▓▓   ▓▓' \
    '  \▓▓▓▓▓▓  \▓▓▓▓▓▓▓ \▓▓▓▓▓▓▓\▓▓   \▓▓ \▓▓▓▓▓▓▓@ \▓▓▓▓▓▓ \▓▓ \▓▓▓▓▓▓▓ \▓▓▓▓▓\▓▓▓▓'; do
    [ "$UTF" = 1 ] || row=${row//▓/#}
    printf '   %s%s%s%s%s%s\n' "$C1" "${row%%@*}" "$RST" "$C2" "${row##*@}" "$RST"
  done
  echo
  printf '   %s%sS T U D I O%s   %sby%s %sMahmoud Osman%s\n\n' "$BOLD" "$C1" "$RST" "$DIM" "$RST" "$BOLD" "$RST"
  printf '   %sBuild videos as a chain of nodes.%s Design your own multi-agent workflow, automate\n' "$BOLD" "$RST"
  printf '   your video production with agents, then turn it into a functioning web app or an\n'
  printf '   MCP server with one click.\n\n'
  printf '   %s%s%s\n' "$LINK" "$REPO_URL" "$RST"
  echo
}
step() { [ "$DEBUG" = 1 ] || printf '   %s%s%s %s\n' "$C2" "$ARROW" "$RST" "$1"; }

banner
[ -n "${ALLOW_ALL:-}" ] && [ "$CMD" != stop ] && printf '   %s!%s %sAll origins are allowed%s: anyone who can reach the editor port can use the editor API (no login).\n\n' "$RED" "$RST" "$BOLD" "$RST"

if up 9899 || upf; then
  echo "Already running (backend :9899 / editor :$ED_PORT). Use './start.sh restart' to restart, or './start.sh stop'."
  exit 1
fi

# ---- Claude sign-in -------------------------------------------------------------------------------------------------------------------
# The agents run through the Claude Code CLI. "claude auth status" prints JSON ({"loggedIn": true, ...}); when you are not signed in,
# "claude auth login" runs right here in this terminal. An API key / token (ANTHROPIC_API_KEY, CLAUDE_CODE_OAUTH_TOKEN, in the
# environment or in .env) needs no sign-in. Never blocks the start: without a terminal, or if the sign-in fails, SceneClaw still starts.
claude_auth() {
  local bin="${CLAUDE_BIN:-claude}" out who
  if ! command -v "$bin" >/dev/null 2>&1; then
    printf '   %s!%s Claude Code ("%s") was not found: install it first (https://claude.com/product/claude-code). The agents cannot run without it.\n\n' "$RED" "$RST" "$bin"; return 0
  fi
  if [ -n "${ANTHROPIC_API_KEY:-}${CLAUDE_CODE_OAUTH_TOKEN:-}" ] || grep -Eqs '^(ANTHROPIC_API_KEY|CLAUDE_CODE_OAUTH_TOKEN)=.+' "$ROOT/.env"; then
    printf '   %s%s%s Claude: using the API key / token from your environment\n\n' "$GRN" "$OKM" "$RST"; return 0
  fi
  out=$("$bin" auth status 2>/dev/null) || true
  if printf '%s' "$out" | grep -Eq '"loggedIn"[[:space:]]*:[[:space:]]*true'; then
    who=$(printf '%s' "$out" | sed -n 's/.*"email"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' | head -1)
    printf '   %s%s%s Signed in to Claude%s\n\n' "$GRN" "$OKM" "$RST" "${who:+ as $who}"; return 0
  fi
  printf '   %s!%s You are not signed in to Claude.' "$RED" "$RST"
  if [ -t 0 ] && [ -t 1 ]; then
    printf ' Running %sclaude auth login%s here:\n\n' "$BOLD" "$RST"
    "$bin" auth login || true
    out=$("$bin" auth status 2>/dev/null) || true
    if printf '%s' "$out" | grep -Eq '"loggedIn"[[:space:]]*:[[:space:]]*true'; then
      who=$(printf '%s' "$out" | sed -n 's/.*"email"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' | head -1)
      printf '\n   %s%s%s Signed in to Claude%s\n\n' "$GRN" "$OKM" "$RST" "${who:+ as $who}"
    else
      printf '\n   %s!%s Still not signed in: SceneClaw starts anyway, but the agents will fail until you run %sclaude auth login%s.\n\n' "$RED" "$RST" "$BOLD" "$RST"
    fi
  else
    printf ' There is no terminal to ask in: run %sclaude auth login%s yourself (the agents fail until you do).\n\n' "$BOLD" "$RST"
  fi
}
claude_auth

# setup steps print their output only with --debug; otherwise it goes to a log and is shown only if the step fails
for d in backend frontend core; do
  [ -d "$ROOT/$d/node_modules" ] && continue
  if [ "$DEBUG" = 1 ]; then echo "installing $d dependencies…"; (cd "$ROOT/$d" && npm install) || exit 1
  else step "Installing $d dependencies (first run only)…"; (cd "$ROOT/$d" && npm install) > "$LOGDIR/setup.out" 2>&1 || { cat "$LOGDIR/setup.out"; echo "${RED}installing $d dependencies failed.${RST}"; exit 1; }; fi
done

# the ThreeD agent's model search/download server (3d-asset-server, pinned commit): installed once into the data folder; a failure only disables it
if [ ! -f "$DATA/tools/3d-asset-server/dist/cli.js" ]; then
  if [ "$DEBUG" = 1 ]; then SCENECLAW_HOME="$DATA" "$ROOT/scripts/install-asset-server.sh" || echo "warning: could not install 3d-asset-server: the ThreeD agent will only use your GLB pack."
  else step "Installing the 3D asset server (first run only)…"; SCENECLAW_HOME="$DATA" "$ROOT/scripts/install-asset-server.sh" > "$LOGDIR/setup.out" 2>&1 || echo "   ${RED}!${RST} could not install 3d-asset-server: the ThreeD agent will only use your GLB pack (details: $LOGDIR/setup.out)"; fi
fi

if [ "$DEBUG" = 1 ]; then cleanup() { trap - INT TERM EXIT; echo; echo "stopping…"; kill "$BACK" "$FRONT" 2>/dev/null; wait 2>/dev/null; }
else cleanup() { trap - INT TERM EXIT; printf '\r\033[K\n   %sStopping SceneClaw…%s\n' "$DIM" "$RST"; kill "$BACK" "$FRONT" 2>/dev/null; wait 2>/dev/null; printf '   %sBye!%s\n\n' "$DIM" "$RST"; }; fi
trap cleanup INT TERM EXIT

if [ "$DEBUG" = 1 ]; then
  (cd "$ROOT/backend"  && exec npm start)   > >(tee "$LOGDIR/backend.out"  | sed 's/^/[backend]  /') 2>&1 & BACK=$!
  (cd "$ROOT/frontend" && exec npm run dev) > >(tee "$LOGDIR/frontend.out" | sed 's/^/[frontend] /') 2>&1 & FRONT=$!
else
  (cd "$ROOT/backend"  && exec npm start)   > "$LOGDIR/backend.out"  2>&1 & BACK=$!
  (cd "$ROOT/frontend" && exec npm run dev) > "$LOGDIR/frontend.out" 2>&1 & FRONT=$!
fi

# wait until both answer (up to 20 s); a spinner shows in quiet mode
ok=0; n=0
while [ "$n" -lt 200 ]; do
  if [ $((n % 5)) = 0 ]; then
    up 9899 && upf && { ok=1; break; }
    kill -0 "$BACK" 2>/dev/null && kill -0 "$FRONT" 2>/dev/null || break
  fi
  [ "$SPIN" = 1 ] && printf '\r   %s%s%s Starting SceneClaw…' "$C1" "${frames:$((n % NF)):1}" "$RST"
  n=$((n + 1)); sleep 0.1
done
[ "$SPIN" = 1 ] && printf '\r\033[K'

if [ "$DEBUG" = 1 ]; then
  echo
  if [ "$ok" = 1 ]; then
    echo "  SceneClaw is up:  $EDITOR_URL   (API on :9899)"
  else
    echo "  SceneClaw did NOT start: $(up 9899 && echo 'backend :9899 answers' || echo 'backend :9899 is not answering'), $(upf && echo "frontend :$ED_PORT answers" || echo "frontend :$ED_PORT is not answering")."
    echo "  See the output above, or $LOGDIR/backend.out and $LOGDIR/frontend.out."
  fi
  echo "  Error log:        tail -f $LOGDIR/sceneclaw.jsonl"
  echo "  Ctrl+C to stop."
else
  if [ "$ok" = 1 ]; then
    printf '   %s%s%s %sSceneClaw Studio is running%s\n\n' "$GRN" "$OKM" "$RST" "$BOLD" "$RST"
    printf '     %sEditor%s    %s%s%s\n' "$DIM" "$RST" "$LINK" "$EDITOR_URL" "$RST"
    printf '     %sLogs%s      %s%s%s\n' "$DIM" "$RST" "$DIM" "$LOGDIR" "$RST"
    printf '     %sOutput%s    run %s./start.sh --debug%s to see the backend / frontend output\n\n' "$DIM" "$RST" "$BOLD" "$RST"
    printf '   %s%s%s %sEnjoying SceneClaw?%s It is free and open source. If it saves you time, you can help fund and\n' "$PINK" "$HEART" "$RST" "$BOLD" "$RST"
    printf '     support its development: star it, sponsor it or contribute at\n'
    printf '     %s%s%s\n\n' "$LINK" "$REPO_URL" "$RST"
    printf '   %sCtrl+C to stop.%s\n' "$DIM" "$RST"
  else
    printf '   %s%s%s %sSceneClaw did NOT start%s (%s, %s).\n\n' "$RED" "$BADM" "$RST" "$BOLD" "$RST" "$(up 9899 && echo 'backend :9899 answers' || echo 'backend :9899 is not answering')" "$(upf && echo "frontend :$ED_PORT answers" || echo "frontend :$ED_PORT is not answering")"
    for f in backend frontend; do printf '   %s── last lines of %s.out ──%s\n' "$DIM" "$f" "$RST"; tail -n 15 "$LOGDIR/$f.out" 2>/dev/null | sed 's/^/   /'; done
    printf '\n   Full logs: %s/backend.out and frontend.out. Run ./start.sh --debug to watch the output live.\n' "$LOGDIR"
  fi
fi
wait "$BACK" "$FRONT"
