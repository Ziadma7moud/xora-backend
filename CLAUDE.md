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
   If the AI fails, the visit goes to `waiting_doctor` all the same: see "When the AI fails".
5. The doctor reviews, writes diagnosis, report and prescription, and completes the visit (`completed`).

If no X-ray is needed, the doctor completes the visit with no priority.

## Rules

- There is no priority before the AI answers or fails. Nobody sets it by hand.
- Suspicion >= 70 is `critical` (5 min), >= 40 is `urgent` (15 min), anything else is `normal` (30 min).
- Fairness quota: after 3 critical cases in a row, the next slot goes to the longest-waiting case.
- These numbers live in `src/constants/rules.js`. Do not repeat them elsewhere.

## When the AI fails

An AI failure never blocks the doctor (`analysis.service.js`).

- The visit enters the doctor queue with priority `urgent` (`AI_UNAVAILABLE_PRIORITY`, 15 min) and `aiUnavailable: true`. The doctor, the uploader and, if the setting is on, the admins are notified.
- The doctor diagnoses and completes the case as usual. There is no AI result, so `aiComparison` is not asked for.
- The doctor (also the radiographer or the admin) may retry. The case stays open and keeps its place meanwhile. A result sets the real priority and clears `aiUnavailable`; another failure changes nothing.

## Doctor and radiology

Each of these notifies radiology and writes the activity log. All refuse (409) a case that another doctor has.

- **Notify radiology** (`/notify-radiology`): a reminder before the upload. `remindedAt` makes it safe to repeat.
- **Request new image** (`/new-image`): the request goes back to `pending` with `retakeViews`, the visit to `waiting_xray`, and the AI result and priority are cleared. Old images stay until the new upload replaces them. The AI runs when no `retakeViews` are left.
- **Request analysis**: `/analysis/retry`, called by the doctor.

## Medical history

Blood type, medications, pregnancy, surgeries, family history and smoking are edited by doctors only (`PATCH /patients/{id}/medical-history`) and sent to doctors only (`toPatient(patient, { clinical: true })`). The address is also open to reception.

## Queue

Matches the front-end mock (`xora-dashboard/src/mocks/server/queueRules.ts`).

- **Every open visit is in the queue**: `registered`, `waiting_xray`, `ai_processing`, `waiting_doctor`, `called`, `in_review`. Never `completed` or `cancelled`.
- **ready**: has a priority and is `waiting_doctor`, `called` or `in_review`. Order: critical, urgent, normal, then earliest `dueAt`.
- **awaiting**: every other open visit, by arrival time. Listed after the ready ones.
- Fairness picks the longest-waiting `waiting_doctor` visit. If that one is critical, nothing changes.
- Overdue: `QueueItem` has no field for it, so clients compare `dueAt` with `serverTime`. The back-end also sends one `visit_overdue` notification for a `waiting_doctor` or `called` visit past `dueAt`.

## Days

"Today" is the day in Cairo (`TIME_ZONE` in `src/constants/rules.js`). Use `dayOf`, `startOfDay` and `dayRange` from `src/utils/day.js`; never cut a day at UTC midnight. (The weekly statistics still use UTC weeks.)

## Imaging hold and escalation

- "Report mismatch" puts an imaging request on hold (`holdAt`, `holdReason`, `holdBy`) and sets it back to `pending`. Verifying the patient clears the hold. A held request raises no "not uploaded" alert.
- "Escalate" marks a failed analysis (`escalatedAt`, `escalationReason`). A retry clears it.
- Both are safe to repeat: the second call sends no second notification.

## Staff accounts

- `staffId` (`STF-0001`) is set by the User model on the first save. Staff made before it get one when the database connects.
- `passwordChangedAt` changes only when a password is set. To end a person's sessions without that, set `sessionsEndedAt` (deactivation does).
- Security numbers come from Settings (`loadSettings`), with defaults in `constants/rules.js`. Lockout is in `services/lockout.js`, the idle timeout in `services/sessions.js`, expiry in `services/passwordExpiry.js`. All of them apply to staff only.
- A locked account must answer exactly like a wrong password.
- A new password (staff and patient) needs 8 characters, uppercase, lowercase, number and symbol: the contract's `Password` schema. Login never checks the rule.
- `npm run seed` moves `passwordChangedAt` of every user to now.

