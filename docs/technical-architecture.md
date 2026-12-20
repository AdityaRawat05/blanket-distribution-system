# Blanket Run — Technical Architecture & Engineering Deep Dive

> Back to overview, setup, and live links: [**README.md**](../README.md)

This document details every technical layer of **Blanket Run**: AWS SAM infrastructure, dual-mode authentication & RBAC, DynamoDB transactions and field sanitization, cryptographic OTP handover, private regional S3 proof uploads, frontend architecture, and the complete API contract.

---

## 1. Infrastructure & CloudFormation (`backend/template.yaml`)

Blanket Run is packaged as an **AWS SAM** serverless stack (`AWSTemplateFormatVersion: 2010-09-09`, `AWS::Serverless-2016-10-31`) targeting `ap-south-1` with **Python 3.11** Lambdas (`256 MB`, `10s` timeout).

### Environment & Mode Conditions
| Parameter | Local Value (`env.local.json`) | Production AWS Value | Purpose |
|---|---|---|---|
| `AuthMode` | `"local"` | `"cognito"` | Selects `IsLocalMode` vs `IsCognitoMode` CloudFormation conditions |
| `DynamoDbEndpoint` | `http://host.docker.internal:4566` | `""` (empty) | Routes Lambda DynamoDB calls to LocalStack inside Docker locally |
| `S3Endpoint` | `http://host.docker.internal:4566` | `""` (empty) | Internal S3 endpoint for Lambda (`head_object`) |
| `S3PublicEndpoint` | `http://localhost:4566` | `""` (empty) | Browser-reachable endpoint for presigned S3 POST/GET URLs |
| `CorsAllowOrigin` | `"*"` | `https://blanket-distribution-system.amplify.app` | API Gateway & S3 Bucket CORS allowed origin |
| `HandoverSecret` | Local secret (`env.local.json`) | `NoEcho` parameter (no default) | HMAC-SHA256 signing key for 6-digit handover OTPs |
| `RequireProof` | `"false"` | `"false"` (configurable `"true"`) | Enforces `proofPhotoKey` before OTP acceptance when `"true"` |
| `PROOF_BUCKET` | `blanket-run-proofs-local` | `!Ref ProofBucket` | CloudFormation-generated unique S3 bucket name in production |

- **Production Auth Isolation (`IsCognitoMode` / `IsLocalMode`):**
  - `BlanketRunUserPool`, `BlanketRunUserPoolClient`, `BlanketRunAdminGroup`, `CognitoPostConfirmationFunction`, and `CognitoPostConfirmationPermission` exist **only** when `AuthMode=cognito`.
  - `LocalSignupFunction`, `LocalLoginFunction`, and `LocalLogoutFunction` exist **only** when `AuthMode=local`, and `LOCAL_JWT_SECRET` uses `!If [IsLocalMode, "", !Ref "AWS::NoValue"]` so no local JWT secret is injected into production Lambda environments.
- **Least-Privilege IAM Policies:**
  - Read-only Lambdas receive `DynamoDBReadPolicy` (`GetPublicActivityFunction`, `GetMeFunction`, `List*Function`, `AdminListUsersFunction`).
  - Mutation Lambdas receive `DynamoDBCrudPolicy` only on the tables they write.
  - S3 proof permissions are scoped strictly by operation and prefix:
    - `ProofUploadUrlFunction`: `s3:PutObject` on `${ProofBucket.Arn}/proofs/*`
    - `RecordProofFunction` & `GetProofFunction`: `s3:ListBucket` on `!GetAtt ProofBucket.Arn` + `s3:GetObject` on `${ProofBucket.Arn}/proofs/*`

---

## 2. Authentication & Authorization (`backend/src/auth/`)

### Dual-Provider Backend Middleware (`auth_middleware.py`)
Every protected Lambda invokes either `require_authenticated_user(event)` (used by `GET /auth/me` so `pending` shelters can check their approval state) or `require_approved_user(event, allowed_roles)` (blocks `pending`, `rejected`, and `suspended` users with `403`).

