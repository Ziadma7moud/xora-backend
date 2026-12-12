# Xora back-end

API of Xora, a Smart ER Bone Fracture Detection System.
Node.js + Express + MongoDB. The contract is [docs/api/openapi.yaml](docs/api/openapi.yaml).

## You need

- Node.js 20.12 or newer
- MongoDB running on `mongodb://localhost:27017` (on Windows: the **MongoDB** service)

## First time

```powershell
npm install
Copy-Item .env.example .env
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
```

Paste the printed value after `JWT_SECRET=` in `.env`. Then create the test users:

```powershell
npm run seed
```

## Run

Use two terminals:

| Command | What it runs | Address |
| --- | --- | --- |
| `npm run dev` | The API. Restarts when you save a file in `src` (`npm start` does not) | http://localhost:5000/api |
| `npm run ai:mock` | The fake AI service | http://localhost:4020 |

Check the API: open http://localhost:5000/api/health.

In the React project, set `VITE_API_URL=http://localhost:5000/api`.

## Test users

All of them use the password `Str0ngPass!` (`SEED_PASSWORD` in `.env`).

| Role | Login | Endpoint |
| --- | --- | --- |
| admin | sara.hassan@xora-hospital.eg | `POST /api/auth/login` |
| receptionist | mona.fathy@xora-hospital.eg | `POST /api/auth/login` |
| doctor | karim.adel@xora-hospital.eg | `POST /api/auth/login` |
| radiographer | omar.nabil@xora-hospital.eg | `POST /api/auth/login` |
| patient | 01012345678 | `POST /api/patient/auth/login` |

Running `npm run seed` again is safe. It deletes nothing and resets these users to the values above. It also fills the diagnosis code and medication lists.

Try one in PowerShell:

```powershell
Invoke-RestMethod http://localhost:5000/api/auth/login -Method Post -ContentType application/json `
  -Body '{"email":"karim.adel@xora-hospital.eg","password":"Str0ngPass!"}'
```

## Run with Docker

One command runs the whole system (database, API, fake AI service and web app) at http://localhost:8080. Node.js and MongoDB do not need to be installed for this.

### Install

1. Install [Docker Desktop](https://www.docker.com/products/docker-desktop/). On Windows keep **Use WSL 2** ticked, then restart the computer.
2. Start Docker Desktop and wait until it says it is running. Check with `docker compose version`.
3. Clone both repositories into the same folder. The web app is built from `../xora-dashboard`.

```
some-folder/
  xora-backend/     run every command below here
  xora-dashboard/
