// Fait tourner le site dans une fonction Netlify (mode test).
// La base SQLite et les PDF vivent dans /tmp le temps d'une requête et sont
// sauvegardés dans Netlify Blobs, pour survivre aux redémarrages de la fonction.
// Limites : PDF de 4 Mo maximum, et deux enregistrements à la même seconde
// peuvent s'écraser (suffisant pour tester, pas pour la production).
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

// Retrouve le dossier qui contient views/ (le code est empaqueté par Netlify).
const candidates = [process.env.LAMBDA_TASK_ROOT, process.cwd(), path.join(__dirname, '..', '..'), path.join(__dirname, '..', '..', '..')];
process.env.APP_ROOT = process.env.APP_ROOT || candidates.find((d) => d && fs.existsSync(path.join(d, 'views'))) || process.cwd();
process.env.CEE_STORAGE = 'netlify';
process.env.DATA_DIR = '/tmp/cee-data';
process.env.NODE_ENV = process.env.NODE_ENV || 'production';
process.env.TRUST_PROXY = process.env.TRUST_PROXY || '1';
// Deux PDF par envoi et une limite de 6 Mo par requête sur Netlify : 2 Mo par fichier.
process.env.PDF_MAX_MB = process.env.PDF_MAX_MB || '2';

const serverless = require('serverless-http');
const { connectLambda, getStore } = require('@netlify/blobs');
const files = require('../../src/files');
// Le site est chargé au premier appel, une fois la clé de session prête.
let db = null;
let handle = null;

const DB_KEY = 'db/cee.sqlite';
const pdfKey = (name) => `pdf/${name}`;
let store = null;
// Lecture « forte » (toujours la dernière version) sur Netlify ; repli si l'environnement local ne la gère pas.
let consistency = 'strong';
const openStore = () => getStore({ name: 'cee', consistency });
let localEtag = null;
let pending = [];

// Copie des PDF vers Netlify Blobs (attendue avant la fin de la requête).
files.onSaved = (name, buffer) => pending.push(store.set(pdfKey(name), buffer));
files.onDeleted = (name) => pending.push(store.delete(pdfKey(name)));
files.fetchMissing = async (name, localPath) => {
  const data = await store.get(pdfKey(name), { type: 'arrayBuffer' });
  if (data) fs.writeFileSync(localPath, Buffer.from(data));
};

const hash = (file) => (fs.existsSync(file) ? crypto.createHash('sha1').update(fs.readFileSync(file)).digest('hex') : '');

/** Au premier appel : clé de session (créée une fois et gardée dans Blobs si elle n'est pas définie), puis chargement du site. */
async function init() {
  if (!process.env.SESSION_SECRET) {
    let secret = await store.get('config/session-secret');
    if (!secret) {
      secret = crypto.randomBytes(32).toString('hex');
      await store.set('config/session-secret', secret, { onlyIfNew: true });
      secret = (await store.get('config/session-secret')) || secret;
    }
    process.env.SESSION_SECRET = secret;
  }
  db = require('../../src/db');
  const app = require('../../src/server');
  // Les URL arrivent parfois préfixées par le chemin de la fonction.
  handle = serverless(app, { basePath: '/.netlify/functions/app', binary: ['application/pdf', 'image/*', 'font/*'] });
}

exports.handler = async (event, context) => {
  connectLambda(event);
  store = openStore();
  pending = [];

  // Netlify termine le HTTPS : on le signale au site (cookies sécurisés), avec la vraie IP du visiteur.
  event.headers = event.headers || {};
  event.headers['x-forwarded-proto'] = 'https';
  if (event.headers['x-nf-client-connection-ip']) event.headers['x-forwarded-for'] = event.headers['x-nf-client-connection-ip'];

  // 1. État de la base dans Blobs (et choix du mode de lecture au premier appel).
  let meta;
  try {
    meta = await store.getMetadata(DB_KEY);
  } catch (err) {
    if (consistency !== 'strong' || !/uncachedEdgeURL/.test(err.message)) throw err;
    consistency = 'eventual';
    store = openStore();
    meta = await store.getMetadata(DB_KEY);
  }
  if (!handle) await init();

  // Récupère la dernière version de la base si une autre instance l'a modifiée.
  if (meta && meta.etag !== localEtag) {
    const data = await store.get(DB_KEY, { type: 'arrayBuffer' });
    fs.writeFileSync(db.DB_FILE, Buffer.from(data));
    db.reopen();
    localEtag = meta.etag;
  } else if (!meta && localEtag) {
    // La base a été supprimée du stockage : on repart de zéro.
    fs.rmSync(db.DB_FILE, { force: true });
    db.reopen();
    localEtag = null;
  }

  // 2. Traite la requête.
  const before = hash(db.DB_FILE);
  const response = await handle(event, context);

  // 3. Sauvegarde la base si elle a changé, et les PDF ajoutés ou supprimés.
  if (hash(db.DB_FILE) !== before || !meta) {
    const result = await store.set(DB_KEY, fs.readFileSync(db.DB_FILE));
    localEtag = result.etag || (await store.getMetadata(DB_KEY))?.etag || null;
  }
  await Promise.all(pending);
  return response;
};
