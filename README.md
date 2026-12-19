# Blanket Run

A winter relief coordination web app built for **Winter Hacks** (Bharat Builds Tour, WeMakeDevs x AWS).

Blanket Run connects **donors**, **collection points**, **volunteers**, **shelters**, and **coordinators** in one place—keeping stock, shelter needs, and verified handovers accurate even under concurrent claims or mid-route shelter updates.

## Key Features

- **Conflict-Safe Atomic Claims:** Full and partial bundle claims run inside a single DynamoDB `TransactWriteItems` transaction with conditional expressions (`409 Conflict` with remaining quantities on races or lowered shelter needs).
- **Verified OTP Handover (Phase A):** Shelters generate a 6-digit one-time handover code (`POST /bundles/{id}/handover-code`, 10-minute expiry, 30-second regeneration cooldown, HMAC-SHA256 hash stored only on the backend). Volunteers enter the code (`POST /bundles/{id}/deliver`, 5-try lockout) to mark the bundle **delivered and receipt-confirmed** in one atomic write.
- **Role-Based Access Control:** Supports `donor`, `volunteer`, `shelter` (pending admin approval), and `admin`, enforced strictly in Python Lambda using verified identity (`local` HMAC dev auth locally, **Amazon Cognito** + API Gateway JWT authorizer on AWS).
- **Public Impact Page:** Aggregate-only totals (`GET /public/activity`) with zero PII.

## Project Structure

```text
blanket/
  backend/        # AWS SAM template (template.yaml) and Python 3.11 Lambda handlers
  frontend/       # React + Vite web application (Stitch Design System)
  docs/           # Checkpoints and architecture documentation
  scripts/        # Local DynamoDB init, Indian city seed data, and API/concurrency tests
```

## Local Setup & Run

> **Schema note:** If you ran earlier unauthenticated versions of Blanket Run, re-run `seed.py --reset` so all records include `Users`, `donorId`, `shelterUserId`, `deliveredAt`, and `deliveryConfirmedAt`.

### 1. Start LocalStack & Seed DynamoDB
Ensure **Docker Desktop** is running, create `.env` with `LOCALSTACK_AUTH_TOKEN=<your-token>`, then run:

```powershell
docker compose up -d
python scripts\init_local_db.py

$env:DYNAMODB_ENDPOINT = "http://localhost:4566"
$env:AWS_REGION = "ap-south-1"
python scripts\seed.py --reset
```

### 2. Configure Local Secrets (Never Commit)
Copy the example config files and set your own local-only secrets:
- `backend/env.local.example.json` -> `backend/env.local.json` (`LOCAL_JWT_SECRET`, `HANDOVER_SECRET`)
- `frontend/.env.example` -> `frontend/.env.local` (`VITE_API_URL=http://127.0.0.1:3000`, `VITE_AUTH_MODE=local`)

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
python scripts\test_api.py
```

## Seeded Local Demo Accounts (Password: `Blanket123!`)

| Role | Email | Notes |
|---|---|---|
| **Volunteer** | `volunteer@blanketrun.local` | Has 1 active `claimed` bundle ready for OTP handover |
| **Donor** | `donor@blanketrun.local` | Can post donations and track delivery status |
| **Shelter (Approved)** | `asha@blanketrun.local` | Owns the seeded `claimed` bundle's request (`Show handover code`) |
| **Shelter (Pending)** | `pending@blanketrun.local` | Shows waiting-for-approval screen until approved by admin |
| **Admin** | `admin@blanketrun.local` | Approves shelters, allocates bundles, and performs delivery overrides |

## Environment Variables

| File | Variable | Purpose |
|---|---|---|
| `backend` (SAM / `env.local.json`) | `AUTH_MODE` | `local` (dev only) or `cognito` (AWS production) |
| `backend` (`env.local.json` only) | `LOCAL_JWT_SECRET` | Local HMAC signing secret (absent in `cognito` mode) |
| `backend` (SAM `HandoverSecret`) | `HANDOVER_SECRET` | Server HMAC key for 6-digit OTP handover codes (`NoEcho`, never commit) |
| `backend` (SAM) | `DYNAMODB_ENDPOINT` | `http://host.docker.internal:4566` locally; empty on AWS |
| `backend` (SAM) | `PROOF_BUCKET` | Private S3 bucket for delivery proof photos (`blanket-run-proofs-local` locally; `!Ref ProofBucket` in AWS) |
| `backend` (SAM `RequireProof`) | `REQUIRE_PROOF` | `"false"` (default, optional proof) or `"true"` (require proof before OTP delivery) |
| `backend` (SAM `S3Endpoint`) | `S3_ENDPOINT` | `http://host.docker.internal:4566` locally; empty on AWS |
| `backend` (SAM `S3PublicEndpoint`) | `S3_PUBLIC_ENDPOINT` | `http://localhost:4566` locally for browser presigned URLs; empty on AWS |
| `frontend/.env.local` | `VITE_API_URL` | Base URL of API Gateway / SAM Local |
| `frontend/.env.local` | `VITE_AUTH_MODE` | `local` or `cognito` |
| `frontend` (Amplify build) | `VITE_COGNITO_USER_POOL_ID` | Deployed Cognito User Pool ID (`cognito` mode) |
| `frontend` (Amplify build) | `VITE_COGNITO_CLIENT_ID` | Deployed Cognito App Client ID (`cognito` mode, no client secret, `ALLOW_USER_SRP_AUTH`) |

## AWS Deployment (Cognito + SAM + Amplify, `ap-south-1`)

- **Token standard:** Frontend sends the Cognito **ID token** (`session.tokens.idToken`) as `Authorization: Bearer <token>`, matching API Gateway `JwtConfiguration.audience` and supplying `sub`, `email`, and `cognito:groups` (`admin`).
- **Build spec (`amplify.yml`):** Pins Node 20 (`nvm use 20`), installs and builds inside `frontend/`, and publishes `frontend/dist`.
- **Amplify SPA Rewrite Rule (Required):** In AWS Amplify Console -> **Hosting -> Rewrites and redirects**, add a `200 (Rewrite)` rule so deep links and page refreshes do not return 404:
  - **Source address:** `</^[^.]+$|\.(?!(css|gif|ico|jpg|js|png|txt|svg|woff|woff2|ttf|map|json|webp)$)([^.]+$)/>`
  - **Target address:** `/index.html`
  - **Type:** `200 (Rewrite)`

## Handover Proof & Honest Limits (Phase B)

- **Private S3 Proof Photos:** Volunteers can capture a compressed photo (`<= 1600px`, `< 2 MB`) and browser geolocation at handover. Photos upload to a private S3 bucket via 5-minute presigned POST (`http://localhost:4566` locally), with CORS restricted to the frontend origin and server-set `proofAt` timestamps.
- **Strict Access Control:** List endpoints strip `proofPhotoKey`, coordinates, and `pending*` keys for everyone (returning only `hasProof` and `proofLocationStatus` to the owning volunteer, owning shelter, and admin). Coordinates and a 5-minute presigned GET URL are served only by `GET /bundles/{id}/proof` after verifying ownership. Never shown on public pages or to donors.
- **Supporting Evidence Only:** GPS coordinates can be spoofed or denied (`proofLocationStatus: denied | unavailable`, flagged without blocking delivery), and photos can be staged. The shelter's 6-digit one-time handover code remains the primary verification of in-person handover.


