# Blanket Run

A winter relief coordination platform built for **Winter Hacks** (Bharat Builds Tour, WeMakeDevs x AWS).

**Live App:** https://blanket-distribution-system.amplify.app

> - Full feature walkthrough: [**docs/features.md**](docs/features.md)
> - Deep technical details (IAM policies, Cognito triggers, `TransactWriteItems`, S3 presigning, & API reference): [**docs/technical-architecture.md**](docs/technical-architecture.md)

---

## What Blanket Run Does & Who It Is For

Blanket Run coordinates winter relief donations—blankets and jackets—from city collection points to verified night shelters in real time:

- **Donors:** Post blanket and jacket bundles at collection points and follow each bundle from **Posted** to **Claimed** and **Delivered & confirmed**.
- **Volunteers:** Claim full or partial bundles matched to open shelter needs, optionally capture a compressed handover photo + GPS location at drop-off, and verify delivery using the shelter's 6-digit one-time code.
- **Shelters:** Sign up with an organization name (pending coordinator review), post item needs, inspect incoming deliveries, generate 6-digit handover codes, and view private proof photos on demand.
- **Coordinators (Admins):** Approve or manage shelter accounts, allocate available bundles to open requests, execute audited delivery overrides when needed, and review proof status flags.
- **Public Impact Page:** Displays aggregate live totals (available, claimed, delivered units, shelters served, and collection points) with zero PII or private proof media.

---

## System Architecture

- **Frontend:** React + Vite SPA hosted on **AWS Amplify** (`amplify.yml` builds inside `frontend/` on Node 20 into `frontend/dist`).
- **Authentication (`AUTH_MODE=cognito` in prod / `AUTH_MODE=local` locally):**
  - **Production:** **Amazon Cognito User Pool** (`USER_SRP_AUTH` + refresh tokens via `amazon-cognito-identity-js` v10), **API Gateway HTTP API JWT Authorizer** validating Cognito **ID tokens**, `CognitoPostConfirmationFunction` Lambda creating `UsersTable` profiles (`donor`/`volunteer` auto-approved, `shelter` initialized as `pending`), and an `admin` Cognito group. Local signup/login endpoints are excluded via CloudFormation conditions in Cognito mode.
  - **Local Dev:** Scrypt password hashing and HMAC-SHA256 tokens (`local_auth.py`), isolated strictly behind `AUTH_MODE=local`.
- **API & Compute:** **Amazon API Gateway (HTTP API)** + **AWS Lambda** (Python 3.11, packaged via **AWS SAM** / `backend/template.yaml`).
- **Database:** **Amazon DynamoDB** (`BundlesTable`, `RequestsTable`, `UsersTable` with `EmailIndex` GSI), using `TransactWriteItems` and `ConditionExpression` checks to prevent double claims and race conditions.
- **Private Proof Storage:** **Amazon S3** (`ProofBucket` in `ap-south-1`, public access blocked, SSE-AES256 encryption, CORS restricted to the Amplify/localhost origin, 60-day `proofs/` lifecycle expiration). Presigned POST/GET URLs target the regional S3 endpoint (`https://s3.<region>.amazonaws.com`) in production and `http://localhost:4566` locally.
- **Local Emulation:** **Docker Compose + LocalStack** (`dynamodb,s3` on port `4566`) + `sam local start-api`.

