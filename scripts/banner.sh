# Shared look of start.sh and the Docker entrypoint (docker/entrypoint.sh): colours, symbols, the banner and the support note.
# Sourced, never run. Colour only when stdout is a terminal (docker run -t), so plain logs stay plain.
REPO_URL="${REPO_URL:-https://www.github.com/Mahmoud7Osman/SceneClawStudio}"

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

support_note() {
  printf '   %s%s%s %sEnjoying SceneClaw?%s It is free and open source. If it saves you time, you can help fund and\n' "$PINK" "$HEART" "$RST" "$BOLD" "$RST"
  printf '     support its development: star it, sponsor it or contribute at\n'
  printf '     %s%s%s\n\n' "$LINK" "$REPO_URL" "$RST"
}
