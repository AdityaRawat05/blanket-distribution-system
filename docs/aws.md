# Blanket Run — AWS Services & Local-to-Cloud Parity Guide

> Back to overview, setup, and live links: [**README.md**](../README.md)  
> Feature walkthrough: [**docs/features.md**](features.md) | Deep technical dive: [**docs/technical-architecture.md**](technical-architecture.md)

Blanket Run is built with **AWS Serverless Application Model (AWS SAM)** so the **exact same backend code and infrastructure template** (`backend/template.yaml`) run both **locally on Docker/LocalStack** and **in AWS production (`ap-south-1`)**—switching cleanly via build/deploy parameters (`AuthMode`, `DynamoDbEndpoint`, `S3Endpoint`, `S3PublicEndpoint`, `CorsAllowOrigin`, `RequireProof`).

---

## 1. Local vs AWS Production Comparison

```mermaid
flowchart LR
    subgraph Local["Local Development (Offline / Zero AWS Cost)"]
        L_FE["Vite Dev Server (http://localhost:5173, VITE_AUTH_MODE=local)"]
        L_AUTH["localAuth.js + local_auth.py (Scrypt + HS256 JWT)"]
        L_API["SAM Local API (:3000) in Docker Python 3.11"]
        L_DB["LocalStack DynamoDB (:4566 -> host.docker.internal:4566)"]
        L_S3["LocalStack S3 (:4566, bucket blanket-run-proofs-local, path-style)"]
        L_FE -->|"HTTP + Bearer"| L_API
        L_FE -->|"localAuth"| L_AUTH
        L_API --> L_DB
        L_API --> L_S3
        L_FE -->|"Presigned POST/GET via localhost:4566"| L_S3
    end

    subgraph AWS["AWS Production (ap-south-1, stack blanket-run-prod)"]
        A_FE["AWS Amplify Hosting (https://blanket-distribution-system.amplify.app, VITE_AUTH_MODE=cognito)"]
        A_COG["Amazon Cognito User Pool + admin Group + PostConfirmation Lambda"]
        A_GW["Amazon API Gateway HTTP API + CognitoAuthorizer (JWT)"]
        A_LAM["AWS Lambda Functions (Python 3.11, 256 MB)"]
        A_DB["Amazon DynamoDB (BundlesTable, RequestsTable, UsersTable + EmailIndex)"]
        A_S3["Amazon S3 ProofBucket (AES256, regional s3.ap-south-1, 60d lifecycle)"]
        A_CW["Amazon CloudWatch Logs (/aws/lambda/blanket-run-prod-*)"]
        A_FE -->|"USER_SRP_AUTH -> ID Token"| A_COG
        A_FE -->|"HTTPS + Bearer ID Token"| A_GW
        A_GW --> A_LAM
        A_LAM --> A_DB
        A_LAM --> A_S3
        A_LAM --> A_CW
        A_FE -->|"Presigned POST/GET via regional S3 endpoint"| A_S3
    end
```

| Layer | What We Use Locally | What We Use in AWS (`ap-south-1`) |
|---|---|---|
| **Frontend Hosting & Build** | Vite dev server (`npm run dev` on `http://localhost:5173`) | **AWS Amplify** (`amplify.yml`, Node 20 build -> `frontend/dist`, live HTTPS at `https://blanket-distribution-system.amplify.app`) |
| **Auth Provider** | `local_auth.py` + `localAuth.js` (`AUTH_MODE=local`, scrypt + HS256 JWT) | **Amazon Cognito User Pool** (`USER_SRP_AUTH`, email verification OTP, `admin` group, `cognitoAuth.js` sending ID token; `local_auth` omitted) |
| **API Routing & Auth Gate** | `sam local start-api` (`http://127.0.0.1:3000`, skips API GW JWT authorizer locally) | **Amazon API Gateway (HTTP API)** (`BlanketRunApi`) with **`CognitoAuthorizer`** validating JWT `issuer` and `audience` (`NONE` on `GET /public/activity`) |
| **Compute** | AWS SAM CLI running Lambda Docker containers (`public.ecr.aws/lambda/python:3.11-rapid-x86_64`) | **AWS Lambda** (22 production Python 3.11 functions + `CognitoPostConfirmationFunction`, `256 MB`, `10s` timeout) |
| **NoSQL Database** | **LocalStack DynamoDB** (`:4566`, tables `Bundles`, `Requests`, `Users` created by `scripts/init_local_db.py`) | **Amazon DynamoDB** (`PAY_PER_REQUEST` tables `BundlesTable`, `RequestsTable`, `UsersTable` + `EmailIndex` GSI) |
| **Private File Storage** | **LocalStack S3** (`:4566`, bucket `blanket-run-proofs-local`, CORS for `http://localhost:5173`) | **Amazon S3** (`ProofBucket` generated via `!Ref ProofBucket`, public access blocked, SSE-AES256, CORS for Amplify origin, 60-day expiry on `proofs/`) |
| **IAM & Security** | Local test credentials inside LocalStack | **AWS IAM** least-privilege per-Lambda execution roles + CloudFormation `NoEcho` `HandoverSecret` |
| **Monitoring & Logs** | Terminal stdout (`sam local start-api`) | **Amazon CloudWatch Logs** automatic Lambda execution logs & metrics |
| **Infrastructure as Code** | `backend/template.yaml` + `backend/env.local.json` (gitignored) | **AWS SAM / AWS CloudFormation** stack `blanket-run-prod` (`CAPABILITY_IAM`, `CAPABILITY_AUTO_EXPAND`) |

