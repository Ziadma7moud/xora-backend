# Contract gaps

Things the back-end needs that `docs/api/openapi.yaml` does not have, or says in two ways.
The contract file was not changed. Each item needs a team decision.

## 1. Shared phone: the app cannot pick a patient

**Decision.** Several patients may share one phone number (for example a mother and her child).
After the OTP, the patient app lets the user pick which patient to open.

**Missing from the contract.**

- No response lists the patients of a phone. `POST /patient/auth/activate/verify` returns only `activationToken`.
- No request says which patient was picked. `POST /patient/auth/activate/complete` takes only `activationToken` and `password`.
- `POST /patient/auth/login`, `/patient/auth/forgot-password` and `/patient/auth/reset-password` identify the account by `phone` alone, so two active accounts on one phone cannot be told apart.

**What the back-end does today.** Reception can register and edit any number of patients with the same phone.
Only one app account per phone can be active:

- `POST /patient/auth/activate/start` answers 409 `CONFLICT` when several patients share the phone, so nobody opens the wrong medical file.
- `PATCH /patients/{id}` answers 409 `CONFLICT` when it would give two active accounts the same phone.

**Proposed change.**

- `activate/verify` also returns `patients`, a list of `{ id, fullName }` for that phone.
- `activate/complete` accepts `patientId`.
- `login` and the password reset get a way to choose the patient too (for example an optional `patientId`, with the same list returned when it is needed).

## 2. Radiographer view of `GET /patients/{id}`

The summary says "radiographers get the limited fields only", but the response schema is `Patient`,
which requires `nationalId`, `phone` and `emergencyContact`.

**What the back-end does.** It follows the summary: a radiographer gets exactly the `PatientLimited`
fields. The response check accepts that shape on this one endpoint (`src/middleware/openapi.js`).

**Proposed change.** Make the response `data` a `oneOf` of `Patient` and `PatientLimited`.

## 3. No "confirm visit" step

There is no endpoint to confirm a visit. `POST /visits` opens it and puts it straight into the
doctor queue with status `registered` and no priority. A confirm button in the front-end must call
`POST /visits`.

## 4. No endpoint for the image file (staff)

`XrayImage.fileUrl` is a string, but only the patient app has an endpoint that returns a file. A
browser `<img>` cannot send the login token.

**What the back-end does.** `fileUrl` is a full signed link,
`{PUBLIC_BASE_URL}/uploads/...?expires=&signature=`, that works for one hour without a token. It is
outside `/api`. The contract's example shows a relative path.

**Proposed change.** Describe this link in the contract, or add `GET /images/{id}/file`.

## 5. Radiology cannot see what it uploaded

`GET /visits/{id}/images` is for doctors only, and `ImagingRequest` has no file names and no upload
time. The front-end remembers file names in the browser, and reads the upload time from the visit
timeline (`xray_uploaded`).

**What the back-end does.** It follows the contract.

**Proposed change.** Add `uploadedAt` and `images` to `ImagingRequest`, or let radiographers call
`GET /visits/{id}/images`.

## 6. Replacing an image after the AI started

`DELETE /images/{id}` works only before the analysis. The contract does not say what a second upload
of a view does after that.

**What the back-end does.** Like the front-end mock: while the visit is `ai_processing` or
`waiting_doctor`, the upload replaces the image, clears the analysis and the priority, and runs the
AI again. After a doctor takes the case it answers 409 `CONFLICT`.

## 7. A failed analysis

- There is no "Escalate to admin" endpoint (the screen has the button). The back-end notifies the
  administrators on every failure while `settings.ai.escalateToAdmins` is on.
- There is no "Report mismatch" endpoint either (the front-end team marked it out of scope).
- The contract does not say what `Analysis.attempts` counts. The back-end counts runs: 1 for the
  upload, plus 1 for each manual retry. The automatic second call is not counted, because the screen
  offers "Retry" only while `attempts` is 1.
- `settings.ai.autoStart` is ignored: the AI always starts, since no endpoint starts it by hand.

