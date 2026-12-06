# HealthCare+ prototype

## Start on Windows

1. Extract the project.
2. Double-click `Start-HealthCare.bat`. It creates `.env` from `.env.example` when needed, starts the server, and opens the actual server URL in your browser. Keep its terminal open. If you start Node manually, open the exact URL it prints; do not use a static preview or an older port from browser history.

   To create `.env` yourself, open PowerShell in `Prototype` and run:

   ```powershell
   Copy-Item .env.example .env
   ```

3. If using PowerShell, start the server:

   ```powershell
   node .\server.mjs
   ```

4. Open the exact URL printed by the server. If port 8000 is busy, it will try another port.

You do not need `npm install`. If PowerShell blocks `npm.ps1`, use the `node` command above. Keep the server terminal open while using the prototype. Do not open the HTML files directly with `file://`; dashboards, login, appointments, typed prescriptions and camps need the local server.

Patient, doctor and hospital accounts use separate portals and are saved in the local SQLite database under `data/`. There are no pre-created accounts. A hospital registers and signs in first, then its administrator creates, views, deactivates or reactivates doctors linked to that hospital. Patients search for a hospital first and can choose one of its active doctors. Hospital registration requires `HOSPITAL_SIGNUP_CODE`; doctor accounts can only be created from the signed-in hospital dashboard. The local starter hospital code is in `.env.example`.

This is a demonstration prototype, not a production medical-record service. The only external API configured here is language translation. SMS/OTP, online payment processing and doctor licence verification are not connected; they require external providers and configuration. In Terminal, open the exact URL printed by the server and keep the server window open; do not use a static preview or `file://` URL.

## Language translation

The homepage and Sanitation & Waste Management page include built-in English, Marathi and Hindi text. Other public learning pages and Medical Camps use the server-side translation API. Open `.env` and add your OpenRouter key:

```text
OPENROUTER_API_KEY=your_openrouter_key_here
TRANSLATION_PROVIDER=auto
OPENROUTER_TRANSLATION_MODEL=openrouter/free
```

Save `.env` and restart `node .\server.mjs`. For a hosted deployment, add `OPENROUTER_API_KEY` in the hosting dashboard and redeploy. Never put the key in HTML/JavaScript or commit it to GitHub. The `openrouter/free` model router selects from currently available free models; free model availability and rate limits can change. Open `/api/health` and check `translationConfigured: true` to confirm the server loaded a key, and check `translationProvider` and `translationModel` to see which provider/model it selected. This only confirms configuration; the first translation request confirms provider access. Translated text is cached to reduce API calls. Review translated health information against its official source or ask a clinician. See [OpenRouter API docs](https://openrouter.ai/docs/api/api-reference/chat/send-chat-completion-request) and [free models](https://openrouter.ai/collections/free-models).
