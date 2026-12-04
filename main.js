// Carthago CRM : application de bureau Windows du CRM en ligne (CRM Talents et CRM Pro).
// Une fenêtre dédiée sur carthagomanagement.fr, session gardée entre deux lancements, liens externes
// ouverts dans le navigateur, page hors ligne avec nouvel essai automatique, une seule instance à la fois.
const { app, BrowserWindow, Menu, Notification, shell, session, nativeTheme, net } = require("electron");
const path = require("node:path");
const fs = require("node:fs");

const ORIGIN = "https://carthagomanagement.fr";
const START = `${ORIGIN}/login?connexion=1`;
const STATE = () => path.join(app.getPath("userData"), "fenetre.json");

app.setAppUserModelId("fr.carthagomanagement.crm"); // notifications Windows au nom de l'app

let win = null;

/* ---------- Notifications Windows ----------
   Une app de bureau n'a pas de service de push : l'app relève elle-même la cloche du compte connecté
   (/api/push/latest, avec la session de l'app) toutes les 30 s et affiche une notification quand elle change. */
const PREFS = () => path.join(app.getPath("userData"), "preferences.json");
let prefs = { notifications: true };
try {
  prefs = { ...prefs, ...JSON.parse(fs.readFileSync(PREFS(), "utf8")) };
} catch {}
const savePrefs = () => {
  try {
    fs.writeFileSync(PREFS(), JSON.stringify(prefs));
  } catch {}
};
let lastSeen = null; // signature de la dernière notification connue (null = pas encore relevée)

async function pollBell() {
  if (!prefs.notifications || !Notification.isSupported()) return;
  try {
    const res = await session.fromPartition("persist:carthago").fetch(`${ORIGIN}/api/push/latest`, { cache: "no-store" });
    if (!res.ok) return; // pas connecté : rien à afficher
    const n = await res.json();
    if (!n || !n.count) {
      lastSeen = "";
      return;
    }
    const sig = `${n.title}|${n.body}|${n.url}`;
    const first = lastSeen === null;
    if (sig === lastSeen) return;
    lastSeen = sig;
    if (first) return; // au lancement : on ne ressort pas l'ancienne notification
    const note = new Notification({ title: n.title || "Carthago CRM", body: n.body || "Du nouveau dans ton espace.", icon: path.join(__dirname, "build", "icon.png") });
    note.on("click", () => {
      if (!win) createWindow();
      if (win.isMinimized()) win.restore();
      win.show();
      win.focus();
      if (n.url && n.url.startsWith("/")) win.loadURL(ORIGIN + n.url);
    });
    note.show();
    if (win && !win.isFocused()) win.flashFrame(true);
  } catch {}
}

// Une seule fenêtre : relancer l'app ramène celle qui est ouverte
if (!app.requestSingleInstanceLock()) app.quit();
app.on("second-instance", () => {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.focus();
});

function loadState() {
  try {
    return JSON.parse(fs.readFileSync(STATE(), "utf8"));
  } catch {
    return { width: 1440, height: 900, maximized: true };
  }
}
// Dernière page de l'espace connecté : rouverte au lancement sans Internet (version gardée par le site)
let lastUrl = loadState().lastUrl || null;
function rememberPage(url) {
  try {
    const u = new URL(url);
    if (u.origin === ORIGIN && u.pathname !== "/" && !u.pathname.startsWith("/login") && !u.pathname.startsWith("/api/")) lastUrl = url;
  } catch {}
}
function saveState() {
  if (!win) return;
  const b = win.getNormalBounds();
  try {
    fs.writeFileSync(STATE(), JSON.stringify({ ...b, maximized: win.isMaximized(), lastUrl }));
  } catch {}
}

const isInternal = (url) => {
  try {
    return new URL(url).origin === ORIGIN;
  } catch {
    return false;
  }
};

function showOffline(target) {
  win.loadFile(path.join(__dirname, "offline.html"), { query: { retour: target || START } });
}