```mermaid
flowchart TB
    subgraph Users["Users (Browser / Mobile)"]
        PUB["Public Visitor"]
        DON["Donor"]
        VOL["Volunteer"]
        SHL["Shelter"]
        ADM["Admin"]
    end

    subgraph Frontend["Frontend Hosting"]
        AMP["AWS Amplify (React + Vite SPA)"]
    end

    subgraph Auth["Identity & Auth"]
        COG["Amazon Cognito User Pool (USER_SRP_AUTH, admin group)"]
    end

    subgraph ApiLayer["API & Compute (ap-south-1, AWS SAM)"]
        APIGW["Amazon API Gateway HTTP API (CognitoAuthorizer JWT)"]
        L_PUB["Public Lambda (GET /public/activity, No Auth)"]
        L_BUND["Bundles & Needs Lambdas (/bundles, /requests, /pickups, /donations, /deliveries)"]
        L_CLAIM["Claims & OTP Handover Lambdas (/claim, /handover-code, /deliver, /confirm-receipt)"]
        L_PROOF["Proof Lambdas (/proof-upload-url, POST /proof, GET /proof)"]
        L_ADMIN["Admin & Profile Lambdas (/auth/me, /admin/users, /admin/bundles/assign)"]
        L_TRIGGER["Cognito PostConfirmation Trigger"]
    end

    subgraph Storage["Data & Private Storage"]
        DDB_B["DynamoDB: BundlesTable (stock, OTP HMAC, proof metadata)"]
        DDB_R["DynamoDB: RequestsTable (shelter needs & shelterUserId)"]
        DDB_U["DynamoDB: UsersTable + EmailIndex GSI (role & approval status)"]
        S3_P["Amazon S3: Private ProofBucket (ap-south-1, AES256, 60d proofs/ lifecycle)"]
    end

    subgraph LocalDev["Local Development Parity (SAM Local + Docker)"]
        LS["LocalStack (:4566 DynamoDB + S3) + local_auth.py (AUTH_MODE=local)"]
    end

    PUB --> AMP
    DON --> AMP
    VOL --> AMP
    SHL --> AMP
    ADM --> AMP

    AMP -->|"SRP Login / Signup / Refresh"| COG
    COG -->|"PostConfirmation Event"| L_TRIGGER
    L_TRIGGER -->|"Create donor/volunteer (approved) or shelter (pending)"| DDB_U

    AMP -->|"HTTPS JSON + Cognito ID Token (Bearer)"| APIGW
    AMP -->|"Direct Presigned POST Upload (<=3MB) & Presigned GET View"| S3_P

    APIGW -->|"Unauthenticated Aggregate"| L_PUB
    APIGW -->|"JWT Verified"| L_BUND
    APIGW -->|"JWT Verified"| L_CLAIM
    APIGW -->|"JWT Verified"| L_PROOF
    APIGW -->|"JWT Verified"| L_ADMIN

    L_PUB -->|"Scan Aggregates (No PII)"| DDB_B
    L_PUB -->|"Scan Open Needs"| DDB_R

    L_BUND --> DDB_B
    L_BUND --> DDB_R
    L_BUND --> DDB_U

    L_CLAIM -->|"TransactWriteItems & ConditionExpression"| DDB_B
    L_CLAIM -->|"Atomic Need Decrement"| DDB_R
    L_CLAIM --> DDB_U

    L_PROOF -->|"Track pendingProofKey & proofAt (Server Time)"| DDB_B
    L_PROOF -->|"Check Shelter Ownership"| DDB_R
    L_PROOF --> DDB_U
    L_PROOF -->|"Presigned POST/GET + head_object (Regional s3.ap-south-1)"| S3_P

    L_ADMIN --> DDB_U
    L_ADMIN --> DDB_B
    L_ADMIN --> DDB_R

    LocalDev -.->|"Local Dev Mirror (REQUIRE_PROOF=false)"| ApiLayer
```

---

## End-to-End Application & Handover Flowchart

```mermaid
flowchart TD
    A["User Signs Up in Cognito (donor, volunteer, or shelter)"] --> B["PostConfirmation Trigger writes UsersTable"]
    B -->|"donor or volunteer"| C["status = approved (immediate access)"]
    B -->|"shelter"| D["status = pending (/auth/me shows waiting screen)"]
    D --> E["Admin approves shelter (PATCH /admin/users/{userId})"]
    E --> C

    F["Donor posts bundle (POST /bundles)"] --> G["BundlesTable: status = available, donorId = caller"]
    H["Approved Shelter posts need (POST /requests)"] --> I["RequestsTable: status = open, shelterUserId = caller"]

    G --> J["Volunteer claims full or partial bundle (POST /bundles/{id}/claim)"]
    I --> J
    J --> K{"DynamoDB TransactWriteItems"}
    K -->|"Conflict / insufficient stock or need"| L["409 Conflict with live quantities"]
    K -->|"Success (splits remainder if partial)"| M["Claimed bundle: status = claimed, volunteerId + assignedRequestId set"]

    M --> N["Optional Phase B: Volunteer captures photo (<=1600px JPEG) + GPS"]
    N --> O["POST /bundles/{id}/proof-upload-url -> presigned S3 POST (5m TTL)"]
    O --> P["Browser uploads directly to private ProofBucket -> POST /bundles/{id}/proof (head_object + server proofAt)"]
    N -->|"Skipped or failed when REQUIRE_PROOF=false"| Q["Delivery still allowed; denied/unavailable GPS saved as flag"]
    P --> Q

    M --> R["At drop-off: Shelter generates 6-digit OTP (POST /bundles/{id}/handover-code)"]
    R --> S["HMAC-SHA256 stored (10m TTL, 30s cooldown, 0 attempts); plain OTP shown once on Shelter screen"]
    Q --> T["Volunteer submits 6-digit OTP (POST /bundles/{id}/deliver)"]
    S --> T

    T --> U{"Valid code, owner, unexpired, attempts < 5?"}
    U -->|"Wrong OTP"| V["Atomic attempts + 1 (locks at 5 tries -> 429)"]
    U -->|"Match (or Admin Override with reason)"| W["Atomic update: status = delivered, deliveredAt + deliveryConfirmedAt = now, OTP fields cleared"]

    W --> X["Donor timeline, Public /public/activity totals, Pickups Done, and Shelter Incoming update"]
    W --> Y["Owning Volunteer, Owning Shelter, or Admin opens GET /bundles/{id}/proof (5m presigned GET URL)"]
```

