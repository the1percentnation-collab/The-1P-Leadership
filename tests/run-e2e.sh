#!/usr/bin/env bash
# Runs an emulator e2e: `tests/run-e2e.sh purchase`, `reader`, `audiobook` or `notify`
# (the reader one needs READER_E2E_EPUB=/path/to/sample.epub).
# The Functions emulator needs fake secrets and an email provider it can
# reach; both files are gitignored and removed afterwards.
set -euo pipefail
WHICH="${1:-purchase}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
[ -d functions/node_modules ] || (cd functions && npm ci)
cleanup() { rm -f functions/.env.local functions/.secret.local; }
trap cleanup EXIT
cat > functions/.env.local <<ENV
EMAIL_PROVIDER=telnyx
TELNYX_API_KEY=KEYe2efake
TELNYX_API_BASE=http://127.0.0.1:8766/v2
CRM_TICK_SECRET=e2e-tick-secret
INDEED_INTAKE_SECRET=e2e-indeed-secret
META_PAGE_ACCESS_TOKEN=e2e-page-token
META_APP_SECRET=e2e-meta-secret
META_VERIFY_TOKEN=e2e-verify
META_GRAPH_BASE=http://127.0.0.1:8766
FUNCTIONS_BASE_URL=http://127.0.0.1:5001/demo-1p/us-central1
STRIPE_API_BASE=http://127.0.0.1:8766
GOOGLE_CALENDAR_API_BASE=http://127.0.0.1:8766/calendar/v3
ENV
# The sequence and attribution e2es send texts, which need a from number (a 555 test number).
{ [ "$WHICH" = sequence ] || [ "$WHICH" = attribution ] || [ "$WHICH" = sms-rules ]; } && printf "TELNYX_FROM_NUMBER=+14055550100\n" >> functions/.env.local
# The SMS rules e2e signs inbound texts with the same test-only keypair and
# carries a stand-in HELP message, to prove it is sent word for word.
[ "$WHICH" = sms-rules ] && printf "TELNYX_PUBLIC_KEY=Ak5i84uXNu9rb7YpeaPIhhopLtZ5G66V5ATM4+vxh0s=\nSMS_HELP_REPLY=Stand-in Brand: help at example.test or help@example.test. Reply STOP to opt out.\n" >> functions/.env.local
# The inbound e2e signs Telnyx webhooks with a test-only keypair.
[ "$WHICH" = inbound ] && printf "TELNYX_PUBLIC_KEY=Ak5i84uXNu9rb7YpeaPIhhopLtZ5G66V5ATM4+vxh0s=\nINBOUND_EMAIL_TOKEN=e2e-inbound-token\n" >> functions/.env.local
# Agent email: Google's sign-in, token and Gmail endpoints are a local stand-in.
{ [ "$WHICH" = agent-email ] || [ "$WHICH" = agent-crm-ui ]; } && printf "GOOGLE_OAUTH_CLIENT_ID=e2e-client\nGOOGLE_OAUTH_CLIENT_SECRET=e2e-client-secret\nGOOGLE_API_TEST_BASE=http://127.0.0.1:8766/google\n" >> functions/.env.local
cat > functions/.secret.local <<SEC
STRIPE_SECRET_KEY=sk_test_fake
STRIPE_WEBHOOK_SECRET=whsec_e2e_fake
SENDGRID_API_KEY=SG.fake
SEC
tests/node_modules/.bin/firebase emulators:exec --only auth,firestore,storage,functions \
  --project demo-1p "node tests/${WHICH}-e2e.test.mjs"