function createWindow() {
  const s = loadState();
  win = new BrowserWindow({
    x: s.x,
    y: s.y,
    width: s.width || 1440,
    height: s.height || 900,
    minWidth: 1024,
    minHeight: 640,
    title: "Carthago CRM",
    icon: path.join(__dirname, "build", "icon.png"),
    backgroundColor: nativeTheme.shouldUseDarkColors ? "#0C0C0E" : "#F8FAFC",
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      partition: "persist:carthago", // la connexion reste active d'un lancement à l'autre
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      spellcheck: true,
    },
  });
  if (s.maximized) win.maximize();
  win.once("ready-to-show", () => win.show());
  ["resize", "move", "close"].forEach((e) => win.on(e, saveState));
  win.on("closed", () => (win = null));

  // Liens vers d'autres sites (Twitch, mailto:, tel:, documents…) : navigateur ou application par défaut
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (isInternal(url)) return { action: "allow" };
    shell.openExternal(url);
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (e, url) => {
    if (url.startsWith("file://")) return; // page hors ligne
    if (!isInternal(url)) {
      e.preventDefault();
      shell.openExternal(url);
    }
  });

  win.webContents.on("did-navigate", (_e, url) => rememberPage(url));
  win.webContents.on("did-navigate-in-page", (_e, url, isMain) => isMain && rememberPage(url));

  // Pas de réseau et page jamais ouverte : page hors ligne, qui réessaie toute seule.
  // Les pages déjà consultées sont servies par le site lui-même (consultation hors ligne).
  win.webContents.on("did-fail-load", (_e, code, _desc, url, isMain) => {
    if (!isMain || code === -3 || url.startsWith("file://")) return;
    if (lastUrl && url !== lastUrl && !net.isOnline()) return win.loadURL(lastUrl);
    showOffline(url);
  });

  win.loadURL(!net.isOnline() && lastUrl ? lastUrl : START);
}

// Menu minimal (Alt pour l'afficher) : recharger, zoom, plein écran
function buildMenu() {
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      {
        label: "Carthago CRM",
        submenu: [
          { label: "Accueil", accelerator: "Alt+Home", click: () => win && win.loadURL(START) },
          { label: "Ouvrir dans le navigateur", click: () => win && shell.openExternal(win.webContents.getURL().startsWith("http") ? win.webContents.getURL() : START) },
          { type: "separator" },
          {
            label: "Notifications Windows",
            type: "checkbox",
            checked: prefs.notifications,
            click: (item) => {
              prefs.notifications = item.checked;
              savePrefs();
            },
          },
          { label: "Tester une notification", click: () => new Notification({ title: "Carthago CRM", body: "Les notifications fonctionnent.", icon: path.join(__dirname, "build", "icon.png") }).show() },
          { type: "separator" },
          { role: "quit", label: "Quitter" },
        ],
      },
      {
        label: "Affichage",
        submenu: [
          { role: "reload", label: "Recharger" },
          { role: "forceReload", label: "Forcer le rechargement" },
          // F5 / Ctrl+F5 comme dans un navigateur (absents par défaut dans l'application)
          { label: "Recharger (F5)", accelerator: "F5", visible: false, click: () => win && win.webContents.reload() },
          { label: "Forcer (Ctrl+F5)", accelerator: "CmdOrCtrl+F5", visible: false, click: () => win && win.webContents.reloadIgnoringCache() },
          { type: "separator" },
          { role: "resetZoom", label: "Taille normale" },
          { role: "zoomIn", label: "Zoom avant" },
          { role: "zoomOut", label: "Zoom arrière" },
          { type: "separator" },
          { role: "togglefullscreen", label: "Plein écran" },
        ],
      },
      { label: "Édition", submenu: [{ role: "undo", label: "Annuler" }, { role: "redo", label: "Rétablir" }, { type: "separator" }, { role: "cut", label: "Couper" }, { role: "copy", label: "Copier" }, { role: "paste", label: "Coller" }, { role: "selectAll", label: "Tout sélectionner" }] },
      { label: "Navigation", submenu: [{ label: "Précédent", accelerator: "Alt+Left", click: () => win && win.webContents.navigationHistory.goBack() }, { label: "Suivant", accelerator: "Alt+Right", click: () => win && win.webContents.navigationHistory.goForward() }] },
    ])
  );
}

app.whenReady().then(() => {
  // Notifications du CRM autorisées ; le reste (caméra, micro, géolocalisation…) refusé
  session.fromPartition("persist:carthago").setPermissionRequestHandler((wc, permission, cb) => {
    cb(isInternal(wc.getURL()) && ["notifications", "clipboard-sanitized-write", "fullscreen"].includes(permission));
  });
  buildMenu();
  createWindow();
  win.on("focus", () => win.flashFrame(false));
  setTimeout(pollBell, 8000);
  setInterval(pollBell, 30000);
});

app.on("window-all-closed", () => app.quit());
// Garde la connexion sur le disque avant de quitter (rester connecté d'un lancement à l'autre)
app.on("before-quit", () => {
  saveState();
  session.fromPartition("persist:carthago").cookies.flushStore().catch(() => {});
});
