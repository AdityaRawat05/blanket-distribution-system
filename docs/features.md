# Blanket Run — Complete Feature Guide

> Back to overview, setup, and live links: [**README.md**](../README.md)  
> Technical deep dive & API reference: [**docs/technical-architecture.md**](technical-architecture.md)

This guide covers every user-facing, operational, and security feature implemented in **Blanket Run**.

---

## 1. Public Impact Dashboard (`PublicActivityView`)
Available immediately without signing in (`GET /public/activity`):
- **Seasonal Relief Progress:** Tracks total donated/allocated units (`available + claimed + delivered`) against the `750`-unit winter season goal.
- **Confirmed Impact Counters:** Displays live `Available`, `Claimed`, `Delivered`, `Shelters Served`, and `Open Needs` metrics. Only bundles with both `status = delivered` and `deliveryConfirmedAt` count toward `Delivered` and `Shelters Served`.
- **Collection Point Availability:** Lists active drop-off hubs with live remaining Blanket and Jacket counts.
- **Zero-PII Privacy:** Returns strictly aggregate counts and collection-point totals—never donor/volunteer names, user IDs, handover codes, proof photos, or GPS coordinates.

---

## 2. Authentication, Verification & Shelter Approval (`AuthView`, `ProfileView`)
- **Role-Scoped Signup:** Users self-register as `donor`, `volunteer`, or `shelter` (with a required shelter organization name). Public `admin` signup is blocked (`403`).
- **Email Verification (Cognito Mode):**
  - Sends a 6-digit verification code via Amazon Cognito (`signUp` -> `confirmSignUp`), with a **Resend code** option.
  - Signing in before verifying automatically detects `UserNotConfirmedException` and switches to the confirmation screen.
- **Admin Gate for Shelters:**
  - Donors and volunteers are approved immediately on confirmation.
  - Shelters start with `status = pending`, can log in to view their awaiting-approval status screen via `GET /auth/me`, and are blocked (`403`) from posting requests or generating codes until an admin approves them.
- **Profile Inspector (`ProfileView`):** Displays verified role, account approval status, and organization details, plus quick logout.
- **Local Dev Parity:** Supports instant local login/signup via `AUTH_MODE=local` (`scrypt` + HS256), while Vite tree-shakes local auth completely out of production Cognito builds.

---

## 3. Donor Workflow (`DonorView`)
- **Post Donations (`Donate` tab):**
  - Choose from preset Bengaluru collection points (`Indiranagar Metro Gate 2`, `Koramangala 4th Block BDA Complex`, `Jayanagar 4th Block Shopping Complex`, `Malleswaram 8th Cross Hall`, `HSR Layout Sector 2 Park`) or enter a custom drop-off hub.
  - Select item type (`blanket` or `jacket`) and quantity (`1–500` via stepper or numeric input).
  - Ownership (`donorId`) is always derived from the verified JWT identity on the backend.
- **Donation History & 4-Step Timeline (`GET /donations`):**
  - Tracks each donated bundle across **Available (Posted)** -> **Claimed** -> **Delivered** -> **Received (`Delivered & confirmed`)** with timestamps and destination shelter info when assigned.
  - Donors never see volunteer handover secrets, proof photos, or shelter/drop-off GPS coordinates.

---

## 4. Relief Board & Atomic Full/Partial Claims (`BoardView`, `ClaimModal`)
- **Dual Supply & Demand Board:** Shows all collection-point supply bundles alongside open/closed shelter requests (`all` / `blanket` / `jacket` item filter and bundle status filters: `all` / `available` / `claimed` / `delivered`).
- **Smart Full & Partial Claiming (`POST /bundles/{id}/claim`):**
  - Approved volunteers select an `available` bundle, pick any matching open shelter request, and choose a `claimQty` up to `min(bundle.quantity, request.quantityNeeded)`.
  - **Partial Split:** If `claimQty < bundle.quantity`, DynamoDB `TransactWriteItems` atomically reduces the remaining `available` bundle and creates a new `claimed` run for the volunteer while decrementing the shelter's `quantityNeeded` (auto-closing at `0`).
  - **Concurrency Guard:** Simultaneous claim attempts or mid-route shelter need drops fail safely with `409 Conflict` and plain-language remaining counts.

---

