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
| `npm run dev` | The API. Restarts when you save a file (`npm start` does not) | http://localhost:5000/api |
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

Running `npm run seed` again is safe. It deletes nothing and resets these users to the values above.

Try one in PowerShell:

```powershell
Invoke-RestMethod http://localhost:5000/api/auth/login -Method Post -ContentType application/json `
  -Body '{"email":"karim.adel@xora-hospital.eg","password":"Str0ngPass!"}'
```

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
| Me | `GET /me`, `PATCH /me`, `PATCH /me/password` | all staff |
| Notifications | `GET /notifications`, `PATCH /notifications/{id}/read`, `PATCH /notifications/read-all` | all staff |
| Patients | `GET /patients`, `POST /patients` | receptionist, doctor (register: receptionist only) |
| | `GET /patients/{id}` | receptionist, doctor, radiographer (limited fields) |
| | `PATCH /patients/{id}` | receptionist |
| | `GET /patients/{id}/visits` | receptionist, doctor |
| Visits | `GET /visits`, `POST /visits` | receptionist, doctor (open: receptionist only) |
| | `GET /visits/{id}` | all staff |
| | `POST /visits/{id}/cancel` | receptionist, doctor |
| Queue | `GET /queue` | receptionist, doctor |
| Imaging (reads only) | `GET /imaging-requests` | radiographer |
| | `GET /imaging-requests/{id}` | radiographer, doctor |
| Dashboards | `GET /dashboard/reception` | receptionist |

Every other endpoint of the contract answers 404 `NOT_FOUND`.

Good to know:

- There is no separate "confirm visit" call: `POST /visits` puts the patient in the doctor queue.
- `GET /visits?date=` takes `today` or `YYYY-MM-DD`. Days are in UTC.
- Encode query values (`encodeURIComponent`). A raw reserved character such as `,` or `:` in `search` answers 400.
- Open questions about the contract are in [docs/CONTRACT_GAPS.md](docs/CONTRACT_GAPS.md).

## Emails and SMS

No provider is connected yet. Reset links and OTP codes are printed in the API terminal.

## The AI mock

`npm run ai:mock` downloads Prism the first time and serves the examples of `docs/api/ai-service.yaml`, so `/predict` always answers suspicion 78 (critical).

Prism cannot read lists of files in a request. The command therefore mocks a generated copy without the request rules. The mock does not check what you send; the responses are exactly those of the contract.

## Folders

```
docs/api/         the contract (do not change)
src/
  config/         environment, database, contract loading
  constants/      enums from the contract, priority rules, role permissions
  middleware/     contract validation, login and roles, error handler
  models/         Mongoose models
  modules/        one folder per module: routes, controller, service
  scripts/        seed, AI mock spec
  services/       JWT, OTPs and links, email/SMS, response shapes
  utils/          errors, response envelopes, passwords, code numbers
tests/            automated tests, one file per module
```
