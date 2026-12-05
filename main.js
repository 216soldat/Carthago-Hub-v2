// Carthago CRM : application de bureau Windows du CRM en ligne (CRM Talents et CRM Pro).
// Une fenêtre avec sa propre barre de titre (shell.html) et, en dessous, le site carthagomanagement.fr.
// Session gardée entre deux lancements, liens externes ouverts dans le navigateur, page hors ligne,
// une seule instance, icône près de l'heure, notifications Windows, mises à jour automatiques.
const {
  app, BrowserWindow, WebContentsView, Menu, Tray, Notification, shell, session, nativeTheme, net, screen,
  ipcMain, dialog, clipboard, nativeImage,
} = require("electron");
const path = require("node:path");
const fs = require("node:fs");
const { pathToFileURL } = require("node:url");
const obs = require("./obs");

const ORIGIN = "https://carthagomanagement.fr";
const START = `${ORIGIN}/login?connexion=1`;
const PARTITION = "persist:carthago";
const PROTOCOL = "carthago"; // liens carthago://chemin/de/la/page
const TB = 36; // hauteur de la barre de titre
const ICON = path.join(__dirname, "build", "icon.png");
const IS_MAC = process.platform === "darwin";
const IS_WIN = process.platform === "win32";
const TRAY_ICON = path.join(__dirname, "build", IS_WIN ? "icon.ico" : "icon.png");
// Mac : pas de mise à jour automatique (app non signée par Apple) ; le bandeau du CRM propose le nouveau .dmg
const MAC_DOWNLOAD = "https://github.com/216soldat/carthago-crm-releases/releases/latest/download/Carthago-CRM-Mac.dmg";
const OFFLINE = path.join(__dirname, "offline.html");
const OFFLINE_URL = pathToFileURL(OFFLINE).href;
const ZOOMS = [0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2];
// Raccourcis du clic droit sur l'icône de la barre des tâches (chemins du site)
const JUMP_PAGES = [{ title: "Accueil du CRM", page: "/login?connexion=1" }];

if (IS_WIN) app.setAppUserModelId("fr.carthagomanagement.crm"); // notifications Windows au nom de l'app
// En développement (npm start) : dossier de données à part, pour ne pas toucher à l'app installée
if (!app.isPackaged) app.setPath("userData", path.join(app.getPath("appData"), "Carthago CRM (dev)"));

/* ---------- Journal (dépannage) : %APPDATA%\Carthago CRM\journaux ---------- */
const LOG_DIR = () => path.join(app.getPath("userData"), "journaux");
function log(...parts) {
  try {
    fs.mkdirSync(LOG_DIR(), { recursive: true });
    const file = path.join(LOG_DIR(), "carthago-crm.log");
    try {
      if (fs.statSync(file).size > 1_000_000) fs.renameSync(file, path.join(LOG_DIR(), "carthago-crm.ancien.log"));
    } catch {}
    const line = parts.map((p) => (p instanceof Error ? p.stack : typeof p === "string" ? p : JSON.stringify(p))).join(" ");
    fs.appendFileSync(file, `[${new Date().toISOString()}] ${line}\n`);
  } catch {}
}
process.on("uncaughtException", (e) => log("Erreur", e));
process.on("unhandledRejection", (e) => log("Erreur", e));

/* ---------- Une seule fenêtre : relancer l'app ramène celle qui est ouverte ---------- */
const primary = app.requestSingleInstanceLock();
if (!primary) app.exit(0);

/* ---------- Préférences ---------- */
const PREFS = () => path.join(app.getPath("userData"), "preferences.json");
let prefs = { notifications: true, trayOnClose: true, trayHintShown: false, zoom: 1 };
try {
  prefs = { ...prefs, ...JSON.parse(fs.readFileSync(PREFS(), "utf8")) };
} catch {}
const savePrefs = () => {
  try {
    fs.writeFileSync(PREFS(), JSON.stringify(prefs));
  } catch {}
};

/* ---------- Position de la fenêtre et dernière page ---------- */
const STATE = () => path.join(app.getPath("userData"), "fenetre.json");
function loadState() {
  try {
    return JSON.parse(fs.readFileSync(STATE(), "utf8"));
  } catch {
    return { width: 1440, height: 900, maximized: true };
  }
}
let lastUrl = loadState().lastUrl || null;
function rememberPage(url) {
  try {
    const u = new URL(url);
    if (u.origin === ORIGIN && u.pathname !== "/" && !u.pathname.startsWith("/login") && !u.pathname.startsWith("/api/")) lastUrl = url;
  } catch {}
}

let win = null; // fenêtre (barre de titre)
let view = null; // le site, sous la barre de titre
let site = null; // view.webContents
let tray = null;
let quitting = false;
let pendingMaximize = false;
let siteReady = false;

function saveState() {
  if (!win || win.isDestroyed()) return;
  const b = win.getNormalBounds();
  try {
    fs.writeFileSync(STATE(), JSON.stringify({ ...b, maximized: win.isMaximized() || pendingMaximize, lastUrl }));
  } catch {}
}
// Enregistrée une fois le déplacement terminé, pas à chaque pixel
let saveTimer = null;
const saveStateSoon = () => {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveState, 600);
};

