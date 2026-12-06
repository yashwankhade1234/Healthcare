# HealthCare+ prototype backend

## Local setup

1. Install Node.js 24 or newer.
2. Open PowerShell in the `Prototype` folder.
3. Start with `node .\server.mjs` or double-click `Start-HealthCare.bat`.
4. Open the exact URL printed by the server and keep its terminal open.

The app uses Node's built-in HTTP server and SQLite module; it does not need `npm install`. The database is created at `data/healthcare.sqlite3`. Back it up before moving or replacing the project. Do not open the HTML files through `file://` or a static preview because those cannot serve the API.

## Main data flows

- Patients create their own accounts and can search hospitals, choose a hospital's active doctor, book a date/time slot, register for a camp, and view their appointments, typed prescriptions and camp registrations.
- A hospital administrator registers the hospital first. The administrator creates and manages doctor accounts linked to that hospital.
- Hospital administrators create camp listings and select an active doctor responsible for each camp. Patients register from the public Medical Camps page. Registration counts and remaining seats are calculated from active registrations and appear in the hospital portal.
- Doctors see appointments assigned to their account by date and time. Opening a visit shows patient details and visit history. The doctor types vitals, diagnosis, medicines, advice and follow-up details directly into the prescription form. Saving stores the prescription in SQLite and makes it available to the patient in Medical Records. The doctor can print it and mark the appointment done after saving.
- The current prototype does not upload prescription PDFs or other files, send SMS/OTP codes, verify doctor licences, or process online payments. Payment choices are saved as preferences only and are labelled Demo in the patient portal. SMS/OTP, online payments and licence verification need external providers and configuration; they are not connected in this prototype.
- Appointment reminders can optionally be delivered by a server-side webhook. Set `SMS_PROVIDER_URL` and/or `EMAIL_PROVIDER_URL` to a provider adapter endpoint, and the corresponding `*_API_KEY` if it requires bearer-token authentication. The endpoint receives a POST JSON object `{ "to": "recipient", "message": "...", "appointmentId": "...", "channel": "sms|email" }`. The server sends a reminder for confirmed appointments one day before the visit, retries failed deliveries on its 15-minute check, and records successful sends in `appointment_reminders`. The provider endpoint should forward the message through the SMS/email service. No provider call happens while the URL is unset.
- Patient, doctor and hospital records share the same local SQLite database, with separate role-specific sessions and server-side access checks. This is a demonstration prototype, not a production clinical-record service.

## Configuration and security

Copy `.env.example` to `.env` if `.env` is missing. Hospital signup requires `HOSPITAL_SIGNUP_CODE`; use the value configured in `.env` or in the hosting environment. The local starter value is in `.env.example`. It gates signup but does not verify that a hospital is genuine. A professional registration ID is also self-reported and is not licence verification.

Translation keys remain server-side. For OpenRouter, set `OPENROUTER_API_KEY` and optionally `OPENROUTER_TRANSLATION_MODEL=openrouter/free`. For Gemini, set `GEMINI_TRANSLATION_API_KEY` and optionally `GEMINI_TRANSLATION_MODEL`. Restart the server after local `.env` changes; hosted settings require a redeploy. Translation provider rate limits and availability can affect AI translations. The `/api/health` endpoint reports configuration status without returning keys.

The server prevents static access to `.env` and SQLite files, hashes passwords, stores only hashed session tokens, uses role-scoped HTTP-only cookies and parameterized SQL queries. Do not publish real patient information in a public deployment. A production service needs managed database backups, HTTPS, verified provider onboarding, audit logging, privacy review and operational security controls.
