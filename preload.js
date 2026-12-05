// Préchargement de l'app de bureau : signale au site qu'il tourne dans l'app (seul accès au système : démarrer le live dans OBS)
// et réduit les pages publiques à l'écran de connexion seul (pas de landing dans l'app).
const { contextBridge, ipcRenderer } = require("electron");

// Version réelle de l'app, transmise par le processus principal (plus de numéro écrit en dur)
const arg = (name) => (process.argv.find((a) => a.startsWith(`--${name}=`)) || "").split("=")[1] || "";
contextBridge.exposeInMainWorld("carthagoDesktop", {
  version: arg("cd-version"),
  platform: process.platform, // « win32 » ou « darwin » : le bandeau de mise à jour du site propose le bon fichier
  platform: process.platform,
  // « Lancer mon live » : ouvre OBS si besoin et démarre le stream (le processus principal n'accepte que le site de l'agence)
  obs: {
    startStream: () => ipcRenderer.invoke("obs:start"),
    setPassword: (pw) => ipcRenderer.invoke("obs:password", String(pw || "")),
  },
});

const LOGIN = "https://carthagomanagement.fr/login?connexion=1";

// Sur /login : seul le panneau « Connexion » reste, centré sur un fond uni (clair ou sombre comme Windows)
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
@media (prefers-color-scheme: dark) {
  html.cd-login, html.cd-login body, html.cd-login .lt { background: #0C0C0E !important; }
  html.cd-login [role="dialog"][aria-label="Connexion"] { border-color: #232329 !important; box-shadow: 0 24px 64px -24px rgba(0, 0, 0, 0.8) !important; }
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

/* Surveillance de la page, limitée au strict nécessaire :
   - au plus une vérification par image affichée (au lieu d'une à chaque modification de la page) ;
   - dans l'espace connecté, elle s'arrête au bout de 4 s (avant, elle tournait en permanence et ralentissait le CRM) ;
   - elle reprend à chaque changement de page, signalé par le processus principal (plus de vérification toutes les 300 ms). */
let observer = null;
let stopTimer = null;
let queued = false;
const schedule = () => {
  if (queued) return;
  queued = true;
  requestAnimationFrame(() => {
    queued = false;
    tidy();
  });
};
function watch() {
  if (!document.body) return;
  tidy();
  if (!observer) observer = new MutationObserver(schedule);
  observer.disconnect();
  observer.observe(document.body, { childList: true, subtree: true });
  clearTimeout(stopTimer);
  const publicPage = () => location.pathname === "/" || location.pathname.startsWith("/login") || document.querySelector(".lt");
  const stop = () => {
    if (publicPage()) stopTimer = setTimeout(stop, 4000); // écran de connexion : on continue de surveiller
    else observer.disconnect();
  };
  stopTimer = setTimeout(stop, 4000);
}

window.addEventListener("DOMContentLoaded", () => {
  const style = document.createElement("style");
  style.textContent = CSS;
  document.head.appendChild(style);
  watch();
});
// Navigation interne du site (sans rechargement)
ipcRenderer.on("site:navigated", () => watch());
