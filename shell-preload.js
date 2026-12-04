// Préchargement de la barre de titre : un canal de messages limité à une liste fixe, rien d'autre.
const { contextBridge, ipcRenderer } = require("electron");

const OUT = ["nav", "menu", "find", "focus-site", "zoom", "download", "badge", "update"];
const IN = ["state", "ready", "fullscreen", "zoom", "download", "find-open", "find-result", "find-close", "make-badge", "update"];

contextBridge.exposeInMainWorld("shell", {
  send: (channel, data) => OUT.includes(channel) && ipcRenderer.send(`shell:${channel}`, data),
  on: (channel, fn) => IN.includes(channel) && ipcRenderer.on(`shell:${channel}`, (_e, data) => fn(data)),
});