// Fenêtre fermée sur un écran débranché depuis : on la ramène sur un écran visible
function placement(s) {
  const width = s.width || 1440;
  const height = s.height || 900;
  if (s.x == null || s.y == null) return { width, height };
  const wa = screen.getDisplayMatching({ x: s.x, y: s.y, width, height }).workArea;
  const overlapX = Math.min(s.x + width, wa.x + wa.width) - Math.max(s.x, wa.x);
  const overlapY = Math.min(s.y + height, wa.y + wa.height) - Math.max(s.y, wa.y);
  const w = Math.min(width, wa.width);
  const h = Math.min(height, wa.height);
  if (overlapX < 120 || overlapY < 60) return { width: w, height: h }; // Windows la centre
  return { x: s.x, y: s.y, width: w, height: h };
}

const isInternal = (url) => {
  try {
    return new URL(url).origin === ORIGIN;
  } catch {
    return false;
  }
};
const toShell = (channel, data) => win && !win.isDestroyed() && win.webContents.send(`shell:${channel}`, data);
const fromShell = (e) => win && !win.isDestroyed() && e.sender === win.webContents;

/* ---------- Notifications ---------- */
const liveNotes = new Set(); // gardées en mémoire, sinon le clic est perdu
function notify(title, body, onClick) {
  if (!Notification.isSupported()) return;
  const note = new Notification({ title, body, icon: ICON });
  liveNotes.add(note);
  const drop = () => liveNotes.delete(note);
  note.on("click", () => {
    drop();
    onClick ? onClick() : showWindow();
  });
  note.on("close", drop);
  setTimeout(drop, 10 * 60 * 1000);
  note.show();
}

function showWindow() {
  if (!win) createWindow();
  if (win.isMinimized()) win.restore();
  if (!win.isVisible()) {
    if (pendingMaximize) {
      pendingMaximize = false;
      win.maximize();
    }
    win.show();
  }
  win.focus();
}

function openPage(url) {
  showWindow();
  if (site && url) site.loadURL(url);
}

/* ---------- Cloche du CRM : notifications Windows + pastille sur l'icône ----------
   Une app de bureau n'a pas de service de push : l'app relève elle-même la cloche du compte connecté
   (/api/push/latest, avec la session de l'app) toutes les 30 s. */
let lastSeen = null; // signature de la dernière notification connue (null = pas encore relevée)
let lastCount = 0;
let unread = 0;
let polling = false;

function setUnread(count) {
  if (count === unread) return;
  unread = count;
  if (tray) tray.setToolTip(count ? `Carthago CRM · ${count} notification${count > 1 ? "s" : ""} non lue${count > 1 ? "s" : ""}` : "Carthago CRM");
  if (!win || win.isDestroyed()) return;
  if (IS_MAC) return app.dock && app.dock.setBadge(count > 0 ? String(count) : "");
  if (count > 0) toShell("make-badge", count); // la barre de titre dessine la pastille et la renvoie
  else win.setOverlayIcon(null, "");
}

async function pollBell() {
  if (polling) return;
  polling = true;
  try {
    const res = await session.fromPartition(PARTITION).fetch(`${ORIGIN}/api/push/latest`, { cache: "no-store" });
    if (!res.ok) return setUnread(0); // pas connecté : rien à afficher
    const n = await res.json();
    const count = Number(n && n.count) || 0;
    setUnread(count);
    if (!count) {
      lastSeen = "";
      lastCount = 0;
      return;
    }
    const sig = `${n.title}|${n.body}|${n.url}`;
    const first = lastSeen === null;
    const previous = lastCount;
    lastCount = count;
    if (sig === lastSeen) return;
    lastSeen = sig;
    if (first) return; // au lancement : on ne ressort pas l'ancienne notification
    if (!prefs.notifications) return;
    if (win && win.isVisible() && win.isFocused()) return; // déjà sous les yeux : la cloche du site suffit
    const others = count - previous - 1;
    const body = (n.body || "Du nouveau dans ton espace.") + (others > 0 ? `\n+ ${others} autre${others > 1 ? "s" : ""} notification${others > 1 ? "s" : ""}` : "");
    notify(n.title || "Carthago CRM", body, () => openPage(n.url && n.url.startsWith("/") ? ORIGIN + n.url : null));
    if (win && !win.isFocused()) win.flashFrame(true);
  } catch {
    // réseau coupé ou session expirée : on réessaie au prochain tour
  } finally {
    polling = false;
  }
}

/* ---------- Liens carthago:// , adresses du site et raccourcis ---------- */
function urlFromArgs(argv) {
  for (const a of argv || []) {
    let url = null;
    if (a.toLowerCase().startsWith(`${PROTOCOL}://`)) url = `${ORIGIN}/${a.slice(PROTOCOL.length + 3).replace(/^open\/?/i, "").replace(/^\/+/, "")}`;
    else if (a.startsWith(`${ORIGIN}/`)) url = a;
    else if (a.startsWith("--page=/")) url = ORIGIN + a.slice(7);
    else if (a === "--lien-copie") url = clipboardLink();
    if (url && isInternal(url)) return url;
  }
  return null;
}
function clipboardLink() {
  const t = clipboard.readText().trim();
  if (/\s/.test(t)) return null;
  if (t.startsWith(`${ORIGIN}/`)) return t;
  if (t.toLowerCase().startsWith(`${PROTOCOL}://`)) return urlFromArgs([t]);
  return null;
}

/* ---------- Zoom (gardé d'un lancement à l'autre) ---------- */
function setZoom(z) {
  prefs.zoom = z;
  savePrefs();
  if (site) site.setZoomFactor(z);
  toShell("zoom", Math.round(z * 100));
}
function stepZoom(dir) {
  const cur = prefs.zoom || 1;
  const next = dir > 0 ? ZOOMS.find((z) => z > cur + 0.001) : [...ZOOMS].reverse().find((z) => z < cur - 0.001);
  if (next) setZoom(next);
}

