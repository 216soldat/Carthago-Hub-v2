// Préchargement de l'app de bureau : signale au site qu'il tourne dans l'app (OBS : « Lancer mon live »), dépôt de fichiers par glisser-déposer,
// et réduit les pages publiques à l'écran de connexion seul (pas de landing dans l'app).
const { contextBridge, ipcRenderer } = require("electron");

// Version réelle de l'app, transmise par le processus principal (plus de numéro écrit en dur)
const arg = (name) => (process.argv.find((a) => a.startsWith(`--${name}=`)) || "").split("=")[1] || "";
contextBridge.exposeInMainWorld("carthagoDesktop", {
  version: arg("cd-version"),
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

/* Glisser-déposer : un fichier lâché sur un formulaire va dans son champ d'envoi de fichier (s'il n'y en a qu'un qui convient).
   Les zones de dépôt du CRM (et les champs fichier eux-mêmes) gardent la main : on n'agit que si personne ne l'a fait. */
const hasFiles = (e) => !!e.dataTransfer && Array.from(e.dataTransfer.types || []).includes("Files");
/** Le champ accepte-t-il ce fichier (attribut accept) ? */
function accepts(input, file) {
  const acc = (input.getAttribute("accept") || "").split(",").map((x) => x.trim().toLowerCase()).filter(Boolean);
  if (!acc.length) return true;
  const name = file.name.toLowerCase();
  const type = (file.type || "").toLowerCase();
  return acc.some((a) => (a.startsWith(".") ? name.endsWith(a) : a.endsWith("/*") ? type.startsWith(a.slice(0, -1)) : type === a));
}
/** Le champ fichier sans ambiguïté : le seul qui accepte ce fichier dans le formulaire (ou la fenêtre) sous le curseur.
    Jamais un champ ailleurs dans la page (ex. la photo d'un talent, envoyée dès qu'on la choisit). */
function dropInput(target, file) {
  const scope = target && target.closest("form, [role=dialog]");
  if (!scope) return null;
  const fits = Array.from(scope.querySelectorAll('input[type="file"]:not([disabled])')).filter((i) => accepts(i, file));
  return fits.length === 1 ? fits[0] : null;
}
function hint(text) {
  const d = document.createElement("div");
  d.textContent = text;
  d.setAttribute("role", "status");
  d.style.cssText =
    "position:fixed;left:50%;bottom:24px;transform:translateX(-50%);z-index:2147483647;padding:10px 14px;border-radius:8px;background:#18181C;color:#E4E4E7;border:1px solid #2E2E35;font:13px/1.3 'Segoe UI',system-ui,sans-serif;box-shadow:0 12px 32px -12px rgba(0,0,0,.6)";
  document.body.appendChild(d);
  setTimeout(() => d.remove(), 3000);
}
window.addEventListener("dragover", (e) => {
  if (!hasFiles(e) || e.defaultPrevented) return;
  e.preventDefault();
  e.dataTransfer.dropEffect = "copy";
});
window.addEventListener("drop", (e) => {
  if (!hasFiles(e) || e.defaultPrevented) return;
  const target = e.target instanceof Element ? e.target : null;
  if (target && target.closest('input[type="file"]')) return; // le champ fichier gère lui-même le dépôt
  e.preventDefault(); // jamais d'ouverture du fichier à la place du CRM
  const files = Array.from(e.dataTransfer.files || []);
  if (!files.length) return;
  const input = dropInput(target, files[0]);
  if (!input) return hint("Dépose le fichier sur le formulaire où l'envoyer, ou utilise son bouton d'envoi.");
  const dt = new DataTransfer();
  const added = input.multiple ? files.filter((f) => accepts(input, f)) : files.slice(0, 1);
  added.forEach((f) => dt.items.add(f));
  input.files = dt.files;
  input.dispatchEvent(new Event("input", { bubbles: true }));
  input.dispatchEvent(new Event("change", { bubbles: true }));
  hint(added.length > 1 ? `${added.length} fichiers ajoutés.` : files.length > 1 ? `« ${added[0].name} » ajouté (pas les autres : ce champ n'en prend qu'un ou pas ce type).` : `« ${added[0].name} » ajouté.`);
});