```

### Start

The first time, make the settings file:

```powershell
Copy-Item .env.docker.example .env.docker
docker run --rm node:26-alpine node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
```

Paste the printed value after `JWT_SECRET=` in `.env.docker`. Then build and start:

```powershell
docker compose up -d --build
```

The first build downloads the images and takes several minutes. `docker compose ps` shows all four services as `healthy` when it is ready.

### Seed

Create the test users (once, and again after a reset):

```powershell
docker compose run --rm api npm run seed
```

Open http://localhost:8080 and sign in with one of the [test users](#test-users). The password is `SEED_PASSWORD` in `.env.docker`. The API is at http://localhost:8080/api.

### Logs

```powershell
docker compose logs -f          # everything (Ctrl+C stops watching, not the app)
docker compose logs -f api      # only the API: reset links and OTP codes appear here
```

### Stop

```powershell
docker compose down
```

The database and uploaded files are kept. Start again with `docker compose up -d`. After changing code, or pulling new code, use `docker compose up -d --build`.

### Reset

This **deletes the database and every uploaded file** of the Docker setup. It does not touch a MongoDB installed on Windows.

```powershell
docker compose down -v
docker compose up -d
docker compose run --rm api npm run seed
```

### Good to know

- Only port 8080 is open, and only to this computer. If it is taken, change `8080` in `docker-compose.yml` and in the three addresses in `.env.docker`.
- Docker keeps its own database, separate from the one `npm run dev` uses.
- The memory limits add up to about 1.8 GB.
- The AI service is the same mock as `npm run ai:mock`, patched to skip reading the uploaded files (`docker/ai-mock/patch-prism.mjs`). Plain Prism refuses more than 10 MB of X-rays in one visit ("status 413") and needs about 1 GB of memory to read them, so `npm run ai:mock` has that limit. `docker-compose.yml` says how to swap in the real service.

## Tests

```powershell
npm test
```

The tests need only the MongoDB service. They use their own `xora_test_*` databases and drop them afterwards, so your data is safe.

## What is built

All paths start with `/api`.

| Module | Endpoints | Who |
| --- | --- | --- |
| Staff auth | `POST /auth/login`, `/auth/logout`, `/auth/forgot-password`, `/auth/reset-password`, `/auth/accept-invite` | public; logout: all staff |
| Patient auth | `POST /patient/auth/activate/start`, `/activate/verify`, `/activate/complete`, `/login`, `/forgot-password`, `/reset-password` | public |
| Patient app | `GET /patient/home`, `/patient/visits/active`, `/patient/visits`, `/patient/visits/{id}` | patient |
| | `GET /patient/records`, `/patient/xrays`, `/patient/xrays/{id}/file` | patient |
| | `GET /patient/reports`, `/patient/reports/{id}`, `/patient/reports/{id}/pdf` | patient |
| | `GET /patient/prescriptions`, `/patient/prescriptions/{id}`, `/patient/prescriptions/{id}/pdf` | patient |
| | `GET /patient/notifications`, `PATCH /patient/notifications/{id}/read` | patient |
| | `GET /patient/me`, `PATCH /patient/me`, `PATCH /patient/me/password` | patient |
| | `GET` and `PATCH /patient/me/notification-settings`, `POST /patient/support` | patient |
| Me | `GET /me`, `PATCH /me`, `PATCH /me/password` | all staff |
| Notifications | `GET /notifications`, `PATCH /notifications/{id}/read`, `PATCH /notifications/read-all` | all staff |
| Patients | `GET /patients`, `POST /patients` | receptionist, doctor (register: receptionist only) |
| | `GET /patients/{id}` | receptionist, doctor, radiographer (limited fields) |
| | `PATCH /patients/{id}` | receptionist |
| | `PATCH /patients/{id}/medical-history` | doctor |
| | `GET /patients/{id}/registration-form` (PDF) | receptionist |
| | `GET /patients/{id}/visits` | receptionist, doctor |
| Visits | `GET /visits`, `POST /visits` | receptionist, doctor (open: receptionist only) |
| | `GET /visits/{id}` | all staff |
| | `POST /visits/{id}/cancel` | receptionist, doctor |
| Queue | `GET /queue` | receptionist, doctor |
| | `POST /visits/{id}/assign`, `/start-review` | doctor |
| Imaging | `POST /visits/{id}/imaging-requests` | doctor |
| | `GET /imaging-requests` (history: `?uploadedBy=me`) | radiographer |
| | `GET /imaging-requests/{id}`, `GET /imaging-requests/{id}/analysis` | radiographer, doctor |
| | `POST /imaging-requests/{id}/verify`, `/images` | radiographer |
| | `POST /imaging-requests/{id}/analysis/retry` | radiographer, admin, doctor |
| | `POST /imaging-requests/{id}/notify-radiology`, `POST /imaging-requests/{id}/new-image` | doctor |
| | `POST /imaging-requests/{id}/mismatch`, `/analysis/escalate` | radiographer |
| | `DELETE /images/{id}` | radiographer |
| | `GET /visits/{id}/images` | doctor, radiographer |
| | `PATCH /images/{id}`, `GET /visits/{id}/analysis` | doctor |
| Clinical | `GET /visits/{id}/case`, `PUT /visits/{id}/diagnosis`, `/report`, `/prescription` | doctor |
| | `POST /visits/{id}/complete` | doctor |
| | `GET /diagnoses/codes`, `GET /medications` | doctor |
| Dashboards | `GET /dashboard/reception`, `/radiology`, `/doctor`, `/admin` | the role in the path (`/radiology`: radiographer) |
| Staff | `GET /users`, `POST /users`, `GET /users/{id}`, `PATCH /users/{id}`, `PATCH /users/{id}/status` | admin |
| Roles | `GET /roles`, `PATCH /roles/{key}` | admin |
| Departments | `GET /departments`, `GET /departments/overview` | admin |
| Activity, stats | `GET /activity-logs`, `GET /stats` | admin |
| Settings | `GET /settings`, `PATCH /settings` | admin |

Good to know:

- There is no separate "confirm visit" call: `POST /visits` puts the patient in the doctor queue.
- `GET /visits?date=` takes `today` or `YYYY-MM-DD`. Days are in Cairo time (`Africa/Cairo`).
- Encode query values (`encodeURIComponent`). A raw reserved character such as `,` or `:` in `search` answers 400.
- Open questions about the contract are in [docs/CONTRACT_GAPS.md](docs/CONTRACT_GAPS.md).

## The patient app

- A patient sees only their own data. Anybody else's visit, image or document answers 404.
- Reports and prescriptions appear after the doctor completes the visit.
- The patient gets a notification when the visit is opened, an X-ray is requested, it is under analysis, they wait for the doctor, the doctor calls them, and the visit is completed or cancelled. `visitUpdates: false` turns these off.
- The PDF and image file endpoints need the `Authorization` header.
- Several patients may share one phone number. The app then asks which one to open: see [docs/CONTRACT_CHANGES.md](docs/CONTRACT_CHANGES.md).

## The admin

- The admin never sees patient medical data. `GET /visits/{id}` gives the admin the status and timeline only.
- `POST /users` creates an `invited` account and prints the invite link in the API terminal. To send a new invite, `PATCH /users/{id}/status` with `active`.
- Deactivating an account logs the person out at once. A doctor's open cases go back to the queue.
- 409 `CONFLICT`: changing your own role, deactivating yourself, removing a locked permission, or giving the admin role a permission that opens patient data.
- The activity log records sign-ins, staff, role and settings changes, patients, visits, uploads, AI results and completed cases.

## Radiology alerts

`GET /dashboard/radiology` returns `alerts` for: an X-ray not uploaded within 30 minutes, a failed AI analysis, and an upload the server could not save. An alert goes away when the problem is solved, or when it is marked as read.

## The doctor's case

1. `POST /visits/{id}/assign` takes the case (`called`). `/start-review` moves it to `in_review`.
2. Write the diagnosis, report and prescription. Only the doctor who holds the case can (otherwise 409). `isDraft: true` saves unfinished work.
3. To approve or reject the AI result, send `aiComparison` (`agree`, `disagree` or `unclear`) with the diagnosis. It is required when there is an AI result.
4. `POST /visits/{id}/complete` needs a final diagnosis and report. The X-ray and the prescription are optional. It builds the PDFs (`pdfUrl`).

## The queue

Every open visit is listed: first those with a priority (critical, urgent, normal, then due time), then those still awaiting one, by arrival time. After 3 critical cases in a row, the longest-waiting patient goes first.

A case is overdue when `dueAt` is before `serverTime`. The API also sends a `visit_overdue` notification, checked every 30 seconds.

## X-rays and the AI

1. The doctor orders the X-ray: the visit becomes `waiting_xray`.
2. The radiographer verifies the patient, then uploads one file per requested view (JPG or PNG, up to 20 MB).
3. After the last view, the visit becomes `ai_processing` and the API calls the AI service in the background. Poll `GET /imaging-requests/{id}/analysis`.
4. The result sets the priority and due time, and the visit becomes `waiting_doctor`.

If the AI fails twice (each call waits up to 30 seconds), the analysis and the request become `failed`, and the visit goes to the doctor queue as `urgent` with `aiUnavailable: true`. `analysis.error` says why. `POST /imaging-requests/{id}/analysis/retry` runs it again.

Each upload may carry `side` and `technicianNote`. The doctor reads them with the images.

If the person is not the patient on the request, `POST /imaging-requests/{id}/mismatch` puts it on hold and tells reception and the doctor. Verifying the patient lifts the hold. A failed analysis can be escalated to the doctor and the admin with `POST /imaging-requests/{id}/analysis/escalate`.

Uploading a view again replaces it. After the AI has started, that clears the result and the priority and runs the AI again; it is refused once a doctor has taken the case.

## Uploaded files

Images are saved in `uploads/` (not in git). Change the folder with `UPLOAD_DIR`. `STORAGE_DRIVER=local` is the only driver; a cloud one goes in `src/services/storage.js`.

`fileUrl` and `pdfUrl` are full addresses that start with `PUBLIC_BASE_URL` (`http://localhost:5000`). Use them as they are:

