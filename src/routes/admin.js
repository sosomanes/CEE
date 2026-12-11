const express = require('express');
const bcrypt = require('bcryptjs');
const db = require('../db');
const config = require('../config');
const { STEPS, STEP_KEYS, stepLabel, REQUEST_STATUSES } = require('../constants');
const { requireAdmin, tooManyAttempts, recordFailure, clearFailures } = require('../auth');
const { sendMail, fillInvite, isConfigured, DEFAULT_INVITE_SUBJECT, DEFAULT_INVITE_BODY } = require('../mail');
const settings = require('../settings');
const { ensurePdf, deletePdf } = require('../form');
const { newLoginId, newPassword, isEmail, str, safeEqual } = require('../util');

const router = express.Router();
const A = config.adminPath;
router.use((req, res, next) => { res.locals.area = 'admin'; next(); });

// --- Connexion ---
router.get('/connexion', (req, res) => {
  if (req.session.admin) return res.redirect(`${A}`);
  res.render('admin/login', { title: 'Connexion admin', error: null });
});

router.post('/connexion', (req, res) => {
  const ipKey = 'admin-ip:' + req.ip;
  const userKey = 'admin-user';
  if (tooManyAttempts(ipKey, userKey)) {
    return res.status(429).render('admin/login', { title: 'Connexion admin', error: 'Trop de tentatives. Réessayez dans 15 minutes.' });
  }
  const okUser = safeEqual(str(req.body?.username, 100), config.adminUser);
  const okPass = safeEqual(str(req.body?.password, 200), config.adminPassword);
  if (!okUser || !okPass) {
    recordFailure(ipKey, userKey);
    return res.status(401).render('admin/login', { title: 'Connexion admin', error: 'Identifiants incorrects.' });
  }
  clearFailures(ipKey, userKey);
  req.session = { admin: true };
  res.redirect(`${A}`);
});

router.post('/deconnexion', (req, res) => {
  req.session = null;
  res.redirect(`${A}/connexion`);
});

router.use(requireAdmin);

// --- Tableau de bord : tous les dossiers ---
router.get('/', (req, res) => {
  const status = STEP_KEYS.includes(req.query.statut) ? req.query.statut : '';
  const q = str(req.query.q, 100);
  const commercial = db.getCommercial(Number(req.query.commercial) || 0) || null;
  res.render('admin/dashboard', {
    title: 'Dossiers',
    dossiers: db.listDossiers({ status, q, commercialId: commercial?.id }),
    counts: db.countByStatus(commercial?.id),
    requestCounts: db.countRequestsByStatus(),
    commerciaux: db.listCommerciaux(),
    commercial,
    status,
    q,
  });
});

// --- Commerciaux ---
router.get('/commerciaux', (req, res) => {
  res.render('admin/commerciaux', { title: 'Commerciaux', commerciaux: db.listCommerciaux() });
});

const inviteView = (values, error) => ({ title: 'Ajouter un commercial', values, error, smtpConfigured: isConfigured() });

router.get('/commerciaux/ajouter', (req, res) => {
  res.render('admin/invite', inviteView({ email: '', nom: '', subject: DEFAULT_INVITE_SUBJECT, body: DEFAULT_INVITE_BODY }, null));
});

router.post('/commerciaux/ajouter', async (req, res) => {
  const values = {
    email: str(req.body?.email, 254).toLowerCase(),
    nom: str(req.body?.nom, 100),
    subject: str(req.body?.subject, 200) || DEFAULT_INVITE_SUBJECT,
    body: str(req.body?.body, 10000) || DEFAULT_INVITE_BODY,
  };
  let error = null;
  if (!isEmail(values.email)) error = 'Adresse email invalide.';
  else {
    const existing = db.getCommercialByEmail(values.email);
    if (existing) error = `Un commercial existe déjà avec cet email (${existing.login_id}). Ouvrez sa fiche pour lui renvoyer des accès.`;
  }
  if (error) return res.status(400).render('admin/invite', inviteView(values, error));

  let loginId;
  do loginId = newLoginId(); while (db.getCommercialByLogin(loginId));
  const password = newPassword();
  const id = db.createCommercial({ loginId, email: values.email, nom: values.nom, passwordHash: await bcrypt.hash(password, 10) });
  const mail = await sendMail({ to: values.email, subject: values.subject, text: fillInvite(values.body, { loginId, password }) });
  res.render('admin/credentials', { title: 'Accès créés', commercialId: id, email: values.email, loginId, password, mail, isNew: true });
});

