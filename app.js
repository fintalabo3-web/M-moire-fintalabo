"use strict";

/* =========================================
   FASOSERVICE — Production (Netlify)
========================================= */

const SUPABASE_URL = "https://quagoxbmvodsxampzwxn.supabase.co";
const SUPABASE_KEY = "sb_publishable_hN-e9PcQ9Se9vl8eXHR60Q_4LYj4PPk";
const db = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);

let currentMode = "client";
let user = null;
let currentProvider = null;
let currentCategory = "";
let onlyAvailable = false;
let onlyVerified = false;
let nearbyUserLocation = null;
let sortByDistance = false;
let editingProviderId = null;
let providerProfileCoordinates = null;
let providerProfileLocationChanged = false;
let providerDistanceById = new Map();
let editingServiceId = null;
let myRequestsCache = {};
let reviewTargetRequestId = null;
let reviewSelectedRating = 0;
let currentConversation = null;
let messagesConversationData = [];
let isSendingMessage = false;
let lastUnreadCount = 0;
window.FSApp = { db, getUser: () => user };

const DEFAULT_MOD_PERMISSIONS = {
    view_users: true,
    view_providers: true,
    view_requests: true,
    manage_sos: true,
    suspend_user: false,
    delete_user: false,
    validate_provider: true
};

function hasPermission(permission) {
    if (!user) return false;
    if (user.is_admin) return true;
    if (!user.is_moderator) return false;
    return !!(user.permissions && user.permissions[permission]);
}

function getAdminList() {
    const modPage = document.getElementById("modDashboard");
    return document.getElementById(modPage?.classList.contains("active") ? "modAdminList" : "adminList");
}

/* ========== HELPERS ========== */

function normalizePhone(phone) {
    return String(phone || "").replace(/\D/g, "");
}

function phoneToEmail(phone) {
    return normalizePhone(phone) + "@fasoservice.local";
}

function getBurkinaPhoneNumbers(rawPhone) {
    const candidates = String(rawPhone || "").split(/[;,/|\n]+|\s{2,}/);
    const numbers = [];
    for (const candidate of candidates) {
        let digits = normalizePhone(candidate);
        if (digits.startsWith("00226") && digits.length === 13) digits = digits.slice(2);
        if (digits.startsWith("226") && digits.length === 11) digits = digits.slice(3);
        if (digits.length === 8 && !numbers.includes("226" + digits)) {
            numbers.push("226" + digits);
        }
    }
    return numbers;
}

function encodeInlineArg(value) {
    return encodeURIComponent(String(value ?? "")).replace(/'/g, "%27");
}

function safeHttpUrl(value) {
    try {
        const url = new URL(String(value || ""));
        return url.protocol === "https:" || url.protocol === "http:" ? escapeHTML(url.href) : "";
    } catch {
        return "";
    }
}

function escapeHTML(str) {
    return String(str || "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#039;");
}

function toast(message) {
    const container = document.getElementById("toastContainer");
    if (!container) return;
    const el = document.createElement("div");
    el.className = "toast";
    el.textContent = message;
    container.appendChild(el);
    setTimeout(() => el.remove(), 3200);
}

function togglePassword(inputId, btn) {
    const input = document.getElementById(inputId);
    if (!input) return;
    const isHidden = input.type === "password";
    input.type = isHidden ? "text" : "password";
    btn.innerHTML = `<i data-lucide="${isHidden ? "eye-off" : "eye"}"></i>`;
    if (window.lucide) lucide.createIcons();
}

function slugify(str) {
    return String(str || "")
        .toLowerCase()
        .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "") || "prestataire";
}

async function generateUniqueSlug(name) {
    const base = slugify(name);
    let candidate = base;
    let attempt = 1;
    while (true) {
        const { data } = await db.from("providers").select("id").eq("slug", candidate).maybeSingle();
        if (!data) return candidate;
        attempt++;
        candidate = `${base}-${attempt}`;
    }
}

function generateReferralCode(name) {
    const clean = String(name || "").trim().toUpperCase().replace(/[^A-ZÀ-Ý ]/g, "");
    const parts = clean.split(/\s+/).filter(Boolean);
    const initials = parts.slice(0, 3).map(p => p[0]).join("") || "FS";
    return initials + Math.floor(1000 + Math.random() * 9000);
}

async function generateUniqueReferralCode(name) {
    for (let i = 0; i < 5; i++) {
        const code = generateReferralCode(name);
        const { data } = await db.from("users").select("id").eq("referral_code", code).maybeSingle();
        if (!data) return code;
    }
    return generateReferralCode(name) + Date.now().toString().slice(-3);
}

/* ========== NAVIGATION ========== */

function showPage(pageId) {
    const signedInPages = new Set([
        "dashboard", "receivedRequests", "messages", "conversation", "notifications",
        "request", "requestSent", "myRequests", "favorites",
        "editProvider", "adminDashboard", "modDashboard"
    ]);
    if (signedInPages.has(pageId) && !user) {
        toast("Connectez-vous pour accéder à cet espace.");
        pageId = "account";
    }
    if (["dashboard", "receivedRequests", "editProvider"].includes(pageId) && user?.role !== "provider") {
        toast("Cet espace est réservé aux prestataires.");
        pageId = "account";
    }
    if (pageId === "myRequests" && user?.role !== "client") {
        toast("Cet espace est réservé aux clients.");
        pageId = "account";
    }
    if (pageId === "adminDashboard" && !user?.is_admin) {
        toast("Accès administrateur refusé.");
        pageId = "account";
    }
    if (pageId === "modDashboard" && !(user?.is_admin || user?.is_moderator)) {
        toast("Accès modération refusé.");
        pageId = "account";
    }
    if (pageId === "conversation" && !currentConversation?.requestId) {
        toast("Aucune conversation valide sélectionnée.");
        pageId = "messages";
    }
    document.querySelectorAll(".page").forEach(p => p.classList.remove("active"));
    const page = document.getElementById(pageId);
    if (page) page.classList.add("active");

    updateBottomNav(pageId);
    window.scrollTo(0, 0);
    if (window.lucide) lucide.createIcons();

    if (pageId === "account") displayAccount();
    if (pageId === "myRequests") displayMyRequests();
    if (pageId === "receivedRequests") displayReceivedRequests();
    if (pageId === "dashboard") displayDashboard();
    if (pageId === "adminDashboard") displayAdminDashboard();
    if (pageId === "messages") loadMessages();
    if (pageId === "notifications") loadServerNotifications();
    if (pageId === "home") loadAnnouncement();
    if (pageId === "ideas") loadIdeas();
    if (pageId === "favorites") loadMyFavorites();
    if (pageId === "modDashboard") {
        const list = getAdminList();
        if (list) list.innerHTML = "";
    }
}

function switchMode(mode) {
    currentMode = mode;
    const mc = document.getElementById("modeClient");
    const mp = document.getElementById("modeProvider");
    if (mc) mc.classList.toggle("active", mode === "client");
    if (mp) mp.classList.toggle("active", mode === "provider");
    renderBottomNav();
    showPage(mode === "client" ? "home" : "dashboard");
}

function renderBottomNav() {
    const nav = document.getElementById("bottomNav");
    if (!nav) return;
    nav.setAttribute("aria-label", "Navigation principale");

    if (currentMode === "client") {
        nav.innerHTML = `
            <button class="nav-item active" data-page="home" onclick="showPage('home')">
                <i data-lucide="home"></i><span>Accueil</span>
            </button>
            <button class="nav-item" data-page="myRequests" onclick="showPage('myRequests')">
                <i data-lucide="clipboard-list"></i><span>Demandes</span>
            </button>
            <button class="nav-item" data-page="messages" onclick="showPage('messages')">
                <i data-lucide="message-circle"></i><span>Messages</span>
            </button>
            <button class="nav-item" data-page="account" onclick="showPage('account')">
                <i data-lucide="user"></i><span>Compte</span>
            </button>
        `;
    } else {
        nav.innerHTML = `
            <button class="nav-item active" data-page="dashboard" onclick="showPage('dashboard')">
                <i data-lucide="layout-dashboard"></i><span>Dashboard</span>
            </button>
            <button class="nav-item" data-page="receivedRequests" onclick="showPage('receivedRequests')">
                <i data-lucide="inbox"></i><span>Demandes</span>
            </button>
            <button class="nav-item" data-page="messages" onclick="showPage('messages')">
                <i data-lucide="message-circle"></i><span>Messages</span>
            </button>
            <button class="nav-item" data-page="account" onclick="showPage('account')">
                <i data-lucide="user"></i><span>Compte</span>
            </button>
        `;
    }
    nav.querySelectorAll(".nav-item").forEach(item => {
        item.type = "button";
        const icon = item.querySelector("i");
        if (icon) icon.setAttribute("aria-hidden", "true");
    });
    if (window.lucide) lucide.createIcons();
    updateBottomNav(currentMode === "client" ? "home" : "dashboard");
    updateMessageBadge();
    updateNotificationBadge();
}

function updateBottomNav(activePage) {
    document.querySelectorAll(".nav-item").forEach(item => {
        const isActive = item.dataset.page === activePage;
        item.classList.toggle("active", isActive);
        if (isActive) item.setAttribute("aria-current", "page");
        else item.removeAttribute("aria-current");
    });
}

/* ========== CATÉGORIES ========== */

const STANDARD_CATEGORIES = [
    { name: "Plombier", icon: "wrench" },
    { name: "Électricien", icon: "zap" },
    { name: "Serrurier", icon: "key-round" },
    { name: "Vulcanisateur", icon: "gauge" },
    { name: "Mécanicien", icon: "car" },
    { name: "Réparateur téléphone", icon: "smartphone" },
    { name: "Frigoriste", icon: "snowflake" },
    { name: "Maçon", icon: "brick-wall" },
    { name: "Peintre", icon: "paint-roller" },
    { name: "Menuisier", icon: "hammer" },
    { name: "Carreleur", icon: "grid-3x3" },
    { name: "Plaquiste", icon: "layout-panel-top" },
    { name: "Vitrier", icon: "app-window" },
    { name: "Soudeur", icon: "flame" },
    { name: "Forgeron", icon: "hammer" },
    { name: "Couturière", icon: "scissors" },
    { name: "Coiffeur", icon: "sparkles" },
    { name: "Blanchisseur", icon: "shirt" },
    { name: "Ménage", icon: "brush" },
    { name: "Livreur / Coursier", icon: "bike" },
    { name: "Chauffeur / Transport", icon: "car-taxi-front" },
    { name: "Jardinier", icon: "sprout" },
    { name: "Garde d'enfants", icon: "baby" },
    { name: "Aide-soignant", icon: "heart-pulse" },
    { name: "Professeur particulier", icon: "graduation-cap" },
    { name: "Masseur / Kinésithérapeute", icon: "hand-heart" },
    { name: "Traiteur", icon: "utensils" },
    { name: "Photographe", icon: "camera" },
    { name: "Vidéaste", icon: "video" },
    { name: "Décorateur événementiel", icon: "party-popper" },
    { name: "Musicien / DJ", icon: "music" },
    { name: "Informaticien", icon: "laptop" },
    { name: "Antenniste", icon: "satellite-dish" },
    { name: "Assainissement", icon: "droplets" },
    { name: "Déménageur", icon: "truck" },
    { name: "Agent de sécurité", icon: "shield" },
    { name: "Cordonnier", icon: "footprints" },
    { name: "Bijoutier", icon: "gem" },
    { name: "Fleuriste", icon: "flower-2" },
    { name: "Graphiste", icon: "palette" },
    { name: "Imprimeur / Sérigraphie", icon: "printer" }
];

const CATEGORIES = [
    ...STANDARD_CATEGORIES,
    { name: "Autre métier", icon: "briefcase" }
];

function renderCategories() {
    const grid = document.getElementById("categoriesGrid");
    if (!grid) return;
    grid.innerHTML = CATEGORIES.map(cat => `
        <button class="category" onclick="openCategory('${cat.name.replace(/'/g, "\\'")}')">
            <span class="category-art">${window.FSArt ? window.FSArt.category(cat.name) : `<i data-lucide="${cat.icon}"></i>`}</span>
            <span>${cat.name}</span>
        </button>
    `).join("");
    if (window.lucide) lucide.createIcons();
}

function filterCategories() {
    const input = document.getElementById("searchInput");
    const grid = document.getElementById("categoriesGrid");
    if (!input || !grid) return;
    const term = input.value.trim().toLowerCase();
    grid.querySelectorAll(".category").forEach(btn => {
        const label = (btn.querySelectorAll("span")[1]?.textContent || "").toLowerCase();
        const isOther = label.includes("autre");
        btn.style.display = !term || label.includes(term) || isOther ? "" : "none";
    });
}

async function searchProvidersFromHome() {
    const input = document.getElementById("searchInput");
    const term = input ? input.value.trim().slice(0, 80) : "";
    if (!term) {
        input?.focus();
        return;
    }

    // Split a phrase into a few meaningful words. Every word must match at
    // least one searchable field, so "couturier Bobo" finds the right trade
    // in the right town without building a raw PostgREST filter expression.
    const tokens = [...new Set(term.toLocaleLowerCase("fr").split(/[\s,;]+/).filter(Boolean))].slice(0, 4);
    currentCategory = "";
    onlyAvailable = false;
    onlyVerified = false;
    const availableBtn = document.getElementById("availableFilter");
    const verifiedBtn = document.getElementById("verifiedFilter");
    availableBtn?.classList.remove("active");
    verifiedBtn?.classList.remove("active");
    const ratingFilter = document.getElementById("minimumRatingFilter");
    const sortFilter = document.getElementById("providerSort");
    if (ratingFilter) ratingFilter.value = "";
    if (sortFilter) sortFilter.value = "recommended";

    const title = document.getElementById("categoryTitle");
    if (title) title.textContent = `Résultats : ${term}`;
    const cityFilter = document.getElementById("cityFilter");
    if (cityFilter) cityFilter.value = "";
    showPage("providers");

    const list = document.getElementById("providerList");
    if (!list) return;
    list.innerHTML = `<div class="empty-state"><p>Recherche en cours…</p></div>`;
    const count = document.getElementById("providerResultsCount");
    if (count) count.textContent = "";

    const providerFields = "id,name,slug,category,description,city,district,phone,photo_url,available,verified,rating,completed_requests,price,price_unit,catalog_style,cover_photo_url,theme_color,availability_json";
    const searchableFields = ["name", "category", "city", "district", "description"];

    try {
        const tokenResults = await Promise.all(tokens.map(async token => {
            const pattern = `%${token}%`;
            const results = await Promise.all(searchableFields.map(field =>
                db.from("providers").select(providerFields).ilike(field, pattern)
            ));
            const failed = results.find(result => result.error);
            if (failed) throw failed.error;
            const matches = new Map();
            results.forEach(result => (result.data || []).forEach(provider => matches.set(provider.id, provider)));
            return matches;
        }));

        // Intersect token matches: all words must be represented somewhere
        // in the provider's name, trade, city, district or description.
        let providersById = tokenResults[0] || new Map();
        for (const matches of tokenResults.slice(1)) {
            providersById = new Map([...providersById].filter(([id]) => matches.has(id)));
        }

        let data = [...providersById.values()].sort((a, b) => {
            const rating = (Number(b.rating) || 0) - (Number(a.rating) || 0);
            if (rating) return rating;
            const verified = Number(Boolean(b.verified)) - Number(Boolean(a.verified));
            return verified || (Number(b.completed_requests) || 0) - (Number(a.completed_requests) || 0);
        });

        if (sortByDistance) await refreshProviderDistances();
        data = sortProvidersByDistance(data);
        if (count) count.textContent = `${data.length} prestataire${data.length > 1 ? "s" : ""} trouvé${data.length > 1 ? "s" : ""}`;
        if (!data.length) {
            list.innerHTML = `<div class="empty-state"><i data-lucide="search-x"></i><p>Aucun prestataire ne correspond à « ${escapeHTML(term)} ».</p><p class="muted">Essayez un métier, un nom, une ville ou un quartier. Vous pouvez aussi saisir moins de mots.</p><button class="btn-secondary" type="button" onclick="resetHomeSearch()">Effacer la recherche</button></div>`;
            if (window.lucide) lucide.createIcons();
            return;
        }
        list.innerHTML = data.map(provider => renderProviderCard(provider)).join("");
        if (window.lucide) lucide.createIcons();
    } catch (error) {
        console.error(error);
        list.innerHTML = `<div class="empty-state"><p>La recherche n'a pas pu aboutir. Vérifiez votre connexion puis réessayez.</p><button class="btn-secondary" type="button" onclick="searchProvidersFromHome()">Réessayer</button></div>`;
    }
}

function resetHomeSearch() {
    const input = document.getElementById("searchInput");
    if (input) input.value = "";
    filterCategories();
    showPage("home");
    input?.focus();
}

/* ========== AUTH ========== */

function startRegister(role) {
    document.getElementById("registerRole").value = role;
    document.getElementById("registerTitle").textContent =
        role === "provider" ? "Créer mon compte prestataire" : "Créer mon compte client";
    showPage("register");
}

async function register() {
    const name = document.getElementById("registerName").value.trim();
    const phone = document.getElementById("registerPhone").value.trim();
    const city = document.getElementById("registerCity").value.trim();
    const password = document.getElementById("registerPassword").value;
    const role = document.getElementById("registerRole").value;
    const referral = document.getElementById("registerReferral").value.trim().toUpperCase();

    if (!name || !phone || !city || !password) return toast("Veuillez remplir tous les champs.");
    if (name.length > 100 || city.length > 100) return toast("Nom ou ville trop long.");
    const phoneDigits = normalizePhone(phone);
    if (phoneDigits.length < 8 || phoneDigits.length > 15) return toast("Vérifiez le numéro de téléphone (8 à 15 chiffres).");
    if (!["client", "provider"].includes(role)) return toast("Type de compte invalide.");
    if (password.length < 6) return toast("Mot de passe : 6 caractères minimum.");
    if (referral.length > 30) return toast("Code de parrainage invalide.");

    const email = phoneToEmail(phone);
    const referralCode = await generateUniqueReferralCode(name);
    const { data, error } = await db.auth.signUp({
        email,
        password,
        options: {
            data: {
                fasoservice_signup: true,
                name,
                phone: phoneDigits,
                city,
                role,
                referral_code: referralCode,
                referred_by: referral || ""
            }
        }
    });
    if (error) {
        console.error("Inscription impossible :", error);
        return toast("Inscription impossible. Vérifiez le numéro et réessayez.");
    }
    if (!data.user) return toast("Création du compte échouée.");

    // Le profil est créé par le trigger Supabase à la création du compte,
    // même si une confirmation e-mail est exigée avant la première connexion.
    if (!data.session) {
        toast("Compte créé. Confirmez votre inscription si un e-mail vous est demandé, puis connectez-vous.");
        return;
    }

    await loadCurrentUser(data.user.id);
    if (!user) {
        console.error("Profil FasoService absent après inscription.");
        await db.auth.signOut();
        return toast("Le compte est créé, mais le profil n'a pas pu être chargé. Contactez l'assistance.");
    }
    lastUnreadCount = await getUnreadMessagesCount();
    startMessagePolling();
    toast("Compte créé !");
    if (role === "provider") {
        switchMode("provider");
        showPage("dashboard");
    } else {
        switchMode("client");
        showPage("account");
    }
}

async function login() {
    const phone = document.getElementById("loginPhone").value.trim();
    const password = document.getElementById("loginPassword").value;
    if (!phone || !password) return toast("Veuillez remplir tous les champs.");

    const { data, error } = await db.auth.signInWithPassword({
        email: phoneToEmail(phone),
        password
    });
    if (error) return toast("Téléphone ou mot de passe incorrect.");

    await loadCurrentUser(data.user.id);
    if (!user) {
        console.error("Compte authentifié sans profil FasoService.");
        await db.auth.signOut();
        return toast("Profil introuvable. Contactez l’assistance pour régulariser ce compte.");
    }
    if (user.suspended) {
        toast("Compte suspendu.");
        await logout();
        return;
    }

    lastUnreadCount = await getUnreadMessagesCount();
    toast("Connexion réussie !");
    if (user.role === "provider") {
        switchMode("provider");
        showPage("dashboard");
    } else {
        switchMode("client");
        showPage("account");
    }
    startMessagePolling();
}

