// Préchargement de l'app de bureau : signale au site qu'il tourne dans l'app (aucun accès au système exposé)
// et réduit les pages publiques à l'écran de connexion seul (pas de landing dans l'app).
const { contextBridge } = require("electron");
contextBridge.exposeInMainWorld("carthagoDesktop", { version: "1.1.0", platform: process.platform });

const LOGIN = "https://carthagomanagement.fr/login?connexion=1";

// Sur /login : seul le panneau « Connexion » reste, centré sur un fond uni
const CSS = `
html.cd-login, html.cd-login body { background: #F8FAFC !important; overflow: hidden !important; }
html.cd-login .lt > :not([role="dialog"]) { display: none !important; }
html.cd-login .lt { min-height: 100vh !important; background: #F8FAFC !important; }
html.cd-login [role="dialog"][aria-label="Connexion"] {
  position: fixed !important; inset: 0 !important; margin: auto !important;
  width: min(460px, 92vw) !important; height: fit-content !important; max-height: 92vh !important;
  border-radius: 16px !important; transform: none !important; border: 1px solid #E2E8F0 !important;
  box-shadow: 0 24px 64px -24px rgba(15, 23, 42, 0.25) !important; animation: none !important;
}
html.cd-login .cd-hide { display: none !important; }
html.cd-landing body { visibility: hidden !important; }
`;

let reopen = null;
function tidy() {
  const html = document.documentElement;
  const landing = document.querySelector(".lt");
  const onLogin = location.pathname.startsWith("/login");
  html.classList.remove("cd-landing");
  if (!landing) {
    html.classList.remove("cd-login"); // espace connecté : rien à changer
    return;
  }
  if (!onLogin) {
    // Page publique (accueil, blog…) : direction la connexion
    html.classList.add("cd-landing");
    location.replace(LOGIN);
    return;
  }
  const dialog = document.querySelector('[role="dialog"][aria-label="Connexion"]');
  if (!dialog) {
    // Panneau fermé (Échap) : on le rouvre
    html.classList.add("cd-landing");
    if (!location.search.includes("connexion=1")) location.replace(LOGIN);
    else if (!reopen) reopen = setTimeout(() => !document.querySelector('[role="dialog"][aria-label="Connexion"]') && location.replace(LOGIN), 1500);
    return;
  }
  clearTimeout(reopen);
  reopen = null;
  html.classList.add("cd-login");
  dialog.querySelectorAll("button, a").forEach((b) => {
    if (b.textContent.trim() === "Fermer") b.classList.add("cd-hide");
  });
}

window.addEventListener("DOMContentLoaded", () => {
  const style = document.createElement("style");
  style.textContent = CSS;
  document.head.appendChild(style);
  tidy();
  // Navigation interne du site (sans rechargement) et ouverture/fermeture du panneau
  new MutationObserver(() => tidy()).observe(document.body, { childList: true, subtree: true });
  let last = location.href;
  setInterval(() => {
    if (location.href !== last) {
      last = location.href;
      tidy();
    }
  }, 300);
});
