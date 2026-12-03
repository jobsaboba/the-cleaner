#!/usr/bin/env bash
# Publish the latest static app and sheet data to GitHub Pages.
#
# Runs after pipeline/build.py. Only commits when the picks/results actually
# changed, so the generated timestamp alone does not create a commit every
# half hour. Any earlier unpushed commit is retried on the next run.
set -u
cd "$(dirname "$0")/.." || exit 1

if ! git rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  echo "publish: not a git repository"
  exit 0
fi

# Exit 0 when the sheet changed in a way that matters, 1 when only the
# generated timestamp moved. In the latter case, restore the committed copy
# so the working tree stays clean.
python3 - <<'PY'
import json
import subprocess
import sys
from pathlib import Path

path = Path("data/cleaner.json")
try:
    old = json.loads(subprocess.check_output(
        ["git", "show", "HEAD:data/cleaner.json"], stderr=subprocess.DEVNULL))
except Exception:
    sys.exit(0)

try:
    new = json.loads(path.read_text(encoding="utf-8"))
except Exception:
    sys.exit(0)

old.pop("generated", None)
new.pop("generated", None)
if old == new:
    try:
        committed = subprocess.check_output(
            ["git", "show", "HEAD:data/cleaner.json"])
        path.write_bytes(committed)
    except Exception:
        pass
    sys.exit(1)
sys.exit(0)
PY
data_changed=$?

if [ "$data_changed" -eq 0 ]; then
  git add -- data/cleaner.json
else
  # Keep the data file on the committed version when only the timestamp moved.
  git checkout -- data/cleaner.json 2>/dev/null || true
fi

git add -- index.html styles.css app.js sw.js manifest.webmanifest \
  .nojekyll icons README.md pipeline/build.py pipeline/publish.sh \
  run.sh .gitignore 2>/dev/null || true

if ! git diff --cached --quiet; then
  if ! git commit -m "cleaner: publish $(TZ=Europe/London date '+%F %H:%M')" >/dev/null; then
    echo "publish: commit failed" >&2
    exit 1
  fi
fi

GIT_TERMINAL_PROMPT=0 git push origin main >/dev/null 2>&1
rc=$?
if [ "$rc" -eq 0 ]; then
  echo "publish: $(git log -1 --format='%h %s')"
else
  echo "publish: push failed (exit $rc)" >&2
fi
exit "$rc"