function loadCommercial(req, res, next) {
  const c = db.getCommercial(Number(req.params.id));
  if (!c) return res.status(404).render('error', { title: 'Introuvable', message: 'Ce commercial n’existe pas.' });
  req.commercial = c;
  next();
}

router.get('/commerciaux/:id', loadCommercial, (req, res) => {
  const c = req.commercial;
  res.render('admin/commercial', {
    title: c.nom || c.email,
    c,
    dossiers: db.listDossiers({ commercialId: c.id }),
    counts: db.countByStatus(c.id),
  });
});

router.post('/commerciaux/:id/nom', loadCommercial, (req, res) => {
  db.updateCommercialNom(req.commercial.id, str(req.body?.nom, 100));
  req.flash('success', 'Nom enregistré.');
  res.redirect(`${A}/commerciaux/${req.commercial.id}`);
});

router.post('/commerciaux/:id/nouveaux-acces', loadCommercial, async (req, res) => {
  const c = req.commercial;
  const password = newPassword();
  db.setPassword(c.id, await bcrypt.hash(password, 10));
  const mail = await sendMail({ to: c.email, subject: DEFAULT_INVITE_SUBJECT, text: fillInvite(DEFAULT_INVITE_BODY, { loginId: c.login_id, password }) });
  res.render('admin/credentials', { title: 'Nouveaux accès', commercialId: c.id, email: c.email, loginId: c.login_id, password, mail, isNew: false });
});

router.post('/commerciaux/:id/acces', loadCommercial, (req, res) => {
  const active = req.body?.active === '1';
  db.setCommercialActive(req.commercial.id, active);
  req.flash('success', active ? 'Accès réactivé.' : 'Accès désactivé : ce commercial ne peut plus se connecter. Ses dossiers sont conservés.');
  res.redirect(`${A}/commerciaux/${req.commercial.id}`);
});

router.post('/commerciaux/:id/supprimer', loadCommercial, (req, res) => {
  const c = req.commercial;
  if (db.listDossiers({ commercialId: c.id }).length) {
    req.flash('error', 'Ce commercial a des dossiers : désactivez plutôt son accès (ses dossiers restent consultables).');
    return res.redirect(`${A}/commerciaux/${c.id}`);
  }
  if (req.body?.confirm !== c.login_id) {
    req.flash('error', 'Pour supprimer, recopiez exactement l’identifiant du commercial.');
    return res.redirect(`${A}/commerciaux/${c.id}#danger`);
  }
  db.deleteCommercial(c.id);
  req.flash('success', `Le commercial ${c.login_id} a été supprimé.`);
  res.redirect(`${A}/commerciaux`);
});

// --- Dossier client ---
function loadDossier(req, res, next) {
  const d = db.getDossier(Number(req.params.id));
  if (!d) return res.status(404).render('error', { title: 'Introuvable', message: 'Ce dossier n’existe pas.' });
  req.dossier = d;
  next();
}

router.get('/dossiers/:id', loadDossier, (req, res) => {
  res.render('admin/dossier', {
    title: req.dossier.nom,
    d: req.dossier,
    requests: db.listRequestsForDossier(req.dossier.id),
    events: db.listEvents(req.dossier.id),
    REQUEST_STATUSES,
  });
});

router.get('/dossiers/:id/pdf', loadDossier, async (req, res) => {
  const c = db.DOC_COLS[req.query.doc] || 'pdf';
  const file = await ensurePdf(req.dossier[`${c}_file`]);
  if (!file) return res.status(404).send('Aucun fichier.');
  if (req.query.voir === '1') {
    res.type('application/pdf');
    res.set('Content-Disposition', 'inline');
    return res.sendFile(file);
  }
  res.download(file, req.dossier[`${c}_name`] || 'document.pdf');
});