---

## 2. AWS Services Used & Exact Role in Blanket Run

### 1. AWS Amplify Hosting
- **How we use it:** Builds the React + Vite frontend from `main` using [amplify.yml](../amplify.yml) (`nvm use 20`, `cd frontend`, `npm ci`, `npm run build`, artifact `frontend/dist`) and serves the SPA over HTTPS.
- **Why HTTPS matters here:** Browser `navigator.geolocation` (high-accuracy GPS proof capture) and mobile camera access require a secure HTTPS origin in production (`localhost` works locally).
- **Environment variables injected at build time:** `VITE_AUTH_MODE=cognito`, `VITE_API_URL`, `VITE_COGNITO_USER_POOL_ID`, `VITE_COGNITO_CLIENT_ID`. Because `VITE_AUTH_MODE=cognito` is evaluated by Vite/Rollup, `localAuth.js` is completely tree-shaken out of the production Amplify bundle.

### 2. Amazon Cognito (User Pool, App Client, Group & Trigger)
- **Resources in `template.yaml` (`Condition: IsCognitoMode`):**
  - `BlanketRunUserPool`: Email login (`UsernameAttributes: [email]`), auto-verified email codes, password policy (min 8 chars, upper, lower, number), custom attributes `custom:requestedRole` (immutable) and `custom:organizationName` (immutable).
  - `BlanketRunUserPoolClient`: Public SPA client (`GenerateSecret: false`) with `ALLOW_USER_SRP_AUTH`, `ALLOW_REFRESH_TOKEN_AUTH`, and `ALLOW_USER_PASSWORD_AUTH`.
  - `BlanketRunAdminGroup`: User Pool group `admin` checked via `cognito:groups` claims.
  - `CognitoPostConfirmationFunction` + `CognitoPostConfirmationPermission`: Automatically creates the DynamoDB `UsersTable` row when a user verifies their signup OTP (`donor`/`volunteer` -> `approved`; `shelter` -> `pending`), ignoring any body spoofing and never allowing `admin` self-signup.
- **In local dev:** Disabled completely via `Condition: IsCognitoMode`; replaced by `AUTH_MODE=local` (`local_auth.py` + `scripts/seed.py --reset`).

### 3. Amazon API Gateway (HTTP API v2)
- **Resource (`BlanketRunApi`):** Routes all HTTP traffic to individual Lambda functions with CORS (`CorsAllowOrigin`, allowing `GET, POST, PATCH, PUT, OPTIONS` and `Content-Type, Authorization` headers).
- **Default JWT Authorizer (`CognitoAuthorizer`):** Validates Cognito **ID tokens** (`Authorization: Bearer <token>`) against the pool issuer and `BlanketRunUserPoolClient` audience before Lambda even runs, returning `401 Unauthorized` for missing/invalid tokens.
- **Public Exception:** `GET /public/activity` explicitly sets `Auth.Authorizer: NONE` so anyone can view aggregate impact stats without logging in.

### 4. AWS Lambda (Python 3.11)
- **Backend compute handlers (`backend/src/`):**
  - **Public:** `public.get_activity`
  - **Profile & Auth Trigger:** `auth.auth_middleware.get_me`, `auth.cognito_auth.post_confirmation_trigger` (or `local_auth.*` locally)
  - **Bundles & Role Views:** `bundles.list_bundles`, `bundles.add_bundle`, `bundles.update_bundle`, `bundles.list_pickups`, `bundles.list_donations`, `bundles.list_deliveries`
  - **Shelter Requests:** `requests_handler.list_requests`, `requests_handler.add_request`, `requests_handler.update_request`
  - **Claims & OTP Handover:** `claims.claim_bundle`, `claims.deliver_bundle`, `claims.generate_handover_code`, `claims.confirm_receipt`
  - **Proof Media:** `proofs.create_proof_upload_url`, `proofs.record_proof`, `proofs.get_proof`
  - **Admin:** `admin.list_users`, `admin.update_user_status`, `admin.assign_bundle`
