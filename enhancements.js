/* FasoService — accueil dynamique, thème et installation PWA */
(() => {
  "use strict";
  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));
  const getDb = () => window.FSApp && window.FSApp.db;
  let installPrompt = null;
  let slideIndex = 0;
  let slideTimer = null;

  function setTheme(theme) {
    const dark = theme === "dark";
    document.body.dataset.theme = dark ? "dark" : "light";
    const button = $("#themeToggle");
    if (button) {
      button.innerHTML = dark ? '<i data-lucide="sun"></i>' : '<i data-lucide="moon"></i>';
      button.setAttribute("aria-label", dark ? "Activer le mode clair" : "Activer le mode sombre");
      if (window.lucide) window.lucide.createIcons();
    }
    try { localStorage.setItem("fasoservice-theme", dark ? "dark" : "light"); } catch (_) {}
    const meta = $('meta[name="theme-color"]');
    if (meta) meta.content = dark ? "#142018" : "#0B7A4B";
  }

  function initTheme() {
    let saved = "light";
    try { saved = localStorage.getItem("fasoservice-theme") || "light"; } catch (_) {}
    setTheme(saved);
    $("#themeToggle")?.addEventListener("click", () => {
      setTheme(document.body.dataset.theme === "dark" ? "light" : "dark");
    });
  }

  function initCarousel() {
    const root = $("#promoCarousel");
    if (!root) return;
    const slides = $$(".promo-slide", root);
    const dots = $("#promoDots", root);
    if (!slides.length || !dots) return;
    dots.innerHTML = slides.map((_, i) =>
      '<button class="promo-dot' + (i === 0 ? " active" : "") + '" type="button" aria-label="Afficher la bannière ' + (i + 1) + '" data-index="' + i + '"></button>'
    ).join("");
    const show = index => {
      slideIndex = (index + slides.length) % slides.length;
      slides.forEach((slide, i) => slide.classList.toggle("active", i === slideIndex));
      $$(".promo-dot", dots).forEach((dot, i) => {
        dot.classList.toggle("active", i === slideIndex);
        dot.setAttribute("aria-pressed", i === slideIndex ? "true" : "false");
      });
    };
    const restart = () => {
      if (slideTimer) clearInterval(slideTimer);
      slideTimer = setInterval(() => show(slideIndex + 1), 6000);
    };
    $("#promoPrev")?.addEventListener("click", () => { show(slideIndex - 1); restart(); });
    $("#promoNext")?.addEventListener("click", () => { show(slideIndex + 1); restart(); });
    dots.addEventListener("click", event => {
      const dot = event.target.closest("[data-index]");
      if (dot) { show(Number(dot.dataset.index)); restart(); }
    });
    root.addEventListener("mouseenter", () => slideTimer && clearInterval(slideTimer));
    root.addEventListener("mouseleave", restart);
    show(0);
    restart();
  }

  function ensureSkeletons() {
    ["nearbyProviders", "popularProviders", "newProviders"].forEach(id => {
      const box = document.getElementById(id);
      if (box && !box.children.length) box.innerHTML = '<div class="skeleton-card"></div><div class="skeleton-card"></div>';
    });
  }

  function escapeText(value) {
    return String(value == null ? "" : value).replace(/[&<>"']/g, char => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    }[char]));
  }

  function fallbackCard(provider) {
    const name = escapeText(provider.name || "Prestataire");
    const city = escapeText(provider.city || "");
    const category = escapeText(provider.category || "");
    const rating = provider.rating == null ? "—" : Number(provider.rating).toFixed(1);
    const id = escapeText(provider.id);
    const portrait = window.FSArt ? window.FSArt.person(provider.category, true) : name.slice(0, 1).toUpperCase();
    return `<article class="provider-card" role="button" tabindex="0" onclick="openPublicProfile('${id}')"><div class="provider-top"><div class="avatar">${portrait}</div><div class="provider-info"><h3>${name}</h3><p class="provider-category">${category}</p><div class="provider-meta">${city}</div></div></div><div class="provider-bottom"><span class="rating">★ ${rating}</span><span>Voir le profil →</span></div></article>`;
  }

  function renderCards(targetId, providers, emptyText) {
    const box = document.getElementById(targetId);
    if (!box) return;
    if (!providers.length) {
      box.innerHTML = '<div class="empty-state">' + escapeText(emptyText) + '</div>';
      return;
    }
    const renderer = typeof window.renderProviderCard === "function" ? window.renderProviderCard : fallbackCard;
    box.innerHTML = providers.map(provider => renderer(provider)).join("");
    if (window.lucide) window.lucide.createIcons();
  }

  async function loadHomeCollections() {
    const client = getDb();
    if (!client) return;
    ensureSkeletons();

    const providerFields = "id,name,slug,category,description,city,district,phone,photo_url,available,verified,rating,completed_requests,price,price_unit,catalog_style,cover_photo_url,theme_color,latitude,longitude,availability_json,created_at";
    const [citiesResult, popularResult, newestResult] = await Promise.all([
      client.from("providers").select("city").not("city", "is", null).order("city", { ascending: true }).limit(1000),
      client.from("providers").select(providerFields)
        .order("rating", { ascending: false, nullsFirst: false })
        .order("verified", { ascending: false })
        .order("completed_requests", { ascending: false })
        .limit(4),
      client.from("providers").select(providerFields)
        .order("created_at", { ascending: false, nullsFirst: false })
        .limit(4)
    ]);

    if (popularResult.error || newestResult.error) {
      const error = popularResult.error || newestResult.error;
      console.warn("FasoService: impossible de charger les sélections de l’accueil", error.message);
      ["popularProviders", "newProviders"].forEach(id => {
        renderCards(id, [], "Les prestataires seront affichés dès que les données seront disponibles.");
      });
    } else {
      renderCards("popularProviders", popularResult.data || [], "Les profils les mieux notés apparaîtront ici.");
      renderCards("newProviders", newestResult.data || [], "Les nouveaux profils apparaîtront ici.");
    }

    const cities = Array.from(new Set((citiesResult.data || [])
      .map(row => String(row.city || "").trim()).filter(Boolean)))
      .sort((a, b) => a.localeCompare(b, "fr"));
    const citySelect = $("#nearbyCityFilter");
    const profileCity = window.FSApp && window.FSApp.getUser() ? (window.FSApp.getUser().city || "") : "";
    if (citiesResult.error) {
      console.warn("FasoService: impossible de charger les villes", citiesResult.error.message);
    }
    if (citySelect && !citiesResult.error) {
      const validProfileCity = cities.find(city => city.toLowerCase() === profileCity.toLowerCase()) || "";
      const previous = citySelect.value;
      citySelect.innerHTML = '<option value="">Toutes les villes</option>' + cities.map(city =>
        '<option value="' + escapeText(city) + '">' + escapeText(city) + '</option>'
      ).join("");
      citySelect.value = cities.find(city => city.toLowerCase() === previous.toLowerCase()) || validProfileCity;
    }

    let nearbyLoadId = 0;
    const renderNearby = async () => {
      const loadId = ++nearbyLoadId;
      const city = citySelect && citySelect.value ? citySelect.value : profileCity;
      const hint = $("#nearbyHint");
      if (hint) hint.textContent = city
        ? "Prestataires répertoriés à " + city + "."
        : "Choisissez une ville pour affiner les résultats.";
      if (!city) {
        renderCards("nearbyProviders", [], "Choisissez une ville pour découvrir les prestataires proches.");
        return;
      }
      renderCards("nearbyProviders", [], "Recherche des prestataires...");
      const result = await client.from("providers").select(providerFields).eq("city", city)
        .order("rating", { ascending: false, nullsFirst: false })
        .order("verified", { ascending: false })
        .order("completed_requests", { ascending: false })
        .limit(4);
      if (loadId !== nearbyLoadId) return;
      if (result.error) {
        console.warn("FasoService: impossible de charger les prestataires de cette ville", result.error.message);
        renderCards("nearbyProviders", [], "Impossible de charger les prestataires de cette ville.");
        return;
      }
      renderCards("nearbyProviders", result.data || [], "Aucun prestataire répertorié dans cette ville pour le moment.");
    };
    if (citySelect && !citySelect.dataset.bound) {
      citySelect.addEventListener("change", renderNearby);
      citySelect.dataset.bound = "true";
    }
    renderNearby();
  }

  function initInstall() {
    const button = $("#installAppBtn");
    if (!button) return;
    const isStandalone = () =>
      window.matchMedia("(display-mode: standalone)").matches ||
      window.matchMedia("(display-mode: fullscreen)").matches ||
      window.navigator.standalone === true;
    const markInstalled = () => {
      button.hidden = true;
      button.setAttribute("aria-hidden", "true");
      button.classList.remove("install-ready");
      button.removeAttribute("aria-label");
    };

    if (isStandalone()) {
      markInstalled();
      return;
    }

    window.addEventListener("appinstalled", markInstalled);
    window.addEventListener("beforeinstallprompt", event => {
      event.preventDefault();
      installPrompt = event;
      button.hidden = false;
      button.classList.add("install-ready");
      button.setAttribute("aria-label", "Installer FasoService sur cet appareil");
    });

    button.addEventListener("click", async () => {
      if (isStandalone()) {
        markInstalled();
        return;
      }
      if (installPrompt) {
        const promptEvent = installPrompt;
        installPrompt = null;
        promptEvent.prompt();
        const choice = await promptEvent.userChoice;
        button.classList.remove("install-ready");
        if (choice?.outcome === "accepted" || isStandalone()) markInstalled();
        return;
      }
      const isIOS = /iphone|ipad|ipod/i.test(window.navigator.userAgent);
      window.alert(isIOS
        ? "Pour installer FasoService sur iPhone ou iPad : appuyez sur Partager dans Safari, puis choisissez « Sur l’écran d’accueil »."
        : "Pour installer FasoService, ouvrez le menu de votre navigateur puis choisissez « Installer l’application » ou « Ajouter à l’écran d’accueil ».");
    });
  }

  function initServiceWorker() {
    if (!("serviceWorker" in navigator) || location.protocol === "file:") return;
    window.addEventListener("load", () => {
      navigator.serviceWorker.register("/sw.js").catch(error => console.warn("Service Worker indisponible", error));
    });
  }

  function initAccountTiles() {
    const account = $("#accountContent");
    if (!account || !window.MutationObserver) return;
    const apply = () => {
      const actions = account.lastElementChild;
      if (actions && actions.tagName === "DIV" && !actions.classList.contains("card") && actions.querySelector("button")) {
        actions.classList.add("account-actions-grid");
      }
    };
    new MutationObserver(apply).observe(account, { childList: true, subtree: true });
    apply();
  }

  function initReveal() {
    if (!("IntersectionObserver" in window)) return;
    const observer = new IntersectionObserver(entries => entries.forEach(entry => {
      if (entry.isIntersecting) {
        entry.target.classList.add("visible");
        observer.unobserve(entry.target);
      }
    }), { threshold: 0.08 });
    $$(".section").forEach(section => {
      section.classList.add("reveal");
      observer.observe(section);
    });
  }

  function init() {
    initTheme();
    initCarousel();
    initInstall();
    initServiceWorker();
    initAccountTiles();
    initReveal();
    ensureSkeletons();
    setTimeout(loadHomeCollections, 900);
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") setTimeout(loadHomeCollections, 250);
    });
    window.addEventListener("fasoservice:refresh-home", loadHomeCollections);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init, { once: true });
  } else {
    init();
  }
})();