```mermaid
sequenceDiagram
    participant Browser as "React SPA (Amplify)"
    participant Cognito as "Cognito User Pool"
    participant PostConf as "PostConfirmation Lambda"
    participant APIGW as "API Gateway HTTP API"
    participant Lambda as "Python Lambda + Middleware"
    participant DDB as "DynamoDB UsersTable"

    Browser->>Cognito: "signUp(email, password, name, custom:requestedRole, custom:organizationName)"
    Browser->>Cognito: "confirmSignUp(email, 6-digit email code)"
    Cognito->>PostConf: "PostConfirmation_ConfirmSignUp trigger"
    PostConf->>DDB: "PutItem userId=sub, role (donor|volunteer|shelter), status (approved|pending)"
    Browser->>Cognito: "signIn (USER_SRP_AUTH) -> ID Token"
    Browser->>APIGW: "Request + Authorization: Bearer <ID Token>"
    APIGW->>APIGW: "CognitoAuthorizer verifies JWT issuer & audience (ClientId)"
    APIGW->>Lambda: "Forward event.requestContext.authorizer.jwt.claims"
    Lambda->>DDB: "GetItem UsersTable by sub"
    Lambda-->>Browser: "Enforced role/status response"
```

1. **Production Cognito Mode (`cognito_auth.py`):**
   - Frontend authenticates via **SRP (`USER_SRP_AUTH`)** using `amazon-cognito-identity-js` v10 (`createCognitoAuth`) with `GenerateSecret: false` on `BlanketRunUserPoolClient`.
   - Frontend sends the **Cognito ID Token** (`session.tokens.idToken`) in `Authorization: Bearer <token>`, matching API Gateway `JwtConfiguration.audience` and carrying `sub`, `email`, and `cognito:groups`.
   - `CognitoPostConfirmationFunction` reads `sub`, verified `email`, and `custom:requestedRole` (`donor` | `volunteer` | `shelter` only — `admin` signup is impossible), setting `status = pending` for shelters and `status = approved` for donors/volunteers with conditional `attribute_not_exists(userId)`.
   - `admin` privileges derive from membership in Cognito User Pool group `admin` (`cognito:groups`), evaluated in `extract_verified_claims()`.
2. **Local Development Mode (`local_auth.py`):**
   - Passwords hashed with `hashlib.scrypt(..., n=16384, r=8, p=1, dklen=32)` and 16-byte random salt (`scrypt$<salt>$<digest>`).
   - Tokens signed with `LOCAL_JWT_SECRET` (HS256, 24-hour TTL `86400s`), verified via `hmac.compare_digest`.
   - In [frontend/src/auth/authService.js](../frontend/src/auth/authService.js), `import.meta.env.VITE_AUTH_MODE === "cognito" ? import("./cognitoAuth.js") : import("./localAuth.js")` lets Vite/Rollup tree-shake `localAuth.js` completely out of production Cognito builds.

### Field Sanitization & Privacy (`permissions.py` & `common.py`)
- **`sanitize_user(user)`:** Projects strictly `PUBLIC_USER_FIELDS` (`userId`, `name`, `email`, `role`, `status`, `organizationName`, `createdAt`, `lastUpdated`) — `passwordHash` is never returned.
- **`trim_bundle_for_viewer(bundle, identity, owned_request_ids)`:**
  - Always strips `INTERNAL_HANDOVER_FIELDS` (`handoverCodeHash`, `handoverCodeExpiresAt`, `handoverAttempts`, `handoverCodeIssuedAt`, `adminOverrideBy`).
  - Always strips `INTERNAL_PROOF_FIELDS` (`pendingProofKey`, `pendingProofContentType`, `pendingProofIssuedAt`, `pendingProofExpiresAt`, `proofPhotoKey`, `proofLat`, `proofLng`, `proofAccuracyM`) from all list/mutation responses.
  - Hides `adminOverrideReason` from non-admins, and trims `donorId` / `volunteerId` unless the caller is the owner or an admin.
  - Exposes `hasProof`, `proofLocationStatus`, `proofAt`, `hasActiveCode`, and `attemptsRemaining` **only** to the owning volunteer, owning shelter (`assignedRequestId in owned_request_ids`), and admin (never to donors or public endpoints).

