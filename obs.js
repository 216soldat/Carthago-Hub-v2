// Lancement du live dans OBS depuis le bouton « Lancer mon live » du portail (app de bureau seulement).
// OBS fermé : on l'ouvre avec --startstreaming (il démarre le stream tout seul avec les réglages du profil).
// OBS ouvert : on lui demande de démarrer le stream par OBS WebSocket (intégré à OBS 28 et plus, port 4455),
// puis on met sa fenêtre au premier plan. Mot de passe WebSocket éventuel gardé chiffré (safeStorage) dans les données de l'app.
const { app, safeStorage } = require("electron");
const { spawn, execFile } = require("node:child_process");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const CANDIDATES = () => {
  const pf = process.env.ProgramFiles || "C:\\Program Files";
  const pf86 = process.env["ProgramFiles(x86)"] || "C:\\Program Files (x86)";
  return [
    path.join(pf, "obs-studio", "bin", "64bit", "obs64.exe"),
    path.join(pf86, "obs-studio", "bin", "64bit", "obs64.exe"),
    path.join(pf86, "Steam", "steamapps", "common", "OBS Studio", "bin", "64bit", "obs64.exe"),
    path.join(pf, "Steam", "steamapps", "common", "OBS Studio", "bin", "64bit", "obs64.exe"),
  ];
};

const SETTINGS = () => path.join(app.getPath("userData"), "obs.json");
function readSettings() {
  try {
    return JSON.parse(fs.readFileSync(SETTINGS(), "utf8"));
  } catch {
    return {};
  }
}
function writeSettings(s) {
  fs.mkdirSync(path.dirname(SETTINGS()), { recursive: true });
  fs.writeFileSync(SETTINGS(), JSON.stringify(s));
}
function password() {
  const s = readSettings();
  if (!s.password) return "";
  try {
    return safeStorage.isEncryptionAvailable() ? safeStorage.decryptString(Buffer.from(s.password, "base64")) : "";
  } catch {
    return "";
  }
}
function setPassword(pw) {
  const s = readSettings();
  if (!pw) delete s.password;
  else if (safeStorage.isEncryptionAvailable()) s.password = safeStorage.encryptString(String(pw).slice(0, 200)).toString("base64");
  writeSettings(s);
}

const findObs = () => [readSettings().exe, ...CANDIDATES()].find((p) => p && fs.existsSync(p)) || null;

const isRunning = () =>
  new Promise((resolve) =>
    execFile("tasklist", ["/FI", "IMAGENAME eq obs64.exe", "/NH"], { windowsHide: true }, (err, out) => resolve(!err && /obs64\.exe/i.test(String(out))))
  );

/** Met la fenêtre d'OBS au premier plan */
function focusObs() {
  execFile(
    "powershell.exe",
    ["-NoProfile", "-NonInteractive", "-Command", "$p = Get-Process obs64 -ErrorAction SilentlyContinue | Select-Object -First 1; if ($p) { (New-Object -ComObject WScript.Shell).AppActivate($p.Id) | Out-Null }"],
    { windowsHide: true },
    () => {}
  );
}

/** Une requête OBS WebSocket (protocole v5) : connexion, identification, requête, réponse */
function obsRequest(requestType, pw, timeoutMs = 6000) {
  return new Promise((resolve) => {
    let ws;
    const done = (r) => {
      clearTimeout(timer);
      try {
        ws && ws.close();
      } catch {}
      resolve(r);
    };
    const timer = setTimeout(() => done({ ok: false, code: "timeout" }), timeoutMs);
    try {
      ws = new WebSocket("ws://127.0.0.1:4455");
    } catch {
      return done({ ok: false, code: "unreachable" });
    }
    ws.onerror = () => done({ ok: false, code: "unreachable" });
    ws.onclose = (e) => done({ ok: false, code: e.code === 4009 ? "auth" : "closed" });
    ws.onmessage = (ev) => {
      let m;
      try {
        m = JSON.parse(String(ev.data));
      } catch {
        return;
      }
      if (m.op === 0) {
        const identify = { rpcVersion: 1 };
        const a = m.d && m.d.authentication;
        if (a) {
          if (!pw) return done({ ok: false, code: "auth" });
          const secret = crypto.createHash("sha256").update(pw + a.salt).digest("base64");
          identify.authentication = crypto.createHash("sha256").update(secret + a.challenge).digest("base64");
        }
        ws.send(JSON.stringify({ op: 1, d: identify }));
      } else if (m.op === 2) {
        ws.send(JSON.stringify({ op: 6, d: { requestType, requestId: crypto.randomUUID() } }));
      } else if (m.op === 7) {
        const st = m.d && m.d.requestStatus;
        // 500 = le stream tourne déjà : c'est bon aussi
        done(st && (st.result || st.code === 500) ? { ok: true, already: st.code === 500, data: (m.d && m.d.responseData) || {} } : { ok: false, code: "refused", detail: st && st.comment });
      }
    };
  });
}

/** Ouvre OBS si besoin et démarre le stream */
async function startStream() {
  if (process.platform !== "win32") return { ok: false, message: "Lancement d'OBS disponible sur Windows uniquement." };
  if (!(await isRunning())) {
    const exe = findObs();
    if (!exe) return { ok: false, code: "notfound", message: "OBS n'est pas installé à l'emplacement habituel. Ouvre OBS et lance le stream à la main." };
    const child = spawn(exe, ["--startstreaming", "--disable-shutdown-check"], { cwd: path.dirname(exe), detached: true, stdio: "ignore" });
    child.unref();
    return { ok: true, message: "OBS s'ouvre et lance le live." };
  }
  const r = await obsRequest("StartStream", password());
  focusObs();
  if (r.ok) return { ok: true, message: r.already ? "Le live tourne déjà dans OBS." : "Live lancé dans OBS." };
  if (r.code === "auth") return { ok: false, code: "auth", message: "OBS demande le mot de passe WebSocket (OBS → Outils → Paramètres du serveur WebSocket)." };
  if (r.code === "unreachable" || r.code === "timeout")
    return { ok: false, code: "websocket", message: "OBS est ouvert : active « Activer le serveur WebSocket » dans OBS → Outils → Paramètres du serveur WebSocket, ou clique sur « Démarrer le streaming » dans OBS." };
  return { ok: false, code: "refused", message: `OBS n'a pas pu démarrer le live${r.detail ? ` : ${r.detail}` : ""}. Vérifie la clé de stream dans OBS.` };
}

/** Mode live de l'app : OBS est-il en train de streamer ? Ne lève jamais d'erreur et n'ouvre rien. */
async function streamStatus() {
  if (process.platform !== "win32" || !(await isRunning())) return { ok: false };
  const r = await obsRequest("GetStreamStatus", password(), 3000);
  if (!r.ok) return { ok: false };
  return { ok: true, active: !!r.data.outputActive, durationMs: Number(r.data.outputDuration) || 0 };
}

module.exports = { startStream, setPassword, streamStatus };
