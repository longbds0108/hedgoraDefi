#!/usr/bin/env bash
# Runs the Foundry suite once and prints the counts the docs quote, so nobody types them by hand.
#
#   cd contracts && script/test-summary.sh            # default fuzz runs (foundry.toml)
#   FOUNDRY_FUZZ_RUNS=1000 script/test-summary.sh     # as in the QA list
#   script/test-summary.sh all                        # also the web unit tests and the keeper tests
#
# Output (machine-readable lines):
#   forge pass=<n> fail=<n> skip=<n> suites=<n> fuzz_runs=<n|default> date=<UTC>
#   web pass=<n> fail=<n>                      (with "all")
#   keeper unit_pass=<n> unit_fail=<n> e2e_pass=<n> e2e_fail=<n>   (with "all"; e2e needs anvil)
# Exit code: non-zero if any test failed or a summary line was not found.
set -euo pipefail
cd "$(dirname "$0")/.."

log=$(mktemp)
trap 'rm -f "$log"' EXIT
forge test 2>&1 | tee "$log" >/dev/null || true

# Foundry's final line, e.g. "Ran 19 test suites in 2.67s (8.71s CPU time): 216 tests passed, 0 failed, 4 skipped (220 total tests)"
line=$(grep -E '^Ran [0-9]+ test suites? in .*tests? passed' "$log" | tail -1 || true)
if [[ -z "$line" ]]; then
  echo "test-summary: no Foundry summary line found; last output:" >&2
  tail -20 "$log" >&2
  exit 2
fi
suites=$(sed -E 's/^Ran ([0-9]+) test suites?.*/\1/' <<<"$line")
pass=$(sed -E 's/.*: ([0-9]+) tests? passed.*/\1/' <<<"$line")
fail=$(sed -E 's/.*passed, ([0-9]+) failed.*/\1/' <<<"$line")
skip=$(sed -E 's/.*failed, ([0-9]+) skipped.*/\1/' <<<"$line")

echo "$line"
echo "forge pass=$pass fail=$fail skip=$skip suites=$suites fuzz_runs=${FOUNDRY_FUZZ_RUNS:-default} date=$(date -u +%Y-%m-%dT%H:%MZ)"
status=0
[[ "$fail" == "0" ]] || status=1

if [[ "${1:-}" == "all" ]]; then
  wlog=$(mktemp); klog=$(mktemp)
  trap 'rm -f "$log" "$wlog" "$klog"' EXIT
  (cd ../apps/web && npm test >"$wlog" 2>&1) || status=1
  wpass=$(grep -E '^ℹ pass [0-9]+' "$wlog" | awk '{print $3}')
  wfail=$(grep -E '^ℹ fail [0-9]+' "$wlog" | awk '{print $3}')
  echo "web pass=${wpass:-?} fail=${wfail:-?}"
  (cd ../keeper && npm test >"$klog" 2>&1) || status=1
  kpass=$(grep -E '^ℹ pass [0-9]+' "$klog" | awk '{print $3}')
  kfail=$(grep -E '^ℹ fail [0-9]+' "$klog" | awk '{print $3}')
  epass=$(grep -cE '^PASS ' "$klog" || true)
  efail=$(grep -cE '^FAIL ' "$klog" || true)
  echo "keeper unit_pass=${kpass:-?} unit_fail=${kfail:-?} e2e_pass=$epass e2e_fail=$efail"
  [[ -n "$wpass" && -n "$kpass" ]] || status=2
fi
exit $status