---

## 3. Atomic Claims & OTP Handover (`backend/src/claims.py`)

### Atomic Full & Partial Claims (`TransactWriteItems`)
When a volunteer (`claim_bundle`) or admin (`admin.assign_bundle`) claims `claimQty` units from an `available` bundle toward an `open` shelter request:
1. Both `Bundle` (`status == "available"`, `quantity >= claimQty`) and `Request` (`status == "open"`, matching `itemType`, `quantityNeeded >= claimQty`) are checked, then updated atomically in **one `TransactWriteItems` call**:
   - **Full bundle claim (`claimQty == bundle.quantity`):** Updates source bundle in-place to `status = "claimed"`, sets `volunteerId` and `assignedRequestId`, conditioned on `#s = :available AND quantity = :qty`.
   - **Partial bundle claim (`claimQty < bundle.quantity`):** Decrements source bundle (`quantity = quantity - :qty`, conditioned on `#s = :available AND quantity > :qty`) and creates a new claimed bundle item (`Put` conditioned on `attribute_not_exists(id)`).
   - **Request update:** Decrements `quantityNeeded` (`status` stays `"open"`), or sets `quantityNeeded = 0, status = "closed"` when `claimQty == current_need`.
2. On `TransactionCanceledException`, `_format_conflict_reason()` re-reads both items and returns `409 Conflict` explaining exact remaining units or status changes.

### Cryptographic 6-Digit OTP Handover Flow

```mermaid
sequenceDiagram
    participant Shelter as "Shelter (UI Polling 2s/5s)"
    participant Vol as "Volunteer (PickupsView)"
    participant API as "Lambda (claims.py)"
    participant DDB as "DynamoDB BundlesTable"

    Shelter->>API: "POST /bundles/{id}/handover-code"
    API->>DDB: "Get Bundle & Request (verify shelterUserId == caller, status == claimed)"
    API->>API: "Generate 6 digits (secrets.randbelow) -> HMAC-SHA256(HANDOVER_SECRET, bundleId:code)"
    API->>DDB: "UpdateItem SET hash, expiresAt (+10m), issuedAt, attempts=0 IF claimed & cooldown (>=30s)"
    API-->>Shelter: "200 { code, expiresAt, expiresInSeconds } (plain code returned ONCE)"

    Vol->>API: "POST /bundles/{id}/deliver { code }"
    API->>DDB: "Get Bundle (verify volunteerId == caller, claimed, unexpired, attempts < 5, proof if REQUIRE_PROOF)"
    alt Wrong Code
        API->>DDB: "UpdateItem handoverAttempts + 1 IF hash & expiry unchanged"
        API-->>Vol: "400 'That code is not right. N tries left.' (or 429 on 5th try)"
    else Matching HMAC (hmac.compare_digest)
        API->>DDB: "UpdateItem SET status=delivered, deliveredAt=now, deliveryConfirmedAt=now REMOVE handoverCode* IF conditions match"
        API-->>Vol: "200 'Delivery complete. Thank you!'"
    end
```

- **Key Constants (`common.py`):** `HANDOVER_TTL_SECONDS = 600` (10 min), `HANDOVER_COOLDOWN_SECONDS = 30`, `MAX_HANDOVER_ATTEMPTS = 5`.
- **Admin Override:** Admins calling `POST /bundles/{id}/deliver` must provide `adminOverrideReason`; conditional write requires `#s = :claimed` and stores `adminOverrideBy` + `adminOverrideReason` (visible to admins only).
- **Backward-Compatible Receipt (`POST /bundles/{id}/confirm-receipt`):** Uses `TransactWriteItems` (`ConditionCheck` on `RequestsTable.shelterUserId` + conditional update on `BundlesTable`) and is idempotent if `deliveryConfirmedAt` is already set.

