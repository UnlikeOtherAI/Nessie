#!/bin/sh
# queue.sh <file> — runs "<task> <effort> [attempt]" lines, two at a time, and records subscription use after each.
cd "$(dirname "$0")" || exit 1
work=${EFFORT_EVAL_HOME:-/Users/Shared/nessie-effort-eval}
xargs -P 2 -L 1 sh -c 'node run.mjs "$@" >>"$0/queue.log" 2>&1; node limits.mjs >>"$0/limits.jsonl"' "$work" <"$1"
