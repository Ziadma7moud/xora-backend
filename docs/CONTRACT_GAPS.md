# Contract gaps

Things the back-end needs that `docs/api/openapi.yaml` does not have, or says in two ways.
Each open item needs a team decision. The contract was changed for items 1, 5 and 7
(see [CONTRACT_CHANGES.md](CONTRACT_CHANGES.md)).

## 1. Shared phone: the app can pick a patient (solved)

Several patients may share one phone number (for example a mother and her child).
`activate/verify` and `login` now return `patients`, and `activate/complete` and `login` take
`patientId`. See [CONTRACT_CHANGES.md](CONTRACT_CHANGES.md).

**What the back-end does.** One password opens every patient of a phone: activation, reset and
change set it for all of them. So the forgot and reset password requests did not need a change.
If reception moves an active account to a number that has another password, login opens only the
patients whose password matches.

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

## 5. Radiology reads back what it uploaded (partly solved)

`GET /visits/{id}/images` now allows radiographers, so radiology screens can show the X-rays (see
[CONTRACT_CHANGES.md](CONTRACT_CHANGES.md)).

`ImagingRequest` still has no upload time. The front-end reads it from the visit timeline
(`xray_uploaded`).

**Proposed change.** Add `uploadedAt` to `ImagingRequest`.

## 6. Replacing an image after the AI started

`DELETE /images/{id}` works only before the analysis. The contract does not say what a second upload
of a view does after that.

**What the back-end does.** Like the front-end mock: while the visit is `ai_processing` or
`waiting_doctor`, the upload replaces the image, clears the analysis and the priority, and runs the
AI again. After a doctor takes the case it answers 409 `CONFLICT`.

## 7. A failed analysis

- A failure no longer blocks the case: the visit is queued as `urgent` with `aiUnavailable`, and the
  doctor may retry (see [CONTRACT_CHANGES.md](CONTRACT_CHANGES.md)).
- "Escalate to admin" and "Report mismatch" now have endpoints (see
  [CONTRACT_CHANGES.md](CONTRACT_CHANGES.md)). The Figma screens have no reason field, so the
  front-end writes the reason from what the screen shows.
- The back-end also notifies the administrators on every failure while
  `settings.ai.escalateToAdmins` is on.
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
- No staff endpoint downloads a report or prescription PDF. `pdfUrl` is a signed link like
  `fileUrl`. (The registration form has its own endpoint.)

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
- A lock is not a `UserStatus`: it is `User.lock`, so the status filter cannot list locked accounts.
- The `Password` schema only asks for 8 characters. The reset and change screens ask for mixed case,
  a number and a symbol, which the back-end does not check.
- `PATCH /users/{id}/status` and `PATCH /users/{id}` also answer 404 and 409, which are not listed
  (own account, own role, the only active admin).

## 16. Departments

- No endpoint creates, edits or removes a department. They come from `npm run seed`.
- There is no shift schedule. `User.shift` is free text for the profile screen, so `staffOnShift`
  still counts staff who signed in during the last 12 hours.
- Visits do not belong to a department. A card shows the work of the role most of its staff have, and
  `load` is `high` when that work has something overdue.

## 17. Statistics and settings

- Weeks start on Monday (UTC). Visits with no priority and cancelled visits are not counted.
- `averageWaitMinutes` runs from the AI result to a doctor taking the case. A priority with no such
  case is left out.
- Only the statistics have an export endpoint (`GET /stats/pdf`).
- `notifications.dailySummary` and `dailySummaryAt` are saved, but no such email is sent yet.
- The contract gives `ai.retries` no limit. The back-end accepts 0 to 5.

## 18. Patient app

- The contract does not say how to work out `queuePosition`. The back-end counts the patients who
  have not seen a doctor yet (`registered` and `waiting_doctor`), in queue order. Otherwise it is
  `null`.
- It does not say how to work out `estimatedWaitMinutes`. The back-end sends the time left until
  `dueAt`, only while the visit is `waiting_doctor` and not delayed. Otherwise it is `null`.
- The patient timeline leaves out staff names, AI results and the doctor's saves.
- X-rays are listed as soon as they are uploaded. Reports and prescriptions appear only after the
  visit is completed.
- `GET /patient/xrays/{id}/file` says `image/jpeg`, but a PNG upload is sent as `image/png`.
- Nothing sends safety messages yet: the contract does not say what they are.
- `PATCH /patient/me` calls the editable fields an open question. Only `emergencyContact` can be
  changed.
- `PATCH /patient/me/notification-settings` answers 400 if `safetyMessages` is sent, because it
  is read-only.
- `POST /patient/support` answers 201 with no body, so it has no `{ success }` envelope. No
  endpoint lets the staff read these messages.
- The patient lists have no `page` or `limit`. They return everything.
- `GET /patient/visits` returns `VisitSummary`, so the patient receives their `priority`. The app
  decides whether to show it.

**Proposed change.** Define `queuePosition` and `estimatedWaitMinutes`, and add `image/png` to the
image file response.

## 19. Missing notification types for the patient

The patient is told about each step of the visit, but `Notification.type` has a fitting value only
for two of them.

| Step | Type sent | Missing type |
| --- | --- | --- |
| Visit opened | `visit_stage_changed` | `visit_opened` |
| X-ray requested | `xray_requested` | |
| X-ray uploaded, under analysis | `visit_stage_changed` | `xray_uploaded` |
| Waiting for the doctor | `visit_stage_changed` | `waiting_doctor` |
| Called by the doctor | `visit_stage_changed` | `doctor_called` |
| Visit completed | `visit_stage_changed` | `visit_completed` |
| Visit cancelled | `visit_stage_changed` | `visit_cancelled` |
| Documents ready | `documents_ready` | |

**What the back-end does.** It sends the type above. The app can tell the `visit_stage_changed`
messages apart only by their `title`, so it cannot, for example, give "called by the doctor" its own
sound or translate the text.

`visitUpdates` turns off every message in the table except "Documents ready", which has its own
switch, `documentsReady`. `link` is `/visits/{id}`.

**Proposed change.** Add the missing values to `Notification.type`.
