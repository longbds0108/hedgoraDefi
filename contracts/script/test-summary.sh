#!/usr/bin/env bash
# Runs the Foundry suite once and prints the counts the docs quote, so nobody types them by hand.
#
#   cd contracts && script/test-summary.sh            # default fuzz runs (foundry.toml)
#   FOUNDRY_FUZZ_RUNS=1000 script/test-summary.sh     # as in the QA list
#   script/test-summary.sh all                        # also the web unit tests and the keeper tests
#
# Output (machine-readable lines):
#   forge pass=<n> fail=<n> skip=<n> total=<n> suites=<n> invariants=<n> fuzz_runs=<n|default> forge_raw=<p>/<f>/<s> forge_version=<v> date=<UTC>
#   web pass=<n> fail=<n>                      (with "all")
#   keeper unit_pass=<n> unit_fail=<n> e2e_pass=<n> e2e_fail=<n> feed_e2e_pass=<n> feed_e2e_fail=<n>   (with "all"; e2e needs anvil)
# Exit code: non-zero if any test failed or a summary line was not found.
#
# Every invariant_* function counts as one test. Recent Foundry (1.8.x) runs the invariants of a contract as one
# shared campaign and counts it as 1 test in its final line, while older versions count each function; without
# this the same commit reads 213/4/217 on one machine and 217/4/221 on another. forge_raw keeps Foundry's own numbers.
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
raw_pass=$(sed -E 's/.*: ([0-9]+) tests? passed.*/\1/' <<<"$line")
raw_fail=$(sed -E 's/.*passed, ([0-9]+) failed.*/\1/' <<<"$line")
skip=$(sed -E 's/.*failed, ([0-9]+) skipped.*/\1/' <<<"$line")

# Grouped invariant campaigns ("<Contract> invariants:" ... "[PASS] invariant_x" ... " <Contract> invariants (runs: ...").
# For each group: Foundry counted 1 test (passed if no invariant failed); count its functions instead.
read -r g_pass g_fail i_pass i_fail < <(awk '
  /^[A-Za-z0-9_]+ invariants:$/ { ing = 1; gf = 0; next }
  ing && /^\[PASS\] invariant_/ { ip++ }
  ing && /^\[FAIL[^]]*\] invariant_/ { iff++; gf = 1 }
  ing && /^ [A-Za-z0-9_]+ invariants \(runs:/ { ing = 0; if (gf) gfail++; else gpass++ }
  END { print gpass + 0, gfail + 0, ip + 0, iff + 0 }' "$log")
pass=$(( raw_pass - g_pass + (g_pass + g_fail > 0 ? i_pass : 0) ))
fail=$(( raw_fail - g_fail + (g_pass + g_fail > 0 ? i_fail : 0) ))
invariants=$(grep -cE '^\[(PASS|FAIL[^]]*)\] invariant_' "$log" || true)
version=$(forge --version 2>/dev/null | sed -nE 's/^forge Version: ([^ ]+).*/\1/p; s/^forge ([0-9][^ ]*).*/\1/p' | head -1)

echo "$line"
echo "forge pass=$pass fail=$fail skip=$skip total=$((pass + fail + skip)) suites=$suites invariants=$invariants fuzz_runs=${FOUNDRY_FUZZ_RUNS:-default} forge_raw=$raw_pass/$raw_fail/$skip forge_version=${version:-unknown} date=$(date -u +%Y-%m-%dT%H:%MZ)"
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
  # keeper e2e lines are "PASS  <check>"; feed refresher e2e lines are "PASS  refresher <check>"
  fpass=$(grep -cE '^PASS  refresher ' "$klog" || true)
  ffail=$(grep -cE '^FAIL  refresher ' "$klog" || true)
  epass=$(( $(grep -cE '^PASS ' "$klog" || true) - fpass ))
  efail=$(( $(grep -cE '^FAIL ' "$klog" || true) - ffail ))
  echo "keeper unit_pass=${kpass:-?} unit_fail=${kfail:-?} e2e_pass=$epass e2e_fail=$efail feed_e2e_pass=$fpass feed_e2e_fail=$ffail"
  [[ -n "$wpass" && -n "$kpass" ]] || status=2
fi
exit $status
