const fs = require('fs');
const path = require('path');
// getBuiltinModule évite que l'empaquetage de Netlify (esbuild) ne réécrive « node:sqlite ».
const { DatabaseSync } = process.getBuiltinModule ? process.getBuiltinModule('node:sqlite') : require('node:sqlite');
const config = require('./config');
const { now } = require('./util');

fs.mkdirSync(path.join(config.dataDir, 'uploads'), { recursive: true });
const DB_FILE = path.join(config.dataDir, 'cee.sqlite');
let db;

/** Ouvre (ou rouvre) la base. Sur Netlify, le fichier est remplacé entre deux requêtes. */
function open() {
  db = new DatabaseSync(DB_FILE);
  // Sur Netlify, un seul fichier (pas de WAL) pour pouvoir le sauvegarder tel quel.
  db.exec(`PRAGMA journal_mode = ${config.storage === 'netlify' ? 'DELETE' : 'WAL'}; PRAGMA foreign_keys = ON;`);
  db.exec(SCHEMA);
  // Ajouts de colonnes sur une base existante.
  const cols = db.prepare('PRAGMA table_info(dossiers)').all().map((c) => c.name);
  for (const col of ['justif_file', 'justif_name', 'justif_uploaded_at']) {
    if (!cols.includes(col)) db.exec(`ALTER TABLE dossiers ADD COLUMN ${col} TEXT`);
  }
}

const SCHEMA = `
-- Anciennes tables (version « accès envoyé au client ») : données de test, supprimées.
DROP TABLE IF EXISTS requests;
DROP TABLE IF EXISTS events;
DROP TABLE IF EXISTS clients;

CREATE TABLE IF NOT EXISTS commerciaux (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  login_id TEXT NOT NULL UNIQUE,
  email TEXT NOT NULL,
  nom TEXT NOT NULL DEFAULT '',
  password_hash TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  last_login_at TEXT
);
CREATE TABLE IF NOT EXISTS dossiers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  commercial_id INTEGER NOT NULL REFERENCES commerciaux(id),
  status TEXT NOT NULL DEFAULT 'fiche_recue',
  installation_date TEXT,
  admin_note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  nom TEXT, adresse TEXT, telephone TEXT, contact_email TEXT,
  surface REAL, compteur TEXT, type_chauffage TEXT, nb_radiateurs INTEGER,
  type_radiateurs TEXT, isolation TEXT, chaudiere TEXT, marque_chaudiere TEXT,
  pdf_file TEXT, pdf_name TEXT, pdf_uploaded_at TEXT,
  justif_file TEXT, justif_name TEXT, justif_uploaded_at TEXT
);
CREATE TABLE IF NOT EXISTS demandes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  dossier_id INTEGER NOT NULL REFERENCES dossiers(id) ON DELETE CASCADE,
  subject TEXT NOT NULL,
  message TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'nouvelle',
  admin_reply TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS historique (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  dossier_id INTEGER NOT NULL REFERENCES dossiers(id) ON DELETE CASCADE,
  message TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_dossiers_commercial ON dossiers(commercial_id);
CREATE INDEX IF NOT EXISTS idx_demandes_dossier ON demandes(dossier_id);
CREATE INDEX IF NOT EXISTS idx_historique_dossier ON historique(dossier_id);
`;
open();

const FORM_FIELDS = ['nom', 'adresse', 'telephone', 'contact_email', 'surface', 'compteur', 'type_chauffage',
  'nb_radiateurs', 'type_radiateurs', 'isolation', 'chaudiere', 'marque_chaudiere', 'installation_date'];
// Colonnes de chaque document : avis -> pdf_*, justif -> justif_*.
const DOC_COLS = { avis: 'pdf', justif: 'justif' };

const OPEN_REQ = `(SELECT COUNT(*) FROM demandes r WHERE r.dossier_id = d.id AND r.status != 'traitee')`;

