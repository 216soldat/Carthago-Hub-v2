# Bilans de la semaine, Mon espace retravaillé, app de bureau 1.6.0

Date : 2026-12-11 · Méthode : Superpowers (brainstorming → design → plan → exécution)

Deux dépôts :
- **Carthago Hub** (le CRM en ligne, Next.js + PostgreSQL, hébergé sur Hostinger) : chantiers 1 et 2. Copie de travail : `Desktop\Projets\hub-wt\bilans-mon-espace` (branche partie d'`origin/main`).
- **App de bureau Carthago CRM** (Electron, ce dépôt `Carthago-Hub-v2`) : chantier 3.

## Intention

Le patron veut savoir chaque semaine ce qui a été fait dans l'agence, et que chaque membre de l'équipe ait le sien,
sans avoir à aller le chercher. Chaque personne doit aussi trouver dans **Mon espace** tout ce qui la concerne le matin,
sans fouiller le CRM. L'app de bureau doit rendre le CRM plus rapide à atteindre et à utiliser au quotidien.

## Décisions du patron (à ne pas rediscuter)

- Travail poussé **directement sur `main`** de Carthago Hub (= mise en ligne Hostinger, `git push origin main main:master`), sans branche de relecture.
- Bilan hebdo en **PDF** : un **par personne** + un **résumé de l'entreprise**. Contenu : **le travail de l'équipe ET les changements du CRM** (« Nouveautés »).
- Résumé de l'entreprise rangé côté RH (emplacement laissé à Claude) ; chaque personne retrouve le sien dans son espace.
- Mon espace : sélection retenue = Ma journée (tâches, réunions, annonces non lues, rapport à remplir), Ma semaine en chiffres, Mes bilans, onglet Administratif (congés, notes de frais, documents RH). Pas de compétences, bloc-notes ni raccourcis épinglés.
- App de bureau : raccourci global + recherche, onglets, mode live OBS, glisser-déposer, résumé du matin, actions rapides de l'icône, « Quoi de neuf ». **Pas de verrouillage.**

## Non-objectifs / anti-objectifs

- Pas de nouveau service externe (génération PDF locale au serveur, aucune donnée envoyée ailleurs).
- Pas de refonte visuelle du CRM : on reprend les composants existants (`Card`, `PageHeader`, classes `card`, `eyebrow`…).
- Un employé ne voit jamais le bilan d'un autre ; seules la Direction et l'Équipe RH voient le résumé de l'entreprise.
- Ne jamais toucher aux fichiers non commités du dossier `Carthago Hub` (travail en cours de quelqu'un) : on travaille dans `hub-wt/bilans-mon-espace` à partir d'`origin/main` et on pousse sur `main`.

## Approches envisagées

**PDF côté serveur (retenue)** : le serveur fabrique le PDF chaque lundi avec `pdf-lib` (JavaScript pur, polices standard,
pas de fichier de police sur disque, rien à configurer sur Hostinger), le stocke en base et l'envoie en pièce jointe.
Fonctionne même si personne n'ouvre le CRM.

- *Page imprimable (`window.print`)* : écartée, pas de vrai fichier à envoyer par mail ni d'archive.
- *`pdfkit`* : plus confortable pour la mise en page, mais lit ses polices sur disque, ce qui casse souvent avec le build autonome de Next ; écarté.
- *Navigateur sans tête (Puppeteer)* : trop lourd pour l'hébergement ; écarté.

Contrainte de `pdf-lib` + polices standard : seul l'alphabet WinAnsi passe (accents français OK, emoji non).
Le texte est nettoyé (emoji retirés, `→` remplacé par `->`).

## Chantier 1 — Bilans de la semaine (Hub)

### Données

Nouvelle table `weekly_reports` (ajoutée à `scripts/migrate.mjs`) :
`id`, `user_id` (null = résumé de l'entreprise), `week_start date` (lundi, Paris), `pdf bytea`, `summary jsonb`
(les chiffres), `created_at`, `emailed_at`, `seen_at`.
Unique `(coalesce(user_id,''), week_start)`.

### Contenu du bilan d'une personne (semaine lundi 00:00 → dimanche 23:59, Paris)

1. En-tête : nom, poste, semaine du … au …
2. **Chiffres** : heures « en travail » (et écart avec la semaine d'avant), sessions, tâches terminées, mails de prospection envoyés, réponses reçues.
3. **Rapports de fin de session** (`work_sessions.report` : fait / bloque / suite), par jour.
4. **Tâches terminées** (`agency_tasks` où `assignee_id` = la personne et `done_at` dans la semaine) ; tâches en retard à la fin de la semaine.
5. **Réunions** auxquelles la personne participait (`meetings.participants`).
6. **Nouveautés du CRM** de la semaine (journal `src/lib/changelog`, nouvelles fonctionnalités, hors correctifs).

### Résumé de l'entreprise

Totaux de l'agence + un tableau par personne (heures, tâches, prospection, rapports envoyés / manquants),
absences et congés de la semaine, nouveautés du CRM.

### Génération et envoi

- Tâche planifiée ajoutée à `runScheduledJobs` (`src/lib/core/scheduled.ts`), interrupteur `weekly_reports` dans le registre des automatisations,
  lancée une fois le lundi après 7 h (Paris), clé `bilan:AAAA-MM-JJ` dans `reminders_sent`.
- Une personne = un employé actif (`employees.archived = false`) relié à un compte (`user_id`).
- Envoi : mail avec le PDF en pièce jointe (ajout d'un paramètre `attachments` à l'envoi existant) + entrée dans la cloche (« Ton bilan de la semaine est prêt »)
  tant que `seen_at` est vide ; la cloche est relevée par l'app de bureau, donc notification Windows aussi.
- Résumé de l'entreprise envoyé à la Direction et à l'Équipe RH.
- Bouton « Générer maintenant » (Direction et Équipe RH) (semaine passée) pour tester et rattraper.

### Où on les trouve

- **Mon espace → onglet « Mes bilans »** : liste des semaines, téléchargement, le dernier en avant.
- **CRM Carthago → RH → « Bilans de la semaine »** (Direction et Équipe RH) : résumé de l'entreprise de chaque semaine + bilans de chaque personne.
- Téléchargement : `GET /api/bilans/[id]` (le sien, ou tous pour la Direction et l'Équipe RH).

## Chantier 2 — Mon espace (Hub)

Onglet « Mon travail » réorganisé, de haut en bas :

1. **Ma journée** : annonces non lues (bandeau, bouton « Lu »), rapport de fin de session à remplir (formulaire existant `WorkReportForm`),
   réunions du jour (heure, titre, bouton « Rejoindre » vers le salon Discord), tâches en retard / aujourd'hui / cette semaine avec « Marquer faite ».
2. **Ma semaine en chiffres** : heures, tâches terminées, mails envoyés, réponses, comparés à la semaine précédente (calcul en direct, même fonction que le bilan).
3. Ce qui existe déjà (missions, checklist, guides, heures, agenda) reste en dessous.

Nouveaux onglets :

- **Mes bilans** (chantier 1).
- **Administratif** : solde de congés + demandes en cours + « Poser un congé » (logique existante `leave_requests` / `leave-rules`),
  notes de frais (les siennes dans `agency_expenses` `kind='NOTE_DE_FRAIS'`, statut) + « Ajouter une note de frais »,
  documents RH émis à son nom (`hr_documents` `status='EMIS'`).

Annonces non lues : nouvelle table `announcement_reads (announcement_id, user_id, read_at)`.

Nouvelle route `GET /api/moi/journee` (session) : tâches du jour / en retard, réunions du jour, annonces non lues — utilisée par l'app de bureau.

## Chantier 3 — App de bureau Carthago CRM 1.6.0 (ce dépôt)

1. **Ctrl+Maj+C** (raccourci global, réglable on/off) : affiche l'app et ouvre la recherche Ctrl+K du CRM.
2. **Onglets** : barre d'onglets dans la barre de titre, Ctrl+T / Ctrl+W / Ctrl+Tab, clic molette ou Ctrl+clic sur un lien = nouvel onglet ; onglets rouverts au lancement.
3. **Mode live** : pendant un stream OBS (état lu par obs-websocket, déjà utilisé par « Lancer mon live »), notifications Windows suspendues et compteur « En live 1:12 » dans la barre de titre.
4. **Glisser-déposer** : un fichier lâché sur la fenêtre est transmis au champ d'envoi de fichier de la page ; s'il n'y en a pas, message « Ouvre une page où l'on peut joindre un fichier ».
5. **Résumé du matin** : une notification par jour au premier démarrage après 7 h (« 3 tâches, 2 réunions aujourd'hui »), à partir de `/api/moi/journee`.
6. **Actions rapides de l'icône près de l'heure** : Mon espace, Nouvelle tâche, Poser un congé, Mes bilans.
7. **Quoi de neuf** : au premier lancement après une mise à jour, ouvre la page Nouveautés du CRM.

Publication : `npm run release` (Windows + .dmg Mac), mise à jour automatique chez tout le monde.

## Ordre

Chantier 1 → chantier 2 (utilise `weekly_reports` et le calcul de la semaine) → chantier 3 (utilise `/api/moi/journee`).
Chaque chantier est poussé une fois vérifié (build + tests du Hub).

## Qui voit le résumé de l'entreprise (décision du patron)

**Direction et Équipe RH** (fonction RH, `hasHrAccess` dans `src/lib/team/hr-access.ts`), pas le simple rôle ADMIN.
Ce sont eux qui voient la page RH « Bilans de la semaine » (résumé + bilans de chaque personne), qui peuvent télécharger
n'importe quel bilan via `/api/bilans/[id]` et qui reçoivent le résumé par mail. Les autres ne voient que le leur.

## Choix de Claude après relecture (à vérifier par le patron)

- **Compte maître de l'agence** (« owner », sans adresse mail) : il voit tout dans la page RH, comme la Direction, mais ne reçoit pas de mail.

- **Prospection d'une personne** = mails envoyés à la main depuis le CRM : `outgoing_mails` envoyés par elle (CRM Pro) + `prospect_activities` `kind='EMAIL'` dont elle est l'auteur (CRM Talents). Les envois automatiques des séquences ne comptent pas. Une **réponse** = un message reçu en réponse (compté par message). Cette définition reste la même partout (PDF, résumé, Ma semaine en chiffres).
- **App de bureau et comptes clients** : Ctrl+K, résumé du matin, actions rapides de l'icône et « Quoi de neuf » ne sont proposés qu'aux comptes de l'équipe. `/api/moi/journee` renvoie aussi le rôle ; pour un compte talent ou entreprise, l'app n'affiche que ce qui le concerne. Le **mode live** marche pour tout le monde (les talents streament aussi).

## Après la relecture du code de l'app

- Raccourci global **Ctrl+Maj+Espace** au lieu de Ctrl+Maj+C : Ctrl+Maj+C est le « copier » des terminaux et l'outil d'inspection des navigateurs, l'app l'aurait bloqué partout.
- Glisser-déposer limité au formulaire (ou à la fenêtre) sous le curseur, avec un seul champ fichier qui accepte ce type : jamais d'envoi dans un champ ailleurs dans la page.

## Laissé au constructeur

Mise en page exacte du PDF, libellés, ordre des blocs secondaires, valeurs par défaut des réglages de l'app.
