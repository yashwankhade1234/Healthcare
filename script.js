
document.addEventListener("DOMContentLoaded", function () {

    // =====================================
    // NAVIGATION ELEMENTS
    // =====================================

    const menuBtn = document.getElementById("menuBtn");
    const sideDrawer = document.getElementById("sideDrawer");
    const closeDrawer = document.getElementById("closeDrawer");
    const navOverlay = document.getElementById("navOverlay");
    const menuDropdown = document.getElementById("menuDropdown");

    function openMenu() {
        if (!sideDrawer || !navOverlay) return;

        sideDrawer.classList.add("open");
        navOverlay.classList.add("show");

        if (menuBtn) {
            menuBtn.setAttribute("aria-expanded", "true");
        }

        document.body.classList.add("hc-no-scroll");
    }

    function closeMenu() {
        if (sideDrawer) sideDrawer.classList.remove("open");
        if (navOverlay) navOverlay.classList.remove("show");

        if (menuBtn) {
            menuBtn.setAttribute("aria-expanded", "false");
        }

        document.body.classList.remove("hc-no-scroll");
    }

    if (menuBtn) {
        menuBtn.addEventListener("click", function (event) {
            event.stopPropagation();

            if (menuDropdown) {
                menuDropdown.classList.toggle("show");
            }

            openMenu();
        });
    }

    if (closeDrawer) {
        closeDrawer.addEventListener("click", closeMenu);
    }

    if (navOverlay) {
        navOverlay.addEventListener("click", closeMenu);
    }

    // =====================================
    // PATIENT PROFILE
    // =====================================

    const possibleNameKeys = [
        "hc-user-name",
        "patientName",
        "userName",
        "username",
        "hcUserName"
    ];

    let patientName = "";

    try {
        for (const key of possibleNameKeys) {
            const savedName = localStorage.getItem(key);

            if (savedName && savedName.trim()) {
                patientName = savedName.trim();
                break;
            }
        }
    } catch (error) {
        console.warn("Patient profile storage unavailable.");
    }

    if (patientName) {
        const profileName = document.getElementById("profileName");
        const profileAvatar = document.getElementById("profileAvatar");
        const welcomeTitle = document.getElementById("welcomeTitle");
        const loginButton = document.getElementById("loginButton");

        if (profileName) profileName.textContent = patientName;

        if (profileAvatar) {
            profileAvatar.textContent = patientName.charAt(0).toUpperCase();
        }

        if (welcomeTitle) {
            welcomeTitle.textContent = "Welcome back, " + patientName;
        }

        if (loginButton) {
            loginButton.href = "patient-dashboard.html";

            const loginText = loginButton.querySelector("span");

            if (loginText) loginText.textContent = "My Dashboard";
        }
    }

    // =====================================
    // AI CHAT MODAL
    // =====================================

    const chatOverlay = document.getElementById("chatOverlay");
    const openAssistant = document.getElementById("openAssistant");
    const closeAssistant = document.getElementById("closeAssistant");

    function showAssistant() {
        if (!chatOverlay) return;

        chatOverlay.classList.add("show");
        document.body.classList.add("hc-no-scroll");
    }

    function hideAssistant() {
        if (!chatOverlay) return;

        chatOverlay.classList.remove("show");
        document.body.classList.remove("hc-no-scroll");
    }

    if (openAssistant) {
        openAssistant.addEventListener("click", showAssistant);
    }

    if (closeAssistant) {
        closeAssistant.addEventListener("click", hideAssistant);
    }

    if (chatOverlay) {
        chatOverlay.addEventListener("click", function (event) {
            if (event.target === chatOverlay) {
                hideAssistant();
            }
        });
    }

    // =====================================
    // DROPDOWN
    // =====================================

    document.addEventListener("click", function (event) {

        if (
            menuDropdown &&
            !event.target.closest(".hc-menu-wrap")
        ) {
            menuDropdown.classList.remove("show");
        }

    });

    // =====================================
    // ESCAPE KEY
    // =====================================

    document.addEventListener("keydown", function (event) {

        if (event.key === "Escape") {
            closeMenu();
            hideAssistant();

            if (menuDropdown) {
                menuDropdown.classList.remove("show");
            }
        }

    });

// =====================================
// FREE TRANSLATION API - MYMEMORY
// =====================================

const translateBtn = document.getElementById("translateBtn");
const inputText = document.getElementById("inputText");
const outputText = document.getElementById("outputText");
const sourceLanguage = document.getElementById("sourceLanguage");
const targetLanguage = document.getElementById("targetLanguage");
const translationStatus = document.getElementById("translationStatus");

if (translateBtn) {
    translateBtn.addEventListener("click", async function () {

        const text = inputText?.value.trim();

        if (!text) {
            alert("Please enter text to translate.");
            return;
        }

        const from = sourceLanguage?.value || "en";
        const to = targetLanguage?.value || "mr";

        translateBtn.disabled = true;

        if (translationStatus) {
            translationStatus.textContent = "Translating...";
        }

        try {
            const url =
                "https://api.mymemory.translated.net/get?" +
                new URLSearchParams({
                    q: text,
                    langpair: `${from}|${to}`
                });

            const response = await fetch(url);

            if (!response.ok) {
                throw new Error("API request failed");
            }

            const data = await response.json();

            if (data.responseStatus !== 200) {
                throw new Error(
                    data.responseDetails || "Translation failed"
                );
            }

            outputText.value =
                data.responseData.translatedText;

            if (translationStatus) {
                translationStatus.textContent = "Translation completed!";
            }

        } catch (error) {
            console.error("Translation Error:", error);

            if (translationStatus) {
                translationStatus.textContent =
                    "Translation failed. Please try again.";
            } else {
                alert("Translation failed. Please try again.");
            }

        } finally {
            translateBtn.disabled = false;
        }
    });
}});
