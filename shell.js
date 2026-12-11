// Barre de titre de l'app : navigation, recherche dans la page, téléchargements, zoom, écran de chargement.
// Tout passe par window.shell (shell-preload.js) : aucune API système n'est accessible ici.
const $ = (id) => document.getElementById(id);
const api = window.shell;

$("back").onclick = () => api.send("nav", "back");
$("fwd").onclick = () => api.send("nav", "forward");
$("reload").onclick = () => api.send("nav", "reload");
$("home").onclick = () => api.send("nav", "home");
$("menu").onclick = () => {
  const r = $("menu").getBoundingClientRect();
  api.send("menu", { x: Math.round(r.left), y: Math.round(r.bottom + 4) });
};
$("zoom").onclick = () => api.send("zoom", "reset");
$("dl").onclick = () => api.send("download", "open");
$("dl").oncontextmenu = (e) => {
  e.preventDefault();
  api.send("download", "folder");
};
$("offline").onclick = () => api.send("nav", "reload");
$("upd").onclick = () => !$("upd").classList.contains("wait") && api.send("update", "install");

/* ---------- Mise à jour de l'app : téléchargement puis bouton « Mettre à jour » ---------- */
api.on("update", (u) => {
  const b = $("upd");
  b.classList.toggle("on", !!u);
  if (!u) return;
  b.classList.toggle("wait", u.state !== "ready");
  $("updtxt").textContent = u.state === "ready" ? `Mettre à jour (${u.version})` : `Nouvelle version ${u.version}${u.percent != null ? ` · ${u.percent} %` : "…"}`;
  b.title = u.state === "ready" ? "Redémarrer l'app pour installer la nouvelle version (30 secondes environ)" : "Téléchargement de la nouvelle version en arrière-plan";
});

/* ---------- État de la page ---------- */
api.on("state", (s) => {
  $("back").disabled = !s.canBack;
  $("fwd").disabled = !s.canForward;
  $("progress").classList.toggle("on", !!s.loading);
  $("offline").classList.toggle("on", s.online === false);
  $("offline").classList.toggle("offline", s.online === false);
  const t = (s.title || "").replace(/\s*[·|–-]\s*Carthago.*$/i, "").trim();
  $("title").innerHTML = "";
  const b = document.createElement("b");
  b.textContent = "Carthago CRM";
  $("title").append(b);
  if (t && !/^carthago/i.test(t)) $("title").append(document.createTextNode("  ·  " + t));
  document.title = t ? `${t} · Carthago CRM` : "Carthago CRM";
});
api.on("ready", () => $("splash").remove());
api.on("fullscreen", (on) => document.body.classList.toggle("full", on));
api.on("zoom", (pct) => {
  $("zoom").textContent = `${pct} %`;
  $("zoom").classList.toggle("on", pct !== 100);
});

/* ---------- Téléchargements ---------- */
let dlTimer = null;
api.on("download", (d) => {
  clearTimeout(dlTimer);
  const chip = $("dl");
  chip.classList.add("on");
  $("dlname").textContent = d.state === "progressing" ? `${d.name} · ${d.percent ?? "…"} %` : d.state === "completed" ? d.name : `${d.name} · échec`;
  chip.title = d.state === "completed" ? "Ouvrir le fichier (clic droit : afficher dans le dossier)" : d.name;
  if (d.state !== "progressing") dlTimer = setTimeout(() => chip.classList.remove("on"), 20000);
});

/* ---------- Recherche dans la page (Ctrl+F) ---------- */
const q = $("q");
let last = "";
const find = (forward = true, findNext = true) => {
  const text = q.value;
  if (!text) {
    $("n").textContent = "";
    return api.send("find", null);
  }
  api.send("find", { text, forward, again: findNext && text === last });
  last = text;
};
api.on("find-open", (selected) => {
  $("find").classList.add("on");
  if (selected) q.value = selected;
  q.focus();
  q.select();
  if (q.value) find(true, false);
});
api.on("find-result", (r) => {
  $("n").textContent = r.matches ? `${r.active}/${r.matches}` : q.value ? "0/0" : "";
});
const closeFind = () => {
  $("find").classList.remove("on");
  $("n").textContent = "";
  last = "";
  api.send("find", null);
  api.send("focus-site");
};
api.on("find-close", closeFind);
q.addEventListener("input", () => find(true, false));
q.addEventListener("keydown", (e) => {
  if (e.key === "Enter") find(!e.shiftKey, true);
  else if (e.key === "Escape") closeFind();
});
$("next").onclick = () => find(true, true);
$("prev").onclick = () => find(false, true);
$("fclose").onclick = closeFind;

/* ---------- Pastille de la barre des tâches : dessinée ici, envoyée à Windows ---------- */
api.on("make-badge", (count) => {
  const c = document.createElement("canvas");
  c.width = c.height = 32;
  const g = c.getContext("2d");
  g.fillStyle = "#E11D48";
  g.beginPath();
  g.arc(16, 16, 15, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = "#FFFFFF";
  g.font = `700 ${count > 9 ? 16 : 20}px "Segoe UI", sans-serif`;
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.fillText(count > 99 ? "99+" : String(count), 16, 17);
  api.send("badge", { count, image: c.toDataURL("image/png") });
});

/* ---------- Onglets ---------- */
$("newtab").onclick = () => api.send("tab", { action: "new" });
api.on("tabs", (list) => {
  const box = $("tabs");
  box.classList.toggle("on", list.length > 1);
  box.replaceChildren(
    ...list.map((t, i) => {
      const b = document.createElement("div");
      b.className = `tab${t.active ? " active" : ""}${t.loading ? " loading" : ""}`;
      b.setAttribute("role", "tab");
      b.setAttribute("aria-selected", String(!!t.active));
      b.title = t.title;
      const label = document.createElement("span");
      label.className = "t";
      label.textContent = t.title;
      const x = document.createElement("span");
      x.className = "x";
      x.title = "Fermer l'onglet (Ctrl+W)";
      x.innerHTML = '<svg viewBox="0 0 10 10"><path d="m2 2 6 6M8 2 2 8"/></svg>';
      x.onclick = (e) => {
        e.stopPropagation();
        api.send("tab", { action: "close", index: i });
      };
      b.append(label, x);
      b.onclick = () => api.send("tab", { action: "select", index: i });
      b.onauxclick = (e) => e.button === 1 && api.send("tab", { action: "close", index: i });
      return b;
    })
  );
});

/* ---------- Mode live (OBS) : compteur dans la barre de titre ---------- */
let liveTimer = null;
api.on("live", (l) => {
  clearInterval(liveTimer);
  $("live").classList.toggle("on", !!(l && l.live));
  if (!l || !l.live) return;
  const tick = () => {
    const min = Math.max(0, Math.floor((Date.now() - l.since) / 60000));
    $("livetxt").textContent = `En live ${Math.floor(min / 60)}:${String(min % 60).padStart(2, "0")}`;
  };
  tick();
  liveTimer = setInterval(tick, 15000);
});
