// Après « npm run release » : ajoute à la release l'installeur Windows sous un nom fixe (Carthago-CRM-Windows.exe),
// pour que le lien partagé (Discord, guide) donne toujours la dernière version :
//   https://github.com/216soldat/carthago-crm-releases/releases/latest/download/Carthago-CRM-Windows.exe
// Le .dmg Mac (Carthago-CRM-Mac.dmg) est ajouté ensuite par publier-mac.js (même commande npm run release).
const { execFileSync } = require("child_process");
const fs = require("fs");
const path = require("path");

const { version } = require("./package.json");
const src = path.join(__dirname, "dist", `Carthago-CRM-Setup-${version}.exe`);
const dst = path.join(__dirname, "dist", "Carthago-CRM-Windows.exe");
if (!fs.existsSync(src)) throw new Error(`Introuvable : ${src} (lance d'abord npm run release)`);
fs.copyFileSync(src, dst);
execFileSync("gh", ["release", "upload", `v${version}`, dst, "--clobber", "-R", "216soldat/carthago-crm-releases"], { stdio: "inherit" });
console.log(`Lien fixe à jour (v${version}). Fabrication Mac ensuite.`);
