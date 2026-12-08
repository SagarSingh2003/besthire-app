#!/usr/bin/env bash
# BestHire API - full manual flow test
#
# Prereqs:
#   - API running:        npm run dev            (http://localhost:4000)
#   - PostgreSQL running: docker compose up -d
#   - jq installed:       sudo apt install jq   (or brew install jq)
#
# Optional:
#   - RESUME_PDF=/path/to/resume.pdf  to exercise the resume upload/extract steps
#     (needs MinIO/S3 configured in .env; extraction additionally needs GEMINI_API_KEY)
#
# Usage:
#   ./scripts/manual-flow.sh
#   BASE_URL=http://localhost:4000 RESUME_PDF=~/cv.pdf ./scripts/manual-flow.sh

set -uo pipefail

BASE_URL="${BASE_URL:-http://localhost:4000}"
API="$BASE_URL/api"
STAMP="$(date +%s)"
CAND_EMAIL="cand.$STAMP@example.com"
COMPANY_EMAIL="company.$STAMP@example.com"
PASSWORD="Password123!"

command -v jq >/dev/null || { echo "jq is required: sudo apt install jq"; exit 1; }
command -v curl >/dev/null || { echo "curl is required"; exit 1; }

section() { printf '\n\033[1;36m== %s ==\033[0m\n' "$1"; }
info()    { printf '   %s\n' "$1"; }

# req METHOD PATH TOKEN [JSON_BODY]
req() {
  local method=$1 path=$2 token=${3:-} body=${4:-}
  local args=(-s -X "$method" "$API$path")
  [[ -n "$token" ]] && args+=(-H "authorization: Bearer $token")
  if [[ -n "$body" ]]; then
    args+=(-H 'content-type: application/json' -d "$body")
  fi
  curl "${args[@]}"
}

# code_of METHOD PATH TOKEN [JSON_BODY] -> prints HTTP status (body to $LAST_BODY_FILE)
LAST_BODY_FILE=$(mktemp)
code_of() {
  local method=$1 path=$2 token=${3:-} body=${4:-}
  local args=(-s -o "$LAST_BODY_FILE" -w '%{http_code}' -X "$method" "$API$path")
  [[ -n "$token" ]] && args+=(-H "authorization: Bearer $token")
  if [[ -n "$body" ]]; then
    args+=(-H 'content-type: application/json' -d "$body")
  fi
  curl "${args[@]}"
}

section "0. Health + public jobs"
curl -s "$BASE_URL/health" | jq .
req GET /jobs "" | jq '{total, first: .jobs[0] | {id, slug, title, company: .company.name, companySize: .company.companySize}}'

section "1. Candidate signup"
CAND=$(req POST /auth/register "" "{\"email\":\"$CAND_EMAIL\",\"password\":\"$PASSWORD\",\"name\":\"Flow Candidate\",\"role\":\"CANDIDATE\"}")
CAND_TOKEN=$(echo "$CAND" | jq -r .token)
info "candidate: $CAND_EMAIL"

section "2. Candidate profile (details once, reused everywhere)"
req PUT /candidate/profile "$CAND_TOKEN" '{
  "headline": "Backend engineer - Node.js, PostgreSQL",
  "summary": "3 years building production APIs.",
  "skills": ["Node.js", "TypeScript", "PostgreSQL", "Fastify"],
  "location": "Bengaluru",
  "preferredWorkModes": ["REMOTE", "HYBRID"],
  "compMin": 1800000,
  "compMax": 2500000,
  "graduationStatus": "GRADUATED",
  "graduationYear": 2022,
  "yearsOfExperience": 3,
  "githubUrl": "https://github.com/example",
  "portfolioUrl": "https://example.dev",
  "phone": "+91-9000000000"
}' | jq '{completeness, profile: {skills: .profile.skills, compMin: .profile.compMin}}'

req GET /candidate/profile/completeness "$CAND_TOKEN" | jq .

section "3. Proof of work (only url + description; type/skills are derived)"
PROOF=$(req POST /candidate/proofs "$CAND_TOKEN" '{
  "url": "https://github.com/example/payments-api",
  "description": "Payments API in Node.js with a PostgreSQL ledger and Redis queue"
}')
PROOF_ID=$(echo "$PROOF" | jq -r .proof.id)
echo "$PROOF" | jq '.proof | {id, type, skills, description}'
info "derived type/skills come from the URL + description"
req GET /candidate/proofs "$CAND_TOKEN" | jq '.proofs | length'