router.post('/dossiers/:id/statut', loadDossier, async (req, res) => {
  const d = req.dossier;
  const status = STEP_KEYS.includes(req.body?.status) ? req.body.status : d.status;
  const date = /^\d{4}-\d{2}-\d{2}$/.test(req.body?.installation_date || '') ? req.body.installation_date : null;
  const changed = status !== d.status || (date || null) !== (d.installation_date || null);
  if (!changed) { req.flash('info', 'Aucun changement.'); return res.redirect(`${A}/dossiers/${d.id}`); }

  db.setStatus(d.id, status, date);
  const frDate = date && date.split('-').reverse().join('/');
  db.addEvent(d.id, `Statut : ${stepLabel(status)}${date ? ` (installation le ${frDate})` : ''}`);

  let msg = 'Statut mis à jour.';
  if (req.body?.notify === '1') {
    const step = STEPS.find((s) => s.key === status);
    const text = `Bonjour${d.commercial_nom ? ' ' + d.commercial_nom : ''},\n\nLe dossier de ${d.nom} a avancé : ${step.label}.\n${step.info}` +
      `${date ? `\nDate d'installation : ${frDate}` : ''}` +
      `\n\nVoir le dossier : ${config.baseUrl}/espace/dossiers/${d.id}\n\nCordialement,\n${config.companyName}`;
    const mail = await sendMail({ to: d.commercial_email, subject: `Avancement du dossier ${d.nom} – ${config.companyName}`, text });
    msg += mail.sent ? ' Le commercial a été prévenu par email.' : ` (Email non envoyé : ${mail.error})`;
  }
  req.flash('success', msg);
  res.redirect(`${A}/dossiers/${d.id}`);
});

router.post('/dossiers/:id/note', loadDossier, (req, res) => {
  db.setNote(req.dossier.id, str(req.body?.note, 5000));
  req.flash('success', 'Note enregistrée.');
  res.redirect(`${A}/dossiers/${req.dossier.id}#note`);
});

router.post('/dossiers/:id/supprimer', loadDossier, (req, res) => {
  const d = req.dossier;
  if (str(req.body?.confirm, 20).toUpperCase() !== 'SUPPRIMER') {
    req.flash('error', 'Pour supprimer, écrivez SUPPRIMER dans la case.');
    return res.redirect(`${A}/dossiers/${d.id}#danger`);
  }
  deletePdf(d.pdf_file);
  deletePdf(d.justif_file);
  db.deleteDossier(d.id);
  req.flash('success', `Le dossier de ${d.nom} a été supprimé.`);
  res.redirect(`${A}`);
});

// --- Demandes ---
router.get('/demandes', (req, res) => {
  const keys = REQUEST_STATUSES.map((s) => s.key);
  const status = keys.includes(req.query.statut) ? req.query.statut : '';
  res.render('admin/requests', {
    title: 'Demandes',
    requests: db.listRequests({ status }),
    counts: db.countRequestsByStatus(),
    status,
    REQUEST_STATUSES,
  });
});

router.post('/demandes/:id', async (req, res) => {
  const r = db.getRequest(Number(req.params.id));
  if (!r) return res.status(404).render('error', { title: 'Introuvable', message: 'Cette demande n’existe pas.' });
  const keys = REQUEST_STATUSES.map((s) => s.key);
  const status = keys.includes(req.body?.status) ? req.body.status : r.status;
  const reply = str(req.body?.reply, 5000);
  db.updateRequest(r.id, status, reply);

  let msg = 'Demande mise à jour.';
  if (reply && reply !== r.admin_reply && req.body?.notify === '1') {
    const d = db.getDossier(r.dossier_id);
    const text = `Bonjour${d.commercial_nom ? ' ' + d.commercial_nom : ''},\n\nNous avons répondu à votre demande « ${r.subject} » (dossier ${d.nom}) :\n\n${reply}` +
      `\n\nVoir le dossier : ${config.baseUrl}/espace/dossiers/${d.id}\n\nCordialement,\n${config.companyName}`;
    const mail = await sendMail({ to: d.commercial_email, subject: `Réponse à votre demande – ${d.nom}`, text });
    msg += mail.sent ? ' Le commercial a été prévenu par email.' : ` (Email non envoyé : ${mail.error})`;
  }
  req.flash('success', msg);
  res.redirect(req.body?.back === 'list' ? `${A}/demandes` : `${A}/dossiers/${r.dossier_id}#demandes`);
});