async function logout() {
    const { error } = await db.auth.signOut();
    if (error) {
        console.error("Déconnexion impossible :", error);
        return toast("Déconnexion impossible. Vérifiez votre connexion et réessayez.");
    }
    user = null;
    currentProvider = null;
    currentConversation = null;
    editingProviderId = null;
    myRequestsCache = {};
    lastUnreadCount = 0;
    notificationRows = [];
    notificationRowsUserId = null;
    lastServerNotificationIds = null;
    updateNotificationBadge();
    if (window._msgPoll) {
        clearInterval(window._msgPoll);
        window._msgPoll = null;
    }
    toast("Déconnecté.");
    switchMode("client");
    showPage("home");
}

async function loadCurrentUser(userId) {
    const { data, error } = await db.from("users").select("*").eq("id", userId).single();
    if (error || !data) {
        user = null;
        return null;
    }
    user = data;
    return user;
}

async function restoreSession() {
    try {
        const { data, error } = await db.auth.getSession();
        if (error) {
            console.error("Vérification de session impossible", error);
            toast("Impossible de vérifier votre session. Réessayez.");
            return;
        }
        const session = data?.session;
        if (!session?.user) return;

        const profile = await loadCurrentUser(session.user.id);
        if (!profile) {
            toast("Votre profil est momentanément indisponible. Réessayez.");
            return;
        }
        if (profile.suspended) {
            toast("Compte suspendu.");
            await logout();
            return;
        }
        if (profile.role === "provider") switchMode("provider");
    } catch (error) {
        console.error("Restauration de session impossible", error);
        toast("Impossible de restaurer votre session. Réessayez.");
    }
}

/* ========== COMPTE ========== */

async function displayAccount() {
    const box = document.getElementById("accountContent");
    if (!box) return;

    if (!user) {
        box.innerHTML = `
            <div class="card account-welcome-card">
                <span class="auth-icon account-welcome-icon"><i data-lucide="user-round"></i></span>
                <h2>Bienvenue sur FasoService</h2>
                <p class="muted">Connectez-vous pour suivre vos demandes, échanger avec les prestataires et gérer votre compte.</p>
                <button class="btn-primary full" onclick="showPage('login')"><i data-lucide="log-in"></i> Se connecter</button>
                <button class="btn-secondary full" onclick="showPage('registerChoice')"><i data-lucide="user-plus"></i> Créer un compte gratuit</button>
                <small class="account-free-note"><i data-lucide="shield-check"></i> Inscription gratuite · Vos informations restent protégées</small>
            </div>`;
        if (window.lucide) window.lucide.createIcons();
        return;
    }

    const isProvider = user.role === "provider";
    let providerInfo = "";
    if (isProvider) {
        const { data: mp } = await db.rpc("get_my_provider_private");
        if (mp) {
            providerInfo = `<p class="muted" style="margin-top:6px;">${escapeHTML(mp.category)} · ${escapeHTML(mp.city || "")}${mp.available ? " · <span style='color:var(--green)'>Disponible</span>" : ""}</p>`;
        } else {
            providerInfo = `<p class="muted" style="margin-top:6px;color:#B45309;">Profil prestataire non complété</p>`;
        }
    }

    box.innerHTML = `
        <div class="card">
            <h3 style="margin-bottom:4px;">${escapeHTML(user.name)}</h3>
            <p class="muted">${escapeHTML(user.phone)} · ${escapeHTML(user.city || "")}</p>
            <p class="muted" style="margin-top:6px;">Rôle : <strong>${user.is_admin ? "Admin" : user.is_moderator ? "Modérateur" : isProvider ? "Prestataire" : "Client"}</strong></p>
            ${user.referral_code ? `<p class="muted" style="margin-top:6px;">Parrainage : <strong>${escapeHTML(user.referral_code)}</strong></p>` : ""}
            ${providerInfo}
        </div>
        <div style="margin-top:12px;display:flex;flex-direction:column;gap:8px;">
            ${user.is_admin ? `<button class="btn-primary full" onclick="showPage('adminDashboard')"><i data-lucide="shield-check"></i> Administration</button>` : ""}
            ${user.is_moderator ? `<button class="btn-primary full" onclick="showPage('modDashboard')"><i data-lucide="shield"></i> Espace Modération</button>` : ""}
            ${isProvider ? `
                <button class="btn-primary full" onclick="openEditProvider()"><i data-lucide="briefcase-business"></i> Mon profil prestataire</button>
                <button class="btn-secondary full" onclick="showPage('dashboard')"><i data-lucide="layout-dashboard"></i> Tableau de bord</button>
            ` : `<button class="btn-secondary full" onclick="showPage('myRequests')"><i data-lucide="clipboard-list"></i> Mes demandes</button>`}
            <button class="btn-secondary full" onclick="requestBrowserNotifications().then(ok=>toast(ok?'Notifications activées':'Notifications refusées ou indisponibles'))"><i data-lucide="bell"></i> Activer les notifications</button>
            <button class="btn-secondary full" onclick="showPage('favorites')">♥ Mes favoris</button>
            <button class="btn-secondary full" onclick="showPage('community')">Communauté, FAQ et idées</button>
            <button class="btn-secondary full" onclick="showPage('support')">Aide et support</button>
            <button class="btn-secondary full" onclick="shareFasoService()">Partager l'application</button>
            <button class="btn-secondary full" style="color:#B91C1C;border-color:#FECACA;" onclick="logout()"><i data-lucide="log-out"></i> Se déconnecter</button>
        </div>`;
    if (window.lucide) window.lucide.createIcons();
}
/* ========== PRESTATAIRES ========== */

async function openCategory(name) {
    currentCategory = name;
    const title = document.getElementById("categoryTitle");
    if (title) title.textContent = name;
    onlyAvailable = false;
    onlyVerified = false;
    const verifiedBtn = document.getElementById("verifiedFilter");
    if (verifiedBtn) verifiedBtn.classList.remove("active");
    const ratingFilter = document.getElementById("minimumRatingFilter");
    if (ratingFilter) ratingFilter.value = "";
    const sortFilter = document.getElementById("providerSort");
    if (sortFilter) sortFilter.value = "recommended";
    const filterBtn = document.getElementById("availableFilter");
    if (filterBtn) filterBtn.classList.remove("active");
    showPage("providers");
    await loadProviders();
}

function onCityFilterChange() {
    loadProviders();
}

async function refreshProviderDistances() {
    if (!nearbyUserLocation) { providerDistanceById = new Map(); return; }
    const { data, error } = await db.rpc("get_provider_distances", {
        user_latitude: nearbyUserLocation.latitude,
        user_longitude: nearbyUserLocation.longitude
    });
    if (error) {
        console.error("Calcul des distances impossible :", error);
        providerDistanceById = new Map();
        return;
    }
    providerDistanceById = new Map((data || []).map(item => [item.provider_id, Number(item.distance_km)]));
}

function calculateProviderDistanceKm(provider) {
    if (!provider?.id || !providerDistanceById.has(provider.id)) return null;
    const distance = providerDistanceById.get(provider.id);
    return Number.isFinite(distance) ? distance : null;
}

function sortProvidersByDistance(providers) {
    if (!sortByDistance || !nearbyUserLocation) return providers;
    return [...providers].sort((a, b) => {
        const da = calculateProviderDistanceKm(a);
        const dbDistance = calculateProviderDistanceKm(b);
        if (da == null && dbDistance == null) return 0;
        if (da == null) return 1;
        if (dbDistance == null) return -1;
        return da - dbDistance;
    });
}

function useMyLocationForNearby() {
    if (!user) {
        toast("Connectez-vous pour utiliser la recherche par proximité.");
        showPage("login");
        return;
    }
    if (!navigator.geolocation) {
        alert("La géolocalisation n'est pas disponible sur cet appareil. Vous pouvez toujours rechercher par ville ou quartier.");
        return;
    }
    const button = document.getElementById("nearbyFilter");
    if (button) {
        button.disabled = true;
        button.classList.add("is-loading");
        button.setAttribute("aria-busy", "true");
    }
    navigator.geolocation.getCurrentPosition(position => {
        nearbyUserLocation = {
            latitude: position.coords.latitude,
            longitude: position.coords.longitude
        };
        sortByDistance = true;
        if (button) {
            button.disabled = false;
            button.classList.remove("is-loading");
            button.setAttribute("aria-busy", "false");
            button.classList.add("active");
            button.setAttribute("aria-pressed", "true");
            button.innerHTML = '<i data-lucide="map-pin-check"></i> Près de moi';
        }
        loadProviders();
    }, error => {
        if (button) {
            button.disabled = false;
            button.classList.remove("is-loading");
            button.setAttribute("aria-busy", "false");
        }
        const message = error.code === 1
            ? "Vous avez refusé l'accès à la position. La recherche par ville et quartier reste disponible."
            : "Votre position n'a pas pu être obtenue. Vérifiez les réglages de localisation puis réessayez.";
        alert(message);
    }, { enableHighAccuracy: false, timeout: 10000, maximumAge: 120000 });
}

function clearNearbyLocation() {
    nearbyUserLocation = null;
    providerDistanceById = new Map();
    sortByDistance = false;
    const button = document.getElementById("nearbyFilter");
    if (button) {
        button.classList.remove("active");
        button.setAttribute("aria-pressed", "false");
        button.innerHTML = '<i data-lucide="map-pin"></i> Près de moi';
    }
    loadProviders();
}

function onProviderSortChange() {
    loadProviders();
}

function onMinimumRatingChange() {
    loadProviders();
}

function toggleVerifiedFilter() {
    onlyVerified = !onlyVerified;
    const btn = document.getElementById("verifiedFilter");
    if (btn) btn.classList.toggle("active", onlyVerified);
    loadProviders();
}

function toggleAvailableFilter() {
    onlyAvailable = !onlyAvailable;
    const btn = document.getElementById("availableFilter");
    if (btn) btn.classList.toggle("active", onlyAvailable);
    loadProviders();
}

async function loadProviders() {
    const list = document.getElementById("providerList");
    if (!list) return;
    list.innerHTML = `<div class="empty-state"><p>Chargement...</p></div>`;

    const sort = document.getElementById("providerSort")?.value || "recommended";
    let query = db.from("providers").select("id,name,slug,category,description,city,district,phone,photo_url,available,verified,rating,completed_requests,price,price_unit,catalog_style,cover_photo_url,theme_color,availability_json")
        .order(sort === "completed" ? "completed_requests" : "rating", { ascending: false, nullsFirst: false });
    if (sort === "recommended") {
        query = query.order("verified", { ascending: false }).order("completed_requests", { ascending: false });
    }

    if (currentCategory && currentCategory !== "Autre métier") {
        query = query.eq("category", currentCategory);
    }
    if (onlyAvailable) query = query.eq("available", true);
    if (onlyVerified) query = query.eq("verified", true);

    const city = document.getElementById("cityFilter")?.value.trim() || "";    if (city) query = query.ilike("city", `%${city}%`);

    let { data, error } = await query;

    if (currentCategory === "Autre métier" && data) {
        const standard = new Set(STANDARD_CATEGORIES.map(c => c.name));
        data = data.filter(p => p.category && !standard.has(p.category));
    }

    if (!error && data) {
        const minimumRating = Number(document.getElementById("minimumRatingFilter")?.value || 0);
        if (minimumRating > 0) data = data.filter(p => Number(p.rating) >= minimumRating);
    }

    if (error) {
        console.error(error);
        list.innerHTML = `<div class="empty-state"><p>Erreur de chargement</p></div>`;
        return;
    }
    const count = document.getElementById("providerResultsCount");
    if (count) count.textContent = `${(data || []).length} prestataire${(data || []).length > 1 ? "s" : ""} trouvé${(data || []).length > 1 ? "s" : ""}`;
    if (sortByDistance) await refreshProviderDistances();
    if (data && sortByDistance) data = sortProvidersByDistance(data);
    if (!data || !data.length) {
        list.innerHTML = `<div class="empty-state"><i data-lucide="user-x"></i><p>Aucun prestataire ne correspond à ces critères.</p><button class="btn-secondary" type="button" onclick="resetProviderFilters()">Réinitialiser les filtres</button></div>`;
        if (window.lucide) lucide.createIcons();
        return;
    }
    list.innerHTML = data.map(p => renderProviderCard(p)).join("");
    if (window.lucide) lucide.createIcons();
}

function resetProviderFilters() {
    const city = document.getElementById("cityFilter");
    const rating = document.getElementById("minimumRatingFilter");
    const sort = document.getElementById("providerSort");
    if (city) city.value = "";
    if (rating) rating.value = "";
    nearbyUserLocation = null;
    providerDistanceById = new Map();
    sortByDistance = false;
    if (sort) sort.value = "recommended";
    onlyAvailable = false;
    onlyVerified = false;
    document.getElementById("availableFilter")?.classList.remove("active");
    document.getElementById("verifiedFilter")?.classList.remove("active");
    const nearbyButton = document.getElementById("nearbyFilter");
    if (nearbyButton) { nearbyButton.classList.remove("active"); nearbyButton.setAttribute("aria-pressed", "false"); nearbyButton.innerHTML = '<i data-lucide="map-pin"></i> Près de moi'; }
    loadProviders();
}

function renderProviderCard(p) {
    const initial = (p.name || "?").charAt(0).toUpperCase();
    const ratingValue = p.rating != null && Number.isFinite(Number(p.rating)) ? Math.max(0, Math.min(5, Number(p.rating))) : null;
    const rating = ratingValue != null ? ratingValue.toFixed(1) : "Nouveau";
    const ratingStars = ratingValue != null ? Math.round(ratingValue) : 0;
    const completed = Math.max(0, Number(p.completed_requests) || 0);
    const rawPrice = p.price == null ? null : Number(p.price);
    const priceText = rawPrice != null && Number.isFinite(rawPrice) && rawPrice > 0
        ? `${rawPrice.toLocaleString("fr-FR")} FCFA / ${escapeHTML(p.price_unit || "forfait")}`
        : "Tarif à discuter";
    const isTop = ratingValue != null && ratingValue >= 4.5 && completed > 0;
    const isNew = completed === 0 && ratingValue == null;
    const phone = getBurkinaPhoneNumbers(p.phone)[0] || "";
    const photo = p.photo_url ? safeHttpUrl(p.photo_url) : "";
    const location = [p.city, p.district].filter(Boolean).map(escapeHTML).join(" · ");
    const distanceKm = calculateProviderDistanceKm(p);
    const distanceLabel = distanceKm == null ? "" : ({
        1: "À moins de 2 km",
        3.5: "Entre 2 et 5 km",
        7.5: "Entre 5 et 10 km",
        15: "À plus de 10 km"
    }[distanceKm] || "Proximité approximative");
    const description = String(p.description || "").trim();
    const avatar = photo
        ? `<img src="${photo}" alt="Photo de ${escapeHTML(p.name || "prestataire")}" loading="lazy" decoding="async">`
        : (window.FSArt ? window.FSArt.person(p.category, true) : escapeHTML(initial));

    return `
        <article class="provider-card-v2${isTop ? " is-top" : ""}" aria-label="Prestataire ${escapeHTML(p.name || "")}">
            <button class="provider-card-open" type="button" onclick="openPublicProfile('${p.id}')" aria-label="Voir le profil de ${escapeHTML(p.name || "ce prestataire")}">
                <div class="provider-card-visual">
                    <div class="provider-card-avatar">${avatar}</div>
                    <div class="provider-card-status ${p.available ? "is-available" : "is-unavailable"}" aria-label="${p.available ? "Disponible" : "Indisponible"}">
                        <span class="status-dot"></span>${p.available ? "Disponible" : "Indisponible"}
                    </div>
                    ${isTop ? '<span class="provider-card-top-label">★ Très bien noté</span>' : isNew ? '<span class="provider-card-new-label">Nouveau profil</span>' : ""}
                </div>
                <div class="provider-card-content">
                    <div class="provider-card-heading">
                        <h3>${escapeHTML(p.name || "Prestataire")}</h3>
                        ${p.verified ? '<span class="provider-verified-mark" title="Profil vérifié" aria-label="Profil vérifié"><i data-lucide="badge-check"></i></span>' : ""}
                    </div>
                    <p class="provider-card-trade">${escapeHTML(p.category || "Prestataire de services")}</p>
                    <p class="provider-card-location">
                        <i data-lucide="map-pin"></i>
                        <span>${location || "Localisation non précisée"}</span>
                    </p>
                    ${distanceLabel ? `<p class="provider-card-distance"><i data-lucide="navigation"></i> ${distanceLabel}</p>` : ""}
                    ${description ? `<p class="provider-card-description">${escapeHTML(description)}</p>` : ""}
                    <div class="provider-card-facts">
                        <span class="provider-card-rating" aria-label="${ratingValue != null ? `Note ${rating} sur 5` : "Aucune note"}"><i data-lucide="star"></i><strong>${rating}</strong>${ratingValue != null ? `<span class="provider-card-rating-stars" aria-hidden="true">${"★".repeat(ratingStars)}${"☆".repeat(5 - ratingStars)}</span>` : ""}</span>
                        <span class="provider-card-completed">${completed} prestation${completed > 1 ? "s" : ""} terminée${completed > 1 ? "s" : ""}</span>
                    </div>
                    <p class="provider-card-price">${priceText}</p>
                </div>
            </button>
            <div class="provider-card-actions">
                <button type="button" class="provider-card-profile-action" onclick="openPublicProfile('${p.id}')">Voir le profil <i data-lucide="arrow-right"></i></button>
                ${phone ? `<a class="provider-card-contact-action" href="https://wa.me/${phone}" target="_blank" rel="noopener noreferrer" onclick="event.stopPropagation()" aria-label="Contacter ${escapeHTML(p.name || "le prestataire")} sur WhatsApp"><i data-lucide="message-circle"></i> Contacter</a>` : ""}
            </div>
        </article>`;
}
async function openPublicProfile(providerId) {
    const box = document.getElementById("publicProfileContent");
    if (!box) return;
    box.innerHTML = `<div class="empty-state"><p>Chargement...</p></div>`;
    showPage("publicProfile");

    const { data: p, error } = await db.from("providers").select("id,name,slug,category,description,city,district,phone,photo_url,available,verified,rating,completed_requests,price,price_unit,catalog_style,cover_photo_url,theme_color,availability_json").eq("id", providerId).maybeSingle();
    if (error || !p) {
        box.innerHTML = `<div class="empty-state"><p>Profil introuvable</p></div>`;
        return;
    }
    currentProvider = p;
    const { data: favoriteEntry } = user ? await db.from("favorites").select("provider_id").eq("user_id", user.id).eq("provider_id", p.id).maybeSingle() : { data: null };

    const [servicesRes, galleryRes, reviewsRes] = await Promise.all([
        db.from("services").select("*").eq("provider_id", p.id).order("created_at"),
        db.from("gallery").select("*").eq("provider_id", p.id).order("created_at", { ascending: false }),
        db.from("reviews").select("rating,comment,created_at", { count: "exact" }).eq("provider_id", p.id).order("created_at", { ascending: false }).limit(5)
    ]);

    if (servicesRes.error) console.error("Chargement des services impossible", servicesRes.error);
    if (galleryRes.error) console.error("Chargement de la galerie impossible", galleryRes.error);
    if (reviewsRes.error) console.error("Chargement des avis impossible", reviewsRes.error);
    const services = servicesRes.data || [];
    const gallery = galleryRes.data || [];
    const reviews = reviewsRes.data || [];
    const initial = (p.name || "?").charAt(0).toUpperCase();
    const rating = p.rating != null ? Number(p.rating).toFixed(1) : "—";
    const priceText = p.price != null
        ? `${Number(p.price).toLocaleString("fr-FR")} FCFA / ${escapeHTML(p.price_unit || "forfait")}`
        : null;
    const phoneNumbers = getBurkinaPhoneNumbers(p.phone);

    const servicesHtml = services.length
        ? `<div class="public-service-grid">${services.map(s => {
            const amount = Number(s.price);
            const priceLabel = Number.isFinite(amount) && amount > 0
                ? `${amount.toLocaleString("fr-FR")} FCFA`
                : "Prix à convenir";
            return `
                <article class="public-service-card">
                    <div class="public-service-card-top">
                        <span class="public-service-icon"><i data-lucide="wrench"></i></span>
                        <span class="public-service-price">${priceLabel}</span>
                    </div>
                    <h4>${escapeHTML(s.name || "Service")}</h4>
                    ${s.description ? `<p>${escapeHTML(s.description)}</p>` : `<p class="public-service-no-description">Contactez le prestataire pour plus de précisions.</p>`}
                    <span class="public-service-unit">${escapeHTML(s.unit || "forfait")}</span>
                </article>`;
        }).join("")}</div>`
        : `<div class="public-services-empty"><i data-lucide="clipboard-list"></i><p>Ce prestataire n'a pas encore détaillé ses services.</p><small>Vous pouvez le contacter pour connaître les prestations disponibles.</small></div>`;

    const galleryHtml = gallery.length
        ? `<div class="profile-gallery-heading"><span>${gallery.length} réalisation${gallery.length > 1 ? "s" : ""} en images</span><small>Appuyez sur une photo pour l'agrandir</small></div>
           <div class="profile-gallery-grid">
            ${gallery.map((g, index) => `<a class="profile-gallery-item" href="${safeHttpUrl(g.photo_url)}" target="_blank" rel="noopener noreferrer" aria-label="Agrandir la réalisation ${index + 1}">
                <img src="${safeHttpUrl(g.photo_url)}" alt="Réalisation ${index + 1} de ${escapeHTML(p.name || "ce prestataire")}" loading="lazy" decoding="async">
                <span class="profile-gallery-zoom"><i data-lucide="maximize-2"></i></span>
                ${g.caption ? `<span class="profile-gallery-caption">${escapeHTML(g.caption)}</span>` : ""}
            </a>`).join("")}
           </div>`
        : `<div class="profile-gallery-empty"><i data-lucide="images"></i><strong>Pas encore de réalisation publiée</strong><p>Les photos des travaux réalisés aideront les clients à découvrir votre savoir-faire.</p></div>`;

    const reviewCount = Number(reviewsRes.count ?? reviews.length);
    const numericRating = Number(p.rating);
    const ratingForStars = Number.isFinite(numericRating) ? Math.max(0, Math.min(5, Math.round(numericRating))) : 0;
    const reviewSummaryHtml = reviewCount
        ? `<div class="profile-review-summary">
                <div class="profile-review-average">${Number.isFinite(numericRating) ? numericRating.toFixed(1) : "—"}</div>
                <div class="profile-review-summary-copy">
                    <div class="profile-review-summary-stars" aria-label="Note moyenne sur 5">${"★".repeat(ratingForStars)}${"☆".repeat(5 - ratingForStars)}</div>
                    <strong>Note moyenne</strong>
                    <span>${reviewCount} avis client${reviewCount > 1 ? "s" : ""}</span>
                </div>
            </div>`
        : "";
    const reviewsHtml = reviews.length
        ? reviews.map(r => {
            const score = Math.max(0, Math.min(5, Math.round(Number(r.rating) || 0)));
            return `
            <article class="profile-review">
                <div class="profile-review-topline">
                    <div class="profile-review-stars" role="img" aria-label="Note ${score} sur 5">${"★".repeat(score)}${"☆".repeat(5 - score)}</div>
                    <time>${r.created_at ? new Date(r.created_at).toLocaleDateString("fr-FR") : ""}</time>
                </div>
                ${r.comment ? `<p>${escapeHTML(r.comment)}</p>` : '<p class="profile-empty-note">Avis sans commentaire écrit.</p>'}
            </article>`;
        }).join("")
        : `<div class="profile-reviews-empty"><i data-lucide="message-square-text"></i><strong>Aucun avis pour le moment</strong><p>Les avis sont publiés après une prestation terminée et aident les prochains clients à choisir en confiance.</p></div>`;

    const coverPhoto = safeHttpUrl(p.cover_photo_url);
    const locationText = [p.city, p.district].filter(Boolean).map(escapeHTML).join(" · ");
    const completedCount = Number(p.completed_requests || 0);
    const phoneActions = phoneNumbers.length
        ? phoneNumbers.map((phone, index) => `
            <div class="profile-contact-row">
                <a class="profile-call-btn" href="tel:+${phone}"><i data-lucide="phone"></i>${phoneNumbers.length > 1 ? `Appeler ${index + 1}` : "Appeler"}</a>
                <a class="profile-whatsapp-btn" href="https://wa.me/${phone}" target="_blank" rel="noopener noreferrer"><i data-lucide="message-circle"></i>${phoneNumbers.length > 1 ? `WhatsApp ${index + 1}` : "WhatsApp"}</a>
            </div>`).join("")
        : '<p class="profile-empty-note">Coordonnées téléphoniques non disponibles ou à vérifier.</p>';

    box.innerHTML = `
        <section class="profile-hero-card">
            <div class="profile-cover">
                ${coverPhoto ? `<img src="${coverPhoto}" alt="" loading="eager" decoding="async">` : ""}
                <div class="profile-cover-shade"></div>
                <button class="profile-back-button" type="button" onclick="showPage('home')" aria-label="Retour à l'accueil"><i data-lucide="arrow-left"></i></button>
            </div>
            <div class="profile-identity">
                <div class="profile-avatar">
                    ${p.photo_url ? `<img src="${safeHttpUrl(p.photo_url)}" alt="Photo de ${escapeHTML(p.name || "prestataire")}" loading="eager" decoding="async">` : (window.FSArt ? window.FSArt.person(p.category, false) : escapeHTML(initial))}
                </div>
                <div class="profile-identity-copy">
                    <div class="profile-name-line">
                        <h2>${escapeHTML(p.name || "Prestataire")}</h2>
                        ${p.verified ? '<span class="profile-verified-badge"><i data-lucide="badge-check"></i> Vérifié</span>' : ""}
                    </div>
                    <p class="profile-trade">${escapeHTML(p.category || "Prestataire de services")}</p>
                    <p class="profile-location"><i data-lucide="map-pin"></i>${locationText || "Localisation non précisée"}</p>
                </div>
            </div>
            <div class="profile-trust-row">
                <div class="profile-trust-item"><strong><i data-lucide="star"></i> ${rating}</strong><span>Note</span></div>
                <div class="profile-trust-item"><strong>${completedCount}</strong><span>Prestation${completedCount > 1 ? "s" : ""} terminée${completedCount > 1 ? "s" : ""}</span></div>
                <div class="profile-trust-item"><strong class="${p.available ? "is-online" : "is-offline"}"><span class="profile-status-dot"></span>${p.available ? "Disponible" : "Indisponible"}</strong><span>Statut actuel</span></div>
            </div>
            ${priceText ? `<div class="profile-price-line">${priceText}</div>` : ""}
        </section>
        <section class="profile-primary-actions">
            ${p.available
                ? `<button class="btn-primary profile-request-btn" onclick="startRequest('${p.id}')"><i data-lucide="send"></i> Demander un service</button>`
                : `<button class="btn-primary profile-request-btn" disabled aria-disabled="true"><i data-lucide="clock"></i> Actuellement indisponible</button>`}
            <button class="btn-secondary profile-favorite-btn" onclick="toggleFavoriteProvider(&quot;${p.id}&quot;)">${favoriteEntry ? "♥ Retirer des favoris" : "♡ Ajouter aux favoris"}</button>
        </section>
        ${phoneActions ? `<section class="card profile-contact-card"><h3>Contacter le prestataire</h3>${phoneActions}</section>` : ""}
        ${renderPublicAvailability(p.availability_json)}
        ${p.description ? `<section class="card profile-section-card"><h3>À propos</h3><p class="profile-description">${escapeHTML(p.description)}</p></section>` : ""}
        <section class="card profile-section-card"><h3>Services proposés</h3><div class="profile-services-list">${servicesHtml}</div></section>
        <section class="card profile-section-card"><h3>Réalisations</h3>${galleryHtml}</section>
        <section class="card profile-section-card profile-reviews-card"><div class="profile-reviews-heading"><h3>Avis des clients</h3><span>Retours après prestation</span></div>${reviewSummaryHtml}<div class="profile-reviews-list">${reviewsHtml}</div>${reviewCount > reviews.length ? `<p class="profile-reviews-more">Affichage des ${reviews.length} avis les plus récents sur ${reviewCount}.</p>` : ""}</section>`;

    if (window.lucide) lucide.createIcons();
}