/* ---------- Recherche dans la page ---------- */
let findOpen = false;
let lastFind = "";
async function openFind() {
  if (!site) return;
  findOpen = true;
  let selected = "";
  try {
    selected = String(await site.executeJavaScript("String(getSelection())", true)).trim();
  } catch {}
  toShell("find-open", selected && !selected.includes("\n") && selected.length < 120 ? selected : "");
  win.webContents.focus();
}
function closeFind() {
  if (!findOpen) return;
  findOpen = false;
  toShell("find-close");
}

/* ---------- Impression et PDF ---------- */
function printPage() {
  if (!site) return;
  site.print({ printBackground: true }, (ok, reason) => !ok && reason !== "cancelled" && log("Impression", reason));
}
async function savePdf() {
  if (!site) return;
  const name = (site.getTitle() || "Carthago CRM").replace(/[\\/:*?"<>|]+/g, " ").trim().slice(0, 80) || "Carthago CRM";
  const r = await dialog.showSaveDialog(win, {
    title: "Enregistrer la page en PDF",
    defaultPath: path.join(app.getPath("documents"), `${name}.pdf`),
    filters: [{ name: "Document PDF", extensions: ["pdf"] }],
  });
  if (r.canceled || !r.filePath) return;
  try {
    fs.writeFileSync(r.filePath, await site.printToPDF({ printBackground: true, pageSize: "A4" }));
    notify("PDF enregistré", path.basename(r.filePath), () => shell.openPath(r.filePath));
  } catch (e) {
    log("PDF", e);
    dialog.showErrorBox("Carthago CRM", "Le PDF n'a pas pu être enregistré.");
  }
}

/* ---------- Téléchargements : directement dans Téléchargements ---------- */
let lastDownload = null;
function uniquePath(dir, filename) {
  const clean = (filename || "fichier").replace(/[\\/:*?"<>|]+/g, "_");
  const ext = path.extname(clean);
  const base = path.basename(clean, ext);
  let file = path.join(dir, clean);
  for (let i = 1; fs.existsSync(file); i++) file = path.join(dir, `${base} (${i})${ext}`);
  return file;
}
function handleDownload(_e, item) {
  const file = uniquePath(app.getPath("downloads"), item.getFilename());
  item.setSavePath(file);
  const name = path.basename(file);
  item.on("updated", (_ev, state) => {
    const total = item.getTotalBytes();
    const pct = total ? Math.round((item.getReceivedBytes() / total) * 100) : null;
    toShell("download", { name, state: state === "interrupted" ? "interrupted" : "progressing", percent: pct });
    if (win && !win.isDestroyed()) win.setProgressBar(total ? item.getReceivedBytes() / total : 2);
  });
  item.once("done", (_ev, state) => {
    if (win && !win.isDestroyed()) win.setProgressBar(-1);
    toShell("download", { name, state });
    if (state === "completed") {
      lastDownload = file;
      if (!win || !win.isFocused()) notify("Téléchargement terminé", name, () => shell.openPath(file));
    } else log("Téléchargement", state, name);
  });
}

/* ---------- Menus ---------- */
function launchAtLogin() {
  return app.getLoginItemSettings({ args: ["--hidden"] }).openAtLogin;
}
function settingsItems() {
  return [
    { label: "Notifications Windows", type: "checkbox", checked: prefs.notifications, click: (i) => ((prefs.notifications = i.checked), savePrefs()) },
    { label: "Lancer au démarrage de Windows", type: "checkbox", checked: launchAtLogin(), enabled: app.isPackaged, click: (i) => app.setLoginItemSettings({ openAtLogin: i.checked, args: ["--hidden"] }) },
    {
      label: "Garder l'app près de l'heure à la fermeture",
      type: "checkbox",
      checked: prefs.trayOnClose,
      click: (i) => ((prefs.trayOnClose = i.checked), savePrefs(), refreshTray()),
    },
    { type: "separator" },
    { label: "Tester une notification", click: () => notify("Carthago CRM", "Les notifications fonctionnent.") },
  ];
}
function appMenu() {
  const link = clipboardLink();
  const url = site ? site.getURL() : "";
  return Menu.buildFromTemplate([
    { label: "Accueil", accelerator: "Alt+Home", registerAccelerator: false, click: () => site && site.loadURL(START) },
    { label: "Ouvrir le lien Carthago copié", enabled: !!link, click: () => link && site.loadURL(link) },
    { label: "Copier le lien de cette page", enabled: isInternal(url), click: () => clipboard.writeText(url) },
    { label: "Ouvrir dans le navigateur", click: () => shell.openExternal(isInternal(url) ? url : START) },
    { type: "separator" },
    { label: "Rechercher dans la page", accelerator: "CmdOrCtrl+F", registerAccelerator: false, click: openFind },
    { label: "Imprimer…", accelerator: "CmdOrCtrl+P", registerAccelerator: false, click: printPage },
    { label: "Enregistrer la page en PDF…", accelerator: "CmdOrCtrl+Shift+P", registerAccelerator: false, click: savePdf },
    { type: "separator" },
    {
      label: "Affichage",
      submenu: [
        { label: "Recharger", accelerator: "F5", registerAccelerator: false, click: () => site && site.reload() },
        { label: "Forcer le rechargement", accelerator: "CmdOrCtrl+F5", registerAccelerator: false, click: () => site && site.reloadIgnoringCache() },
        { type: "separator" },
        { label: "Zoom avant", accelerator: "CmdOrCtrl+Plus", registerAccelerator: false, click: () => stepZoom(1) },
        { label: "Zoom arrière", accelerator: "CmdOrCtrl+-", registerAccelerator: false, click: () => stepZoom(-1) },
        { label: "Taille normale", accelerator: "CmdOrCtrl+0", registerAccelerator: false, click: () => setZoom(1) },
        { type: "separator" },
        { label: "Plein écran", accelerator: "F11", registerAccelerator: false, click: () => win.setFullScreen(!win.isFullScreen()) },
      ],
    },
    { label: "Paramètres", submenu: settingsItems() },
    {
      label: "Aide",
      submenu: [
        updateReady
          ? { label: `Redémarrer pour installer la version ${updateReady}`, click: installUpdate }
          : { label: "Rechercher les mises à jour", click: () => checkUpdates(true) },
        { label: "Ouvrir le dossier des journaux", click: () => (fs.mkdirSync(LOG_DIR(), { recursive: true }), shell.openPath(LOG_DIR())) },
        { label: "Outils de développement", accelerator: "CmdOrCtrl+Shift+I", registerAccelerator: false, click: () => site && site.openDevTools({ mode: "detach" }) },
        { type: "separator" },
        { label: "À propos de Carthago CRM", click: about },
      ],
    },
    { type: "separator" },
    { label: "Quitter", accelerator: "CmdOrCtrl+Q", registerAccelerator: false, click: quit },
  ]);
}
function trayMenu() {
  return Menu.buildFromTemplate([
    { label: "Ouvrir Carthago CRM", click: showWindow },
    { type: "separator" },
    ...settingsItems(),
    { type: "separator" },
    { label: "Quitter", click: quit },
  ]);
}
function refreshTray() {
  if (!tray) {
    tray = new Tray(fs.existsSync(TRAY_ICON) && IS_WIN ? TRAY_ICON : nativeImage.createFromPath(ICON).resize({ width: 16, height: 16 }));
    tray.setToolTip("Carthago CRM");
    tray.on("click", showWindow);
  }
  tray.setContextMenu(trayMenu());
}
function quit() {
  quitting = true;
  app.quit();
}
async function about() {
  const r = await dialog.showMessageBox(win, {
    type: "none",
    icon: nativeImage.createFromPath(ICON).resize({ width: 64, height: 64 }),
    title: "À propos de Carthago CRM",
    message: "Carthago CRM",
    detail: `Version ${app.getVersion()}\nElectron ${process.versions.electron} · Chromium ${process.versions.chrome}\n\n© Carthago Management`,
    buttons: ["Fermer", "Rechercher les mises à jour"],
    defaultId: 0,
    cancelId: 0,
  });
  if (r.response === 1) checkUpdates(true);
}

/* ---------- Clic droit ---------- */
function contextMenu(wc, p) {
  const items = [];
  const sep = () => items.length && items[items.length - 1].type !== "separator" && items.push({ type: "separator" });
  if (p.misspelledWord) {
    p.dictionarySuggestions.slice(0, 5).forEach((s) => items.push({ label: s, click: () => wc.replaceMisspelling(s) }));
    if (!p.dictionarySuggestions.length) items.push({ label: "Aucune suggestion", enabled: false });
    items.push({ label: "Ajouter au dictionnaire", click: () => wc.session.addWordToSpellCheckerDictionary(p.misspelledWord) });
    sep();
  }
  if (p.linkURL && !p.linkURL.startsWith("javascript:")) {
    if (isInternal(p.linkURL)) items.push({ label: "Ouvrir dans le navigateur", click: () => shell.openExternal(p.linkURL) });
    else items.push({ label: "Ouvrir le lien", click: () => shell.openExternal(p.linkURL) });
    items.push({ label: p.linkURL.startsWith("mailto:") ? "Copier l'adresse e-mail" : "Copier l'adresse du lien", click: () => clipboard.writeText(p.linkURL.replace(/^mailto:/, "")) });
    sep();
  }
  if (p.mediaType === "image" && p.srcURL) {
    items.push({ label: "Copier l'image", click: () => wc.copyImageAt(p.x, p.y) });
    items.push({ label: "Enregistrer l'image", click: () => wc.downloadURL(p.srcURL) });
    sep();
  }
  const f = p.editFlags;
  if (p.isEditable) {
    items.push(
      { label: "Annuler", role: "undo", enabled: f.canUndo },
      { label: "Rétablir", role: "redo", enabled: f.canRedo },
      { type: "separator" },
      { label: "Couper", role: "cut", enabled: f.canCut },
      { label: "Copier", role: "copy", enabled: f.canCopy },
      { label: "Coller", role: "paste", enabled: f.canPaste },
      { label: "Coller sans mise en forme", role: "pasteAndMatchStyle", enabled: f.canPaste },
      { label: "Tout sélectionner", role: "selectAll", enabled: f.canSelectAll }
    );
  } else if (p.selectionText && p.selectionText.trim()) {
    items.push({ label: "Copier", role: "copy" });
    if (wc === site) items.push({ label: `Rechercher « ${p.selectionText.trim().slice(0, 24)}${p.selectionText.trim().length > 24 ? "…" : ""} » dans la page`, click: openFind });
  }
  if (wc === site && !p.isEditable) {
    sep();
    items.push(
      { label: "Précédent", enabled: site.navigationHistory.canGoBack(), click: () => site.navigationHistory.goBack() },
      { label: "Recharger", click: () => site.reload() },
      { label: "Imprimer…", click: printPage },
      { label: "Copier le lien de cette page", enabled: isInternal(site.getURL()), click: () => clipboard.writeText(site.getURL()) }
    );
  }
  if (items.length) Menu.buildFromTemplate(items).popup({ window: BrowserWindow.fromWebContents(wc) || win });
}

/* ---------- Raccourcis clavier (barre de titre et site) ---------- */
function onKey(e, input) {
  if (input.type !== "keyDown") return;
  const ctrl = input.control || input.meta;
  const k = (input.key || "").toLowerCase();
  let act = null;
  if (ctrl && !input.shift && k === "f") act = openFind;
  else if (ctrl && input.shift && k === "p") act = savePdf;
  else if (ctrl && !input.shift && k === "p") act = printPage;
  else if (k === "f5" || (ctrl && k === "r")) act = () => (ctrl || input.shift ? site.reloadIgnoringCache() : site.reload());
  else if (ctrl && (k === "+" || k === "=" || k === "add")) act = () => stepZoom(1);
  else if (ctrl && (k === "-" || k === "subtract")) act = () => stepZoom(-1);
  else if (ctrl && (k === "0" || k === "à") && !input.shift) act = () => setZoom(1);
  else if (input.alt && k === "arrowleft") act = () => site.navigationHistory.goBack();
  else if (input.alt && k === "arrowright") act = () => site.navigationHistory.goForward();
  else if (input.alt && k === "home") act = () => site.loadURL(START);
  else if (k === "f11") act = () => win.setFullScreen(!win.isFullScreen());
  else if (ctrl && k === "q") act = quit;
  else if (ctrl && input.shift && k === "i") act = () => site.openDevTools({ mode: "detach" });
  else if (findOpen && k === "escape") act = closeFind;
  else if (findOpen && lastFind && (k === "f3" || (ctrl && k === "g"))) act = () => site.findInPage(lastFind, { forward: !input.shift, findNext: false });
  if (act) {
    e.preventDefault();
    act();
  }
}

/* ---------- Protections communes à toutes les pages du site (fenêtre et popups) ---------- */
function guard(wc) {
  // Liens vers d'autres sites (Twitch, mailto:, tel:, discord:, documents…) : navigateur ou application par défaut
  wc.setWindowOpenHandler(({ url }) => {
    if (isInternal(url)) return { action: "allow", overrideBrowserWindowOptions: { icon: ICON, autoHideMenuBar: true, backgroundColor: "#F8FAFC" } };
    if (/^(https?|mailto|tel|discord):/i.test(url)) shell.openExternal(url);
    return { action: "deny" };
  });
  wc.on("will-navigate", (e, url) => {
    if (url.startsWith(OFFLINE_URL)) return; // page hors ligne
    if (!isInternal(url)) {
      e.preventDefault();
      if (/^(https?|mailto|tel|discord):/i.test(url)) shell.openExternal(url);
    }
  });
  wc.on("context-menu", (_e, p) => contextMenu(wc, p));
  wc.on("did-create-window", (child) => guard(child.webContents));
  // Saisie en cours non enregistrée : on demande avant de quitter la page
  wc.on("will-prevent-unload", (e) => {
    const choice = dialog.showMessageBoxSync(BrowserWindow.fromWebContents(wc) || win, {
      type: "question",
      title: "Carthago CRM",
      message: "Quitter cette page ?",
      detail: "Les modifications que tu as faites ne seront peut-être pas enregistrées.",
      buttons: ["Quitter la page", "Rester sur la page"],
      defaultId: 1,
      cancelId: 1,
    });
    if (choice === 0) e.preventDefault();
  });
}

function showOffline(target) {
  site.loadFile(OFFLINE, { query: { retour: target || START } });
}

function pushState() {
  if (!site || site.isDestroyed()) return;
  toShell("state", {
    title: site.getURL().startsWith("file:") ? "Hors ligne" : site.getTitle(),
    canBack: site.navigationHistory.canGoBack(),
    canForward: site.navigationHistory.canGoForward(),
    loading: site.isLoading(),
    online: net.isOnline(),
  });
}

function layout() {
  if (!win || !view) return;
  const { width, height } = win.getContentBounds();
  const top = win.isFullScreen() ? 0 : TB;
  view.setBounds({ x: 0, y: top, width, height: Math.max(0, height - top) });
}

function revealSite() {
  if (siteReady) return;
  siteReady = true;
  view.setVisible(true);
  toShell("ready");
}

function createWindow({ hidden = false } = {}) {
  const s = loadState();
  win = new BrowserWindow({
    ...placement(s),
    minWidth: 1024,
    minHeight: 640,
    title: "Carthago CRM",
    icon: ICON,
    backgroundColor: "#0C0C0E",
    show: false,
    ...(IS_MAC
      ? { titleBarStyle: "hiddenInset", trafficLightPosition: { x: 12, y: 11 } }
      : { titleBarStyle: "hidden", titleBarOverlay: { color: "#0C0C0E", symbolColor: "#E4E4E7", height: TB } }),
    webPreferences: { preload: path.join(__dirname, "shell-preload.js"), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false },
  });
  win.loadFile(path.join(__dirname, "shell.html"));
  win.webContents.on("before-input-event", onKey);
  win.webContents.on("context-menu", (_e, p) => p.isEditable && contextMenu(win.webContents, p));
  win.webContents.on("will-navigate", (e) => e.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("did-finish-load", () => {
    // La barre de titre peut finir de charger après le site : on lui redonne l'état
    pushState();
    toShell("zoom", Math.round((prefs.zoom || 1) * 100));
    if (siteReady) toShell("ready");
    if (unread) toShell("make-badge", unread);
    if (updateState) toShell("update", updateState);
  });

  view = new WebContentsView({
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      partition: PARTITION, // la connexion reste active d'un lancement à l'autre
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      spellcheck: true,
      additionalArguments: [`--cd-version=${app.getVersion()}`],
    },
  });
  view.setBackgroundColor(nativeTheme.shouldUseDarkColors ? "#0C0C0E" : "#F8FAFC");
  view.setVisible(false); // l'écran de chargement reste visible tant que le CRM n'est pas prêt
  win.contentView.addChildView(view);
  site = view.webContents;
  siteReady = false;
  layout();

  pendingMaximize = !!s.maximized;
  win.once("ready-to-show", () => {
    if (hidden) return; // lancé au démarrage de Windows : reste près de l'heure
    if (pendingMaximize) {
      pendingMaximize = false;
      win.maximize();
    }
    win.show();
  });
  ["resize", "maximize", "unmaximize"].forEach((ev) => win.on(ev, () => (layout(), saveStateSoon())));
  win.on("move", saveStateSoon);
  ["enter-full-screen", "leave-full-screen"].forEach((ev) =>
    win.on(ev, () => {
      layout();
      toShell("fullscreen", win.isFullScreen());
    })
  );
  win.on("focus", () => {
    win.flashFrame(false);
    setTimeout(pollBell, 1500); // pastille à jour après lecture des notifications
    if (Date.now() - lastUpdateCheck > 30 * 60 * 1000) checkUpdates(false); // retour sur l'app : nouvelle version ?
  });
  win.on("close", (e) => {
    saveState();
    if (!quitting && prefs.trayOnClose && tray) {
      e.preventDefault();
      win.hide();
      if (!prefs.trayHintShown) {
        prefs.trayHintShown = true;
        savePrefs();
        notify("Carthago CRM reste ouvert", "Tu continues de recevoir les notifications. Pour quitter : clic droit sur l'icône près de l'heure, puis Quitter.");
      }
    }
  });
  win.on("closed", () => {
    win = null;
    view = null;
    site = null;
  });

  guard(site);
  site.on("before-input-event", onKey);
  site.on("did-navigate", (_e, url) => {
    rememberPage(url);
    closeFind();
    pushState();
  });
  site.on("did-navigate-in-page", (_e, url, isMain) => {
    if (!isMain) return;
    rememberPage(url);
    site.send("site:navigated");
    pushState();
  });
  ["did-start-loading", "did-stop-loading", "page-title-updated"].forEach((ev) => site.on(ev, pushState));
  site.on("dom-ready", () => setTimeout(revealSite, 120));
  site.on("did-finish-load", () => site.setZoomFactor(prefs.zoom || 1));
  site.on("zoom-changed", (_e, dir) => stepZoom(dir === "in" ? 1 : -1)); // Ctrl + molette
  site.on("found-in-page", (_e, r) => toShell("find-result", { active: r.activeMatchOrdinal, matches: r.matches }));
  setTimeout(() => view && revealSite(), 12000); // jamais bloqué sur l'écran de chargement

  // Pas de réseau et page jamais ouverte : page hors ligne, qui réessaie toute seule.
  // Les pages déjà consultées sont servies par le site lui-même (consultation hors ligne).
  site.on("did-fail-load", (_e, code, desc, url, isMain) => {
    if (!isMain || code === -3 || url.startsWith("file://")) return;
    log("Chargement impossible", code, desc, url);
    if (lastUrl && url !== lastUrl && !net.isOnline()) return site.loadURL(lastUrl);
    showOffline(url);
  });

  // Page plantée : rechargée toute seule (sauf si elle replante en boucle)
  let crashes = [];
  site.on("render-process-gone", (_e, d) => {
    log("Page arrêtée", d.reason, d.exitCode);
    if (d.reason === "clean-exit" || !site) return;
    crashes = crashes.filter((t) => Date.now() - t < 60000).concat(Date.now());
    if (crashes.length <= 3) return setTimeout(() => site && site.loadURL(lastUrl || START), 500);
    dialog.showErrorBox("Carthago CRM", "Le CRM s'est arrêté plusieurs fois de suite. Ferme l'app puis rouvre-la. Si ça continue, envoie le dossier des journaux (menu ≡ > Aide).");
  });
  site.on("unresponsive", async () => {
    log("Page figée");
    const r = await dialog.showMessageBox(win, {
      type: "warning",
      title: "Carthago CRM",
      message: "Le CRM ne répond plus.",
      detail: "Tu peux attendre qu'il reprenne ou recharger la page (une saisie en cours peut être perdue).",
      buttons: ["Attendre", "Recharger la page"],
      defaultId: 0,
      cancelId: 0,
    });
    if (r.response === 1 && site) {
      site.forcefullyCrashRenderer();
      site.reload();
    }
  });

  const target = urlFromArgs(process.argv) || (!net.isOnline() && lastUrl ? lastUrl : START);
  site.loadURL(target);
}

/* ---------- Échanges avec la barre de titre ---------- */
/* ---------- OBS : « Lancer mon live » du portail ---------- */
// Seulement depuis le site de l'agence affiché dans l'app (jamais depuis une autre page)
const fromSite = (e) => site && !site.isDestroyed() && e.sender === site && isInternal(site.getURL());
ipcMain.handle("obs:start", async (e) => (fromSite(e) ? obs.startStream() : { ok: false, message: "Refusé" }));
ipcMain.handle("obs:password", async (e, pw) => {
  if (!fromSite(e)) return false;
  obs.setPassword(typeof pw === "string" ? pw : "");
  return true;
});

ipcMain.on("shell:nav", (e, action) => {
  if (!fromShell(e) || !site) return;
  if (action === "back") site.navigationHistory.goBack();
  else if (action === "forward") site.navigationHistory.goForward();
  else if (action === "reload") site.getURL().startsWith("file:") ? site.loadURL(lastUrl || START) : site.reload();
  else if (action === "home") site.loadURL(START);
});
ipcMain.on("shell:menu", (e, pos) => {
  if (!fromShell(e)) return;
  appMenu().popup({ window: win, x: Number(pos && pos.x) || 0, y: Number(pos && pos.y) || TB });
});
ipcMain.on("shell:find", (e, d) => {
  if (!fromShell(e) || !site) return;
  if (!d || typeof d.text !== "string" || !d.text) {
    findOpen = !!d;
    return site.stopFindInPage("clearSelection");
  }
  findOpen = true;
  lastFind = d.text.slice(0, 200);
  site.findInPage(lastFind, { forward: d.forward !== false, findNext: !d.again });
});
ipcMain.on("shell:focus-site", (e) => fromShell(e) && site && site.focus());
ipcMain.on("shell:zoom", (e) => fromShell(e) && setZoom(1));
ipcMain.on("shell:update", (e, action) => fromShell(e) && action === "install" && updateReady && installUpdate());
ipcMain.on("shell:download", (e, action) => {
  if (!fromShell(e) || !lastDownload || !fs.existsSync(lastDownload)) return;
  if (action === "folder") shell.showItemInFolder(lastDownload);
  else shell.openPath(lastDownload);
});
ipcMain.on("shell:badge", (e, d) => {
  if (!IS_WIN || !fromShell(e) || !d || d.count !== unread || typeof d.image !== "string" || !d.image.startsWith("data:image/png;base64,")) return;
  win.setOverlayIcon(nativeImage.createFromDataURL(d.image), `${d.count} notification${d.count > 1 ? "s" : ""} non lue${d.count > 1 ? "s" : ""}`);
});

/* ---------- Mises à jour automatiques ---------- */
let updateReady = null;
let autoUpdater = null;
let updateState = null; // affiché dans la barre de titre : { state: "downloading" | "ready", version, percent? }
let lastUpdateCheck = 0;
const showUpdate = (s) => {
  updateState = s;
  toShell("update", s);
};
function setupUpdates() {
  if (!app.isPackaged || !IS_WIN) return;
  try {
    ({ autoUpdater } = require("electron-updater"));
  } catch (e) {
    return log("Mises à jour indisponibles", e);
  }
  autoUpdater.logger = { info: (m) => log("MAJ", m), warn: (m) => log("MAJ", m), error: (m) => log("MAJ erreur", m), debug: () => {} };
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.on("update-available", (info) => showUpdate({ state: "downloading", version: info.version }));
  autoUpdater.on("download-progress", (p) => updateState && updateState.state === "downloading" && showUpdate({ ...updateState, percent: Math.round(p.percent) }));
  autoUpdater.on("update-downloaded", (info) => {
    updateReady = info.version;
    showUpdate({ state: "ready", version: info.version });
    notify("Mise à jour prête", `La version ${info.version} s'installera à la fermeture de l'app. Clique ici pour redémarrer maintenant.`, installUpdate);
  });
  autoUpdater.on("error", (e) => log("MAJ erreur", e));
  setTimeout(() => checkUpdates(false), 15000);
  setInterval(() => checkUpdates(false), 30 * 60 * 1000);
}
function installUpdate() {
  if (!autoUpdater) return;
  quitting = true;
  autoUpdater.quitAndInstall(false, true);
}
async function checkUpdates(manual) {
  const say = (message) => manual && dialog.showMessageBox(win, { type: "info", title: "Mises à jour", message, buttons: ["OK"] });
  if (IS_MAC && manual) {
    const r = await dialog.showMessageBox(win, { type: "info", title: "Mises à jour", message: `Tu as la version ${app.getVersion()}.`, detail: "Sur Mac, la mise à jour se fait à la main : télécharge le dernier fichier .dmg, puis glisse l'app dans Applications (remplacer).", buttons: ["Télécharger la dernière version", "Fermer"], defaultId: 0, cancelId: 1 });
    if (r.response === 0) shell.openExternal(MAC_DOWNLOAD);
    return;
  }
  if (!autoUpdater) return say(app.isPackaged ? "Les mises à jour ne sont pas disponibles." : "Les mises à jour ne fonctionnent que dans l'app installée.");
  if (updateReady) return manual ? installUpdate() : undefined;
  lastUpdateCheck = Date.now();
  try {
    const r = await autoUpdater.checkForUpdates();
    if (r && r.isUpdateAvailable) say(`La version ${r.updateInfo.version} est en cours de téléchargement. Tu seras prévenu quand elle sera prête.`);
    else say(`Tu as la dernière version (${app.getVersion()}).`);
  } catch (e) {
    log("MAJ erreur", e);
    say("Impossible de vérifier les mises à jour pour l'instant. Réessaie plus tard.");
  }
}

/* ---------- Ménage après une mise à jour ---------- */
// Une fois par version : anciens installateurs mis à la corbeille (Téléchargements, Bureau), raccourci en double
// du menu Démarrer (installation « pour tous » + ancien raccourci perso), copies de l'installateur gardées par la mise à jour.
const older = (a, b) => {
  const x = a.split(".").map(Number);
  const y = b.split(".").map(Number);
  for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) < (y[i] || 0);
  return false;
};
async function cleanupOldVersions() {
  if (!app.isPackaged || !IS_WIN) return;
  const current = app.getVersion();
  if (prefs.cleanedFor === current) return;
  const trashed = [];
  const trash = async (p) => {
    try {
      if (fs.existsSync(p)) {
        await shell.trashItem(p);
        trashed.push(path.basename(p));
      }
    } catch (e) {
      log("Ménage", p, e);
    }
  };
  // Anciens installateurs : « Carthago-CRM-Setup-1.4.0.exe » (et .blockmap) d'une version antérieure ou égale, « Installer Carthago CRM*.exe »
  for (const dir of [app.getPath("downloads"), app.getPath("desktop")]) {
    let names = [];
    try {
      names = fs.readdirSync(dir);
    } catch {
      continue;
    }
    for (const n of names) {
      const m = n.match(/^Carthago-CRM-Setup-(\d+\.\d+\.\d+)(?: \(\d+\))?\.exe(\.blockmap)?$/i);
      if ((m && !older(current, m[1])) || /^Installer Carthago CRM.*\.exe$/i.test(n)) await trash(path.join(dir, n));
    }
  }
  // Raccourci perso en double quand l'app est installée pour tous les utilisateurs
  const perUser = path.join(app.getPath("appData"), "Microsoft", "Windows", "Start Menu", "Programs", "Carthago CRM.lnk");
  const allUsers = path.join(process.env.ProgramData || "C:\\ProgramData", "Microsoft", "Windows", "Start Menu", "Programs", "Carthago CRM.lnk");
  if (fs.existsSync(allUsers)) await trash(perUser);
  // Installateur gardé par la mise à jour automatique (déjà installé)
  const cache = path.join(process.env.LOCALAPPDATA || path.join(app.getPath("home"), "AppData", "Local"), "carthago-crm-updater", "pending");
  try {
    for (const n of fs.readdirSync(cache)) {
      const m = n.match(/Setup-(\d+\.\d+\.\d+)\.exe$/);
      if (m && !older(current, m[1])) fs.rmSync(path.join(cache, n), { force: true });
    }
  } catch {}
  prefs.cleanedFor = current;
  savePrefs();
  if (trashed.length) log("Ménage après mise à jour", trashed.join(", "));
}

/* ---------- Démarrage ---------- */
app.on("second-instance", (_e, argv) => {
  const url = urlFromArgs(argv);
  url ? openPage(url) : showWindow();
});

app.whenReady().then(() => {
  if (!primary) return;
  if (app.isPackaged) app.setAsDefaultProtocolClient(PROTOCOL);
  // Windows : menu ≡ dans la barre de titre, raccourcis gérés par onKey. Mac : menu système minimal (Cmd+C/V/Q…)
  Menu.setApplicationMenu(IS_MAC ? Menu.buildFromTemplate([{ role: "appMenu" }, { role: "editMenu" }, { role: "windowMenu" }]) : null);

  const ses = session.fromPartition(PARTITION);
  // Notifications du CRM autorisées ; le reste (caméra, micro, géolocalisation…) refusé
  ses.setPermissionRequestHandler((wc, permission, cb, details) => {
    cb(isInternal((details && details.requestingUrl) || wc.getURL()) && ["notifications", "clipboard-sanitized-write", "fullscreen"].includes(permission));
  });
  // Correcteur d'orthographe en français (et anglais pour les mots courants du métier)
  const langs = ses.availableSpellCheckerLanguages;
  const fr = ["fr-FR", "fr"].find((l) => langs.includes(l));
  if (fr) ses.setSpellCheckerLanguages(langs.includes("en-US") ? [fr, "en-US"] : [fr]);
  ses.on("will-download", handleDownload);

  if (app.isPackaged && IS_WIN) {
    app.setUserTasks([
      ...JUMP_PAGES.map((p) => ({ program: process.execPath, arguments: `--page=${p.page}`, iconPath: process.execPath, iconIndex: 0, title: p.title, description: p.title })),
      { program: process.execPath, arguments: "--lien-copie", iconPath: process.execPath, iconIndex: 0, title: "Ouvrir le lien copié", description: "Ouvre dans l'app le lien carthagomanagement.fr copié" },
    ]);
  }

  refreshTray();
  createWindow({ hidden: process.argv.includes("--hidden") && prefs.trayOnClose });
  setupUpdates();
  setTimeout(() => cleanupOldVersions().catch((e) => log("Ménage", e)), 20000);

  let online = net.isOnline();
  setInterval(() => {
    if (net.isOnline() !== online) {
      online = net.isOnline();
      pushState();
    }
  }, 4000);
  setTimeout(pollBell, 8000);
  setInterval(pollBell, 30000);
});

app.on("window-all-closed", () => app.quit());
// Garde la connexion sur le disque avant de quitter (rester connecté d'un lancement à l'autre)
app.on("before-quit", () => {
  quitting = true;
  saveState();
  session.fromPartition(PARTITION).cookies.flushStore().catch(() => {});
});