---

## 4. Private S3 Proof Uploads & Regional Endpoint (`backend/src/proofs.py` & `common.py`)

### Regional S3 Addressing (`get_s3_client`)
New S3 buckets in regional AWS regions like `ap-south-1` answer global-endpoint requests (`https://<bucket>.s3.amazonaws.com/`) with HTTP `307` redirects that omit CORS headers and fail browser `fetch` uploads.
- In [backend/src/common.py](../backend/src/common.py), when `S3_ENDPOINT` / `S3_PUBLIC_ENDPOINT` is empty (AWS production), `get_s3_client()` explicitly sets:
  - `endpoint_url = f"https://s3.{region}.amazonaws.com"`
  - `Config(signature_version="s3v4", s3={"addressing_style": "virtual"})`
  - Producing `https://<ProofBucket>.s3.ap-south-1.amazonaws.com/` (zero redirect, matching regional CORS).
- When `S3_ENDPOINT` / `S3_PUBLIC_ENDPOINT` is set (LocalStack), it keeps `addressing_style="path"` (`http://localhost:4566/<bucket>` for browser URLs, `http://host.docker.internal:4566` for Lambda-side `head_object`).

### Upload, Verification & Viewing Pipeline
1. **Issue Upload Policy (`POST /bundles/{id}/proof-upload-url`):**
   - Owning volunteer on a `claimed` bundle requests `{ contentType }` (`image/jpeg` | `image/png` | `image/webp`).
   - Backend generates random key `proofs/<bundleId>/<uuid4>.<ext>`, stores `pendingProofKey`, `pendingProofContentType`, `pendingProofIssuedAt`, and 5-minute `pendingProofExpiresAt` atomically (`#s = :claimed AND volunteerId = :vid`), and returns a 5-minute presigned POST (`["eq", "$key", key]`, `["eq", "$Content-Type", content_type]`, `["content-length-range", 1, 3145728]`).
2. **Direct Browser Upload & Proof Commit (`POST /bundles/{id}/proof`):**
   - Browser (`frontend/src/utils/proofCapture.js`) resizes image on `<canvas>` to `<= 1600px` and compresses JPEG `< 2 MB`, while concurrently polling `navigator.geolocation.getCurrentPosition` (`enableHighAccuracy: true`, `timeout: 8000ms`) into `provided` (`lat`, `lng`, `accuracyM`), `denied`, or `unavailable`.
   - Browser submits every `fields` entry from the presigned POST **before** appending `file` (`multipart/form-data`).
   - `record_proof` verifies `pendingProofKey == key`, `pendingProofExpiresAt > now`, and calls S3 `head_object` to verify object existence, `1 <= ContentLength <= 3 MB`, and exact `ContentType` match. It atomically sets `proofPhotoKey`, `proofAt = now_iso()` (server UTC clock), `proofLocationStatus`, and clears `pendingProof*` fields so keys cannot be reused.
3. **Private View Link (`GET /bundles/{id}/proof`):**
   - Allowed strictly for owning volunteer, owning shelter (`req.shelterUserId == caller`), or admin (`403` otherwise).
   - Calls `head_object` first (returns `404` `"Proof photo is no longer available."` if deleted/expired by S3 lifecycle) and returns a 5-minute presigned GET URL (`viewUrl`) + GPS/server-time metadata.

---

## 5. Complete API Reference