function startRequest(providerId) {
    if (!user) {
        toast("Connectez-vous pour envoyer une demande");
        showPage("login");
        return;
    }
    openPublicProfile(providerId).then(() => {
        if (!currentProvider?.available) {
            toast("Ce prestataire est actuellement indisponible.");
            return;
        }
        const info = document.getElementById("requestProviderInfo");
        if (info && currentProvider) {
            info.innerHTML = `<strong>${escapeHTML(currentProvider.name)}</strong><br><span class="muted">${escapeHTML(currentProvider.category)}</span>`;
        }
        document.getElementById("requestDescription").value = "";
        document.getElementById("requestLocation").value = "";
        document.getElementById("requestDate").value = "";
        showPage("request");
    }).catch(error => {
        console.error("Ouverture du formulaire de demande impossible", error);
        toast("Impossible d'ouvrir ce profil. Réessayez.");
    });
}

async function sendRequest() {
    if (!user || !currentProvider) return toast("Erreur");
    const description = document.getElementById("requestDescription").value.trim();
    const location = document.getElementById("requestLocation").value.trim();
    const dateWanted = document.getElementById("requestDate").value.trim();
    if (!description) return toast("Décrivez votre besoin");
    if (description.length > 3000) return toast("Votre description ne doit pas dépasser 3 000 caractères.");
    if (location.length > 200) return toast("Le lieu ne doit pas dépasser 200 caractères.");
    if (dateWanted.length > 100) return toast("La date souhaitée ne doit pas dépasser 100 caractères.");

    const { error } = await db.rpc("create_service_request", {
        target_provider_id: currentProvider.id,
        new_description: description,
        new_location: location || null,
        new_date_wanted: dateWanted || null
    });

    if (error) {
        console.error(error);
        return toast("Impossible d’envoyer la demande. Vérifiez les informations et réessayez.");
    }

    const summary = document.getElementById("requestSummary");
    if (summary) {
        summary.innerHTML = `
            <p><strong>${escapeHTML(currentProvider.name)}</strong></p>
            <p class="muted">${escapeHTML(description)}</p>
            ${location ? `<p class="muted">📍 ${escapeHTML(location)}</p>` : ""}`;
    }
    showPage("requestSent");
}

/* ========== EDIT PROFILE / STORAGE ========== */

async function uploadProviderFile(file, folder) {
    if (!user || !file) return null;
    const allowedImageTypes = new Set(["image/jpeg", "image/png", "image/webp"]);
    if (!allowedImageTypes.has(file.type)) {
        throw new Error("Format de fichier non pris en charge (JPG, PNG ou WebP uniquement)");
    }
    if (file.size > 5 * 1024 * 1024) {
        throw new Error("Image trop volumineuse (5 Mo maximum)");
    }
    const extensionByType = {
        "image/jpeg": "jpg",
        "image/png": "png",
        "image/webp": "webp"
    };
    const ext = extensionByType[file.type];
    const path = `${user.id}/${folder}/${Date.now()}.${ext}`;
    const { error } = await db.storage.from("provider-photos").upload(path, file, { upsert: true });
    if (error) throw error;
    const { data } = db.storage.from("provider-photos").getPublicUrl(path);
    return data?.publicUrl || null;
}

function initProviderPhotoPreview() {
    const input = document.getElementById("provPhotoInput");
    const preview = document.getElementById("provPhotoPreview");
    if (!input || !preview) return;
    input.addEventListener("click", () => {
        input.value = "";
    });
    input.onchange = () => {
        const file = input.files?.[0];
        if (!file) return;
        if (preview.dataset.objectUrl) {
            URL.revokeObjectURL(preview.dataset.objectUrl);
        }
        const objectUrl = URL.createObjectURL(file);
        preview.dataset.objectUrl = objectUrl;
        preview.src = objectUrl;
        preview.style.display = "block";
    };
}

function updateProviderProfileGuidance() {
    const box = document.getElementById("providerProfileGuidance");
    if (!box) return;
    const categorySelect = document.getElementById("provCategory");
    const category = categorySelect?.value === "Autre métier"
        ? document.getElementById("provCustomCategory")?.value.trim()
        : categorySelect?.value;
    const checks = [
        { label: "Nom professionnel", done: !!document.getElementById("provName")?.value.trim(), tip: "Indiquez le nom sous lequel vos clients vous connaissent." },
        { label: "Métier", done: !!category, tip: "Choisissez votre spécialité pour apparaître dans les bonnes recherches." },
        { label: "Ville", done: !!document.getElementById("provCity")?.value.trim(), tip: "Précisez votre ville pour être trouvé localement." },
        { label: "Quartier", done: !!document.getElementById("provDistrict")?.value.trim(), tip: "Ajoutez votre quartier pour faciliter la mise en relation." },
        { label: "Description", done: !!document.getElementById("provDescription")?.value.trim(), tip: "Présentez votre expérience et les travaux que vous réalisez." },
        { label: "Photo de profil", done: !!document.getElementById("provPhotoInput")?.files?.length || !!document.getElementById("provPhotoPreview")?.getAttribute("src"), tip: "Une photo aide les clients à reconnaître votre profil." },
        { label: "Tarif indicatif", done: !!document.getElementById("provPrice")?.value.trim(), tip: "Ajoutez un prix de départ ou une estimation." }
    ];
    const completed = checks.filter(item => item.done).length;
    const percent = Math.round(completed / checks.length * 100);
    box.innerHTML = `
        <div class="profile-guidance-top">
            <div><strong>Votre profil est prêt à être découvert</strong><span>${completed}/${checks.length} éléments renseignés</span></div>
            <strong class="profile-guidance-percent">${percent}%</strong>
        </div>
        <div class="profile-guidance-track" role="progressbar" aria-label="Complétion du profil" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${percent}"><span style="width:${percent}%"></span></div>
        <p class="profile-guidance-hint">${completed === checks.length ? "Excellent ! Votre profil contient toutes les informations essentielles." : "Complétez les éléments ci-dessous pour rendre votre profil plus utile aux clients."}</p>
        <ul class="profile-guidance-list">
            ${checks.map(item => `<li class="${item.done ? "is-done" : ""}"><i data-lucide="${item.done ? "check-circle-2" : "circle"}"></i><span><strong>${item.label}</strong><small>${item.done ? "Renseigné" : item.tip}</small></span></li>`).join("")}
        </ul>`;
    if (window.lucide) lucide.createIcons();
}

function bindProviderGuidanceInputs() {
    const ids = ["provName", "provCategory", "provCustomCategory", "provCity", "provDistrict", "provDescription", "provPrice", "provPhotoInput"];
    ids.forEach(id => {
        const input = document.getElementById(id);
        if (!input || input.dataset.guidanceBound === "true") return;
        input.addEventListener("input", updateProviderProfileGuidance);
        input.addEventListener("change", updateProviderProfileGuidance);
        input.dataset.guidanceBound = "true";
    });
}

function toggleCustomCategory() {
    const select = document.getElementById("provCategory");
    const box = document.getElementById("customCategoryBox");
    if (!select || !box) return;
    box.style.display = select.value === "Autre métier" ? "block" : "none";
}

function updateProviderLocationStatus(message) {
    const status = document.getElementById("providerLocationStatus");
    if (status) status.textContent = message;
}

function requestProviderProfileLocation() {
    if (!navigator.geolocation) {
        updateProviderLocationStatus("La géolocalisation n'est pas disponible. Vous pouvez continuer sans position.");
        return;
    }
    updateProviderLocationStatus("Recherche de votre position…");
    navigator.geolocation.getCurrentPosition(position => {
        providerProfileCoordinates = {
            latitude: position.coords.latitude,
            longitude: position.coords.longitude
        };
        providerProfileLocationChanged = true;
        updateProviderLocationStatus("Position détectée. Appuyez sur « Enregistrer mon profil » pour l'ajouter à votre fiche.");
    }, error => {
        const message = error.code === 1
            ? "Autorisation refusée. Vous pouvez continuer sans enregistrer votre position."
            : "Position indisponible. Vérifiez les réglages de localisation ou réessayez.";
        updateProviderLocationStatus(message);
    }, { enableHighAccuracy: false, timeout: 12000, maximumAge: 120000 });
}

function clearProviderProfileLocation() {
    providerProfileCoordinates = null;
    providerProfileLocationChanged = true;
    updateProviderLocationStatus("La position sera retirée de votre fiche après l'enregistrement.");
}

async function openEditProvider() {
    if (!user) {
        toast("Connectez-vous");
        showPage("login");
        return;
    }

    const select = document.getElementById("provCategory");
    if (select) {
        select.innerHTML = `<option value="">Choisir un métier</option>` +
            CATEGORIES.map(c => `<option value="${escapeHTML(c.name)}">${escapeHTML(c.name)}</option>`).join("");
    }

    const { data: existing, error: existingError } = await db.rpc("get_my_provider_private");
    if (existingError) return toast("Impossible de charger votre profil prestataire.");

    document.getElementById("provName").value = existing?.name || user.name || "";
    const isCustom = existing && !STANDARD_CATEGORIES.some(c => c.name === existing.category);
    document.getElementById("provCategory").value = isCustom ? "Autre métier" : (existing?.category || "");
    document.getElementById("provCustomCategory").value = isCustom ? existing.category : "";
    document.getElementById("provCity").value = existing?.city || user.city || "";
    document.getElementById("provDistrict").value = existing?.district || "";
    providerProfileCoordinates = existing?.latitude != null && existing?.longitude != null
        ? { latitude: Number(existing.latitude), longitude: Number(existing.longitude) }
        : null;
    providerProfileLocationChanged = false;
    updateProviderLocationStatus(providerProfileCoordinates
        ? "Une position est déjà enregistrée pour votre fiche."
        : "Aucune position enregistrée. Cette étape est facultative.");
    document.getElementById("provDescription").value = existing?.description || "";
    document.getElementById("provAvailable").checked = existing?.available !== false;
    document.getElementById("provPrice").value = existing?.price ?? "";
    document.getElementById("provPriceUnit").value = existing?.price_unit || "forfait";
    renderAvailabilitySchedule(existing?.availability_json || null);

    const preview = document.getElementById("provPhotoPreview");
    if (preview) {
        const safePhotoUrl = safeHttpUrl(existing?.photo_url);
        if (safePhotoUrl) {
            preview.src = safePhotoUrl;
            preview.style.display = "block";
        } else {
            preview.removeAttribute("src");
            preview.style.display = "none";
        }
    }

    toggleCustomCategory();
    initProviderPhotoPreview();
    bindProviderGuidanceInputs();
    updateProviderProfileGuidance();
    editingProviderId = existing?.id || null;

    if (editingProviderId) {
        loadServicesManager(editingProviderId);
        loadGalleryManager(editingProviderId);
    } else {
        const sb = document.getElementById("servicesManagerBox");
        const gb = document.getElementById("galleryManagerBox");
        if (sb) sb.innerHTML = "";
        if (gb) gb.innerHTML = "";
    }

    showPage("editProvider");
}

