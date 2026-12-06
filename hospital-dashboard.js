document.addEventListener("DOMContentLoaded", async () => {
  const $ = id => document.getElementById(id);
  const escapeHTML = value => String(value ?? "").replace(/[&<>"']/g, char => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#039;"})[char]);
  let account = null, hospital = null, doctors = [], camps = [], campRegistrations = [], appointmentRows = [], leaveRequests = [];
  const api = async (url, options = {}) => {
    const response = await fetch(url, {credentials:"same-origin",...options,headers:{"Content-Type":"application/json","X-Healthcare-Portal":"hospital",...(options.headers||{})}});
    const body = await window.healthcareReadJson(response,"Hospital portal");
    if (!response.ok) throw new Error(body.error || `Request failed (${response.status})`);
    return body;
  };
  async function loadProfile() {
    const session = await api("/api/auth/me");
    if (session.role !== "hospital") { location.replace("login.html"); return false; }
    account = session;
    const result = await api("/api/hospital/profile");
    hospital = result.hospital;
    $("adminName").textContent = result.account.name;
    $("avatar").textContent = (hospital.name||"H").trim().charAt(0).toUpperCase();
    $("topAdminName").textContent = result.account.name;
    $("topAvatar").textContent = (hospital.name||"H").trim().charAt(0).toUpperCase();
    $("welcomeHospitalName").textContent = hospital.name;
    $("hospitalName").textContent = hospital.name;
    $("hospitalAddress").textContent = hospital.address;
    $("hospitalCity").textContent = hospital.area || "—";
    $("hospitalDistrict").textContent = hospital.district || "—";
    $("hospitalState").textContent = hospital.state || "—";
    $("hospitalPincode").textContent = hospital.pincode || "—";
    $("hospitalPhone").textContent = hospital.phone || "Not provided";
    $("profileState").value = hospital.state || "";
    $("profileDistrict").value = hospital.district || "";
    $("profileArea").value = hospital.area || "";
    $("profilePincode").value = hospital.pincode || "";
    $("profilePhone").value = hospital.phone || "";
    $("profileAddress").value = hospital.address || "";
    if (!$("campCity").value) $("campCity").value = hospital.area || "";
    if (!$("campDistrict").value) $("campDistrict").value = hospital.district || "";
    if (!$("campState").value) $("campState").value = hospital.state || "";
    if (!$("campAddress").value) $("campAddress").value = hospital.address || "";
    return true;
  }
  function renderCampDoctorOptions() {
    const select = $("campDoctorId");
    const available = doctors.filter(doctor => doctor.active);
    const selected = select.value;
    select.innerHTML = '<option value="">Select an active doctor</option>' + available.map(doctor => `<option value="${escapeHTML(doctor.id)}">${escapeHTML(doctor.name)} · ${escapeHTML(doctor.specialty)}</option>`).join("");
    if (available.some(doctor => doctor.id === selected)) select.value = selected;
    select.disabled = !available.length;
    $("publishCampButton").disabled = !available.length;
    if (!available.length) { $("campFormMessage").dataset.noActiveDoctor = "1"; $("campFormMessage").textContent = "Add or reactivate a doctor before creating a camp."; }
    else if ($("campFormMessage").dataset.noActiveDoctor === "1") { delete $("campFormMessage").dataset.noActiveDoctor; $("campFormMessage").textContent = ""; }
  }
  function fillCampTopics() {
    const select = $("campTopic");
    const topics = window.healthTopicsData || [];
    select.innerHTML = '<option value="">No topic linked</option>' + topics.map(topic => '<option value="' + escapeHTML(topic.id) + '">' + escapeHTML(topic.name) + '</option>').join("");
  }
  async function loadLeaveRequests() {
    leaveRequests = await api("/api/hospital/leave-requests");
    const cards = leaveRequests.map(item => '<article class="camp-registration-card"><div><strong>' + escapeHTML(item.doctor_name) + '</strong><p>' + escapeHTML(item.leave_date) + (item.reason ? ' · ' + escapeHTML(item.reason) : '') + '</p></div><span class="status">' + escapeHTML(item.status) + '</span>' + (item.status === "pending" ? '<div class="actions"><button type="button" class="primary-btn" data-leave-review="approved" data-leave-id="' + escapeHTML(item.id) + '">Approve</button><button type="button" class="danger" data-leave-review="rejected" data-leave-id="' + escapeHTML(item.id) + '">Reject</button></div>' : '') + '</article>').join("");
    $("leaveRequestList").innerHTML = '<h3>Doctor leave requests</h3>' + (cards || '<p class="empty-state">No doctor leave requests.</p>') + (leaveRequests.length ? "" : "");
  }
  function renderAppointmentDoctorOptions() {
    const selected = $("appointmentDoctorFilter").value || $("appointmentFullDoctorFilter").value;
    const options = '<option value="">All doctors</option>' + doctors.map(doctor => `<option value="${escapeHTML(doctor.id)}">${escapeHTML(doctor.name)} · ${escapeHTML(doctor.specialty)}</option>`).join("");
    $("appointmentDoctorFilter").innerHTML = options;
    $("appointmentFullDoctorFilter").innerHTML = options;
    if (doctors.some(doctor => String(doctor.id) === selected)) {
      $("appointmentDoctorFilter").value = selected;
      $("appointmentFullDoctorFilter").value = selected;
    }
  }
  async function loadDoctors() {
    doctors = await api("/api/hospital/doctors");
    $("doctorCount").textContent = doctors.length;
    $("activeCount").textContent = doctors.filter(item => item.active).length;
    $("inactiveCount").textContent = doctors.filter(item => !item.active).length;
    $("doctorList").innerHTML = doctors.length ? doctors.map(doctor => `
      <article class="doctor-card"><div><h3>${escapeHTML(doctor.name)} <span class="status ${doctor.active?'':'off'}">${doctor.active?'Active':'Inactive'}</span></h3>
        <p>${escapeHTML(doctor.specialty)} · ${escapeHTML(doctor.qualification)}</p><p>${escapeHTML(doctor.email)} · ${escapeHTML(doctor.registration_id)}</p><p>${escapeHTML(doctor.experience)} · ₹${Number(doctor.fee)} · ${escapeHTML(doctor.days)}</p><p>Public contact: ${escapeHTML(doctor.phone||"Not provided")}</p><form class="doctor-contact-form" data-doctor-contact="${escapeHTML(doctor.id)}"><label>Public phone number<input name="phone" type="tel" required inputmode="tel" pattern="[0-9+() -]{7,18}" maxlength="18" value="${escapeHTML(doctor.phone||"")}" placeholder="+91 98765 43210"></label><button type="submit">Save contact</button></form></div>
        <div class="actions"><button class="${doctor.active?'danger':''}" data-doctor-toggle="${escapeHTML(doctor.id)}" data-active="${doctor.active?0:1}">${doctor.active?'Deactivate':'Reactivate'}</button></div></article>`).join("") : '<div class="empty">No doctors registered at this hospital yet. Add the first doctor using the form.</div>';
    renderCampDoctorOptions();
    [...$("doctorList").querySelectorAll(".doctor-card")].forEach((card,index)=>{
      const doctor=doctors[index];if(!doctor)return;
      const details=document.createElement("details");details.className="schedule-editor";
      details.innerHTML='<summary>Manage weekly availability</summary><form data-doctor-schedule="'+escapeHTML(doctor.id)+'"><label>Working days (Mon,Tue…)<input name="days" value="'+escapeHTML((doctor.availability_days||[]).join(","))+'"></label><label>Maximum patients per slot<input name="maxPatients" type="number" min="1" max="100" value="'+(Number(doctor.max_patients)||10)+'"></label><label>Languages<input name="languages" value="'+escapeHTML((doctor.languages||[]).join(", "))+'"></label><button type="submit">Save schedule</button></form>';
      card.append(details);
    });
    renderAppointmentDoctorOptions();
  }
  const formatDate = value => value ? new Date(`${value}T00:00:00`).toLocaleDateString(undefined,{weekday:"short",day:"numeric",month:"short",year:"numeric"}) : "Date not set";
  async function loadCamps() {
    camps = await api("/api/hospital/camps");
    const now=new Date(),todayKey=`${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,"0")}-${String(now.getDate()).padStart(2,"0")}`;
    const upcoming=camps.filter(camp=>camp.date>=todayKey).sort((a,b)=>String(a.date).localeCompare(String(b.date)));
    $("overviewCampCount").textContent=upcoming.length;
    $("overviewCampList").innerHTML = upcoming.length ? upcoming.slice(0,4).map(camp => {
      const parts=String(camp.date||"").split("-"), day=parts[2]||"—";
      const month=parts[1]?new Date(Number(parts[0]),Number(parts[1])-1,1).toLocaleDateString(undefined,{month:"short"}):"DATE";
      return `<a class="overview-camp-item" href="#section-medical-camps" data-scroll="medical-camps"><span class="camp-date-badge"><b>${escapeHTML(day)}</b><small>${escapeHTML(month)}</small></span><span><strong>${escapeHTML(camp.name)}</strong><small class="camp-item-place">${escapeHTML(camp.city)}, ${escapeHTML(camp.district)} · ${escapeHTML(camp.time)}</small></span><i class="fa-solid fa-chevron-right camp-item-arrow" aria-hidden="true"></i></a>`;
    }).join("") : '<div class="empty-state">No upcoming camps yet. Create a camp to see it here.</div>';
    $("campList").innerHTML = camps.length ? camps.map(camp => {
      const isPast = camp.date < todayKey;
      const registered = Number(camp.registered_count) || 0;
      const remaining = Math.max(0, Number(camp.seats) - registered);
      return `<article class="camp-card"><h3>${escapeHTML(camp.name)} <span class="status ${isPast?'off':''}">${isPast?'Past':'Upcoming'}</span></h3><div class="camp-doctor"><strong>Responsible doctor:</strong> ${escapeHTML(camp.doctor_name || camp.organizer)} · ${escapeHTML(camp.doctor_specialty || "Specialty not listed")} · ${escapeHTML(camp.doctor_qualification || "Qualification not listed")}</div><div class="camp-meta"><span>${escapeHTML(formatDate(camp.date))}</span><span>${escapeHTML(camp.time)}</span><span>${escapeHTML(camp.city)}, ${escapeHTML(camp.district)}</span><span>${registered} registered · ${remaining} places left</span></div><p><strong>Venue:</strong> ${escapeHTML(camp.address)}</p><p><strong>Services:</strong> ${escapeHTML((camp.services||[]).join(", "))}</p>${camp.description?`<p>${escapeHTML(camp.description)}</p>`:""}</article>`;
    }).join("") : '<div class="empty">No camps have been created for this hospital yet.</div>';
    [...$("campList").querySelectorAll(".camp-card")].forEach((card,index)=>{const topic=(window.healthTopicsData||[]).find(item=>item.id===camps[index]?.topic_id);if(!topic)return;const link=document.createElement("a");link.href="../verified-information.html?topic="+encodeURIComponent(topic.id);link.textContent="Related guide: "+topic.name+" →";card.append(link);});
  }
  async function loadCampRegistrations() {
    campRegistrations = await api("/api/hospital/camp-registrations");
    $("overviewRegistrationCount").textContent=campRegistrations.filter(item=>item.status==="registered").length;
    const selectedDate = $("appointmentDate").value;
    $("overviewNoShowCount").textContent=appointmentRows.filter(item=>item.date===selectedDate&&(item.workflow_status||item.status)==="no-show").length;
    $("overviewRegistrationList").innerHTML = campRegistrations.length ? campRegistrations.slice(0,4).map(item => `<div class="overview-registration-row"><div><strong>${escapeHTML(item.patient_name || "Patient")}</strong><small>${escapeHTML(item.patient_phone || "Contact not provided")}</small></div><div><strong>${escapeHTML(item.camp_name)}</strong><small>${escapeHTML(formatDate(item.camp_date))} · ${escapeHTML(item.camp_time)}</small></div><span class="status registration-status ${item.status === "registered" ? "" : "off"}">${escapeHTML(item.status)}</span></div>`).join("") : '<div class="empty-state">No camp registrations have been received yet.</div>';
    $("campRegistrationList").innerHTML = campRegistrations.length ? campRegistrations.map(item => `<article class="camp-registration-card"><div class="camp-patient"><strong>${escapeHTML(item.patient_name || "Patient")}</strong><p>${escapeHTML(item.patient_phone || "Contact not provided")}</p></div><div><strong>${escapeHTML(item.camp_name)}</strong><p>${escapeHTML(formatDate(item.camp_date))} · ${escapeHTML(item.camp_time)}</p></div><div><strong>${escapeHTML(item.doctor_name)} · ${escapeHTML(item.doctor_specialty || "")}</strong><p>${escapeHTML(item.city)}, ${escapeHTML(item.district)}</p></div><div><span class="status ${item.status === "registered" ? "" : "off"}">${escapeHTML(item.status)}</span><p>${Number(item.attendees)} ${Number(item.attendees) === 1 ? "attendee" : "attendees"}</p></div></article>`).join("") : '<div class="empty">No patient registrations have been submitted for this hospital’s camps yet.</div>';
    $("campRegistrationStatus").textContent = `${campRegistrations.filter(item => item.status === "registered").length} active registration${campRegistrations.filter(item => item.status === "registered").length === 1 ? "" : "s"} across this hospital’s camps.`;
  }
  async function loadAppointments() {
    const date = $("appointmentDate").value || $("appointmentFullDate").value;
    $("appointmentDate").value = date;
    $("appointmentFullDate").value = date;
    const query = date ? `?date=${encodeURIComponent(date)}` : "";
    appointmentRows = await api(`/api/hospital/appointments${query}`);
    renderAppointmentSchedule();
  }
  function renderAppointmentSchedule() {
    const selectedDoctor = $("appointmentDoctorFilter").value || $("appointmentFullDoctorFilter").value;
    const appointments = appointmentRows.filter(item => !selectedDoctor || String(item.doctor_id) === selectedDoctor);
    $("overviewAppointmentCount").textContent=appointments.length;
    $("overviewNoShowCount").textContent=appointments.filter(item=>(item.workflow_status||item.status)==="no-show").length;
    const doctor = doctors.find(item => String(item.id) === selectedDoctor);
    if (!appointments.length) {
      const emptyText = doctor ? `No appointments for ${escapeHTML(doctor.name)} on this date.` : "No appointments for this date.";
      $("appointmentList").innerHTML = `<div class="empty-state">${emptyText}</div>`;
      $("overviewSchedule").innerHTML = `<div class="empty-state">${emptyText} New bookings will appear here.</div>`;
      $("appointmentStatus").textContent = doctor ? `Showing ${doctor.name} · 0 appointments.` : "No bookings found for this hospital on the selected date.";
      return;
    }
    const groups = new Map();
    for (const appointment of appointments) {
      const key = `${appointment.date}|${appointment.time}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(appointment);
    }
    const formatDate = value => new Date(`${value}T00:00:00`).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short", year: "numeric" });
  const statusLabel = value => value === "waiting" ? "Waiting" : value === "pending" ? "Pending confirmation" : value === "no-show" ? "No-show" : value === "completed" ? "Completed" : "Confirmed";
    const groupMarkup = [...groups.entries()].map(([key, items]) => {
      const [dateValue, time] = key.split("|");
      return `<section class="slot-group"><header class="slot-heading"><strong>${escapeHTML(formatDate(dateValue))} · ${escapeHTML(time)}</strong><small>${items.length} booking${items.length === 1 ? "" : "s"}</small></header>${items.map(item => `<article class="appointment-row"><div><strong>${escapeHTML(item.patient_name || "Patient")}</strong><small>${escapeHTML(item.patient_phone || "Contact not provided")}</small></div><div><strong>${escapeHTML(item.doctor_name)}</strong><small>${escapeHTML(item.specialty)}</small></div><div><span class="appointment-status ${item.status === "waiting" ? "waiting" : ""}">${statusLabel(item.status)}</span><small>${item.status === "waiting" ? `Waiting no. ${Number(item.waiting_number) || "—"}` : `Token ${Number(item.token) || "—"}`}</small></div><div class="booking-ref"><strong>${escapeHTML(item.id)}</strong><small>₹${Number(item.fee) || 0} · ${escapeHTML(item.patient_for || "Patient")}</small></div></article>`).join("")}</section>`;
    }).join("");
    $("appointmentList").innerHTML = groupMarkup;
    $("overviewSchedule").innerHTML = appointments.slice(0,5).map(item => `<div class="overview-appointment-row"><div><strong>${escapeHTML(item.patient_name || "Patient")}</strong><small>${escapeHTML(item.patient_phone || "Contact not provided")}</small></div><div><strong>${escapeHTML(item.time)} · ${escapeHTML(item.doctor_name)}</strong><small>${escapeHTML(item.specialty)} · Token ${Number(item.token) || "—"}</small></div><span class="appointment-status ${item.status === "waiting" ? "waiting" : ""}">${statusLabel(item.status)}</span></div>`).join("") + (appointments.length>5 ? `<a class="overview-more" href="#section-appointments" data-scroll="appointments">View all ${appointments.length} appointments <i class="fa-solid fa-arrow-right" aria-hidden="true"></i></a>` : "");
    $("appointmentStatus").textContent = `${appointments.length} appointment${appointments.length === 1 ? "" : "s"} for ${doctor ? escapeHTML(doctor.name) : "all hospital doctors"} on ${escapeHTML(formatDate($("appointmentDate").value))}.`;
  }
  const today = new Date();
  $("appointmentDate").value = `${today.getFullYear()}-${String(today.getMonth()+1).padStart(2,"0")}-${String(today.getDate()).padStart(2,"0")}`;
  $("appointmentFullDate").value = $("appointmentDate").value;
  const todayKey = new Date();
  $("campDate").min = `${todayKey.getFullYear()}-${String(todayKey.getMonth()+1).padStart(2,"0")}-${String(todayKey.getDate()).padStart(2,"0")}`;
  fillCampTopics();
  try { if (await loadProfile()) { await Promise.all([loadDoctors(), loadAppointments(), loadCamps(), loadCampRegistrations(), loadLeaveRequests()]); $("apiStatus").textContent = "Connected to the hospital database."; } }
  catch (error) { if (error.message.toLowerCase().includes("sign in")) { location.replace("login.html"); return; } $("apiStatus").textContent = `Connection issue: ${error.message}`; }
  $("refreshDoctors").addEventListener("click", () => loadDoctors().catch(error => { $("doctorStatus").textContent = error.message; }));
  $("refreshCamps").addEventListener("click", () => loadCamps().catch(error => { $("campFormMessage").textContent = error.message; }));
  $("refreshCampRegistrations").addEventListener("click", () => loadCampRegistrations().catch(error => { $("campRegistrationStatus").textContent = error.message; }));
  $("refreshAppointments").addEventListener("click", () => loadAppointments().catch(error => { $("appointmentStatus").textContent = error.message; }));
  $("refreshAppointmentsFull").addEventListener("click", () => loadAppointments().catch(error => { $("appointmentStatus").textContent = error.message; }));
  $("appointmentDate").addEventListener("change", () => { $("appointmentFullDate").value=$("appointmentDate").value; loadAppointments().catch(error => { $("appointmentStatus").textContent = error.message; }); });
  $("appointmentFullDate").addEventListener("change", () => { $("appointmentDate").value=$("appointmentFullDate").value; loadAppointments().catch(error => { $("appointmentStatus").textContent = error.message; }); });
  $("appointmentDoctorFilter").addEventListener("change", () => { $("appointmentFullDoctorFilter").value=$("appointmentDoctorFilter").value; renderAppointmentSchedule(); });
  $("appointmentFullDoctorFilter").addEventListener("change", () => { $("appointmentDoctorFilter").value=$("appointmentFullDoctorFilter").value; renderAppointmentSchedule(); });
  $("doctorList").addEventListener("click", async event => {
    const button = event.target.closest("[data-doctor-toggle]"); if (!button) return;
    button.disabled = true;
    try { await api(`/api/hospital/doctors/${encodeURIComponent(button.dataset.doctorToggle)}`,{method:"PATCH",body:JSON.stringify({active:Number(button.dataset.active)})}); await loadDoctors(); }
    catch (error) { $("doctorStatus").textContent = error.message; }
    finally { button.disabled = false; }
  });
  $("doctorList").addEventListener("submit", async event=>{
    const contactForm=event.target.closest("[data-doctor-contact]");
    if(contactForm){event.preventDefault();const button=contactForm.querySelector("button[type=submit]");button.disabled=true;try{const values=Object.fromEntries(new FormData(contactForm));await api("/api/hospital/doctors/"+encodeURIComponent(contactForm.dataset.doctorContact),{method:"PATCH",body:JSON.stringify({phone:values.phone})});$("doctorStatus").textContent="Doctor public contact number saved for patients.";await loadDoctors();}catch(error){$("doctorStatus").textContent=error.message;}finally{button.disabled=false;}return;}
    const form=event.target.closest("[data-doctor-schedule]");if(!form)return;event.preventDefault();const values=Object.fromEntries(new FormData(form));const payload={maxPatients:Number(values.maxPatients),availabilityDays:String(values.days||"").split(/[,;]+/).map(value=>value.trim()).filter(Boolean),languages:String(values.languages||"").split(/[,;]+/).map(value=>value.trim()).filter(Boolean)};try{await api("/api/hospital/doctors/"+encodeURIComponent(form.dataset.doctorSchedule)+"/schedule",{method:"PUT",body:JSON.stringify(payload)});$("doctorStatus").textContent="Doctor weekly availability saved.";await loadDoctors();}catch(error){$("doctorStatus").textContent=error.message;}
  });
  $("leaveRequestList").addEventListener("click",async event=>{const button=event.target.closest("[data-leave-review]");if(!button)return;button.disabled=true;try{await api("/api/hospital/leave-requests/"+encodeURIComponent(button.dataset.leaveId),{method:"PATCH",body:JSON.stringify({status:button.dataset.leaveReview})});await Promise.all([loadLeaveRequests(),loadDoctors()]);}catch(error){$("doctorStatus").textContent=error.message;}finally{button.disabled=false;}});
  $("doctorForm").addEventListener("submit", async event => {
    event.preventDefault(); const form=event.currentTarget,button=$("addDoctorButton"); button.disabled=true; $("formMessage").textContent="Creating doctor account…";
    const payload=Object.fromEntries(new FormData(form)); payload.fee=Number(payload.fee||0); payload.city=hospital?.area||"";
    try { const result=await api("/api/hospital/doctors",{method:"POST",body:JSON.stringify(payload)}); form.reset(); $("formMessage").style.color="#13805f"; $("formMessage").textContent=`${result.doctor.name} has been added to ${hospital.name}. Share the initial password privately.`; await loadDoctors(); }
    catch(error) { $("formMessage").style.color="#a34343"; $("formMessage").textContent=error.message; }
    finally { button.disabled=false; }
  });
  $("campForm").addEventListener("submit", async event => {
    event.preventDefault();
    const form=event.currentTarget,button=$("publishCampButton"),message=$("campFormMessage");
    const payload=Object.fromEntries(new FormData(form));
    payload.seats=Number(payload.seats);
    payload.services=String(payload.services||"").split(",").map(value=>value.trim()).filter(Boolean);
    button.disabled=true;message.style.color="#617983";message.textContent="Publishing camp…";
    try {
      const camp=await api("/api/hospital/camps",{method:"POST",body:JSON.stringify(payload)});
      form.reset();
      $("campSeats").value="50";
      $("campCity").value=hospital?.area||"";$("campDistrict").value=hospital?.district||"";$("campState").value=hospital?.state||"";$("campAddress").value=hospital?.address||"";
      message.style.color="#13805f";message.textContent=`${camp.name} published under ${camp.doctor_name}.`;
      renderCampDoctorOptions();
      await Promise.all([loadCamps(),loadCampRegistrations()]);
    } catch(error) { message.style.color="#a34343";message.textContent=error.message; }
    finally { button.disabled=!doctors.some(doctor=>doctor.active); }
  });
  $("hospitalProfileForm").addEventListener("submit", async event => {
    event.preventDefault();
    const form=event.currentTarget,button=$("saveHospitalProfile"),message=$("profileMessage");
    const payload=Object.fromEntries(new FormData(form));
    button.disabled=true;message.style.color="#617983";message.textContent="Saving hospital details…";
    try {
      await api("/api/hospital/profile",{method:"PUT",body:JSON.stringify(payload)});
      await loadProfile();
      message.style.color="#13805f";message.textContent="Hospital location and contact details saved. Patients can now filter by this district.";
    } catch(error) { message.style.color="#a34343";message.textContent=error.message; }
    finally { button.disabled=false; }
  });
  $("logoutBtn").addEventListener("click",async()=>{try{await api("/api/auth/logout",{method:"POST",body:"{}"});}finally{location.href="login.html";}});
  $("mobileMenu").addEventListener("click",()=>$("sidebar").classList.toggle("open"));
  const sectionLabels={overview:"Hospital overview",appointments:"Appointments","medical-camps":"Medical camps","camp-registrations":"Camp registrations",doctors:"Doctors","hospital-location":"Hospital profile"};
  document.addEventListener("click",event=>{
    const button=event.target.closest("[data-scroll]");
    if(!button)return;
    event.preventDefault();
    const target=button.dataset.scroll;
    document.querySelectorAll(".page-section").forEach(panel=>panel.classList.toggle("active",panel.id===`section-${target}`));
    document.querySelectorAll(".side-nav .nav-link[data-scroll]").forEach(link=>link.classList.toggle("active",link.dataset.scroll===target));
    $("sectionTitle").textContent=sectionLabels[target]||"Overview";
    $("breadcrumbName").textContent=sectionLabels[target]||"Hospital workspace";
    $("sidebar").classList.remove("open");
    if(button.hasAttribute("data-open-add-doctor"))$("addDoctorDetails").open=true;
    if(target==="appointments")loadAppointments().catch(error=>$("appointmentStatus").textContent=error.message);
    if(target==="medical-camps")loadCamps().catch(error=>$("campFormMessage").textContent=error.message);
    if(target==="camp-registrations")loadCampRegistrations().catch(error=>$("campRegistrationStatus").textContent=error.message);
    if(target==="doctors")loadDoctors().catch(error=>$("doctorStatus").textContent=error.message);
    window.scrollTo({top:0,behavior:"smooth"});
  });
});
