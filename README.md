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
```
