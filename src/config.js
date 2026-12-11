const path = require('path');
const crypto = require('crypto');

// APP_ROOT permet de retrouver views/ et public/ quand le code est empaqueté (Netlify).
const root = process.env.APP_ROOT || path.join(__dirname, '..');
const port = Number(process.env.PORT) || 3000;
const isProd = process.env.NODE_ENV === 'production';

let adminPassword = process.env.ADMIN_PASSWORD;
if (!adminPassword) {
  if (isProd) throw new Error('ADMIN_PASSWORD doit être défini en production.');
  adminPassword = crypto.randomBytes(6).toString('base64url');
  console.warn(`[config] ADMIN_PASSWORD non défini : mot de passe admin temporaire = ${adminPassword}`);
}

let sessionSecret = process.env.SESSION_SECRET;
if (!sessionSecret) {
  if (isProd) throw new Error('SESSION_SECRET doit être défini en production.');
  sessionSecret = crypto.randomBytes(32).toString('hex');
}

module.exports = {
  port,
  isProd,
  root,
  // 'netlify' : base et PDF sauvegardés dans Netlify Blobs (voir netlify/functions/app.js).
  storage: process.env.CEE_STORAGE || 'disk',
  // Nombre de proxys devant le site (Render : 1). Sans proxy : 0, sinon l'IP peut être falsifiée.
  trustProxy: process.env.TRUST_PROXY !== undefined ? Number(process.env.TRUST_PROXY) || 0 : (process.env.RENDER ? 1 : 0),
  baseUrl: (process.env.BASE_URL || process.env.RENDER_EXTERNAL_URL || process.env.URL || `http://localhost:${port}`).replace(/\/+$/, ''),
  // Adresse de l'espace admin. Gardez-la secrète ; changez-la avec la variable ADMIN_PATH.
  adminPath: '/' + (process.env.ADMIN_PATH || 'espace-gestion-rgwukg43y3').replace(/^\/+|\/+$/g, ''),
  adminUser: process.env.ADMIN_USER || 'admin',
  adminPassword,
  sessionSecret,
  dataDir: path.resolve(root, process.env.DATA_DIR || 'data'),
  maxPdfMb: Number(process.env.PDF_MAX_MB) || 10,
  get maxPdfBytes() { return this.maxPdfMb * 1024 * 1024; },
  companyName: 'Groupe Expert Écologie',
  smtp: {
    host: process.env.SMTP_HOST || '',
    port: Number(process.env.SMTP_PORT) || 587,
    secure: process.env.SMTP_SECURE === 'true',
    user: process.env.SMTP_USER || '',
    pass: process.env.SMTP_PASS || '',
  },
  mailFrom: process.env.MAIL_FROM || 'Groupe Expert Écologie <no-reply@localhost>',
  adminNotifyEmail: process.env.ADMIN_NOTIFY_EMAIL || '',
};
