# Vercel var deploy kara

1. Project la GitHub var upload kara (Prototype folder chya *contents* repo root la) kinva Vercel CLI vapra: `npx vercel --prod` (Prototype folder madhun).
2. Vercel madhe **Add New → Project** → repo select kara. Framework Preset: **Other**. Build Command / Output Directory rikame theva.
3. **Settings → Environment Variables** madhe add kara:
   - `HOSPITAL_SIGNUP_CODE` (compulsory, hospital signup sathi)
   - `OPENROUTER_API_KEY` kinva `GEMINI_TRANSLATION_API_KEY` (optional, translation sathi)
4. Deploy kara. Test: `https://<your-app>.vercel.app/api/health`

## Important limitation
Vercel serverless var SQLite data **persistent nasto**. Database `/tmp` madhe chalto, tyamule new accounts/appointments restart kinva new instance var jatat. Fakt demo sathi theek aahe.
Kayam data pahije asel tar Turso / Neon / Supabase vaprava (code async karava lagel) kinva Render (DEPLOY-RENDER.md) vapra.

`data/healthcare.sqlite3` GitHub var jaat nahi (.gitignore), tyamule GitHub deploy madhe demo data nasel, empty database tayar hoil. Demo data hava asel tar CLI ne deploy kara.
