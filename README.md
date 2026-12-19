# Blanket Run

A winter relief coordination platform built for **Winter Hacks** (Bharat Builds Tour, WeMakeDevs x AWS).

**Live App:** https://blanket-distribution-system.amplify.app

## What Blanket Run Does & Who It Is For

Blanket Run coordinates winter relief donations—blankets and jackets—from collection points to verified night shelters in real time:

- **Donors:** Post blanket and jacket bundles at city collection points and follow each bundle's status from **Posted** to **Claimed** and **Delivered & confirmed**.
- **Volunteers:** Claim full or partial bundles matched to open shelter needs, capture optional handover photo/location proof at drop-off, and complete delivery using the shelter's one-time code.
- **Shelters:** Register an organization (pending coordinator review), post item needs, inspect incoming deliveries, generate 6-digit handover codes, and view private handover proofs for their deliveries.
- **Coordinators (Admins):** Approve or manage shelter accounts, allocate available bundles to open requests, perform audited delivery overrides when needed, and review handover proof status.
- **Public Impact Page:** Displays aggregate live totals (available, claimed, delivered units, shelters served, and collection points) with zero PII or private photos.

---

## Architecture

- **Frontend:** React + Vite SPA hosted on **AWS Amplify** (`amplify.yml` builds inside `frontend/` on Node 20 -> `frontend/dist`).
- **Authentication:**
  - **Production (`AUTH_MODE=cognito`):** **Amazon Cognito User Pool** (`USER_SRP_AUTH` + refresh tokens via `amazon-cognito-identity-js`), API Gateway HTTP API JWT authorizer validating the Cognito **ID token**, `PostConfirmation` Lambda creating user profiles (donors/volunteers approved immediately; shelters default to `pending` until admin approval), and an `admin` Cognito group. Local signup/login endpoints are omitted via CloudFormation conditions in Cognito mode.
  - **Local Dev (`AUTH_MODE=local`):** Scrypt password hashing and HMAC-SHA256 tokens (`local_auth.py`), isolated strictly behind `AUTH_MODE=local`.
- **API & Compute:** **Amazon API Gateway (HTTP API)** + **AWS Lambda** (Python 3.11, packaged via **AWS SAM** / `backend/template.yaml`).
- **Database:** **Amazon DynamoDB** (`BundlesTable`, `RequestsTable`, `UsersTable` with `EmailIndex` GSI), using `TransactWriteItems` and `ConditionExpression` checks to prevent double claims and race conditions.
- **Private Proof Storage:** **Amazon S3** (`ProofBucket`, public access blocked, SSE-AES256 encryption, frontend-origin CORS, 60-day `proofs/` lifecycle rule).
- **Local Emulation:** **Docker Compose + LocalStack** (`dynamodb,s3` on port `4566`) + `sam local start-api`.

---

## Security Model

- **Server-Derived Identity & RBAC:** Every protected Lambda resolves identity (`userId`, `role`, `status`) strictly from verified JWT claims (never request body fields) and enforces ownership via DynamoDB `ConditionExpression`.
- **No Sensitive Leaks:** Password hashes, raw OTP HMACs (`handoverCodeHash`), and internal handover fields are stripped before returning any payload. List responses strip `proofPhotoKey`, GPS coordinates, and `pending*` upload keys for all users.
- **Private Media Access:** S3 proof uploads use 5-minute presigned POST URLs enforcing exact object key, image content type (`jpeg`/`png`/`webp`), and `<= 3 MB` size, verified server-side with `head_object`. Viewing links (`GET /bundles/{id}/proof`) are 5-minute presigned GET URLs issued only to the owning volunteer, owning shelter, or admin.
- **Secret Hygiene:** `HANDOVER_SECRET` (`NoEcho`), `LOCAL_JWT_SECRET`, `backend/env.local.json`, `.env`, `.env.local`, and `samconfig.toml` are never committed.

---

## Verified Handover: OTP + Optional Proof

1. **Primary Verification — 6-Digit OTP Handover:**
   - The shelter owning the assigned request clicks **Show handover code** (`POST /bundles/{id}/handover-code`).
   - Lambda generates a 6-digit code (`secrets.randbelow`), stores an HMAC-SHA256 digest (`HANDOVER_SECRET` over `bundleId:code`) with a **10-minute TTL** and **30-second cooldown**, and returns the plain code once to the shelter's screen.
   - The volunteer enters the 6-digit code (`POST /bundles/{id}/deliver`, **5-attempt lockout**). On match, one conditional write atomically marks `status = delivered`, `deliveredAt`, and `deliveryConfirmedAt` (updating donor timelines and public totals) while clearing code fields.
2. **Supporting Evidence — Optional Photo & Location (`REQUIRE_PROOF`, default `false`):**
   - At drop-off, the volunteer can capture a photo (compressed client-side to `<= 1600px` / `< 2 MB` JPEG) and high-accuracy browser Geolocation.
   - Proof timestamps (`proofAt`) come strictly from **server time**, never the device clock.
   - If location is denied or unavailable (`proofLocationStatus = denied | unavailable`), or if `REQUIRE_PROOF=false` and photo capture/upload fails, delivery is never blocked; the flag is recorded for coordinators.
   - **Honest Limits:** GPS coordinates can be spoofed or unavailable, and photos can be staged. Photo and location serve strictly as **supporting evidence**—the shelter's one-time OTP is the real proof of in-person handover.

