# Betless — Fake-coin Sports Picks (v5)

A complete MVP for **Betless**: an entertainment-only NFL/NBA picks app using fake coins & pick credits.
- Daily free pick, rewarded ad stub with daily cap
- Pools with invites (deep links), comments, leaderboards
- Push notifications (Expo) + daily reminder
- Score sync worker (mock provider + SportsDataIO skeleton)
- Admin dashboard at `/admin`

## Quick start

### Server
```bash
cd server
npm i
npm run dev
# optional: cp .env.example .env
# Seed sample games:
curl -X POST http://localhost:4000/admin/seed
# Score worker:
npm run worker
```

### App (Expo)
```bash
cd app
npm i
npm start
# If on a phone, set API URL in App.js to http://YOUR-LAN-IP:4000
```

**No real money. Entertainment only. 18+.**


## Publish Kit
See `SETUP.md`, `render.yaml`, `StoreListing/`, and the legal pages under `server/public/legal`. Expo EAS configs are in `app/`.