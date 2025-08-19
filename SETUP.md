# Betless — Hands-off Setup

## Accounts to create (you-only)
1) Apple Developer Program — $99/yr  
2) Google Play Console — $25 one-time  
3) Expo account — free

## Step A — Deploy the backend
1. Create a free account at render.com
2. Connect your repo (or upload this folder). Render reads `render.yaml`.
3. After deploy, copy your API URL, e.g. `https://betless-api.onrender.com`
4. Optional later: set `SPORTS_DATA_IO_KEY` and `SCORES_PROVIDER=sportsdataio`

## Step B — Point the app to your API
- In `app/.env.production`, set:
  ```
  EXPO_PUBLIC_API_URL=https://YOUR-API-DOMAIN
  ```

## Step C — Build the apps with Expo EAS
```bash
cd app
npm i
npx expo login   # sign into your Expo account
npx eas build:configure
npx eas build -p ios --profile production
npx eas build -p android --profile production
```
EAS will produce an iOS IPA/TestFlight build and an Android AAB. You can also run internal/preview builds with the `preview` profile.

## Step D — Submit to stores
- **Apple:** App Store Connect → New App → upload build from EAS → fill listing from `StoreListing/ios.md`
- **Google:** Play Console → Create app → upload AAB → fill listing from `StoreListing/android.md`
- Use Privacy URL: `https://YOUR-API-DOMAIN/legal/privacy` and Terms URL: `https://YOUR-API-DOMAIN/legal/terms`
- Age/Content rating: includes “Simulated Gambling.” No real-money wagering.

## Optional: Universal Links (advanced)
- Host `/.well-known/apple-app-site-association` and `/.well-known/assetlinks.json` at your domain (already generated in `server/public/.well-known`).
- Replace placeholders:
  - iOS `YOUR_TEAM_ID` with your Apple Team ID, bundle `com.betless.app`
  - Android `YOUR_ANDROID_RELEASE_KEY_SHA256` with your signing key fingerprint

That’s it. Start with closed testing, gather feedback, then promote.
