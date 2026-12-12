# Xora API contract

This folder is the single source of truth for how the Xora clients talk to the back-end.
Put it in the repo at `docs/api/`.

| File | What it is | Who uses it |
| --- | --- | --- |
| `openapi.yaml` | The main API (91 endpoints): staff dashboard + patient app | Everyone |
| `ai-service.yaml` | The internal AI service (`/health`, `/predict`) | Back-end C + AI |

## 1. Read it

Open https://editor.swagger.io, then **File → Import file** and pick `openapi.yaml`.
You get every endpoint grouped by tag (Auth, Patients, Visits, Queue, Imaging, Clinical, Admin, Patient app),
with the body to send, the response, and an example.

In VS Code you can also install the **OpenAPI (Swagger) Editor** extension and open the file.

`x-roles` under each endpoint = the roles allowed to call it.

## 2. Work before the back-end is ready (mock server)

Needs Node.js 18+. From this folder:

```bash
npx @stoplight/prism-cli mock openapi.yaml -p 4010
```

Now `http://localhost:4010` answers every endpoint with the example data, exactly in the agreed shape.
It also rejects wrong requests, so you find mistakes early:

```bash
curl -X POST http://localhost:4010/auth/login \
  -H "Content-Type: application/json" \
  -d '{"email":"mona.fathy@xora-hospital.eg","password":"Str0ngPass!"}'
```

- **React:** put the base URL in `.env` → `VITE_API_URL=http://localhost:4010`.
  When the real back-end is ready, change it to `http://localhost:5000/api`. Nothing else changes.
- **Flutter:** same idea, keep the base URL in one config constant.
  On the Android emulator use `http://10.0.2.2:4010` instead of `localhost`.
- Add `-d` to the command for random data instead of the fixed examples.

## 3. Back-end

Build every endpoint with exactly these paths, field names, status codes and the
`{ success, data, meta }` / `{ success, error }` envelopes.
Tip: `express-openapi-validator` can check every request and response against this file automatically.

## 4. Changing the contract

1. Propose the change on Discord first.
2. When agreed, edit `openapi.yaml` in a pull request; one back-end person reviews it.
3. Announce it so Front-end and Flutter update their code.

Nobody changes a field name or a path in code without changing this file first.