async function saveProviderProfile() {
    if (!user) return toast("Connectez-vous");

    const name = document.getElementById("provName").value.trim();
    let category = document.getElementById("provCategory").value;
    const customCategory = document.getElementById("provCustomCategory").value.trim();
    const city = document.getElementById("provCity").value.trim();
    const district = document.getElementById("provDistrict").value.trim();
    const description = document.getElementById("provDescription").value.trim();
    const available = document.getElementById("provAvailable").checked;
    const priceRaw = document.getElementById("provPrice")?.value.trim() || "";
    const priceUnit = document.getElementById("provPriceUnit")?.value || "forfait";
    const photoInput = document.getElementById("provPhotoInput");

    if (!name || !category || !city) return toast("Champs obligatoires manquants");
    if (name.length > 100 || city.length > 100 || district.length > 100) return toast("Nom, ville ou quartier trop long.");
    if (description.length > 3000) return toast("La description ne doit pas dépasser 3 000 caractères.");
    if (category === "Autre métier") {
        if (!customCategory) return toast("Précisez votre métier");
        if (customCategory.length > 80) return toast("Le nom du métier est trop long.");
        category = customCategory;
    }
    if (priceRaw && (!Number.isFinite(Number(priceRaw)) || Number(priceRaw) < 0)) {
        return toast("Saisissez un tarif valide ou laissez le champ vide.");
    }
    if (!["forfait", "heure", "jour", "prestation", "devis"].includes(priceUnit)) {
        return toast("Unité de tarif invalide.");
    }

    let photoUrl = null;
    const file = photoInput?.files?.[0];
    if (file) {
        try {
            toast("Upload photo...");
            photoUrl = await uploadProviderFile(file, "profile");
        } catch (e) {
            console.error(e);
            return toast(e?.message || "Erreur lors de l'envoi de la photo.");
        }
    }

    const { data: existing, error: existingError } = await db.rpc("get_my_provider_private");
    if (existingError) {
        console.error(existingError);
        return toast("Impossible de vérifier votre profil. Réessayez.");
    }

    let error;
    let savedId = existing?.id || null;

    if (existing) {
        const { error: updateError } = await db.rpc("update_provider_profile", {
            target_provider_id: existing.id,
            new_name: name,
            new_category: category,
            new_city: city,
            new_district: district || null,
            new_description: description || null,
            new_available: available,
            new_price: priceRaw ? Number(priceRaw) : null,
            new_price_unit: priceUnit,
            new_photo_url: photoUrl || existing?.photo_url || null
        });
        error = updateError;
    } else {
        const { data: createdId, error: createError } = await db.rpc("create_provider_profile", {
            new_name: name,
            new_category: category,
            new_city: city,
            new_district: district || null,
            new_description: description || null,
            new_available: available,
            new_price: priceRaw ? Number(priceRaw) : null,
            new_price_unit: priceUnit,
            new_photo_url: photoUrl || null
        });
        error = createError;
        savedId = createdId || null;

        if (!error) {
            user.role = "provider";
        }
    }

    let locationSaveFailed = false;

    if (error) {
        if (photoUrl) {
            const uploadedPath = getProviderPhotoStoragePath(photoUrl);
            if (uploadedPath) {
                const cleanup = await db.storage.from("provider-photos").remove([uploadedPath]);
                if (cleanup.error) console.warn("Nettoyage de la nouvelle photo impossible", cleanup.error);
            }
        }
        console.error("Enregistrement du profil prestataire impossible :", error);
        return toast("Impossible d’enregistrer votre profil. Vérifiez les informations et réessayez.");
    }

    if (providerProfileLocationChanged && savedId) {
        const { error: locationError } = await db.rpc("set_my_provider_location", {
            new_latitude: providerProfileCoordinates?.latitude ?? null,
            new_longitude: providerProfileCoordinates?.longitude ?? null
        });
        if (locationError) {
            console.error("Enregistrement de la position impossible :", locationError);
            locationSaveFailed = true;
        } else {
            providerProfileLocationChanged = false;
        }
    }

    if (photoUrl && existing?.photo_url && existing.photo_url !== photoUrl) {
        const previousPath = getProviderPhotoStoragePath(existing.photo_url);
        if (previousPath) {
            const cleanup = await db.storage.from("provider-photos").remove([previousPath]);
            if (cleanup.error) console.warn("Ancienne photo non supprimée du stockage", cleanup.error);
        }
    }

    editingProviderId = savedId;
    toast(locationSaveFailed ? "Profil enregistré, mais la position est à réessayer." : "Profil enregistré !");
    if (savedId) {
        loadServicesManager(savedId);
        loadGalleryManager(savedId);
    }
    switchMode("provider");
    showPage("dashboard");
}


/* ========== DISPONIBILITÉS HEBDOMADAIRES ========== */
const FS_AVAILABILITY_DAYS = [
    ["monday", "Lundi"], ["tuesday", "Mardi"], ["wednesday", "Mercredi"],
    ["thursday", "Jeudi"], ["friday", "Vendredi"], ["saturday", "Samedi"], ["sunday", "Dimanche"]
];

function renderAvailabilitySchedule(schedule) {
    const box = document.getElementById("availabilityScheduleEditor");
    if (!box) return;
    const current = schedule && typeof schedule === "object" ? schedule : {};
    box.innerHTML = FS_AVAILABILITY_DAYS.map(([key, label]) => {
        const day = current[key] || {};
        const start = /^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(day.start || "") ? day.start : "08:00";
        const end = /^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(day.end || "") ? day.end : "17:00";
        return `<div style="display:grid;grid-template-columns:minmax(72px,1fr) auto minmax(82px,1fr) minmax(82px,1fr);gap:6px;align-items:center;padding:8px 0;border-bottom:1px solid var(--line);">
            <label for="avail-${key}" style="margin:0;font-size:0.86rem;">${label}</label>
            <input id="avail-${key}" type="checkbox" aria-label="Activer ${label}" ${day.enabled === true ? "checked" : ""}>
            <input id="start-${key}" type="time" value="${start}" aria-label="Début ${label}" style="min-width:0;width:100%;">
            <input id="end-${key}" type="time" value="${end}" aria-label="Fin ${label}" style="min-width:0;width:100%;">
        </div>`;
    }).join("");
}

async function saveAvailabilitySchedule() {
    if (!user || !editingProviderId) return toast("Enregistrez d'abord votre profil prestataire.");
    const schedule = {};
    for (const [key, label] of FS_AVAILABILITY_DAYS) {
        const enabled = document.getElementById(`avail-${key}`)?.checked === true;
        const start = document.getElementById(`start-${key}`)?.value || "";
        const end = document.getElementById(`end-${key}`)?.value || "";
        if (enabled && (!start || !end || start >= end)) return toast(`Vérifiez les horaires du ${label.toLowerCase()}.`);
        schedule[key] = { enabled, start, end };
    }
    const { error } = await db.rpc("update_provider_availability_schedule", {
        target_provider_id: editingProviderId,
        new_schedule: schedule
    });
    if (error) {
        console.error("Enregistrement des disponibilités impossible", error);
        return toast("Impossible d'enregistrer les disponibilités. Réessayez.");
    }
    toast("Disponibilités hebdomadaires enregistrées.");
}

function renderPublicAvailability(schedule) {
    if (!schedule || typeof schedule !== "object") return "";
    const rows = FS_AVAILABILITY_DAYS.filter(([key]) => schedule[key]?.enabled === true).map(([key, label]) => {
        const day = schedule[key];
        const valid = /^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(day.start || "") && /^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(day.end || "") && day.start < day.end;
        return valid ? `<p style="font-size:0.88rem;padding:3px 0;">${label} : ${escapeHTML(day.start)} – ${escapeHTML(day.end)}</p>` : "";
    }).filter(Boolean);
    return rows.length ? `<div class="card"><h3 style="margin-bottom:6px;">Horaires habituels</h3>${rows.join("")}</div>` : "";
}

/* ========== GALLERY / SERVICES ========== */

async function loadGalleryManager(providerId) {
    const box = document.getElementById("galleryManagerBox");
    if (!box || !providerId) {
        if (box) box.innerHTML = "";
        return;
    }
    const { data, error } = await db.from("gallery").select("*").eq("provider_id", providerId).order("created_at", { ascending: false });
    if (error) {
        box.innerHTML = `<div class="card"><p class="muted">Erreur galerie</p></div>`;
        return;
    }
    const photos = (data || []).map((g, index) => `
        <article class="gallery-manage-item">
            <a href="${safeHttpUrl(g.photo_url)}" target="_blank" rel="noopener noreferrer" aria-label="Agrandir la photo ${index + 1}">
                <img src="${safeHttpUrl(g.photo_url)}" alt="Réalisation ${index + 1}" loading="lazy" decoding="async">
                <span class="gallery-manage-zoom"><i data-lucide="maximize-2"></i></span>
            </a>
            <button type="button" class="gallery-delete-btn" onclick="deleteGalleryPhoto('${g.id}')" aria-label="Supprimer la photo ${index + 1}" title="Supprimer cette photo"><i data-lucide="trash-2"></i></button>
        </article>`).join("");

    box.innerHTML = `
        <div class="card gallery-manager-card">
            <div class="gallery-manager-heading">
                <div><h3>Mes réalisations</h3><p>Montrez vos travaux pour donner confiance aux futurs clients.</p></div>
                <span class="gallery-count">${(data || []).length} photo${(data || []).length > 1 ? "s" : ""}</span>
            </div>
            <div class="gallery-manager-grid">
                ${photos || `<div class="gallery-manager-empty"><i data-lucide="camera"></i><span>Votre galerie est encore vide.</span><small>Ajoutez une photo d'un travail dont vous êtes fier.</small></div>`}
            </div>
            <label class="gallery-upload-label" for="galleryInput"><i data-lucide="image-plus"></i> Choisir une photo</label>
            <input id="galleryInput" class="gallery-file-input" type="file" accept="image/*" capture="environment" aria-describedby="galleryUploadHint" onclick="this.value='';">
            <small id="galleryUploadHint" class="gallery-upload-hint">Prenez une photo avec votre caméra ou choisissez-en une sur votre téléphone.</small>
            <button type="button" class="btn-primary full gallery-upload-button" onclick="addGalleryPhoto()">Ajouter à ma galerie</button>
        </div>`; 
    if (window.lucide) lucide.createIcons();
}

function getProviderPhotoStoragePath(publicUrl) {
    try {
        const url = new URL(String(publicUrl || ""));
        if (url.origin !== SUPABASE_URL) return null;
        const prefix = "/storage/v1/object/public/provider-photos/";
        if (!url.pathname.startsWith(prefix)) return null;
        const path = url.pathname.slice(prefix.length).split("/").map(segment => decodeURIComponent(segment)).join("/");
        if (!path || path.startsWith("/") || path.split("/")[0] !== user?.id) return null;
        return path;
    } catch {
        return null;
    }
}

async function addGalleryPhoto() {
    if (!editingProviderId) return toast("Enregistrez d'abord le profil");
    const file = document.getElementById("galleryInput")?.files?.[0];
    if (!file) return toast("Choisissez une photo");
    let uploadedUrl = null;
    try {
        toast("Upload...");
        uploadedUrl = await uploadProviderFile(file, "gallery");
        if (!uploadedUrl) return toast("Erreur upload");
        const { error } = await db.rpc("add_gallery_photo", { new_provider_id: editingProviderId, new_photo_url: uploadedUrl, new_caption: null });
        if (error) {
            const path = getProviderPhotoStoragePath(uploadedUrl);
            if (path) {
                const cleanup = await db.storage.from("provider-photos").remove([path]);
                if (cleanup.error) console.warn("Nettoyage du fichier galerie impossible", cleanup.error);
            }
            console.error("Enregistrement galerie impossible", error);
            return toast("Impossible d’enregistrer la photo. Réessayez.");
        }
        toast("Photo ajoutée");
        await loadGalleryManager(editingProviderId);
    } catch (e) {
        console.error("Ajout galerie impossible", e);
        if (uploadedUrl) {
            const path = getProviderPhotoStoragePath(uploadedUrl);
            if (path) {
                const cleanup = await db.storage.from("provider-photos").remove([path]);
                if (cleanup.error) console.warn("Nettoyage du fichier galerie impossible", cleanup.error);
            }
        }
        toast("Erreur lors de l’ajout de la photo.");
    }
}

async function deleteGalleryPhoto(galleryId) {
    if (!confirm("Supprimer cette photo ?")) return;
    const { data: photo, error: readError } = await db.from("gallery")
        .select("photo_url").eq("id", galleryId).maybeSingle();
    if (readError) {
        console.error("Lecture de la photo galerie impossible", readError);
        return toast("Impossible de vérifier cette photo. Réessayez.");
    }
    const { error } = await db.rpc("delete_gallery_photo", { target_gallery_id: galleryId });
    if (error) {
        console.error("Suppression galerie impossible", error);
        return toast("Impossible de supprimer cette photo. Réessayez.");
    }
    const path = getProviderPhotoStoragePath(photo?.photo_url);
    if (path) {
        const cleanup = await db.storage.from("provider-photos").remove([path]);
        if (cleanup.error) console.warn("Photo retirée de la galerie, mais fichier non nettoyé", cleanup.error);
    }
    toast("Photo supprimée.");
    await loadGalleryManager(editingProviderId);
}

async function loadServicesManager(providerId) {
    const box = document.getElementById("servicesManagerBox");
    if (!box || !providerId) {
        if (box) box.innerHTML = "";
        editingServiceId = null;
        return;
    }
    const { data, error } = await db.from("services").select("*").eq("provider_id", providerId).order("created_at");
    if (error) {
        console.error("Chargement des services impossible", error);
        box.innerHTML = '<div class="card"><p class="muted">Impossible de charger vos services. Réessayez.</p></div>';
        return;
    }
    const list = (data || []).map(s => `
        <article class="provider-service-manage-card">
            <div class="provider-service-manage-copy">
                <strong>${escapeHTML(s.name)}</strong>
                <span>${Number(s.price).toLocaleString("fr-FR")} FCFA <small>/ ${escapeHTML(s.unit || "forfait")}</small></span>
                ${s.description ? `<p>${escapeHTML(s.description)}</p>` : ""}
            </div>
            <div class="provider-service-manage-actions">
                <button type="button" class="btn-secondary" onclick="editService('${s.id}')">Modifier</button>
                <button type="button" class="btn-secondary" onclick="deleteService('${s.id}')">Supprimer</button>
            </div>
        </article>`).join("");

    box.innerHTML = `
        <div class="card">
            <h3 style="margin-bottom:8px;">Mes services</h3>
            ${list || `<p class="muted">Aucun service ajouté pour le moment.</p>`}
            <div style="border-top:1px solid var(--line);margin-top:12px;padding-top:12px;">
                <h4 id="svcFormTitle" style="margin-bottom:8px;">Ajouter un service</h4>
                <label for="svcName">Nom du service</label>
                <input id="svcName" type="text" maxlength="100" placeholder="Ex. : Installation">
                <label for="svcPrice">Prix (FCFA)</label>
                <input id="svcPrice" type="number" min="1" step="1" inputmode="numeric" placeholder="5000">
                <label for="svcUnit">Unité</label>
                <select id="svcUnit">
                    <option value="forfait">Forfait</option>
                    <option value="heure">Heure</option>
                    <option value="jour">Jour</option>
                    <option value="prestation">Prestation</option>
                </select>
                <label for="svcDescription">Description (facultatif)</label>
                <textarea id="svcDescription" rows="2" maxlength="500" placeholder="Précisez ce qui est inclus dans ce service..."></textarea>
                <button id="svcSaveBtn" class="btn-secondary full" style="margin-top:10px;" onclick="addService()">Ajouter le service</button>
                <button id="svcCancelBtn" class="btn-secondary full" style="margin-top:6px;display:none;" onclick="cancelServiceEdit()">Annuler la modification</button>
            </div>
        </div>`;
}

async function editService(id) {
    if (!editingProviderId) return toast("Profil prestataire introuvable.");
    const { data, error } = await db.from("services")
        .select("id,provider_id,name,price,unit,description")
        .eq("id", id)
        .eq("provider_id", editingProviderId)
        .maybeSingle();
    if (error || !data) {
        console.error("Chargement du service à modifier impossible", error);
        return toast("Ce service est introuvable ou inaccessible.");
    }
    editingServiceId = data.id;
    document.getElementById("svcName").value = data.name || "";
    document.getElementById("svcPrice").value = data.price ?? "";
    document.getElementById("svcUnit").value = data.unit || "forfait";
    document.getElementById("svcDescription").value = data.description || "";
    document.getElementById("svcFormTitle").textContent = "Modifier le service";
    document.getElementById("svcSaveBtn").textContent = "Enregistrer les modifications";
    document.getElementById("svcCancelBtn").style.display = "block";
    document.getElementById("svcName").focus();
}

function cancelServiceEdit() {
    editingServiceId = null;
    const name = document.getElementById("svcName");
    const price = document.getElementById("svcPrice");
    const unit = document.getElementById("svcUnit");
    const description = document.getElementById("svcDescription");
    if (name) name.value = "";
    if (price) price.value = "";
    if (unit) unit.value = "forfait";
    if (description) description.value = "";
    const title = document.getElementById("svcFormTitle");
    const save = document.getElementById("svcSaveBtn");
    const cancel = document.getElementById("svcCancelBtn");
    if (title) title.textContent = "Ajouter un service";
    if (save) save.textContent = "Ajouter le service";
    if (cancel) cancel.style.display = "none";
}

async function addService() {
    if (!editingProviderId) return toast("Enregistrez d'abord le profil");
    const name = document.getElementById("svcName")?.value.trim();
    const price = Number(document.getElementById("svcPrice")?.value);
    const unit = document.getElementById("svcUnit")?.value || "forfait";
    const description = document.getElementById("svcDescription")?.value.trim() || null;
    if (!name || name.length < 2 || name.length > 100) return toast("Le nom du service doit contenir entre 2 et 100 caractères.");
    if (!Number.isSafeInteger(price) || price <= 0) return toast("Le prix doit être un nombre entier positif en FCFA.");
    if (!["forfait", "heure", "jour", "prestation"].includes(unit)) return toast("Unité de service invalide.");
    if (description && description.length > 500) return toast("La description ne peut pas dépasser 500 caractères.");

    let result;
    if (editingServiceId) {
        result = await db.rpc("update_provider_service", {
            target_service_id: editingServiceId,
            new_name: name,
            new_price: price,
            new_unit: unit,
            new_description: description
        });
    } else {
        result = await db.rpc("create_provider_service", {
            new_provider_id: editingProviderId,
            new_name: name,
            new_price: price,
            new_unit: unit,
            new_description: description
        });
    }
    if (result.error) {
        console.error("Enregistrement du service impossible", result.error);
        return toast("Impossible d’enregistrer ce service. Vérifiez les informations et réessayez.");
    }
    toast(editingServiceId ? "Service modifié." : "Service ajouté.");
    editingServiceId = null;
    await loadServicesManager(editingProviderId);
}

async function deleteService(id) {
    if (!confirm("Supprimer ce service ?")) return;
    const { error } = await db.rpc("delete_provider_service", {
        target_service_id: id
    });
    if (error) {
        console.error("Suppression du service impossible", error);
        return toast("Impossible de supprimer ce service. Réessayez.");
    }
    if (editingServiceId === id) editingServiceId = null;
    toast("Service supprimé.");
    await loadServicesManager(editingProviderId);
}

/* ========== DEMANDES ========== */

async function displayMyRequests() {
    const box = document.getElementById("myRequestsContent");
    if (!box) return;
    if (!user) {
        box.innerHTML = `<div class="empty-state"><p>Connectez-vous</p>
            <button class="btn-primary" style="margin-top:12px;" onclick="showPage('login')">Se connecter</button></div>`;
        return;
    }
    box.innerHTML = `<div class="empty-state"><p>Chargement...</p></div>`;
    const { data, error } = await db.from("requests").select("*").eq("client_id", user.id).order("created_at", { ascending: false });
    if (error) {
        console.error("Chargement des demandes client impossible :", error);
        box.innerHTML = `<div class="empty-state"><p>Impossible de charger vos demandes. Vérifiez votre connexion puis réessayez.</p></div>`;
        return;
    }
    myRequestsCache = {};
    (data || []).forEach(r => { myRequestsCache[r.id] = r; });
    if (!data?.length) {
        box.innerHTML = `<div class="empty-state"><i data-lucide="clipboard-list"></i><p>Aucune demande</p></div>`;
        if (window.lucide) lucide.createIcons();
        return;
    }

    const completedIds = data.filter(r => r.status === "terminée").map(r => r.id);
    let reviewedIds = new Set();
    let reviewLookupFailed = false;
    if (completedIds.length) {
        const { data: reviews, error: reviewError } = await db.from("reviews")
            .select("request_id").in("request_id", completedIds);
        if (reviewError) {
            console.error("Vérification des avis impossible :", reviewError);
            reviewLookupFailed = true;
        } else {
            reviewedIds = new Set((reviews || []).map(review => review.request_id));
        }
    }

    box.innerHTML = data.map(r => {
        const date = r.created_at ? new Date(r.created_at).toLocaleString("fr-FR") : "";
        const reviewAction = r.status !== "terminée" ? "" :
            reviewedIds.has(r.id) ? `<p class="muted" style="margin-top:8px;">Avis déjà envoyé</p>` :
            reviewLookupFailed ? `<p class="muted" style="margin-top:8px;">Vérification de l'avis indisponible. Réessayez plus tard.</p>` :
            `<button class="btn-secondary full" style="margin-top:8px;" onclick="openLeaveReview('${r.id}')">Laisser un avis</button>`;
        return `
            <div class="card">
                <h3 style="margin-bottom:4px;">${escapeHTML(r.provider_name || "Prestataire")}</h3>
                <p class="muted">${escapeHTML(r.category || "")} · ${escapeHTML(r.status || "")}</p>
                <p class="muted" style="font-size:0.78rem;">${date}</p>
                <p style="margin-top:8px;">${escapeHTML(r.description || "")}</p>
                ${r.provider_id ? `<button class="btn-secondary full" style="margin-top:10px;"
                    onclick="startChatFromRequest('${r.id}','',decodeURIComponent('${encodeInlineArg(r.provider_name || "Prestataire")}'))">Message</button>` : ""}
                ${r.status === "envoyée" ? `<button class="btn-secondary full" style="margin-top:8px;" onclick="cancelClientRequest('${r.id}')">Annuler la demande</button>` : ""}
                ${reviewAction}
            </div>`;
    }).join("");
}

async function cancelClientRequest(requestId) {
    if (!user || !requestId) return;
    if (!confirm("Annuler cette demande en attente ? Cette action ne pourra pas être annulée.")) return;
    const { error } = await db.rpc("cancel_client_service_request", {
        target_request_id: requestId
    });
    if (error) {
        console.error("Annulation de demande impossible :", error);
        return toast("Impossible d'annuler cette demande. Elle a peut-être déjà été acceptée.");
    }
    toast("Demande annulée.");
    await displayMyRequests();
}