- **In local dev:** Executed inside Docker containers by `sam local start-api --warm-containers LAZY` using `env.local.json`.

### 5. Amazon DynamoDB (`PAY_PER_REQUEST`)
- **`BundlesTable` (PK `id`):** Tracks collection points, item counts, lifecycle state (`available` -> `claimed` -> `delivered`), OTP HMAC digests/attempts/TTL, and S3 proof keys/timestamps/location flags.
- **`RequestsTable` (PK `id`):** Tracks shelter needs (`open` / `closed`), remaining quantities, and verified `shelterUserId` ownership.
- **`UsersTable` (PK `userId`, GSI `EmailIndex` on `email`):** Stores profile roles, approval status (`pending` | `approved` | `rejected`), and shelter organization names.
- **Transactions & Concurrency:** Full/partial claims and legacy receipt confirmations use `TransactWriteItems`; OTP verification, attempt counters, code regeneration cooldowns, and proof commits use conditional writes (`ConditionExpression`).
- **In local dev:** Emulated in Docker by LocalStack (`http://host.docker.internal:4566` for Lambda containers, `http://localhost:4566` for local setup scripts).

### 6. Amazon S3 (`ProofBucket`)
- **Production configuration:** Private CloudFormation-named bucket (`!Ref ProofBucket`) in `ap-south-1`, all 4 `PublicAccessBlockConfiguration` flags set to `true`, `AES256` default encryption, 60-day `proofs/` object expiration lifecycle rule, and CORS locked to `CorsAllowOrigin` (`GET`, `POST`, `HEAD`).
- **Regional endpoint fix (`common.py`):** In AWS production, `get_s3_client()` explicitly configures `https://s3.<region>.amazonaws.com` with `addressing_style: "virtual"` so presigned POST uploads hit `https://<bucket>.s3.ap-south-1.amazonaws.com/` directly instead of triggering global-endpoint `307` redirects without CORS headers.
- **In local dev:** Emulated by LocalStack S3 (`blanket-run-proofs-local`), initialized by [scripts/init_local_db.py](../scripts/init_local_db.py) with CORS for `http://localhost:5173`, using separate `S3_ENDPOINT` (`http://host.docker.internal:4566` for Lambda `head_object`) and `S3_PUBLIC_ENDPOINT` (`http://localhost:4566` so browser uploads/views resolve cleanly on the host).

### 7. AWS IAM, AWS SAM / CloudFormation & Amazon CloudWatch
- **IAM:** Each Lambda receives scoped `DynamoDBReadPolicy` / `DynamoDBCrudPolicy` per table and S3 statements limited to `s3:PutObject` / `s3:GetObject` on `${ProofBucket.Arn}/proofs/*` and `s3:ListBucket` on `!GetAtt ProofBucket.Arn`.
- **SAM & CloudFormation:** Manages zero-downtime stack updates (`blanket-run-prod` in `ap-south-1`) with explicit change-set previews (`create-change-set` / `sam deploy`), keeping stateful tables (`BundlesTable`, `RequestsTable`, `UsersTable`), `BlanketRunUserPool`, and `ProofBucket` intact across backend releases.
- **CloudWatch Logs:** Captures Lambda invocations and errors (`/aws/lambda/blanket-run-prod-*`) without storing plain OTPs or secrets.

---

## 3. Summary Workflow: What Happens in Local vs AWS

1. **Developing & Testing Features Locally:**
   - Start **Docker + LocalStack (`dynamodb,s3`)**, run `scripts/init_local_db.py` and `scripts/seed.py --reset`, run `sam build` + `sam local start-api`, and run `npm run dev` (`VITE_AUTH_MODE=local`) + `scripts/test_api.py` (14 suites). Zero AWS charges or remote mutations.
2. **Deploying to AWS Production (`ap-south-1`):**
   - Validate (`sam validate`), build (`sam build`), package & update `blanket-run-prod` with `AuthMode=cognito`, `CorsAllowOrigin=https://blanket-distribution-system.amplify.app`, empty `DynamoDbEndpoint` / `S3Endpoint` / `S3PublicEndpoint`, and `HandoverSecret` (`NoEcho`).
   - Seed initial public/demo relief items with `python scripts/seed.py --skip-users` (and optionally `scripts/create_demo_accounts.py` for non-admin Cognito demo accounts).
   - Push backend-compatible changes to `main` so **AWS Amplify** builds and serves the `VITE_AUTH_MODE=cognito` frontend.
