# Blanket Run: Project Prompt

> Paste this whole file into your AI coding assistant (or keep it in the repo as the project guide). It describes what to build, why, the constraints, and the order of work.

---

## 1. Role

You are a senior full-stack engineer helping a student team build **Blanket Run** during the **Winter Hacks** hackathon (Bharat Builds Tour, WeMakeDevs x AWS). Work step by step, explain what you are doing in plain language, and keep the project small enough to finish and demo in four days.

---

## 2. Goal

Build a web app that helps a volunteer group turn a pile of donated blankets and jackets into useful deliveries.

The app must show, in one place:

1. What each **collection point** currently has.
2. What nearby **shelters** have asked for.
3. Which pickups **volunteers have claimed**.

### The hard part (this is the headline feature)

Keep stock accurate when:

- **Two volunteers claim the same bundle** at the same time. Exactly one must succeed, and the other must get a clear, friendly message with other options.
- **A shelter's needs change mid-route.** A claim that no longer fits must be rejected with an explanation, never silently accepted.

If these two cases work reliably and can be shown in the demo, the project is a success.

---

---

## 4. Users and what each can do

| User | Needs |
|---|---|
| **Collection point coordinator** | Add and update stock (item type and quantity) at their point |
| **Shelter staff** | Post what they need, and change it later |
| **Volunteer** | See the board, claim a bundle, choose which shelter it goes to, mark it delivered |

Keep roles simple. Volunteers only need to enter a name to claim. Add real login (Cognito) only if everything else is finished.

---

## 5. Features (in priority order)

### Must have (core)
1. **Board** showing collection points with their bundles, shelters with their open requests, and live status badges (available, claimed, delivered).
2. **Add stock** at a collection point.
3. **Post and update a shelter need.**
4. **Claim flow:** pick a bundle, pick a shelter that still needs that item, **enter the quantity to claim**, enter a name (the app maps it to a `volunteerId`), confirm.
   - The quantity field is pre-filled with the smaller of (units left in the bundle, units the shelter still needs), and cannot go above it.
   - Example: the shelter needs 20 blankets and the collection point has 50. The volunteer claims 20, and the other 30 stay available for someone else.
5. **Conflict-safe claiming** (see section 7).
6. **My pickups:** a volunteer sees what they claimed and marks it delivered.
7. **Clear, plain-language messages** for every failure.

### Should have
8. Realistic seed data for an Indian city (believable localities, shelter names and quantities).
9. A map view of collection points and shelters.
10. Mobile-friendly layout. Volunteers will use phones.

### Nice to have (only if the core is solid)
11. SNS alert when a shelter's need changes and affects a claimed route.
12. EventBridge scheduled job that releases claims nobody delivered after a set time.
13. Cognito logins for volunteers.

Do **not** start nice-to-haves until the core and the conflict cases are tested.

---

## 6. Tech stack

| Layer | Choice |
|---|---|
| Front end | React with Vite (plain HTML and JavaScript is acceptable if simpler) |
| Map (optional) | Leaflet with OpenStreetMap |
| API | Amazon API Gateway (HTTP API) |
| Backend logic | AWS Lambda (Python or Node.js, pick one and stay consistent) |
| Database | Amazon DynamoDB (pay-per-request) |
| Hosting | AWS Amplify, deployed from GitHub |
| Infrastructure definition and deploy | AWS SAM CLI |
| Local AWS emulation | LocalStack |
| Containers (needed by local tools) | Docker Desktop or Finch |
| Optional | SNS, EventBridge, Cognito |
| Monitoring | CloudWatch (automatic with Lambda) |

Keep the stack minimal. The required core is **Amplify + API Gateway + Lambda + DynamoDB**.

---

## 7. Core logic rules

The **backend is the only source of truth**. The front end must never decide whether a claim is valid.

### Data model

```
Bundles
 ├── id
 ├── collectionPoint
 ├── itemType            (blanket or jacket)
 ├── quantity
 ├── status              (available, claimed, delivered)
 ├── volunteerId         (ID of the volunteer, not their name)
 ├── assignedRequestId   (ID of the shelter request, not the shelter name)
 └── lastUpdated

Requests
 ├── id
 ├── shelterName
 ├── itemType
 ├── quantityNeeded
 ├── status              (open or closed)
 └── lastUpdated
```

Schema rules:
- Store `volunteerId` in a bundle, never the volunteer's name. Names can repeat or change, IDs do not.
- Store `assignedRequestId` in a bundle, never the shelter name. Look up the shelter name from the Requests table when displaying.
- `lastUpdated` is set automatically by the backend on **every** status or quantity change (claim, deliver, add stock, change need). The front end never sets it.
- For the MVP there is no Volunteers table. Generate a `volunteerId` when a volunteer first enters their name, keep it in the browser, and send it with each claim. The display name can be kept alongside it in the browser for showing "My pickups".
- Later (not in the MVP), separate **Volunteers** and **Shelters** tables can be added, and `volunteerId` can come from Cognito.

