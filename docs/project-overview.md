# Blanket Run — Complete Project Guide, End-to-End Workflow & Status

**Hackathon:** Winter Hacks (Bharat Builds Tour, WeMakeDevs x AWS)  
**Deadline:** Sunday, Dec 20, 2026 (before midnight IST)  
**GitHub Repo:** https://github.com/AdityaRawat05/blanket-distribution-system.git  
**Current Local Commit:** `d4e6bc3` (`main`, 1 commit ahead of `origin/main`)

---

## 1. What This Project Does

**Blanket Run** is a winter donation and delivery coordination web app that connects **donors**, **collection points**, **volunteers**, **shelters**, and **coordinators (admins)** in one place so donated blankets and jackets reach nearby shelters accurately.

### The Two Headline Problems It Solves
1. **Concurrent claims (race conditions):** If two volunteers try to claim the same bundle at the exact same moment, **DynamoDB `TransactWriteItems`** ensures only valid claims succeed. The losing volunteer gets a plain-language `409 Conflict` message showing what changed and refreshed stock numbers.
2. **Mid-route shelter need changes:** If a shelter lowers or closes its need before a volunteer confirms a claim, the transaction rejects the outdated claim (`409 Conflict`) instead of silently over-delivering or corrupting stock.

---

## 2. Tech Stack & Two Modes (Local vs. AWS)

| Layer | Local Development Mode | AWS Production Mode (`ap-south-1`) |
|---|---|---|
| **Frontend** | React 19 + Vite (`VITE_AUTH_MODE=local`) | React + Vite on AWS Amplify (`VITE_AUTH_MODE=cognito`) |
| **Auth Provider** | `localAuth.js` + `local_auth.py` (HMAC-SHA256 dev tokens + `scrypt` passwords) | `cognitoAuth.js` + Amazon Cognito User Pool (`PostConfirmation` trigger + `admin` group) |
| **API** | AWS SAM Local (`http://127.0.0.1:3000`) | Amazon API Gateway (HTTP API + Cognito JWT Authorizer) |
| **Backend Logic** | Python 3.11 AWS Lambda (`backend/src/`) | Python 3.11 AWS Lambda |
| **Database** | LocalStack DynamoDB (`http://localhost:4566`) | Amazon DynamoDB (`PAY_PER_REQUEST`) |
| **Monitoring** | SAM Local terminal logs | Amazon CloudWatch Logs |

> **Security rule:** `LOCAL_JWT_SECRET` and `/auth/signup`, `/auth/login`, `/auth/logout` exist **only** when `AUTH_MODE=local`. In `AUTH_MODE=cognito`, they are completely excluded from deployment via CloudFormation `Conditions` (`IsLocalMode` / `IsCognitoMode`).

---

## 3. Repository Structure

```text
blanket/
├── backend/
│   ├── template.yaml              # SAM template: DynamoDB tables, HTTP API, Cognito (prod), Lambdas
│   ├── env.local.json             # Local SAM env vars (gitignored)
│   ├── env.local.example.json     # Example local SAM env vars
│   └── src/
│       ├── requirements.txt
│       ├── common.py              # DynamoDB helpers, CORS headers, validation, user sanitization
│       ├── public.py              # GET /public/activity (unauthenticated, aggregate-only)
│       ├── bundles.py             # Bundles, Pickups, Donations, Deliveries handlers
│       ├── requests_handler.py    # Shelter requests create/list/update
│       ├── claims.py              # Atomic TransactWriteItems claims, deliver, confirm-receipt
│       ├── admin.py               # Admin user approvals & manual bundle allocation
│       └── auth/
│           ├── auth_middleware.py # Unified identity check + GET /auth/me
│           ├── permissions.py     # Roles, statuses, field trimming rules
│           ├── local_auth.py      # Dev-only signup/login/logout & HMAC tokens
│           └── cognito_auth.py    # Cognito JWT claim reader & PostConfirmation trigger
├── frontend/
│   ├── .env.local                 # VITE_API_URL & VITE_AUTH_MODE=local (gitignored)
│   ├── .env.example               # Documented frontend env variables
│   ├── index.html
│   ├── package.json
│   ├── vite.config.js
│   └── src/
│       ├── main.jsx               # Wraps App in AuthProvider
│       ├── App.jsx                # Role-based tabs, banners, modals, routing
│       ├── api.js                 # Fetch wrapper attaching Bearer token
│       ├── index.css              # Mobile-first responsive styles
│       ├── auth/
│       │   ├── AuthContext.jsx    # User, role, status, loading, login/signup/logout
│       │   ├── authService.js     # Single switch between localAuth & cognitoAuth
│       │   ├── localAuth.js       # Calls /auth/signup, /auth/login, /auth/logout, /auth/me
│       │   ├── cognitoAuth.js     # Stub ready for Step 12 Cognito SDK integration
│       │   ├── ProtectedRoute.jsx # Requires authenticated user
│       │   └── RoleRoute.jsx      # Requires approved status & allowed role
│       └── components/
│           ├── PublicActivityView.jsx   # Public stats & drop-off locations (no PII)
│           ├── AuthView.jsx             # Login, signup (requestedRole), email confirm
│           ├── BoardView.jsx            # Collection points + Shelter needs + Claim trigger
│           ├── ClaimModal.jsx           # Atomic partial/full claim flow
│           ├── PickupsView.jsx          # Volunteer pickups + Mark Delivered
│           ├── DonorView.jsx            # Post donation + My Donation History
│           ├── ShelterView.jsx          # Shelter requests + Incoming Deliveries + Confirm Receipt
│           ├── CollectionPointView.jsx  # Admin stock creation & editing
│           └── AdminView.jsx            # Shelter approvals, bundle allocation, full overview
├── scripts/
│   ├── init_local_db.py           # Creates Bundles, Requests, Users (+ EmailIndex) in LocalStack
│   ├── seed.py                    # Seeds Bengaluru users, bundles, and shelter requests
│   └── test_api.py                # 14 automated API, RBAC, ownership & concurrency tests
├── docs/
│   ├── checkpoint.md
│   └── project-overview.md        # This file
├── docker-compose.yml             # LocalStack container (DynamoDB on port 4566)
├── prompt.md                      # Original core prompt
├── tasks.md                       # Initial step-by-step plan
└── README.md
```

