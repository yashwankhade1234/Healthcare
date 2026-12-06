# Publish a demo on Render

This project has a Render Blueprint in `render.yaml`. It deploys the Node server, keeps SQLite on a persistent disk, binds to Render's host and port, and checks `/api/health`.

## Before deploying

- Treat this as a prototype only. Do not enter real patient information or upload real prescriptions. This app has no OTP verification, clinician-license verification, or healthcare compliance review.
- Create a private GitHub repository and upload the **contents of this `Prototype` folder** at the repository root. Do not upload `.env`, `data/*.sqlite3`, API keys, or patient data.
- In Render, choose **New → Blueprint**, connect the repository, and review the service before applying it. Render will ask for `HOSPITAL_SIGNUP_CODE` and `GEMINI_TRANSLATION_API_KEY`; set a new private hospital code and optionally provide your Gemini key. Keep both values private.
- The Blueprint uses a paid Starter web service and a 1 GB persistent disk so accounts survive restarts. Check Render’s current pricing before creating it because plan and storage charges can change. A free Render web service does not provide persistent disk storage.

After deployment, Render provides an HTTPS `onrender.com` URL. Open `/` on that domain. Check `/api/health` if the service does not load. Do not mount the disk over `/data`; that folder contains bundled learning content. The configured mount is `/opt/render/project/src/storage` and SQLite is at `/opt/render/project/src/storage/healthcare.sqlite3`.

For real users or medical records, replace the SQLite demo storage with a managed production database and complete privacy, security, backup, clinical-content, and regulatory reviews before launch.
