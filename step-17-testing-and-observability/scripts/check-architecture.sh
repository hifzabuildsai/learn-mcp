#!/usr/bin/env bash
# Enforces ARCHITECTURE.md rules that a search can check.
#
# This check CANNOT catch:
# - A tool that opens a transaction through an indirect helper besides src/db.ts
# - Dynamic import of "pg" built from a variable
# - A KV key assembled from parts that are not the string org: in source
# - Runtime tenant leaks in SQL that omit org_id (covered by tests, not this grep)
# - A rule change slipped in with the code it governs (review must split those)
#
# Fails (non-zero) if src/ is missing, a search cannot run, or a rule is crossed.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

if [[ ! -d src ]]; then
  echo "ARCHITECTURE: src/ is missing." >&2
  exit 1
fi

exec node scripts/check-architecture.mjs
