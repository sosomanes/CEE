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
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS clients (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  login_id TEXT NOT NULL UNIQUE,
  email TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'invite',
  installation_date TEXT,
  admin_note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  last_login_at TEXT,
  form_submitted_at TEXT,
  nom TEXT, adresse TEXT, telephone TEXT, contact_email TEXT,
  surface REAL, compteur TEXT, type_chauffage TEXT, nb_radiateurs INTEGER,
  type_radiateurs TEXT, isolation TEXT, chaudiere TEXT, marque_chaudiere TEXT,
  pdf_file TEXT, pdf_name TEXT, pdf_uploaded_at TEXT
);
CREATE TABLE IF NOT EXISTS requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  subject TEXT NOT NULL,
  message TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'nouvelle',
  admin_reply TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  message TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_requests_client ON requests(client_id);
CREATE INDEX IF NOT EXISTS idx_events_client ON events(client_id);
`;
open();

const FORM_FIELDS = ['nom', 'adresse', 'telephone', 'contact_email', 'surface', 'compteur', 'type_chauffage',
  'nb_radiateurs', 'type_radiateurs', 'isolation', 'chaudiere', 'marque_chaudiere'];

module.exports = {
  FORM_FIELDS,
  DB_FILE,
  reopen() { db.close(); open(); },

  // --- Clients ---
  createClient({ loginId, email, passwordHash }) {
    const r = db.prepare('INSERT INTO clients (login_id, email, password_hash, created_at) VALUES (?, ?, ?, ?)')
      .run(loginId, email, passwordHash, now());
    return Number(r.lastInsertRowid);
  },
  getClient: (id) => db.prepare('SELECT * FROM clients WHERE id = ?').get(id),
  getClientByLogin: (loginId) => db.prepare('SELECT * FROM clients WHERE login_id = ? COLLATE NOCASE').get(loginId),
  getClientByEmail: (email) => db.prepare('SELECT * FROM clients WHERE email = ? COLLATE NOCASE').get(email),
  listClients({ status, q } = {}) {
    let sql = `SELECT c.*, (SELECT COUNT(*) FROM requests r WHERE r.client_id = c.id AND r.status != 'traitee') AS open_requests
               FROM clients c WHERE 1 = 1`;
    const params = [];
    if (status) { sql += ' AND c.status = ?'; params.push(status); }
    if (q) {
      sql += ' AND (c.login_id LIKE ? OR c.email LIKE ? OR c.nom LIKE ? OR c.telephone LIKE ? OR c.adresse LIKE ?)';
      const like = `%${q}%`;
      params.push(like, like, like, like, like);
    }
    sql += ' ORDER BY open_requests > 0 DESC, c.created_at DESC';
    return db.prepare(sql).all(...params);
  },
  countByStatus() {
    const rows = db.prepare('SELECT status, COUNT(*) AS n FROM clients GROUP BY status').all();
    return Object.fromEntries(rows.map((r) => [r.status, r.n]));
  },
  updateClientForm(id, data, pdf) {
    const sets = FORM_FIELDS.map((f) => `${f} = ?`);
    const params = FORM_FIELDS.map((f) => data[f] ?? null);
    if (pdf) { sets.push('pdf_file = ?', 'pdf_name = ?', 'pdf_uploaded_at = ?'); params.push(pdf.file, pdf.name, now()); }
    sets.push("form_submitted_at = COALESCE(form_submitted_at, ?)"); params.push(now());
    sets.push("status = CASE WHEN status = 'invite' THEN 'fiche_recue' ELSE status END");
    db.prepare(`UPDATE clients SET ${sets.join(', ')} WHERE id = ?`).run(...params, id);
  },
  setStatus: (id, status, installationDate) =>
    db.prepare('UPDATE clients SET status = ?, installation_date = ? WHERE id = ?').run(status, installationDate || null, id),
  setNote: (id, note) => db.prepare('UPDATE clients SET admin_note = ? WHERE id = ?').run(note, id),
  setPdf: (id, pdf) =>
    db.prepare('UPDATE clients SET pdf_file = ?, pdf_name = ?, pdf_uploaded_at = ? WHERE id = ?').run(pdf.file, pdf.name, now(), id),
  setPassword: (id, hash) => db.prepare('UPDATE clients SET password_hash = ? WHERE id = ?').run(hash, id),
  touchLogin: (id) => db.prepare('UPDATE clients SET last_login_at = ? WHERE id = ?').run(now(), id),
  deleteClient: (id) => db.prepare('DELETE FROM clients WHERE id = ?').run(id),

  // --- Demandes ---
  createRequest(clientId, subject, message) {
    const t = now();
    db.prepare('INSERT INTO requests (client_id, subject, message, created_at, updated_at) VALUES (?, ?, ?, ?, ?)')
      .run(clientId, subject, message, t, t);
  },
  getRequest: (id) => db.prepare('SELECT * FROM requests WHERE id = ?').get(id),
  listRequestsForClient: (clientId) =>
    db.prepare('SELECT * FROM requests WHERE client_id = ? ORDER BY created_at DESC').all(clientId),
  listRequests({ status } = {}) {
    let sql = `SELECT r.*, c.login_id, c.nom, c.email FROM requests r JOIN clients c ON c.id = r.client_id`;
    const params = [];
    if (status) { sql += ' WHERE r.status = ?'; params.push(status); }
    sql += " ORDER BY CASE r.status WHEN 'nouvelle' THEN 0 WHEN 'en_cours' THEN 1 ELSE 2 END, r.created_at DESC";
    return db.prepare(sql).all(...params);
  },
  countRequestsByStatus() {
    const rows = db.prepare('SELECT status, COUNT(*) AS n FROM requests GROUP BY status').all();
    return Object.fromEntries(rows.map((r) => [r.status, r.n]));
  },
  updateRequest: (id, status, reply) =>
    db.prepare('UPDATE requests SET status = ?, admin_reply = ?, updated_at = ? WHERE id = ?').run(status, reply, now(), id),

  // --- Paramètres ---
  getSetting: (key) => db.prepare('SELECT value FROM settings WHERE key = ?').get(key)?.value ?? null,
  setSetting: (key, value) => {
    if (value === null || value === undefined || value === '') db.prepare('DELETE FROM settings WHERE key = ?').run(key);
    else db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, String(value));
  },

  // --- Historique ---
  addEvent: (clientId, message) =>
    db.prepare('INSERT INTO events (client_id, message, created_at) VALUES (?, ?, ?)').run(clientId, message, now()),
  listEvents: (clientId) => db.prepare('SELECT * FROM events WHERE client_id = ? ORDER BY id DESC').all(clientId),
};