---

## Database Design

Blanket Run uses **3 Amazon DynamoDB tables** (`PAY_PER_REQUEST`) plus **1 private Amazon S3 bucket** for proof media.

```mermaid
erDiagram
    USERS_TABLE ||--o{ BUNDLES_TABLE : "donorId (donates)"
    USERS_TABLE ||--o{ BUNDLES_TABLE : "volunteerId (claims & delivers)"
    USERS_TABLE ||--o{ REQUESTS_TABLE : "shelterUserId (owns)"
    REQUESTS_TABLE ||--o{ BUNDLES_TABLE : "assignedRequestId (fulfills)"
    BUNDLES_TABLE ||--o| PROOF_BUCKET : "proofPhotoKey (private S3 object)"

    USERS_TABLE {
        string userId PK "Cognito sub or local UUID"
        string email "GSI EmailIndex PK"
        string name
        string role "donor | volunteer | shelter | admin"
        string status "pending | approved | rejected | suspended"
        string organizationName "Required for shelters"
        string passwordHash "Local dev mode only (stripped from API)"
        string createdAt "UTC ISO-8601"
        string lastUpdated "UTC ISO-8601"
    }

    REQUESTS_TABLE {
        string id PK "UUID"
        string shelterName "From verified shelter profile"
        string shelterUserId FK "UsersTable.userId"
        string itemType "blanket | jacket"
        number quantityNeeded "0 when closed"
        string status "open | closed"
        string lastUpdated "UTC ISO-8601"
    }

    BUNDLES_TABLE {
        string id PK "UUID (split claims create a new claimed item)"
        string collectionPoint
        string itemType "blanket | jacket"
        number quantity "Whole units >= 1"
        string status "available | claimed | delivered"
        string donorId FK "UsersTable.userId (optional)"
        string volunteerId FK "UsersTable.userId (set on claim)"
        string assignedRequestId FK "RequestsTable.id (set on claim/assign)"
        string handoverCodeHash "HMAC-SHA256 (internal, stripped from API)"
        string handoverCodeExpiresAt "10 min TTL (internal)"
        number handoverAttempts "0..5 (internal)"
        string handoverCodeIssuedAt "30s cooldown (internal)"
        string deliveredAt "Server UTC timestamp"
        string deliveryConfirmedAt "Set atomically with deliveredAt"
        string adminOverrideReason "Admin-only audit reason"
        string adminOverrideBy "Admin userId (internal)"
        string pendingProofKey "Issued S3 key before commit (internal)"
        string pendingProofContentType "Expected MIME (internal)"
        string pendingProofIssuedAt "Issued timestamp (internal)"
        string pendingProofExpiresAt "5 min TTL (internal)"
        string proofPhotoKey "Committed S3 key (internal)"
        number proofLat "Decimal latitude (GET /proof only)"
        number proofLng "Decimal longitude (GET /proof only)"
        number proofAccuracyM "GPS accuracy in meters (GET /proof only)"
        string proofAt "Server timestamp when proof recorded"
        string proofLocationStatus "provided | denied | unavailable"
        string lastUpdated "UTC ISO-8601"
    }

    PROOF_BUCKET {
        string key PK "proofs/{bundleId}/{uuid}.{jpg|png|webp}"
        string contentType "image/jpeg | image/png | image/webp"
        number contentLength "1 byte .. 3 MB"
        string encryption "AES256, public access blocked, 60d expiry"
    }
```

