#!/usr/bin/env bash
# build_library.sh [only_gif]
# Reads pin_plan.json and renders every row's GIF into library/ via build_pin.sh.
# Each row supplies PIN_HEAD / PIN_SUB / PIN_PRICE / PIN_CTA from the plan.
# Optional arg: a single gif_filename to (re)build just that one row.
set -euo pipefail
cd "$(dirname "$0")"
export PYTHON="${PYTHON:-/c/Users/givei/AppData/Local/Programs/Python/Python312/python}"
mkdir -p library
ONLY="${1:-}"

# Emit tab-separated: gif<TAB>base<TAB>theme<TAB>head<TAB>sub<TAB>price<TAB>cta
"$PYTHON" -I -c '
import json,sys
rows=json.load(open("pin_plan.json",encoding="utf-8"))
out=open(1,"w",encoding="utf-8",newline="\n")
for r in rows:
    out.write("\t".join([r["gif_filename"],r["base_png"],r["theme"],
        r["headline"],r["subhead"],r["price"],r["cta"]])+"\n")
' > /tmp/pin_rows.tsv

n=0; ok=0; fail=0
while IFS=$'\t' read -r gif base theme head sub price cta; do
  [ -z "$gif" ] && continue
  if [ -n "$ONLY" ] && [ "$gif" != "$ONLY" ]; then continue; fi
  # resume-friendly: skip rows already rendered (unless rebuilding one via ONLY)
  if [ -z "$ONLY" ] && [ -s "library/$gif" ]; then continue; fi
  n=$((n+1))
  export PIN_HEAD="$head" PIN_SUB="$sub" PIN_PRICE="$price" PIN_CTA="$cta"
  if bash build_pin.sh "$base" "$theme" "library/$gif" >/dev/null 2>/tmp/pin_err.txt; then
    ok=$((ok+1)); echo "[$n] OK   $gif"
  else
    fail=$((fail+1)); echo "[$n] FAIL $gif"; cat /tmp/pin_err.txt
  fi
  # purge this row's frame dir immediately to keep disk footprint tiny
  rm -rf "fr_${gif%.gif}"
done < /tmp/pin_rows.tsv
echo "done: built=$ok failed=$fail of $n"
