# Contract changes

## Password rule and critical waiting time

For the web developer and the **Flutter developer**. No path or field changed, but two rules did.

- **Passwords.** The `Password` schema now asks for at least 8 characters with an uppercase letter, a
  lowercase letter, a number and a symbol. It covers staff **and patients**: invite, patient
  activation, both password resets and both password changes. A weak one answers 400 with
  `fields.password` or `fields.newPassword` set to `"is too weak"`. Login does not check the rule,
  so passwords made before still work. **The patient app should show this rule on activation,
  reset and change.**
- **Critical wait.** A critical visit now has `maxWaitMinutes: 5` (was 0), and `dueAt` is 5 minutes
  after the AI result. It counts as overdue only then, in the queue, the dashboards, the reports and
  the patient app. Critical visits already saved are moved to the new time when the back-end starts.

## Admin gaps: invites, lockout, security settings and reports

For the web developer and the Flutter developer. Everything in `openapi.yaml` is **additive**: no
path or field was changed or removed. Some **behaviour** changed, for staff accounts only. Patient
sign-in is not affected, so the Flutter app needs no change.

### Behaviour changes (staff)

- **Lockout.** After `security.lockoutThreshold` wrong passwords (default 5) the account is locked
  for `security.lockoutMinutes` (default 15), or until an admin unlocks it. A locked login answers
  the same 401 "Invalid email or password" as a wrong one. Sessions that are already open continue.
  Every lock and unlock is written to the activity log, admins get an `account_locked`
  notification, and an email goes out when `notifications.lockedAccountEmail` is on.