| Method & Path | Auth / Allowed Roles | Handler | Purpose |
|---|---|---|---|
| `GET /public/activity` | Public (`Authorizer: NONE`) | `public.get_activity` | Aggregate counts (`deliveryConfirmedAt` required for `deliveredUnits`) & collection points; zero PII |
| `POST /auth/signup` | Public (`IsLocalMode` only) | `local_auth.signup` | Local dev signup (`donor` \| `volunteer` \| `shelter`); excluded in Cognito mode |
| `POST /auth/login` | Public (`IsLocalMode` only) | `local_auth.login` | Local dev login returning HS256 token + sanitized profile; excluded in Cognito mode |
| `POST /auth/logout` | Any caller (`IsLocalMode` only) | `local_auth.logout` | Stateless local logout response; excluded in Cognito mode |
| `GET /auth/me` | Authenticated (incl. `pending`) | `auth_middleware.get_me` | Returns sanitized profile of signed-in user |
| `GET /bundles` | Approved (all roles) | `bundles.list_bundles` | Lists bundles sanitized per viewer role |
| `POST /bundles` | Approved (`donor`, `admin`) | `bundles.add_bundle` | Creates `available` bundle with server-set `donorId` |
| `PATCH /bundles/{id}` | Approved (`admin`) | `bundles.update_bundle` | Updates `quantity`, `itemType`, or `collectionPoint` while `available` |
| `GET /pickups` | Approved (`volunteer`, `admin`) | `bundles.list_pickups` | Lists caller's claimed/delivered pickups (or filtered for admin) |
| `GET /donations` | Approved (`donor`, `admin`) | `bundles.list_donations` | Lists bundles donated by caller |
| `GET /deliveries` | Approved (`shelter`, `admin`) | `bundles.list_deliveries` | Lists incoming claimed/delivered bundles assigned to caller's requests |
| `GET /requests` | Approved (all roles) | `requests_handler.list_requests` | Lists shelter requests |
| `POST /requests` | Approved (`shelter`, `admin`) | `requests_handler.add_request` | Creates `open` shelter request (`shelterName` & `shelterUserId` from identity for shelters) |
| `PATCH /requests/{id}` | Approved (owner `shelter`, `admin`) | `requests_handler.update_request` | Updates `quantityNeeded` atomically with `shelterUserId` condition (`0` closes) |
| `POST /bundles/{id}/claim` | Approved (`volunteer`, `admin`) | `claims.claim_bundle` | Atomic `TransactWriteItems` claim/split matched to an open shelter request |
| `POST /bundles/{id}/handover-code` | Approved (owner `shelter`, `admin`) | `claims.generate_handover_code` | Generates 6-digit OTP, stores HMAC + 10m expiry + 30s cooldown, returns OTP once |
| `POST /bundles/{id}/deliver` | Approved (owner `volunteer`, `admin`) | `claims.deliver_bundle` | Verifies 6-digit OTP (or admin override reason) + optional `REQUIRE_PROOF` and delivers atomically |
| `POST /bundles/{id}/confirm-receipt` | Approved (owner `shelter`, `admin`) | `claims.confirm_receipt` | Idempotent receipt confirmation for legacy deliveries |
| `POST /bundles/{id}/proof-upload-url` | Approved (owner `volunteer`) | `proofs.create_proof_upload_url` | Records `pendingProofKey` and issues 5m presigned S3 POST |
| `POST /bundles/{id}/proof` | Approved (owner `volunteer`) | `proofs.record_proof` | Validates S3 `head_object` + pending key/TTL and commits proof metadata + server `proofAt` |
| `GET /bundles/{id}/proof` | Approved (owner `volunteer`/`shelter`, `admin`) | `proofs.get_proof` | Verifies object exists and issues 5m presigned S3 GET + GPS coordinates |
| `GET /admin/users` | Approved (`admin`) | `admin.list_users` | Lists all sanitized user profiles |
| `PATCH /admin/users/{userId}` | Approved (`admin`) | `admin.update_user_status` | Updates target `status` (`approved` \| `rejected` only; blocks self-edit & role edits) |
| `POST /admin/bundles/{id}/assign` | Approved (`admin`) | `admin.assign_bundle` | Atomically assigns an available bundle to an open shelter request |

---

## 6. Frontend Architecture (`frontend/src/`)