section "4. Resume upload -> extract (optional: set RESUME_PDF)"
if [[ -n "${RESUME_PDF:-}" && -f "${RESUME_PDF:-}" ]]; then
  SIZE=$(wc -c < "$RESUME_PDF" | tr -d ' ')
  UPLOAD=$(req POST /candidate/resume/upload-url "$CAND_TOKEN" "{\"fileName\":\"resume.pdf\",\"contentType\":\"application/pdf\",\"size\":$SIZE}")
  UPLOAD_URL=$(echo "$UPLOAD" | jq -r .uploadUrl)
  OBJECT_KEY=$(echo "$UPLOAD" | jq -r .objectKey)
  info "PUT $RESUME_PDF -> storage (presigned, 10 min)"
  curl -s -o /dev/null -w '   PUT status: %{http_code}\n' -X PUT "$UPLOAD_URL" -H 'content-type: application/pdf' --data-binary "@$RESUME_PDF"
  req POST /candidate/resume/complete "$CAND_TOKEN" "{\"objectKey\":\"$OBJECT_KEY\"}" | jq .
  info "extraction returns a SUGGESTION only - nothing is saved:"
  req POST /candidate/resume/extract "$CAND_TOKEN" '{}' | jq .
  req GET /candidate/resume/url "$CAND_TOKEN" | jq '{expiresIn, url: (.url | split("?")[0])}'
else
  info "SKIPPED - run with RESUME_PDF=/path/to/resume.pdf (needs S3/MinIO + GEMINI_API_KEY)"
fi

section "5. Calibration (3 tests, one pick each)"
req GET /candidate/calibration "$CAND_TOKEN" | jq '{done, tests: [.tests[] | {key, question, options: [.options[].label]}]}'
for pair in "PROOF_PREFERENCE:PROOF_REQUIRED" "COMPANY_SIZE:MNC" "COMP_VS_SECURITY:MNC_LOW_COMP"; do
  KEY=${pair%%:*}; OPTION=${pair##*:}
  req POST /candidate/calibration/response "$CAND_TOKEN" "{\"testKey\":\"$KEY\",\"optionId\":\"$OPTION\"}" \
    | jq -c '.preferences | {companySizePreference, compPriority, valuesSecurityOverComp, strength}'
done
req GET /candidate/calibration/preferences "$CAND_TOKEN" | jq .

section "6. Onboarding job pair + feed"
MATCHES=$(req GET /candidate/onboarding/matches "$CAND_TOKEN")
JOB_A=$(echo "$MATCHES" | jq -r '.jobs[0].job.id')
JOB_B=$(echo "$MATCHES" | jq -r '.jobs[1].job.id')
echo "$MATCHES" | jq '{canCalibrate, jobs: [.jobs[] | {title: .job.title, score: .feedScore}]}'
if [[ "$JOB_A" != "null" && "$JOB_B" != "null" ]]; then
  req POST /candidate/onboarding/choice "$CAND_TOKEN" "{\"jobAId\":\"$JOB_A\",\"jobBId\":\"$JOB_B\",\"selected\":\"A\"}" \
    | jq '{saved: [.saved[] | {jobId, decision}], canCalibrate}'
else
  info "SKIPPED job pair (need at least 2 published jobs - run npm run db:seed)"
fi
info "feed (check meta.geminiUsed below; 80/20 exploration on page 1):"
req GET "/candidate/feed?limit=10" "$CAND_TOKEN" | jq '{total, meta: {geminiUsed: .meta.geminiUsed, cached: .meta.cached, calibration: .meta.calibration.signals}, items: [.items[] | {title: .job.title, fit: .fit.level, core: .match.coreScore, matched: .fit.matchedSkills, missing: .fit.missingSkills, exploration}]}'

section "7. Company signup + post a job"
COMPANY=$(req POST /auth/register "" "{\"email\":\"$COMPANY_EMAIL\",\"password\":\"$PASSWORD\",\"name\":\"Flow Company\",\"role\":\"COMPANY\"}")
COMPANY_TOKEN=$(echo "$COMPANY" | jq -r .token)
req POST /company/profile "$COMPANY_TOKEN" '{
  "name": "Flow Test Labs",
  "website": "https://flow.example",
  "industry": "SaaS",
  "description": "Created by manual-flow.sh"
}' | jq '.company | {id, name}'

JOB=$(req POST /company/jobs "$COMPANY_TOKEN" '{
  "title": "Flow Test Backend Engineer",
  "description": "Node.js + PostgreSQL backend role created by the flow script.",
  "skills": ["Node.js", "PostgreSQL"],
  "workMode": "REMOTE",
  "salaryMin": 2000000,
  "salaryMax": 3000000,
  "status": "PUBLISHED",
  "proofRequirements": [{"skill": "Node.js", "description": "Link a Node.js API you built", "required": true}],
  "applicationRequirements": {
    "requiredFields": ["salaryExpectation"],
    "customQuestions": [{"key": "noticePeriod", "label": "What is your notice period?", "type": "TEXT", "required": true}]
  }
}')
JOB_ID=$(echo "$JOB" | jq -r .job.id)
JOB_SLUG=$(echo "$JOB" | jq -r .job.slug)
echo "$JOB" | jq '.job | {id, slug, status}'

section "8. Public job detail"
req GET "/jobs/$JOB_SLUG" "" | jq '{title: .job.title, skills: .job.skills, company: .job.company.name}'

