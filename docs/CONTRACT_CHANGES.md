# Contract changes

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