## 5. Volunteer Pickups, Proof Capture & OTP Handover (`PickupsView`)
- **`Active` & `Done` Tabs (`GET /pickups`):** Summarizes active runs vs completed deliveries, with a 3-step visual progress bar (`Claimed` -> `At shelter` -> `Verified`) and expandable bundle details (`hasActiveCode`, `attemptsRemaining`).
- **Step 1 — Optional Photo & Location Proof (`ProofCapture` + `proofs.py`):**
  - Opens mobile rear camera via `<input type="file" accept="image/*" capture="environment" />` with hint *"Photograph the items, not people."*
  - Resizes/compresses images in the browser (`<= 1600px` longest edge, `< 2 MB` JPEG) and concurrently captures browser Geolocation (`enableHighAccuracy: true`, `8s` timeout).
  - Uploads directly to private S3 via a 5-minute presigned POST (`POST /bundles/{id}/proof-upload-url`), then commits metadata via `POST /bundles/{id}/proof` (backend verifies real object size/type via `head_object` and records **server UTC `proofAt`**).
  - **Resilient Field Behavior:** When `REQUIRE_PROOF=false` (default), failed photo uploads or denied/unavailable location (`proofLocationStatus: denied | unavailable`) never block delivery.
- **Step 2 — 6-Digit OTP Verification (`POST /bundles/{id}/deliver`):**
  - Mobile-friendly numeric input (`inputMode="numeric"`, `autoComplete="one-time-code"`).
  - Wrong codes atomically increment `handoverAttempts` and show attempts remaining (`400`), locking on the 5th failure (`429`) until the shelter issues a new code.
  - Matching OTP completes delivery and confirms shelter receipt (`deliveredAt` + `deliveryConfirmedAt`) in one atomic write, moving the card to **Done**.
- **On-Demand Proof Preview:** Volunteers can review their saved proof photo and location metadata on completed pickups via `ProofViewer`.

---

## 6. Shelter Operations & Handover Code Generation (`ShelterView`)
- **Incoming Deliveries (`GET /deliveries`):**
  - Lists all `claimed` and `delivered` bundles assigned to the shelter's requests.
  - **Show Handover Code (`POST /bundles/{id}/handover-code`):** Generates a cryptographically random 6-digit OTP (`secrets.randbelow`), stores an HMAC-SHA256 digest (`10-minute` TTL, `30-second` cooldown), and displays it prominently with a live countdown and **New code** button.
  - **Live Confirmation Without Refresh:** Silently polls `GET /deliveries` (`2s` while a handover code is active, `5s` while incoming `claimed` runs exist) so the shelter screen switches to `Delivered & confirmed` automatically once the volunteer enters the OTP.
  - **Idempotent Legacy Confirmation (`POST /bundles/{id}/confirm-receipt`):** Preserved for pre-OTP delivered bundles without double-confirming.
  - **Private Proof Viewer (`ProofViewer`):** Delivered cards display `Photo proof saved` / `Location` flags, `proofAt` timestamp, and a **View proof photo** toggle (`GET /bundles/{id}/proof`).
- **Shelter Needs Management (`POST /requests`, `PATCH /requests/{id}`):** Approved shelters can post new Blanket/Jacket needs, adjust `quantityNeeded`, or set `0` to close a request.

---

## 7. Coordinator / Admin Console (`AdminView`, `CollectionPointView`)
- **Live Program Overview:** 4 stat cards—expandable **Volunteers** breakdown (pickups & units per volunteer), **Delivered**, **Donated units**, and **Still required**.
- **Account Approvals Tab (`GET /admin/users`, `PATCH /admin/users/{userId}`):** Approve or reject pending shelter registrations (status updates only; role changes and self-status edits are rejected by the backend).
- **Bundle Allocation Tab (`POST /admin/bundles/{id}/assign`):** Match any `available` bundle directly to an open shelter request atomically.
- **Activity & Audit Tab:**
  - Lists all `claimed` and `delivered` runs with proof badges (`Photo proof saved` / `No photo`, `Location provided` / `denied` / `unavailable`) and on-demand `ProofViewer`.
  - **Audited Admin Override:** Allows an admin to mark a `claimed` delivery complete without OTP when a required `adminOverrideReason` is provided (audit fields recorded and visible to admins only).
- **Stock Management (`Stock` tab / `CollectionPointView`):** Create new collection-point bundles or adjust quantities on `available` inventory (`PATCH /bundles/{id}`).

---

## 8. Privacy, Security & Verification Summary
- **Private S3 & Presigned URLs Only:** Public bucket access is blocked, AES256 encryption is enabled, CORS is locked to the frontend origin, objects expire after 60 days, and `GET /bundles/{id}/proof` returns a clear `404` (*"Proof photo is no longer available."*) if removed.
- **Sanitized API Responses:** `handoverCodeHash`, `proofPhotoKey`, coordinates, `pending*` upload keys, and `passwordHash` are stripped from all list endpoints.
- **Automated Test Coverage ([scripts/test_api.py](../scripts/test_api.py)):** Verifies RBAC, field sanitization, concurrent claim & OTP races, 5-attempt lockout, cooldown/expiry, `REQUIRE_PROOF` toggle, expired/reused upload keys, S3 policy enforcement, and LocalStack parity across **14 test suites**.
