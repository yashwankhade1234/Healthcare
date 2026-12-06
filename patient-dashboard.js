
document.addEventListener("DOMContentLoaded", async () => {
  const $ = (id) => document.getElementById(id);
  const STORAGE_KEY = "healthcarePatientPortal";
  let authUser;
  try {
    const authResponse = await fetch("/api/auth/me", { credentials: "same-origin" });
    if (!authResponse.ok) throw new Error("Please log in first.");
    authUser = await window.healthcareReadJson(authResponse, "Patient session");
    if (authUser.role !== "patient") { location.replace("/patient_login.html"); return; }
  } catch {
    location.replace("patient_login.html");
    return;
  }

  const defaultData = {
    profile: { name: "Patient", email: "", phone: "", city: "", birthDate: "", gender: "", bloodGroup: "", address: "", emergencyContact: "", allergies: "", conditions: "" },
    appointments: [],
    records: [],
    campRegistrations: [],
    notifications: [
      { title: "Welcome to HealthCare+", message: "Your patient portal is ready to use.", date: "Today" }
    ]
  };

  let data;
  try {
    data = JSON.parse(localStorage.getItem(STORAGE_KEY)) || defaultData;
  } catch {
    data = defaultData;
  }

  data.profile ||= defaultData.profile;
  data.profile = { ...data.profile, name: authUser.name, email: authUser.email, phone: authUser.phone, city: authUser.city, birthDate: authUser.birthDate || data.profile.birthDate, gender: authUser.gender || data.profile.gender, bloodGroup: authUser.bloodGroup || data.profile.bloodGroup, address: authUser.address || data.profile.address, emergencyContact: authUser.emergencyContact || data.profile.emergencyContact, allergies: authUser.allergies || data.profile.allergies, conditions: authUser.conditions || data.profile.conditions };
  data.appointments ||= [];
  data.records ||= [];
  data.campRegistrations ||= [];
  data.notifications ||= [];

  let hospitals = [];
  let doctors = [];
  let familyMembers = [];

  let appointmentFilter = "all";

  function saveData() {
    const { appointments: _serverAppointments, ...localProfileData } = data;
    localStorage.setItem(STORAGE_KEY, JSON.stringify(localProfileData));
  }

  async function refreshAppointments() {
    const response = await fetch("/api/appointments", { credentials: "same-origin" });
    const result = await window.healthcareReadJson(response, "Appointments");
    if (!response.ok) throw new Error(result.error || "Could not load appointments.");
    data.appointments = result;
  }

  async function refreshRecords() {
    const [documentResponse,prescriptionResponse] = await Promise.all([
      fetch("/api/records", { credentials:"same-origin" }),
      fetch("/api/prescriptions", { credentials:"same-origin" })
    ]);
    const [documents,prescriptions] = await Promise.all([
      window.healthcareReadJson(documentResponse,"Medical records"),
      window.healthcareReadJson(prescriptionResponse,"Prescriptions")
    ]);
    if (!documentResponse.ok) throw new Error(documents.error || "Could not load medical records.");
    if (!prescriptionResponse.ok) throw new Error(prescriptions.error || "Could not load prescriptions.");
    data.records = [
      ...documents.map(record=>({...record,kind:"document"})),
      ...prescriptions.map(record=>({...record,kind:"prescription",title:`Prescription · ${record.diagnosis}`,record_type:"Prescription",created_at:record.updated_at||record.created_at}))
    ].sort((a,b)=>new Date(b.created_at)-new Date(a.created_at));
  }

  async function refreshCampRegistrations() {
    const response = await fetch("/api/camp-registrations", { credentials: "same-origin" });
    const result = await window.healthcareReadJson(response, "Camp registrations");
    if (!response.ok) throw new Error(result.error || "Could not load camp registrations.");
    data.campRegistrations = result;
  }

  async function refreshDoctors() {
    const response = await fetch("/api/doctors", { credentials: "same-origin" });
    const result = await window.healthcareReadJson(response, "Doctor directory");
    if (!response.ok) throw new Error(result.error || "Could not load doctors.");
    doctors = result.map(item => ({
      id: item.id, name: item.name, hospitalId: item.hospital_id, specialty: item.specialty,
      qualification: item.qualification, experience: item.experience, fee: item.fee,
      phone: item.doctor_phone || "", hospitalPhone: item.hospital_phone || "",
      days: item.days, hospitalName: item.hospital_name, hospitalArea: item.area,
      hospitalDistrict: item.district, hospitalState: item.state, hospitalPincode: item.pincode,
      hospitalAddress: item.address, languages: item.languages || [], maxPatients: Number(item.max_patients || 10),
      availabilityDays: item.availability_days || [], rating: Number(item.rating || 0), reviewCount: Number(item.review_count || 0)
    }));
  }

  async function refreshFamily() {
    familyMembers = await fetch("/api/family", { credentials: "same-origin" }).then(async response => {
      const result = await window.healthcareReadJson(response, "Family members");
      if (!response.ok) throw new Error(result.error || "Could not load family members.");
      return result;
    });
    renderFamily();
  }

  function renderFamily() {
    const list = $("familyList");
    if (!list) return;
    list.innerHTML = familyMembers.length ? familyMembers.map(member => `<article class="record-card"><div class="record-copy"><strong>${escapeHTML(member.name)}</strong><small>${escapeHTML(member.relationship)}${member.birth_date ? ` · ${escapeHTML(member.birth_date)}` : ""}</small></div><button class="cancel-btn" type="button" data-remove-family="${escapeHTML(member.id)}">Remove</button></article>`).join("") : '<div class="empty-state">No family members added yet.</div>';
    const select = $("bookingPatientFor");
    if (select) {
      const selected = select.value;
      select.innerHTML = '<option value="">Myself</option>' + familyMembers.map(member => `<option value="${escapeHTML(member.name)}">${escapeHTML(member.name)} · ${escapeHTML(member.relationship)}</option>`).join("");
      if (familyMembers.some(member => member.name === selected)) select.value = selected;
    }
  }

  async function refreshHospitals() {
    const response = await fetch("/api/hospitals", { credentials: "same-origin" });
    const result = await window.healthcareReadJson(response, "Hospital directory");
    if (!response.ok) throw new Error(result.error || "Could not load hospitals.");
    hospitals = result;
  }

  function escapeHTML(value) {
    return String(value ?? "").replace(/[&<>"']/g, char => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;"
    })[char]);
  }

  function callLink(label, value) {
    const displayed = String(value || "").trim();
    const dial = displayed.replace(/[^0-9+]/g, "");
    if (!/^\+?\d{7,15}$/.test(dial)) return `<span class="contact-unavailable">${escapeHTML(label)}: Not provided</span>`;
    return `<a class="contact-link" href="tel:${dial}">${escapeHTML(label)}: <bdi>${escapeHTML(displayed)}</bdi></a>`;
  }

  function localDateKey(date = new Date()) {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, "0");
    const day = String(date.getDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
  }

  function showToast(message) {
    const toast = $("toast");
    toast.textContent = message;
    toast.classList.add("show");
    clearTimeout(showToast.timer);
    showToast.timer = setTimeout(() => toast.classList.remove("show"), 2800);
  }

  function addNotification(title, message) {
    data.notifications.unshift({ title, message, date: new Date().toLocaleString() });
    saveData();
    renderNotifications();
  }

  function navigate(section) {
    document.querySelectorAll(".page-section").forEach(page => page.classList.remove("active"));
    document.querySelectorAll(".nav-link").forEach(link => link.classList.remove("active"));

    const target = $("section-" + section);
    if (!target) return;

    target.classList.add("active");
    const nav = document.querySelector(`.nav-link[data-section="${section}"]`);
    if (nav) nav.classList.add("active");

    $("breadcrumbName").textContent =
      section.charAt(0).toUpperCase() + section.slice(1);

    $("sidebar").classList.remove("open");

    if (section === "overview") renderOverview();
    if (section === "hospitals") renderHospitals();
    if (section === "doctors") renderDoctors();
    if (section === "appointments") renderAppointments();
    if (section === "queue") renderQueue();
    if (section === "records") refreshRecords().then(renderRecords).catch(error => showToast(error.message));
    if (section === "payments") renderPayments();
    if (section === "camp-registrations") { refreshCampRegistrations().then(renderCampRegistrations).catch(error => showToast(error.message)); }
    if (section === "notifications") renderNotifications();
    if (section === "profile") loadProfileForm();
  }

  document.querySelectorAll("[data-section]").forEach(button => {
    button.addEventListener("click", () => navigate(button.dataset.section));
  });

  document.querySelectorAll("[data-goto]").forEach(button => {
    button.addEventListener("click", () => navigate(button.dataset.goto));
  });

  $("mobileMenu").addEventListener("click", () => $("sidebar").classList.toggle("open"));

  $("logoutBtn").addEventListener("click", () => {
    fetch("/api/auth/logout", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: "{}" })
      .finally(() => { location.href = "patient_login.html"; });
  });

  function updatePatientName() {
    const name = data.profile.name || "Patient";
    $("sidebarPatientName").textContent = name;
    $("topPatientName").textContent = name;
    $("welcomeName").textContent = name.split(" ")[0];
    document.querySelectorAll(".avatar").forEach(avatar => {
      avatar.textContent = name.trim().charAt(0).toUpperCase() || "P";
    });
  }

  function getHospital(id) {
    return hospitals.find(hospital => hospital.id === id);
  }

  function getDoctor(id) {
    return doctors.find(doctor => doctor.id === id);
  }

  function renderOverview() {
    const today = localDateKey();
    const upcoming = data.appointments.filter(item => ["pending", "confirmed"].includes(item.status) && item.date >= today);
    const completed = data.appointments.filter(item => item.status === "completed").length;
    const waiting = data.appointments.filter(item => item.status === "waiting" && item.date >= today).length;

    $("statUpcoming").textContent = upcoming.length;
    $("statCompleted").textContent = completed;
    $("statWaiting").textContent = waiting;
    $("statRecords").textContent = data.records.length;

    const next = upcoming
      .sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time))[0];

    if (!next) {
      $("overviewAppointment").innerHTML = '<div class="empty-state">No upcoming appointments. Find a hospital to book your first appointment.</div>';
    } else {
      const hospital = getHospital(next.hospitalId);
      const doctor = getDoctor(next.doctorId);
      $("overviewAppointment").innerHTML = `
        <div class="appointment-item">
          <div class="appointment-main">
            <div class="date-tile"><strong>${escapeHTML(next.date.slice(8, 10))}</strong><small>${escapeHTML(next.date.slice(5, 7))}</small></div>
            <div>
              <h3>${escapeHTML(next.doctorName || doctor?.name || "Doctor")}</h3>
              <p>${escapeHTML(next.hospital_name || hospital?.name || "Hospital")}</p>
              <p>${escapeHTML(next.date)} · ${escapeHTML(next.time)}</p>
              <span class="status status-confirmed">${escapeHTML(next.status === "pending" ? "Awaiting confirmation" : "Confirmed")}</span>
            </div>
          </div>
        </div>`;
    }

    $("overviewHospitals").innerHTML = hospitals.slice(0, 3).map(hospital => `
      <div class="mini-hospital">
        <div class="hospital-symbol">✚</div>
        <div><strong>${escapeHTML(hospital.name)}</strong><small>${escapeHTML(hospital.area)} · ${escapeHTML(hospital.state||"")} · ${Number(hospital.doctor_count||0)} doctors</small></div>
      </div>`).join("");
    renderRecommendedGuides();
    renderEmergencyContacts();
  }

  function renderEmergencyContacts() {
    const target = $("emergencyContacts");
    if (!target) return;
    const entries = [];
    const seen = new Set();
    const addHospital = hospital => {
      if (!hospital || seen.has(`h:${hospital.id}`)) return;
      seen.add(`h:${hospital.id}`);
      entries.push({ kind: "Hospital", name: hospital.name, detail: [hospital.area, hospital.district, hospital.state].filter(Boolean).join(" · "), phone: hospital.phone });
    };
    const addDoctor = doctor => {
      if (!doctor || seen.has(`d:${doctor.id}`)) return;
      seen.add(`d:${doctor.id}`);
      entries.push({ kind: "Doctor", name: doctor.name, detail: `${doctor.specialty} · ${doctor.hospitalName || "Registered hospital"}`, phone: doctor.phone });
    };
    const today = localDateKey();
    data.appointments
      .filter(item => ["pending", "confirmed"].includes(item.status) && item.date >= today)
      .sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time))
      .forEach(item => { addHospital(getHospital(item.hospitalId)); addDoctor(getDoctor(item.doctorId)); });
    hospitals.slice(0, 3).forEach(hospital => {
      addHospital(hospital);
      doctors.filter(doctor => String(doctor.hospitalId) === String(hospital.id)).slice(0, 1).forEach(addDoctor);
    });
    doctors.forEach(addDoctor);
    hospitals.forEach(addHospital);
    target.innerHTML = entries.length ? entries.slice(0, 6).map(item => `
      <article class="emergency-contact-card">
        <div><small>${escapeHTML(item.kind)}</small><strong>${escapeHTML(item.name)}</strong><span>${escapeHTML(item.detail || "")}</span></div>
        ${callLink("Call", item.phone)}
      </article>`).join("") : '<p class="empty-state">No hospital or doctor phone numbers are listed yet. Use the nearby-hospital map or call 112 for an emergency.</p>';
  }

  function guideLangSuffix() {
    const lang = document.documentElement.lang;
    return lang === "mr" ? "Mr" : lang === "hi" ? "Hi" : "";
  }
  function renderRecommendedGuides() {
    const target = $("recommendedHealthGuides");
    if (!target || !window.healthTopicsData) return;
    const latest = data.records.find(item => item.kind === "prescription");
    const clues = [data.profile.conditions, latest?.diagnosis, latest?.symptoms].filter(Boolean).join(" ").toLowerCase();
    const matched = window.healthTopicsData.filter(topic => {
      if (latest?.shared_topic_id === topic.id) return true;
      const terms = [topic.id, topic.name, topic.nameMr, topic.nameHi, ...(topic.searchTermsMr || []), ...(topic.searchTermsHi || [])];
      return clues && terms.some(term => String(term || "").length > 2 && clues.includes(String(term).toLowerCase()));
    }).slice(0, 3);
    const suffix = guideLangSuffix();
    target.innerHTML = matched.length ? `<div class="full-width"><p class="eyebrow">BASED ON YOUR RECENT VISIT</p>${matched.map(topic => `<a class="learning-card verified" href="verified-information.html?topic=${encodeURIComponent(topic.id)}"><span class="learning-icon">✓</span><span><strong data-no-translate>${escapeHTML(topic["name" + suffix] || topic.name)}</strong><small data-no-translate>${escapeHTML(topic["short" + suffix] || topic.short)}</small><em>Read guide →</em></span></a>`).join("")}</div>` : "";
    if (!window.__hcGuideLangObserved) {
      window.__hcGuideLangObserved = true;
      new MutationObserver(() => renderRecommendedGuides()).observe(document.documentElement, { attributes: true, attributeFilter: ["lang"] });
    }
  }

  function renderHospitals() {
    const search = $("areaSearch").value.trim().toLowerCase();
    const state = $("hospitalStateFilter").value;
    const district = $("hospitalDistrictFilter").value;
    const specialty = $("hospitalSpecialty").value;

    const filtered = hospitals.filter(hospital => {
      const matchesSearch = !search ||
        [hospital.name, hospital.area, hospital.district, hospital.state, hospital.pincode, hospital.address].join(" ").toLowerCase().includes(search);
      const matchesState = !state || hospital.state === state;
      const matchesDistrict = !district || hospital.district === district;
      const matchesSpecialty = !specialty || hospital.specialties.includes(specialty);
      return matchesSearch && matchesState && matchesDistrict && matchesSpecialty;
    });

    $("hospitalResultCount").textContent = `${filtered.length} results`;

    $("hospitalList").innerHTML = filtered.length ? filtered.map(hospital => `
      <article class="hospital-card">
        <div class="hospital-card-top">
          <div class="hospital-logo">✚</div>
          <div>
            <h3>${escapeHTML(hospital.name)}</h3>
            <p>${escapeHTML(hospital.address)}</p>
            <p>${callLink("Call hospital", hospital.phone)}</p>
            <p>${escapeHTML([hospital.area, hospital.district, hospital.state, hospital.pincode].filter(Boolean).join(", "))} · ${Number(hospital.doctor_count||0)} active doctors</p>
            <p>${escapeHTML(hospital.rating || "Not rated")}</p>
          </div>
        </div>
        <div class="card-meta">
          ${hospital.specialties.map(item => `<span class="pill">${escapeHTML(item)}</span>`).join("")}
        </div>
        <p>Opening Hours: ${escapeHTML(hospital.hours)}</p>
        <div class="card-actions">
          <span class="fee">${Number(hospital.doctor_count||0)} doctors</span>
          <button class="outline-btn" data-hospital-doctors="${hospital.id}">View Doctors →</button>
        </div>
      </article>`).join("") :
      '<div class="empty-state">No registered hospital matches this search. Hospitals register first, then add their doctors through the Hospital Portal.</div>';
    [...$("hospitalList").querySelectorAll(".hospital-card")].forEach((card,index)=>{const hospital=filtered[index];if(!hospital)return;const rating=Number(hospital.review_rating)>0?"★ "+Number(hospital.review_rating).toFixed(1)+" · "+Number(hospital.review_count||0)+" patient reviews":(hospital.rating||"Not rated");const ratingNode=card.querySelector(".hospital-card-top p:last-child");if(ratingNode)ratingNode.textContent=rating;});
  }

  $("searchHospitalsBtn").addEventListener("click", renderHospitals);
  $("areaSearch").addEventListener("keydown", event => {
    if (event.key === "Enter") renderHospitals();
  });
  $("hospitalSpecialty").addEventListener("change", renderHospitals);

  function fillHospitalDistrictFilter() {
    const selectedState = $("hospitalStateFilter").value;
    const districts = [...new Set(hospitals
      .filter(hospital => (!selectedState || hospital.state === selectedState) && hospital.district)
      .map(hospital => hospital.district))].sort((a, b) => a.localeCompare(b));
    $("hospitalDistrictFilter").innerHTML = '<option value="">All Districts</option>' +
      districts.map(district => `<option value="${escapeHTML(district)}">${escapeHTML(district)}</option>`).join("");
  }

  function fillHospitalLocationFilters() {
    const states = [...new Set(hospitals.map(hospital => hospital.state).filter(Boolean))].sort((a, b) => a.localeCompare(b));
    $("hospitalStateFilter").innerHTML = '<option value="">All States</option>' +
      states.map(state => `<option value="${escapeHTML(state)}">${escapeHTML(state)}</option>`).join("");
    fillHospitalDistrictFilter();
  }

  $("hospitalStateFilter").addEventListener("change", () => {
    fillHospitalDistrictFilter();
    renderHospitals();
  });
  $("hospitalDistrictFilter").addEventListener("change", renderHospitals);

  $("hospitalList").addEventListener("click", event => {
    const button = event.target.closest("[data-hospital-doctors]");
    if (!button) return;
    $("doctorHospitalFilter").value = button.dataset.hospitalDoctors;
    navigate("doctors");
  });

  function fillHospitalFilter() {
    $("doctorHospitalFilter").innerHTML =
      '<option value="">All Hospitals</option>' +
      hospitals.map(hospital =>
        `<option value="${hospital.id}">${escapeHTML(hospital.name)}</option>`
      ).join("");
  }

  function renderDoctors(){
   const hospitalId=$("doctorHospitalFilter").value,specialty=$("doctorSpecialtyFilter").value,language=$("doctorLanguageFilter").value.toLowerCase(),area=$("doctorAreaFilter").value.trim().toLowerCase();
   const filtered=doctors.filter(d=>{const location=[d.hospitalArea,d.hospitalDistrict,d.hospitalState,d.hospitalPincode,d.hospitalAddress].join(" ").toLowerCase(),langs=(d.languages||[]).map(x=>String(x).toLowerCase());return(!hospitalId||d.hospitalId===hospitalId)&&(!specialty||d.specialty===specialty)&&(!language||langs.some(x=>x.includes(language)))&&(!area||location.includes(area));});
   $("doctorList").innerHTML=filtered.length?filtered.map(d=>{const hospital=getHospital(d.hospitalId)||{name:d.hospitalName||"Healthcare facility"},location=[d.hospitalArea,d.hospitalDistrict,d.hospitalState,d.hospitalPincode].filter(Boolean).join(", ")||d.hospitalAddress||"See hospital address",rating=Number(d.rating||0)>0?"★ "+Number(d.rating).toFixed(1)+" · "+Number(d.reviewCount||0)+" reviews":"Not rated yet";return `<article class="doctor-card"><div class="doctor-top"><div class="doctor-avatar">⚕</div><div><h3>${escapeHTML(d.name)}</h3><p>${escapeHTML(d.specialty)}</p><p class="doctor-qualification"><strong>Qualification:</strong> ${escapeHTML(d.qualification)}</p></div></div><div class="doctor-details"><p><strong>Hospital:</strong> ${escapeHTML(hospital.name)}</p><p><strong>Profile:</strong> ${escapeHTML(d.qualification)} · ${escapeHTML(d.experience)} experience.</p><p><strong>Location:</strong> ${escapeHTML(location)}</p><p><strong>Available:</strong> ${escapeHTML(d.days)}</p><p><strong>Languages:</strong> ${escapeHTML((d.languages||[]).join(", ")||"Not provided")}</p><p><strong>Rating:</strong> ${escapeHTML(rating)}</p><p>${callLink("Call doctor",d.phone)}</p><p>${callLink("Call hospital",d.hospitalPhone)}</p></div><div class="card-actions"><span class="fee">₹${Number(d.fee)} <small>consultation</small></span><button class="primary-btn" data-book-doctor="${escapeHTML(d.id)}">Book Appointment</button></div></article>`;}).join(""):'<div class="empty-state">No doctors found for these filters.</div>';
  }
  $("doctorHospitalFilter").addEventListener("change", renderDoctors);
  $("doctorSpecialtyFilter").addEventListener("change", renderDoctors);
  $("doctorLanguageFilter").addEventListener("change", renderDoctors);
  $("doctorAreaFilter").addEventListener("input", renderDoctors);

  $("doctorList").addEventListener("click", event => {
    const button = event.target.closest("[data-book-doctor]");
    if (button) openBooking(button.dataset.bookDoctor);
  });

  // Appointment slot capacity is checked by the SQLite-backed server.
  // In production, availability must be checked and reserved on the server.
  const SLOT_CAPACITY = 10;
  const slotTimes = [
    "10:00 AM – 10:30 AM",
    "10:30 AM – 11:00 AM",
    "11:00 AM – 11:30 AM",
    "11:30 AM – 12:00 PM",
    "12:00 PM – 12:30 PM",
    "04:00 PM – 04:30 PM",
    "04:30 PM – 05:00 PM"
  ];

  function countSlotBookings(doctorId, date, time) {
    return data.appointments.filter(item =>
      item.doctorId === doctorId &&
      item.date === date &&
      item.time === time &&
      ["confirmed", "waiting"].includes(item.status)
    ).length;
  }

  function openBooking(doctorId) {
    const doctor = getDoctor(doctorId);
    if (!doctor) return;

    const hospital = getHospital(doctor.hospitalId);
    $("bookingDoctorId").value = doctorId;
    $("bookingDoctorInfo").innerHTML = `
      <strong>${escapeHTML(doctor.name)}</strong>
      ${escapeHTML(doctor.specialty)} · ${escapeHTML(hospital?.name || "")}
      <br>Consultation Fee: ₹${doctor.fee}
      <br>Maximum capacity: ${Number(doctor.maxPatients || SLOT_CAPACITY)} patients per slot`;

    $("bookingFee").textContent = `₹${doctor.fee}`;
    $("paymentMethod").value = "Cash at Hospital";
    updatePaymentGuidance();
    $("bookingDate").value = "";
    $("bookingSlot").innerHTML = '<option value="">Select appointment date first</option>';
    $("slotAvailability").textContent = "";

    const today = new Date();
    const localToday = new Date(today.getTime() - today.getTimezoneOffset() * 60000)
      .toISOString().split("T")[0];
    $("bookingDate").min = localToday;

    $("bookingModal").classList.add("show");
  }

  function updatePaymentGuidance() {
    const guidance = {
      "Cash at Hospital": "Your preference is saved with the appointment. Pay cash directly to the hospital.",
      "UPI at Hospital": "Your preference is saved with the appointment. Pay using the hospital's official UPI ID or QR at the hospital.",
      "Hospital QR at Hospital": "Your preference is saved with the appointment. Scan the hospital's official QR at the hospital; this prototype does not display or verify QR payments."
    };
    $("paymentGuidance").textContent = guidance[$("paymentMethod").value] || "This saves your payment preference only. Pay directly to the hospital.";
  }
  $("paymentMethod").addEventListener("change", updatePaymentGuidance);

  async function updateSlotOptions(){const doctorId=$("bookingDoctorId").value,date=$("bookingDate").value;if(!doctorId||!date){$("bookingSlot").innerHTML='<option value="">Select date first</option>';return;}$("bookingSlot").disabled=true;$("slotAvailability").textContent="Checking live slots…";try{const response=await fetch(`/api/doctors/${encodeURIComponent(doctorId)}/availability?date=${encodeURIComponent(date)}`,{credentials:"same-origin"}),data=await window.healthcareReadJson(response,"Appointment slots");if(!response.ok)throw new Error(data.error||"Could not check slots.");$("bookingSlot").innerHTML='<option value="">Choose a time slot</option>'+(data.slots||[]).map(x=>`<option value="${escapeHTML(x.time)}" data-booked="${x.booked}" data-remaining="${x.remaining}" ${x.available?"":"disabled"}>${escapeHTML(x.time)} — ${x.available?x.remaining+" places available":"Full"}</option>`).join("");$("bookingSlot").disabled=!data.available;$("slotAvailability").textContent=data.available?`Maximum ${data.maxPatients} patients per slot.`:data.reason||"No slots available.";}catch(e){$("bookingSlot").innerHTML='<option value="">Could not load slots</option>';$("bookingSlot").disabled=true;$("slotAvailability").textContent=e.message;}updateSlotStatus();}
  function updateSlotStatus(){const o=$("bookingSlot").selectedOptions[0];if(!o||!o.value)return;const n=Number(o.dataset.remaining||0);$("slotAvailability").textContent=n?`${o.dataset.booked} booked · ${n} places remain.`:"This slot is full. Choose another time.";}
  $("bookingDate").addEventListener("change", updateSlotOptions);
  $("bookingSlot").addEventListener("change", updateSlotStatus);

  $("bookingForm").addEventListener("submit", async event => {
    event.preventDefault();

    const doctorId = $("bookingDoctorId").value;
    const doctor = getDoctor(doctorId);
    const date = $("bookingDate").value;
    const time = $("bookingSlot").value;
    const method = $("paymentMethod").value;

    if (!doctor || !date || !time) {
      showToast("Please select a doctor, date and time slot.");
      return;
    }

    const today = new Date();
    const selectedDate = new Date(date + "T00:00:00");
    const todayOnly = new Date(today.getFullYear(), today.getMonth(), today.getDate());
    if (selectedDate < todayOnly) {
      showToast("Please choose today or a future date.");
      return;
    }

    let appointment;
    try {
      const response = await fetch("/api/appointments", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ doctorId, date, time, paymentMethod: method, patientFor: $("bookingPatientFor").value || data.profile.name }) });
      const result = await window.healthcareReadJson(response, "Appointment booking");
      if (!response.ok) throw new Error(result.error || "Appointment could not be booked.");
      appointment = result;
      await refreshAppointments();
    } catch (error) {
      showToast(error.message);
      return;
    }

    $("bookingModal").classList.remove("show");

    addNotification("Appointment requested", `Booking ${appointment.id} is waiting for doctor confirmation.`);
    showToast(`Appointment requested. Token: ${appointment.token || "—"}`);

    renderOverview();
    renderAppointments();
  });

  document.querySelectorAll("[data-close-modal]").forEach(button => {
    button.addEventListener("click", () => $("bookingModal").classList.remove("show"));
  });

  $("bookingModal").addEventListener("click", event => {
    if (event.target === $("bookingModal")) {
      $("bookingModal").classList.remove("show");
    }
  });

  function renderAppointments(){const today=localDateKey(),filtered=data.appointments.filter(x=>appointmentFilter==="all"?true:appointmentFilter==="upcoming"?["pending","confirmed"].includes(x.status)&&x.date>=today:x.status===appointmentFilter);$("appointmentList").innerHTML=filtered.length?filtered.map(x=>{const d=getDoctor(x.doctorId),h=getHospital(x.hospitalId),parts=String(x.date||"").split("-"),active=["pending","confirmed"].includes(x.status),state=x.status==="pending"?"Awaiting doctor confirmation":x.status==="no-show"?"No-show":x.status;return `<div class="appointment-item"><div class="appointment-main"><div class="date-tile"><strong>${escapeHTML(parts[2]||"")}</strong><small>${escapeHTML((parts[1]||"")+"/"+(parts[0]||""))}</small></div><div><h3>${escapeHTML(x.doctorName||d?.name||"Doctor")}</h3><p>${escapeHTML(x.hospital_name||h?.name||"Hospital")}</p><p>${escapeHTML(x.specialty||d?.specialty||"Consultation")} · ${escapeHTML(x.time)} · For ${escapeHTML(x.patient_for||data.profile.name)}</p><p>Booking ID: ${escapeHTML(x.id)} · Fee: ₹${Number(x.fee||0)}</p>${active?`<p>Token: ${escapeHTML(x.token||"—")}</p>`:""}<span class="status">${escapeHTML(state)}</span></div></div><div>${active?`<button class="cancel-btn" data-cancel-appointment="${escapeHTML(x.id)}">Cancel</button><button class="outline-btn" data-reschedule-appointment="${escapeHTML(x.id)}">Reschedule</button>`:""}${x.status==="completed"?`<div class="review-controls" data-review-box="${escapeHTML(x.id)}"><label>Rate doctor and hospital <select data-review-rating><option value="5">5 stars</option><option value="4">4 stars</option><option value="3">3 stars</option><option value="2">2 stars</option><option value="1">1 star</option></select></label><input data-review-comment maxlength="500" placeholder="Optional feedback"><button class="outline-btn" data-review-appointment="${escapeHTML(x.id)}">Submit review</button></div>`:""}</div></div>`;}).join(""):'<div class="empty-state">No appointments in this category yet.</div>';}
  const reviewStateObserver = new MutationObserver(() => {
    document.querySelectorAll("[data-review-box]").forEach(box=>{const appointment=data.appointments.find(item=>item.id===box.dataset.reviewBox);if(appointment?.review_submitted)box.innerHTML="<small>Visit reviewed</small>";});
  });
  reviewStateObserver.observe($("appointmentList"),{childList:true,subtree:true});

  function setAppointmentFilter(filter) {
    appointmentFilter = filter;
    document.querySelectorAll("#appointmentTabs .tab").forEach(tab => tab.classList.remove("active"));
    document.querySelector(`#appointmentTabs .tab[data-filter="${filter}"]`)?.classList.add("active");
  }

  $("appointmentTabs").addEventListener("click", event => {
    const button = event.target.closest("[data-filter]");
    if (!button) return;
    setAppointmentFilter(button.dataset.filter);
    renderAppointments();
  });

  async function openDashboardCard(card) {
    const destinations = {
      upcoming: { section: "appointments", filter: "upcoming" },
      completed: { section: "appointments", filter: "completed" },
      waiting: { section: "appointments", filter: "waiting" },
      records: { section: "records" }
    };
    const destination = destinations[card];
    if (!destination) return;

    try {
      if (card === "records") await refreshRecords();
      else await refreshAppointments();
      if (destination.filter) setAppointmentFilter(destination.filter);
      navigate(destination.section);
    } catch (error) {
      showToast(error.message || "Could not load the latest saved details.");
    }
  }

  $("section-overview").addEventListener("click", event => {
    const card = event.target.closest("[data-dashboard-card]");
    if (card) openDashboardCard(card.dataset.dashboardCard);
  });
  $("section-overview").addEventListener("keydown", event => {
    const card = event.target.closest("[data-dashboard-card]");
    if (card && (event.key === "Enter" || event.key === " ")) {
      event.preventDefault();
      openDashboardCard(card.dataset.dashboardCard);
    }
  });

  $("appointmentList").addEventListener("click", async event => {
    const reviewButton = event.target.closest("[data-review-appointment]");
    if (reviewButton) {
      const box = reviewButton.closest("[data-review-box]");
      try {
        const response = await fetch("/api/reviews", { method:"POST", credentials:"same-origin", headers:{"Content-Type":"application/json"}, body:JSON.stringify({ appointmentId:reviewButton.dataset.reviewAppointment, rating:Number(box.querySelector("[data-review-rating]").value), comment:box.querySelector("[data-review-comment]").value }) });
        const result = await window.healthcareReadJson(response,"Review");
        if (!response.ok) throw new Error(result.error || "Review could not be saved.");
        box.innerHTML = '<small>Thank you. Your visit review was saved.</small>';
        const reviewed=data.appointments.find(item=>item.id===reviewButton.dataset.reviewAppointment);if(reviewed)reviewed.review_submitted=true;
        await Promise.all([refreshDoctors(),refreshHospitals()]); renderDoctors(); renderHospitals();
      } catch (error) { showToast(error.message); }
      return;
    }
    const rescheduleButton = event.target.closest("[data-reschedule-appointment]");
    if (rescheduleButton) {
      const appointment = data.appointments.find(item => item.id === rescheduleButton.dataset.rescheduleAppointment);
      if (!appointment) return;
      const date = prompt("New appointment date (YYYY-MM-DD)", appointment.date);
      if (!date) return;
      const time = prompt(`Enter a slot exactly as listed: ${slotTimes.join(", ")}`, appointment.time);
      if (!time) return;
      try {
        const response = await fetch(`/api/appointments/${encodeURIComponent(appointment.id)}`, { method:"PATCH", credentials:"same-origin", headers:{"Content-Type":"application/json"}, body:JSON.stringify({reschedule:true,date,time}) });
        const result = await window.healthcareReadJson(response,"Appointment reschedule");
        if (!response.ok) throw new Error(result.error || "Appointment could not be rescheduled.");
        await refreshAppointments(); renderAppointments(); renderOverview(); showToast(`Appointment moved. New token: ${result.token || "—"}`);
      } catch (error) { showToast(error.message); }
      return;
    }
    const button = event.target.closest("[data-cancel-appointment]");
    if (!button) return;

    const appointment = data.appointments.find(item => item.id === button.dataset.cancelAppointment);
    if (!appointment || !confirm("Cancel this appointment?")) return;
    try {
      const response = await fetch(`/api/appointments/${encodeURIComponent(appointment.id)}`, { method: "PATCH", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status: "cancelled" }) });
      const result = await window.healthcareReadJson(response, "Appointment cancellation");
      if (!response.ok) throw new Error(result.error || "Appointment could not be cancelled.");
      await refreshAppointments();
    } catch (error) { showToast(error.message); return; }
    addNotification("Appointment cancelled", `Appointment ${appointment.id} was cancelled.`);
    renderAppointments();
    renderOverview();
    showToast("Appointment cancelled.");
  });

  function renderQueue(){const active=data.appointments.filter(x=>["pending","confirmed","waiting"].includes(x.status));$("queueList").innerHTML=active.length?active.map(x=>`<article class="queue-card"><strong>${escapeHTML(x.doctorName||getDoctor(x.doctorId)?.name||"Doctor")}</strong><span>${escapeHTML(x.date)} · ${escapeHTML(x.time)}</span><b>${x.status==="waiting"?"Waiting "+(x.waitingNumber||"—"):"Token "+(x.token||"—")}</b></article>`).join(""):'<div class="empty-state">No active appointments to display.</div>';}
  function renderRecords() {
    $("statRecords").textContent = data.records.length;
    $("recordList").innerHTML = data.records.length ? data.records.map(record => {
      if(record.kind==="prescription"){
        const vitals=[["BP",record.blood_pressure],["Pulse",record.pulse],["Temp",record.temperature],["Weight",record.weight],["Height",record.height]].filter(([,value])=>value);
        return `<article class="record-card prescription-record"><div class="record-icon">℞</div><div class="record-copy">
          <strong>${escapeHTML(record.diagnosis)}</strong><small>Prescription · ${escapeHTML(record.hospital_name||"Healthcare provider")}</small>
          <small>${escapeHTML(record.doctor_name||"Doctor")} · Visit ${escapeHTML(record.appointment_date||new Date(record.created_at).toLocaleDateString())} ${escapeHTML(record.appointment_time||"")}</small>
          ${record.symptoms?`<small><b>Symptoms:</b> ${escapeHTML(record.symptoms)}</small>`:""}
          ${vitals.length?`<small><b>Vitals:</b> ${vitals.map(([label,value])=>`${label}: ${escapeHTML(value)}`).join(" · ")}</small>`:""}
          ${record.medicines?.length?`<div class="prescription-medicine-list">${record.medicines.map(m=>`<small><b>${escapeHTML(m.name)}</b>${m.strength?` · ${escapeHTML(m.strength)}`:""}${m.dose?` · ${escapeHTML(m.dose)}`:""}${m.frequency?` · ${escapeHTML(m.frequency)}`:""}${m.duration?` · ${escapeHTML(m.duration)}`:""}${m.instructions?` · ${escapeHTML(m.instructions)}`:""}</small>`).join("")}</div>`:`<small>No medicines recorded.</small>`}
          ${record.advice?`<small><b>Advice:</b> ${escapeHTML(record.advice)}</small>`:""}${record.follow_up_date?`<small><b>Follow-up:</b> ${escapeHTML(record.follow_up_date)}</small>`:""}${record.shared_topic_id?`<a class="outline-btn" href="verified-information.html?topic=${encodeURIComponent(record.shared_topic_id)}">Read this health guide →</a>`:""}
          <button type="button" class="outline-btn patient-print-prescription" data-print-prescription="${escapeHTML(record.id)}">Print prescription</button>
        </div></article>`;
      }
      return `<article class="record-card">
        <div class="record-icon">▤</div><div class="record-copy">
          <strong>${escapeHTML(record.title)}</strong><small>${escapeHTML(record.record_type)} · ${escapeHTML(record.hospital_name || "Healthcare provider")}</small>
          <small>${escapeHTML(record.doctor_name || "Healthcare provider")} · ${escapeHTML(new Date(record.created_at).toLocaleDateString())}</small>
          ${record.notes ? `<small>${escapeHTML(record.notes)}</small>` : ""}
          ${record.mime_type.startsWith("image/") ? `<a class="record-preview-link" href="/api/records/${encodeURIComponent(record.id)}/download?preview=1" target="_blank" rel="noopener"><img class="record-preview" src="/api/records/${encodeURIComponent(record.id)}/download?preview=1" alt="Preview of ${escapeHTML(record.title)}" loading="lazy"></a>` : `<a class="record-view" href="/api/records/${encodeURIComponent(record.id)}/download?preview=1" target="_blank" rel="noopener">View document ↗</a>`}
        </div><a class="outline-btn record-download" href="/api/records/${encodeURIComponent(record.id)}/download">Download</a>
      </article>`;
    }).join("") : '<div class="empty-state">Your doctor’s saved prescriptions and available medical documents will appear here.</div>';
  }

  function printPrescription(record) {
    const popup=window.open("","_blank","width=920,height=800");
    if(!popup){showToast("Allow pop-ups to print this prescription.");return;}
    const vitals=[["Blood pressure",record.blood_pressure],["Pulse",record.pulse],["Temperature",record.temperature],["Weight",record.weight],["Height",record.height]].filter(([,value])=>value).map(([label,value])=>`<span><b>${escapeHTML(label)}:</b> ${escapeHTML(value)}</span>`).join(" &nbsp; · &nbsp; ");
    const medicines=(record.medicines||[]).map((item,index)=>`<tr><td>${index+1}</td><td><b>${escapeHTML(item.name)}</b>${item.strength?`<br>${escapeHTML(item.strength)}`:""}</td><td>${escapeHTML(item.dose||"—")}</td><td>${escapeHTML(item.frequency||"—")}</td><td>${escapeHTML(item.duration||"—")}</td><td>${escapeHTML(item.instructions||"—")}</td></tr>`).join("");
    popup.document.open();
    popup.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>Prescription</title><style>*{box-sizing:border-box}body{padding:32px;color:#173342;font:14px Arial,sans-serif}header{display:flex;justify-content:space-between;gap:20px;border-bottom:2px solid #1b6470;padding-bottom:14px}.doctor{text-align:right}h1{font-size:23px;margin:0 0 7px}h2{font-size:16px;margin:20px 0 8px}p{line-height:1.5;margin:5px 0}.patient,.vitals,.advice{padding:12px;border:1px solid #dce6ea;border-radius:8px;margin:12px 0}.patient{display:grid;grid-template-columns:1fr 1fr;gap:7px}.rx{font-size:27px;color:#087f8c;margin:18px 0}table{width:100%;border-collapse:collapse;margin:10px 0}td,th{border:1px solid #ccd8dd;padding:8px;text-align:left;vertical-align:top}th{background:#edf5f5}.signature{display:flex;justify-content:flex-end;margin-top:60px}.signature span{width:220px;border-top:1px solid #73858e;padding-top:7px;text-align:center}@media print{body{padding:15mm}}</style></head><body>
      <header><div><h1>${escapeHTML(record.hospital_name||"Hospital / Clinic")}</h1><p>${escapeHTML(record.hospital_address||"")}</p>${record.hospital_phone?`<p>Contact: ${escapeHTML(record.hospital_phone)}</p>`:""}</div><div class="doctor"><b>${escapeHTML(record.doctor_name||"Doctor")}</b><p>${escapeHTML(record.qualification||"")} · ${escapeHTML(record.specialty||"")}</p><p>Reg. No.: ${escapeHTML(record.registration_id||"")}</p></div></header>
      <div class="rx">℞ <span style="font-size:14px;color:#173342">Prescription</span></div><section class="patient"><span><b>Patient:</b> ${escapeHTML(record.patient_name||"")}</span><span><b>Date:</b> ${escapeHTML(record.appointment_date||"")}</span><span><b>Time:</b> ${escapeHTML(record.appointment_time||"")}</span><span><b>Follow-up:</b> ${escapeHTML(record.follow_up_date||"As advised")}</span></section>
      ${record.symptoms?`<h2>Symptoms / reason for visit</h2><p>${escapeHTML(record.symptoms)}</p>`:""}<h2>Diagnosis / clinical assessment</h2><p>${escapeHTML(record.diagnosis||"")}</p>${vitals?`<div class="vitals">${vitals}</div>`:""}<h2>Medicines</h2><table><thead><tr><th>#</th><th>Medicine</th><th>Dose</th><th>Frequency</th><th>Duration</th><th>Instructions</th></tr></thead><tbody>${medicines||'<tr><td colspan="6">No medicines prescribed</td></tr>'}</tbody></table>${record.advice?`<div class="advice"><b>Advice:</b><br>${escapeHTML(record.advice)}</div>`:""}<div class="signature"><span>Doctor’s signature</span></div></body></html>`);
    popup.document.close();setTimeout(()=>popup.print(),300);
  }

  $("recordList").addEventListener("click",event=>{
    const button=event.target.closest("[data-print-prescription]");
    if(button){const record=data.records.find(item=>item.kind==="prescription"&&item.id===button.dataset.printPrescription);if(record)printPrescription(record);}
  });

  function renderPayments() {
    const total = 0;
    const pending = data.appointments.filter(item => item.status !== "cancelled").reduce((sum, item) => sum + Number(item.fee || 0), 0);
    $("totalPaid").textContent = "₹" + total.toLocaleString("en-IN");
    $("pendingPaid").textContent = "₹" + pending.toLocaleString("en-IN");

    $("paymentList").innerHTML = data.appointments.length ? data.appointments.map(payment => `
      <div class="payment-row"><span class="demo-chip">DEMO · NOT PAID ONLINE</span>
        <div><strong>${escapeHTML(payment.hospital_name || "Appointment")}</strong><small>${escapeHTML(payment.date)} · ${escapeHTML(payment.paymentMethod || "Cash at Hospital")}</small></div>
        <div><strong>₹${Number(payment.fee || 0)}</strong><small>${["cancelled", "completed"].includes(payment.status) ? "Payment not verified by this prototype" : "Pay directly to the hospital; not processed online"}</small></div>
      </div>`).join("") : '<div class="empty-state">Appointment charges will appear here. Online payments are not enabled in this prototype.</div>';
  }

  function renderCampRegistrations() {
    $("patientCampRegistrations").innerHTML = data.campRegistrations.length ? data.campRegistrations.map(item => `
      <article class="record-card camp-registration-card"><div class="record-icon">✚</div><div class="record-copy">
        <strong>${escapeHTML(item.camp_name)}</strong><small>${escapeHTML(item.camp_date)} · ${escapeHTML(item.camp_time)} · ${escapeHTML(item.city)}</small>
        <small>${Number(item.attendees)} ${Number(item.attendees) === 1 ? "attendee" : "attendees"} · ${escapeHTML(item.status)}</small>
      </div>${item.status === "registered" ? `<button class="cancel-btn" data-cancel-camp="${escapeHTML(item.id)}">Cancel registration</button>` : ""}</article>`).join("") : '<div class="empty-state">No camp registrations yet. Browse camps to reserve your place.</div>';
  }

  $("patientCampRegistrations").addEventListener("click", async event => {
    const button = event.target.closest("[data-cancel-camp]");
    if (!button || !confirm("Cancel this camp registration?")) return;
    try {
      const response = await fetch(`/api/camp-registrations/${encodeURIComponent(button.dataset.cancelCamp)}`, { method: "PATCH", credentials: "same-origin" });
      const result = await window.healthcareReadJson(response, "Camp cancellation");
      if (!response.ok) throw new Error(result.error || "Registration could not be cancelled.");
      await refreshCampRegistrations(); renderCampRegistrations(); showToast("Camp registration cancelled.");
    } catch (error) { showToast(error.message); }
  });

  function renderNotifications() {
    $("notificationList").innerHTML = data.notifications.length
      ? data.notifications.map(item => `
        <div class="notification-item">
          <div class="notification-dot"></div>
          <div><strong>${escapeHTML(item.title)}</strong><p>${escapeHTML(item.message)}</p><small class="note">${escapeHTML(item.date)}</small></div>
        </div>`).join("")
      : '<div class="empty-state">No notifications yet.</div>';
  }

  function loadProfileForm() {
    $("profileName").value = data.profile.name || "";
    $("profileEmail").value = data.profile.email || "";
    $("profilePhone").value = data.profile.phone || "";
    $("profileCity").value = data.profile.city || "";
    $("profileBirthDate").value = data.profile.birthDate || "";
    $("profileGender").value = data.profile.gender || "";
    $("profileBloodGroup").value = data.profile.bloodGroup || "";
    $("profileAddress").value = data.profile.address || "";
    $("profileEmergency").value = data.profile.emergencyContact || "";
    $("profileAllergies").value = data.profile.allergies || "";
    $("profileConditions").value = data.profile.conditions || "";
    updateProfileCompleteness();
  }

  function updateProfileCompleteness() {
    const fields=[data.profile.name,data.profile.phone,data.profile.birthDate,data.profile.bloodGroup,data.profile.allergies,data.profile.emergencyContact];
    const complete=fields.filter(value=>String(value||"").trim()).length;
    if ($("profileCompleteness")) $("profileCompleteness").textContent=`Profile completeness: ${Math.round(complete/fields.length*100)}% (${complete}/${fields.length} helpful details)`;
  }

  $("familyForm").addEventListener("submit", async event => {
    event.preventDefault();
    try {
      const response=await fetch("/api/family",{method:"POST",credentials:"same-origin",headers:{"Content-Type":"application/json"},body:JSON.stringify({name:$("familyName").value.trim(),relationship:$("familyRelationship").value.trim(),birthDate:$("familyBirthDate").value})});
      const result=await window.healthcareReadJson(response,"Family member");if(!response.ok)throw new Error(result.error||"Family member could not be added.");
      event.currentTarget.reset();await refreshFamily();showToast("Family member added.");
    }catch(error){showToast(error.message);}
  });
  $("familyList").addEventListener("click",async event=>{const button=event.target.closest("[data-remove-family]");if(!button)return;if(!confirm("Remove this family member?"))return;try{const response=await fetch(`/api/family/${encodeURIComponent(button.dataset.removeFamily)}`,{method:"DELETE",credentials:"same-origin"});const result=await window.healthcareReadJson(response,"Family member");if(!response.ok)throw new Error(result.error||"Family member could not be removed.");await refreshFamily();}catch(error){showToast(error.message);}});

  $("profileForm").addEventListener("submit", async event => {
    event.preventDefault();

    data.profile = {
      name: $("profileName").value.trim(),
      email: $("profileEmail").value.trim(),
      phone: $("profilePhone").value.trim(),
      city: $("profileCity").value.trim(),
      birthDate: $("profileBirthDate").value,
      gender: $("profileGender").value,
      bloodGroup: $("profileBloodGroup").value,
      address: $("profileAddress").value.trim(),
      emergencyContact: $("profileEmergency").value.trim(),
      allergies: $("profileAllergies").value.trim(),
      conditions: $("profileConditions").value.trim()
    };

    try {
      const response = await fetch("/api/profile", { method: "PUT", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data.profile) });
      const result = await window.healthcareReadJson(response, "Patient profile");
      if (!response.ok) throw new Error(result.error || "Profile could not be saved.");
      data.profile = { ...data.profile, ...result };
    } catch (error) { showToast(error.message); return; }
    saveData();
    updatePatientName();
    updateProfileCompleteness();
    addNotification("Profile updated", "Your patient profile details were updated.");
    showToast("Profile saved successfully.");
  });

  // Header notification shortcut.
  document.querySelectorAll(".icon-button[data-goto]").forEach(button => {
    button.addEventListener("click", () => navigate(button.dataset.goto));
  });

  // Initial setup: server-owned appointments are shared with the doctor portal.
  const initialLoads = await Promise.allSettled([refreshAppointments(), refreshDoctors(), refreshHospitals(), refreshRecords(), refreshCampRegistrations()]);
  initialLoads.filter(result => result.status === "rejected").forEach(result => showToast(result.reason.message));
  fillHospitalFilter();
  fillHospitalLocationFilters();
  updatePatientName();
  try { await refreshFamily(); } catch (error) { showToast(error.message); }
  renderOverview();
  renderHospitals();
  renderDoctors();
  renderAppointments();
  renderQueue();
  renderRecords();
  renderPayments();
  renderCampRegistrations();
  renderNotifications();
  loadProfileForm();
  const guideUrl=new URL(location.href),guideSpecialty=guideUrl.searchParams.get("specialty"),guideTopic=guideUrl.searchParams.get("topic");
  if(guideSpecialty){$("doctorSpecialtyFilter").value=guideSpecialty;renderDoctors();navigate("doctors");}
  if(guideTopic){const rec=$("recommendedHealthGuides");if(rec)rec.scrollIntoView({behavior:"smooth",block:"center"});}
});
