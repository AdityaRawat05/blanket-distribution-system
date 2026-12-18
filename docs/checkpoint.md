# Blanket Run — Project Checkpoint

**Last updated:** Dec 18, 2026 (11:10 AM IST)  
**Git branch:** `main` (`dcc02ac`, synced with `origin/main`)  
**Remote repo:** https://github.com/AdityaRawat05/blanket-distribution-system.git

---

## 1. Completed

### Phase 0 — Environment & Tools
- [x] **Task 0.1:** Installed & verified local tools (`git 2.49.0`, `node v22.17.1`, `npm 10.9.2`, `Python 3.11.4`, `aws-cli 2.44.2`, `SAM CLI 1.175.0`, `localstack 2026.8.2`, `boto3 1.45.2`, Docker Engine).

### Phase 1 — Backend, Database & Seed Data
- [x] **Task 1.1 (`aedfb87`):** Initialized Git repo and folder structure (`backend/`, `frontend/`, `docs/`, `scripts/`), `.gitignore`, and `README.md`.
- [x] **Task 1.2 (`57e7d86`):** Configured LocalStack DynamoDB via `docker-compose.yml` and created `Bundles` + `Requests` tables using `scripts/init_local_db.py` (`ap-south-1`).
- [x] **Task 1.3 – 1.5 (`0e55be0`):** Built AWS SAM backend (`backend/template.yaml`) and all Python 3.11 Lambda handlers:
  - `backend/src/common.py` — DynamoDB client/table helpers, JSON/CORS responses, server-side `lastUpdated`, strict whole-number & `itemType` validation.
  - `backend/src/bundles.py` — `GET /bundles`, `POST /bundles`, `PATCH /bundles/{id}`, `GET /pickups`.
  - `backend/src/requests_handler.py` — `GET /requests`, `POST /requests`, `PATCH /requests/{id}`.
  - `backend/src/claims.py` — Atomic `POST /bundles/{id}/claim` (full & partial claims via DynamoDB `TransactWriteItems` + friendly `409 Conflict` messages) and `POST /bundles/{id}/deliver`.
- [x] **Task 1.6 (`0e55be0`):** Tested all 9 backend & concurrency race cases locally with `scripts/test_api.py` against `sam local start-api` — all 9 passed.
- [x] **Task 1.7 (`33b647f`):** Created `scripts/seed.py` with realistic Indian city (Bengaluru) collection points and shelters, and seeded local DynamoDB.

### Phase 1 — Frontend
- [x] **Task 1.8:** Built the full React + Vite frontend (`npm run build` passed in 463ms):
  - Configured `frontend/vite.config.js`, `frontend/index.html`, `frontend/.env.local`, and `frontend/.env.example`.
  - Built `frontend/src/api.js` (centralized `VITE_API_URL` client) and `frontend/src/volunteer.js` (`localStorage` `volunteerId` + display name).
  - Built `frontend/src/App.jsx`, `frontend/src/main.jsx`, `frontend/src/index.css`, and all 5 screen components in `frontend/src/components/`:
    - `BoardView.jsx`
    - `ClaimModal.jsx`
    - `PickupsView.jsx`
    - `ShelterView.jsx`
    - `CollectionPointView.jsx`

---

## 2. Remaining

### Phase 1 — Polish & Verify Locally (Before AWS)
- [ ] **Task 1.9:** Check mobile responsiveness (`375px` phone viewport) and *(optional)* add the Leaflet + OpenStreetMap map view.
- [ ] **Task 1.10 (Phase 1 Checkpoint Gate):** Start LocalStack + `sam local start-api` + Vite dev server and test all 11 browser & two-window conflict scenarios from Section 13 of `prompt.md`.
  - *(Note: Background `sam local start-api` stopped during server restart and will need restarting when testing locally; also check `D  prompt.md` staged in `git status` if you want to keep `prompt.md` tracked on GitHub.)*

### Phase 2 — Move to AWS (`ap-south-1`)
- [ ] **Task 2.1:** Set up AWS account in Mumbai (`ap-south-1`), set billing budget alert, complete AWS Builder Center student verification, and run `aws configure`.
- [ ] **Task 2.2:** Deploy backend via `sam build` + `sam deploy --guided`.
- [ ] **Task 2.3:** Run `scripts/seed.py` against live AWS DynamoDB tables.
- [ ] **Task 2.4:** Connect GitHub repo to AWS Amplify, set `VITE_API_URL`, and deploy frontend (confirm live link works without login).
- [ ] **Task 2.5:** Re-run conflict tests across two physical devices (laptop + phone) and check CloudWatch Logs for zero unhandled errors.

### Phase 3 — Finish & Submit (Deadline: Midnight IST, Dec 20)
- [ ] **Task 3.1:** *(Optional, only if core is solid)* SNS alert on shelter change / EventBridge stale-claim releaser / Cognito login.
- [ ] **Task 3.2:** Create architecture diagram in `docs/`, finalize `README.md` + writeup, and record `< 3 min` demo video.
- [ ] **Task 3.3:** Complete final submission checklist (`prompt.md` Section 15).
