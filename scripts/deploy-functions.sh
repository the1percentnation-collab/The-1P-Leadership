#!/usr/bin/env bash
#
# Deploys the "default" Cloud Functions codebase, and says which kind of
# failure happened when one does.
#
# WHY A WRAPPER AT ALL
# --------------------
# `firebase deploy` exits 1 for two very different situations, and the fix for
# each is nothing like the fix for the other:
#
#   - It died before deploying anything — bad credentials, billing off, a
#     syntax error in functions/. Nothing shipped.
#   - It deployed, and specific named functions failed. Everything else DID
#     ship, so the blast radius is those names and no more.
#
# This reads the CLI's own end-of-run summary to tell them apart and prints the
# matching ::error::, because a deploy log is read by someone who needs to know
# whether production is half-updated.
#
# HISTORY (do not re-learn this the hard way)
# -------------------------------------------
# Between June and September 2026 this script also carried a tolerance list.
# Three scheduled functions — appointmentReminders, taskReminders and
# automationTick — had been removed from source while their Cloud Scheduler
# jobs stayed behind in the project. Firebase saw functions that existed in
# GCP but not in the code, tried to delete them on every run, and this
# project's deploy service account lacks cloudscheduler.jobs.delete, so the
# delete was refused and the deploy exited non-zero after successfully
# shipping every real function. Every backend deploy from 2026-06-14 onward
# was red for that reason alone, which is its own kind of outage: a pipeline
# that is always red reports nothing.
#
# The list made those three names non-fatal. All three were deleted from GCP
# in September 2026 and the list went with them, so this script is strict
# again — any function the CLI names now fails the build.
#
# The trap that created them is still open: this project can create a
# scheduled function but not its Cloud Scheduler job, and then cannot delete
# either, so exporting one is a one-way door and un-exporting it does not
# undo it. tests/no-scheduled-functions.test.cjs fails the build if anyone
# adds one, and .github/workflows/firebase-deploy-backend.yml runs that test
# before this script. Leave both in place. Time-based work belongs in
# runAutomationTick, the HTTP function .github/workflows/crm-tick.yml calls.
#
# RETRIES (December 2026)
# -----------------------
# The codebase has grown past 150 functions, and one deploy updates all of
# them. Google rate-limits those updates, so a deploy that follows another by
# a few minutes ends with "Quota Exceeded" on one or two functions and exits
# 1 even though every other function shipped. The names differ each time.
#
# A function the CLI names is now retried on its own, after a pause that lets
# the quota window pass, up to MAX_RETRIES times. This is not a tolerance
# list: nothing is skipped or forgiven. A function that still fails after the
# retries fails the build exactly as before, by name.

set -uo pipefail

MAX_RETRIES="${DEPLOY_MAX_RETRIES:-2}"
RETRY_PAUSE_SEC="${DEPLOY_RETRY_PAUSE_SEC:-120}"

LOG="$(mktemp)"
trap 'rm -f "$LOG"' EXIT

# Runs one `firebase deploy` for the given --only target, tee'd to $LOG.
deploy() {
  : > "$LOG"
  npx --yes firebase-tools deploy \
    --only "$1" \
    --project the-1p-leadership \
    --non-interactive \
    --force 2>&1 | tee "$LOG"
  return "${PIPESTATUS[0]}"
}

# The CLI ends a partially-failed run with:
#
#   Functions deploy had errors with the following functions:
#   <tab>someFunction(us-central1)
#   <tab>anotherFunction(us-central1)
#
# Prints those names, space separated, stopping at the first line that isn't
# one (the block is followed directly by "Function URL (...)" lines, with no
# blank line between). Prints nothing when the log has no such block.
failed_functions() {
  sed -e 's/\x1b\[[0-9;]*m//g' "$LOG" | awk '
    /Functions deploy had errors with the following functions:/ { collecting = 1; next }
    collecting {
      if ($0 ~ /^[[:space:]]+[A-Za-z0-9_]+\([a-z0-9-]+\)[[:space:]]*$/) {
        name = $0
        gsub(/^[[:space:]]+/, "", name)
        sub(/\(.*$/, "", name)
        print name
      } else {
        collecting = 0
      }
    }' | sort -u | tr '\n' ' ' | xargs || true
}

deploy functions
status=$?
if [ "$status" -eq 0 ]; then
  exit 0
fi

failed="$(failed_functions)"

# No summary block means the run died before deploying anything — a real
# failure (bad credentials, billing disabled, a syntax error in source).
# Retrying that would only repeat it.
if [ -z "$failed" ]; then
  echo "::error::Cloud Functions deploy failed. Rules and indexes in the previous step DID deploy. Functions v2 require the Blaze plan — a 403 mentioning 'requires billing to be enabled' on secretmanager.googleapis.com means billing is off for the-1p-leadership. See AUTH_SETUP.md step 1."
  exit 1
fi

attempt=1
while [ -n "$failed" ] && [ "$attempt" -le "$MAX_RETRIES" ]; do
  echo "::warning::Deploy attempt left these functions un-updated: ${failed}. Retrying only those in ${RETRY_PAUSE_SEC}s (retry ${attempt} of ${MAX_RETRIES})."
  sleep "$RETRY_PAUSE_SEC"
  # functions:a,functions:b — deploys just the named functions and deletes nothing.
  only="$(echo "$failed" | tr ' ' '\n' | sed 's/^/functions:/' | paste -sd, -)"
  deploy "$only"
  status=$?
  if [ "$status" -eq 0 ]; then
    echo "Retry ${attempt} deployed: ${failed}."
    exit 0
  fi
  still="$(failed_functions)"
  # A retry that died without naming anything has not cleared the earlier
  # failures, so keep reporting those names.
  [ -n "$still" ] && failed="$still"
  attempt=$((attempt + 1))
done

echo "::error::Cloud Functions deploy failed on ${failed}, after ${MAX_RETRIES} retries of those functions alone. Rules and indexes in the previous step DID deploy, as did every function not named here. If this mentions 'requires billing to be enabled' on secretmanager.googleapis.com, billing is off for the-1p-leadership — see AUTH_SETUP.md step 1."
exit 1
