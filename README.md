# Pickup League App

Next.js app with Vercel KV for shared, cross-device data (roster, RSVPs, teams, scores, stats).

## Deploy tonight — step by step

### 1. Push to GitHub
```bash
cd pickup-league-vercel
git init
git add .
git commit -m "Initial commit"
```
Create a new empty repo on GitHub, then:
```bash
git remote add origin https://github.com/YOUR_USERNAME/YOUR_REPO.git
git branch -M main
git push -u origin main
```

### 2. Import into Vercel
- Go to vercel.com → **Add New → Project**
- Select your GitHub repo → **Deploy** (defaults are fine, it auto-detects Next.js)
- It will deploy successfully but the app will show a loading state forever until you add a database — that's expected, do step 3 next.

### 3. Add Vercel KV
- In your Vercel project → **Storage** tab → **Create Database** → **KV**
- Name it anything (e.g. `pickup-league-kv`) → Create
- On the "Connect Project" screen, select this project → Connect
- This automatically adds the required environment variables (`KV_REST_API_URL`, `KV_REST_API_TOKEN`, etc.) to your project

### 4. Redeploy
- Go to **Deployments** → click the "···" on the latest deployment → **Redeploy**
- (Environment variables only take effect on a new deployment)

### 5. Open your app
Your app is live at `your-project-name.vercel.app`. Open it, go to the **Admin** tab, enter the default passcode `0000`, and:
- Change the admin passcode
- Set your league name
- Schedule your first run

Send the URL to your league — everyone can open it on their phone, no login required.

## Local development
```bash
npm install
npm i -g vercel        # if you don't have the CLI
vercel link            # link this folder to your Vercel project
vercel env pull .env.local   # pulls your KV credentials locally
npm run dev
```
Then open http://localhost:3000

## Notes
- **Admin passcode** is a lightweight deterrent, not real security — anyone with the passcode (or who guesses `0000` before you change it) can access admin actions. Fine for a casual league, don't rely on it for anything sensitive.
- **Cross-device sync**: the app polls every 6 seconds and also refreshes when you switch back to the tab, so RSVPs/scores from other people's phones show up without a manual refresh.
- **Voting** ("Shuffle" vs "Series") is limited to one vote per device via a random ID stored in that browser's local storage — clearing browser data or using a different browser counts as a new device.
- All data lives in Vercel KV. To wipe everything, use the "Danger zone" reset in the Admin tab, or delete keys directly from the Vercel Storage dashboard.