### Table Keys, Indexes & Access Rules
- **`UsersTable`** — Partition Key: `userId` (`S`), Global Secondary Index: `EmailIndex` on `email` (`S`, `ProjectionType: ALL`). `passwordHash` is used strictly in local dev and stripped via `sanitize_user()`.
- **`RequestsTable`** — Partition Key: `id` (`S`). Owned by `shelterUserId` from the caller's verified identity; atomic updates enforce `shelterUserId = :uid` in `ConditionExpression`.
- **`BundlesTable`** — Partition Key: `id` (`S`). Atomic `TransactWriteItems` splits partial claims (`available` remainder stays on source bundle; new `claimed` item gets `volunteerId` + `assignedRequestId`). `trim_bundle_for_viewer()` strips all `handoverCode*`, `adminOverrideBy`, `pendingProof*`, `proofPhotoKey`, and coordinates from list responses, exposing `hasProof`, `proofLocationStatus`, `proofAt`, `hasActiveCode`, and `attemptsRemaining` only to the owning volunteer, owning shelter, and admin.
- **`ProofBucket` (S3)** — Private bucket (`!Ref ProofBucket` in AWS, `blanket-run-proofs-local` locally). Uploads (`POST /bundles/{id}/proof-upload-url`) issue 5-minute presigned POST policies; viewing (`GET /bundles/{id}/proof`) verifies object existence (`head_object`) and returns a 5-minute presigned GET URL plus coordinates only to the owning volunteer, owning shelter, or admin.

---

## Security Model & Honest Limits

### Security Controls
- **Identity from Verified Claims Only:** Protected Lambdas extract `{ userId, role, status }` from the Cognito ID token (or local HMAC token in `local` mode), never trusting `userId`, `donorId`, or `shelterUserId` from request bodies.
- **Role & Status Enforcement:** Pending shelters can call `GET /auth/me` to see their awaiting-approval status, but are blocked (`403`) from posting needs or generating codes until approved by an admin. Admins can change account `status` only (no role escalation, no self-suspension).
- **Atomic State Transitions:** Claims use DynamoDB `TransactWriteItems`; OTP verification, attempt increments, cooldowns, receipt confirmation, and proof recording use `ConditionExpression` checks to eliminate race conditions.
- **Least-Privilege IAM & Secret Hygiene:** Proof Lambdas restrict `s3:PutObject`/`s3:GetObject` to `${ProofBucket.Arn}/proofs/*` and `s3:ListBucket` to `${ProofBucket.Arn}`. `HANDOVER_SECRET` (`NoEcho`), `env.local.json`, `.env`, `.env.local`, and `samconfig.toml` are gitignored and never committed.

### Verified Handover & Honest Limits
1. **Primary Verification (6-Digit OTP):** Shelters generate a 6-digit code (`secrets.randbelow`, stored as HMAC-SHA256 with `HANDOVER_SECRET` + `bundleId:code`, 10-minute expiry, 30-second cooldown, 5-attempt lockout). Only the owning volunteer can submit it (`POST /bundles/{id}/deliver`) to mark `delivered` and `deliveryConfirmedAt` together.
2. **Supporting Evidence (Optional Photo & GPS, `REQUIRE_PROOF=false` by default):** Volunteers can capture a photo (`accept="image/*" capture="environment"`, compressed client-side to `<= 1600px` / `< 2 MB` JPEG) and Geolocation. `proofAt` is always set from server time. Denied/unavailable GPS sets `proofLocationStatus` without blocking delivery.
3. **Honest Limits:** Browser GPS can be spoofed or unavailable indoors, and photos can be staged. Photo and location serve strictly as **supporting evidence**—the shelter's in-person one-time code is the real proof of handover.

---

## Step-by-Step Local Setup & Run

### Prerequisites
- Python 3.11+ (`boto3`, `requests` installed)
- Node.js 20+ and npm
- Docker Desktop (running) and AWS SAM CLI

