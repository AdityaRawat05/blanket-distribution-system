# Blanket Run — Tech Stack & Why We Chose Each Tool

> Back to overview, setup, and live links: [**README.md**](../README.md)  
> [Features Guide](features.md) | [AWS & Local Parity](aws.md) | [Technical Architecture](technical-architecture.md)

Every technology in **Blanket Run** was chosen to keep the system **serverless, zero-idle-cost, dependency-light, and concurrency-safe**, while maintaining near-identical behavior between local Docker development and AWS production (`ap-south-1`).

---

## 1. Summary Stack Table

| Layer | Technology | Version / Mode | Why We Use It |
|---|---|---|---|
| **Frontend UI** | **React** + **Vite** | `react ^19.3.1`, `vite ^8.4.3` | Fast SPA development, modular role views, and build-time dead-code elimination (`VITE_AUTH_MODE`) |
| **Cognito Client SDK** | **`amazon-cognito-identity-js`** | `^10.0.4` (ESM v10) | Native `USER_SRP_AUTH` + automatic ID token refresh without needing the heavier full Amplify JS bundle or Node polyfills |
| **Media & GPS Capture** | **Browser Canvas + Geolocation + `fetch`** | Native Web APIs | Resizes/compresses proof photos (`<= 1600px`, `< 2 MB` JPEG) and reads high-accuracy GPS with zero extra npm dependencies |
| **Frontend Hosting** | **AWS Amplify Hosting** | `amplify.yml` (Node 20) | Automatic CI/CD on `main` pushes plus HTTPS origin required for mobile camera and `navigator.geolocation` |
| **API Layer** | **Amazon API Gateway (HTTP API v2)** | `AWS::Serverless::HttpApi` | Lower latency and lower cost than REST API v1, with built-in JWT authorizer (`CognitoAuthorizer`) and CORS |
| **Backend Runtime** | **AWS Lambda (Python 3.11)** | Zero external pip deps (`boto3` built-in) | Sub-second warm execution, tiny deployment package (`~26 KB`), uses Python stdlib (`secrets`, `hmac`, `hashlib.scrypt`, `decimal`) |
| **Database** | **Amazon DynamoDB** | `PAY_PER_REQUEST`, 3 tables + 1 GSI | Serverless pay-per-request scaling plus `TransactWriteItems` and `ConditionExpression` for race-free claims & OTPs |
| **Authentication** | **Amazon Cognito User Pools** | `AuthMode=cognito` (prod) / `local` (dev) | Managed email OTP verification, SRP password auth, `admin` group RBAC, and `PostConfirmation` profile provisioning |
| **Private Media Storage** | **Amazon S3 (`ProofBucket`)** | Private, SSE-AES256, 60d `proofs/` lifecycle | Offloads binary image traffic from Lambda via 5-minute presigned POST/GET URLs on the regional `s3.ap-south-1` endpoint |
| **IaC & Deployment** | **AWS SAM (`template.yaml`) + CloudFormation** | `sam validate`, `sam build`, change sets | Defines tables, Cognito, API Gateway, Lambdas, S3, and scoped IAM roles in one file with safe `NoReplace` updates |
| **Local Cloud Emulation** | **Docker Compose + LocalStack + SAM Local** | `SERVICES=dynamodb,s3` on `:4566` | Lets developers build and run end-to-end API, S3 upload, and concurrency tests offline at zero AWS cost |
| **Automated Testing** | **Python (`requests` + `boto3` + `ThreadPoolExecutor`)** | 14 end-to-end suites (`scripts/test_api.py`) | Tests live HTTP contracts, RBAC, S3 presigned POST policies, OTP lockouts, and real multi-threaded race conditions |

---

## 2. Frontend Choices (`frontend/`)

- **React 19 + Vite 8 (`frontend/package.json`):**
  - **Why:** Fast HMR during development and tiny client bundles (~314 KB main chunk + lazy auth provider chunk). Only 3 runtime dependencies (`react`, `react-dom`, `amazon-cognito-identity-js`).
  - **Tree-Shaking Auth Isolation:** `frontend/src/auth/authService.js` switches on `import.meta.env.VITE_AUTH_MODE === "cognito"` so Vite/Rollup excludes `localAuth.js` completely from production Amplify builds.
- **Native HTML5 `<canvas>` + `navigator.geolocation` (`frontend/src/utils/proofCapture.js`):**
  - **Why:** Compressing photos client-side (`<= 1600px`, `< 2 MB` JPEG) saves bandwidth for volunteers on mobile data and enforces strict upload bounds before hitting S3, without adding heavy image-processing packages.
- **Roboto + Material Symbols Outlined + Custom CSS (`index.html`, `App.css`, `index.css`):**
  - **Why:** Implements a warm, mobile-first relief palette (`>= 44px` tap targets, clear status badges, accessible contrast) with zero heavyweight UI component library overhead.

---

## 3. Backend & Security Choices (`backend/`)

- **Python 3.11 + Standard Library (`backend/src/`):**
  - **Why:** AWS Lambda's Python 3.11 runtime pre-bundles `boto3` and `botocore`. Using Python's built-in `secrets.randbelow` (6-digit OTPs), `hmac.compare_digest` (constant-time OTP & local JWT checks), `hashlib.scrypt` (local dev password hashing), and `decimal.Decimal` (DynamoDB coordinate precision) means **zero third-party pip dependencies** (`backend/src/requirements.txt` needs nothing added).
- **AWS SAM (`backend/template.yaml`):**
  - **Why:** Allows one template to target both **local SAM Docker execution (`AuthMode=local`)** and **AWS production (`AuthMode=cognito`)**. CloudFormation `Conditions` (`IsLocalMode` / `IsCognitoMode`) guarantee local dev auth endpoints and `LOCAL_JWT_SECRET` do not even exist in production stacks.

---

## 4. Data & Storage Choices

- **Amazon DynamoDB (`BundlesTable`, `RequestsTable`, `UsersTable`):**
  - **Why:** Relief coordination spikes during winter drives and drops to near-zero off-season—`PAY_PER_REQUEST` fits unpredictable workloads with zero idle cluster cost.
  - **Why `TransactWriteItems` + `ConditionExpression`:** Prevents two volunteers from claiming the same blanket bundle or submitting the same OTP simultaneously, replacing fragile read-then-write logic with atomic database enforcement.
- **Amazon S3 (`ProofBucket`) with Regional Virtual-Hosted Addressing (`common.py`):**
  - **Why:** Storing photos directly in S3 via 5-minute presigned POST/GET URLs keeps binary uploads off API Gateway/Lambda, enforces exact `Content-Type` and `1..3 MB` size bounds at S3, blocks public access, encrypts at rest (`AES256`), and auto-expires proof images after 60 days.
  - **Why Regional Endpoint (`https://s3.ap-south-1.amazonaws.com`):** Eliminates global S3 `307` redirects on newly provisioned `ap-south-1` buckets so browser CORS preflight and uploads succeed reliably.

---

## 5. DevOps, Local Emulation & Testing Choices

- **Docker Compose + LocalStack (`dynamodb,s3`):**
  - **Why:** Simulates DynamoDB tables (`EmailIndex` GSI, transactions, conditions) and S3 presigned POST CORS uploads locally on `localhost:4566` without provisioning cloud dev resources per developer.
- **Concurrent Integration Suite (`scripts/test_api.py`):**
  - **Why:** Exercises real Lambda containers (`sam local start-api`) against LocalStack using `ThreadPoolExecutor` to prove claim transactions, OTP double-submit races, 5-attempt lockouts, field sanitization, and S3 upload policies under concurrent load.