let receivedRequestsData = [];
let receivedRequestsFilter = "all";

async function displayReceivedRequests() {
    const box = document.getElementById("receivedRequestsContent");
    if (!box) return;
    if (!user) {
        box.innerHTML = `<div class="empty-state"><p>Connectez-vous</p>
            <button class="btn-primary" style="margin-top:12px;" onclick="showPage('login')">Se connecter</button></div>`;
        return;
    }
    box.innerHTML = `<div class="empty-state"><p>Chargement de vos demandes...</p></div>`;
    const { data: myProvider, error: providerError } = await db.rpc("get_my_provider_private");
    if (providerError) {
        console.error("Chargement du profil prestataire impossible :", providerError);
        box.innerHTML = `<div class="empty-state"><p>Impossible de charger votre profil prestataire.</p><button class="btn-secondary" onclick="displayReceivedRequests()">Réessayer</button></div>`;
        return;
    }
    if (!myProvider) {
        box.innerHTML = `<div class="card provider-requests-empty"><i data-lucide="briefcase-business"></i><h3>Votre profil prestataire est nécessaire</h3><p>Créez votre profil pour recevoir et gérer les demandes des clients.</p><button class="btn-primary full" onclick="openEditProvider()">Créer mon profil</button></div>`;
        if (window.lucide) lucide.createIcons();
        return;
    }
    // Les SOS non attribués restent dans leur circuit de modération dédié.
    const { data, error } = await db.from("requests")
        .select("id,provider_id,client_id,client_name,client_phone,category,status,description,location,date_wanted,created_at,is_sos")
        .eq("provider_id", myProvider.id)
        .order("created_at", { ascending: false });
    if (error) {
        console.error("Chargement des demandes reçues impossible :", error);
        box.innerHTML = `<div class="empty-state"><p>Impossible de charger les demandes. Vérifiez votre connexion puis réessayez.</p><button class="btn-secondary" onclick="displayReceivedRequests()">Réessayer</button></div>`;
        return;
    }
    receivedRequestsData = data || [];
    receivedRequestsFilter = "all";
    renderReceivedRequestsView();
}

function filterReceivedRequests() {
    renderReceivedRequestsView();
}

function setReceivedRequestsFilter(filter) {
    receivedRequestsFilter = ["all", "envoyée", "acceptée", "terminée"].includes(filter) ? filter : "all";
    renderReceivedRequestsView();
}

function renderReceivedRequestsView() {
    const box = document.getElementById("receivedRequestsContent");
    if (!box) return;
    const counts = {
        all: receivedRequestsData.length,
        "envoyée": receivedRequestsData.filter(r => r.status === "envoyée").length,
        "acceptée": receivedRequestsData.filter(r => r.status === "acceptée").length,
        "terminée": receivedRequestsData.filter(r => r.status === "terminée").length
    };
    const query = (document.getElementById("receivedRequestSearch")?.value || "").trim().toLocaleLowerCase("fr");
    const filtered = receivedRequestsData.filter(r => {
        const matchesStatus = receivedRequestsFilter === "all" || r.status === receivedRequestsFilter;
        const haystack = [r.client_name, r.category, r.description, r.location, r.client_phone].join(" ").toLocaleLowerCase("fr");
        return matchesStatus && (!query || haystack.includes(query));
    });
    const tabs = [
        ["all", "Toutes", counts.all],
        ["envoyée", "En attente", counts["envoyée"]],
        ["acceptée", "Acceptées", counts["acceptée"]],
        ["terminée", "Terminées", counts["terminée"]]
    ];
    box.innerHTML = `
        <section class="provider-requests-summary">
            <div><span>DEMANDES REÇUES</span><strong>${counts.all}</strong><small>Au total</small></div>
            <div><span>À TRAITER</span><strong>${counts["envoyée"]}</strong><small>En attente de réponse</small></div>
            <div><span>EN COURS</span><strong>${counts["acceptée"]}</strong><small>Prestations acceptées</small></div>
        </section>
        <div class="provider-requests-tools">
            <label class="provider-requests-search"><i data-lucide="search"></i><input id="receivedRequestSearch" type="search" placeholder="Rechercher un client, métier, lieu..." value="${escapeHTML(query)}" oninput="filterReceivedRequests()"></label>
            <div class="provider-request-filters" role="group" aria-label="Filtrer les demandes">
                ${tabs.map(([key,label,count]) => `<button type="button" class="${receivedRequestsFilter === key ? "active" : ""}" aria-pressed="${receivedRequestsFilter === key}" onclick="setReceivedRequestsFilter('${key}')">${label}<span>${count}</span></button>`).join("")}
            </div>
        </div>
        <div class="provider-requests-results-label">${filtered.length} demande(s) affichée(s)</div>
        <div class="provider-requests-list">${filtered.length ? filtered.map(renderReceivedRequestCard).join("") : `<div class="provider-requests-no-results"><i data-lucide="inbox"></i><strong>Aucune demande correspondante</strong><p>Essayez un autre filtre ou une autre recherche.</p><button type="button" onclick="document.getElementById('receivedRequestSearch').value='';setReceivedRequestsFilter('all')">Réinitialiser les filtres</button></div>`}</div>
    `;
    if (window.lucide) lucide.createIcons();
}

function renderReceivedRequestCard(r) {
    const date = r.created_at ? new Date(r.created_at).toLocaleString("fr-FR", { dateStyle: "medium", timeStyle: "short" }) : "";
    const statusLabels = { "envoyée": "En attente", "acceptée": "Acceptée", "terminée": "Terminée", "annulée": "Annulée", "refusée": "Refusée" };
    const statusClass = r.status === "envoyée" ? "pending" : r.status === "acceptée" ? "accepted" : r.status === "terminée" ? "completed" : "other";
    const phones = getBurkinaPhoneNumbers(r.client_phone);
    const firstPhone = phones[0] || "";
    const phoneLinks = firstPhone ? `<div class="provider-request-contact"><a href="tel:+${firstPhone}"><i data-lucide="phone"></i> Appeler</a><a href="https://wa.me/${firstPhone}" target="_blank" rel="noopener noreferrer"><i data-lucide="message-circle"></i> WhatsApp</a></div>` : "";
    return `
        <article class="card provider-request-card">
            <div class="provider-request-card-top">
                <div class="provider-request-client-icon"><i data-lucide="user-round"></i></div>
                <div class="provider-request-client"><strong>${escapeHTML(r.client_name || "Client")}</strong><span>${escapeHTML(r.category || "Demande de service")}</span></div>
                <span class="provider-request-state ${statusClass}">${escapeHTML(statusLabels[r.status] || r.status || "Inconnu")}</span>
            </div>
            <div class="provider-request-meta"><span><i data-lucide="calendar"></i>${escapeHTML(date)}</span>${r.location ? `<span><i data-lucide="map-pin"></i>${escapeHTML(r.location)}</span>` : ""}${r.date_wanted ? `<span><i data-lucide="clock"></i>Souhaitée : ${escapeHTML(r.date_wanted)}</span>` : ""}</div>
            <p class="provider-request-description">${escapeHTML(r.description || "Aucune description fournie.")}</p>
            ${r.client_phone ? `<p class="provider-request-phone"><i data-lucide="phone"></i>${escapeHTML(r.client_phone)}</p>` : ""}
            ${phoneLinks}
            <div class="provider-request-actions">
                ${r.client_id ? `<button type="button" class="btn-secondary" onclick="startChatFromRequest('${r.id}','${r.client_id}',decodeURIComponent('${encodeInlineArg(r.client_name || "Client")}'))"><i data-lucide="message-square"></i> Écrire au client</button>` : ""}
                ${r.status === "envoyée" ? `<button type="button" class="btn-primary" onclick="acceptRequest('${r.id}')"><i data-lucide="check"></i> Accepter la demande</button>` : ""}
                ${r.status === "acceptée" ? `<button type="button" class="btn-primary" onclick="markRequestCompleted('${r.id}')"><i data-lucide="check-check"></i> Marquer terminée</button>` : ""}
            </div>
        </article>`;
}

async function acceptRequest(requestId) {
    const { error } = await db.rpc("accept_service_request", {
        target_request_id: requestId
    });
    if (error) { console.error("Request acceptance failed:", error); return toast("Impossible d’accepter cette demande. Actualisez la page et réessayez."); }
    toast("Demande acceptée");
    displayReceivedRequests();
}

async function markRequestCompleted(requestId) {
    if (!confirm("Confirmer que le service est terminé ?")) return;
    const { error } = await db.rpc("complete_service_request", {
        target_request_id: requestId
    });
    if (error) { console.error("Request completion failed:", error); return toast("Impossible de terminer cette demande. Actualisez la page et réessayez."); }
    toast("Marquée terminée");
    displayReceivedRequests();
}

/* ========== AVIS ========== */

async function openLeaveReview(requestId) {
    if (!user) return showPage("login");
    reviewTargetRequestId = requestId;
    reviewSelectedRating = 0;
    const req = myRequestsCache[requestId];
    const info = document.getElementById("reviewProviderInfo");
    if (info) info.textContent = req ? `Avis pour ${req.provider_name || "le prestataire"}` : "Votre avis";
    const starsBox = document.getElementById("reviewStars");
    if (starsBox) {
        starsBox.innerHTML = [1, 2, 3, 4, 5].map(n => `
            <button type="button" class="star-btn" data-star="${n}" onclick="selectReviewRating(${n})"
                style="background:none;border:none;font-size:1.7rem;cursor:pointer;color:#D1D5DB;">★</button>`).join("");
    }
    const c = document.getElementById("reviewComment");
    if (c) c.value = "";
    showPage("leaveReview");
}

function selectReviewRating(n) {
    reviewSelectedRating = n;
    document.querySelectorAll("#reviewStars .star-btn").forEach(btn => {
        btn.style.color = Number(btn.dataset.star) <= n ? "#F59E0B" : "#D1D5DB";
    });
}

async function submitReview() {
    if (!user || !reviewTargetRequestId) return toast("Erreur");
    if (!reviewSelectedRating) return toast("Choisissez une note");
    let req = myRequestsCache[reviewTargetRequestId];
    if (!req) {
        const { data } = await db.from("requests").select("*").eq("id", reviewTargetRequestId).maybeSingle();
        req = data;
    }
    if (!req) return toast("Demande introuvable");
    const { data: existing, error: existingError } = await db.from("reviews").select("id").eq("request_id", reviewTargetRequestId).maybeSingle();
    if (existingError) {
        console.error(existingError);
        return toast("Impossible de vérifier si un avis existe déjà. Réessayez.");
    }
    if (existing) return toast("Avis déjà envoyé");
    const comment = document.getElementById("reviewComment")?.value.trim() || "";
    if (comment.length > 1000) return toast("Votre commentaire ne doit pas dépasser 1 000 caractères.");
    const { error } = await db.rpc("create_provider_review", {
        target_request_id: reviewTargetRequestId,
        new_rating: reviewSelectedRating,
        new_comment: comment || null
    });
    if (error) { console.error("Envoi avis impossible", error); return toast("Impossible d'envoyer votre avis. Vérifiez que la demande est terminée."); }
    toast("Merci pour votre avis !");
    reviewTargetRequestId = null;
    showPage("myRequests");
}

/* ========== SOS ========== */

function openSOS() {
    if (!user) {
        toast("Connectez-vous pour une urgence");
        showPage("login");
        return;
    }
    document.getElementById("sosCategory").value = "";
    document.getElementById("sosDescription").value = "";
    document.getElementById("sosLocation").value = "";
    showPage("sos");
}

async function sendSOS() {
    const category = document.getElementById("sosCategory")?.value || "";
    const description = document.getElementById("sosDescription")?.value.trim() || "";
    const location = document.getElementById("sosLocation")?.value.trim() || "";
    if (!category) return toast("Choisissez le type d'urgence");
    if (description.length < 5 || description.length > 1500) return toast("La description doit contenir entre 5 et 1 500 caractères.");
    if (location.length < 2 || location.length > 180) return toast("Le lieu doit contenir entre 2 et 180 caractères.");

    let query = db.from("providers").select("id,name").eq("available", true);
    if (category !== "Autre") query = query.eq("category", category);
    const { data: candidates, error: searchError } = await query.order("rating", { ascending: false, nullsFirst: false }).limit(1);
    if (searchError) {
        console.error("SOS provider search error", searchError);
        return toast("Impossible de rechercher un prestataire. Vérifiez votre connexion.");
    }
    const provider = candidates?.[0];
    if (!provider) return toast("Aucun prestataire disponible pour cette urgence. Réessayez plus tard.");

    const { error } = await db.rpc("create_sos_request", {
        target_provider_id: provider.id,
        new_category: category,
        new_description: description,
        new_location: location
    });
    if (error) {
        console.error(error);
        return toast("Erreur lors de l'envoi");
    }
    toast("Urgence envoyée !");
    showPage("myRequests");
}

/* ========== DASHBOARD ========== */

async function displayDashboard() {
    const box = document.getElementById("dashboardContent");
    if (!box) return;
    if (!user) {
        box.innerHTML = `<div class="card" style="text-align:center;">
            <p class="muted" style="margin-bottom:12px;">Connectez-vous</p>
            <button class="btn-primary full" onclick="showPage('login')">Se connecter</button></div>`;
        return;
    }

    box.innerHTML = `<div class="empty-state"><p>Chargement de votre espace...</p></div>`;
    const { data: p, error: providerError } = await db.rpc("get_my_provider_private");
    if (providerError) {
        console.error("Provider dashboard profile error", providerError);
        box.innerHTML = `<div class="empty-state"><p>Impossible de charger votre espace prestataire.</p><button class="btn-secondary" onclick="displayDashboard()">Réessayer</button></div>`;
        return;
    }
    if (!p) {
        box.innerHTML = `<div class="card provider-dashboard-empty">
            <div class="provider-dashboard-empty-icon"><i data-lucide="briefcase-business"></i></div>
            <h3>Bienvenue sur votre espace prestataire</h3>
            <p class="muted">Créez votre profil pour présenter vos services et recevoir des demandes de clients.</p>
            <button class="btn-primary full" onclick="openEditProvider()">Créer mon profil</button>
        </div>`;
        if (window.lucide) lucide.createIcons();
        return;
    }

    const now = Date.now();
    let status = p.subscription_status || "trial";
    if (status === "trial" && p.trial_ends_at && new Date(p.trial_ends_at).getTime() < now) status = "expired";
    if (status === "active" && p.subscription_renews_at && new Date(p.subscription_renews_at).getTime() < now) status = "expired";
    const trialEnd = p.trial_ends_at ? new Date(p.trial_ends_at).toLocaleDateString("fr-FR") : "—";
    let subLabel = "";
    let subClass = "neutral";
    if (status === "trial") {
        subLabel = `Essai gratuit jusqu'au ${trialEnd}`;
        subClass = "trial";
    } else if (status === "active") {
        subLabel = `Abonnement actif${p.subscription_plan ? " · " + p.subscription_plan : ""}`;
        subClass = "active";
    } else {
        subLabel = "Abonnement expiré";
        subClass = "expired";
    }

    const [pendingRes, acceptedRes, completedRes, recentRes, unreadCount] = await Promise.all([
        db.from("requests").select("id", { count: "exact", head: true }).eq("provider_id", p.id).eq("status", "envoyée"),
        db.from("requests").select("id", { count: "exact", head: true }).eq("provider_id", p.id).eq("status", "acceptée"),
        db.from("requests").select("id", { count: "exact", head: true }).eq("provider_id", p.id).eq("status", "terminée"),
        db.from("requests").select("id,client_name,category,description,status,created_at,location").eq("provider_id", p.id).order("created_at", { ascending: false }).limit(3),
        getUnreadMessagesCount()
    ]);
    const pendingCount = pendingRes.error ? null : (pendingRes.count ?? 0);
    const acceptedCount = acceptedRes.error ? null : (acceptedRes.count ?? 0);
    const completedCount = completedRes.error ? null : (completedRes.count ?? 0);
    const recentRequests = recentRes.error ? null : (recentRes.data || []);

    const profileChecks = [
        !!p.name, !!p.category, !!p.city, !!p.district,
        !!p.description, !!p.photo_url, p.price != null
    ];
    const profilePercent = Math.round(profileChecks.filter(Boolean).length / profileChecks.length * 100);
    const avatar = p.photo_url
        ? `<img src="${safeHttpUrl(p.photo_url)}" alt="Votre photo de profil">`
        : (window.FSArt ? window.FSArt.person(p.category, false) : escapeHTML((p.name || "?").charAt(0).toUpperCase()));
    const recentHtml = recentRequests === null
        ? `<p class="muted">Les dernières demandes ne sont pas disponibles pour le moment.</p>`
        : recentRequests.length
            ? recentRequests.map(r => {
                const date = r.created_at ? new Date(r.created_at).toLocaleDateString("fr-FR") : "";
                const desc = String(r.description || "").trim();
                const preview = desc.length > 86 ? desc.slice(0, 86) + "…" : desc;
                const stateClass = r.status === "envoyée" ? "pending" : r.status === "acceptée" ? "accepted" : r.status === "terminée" ? "completed" : "other";
                return `<article class="provider-recent-request">
                    <div class="provider-recent-request-top"><strong>${escapeHTML(r.client_name || "Client")}</strong><span class="provider-request-state ${stateClass}">${escapeHTML(r.status || "Statut inconnu")}</span></div>
                    <p>${escapeHTML(r.category || "Demande de service")}${r.location ? " · " + escapeHTML(r.location) : ""}</p>
                    ${preview ? `<p class="provider-recent-description">${escapeHTML(preview)}</p>` : ""}
                    <time>${date}</time>
                </article>`;
            }).join("")
            : `<div class="provider-dashboard-no-requests"><i data-lucide="inbox"></i><p>Aucune demande reçue pour le moment.</p></div>`;

    box.innerHTML = `
        <section class="provider-dashboard-welcome">
            <div class="provider-dashboard-welcome-top">
                <div class="provider-dashboard-avatar">${avatar}</div>
                <div class="provider-dashboard-identity">
                    <span class="provider-dashboard-eyebrow">ESPACE PRESTATAIRE</span>
                    <h2>Bonjour, ${escapeHTML((p.name || "Prestataire").split(/\s+/)[0])} !</h2>
                    <p>${escapeHTML(p.category || "Métier non renseigné")} · ${escapeHTML(p.city || "Ville non renseignée")}</p>
                </div>
                <span class="provider-dashboard-online ${p.available ? "online" : "offline"}">${p.available ? "En ligne" : "Hors ligne"}</span>
            </div>
            <div class="provider-dashboard-plan ${subClass}">
                <i data-lucide="badge-check"></i><span>${escapeHTML(subLabel)}</span>
                ${status === "trial" || status === "expired" ? `<button type="button" onclick="requestSubscription('mensuel')">Demander un abonnement</button>` : ""}
            </div>
        </section>

        <section class="provider-dashboard-stats">
            <div class="provider-dashboard-stat"><span class="provider-stat-icon gold"><i data-lucide="star"></i></span><strong>${p.rating != null ? Number(p.rating).toFixed(1) : "—"}</strong><small>Note moyenne</small></div>
            <div class="provider-dashboard-stat"><span class="provider-stat-icon green"><i data-lucide="check-check"></i></span><strong>${completedCount === null ? "—" : completedCount}</strong><small>Terminées</small></div>
            <div class="provider-dashboard-stat"><span class="provider-stat-icon orange"><i data-lucide="inbox"></i></span><strong>${pendingCount === null ? "—" : pendingCount}</strong><small>En attente</small></div>
            <div class="provider-dashboard-stat"><span class="provider-stat-icon blue"><i data-lucide="messages-square"></i></span><strong>${unreadCount === null ? "—" : unreadCount}</strong><small>Messages non lus</small></div>
        </section>

        <section class="card provider-profile-progress-card">
            <div class="provider-dashboard-section-heading"><div><h3>Complétion du profil</h3><p>Un profil complet inspire davantage confiance.</p></div><strong>${profilePercent}%</strong></div>
            <div class="provider-progress-track"><span style="width:${profilePercent}%"></span></div>
            <button class="provider-text-action" type="button" onclick="openEditProvider()">${profilePercent === 100 ? "Mettre à jour mon profil" : "Compléter mon profil"} <i data-lucide="arrow-right"></i></button>
        </section>

        <section class="provider-dashboard-quick-actions">
            <button type="button" onclick="openEditProvider()"><i data-lucide="user-round-pen"></i><span>Modifier mon profil</span></button>
            <button type="button" onclick="showPage('receivedRequests')"><i data-lucide="clipboard-list"></i><span>Mes demandes</span>${pendingCount > 0 ? `<b>${pendingCount > 9 ? "9+" : pendingCount}</b>` : ""}</button>
            <button type="button" onclick="showPage('messages')"><i data-lucide="message-circle"></i><span>Messages</span>${unreadCount > 0 ? `<b>${unreadCount > 9 ? "9+" : unreadCount}</b>` : ""}</button>
            <button type="button" onclick="openPublicProfile('${p.id}')"><i data-lucide="external-link"></i><span>Voir mon profil public</span></button>
        </section>

        <section class="card provider-recent-section">
            <div class="provider-dashboard-section-heading"><div><h3>Dernières demandes</h3><p>Suivez les nouvelles demandes de vos clients.</p></div><button type="button" onclick="showPage('receivedRequests')">Tout voir</button></div>
            <div class="provider-recent-list">${recentHtml}</div>
        </section>

        <section class="provider-dashboard-availability">
            <div><strong>Votre disponibilité</strong><p>${p.available ? "Les clients peuvent vous envoyer une demande." : "Votre profil est marqué comme indisponible."}</p></div>
            <button type="button" class="${p.available ? "available" : "unavailable"}" onclick="openEditProvider()">${p.available ? "Modifier" : "Me rendre disponible"}</button>
        </section>
    `;
    if (window.lucide) lucide.createIcons();
}

