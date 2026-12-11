const express = require('express');
const bcrypt = require('bcryptjs');
const db = require('../db');
const config = require('../config');
const { STEPS, STEP_KEYS, stepLabel, REQUEST_STATUSES } = require('../constants');
const { requireAdmin, tooManyAttempts, recordFailure, clearFailures } = require('../auth');
const { sendMail, fillInvite, DEFAULT_INVITE_SUBJECT, DEFAULT_INVITE_BODY, smtpConfigured } = require('../mail');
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

// --- Tableau de bord ---
router.get('/', (req, res) => {
  const status = STEP_KEYS.includes(req.query.statut) ? req.query.statut : '';
  const q = str(req.query.q, 100);
  res.render('admin/dashboard', {
    title: 'Clients',
    clients: db.listClients({ status, q }),
    counts: db.countByStatus(),
    requestCounts: db.countRequestsByStatus(),
    status,
    q,
  });
});

// --- Invitation d'un client ---
router.get('/inviter', (req, res) => {
  res.render('admin/invite', {
    title: 'Inviter un client',
    values: { email: '', subject: DEFAULT_INVITE_SUBJECT, body: DEFAULT_INVITE_BODY },
    error: null,
    smtpConfigured,
  });
});

router.post('/inviter', async (req, res) => {
  const values = {
    email: str(req.body?.email, 254).toLowerCase(),
    subject: str(req.body?.subject, 200) || DEFAULT_INVITE_SUBJECT,
    body: str(req.body?.body, 10000) || DEFAULT_INVITE_BODY,
  };
  let error = null;
  if (!isEmail(values.email)) error = 'Adresse email invalide.';
  else {
    const existing = db.getClientByEmail(values.email);
    if (existing && req.body?.confirm_duplicate !== '1') {
      error = `Un client existe déjà avec cet email (${existing.login_id}). Cochez la case pour créer quand même un nouveau dossier.`;
    }
  }
  if (error) return res.status(400).render('admin/invite', { title: 'Inviter un client', values, error, smtpConfigured });

  let loginId;
  do loginId = newLoginId(); while (db.getClientByLogin(loginId));
  const password = newPassword();
  const id = db.createClient({ loginId, email: values.email, passwordHash: await bcrypt.hash(password, 10) });

  const mail = await sendMail({ to: values.email, subject: values.subject, text: fillInvite(values.body, { loginId, password }) });
  db.addEvent(id, mail.sent ? `Accès envoyés par email à ${values.email}` : `Dossier créé (email non envoyé : ${mail.error})`);

  res.render('admin/credentials', { title: 'Accès créés', clientId: id, email: values.email, loginId, password, mail, isNew: true });
});

// --- Fiche client ---
function loadClient(req, res, next) {
  const client = db.getClient(Number(req.params.id));
  if (!client) return res.status(404).render('error', { title: 'Introuvable', message: 'Ce client n’existe pas.' });
  req.client = client;
  next();
}

router.get('/clients/:id', loadClient, (req, res) => {
  res.render('admin/client', {
    title: req.client.nom || req.client.login_id,
    c: req.client,
    requests: db.listRequestsForClient(req.client.id),
    events: db.listEvents(req.client.id),
    REQUEST_STATUSES,
  });
});

router.get('/clients/:id/pdf', loadClient, async (req, res) => {
  const file = await ensurePdf(req.client.pdf_file);
  if (!file) return res.status(404).send('Aucun fichier.');
  if (req.query.voir === '1') {
    res.type('application/pdf');
    res.set('Content-Disposition', 'inline');
    return res.sendFile(file);
  }
  res.download(file, req.client.pdf_name || 'avis.pdf');
});

router.post('/clients/:id/statut', loadClient, async (req, res) => {
  const c = req.client;
  const status = STEP_KEYS.includes(req.body?.status) ? req.body.status : c.status;
  const date = /^\d{4}-\d{2}-\d{2}$/.test(req.body?.installation_date || '') ? req.body.installation_date : null;
  const changed = status !== c.status || (date || null) !== (c.installation_date || null);
  if (!changed) { req.flash('info', 'Aucun changement.'); return res.redirect(`${A}/clients/${c.id}`); }

  db.setStatus(c.id, status, date);
  db.addEvent(c.id, `Statut : ${stepLabel(status)}${date ? ` (installation le ${date.split('-').reverse().join('/')})` : ''}`);

  let msg = 'Statut mis à jour.';
  if (req.body?.notify === '1') {
    const step = STEPS.find((s) => s.key === status);
    const text = `Bonjour${c.nom ? ' ' + c.nom : ''},\n\nVotre dossier a avancé : ${step.label}.\n${step.client}` +
      `${date ? `\nDate d'installation : ${date.split('-').reverse().join('/')}` : ''}` +
      `\n\nRetrouvez le détail dans votre espace client : ${config.baseUrl}/connexion\n\nCordialement,\n${config.companyName}`;
    const mail = await sendMail({ to: c.contact_email || c.email, subject: `Avancement de votre dossier – ${config.companyName}`, text });
    msg += mail.sent ? ' Le client a été prévenu par email.' : ` (Email non envoyé : ${mail.error})`;
  }
  req.flash('success', msg);
  res.redirect(`${A}/clients/${c.id}`);
});

router.post('/clients/:id/note', loadClient, (req, res) => {
  db.setNote(req.client.id, str(req.body?.note, 5000));
  req.flash('success', 'Note enregistrée.');
  res.redirect(`${A}/clients/${req.client.id}#note`);
});

router.post('/clients/:id/nouveaux-acces', loadClient, async (req, res) => {
  const c = req.client;
  const password = newPassword();
  db.setPassword(c.id, await bcrypt.hash(password, 10));
  const mail = await sendMail({ to: c.email, subject: DEFAULT_INVITE_SUBJECT, text: fillInvite(DEFAULT_INVITE_BODY, { loginId: c.login_id, password }) });
  db.addEvent(c.id, mail.sent ? 'Nouveau mot de passe envoyé par email' : 'Nouveau mot de passe généré (email non envoyé)');
  res.render('admin/credentials', { title: 'Nouveaux accès', clientId: c.id, email: c.email, loginId: c.login_id, password, mail, isNew: false });
});

router.post('/clients/:id/supprimer', loadClient, (req, res) => {
  if (req.body?.confirm !== req.client.login_id) {
    req.flash('error', 'Pour supprimer, recopiez exactement l’identifiant du client.');
    return res.redirect(`${A}/clients/${req.client.id}#danger`);
  }
  deletePdf(req.client.pdf_file);
  db.deleteClient(req.client.id);
  req.flash('success', `Le client ${req.client.login_id} a été supprimé.`);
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
    const c = db.getClient(r.client_id);
    const text = `Bonjour${c.nom ? ' ' + c.nom : ''},\n\nNous avons répondu à votre demande « ${r.subject} » :\n\n${reply}` +
      `\n\nRetrouvez vos échanges dans votre espace client : ${config.baseUrl}/connexion\n\nCordialement,\n${config.companyName}`;
    const mail = await sendMail({ to: c.contact_email || c.email, subject: `Réponse à votre demande – ${config.companyName}`, text });
    msg += mail.sent ? ' Le client a été prévenu par email.' : ` (Email non envoyé : ${mail.error})`;
  }
  req.flash('success', msg);
  res.redirect(req.body?.back === 'list' ? `${A}/demandes` : `${A}/clients/${r.client_id}#demandes`);
});

module.exports = router;