### 1. Start LocalStack & Initialize Tables / S3 Bucket
Create `.env` in the repo root with `LOCALSTACK_AUTH_TOKEN=<your-token>`, then run:

```powershell
docker compose up -d
$env:AWS_REGION = "ap-south-1"
$env:DYNAMODB_ENDPOINT = "http://localhost:4566"
python scripts\init_local_db.py
python scripts\seed.py --reset
```

### 2. Configure Local Files (Never Commit)
- Copy `backend/env.local.example.json` to `backend/env.local.json` and set local-only `LOCAL_JWT_SECRET` and `HANDOVER_SECRET` (`REQUIRE_PROOF="false"`, `S3_ENDPOINT="http://host.docker.internal:4566"`, `S3_PUBLIC_ENDPOINT="http://localhost:4566"`).
- Copy `frontend/.env.example` to `frontend/.env.local` (`VITE_API_URL=http://127.0.0.1:3000`, `VITE_AUTH_MODE=local`).

### 3. Build & Start Backend API (`http://127.0.0.1:3000`)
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

Open **`http://localhost:5173`** (use `localhost`, not `127.0.0.1`, so S3 CORS and browser Geolocation work cleanly).

### 5. Run Full Automated Test Suite (Phase A + Phase B)
With LocalStack and `sam local start-api` running:
```powershell
$env:AWS_REGION = "ap-south-1"
$env:DYNAMODB_ENDPOINT = "http://localhost:4566"
$env:S3_ENDPOINT = "http://localhost:4566"
$env:PROOF_BUCKET = "blanket-run-proofs-local"
python scripts\test_api.py
```

---

## Step-by-Step AWS Production Deployment (`ap-south-1`)

1. **Validate & Build Backend:**
   ```powershell
   cd backend
   sam validate --region ap-south-1
   sam build --region ap-south-1
   ```
2. **Deploy Backend Stack (`AuthMode=cognito`, backend first so new routes exist before frontend):**
   ```powershell
   sam deploy --stack-name blanket-run-prod --region ap-south-1 --resolve-s3 --capabilities CAPABILITY_IAM CAPABILITY_AUTO_EXPAND --parameter-overrides "AuthMode=cognito CorsAllowOrigin=https://blanket-distribution-system.amplify.app RequireProof=false DynamoDbEndpoint= S3Endpoint= S3PublicEndpoint= HandoverSecret=<your-secret>"
   ```
3. **Seed Live DynamoDB Data (Skip Local Users):**
   ```powershell
   $env:AWS_REGION = "ap-south-1"
   $env:DYNAMODB_ENDPOINT = ""
   $env:BUNDLES_TABLE = "<BundlesTableName>"
   $env:REQUESTS_TABLE = "<RequestsTableName>"
   $env:USERS_TABLE = "<UsersTableName>"
   python scripts\seed.py --skip-users
   ```
4. **Provision Cognito Demo Accounts (Optional, Non-Admin Only):**
   Set `COGNITO_USER_POOL_ID`, `COGNITO_CLIENT_ID`, `USERS_TABLE`, `DEMO_DONOR_PASSWORD`, `DEMO_VOLUNTEER_PASSWORD`, `DEMO_SHELTER_PASSWORD` in your terminal and run `python scripts\create_demo_accounts.py`.
5. **Deploy Frontend via AWS Amplify (`amplify.yml`):**
   - Connect `main` branch in AWS Amplify Console and set environment variables: `VITE_AUTH_MODE=cognito`, `VITE_API_URL`, `VITE_COGNITO_USER_POOL_ID`, `VITE_COGNITO_CLIENT_ID`.
   - Push backend-compatible commits to `main` to trigger Amplify build on Node 20.

---

## Demo Accounts

- **Local Development (`AUTH_MODE=local`, Password: `Blanket123!`):**
  - **Donor:** `donor@blanketrun.local`
  - **Volunteer:** `volunteer@blanketrun.local`
  - **Shelter (Approved):** `asha@blanketrun.local`
  - **Shelter (Pending Approval):** `pending@blanketrun.local`
- **Live AWS Deployment (`AUTH_MODE=cognito`):**
  - *Demo donor, volunteer, and shelter credentials for judges can be provisioned via `scripts/create_demo_accounts.py` using environment variables and inserted here before submission.*

---

## Environment Variables