## 8. Responses the imaging endpoints do not list

They also answer with the standard errors where needed, for example 404 from
`GET /imaging-requests/{id}/analysis` before every view is uploaded (the screen shows "Missing
information"), and 409 from upload (patient not verified), from retry (analysis not failed) and from
ordering an X-ray after the first exam.

## 9. The queue has no "overdue" flag

`QueueItem` has no field that says a case is past `dueAt`. Also, the `GET /queue` description only
mentions `registered` visits under "awaiting".

**What the back-end does.** Clients compare `dueAt` with `serverTime`. The back-end also sends one
`visit_overdue` notification per case, to reception and to the doctor (all doctors if nobody took it).
Like the front-end mock, the queue lists every open visit, including `waiting_xray` and `ai_processing`.

**Proposed change.** Add `overdue` to `QueueItem`, and list the queue's statuses in the description.

## 10. The AI result is approved through the diagnosis

There is no endpoint to approve or reject the AI result, and none to record the first exam.

**What the back-end does.** The verdict is `aiComparison` in `PUT /visits/{id}/diagnosis`. The first
exam is assign, start-review and the clinical writes. The timeline event `first_exam` is never added.

## 11. Clinical rules the contract does not state

- Writing or completing needs the case: assigned to the caller and `called` or `in_review`. Otherwise
  409 `CONFLICT`.
- A prescription needs at least one medication (400), like the front-end mock.
- `aiComparison` sent for a visit with no AI result is saved as `null`.
- No staff endpoint downloads a PDF. `pdfUrl` is a signed link like `fileUrl`.

## 12. Dashboard data with no source

- The contract does not say what `GET /dashboard/radiology` `alerts` holds. The back-end returns
  unread notifications about an imaging request: `system` ones (like the front-end mock) for an X-ray
  not uploaded within 30 minutes and for an upload the server could not save, and `analysis_failed`
  ones. A connection that drops during an upload never reaches the server, so it raises no alert.
- The contract does not say which staff `staffByRole` and `RoleInfo.staffCount` count. The back-end
  counts active accounts.

## 13. The admin and patient data

The admin may not see patient medical data, but `GET /visits/{id}` lists `admin` in `x-roles`.

**What the back-end does.** For an admin it leaves out `reasonForVisit`, sends `priority`,
`maxWaitMinutes`, `disposition` and `cancelReason` as `null`, and gives no patient phone.

`POST /imaging-requests/{id}/analysis/retry` also allows the admin, but no admin response holds an
imaging request id.

## 14. Roles and permissions

- Changing a role's permissions does not change which endpoints it may call: `x-roles` fixes that.
- The contract only says locked permissions are refused. The back-end also refuses (409) to give the
  admin role any permission that opens patient data.

## 15. Staff accounts

- No endpoint sends an invite again. `PATCH /users/{id}/status` with `active` does it for an account
  that never set a password, and answers with status `invited`.
- The Figma "Unlock" action has no endpoint and `UserStatus` has no "locked". Accounts are never
  locked, so no `account_locked` notification is sent.
- `PATCH /users/{id}/status` and `PATCH /users/{id}` also answer 404 and 409, which are not listed
  (own account, own role, the only active admin).

## 16. Departments

- No endpoint creates, edits or removes a department. They come from `npm run seed`.
- There is no shift schedule. `staffOnShift` counts staff who signed in during the last 12 hours.
- Visits do not belong to a department. A card shows the work of the role most of its staff have, and
  `load` is `high` when that work has something overdue.

## 17. Statistics and settings

- Weeks start on Monday (UTC). Visits with no priority and cancelled visits are not counted.
- `averageWaitMinutes` runs from the AI result to a doctor taking the case. A priority with no such
  case is left out.
- The "Export" buttons have no endpoint.
- `notifications.lockedAccountEmail`, `dailySummary` and `dailySummaryAt` are saved, but no such
  email is sent yet.
- The contract gives `ai.retries` no limit. The back-end accepts 0 to 5.