```jsx
<img src={image.fileUrl} />
```

A link needs no token, and stops working after one hour. Read the image or document again to get a new one.

## PDFs

Reports, prescriptions and registration forms can hold Arabic, English or both. A line that starts in Arabic is aligned right. `npm run pdf:sample` writes [docs/samples/prescription-sample.pdf](docs/samples/prescription-sample.pdf).

## Emails and SMS

No provider is connected yet. Reset links and OTP codes are printed in the API terminal.

## The AI mock

`npm run ai:mock` downloads Prism the first time and serves the examples of `docs/api/ai-service.yaml`, so `/predict` always answers suspicion 78 (critical).

Prism cannot read lists of files in a request. The command therefore mocks a generated copy without the request rules. The mock does not check what you send; the responses are exactly those of the contract.

## Folders

```
assets/fonts/     Amiri, the Arabic and Latin font of the PDFs
docs/api/         the contract (do not change)
src/
  config/         environment, database, contract loading
  constants/      enums from the contract, priority rules, role permissions
  middleware/     contract validation, login and roles, error handler
  models/         Mongoose models
  modules/        one folder per module: routes, controller, service
  scripts/        seed, AI mock spec
  services/       JWT, OTPs and links, email/SMS, response shapes, file storage, AI client
  utils/          errors, response envelopes, passwords, code numbers, lock
tests/            automated tests, one file per module
```
