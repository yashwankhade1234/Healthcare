import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";

const baseDir = path.dirname(fileURLToPath(import.meta.url));
function loadEnv() {
  const file = path.join(baseDir, ".env");
  if (!fs.existsSync(file)) return;
  for (const raw of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#") || !line.includes("=")) continue;
    const index = line.indexOf("=");
    const key = line.slice(0, index).trim();
    const value = line.slice(index + 1).trim().replace(/^['"]|['"]$/g, "");
    process.env[key] ??= value;
  }
}
loadEnv();
const host = process.env.HOST || "127.0.0.1";
const port = Number(process.env.PORT || 8000);
const onVercel = Boolean(process.env.VERCEL);
const dbFile = onVercel ? "/tmp/healthcare.sqlite3" : path.resolve(baseDir, process.env.DB_PATH || "data/healthcare.sqlite3");
if (onVercel && !fs.existsSync(dbFile)) {
  // Vercel's filesystem is read-only except /tmp, so copy the bundled seed database there on cold start.
  const seedFile = path.join(baseDir, "data", "healthcare.sqlite3");
  try { if (fs.existsSync(seedFile)) fs.copyFileSync(seedFile, dbFile); } catch (copyError) { console.error("Could not copy seed database", copyError); }
}
const sessionHours = Number(process.env.SESSION_HOURS || 168);
const hospitalSignupCode = process.env.HOSPITAL_SIGNUP_CODE || (process.env.NODE_ENV === "production" ? "" : "HCP-HOSPITAL-LOCAL-2026");
const secureCookieFlag = process.env.NODE_ENV === "production" ? "; Secure" : "";
const reminderProviders = [
  { channel: "sms", url: process.env.SMS_PROVIDER_URL || "", key: process.env.SMS_PROVIDER_API_KEY || "" },
  { channel: "email", url: process.env.EMAIL_PROVIDER_URL || "", key: process.env.EMAIL_PROVIDER_API_KEY || "" }
].map(provider => ({ ...provider, url: String(provider.url).trim() })).filter(provider => provider.url);
const translationKeys = [process.env.OPENROUTER_API_KEY, process.env.GEMINI_TRANSLATION_API_KEY]
  .map(value => String(value || "").trim())
  .filter(Boolean);
const detectedOpenRouterKey = translationKeys.find(value => /^sk-or-v1-/i.test(value)) || "";
const requestedTranslationProvider = String(process.env.TRANSLATION_PROVIDER || "auto").trim().toLowerCase();
const translationProvider = requestedTranslationProvider === "openrouter" || (requestedTranslationProvider !== "gemini" && (!!process.env.OPENROUTER_API_KEY?.trim() || !!detectedOpenRouterKey)) ? "openrouter" : "gemini";
const openRouterTranslationKey = String(process.env.OPENROUTER_API_KEY || detectedOpenRouterKey || "").trim();
const geminiTranslationKey = String(process.env.GEMINI_TRANSLATION_API_KEY || "").trim();
const openRouterTranslationModel = process.env.OPENROUTER_TRANSLATION_MODEL || process.env.OPENROUTER_MODEL || "openrouter/free";
const geminiTranslationModel = process.env.GEMINI_TRANSLATION_MODEL || "gemini-3.8-flash";
const translationProviders = (translationProvider === "gemini" ? ["gemini", "openrouter"] : ["openrouter", "gemini"])
  .filter(provider => provider === "openrouter" ? Boolean(openRouterTranslationKey) : Boolean(geminiTranslationKey));
const cookieName = "healthcare_session";
const patientCookieName = "healthcare_patient_session";
const doctorCookieName = "healthcare_doctor_session";
const hospitalCookieName = "healthcare_hospital_session";
const slotCapacity = 10;
const appointmentTimeSlots=["10:00 AM – 10:30 AM","10:30 AM – 11:00 AM","11:00 AM – 11:30 AM","11:30 AM – 12:00 PM","12:00 PM – 12:30 PM","04:00 PM – 04:30 PM","04:30 PM – 05:00 PM"];
fs.mkdirSync(path.dirname(dbFile), { recursive: true });
const db = new DatabaseSync(dbFile);
db.exec("PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL;");
db.exec(`
CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY AUTOINCREMENT,role TEXT NOT NULL CHECK(role IN ('patient','doctor')),name TEXT NOT NULL,email TEXT NOT NULL UNIQUE COLLATE NOCASE,username TEXT NOT NULL UNIQUE COLLATE NOCASE,phone TEXT NOT NULL DEFAULT '',city TEXT NOT NULL DEFAULT '',salt TEXT NOT NULL,password_hash TEXT NOT NULL,created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS hospitals(id TEXT PRIMARY KEY,name TEXT NOT NULL,area TEXT NOT NULL,address TEXT NOT NULL,specialties TEXT NOT NULL,rating TEXT NOT NULL,hours TEXT NOT NULL,phone TEXT NOT NULL,district TEXT NOT NULL DEFAULT '',pincode TEXT NOT NULL DEFAULT '');
CREATE TABLE IF NOT EXISTS doctors(id TEXT PRIMARY KEY,user_id INTEGER UNIQUE NOT NULL REFERENCES users(id) ON DELETE CASCADE,hospital_id TEXT NOT NULL REFERENCES hospitals(id),specialty TEXT NOT NULL,qualification TEXT NOT NULL,experience TEXT NOT NULL,fee INTEGER NOT NULL,days TEXT NOT NULL,registration_id TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS sessions(token_hash TEXT PRIMARY KEY,user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,expires_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS hospital_accounts(id INTEGER PRIMARY KEY AUTOINCREMENT,hospital_id TEXT NOT NULL UNIQUE REFERENCES hospitals(id) ON DELETE CASCADE,name TEXT NOT NULL,email TEXT NOT NULL UNIQUE COLLATE NOCASE,username TEXT NOT NULL UNIQUE COLLATE NOCASE,phone TEXT NOT NULL DEFAULT '',salt TEXT NOT NULL,password_hash TEXT NOT NULL,created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS hospital_sessions(token_hash TEXT PRIMARY KEY,account_id INTEGER NOT NULL REFERENCES hospital_accounts(id) ON DELETE CASCADE,expires_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS camps(id TEXT PRIMARY KEY,doctor_id TEXT NOT NULL REFERENCES doctors(id),name TEXT NOT NULL,category TEXT NOT NULL,organizer TEXT NOT NULL,city TEXT NOT NULL,district TEXT NOT NULL,state TEXT NOT NULL,date TEXT NOT NULL,time TEXT NOT NULL,address TEXT NOT NULL,seats INTEGER NOT NULL,services TEXT NOT NULL,description TEXT NOT NULL,created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS appointments(id TEXT PRIMARY KEY,patient_id INTEGER NOT NULL REFERENCES users(id),doctor_id TEXT NOT NULL REFERENCES doctors(id),hospital_id TEXT NOT NULL REFERENCES hospitals(id),patient_for TEXT NOT NULL,visit_date TEXT NOT NULL,visit_time TEXT NOT NULL,fee INTEGER NOT NULL,payment_method TEXT NOT NULL,status TEXT NOT NULL CHECK(status IN ('confirmed','waiting','completed','cancelled')),token INTEGER,waiting_number INTEGER,created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS medical_records(id TEXT PRIMARY KEY,patient_id INTEGER NOT NULL REFERENCES users(id),doctor_id TEXT NOT NULL REFERENCES doctors(id),appointment_id TEXT REFERENCES appointments(id),hospital_id TEXT NOT NULL REFERENCES hospitals(id),title TEXT NOT NULL,record_type TEXT NOT NULL,file_name TEXT NOT NULL,mime_type TEXT NOT NULL,file_data BLOB NOT NULL,notes TEXT NOT NULL DEFAULT '',created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS prescriptions(id TEXT PRIMARY KEY,patient_id INTEGER NOT NULL REFERENCES users(id),doctor_id TEXT NOT NULL REFERENCES doctors(id),appointment_id TEXT NOT NULL UNIQUE REFERENCES appointments(id),hospital_id TEXT NOT NULL REFERENCES hospitals(id),symptoms TEXT NOT NULL DEFAULT '',diagnosis TEXT NOT NULL, blood_pressure TEXT NOT NULL DEFAULT '',pulse TEXT NOT NULL DEFAULT '',temperature TEXT NOT NULL DEFAULT '',weight TEXT NOT NULL DEFAULT '',height TEXT NOT NULL DEFAULT '',medicines TEXT NOT NULL DEFAULT '[]',advice TEXT NOT NULL DEFAULT '',follow_up_date TEXT NOT NULL DEFAULT '',created_at TEXT NOT NULL,updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS camp_registrations(id TEXT PRIMARY KEY,camp_id TEXT NOT NULL REFERENCES camps(id),patient_id INTEGER NOT NULL REFERENCES users(id),attendees INTEGER NOT NULL DEFAULT 1,status TEXT NOT NULL CHECK(status IN ('registered','cancelled')),created_at TEXT NOT NULL,UNIQUE(camp_id,patient_id));
CREATE INDEX IF NOT EXISTS appointments_doctor_slot ON appointments(doctor_id,visit_date,visit_time,status);
CREATE INDEX IF NOT EXISTS appointments_patient ON appointments(patient_id,visit_date);
CREATE INDEX IF NOT EXISTS camps_city_date ON camps(city,date);
CREATE INDEX IF NOT EXISTS medical_records_patient ON medical_records(patient_id,created_at);
CREATE INDEX IF NOT EXISTS prescriptions_patient_date ON prescriptions(patient_id,created_at);
CREATE INDEX IF NOT EXISTS prescriptions_hospital_patient ON prescriptions(hospital_id,patient_id,created_at);
CREATE INDEX IF NOT EXISTS camp_registrations_by_camp ON camp_registrations(camp_id,status);
CREATE UNIQUE INDEX IF NOT EXISTS doctors_registration_id ON doctors(registration_id COLLATE NOCASE);
`);

const run = (sql, ...args) => db.prepare(sql).run(...args);
const get = (sql, ...args) => db.prepare(sql).get(...args);
const all = (sql, ...args) => db.prepare(sql).all(...args);
const translationCache = new Map();
const translationRate = new Map();
function checkTranslationRate(ip){
  const now=Date.now(),windowMs=60_000,limit=90;let state=translationRate.get(ip);
  if(!state||now-state.start>=windowMs)state={start:now,count:0};
  state.count++;translationRate.set(ip,state);
  if(translationRate.size>500)for(const [key,value] of translationRate)if(now-value.start>=windowMs)translationRate.delete(key);
  return state.count<=limit;
}
function rememberTranslation(key,value){translationCache.delete(key);translationCache.set(key,value);if(translationCache.size>10000)translationCache.delete(translationCache.keys().next().value);}
async function translateWithGemini(texts,targetLanguage,apiKey=geminiTranslationKey,model=geminiTranslationModel){
  const languageName=targetLanguage==="mr"?"Marathi":"Hindi";
  const prompt=`Translate each string in the JSON array into ${languageName}. Return only a JSON object with one key, "translations", whose value is an array of strings in exactly the same order and length. Preserve the meaning, numbers, names, URLs, medical cautions, and reading level. Do not add medical advice or facts. Keep English medical terms in parentheses when that helps comprehension. Source text: ${JSON.stringify(texts)}`;
  let response,body;
  for(let attempt=0;attempt<3;attempt++){
    const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),20_000);
    try{
      response=await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,{
        method:"POST",signal:controller.signal,headers:{"Content-Type":"application/json","x-goog-api-key":apiKey},
        body:JSON.stringify({contents:[{parts:[{text:prompt}]}],generationConfig:{responseMimeType:"application/json",temperature:0.1,maxOutputTokens:8192}})
      });
      const raw=await response.text();try{body=JSON.parse(raw);}catch{body=null;}
    }catch(error){
      if(error.name==="AbortError")throw Object.assign(new Error("Translation service timed out. The original text is still available; try again."),{status:504,code:"GEMINI_TIMEOUT"});
      throw Object.assign(new Error("Could not reach Google AI Studio. Check the server's internet connection and try again."),{status:503,code:"GEMINI_UNREACHABLE"});
    }finally{clearTimeout(timer);}
    if(response.status!==503||attempt===2)break;
    const retryAfter=Number(response.headers.get("retry-after"));
    const waitMs=Number.isFinite(retryAfter)&&retryAfter>0?Math.min(4000,retryAfter*1000):900*(attempt+1);
    await new Promise(resolve=>setTimeout(resolve,waitMs));
  }
  if(!response.ok){
    if(response.status===429)throw Object.assign(new Error("Google AI Studio quota or rate limit reached. Wait for the quota window to reset or use a Gemini API key with available quota. The original text remains available."),{status:429,code:"GEMINI_QUOTA"});
    if(response.status===401||response.status===403)throw Object.assign(new Error("Gemini translation key is invalid or does not have API access. Check GEMINI_TRANSLATION_API_KEY in .env."),{status:502,code:"GEMINI_AUTH"});
    const providerMessage=String(body?.error?.message||"").replace(/\s+/g," ").slice(0,240);
    if(response.status===503)throw Object.assign(new Error(`Google AI Studio is still busy after automatic retries.${providerMessage?` Provider: ${providerMessage}`:""} The original text remains available; wait briefly and try again.`),{status:503,code:"GEMINI_BUSY"});
    if(response.status===404)throw Object.assign(new Error(`Gemini model "${model}" is unavailable to this key. Check GEMINI_TRANSLATION_MODEL in .env.${providerMessage?` Provider: ${providerMessage}`:""}`),{status:502,code:"GEMINI_MODEL"});
    throw Object.assign(new Error(`Google translation request failed (HTTP ${response.status}).${providerMessage?` Provider: ${providerMessage}`:""} The original text remains available.`),{status:502,code:"GEMINI_HTTP"});
  }
  const generated=(body?.candidates?.[0]?.content?.parts||[]).map(part=>part.text||"").join("").trim();
  let parsed;try{parsed=JSON.parse(generated.replace(/^```(?:json)?\s*|\s*```$/g,""));}catch{throw Object.assign(new Error("Translation service returned an unreadable response. Switch to English or try again."),{status:502,code:"GEMINI_BAD_RESPONSE"});}
  const translations=parsed?.translations;
  if(!Array.isArray(translations)||translations.length!==texts.length||translations.some(item=>typeof item!=="string"||!item.trim()))throw Object.assign(new Error("Translation service returned incomplete text. Switch to English or try again."),{status:502,code:"GEMINI_BAD_RESPONSE"});
  return translations.map(item=>item.trim());
}
async function translateWithOpenRouter(texts,targetLanguage,apiKey=openRouterTranslationKey,model=openRouterTranslationModel,formatRetries=1){
  const languageName=targetLanguage==="mr"?"Marathi":"Hindi";
  const languageRule=targetLanguage==="mr"
    ?"Use natural Marathi used in Maharashtra, not Hindi. Prefer Marathi wording such as आरोग्य (not स्वास्थ्य), रुग्णालय (not अस्पताल), रुग्ण (not मरीज), साठी (not के लिए), आहे/आहेत/करा (not है/हैं/करें)."
    :"Use natural standard Hindi, not Marathi. Prefer Hindi wording such as स्वास्थ्य, अस्पताल, मरीज, के लिए, है/हैं/करें; do not use Marathi-only forms such as रुग्णालय, रुग्ण, साठी or आहे.";
  const prompt=`Translate every string completely into natural ${languageName} (${targetLanguage==="mr"?"मराठी":"हिन्दी"}). ${languageRule} Each input must have one output in the same order. Do not leave ordinary English words or sentences untranslated. Keep only proper names, product names, URLs and standard abbreviations in English. Translate medical terms, and when useful put the English term in parentheses after its translation. Preserve meaning, numbers, cautions and reading level; add no facts. Return only JSON with exactly one key, "translations", containing exactly ${texts.length} strings. Source JSON array: ${JSON.stringify(texts)}`;
  let response,body;
  for(let attempt=0;attempt<3;attempt++){
    const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),55_000);
    try{
      response=await fetch("https://openrouter.ai/api/v1/chat/completions",{
        method:"POST",signal:controller.signal,
        headers:{"Content-Type":"application/json",Authorization:`Bearer ${apiKey}`,"X-Title":"HealthCare+"},
        body:JSON.stringify({model,messages:[{role:"user",content:prompt}],temperature:0.1,max_tokens:4096,response_format:{type:"json_object"}})
      });
      const raw=await response.text();try{body=JSON.parse(raw);}catch{body=null;}
    }catch(error){
      if(error.name==="AbortError")throw Object.assign(new Error("OpenRouter translation request timed out. Original text is still shown; try again."),{status:504,code:"TRANSLATION_TIMEOUT"});
      throw Object.assign(new Error("Could not reach OpenRouter. Check the server's internet connection and try again."),{status:503,code:"TRANSLATION_BUSY"});
    }finally{clearTimeout(timer);}
    if(response.status!==503||attempt===2)break;
    const retryAfter=Number(response.headers.get("retry-after"));
    const waitMs=Number.isFinite(retryAfter)&&retryAfter>0?Math.min(4000,retryAfter*1000):900*(attempt+1);
    await new Promise(resolve=>setTimeout(resolve,waitMs));
  }
  if(!response.ok){
    const providerMessage=String(body?.error?.message||body?.message||"").replace(/\s+/g," ").slice(0,240);
    if(response.status===401||response.status===403)throw Object.assign(new Error(`OpenRouter API key was rejected. Check OPENROUTER_API_KEY in the server environment.${providerMessage?` Provider: ${providerMessage}`:""}`),{status:502,code:"TRANSLATION_AUTH"});
    if(response.status===402)throw Object.assign(new Error(`OpenRouter reports that this request needs credits or an eligible free model.${providerMessage?` Provider: ${providerMessage}`:""}`),{status:402,code:"TRANSLATION_CREDITS"});
    if(response.status===429)throw Object.assign(new Error(`OpenRouter or the selected model is rate limited. Wait and retry.${providerMessage?` Provider: ${providerMessage}`:""}`),{status:429,code:"TRANSLATION_QUOTA"});
    if(response.status===404)throw Object.assign(new Error(`OpenRouter model "${model}" was not found or is unavailable. Check OPENROUTER_TRANSLATION_MODEL.${providerMessage?` Provider: ${providerMessage}`:""}`),{status:502,code:"TRANSLATION_MODEL"});
    if(response.status>=500)throw Object.assign(new Error(`OpenRouter is temporarily unavailable (HTTP ${response.status}). Wait briefly and try again.${providerMessage?` Provider: ${providerMessage}`:""}`),{status:503,code:"TRANSLATION_BUSY"});
    throw Object.assign(new Error(`OpenRouter request failed (HTTP ${response.status}).${providerMessage?` Provider: ${providerMessage}`:""}`),{status:502,code:"TRANSLATION_ERROR"});
  }
  const content=body?.choices?.[0]?.message?.content;
  const generated=(Array.isArray(content)?content.map(part=>typeof part==="string"?part:part?.text||"").join(""):String(content||"")).trim();
  const clean=generated.replace(/^```(?:json)?\s*|\s*```$/gi,"").trim();
  let parsed;
  try{parsed=JSON.parse(clean);}catch{}
  if(!parsed){
    for(const [open,close] of [["{","}"],["[","]"]]){
      const start=clean.indexOf(open);let depth=0,inString=false,escaped=false,end=-1;
      if(start<0)continue;
      for(let i=start;i<clean.length;i++){
        const char=clean[i];
        if(inString){if(escaped)escaped=false;else if(char==="\\")escaped=true;else if(char==='"')inString=false;continue;}
        if(char==='"'){inString=true;continue;}
        if(char===open)depth++;else if(char===close&&--depth===0){end=i+1;break;}
      }
      if(end>start)try{parsed=JSON.parse(clean.slice(start,end));}catch{}
      if(parsed)break;
    }
  }
  const translations=Array.isArray(parsed)?parsed:parsed?.translations;
  const validTranslations=Array.isArray(translations)&&translations.length===texts.length&&translations.every(item=>typeof item==="string"&&item.trim());
  if(!validTranslations&&formatRetries>0)return translateWithOpenRouter(texts,targetLanguage,apiKey,model,formatRetries-1);
  if(!validTranslations)throw Object.assign(new Error("OpenRouter did not return a complete, readable translation response after retry. The original text is still shown; try again later."),{status:502,code:"TRANSLATION_BAD_RESPONSE"});
  return translations.map(item=>item.trim());
}
function ensureColumn(table, column, definition) {
  const existing = db.prepare(`PRAGMA table_info(${table})`).all().some(item => item.name === column);
  if (!existing) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
}
for (const [column, definition] of [["birth_date","TEXT NOT NULL DEFAULT ''"],["gender","TEXT NOT NULL DEFAULT ''"],["blood_group","TEXT NOT NULL DEFAULT ''"],["address","TEXT NOT NULL DEFAULT ''"],["emergency_contact","TEXT NOT NULL DEFAULT ''"],["allergies","TEXT NOT NULL DEFAULT ''"],["conditions","TEXT NOT NULL DEFAULT ''"]]) ensureColumn("users",column,definition);
ensureColumn("hospitals","state","TEXT NOT NULL DEFAULT ''");
ensureColumn("hospitals","district","TEXT NOT NULL DEFAULT ''");
ensureColumn("hospitals","pincode","TEXT NOT NULL DEFAULT ''");
ensureColumn("doctors","active","INTEGER NOT NULL DEFAULT 1");
for (const [column, definition] of [["max_patients","INTEGER NOT NULL DEFAULT 10"],["languages","TEXT NOT NULL DEFAULT '[]'"],["availability_days","TEXT NOT NULL DEFAULT '[]'"],["leave_dates","TEXT NOT NULL DEFAULT '[]'"]]) ensureColumn("doctors",column,definition);
ensureColumn("camps","topic_id","TEXT NOT NULL DEFAULT ''");
ensureColumn("appointments","workflow_status","TEXT NOT NULL DEFAULT ''");
ensureColumn("prescriptions","shared_topic_id","TEXT NOT NULL DEFAULT ''");
run("UPDATE appointments SET workflow_status=CASE status WHEN 'waiting' THEN 'pending' ELSE status END WHERE workflow_status=''");
db.exec(["CREATE TABLE IF NOT EXISTS family_members(id TEXT PRIMARY KEY,user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,name TEXT NOT NULL,relationship TEXT NOT NULL DEFAULT 'Family',birth_date TEXT NOT NULL DEFAULT '',created_at TEXT NOT NULL)","CREATE INDEX IF NOT EXISTS family_members_user ON family_members(user_id,name)","CREATE TABLE IF NOT EXISTS appointment_reviews(id TEXT PRIMARY KEY,appointment_id TEXT NOT NULL UNIQUE REFERENCES appointments(id) ON DELETE CASCADE,patient_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,doctor_id TEXT NOT NULL REFERENCES doctors(id),hospital_id TEXT NOT NULL REFERENCES hospitals(id),rating INTEGER NOT NULL CHECK(rating BETWEEN 1 AND 5),comment TEXT NOT NULL DEFAULT '',created_at TEXT NOT NULL)","CREATE INDEX IF NOT EXISTS reviews_doctor ON appointment_reviews(doctor_id,rating)","CREATE INDEX IF NOT EXISTS reviews_hospital ON appointment_reviews(hospital_id,rating)","CREATE TABLE IF NOT EXISTS doctor_leave_requests(id TEXT PRIMARY KEY,doctor_id TEXT NOT NULL REFERENCES doctors(id) ON DELETE CASCADE,leave_date TEXT NOT NULL,reason TEXT NOT NULL DEFAULT '',status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected')),created_at TEXT NOT NULL,reviewed_at TEXT NOT NULL DEFAULT '')","CREATE INDEX IF NOT EXISTS leave_requests_doctor_date ON doctor_leave_requests(doctor_id,leave_date,status)","CREATE TABLE IF NOT EXISTS appointment_reminders(id INTEGER PRIMARY KEY AUTOINCREMENT,appointment_id TEXT NOT NULL REFERENCES appointments(id) ON DELETE CASCADE,channel TEXT NOT NULL,reminder_date TEXT NOT NULL,sent_at TEXT NOT NULL,UNIQUE(appointment_id,channel,reminder_date))"].join(";\n"));
const nowIso = () => new Date().toISOString();
const APP_TIME_ZONE = "Asia/Kolkata";
const todayIso = () => {
  const parts = new Intl.DateTimeFormat("en-CA", {timeZone:APP_TIME_ZONE,year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(new Date());
  const part = type => parts.find(item => item.type === type)?.value || "";
  return `${part("year")}-${part("month")}-${part("day")}`;
};
const isValidIsoDate = value => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ""))) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0,10) === value;
};
const dateAfterDaysIso = days => {
  const date = new Date(`${todayIso()}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0,10);
};
let reminderDispatchActive = false;
async function dispatchAppointmentReminders() {
  if (!reminderProviders.length || reminderDispatchActive) return;
  reminderDispatchActive = true;
  try {
    const reminderDate = dateAfterDaysIso(1);
    const upcoming = all("SELECT a.id,a.visit_date,a.visit_time,u.phone patient_phone,u.email patient_email,du.name doctor_name,h.name hospital_name FROM appointments a JOIN users u ON u.id=a.patient_id JOIN doctors d ON d.id=a.doctor_id JOIN users du ON du.id=d.user_id JOIN hospitals h ON h.id=a.hospital_id WHERE a.visit_date=? AND COALESCE(NULLIF(a.workflow_status,''),a.status)='confirmed'", reminderDate);
    for (const appointment of upcoming) {
      for (const provider of reminderProviders) {
        const recipient = provider.channel === "sms" ? appointment.patient_phone : appointment.patient_email;
        if (!recipient || get("SELECT id FROM appointment_reminders WHERE appointment_id=? AND channel=? AND reminder_date=?", appointment.id, provider.channel, reminderDate)) continue;
        let endpoint;
        try { endpoint = new URL(provider.url); } catch { continue; }
        if (!['http:', 'https:'].includes(endpoint.protocol)) continue;
        const message = `HealthCare+ appointment reminder: ${appointment.doctor_name} at ${appointment.hospital_name} on ${appointment.visit_date}, ${appointment.visit_time}. Sign in to view or manage your booking.`;
        const headers = { "Content-Type": "application/json" };
        if (provider.key) headers.Authorization = `Bearer ${provider.key}`;
        try {
          const response = await fetch(endpoint, { method: "POST", headers, body: JSON.stringify({ to: recipient, message, appointmentId: appointment.id, channel: provider.channel }), signal: AbortSignal.timeout(8000) });
          if (!response.ok) continue;
          run("INSERT OR IGNORE INTO appointment_reminders(appointment_id,channel,reminder_date,sent_at) VALUES(?,?,?,?)", appointment.id, provider.channel, reminderDate, nowIso());
        } catch { /* Provider retries on the next scheduler pass; keep patient data and credentials out of logs. */ }
      }
    }
  } finally {
    reminderDispatchActive = false;
  }
}
const sha = value => crypto.createHash("sha256").update(value).digest("hex");
const hashPassword = password => {
  const salt = crypto.randomBytes(16).toString("hex");
  const digest = crypto.pbkdf2Sync(password, salt, 310_000, 32, "sha256").toString("hex");
  return { salt, digest };
};
const verifyPassword = (password, salt, digest) => crypto.timingSafeEqual(Buffer.from(crypto.pbkdf2Sync(password, salt, 310_000, 32, "sha256").toString("hex")), Buffer.from(digest));
function json(res,status,data,extra={}) {
  const body=Buffer.from(JSON.stringify(data));
  res.writeHead(status,{"Content-Type":"application/json; charset=utf-8","Content-Length":body.length,"Cache-Control":"no-store",...extra});res.end(body);
}
function error(res,message,status=400){json(res,status,{error:message});}
async function bodyJson(req,maxBytes=128_000){const chunks=[];let size=0;for await(const chunk of req){size+=chunk.length;if(size>maxBytes)throw Object.assign(new Error("Request body is too large."),{status:413});chunks.push(chunk);}if(!size)return {};try{return JSON.parse(Buffer.concat(chunks).toString("utf8"));}catch{throw Object.assign(new Error("Request body must contain valid JSON."),{status:400});}}
function requestPortal(req){const portal=String(req.headers["x-healthcare-portal"]||"").toLowerCase();return ["patient","doctor","hospital"].includes(portal)?portal:"";}
function cookieValue(req,name){const match=(req.headers.cookie||"").match(new RegExp(`(?:^|;\\s*)${name}=([^;]+)`));return match?.[1]||"";}
function userForSessionToken(token){return token?get("SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>?",sha(token),Math.floor(Date.now()/1000))||null:null;}
function currentUser(req){
  const portal=requestPortal(req);if(portal==="hospital")return null;
  const preferred=portal==="doctor"?doctorCookieName:portal==="patient"?patientCookieName:"";
  const names=preferred?[preferred,cookieName]:[cookieName,patientCookieName,doctorCookieName];
  for(const name of names){const user=userForSessionToken(cookieValue(req,name));if(user&&(!portal||user.role===portal))return user;}
  return null;
}
function currentHospital(req){const cookie=(req.headers.cookie||"").match(new RegExp(`(?:^|;\\s*)${hospitalCookieName}=([^;]+)`));if(!cookie)return null;return get("SELECT a.*,h.name hospital_name,h.area,h.district,h.state,h.pincode,h.address,h.phone hospital_phone,h.specialties,h.hours,h.rating FROM hospital_sessions s JOIN hospital_accounts a ON a.id=s.account_id JOIN hospitals h ON h.id=a.hospital_id WHERE s.token_hash=? AND s.expires_at>?",sha(cookie[1]),Math.floor(Date.now()/1000))||null;}
function publicUser(user){return {id:user.id,role:user.role,name:user.name,email:user.email,username:user.username,phone:user.phone,city:user.city,birthDate:user.birth_date||"",gender:user.gender||"",bloodGroup:user.blood_group||"",address:user.address||"",emergencyContact:user.emergency_contact||"",allergies:user.allergies||"",conditions:user.conditions||""};}
function requireRole(res,user,role=null){if(!user){error(res,"Please log in to continue.",401);return false;}if(role&&user.role!==role){error(res,"This action is not available for your account role.",403);return false;}if(user.role==="doctor"&&!get("SELECT id FROM doctors WHERE user_id=? AND active=1",user.id)){error(res,"This doctor account is inactive. Contact the hospital administrator.",403);return false;}return true;}
function requireHospital(res,account){if(!account){error(res,"Please sign in with your hospital account.",401);return false;}return true;}
function validInvite(value,expected){const raw=String(value||"").trim();if(raw.length>80)return false;const supplied=Buffer.from(raw.toUpperCase());const configured=Buffer.from(String(expected||"").trim().toUpperCase());return configured.length>0&&supplied.length===configured.length&&crypto.timingSafeEqual(supplied,configured);}
function createDoctorForHospital(payload,hospitalId){
  const name=String(payload.name||"").trim(),email=String(payload.email||"").trim().toLowerCase(),username=String(payload.username||"").trim(),phone=String(payload.phone||"").trim(),password=String(payload.password||""),specialty=String(payload.specialty||"").trim(),qualification=String(payload.qualification||"").trim(),registrationId=String(payload.registrationId||"").trim().toUpperCase(),experience=String(payload.experience||"New profile").trim().slice(0,40),fee=Number(payload.fee||0),maxPatients=Number(payload.maxPatients||10);
  const rawDays=Array.isArray(payload.availabilityDays)?payload.availabilityDays:String(payload.availabilityDays||payload.days||"").split(/[,;]+/);
  const dayNames=["Sun","Mon","Tue","Wed","Thu","Fri","Sat"],availabilityDays=[...new Set(rawDays.map(value=>String(value).trim().slice(0,3)).filter(value=>dayNames.includes(value)))];
  const days=String(payload.days||availabilityDays.join(", ")||"By appointment").trim().slice(0,80);
  const languages=[...new Set((Array.isArray(payload.languages)?payload.languages:String(payload.languages||"").split(/[,;]+/)).map(value=>String(value).trim().slice(0,40)).filter(Boolean))].slice(0,8);
  if(name.length<3||name.length>100||!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)||email.length>160||username.length<4||username.length>60||password.length<10||password.length>128||!specialty||specialty.length>80||qualification.length<2||qualification.length>120||registrationId.length<5||!Number.isFinite(fee)||fee<0||fee>10000||!Number.isInteger(maxPatients)||maxPatients<1||maxPatients>100)throw Object.assign(new Error("Enter valid doctor details, a registration ID, qualification, fee and slot capacity (1–100)."),{status:400});
   if(!/^[0-9+() -]{7,18}$/.test(phone))throw Object.assign(new Error("Enter a valid doctor mobile number."),{status:400});
  if(!/^[A-Z0-9/-]{5,32}$/.test(registrationId))throw Object.assign(new Error("Enter a valid professional registration ID."),{status:400});
  if(get("SELECT id FROM doctors WHERE registration_id=? COLLATE NOCASE",registrationId))throw Object.assign(new Error("That professional registration ID is already in use."),{status:409});
  const {salt,digest}=hashPassword(password),result=run("INSERT INTO users(role,name,email,username,phone,city,salt,password_hash,created_at) VALUES('doctor',?,?,?,?,?,?,?,?)",name,email,username,phone,String(payload.city||"").trim().slice(0,100),salt,digest,nowIso());
  const userId=Number(result.lastInsertRowid),doctorId="D"+crypto.randomBytes(5).toString("hex").toUpperCase(),hospital=get("SELECT specialties FROM hospitals WHERE id=?",hospitalId);if(!hospital)throw Object.assign(new Error("Hospital record not found."),{status:404});
  const specialties=JSON.parse(hospital.specialties||"[]");if(!specialties.includes(specialty))run("UPDATE hospitals SET specialties=? WHERE id=?",JSON.stringify([...specialties,specialty]),hospitalId);
  run("INSERT INTO doctors(id,user_id,hospital_id,specialty,qualification,experience,fee,days,registration_id,active,max_patients,languages,availability_days,leave_dates) VALUES(?,?,?,?,?,?,?,?,?,1,?,?,?,?)",doctorId,userId,hospitalId,specialty,qualification,experience,fee,days,registrationId,maxPatients,JSON.stringify(languages),JSON.stringify(availabilityDays),"[]");
  return {id:doctorId,name,email,username,specialty,qualification,experience,fee,days,registration_id:registrationId,active:1,max_patients:maxPatients,languages,availability_days:availabilityDays,leave_dates:[]};
}
function storedArray(value){try{const parsed=JSON.parse(value||"[]");return Array.isArray(parsed)?parsed:[];}catch{return[];}}
function appointmentRow(row){return {id:row.id,doctorId:row.doctor_id,hospitalId:row.hospital_id,patient:row.patient_for,patient_for:row.patient_for,date:row.visit_date,time:row.visit_time,fee:row.fee,paymentMethod:row.payment_method,paymentStatus:"Not processed",status:row.workflow_status||row.status,legacyStatus:row.status,token:row.token,waitingNumber:row.waiting_number,createdAt:row.created_at,patient_name:row.patient_name,patient_phone:row.patient_phone||"",patient_birth_date:row.patient_birth_date||"",patient_gender:row.patient_gender||"",doctorName:row.doctor_name||"",doctor_name:row.doctor_name||"",hospital_name:row.hospital_name||"",specialty:row.specialty||"",prescription_id:row.prescription_id||"",review_submitted:Boolean(row.review_submitted)};}
function doctorDateAvailability(doctor,date){
  if(!doctor||!isValidIsoDate(date))return {available:false,reason:"Choose a valid date.",slots:[]};
  const dayNames=["Sun","Mon","Tue","Wed","Thu","Fri","Sat"],day=dayNames[new Date(date+"T00:00:00.000Z").getUTCDay()];
  let days=[],leaves=[];try{days=JSON.parse(doctor.availability_days||"[]");}catch{}try{leaves=JSON.parse(doctor.leave_dates||"[]");}catch{}
  const max=Number(doctor.max_patients)||slotCapacity;
  if(leaves.includes(date))return {available:false,reason:"The doctor is on approved leave for this date.",maxPatients:max,slots:appointmentTimeSlots.map(time=>({time,booked:0,remaining:0,full:true,available:false}))};
  if(days.length&&!days.includes(day))return {available:false,reason:"The doctor is not scheduled for this day of the week.",maxPatients:max,slots:appointmentTimeSlots.map(time=>({time,booked:0,remaining:0,full:true,available:false}))};
  const slots=appointmentTimeSlots.map(time=>{const booked=Number(get("SELECT COUNT(*) n FROM appointments WHERE doctor_id=? AND visit_date=? AND visit_time=? AND status IN ('confirmed','waiting')",doctor.id,date,time)?.n||0);const remaining=Math.max(0,max-booked);return {time,booked,remaining,full:remaining===0,available:remaining>0};});
  return {available:slots.some(item=>item.available),reason:slots.some(item=>item.available)?"":"All time slots for this date are full.",maxPatients:max,day,slots};
}
function appointmentTimeSortKey(value){const match=String(value||"").match(/(\d{1,2}):(\d{2})\s*(AM|PM)?/i);if(!match)return Number.MAX_SAFE_INTEGER;let hour=Number(match[1]),minute=Number(match[2]);if(match[3]){const meridiem=match[3].toUpperCase();hour=hour%12+(meridiem==="PM"?12:0);}return hour*60+minute;}
function prescriptionRow(row){return {...row,medicines:JSON.parse(row.medicines||"[]")};}
function campRow(row){const capacity=Number(row.seats)||0,registered=Number(row.registered_count)||0;return {...row,registered_count:registered,available_seats:Math.max(0,capacity-registered),services:JSON.parse(row.services),lat:null,lng:null,image:""};}
function mimeType(file){return ({".html":"text/html; charset=utf-8",".css":"text/css; charset=utf-8",".js":"text/javascript; charset=utf-8",".mjs":"text/javascript; charset=utf-8",".svg":"image/svg+xml",".png":"image/png",".jpg":"image/jpeg",".jpeg":"image/jpeg",".woff2":"font/woff2",".ico":"image/x-icon"})[path.extname(file).toLowerCase()]||"application/octet-stream";}
function serveStatic(req,res,pathname){
  let decoded;try{decoded=decodeURIComponent(pathname);}catch{return error(res,"Not found",404);}
  const relative=decoded==="/"?"index.html":decoded.replace(/^\/+/,"");
  if(relative.split(/[\\/]/).some(part=>part===".env"||part===".git"||part==="__pycache__")||/\.sqlite3(?:-(?:wal|shm))?$/.test(relative))return error(res,"Not found",404);
  const file=path.resolve(baseDir,relative);if(!file.startsWith(baseDir+path.sep))return error(res,"Not found",404);
  fs.stat(file,(statError,stat)=>{if(statError||!stat.isFile())return error(res,"Not found",404);res.writeHead(200,{"Content-Type":mimeType(file),"Content-Length":stat.size,"X-Content-Type-Options":"nosniff","Cache-Control":"no-store"});fs.createReadStream(file).pipe(res);});
}

const server=http.createServer(async(req,res)=>{
  const url=new URL(req.url,"http://localhost");const route=url.pathname;let payload={};
  try {
    if(req.method==="POST"&&route==="/api/translate"){
      payload=await bodyJson(req,64_000);
      const targetLanguage=String(payload.targetLanguage||"");
      if(!["en","mr","hi"].includes(targetLanguage))return error(res,"Choose English, Marathi or Hindi.",400);
      if(!Array.isArray(payload.texts)||payload.texts.length<1||payload.texts.length>32)return error(res,"Translate between 1 and 32 text items at a time.",400);
      const texts=payload.texts.map(item=>typeof item==="string"?item:"");
      if(texts.some((item,index)=>item.length>1800||(!item.trim()&&payload.texts[index]!==""))||texts.reduce((sum,item)=>sum+item.length,0)>8000)return error(res,"Translation batch is too large.",413);
      if(targetLanguage==="en")return json(res,200,{translations:texts});
      const keys=texts.map(item=>`${targetLanguage}:${sha(item)}`),missingByKey=new Map();
      keys.forEach((key,index)=>{if(!translationCache.has(key))missingByKey.set(key,texts[index]);});
      if(missingByKey.size){
        if(!translationProviders.length)return json(res,503,{error:"Add OPENROUTER_API_KEY or GEMINI_TRANSLATION_API_KEY to the Prototype .env file, then restart the server. Original English text remains available.",code:"MISSING_TRANSLATION_KEY"});
        if(!checkTranslationRate(req.socket.remoteAddress||"local"))return json(res,429,{error:"This app has reached its short translation request limit. Wait one minute and try again; original text remains available.",code:"APP_RATE_LIMIT"});
        const sourceItems=[...missingByKey.values()];let translatedItems,lastProviderError;
        for(const provider of translationProviders){
          try{
            translatedItems=provider==="openrouter"
              ?await translateWithOpenRouter(sourceItems,targetLanguage,openRouterTranslationKey,openRouterTranslationModel)
              :await translateWithGemini(sourceItems,targetLanguage,geminiTranslationKey,geminiTranslationModel);
            break;
          }catch(providerError){lastProviderError=providerError;}
        }
        if(!translatedItems)return json(res,lastProviderError?.status||502,{error:lastProviderError?.message||"Translation provider request failed.",code:lastProviderError?.code||"TRANSLATION_ERROR"});
        [...missingByKey.keys()].forEach((key,index)=>rememberTranslation(key,translatedItems[index]));
      }
      return json(res,200,{translations:keys.map(key=>translationCache.get(key))});
    }
    if(req.method==="GET"&&route==="/api/health"){
      const origin=req.headers.origin||"";
      let discoveryHeaders={};
      try{
        const parsedOrigin=new URL(origin);
        if(parsedOrigin.protocol==="http:"&&["127.0.0.1","localhost","[::1]"].includes(parsedOrigin.hostname))discoveryHeaders={"Access-Control-Allow-Origin":origin,"Vary":"Origin"};
      }catch{}
      return json(res,200,{ok:true,database:"SQLite",persistent:!onVercel,translationConfigured:translationProviders.length>0,translationProvider,translationProviders,translationModel:translationProvider==="openrouter"?openRouterTranslationModel:geminiTranslationModel},discoveryHeaders);
    }
    if(req.method==="GET"&&route==="/api/auth/me"){
      const portal=requestPortal(req),user=currentUser(req);
      if(user){
        if(user.role==="doctor"&&!get("SELECT id FROM doctors WHERE user_id=? AND active=1",user.id))return error(res,"This doctor account is inactive. Contact the hospital administrator.",403);
        const result=publicUser(user);if(user.role==="doctor")result.doctor=get("SELECT * FROM doctors WHERE user_id=?",user.id)||null;return json(res,200,result);
      }
      if(portal==="patient"||portal==="doctor")return error(res,"Not logged in",401);
      const hospital=currentHospital(req);if(!hospital)return error(res,"Not logged in",401);
      return json(res,200,{id:hospital.id,role:"hospital",name:hospital.name,email:hospital.email,username:hospital.username,phone:hospital.phone,hospitalId:hospital.hospital_id,hospital:{id:hospital.hospital_id,name:hospital.hospital_name,area:hospital.area,district:hospital.district,state:hospital.state,pincode:hospital.pincode,address:hospital.address,phone:hospital.hospital_phone,specialties:JSON.parse(hospital.specialties||"[]"),hours:hospital.hours,rating:hospital.rating}});
    }
    if(req.method==="POST"&&route==="/api/auth/login"){
      payload=await bodyJson(req);const identity=String(payload.identity||"").trim();const role=String(payload.role||"patient"),suppliedPassword=String(payload.password||"");if(suppliedPassword.length>128)return error(res,"Password must be 128 characters or fewer.");
      if(role==="hospital"){
        const account=get("SELECT * FROM hospital_accounts WHERE email=? COLLATE NOCASE OR username=? COLLATE NOCASE",identity,identity);
        if(!account||!verifyPassword(suppliedPassword,account.salt,account.password_hash))return error(res,"Hospital email/username or password is incorrect.",401);
        const previousToken=cookieValue(req,hospitalCookieName);if(previousToken)run("DELETE FROM hospital_sessions WHERE token_hash=?",sha(previousToken));
        const token=crypto.randomBytes(36).toString("base64url");run("INSERT INTO hospital_sessions VALUES(?,?,?)",sha(token),account.id,Math.floor(Date.now()/1000)+sessionHours*3600);
        return json(res,200,{user:{id:account.id,role:"hospital",name:account.name,email:account.email,username:account.username},redirect:"/hospital-portal/dashboard.html"},{"Set-Cookie":[`${hospitalCookieName}=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${sessionHours*3600}${secureCookieFlag}`]});
      }
      if(!["patient","doctor"].includes(role))return error(res,"Choose a valid portal role.");
      const user=get("SELECT * FROM users WHERE (email=? OR username=?) AND role=? COLLATE NOCASE",identity,identity,role);
      if(!user||!verifyPassword(suppliedPassword,user.salt,user.password_hash))return error(res,"Email/username or password is incorrect.",401);
      if(role==="doctor"&&!get("SELECT id FROM doctors WHERE user_id=? AND active=1",user.id))return error(res,"This doctor account is inactive. Contact the hospital administrator.",403);
      const roleCookie=role==="doctor"?doctorCookieName:patientCookieName;
      const previousRoleToken=cookieValue(req,roleCookie);if(previousRoleToken)run("DELETE FROM sessions WHERE token_hash=?",sha(previousRoleToken));
      const legacyToken=cookieValue(req,cookieName),legacyUser=userForSessionToken(legacyToken),clearLegacy=legacyUser?.role===role;
      if(clearLegacy)run("DELETE FROM sessions WHERE token_hash=?",sha(legacyToken));
      const token=crypto.randomBytes(36).toString("base64url");run("INSERT INTO sessions VALUES(?,?,?)",sha(token),user.id,Math.floor(Date.now()/1000)+sessionHours*3600);
      const cookies=[`${roleCookie}=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${sessionHours*3600}${secureCookieFlag}`];if(clearLegacy)cookies.push(`${cookieName}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0${secureCookieFlag}`);
      return json(res,200,{user:publicUser(user),redirect:role==="doctor"?"/doctor-portal/dashboard.html":"/patient-dashboard.html"},{"Set-Cookie":cookies});
    }
    if(req.method==="POST"&&route==="/api/auth/hospital-signup"){
      payload=await bodyJson(req);
      if(!hospitalSignupCode.trim())return error(res,"Hospital registration is not configured. Set HOSPITAL_SIGNUP_CODE in the server .env or hosting environment, then restart or redeploy.",503);
      if(!validInvite(payload.inviteCode,hospitalSignupCode))return error(res,"Hospital registration code does not match the code configured on this server. Check the code and try again.",403);
      const name=String(payload.name||"").trim(),contactName=String(payload.contactName||"").trim(),email=String(payload.email||"").trim().toLowerCase(),username=String(payload.username||"").trim(),password=String(payload.password||""),phone=String(payload.phone||"").trim(),state=String(payload.state||"").trim(),district=String(payload.district||"").trim(),area=String(payload.area||"").trim(),pincode=String(payload.pincode||"").trim(),address=String(payload.address||"").trim();
      if(name.length<3||name.length>150||contactName.length<2||contactName.length>100||!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)||email.length>160||username.length<4||username.length>60||password.length<10||password.length>128||state.length<2||state.length>80||district.length<2||district.length>100||area.length<2||area.length>100||!/^\d{6}$/.test(pincode)||address.length<8||address.length>220)return error(res,"Complete the hospital, administrator, state, district, city, 6-digit PIN code, address and account details. Password must be 10–128 characters.");
       if(!/^[0-9+() -]{7,18}$/.test(phone))return error(res,"Enter the hospital’s public contact number so patients can reach you.");
      db.exec("BEGIN IMMEDIATE");
      try{
        let hospital=get("SELECT * FROM hospitals WHERE name=? COLLATE NOCASE AND address=? COLLATE NOCASE",name,address);
        if(hospital&&get("SELECT id FROM hospital_accounts WHERE hospital_id=?",hospital.id)) {db.exec("ROLLBACK");return error(res,"This hospital is already registered. Sign in or contact its administrator.",409);}
        const hospitalId=hospital?.id||"H"+crypto.randomBytes(5).toString("hex").toUpperCase();
        if(hospital)run("UPDATE hospitals SET area=?,district=?,state=?,pincode=?,phone=? WHERE id=?",area,district,state,pincode,phone,hospitalId);
        else run("INSERT INTO hospitals(id,name,area,address,specialties,rating,hours,phone,state,district,pincode) VALUES(?,?,?,?,?,?,?,?,?,?,?)",hospitalId,name,area,address,"[]","Not rated","By appointment",phone,state,district,pincode);
        const {salt,digest}=hashPassword(password);
        const result=run("INSERT INTO hospital_accounts(hospital_id,name,email,username,phone,salt,password_hash,created_at) VALUES(?,?,?,?,?,?,?,?)",hospitalId,contactName,email,username,phone,salt,digest,nowIso());
        const accountId=Number(result.lastInsertRowid),token=crypto.randomBytes(36).toString("base64url");
        run("INSERT INTO hospital_sessions VALUES(?,?,?)",sha(token),accountId,Math.floor(Date.now()/1000)+sessionHours*3600);
        db.exec("COMMIT");return json(res,201,{ok:true,hospitalId,redirect:"/hospital-portal/dashboard.html",message:"Hospital registered and signed in."},{"Set-Cookie":[`${hospitalCookieName}=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${sessionHours*3600}${secureCookieFlag}`]});
      }catch(e){db.exec("ROLLBACK");if(String(e).includes("UNIQUE"))return error(res,"That hospital admin email or username is already registered.",409);throw e;}
    }
    if(req.method==="POST"&&route==="/api/auth/signup"){
      payload=await bodyJson(req);const name=String(payload.name||"").trim(),email=String(payload.email||"").trim().toLowerCase(),username=String(payload.username||"").trim(),phone=String(payload.phone||"").trim(),password=String(payload.password||"");
      if(name.length<2||name.length>100||!/^\S+@\S+\.\S+$/.test(email)||email.length>160||username.length<4||username.length>60||password.length<8||password.length>128)return error(res,"Enter valid account details. Username must be 4–60 characters and password 8–128 characters.");
      if(phone&&!/^[0-9+() -]{7,18}$/.test(phone))return error(res,"Enter a valid phone number.");
      const {salt,digest}=hashPassword(password);let user;
      try{const result=run("INSERT INTO users(role,name,email,username,phone,city,salt,password_hash,created_at) VALUES('patient',?,?,?,?,?,?,?,?)",name,email,username,phone,String(payload.city||""),salt,digest,nowIso());user=get("SELECT * FROM users WHERE id=?",Number(result.lastInsertRowid));}
      catch(e){if(String(e).includes("UNIQUE"))return error(res,"That email or username is already registered.",409);throw e;}
      const token=crypto.randomBytes(36).toString("base64url");run("INSERT INTO sessions VALUES(?,?,?)",sha(token),user.id,Math.floor(Date.now()/1000)+sessionHours*3600);
      const legacyToken=cookieValue(req,cookieName),legacyUser=userForSessionToken(legacyToken),cookies=[`${patientCookieName}=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${sessionHours*3600}${secureCookieFlag}`];
      if(legacyUser?.role==="patient"){run("DELETE FROM sessions WHERE token_hash=?",sha(legacyToken));cookies.push(`${cookieName}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0${secureCookieFlag}`);}
      return json(res,201,{user:publicUser(user),redirect:"/patient-dashboard.html"},{"Set-Cookie":cookies});
    }
    if(req.method==="POST"&&route==="/api/auth/doctor-signup"){
      const account=currentHospital(req);if(!requireHospital(res,account))return;payload=await bodyJson(req);
      db.exec("BEGIN IMMEDIATE");
      try{const doctor=createDoctorForHospital(payload,account.hospital_id);db.exec("COMMIT");return json(res,201,{ok:true,doctor,message:"Doctor account created and linked to this hospital.",redirect:"/doctor-portal/login.html"});}
      catch(e){db.exec("ROLLBACK");if(String(e).includes("UNIQUE"))return error(res,"That doctor email or username is already registered.",409);return error(res,e.message||"Doctor account could not be created.",e.status||500);}
    }
    if(req.method==="POST"&&route==="/api/auth/logout"){
      const portal=requestPortal(req);
      if(portal==="patient"||portal==="doctor"){
        const roleCookie=portal==="doctor"?doctorCookieName:patientCookieName,roleToken=cookieValue(req,roleCookie),legacyToken=cookieValue(req,cookieName),legacyUser=userForSessionToken(legacyToken),clearLegacy=legacyUser?.role===portal;
        if(roleToken)run("DELETE FROM sessions WHERE token_hash=?",sha(roleToken));if(clearLegacy)run("DELETE FROM sessions WHERE token_hash=?",sha(legacyToken));
        const cookies=[`${roleCookie}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0${secureCookieFlag}`];if(clearLegacy)cookies.push(`${cookieName}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0${secureCookieFlag}`);
        return json(res,200,{ok:true},{"Set-Cookie":cookies});
      }
      if(portal==="hospital"){
        const token=cookieValue(req,hospitalCookieName);if(token)run("DELETE FROM hospital_sessions WHERE token_hash=?",sha(token));
        return json(res,200,{ok:true},{"Set-Cookie":[`${hospitalCookieName}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0${secureCookieFlag}`]});
      }
      const legacy=cookieValue(req,cookieName),patient=cookieValue(req,patientCookieName),doctor=cookieValue(req,doctorCookieName),hospital=cookieValue(req,hospitalCookieName);
      for(const token of [legacy,patient,doctor])if(token)run("DELETE FROM sessions WHERE token_hash=?",sha(token));if(hospital)run("DELETE FROM hospital_sessions WHERE token_hash=?",sha(hospital));
      return json(res,200,{ok:true},{"Set-Cookie":[... [cookieName,patientCookieName,doctorCookieName,hospitalCookieName].map(name=>`${name}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0${secureCookieFlag}`)]});
    }
    if(req.method==="GET"&&route==="/api/profile"){
      const user=currentUser(req);if(!requireRole(res,user))return;return json(res,200,publicUser(user));
    }
    if(req.method==="PUT"&&route==="/api/profile"){
      const user=currentUser(req);if(!requireRole(res,user,"patient"))return;payload=await bodyJson(req);const name=String(payload.name||"").trim(),birthDate=String(payload.birthDate||"");if(name.length<2)return error(res,"Enter your full name.");
      if(birthDate&&(!/^\d{4}-\d{2}-\d{2}$/.test(birthDate)||birthDate>todayIso()))return error(res,"Enter a valid birth date.");
      const gender=String(payload.gender||""),bloodGroup=String(payload.bloodGroup||"");
      if(gender&&!['Female','Male','Non-binary','Prefer not to say'].includes(gender))return error(res,"Choose a valid gender option.");
      if(bloodGroup&&!['A+','A−','B+','B−','AB+','AB−','O+','O−','Unknown','Prefer not to say'].includes(bloodGroup))return error(res,"Choose a valid blood group option.");
      run("UPDATE users SET name=?,phone=?,city=?,birth_date=?,gender=?,blood_group=?,address=?,emergency_contact=?,allergies=?,conditions=? WHERE id=?",name,String(payload.phone||"").slice(0,25),String(payload.city||"").slice(0,100),birthDate,gender,bloodGroup,String(payload.address||"").slice(0,180),String(payload.emergencyContact||"").slice(0,25),String(payload.allergies||"").slice(0,500),String(payload.conditions||"").slice(0,500),user.id);return json(res,200,publicUser(get("SELECT * FROM users WHERE id=?",user.id)));
    }
    if(req.method==="GET"&&route==="/api/hospital/profile"){
      const account=currentHospital(req);if(!requireHospital(res,account))return;
      const hospital=get("SELECT * FROM hospitals WHERE id=?",account.hospital_id);return json(res,200,{account:{name:account.name,email:account.email,username:account.username},hospital:{...hospital,specialties:JSON.parse(hospital.specialties||"[]")}});
    }
    if(req.method==="PUT"&&route==="/api/hospital/profile"){
      const account=currentHospital(req);if(!requireHospital(res,account))return;payload=await bodyJson(req);
      const state=String(payload.state||"").trim().slice(0,80),district=String(payload.district||"").trim().slice(0,100),area=String(payload.area||"").trim().slice(0,100),pincode=String(payload.pincode||"").trim(),address=String(payload.address||"").trim().slice(0,220),phone=String(payload.phone||"").trim().slice(0,20);
      if(state.length<2||district.length<2||area.length<2||!/^[0-9]{6}$/.test(pincode)||address.length<8)return error(res,"Enter the state, district, city/area, valid 6-digit PIN code and full hospital address.");
      if(!/^[0-9+() -]{7,18}$/.test(phone))return error(res,"Enter the hospital’s public contact number so patients can reach you.");
      run("UPDATE hospitals SET state=?,district=?,area=?,pincode=?,address=?,phone=? WHERE id=?",state,district,area,pincode,address,phone,account.hospital_id);
      run("UPDATE hospital_accounts SET phone=? WHERE id=?",phone,account.id);
      const hospital=get("SELECT * FROM hospitals WHERE id=?",account.hospital_id);return json(res,200,{ok:true,hospital:{...hospital,specialties:JSON.parse(hospital.specialties||"[]")}});
    }
    if(req.method==="GET"&&route==="/api/hospital/doctors"){
      const account=currentHospital(req);if(!requireHospital(res,account))return;
      return json(res,200,all("SELECT d.id,d.specialty,d.qualification,d.experience,d.fee,d.days,d.registration_id,d.active,d.max_patients,d.languages,d.availability_days,d.leave_dates,u.name,u.email,u.username,u.phone FROM doctors d JOIN users u ON u.id=d.user_id WHERE d.hospital_id=? ORDER BY u.name",account.hospital_id).map(doctor=>({...doctor,languages:storedArray(doctor.languages),availability_days:storedArray(doctor.availability_days),leave_dates:storedArray(doctor.leave_dates)})));
    }
    if(req.method==="GET"&&route==="/api/hospital/appointments"){
      const account=currentHospital(req);if(!requireHospital(res,account))return;
      const dateFilter=String(url.searchParams.get("date")||"").trim();
      if(dateFilter&&!isValidIsoDate(dateFilter))return error(res,"Choose a valid appointment date.");
      const rows=dateFilter
        ?all("SELECT a.id,a.visit_date date,a.visit_time time,COALESCE(NULLIF(a.workflow_status,''),a.status) status,a.workflow_status,a.token,a.waiting_number,a.fee,a.patient_for,u.name patient_name,u.phone patient_phone,u.email patient_email,d.id doctor_id,du.name doctor_name,d.specialty FROM appointments a JOIN users u ON u.id=a.patient_id JOIN doctors d ON d.id=a.doctor_id JOIN users du ON du.id=d.user_id WHERE a.hospital_id=? AND a.visit_date=? AND a.status<>'cancelled' ORDER BY a.visit_time,d.id,a.token,a.waiting_number,u.name",account.hospital_id,dateFilter)
        :all("SELECT a.id,a.visit_date date,a.visit_time time,COALESCE(NULLIF(a.workflow_status,''),a.status) status,a.workflow_status,a.token,a.waiting_number,a.fee,a.patient_for,u.name patient_name,u.phone patient_phone,u.email patient_email,d.id doctor_id,du.name doctor_name,d.specialty FROM appointments a JOIN users u ON u.id=a.patient_id JOIN doctors d ON d.id=a.doctor_id JOIN users du ON du.id=d.user_id WHERE a.hospital_id=? AND a.visit_date>=? AND a.status<>'cancelled' ORDER BY a.visit_date,a.visit_time,d.id,a.token,a.waiting_number,u.name",account.hospital_id,todayIso());
      return json(res,200,rows);
    }
    if(req.method==="GET"&&route==="/api/hospital/prescriptions"){
      const account=currentHospital(req);if(!requireHospital(res,account))return;
      const dateFilter=String(url.searchParams.get("date")||"").trim(),doctorId=String(url.searchParams.get("doctorId")||"").trim();
      if(dateFilter&&!isValidIsoDate(dateFilter))return error(res,"Choose a valid prescription date.");
      if(doctorId&&!get("SELECT id FROM doctors WHERE id=? AND hospital_id=?",doctorId,account.hospital_id))return error(res,"That doctor is not linked to this hospital.",403);
      const select="SELECT p.*,a.visit_date appointment_date,a.visit_time appointment_time,u.name patient_name,u.phone patient_phone,du.name doctor_name,d.specialty,d.qualification,d.registration_id,h.name hospital_name,h.address hospital_address,h.phone hospital_phone FROM prescriptions p JOIN appointments a ON a.id=p.appointment_id JOIN users u ON u.id=p.patient_id JOIN doctors d ON d.id=p.doctor_id JOIN users du ON du.id=d.user_id JOIN hospitals h ON h.id=p.hospital_id WHERE p.hospital_id=?";
      const rows=dateFilter
        ?all(select+" AND a.visit_date=?"+(doctorId?" AND p.doctor_id=?":"")+" ORDER BY a.visit_date DESC,a.visit_time DESC,p.updated_at DESC LIMIT 500",...(doctorId?[account.hospital_id,dateFilter,doctorId]:[account.hospital_id,dateFilter]))
        :all(select+(doctorId?" AND p.doctor_id=?":"")+" ORDER BY a.visit_date DESC,a.visit_time DESC,p.updated_at DESC LIMIT 500",...(doctorId?[account.hospital_id,doctorId]:[account.hospital_id]));
      return json(res,200,rows.map(prescriptionRow));
    }
    if(req.method==="GET"&&route==="/api/hospital/camps"){
      const account=currentHospital(req);if(!requireHospital(res,account))return;
      const rows=all("SELECT c.*,u.name doctor_name,d.specialty doctor_specialty,d.qualification doctor_qualification,COALESCE((SELECT SUM(r.attendees) FROM camp_registrations r WHERE r.camp_id=c.id AND r.status='registered'),0) registered_count,(SELECT COUNT(*) FROM camp_registrations r WHERE r.camp_id=c.id AND r.status='registered') registration_count FROM camps c JOIN doctors d ON d.id=c.doctor_id JOIN users u ON u.id=d.user_id WHERE d.hospital_id=? ORDER BY c.date DESC,c.time DESC",account.hospital_id);
      return json(res,200,rows.map(campRow));
    }
    if(req.method==="POST"&&route==="/api/hospital/camps"){
      const account=currentHospital(req);if(!requireHospital(res,account))return;payload=await bodyJson(req);
      const doctorId=String(payload.doctorId||"").trim();
      const vals=Object.fromEntries(["name","category","city","district","state","date","time","address","description"].map(key=>[key,String(payload[key]||"").trim()]));
      const topicId=String(payload.topicId||"").trim();if(topicId&&!/^[a-z0-9-]{1,80}$/.test(topicId))return error(res,"Choose a valid health topic for this camp.");
      const seats=Number(payload.seats),services=payload.services;
      if(!doctorId)return error(res,"Select the doctor responsible for this camp.");
      const doctor=get("SELECT d.id,u.name,d.specialty,d.qualification FROM doctors d JOIN users u ON u.id=d.user_id WHERE d.id=? AND d.hospital_id=? AND d.active=1",doctorId,account.hospital_id);
      if(!doctor)return error(res,"Choose an active doctor linked to this hospital.",403);
      const maxLengths={name:100,category:50,city:100,district:100,state:80,time:80,address:220};
      if(["name","category","city","district","state","time","address"].some(key=>!vals[key]||vals[key].length>maxLengths[key]))return error(res,"Complete the required camp details using the stated field limits.");
      if(!isValidIsoDate(vals.date)||vals.date<todayIso()||!Number.isInteger(seats)||seats<1||seats>5000)return error(res,"Choose a valid future date and capacity between 1 and 5000.");
      if(!Array.isArray(services)||services.length<1||services.length>12||services.some(item=>!String(item).trim()))return error(res,"Add 1 to 12 camp services.");
      const campId="CAMP-"+crypto.randomBytes(4).toString("hex").toUpperCase();
      run("INSERT INTO camps(id,doctor_id,name,category,organizer,city,district,state,date,time,address,seats,services,description,created_at,topic_id) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",campId,doctor.id,vals.name,vals.category,doctor.name,vals.city,vals.district,vals.state,vals.date,vals.time,vals.address,seats,JSON.stringify(services.map(x=>String(x).trim().slice(0,60))),vals.description.slice(0,700),nowIso(),topicId);
      const row=get("SELECT c.*,u.name doctor_name,d.specialty doctor_specialty,d.qualification doctor_qualification,0 registered_count,0 registration_count FROM camps c JOIN doctors d ON d.id=c.doctor_id JOIN users u ON u.id=d.user_id WHERE c.id=?",campId);
      return json(res,201,campRow(row));
    }
    if(req.method==="GET"&&route==="/api/hospital/camp-registrations"){
      const account=currentHospital(req);if(!requireHospital(res,account))return;
      const campId=String(url.searchParams.get("campId")||"").trim();
      const rows=campId
        ?all("SELECT r.id,r.camp_id,r.attendees,r.status,r.created_at,c.name camp_name,c.date camp_date,c.time camp_time,c.city,c.district,c.state,u.name doctor_name,d.specialty doctor_specialty,p.name patient_name,p.phone patient_phone FROM camp_registrations r JOIN camps c ON c.id=r.camp_id JOIN doctors d ON d.id=c.doctor_id JOIN users u ON u.id=d.user_id JOIN users p ON p.id=r.patient_id WHERE d.hospital_id=? AND c.id=? ORDER BY c.date DESC,r.created_at DESC",account.hospital_id,campId)
        :all("SELECT r.id,r.camp_id,r.attendees,r.status,r.created_at,c.name camp_name,c.date camp_date,c.time camp_time,c.city,c.district,c.state,u.name doctor_name,d.specialty doctor_specialty,p.name patient_name,p.phone patient_phone FROM camp_registrations r JOIN camps c ON c.id=r.camp_id JOIN doctors d ON d.id=c.doctor_id JOIN users u ON u.id=d.user_id JOIN users p ON p.id=r.patient_id WHERE d.hospital_id=? ORDER BY c.date DESC,r.created_at DESC",account.hospital_id);
      return json(res,200,rows);
    }
    if(req.method==="POST"&&route==="/api/hospital/doctors"){
      const account=currentHospital(req);if(!requireHospital(res,account))return;payload=await bodyJson(req);db.exec("BEGIN IMMEDIATE");
      try{const doctor=createDoctorForHospital(payload,account.hospital_id);db.exec("COMMIT");return json(res,201,{ok:true,doctor,message:"Doctor account created and linked to this hospital."});}
      catch(e){db.exec("ROLLBACK");if(String(e).includes("UNIQUE"))return error(res,"That doctor email or username is already registered.",409);return error(res,e.message||"Doctor account could not be created.",e.status||500);}
    }
    const hospitalDoctorMatch=route.match(/^\/api\/hospital\/doctors\/([^/]+)$/);
    if(req.method==="PATCH"&&hospitalDoctorMatch){
      const account=currentHospital(req);if(!requireHospital(res,account))return;payload=await bodyJson(req);const doctorId=decodeURIComponent(hospitalDoctorMatch[1]);
      const doctor=get("SELECT id,user_id FROM doctors WHERE id=? AND hospital_id=?",doctorId,account.hospital_id);if(!doctor)return error(res,"Doctor not found in this hospital.",404);
      let active=null,phone=null;
      if(Object.hasOwn(payload,"active")){active=payload.active===true||payload.active===1?1:payload.active===false||payload.active===0?0:null;if(active===null)return error(res,"Choose whether this doctor account should be active.");run("UPDATE doctors SET active=? WHERE id=?",active,doctorId);if(!active)run("DELETE FROM sessions WHERE user_id=?",doctor.user_id);}
      if(Object.hasOwn(payload,"phone")){phone=String(payload.phone||"").trim().slice(0,20);const digits=phone.replace(/\D/g,"");if(phone&&!/^\+?[0-9()\s-]+$/.test(phone)||phone&&(digits.length<7||digits.length>15))return error(res,"Enter a valid doctor contact number.");run("UPDATE users SET phone=? WHERE id=?",phone,doctor.user_id);}
      if(active===null&&phone===null)return error(res,"No doctor details were provided.");return json(res,200,{ok:true,id:doctorId,active,phone});
    }
    if(req.method==="GET"&&route==="/api/hospitals"){
      return json(res,200,all("SELECT h.*,COUNT(d.id) doctor_count,(SELECT ROUND(AVG(r.rating),1) FROM appointment_reviews r WHERE r.hospital_id=h.id) review_rating,(SELECT COUNT(*) FROM appointment_reviews r WHERE r.hospital_id=h.id) review_count FROM hospitals h LEFT JOIN doctors d ON d.hospital_id=h.id AND d.active=1 GROUP BY h.id ORDER BY h.name").map(hospital=>({...hospital,specialties:JSON.parse(hospital.specialties||"[]")})));
    }
    const doctorAvailabilityMatch=route.match(/^\/api\/doctors\/([^/]+)\/availability$/);
    if(req.method==="GET"&&doctorAvailabilityMatch){
      const doctor=get("SELECT * FROM doctors WHERE id=? AND active=1",decodeURIComponent(doctorAvailabilityMatch[1]));if(!doctor)return error(res,"Doctor not found.",404);
      const date=String(url.searchParams.get("date")||"").trim();if(!isValidIsoDate(date))return error(res,"Choose a valid appointment date.");
      return json(res,200,doctorDateAvailability(doctor,date));
    }
    if(route==="/api/family"&&req.method==="GET"){
      const user=currentUser(req);if(!requireRole(res,user,"patient"))return;
      return json(res,200,all("SELECT id,name,relationship,birth_date,created_at FROM family_members WHERE user_id=? ORDER BY name",user.id));
    }
    if(route==="/api/family"&&req.method==="POST"){
      const user=currentUser(req);if(!requireRole(res,user,"patient"))return;payload=await bodyJson(req);
      const name=String(payload.name||"").trim().slice(0,100),relationship=String(payload.relationship||"Family").trim().slice(0,50)||"Family",birthDate=String(payload.birthDate||"").trim();
      if(name.length<2)return error(res,"Enter the family member’s name.");
      if(birthDate&&!isValidIsoDate(birthDate))return error(res,"Enter a valid birth date.");
      if(get("SELECT id FROM family_members WHERE user_id=? AND name=? COLLATE NOCASE",user.id,name))return error(res,"That family member is already on your list.",409);
      if(get("SELECT COUNT(*) n FROM family_members WHERE user_id=?",user.id).n>=12)return error(res,"You can save up to 12 family members.");
      const id="FAM-"+crypto.randomBytes(5).toString("hex").toUpperCase();run("INSERT INTO family_members(id,user_id,name,relationship,birth_date,created_at) VALUES(?,?,?,?,?,?)",id,user.id,name,relationship,birthDate,nowIso());
      return json(res,201,{id,name,relationship,birth_date:birthDate});
    }
    const familyMatch=route.match(/^\/api\/family\/([^/]+)$/);
    if(req.method==="DELETE"&&familyMatch){
      const user=currentUser(req);if(!requireRole(res,user,"patient"))return;const id=decodeURIComponent(familyMatch[1]);
      const result=run("DELETE FROM family_members WHERE id=? AND user_id=?",id,user.id);if(!result.changes)return error(res,"Family member not found.",404);
      return json(res,200,{ok:true,id});
    }
    if(route==="/api/reviews"&&req.method==="GET"){
      const doctorId=String(url.searchParams.get("doctorId")||"").trim(),hospitalId=String(url.searchParams.get("hospitalId")||"").trim();
      let rows;
      if(doctorId)rows=all("SELECT r.rating,r.comment,r.created_at,duser.name doctor_name FROM appointment_reviews r JOIN doctors d ON d.id=r.doctor_id JOIN users duser ON duser.id=d.user_id WHERE r.doctor_id=? ORDER BY r.created_at DESC LIMIT 100",doctorId);
      else if(hospitalId)rows=all("SELECT r.rating,r.comment,r.created_at,h.name hospital_name FROM appointment_reviews r JOIN hospitals h ON h.id=r.hospital_id WHERE r.hospital_id=? ORDER BY r.created_at DESC LIMIT 100",hospitalId);
      else rows=all("SELECT r.rating,r.comment,r.created_at,duser.name doctor_name,h.name hospital_name FROM appointment_reviews r JOIN doctors d ON d.id=r.doctor_id JOIN users duser ON duser.id=d.user_id JOIN hospitals h ON h.id=r.hospital_id ORDER BY r.created_at DESC LIMIT 100");
      return json(res,200,rows);
    }
    if(route==="/api/reviews"&&req.method==="POST"){
      const user=currentUser(req);if(!requireRole(res,user,"patient"))return;payload=await bodyJson(req);
      const appointmentId=String(payload.appointmentId||"").trim(),rating=Number(payload.rating),comment=String(payload.comment||"").trim().slice(0,500);
      if(!appointmentId||!Number.isInteger(rating)||rating<1||rating>5)return error(res,"Choose a rating from 1 to 5.");
      const appointment=get("SELECT * FROM appointments WHERE id=? AND patient_id=?",appointmentId,user.id);if(!appointment)return error(res,"Appointment not found.",404);
      if((appointment.workflow_status||appointment.status)!=="completed")return error(res,"You can review a visit after it is completed.",409);
      if(get("SELECT id FROM appointment_reviews WHERE appointment_id=?",appointmentId))return error(res,"This visit already has a review.",409);
      const id="REV-"+crypto.randomBytes(5).toString("hex").toUpperCase();
      run("INSERT INTO appointment_reviews(id,appointment_id,patient_id,doctor_id,hospital_id,rating,comment,created_at) VALUES(?,?,?,?,?,?,?,?)",id,appointmentId,user.id,appointment.doctor_id,appointment.hospital_id,rating,comment,nowIso());
      return json(res,201,{id,appointmentId,rating,comment});
    }
    if(route==="/api/doctor/leave-requests"&&req.method==="GET"){
      const user=currentUser(req);if(!requireRole(res,user,"doctor"))return;const doctor=get("SELECT id FROM doctors WHERE user_id=?",user.id);
      return json(res,200,all("SELECT * FROM doctor_leave_requests WHERE doctor_id=? ORDER BY leave_date DESC,created_at DESC",doctor.id));
    }
    if(route==="/api/doctor/leave-requests"&&req.method==="POST"){
      const user=currentUser(req);if(!requireRole(res,user,"doctor"))return;payload=await bodyJson(req);
      const doctor=get("SELECT id FROM doctors WHERE user_id=?",user.id),leaveDate=String(payload.date||"").trim(),reason=String(payload.reason||"").trim().slice(0,300);
      if(!isValidIsoDate(leaveDate)||leaveDate<todayIso()||leaveDate>dateAfterDaysIso(180))return error(res,"Choose a leave date within the next 180 days.");
      if(get("SELECT id FROM doctor_leave_requests WHERE doctor_id=? AND leave_date=? AND status IN ('pending','approved')",doctor.id,leaveDate))return error(res,"A request for this date is already pending or approved.",409);
      const id="LV-"+crypto.randomBytes(5).toString("hex").toUpperCase();run("INSERT INTO doctor_leave_requests(id,doctor_id,leave_date,reason,status,created_at) VALUES(?,?,?,?,'pending',?)",id,doctor.id,leaveDate,reason,nowIso());
      return json(res,201,{id,date:leaveDate,reason,status:"pending"});
    }
    if(route==="/api/hospital/leave-requests"&&req.method==="GET"){
      const account=currentHospital(req);if(!requireHospital(res,account))return;
      return json(res,200,all("SELECT r.*,d.id doctor_id,u.name doctor_name FROM doctor_leave_requests r JOIN doctors d ON d.id=r.doctor_id JOIN users u ON u.id=d.user_id WHERE d.hospital_id=? ORDER BY CASE r.status WHEN 'pending' THEN 0 ELSE 1 END,r.leave_date",account.hospital_id));
    }
    const leaveReviewMatch=route.match(/^\/api\/hospital\/leave-requests\/([^/]+)$/);
    if(req.method==="PATCH"&&leaveReviewMatch){
      const account=currentHospital(req);if(!requireHospital(res,account))return;payload=await bodyJson(req);
      const id=decodeURIComponent(leaveReviewMatch[1]),status=String(payload.status||"");
      if(!["approved","rejected"].includes(status))return error(res,"Choose approve or reject.");
      const request=get("SELECT r.*,d.hospital_id,d.leave_dates FROM doctor_leave_requests r JOIN doctors d ON d.id=r.doctor_id WHERE r.id=?",id);
      if(!request||request.hospital_id!==account.hospital_id)return error(res,"Leave request not found in this hospital.",404);
      if(request.status!=="pending")return error(res,"This leave request was already reviewed.",409);
      if(status==="approved"&&get("SELECT id FROM appointments WHERE doctor_id=(SELECT doctor_id FROM doctor_leave_requests WHERE id=?) AND visit_date=? AND status IN ('confirmed','waiting') LIMIT 1",id,request.leave_date))return error(res,"This doctor has booked patients on that date. Reschedule or cancel those visits first.",409);
      db.exec("BEGIN IMMEDIATE");try{
        run("UPDATE doctor_leave_requests SET status=?,reviewed_at=? WHERE id=?",status,nowIso(),id);
        if(status==="approved"){let dates=[];try{dates=JSON.parse(request.leave_dates||"[]");}catch{}if(!dates.includes(request.leave_date))dates.push(request.leave_date);run("UPDATE doctors SET leave_dates=? WHERE id=(SELECT doctor_id FROM doctor_leave_requests WHERE id=?)",JSON.stringify(dates),id);}
        db.exec("COMMIT");
      }catch(e){db.exec("ROLLBACK");throw e;}
      return json(res,200,{id,status,date:request.leave_date});
    }
    const scheduleMatch=route.match(/^\/api\/hospital\/doctors\/([^/]+)\/schedule$/);
    if(req.method==="PUT"&&scheduleMatch){
      const account=currentHospital(req);if(!requireHospital(res,account))return;payload=await bodyJson(req);
      const doctorId=decodeURIComponent(scheduleMatch[1]),doctor=get("SELECT id FROM doctors WHERE id=? AND hospital_id=?",doctorId,account.hospital_id);if(!doctor)return error(res,"Doctor not found in this hospital.",404);
      const allowed=["Sun","Mon","Tue","Wed","Thu","Fri","Sat"],days=Array.isArray(payload.availabilityDays)?[...new Set(payload.availabilityDays.map(x=>String(x).slice(0,3)).filter(x=>allowed.includes(x)))]:[];
      const max=Number(payload.maxPatients),languages=Array.isArray(payload.languages)?[...new Set(payload.languages.map(x=>String(x).trim().slice(0,40)).filter(Boolean))].slice(0,8):[];
      if(!days.length||!Number.isInteger(max)||max<1||max>100)return error(res,"Choose at least one weekly working day and a patient limit from 1 to 100.");
      run("UPDATE doctors SET availability_days=?,days=?,max_patients=?,languages=? WHERE id=?",JSON.stringify(days),days.join(", "),max,JSON.stringify(languages),doctorId);
      return json(res,200,{id:doctorId,availability_days:days,max_patients:max,languages});
    }
    if(req.method==="GET"&&route==="/api/doctors"){
      return json(res,200,all("SELECT d.id,d.hospital_id,d.specialty,d.qualification,d.experience,d.fee,d.days,d.max_patients,d.languages,d.availability_days,u.phone doctor_phone,h.phone hospital_phone,(SELECT ROUND(AVG(r.rating),1) FROM appointment_reviews r WHERE r.doctor_id=d.id) rating,(SELECT COUNT(*) FROM appointment_reviews r WHERE r.doctor_id=d.id) review_count,u.name,h.name hospital_name,h.area,h.district,h.state,h.pincode,h.address FROM doctors d JOIN users u ON u.id=d.user_id JOIN hospitals h ON h.id=d.hospital_id WHERE d.active=1 ORDER BY h.name,u.name").map(doctor=>({...doctor,languages:storedArray(doctor.languages),availability_days:storedArray(doctor.availability_days)})));
    }
    if(req.method==="GET"&&route==="/api/camps"){
      const category=String(url.searchParams.get("category")||"").trim(),topicId=String(url.searchParams.get("topic")||"").trim();
      return json(res,200,all("SELECT c.*,(SELECT COALESCE(SUM(r.attendees),0) FROM camp_registrations r WHERE r.camp_id=c.id AND r.status='registered') registered_count FROM camps c WHERE c.date>=? AND (?='' OR c.category=? COLLATE NOCASE) AND (?='' OR c.topic_id=?) ORDER BY c.date,c.time",todayIso(),category,category,topicId,topicId).map(campRow));
    }
    if(req.method==="GET"&&route==="/api/camp-registrations"){
      const user=currentUser(req);if(!requireRole(res,user))return;
      if(user.role==="doctor")return error(res,"Camp management and registrations are available from the hospital portal.",403);
      return json(res,200,all("SELECT r.id,r.camp_id,r.attendees,r.status,r.created_at,c.name camp_name,c.date camp_date,c.time camp_time,c.city FROM camp_registrations r JOIN camps c ON c.id=r.camp_id WHERE r.patient_id=? ORDER BY c.date",user.id));
    }
    const campRegisterMatch=route.match(/^\/api\/camps\/([^/]+)\/registrations$/);
    if(req.method==="POST"&&campRegisterMatch){
      const user=currentUser(req);if(!requireRole(res,user,"patient"))return;payload=await bodyJson(req);const campId=decodeURIComponent(campRegisterMatch[1]),attendees=Number(payload.attendees);if(!Number.isInteger(attendees)||attendees<1||attendees>5)return error(res,"Choose an attendee count from 1 to 5.");
      const camp=get("SELECT * FROM camps WHERE id=? AND date>=?",campId,todayIso());if(!camp)return error(res,"This camp is no longer accepting registrations.",404);
      db.exec("BEGIN IMMEDIATE");try{
        const existing=get("SELECT * FROM camp_registrations WHERE camp_id=? AND patient_id=?",campId,user.id);
        const booked=get("SELECT COALESCE(SUM(attendees),0) n FROM camp_registrations WHERE camp_id=? AND status='registered'",campId).n;
        const oldAttendees=existing?.status==="registered"?existing.attendees:0;
        if(booked-oldAttendees+attendees>camp.seats){db.exec("ROLLBACK");return error(res,"This camp does not have enough places for that group size.",409);}
        const id=existing?.id||"REG-"+crypto.randomBytes(4).toString("hex").toUpperCase();
        if(existing)run("UPDATE camp_registrations SET attendees=?,status='registered',created_at=? WHERE id=?",attendees,nowIso(),id);
        else run("INSERT INTO camp_registrations VALUES(?,?,?,?,?,?)",id,campId,user.id,attendees,"registered",nowIso());
        db.exec("COMMIT");return json(res,201,{id,campId,campName:camp.name,attendees,status:"registered",message:"Camp registration saved to your patient portal."});
      }catch(e){db.exec("ROLLBACK");throw e;}
    }
    const campRegMatch=route.match(/^\/api\/camp-registrations\/([^/]+)$/);
    if(req.method==="PATCH"&&campRegMatch){
      const user=currentUser(req);if(!requireRole(res,user,"patient"))return;const registration=get("SELECT * FROM camp_registrations WHERE id=?",decodeURIComponent(campRegMatch[1]));if(!registration)return error(res,"Registration not found.",404);if(registration.patient_id!==user.id)return error(res,"You can update only your own registration.",403);if(registration.status!=="registered")return error(res,"This registration is already cancelled.",409);run("UPDATE camp_registrations SET status='cancelled' WHERE id=?",registration.id);return json(res,200,{ok:true,id:registration.id,status:"cancelled"});
    }
    if(req.method==="POST"&&route==="/api/camps"){
      return error(res,"Medical camps are managed from the hospital portal now.",403);
    }
    if(req.method==="GET"&&route==="/api/doctor/camps"){
      const user=currentUser(req);if(!requireRole(res,user,"doctor"))return;
      const doctor=get("SELECT id FROM doctors WHERE user_id=? AND active=1",user.id);if(!doctor)return error(res,"Active doctor account not found.",403);
      const dateFilter=String(url.searchParams.get("date")||"").trim();if(dateFilter&&!/^\d{4}-\d{2}-\d{2}$/.test(dateFilter))return error(res,"Choose a valid camp date.");
      const rows=dateFilter
        ?all("SELECT c.*,COALESCE((SELECT SUM(r.attendees) FROM camp_registrations r WHERE r.camp_id=c.id AND r.status='registered'),0) registered_count FROM camps c WHERE c.doctor_id=? AND c.date=? ORDER BY c.time,c.name",doctor.id,dateFilter)
        :all("SELECT c.*,COALESCE((SELECT SUM(r.attendees) FROM camp_registrations r WHERE r.camp_id=c.id AND r.status='registered'),0) registered_count FROM camps c WHERE c.doctor_id=? ORDER BY c.date DESC,c.time",doctor.id);
      return json(res,200,rows.map(campRow));
    }
    if(req.method==="GET"&&route==="/api/prescriptions"){
      const user=currentUser(req);if(!requireRole(res,user))return;
      const dateFilter=String(url.searchParams.get("date")||"").trim();if(dateFilter&&!/^\d{4}-\d{2}-\d{2}$/.test(dateFilter))return error(res,"Choose a valid prescription date.");
      const base="SELECT p.*,u.name patient_name,duser.name doctor_name,d.qualification,d.specialty,d.registration_id,h.name hospital_name,h.address hospital_address,h.phone hospital_phone,a.visit_date appointment_date,a.visit_time appointment_time FROM prescriptions p JOIN users u ON u.id=p.patient_id JOIN doctors d ON d.id=p.doctor_id JOIN users duser ON duser.id=d.user_id JOIN hospitals h ON h.id=p.hospital_id JOIN appointments a ON a.id=p.appointment_id";
      const rows=user.role==="doctor"
        ?(dateFilter?all(`${base} WHERE p.doctor_id=(SELECT id FROM doctors WHERE user_id=?) AND a.visit_date=? ORDER BY a.visit_date DESC,a.visit_time,p.created_at DESC`,user.id,dateFilter):all(`${base} WHERE p.doctor_id=(SELECT id FROM doctors WHERE user_id=?) ORDER BY a.visit_date DESC,a.visit_time,p.created_at DESC`,user.id))
        :(dateFilter?all(`${base} WHERE p.patient_id=? AND a.visit_date=? ORDER BY a.visit_date DESC,a.visit_time`,user.id,dateFilter):all(`${base} WHERE p.patient_id=? ORDER BY a.visit_date DESC,a.visit_time`,user.id));
      return json(res,200,rows.map(prescriptionRow));
    }
    if(req.method==="GET"&&route==="/api/records"){
      const user=currentUser(req);if(!requireRole(res,user))return;
      const rows=user.role==="doctor"
        ?all("SELECT r.id,r.patient_id,r.appointment_id,r.hospital_id,r.title,r.record_type,r.file_name,r.mime_type,r.notes,r.created_at,u.name patient_name FROM medical_records r JOIN users u ON u.id=r.patient_id WHERE r.doctor_id=(SELECT id FROM doctors WHERE user_id=?) ORDER BY r.created_at DESC",user.id)
        :all("SELECT r.id,r.appointment_id,r.hospital_id,r.title,r.record_type,r.file_name,r.mime_type,r.notes,r.created_at,u.name doctor_name,h.name hospital_name FROM medical_records r JOIN users u ON u.id=(SELECT user_id FROM doctors WHERE id=r.doctor_id) JOIN hospitals h ON h.id=r.hospital_id WHERE r.patient_id=? ORDER BY r.created_at DESC",user.id);
      return json(res,200,rows);
    }
    if(req.method==="POST"&&route==="/api/records")return error(res,"File uploads are disabled. Create a typed prescription from the appointment visit screen.",410);
    const downloadMatch=route.match(/^\/api\/records\/([^/]+)\/download$/);
    if(req.method==="GET"&&downloadMatch){
      const user=currentUser(req);if(!requireRole(res,user))return;const record=get("SELECT * FROM medical_records WHERE id=?",decodeURIComponent(downloadMatch[1]));if(!record)return error(res,"Document not found.",404);
      const authorized=user.role==="patient"?record.patient_id===user.id:get("SELECT id FROM doctors WHERE user_id=?",user.id)?.id===record.doctor_id;if(!authorized)return error(res,"You do not have access to this document.",403);
      const safeName=record.file_name.replace(/[^\w .()-]/g,"_");const data=Buffer.from(record.file_data),disposition=url.searchParams.get("preview")==="1"?"inline":"attachment";res.writeHead(200,{"Content-Type":record.mime_type,"Content-Length":data.length,"Content-Disposition":`${disposition}; filename="${safeName}"; filename*=UTF-8''${encodeURIComponent(record.file_name)}`,"X-Content-Type-Options":"nosniff","Cache-Control":"no-store"});return res.end(data);
    }
    const doctorHistoryMatch=route.match(/^\/api\/doctor\/appointments\/([^/]+)\/history$/);
    if(req.method==="GET"&&doctorHistoryMatch){
      const user=currentUser(req);if(!requireRole(res,user,"doctor"))return;
      const doctor=get("SELECT d.*,u.name doctor_name,u.phone doctor_phone,h.name hospital_name,h.address hospital_address,h.phone hospital_phone FROM doctors d JOIN users u ON u.id=d.user_id JOIN hospitals h ON h.id=d.hospital_id WHERE d.user_id=?",user.id);
      const appointment=get("SELECT a.*,u.name patient_name,u.phone patient_phone,u.birth_date patient_birth_date,u.gender patient_gender,u.blood_group patient_blood_group,u.allergies patient_allergies,u.conditions patient_conditions,d.specialty,h.name hospital_name FROM appointments a JOIN users u ON u.id=a.patient_id JOIN doctors d ON d.id=a.doctor_id JOIN hospitals h ON h.id=a.hospital_id WHERE a.id=? AND a.doctor_id=?",decodeURIComponent(doctorHistoryMatch[1]),doctor.id);
      if(!appointment)return error(res,"This appointment is not assigned to your doctor account.",404);
      const current=get("SELECT p.*,u.name patient_name,du.name doctor_name,d.qualification,d.specialty,d.registration_id,h.name hospital_name,h.address hospital_address,h.phone hospital_phone FROM prescriptions p JOIN users u ON u.id=p.patient_id JOIN doctors d ON d.id=p.doctor_id JOIN users du ON du.id=d.user_id JOIN hospitals h ON h.id=p.hospital_id WHERE p.appointment_id=?",appointment.id);
      const history=all("SELECT a.id,a.visit_date date,a.visit_time time,a.status,a.patient_id,a.doctor_id,du.name doctor_name,d.specialty,p.id prescription_id,p.diagnosis,p.symptoms,p.blood_pressure,p.pulse,p.temperature,p.weight,p.height,p.medicines,p.advice,p.follow_up_date,p.created_at FROM appointments a JOIN doctors d ON d.id=a.doctor_id JOIN users du ON du.id=d.user_id LEFT JOIN prescriptions p ON p.appointment_id=a.id WHERE a.patient_id=? AND a.hospital_id=? AND a.id<>? AND COALESCE(NULLIF(a.workflow_status,''),a.status)='completed' ORDER BY a.visit_date DESC,a.visit_time DESC LIMIT 25",appointment.patient_id,doctor.hospital_id,appointment.id).map(item=>({...item,medicines:JSON.parse(item.medicines||"[]")}));
      return json(res,200,{appointment:appointmentRow(appointment),patient:{id:appointment.patient_id,name:appointment.patient_name,phone:appointment.patient_phone,birthDate:appointment.patient_birth_date,gender:appointment.patient_gender,bloodGroup:appointment.patient_blood_group,allergies:appointment.patient_allergies,conditions:appointment.patient_conditions},doctor:{id:doctor.id,name:doctor.doctor_name,phone:doctor.doctor_phone,qualification:doctor.qualification,specialty:doctor.specialty,registrationId:doctor.registration_id,hospitalName:doctor.hospital_name,hospitalAddress:doctor.hospital_address,hospitalPhone:doctor.hospital_phone},prescription:current?prescriptionRow(current):null,history});
    }
    const doctorPrescriptionMatch=route.match(/^\/api\/doctor\/appointments\/([^/]+)\/prescription$/);
    if(req.method==="PUT"&&doctorPrescriptionMatch){
      const user=currentUser(req);if(!requireRole(res,user,"doctor"))return;payload=await bodyJson(req);
      const doctor=get("SELECT id FROM doctors WHERE user_id=? AND active=1",user.id),appointment=get("SELECT * FROM appointments WHERE id=? AND doctor_id=?",decodeURIComponent(doctorPrescriptionMatch[1]),doctor?.id);
      if(!appointment)return error(res,"This appointment is not assigned to your doctor account.",404);
      if(["cancelled","no-show"].includes(appointment.workflow_status||appointment.status))return error(res,"A cancelled or no-show appointment cannot receive a prescription.",409);
      const diagnosis=String(payload.diagnosis||"").trim().slice(0,1000),symptoms=String(payload.symptoms||"").trim().slice(0,1500),advice=String(payload.advice||"").trim().slice(0,1500),bloodPressure=String(payload.bloodPressure||"").trim().slice(0,30),pulse=String(payload.pulse||"").trim().slice(0,30),temperature=String(payload.temperature||"").trim().slice(0,30),weight=String(payload.weight||"").trim().slice(0,30),height=String(payload.height||"").trim().slice(0,30),followUpDate=String(payload.followUpDate||"").trim();
      const sharedTopicId=String(payload.sharedTopicId||"").trim();if(sharedTopicId&&!/^[a-z0-9-]{1,80}$/.test(sharedTopicId))return error(res,"Choose a valid health guide to share.");
      if(diagnosis.length<2)return error(res,"Add the diagnosis or clinical assessment before saving.");
      if(followUpDate&&!isValidIsoDate(followUpDate))return error(res,"Enter a valid follow-up date.");
      if(!Array.isArray(payload.medicines)||payload.medicines.length>20)return error(res,"Add up to 20 medicines using the prescription fields.");
      const medicines=[];
      for(const item of payload.medicines){
        const medicine={name:String(item?.name||"").trim().slice(0,120),strength:String(item?.strength||"").trim().slice(0,60),dose:String(item?.dose||"").trim().slice(0,80),frequency:String(item?.frequency||"").trim().slice(0,100),duration:String(item?.duration||"").trim().slice(0,80),instructions:String(item?.instructions||"").trim().slice(0,300)};
        if(!medicine.name)return error(res,"Each medicine row needs a medicine name.");medicines.push(medicine);
      }
      const timestamp=nowIso(),existing=get("SELECT id,created_at FROM prescriptions WHERE appointment_id=?",appointment.id),id=existing?.id||"RX-"+crypto.randomBytes(6).toString("hex").toUpperCase();
      db.exec("BEGIN IMMEDIATE");try{
        run("INSERT INTO prescriptions(id,patient_id,doctor_id,appointment_id,hospital_id,symptoms,diagnosis,blood_pressure,pulse,temperature,weight,height,medicines,advice,follow_up_date,created_at,updated_at,shared_topic_id) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(appointment_id) DO UPDATE SET symptoms=excluded.symptoms,diagnosis=excluded.diagnosis,blood_pressure=excluded.blood_pressure,pulse=excluded.pulse,temperature=excluded.temperature,weight=excluded.weight,height=excluded.height,medicines=excluded.medicines,advice=excluded.advice,follow_up_date=excluded.follow_up_date,updated_at=excluded.updated_at,shared_topic_id=excluded.shared_topic_id",id,appointment.patient_id,doctor.id,appointment.id,appointment.hospital_id,symptoms,diagnosis,bloodPressure,pulse,temperature,weight,height,JSON.stringify(medicines),advice,followUpDate,existing?.created_at||timestamp,timestamp,sharedTopicId);
        db.exec("COMMIT");
      }catch(e){db.exec("ROLLBACK");throw e;}
      const saved=get("SELECT p.*,u.name patient_name,du.name doctor_name,d.qualification,d.specialty,d.registration_id,h.name hospital_name,h.address hospital_address,h.phone hospital_phone FROM prescriptions p JOIN users u ON u.id=p.patient_id JOIN doctors d ON d.id=p.doctor_id JOIN users du ON du.id=d.user_id JOIN hospitals h ON h.id=p.hospital_id WHERE p.id=?",id);
      return json(res,200,prescriptionRow(saved));
    }
    if(req.method==="GET"&&route==="/api/appointments"){
      const user=currentUser(req);if(!requireRole(res,user))return;
      const dateFilter=String(url.searchParams.get("date")||"").trim();
      if(dateFilter&&!isValidIsoDate(dateFilter))return error(res,"Choose a valid appointment date.");
      let rows;
      if(user.role==="doctor"){
        rows=dateFilter
          ?all("SELECT a.*,u.name patient_name,u.phone patient_phone,u.birth_date patient_birth_date,u.gender patient_gender,d.specialty,h.name hospital_name,p.id prescription_id FROM appointments a JOIN users u ON u.id=a.patient_id JOIN doctors d ON d.id=a.doctor_id JOIN hospitals h ON h.id=a.hospital_id LEFT JOIN prescriptions p ON p.appointment_id=a.id WHERE a.doctor_id=(SELECT id FROM doctors WHERE user_id=?) AND a.visit_date=? AND a.status<>'cancelled' ORDER BY a.visit_time,a.created_at,u.name",user.id,dateFilter)
          :all("SELECT a.*,u.name patient_name,u.phone patient_phone,u.birth_date patient_birth_date,u.gender patient_gender,d.specialty,h.name hospital_name,p.id prescription_id FROM appointments a JOIN users u ON u.id=a.patient_id JOIN doctors d ON d.id=a.doctor_id JOIN hospitals h ON h.id=a.hospital_id LEFT JOIN prescriptions p ON p.appointment_id=a.id WHERE a.doctor_id=(SELECT id FROM doctors WHERE user_id=?) ORDER BY a.visit_date DESC,a.visit_time,a.created_at,u.name",user.id);
      }else{
        rows=all("SELECT a.*,u.name patient_name,d.specialty,du.name doctor_name,h.name hospital_name,EXISTS(SELECT 1 FROM appointment_reviews r WHERE r.appointment_id=a.id) review_submitted FROM appointments a JOIN users u ON u.id=a.patient_id JOIN doctors d ON d.id=a.doctor_id JOIN users du ON du.id=d.user_id JOIN hospitals h ON h.id=a.hospital_id WHERE a.patient_id=? ORDER BY a.visit_date,a.visit_time",user.id);
      }
      if(user.role==="doctor")rows.sort((a,b)=>String(a.visit_date).localeCompare(String(b.visit_date))||appointmentTimeSortKey(a.visit_time)-appointmentTimeSortKey(b.visit_time)||String(a.created_at).localeCompare(String(b.created_at)));
      return json(res,200,rows.map(appointmentRow));
    }
    if(req.method==="POST"&&route==="/api/appointments"){
      const user=currentUser(req);if(!requireRole(res,user,"patient"))return;
      payload=await bodyJson(req);
      const doctorId=String(payload.doctorId||"").trim(),visitDate=String(payload.date||"").trim(),visitTime=String(payload.time||"").trim(),paymentMethod=String(payload.paymentMethod||"Cash at Hospital");
      if(!doctorId||!["Cash at Hospital","UPI at Hospital","Hospital QR at Hospital"].includes(paymentMethod))return error(res,"Choose a doctor and a cash, UPI or hospital QR preference.");
      if(!isValidIsoDate(visitDate)||visitDate<todayIso()||visitDate>dateAfterDaysIso(180))return error(res,"Choose a valid date within the next 180 days.");
      if(!appointmentTimeSlots.includes(visitTime))return error(res,"Choose one of the available appointment times.");
      const doctor=get("SELECT * FROM doctors WHERE id=? AND active=1",doctorId);if(!doctor)return error(res,"Doctor is not available for new appointments.",404);
      const patientFor=String(payload.patientFor||user.name).trim().slice(0,100);
      if(!patientFor)return error(res,"Choose who the appointment is for.");
      if(patientFor.toLocaleLowerCase()!==String(user.name).toLocaleLowerCase()&&!get("SELECT id FROM family_members WHERE user_id=? AND name=? COLLATE NOCASE",user.id,patientFor))return error(res,"Add this person under My family before booking.",403);
      const availability=doctorDateAvailability(doctor,visitDate);if(!availability.available)return error(res,availability.reason||"The doctor is not available on this date.",409);
      db.exec("BEGIN IMMEDIATE");try{
        if(get("SELECT id FROM appointments WHERE patient_id=? AND doctor_id=? AND visit_date=? AND visit_time=? AND status IN ('confirmed','waiting')",user.id,doctorId,visitDate,visitTime)){db.exec("ROLLBACK");return error(res,"You already have an active appointment in this slot.",409);}
        const count=get("SELECT COUNT(*) n FROM appointments WHERE doctor_id=? AND visit_date=? AND visit_time=? AND status IN ('confirmed','waiting')",doctorId,visitDate,visitTime).n;
        if(count>=Number(doctor.max_patients||slotCapacity)){db.exec("ROLLBACK");return error(res,"This slot is full. Choose another time.",409);}
        const id="HC"+crypto.randomBytes(4).toString("hex").toUpperCase();
        run("INSERT INTO appointments(id,patient_id,doctor_id,hospital_id,patient_for,visit_date,visit_time,fee,payment_method,status,token,waiting_number,created_at,workflow_status) VALUES(?,?,?,?,?,?,?,?,?,'confirmed',?,NULL,?,'pending')",id,user.id,doctorId,doctor.hospital_id,patientFor,visitDate,visitTime,doctor.fee,paymentMethod,count+1,nowIso());
        db.exec("COMMIT");
        const row=get("SELECT a.*,u.name patient_name,du.name doctor_name,h.name hospital_name,d.specialty FROM appointments a JOIN users u ON u.id=a.patient_id JOIN doctors d ON d.id=a.doctor_id JOIN users du ON du.id=d.user_id JOIN hospitals h ON h.id=a.hospital_id WHERE a.id=?",id);
        return json(res,201,appointmentRow(row));
      }catch(e){db.exec("ROLLBACK");throw e;}
    }
    const appointmentMatch=route.match(/^\/api\/appointments\/([^/]+)$/);
    if(req.method==="PATCH"&&appointmentMatch){
      const user=currentUser(req);if(!requireRole(res,user))return;
      payload=await bodyJson(req);
      const appointment=get("SELECT * FROM appointments WHERE id=?",decodeURIComponent(appointmentMatch[1]));
      if(!appointment)return error(res,"Appointment not found.",404);
      if(user.role==="patient"&&appointment.patient_id!==user.id)return error(res,"You can only update your own appointment.",403);
      if(user.role==="doctor"&&get("SELECT id FROM doctors WHERE user_id=?",user.id)?.id!==appointment.doctor_id)return error(res,"You can only update appointments assigned to you.",403);
      const currentStatus=appointment.workflow_status||appointment.status;
      if(["cancelled","completed","no-show"].includes(currentStatus))return error(res,"This appointment is already closed.",409);
      const isReschedule=user.role==="patient"&&(payload.reschedule===true||payload.date!==undefined||payload.time!==undefined);
      if(user.role==="patient"&&!isReschedule&&payload.status!=="cancelled")return error(res,"Patients can cancel or reschedule their own appointment.",403);
      if(user.role==="doctor"&&isReschedule)return error(res,"Doctors cannot change the patient’s appointment time.",403);
      if(user.role==="doctor"&&!["confirmed","completed","cancelled","no-show"].includes(String(payload.status||"")))return error(res,"Choose confirmed, completed, cancelled or no-show.");
      if(user.role==="doctor"&&payload.status==="completed"&&!get("SELECT id FROM prescriptions WHERE appointment_id=?",appointment.id))return error(res,"Save the visit prescription before marking this appointment done.",409);
      db.exec("BEGIN IMMEDIATE");try{
        if(isReschedule){
          const nextDate=String(payload.date||"").trim(),nextTime=String(payload.time||"").trim(),doctor=get("SELECT * FROM doctors WHERE id=? AND active=1",appointment.doctor_id);
          if(!isValidIsoDate(nextDate)||nextDate<todayIso()||nextDate>dateAfterDaysIso(180)||!appointmentTimeSlots.includes(nextTime)){db.exec("ROLLBACK");return error(res,"Choose a valid future date and available time slot.");}
          const availability=doctorDateAvailability(doctor,nextDate);if(!availability.available){db.exec("ROLLBACK");return error(res,availability.reason||"The doctor is not available on this date.",409);}
          if(get("SELECT id FROM appointments WHERE patient_id=? AND doctor_id=? AND visit_date=? AND visit_time=? AND id<>? AND status IN ('confirmed','waiting')",user.id,appointment.doctor_id,nextDate,nextTime,appointment.id)){db.exec("ROLLBACK");return error(res,"You already have an active appointment in this slot.",409);}
          const count=get("SELECT COUNT(*) n FROM appointments WHERE doctor_id=? AND visit_date=? AND visit_time=? AND id<>? AND status IN ('confirmed','waiting')",appointment.doctor_id,nextDate,nextTime,appointment.id).n;
          if(count>=Number(doctor.max_patients||slotCapacity)){db.exec("ROLLBACK");return error(res,"This slot is full. Choose another time.",409);}
          run("UPDATE appointments SET visit_date=?,visit_time=?,status='confirmed',token=?,waiting_number=NULL WHERE id=?",nextDate,nextTime,count+1,appointment.id);
        }else{
          const status=String(payload.status||"");
          if(user.role==="patient"){
            run("UPDATE appointments SET status='cancelled',workflow_status='cancelled',token=NULL WHERE id=?",appointment.id);
          }else{
            const legacy=status==="completed"||status==="no-show"?"completed":status==="cancelled"?"cancelled":"confirmed";
            run("UPDATE appointments SET status=?,workflow_status=?,token=CASE WHEN ?='cancelled' THEN NULL ELSE token END WHERE id=?",legacy,status,status,appointment.id);
          }
        }
        db.exec("COMMIT");
      }catch(e){db.exec("ROLLBACK");throw e;}
      const row=get("SELECT a.*,u.name patient_name,du.name doctor_name,h.name hospital_name,d.specialty FROM appointments a JOIN users u ON u.id=a.patient_id JOIN doctors d ON d.id=a.doctor_id JOIN users du ON du.id=d.user_id JOIN hospitals h ON h.id=a.hospital_id WHERE a.id=?",appointment.id);
      return json(res,200,appointmentRow(row));
    }
    if(req.method==="GET"&&route.startsWith("/api/"))return error(res,"API route not found.",404);
    if(req.method==="GET")return serveStatic(req,res,route);
    if(route.startsWith("/api/"))return json(res,405,{error:"This method is not supported for the API route."},{Allow:"GET, POST, PUT, PATCH, DELETE"});
    return error(res,"Not found",404);
  }catch(caught){if(caught?.status===400||caught?.status===413)return error(res,caught.message,caught.status);console.error(caught);return json(res,500,{error:"The server could not complete this request."});}
});

function listenOnAvailablePort(candidatePort, attemptsLeft = 20) {
  const onError = error => {
    server.off("listening", onListening);
    if (error.code === "EADDRINUSE" && attemptsLeft > 0 && candidatePort < 65535) {
      console.warn(`Port ${candidatePort} is already in use; trying ${candidatePort + 1}.`);
      listenOnAvailablePort(candidatePort + 1, attemptsLeft - 1);
      return;
    }
    console.error(`Could not start HealthCare+. ${error.message}`);
    process.exitCode = 1;
  };
  const onListening = () => {
    server.off("error", onError);
    const actualPort = server.address().port;
    const appUrl=`http://${host}:${actualPort}`;
    console.log(`HealthCare+ is running at ${appUrl}`);
    console.log(`SQLite database: ${dbFile}`);
    console.log("Keep this terminal open. Use the HealthCare+ URL opened here, not a static preview URL.");
    dispatchAppointmentReminders().catch(() => {});
    const reminderTimer = setInterval(() => dispatchAppointmentReminders().catch(() => {}), 15 * 60 * 1000);
    reminderTimer.unref();
    if(process.env.OPEN_BROWSER!=="0"){
      const openCommand=process.platform==="win32"?"rundll32.exe":process.platform==="darwin"?"open":"xdg-open";
      const openArgs=process.platform==="win32"?["url.dll,FileProtocolHandler",appUrl]:[appUrl];
      const browser=spawn(openCommand,openArgs,{detached:true,stdio:"ignore",windowsHide:true});
      browser.on("error",()=>console.log(`Open this URL manually: ${appUrl}`));
      browser.unref();
    }
  };
  server.once("error", onError);
  server.once("listening", onListening);
  server.listen(candidatePort, host);
}

export default function handler(req, res) {
  return server.emit("request", req, res);
}

if (!onVercel) listenOnAvailablePort(port);
