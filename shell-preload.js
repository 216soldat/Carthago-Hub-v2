// Préchargement de la barre de titre : un canal de messages limité à une liste fixe, rien d'autre.
const { contextBridge, ipcRenderer } = require("electron");

// Classe platform-darwin / platform-win32 : la barre de titre laisse la place aux boutons de fenêtre du système
document.addEventListener("DOMContentLoaded", () => document.documentElement.classList.add(`platform-${process.platform}`));

const OUT = ["nav", "menu", "find", "focus-site", "zoom", "download", "badge", "update", "tab"];
const IN = ["state", "ready", "fullscreen", "zoom", "download", "find-open", "find-result", "find-close", "make-badge", "update", "tabs", "live"];

contextBridge.exposeInMainWorld("shell", {
  send: (channel, data) => OUT.includes(channel) && ipcRenderer.send(`shell:${channel}`, data),
  on: (channel, fn) => IN.includes(channel) && ipcRenderer.on(`shell:${channel}`, (_e, data) => fn(data)),
});