async function requestSubscription(plan) {
    if (!user) return toast("Connectez-vous");
    const { error } = await db.rpc("request_provider_subscription", {
        new_plan: plan || "mensuel"
    });
    if (error) return toast("Erreur : " + error.message);
    toast("Demande envoyée. L'admin vous contactera.");
    displayDashboard();
}

/* ========== MESSAGERIE ========== */

async function getUnreadMessagesCount() {
    if (!user) return 0;
    const { count, error } = await db.from("messages").select("id", { count: "exact", head: true })
        .eq("receiver_id", user.id).eq("read", false);
    if (error) {
        console.error("Unread message count unavailable", error);
        return null;
    }
    return count ?? 0;
}

async function updateMessageBadge(knownCount) {
    const count = Number.isInteger(knownCount) ? knownCount : await getUnreadMessagesCount();
    if (count === null) return;
    document.querySelectorAll('.nav-item[data-page="messages"]').forEach(btn => {
        let badge = btn.querySelector(".nav-badge");
        if (count > 0) {
            if (!badge) {
                badge = document.createElement("span");
                badge.className = "nav-badge";
                badge.setAttribute("aria-label", "Messages non lus");
                btn.appendChild(badge);
            }
            badge.textContent = count > 9 ? "9+" : String(count);
        } else if (badge) badge.remove();
    });
}

async function markConversationRead() {
    if (!user || !currentConversation) return;
    if (!currentConversation.requestId) return;
    const { error } = await db.rpc("mark_request_messages_read", {
        target_request_id: currentConversation.requestId
    });
    if (error) return console.error("Erreur marquage messages :", error);
    updateMessageBadge();
}

async function loadMessages() {
    const box = document.getElementById("messagesContent");
    if (!box) return;
    if (!user) {
        box.innerHTML = `<div class="empty-state"><p>Connectez-vous</p>
            <button class="btn-primary" style="margin-top:12px;" onclick="showPage('login')">Se connecter</button></div>`;
        return;
    }
    box.innerHTML = `<div class="empty-state"><p>Chargement des conversations...</p></div>`;
    const { data, error } = await db.from("messages").select("id,request_id,sender_id,receiver_id,body,read,created_at")
        .or(`sender_id.eq.${user.id},receiver_id.eq.${user.id}`)
        .not("request_id", "is", null)
        .order("created_at", { ascending: false }).limit(100);
    if (error) {
        console.error("Message list loading error", error);
        box.innerHTML = `<div class="empty-state"><p>Impossible de charger vos conversations. Vérifiez votre connexion puis réessayez.</p></div>`;
        return;
    }
    if (!data?.length) {
        messagesConversationData = [];
        box.innerHTML = `<div class="messages-empty"><div class="messages-empty-icon"><i data-lucide="messages-square"></i></div><h3>Vos conversations apparaîtront ici</h3><p>Échangez avec un client ou un prestataire après l'envoi d'une demande de service.</p></div>`;
        if (window.lucide) lucide.createIcons();
        return;
    }

    // Une conversation est identifiée par l'autre participant ET la demande.
    const map = new Map();
    for (const m of data) {
        const otherId = m.sender_id === user.id ? m.receiver_id : m.sender_id;
        const key = `${otherId}:${m.request_id}`;
        if (!map.has(key)) map.set(key, { otherId, requestId: m.request_id, last: m, unread: 0 });
        if (m.receiver_id === user.id && !m.read) map.get(key).unread++;
    }
    const conversations = [...map.values()];
    const nameEntries = await Promise.all(conversations.map(async ({ otherId, requestId }) => {
        const { data: participantName, error: nameError } = await db.rpc("get_request_other_participant_name", {
            target_request_id: requestId
        });
        if (nameError) {
            console.error("Conversation participant name loading error", nameError);
            return [otherId, "Utilisateur"];
        }
        return [otherId, participantName || "Utilisateur"];
    }));
    const nameById = Object.fromEntries(nameEntries);
    messagesConversationData = conversations.map(item => ({
        ...item,
        otherName: nameById[item.otherId] || "Utilisateur"
    }));
    renderMessagesList();
}

function filterMessagesList() {
    renderMessagesList();
}

function renderMessagesList() {
    const box = document.getElementById("messagesContent");
    if (!box) return;
    const searchInput = document.getElementById("messagesSearch");
    const hadFocus = searchInput && document.activeElement === searchInput;
    const caret = hadFocus ? searchInput.selectionStart : null;
    const search = (searchInput?.value || "").trim().toLocaleLowerCase("fr");
    const items = messagesConversationData.filter(item =>
        !search || [item.otherName, item.last.body, item.requestId].some(value =>
            String(value || "").toLocaleLowerCase("fr").includes(search))
    );
    const totalUnread = messagesConversationData.reduce((sum, item) => sum + item.unread, 0);
    const header = `<div class="messages-overview">
        <div><span class="messages-overview-label">Vos échanges</span><strong>${messagesConversationData.length} conversation${messagesConversationData.length > 1 ? "s" : ""}</strong></div>
        ${totalUnread ? `<span class="messages-unread-total">${totalUnread} non lu${totalUnread > 1 ? "s" : ""}</span>` : `<span class="messages-read-total"><i data-lucide="check-check"></i> Tout est à jour</span>`}
    </div>
    <label class="messages-search"><i data-lucide="search"></i><input id="messagesSearch" type="search" placeholder="Rechercher une conversation..." value="${escapeHTML(search)}" oninput="filterMessagesList()"></label>`;
    if (!items.length) {
        box.innerHTML = header + `<div class="messages-empty"><p>Aucune conversation ne correspond à votre recherche.</p></div>`;
    } else {
        box.innerHTML = header + `<div class="messages-list">` + items.map(item => {
            const last = item.last;
            const preview = String(last.body || "").length > 72 ? String(last.body).slice(0, 72) + "…" : last.body;
            const initials = String(item.otherName || "U").trim().split(/\\s+/).slice(0, 2).map(part => part[0] || "").join("").toUpperCase();
            const date = new Date(last.created_at).toLocaleDateString("fr-FR", { day: "2-digit", month: "short" });
            const prefix = last.sender_id === user.id ? "Vous : " : "";
            const encodedName = encodeInlineArg(item.otherName);
            return `<button type="button" class="message-thread" onclick="openConversation('${item.otherId}',decodeURIComponent('${encodedName}'),'${item.requestId}')">
                <span class="message-avatar">${escapeHTML(initials)}</span>
                <span class="message-thread-main">
                    <span class="message-thread-top"><strong>${escapeHTML(item.otherName)}</strong><time>${date}</time></span>
                    <span class="message-thread-context">Demande liée · #${escapeHTML(String(item.requestId).slice(0, 8))}</span>
                    <span class="message-thread-preview">${escapeHTML(prefix + (preview || ""))}</span>
                </span>
                ${item.unread ? `<span class="message-unread-count">${item.unread > 99 ? "99+" : item.unread}</span>` : `<i class="message-thread-arrow" data-lucide="chevron-right"></i>`}
            </button>`;
        }).join("") + `</div>`;
    }
    if (window.lucide) lucide.createIcons();
    if (hadFocus) {
        const nextInput = document.getElementById("messagesSearch");
        nextInput?.focus();
        if (caret !== null) nextInput?.setSelectionRange(caret, caret);
    }
}

async function openConversation(otherId, otherName, requestId) {
    if (!user) return showPage("login");
    if (!requestId) return toast("Cette conversation n'est pas liée à une demande.");

    // La base de données détermine elle-même l'autre participant.
    const { data: verifiedOtherId, error: participantError } = await db.rpc("get_request_other_participant", {
        target_request_id: requestId
    });
    if (participantError || !verifiedOtherId || (otherId && verifiedOtherId !== otherId)) {
        console.error("Conversation access verification failed", participantError);
        return toast("Conversation introuvable ou non autorisée.");
    }

    const conversation = { otherId: verifiedOtherId, otherName: otherName || "Conversation", requestId };
    currentConversation = conversation;
    const title = document.getElementById("conversationTitle");
    if (title) title.textContent = conversation.otherName;
    const context = document.getElementById("conversationContext");
    if (context) context.textContent = `Échange privé · Demande #${String(requestId).slice(0, 8)}`;
    const input = document.getElementById("messageInput");
    if (input) input.value = "";
    showPage("conversation");
    await refreshConversation();
    if (currentConversation === conversation) await markConversationRead();
}

async function refreshConversation() {
    const box = document.getElementById("conversationMessages");
    if (!box || !currentConversation || !user) return;
    const conversation = currentConversation;
    if (!conversation.requestId || !conversation.otherId) {
        box.innerHTML = `<div class="empty-state"><p>Conversation non liée à une demande.</p></div>`;
        return;
    }
    const { data, error } = await db.from("messages")
        .select("id,request_id,sender_id,receiver_id,body,read,created_at")
        .eq("request_id", conversation.requestId)
        .or(`and(sender_id.eq.${user.id},receiver_id.eq.${conversation.otherId}),and(sender_id.eq.${conversation.otherId},receiver_id.eq.${user.id})`)
        .order("created_at", { ascending: true }).limit(100);

    if (currentConversation !== conversation) return;
    if (error) {
        console.error("Conversation loading error", error);
        box.innerHTML = `<div class="empty-state"><p>Impossible de charger cette conversation. Réessayez.</p></div>`;
        return;
    }
    if (!data?.length) {
        box.innerHTML = `<div class="conversation-empty"><i data-lucide="message-circle"></i><strong>La conversation commence ici</strong><span>Envoyez un premier message pour échanger en toute simplicité.</span></div>`;
        if (window.lucide) lucide.createIcons();
        return;
    }

    let previousDay = "";
    box.innerHTML = data.map(m => {
        const mine = m.sender_id === user.id;
        const date = new Date(m.created_at);
        const dayKey = date.toLocaleDateString("fr-CA");
        const dayLabel = date.toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long" });
        const separator = dayKey !== previousDay ? `<div class="chat-day"><span>${escapeHTML(dayLabel)}</span></div>` : "";
        previousDay = dayKey;
        const time = date.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
        return `${separator}<article class="chat-message ${mine ? "is-mine" : "is-theirs"}">
            <div class="chat-bubble ${mine ? "mine" : "theirs"}">${escapeHTML(m.body)}
                <div class="chat-time"><time datetime="${escapeHTML(date.toISOString())}">${time}</time>${mine ? `<span aria-label="${m.read ? "Lu" : "Envoyé"}">${m.read ? "✓✓" : "✓"}</span>` : ""}</div>
            </div>
        </article>`;
    }).join("");
    box.scrollTop = box.scrollHeight;
}

async function sendMessage() {
    if (!user || !currentConversation) return toast("Erreur");
    if (isSendingMessage) return;
    const input = document.getElementById("messageInput");
    const body = input?.value.trim();
    if (!body) return toast("Écrivez un message");
    if (body.length > 5000) return toast("Votre message ne doit pas dépasser 5 000 caractères.");
    if (!currentConversation.requestId) return toast("Conversation non liée à une demande");

    isSendingMessage = true;
    const button = document.getElementById("sendMessageButton");
    if (button) { button.disabled = true; button.textContent = "Envoi..."; }
    const { error } = await db.rpc("send_request_message", {
        target_request_id: currentConversation.requestId,
        target_receiver_id: currentConversation.otherId,
        new_body: body
    });
    if (error) {
        console.error("Message send error", error);
        toast("Envoi impossible. Vérifiez que la demande est toujours active puis réessayez.");
    } else {
        if (input) input.value = "";
        await refreshConversation();
    }
    isSendingMessage = false;
    if (button) { button.disabled = false; button.textContent = "Envoyer"; }
}

async function startChatFromRequest(requestId, otherId, otherName) {
    await openConversation(otherId || null, otherName, requestId);
}

/* ========== NOTIFS ========== */

async function requestBrowserNotifications() {
    if (!("Notification" in window)) {
        toast("Les notifications ne sont pas prises en charge par ce navigateur.");
        return false;
    }
    if (!window.isSecureContext) {
        toast("Les notifications nécessitent une connexion HTTPS.");
        return false;
    }
    if (Notification.permission === "granted") return true;
    if (Notification.permission === "denied") {
        toast("Autorisation refusée. Modifiez-la dans les paramètres du navigateur.");
        return false;
    }
    try {
        return (await Notification.requestPermission()) === "granted";
    } catch (e) {
        console.warn("Notification permission request failed", e);
        return false;
    }
}

// Centre de notifications synchronisé avec Supabase.
let notificationRows = [];
let notificationRowsUserId = null;
let lastServerNotificationIds = null;
let notificationLoadInFlight = false;

async function loadServerNotifications({ notifyNew = false } = {}) {
    if (!user?.id || notificationLoadInFlight) return;
    const currentUserId = user.id;
    notificationLoadInFlight = true;
    try {
        const { data, error } = await db.from("user_notifications")
            .select("id,request_id,title,body,type,target_page,is_read,created_at")
            .eq("user_id", currentUserId)
            .order("created_at", { ascending: false })
            .limit(200);
        if (error) {
            console.warn("Server notifications could not be loaded", error);
            return;
        }
        if (user?.id !== currentUserId) return;
        const nextRows = data || [];
        const nextIds = new Set(nextRows.map(item => item.id));
        if (notificationRowsUserId !== currentUserId) {
            notificationRows = [];
            lastServerNotificationIds = null;
            notificationRowsUserId = currentUserId;
        }
        if (notifyNew && lastServerNotificationIds) {
            const fresh = nextRows.filter(item => !lastServerNotificationIds.has(item.id));
            if (fresh.length) {
                const message = fresh.length === 1 ? fresh[0].title : `${fresh.length} nouvelles notifications`;
                if (document.visibilityState === "visible") toast(message);
                else showBrowserNotification("FasoService", message, `fs-notifications-${currentUserId}`);
            }
        }
        notificationRows = nextRows;
        lastServerNotificationIds = nextIds;
        updateNotificationBadge();
        if (document.querySelector(".page.active")?.id === "notifications") renderNotifications();
    } catch (error) {
        console.warn("Server notifications check failed", error);
    } finally {
        notificationLoadInFlight = false;
    }
}

async function syncServerNotifications() {
    await loadServerNotifications({ notifyNew: true });
}

function updateNotificationBadge() {
    const count = notificationRowsUserId === user?.id
        ? notificationRows.filter(item => !item.is_read).length
        : 0;
    const badge = document.getElementById("notificationBadge");
    if (badge) {
        badge.textContent = count > 99 ? "99+" : String(count);
        badge.hidden = count === 0;
    }
    const button = document.getElementById("notificationsHeaderButton");
    if (button) button.setAttribute("aria-label", count ? `Notifications, ${count} non lue(s)` : "Notifications");
}

async function markNotificationRead(notificationId) {
    if (!user?.id) return;
    const { error } = await db.from("user_notifications")
        .update({ is_read: true })
        .eq("id", notificationId)
        .eq("user_id", user.id);
    if (error) {
        console.warn("Notification could not be marked read", error);
        return toast("Impossible de mettre à jour cette notification.");
    }
    await loadServerNotifications();
}

async function markAllNotificationsRead() {
    if (!user?.id) return;
    const { error } = await db.from("user_notifications")
        .update({ is_read: true })
        .eq("user_id", user.id)
        .eq("is_read", false);
    if (error) {
        console.warn("Notifications could not be marked read", error);
        return toast("Impossible de mettre à jour les notifications.");
    }
    await loadServerNotifications();
    toast("Toutes les notifications sont marquées comme lues.");
}

async function openFasoNotification(notificationId) {
    const item = notificationRows.find(entry => entry.id === notificationId);
    if (!item) return;
    if (!item.is_read) await markNotificationRead(notificationId);
    const destination = item.target_page || "notifications";
    if (destination === "receivedRequests" && user?.role !== "provider") return showPage("notifications");
    if (destination === "myRequests" && user?.role !== "client") return showPage("notifications");
    showPage(destination);
}

function renderNotifications() {
    const box = document.getElementById("notificationsContent");
    if (!box) return;
    const items = notificationRowsUserId === user?.id ? notificationRows : [];
    const unread = items.filter(item => !item.is_read).length;
    const iconByType = { message: "message-circle", request: "clipboard-list", status: "check-circle", info: "bell" };
    const header = `<div class="notifications-summary">
        <div><strong>${items.length} notification${items.length > 1 ? "s" : ""}</strong><span>${unread ? `${unread} non lue${unread > 1 ? "s" : ""}` : "Tout est à jour"}</span></div>
        ${unread ? `<button class="btn-secondary" onclick="markAllNotificationsRead()">Tout marquer comme lu</button>` : ""}
    </div>`;
    if (!items.length) {
        box.innerHTML = header + `<div class="notifications-empty"><span><i data-lucide="bell-ring"></i></span><h3>Aucune notification pour le moment</h3><p>Vos nouveaux messages et les mises à jour de vos demandes apparaîtront ici.</p></div>`;
    } else {
        box.innerHTML = header + `<div class="notifications-list">` + items.map(item => {
            const date = new Date(item.created_at);
            const dateLabel = Number.isNaN(date.getTime()) ? "" : date.toLocaleString("fr-FR", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
            const icon = iconByType[item.type] || "bell";
            const safeId = escapeHTML(item.id);
            return `<article class="notification-item ${item.is_read ? "is-read" : "is-unread"}">
                <span class="notification-icon"><i data-lucide="${icon}"></i></span>
                <button class="notification-main" onclick="openFasoNotification('${safeId}')">
                    <span class="notification-title">${escapeHTML(item.title)}</span>
                    <span class="notification-body">${escapeHTML(item.body)}</span>
                    <time>${escapeHTML(dateLabel)}</time>
                </button>
                ${item.is_read ? `<span class="notification-read-label">Lue</span>` : `<button class="notification-mark-read" aria-label="Marquer comme lue" title="Marquer comme lue" onclick="markNotificationRead('${safeId}')"><i data-lucide="check"></i></button>`}
            </article>`;
        }).join("") + `</div>`;
    }
    if (window.lucide) lucide.createIcons();
    updateNotificationBadge();
}

function showBrowserNotification(title, body, tag = "fasoservice-alert") {
    if (!("Notification" in window) || Notification.permission !== "granted" || document.visibilityState === "visible") return;
    try {
        new Notification(title, {
            body: body || "",
            icon: "icon-192.png",
            badge: "icon-192.png",
            tag: String(tag || "fasoservice-alert")
        });
    } catch (e) { console.error(e); }
}

async function pollUnreadMessages() {
    if (!user) return;

    // Les événements sont enregistrés par les déclencheurs PostgreSQL.
    await syncServerNotifications();

    // Actualise les listes de demandes actuellement ouvertes.
    if (document.visibilityState === "visible") {
        const activePageId = document.querySelector(".page.active")?.id;
        if (activePageId === "myRequests") {
            await displayMyRequests();
        } else if (activePageId === "receivedRequests") {
            await displayReceivedRequests();
        }
    }

    const count = await getUnreadMessagesCount();
    if (count === null) return;

    const conversationIsOpen = !!currentConversation &&
        document.querySelector(".page.active")?.id === "conversation";
    if (conversationIsOpen && document.visibilityState === "visible") {
        await refreshConversation();
        await markConversationRead();
        const refreshedCount = await getUnreadMessagesCount();
        if (refreshedCount !== null) {
            lastUnreadCount = refreshedCount;
            await updateMessageBadge(refreshedCount);
            return;
        }
    }

    lastUnreadCount = count;
    await updateMessageBadge(count);
}

function startMessagePolling() {
    if (!user) return;
    if (window._msgPoll) clearInterval(window._msgPoll);
    window._msgPoll = setInterval(pollUnreadMessages, 20000);
    pollUnreadMessages();
}

document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "visible" || !user) return;
    pollUnreadMessages();
});

