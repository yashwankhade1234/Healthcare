document.addEventListener("DOMContentLoaded", async () => {
  const $ = id => document.getElementById(id);
  const escapeHTML = value => String(value ?? "").replace(/[&<>"']/g, char => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#039;"})[char]);
  const localDateKey = (date = new Date()) => `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,"0")}-${String(date.getDate()).padStart(2,"0")}`;
  const api = async (url, options = {}) => {
    const response = await fetch(url, { credentials:"same-origin", ...options, headers:{"Content-Type":"application/json","X-Healthcare-Portal":"doctor",...(options.headers||{})} });
    const body = await window.healthcareReadJson(response,"Doctor portal");
    if (!response.ok) throw new Error(body.error || `Request failed (${response.status})`);
    return body;
  };
  let appointments = [], prescriptions = [], assignedCamps = [], activeVisit = null, visitData = null, currentDoctorName = "Doctor";
  const today = localDateKey();
  $("appointmentDateFilter").value = today;
  $("overviewDateFilter").value = today;
  $("recordsDateFilter").value = today;
  fillGuideOptions();

  try {
    const user = await api("/api/auth/me");
    if (user.role !== "doctor") { location.replace("/doctor-portal/login.html"); return; }
    const doctor = user.doctor || {};
    currentDoctorName = user.name || "Doctor";
    $("doctorNameMini").textContent = user.name;
    $("doctorNameTop").textContent = user.name;
    $("doctorWelcomeName").textContent = user.name.replace(/^Dr\.?\s*/i, "").split(" ")[0];
    $("doctorSpecialtyMini").textContent = doctor.specialty || "Doctor account";
    $("doctorProfileLine").textContent = `${doctor.qualification || "Qualifications not provided"} · ${doctor.specialty || "Healthcare"} · ${doctor.experience || "Experience not provided"} · ${doctor.registration_id || "Registration ID unavailable"}`;
    $("apiStatus").textContent = "Connected to the hospital database.";
    await Promise.all([loadAppointments(),loadPrescriptions(),loadLeaveRequests()]);
  } catch (error) {
    if (error.message.toLowerCase().includes("log in")) { location.replace("/doctor-portal/login.html"); return; }
    $("apiStatus").textContent = `Connection issue: ${error.message}`;
  }

  async function loadAppointments() {
    const date = $("appointmentDateFilter").value || today;
    appointments = await api(`/api/appointments?date=${encodeURIComponent(date)}`);
    renderAppointments();
    await loadDoctorCamps(date);
  }
  async function loadPrescriptions() {
    const date = $("recordsDateFilter").value || today;
    prescriptions = await api(`/api/prescriptions?date=${encodeURIComponent(date)}`);
    renderPrescriptions();
    $("recordsStatus").textContent = `${prescriptions.length} saved prescription${prescriptions.length===1?"":"s"} for ${date}.`;
  }
  function appointmentCard(item) {
    const patientName = item.patient_name || "Patient";
    const saved = Boolean(item.prescription_id);
    const status = item.status === "waiting" ? "Waiting list" : item.status === "completed" ? "Visit complete" : item.status === "pending" ? "Pending confirmation" : item.status === "no-show" ? "No-show" : "Confirmed";
    return `<article class="appointment-row">
      <div class="appointment-time">${escapeHTML(item.time)}</div>
      <div class="appointment-patient"><h3>${escapeHTML(patientName)} <span class="status-pill ${escapeHTML(item.status)}">${escapeHTML(status)}</span></h3>
        <p>${escapeHTML(item.specialty || "Consultation")} · ${escapeHTML(item.hospital_name || "Hospital")} · ₹${Number(item.fee || 0)} · Token ${escapeHTML(item.token || "—")}</p>
        <p>${item.patient_phone ? `Contact: ${escapeHTML(item.patient_phone)}` : "Patient contact not provided"}${item.patient_birth_date ? ` · DOB: ${escapeHTML(item.patient_birth_date)}` : ""}</p>
      </div>
      <div class="appointment-buttons">${item.status === "pending" ? `<button class="outline-btn" type="button" data-appointment-status="confirmed" data-appointment-id="${escapeHTML(item.id)}">Confirm</button>` : ""}${["pending","confirmed"].includes(item.status) ? `<button class="outline-btn" type="button" data-appointment-status="no-show" data-appointment-id="${escapeHTML(item.id)}">No-show</button>` : ""}${saved && !["completed","no-show","cancelled"].includes(item.status) ? `<button class="outline-btn" type="button" data-appointment-status="completed" data-appointment-id="${escapeHTML(item.id)}">Mark done</button>` : ""}${item.status === "no-show" ? `<span class="doctor-muted">No-show recorded</span>` : `<button class="primary-btn" type="button" data-open-visit="${escapeHTML(item.id)}">${saved ? "Review prescription" : "Open visit"}</button>`}</div>
    </article>`;
  }
  function renderAppointments() {
    const search = $("appointmentPatientSearch").value.trim().toLowerCase();
    const filtered = appointments.filter(item => !search || `${item.patient_name||""} ${item.patient_phone||""}`.toLowerCase().includes(search));
    const groups = new Map();
    for (const item of filtered) { const slot=item.time||"Time not set"; if(!groups.has(slot))groups.set(slot,[]); groups.get(slot).push(item); }
    const slotSort = value => { const match=String(value||"").match(/(\d{1,2}):(\d{2})\s*(AM|PM)?/i); if(!match)return Number.MAX_SAFE_INTEGER;let hour=Number(match[1]);if(match[3])hour=hour%12+(match[3].toUpperCase()==="PM"?12:0);return hour*60+Number(match[2]); };
    const markup = groups.size ? [...groups.entries()].sort(([a],[b])=>slotSort(a)-slotSort(b)||a.localeCompare(b)).map(([slot,items])=>`<section class="appointment-slot-group"><header class="appointment-slot-heading"><span>${escapeHTML(slot)}</span><small>${items.length} patient${items.length===1?"":"s"}</small></header><div class="slot-appointments">${items.map(appointmentCard).join("")}</div></section>`).join("") : '<div class="empty-state">No appointments match this date and search.</div>';
    $("appointmentRecords").innerHTML = markup;
    $("overviewAppointments").innerHTML = markup;
  }
  function renderPrescriptions() {
    $("doctorRecords").innerHTML = prescriptions.length ? prescriptions.map(item => `
      <article class="doctor-record"><h3>${escapeHTML(item.patient_name || "Patient")} · ${escapeHTML(item.diagnosis)}</h3>
        <p>${escapeHTML(item.appointment_date||"Visit date unavailable")} · ${escapeHTML(item.appointment_time||"Time unavailable")} · ${escapeHTML(item.hospital_name || "Hospital")}</p>
        <p>${escapeHTML(item.doctor_name || "Doctor")} · ${escapeHTML(item.specialty || "")}</p>
        <p>${item.medicines?.length ? `${item.medicines.length} medicine${item.medicines.length===1?"":"s"} prescribed` : "No medicines recorded"}</p>
        <div class="record-actions"><button type="button" data-open-visit="${escapeHTML(item.appointment_id)}">Open appointment &amp; prescription</button><button type="button" data-print-record="${escapeHTML(item.id)}">Print / Save PDF</button></div>
      </article>`).join("") : '<div class="empty-state">No prescription is saved for this date. Open a patient’s appointment, complete the prescription, and save it.</div>';
  }
  async function loadDoctorCamps(date) {
    assignedCamps = await api(`/api/doctor/camps?date=${encodeURIComponent(date)}`);
    const markup = assignedCamps.length ? assignedCamps.map(camp=>`<article class="camp-date-card"><strong>🏥 Hospital camp · ${escapeHTML(camp.name)}</strong><p>${escapeHTML(camp.date)} · ${escapeHTML(camp.time)} · ${escapeHTML(camp.address)}</p><p>${escapeHTML(camp.city)}, ${escapeHTML(camp.district)}, ${escapeHTML(camp.state)} · ${Number(camp.registered_count)||0} registered</p></article>`).join("") : '<div class="camp-date-empty">No hospital camp assigned to you on this date.</div>';
    $("doctorCampSchedule").innerHTML = markup;
    $("appointmentCampSchedule").innerHTML = markup;
  }
  function addMedicineRow(medicine = {}) {
    const row = document.createElement("div");
    row.className = "medicine-row";
    row.innerHTML = `<div class="medicine-fields">
      <label>Medicine name *<input data-med-name maxlength="120" placeholder="Medicine"></label>
      <label>Strength<input data-med-strength maxlength="60" placeholder="e.g. 500 mg"></label>
      <label>Dose<input data-med-dose maxlength="80" placeholder="e.g. 1 tablet"></label>
      <label>Frequency<select data-med-frequency><option value="">Select frequency</option><option>Once daily</option><option>Twice daily</option><option>Three times daily</option><option>Every 6 hours</option><option>As needed</option><option>As directed</option></select></label>
      <label>Duration<input data-med-duration maxlength="80" placeholder="e.g. 5 days"></label>
      <label>Instructions<input data-med-instructions maxlength="300" placeholder="e.g. After food"></label>
    </div><div class="medicine-row-bottom"><span class="doctor-muted">Medicine details appear on the printed prescription.</span><button type="button" class="small-button danger" data-remove-medicine>Remove</button></div>`;
    $("medicineRows").append(row);
    row.querySelector("[data-med-name]").value = medicine.name || "";
    row.querySelector("[data-med-strength]").value = medicine.strength || "";
    row.querySelector("[data-med-dose]").value = medicine.dose || "";
    row.querySelector("[data-med-frequency]").value = medicine.frequency || "";
    row.querySelector("[data-med-duration]").value = medicine.duration || "";
    row.querySelector("[data-med-instructions]").value = medicine.instructions || "";
  }
  function readMedicineRows() {
    return [...document.querySelectorAll(".medicine-row")].map(row => ({
      name:row.querySelector("[data-med-name]").value.trim(),strength:row.querySelector("[data-med-strength]").value.trim(),dose:row.querySelector("[data-med-dose]").value.trim(),frequency:row.querySelector("[data-med-frequency]").value,duration:row.querySelector("[data-med-duration]").value.trim(),instructions:row.querySelector("[data-med-instructions]").value.trim()
    })).filter(item => Object.values(item).some(Boolean));
  }
  function fillPrescription(item, showDemo = false) {
    const fields = item || (showDemo ? {
      symptoms:"DEMO ONLY — replace with the patient’s reported symptoms",
      diagnosis:"DEMO ONLY — enter the clinician’s assessment",
      advice:"DEMO ONLY — replace with patient-specific advice",
      medicines:[{name:"DEMO ONLY — enter the prescribed medicine"}]
    } : {});
    $("visitSymptoms").value = fields.symptoms || "";
    $("visitBP").value = fields.blood_pressure || "";
    $("visitPulse").value = fields.pulse || "";
    $("visitTemperature").value = fields.temperature || "";
    $("visitWeight").value = fields.weight || "";
    $("visitHeight").value = fields.height || "";
    $("visitDiagnosis").value = fields.diagnosis || "";
    $("visitAdvice").value = fields.advice || "";
    $("visitFollowUp").value = fields.follow_up_date || "";
    $("visitSharedGuide").value = fields.shared_topic_id || "";
    $("medicineRows").innerHTML = "";
    (fields.medicines?.length ? fields.medicines : [{}]).forEach(addMedicineRow);
    $("savePrescription").textContent = item || visitData?.prescription ? "Update prescription" : "Save prescription";
    $("printPrescription").disabled = !item;
    $("demoPrescriptionNotice").hidden = !showDemo;
  }
  function fillGuideOptions() {
    const select = $("visitSharedGuide");
    const topics = window.healthTopicsData || [];
    select.innerHTML = '<option value="">No guide selected</option>' + topics.map(topic => `<option value="${escapeHTML(topic.id)}">${escapeHTML(topic.name)}</option>`).join("");
  }
  async function loadLeaveRequests() {
    const rows = await api("/api/doctor/leave-requests");
    $("leaveRequestList").innerHTML = rows.length ? rows.map(item => `<p class="doctor-muted">${escapeHTML(item.leave_date)} · ${escapeHTML(item.status)}${item.reason ? ` · ${escapeHTML(item.reason)}` : ""}</p>`).join("") : '<p class="doctor-muted">No leave requests yet.</p>';
  }
  function renderPatientHistory(result) {
    const p = result.patient;
    $("patientSummary").innerHTML = `<strong>${escapeHTML(p.name)}</strong><span>${p.birthDate ? `Date of birth: ${escapeHTML(p.birthDate)}` : "Date of birth not provided"}${p.gender ? ` · ${escapeHTML(p.gender)}` : ""}</span><span>${p.phone ? `Contact: ${escapeHTML(p.phone)}` : "Contact not provided"}</span><span><b>Completed visits at this hospital:</b> ${result.history.length}</span>${p.allergies ? `<span><b>Allergies:</b> ${escapeHTML(p.allergies)}</span>` : ""}${p.conditions ? `<span><b>Known conditions:</b> ${escapeHTML(p.conditions)}</span>` : ""}`;
    $("patientHistoryTitle").textContent = `Earlier visits at this hospital (${result.history.length})`;
    $("patientHistory").innerHTML = result.history.length ? result.history.map(item => `
      <article class="history-item"><strong>${escapeHTML(item.date)} · ${escapeHTML(item.time)} · ${escapeHTML(item.status)}</strong>
      <p>${escapeHTML(item.doctor_name)} · ${escapeHTML(item.specialty || "Consultation")}</p>
      <p><b>Diagnosis:</b> ${escapeHTML(item.diagnosis || "No typed prescription on record")}</p>
      ${item.medicines?.length ? `<p><b>Medicines:</b> ${escapeHTML(item.medicines.map(m=>`${m.name}${m.strength?` ${m.strength}`:""}`).join(", "))}</p>` : ""}</article>`).join("") : '<p class="doctor-muted">No earlier visits at this hospital are on record.</p>';
  }
  async function openVisit(appointmentId) {
    activeVisit = appointments.find(item => item.id === appointmentId) || null;
    visitData = null;
    $("visitOverlay").hidden = false;
    $("visitTitle").textContent = activeVisit ? `Visit for ${activeVisit.patient_name || "Patient"}` : "Loading visit details…";
    $("visitSubtitle").textContent = activeVisit ? `${activeVisit.date} · ${activeVisit.time} · ${activeVisit.hospital_name || "Hospital"}` : "Loading the selected appointment and prescription.";
    $("patientHistory").innerHTML = '<p class="doctor-muted">Loading patient history…</p>';
    $("prescriptionMessage").textContent = "";
    fillPrescription(null);
    try {
      visitData = await api(`/api/doctor/appointments/${encodeURIComponent(appointmentId)}/history`);
      activeVisit = visitData.appointment;
      $("visitTitle").textContent = `Visit for ${activeVisit.patient_name || "Patient"}`;
      $("visitSubtitle").textContent = `${activeVisit.date} · ${activeVisit.time} · ${activeVisit.hospital_name || "Hospital"}`;
      renderPatientHistory(visitData);
      fillPrescription(visitData.prescription, !visitData.prescription);
    } catch (error) { $("patientHistory").textContent = error.message; }
  }
  function printablePrescription(item) {
    const fields = [
      ["Blood pressure",item.blood_pressure],["Pulse",item.pulse],["Temperature",item.temperature],["Weight",item.weight],["Height",item.height]
    ].filter(([,value])=>value).map(([label,value])=>`<span><b>${escapeHTML(label)}:</b> ${escapeHTML(value)}</span>`).join(" &nbsp; · &nbsp; ");
    const medicineRows = (item.medicines||[]).map((m,index)=>`<tr><td>${index+1}</td><td><b>${escapeHTML(m.name)}</b>${m.strength?`<br>${escapeHTML(m.strength)}`:""}</td><td>${escapeHTML(m.dose||"—")}</td><td>${escapeHTML(m.frequency||"—")}</td><td>${escapeHTML(m.duration||"—")}</td><td>${escapeHTML(m.instructions||"—")}</td></tr>`).join("");
    const printWindow = window.open("", "_blank", "width=980,height=800");
    if (!printWindow) { alert("Allow pop-ups to print the prescription."); return; }
    printWindow.document.open();
    printWindow.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>Prescription · ${escapeHTML(item.patient_name)}</title><style>
      *{box-sizing:border-box}body{margin:0;padding:34px;color:#172b3a;font:14px Arial,sans-serif}header{display:flex;justify-content:space-between;gap:24px;border-bottom:2px solid #1d5967;padding-bottom:15px}h1{font-size:24px;margin:0 0 8px}h2{font-size:16px;margin:22px 0 10px}p{line-height:1.5;margin:5px 0}.hospital{text-align:right;color:#435e6a}.rx{font-size:28px;font-weight:bold;color:#087b86;margin:20px 0}.patient,.vitals,.note{padding:13px;border:1px solid #d9e4e9;border-radius:8px;margin:12px 0}.patient{display:grid;grid-template-columns:1fr 1fr;gap:7px}table{width:100%;border-collapse:collapse;margin:10px 0}th,td{border:1px solid #ccd8dd;padding:9px;text-align:left;vertical-align:top}th{background:#edf5f5}.sign{display:flex;justify-content:flex-end;margin-top:60px}.sign div{width:230px;border-top:1px solid #78909a;padding-top:8px;text-align:center}@media print{body{padding:15mm}.no-print{display:none}}
      </style></head><body><header><div><h1>${escapeHTML(item.hospital_name||"Hospital / Clinic")}</h1><p>${escapeHTML(item.hospital_address||"")}</p><p>${item.hospital_phone?`Contact: ${escapeHTML(item.hospital_phone)}`:""}</p></div><div class="hospital"><b>${escapeHTML(item.doctor_name||"Doctor")}</b><p>${escapeHTML(item.qualification||"")} · ${escapeHTML(item.specialty||"")}</p><p>Reg. No.: ${escapeHTML(item.registration_id||"")}</p></div></header>
      <div class="rx">℞ <span style="font-size:14px;font-weight:normal">Prescription</span></div><section class="patient"><span><b>Patient:</b> ${escapeHTML(item.patient_name||"")}</span><span><b>Date:</b> ${escapeHTML(item.created_at?new Date(item.created_at).toLocaleDateString():"")}</span><span><b>Appointment:</b> ${escapeHTML(item.appointment_date||activeVisit?.date||"")} · ${escapeHTML(item.appointment_time||activeVisit?.time||"")}</span><span><b>Follow-up:</b> ${escapeHTML(item.follow_up_date||"As advised")}</span></section>
      ${item.symptoms?`<h2>Symptoms / reason for visit</h2><p>${escapeHTML(item.symptoms)}</p>`:""}<h2>Diagnosis / clinical assessment</h2><p>${escapeHTML(item.diagnosis||"")}</p>${fields?`<div class="vitals">${fields}</div>`:""}<h2>Medicines</h2><table><thead><tr><th>#</th><th>Medicine</th><th>Dose</th><th>Frequency</th><th>Duration</th><th>Instructions</th></tr></thead><tbody>${medicineRows||'<tr><td colspan="6">No medicines prescribed</td></tr>'}</tbody></table>${item.advice?`<div class="note"><b>Advice:</b><br>${escapeHTML(item.advice)}</div>`:""}<div class="sign"><div>Doctor’s signature</div></div><p style="margin-top:35px;color:#73858e;font-size:11px">This prescription was created in the HealthCare+ prototype. Follow your doctor’s instructions and ask the clinic if anything is unclear.</p><script>window.onload=()=>setTimeout(()=>window.print(),250)<\/script></body></html>`);
    printWindow.document.close();
  }
  function printDailyReport(date, prescriptionsOnly = false) {
    const printWindow = window.open("", "_blank", "width=1040,height=850");
    if (!printWindow) { alert("Allow pop-ups to print or save the date-wise PDF."); return; }
    const selectedDate = date || today;
    (async () => {
      try {
        const [dayAppointments, dayPrescriptions] = await Promise.all([
          api(`/api/appointments?date=${encodeURIComponent(selectedDate)}`),
          api(`/api/prescriptions?date=${encodeURIComponent(selectedDate)}`)
        ]);
        const byAppointment = new Map(dayPrescriptions.map(item => [item.appointment_id,item]));
        const rows = (prescriptionsOnly ? dayAppointments.filter(item=>byAppointment.has(item.id)) : dayAppointments).map(appointment => {
          const rx=byAppointment.get(appointment.id);
          const medicines=(rx?.medicines||[]).map((medicine,index)=>`<tr><td>${index+1}</td><td>${escapeHTML(medicine.name)}${medicine.strength?`<br>${escapeHTML(medicine.strength)}`:""}</td><td>${escapeHTML(medicine.dose||"—")}</td><td>${escapeHTML(medicine.frequency||"—")}</td><td>${escapeHTML(medicine.duration||"—")}</td><td>${escapeHTML(medicine.instructions||"—")}</td></tr>`).join("");
          const vitals=rx?[ ["Blood pressure",rx.blood_pressure],["Pulse",rx.pulse],["Temperature",rx.temperature],["Weight",rx.weight],["Height",rx.height] ].filter(([,value])=>value).map(([label,value])=>`<span><b>${escapeHTML(label)}:</b> ${escapeHTML(value)}</span>`).join(" &nbsp; · &nbsp; "):"";
          return `<article class="visit"><header><div><h2>${escapeHTML(appointment.time)} · ${escapeHTML(appointment.patient_name||"Patient")}</h2><p>${escapeHTML(appointment.patient_phone||"Contact not provided")} · ${escapeHTML(appointment.status)}</p></div><span>${rx?"Prescription saved":"No prescription saved"}</span></header>${rx?`<p><b>Symptoms:</b> ${escapeHTML(rx.symptoms||"—")}</p><p><b>Diagnosis:</b> ${escapeHTML(rx.diagnosis||"—")}</p>${vitals?`<div class="vitals">${vitals}</div>`:""}<h3>Medicines</h3><table><thead><tr><th>#</th><th>Medicine</th><th>Dose</th><th>Frequency</th><th>Duration</th><th>Instructions</th></tr></thead><tbody>${medicines||'<tr><td colspan="6">No medicines recorded</td></tr>'}</tbody></table>${rx.advice?`<p><b>Advice:</b> ${escapeHTML(rx.advice)}</p>`:""}${rx.follow_up_date?`<p><b>Follow-up:</b> ${escapeHTML(rx.follow_up_date)}</p>`:""}`:'<p class="muted">This appointment has no saved prescription yet.</p>'}</article>`;
        }).join("");
        const hospitalName=dayPrescriptions[0]?.hospital_name||dayAppointments[0]?.hospital_name||"Hospital / Clinic";
        const title=prescriptionsOnly?"Prescription records":"Daily appointments and records";
        printWindow.document.open();
        printWindow.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${escapeHTML(title)} · ${escapeHTML(selectedDate)}</title><style>*{box-sizing:border-box}body{margin:0;padding:28px;color:#173548;font:13px Arial,sans-serif}header{display:flex;justify-content:space-between;gap:15px;border-bottom:2px solid #087b86;padding-bottom:12px;margin-bottom:14px}h1{font-size:22px;margin:0 0 5px}h2{font-size:15px;margin:0}h3{font-size:13px;margin:12px 0 6px}.muted,p{color:#526b78;line-height:1.45}.visit{border:1px solid #cfdbdf;border-radius:9px;padding:14px;margin:12px 0;page-break-inside:avoid}.visit header{align-items:center;border-bottom:1px solid #e0e8eb;margin-bottom:8px}.visit p{margin:5px 0}.vitals{padding:9px;background:#f0f7f6;border-radius:7px;margin:9px 0}table{width:100%;border-collapse:collapse;margin:8px 0}th,td{padding:7px;border:1px solid #cfdbdf;text-align:left;vertical-align:top;font-size:11px}th{background:#eef5f6}.hint{font-size:10px}@media print{body{padding:12mm}.visit{break-inside:avoid}}</style></head><body><header><div><h1>${escapeHTML(hospitalName)}</h1><p>${escapeHTML(title)} · ${escapeHTML(selectedDate)}</p><p>${escapeHTML(currentDoctorName)}</p></div><div class="hint">Choose <b>Save as PDF</b> in the print dialog to download this date-wise report.</div></header>${rows||'<p class="muted">No records found for this date.</p>'}<script>window.onload=()=>setTimeout(()=>window.print(),250)<\/script></body></html>`);
        printWindow.document.close();
      } catch(error) { printWindow.close(); alert(error.message); }
    })();
  }
  document.querySelectorAll("[data-panel], [data-doctor-panel]").forEach(button => button.addEventListener("click", () => {
    const name = button.dataset.panel || button.dataset.doctorPanel;
    document.querySelectorAll(".doctor-panel").forEach(panel => panel.classList.toggle("active", panel.id === `panel-${name}`));
    document.querySelectorAll(".nav-link[data-panel]").forEach(link => link.classList.toggle("active", link.dataset.panel === name));
    $("breadcrumbName").textContent = name === "overview" ? "Today’s Schedule" : name.charAt(0).toUpperCase() + name.slice(1);
    $("sidebar").classList.remove("open");
    if (name === "appointments") loadAppointments().catch(error => { $("apiStatus").textContent = error.message; });
    if (name === "records") loadPrescriptions().catch(error => { $("apiStatus").textContent = error.message; });
  }));
  async function changeAppointmentDate(value) {
    const date = value || today;
    $("appointmentDateFilter").value = date;
    $("overviewDateFilter").value = date;
    $("recordsDateFilter").value = date;
    try { await Promise.all([loadAppointments(),loadPrescriptions()]); } catch (error) { $("apiStatus").textContent = error.message; }
  }
  $("appointmentDateFilter").addEventListener("change",event=>changeAppointmentDate(event.target.value));
  $("overviewDateFilter").addEventListener("change",event=>changeAppointmentDate(event.target.value));
  $("recordsDateFilter").addEventListener("change",event=>changeAppointmentDate(event.target.value));
  $("appointmentPatientSearch").addEventListener("input",renderAppointments);
  $("refreshAppointments").addEventListener("click",()=>loadAppointments().catch(error=>alert(error.message)));
  $("refreshRecords").addEventListener("click",()=>loadPrescriptions().catch(error=>alert(error.message)));
  $("downloadDayReport").addEventListener("click",()=>printDailyReport($("appointmentDateFilter").value));
  $("downloadPrescriptionReport").addEventListener("click",()=>printDailyReport($("recordsDateFilter").value,true));
  $("appointmentRecords").addEventListener("click",event=>{const button=event.target.closest("[data-open-visit]");if(button)openVisit(button.dataset.openVisit);});
  $("overviewAppointments").addEventListener("click",event=>{const button=event.target.closest("[data-open-visit]");if(button)openVisit(button.dataset.openVisit);});
  document.addEventListener("click",async event=>{
    const statusButton=event.target.closest("[data-appointment-status]");
    if(statusButton){statusButton.disabled=true;try{await api(`/api/appointments/${encodeURIComponent(statusButton.dataset.appointmentId)}`,{method:"PATCH",body:JSON.stringify({status:statusButton.dataset.appointmentStatus})});await loadAppointments();}catch(error){alert(error.message);}finally{statusButton.disabled=false;}return;}
    if(event.target.closest("#nextPatientButton")){const next=appointments.filter(item=>["pending","confirmed"].includes(item.status)).sort((a,b)=>String(a.time).localeCompare(String(b.time)))[0];if(next)openVisit(next.id);else alert("No pending patient remains for this date.");}
  });
  $("doctorRecords").addEventListener("click",event=>{
    const appointmentButton=event.target.closest("[data-open-visit]");
    if(appointmentButton){openVisit(appointmentButton.dataset.openVisit);return;}
    const printButton=event.target.closest("[data-print-record]");
    if(printButton){const item=prescriptions.find(record=>record.id===printButton.dataset.printRecord);if(item)printablePrescription(item);return;}
  });
  $("addMedicine").addEventListener("click",()=>addMedicineRow());
  $("loadDemoPrescription").addEventListener("click",()=>{
    if(visitData?.prescription&&!confirm("Load the demo placeholders over the current unsaved form? The saved prescription will remain unchanged until you save."))return;
    fillPrescription(null,true);
    $("prescriptionMessage").textContent="Demo placeholders loaded. Replace every DEMO ONLY field before saving.";
  });
  $("clearDemoPrescription").addEventListener("click",()=>{
    fillPrescription(null,false);
    $("prescriptionMessage").textContent="Demo sample cleared. Enter the visit details and medicines prescribed by the clinician.";
    $("visitSymptoms").focus();
  });
  $("medicineRows").addEventListener("click",event=>{const button=event.target.closest("[data-remove-medicine]");if(!button)return;const rows=document.querySelectorAll(".medicine-row");if(rows.length===1){button.closest(".medicine-row").querySelectorAll("input").forEach(input=>input.value="");button.closest(".medicine-row").querySelector("select").value="";}else button.closest(".medicine-row").remove();});
  $("closeVisit").addEventListener("click",()=>{$("visitOverlay").hidden=true;});
  $("visitOverlay").addEventListener("click",event=>{if(event.target===$("visitOverlay"))$("visitOverlay").hidden=true;});
  document.addEventListener("keydown",event=>{if(event.key==="Escape")$("visitOverlay").hidden=true;});
  $("prescriptionForm").addEventListener("submit",async event=>{
    event.preventDefault();if(!activeVisit)return;
    const medicineRows=readMedicineRows();
    const demoFields=[$("visitSymptoms").value,$("visitDiagnosis").value,$("visitAdvice").value,...medicineRows.map(item=>item.name)];
    if(demoFields.some(value=>/DEMO ONLY/i.test(value))){
      $("prescriptionMessage").textContent="Remove every DEMO ONLY placeholder and enter the clinician’s actual visit details before saving.";
      return;
    }
    const button=$("savePrescription");button.disabled=true;$("prescriptionMessage").textContent="Saving prescription to the patient’s Medical Records…";
    const payload={symptoms:$("visitSymptoms").value.trim(),bloodPressure:$("visitBP").value.trim(),pulse:$("visitPulse").value.trim(),temperature:$("visitTemperature").value.trim(),weight:$("visitWeight").value.trim(),height:$("visitHeight").value.trim(),diagnosis:$("visitDiagnosis").value.trim(),medicines:medicineRows,advice:$("visitAdvice").value.trim(),followUpDate:$("visitFollowUp").value,sharedTopicId:$("visitSharedGuide").value};
    try{
      const saved=await api(`/api/doctor/appointments/${encodeURIComponent(activeVisit.id)}/prescription`,{method:"PUT",body:JSON.stringify(payload)});
      saved.appointment_date=activeVisit.date;saved.appointment_time=activeVisit.time;visitData.prescription=saved;
      $("prescriptionMessage").textContent="Saved to the patient’s Medical Records. You can print the prescription now.";
      $("demoPrescriptionNotice").hidden=true;
      $("savePrescription").textContent="Update prescription";$("printPrescription").disabled=false;
      await Promise.all([loadAppointments(),loadPrescriptions()]);
    }catch(error){$("prescriptionMessage").textContent=error.message;}
    finally{button.disabled=false;}
  });
  $("printPrescription").addEventListener("click",()=>{if(visitData?.prescription)printablePrescription({...visitData.prescription,appointment_date:activeVisit?.date,appointment_time:activeVisit?.time});});
  $("leaveRequestForm").addEventListener("submit",async event=>{event.preventDefault();const button=event.currentTarget.querySelector("button[type=submit]");button.disabled=true;try{await api("/api/doctor/leave-requests",{method:"POST",body:JSON.stringify({date:$("leaveDate").value,reason:$("leaveReason").value})});$("leaveRequestMessage").textContent="Sent to the hospital for approval.";event.currentTarget.reset();await loadLeaveRequests();}catch(error){$("leaveRequestMessage").textContent=error.message;}finally{button.disabled=false;}});
  $("logoutBtn").addEventListener("click",async()=>{try{await api("/api/auth/logout",{method:"POST",body:"{}"});}finally{location.href="login.html";}});
  $("mobileMenu").addEventListener("click",()=>$("sidebar").classList.toggle("open"));
});