## Team decisions

1. **Shared phone.** Several patients may share one phone number (for example a mother and her child), so registration must never refuse a phone that is already used. After the OTP, the patient app lets the user pick which patient to open.
   - The contract has `patients` and `patientId` for this (`docs/CONTRACT_CHANGES.md`).
   - One password per phone: activation, reset and change set it for every activated patient of that phone.
2. **Admin two-step login is postponed.** `security.adminTwoStep` stays in the Settings model, always `false`, and there is no two-step endpoint. `GET /settings` returns `false`, and `PATCH /settings` ignores any other value.

## PDFs (Arabic and English)

Patient names and free text may be Arabic, English or both. This covers the report, the prescription and the registration form (`patients.pdf.js`, which uses `render` from `clinical.pdf.js`).

- The PDFs use the Amiri font in `assets/fonts/` (SIL OFL licence). Do not go back to the built-in pdfkit fonts: they have Latin letters only.
- fontkit (inside pdfkit) joins the Arabic letters. `src/utils/bidiText.js` orders words on the line with `bidi-js`. No separate reshaping library is needed.
- Write text with `write()` in `clinical.pdf.js`, never `pdf.text()` directly. Wrap a value inside an English sentence in `isolate()`.
- After changing the PDFs run `npm run pdf:sample` and look at `docs/samples/prescription-sample.pdf`.

## AI service

Not built yet. Use `AI_SERVICE_URL=http://localhost:4020` and run a Prism mock of `docs/api/ai-service.yaml` on port 4020 (`npm run ai:mock`). The mock does not validate requests (see README), so follow the contract carefully.
The back-end waits up to 30 seconds, retries once on failure, then marks the analysis failed.

## Roles

The contract names are `receptionist`, `doctor`, `radiographer`, `admin` (staff, `users` collection) and `patient` (`patients` collection).
Each operation's `x-roles` in the contract decides who may call it. `src/middleware/openapi.js` enforces this for every route, so routes do not need their own role checks.

## Admin and patient data

- The admin manages staff, roles, departments and settings, and never sees patient medical data.
- `GET /visits/{id}` allows the admin (contract), so it strips the phone and everything medical for that role.
- The admin role cannot be given a patient, imaging, analysis or clinical permission (409). Locked permissions cannot be removed (409).
- Permissions are what the screens show. Access to endpoints comes only from `x-roles`.
- The technician's note on an image is staff-only: the patient app strips it.
- The activity log and notifications to admins name patients and visits by code only. Record important actions with `logActivity` (`src/services/activityLog.js`).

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
- `POST /visits/{id}/assign` pushes the `assigned` timeline event: the queue fairness rule counts those.
- Step 3, imaging: all 11 imaging endpoints, AI call in the background, local file storage (`src/services/storage.js`). Done.
- Step 4, doctor: the 7 clinical endpoints (completion builds PDFs with `pdfkit`), assign, start-review, the radiology, doctor and admin dashboards, overdue notifications. Done.
- Step 5, admin: Arabic PDFs, the 13 admin endpoints, the activity log, radiology alerts. Done.
- Step 6, patient app: the 21 `/patient/` endpoints besides auth, and picking a patient on a shared phone. Done.
- The patient app module takes the patient from the token, never from the request, and filters every query by it.
- Step 7, real screen data: registration form PDF, Cairo day, average analysis time, side and technician note, mismatch and escalate endpoints, staff ID, shift and password date. Done.
- Step 8, working without the AI: `aiUnavailable`, doctor retry, notify radiology, new image, medical history. Done.
- Step 9, admin gaps: lockout and unlock, session timeout, password expiry, department filter, overdue and analysis figures, statistics PDF, shift log line. Done.
- A change of visit status tells the patient: call `notifyPatient` (`src/services/patientNotifications.js`) after the save.