| Scope | Variable | Purpose |
|---|---|---|
| `backend` (SAM / `env.local.json`) | `AUTH_MODE` | `local` (dev only) or `cognito` (AWS production) |
| `backend` (`env.local.json` only) | `LOCAL_JWT_SECRET` | Local HMAC signing secret (omitted in `cognito` mode) |
| `backend` (SAM `HandoverSecret`) | `HANDOVER_SECRET` | Server HMAC secret for 6-digit OTP codes (`NoEcho`, never commit) |
| `backend` (SAM) | `PROOF_BUCKET` | Private S3 bucket (`!Ref ProofBucket` on AWS; `blanket-run-proofs-local` locally) |
| `backend` (SAM `RequireProof`) | `REQUIRE_PROOF` | `"false"` (default, optional proof) or `"true"` (require proof before OTP delivery) |
| `backend` (SAM `DynamoDbEndpoint`) | `DYNAMODB_ENDPOINT` | `http://host.docker.internal:4566` locally; empty on AWS |
| `backend` (SAM `S3Endpoint`) | `S3_ENDPOINT` | `http://host.docker.internal:4566` locally; empty on AWS |
| `backend` (SAM `S3PublicEndpoint`) | `S3_PUBLIC_ENDPOINT` | `http://localhost:4566` locally for browser presigned URLs; empty on AWS |
| `frontend` | `VITE_API_URL` | API Gateway / SAM Local base URL |
| `frontend` | `VITE_AUTH_MODE` | `local` or `cognito` |
| `frontend` (Amplify build) | `VITE_COGNITO_USER_POOL_ID` | Cognito User Pool ID (`cognito` mode) |
| `frontend` (Amplify build) | `VITE_COGNITO_CLIENT_ID` | Cognito App Client ID (`cognito` mode, no secret, `ALLOW_USER_SRP_AUTH`) |

---

## Project Structure

```text
blanket/
  amplify.yml              # AWS Amplify Node 20 build specification (frontend/dist)
  docker-compose.yml       # LocalStack (DynamoDB + S3 on :4566)
  README.md                # Architecture, flowcharts, DB schema, and setup guide
  docs/
    features.md               # Complete feature-by-feature walkthrough across all roles
    technical-architecture.md # Detailed technical deep dive, sequence diagrams, & API reference
    project-overview.md       # Project workflow summary & milestones
  backend/
    template.yaml          # AWS SAM template (HTTP API, Cognito, Lambdas, DynamoDB, S3)
    env.local.example.json # Template for local SAM environment overrides
    src/
      auth/                # Cognito & local auth middleware, RBAC & field sanitization
      bundles.py           # Bundles, pickups, donations, deliveries handlers
      claims.py            # Atomic claims, OTP generation/delivery, admin override, receipt
      proofs.py            # Presigned S3 upload URL, proof record (head_object), presigned view
      requests_handler.py  # Shelter requests CRUD with identity ownership
      admin.py             # User approvals and bundle assignment
      public.py            # Aggregate-only public impact endpoint
      common.py            # Shared DynamoDB, regional S3, response, and time helpers
  frontend/
    .env.example           # Frontend environment variable template
    src/
      auth/                # AuthContext, build-time authService, cognitoAuth.js, localAuth.js
      components/          # PublicActivityView, AuthView, DonorView, BoardView, ClaimModal,
                           # CollectionPointView, PickupsView, ShelterView, AdminView, ProfileView, ProofViewer
      utils/proofCapture.js # Client-side image compression + non-blocking Geolocation
      api.js               # API & direct S3 presigned POST helpers
  scripts/
    init_local_db.py       # Initializes LocalStack DynamoDB tables + private S3 CORS bucket
    seed.py                # Seeds realistic Bengaluru relief bundles & requests
    create_demo_accounts.py# Provisions Cognito non-admin demo accounts from env vars
    test_api.py            # End-to-end Phase A & Phase B API, RBAC, S3, and race tests
```

---

## Future Work

- **SMS & Email Alerts:** Notify shelters when volunteer pickups are en route and alert donors when their blankets are delivered and confirmed.
- **Route Planning:** Batch multiple nearby collection-point pickups and suggest optimal shelter drop-off routes for volunteers.
- **Multi-City Expansion:** Add city/zone filtering and localized collection hubs beyond Bengaluru so relief teams across regions can coordinate independently.
