#!/usr/bin/env bash
# Seeds the BestHire demo: one company, one candidate and a few published jobs.
# Idempotent - re-running logs in instead of failing when the accounts exist.
#
#   ./scripts/demo-seed.sh            # API defaults to http://localhost:4000/api
#   API=http://host:4000/api ./scripts/demo-seed.sh
set -euo pipefail
API=${API:-http://localhost:4000/api}

COMPANY_EMAIL=demo.company@besthire.local
CANDIDATE_EMAIL=demo.candidate@besthire.local
PASSWORD='Demo1234!'

req() { # METHOD PATH TOKEN [BODY]
  local m=$1 p=$2 t=${3:-} b=${4:-}
  local args=(-s -X "$m" "$API$p")
  [[ -n "$t" ]] && args+=(-H "authorization: Bearer $t")
  [[ -n "$b" ]] && args+=(-H 'content-type: application/json' -d "$b")
  curl "${args[@]}"
}

# Register, or log in when the account already exists.
session() { # EMAIL ROLE NAME
  local email=$1 role=$2 name=$3 out
  out=$(req POST /auth/register "" "{\"email\":\"$email\",\"password\":\"$PASSWORD\",\"name\":\"$name\",\"role\":\"$role\"}")
  if [[ "$(echo "$out" | jq -r '.token // empty')" == "" ]]; then
    out=$(req POST /auth/login "" "{\"email\":\"$email\",\"password\":\"$PASSWORD\"}")
  fi
  echo "$out" | jq -r .token
}

CO_TOKEN=$(session "$COMPANY_EMAIL" COMPANY "Demo Company")
req POST /company/profile "$CO_TOKEN" '{"name":"Acme Labs","industry":"Developer tools","description":"Demo company for the BestHire walkthrough."}' > /dev/null

if [[ "$(req GET "/company/jobs?limit=1" "$CO_TOKEN" | jq -r .total)" == "0" ]]; then
  req POST /company/jobs "$CO_TOKEN" '{"title":"Backend Engineer","description":"Own the API: Fastify, PostgreSQL, queues.","skills":["Go","PostgreSQL","APIs"],"workMode":"REMOTE","salaryMin":1800000,"salaryMax":2500000,"status":"PUBLISHED","experienceMin":2,"experienceMax":5}' > /dev/null
  req POST /company/jobs "$CO_TOKEN" '{"title":"Founding Product Engineer","description":"Full-stack ownership from day one.","skills":["TypeScript","React","Node.js"],"workMode":"HYBRID","location":"Bengaluru","salaryMin":2400000,"salaryMax":3600000,"status":"PUBLISHED","experienceMin":1,"experienceMax":4}' > /dev/null
  req POST /company/jobs "$CO_TOKEN" '{"title":"Data Analyst","description":"SQL, dashboards and experiments.","skills":["SQL","Python"],"workMode":"ONSITE","location":"Pune","salaryMin":1200000,"salaryMax":1800000,"status":"PUBLISHED"}' > /dev/null
  echo "Created 3 jobs."
else
  echo "Company already has jobs - left as is."
fi

CA_TOKEN=$(session "$CANDIDATE_EMAIL" CANDIDATE "Demo Candidate")
req PUT /candidate/profile "$CA_TOKEN" '{"headline":"Backend engineer - Go and PostgreSQL","summary":"3 years building production APIs.","skills":["Go","PostgreSQL","TypeScript"],"preferredWorkModes":["REMOTE","HYBRID"],"location":"Bengaluru","compMin":2000000,"compMax":3000000,"yearsOfExperience":3}' > /dev/null

echo
echo "Demo accounts (password: $PASSWORD)"
echo "  Company:   $COMPANY_EMAIL"
echo "  Candidate: $CANDIDATE_EMAIL"
echo "  Admin:     admin@besthire.local / Admin123!"
echo
echo "Frontend: http://localhost:5173   API docs: http://localhost:4000/docs"
