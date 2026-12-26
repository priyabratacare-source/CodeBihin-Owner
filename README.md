# CodeBihin Owner Control Website

Standalone owner administration portal for the **CodeBihin Messaging Platform**.

- **Custom domain:** `owner.messaging.codebihin.in`
- **Hosting:** GitHub Pages (`.github/workflows/pages.yml` + `CNAME`)
- **Firebase project:** `codebihin-messaging` (Firestore database: `nam5`)
- **Authorized owner account:** `priyabratapatra2007@gmail.com` (requires `email_verified: true` AND server-issued custom claim `{ owner: true }`)

## Security Architecture
- Email Address and Password Sign-In ONLY (Google Sign-In removed; no public registration; no hardcoded owner password).
- Never contains Firebase Admin SDK credentials, service-account keys, KMS keys, or HMAC secrets.
- Every privileged action routes through verified Cloud Functions v2 callables on `codebihin-messaging`.
- Any authenticated account lacking the verified server-issued `owner: true` custom claim sees **ACCESS DENIED** with a **Sign Out** button and cannot access the dashboard.

## Deployment
1. Create GitHub repository `priyabratacare-source/CodeBihin-Owner`.
2. Push this folder to `main`.
3. Enable **Settings → Pages → GitHub Actions**.
4. Add DNS `CNAME` record for `owner.messaging.codebihin.in` pointing to `priyabratacare-source.github.io`.
5. Add `owner.messaging.codebihin.in` to Firebase Console → **Authentication → Settings → Authorized domains**.
6. Provision the owner custom claim locally via `CodeBihin-Messaging/functions/scripts/set-owner-claim.js`.