- **Build-Time Auth Splitting (`authService.js` & `AuthContext.jsx`):** Uses `import.meta.env.VITE_AUTH_MODE === "cognito"` dynamic branch so Cognito production bundles include `cognitoAuth.js` (`amazon-cognito-identity-js` v10) and exclude `localAuth.js`.
- **Views (`frontend/src/components/`):**
  - `PublicImpactView.jsx`: Public metrics & collection-point inventory (`GET /public/activity`, unauthenticated).
  - `AuthView.jsx`: Login, Sign-up (`donor` | `volunteer` | `shelter` with organization name), Email Verification Code (`confirm` + `resend`), and `UserNotConfirmedException` handling.
  - `DonorView.jsx`: Create bundle form (`collectionPoint`, `itemType`, `quantity`) + personal donation timeline (`Posted` -> `Claimed` -> `Delivered & confirmed`).
  - `VolunteerBoardView.jsx`: Browse `available` bundles and match full or partial `claimQty` to open shelter needs.
  - `PickupsView.jsx`: `Active` / `Done` pickup tabs; Step 1 camera/file capture (`proofCapture.js` + presigned POST) and Step 2 6-digit numeric OTP input (`inputMode="numeric"`, `autoComplete="one-time-code"`). Proof failures or location denial warn cleanly without blocking OTP submission when `REQUIRE_PROOF=false`.
  - `ShelterView.jsx`: Post/update shelter needs + `Incoming deliveries` panel with adaptive silent polling (`2s` while a code countdown is open, `5s` while `claimed` deliveries await handover), large formatted OTP display with server-based `expiresAt` countdown, and `ProofViewer`.
  - `AdminView.jsx`: Pending shelter approval queue, bundle allocation, volunteer overview, audited delivery overrides, and `ProofViewer`.
  - `ProofViewer.jsx`: Shared on-demand viewer calling `GET /bundles/{id}/proof`, rendering the presigned image, GPS map link (`maps.google.com/?q=lat,lng`), accuracy badge, and server `proofAt` timestamp.

---

## 7. Local Emulation & Automated Verification (`scripts/`)

- **`docker-compose.yml`:** Starts `localstack/localstack:latest` with `SERVICES=dynamodb,s3` on port `4566` (`ap-south-1`).
- **`scripts/init_local_db.py`:** Idempotently creates `Bundles`, `Requests`, `Users` (with `EmailIndex` GSI), plus private S3 bucket `blanket-run-proofs-local` with Public Access Block and CORS for `http://localhost:5173`.
- **`scripts/seed.py`:** Supports `--reset` (local dev, creates 6 `.local` demo accounts + 7 bundles + 5 requests) and `--skip-users` (AWS DynamoDB seeding without local `passwordHash` accounts).
- **`scripts/create_demo_accounts.py`:** Creates confirmed Cognito non-admin demo accounts (`donor`, `volunteer`, `shelter`) reading passwords strictly from environment variables.
- **`scripts/test_api.py`:** Runs 14 end-to-end integration & concurrency suites against SAM Local + LocalStack:
  1–5. Public aggregate safety, `401` enforcement, admin `passwordHash` stripping, signup role blocks, and pending-shelter `/auth/me` + `403` guards.
  6–11. Admin guardrails (`400` self-reject / role change), donor/shelter RBAC, full & partial `claimQty` transactions, and bad `claimQty` / lowered-need conflicts.
  12–13. OTP cooldown (`429`), 5-try lockout (`429`), regeneration attempt reset, expiry cleanup (`409`), concurrent OTP double-submit race (`[200, 409]`), concurrent claim race (`[200, 409]`), and audited admin overrides.
  14. Phase B non-owner `403` upload URL checks, S3 `Content-Type` policy rejection, expired & reused `pendingProofKey` rejection, `locationStatus: "denied"` non-blocking delivery, `REQUIRE_PROOF=true/false` behavior, list-response sanitization assertions across all endpoints, `GET /proof` RBAC (`403` vs `200`), and `404` when S3 object is missing.
