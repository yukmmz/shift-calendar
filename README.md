# Shift Tap Calendar

*English / [日本語](README_ja.md)*

**→ [Open App](https://shift-calendar-tap.web.app/)**

A mobile calendar for shift workers. Tap once per day to enter a month of shifts, and keep your events in the same calendar. The app itself is in Japanese.

- [Features](#features)
- [Usage](#usage)
- [Your data](#your-data)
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
- To delete everything: ☰ → **全データの削除** (delete all data).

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

The link and QR code in the share window point to the original app. Change `APP_URL` in `src/ui/About.tsx` and `public/qr.svg`.

## Project structure

```
src/
├── logic/    # Pure functions: dates, repeats, holidays, backup, screenshot reading
├── data/     # Firebase, offline store, feedback
└── ui/       # React components
tests/        # Logic tests and backup files from every version
rules-tests/  # Firestore security rules tests
```

Built with React, TypeScript, Vite, vite-plugin-pwa and Firebase.

## License

MIT — see [LICENSE](LICENSE).