section "9. One-click apply (prefill -> proof gate -> apply)"
info "candidate job detail: fit explanation + what's already filled + what's missing"
req GET "/candidate/jobs/$JOB_SLUG" "$CAND_TOKEN" | jq '{fit: {level: .fit.level, score: .fit.score, matched: .fit.matchedSkills, missing: .fit.missingSkills, reasons: .fit.reasons, gaps: .fit.gaps}, prefill: {prefilled: .prefill.prefilled, missing: [.prefill.missing[] | {field, label}], missingProofRequirements: .prefill.missingProofRequirements}}'
info "prefill: what the profile already has vs what this job still needs"
req GET "/applications/prefill/$JOB_ID" "$CAND_TOKEN" | jq '{fit: .fit.level, prefilled, missing: [.missing[] | {field, label}], missingProofRequirements}'
info "apply WITHOUT the required proof -> expect 400:"
STATUS=$(code_of POST /applications "$CAND_TOKEN" "{\"jobId\":\"$JOB_ID\",\"proofIds\":[],\"answers\":{\"noticePeriod\":\"2 weeks\"}}")
echo "   HTTP $STATUS"; jq -c . "$LAST_BODY_FILE"
info "apply WITH proof + the one missing answer:"
APP=$(req POST /applications "$CAND_TOKEN" "{\"jobId\":\"$JOB_ID\",\"proofIds\":[\"$PROOF_ID\"],\"answers\":{\"noticePeriod\":\"2 weeks\"}}")
APP_ID=$(echo "$APP" | jq -r .application.id)
APP_CODE=$(echo "$APP" | jq -r .application.code)
echo "$APP" | jq '.application | {id, code, status, coreScore, priorityScore, hasRelevantProof}'
info "attribution code: $APP_CODE"

section "10. Company pipeline"
req GET "/company/applications?jobId=$JOB_ID" "$COMPANY_TOKEN" | jq '{total, applications: [.applications[] | {code, status, priorityScore, hasProof: (.proofIds | length > 0)}]}'
req GET "/company/applications/$APP_ID" "$COMPANY_TOKEN" | jq '{code: .application.code, candidate: .application.candidate.user.name, resumeDownloadUrl}'
req PATCH "/company/applications/$APP_ID/status" "$COMPANY_TOKEN" '{"status":"SHORTLISTED","note":"Strong proof"}' | jq '.application | {status}'

section "11. Hire -> dual confirmation -> admin verification -> fee"
HIRE=$(req POST "/company/applications/$APP_ID/hire" "$COMPANY_TOKEN" '{"annualSalary":2400000,"joiningDate":"2027-02-01T00:00:00.000Z"}')
HIRE_ID=$(echo "$HIRE" | jq -r .hire.id)
echo "$HIRE" | jq '.hire | {id, status, annualSalary, feePercent, feeAmount}'
ADMIN_TOKEN=$(req POST /auth/login "" '{"email":"admin@besthire.local","password":"Admin123!"}' | jq -r .token)
info "admin cannot verify before the candidate confirms (expect 400):"
STATUS=$(code_of POST "/admin/hires/$HIRE_ID/verify" "$ADMIN_TOKEN" '{}')
echo "   HTTP $STATUS"; jq -c . "$LAST_BODY_FILE"
req GET /candidate/hires "$CAND_TOKEN" | jq '[.hires[] | {id, status, feeAmount}]'
req POST "/candidate/hires/$HIRE_ID/confirm-joining" "$CAND_TOKEN" '{}' | jq '.hire | {status, candidateConfirmedAt}'

section "12. Admin: verify -> invoice -> mark paid"
req POST "/admin/hires/$HIRE_ID/verify" "$ADMIN_TOKEN" '{"note":"Offer letter on file"}' | jq '.hire | {status, verifiedAt}'
req POST "/admin/hires/$HIRE_ID/invoice" "$ADMIN_TOKEN" '{"invoiceRef":"INV-FLOW-001"}' | jq '.hire | {status, invoiceRef}'
req POST "/admin/hires/$HIRE_ID/mark-paid" "$ADMIN_TOKEN" '{"paymentRef":"PAY-FLOW-001"}' | jq '.hire | {status, paidAt}'
req GET /admin/stats "$ADMIN_TOKEN" | jq '{fees, hires, applications}'

section "13. Notifications"
req GET /notifications "$CAND_TOKEN" | jq '[.notifications[] | {type, title, isRead}]'
req POST /notifications/read-all "$CAND_TOKEN" '{}' | jq .

section "Done"
cat <<SUMMARY
   Candidate:     $CAND_EMAIL / $PASSWORD
   Company:       $COMPANY_EMAIL / $PASSWORD
   Job:           $JOB_ID  (slug: $JOB_SLUG)
   Application:   $APP_CODE  ($APP_ID)
   Hire:          $HIRE_ID
   Admin:         admin@besthire.local / Admin123!
SUMMARY
rm -f "$LAST_BODY_FILE"
