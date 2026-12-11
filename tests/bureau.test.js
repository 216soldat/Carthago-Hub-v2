// Tests de la logique pure de l'app (lib/bureau.js) : node --test tests/
const test = require("node:test");
const assert = require("node:assert/strict");
const b = require("../lib/bureau");

const ORIGIN = "https://carthagomanagement.fr";
const isInternal = (u) => typeof u === "string" && u.startsWith(`${ORIGIN}/`);

test("liveDuration : h:mm", () => {
  assert.equal(b.liveDuration(5 * 60e3), "0:05");
  assert.equal(b.liveDuration(72 * 60e3), "1:12");
  assert.equal(b.liveDuration(12 * 3600e3 + 3 * 60e3), "12:03");
  assert.equal(b.liveDuration(-1), "0:00");
});

test("liveFromStatus : OBS absent ou injoignable = pas en live", () => {
  assert.equal(b.liveFromStatus({ ok: false }).live, false);
  assert.equal(b.liveFromStatus(null).live, false);
  assert.equal(b.liveFromStatus({ ok: true, active: false }).live, false);
  const r = b.liveFromStatus({ ok: true, active: true, durationMs: 1000 }, 50_000);
  assert.equal(r.live, true);
  assert.equal(r.sinceMs, 49_000);
});

test("morningMessage : rien pour un client, une session absente ou une journée vide", () => {
  assert.equal(b.morningMessage(null), null);
  assert.equal(b.morningMessage({ role: "CLIENT" }), null);
  assert.equal(b.morningMessage({ role: "STAFF", tasksToday: 0, tasksLate: 0, meetingsToday: 0, announcementsUnread: 0 }), null);
  const m = b.morningMessage({ role: "STAFF", tasksToday: 3, tasksLate: 1, meetingsToday: 2, announcementsUnread: 0 });
  assert.ok(m.title);
  assert.match(m.body, /3 tâches/);
  assert.match(m.body, /1 en retard/);
  assert.match(m.body, /2 réunions/);
  const one = b.morningMessage({ role: "ADMIN", tasksToday: 1, tasksLate: 0, meetingsToday: 1, announcementsUnread: 1 });
  assert.match(one.body, /1 tâche\b/);
  assert.match(one.body, /1 réunion\b/);
  assert.match(one.body, /1 annonce/);
});

test("shouldRunMorning : après 7 h à Paris, une fois par jour", () => {
  assert.equal(b.shouldRunMorning(new Date("2026-12-14T05:30:00Z"), null), false); // 6 h 30 à Paris
  assert.equal(b.shouldRunMorning(new Date("2026-12-14T07:30:00Z"), "2026-12-13"), true);
  assert.equal(b.shouldRunMorning(new Date("2026-12-14T07:30:00Z"), "2026-12-14"), false);
  assert.equal(b.parisDay(new Date("2026-12-14T23:30:00Z")), "2026-12-15");
});

test("restoreTabs : seulement des pages du CRM, 8 au plus", () => {
  assert.deepEqual(b.restoreTabs("x", isInternal), { urls: [], active: 0 });
  assert.deepEqual(b.restoreTabs({ urls: [`${ORIGIN}/moi`, "https://evil.com/"], active: 5 }, isInternal), { urls: [`${ORIGIN}/moi`], active: 0 });
  const many = Array.from({ length: 12 }, (_, i) => `${ORIGIN}/p${i}`);
  const r = b.restoreTabs({ urls: many, active: 3 }, isInternal);
  assert.equal(r.urls.length, 8);
  assert.equal(r.active, 3);
});

test("tabsAfterClose : jamais de fenêtre vide, onglet voisin choisi", () => {
  assert.equal(b.tabsAfterClose(1, 0, 0).reopenHome, true);
  assert.deepEqual(b.tabsAfterClose(3, 2, 2), { reopenHome: false, active: 1 });
  assert.deepEqual(b.tabsAfterClose(3, 0, 2), { reopenHome: false, active: 1 });
  assert.deepEqual(b.tabsAfterClose(3, 2, 0), { reopenHome: false, active: 0 });
  assert.deepEqual(b.tabsAfterClose(3, 0, 0), { reopenHome: false, active: 0 });
});

test("whatsNew : seulement après une vraie mise à jour", () => {
  assert.equal(b.whatsNew(undefined, "1.6.0"), false);
  assert.equal(b.whatsNew("1.5.3", "1.6.0"), true);
  assert.equal(b.whatsNew("1.6.0", "1.6.0"), false);
  assert.equal(b.whatsNew("1.7.0", "1.6.0"), false);
});

test("restoreTabs : anciennes adresses du site converties vers le CRM", () => {
  const SITE = "https://carthagomanagement.fr";
  const CRM = "https://crm.carthagomanagement.fr";
  const ok = (u) => u.startsWith(`${SITE}/`) || u.startsWith(`${CRM}/`);
  const fix = (u) => (u.startsWith(`${SITE}/`) ? CRM + u.slice(SITE.length) : u);
  assert.deepEqual(b.restoreTabs({ urls: [`${SITE}/moi`, `${CRM}/crm-pro`], active: 1 }, ok, fix), { urls: [`${CRM}/moi`, `${CRM}/crm-pro`], active: 1 });
});