---

## 4. Database Schema (DynamoDB — `PAY_PER_REQUEST`)

### `Bundles` (PK: `id`)
- `id` (UUID string)
- `collectionPoint` (string, e.g., `"Indiranagar Metro Gate 2"`)
- `itemType` (`"blanket"` | `"jacket"`)
- `quantity` (integer >= 1)
- `status` (`"available"` | `"claimed"` | `"delivered"`)
- `donorId` (optional user ID set from verified donor identity)
- `volunteerId` (user ID set from verified volunteer identity on claim)
- `assignedRequestId` (ID of target `Requests` item)
- `deliveryConfirmedAt` (optional ISO-8601 UTC timestamp set when shelter confirms receipt)
- `lastUpdated` (ISO-8601 UTC timestamp set by backend)

### `Requests` (PK: `id`)
- `id` (UUID string)
- `shelterName` (string, taken from shelter's `organizationName` on create)
- `shelterUserId` (user ID of owning shelter account)
- `itemType` (`"blanket"` | `"jacket"`)
- `quantityNeeded` (integer >= 0)
- `status` (`"open"` | `"closed"` — automatically `"closed"` when `quantityNeeded == 0`)
- `lastUpdated` (ISO-8601 UTC timestamp set by backend)

### `Users` (PK: `userId`, GSI: `EmailIndex` on `email`)
- `userId` (`loc-<uuid>` locally; Cognito `sub` in AWS)
- `name` (string)
- `email` (lowercased string)
- `role` (`"donor"` | `"volunteer"` | `"shelter"` | `"admin"`)
- `status` (`"pending"` | `"approved"` | `"rejected"` | `"suspended"`)
- `organizationName` (shelters only)
- `passwordHash` (`scrypt` hash in local mode only; never returned by any API)
- `createdAt`, `lastUpdated`

---

## 5. Roles, Approval Policy & API Endpoints

### Approval Policy
| Role | Signup Method | Initial Status |
|---|---|---|
| **Donor** | Public signup | `approved` |
| **Volunteer** | Public signup | `approved` |
| **Shelter** | Public signup (requires `organizationName`) | `pending` until an **Admin** approves |
| **Admin** | Seeded locally / Cognito `admin` group on AWS (**never** public signup) | `approved` |

### Complete Endpoint Matrix
| Method & Path | Who Can Call | What It Does |
|---|---|---|
| `GET /public/activity` | Public (no auth) | Aggregate totals & public collection points (zero PII) |
| `POST /auth/signup` | Public (`local` mode only) | Registers donor/volunteer/shelter; rejects `admin` |
| `POST /auth/login` | Public (`local` mode only) | Verifies password, returns signed dev token + sanitized user |
| `POST /auth/logout` | Public (`local` mode only) | Session logout |
| `GET /auth/me` | Active user (including `pending`) | Returns sanitized profile so pending shelters see status |
| `GET /bundles` | Approved (all roles) | Lists bundles; strips `donorId`/`volunteerId` from non-owners |
| `POST /bundles` | Approved `donor`, `admin` | Creates available bundle (`donorId` set from identity) |
| `PATCH /bundles/{id}` | Approved `admin` | Edits an `available` bundle |
| `GET /pickups` | Approved `volunteer` (own), `admin` | Lists claimed/delivered pickups |
| `GET /donations` | Approved `donor` (own), `admin` | Lists donor's donated bundles |
| `GET /deliveries` | Approved `shelter` (own), `admin` | Lists bundles assigned to the shelter's requests |
| `GET /requests` | Approved (all roles) | Lists shelter requests |
| `POST /requests` | Approved `shelter`, `admin` | Creates open need (`shelterName` & `shelterUserId` from identity) |
| `PATCH /requests/{id}` | Approved `shelter` (own only), `admin` | Updates `quantityNeeded` with atomic `ConditionExpression` |
| `POST /bundles/{id}/claim` | Approved `volunteer` | Atomic full/partial claim (`volunteerId` from identity) |
| `POST /bundles/{id}/deliver` | Approved `volunteer` (own only), `admin` | Marks `claimed` bundle `delivered` atomically |
| `POST /bundles/{id}/confirm-receipt` | Approved `shelter` (own req only), `admin` | Atomically sets `deliveryConfirmedAt` once `delivered` |
| `GET /admin/users` | Approved `admin` | Lists all accounts (no `passwordHash`) |
| `PATCH /admin/users/{userId}` | Approved `admin` | Updates `status` (`approved`/`rejected`) only; blocks self-edit |
| `POST /admin/bundles/{id}/assign` | Approved `admin` | Atomically allocates an available bundle to a request |

---

## 6. Complete End-to-End Workflow

1. **Public Visitor (`PublicActivityView`):**
   - Opens the app without logging in and sees live aggregate impact stats and drop-off collection points.
2. **Account Signup & Approval (`AuthView` -> `AdminView`):**
   - **Donors** and **Volunteers** sign up and are immediately `approved`.
   - **Shelters** sign up with their `organizationName` and start as `pending` — they see *"Your account is waiting for admin approval"* and cannot create requests until an **Admin** clicks **Approve** in the Admin dashboard.
3. **Donation (`DonorView` -> `POST /bundles`):**
   - Donor posts blankets or jackets at a collection point. Backend creates an `available` bundle with `donorId = identity.userId` and tracks it in **My Donation History**.
4. **Shelter Need (`ShelterView` -> `POST /requests`):**
   - Approved shelter posts what it needs (e.g., `20 blankets`). Backend sets `shelterName` from the shelter's profile and `shelterUserId = identity.userId`.
5. **Claiming & Concurrency Safety (`BoardView` + `ClaimModal` -> `POST /bundles/{id}/claim`):**
   - Volunteer picks an `available` bundle and an open matching shelter request. The UI pre-fills `claimQty = min(bundle.quantity, request.quantityNeeded)`.
   - Backend takes `volunteerId` strictly from the verified token and runs **one DynamoDB `TransactWriteItems` transaction**:
     - **Full claim (`claimQty == bundle.quantity`):** marks the bundle `claimed` (`volunteerId`, `assignedRequestId`) and decrements `request.quantityNeeded` (closing if `0`).
     - **Partial claim (`claimQty < bundle.quantity`):** decrements the original `available` bundle, inserts a new `claimed` bundle record for `claimQty`, and decrements `request.quantityNeeded`.
   - **If two volunteers race or the shelter lowered its need mid-route:** DynamoDB cancels the transaction (`TransactionCanceledException`), the backend re-reads the latest items, returns `409 Conflict` with a plain-language reason, and the UI refreshes automatically.
6. **Delivery (`PickupsView` -> `POST /bundles/{id}/deliver`):**
   - The claiming volunteer opens **My Pickups** and clicks **Mark Delivered**. DynamoDB enforces `status == "claimed" AND volunteerId == identity.userId` atomically.
7. **Shelter Receipt Confirmation (`ShelterView` -> `POST /bundles/{id}/confirm-receipt`):**
   - Once `delivered`, the owning shelter sees the item in **Incoming Deliveries** and clicks **Confirm Receipt**. A 2-item DynamoDB transaction verifies the shelter owns `assignedRequestId`, `status == "delivered"`, and `deliveryConfirmedAt` is not yet set.

---

## 7. What Is Done vs. What Is Remaining

### Done (Verified Working Locally)
- [x] **Local Tooling & Infra:** `Git`, `Node 22`, `Python 3.11`, `AWS CLI`, `SAM CLI`, `Docker`, `LocalStack` (`blanket-localstack` on `:4566`), and DynamoDB tables (`Bundles`, `Requests`, `Users` + `EmailIndex`).
- [x] **Complete Backend (`backend/`):** SAM template (`local` and `cognito` conditional modes), `local_auth.py`, `cognito_auth.py` (`PostConfirmation` + JWT claim reader), `auth_middleware.py`, `permissions.py`, `public.py`, `bundles.py`, `requests_handler.py`, `claims.py`, and `admin.py`.
- [x] **Automated Backend & Concurrency Tests (`scripts/test_api.py`):** All 14 test suites passed (`public/activity`, `401` guards, signup/login/admin blocks, pending shelter `/auth/me`, donor `/donations`, shelter ownership, field trimming, partial claims, mid-route need changes, delivery ownership, receipt confirmation, concurrent claim race `[200, 409]`, logout).
- [x] **Seed Data (`scripts/seed.py`):** Realistic Bengaluru accounts (`Blanket123!`), bundles, and shelter requests loaded in LocalStack.
- [x] **Complete Frontend (`frontend/`):** Common auth interface (`AuthContext`, `authService`, `localAuth`, `ProtectedRoute`, `RoleRoute`) + all 9 views (`PublicActivityView`, `AuthView`, `BoardView`, `ClaimModal`, `PickupsView`, `DonorView`, `ShelterView`, `CollectionPointView`, `AdminView`). `npm run build` passed (`✓ built in 588ms`).

### Remaining
1. **Push latest commit (`d4e6bc3`) to GitHub:**
   - Update Windows Credential Manager from `nehatyagi17` to `AdityaRawat05` and run `git push origin main`.
2. **Manual Browser Walkthrough (Local):**
   - Run `cd frontend; npm run dev` -> open `http://localhost:5173` -> verify login/signup, role dashboards, pending shelter approval flow, mobile `375px` layout, and 2-window concurrent claim + mid-route shelter change.
3. **Step 12 — Implement Frontend Cognito Provider (`frontend/src/auth/cognitoAuth.js`):**
   - Wire Cognito User Pool SDK (`signup`, `confirmSignup`, `login`, `logout`, `getCurrentUser`, `getAccessToken`, `refreshSession`) for `VITE_AUTH_MODE=cognito`.
4. **Phase 2 — Deploy to AWS (`ap-south-1`):**
   - Set AWS billing alert + complete AWS Builder Center student verification.
   - Run `sam build` + `sam deploy --guided` with `AuthMode=cognito`.
   - Seed live AWS tables (`python scripts/seed.py --skip-users`) and create your Cognito admin user in the `admin` User Pool group.
   - Deploy `frontend/` to **AWS Amplify** (`VITE_AUTH_MODE=cognito`, `VITE_API_URL`, `VITE_COGNITO_USER_POOL_ID`, `VITE_COGNITO_CLIENT_ID`).
   - Run the manual Cognito + 2-device live conflict checklist and verify CloudWatch logs.
5. **Phase 3 — Final Submission (Before Midnight IST, Dec 20):**
   - *(Optional, only if time remains)* Map view / SNS alert / EventBridge stale-claim releaser.
   - Architecture diagram in `docs/`, updated `README.md`, project writeup, and `< 3 min` demo video.

---

## 8. Quick Reference: How to Run Locally

```powershell
# Terminal 1 (if PC restarted): LocalStack + DB + Seed
docker compose up -d
python scripts\init_local_db.py
$env:DYNAMODB_ENDPOINT = "http://localhost:4566"
$env:AWS_REGION = "ap-south-1"
python scripts\seed.py --reset

# Terminal 2: SAM Local API (port 3000)
cd backend
sam build --parameter-overrides AuthMode=local
sam local start-api --env-vars env.local.json --parameter-overrides AuthMode=local --warm-containers LAZY --region ap-south-1 --port 3000

# Terminal 3: React + Vite Frontend (port 5173)
cd frontend
npm run dev
```

**Seeded Local Accounts (password `Blanket123!`):**
- `volunteer@blanketrun.local` (Volunteer)
- `donor@blanketrun.local` (Donor)
- `asha@blanketrun.local` (Approved Shelter)
- `pending@blanketrun.local` (Pending Shelter)
- `admin@blanketrun.local` (Admin)
