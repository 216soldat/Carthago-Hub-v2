// Logique pure de l'app de bureau (aucun accès Electron) : testée dans tests/bureau.test.js.
const MAX_TABS = 8;

/** Durée d'un live en h:mm */
function liveDuration(ms) {
  const min = Math.max(0, Math.floor((Number(ms) || 0) / 60000));
  return `${Math.floor(min / 60)}:${String(min % 60).padStart(2, "0")}`;
}

/** Réponse d'OBS (GetStreamStatus) → en live ou pas, et depuis quand (horloge de l'app) */
function liveFromStatus(r, now = Date.now()) {
  if (!r || !r.ok || !r.active) return { live: false, sinceMs: 0 };
  return { live: true, sinceMs: now - Math.max(0, Number(r.durationMs) || 0) };
}

const plural = (n, one, many) => `${n} ${n > 1 ? many : one}`;

/** Notification du résumé du matin, ou null s'il n'y a rien à dire (ou pas un compte de l'équipe) */
function morningMessage(j) {
  if (!j || j.role === "CLIENT" || !j.role) return null;
  const n = (k) => Math.max(0, Number(j[k]) || 0);
  const parts = [];
  if (n("tasksToday") || n("tasksLate")) parts.push(plural(n("tasksToday"), "tâche", "tâches") + " aujourd'hui" + (n("tasksLate") ? ` (${n("tasksLate")} en retard)` : ""));
  if (n("meetingsToday")) parts.push(plural(n("meetingsToday"), "réunion", "réunions"));
  if (n("announcementsUnread")) parts.push(plural(n("announcementsUnread"), "annonce non lue", "annonces non lues"));
  if (!parts.length) return null;
  return { title: "Ta journée", body: parts.join(" · ") };
}

/** Jour AAAA-MM-JJ à Paris */
function parisDay(now) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(now);
}
function parisHour(now) {
  return Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Paris", hour: "2-digit", hourCycle: "h23" }).format(now));
}

/** Résumé du matin : après 7 h (Paris) et pas encore envoyé aujourd'hui */
function shouldRunMorning(now, lastDay) {
  return parisHour(now) >= 7 && lastDay !== parisDay(now);
}

/** Onglets enregistrés → onglets à rouvrir (pages du CRM seulement) */
function restoreTabs(saved, isInternal, fix = (u) => u) {
  const list = saved && Array.isArray(saved.urls) ? saved.urls : [];
  const urls = list.filter((u) => typeof u === "string" && isInternal(u)).map(fix).slice(0, MAX_TABS);
  const a = Number.isInteger(saved && saved.active) ? saved.active : 0;
  return { urls, active: a >= 0 && a < urls.length ? a : 0 };
}

/** Après la fermeture de l'onglet `closing` : onglet actif (indices après retrait), ou accueil si c'était le dernier */
function tabsAfterClose(count, closing, active) {
  if (count <= 1) return { reopenHome: true, active: 0 };
  let next = active;
  if (closing < active) next = active - 1;
  else if (closing === active) next = closing > 0 ? closing - 1 : 0;
  return { reopenHome: false, active: next };
}

const older = (a, b) => {
  const x = String(a).split(".").map(Number);
  const y = String(b).split(".").map(Number);
  for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) < (y[i] || 0);
  return false;
};

/** « Quoi de neuf » : seulement au premier lancement après une mise à jour (pas à l'installation) */
function whatsNew(prev, current) {
  return !!prev && older(prev, current);
}

module.exports = { MAX_TABS, liveDuration, liveFromStatus, morningMessage, parisDay, shouldRunMorning, restoreTabs, tabsAfterClose, whatsNew, older };