// --- Paramètres (envoi des emails) ---
function renderSettings(res, extra = {}) {
  const s = settings.smtp();
  res.render('admin/settings', {
    title: 'Paramètres',
    s,
    values: {
      smtp_host: s.fromEnv ? '' : s.host,
      smtp_port: s.fromEnv ? '' : (s.host ? String(s.port) : ''),
      smtp_secure: s.secure,
      smtp_user: s.fromEnv ? '' : s.user,
      mail_from_name: s.fromName,
      mail_from_email: s.fromEmail,
      admin_notify_email: s.notify,
    },
    errors: {},
    ...extra,
  });
}

router.get('/parametres', (req, res) => renderSettings(res));

router.post('/parametres', (req, res) => {
  const b = req.body || {};
  const values = {
    smtp_host: str(b.smtp_host, 200).toLowerCase(),
    smtp_port: str(b.smtp_port, 5),
    smtp_secure: b.smtp_secure === '1' ? '1' : '0',
    smtp_user: str(b.smtp_user, 254),
    smtp_pass: typeof b.smtp_pass === 'string' ? b.smtp_pass.trim().slice(0, 500) : '',
    clear_pass: b.clear_pass === '1',
    mail_from_name: str(b.mail_from_name, 100),
    mail_from_email: str(b.mail_from_email, 254).toLowerCase(),
    admin_notify_email: str(b.admin_notify_email, 254).toLowerCase(),
  };
  // Google affiche le mot de passe d'application par groupes de 4 lettres séparés
  // par des espaces : on les retire (ces mots de passe n'en contiennent jamais).
  if (/(^|\.)(gmail|googlemail|google)\.com$/.test(values.smtp_host)) values.smtp_pass = values.smtp_pass.replace(/\s+/g, '');
  const errors = {};
  if (values.smtp_host && !/^[a-z0-9.-]+$/.test(values.smtp_host)) errors.smtp_host = 'Adresse de serveur invalide (ex. : smtp.gmail.com).';
  if (values.smtp_host && !/^\d{2,5}$/.test(values.smtp_port)) errors.smtp_port = 'Indiquez le port (465 ou 587 en général).';
  if (values.mail_from_email && !isEmail(values.mail_from_email)) errors.mail_from_email = 'Adresse email invalide.';
  if (values.admin_notify_email && !isEmail(values.admin_notify_email)) errors.admin_notify_email = 'Adresse email invalide.';
  if (!values.smtp_host) Object.assign(values, { smtp_port: '', smtp_secure: '', smtp_user: '' });
  if (Object.keys(errors).length) {
    return res.status(400).render('admin/settings', { title: 'Paramètres', s: settings.smtp(), values: { ...values, smtp_secure: values.smtp_secure === '1' }, errors });
  }
  settings.saveSmtp(values);
  req.flash('success', 'Paramètres enregistrés. Envoyez un email de test pour vérifier.');
  res.redirect(`${A}/parametres`);
});

router.post('/parametres/test', async (req, res) => {
  const to = str(req.body?.to, 254);
  if (!isEmail(to)) {
    req.flash('error', 'Indiquez une adresse valide pour l’email de test.');
    return res.redirect(`${A}/parametres#test`);
  }
  const mail = await sendMail({
    to,
    subject: `Email de test – ${config.companyName}`,
    text: `Bonjour,\n\nCet email confirme que l'envoi des emails de votre site fonctionne.\n\n${config.companyName}`,
  });
  req.flash(mail.sent ? 'success' : 'error', mail.sent ? `Email de test envoyé à ${to}. Vérifiez votre boîte de réception (et les spams).` : `Échec de l’envoi : ${mail.error}.`);
  res.redirect(`${A}/parametres#test`);
});

module.exports = router;