/* ========== ANNONCES MULTIMÉDIAS ========== */
const ANNOUNCEMENT_BUCKET = "announcements-media";
const ANNOUNCEMENT_FILE_RULES = {
 image:{max:10*1024*1024,label:"10 Mo",types:["image/jpeg","image/png","image/webp","image/gif"]},
 audio:{max:25*1024*1024,label:"25 Mo",types:["audio/mpeg","audio/mp4","audio/aac","audio/ogg","audio/wav","audio/webm"]},
 video:{max:100*1024*1024,label:"100 Mo",types:["video/mp4","video/webm","video/quicktime"]}
};
function getAnnouncementMedia(a){
 if(Array.isArray(a?.media))return a.media;
 if(typeof a?.media==="string"){try{const v=JSON.parse(a.media);return Array.isArray(v)?v:[]}catch(_){return[]}}
 return[];
}
function renderAnnouncementMedia(media){
 return(media||[]).map(item=>{
  const url=safeHttpUrl(item.url||"");if(!url)return"";
  const label=escapeHTML(item.name||"Média");
  if(item.type==="image")return `<a class="announcement-image-link" href="${url}" target="_blank" rel="noopener"><img class="announcement-image" src="${url}" alt="${label}" loading="lazy"></a>`;
  if(item.type==="video")return `<video class="announcement-video" controls playsinline preload="metadata" aria-label="${label}"><source src="${url}" type="${escapeHTML(item.mime||"video/mp4")}">Votre navigateur ne peut pas lire cette vidéo.</video>`;
  if(item.type==="audio")return `<div class="announcement-audio"><div class="announcement-media-label">Audio · ${label}</div><audio controls preload="none"><source src="${url}" type="${escapeHTML(item.mime||"audio/mpeg")}"></audio></div>`;
  return"";
 }).join("");
}
function renderAnnouncementCard(a,admin=false){
 const title=a.title?`<h3 class="announcement-title">${escapeHTML(a.title)}</h3>`:"";
 const text=a.text?`<p class="announcement-text">${escapeHTML(a.text).replace(/\\n/g,"<br>")}</p>`:"";
 const media=renderAnnouncementMedia(getAnnouncementMedia(a));
 const link=a.link_url&&safeHttpUrl(a.link_url)?`<a class="announcement-link" href="${safeHttpUrl(a.link_url)}" target="_blank" rel="noopener noreferrer"><span>${escapeHTML(a.link_label||"Ouvrir le lien")}</span><span aria-hidden="true">↗</span></a>`:"";
 const date=a.created_at?`<p class="announcement-date">${new Date(a.created_at).toLocaleString("fr-FR")}</p>`:"";
 return `<article class="card announcement-card"><div class="announcement-heading"><span class="announcement-tag">Annonce FasoService</span></div>${title}${text}${media?`<div class="announcement-media-grid">${media}</div>`:""}${link}${date}${admin?`<div class="admin-actions"><button class="btn-secondary" style="color:#B91C1C;border-color:#FECACA;" onclick="deleteAnnouncement('${a.id}')">Supprimer</button></div>`:""}</article>`;
}
async function loadAnnouncement(){
 const box=document.getElementById("announcementBanner");if(!box)return;
 const {data,error}=await db.from("announcements").select("*").order("created_at",{ascending:false}).limit(1);
 if(error||!data?.length){box.style.display="none";box.innerHTML="";return}
 box.style.display="block";box.innerHTML=renderAnnouncementCard(data[0]);
}
function announcementComposerHTML(){
 return `<div class="card announcement-composer"><h3>Créer une annonce</h3>
 <p class="muted announcement-help">Combinez texte, images, audio, vidéo et lien dans une même publication.</p>
 <label for="newAnnouncementTitle">Titre</label><input id="newAnnouncementTitle" type="text" maxlength="140" placeholder="Titre de l'annonce">
 <label for="newAnnouncement">Texte</label><textarea id="newAnnouncement" rows="4" maxlength="5000" placeholder="Rédigez votre message..."></textarea>
 <div class="announcement-upload-zone"><label for="announcementMediaInput">Ajouter des médias</label>
 <input id="announcementMediaInput" type="file" multiple accept="image/jpeg,image/png,image/webp,image/gif,audio/mpeg,audio/mp4,audio/aac,audio/ogg,audio/wav,audio/webm,video/mp4,video/webm,video/quicktime" onchange="previewAnnouncementMedia()">
 <p class="muted">Images : 10 Mo · Audio : 25 Mo · Vidéo : 100 Mo · 10 fichiers maximum</p><div id="announcementMediaPreview" class="announcement-preview-grid"></div></div>
 <div class="announcement-link-fields"><label for="announcementLinkUrl">Lien (facultatif)</label><input id="announcementLinkUrl" type="url" inputmode="url" placeholder="https://exemple.com">
 <label for="announcementLinkLabel">Texte du lien</label><input id="announcementLinkLabel" type="text" maxlength="80" placeholder="En savoir plus, WhatsApp, site web..."></div>
 <button class="btn-primary full announcement-publish" id="publishAnnouncementButton" onclick="createAnnouncement()">Publier l'annonce</button></div>`;
}
function clearAnnouncementPreview(){
 const preview=document.getElementById("announcementMediaPreview");if(!preview)return;
 preview.querySelectorAll("[data-preview-url]").forEach(n=>URL.revokeObjectURL(n.dataset.previewUrl));preview.innerHTML="";
}
function previewAnnouncementMedia(){
 const input=document.getElementById("announcementMediaInput"),preview=document.getElementById("announcementMediaPreview");if(!input||!preview)return;
 clearAnnouncementPreview();const files=Array.from(input.files||[]);
 if(files.length>10){toast("10 fichiers maximum par annonce");input.value="";return}
 for(const file of files){
  const kind=file.type.startsWith("image/")?"image":file.type.startsWith("audio/")?"audio":file.type.startsWith("video/")?"video":"";
  const rule=ANNOUNCEMENT_FILE_RULES[kind];
  if(!rule||!rule.types.includes(file.type)||file.size>rule.max){toast("Format non accepté ou fichier trop volumineux : "+file.name);input.value="";clearAnnouncementPreview();return}
  const url=URL.createObjectURL(file),item=document.createElement("div");item.className="announcement-preview-item";item.dataset.previewUrl=url;
  const name=escapeHTML(file.name);
  if(kind==="image")item.innerHTML=`<img src="${url}" alt="${name}"><span>${name}</span>`;
  else if(kind==="video")item.innerHTML=`<video src="${url}" muted playsinline></video><span>Vidéo · ${name}</span>`;
  else item.innerHTML=`<div class="announcement-file-icon">♫</div><span>Audio · ${name}</span>`;
  preview.appendChild(item);
 }
}
function validateAnnouncementLink(value){
 if(!value)return"";try{const u=new URL(value);return u.protocol==="https:"||u.protocol==="http:"?u.href:""}catch(_){return""}
}
async function uploadAnnouncementMedia(file,index){
 const kind=file.type.startsWith("image/")?"image":file.type.startsWith("audio/")?"audio":"video";
 const ext=(file.name.split(".").pop()||"bin").toLowerCase().replace(/[^a-z0-9]/g,"").slice(0,8)||"bin";
 const path=`${user.id}/${Date.now()}-${index}-${Math.random().toString(36).slice(2,9)}.${ext}`;
 const {error}=await db.storage.from(ANNOUNCEMENT_BUCKET).upload(path,file,{cacheControl:"31536000",contentType:file.type,upsert:false});
 if(error)throw error;const {data}=db.storage.from(ANNOUNCEMENT_BUCKET).getPublicUrl(path);
 if(!data?.publicUrl)throw new Error("Impossible de générer le lien du média");
 return{type:kind,url:data.publicUrl,name:file.name,mime:file.type,path};
}
async function loadAdminAnnouncements(){
 if(!user?.is_admin)return toast("Réservé au propriétaire");
 const box=getAdminList();if(!box)return;
 const {data,error}=await db.from("announcements").select("*").order("created_at",{ascending:false}).limit(20);
 if(error){console.error("Chargement des annonces impossible",error);return toast("Impossible de charger les annonces.");}
 box.innerHTML=announcementComposerHTML()+((data||[]).map(a=>renderAnnouncementCard(a,true)).join("")||'<div class="empty-state"><p>Aucune annonce</p></div>');
}
async function createAnnouncement(){
 if(!user?.is_admin)return toast("Réservé au propriétaire");
 const title=document.getElementById("newAnnouncementTitle")?.value.trim()||"";
 const text=document.getElementById("newAnnouncement")?.value.trim()||"";
 const input=document.getElementById("announcementMediaInput"),files=Array.from(input?.files||[]);
 const rawLink=document.getElementById("announcementLinkUrl")?.value.trim()||"",linkUrl=validateAnnouncementLink(rawLink);
 const linkLabel=document.getElementById("announcementLinkLabel")?.value.trim()||"";
 if(rawLink&&!linkUrl)return toast("Le lien doit commencer par http:// ou https://");
 if(!title&&!text&&!files.length&&!linkUrl)return toast("Ajoutez du texte, un média ou un lien");
 if(files.length>10)return toast("10 fichiers maximum par annonce");
 const button=document.getElementById("publishAnnouncementButton");
 if(button){button.disabled=true;button.textContent="Publication en cours…"}
 try{
  const media=[];
  for(let i=0;i<files.length;i++){
   const file=files[i],kind=file.type.startsWith("image/")?"image":file.type.startsWith("audio/")?"audio":file.type.startsWith("video/")?"video":"",rule=ANNOUNCEMENT_FILE_RULES[kind];
   if(!rule||!rule.types.includes(file.type)||file.size>rule.max)throw new Error("Fichier non accepté ou taille maximale dépassée : "+file.name);
   media.push(await uploadAnnouncementMedia(file,i));
  }
  const {error}=await db.rpc("admin_create_rich_announcement",{new_title:title||null,new_text:text||null,new_media:media,new_link_url:linkUrl||null,new_link_label:linkLabel||null});
  if(error)throw error;
  clearAnnouncementPreview();toast("Annonce publiée");await loadAdminAnnouncements();await loadAnnouncement();
 }catch(error){console.error("Publication annonce impossible",error);toast("Publication impossible. Vérifiez le contenu et les médias.");}
 finally{const b=document.getElementById("publishAnnouncementButton");if(b){b.disabled=false;b.textContent="Publier l'annonce"}}
}
async function deleteAnnouncement(id){
 if(!user?.is_admin||!confirm("Supprimer cette annonce ?"))return;
 const {data:announcement}=await db.from("announcements").select("media").eq("id",id).maybeSingle();
 const {error}=await db.rpc("admin_delete_announcement",{target_announcement_id:id});
 if(error){console.error("Suppression annonce impossible",error);return toast("Suppression impossible.");}
 const paths=getAnnouncementMedia(announcement||{}).map(item=>item.path).filter(Boolean);
 if(paths.length){const {error:storageError}=await db.storage.from(ANNOUNCEMENT_BUCKET).remove(paths);if(storageError)console.warn("Nettoyage médias impossible :",storageError.message)}
 toast("Annonce supprimée");await loadAdminAnnouncements();await loadAnnouncement();
}

/* ========== ADMIN ========== */

async function displayAdminDashboard() {
    const statsBox = document.getElementById("adminStats");
    const listBox = getAdminList();
    if (!statsBox || !listBox) return;
    if (!user?.is_admin) {
        listBox.innerHTML = `<div class="empty-state"><p>Accès réservé</p></div>`;
        return;
    }
    listBox.innerHTML = "";

    // Comptages exacts côté base : ne pas dépendre de la limite de lignes REST.
    const [usersRes, providersRes, requestsRes, pendingRes, sosRes, moderatorsRes, visitsRes] = await Promise.all([
        db.from("users").select("id", { count: "exact", head: true }),
        db.from("providers").select("id", { count: "exact", head: true }),
        db.from("requests").select("id", { count: "exact", head: true }),
        db.from("requests").select("id", { count: "exact", head: true }).eq("status", "envoyée"),
        db.from("requests").select("id", { count: "exact", head: true }).eq("is_sos", true),
        db.from("users").select("id", { count: "exact", head: true }).eq("is_moderator", true),
        db.from("site_visits").select("id", { count: "exact", head: true })
    ]);
    const results = [usersRes, providersRes, requestsRes, pendingRes, sosRes, moderatorsRes, visitsRes];
    const failed = results.find(result => result.error);
    if (failed) {
        console.error("Chargement des statistiques administrateur incomplet", failed.error);
        statsBox.innerHTML = '<div class="empty-state"><p>Statistiques momentanément indisponibles. Réessayez plus tard.</p></div>';
        return;
    }

    const count = result => result.count || 0;
    statsBox.innerHTML = `
        <div class="stat-card"><div class="number">${count(usersRes)}</div><div class="label">Utilisateurs</div></div>
        <div class="stat-card"><div class="number">${count(providersRes)}</div><div class="label">Prestataires</div></div>
        <div class="stat-card"><div class="number">${count(requestsRes)}</div><div class="label">Demandes</div></div>
        <div class="stat-card"><div class="number">${count(pendingRes)}</div><div class="label">En attente</div></div>
        <div class="stat-card"><div class="number">${count(sosRes)}</div><div class="label">SOS</div></div>
        <div class="stat-card"><div class="number">${count(moderatorsRes)}</div><div class="label">Modérateurs</div></div>
        <div class="stat-card"><div class="number">${count(visitsRes)}</div><div class="label">Visites enregistrées</div></div>`;
}

/* ========== ADMINISTRATION ET MODÉRATION ========== */

function adminAccess(permission) {
    if (!user) { toast("Connectez-vous pour continuer."); showPage("login"); return false; }
    if (!hasPermission(permission)) { toast("Vous n'avez pas la permission nécessaire."); return false; }
    return true;
}

async function loadAdminUsers() {
    if (!adminAccess("view_users")) return;
    const box = getAdminList(); if (!box) return;
    box.innerHTML = '<div class="empty-state">Chargement des utilisateurs…</div>';
    const { data, error } = await db.from("users")
        .select("id,name,phone,city,role,is_admin,is_moderator,suspended,permissions,created_at")
        .order("created_at", { ascending: false }).limit(100);
    if (error) { console.error("Liste utilisateurs inaccessible", error); box.innerHTML = '<div class="empty-state">Impossible de charger les utilisateurs. Vérifiez vos permissions.</div>'; return; }
    if (!data?.length) { box.innerHTML = '<div class="empty-state">Aucun utilisateur trouvé.</div>'; return; }
    box.innerHTML = data.map(u => {
        const canSuspend = hasPermission("suspend_user") && !u.is_admin && u.id !== user.id;
        const status = u.suspended ? "Suspendu" : "Actif";
        return `<article class="admin-item">
            <h4>${escapeHTML(u.name)} ${u.is_admin ? "· Administrateur" : u.is_moderator ? "· Modérateur" : ""}</h4>
            <p class="muted">${escapeHTML(u.phone)} · ${escapeHTML(u.city || "Ville non renseignée")} · ${escapeHTML(u.role)} · ${status}</p>
            <p class="muted">Inscrit le ${new Date(u.created_at).toLocaleDateString("fr-FR")}</p>
            ${canSuspend ? `<button class="btn-secondary" onclick="staffToggleSuspension('${u.id}',${!u.suspended})">${u.suspended ? "Réactiver le compte" : "Suspendre le compte"}</button>` : ""}
        </article>`;
    }).join("");
}

async function staffToggleSuspension(userId, suspend) {
    if (!hasPermission("suspend_user")) return toast("Permission de suspension requise.");
    const action = suspend ? "suspendre" : "réactiver";
    if (!confirm("Confirmer : " + action + " ce compte ?")) return;
    const { error } = await db.rpc("staff_suspend_user", { target_user_id: userId, new_suspended: suspend });
    if (error) { console.error("Action de suspension refusée", error); return toast("Action impossible. Vérifiez vos permissions."); }
    toast(suspend ? "Compte suspendu." : "Compte réactivé.");
    await loadAdminUsers();
}

async function loadAdminProviders() {
    if (!adminAccess("view_providers")) return;
    const box = getAdminList(); if (!box) return;
    box.innerHTML = '<div class="empty-state">Chargement des prestataires…</div>';
    const { data, error } = await db.rpc("staff_list_providers");
    if (error) { console.error("Liste prestataires inaccessible", error); box.innerHTML = '<div class="empty-state">Impossible de charger les prestataires.</div>'; return; }
    if (!data?.length) { box.innerHTML = '<div class="empty-state">Aucun prestataire visible.</div>'; return; }
    box.innerHTML = data.map(p => `<article class="admin-item">
        <h4>${escapeHTML(p.name)} · ${escapeHTML(p.category)}</h4>
        <p class="muted">${escapeHTML(p.city || "Ville non renseignée")} · ${escapeHTML(p.phone)} · ${p.available ? "Disponible" : "Indisponible"}</p>
        <p class="muted">Note : ${p.rating == null ? "Aucune" : Number(p.rating).toFixed(1)} · ${p.verified ? "Vérifié" : "Non vérifié"}${p.verification_requested ? " · Vérification demandée" : ""}${p.owner_suspended ? " · Compte propriétaire suspendu" : ""}</p>
        ${hasPermission("validate_provider") ? `<button class="btn-secondary" onclick="staffToggleProviderVerification('${p.id}',${!p.verified})">${p.verified ? "Retirer la vérification" : "Valider le prestataire"}</button>` : ""}
    </article>`).join("");
}

async function staffToggleProviderVerification(providerId, verified) {
    if (!hasPermission("validate_provider")) return toast("Permission de validation requise.");
    if (!confirm(verified ? "Confirmer la validation de ce prestataire ?" : "Retirer la validation de ce prestataire ?")) return;
    const { error } = await db.rpc("admin_set_provider_verified", { target_provider_id: providerId, new_verified: verified });
    if (error) { console.error("Validation prestataire refusée", error); return toast("Modification impossible. Vérifiez vos permissions."); }
    toast(verified ? "Prestataire vérifié." : "Vérification retirée.");
    await loadAdminProviders();
}

async function loadAdminRequests() {
    if (!adminAccess("view_requests")) return;
    const box = getAdminList(); if (!box) return;
    box.innerHTML = '<div class="empty-state">Chargement des demandes…</div>';
    const { data, error } = await db.from("requests")
        .select("id,client_name,client_phone,provider_name,category,description,location,date_wanted,status,is_sos,created_at")
        .order("created_at", { ascending: false }).limit(100);
    if (error) { console.error("Liste demandes inaccessible", error); box.innerHTML = '<div class="empty-state">Impossible de charger les demandes.</div>'; return; }
    if (!data?.length) { box.innerHTML = '<div class="empty-state">Aucune demande trouvée.</div>'; return; }
    box.innerHTML = data.map(r => `<article class="admin-item">
        <h4>${escapeHTML(r.category)} ${r.is_sos ? "· URGENCE SOS" : ""}</h4>
        <p class="muted">${escapeHTML(r.client_name)} · ${escapeHTML(r.client_phone)} · ${escapeHTML(r.provider_name || "Sans prestataire")}</p>
        <p>${escapeHTML(r.description)}</p>
        <p class="muted">${escapeHTML(r.location || "Lieu non précisé")} · ${escapeHTML(r.date_wanted || "Date non précisée")}</p>
        <p class="muted">Statut : <strong>${escapeHTML(r.status)}</strong> · ${new Date(r.created_at).toLocaleString("fr-FR")}</p>
    </article>`).join("");
}

