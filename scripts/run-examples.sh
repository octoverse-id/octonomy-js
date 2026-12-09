#!/bin/sh
# Run every runnable example twice against the dev server (booting one first if
# none is up), against the built package, and require the second run to print
# what the first did: each example finds what an earlier run made instead of
# re-creating it (DX-4). `make examples` builds first.
#
# Exit codes: 0 every example ran twice and printed the same; 1 a run failed or
# the two runs printed different output.
set -eu

root=$(CDPATH='' cd -- "$(dirname -- "$0")/.." && pwd)
cd "$root"
# The examples' tsconfig has no `paths`, so the package's name resolves to dist/.
TSX_TSCONFIG_PATH="$root/examples/tsconfig.json"
export TSX_TSCONFIG_PATH

out=$(mktemp -d)
trap 'rm -rf "$out"' EXIT
# dash runs no EXIT trap when a signal kills it; exiting from the signal's trap does.
trap 'exit 129' HUP
trap 'exit 130' INT
trap 'exit 143' TERM

# Boot the server, if none is up, outside the compared runs: a cold boot prints to stdout (in
# GitHub Actions, the ::add-mask:: lines for its fresh tokens, which must reach the log to mask
# them), and would make the first run's output differ from the second's. The health example only
# reads; its output goes to the log as it is, not into a compared file.
echo "boot  the dev server, unless one is up (examples/health.ts)"
sh scripts/octonomy-dev-server run examples/health.ts

status=0
for example in quickstart tags aliases assignments audit-logs health; do
    failed=0
    for run in 1 2; do
        # stdout is the output compared; stderr holds the dev server's own log lines.
        if ! sh scripts/octonomy-dev-server run "examples/$example.ts" \
            >"$out/$example.$run" 2>"$out/$example.$run.err"; then
            echo "FAIL  examples/$example.ts, run $run:"
            sed 's/^/  /' "$out/$example.$run" "$out/$example.$run.err"
            failed=1
            break
        fi
    done
    if [ "$failed" = 1 ]; then
        status=1
    elif cmp -s "$out/$example.1" "$out/$example.2"; then
        echo "ok    examples/$example.ts"
        sed 's/^/  /' "$out/$example.1"
    else
        echo "FAIL  examples/$example.ts printed something else the second time:"
        diff "$out/$example.1" "$out/$example.2" | sed 's/^/  /' || true
        status=1
    fi
done
exit "$status"
