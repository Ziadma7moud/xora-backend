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