async function loadAdminSOSRequests() {
    if (!adminAccess("manage_sos")) return;
    const box = getAdminList(); if (!box) return;
    box.innerHTML = '<div class="empty-state">Chargement des urgences…</div>';
    const { data, error } = await db.rpc("staff_list_sos_cases");
    if (error) { console.error("Liste SOS inaccessible", error); box.innerHTML = '<div class="empty-state">Impossible de charger les urgences SOS.</div>'; return; }
    if (!data?.length) { box.innerHTML = '<div class="empty-state">Aucune urgence SOS enregistrée.</div>'; return; }
    box.innerHTML = data.map(s => {
        const status = s.case_status || "nouvelle";
        const actions = status === "nouvelle"
            ? `<button class="btn-secondary" onclick="updateSOSCase('${s.id}','en_cours')">Prendre en charge</button>`
            : status === "en_cours"
                ? `<button class="btn-secondary" onclick="updateSOSCase('${s.id}','résolue')">Marquer résolue</button><button class="btn-secondary" onclick="updateSOSCase('${s.id}','classée_sans_suite')">Classer sans suite</button>`
                : "";
        return `<article class="admin-item">
            <h4>Urgence · ${escapeHTML(s.category)}</h4>
            <p class="muted">${escapeHTML(s.client_name)} · ${escapeHTML(s.client_phone)} · ${escapeHTML(s.location || "Lieu non précisé")}</p>
            <p>${escapeHTML(s.description)}</p>
            <p class="muted">État SOS : <strong>${escapeHTML(status)}</strong> · Demande : ${escapeHTML(s.request_status)}</p>
            ${s.case_note ? `<p class="muted">Note : ${escapeHTML(s.case_note)}</p>` : ""}
            <button class="btn-secondary" onclick="loadAdminSOSHistory('${s.id}')">Historique</button>
            ${actions}
        </article>`;
    }).join("");
}

async function updateSOSCase(requestId, status) {
    if (!hasPermission("manage_sos")) return toast("Permission de gestion SOS requise.");
    const note = prompt("Ajouter une note (facultatif) :") || "";
    const { error } = await db.rpc("staff_update_sos_case", {
        target_request_id: requestId, new_case_status: status, new_note: note.trim() || null
    });
    if (error) { console.error("Mise à jour SOS refusée", error); return toast("Mise à jour impossible. Vérifiez le statut et vos permissions."); }
    toast("Dossier SOS mis à jour.");
    await loadAdminSOSRequests();
}

async function loadAdminSOSHistory(requestId) {
    if (!hasPermission("manage_sos")) return toast("Permission de gestion SOS requise.");
    const { data, error } = await db.rpc("staff_list_sos_history", { target_request_id: requestId });
    if (error) { console.error("Historique SOS inaccessible", error); return toast("Historique indisponible."); }
    const history = (data || []).map(e =>
        new Date(e.created_at).toLocaleString("fr-FR") + " · " + e.action +
        (e.note ? " — " + e.note : "")
    );
    alert(history.length ? history.join("\\n") : "Aucun historique pour cette urgence.");
}

async function loadAdminModerators() {
    if (!user?.is_admin) return toast("Réservé à l'administrateur.");
    const box = getAdminList(); if (!box) return;
    box.innerHTML = '<div class="empty-state">Chargement des modérateurs…</div>';
    const { data, error } = await db.from("users")
        .select("id,name,phone,city,is_moderator,permissions,suspended")
        .order("created_at", { ascending: false }).limit(100);
    if (error) { console.error("Liste modérateurs inaccessible", error); box.innerHTML = '<div class="empty-state">Impossible de charger les utilisateurs.</div>'; return; }
    if (!data?.length) { box.innerHTML = '<div class="empty-state">Aucun utilisateur trouvé.</div>'; return; }
    const permissions = ["view_users","view_providers","view_requests","manage_sos","suspend_user","validate_provider"];
    box.innerHTML = data.map(u => {
        if (u.is_admin) return "";
        const p = u.permissions || {};
        return `<article class="admin-item">
            <h4>${escapeHTML(u.name)} · ${escapeHTML(u.phone)}</h4>
            <p class="muted">${escapeHTML(u.city || "Ville non renseignée")} · ${u.suspended ? "Suspendu" : "Actif"}</p>
            <label><input type="checkbox" id="mod-enabled-${u.id}" ${u.is_moderator ? "checked" : ""}> Activer le rôle modérateur</label>
            <div class="admin-permissions" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:8px;margin:10px 0;">
                ${permissions.map(key => `<label><input type="checkbox" id="perm-${key}-${u.id}" ${p[key] ? "checked" : ""}> ${key.replace(/_/g," ")}</label>`).join("")}
            </div>
            <button class="btn-secondary" onclick="saveModeratorPermissions('${u.id}')">Enregistrer les permissions</button>
        </article>`;
    }).join("") || '<div class="empty-state">Aucun utilisateur à gérer.</div>';
}

async function saveModeratorPermissions(userId) {
    if (!user?.is_admin) return toast("Réservé à l'administrateur.");
    const enabled = !!document.getElementById("mod-enabled-" + userId)?.checked;
    const keys = ["view_users","view_providers","view_requests","manage_sos","suspend_user","validate_provider"];
    const permissions = {};
    keys.forEach(key => permissions[key] = !!document.getElementById("perm-" + key + "-" + userId)?.checked);
    permissions.delete_user = false;
    if (!enabled && keys.some(key => permissions[key])) {
        if (!confirm("Le rôle modérateur sera désactivé et ses permissions effacées. Continuer ?")) return;
    }
    const { error } = await db.rpc("admin_update_user", {
        target_user_id: userId, new_is_moderator: enabled,
        new_permissions: enabled ? permissions : null, new_suspended: null
    });
    if (error) { console.error("Modification des permissions refusée", error); return toast("Enregistrement impossible."); }
    toast(enabled ? "Permissions du modérateur enregistrées." : "Rôle modérateur désactivé.");
    await loadAdminModerators();
}

async function loadSubscriptionRequests() {
    if (!user?.is_admin) return toast("Réservé à l'administrateur.");
    const box = getAdminList(); if (!box) return;
    box.innerHTML = '<div class="empty-state">Chargement des demandes d’abonnement…</div>';
    const { data, error } = await db.rpc("admin_list_subscription_requests");
    if (error) { console.error("Demandes d’abonnement inaccessibles", error); box.innerHTML = '<div class="empty-state">Impossible de charger les demandes d’abonnement.</div>'; return; }
    if (!data?.length) { box.innerHTML = '<div class="empty-state">Aucune demande d’abonnement en attente.</div>'; return; }
    box.innerHTML = data.map(p => `<article class="admin-item">
        <h4>${escapeHTML(p.name)} · ${escapeHTML(p.category)}</h4>
        <p class="muted">${escapeHTML(p.city || "")} · Offre demandée : ${escapeHTML(p.subscription_requested_plan || "Non précisée")}</p>
        <p class="muted">${p.subscription_requested_at ? new Date(p.subscription_requested_at).toLocaleString("fr-FR") : ""}</p>
        <button class="btn-primary" onclick="activateProviderSubscription('${p.id}')">Activer un mois</button>
        <button class="btn-secondary" onclick="clearProviderSubscriptionRequest('${p.id}')">Effacer la demande</button>
    </article>`).join("");
}

async function activateProviderSubscription(providerId) {
    if (!user?.is_admin || !confirm("Activer un abonnement mensuel pour ce prestataire ?")) return;
    const { error } = await db.rpc("admin_activate_subscription", { target_provider_id: providerId });
    if (error) { console.error("Activation abonnement refusée", error); return toast("Activation impossible."); }
    toast("Abonnement activé pour un mois.");
    await loadSubscriptionRequests();
}

async function clearProviderSubscriptionRequest(providerId) {
    if (!user?.is_admin || !confirm("Effacer cette demande d’abonnement ?")) return;
    const { error } = await db.rpc("admin_clear_subscription_request", { target_provider_id: providerId });
    if (error) { console.error("Effacement demande abonnement refusé", error); return toast("Opération impossible."); }
    toast("Demande d’abonnement effacée.");
    await loadSubscriptionRequests();
}

/* ========== COMMUNAUTÉ, IDÉES, FAVORIS ET SUPPORT ========== */
async function loadIdeas(){
 const composer=document.getElementById("ideaComposer"),list=document.getElementById("ideasList");if(!composer||!list)return;
 composer.innerHTML=user?"<h3>Proposer une idée</h3><label for='ideaTitle'>Titre</label><input id='ideaTitle' maxlength='120' placeholder='Une amélioration à proposer'><label for='ideaBody'>Votre idée</label><textarea id='ideaBody' rows='4' maxlength='3000' placeholder='Expliquez votre proposition…'></textarea><button class='btn-primary full' onclick='submitCommunityIdea()'>Publier mon idée</button>":"<div class='empty-state'><p>Connectez-vous pour participer.</p><button class='btn-primary' onclick=\"showPage('login')\">Se connecter</button></div>";
 list.innerHTML="<div class='empty-state'>Chargement…</div>";
 const {data:posts,error}=await db.from("idea_posts").select("id,title,body,author_name,created_at").order("created_at",{ascending:false}).limit(50);
 if(error){list.innerHTML="<div class='empty-state'>Impossible de charger les idées.</div>";return}
 if(!posts?.length){list.innerHTML="<div class='empty-state'><p>Aucune idée pour le moment. Soyez le premier à contribuer.</p></div>";return}
 const ids=posts.map(p=>p.id);
 const [lr,cr,mr]=await Promise.all([db.from("idea_likes").select("post_id").in("post_id",ids),db.from("idea_comments").select("id,post_id,author_name,body,created_at").in("post_id",ids).order("created_at"),user?db.from("idea_likes").select("post_id").eq("user_id",user.id).in("post_id",ids):Promise.resolve({data:[],error:null})]);
 if(lr.error||cr.error||mr.error){
  console.error("Community data loading error",lr.error,cr.error,mr.error);
  list.innerHTML="<div class='empty-state'>Les idées sont chargées, mais les réactions ou commentaires sont temporairement indisponibles. Réessayez.</div>"+posts.map(p=>"<article class='card idea-card'><h3>"+escapeHTML(p.title)+"</h3><p>"+escapeHTML(p.body).replace(/\\n/g,"<br>")+"</p></article>").join("");
  return;
 }
 const likes=lr.data||[],comments=cr.data||[],mine=new Set((mr.data||[]).map(x=>x.post_id));
 list.innerHTML=posts.map(p=>{
  const pc=comments.filter(c=>c.post_id===p.id),n=likes.filter(x=>x.post_id===p.id).length;
  const commentHtml=pc.map(c=>"<p><strong>"+escapeHTML(c.author_name||"Membre")+" :</strong> "+escapeHTML(c.body)+"</p>").join("");
  return "<article class='card idea-card'><div class='idea-meta'><strong>"+escapeHTML(p.author_name||"Membre FasoService")+"</strong><span>"+new Date(p.created_at).toLocaleDateString("fr-FR")+"</span></div><h3>"+escapeHTML(p.title)+"</h3><p>"+escapeHTML(p.body).replace(/\n/g,"<br>")+"</p><div class='idea-actions'><button class='btn-secondary' onclick=\"toggleIdeaLike('"+p.id+"')\">♥ "+n+(mine.has(p.id)?" · Vous":"")+" J'aime</button><button class='btn-secondary' onclick=\"commentOnIdea('"+p.id+"')\">Commenter ("+pc.length+")</button></div>"+(commentHtml?"<div class='idea-comments'>"+commentHtml+"</div>":"")+"</article>";
 }).join("");
}
async function submitCommunityIdea(){
 if(!user)return showPage("login");
 const title=document.getElementById("ideaTitle")?.value.trim()||"",body=document.getElementById("ideaBody")?.value.trim()||"";
 if(title.length<3||title.length>120)return toast("Titre : 3 à 120 caractères.");
 if(body.length<10||body.length>3000)return toast("Idée : 10 à 3000 caractères.");
 const {error}=await db.from("idea_posts").insert({title,body,author_id:user.id,author_name:user.name||"Membre FasoService"});
 if(error){console.error("Publication idée impossible",error);return toast("Publication impossible. Vérifiez votre connexion et réessayez.");}
 toast("Votre idée a été publiée.");await loadIdeas();
}
async function toggleIdeaLike(postId){
 if(!user)return showPage("login");
 const {data,error}=await db.from("idea_likes").select("post_id").eq("post_id",postId).eq("user_id",user.id).maybeSingle();
 if(error)return toast("Impossible de vérifier votre réaction.");
 const r=data?await db.from("idea_likes").delete().eq("post_id",postId).eq("user_id",user.id):await db.from("idea_likes").insert({post_id:postId,user_id:user.id});
 if(r.error){console.error("Réaction idée impossible",r.error);return toast("Action impossible. Réessayez.");}await loadIdeas();
}
async function commentOnIdea(postId){
 if(!user)return showPage("login");
 const body=prompt("Votre commentaire (10 à 1000 caractères) :");if(body===null)return;
 const clean=body.trim();if(clean.length<10||clean.length>1000)return toast("Commentaire : 10 à 1000 caractères.");
 const {error}=await db.from("idea_comments").insert({post_id:postId,author_id:user.id,author_name:user.name||"Membre FasoService",body:clean});
 if(error){console.error("Commentaire idée impossible",error);return toast("Commentaire impossible. Réessayez.");}toast("Commentaire ajouté.");await loadIdeas();
}
async function loadMyFavorites(){
 const box=document.getElementById("favoritesList");if(!box)return;
 if(!user){box.innerHTML="<div class='empty-state'>Connectez-vous pour retrouver vos favoris.<button class='btn-primary' onclick=\"showPage('login')\">Se connecter</button></div>";return}
 box.innerHTML="<div class='empty-state'>Chargement…</div>";
 const {data,error}=await db.from("favorites").select("provider_id,provider:providers(id,name,category,city,available,verified)").eq("user_id",user.id).order("created_at",{ascending:false});
 if(error){box.innerHTML="<div class='empty-state'>Impossible de charger vos favoris.</div>";return}
 const items=(data||[]).filter(x=>x.provider);
 box.innerHTML=items.length?items.map(x=>"<article class='card favorite-card'><div><strong>"+escapeHTML(x.provider.name||"Prestataire")+"</strong><p class='muted'>"+escapeHTML(x.provider.category||"")+" · "+escapeHTML(x.provider.city||"")+"</p><p class='muted'>"+(x.provider.available?"Disponible":"Indisponible")+(x.provider.verified?" · Vérifié":"")+"</p></div><button class='btn-secondary' onclick=\"removeMyFavorite('"+x.provider.id+"')\">Retirer</button></article>").join(""):"<div class='empty-state'>Vous n'avez pas encore de favori.<button class='btn-primary' onclick=\"showPage('home')\">Découvrir les prestataires</button></div>";
}
async function removeMyFavorite(id){
 if(!user)return showPage("login");
 const {error}=await db.from("favorites").delete().eq("user_id",user.id).eq("provider_id",id);
 if(error)return toast("Impossible de retirer ce favori.");toast("Favori retiré.");await loadMyFavorites();
}
async function submitFasoSupport(){
 const name=document.getElementById("supportName")?.value.trim()||"",phone=document.getElementById("supportPhone")?.value.trim()||"",message=document.getElementById("supportMessage")?.value.trim()||"",website=document.getElementById("supportWebsite")?.value||"";
 if(name.length<2)return toast("Indiquez votre nom.");
 if(phone.replace(/\D/g,"").length<6)return toast("Indiquez un numéro valide.");
 if(message.length<10)return toast("Votre message est trop court.");
 const b=document.getElementById("supportSubmitButton");if(b){b.disabled=true;b.textContent="Envoi…"}
 try{
  const {error}=await db.rpc("submit_support_message",{new_name:name,new_phone:phone,new_message:message,new_website:website});
  if(error)throw error;document.getElementById("supportMessage").value="";toast("Votre message a bien été transmis à FasoService.");
 }catch(e){console.error("Envoi support impossible",e);toast("Envoi impossible. Réessayez plus tard.");}
 finally{if(b){b.disabled=false;b.textContent="Envoyer le message"}}
}
async function shareFasoService(){
 const data={title:"FasoService",text:"Trouvez un professionnel de confiance partout au Burkina Faso.",url:"https://fasoservice.netlify.app/"};
 try{if(navigator.share)await navigator.share(data);else if(navigator.clipboard?.writeText){await navigator.clipboard.writeText(data.url);toast("Lien FasoService copié.")}else toast("Partage indisponible sur cet appareil.")}
 catch(e){if(e?.name!=="AbortError")toast("Impossible de partager le lien.")}
}
async function trackFasoVisit(){
 try{
  const day=new Date().toISOString().slice(0,10),key="fasoservice_visit_day";if(localStorage.getItem(key)===day)return;
  let visitor=localStorage.getItem("fasoservice_visitor_key");
  if(!visitor){visitor=window.crypto?.randomUUID?crypto.randomUUID():"fs-"+Date.now()+"-"+Math.random().toString(36).slice(2);localStorage.setItem("fasoservice_visitor_key",visitor)}
  const {error}=await db.from("site_visits").insert({visitor_key:visitor,path:"home",user_id:user?.id||null});
  if(!error)localStorage.setItem(key,day);
 }catch(e){console.warn("FasoService visit tracking unavailable",e)}
}


async function loadSupportMessages() {
    if (!user?.is_admin) return toast("Réservé au propriétaire");
    const box = getAdminList();
    if (!box) return;
    box.innerHTML = "<div class='empty-state'>Chargement des messages…</div>";
    const { data, error } = await db.from("support_messages")
        .select("id,name,phone,message,status,created_at")
        .order("created_at", { ascending: false }).limit(50);
    if (error) { box.innerHTML = "<div class='empty-state'>Impossible de charger les messages de support.</div>"; return; }
    if (!data?.length) { box.innerHTML = "<div class='empty-state'>Aucun message de support.</div>"; return; }
    box.innerHTML = data.map(m => "<article class='admin-item'><h4>" + escapeHTML(m.name) + " · " + escapeHTML(m.phone) + "</h4><p class='muted'>" + new Date(m.created_at).toLocaleString("fr-FR") + " · " + escapeHTML(m.status) + "</p><p>" + escapeHTML(m.message) + "</p>" + (m.status === "new" ? "<button class='btn-secondary' onclick=\"markSupportMessageRead('" + m.id + "')\">Marquer comme traité</button>" : "") + "</article>").join("");
}
async function markSupportMessageRead(id) {
    if (!user?.is_admin) return;
    const { error } = await db.from("support_messages").update({ status: "read" }).eq("id", id);
    if (error) { console.error("Traitement du message impossible", error); return toast("Mise à jour impossible."); }
    toast("Message marqué comme traité.");
    await loadSupportMessages();
}


async function toggleFavoriteProvider(providerId) {
    if (!user) { toast("Connectez-vous pour enregistrer vos favoris."); return showPage("login"); }
    const { data: existing, error: readError } = await db.from("favorites").select("provider_id").eq("user_id", user.id).eq("provider_id", providerId).maybeSingle();
    if (readError) return toast("Impossible de vérifier ce favori.");
    const result = existing
        ? await db.from("favorites").delete().eq("user_id", user.id).eq("provider_id", providerId)
        : await db.from("favorites").insert({ user_id: user.id, provider_id: providerId });
    if (result.error) { console.error("Modification du favori impossible", result.error); return toast("Impossible de modifier ce favori. Réessayez."); }
    toast(existing ? "Prestataire retiré des favoris." : "Prestataire ajouté aux favoris.");
    await openPublicProfile(providerId);
}

/* ========== SYNCHRONISATION DE SESSION ========== */
// Garde l'interface alignée avec Supabase lorsqu'une session est fermée
// depuis un autre onglet, un autre appareil ou après révocation.
db.auth.onAuthStateChange((event) => {
    if (event !== "SIGNED_OUT" && event !== "USER_DELETED") return;

    user = null;
    currentProvider = null;
    currentConversation = null;
    editingProviderId = null;
    myRequestsCache = {};
    lastUnreadCount = 0;
    notificationRows = [];
    notificationRowsUserId = null;
    lastServerNotificationIds = null;

    if (window._msgPoll) {
        clearInterval(window._msgPoll);
        window._msgPoll = null;
    }

    currentMode = "client";
    renderBottomNav();

    const activePage = document.querySelector(".page.active");
    const privatePages = new Set([
        "account", "dashboard", "receivedRequests", "messages",
        "conversation", "notifications", "request", "requestSent", "myRequests",
        "favorites", "editProvider", "adminDashboard", "modDashboard"
    ]);
    if (activePage && privatePages.has(activePage.id)) {
        showPage("account");
    }
});

/* ========== START ========== */

async function startApp() {
    renderCategories();
    renderBottomNav();
    await restoreSession();
    await trackFasoVisit();
    loadAnnouncement();
    showPage(user ? (user.role === "provider" ? "dashboard" : "home") : "home");
    if (user) {
        lastUnreadCount = await getUnreadMessagesCount();
        startMessagePolling();
        updateMessageBadge();
    }
    if (window.lucide) lucide.createIcons();
    console.log("FasoService — prêt");
}

startApp();