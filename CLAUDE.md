# Xora back-end

Back-end for Xora, a Smart ER Bone Fracture Detection System (graduation project).
The React front-end lives in a separate repo and is built against `docs/api/openapi.yaml`.

## The contract comes first

- `docs/api/openapi.yaml` is the source of truth for every path, field name, enum, status code and response envelope. **Do not change it.**
- `docs/api/ai-service.yaml` is the contract of the AI service. Do not change it either.
- If the contract and another instruction disagree, follow the contract and tell the user.
- Enums and patterns are read from the contract at startup (`src/constants/enums.js`). Do not copy them by hand.

## Stack

- Node.js + Express, JavaScript, ES modules.
- MongoDB with Mongoose. It runs as a Windows service on `mongodb://localhost:27017/xora`.
- JWT auth.
- Port 5000, base path `/api`. CORS allows `http://localhost:5173`.

## Workflow

1. Reception registers the patient and opens a visit (`registered`, no priority).
2. The doctor does a first exam and, only if needed, orders an X-ray (`waiting_xray`).
3. The radiographer uploads every requested view (`ai_processing`).
4. The AI service returns a suspicion score. The back-end sets `priority` and `dueAt` (`waiting_doctor`).
5. The doctor reviews, writes diagnosis, report and prescription, and completes the visit (`completed`).

If no X-ray is needed, the doctor completes the visit with no priority.

## Rules

- There is no priority before the AI result. Only the AI result sets priority.
- Suspicion >= 70 is `critical` (0 min), >= 40 is `urgent` (15 min), anything else is `normal` (30 min).
- Fairness quota: after 3 critical cases in a row, the next slot goes to the longest-waiting case.
- These numbers live in `src/constants/rules.js`. Do not repeat them elsewhere.

## Team decisions

1. **Shared phone.** Several patients may share one phone number (for example a mother and her child), so registration must never refuse a phone that is already used. After the OTP, the patient app lets the user pick which patient to open.
   - **Picking is blocked by the contract.** No response lists the patients of a phone, and no request says which patient was picked. Do not add undocumented fields. Wait until the team changes `openapi.yaml`.
   - Until then, only one app account per phone can be active. Activating a shared phone returns 409 `CONFLICT`, so nobody opens the wrong medical file.
2. **Admin two-step login is postponed.** `security.adminTwoStep` stays in the Settings model, always `false`, and there is no two-step endpoint. `GET /settings` returns `false`, and `PATCH /settings` ignores any other value.

## AI service

Not built yet. Use `AI_SERVICE_URL=http://localhost:4020` and run a Prism mock of `docs/api/ai-service.yaml` on port 4020 (`npm run ai:mock`). The mock does not validate requests (see README), so follow the contract carefully.
The back-end waits up to 30 seconds, retries once on failure, then marks the analysis failed.

## Roles

The contract names are `receptionist`, `doctor`, `radiographer`, `admin` (staff, `users` collection) and `patient` (`patients` collection).
Each operation's `x-roles` in the contract decides who may call it. `src/middleware/openapi.js` enforces this for every route, so routes do not need their own role checks.

## Code conventions

- One folder per module in `src/modules/<name>/` with `*.routes.js`, `*.controller.js` and `*.service.js`. Mount it in `src/app.js`.
- Success: `{ success: true, data, meta? }`, sent with the helpers in `src/utils/respond.js`.
- Error: `{ success: false, error: { code, message, fields? } }`. Throw an `ApiError` (`src/utils/ApiError.js`). Only `src/middleware/errorHandler.js` writes error responses.
- Error codes: `VALIDATION_ERROR`, `UNAUTHORIZED`, `FORBIDDEN`, `NOT_FOUND`, `CONFLICT`, `AI_FAILED`, `SERVER_ERROR`. No others.
- Requests are validated against the contract before they reach a controller. Extra body fields are not removed, so pick the fields you need and never pass `req.body` straight to a model.
- Responses are validated too while `VALIDATE_RESPONSES=true`.
- Do not change `priority` with `updateOne` or similar: the priority rule on the Visit model only runs on `save()`.
- Dates are ISO 8601 in UTC. `dateOfBirth` is a `YYYY-MM-DD` string. Ids are ObjectId strings. Field names are camelCase.

## Working agreement

- Work is done in steps. Build only the modules the current step asks for.
- Run the server and test what you built before saying it is done.
- Commit messages have **no `Co-Authored-By` line**.

## Progress

- Step 1, foundation: structure, config, database, all models, staff and patient auth, role checks, envelopes, error handler, request validation, seed. Done.
- Step 2, reception: me, notifications, patients, visits (list, open, details, cancel), queue, reception dashboard, and the two imaging-request reads for radiology. Tests in `tests/` (`npm test`). Contract problems are in `docs/CONTRACT_GAPS.md`. Done.
- The doctor module must push an `assigned` timeline event when a doctor takes a case: the queue fairness rule counts those.
- Step 3, imaging: all 11 imaging endpoints, AI call in the background, local file storage (`src/services/storage.js`). Done.
- Not built: admin, assign and start-review, clinical, the other dashboards, patient app (except auth). Calls return 404 `NOT_FOUND`.