---

## Local Setup & Run

### 1. Start LocalStack & Initialize Tables / S3 Bucket
Ensure **Docker Desktop** is running and `.env` has `LOCALSTACK_AUTH_TOKEN=<your-token>`, then run:

```powershell
docker compose up -d
$env:AWS_REGION = "ap-south-1"
$env:DYNAMODB_ENDPOINT = "http://localhost:4566"
python scripts\init_local_db.py
python scripts\seed.py --reset
```

### 2. Configure Local Config Files (Never Commit)
- Copy `backend/env.local.example.json` -> `backend/env.local.json` and set local-only `LOCAL_JWT_SECRET` and `HANDOVER_SECRET` (`REQUIRE_PROOF` defaults to `"false"`, `S3_ENDPOINT="http://host.docker.internal:4566"`, `S3_PUBLIC_ENDPOINT="http://localhost:4566"`).
- Copy `frontend/.env.example` -> `frontend/.env.local` (`VITE_API_URL=http://127.0.0.1:3000`, `VITE_AUTH_MODE=local`).

### 3. Start Backend API (`http://127.0.0.1:3000`)
```powershell
cd backend
sam build --parameter-overrides AuthMode=local HandoverSecret=local-build-placeholder
sam local start-api --env-vars env.local.json --parameter-overrides AuthMode=local HandoverSecret=local-build-placeholder --warm-containers LAZY --region ap-south-1 --port 3000
```

### 4. Start Frontend (`http://localhost:5173`)
```powershell
cd frontend
npm install
npm run dev
```

### 5. Run Automated Tests
With LocalStack and `sam local start-api` running:
```powershell
$env:AWS_REGION = "ap-south-1"; $env:DYNAMODB_ENDPOINT = "http://localhost:4566"; $env:S3_ENDPOINT = "http://localhost:4566"; $env:PROOF_BUCKET = "blanket-run-proofs-local"
python scripts\test_api.py
```

---

## Demo Accounts

- **Local Development (`AUTH_MODE=local`, Password: `Blanket123!`):**
  - **Donor:** `donor@blanketrun.local`
  - **Volunteer:** `volunteer@blanketrun.local`
  - **Shelter (Approved):** `asha@blanketrun.local`
  - **Shelter (Pending Approval):** `pending@blanketrun.local`
- **Live AWS Deployment (Cognito):**
  - *Demo donor, volunteer, and shelter account credentials for judges can be provisioned via `scripts/create_demo_accounts.py` using environment variables and inserted here before submission.*

---

## Environment Variables

| Scope | Variable | Purpose |
|---|---|---|
| `backend` (SAM / `env.local.json`) | `AUTH_MODE` | `local` (dev only) or `cognito` (AWS production) |
| `backend` (`env.local.json` only) | `LOCAL_JWT_SECRET` | Local HMAC signing secret (omitted in `cognito` mode) |
| `backend` (SAM `HandoverSecret`) | `HANDOVER_SECRET` | Server HMAC secret for 6-digit OTP codes (`NoEcho`, never commit) |
| `backend` (SAM) | `PROOF_BUCKET` | Private S3 bucket (`!Ref ProofBucket` on AWS; `blanket-run-proofs-local` locally) |
| `backend` (SAM `RequireProof`) | `REQUIRE_PROOF` | `"false"` (default, optional proof) or `"true"` (require proof before OTP delivery) |
| `backend` (SAM `DYNAMODB_ENDPOINT`) | `DYNAMODB_ENDPOINT` | `http://host.docker.internal:4566` locally; empty on AWS |
| `backend` (SAM `S3Endpoint`) | `S3_ENDPOINT` | `http://host.docker.internal:4566` locally; empty on AWS |
| `backend` (SAM `S3PublicEndpoint`) | `S3_PUBLIC_ENDPOINT` | `http://localhost:4566` locally for browser presigned URLs; empty on AWS |
| `frontend` | `VITE_API_URL` | API Gateway / SAM Local base URL |
| `frontend` | `VITE_AUTH_MODE` | `local` or `cognito` |
| `frontend` (Amplify build) | `VITE_COGNITO_USER_POOL_ID` | Cognito User Pool ID (`cognito` mode) |
| `frontend` (Amplify build) | `VITE_COGNITO_CLIENT_ID` | Cognito App Client ID (`cognito` mode, no secret, `ALLOW_USER_SRP_AUTH`) |

---

## Future Work

- **SMS & Email Alerts:** Notify shelters when volunteer pickups are en route and alert donors when their blankets are delivered and confirmed.
- **Route Planning:** Batch multiple nearby collection-point pickups and suggest optimal shelter drop-off routes for volunteers.
- **Multi-City Expansion:** Add city/zone filtering and localized collection hubs beyond Bengaluru so relief teams across regions can coordinate independently.
