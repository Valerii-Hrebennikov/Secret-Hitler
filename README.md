# Secret Hitler Online

Онлайн-гра українською з кімнатами за коротким кодом, QR-запрошеннями, таємними ролями, виборами уряду й законодавчими раундами.

## Firebase setup

The application uses Firebase Authentication with Google sign-in and Cloud Firestore for accounts and persistent room state. PostgreSQL is no longer required.

1. Create a Firebase project and add a Web app.
2. In Authentication, enable Google as a sign-in provider and add `localhost` to authorized domains if it is not already listed.
3. Create the Cloud Firestore database.
4. In Project settings, copy the Web app values into `NEXT_PUBLIC_FIREBASE_API_KEY`, `NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN`, `NEXT_PUBLIC_FIREBASE_PROJECT_ID` and `NEXT_PUBLIC_FIREBASE_APP_ID` in `.env`.
5. Create a service account in Google Cloud IAM for this Firebase project. Put its project ID, client email and private key into `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL` and `FIREBASE_PRIVATE_KEY`. Set `FIREBASE_DATABASE_ID` to the database ID shown in the console (usually `default`). Keep the private key only in `.env`; encode its newlines as `\n` on one line.
6. Deploy `firestore.rules` so web clients cannot access game state directly. The Node server uses Firebase Admin SDK and its service account.
7. Run `npm run dev`.

The Firebase Web API key is public app configuration. The service account private key is a server secret and must never use a `NEXT_PUBLIC_` variable or be committed.

## Admin access

Regular players continue to use Firebase Authentication with email/password or Google sign-in. Administrative access is separate and never uses email-based password reset.

- Sign in at `/admin-login` with the owner username and password.
- The owner username is `SUPER_ADMIN_USERNAME` on the server. Store only a password salt and hash in `SUPER_ADMIN_PASSWORD_SALT` and `SUPER_ADMIN_PASSWORD_HASH`; do not put the admin password in source control or send it by email.
- Generate the salt and scrypt hash locally with Node.js (it will prompt for the password without displaying it):

  ```sh
  node -e 'const {scryptSync,randomBytes}=require("node:crypto"); const readline=require("node:readline").createInterface({input:process.stdin,output:process.stdout}); readline.question("Admin password: ", p=>{const salt=randomBytes(16); console.log("SUPER_ADMIN_PASSWORD_SALT="+salt.toString("hex")); console.log("SUPER_ADMIN_PASSWORD_HASH="+scryptSync(p,salt,64).toString("hex")); readline.close();});'
  ```

- Set the username, generated salt and hash in the server's private environment (for Render, use the matching fields from `render.yaml`). The password must be at least 12 characters. `ADMIN_SESSION_SECRET` must also be set to a random secret of at least 32 characters.
- After signing in, the owner can create and revoke separate manager credentials in `/admin`. Manager passwords are shown only once. Managers can view statistics and rooms and create rooms; account management, moderation and manager access remain owner-only.
- The session cookie is HTTP-only and expires after 12 hours. Manager accounts are stored in Firestore with scrypt password hashes.

## Community rules and moderation

Email/password and Google registration require acceptance of the privacy policy. Room creation additionally requires a verified email and a consent record for `PRIVACY_POLICY_VERSION`. The current text chat uses a server-side prohibited-term filter: flagged messages are hidden and stored in Firestore; the first two detections produce warnings and the third blocks the account. A super-admin can review reports and manage accounts in `/admin`. This simple filter can produce false positives or miss context, so it should not be treated as a complete moderation system.

To send report alerts by email, configure a verified sender with Resend and set `ADMIN_ALERT_EMAIL`, `RESEND_API_KEY`, and `RESEND_FROM_EMAIL` in the server's private `.env`. Without these settings, reports remain available in Firestore and the admin panel, but email is not sent. Keep the Resend key server-side.

Voice chat, speech transcription, loudness detection, and moderator accounts are not enabled yet. The privacy page describes how those features should be disclosed if enabled; they must not be presented as currently active.

## Local addresses

- Web app: `http://localhost:3000`
- Socket.IO game server: `http://localhost:4000`
- Super-admin panel: `http://localhost:3000/admin`

## Gameplay

- Signed-in players create their own rooms; guests can join an existing room by its invite.
- Room titles are separate from random five-character join codes.
- At least five players are required to start. The board and role count adapt to player count.
- The game server validates Firebase ID tokens and privately sends roles and policy cards to the relevant player.
- Cloud Firestore stores room state and account summaries. The client is denied direct database access by `firestore.rules`.

## Project structure

- `apps/web` — Next.js, TypeScript, Tailwind CSS, Firebase Auth.
- `apps/server` — Node.js, Express, Socket.IO, Firebase Admin SDK.
- `packages/shared` — shared game protocol types.

## Landing hero media

The landing page plays `apps/web/public/landing-intro.mp4` muted in a loop, with a locally drawn fallback and poster. That clip was supplied for this project. Before making the site public or commercial, confirm you have permission to distribute the clip; use another file by setting `NEXT_PUBLIC_LANDING_VIDEO_URL=/your-video.mp4` in `.env` and restarting the web app.
# Cloudflare game server

The Socket.IO game server can run as a Cloudflare Container behind a Worker and a Durable Object. Hyperdrive is not needed for the current Firebase-backed storage.

Deployment prerequisites:

- Workers Paid plan with Containers enabled.
- Docker Desktop (or another Docker-compatible engine) running locally for the first image build.
- Wrangler authenticated with the Cloudflare account.
- Add the existing Firebase Admin and super-admin values from the private local `.env` as Wrangler secrets. Never commit them.

From `apps/server`, deploy with `npx wrangler deploy`. The Worker routes all HTTP and Socket.IO traffic to one Durable Object/container so the current in-memory room state stays coordinated. After deployment, set both `NEXT_PUBLIC_API_URL` and `NEXT_PUBLIC_SOCKET_URL` in the Vercel project to the Worker URL and redeploy the web app.

The first Cloudflare Container deployment requires the Workers Paid plan. Container use may incur usage charges beyond the included plan allowance.
