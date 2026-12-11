require('dotenv').config({ quiet: true });
const path = require('path');
const express = require('express');
const cookieSession = require('cookie-session');
const config = require('./config');
const constants = require('./constants');
const { fmtDate } = require('./util');
const { icon } = require('./icons');

const app = express();
app.engine('ejs', require('ejs').__express);
app.set('view engine', 'ejs');
app.set('views', path.join(config.root, 'views'));
app.set('trust proxy', config.trustProxy);
app.disable('x-powered-by');

app.use((req, res, next) => {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'SAMEORIGIN',
    'Referrer-Policy': 'same-origin',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
    'Cross-Origin-Opener-Policy': 'same-origin',
    // Seuls les scripts du site lui-même peuvent s'exécuter.
    'Content-Security-Policy': [
      "default-src 'self'",
      "script-src 'self'",
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
      "font-src 'self' https://fonts.gstatic.com",
      "img-src 'self' data:",
      "connect-src 'self'",
      "object-src 'none'",
      "base-uri 'none'",
      "form-action 'self'",
      "frame-ancestors 'self'",
    ].join('; '),
  });
  if (config.isProd) res.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  next();
});
app.use('/static', express.static(path.join(config.root, 'public'), { maxAge: '1d' }));
app.use(express.urlencoded({ extended: false, limit: '100kb' }));
app.use(cookieSession({
  name: 'gee_session',
  keys: [config.sessionSecret],
  httpOnly: true,
  sameSite: 'lax',
  secure: config.isProd,
  maxAge: 8 * 60 * 60 * 1000,
}));

// Protection CSRF : les formulaires doivent venir de ce site.
app.use((req, res, next) => {
  if (req.method !== 'POST') return next();
  const origin = req.get('origin') || req.get('referer');
  if (origin) {
    try {
      const host = new URL(origin).host;
      if (host === req.get('host') || host === new URL(config.baseUrl).host) return next();
    } catch { /* origine invalide */ }
    return res.status(403).send('Requête refusée.');
  }
  next();
});

// Messages flash + helpers disponibles dans toutes les vues.
app.use((req, res, next) => {
  res.locals.flash = req.session.flash || null;
  if (req.session.flash) req.session.flash = null;
  req.flash = (type, msg) => { req.session.flash = { type, msg }; };
  res.locals.area = 'commercial';
  res.locals.commercial = null;
  res.locals.isAdmin = !!req.session.admin;
  res.locals.companyName = config.companyName;
  res.locals.baseUrl = config.baseUrl;
  res.locals.adminPath = config.adminPath;
  // Thème choisi par le visiteur (cookie « theme »), sinon celui de l'appareil.
  const themeCookie = /(?:^|;\s*)theme=(light|dark)/.exec(req.headers.cookie || '');
  res.locals.theme = themeCookie ? themeCookie[1] : 'auto';
  res.locals.maxPdfMb = config.maxPdfMb;
  res.locals.fmtDate = fmtDate;
  res.locals.icon = icon;
  res.locals.path = req.path;
  res.locals.initials = (name) => (name || '').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
  Object.assign(res.locals, constants);
  next();
});

// Aucun moteur de recherche ne doit indexer le site (sans révéler l'adresse de l'admin).
app.get('/robots.txt', (req, res) => res.type('text/plain').send('User-agent: *\nDisallow: /\n'));
app.get('/favicon.ico', (req, res) => res.redirect(301, '/static/img/logo.png'));

app.use(config.adminPath, require('./routes/admin'));
app.use('/', require('./routes/commercial'));

app.use((req, res) => res.status(404).render('error', { title: 'Page introuvable', message: 'Cette page n’existe pas.' }));
app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).render('error', { title: 'Erreur', message: 'Une erreur est survenue. Merci de réessayer.' });
});

if (require.main === module) {
  app.listen(config.port, () => {
    console.log(`Site prêt : ${config.baseUrl}  (admin : ${config.baseUrl}${config.adminPath})`);
  });
}

module.exports = app;
