# Shift Tap Calendar

*English / [日本語](README_ja.md)*

**→ [Open App](https://shift-calendar-tap.web.app/)**

A mobile calendar for shift workers. Tap once per day to enter a month of shifts, and keep your events in the same calendar. The app itself is in Japanese.

- [Features](#features)
- [Usage](#usage)
- [Your data](#your-data)
- [API](#api)
- [Running locally](#running-locally)
- [Deploying your own copy](#deploying-your-own-copy)
- [Project structure](#project-structure)
- [License](#license)

## Features

- **One tap per day** — tap a shift button and the calendar moves on to the next day. Add, edit, reorder or hide the buttons.
- **Import a month of shifts** — from a screenshot of another calendar, read on your device only, or from the JSON answer of an external AI (ChatGPT, Gemini, Claude, etc.). You check and correct the result before saving.
- **Assignments and memos** — any number of assignment labels per day, plus a memo.
- **Events** — multi-day and repeating events, with colours you can name. Events have dates only, no times.
- **Japanese holidays** — shown on the calendar.
- **Works offline** — changes sync when you are back online.
- **Backup and restore** — everything in one JSON file. Deleted items stay in the trash for 30 days.

## Usage

1. Open the app on your phone and sign in with Google.
2. Add it to the home screen: Share → Add to Home Screen in Safari, or the browser menu in Chrome.
3. Tap **シフト** (shift), then tap a shift button for each day.
4. Tap **割り当て** (assignments) for labels and memos, or **予定** (event) to add an event.
5. Tap a day to see its details. Double-tap it to add an event.

The ☰ menu has the how-to guide, colours, trash, backup, feedback and changelog.

## Your data

- Data is stored in Cloud Firestore, with a copy on your device for offline use.
- Security rules let only the signed-in owner read and write their data. It is not end-to-end encrypted, so the administrator can technically see it. Do not enter confidential information such as patient names.
- Screenshots you import are read on your device and are not uploaded by the app. If you choose the external AI method, you give the screenshot to that AI yourself.
- Feedback is sent to the developer only when you press Send, with the app version, the language and any photos or videos you attach.
- To delete everything: ☰ → **全データの削除** (delete all data). This also revokes your API tokens.

## API

An optional REST API lets an assistant or script read and write your own calendar: shifts, assignments, day memos and events. It runs on Cloudflare Workers and works on the same data as the app.

Create a token in the app: ☰ → **外部連携（API）** (external access). Choose what it can reach (shifts and memos only, or everything) and whether it can make changes. The same screen has a copyable prompt for your assistant. The token is shown once, and you can revoke it there at any time.

```bash
API=https://<your-worker>.workers.dev/api/v1
TOKEN=stc_live_xxxxxxxx

curl -H "Authorization: Bearer $TOKEN" \
  "$API/shifts?from=2027-01-01&to=2027-01-31"

curl -X PUT -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"shiftTypeId":"initial-4","note":"memo"}' \
  "$API/shifts/2027-01-10"

# needs a token that can reach everything
curl -X POST -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"title":"Dentist","startDate":"2027-01-12"}' \
  "$API/events"
```

- The full definition is at `/api/v1/openapi.json`.
- One shift per day. `version` comes from the last update time, so it grows with every change but is not consecutive.
- `note` is the memo of the day. Deleting a shift keeps the memo and the assignments.
- Changing or deleting a repeating event needs `scope` (`this`, `following` or `all`). Events deleted as a whole go to the trash for 30 days.
- Shift buttons, assignment buttons and colours are read-only.
- About 60 requests per minute per token. Each user can make up to 10,000 document reads and 2,000 writes per day through the API.
- Send a descriptive `User-Agent`. Cloudflare blocks the default one of some libraries.
- A change made on an offline phone can overwrite an API change to the same day when the phone reconnects.

## Running locally

```bash
npm install
npm run dev
```

Add `?demo` to the URL to try the app without signing in. Nothing is saved in demo mode, and it is not included in the production build.

```bash
# logic tests
npm test
# security rules tests (needs Java)
npm run test:rules
# API tests (needs Java)
npm run test:api
npm run build
```

## Deploying your own copy

The app runs on the free Firebase Spark plan.

1. Create a Firebase project with a web app, Google sign-in and Cloud Firestore.
2. Copy `.env.example` to `.env.local` and fill in the web app's values.
3. In Google Cloud, add `https://<your host>/__/auth/handler` to the redirect URIs of the OAuth client.
4. Build and deploy to your own project:

```bash
npm run build
npx firebase-tools@16 deploy \
  --only hosting,firestore:rules \
  --project <your-project-id>
```

To add the API, set `PROJECT_ID` and `APP_ORIGINS` in `api/wrangler.jsonc`. Create a service account with the Cloud Datastore User role, then store its JSON key as a Cloudflare secret and deploy. The key can read and write the data of all users, so never commit it. Set `VITE_API_URL` in `.env.local` to the Worker's address and deploy the app again.

```bash
npx wrangler@4 secret put SERVICE_ACCOUNT \
  -c api/wrangler.jsonc < key.json
openssl rand -hex 32 | npx wrangler@4 secret put \
  TOKEN_KEY -c api/wrangler.jsonc
npm run deploy:api
```

The link and QR code in the share window point to the original app. Change `APP_URL` in `src/ui/About.tsx` and `public/qr.svg`.

## Project structure

```
src/
├── logic/    # Pure functions: dates, repeats, holidays, backup, screenshot reading
├── data/     # Firebase, offline store, feedback
└── ui/       # React components
api/          # REST API (Cloudflare Workers) and its tests
tests/        # Logic tests and backup files from every version
rules-tests/  # Firestore security rules tests
```

Built with React, TypeScript, Vite, vite-plugin-pwa and Firebase.

## License

MIT — see [LICENSE](LICENSE).