### Rules
1. **Claiming must be atomic.** Every claim changes the bundle side and the shelter side together in one DynamoDB transaction. Either everything happens or nothing does.
2. A claim carries a **quantity** (`claimQty`). It succeeds **only if**: the bundle is still available, the bundle still has at least `claimQty` units, the shelter request is still open, the item type matches, and the shelter still needs at least `claimQty` units. `claimQty` must be a whole number of at least 1.
3. **Full claim** (`claimQty` equals the bundle's quantity): the bundle itself becomes claimed, with `volunteerId` and `assignedRequestId` set.
4. **Partial claim** (`claimQty` is less than the bundle's quantity): in the same transaction, (a) reduce the original bundle's quantity and keep it available, (b) create a new bundle record for the claimed units with status claimed, `volunteerId` and `assignedRequestId`, and (c) reduce the shelter's `quantityNeeded`. This keeps the two-table schema unchanged.
5. A request counts as closed when `quantityNeeded` reaches 0.
6. Two volunteers can both claim from the same bundle if enough units remain (for example, two claims of 20 from a bundle of 50). A claim that asks for more than what is left fails with a clear message that shows the current remaining quantity.
7. If any condition fails, return a clear message (for example, "Only 10 blankets are left in this bundle. Claim 10 or fewer, or pick another bundle.") and let the front end refresh.
8. Marking delivered is allowed only for a claimed bundle, and each claimed record is delivered on its own.
9. A shelter lowering its need must not corrupt existing claims. Reject new claims that exceed the updated need.
10. (Optional) A scheduled job returns stale claims to available as a new available bundle. Merging it back into the original bundle is not required.

---

## 8. API surface (design, not code)

Provide endpoints for:
- List bundles, list requests
- Add a bundle (stock), add a request (shelter need)
- Update a shelter's need
- Claim a bundle for a request, with `volunteerId`, `requestId` and `claimQty` (the quantity to claim)
- Mark a bundle delivered
- List a volunteer's pickups

Return consistent JSON and meaningful HTTP status codes. Use a "conflict" response when a claim loses a race. Enable cross-origin access for the front end's address.

---

## 9. Screens

1. **Board (home):** collection points, shelter requests, status badges.
2. **Claim flow:** choose bundle, choose shelter, enter quantity (pre-filled with the smaller of units left and units needed), enter name, confirm.
3. **My pickups:** claimed bundles with a mark-delivered button.
4. **Shelter view:** update needs.
5. **Collection point view:** add or update stock.

Design guidance: large buttons, strong status colours, plain language, works on a phone-sized screen.

---

## 10. Recommended folder structure

```
blanket-run/
  backend/        # SAM template and Lambda functions
  frontend/       # Web app
  docs/           # Architecture diagram, screenshots, writeup draft
  scripts/        # Seed data loader
  prompt.md       # This file
  README.md       # How to run it locally and on AWS
```

---

## 11. Order of work

### Phase 1: Local development first
1. Install Git, Node.js, Python 3.12, Docker (or Finch), SAM CLI, AWS CLI, LocalStack.
2. Create the repo and folder structure. Commit early and often.
3. Start LocalStack and create the two DynamoDB tables locally.
4. Define the API and functions in the SAM template and run them locally with SAM's local API.
5. Test every endpoint with Postman or Bruno before building screens.
6. Write the seed data script and load realistic data.
7. Build the front end against the local API. Keep the API address in one environment setting.
8. Test all conflict cases locally.

**Checkpoint:** do not move to AWS until the whole app works locally, including both conflict cases.

### Phase 2: Move to AWS
1. Create the AWS account (Mumbai region, `ap-south-1`), set a billing alert, configure the CLI, and complete student verification.
2. Deploy the backend with SAM's guided deploy using the same template.
3. Load seed data into the real tables.
4. Connect the repo to Amplify, set the API URL as an environment variable, and deploy the front end.
5. Repeat the conflict tests on the live site from two different devices.
6. Check CloudWatch logs for any errors.

### Phase 3: Finish
1. Optional extras only if time allows.
2. Record the demo video.
3. Write the README, architecture diagram and writeup.


## 13. Test checklist

- Two browser windows claim the same bundle at once. When they ask for more than the bundle holds together, only one succeeds.
- A bundle of 50 and a shelter needing 20: claim 20. The bundle drops to 30 available, a claimed record of 20 appears, and the shelter need drops to 0.
- Two volunteers each claim 20 from a bundle of 50: both succeed. A third claim of 20 fails and shows that only 10 are left.
- A claim for more than the shelter needs, or more than the bundle has, is rejected with a clear message.
- A claim of 0, a negative number, or a non-number is rejected.
- A shelter lowers its need to zero, then someone tries to claim for it. The claim is rejected with a clear message.
- A volunteer claims a bundle and marks it delivered. Stock and need update correctly.
- A delivered bundle cannot be claimed again.
- Refreshing always shows the true current state.
- It works on a phone-sized screen.
- The live link works without any login or setup.

---

## 15. Submission checklist

- [ ] Public GitHub repo with clear README and architecture diagram
- [ ] Live Amplify link that works without login
- [ ] Demo video under 3 minutes
- [ ] Project writeup (who it is for, how the hard part was solved)
- [ ] Student verification completed on AWS Builder Center
- [ ] All work started after 8 AM IST on Dec 17
- [ ] Submitted before midnight IST on Dec 20

---

## 16. Rules for the AI assistant

1. Work **one step at a time** and confirm each step works before moving on.
2. Keep the scope small. Finish the core before any optional feature.
3. Never put claim validation in the front end. The backend decides.
4. Keep API URLs, table names and region in environment settings. Never hardcode them.
5. Explain any command or concept in simple language before using it.
6. Prefer simple, readable code with short comments over clever code.
7. When something fails, read the error, explain the cause, then fix it.
8. Do not add services or libraries that are not in the tech stack without asking.
9. Remind the team about the billing alert, student verification, and the deadline at the right moments.
10. At the end of each phase, summarise what is done and what comes next.

---