module.exports = {
  FORM_FIELDS,
  DB_FILE,
  reopen() { db.close(); open(); },

  // --- Commerciaux ---
  createCommercial({ loginId, email, nom, passwordHash }) {
    const r = db.prepare('INSERT INTO commerciaux (login_id, email, nom, password_hash, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(loginId, email, nom || '', passwordHash, now());
    return Number(r.lastInsertRowid);
  },
  getCommercial: (id) => db.prepare('SELECT * FROM commerciaux WHERE id = ?').get(id),
  getCommercialByLogin: (loginId) => db.prepare('SELECT * FROM commerciaux WHERE login_id = ? COLLATE NOCASE').get(loginId),
  getCommercialByEmail: (email) => db.prepare('SELECT * FROM commerciaux WHERE email = ? COLLATE NOCASE').get(email),
  listCommerciaux() {
    return db.prepare(`SELECT c.*,
        (SELECT COUNT(*) FROM dossiers d WHERE d.commercial_id = c.id) AS nb_dossiers,
        (SELECT COUNT(*) FROM dossiers d WHERE d.commercial_id = c.id AND d.status != 'termine') AS nb_en_cours,
        (SELECT COUNT(*) FROM dossiers d WHERE d.commercial_id = c.id AND d.status = 'termine') AS nb_termines
      FROM commerciaux c ORDER BY c.active DESC, c.nom COLLATE NOCASE, c.email`).all();
  },
  updateCommercialNom: (id, nom) => db.prepare('UPDATE commerciaux SET nom = ? WHERE id = ?').run(nom, id),
  setCommercialActive: (id, active) => db.prepare('UPDATE commerciaux SET active = ? WHERE id = ?').run(active ? 1 : 0, id),
  setPassword: (id, hash) => db.prepare('UPDATE commerciaux SET password_hash = ? WHERE id = ?').run(hash, id),
  touchLogin: (id) => db.prepare('UPDATE commerciaux SET last_login_at = ? WHERE id = ?').run(now(), id),
  deleteCommercial: (id) => db.prepare('DELETE FROM commerciaux WHERE id = ?').run(id),

  // --- Dossiers clients ---
  DOC_COLS,
  createDossier(commercialId, data, docs) {
    const t = now();
    const cols = [...FORM_FIELDS, 'commercial_id', 'created_at', 'updated_at'];
    const vals = [...FORM_FIELDS.map((f) => data[f] ?? null), commercialId, t, t];
    for (const [key, doc] of Object.entries(docs)) {
      const c = DOC_COLS[key];
      cols.push(`${c}_file`, `${c}_name`, `${c}_uploaded_at`);
      vals.push(doc.file, doc.name, t);
    }
    const r = db.prepare(`INSERT INTO dossiers (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`).run(...vals);
    return Number(r.lastInsertRowid);
  },
  getDossier: (id) => db.prepare(`SELECT d.*, c.nom AS commercial_nom, c.email AS commercial_email, c.login_id AS commercial_login
    FROM dossiers d JOIN commerciaux c ON c.id = d.commercial_id WHERE d.id = ?`).get(id),
  listDossiers({ status, q, commercialId } = {}) {
    let sql = `SELECT d.*, c.nom AS commercial_nom, c.email AS commercial_email, ${OPEN_REQ} AS open_requests,
               (SELECT COUNT(*) FROM demandes r WHERE r.dossier_id = d.id AND r.admin_reply != '') AS answered_requests
               FROM dossiers d JOIN commerciaux c ON c.id = d.commercial_id WHERE 1 = 1`;
    const params = [];
    if (commercialId) { sql += ' AND d.commercial_id = ?'; params.push(commercialId); }
    if (status) { sql += ' AND d.status = ?'; params.push(status); }
    if (q) {
      sql += ' AND (d.nom LIKE ? OR d.contact_email LIKE ? OR d.telephone LIKE ? OR d.adresse LIKE ? OR c.nom LIKE ? OR c.email LIKE ?)';
      const like = `%${q}%`;
      params.push(like, like, like, like, like, like);
    }
    sql += ' ORDER BY open_requests > 0 DESC, d.created_at DESC';
    return db.prepare(sql).all(...params);
  },
  countByStatus(commercialId) {
    const rows = commercialId
      ? db.prepare('SELECT status, COUNT(*) AS n FROM dossiers WHERE commercial_id = ? GROUP BY status').all(commercialId)
      : db.prepare('SELECT status, COUNT(*) AS n FROM dossiers GROUP BY status').all();
    return Object.fromEntries(rows.map((r) => [r.status, r.n]));
  },
  updateDossierForm(id, data) {
    const sets = FORM_FIELDS.map((f) => `${f} = ?`);
    const params = FORM_FIELDS.map((f) => data[f] ?? null);
    db.prepare(`UPDATE dossiers SET ${sets.join(', ')}, updated_at = ? WHERE id = ?`).run(...params, now(), id);
  },
  setDoc(id, key, doc) {
    const c = DOC_COLS[key];
    db.prepare(`UPDATE dossiers SET ${c}_file = ?, ${c}_name = ?, ${c}_uploaded_at = ?, updated_at = ? WHERE id = ?`).run(doc.file, doc.name, now(), now(), id);
  },
  setStatus: (id, status, installationDate) =>
    db.prepare('UPDATE dossiers SET status = ?, installation_date = ?, updated_at = ? WHERE id = ?').run(status, installationDate || null, now(), id),
  setNote: (id, note) => db.prepare('UPDATE dossiers SET admin_note = ? WHERE id = ?').run(note, id),
  deleteDossier: (id) => db.prepare('DELETE FROM dossiers WHERE id = ?').run(id),

  // --- Demandes (liées à un dossier) ---
  createRequest(dossierId, subject, message) {
    const t = now();
    db.prepare('INSERT INTO demandes (dossier_id, subject, message, created_at, updated_at) VALUES (?, ?, ?, ?, ?)')
      .run(dossierId, subject, message, t, t);
  },
  getRequest: (id) => db.prepare('SELECT * FROM demandes WHERE id = ?').get(id),
  listRequestsForDossier: (dossierId) =>
    db.prepare('SELECT * FROM demandes WHERE dossier_id = ? ORDER BY created_at DESC').all(dossierId),
  listRequests({ status } = {}) {
    let sql = `SELECT r.*, d.nom, c.nom AS commercial_nom, c.email AS commercial_email
               FROM demandes r JOIN dossiers d ON d.id = r.dossier_id JOIN commerciaux c ON c.id = d.commercial_id`;
    const params = [];
    if (status) { sql += ' WHERE r.status = ?'; params.push(status); }
    sql += " ORDER BY CASE r.status WHEN 'nouvelle' THEN 0 WHEN 'en_cours' THEN 1 ELSE 2 END, r.created_at DESC";
    return db.prepare(sql).all(...params);
  },
  countRequestsByStatus() {
    const rows = db.prepare('SELECT status, COUNT(*) AS n FROM demandes GROUP BY status').all();
    return Object.fromEntries(rows.map((r) => [r.status, r.n]));
  },
  updateRequest: (id, status, reply) =>
    db.prepare('UPDATE demandes SET status = ?, admin_reply = ?, updated_at = ? WHERE id = ?').run(status, reply, now(), id),

  // --- Paramètres ---
  getSetting: (key) => db.prepare('SELECT value FROM settings WHERE key = ?').get(key)?.value ?? null,
  setSetting: (key, value) => {
    if (value === null || value === undefined || value === '') db.prepare('DELETE FROM settings WHERE key = ?').run(key);
    else db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, String(value));
  },

  // --- Historique d'un dossier ---
  addEvent: (dossierId, message) =>
    db.prepare('INSERT INTO historique (dossier_id, message, created_at) VALUES (?, ?, ?)').run(dossierId, message, now()),
  listEvents: (dossierId) => db.prepare('SELECT * FROM historique WHERE dossier_id = ? ORDER BY id DESC').all(dossierId),
};
