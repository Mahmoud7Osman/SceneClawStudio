#!/usr/bin/env bash
# Start SceneClaw: backend (127.0.0.1:9899) + frontend (127.0.0.1:9898). Ctrl+C stops both.
#   ./start.sh            install missing dependencies, start both, stream their output
#   ./start.sh restart    stop whatever is already running first, then start (interrupts running renders!)
#   ./start.sh stop       stop both and exit
set -u
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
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
up() { curl -s -o /dev/null "http://127.0.0.1:$1"; }

case "${1:-}" in
  stop) stop; exit 0 ;;
  restart) stop ;;
esac

if up 9899 || up 9898; then
  echo "Already running (backend :9899 / frontend :9898). Use './start.sh restart' to restart, or './start.sh stop'."
  exit 1
fi

for d in backend frontend core; do
  [ -d "$ROOT/$d/node_modules" ] || { echo "installing $d dependencies…"; (cd "$ROOT/$d" && npm install) || exit 1; }
done

# the ThreeD agent's model search/download server (3d-asset-server, pinned commit): installed once into the data folder; a failure only disables it
[ -f "$DATA/tools/3d-asset-server/dist/cli.js" ] || SCENECLAW_HOME="$DATA" "$ROOT/scripts/install-asset-server.sh" || echo "warning: could not install 3d-asset-server: the ThreeD agent will only use your GLB pack."

cleanup() { trap - INT TERM EXIT; echo; echo "stopping…"; kill "$BACK" "$FRONT" 2>/dev/null; wait 2>/dev/null; }
trap cleanup INT TERM EXIT

(cd "$ROOT/backend"  && exec npm start)   > >(tee "$LOGDIR/backend.out"  | sed 's/^/[backend]  /') 2>&1 & BACK=$!
(cd "$ROOT/frontend" && exec npm run dev) > >(tee "$LOGDIR/frontend.out" | sed 's/^/[frontend] /') 2>&1 & FRONT=$!

ok=0; for _ in $(seq 40); do up 9899 && up 9898 && { ok=1; break; }; kill -0 "$BACK" 2>/dev/null && kill -0 "$FRONT" 2>/dev/null || break; sleep 0.5; done
echo
if [ "$ok" = 1 ]; then
  echo "  SceneClaw is up:  http://127.0.0.1:9898   (API on :9899)"
else
  echo "  SceneClaw did NOT start: $(up 9899 && echo 'backend :9899 answers' || echo 'backend :9899 is not answering'), $(up 9898 && echo 'frontend :9898 answers' || echo 'frontend :9898 is not answering')."
  echo "  See the output above, or $LOGDIR/backend.out and $LOGDIR/frontend.out."
fi
echo "  Error log:        tail -f $LOGDIR/sceneclaw.jsonl"
echo "  Ctrl+C to stop."
wait "$BACK" "$FRONT"
