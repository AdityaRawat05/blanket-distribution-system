# 🧣 Blanket Run

**Live Link:** [blanket-distribution-system.amplify.app](https://blanket-distribution-system.amplify.app)  
**Demo Video:** *Add link before submission*  
**Documentation:** [Features Guide](docs/features.md) | [Tech Stack](docs/techstack.md) | [AWS & Local Parity](docs/aws.md) | [Technical Architecture](docs/technical-architecture.md)

**Conflict-Safe, Verified Winter Relief & Blanket Distribution Infrastructure**  
A serverless multi-role platform connecting donors, volunteers, shelters, and coordinators using atomic DynamoDB transactions, role-based access control, and verified in-person delivery handovers (6-digit OTP + optional private S3 photo & GPS proof).

Blanket Run prevents double claims and self-reported drop-offs by enforcing atomic inventory math on the backend and requiring an in-person handover code from the shelter.

---

## Table of Contents

- [Project Overview](#project-overview)
- [Problem Statement and Motivation](#problem-statement-and-motivation)
- [Features](#features)
- [System Architecture](#system-architecture)
  - [Architecture Diagram](#architecture-diagram)
- [End-to-End System Flow](#end-to-end-system-flow)
  - [Onboarding & Approval Flow](#onboarding--approval-flow)
  - [Atomic Claim & Split Flow](#atomic-claim--split-flow)
  - [OTP Handover & Optional Proof Flow](#otp-handover--optional-proof-flow)
- [Core Components](#core-components)
  - [Identity & RBAC Middleware](#identity--rbac-middleware)
  - [Atomic Claims & OTP Engine](#atomic-claims--otp-engine)
  - [Private Regional S3 Proof Pipeline](#private-regional-s3-proof-pipeline)
- [Database Design](#database-design)
  - [Core Entities](#core-entities)
- [Security and Authentication](#security-and-authentication)
  - [Authentication Flow](#authentication-flow)
  - [Roles](#roles)
  - [Honest Limits](#honest-limits)
- [Deployment and Scaling](#deployment-and-scaling)
  - [Infrastructure](#infrastructure)
  - [Horizontal Scaling](#horizontal-scaling)
- [Developer Setup](#developer-setup)
  - [Quick Start](#quick-start)
  - [AWS Production Deployment](#aws-production-deployment)
  - [Demo Accounts](#demo-accounts)
  - [Environment Variables](#environment-variables)
  - [API Endpoints](#api-endpoints)
  - [Testing](#testing)
  - [Monitoring & Observability](#monitoring--observability)
- [Project Structure](#project-structure)
- [Contributors](#contributors)
- [Future Work](#future-work)

---

## Project Overview

**Blanket Run** is a winter relief coordination platform built for **Winter Hacks** (Bharat Builds Tour, WeMakeDevs x AWS) that connects blanket/jacket donors and collection points directly with verified night shelters via volunteer delivery runs.

All claim quantities, ownership checks, OTP verification, and proof timestamps are enforced strictly on the backend using **AWS Lambda** and **Amazon DynamoDB** (`TransactWriteItems` and `ConditionExpression`), while optional delivery proof photos are stored privately in **Amazon S3** and accessed only via short-lived presigned URLs.

By eliminating stale spreadsheets and unverified "Mark delivered" clicks, Blanket Run ensures every donated blanket and jacket reaches a real approved shelter accurately.

---

## Problem Statement and Motivation

During winter relief drives, community groups and donors donate thousands of blankets and jackets, while night shelters urgently need supplies. However, ad-hoc coordination suffers from three recurring problems:

- **Race conditions & double claims:** Two volunteers attempt to claim the same drop-off bundle simultaneously, or claim against a shelter need that was just lowered or closed.
- **Unverified self-reported deliveries:** A volunteer taps "Delivered" without proof that the items actually reached the shelter in person.
- **Fragmented privacy & approval gaps:** Unvetted accounts could post fake shelter needs, or private shelter/delivery details could leak publicly.

Blanket Run solves these gaps with **atomic DynamoDB transactions**, **admin-gated shelter approvals**, **verified 6-digit in-person handover OTPs**, and **optional private photo/location supporting proof**—with full local emulation in **LocalStack + SAM Local** and serverless deployment in **AWS (`ap-south-1`)**.

---

## Features

- ✅ Public Impact Dashboard (`GET /public/activity`) with live confirmed totals, collection points, and zero PII ([details](docs/features.md#1-public-impact-dashboard-publicactivityview))
- ✅ Cognito SRP Authentication, email verification codes, and admin-gated shelter approvals ([details](docs/features.md#2-authentication-verification--shelter-approval-authview-profileview))
- ✅ Donor bundle creation at preset or custom city drop-off hubs with 4-step delivery timeline ([details](docs/features.md#3-donor-workflow-donorview))
- ✅ Relief Board with full and partial (`claimQty`) atomic bundle splitting via DynamoDB `TransactWriteItems` ([details](docs/features.md#4-relief-board--atomic-fullpartial-claims-boardview-claimmodal))
- ✅ Shelter-issued 6-digit one-time handover code (HMAC-SHA256, 10-min TTL, 30s cooldown, 5-try lockout) ([details](docs/features.md#6-shelter-operations--handover-code-generation-shelterview))
- ✅ Optional Phase B mobile camera capture (`<= 1600px` JPEG) + non-blocking Geolocation (`REQUIRE_PROOF=false` default) ([details](docs/features.md#5-volunteer-pickups-proof-capture--otp-handover-pickupsview))
- ✅ Private regional S3 storage (`ap-south-1`) with presigned POST upload (`<= 3 MB`) & owner-only presigned GET view ([details](docs/technical-architecture.md#4-private-s3-proof-uploads--regional-endpoint-backendsrcproofspy--commonpy))
- ✅ Adaptive Shelter polling (`2s`/`5s`) for automatic live handover confirmation without manual refresh
- ✅ Coordinator Console for shelter approvals, bundle allocation, proof flag review, and audited overrides ([details](docs/features.md#7-coordinator--admin-console-adminview-collectionpointview))
- ✅ Full local offline dev stack via Docker Compose, LocalStack (`dynamodb,s3`), and AWS SAM CLI ([details](docs/aws.md))

---

## System Architecture

Blanket Run separates static SPA delivery (**AWS Amplify**), identity (**Amazon Cognito**), stateless business logic (**API Gateway HTTP API + AWS Lambda**), transactional state (**Amazon DynamoDB**), and private proof media (**Amazon S3**). See [docs/aws.md](docs/aws.md) for the LocalStack-to-AWS parity breakdown.

### Architecture Diagram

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
    L_PROOF -->|"Presigned POST/GET + head_object (Regional s3.ap-south-1)"| S3_P

    L_ADMIN --> DDB_U
    L_ADMIN --> DDB_B
    L_ADMIN --> DDB_R

    LocalDev -.->|"Local Dev Mirror (REQUIRE_PROOF=false)"| ApiLayer
```

---

## End-to-End System Flow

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

### Onboarding & Approval Flow
1. Users sign up with `donor`, `volunteer`, or `shelter` (+ `organizationName`); public `admin` signup is rejected.
2. In Cognito mode, email verification triggers `CognitoPostConfirmationFunction`, creating the `UsersTable` row (`approved` for donors/volunteers, `pending` for shelters).
3. Pending shelters log in cleanly (`GET /auth/me`) to view their status, while write endpoints return `403` until an admin approves them via `PATCH /admin/users/{userId}`.

### Atomic Claim & Split Flow
1. A volunteer (or admin via `POST /admin/bundles/{id}/assign`) chooses an `available` bundle, an `open` shelter request of matching `itemType`, and `claimQty`.
2. `claims.py` executes one DynamoDB `TransactWriteItems` transaction:
   - Full claims update the source bundle in-place to `claimed`; partial claims decrement the source `available` quantity and insert a new `claimed` run item.
   - Simultaneously decrements the shelter request's `quantityNeeded` (closing at `0`).
3. Concurrent races fail atomically and return `409 Conflict` with updated remaining quantities.

### OTP Handover & Optional Proof Flow
1. **Optional Photo & Location:** Volunteer taps **Take proof photo**, browser resizes image (`<= 1600px`, `< 2 MB` JPEG) and captures Geolocation (`provided` | `denied` | `unavailable`), uploads directly via 5-min presigned POST, and records server-time `proofAt`.
2. **In-Person OTP:** Shelter taps **Show handover code** (`POST /bundles/{id}/handover-code`), receives a 6-digit code shown once, and volunteer enters it (`POST /bundles/{id}/deliver`). Matching HMAC atomically sets `status = delivered`, `deliveredAt`, and `deliveryConfirmedAt`.

---

## Core Components

### Identity & RBAC Middleware
- **`backend/src/auth/auth_middleware.py` & `permissions.py`:** Derives `{ userId, role, status }` from verified JWT claims (`cognito_auth.py` in AWS; `local_auth.py` in local dev) and sanitizes every response (`sanitize_user`, `trim_bundle_for_viewer`) so hashes, S3 keys, coordinates, and `pending*` keys never leak.

### Atomic Claims & OTP Engine
- **`backend/src/claims.py`:** Runs `TransactWriteItems` for claims and legacy `confirm-receipt`, `secrets.randbelow` + HMAC-SHA256 for 6-digit OTPs (`HANDOVER_TTL_SECONDS = 600`, `HANDOVER_COOLDOWN_SECONDS = 30`, `MAX_HANDOVER_ATTEMPTS = 5`), audited admin overrides, and optional `REQUIRE_PROOF` checks.

### Private Regional S3 Proof Pipeline
- **`backend/src/proofs.py` & `common.py`:** Enforces regional S3 addressing (`https://s3.<region>.amazonaws.com`, virtual-hosted style in production to avoid global `307` CORS redirects; path-style `http://localhost:4566` in LocalStack), verifies real uploaded objects with `head_object` (`<= 3 MB`, allowed image MIME types), and serves 5-minute presigned GET URLs only to owner volunteer, owner shelter, or admin.

---

## Database Design

Blanket Run uses **3 Amazon DynamoDB tables** (`PAY_PER_REQUEST`) and **1 private Amazon S3 bucket** (`ProofBucket`).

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

### Core Entities
- **`UsersTable`** — PK `userId`, GSI `EmailIndex` (`email`, `ProjectionType: ALL`).
- **`RequestsTable`** — PK `id`; conditional updates require `shelterUserId == caller`.
- **`BundlesTable`** — PK `id`; holds stock, OTP hashes/attempts, and S3 proof metadata (sensitive fields stripped by `trim_bundle_for_viewer`).
- **`ProofBucket` (S3)** — Private encrypted bucket (`AES256`), public access blocked, CORS restricted to frontend origin, 60-day object expiration under `proofs/`.

---

## Security and Authentication

### Authentication Flow
- **Production (`AUTH_MODE=cognito`):** Browser signs in with Cognito SRP (`amazon-cognito-identity-js` v10) and attaches the **ID token** (`Authorization: Bearer <token>`). API Gateway HTTP API `CognitoAuthorizer` validates issuer & audience before invoking Lambda; local auth routes do not exist in Cognito deployments.
- **Local Dev (`AUTH_MODE=local`):** Scrypt password hashes + HS256 JWTs (`local_auth.py`), tree-shaken out of production Vite builds via `import.meta.env.VITE_AUTH_MODE`.

### Roles
| Role | Primary Capabilities | Ownership & Constraints |
|---|---|---|
| **Public** | View aggregate `GET /public/activity` | Zero PII, zero bundle items or proof media |
| **Donor** | Post bundles, view `GET /donations` timeline | Own `donorId` from identity; cannot see proof photos/GPS |
| **Volunteer** | Claim full/partial bundles, upload proof, submit OTP | Own `volunteerId` on claimed runs only |
| **Shelter** | Post/adjust needs, show OTP, view incoming proofs | Pending admin approval at signup; own `shelterUserId` only |
| **Admin** | Approve/reject shelters, allocate stock, audited override | Cognito `admin` group; cannot self-suspend or change roles |

### Honest Limits
GPS coordinates can be spoofed or denied (`proofLocationStatus = denied | unavailable`, flagged without blocking delivery), and photos can be staged. Photo and GPS are strictly **supporting evidence**; the shelter's in-person 6-digit OTP is the primary proof of handover.

---

## Deployment and Scaling

### Infrastructure
- **AWS Stack (`blanket-run-prod`, `ap-south-1`):** AWS Amplify (React + Vite), Cognito User Pool, API Gateway HTTP API, Python 3.11 Lambda, DynamoDB, S3 `ProofBucket`, IAM, CloudWatch Logs.
- **Local Parity:** Docker Compose + LocalStack (`dynamodb,s3` on `:4566`), `sam local start-api` (`:3000`), Vite (`:5173`). See [docs/aws.md](docs/aws.md) for full details.

### Horizontal Scaling
- DynamoDB uses `PAY_PER_REQUEST` on-demand capacity; all Lambda handlers are stateless and scale per request; API Gateway and S3 presigned uploads offload all binary media bytes directly from Lambda; `ProofBucket` expires objects after 60 days automatically.

---

## Developer Setup

### Quick Start

#### Prerequisites
- Python 3.11+ (`boto3`, `requests`), Node.js 20+, Docker Desktop, and AWS SAM CLI.

#### 1. Start LocalStack & Seed DynamoDB + S3
Create `.env` in repo root with `LOCALSTACK_AUTH_TOKEN=<your-token>`, then run:
```powershell
docker compose up -d
$env:AWS_REGION = "ap-south-1"
$env:DYNAMODB_ENDPOINT = "http://localhost:4566"
python scripts\init_local_db.py
python scripts\seed.py --reset
```

#### 2. Configure Local Files (Never Commit)
- Copy `backend/env.local.example.json` -> `backend/env.local.json` and set local-only `LOCAL_JWT_SECRET` and `HANDOVER_SECRET`.
- Copy `frontend/.env.example` -> `frontend/.env.local` (`VITE_API_URL=http://127.0.0.1:3000`, `VITE_AUTH_MODE=local`).

#### 3. Start Backend (`http://127.0.0.1:3000`) & Frontend (`http://localhost:5173`)
```powershell
# Terminal 1 (Backend)
cd backend
sam build --parameter-overrides AuthMode=local HandoverSecret=local-build-placeholder
sam local start-api --env-vars env.local.json --parameter-overrides AuthMode=local HandoverSecret=local-build-placeholder --warm-containers LAZY --region ap-south-1 --port 3000

# Terminal 2 (Frontend)
cd frontend
npm install
npm run dev
```

### AWS Production Deployment
1. Deploy backend first (`AuthMode=cognito`):
   ```powershell
   cd backend
   sam validate --region ap-south-1
   sam build --region ap-south-1
   sam deploy --stack-name blanket-run-prod --region ap-south-1 --resolve-s3 --capabilities CAPABILITY_IAM CAPABILITY_AUTO_EXPAND --parameter-overrides "AuthMode=cognito CorsAllowOrigin=https://blanket-distribution-system.amplify.app RequireProof=false DynamoDbEndpoint= S3Endpoint= S3PublicEndpoint= HandoverSecret=<your-secret>"
   ```
2. Seed DynamoDB relief items (`--skip-users`) and optionally run `scripts/create_demo_accounts.py` for non-admin Cognito demo accounts.
3. Push `main` so AWS Amplify builds (`amplify.yml`) and deploys `frontend/dist`.

### Demo Accounts

- **Live AWS Deployment (`AUTH_MODE=cognito` — [blanket-distribution-system.amplify.app](https://blanket-distribution-system.amplify.app)):**
  - **Volunteer:** `rawataditya891@gmail.com` / `Blanket123!`
  - **Shelter (Approved):** `rawatji0520@gmail.com` / `Blanket123!`
  - **Donor:** `r12686510@gmail.com` / `Nehatyagi17`
  - **Admin:** Admin capabilities are demonstrated in the submitted project walkthrough video (credentials are kept private).
- **Local Development (`AUTH_MODE=local`, Password: `Blanket123!`):**
  - **Donor:** `donor@blanketrun.local`
  - **Volunteer:** `volunteer@blanketrun.local`
  - **Shelter (Approved):** `asha@blanketrun.local`
  - **Shelter (Pending Approval):** `pending@blanketrun.local`

### Environment Variables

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

### API Endpoints

| Route | Allowed Roles | Purpose |
|---|---|---|
| `GET /public/activity` | Public | Aggregate totals & collection points (no PII) |
| `POST /auth/signup`, `/login`, `/logout` | Public (`IsLocalMode` only) | Local dev auth (excluded in Cognito mode) |
| `GET /auth/me` | Authenticated (incl. `pending`) | Sanitized current user profile |
| `GET /bundles`, `POST /bundles`, `PATCH /bundles/{id}` | Approved users / Donor / Admin | Read sanitized bundles, post/update stock |
| `GET /pickups`, `GET /donations`, `GET /deliveries` | Volunteer / Donor / Shelter / Admin | Role-scoped activity & incoming delivery feeds |
| `GET /requests`, `POST /requests`, `PATCH /requests/{id}` | Approved / Owner Shelter / Admin | Read, create, and update shelter requests |
| `POST /bundles/{id}/claim` | Approved Volunteer / Admin | Atomic full or partial `TransactWriteItems` claim |
| `POST /bundles/{id}/handover-code` | Owner Shelter / Admin | Generate 6-digit OTP (returns plain code once) |
| `POST /bundles/{id}/deliver` | Owner Volunteer / Admin | Verify 6-digit OTP (or audited admin override) |
| `POST /bundles/{id}/confirm-receipt` | Owner Shelter / Admin | Idempotent legacy receipt confirmation |
| `POST /bundles/{id}/proof-upload-url` | Owner Volunteer | Issue 5m presigned S3 POST (`<= 3 MB`) |
| `POST /bundles/{id}/proof` | Owner Volunteer | Verify S3 object (`head_object`) & save server `proofAt` |
| `GET /bundles/{id}/proof` | Owner Volunteer / Shelter / Admin | Return 5m presigned GET `viewUrl` + GPS metadata |
| `GET /admin/users`, `PATCH /admin/users/{userId}` | Admin | Review users & approve/reject shelters |
| `POST /admin/bundles/{id}/assign` | Admin | Allocate available bundle to open request |

*(Full request/response contracts are documented in [docs/technical-architecture.md](docs/technical-architecture.md#5-complete-api-reference).)*

### Testing

Run all 14 Phase A & Phase B integration, concurrency, RBAC, S3 policy, and sanitization suites against running LocalStack + SAM Local:
```powershell
$env:AWS_REGION = "ap-south-1"
$env:DYNAMODB_ENDPOINT = "http://localhost:4566"
$env:S3_ENDPOINT = "http://localhost:4566"
$env:PROOF_BUCKET = "blanket-run-proofs-local"
python scripts\test_api.py
```

### Monitoring & Observability

- **AWS Production:** Every Lambda streams structured error/execution events to **Amazon CloudWatch Logs** (`/aws/lambda/blanket-run-prod-*`), while DynamoDB condition failures return structured `400`/`403`/`404`/`409`/`429` JSON errors without leaking plain OTPs or secrets.
- **Local Development:** `sam local start-api` logs every HTTP status and Lambda duration (`ms`) directly in the terminal.

---

## Project Structure

```text
blanket/
  amplify.yml              # AWS Amplify Node 20 build specification (frontend/dist)
  docker-compose.yml       # LocalStack (DynamoDB + S3 on :4566)
  README.md                # Project overview, architecture, flowcharts, & setup guide
  docs/
    aws.md                    # AWS services breakdown & LocalStack vs AWS production parity
    features.md               # Complete feature-by-feature walkthrough across all roles
    techstack.md              # Technologies used across frontend, backend, & AWS and why
    technical-architecture.md # Detailed technical deep dive, sequence diagrams, & API reference
    project-overview.md       # Project workflow summary & milestones
  backend/
    template.yaml          # AWS SAM template (HTTP API, Cognito, Lambdas, DynamoDB, S3)
    env.local.example.json # Template for local SAM environment overrides
    src/
      auth/                # Cognito & local auth middleware, RBAC & field sanitization
      bundles.py           # Bundles, pickups, donations, deliveries handlers
      claims.py           # Atomic claims, OTP generation/delivery, admin override, receipt
      proofs.py           # Presigned S3 upload URL, proof record (head_object), presigned view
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

## Contributors

Work breakdown verified from repository commit history:
- **Neha Tyagi (`nehatyagi17`)** — *Auth & RBAC, Stitch UI Redesign, Phase A OTP Handover, Phase B S3 Proof & AWS Production Fixes*
  - Implemented end-to-end Authentication & RBAC across backend and frontend (`58f6396` — Cognito + local scrypt/HS256 middleware, `permissions.py`, `admin.py`, `public.py`, `AuthView`, `DonorView`, `AdminView`, `PublicActivityView`, route guards).
  - Delivered the full UI/UX redesign (`d9b616c` — Stitch design system across all frontend views and CSS, adding `ProfileView`).
  - Implemented Phase A 6-digit OTP handover, Cognito SRP client integration (`cognitoAuth.js`), and AWS Amplify config (`1e1f64e`).
  - Implemented Phase B optional photo and GPS location proof (`1f7ca1b` — `proofs.py`, private `ProofBucket` S3 + CORS, client compression & Geolocation capture, `ProofViewer`, LocalStack S3 init & tests).

- **Aditya Rawat (`AdityaRawat05`)** — *Project Foundation, Core SAM/DynamoDB Backend, Frontend Setup & Documentation*
  - Initialized repository structure (`aedfb87`) and configured Docker Compose + LocalStack DynamoDB setup (`57e7d86`).
  - Built the core AWS SAM template (`backend/template.yaml`), `Bundles` & `Requests` API handlers, atomic DynamoDB `TransactWriteItems` full/partial claim engine (`claims.py`), and initial API tests (`0e55be0`).
  - Added Indian city seed data (`33b647f` — `scripts/seed.py`) and scaffolded the React + Vite frontend (`BoardView`, `ClaimModal`, `CollectionPointView`, `PickupsView`, `ShelterView`, `dcc02ac`).
  - Fixed S3 lifecycle rule & added Cognito demo provisioning (`1b94360`) and updated `get_s3_client()` to force regional S3 presigned URLs in production (`5e578d1`).
  - Authored structured documentation, architecture diagrams, and feature guides (`d9eacba` — `README.md`, `docs/features.md`, `docs/technical-architecture.md`).

---

## Future Work

- **SMS & Email Alerts:** Notify shelters when volunteer pickups are en route and alert donors when their blankets are delivered and confirmed.
- **Route Planning:** Batch multiple nearby collection-point pickups and suggest optimal shelter drop-off routes for volunteers.