- **Session timeout.** A session with no request from the user for
  `security.sessionTimeoutMinutes` (default 30) answers 401. Requests sent with `X-Xora-Idle: 1`
  (the dashboard's background refreshes) do not keep it alive.
- **Password expiry.** A password older than `security.passwordExpiryDays` (default 90, 0 = never)
  is refused: login answers 401 with `error.fields.password: "expired"`, and open sessions end.
  The user sets a new one with "Forget password?".
- **Same password.** Reset and change password refuse the current password (400,
  `fields.newPassword`).

### New endpoints and parameters

| Endpoint | Who | What it does |
| --- | --- | --- |
| `POST /users/{id}/unlock` | admin | Ends a lock. Answers with the `User`. Safe to repeat. |
| `GET /stats/pdf` | admin | The statistics as a PDF (Arabic and English). Takes `weeks` and `departmentId`. |
| `GET /stats?departmentId=` | admin | Only visits that a staff member of the department worked on. |

### New fields

| Schema | Field | Notes |
| --- | --- | --- |
| `User` | `lock` | `{ lockedAt, until, failedAttempts, firstFailedAt }`, only while locked |
| `Stats` | `overdueVisits` | Taken by a doctor after `dueAt`, or still waiting past it |
| `Stats` | `averageAnalysisSeconds`, `analysisCompletedPercent` | `null` with no analysis |
| `GET /dashboard/admin` | `lockedAccounts` | Accounts locked now |
| `Settings.security` | `sessionTimeoutMinutes` (5–720), `lockoutThreshold` (3–10), `lockoutMinutes` (1–1440), `passwordExpiryDays` (0–365) | Editable with `PATCH /settings` |

A shift change now has its own activity log line, also when it is saved with a role change.

## Working without the AI, radiology actions and the medical history

For the web developer and the Flutter developer. Everything in `openapi.yaml` is **additive**: new
endpoints, new optional fields, and one more role on an old endpoint. No path or old field was
changed or removed. One **behaviour** changed: see "When the AI fails".

### When the AI fails

Before, the visit stayed in `ai_processing` with no priority until somebody retried. Now an AI
failure does not block the doctor:

- The visit moves to `waiting_doctor` with `priority: urgent`, a `dueAt` 15 minutes later and
  `aiUnavailable: true`. The screens show "AI unavailable".
- The doctor reviews the X-ray, writes the diagnosis and completes the case as usual.
  `aiComparison` is not required, because there is no result to compare with.
- `POST /imaging-requests/{id}/analysis/retry` now also allows `doctor` ("Request analysis"). The
  visit keeps its status and its priority while the AI runs. A result sets the real priority and
  clears `aiUnavailable`. If the visit is still waiting, `dueAt` starts again; if a doctor has the
  case, `dueAt` stays. Another failure changes nothing.
- Once a retry gives a result, `aiComparison` is required again before the case can be completed.
- The patient app shows "Waiting for the doctor" after a failure, through the same fields as before.

### New endpoints

| Endpoint | Who | What it does |
| --- | --- | --- |
| `POST /imaging-requests/{id}/notify-radiology` | doctor | Reminds radiology about an X-ray that is not uploaded. No body. Sets `remindedAt`. A second call changes nothing. |
| `POST /imaging-requests/{id}/new-image` | doctor | "Request new image". Body: `{ "views": ["AP"], "reason": "…" }` (1 to 500 characters). |
| `PATCH /patients/{id}/medical-history` | doctor | Saves any of the fields below. Answers with the `Patient`. |

The first two answer with the `ImagingRequest`. Both, and a retry by the doctor, notify radiology and
write the activity log. They answer 409 for a closed visit, or when another doctor has the case.

**New image.** The request goes back to `pending` with `retake` set, so radiology verifies the
patient again. The visit goes back to `waiting_xray`, and the AI result, the priority and the saved
`aiComparison` are cleared. The old images stay readable until the new upload replaces them. When
every chosen view is in, `retake` becomes `null` and the AI runs. Waiting times and the order of the
radiology lists count from the moment of the new request.

**Radiology lists.** A failed request leaves `GET /imaging-requests` and the dashboard counts once the
doctor completes the case without the AI, because it needs no retry any more.

### New fields

| Schema | Field | Notes |
| --- | --- | --- |
| `VisitSummary`, `Visit`, `QueueItem` | `aiUnavailable` | `true` when the AI failed and the priority is the default one |
| `ImagingRequest` | `remindedAt` | `null` until the doctor reminds radiology |
| `ImagingRequest` | `retake` | `null`, or `{ views, reason, requestedAt, requestedBy }`. `views` are those still to upload |
| `ImagingRequest` | `uploadedViews` | unchanged, but leaves out the views in `retake` |
| `PatientInput`, `PatientUpdate`, `Patient` | `address` | optional text, up to 200 characters |
| `Patient` | `bloodType`, `currentMedications`, `pregnancyStatus`, `pastSurgeries`, `familyHistory`, `smoking` | optional, **sent to doctors only** |

A patient field that is not recorded is left out of the response. To clear one, send an empty string,
or `null` for `bloodType`, `pregnancyStatus` and `smoking`. `pregnancyStatus` answers 400 for a male
patient.

## Real data for the web screens

For the web developer. Everything here is **additive**: new endpoints, new optional fields, and new
fields in responses. No path or old field was changed or removed. The Flutter app needs no change.

### New endpoints

| Endpoint | Who | What it does |
| --- | --- | --- |
| `GET /patients/{id}/registration-form` | receptionist | The registration form as a PDF (Arabic and English). Needs the `Authorization` header. |
| `POST /imaging-requests/{id}/mismatch` | radiographer | "Report mismatch". Body: `{ "reason": "…" }` (1 to 500 characters). Answers with the `ImagingRequest`. |
| `POST /imaging-requests/{id}/analysis/escalate` | radiographer | "Escalate to admin". Body: `{ "reason": "…" }`. Answers with the `Analysis`. |

**Mismatch.** The request goes on hold: `status` becomes `pending` again, `verifiedAt` is cleared and
`hold` is set. Reception and the requesting doctor are notified, and the activity log records it.
A successful `POST /imaging-requests/{id}/verify` lifts the hold. It answers 409 once an image is
uploaded or the visit is closed. Reporting a held request again changes nothing.

**Escalate.** Works only on a `failed` analysis (otherwise 409). The requesting doctor and the admins
are notified, and the activity log records it. The admin's notification names the visit by code only.
Escalating again changes nothing. A retry clears the escalation.

### New request fields

| Endpoint | Field | Notes |
| --- | --- | --- |
| `POST /imaging-requests/{id}/images` | `side` | optional: `left`, `right`, `bilateral` or `none` |
| `POST /imaging-requests/{id}/images` | `technicianNote` | optional, up to 500 characters |
| `POST /users`, `PATCH /users/{id}` | `shift` | optional text, for example `Morning · 08:00–16:00`. An empty string removes it. |

### New response fields

| Schema or endpoint | Field | Notes |
| --- | --- | --- |
| `XrayImage` | `side`, `technicianNote` | What the technician sent. The patient app never receives `technicianNote`. |
| `ImagingRequest` | `hold` | `null`, or `{ reason, reportedAt, reportedBy }` |
| `Analysis` | `escalatedAt`, `escalationReason` | `null` until escalated |
| `User` | `staffId` | `STF-0001`, made by the server, unique |
| `User` | `shift` | missing when not set |
| `User` | `passwordChangedAt` | the last time a password was set |
| `GET /dashboard/reception` | `todaySince`, `registeredToday` | midnight in Cairo, and the patients registered since then |
| `GET /dashboard/radiology` | `averageAnalysisSeconds` | average of the analyses completed today; `null` when there is none |

### "Today" is the day in Cairo

`todaySince`, `registeredToday`, `averageAnalysisSeconds`, the radiology `recentUploads` and
`GET /visits?date=` now count days from midnight in `Africa/Cairo`. They counted UTC days before.

## Radiology can read the images it uploaded

For the web developer. The patient app is not affected.

`GET /visits/{id}/images` allowed only doctors. It now allows `radiographer` too, so the radiology
screens can show the uploaded X-rays. Nothing else changed: same request, same response.

Radiographers still cannot read `GET /visits/{id}/analysis`.

Each `fileUrl` works for one hour. Read the list again to get new links.

## Shared phone: the user picks a patient

For the Flutter developer.

### Why

Some people share one phone number, for example a mother and her child. Each of them is a
separate patient with a separate medical file. The app must ask which one to open.

### What changed in `openapi.yaml`

Only new fields. No path or old field was changed or removed.

| Endpoint | New field | Where |
| --- | --- | --- |
| `POST /patient/auth/activate/verify` | `patients` | response |
| `POST /patient/auth/activate/complete` | `patientId` (optional) | request |
| `POST /patient/auth/login` | `patientId` (optional) | request |
| `POST /patient/auth/login` | `patients` | response |

`patients` is a list like this:

```json
[
  { "id": "6660a2c1f1e2a3b4c5d6e7f8", "fullName": "Mona Adel" },
  { "id": "6660a2c1f1e2a3b4c5d6e7f9", "fullName": "Youssef Hany" }
]
```

### First time (activation)

1. Call `activate/start` with the phone. The user gets a code by SMS.
2. Call `activate/verify` with the phone and the code. You get `activationToken` and `patients`.
3. If `patients` has **more than one** item, show the names and let the user pick one.
4. Call `activate/complete` with `activationToken`, `password` and the picked `patientId`.
   You get `token` and `patient`, as before.

If `patients` has only one item, you do not need to send `patientId`.

`patients` holds only the people who are **not activated yet**. To add the second person later,
do the same steps again and pick that person.

### Login

1. Call `login` with `phone` and `password`.
2. Look at `data`:
   - It has `token`: the user is logged in. Nothing is new here.
   - It has `patients` and **no** `token`: show the names and let the user pick one.
3. Call `login` again with `phone`, `password` and the picked `patientId`. Now you get `token`.

To switch to another person, log in again and pick the other name.

### Password

There is **one password for one phone number**.

- When a second person is activated, the password typed then becomes the password for everybody
  on that phone.
- Reset password and change password also change it for everybody on that phone.
- After any of these, old tokens stop working. The app gets 401 and must show the login screen.

Tell the user this on the "set password" screen if the phone is shared.

The forgot password and reset password requests did not change.

### Errors

| When | Answer |
| --- | --- |
| `activate/complete` without `patientId`, and there is more than one patient | 400, `fields.patientId` = `required`. The same `activationToken` still works |
| `activate/complete` with a `patientId` that is not in the list | 400, `fields.patientId`. The same `activationToken` still works |
| `login` with a wrong password, or a wrong `patientId` | 401 |
| `activate/start` when everybody on the phone is already activated | 409. Show the login screen |
