// Après la publication Windows : fabrique le .dmg Mac de la même version et l'ajoute à la release, sans intervention.
// 1. recopie le code de l'app dans le dépôt privé 216soldat/carthago-apps (dossier crm/) et le pousse ;
// 2. lance le workflow « Installeurs Mac » (Mac de GitHub) pour le CRM seul et attend la fin (5 à 10 min) ;
// 3. télécharge Carthago-CRM-Mac.dmg et l'ajoute à la release v<version> de carthago-crm-releases (lien fixe « latest »).
// Utilise la connexion GitHub de ce PC (gh). Relancer seul : npm run release:mac
const { execFileSync } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");

const pkg = require("./package.json");
const version = pkg.version;
const BUILD_REPO = "216soldat/carthago-apps";
const RELEASES = "216soldat/carthago-crm-releases";
const APPS = process.env.CARTHAGO_APPS || path.join(os.homedir(), "Desktop", "Projets", "carthago-apps");
const run = (cmd, args, opts = {}) => execFileSync(cmd, args, { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"], ...opts }).trim();
const git = (...args) => run("git", ["-C", APPS, ...args]);
const step = (m) => console.log(`\n▶ ${m}`);

if (!fs.existsSync(path.join(APPS, ".git"))) {
  step(`Clone du dépôt de fabrication dans ${APPS}`);
  run("git", ["clone", "-q", `https://github.com/${BUILD_REPO}.git`, APPS]);
}
step("Mise à jour du code Mac (carthago-apps/crm)");
git("pull", "-q", "--ff-only");
const dest = path.join(APPS, "crm");
const files = [...new Set([...pkg.build.files, "package.json", "package-lock.json"])];
for (const f of files) {
  fs.mkdirSync(path.dirname(path.join(dest, f)), { recursive: true });
  fs.copyFileSync(path.join(__dirname, f), path.join(dest, f));
}
fs.cpSync(path.join(__dirname, "build"), path.join(dest, "build"), { recursive: true });
git("add", "crm");
if (git("status", "--porcelain", "crm")) {
  // [skip ci] : pas de fabrication au push, on lance nous-mêmes celle du CRM seul juste après
  git("commit", "-q", "-m", `CRM ${version} [skip ci]`);
  git("push", "-q");
  console.log(`Code ${version} poussé.`);
} else console.log("Code déjà à jour.");

step("Fabrication du .dmg sur un Mac de GitHub");
const before = new Date().toISOString();
const out = run("gh", ["workflow", "run", "mac.yml", "-R", BUILD_REPO, "--ref", "main", "-f", "app=crm"]);
let id = (out.match(/runs\/(\d+)/) || [])[1];
for (let i = 0; !id && i < 20; i++) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 3000); // pause de 3 s
  const runs = JSON.parse(run("gh", ["run", "list", "-R", BUILD_REPO, "--workflow", "mac.yml", "--event", "workflow_dispatch", "--limit", "1", "--json", "databaseId,createdAt"]));
  if (runs[0] && runs[0].createdAt >= before) id = String(runs[0].databaseId);
}
if (!id) throw new Error("Impossible de retrouver la fabrication Mac lancée.");
console.log(`https://github.com/${BUILD_REPO}/actions/runs/${id} (patiente 5 à 10 min)`);
execFileSync("gh", ["run", "watch", id, "-R", BUILD_REPO, "--exit-status", "--interval", "30"], { stdio: ["ignore", "ignore", "inherit"] });

step("Ajout du .dmg à la release");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "crm-mac-"));
run("gh", ["run", "download", id, "-R", BUILD_REPO, "-n", "mac-crm", "-D", tmp]);
const find = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? find(path.join(dir, e.name)) : e.name === "Carthago-CRM-Mac.dmg" ? [path.join(dir, e.name)] : []));
const dmg = find(tmp)[0];
if (!dmg) throw new Error("Carthago-CRM-Mac.dmg absent de la fabrication.");
run("gh", ["release", "upload", `v${version}`, dmg, "--clobber", "-R", RELEASES]);
fs.rmSync(tmp, { recursive: true, force: true });
console.log(`\n✔ Mac ${version} en ligne : https://github.com/${RELEASES}/releases/latest/download/Carthago-CRM-Mac.dmg`);
