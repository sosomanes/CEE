const express = require('express');
const bcrypt = require('bcryptjs');
const db = require('../db');
const config = require('../config');
const { requireClient, tooManyAttempts, recordFailure, clearFailures } = require('../auth');
const { uploadPdf, checkPdf, savePdf, deletePdf, ensurePdf, validateForm } = require('../form');
const { notifyAdmin } = require('../mail');
const { str, passwordStamp } = require('../util');

const router = express.Router();
// Le client peut encore modifier sa fiche tant que le devis n'est pas signé.
const canEditForm = (client) => client.status === 'invite' || client.status === 'fiche_recue';

function loadClient(req, res, next) {
  const client = db.getClient(req.session.clientId);
  // Session révoquée si le client a été supprimé ou si son mot de passe a changé.
  if (!client || req.session.pv !== passwordStamp(client.password_hash)) {
    req.session = null;
    return res.redirect('/connexion');
  }
  req.client = client;
  res.locals.client = client;
  next();
}

router.get('/', (req, res) => res.redirect(req.session.clientId ? '/espace' : '/connexion'));

// --- Connexion ---
router.get('/connexion', (req, res) => {
  if (req.session.clientId) return res.redirect('/espace');
  res.render('client/login', { title: 'Connexion', error: null, loginId: '' });
});

router.post('/connexion', async (req, res) => {
  const loginId = str(req.body?.login_id, 20).toUpperCase();
  const password = str(req.body?.password, 100);
  const ipKey = 'client-ip:' + req.ip;
  const idKey = 'client-id:' + loginId;
  if (tooManyAttempts(ipKey, idKey)) {
    return res.status(429).render('client/login', { title: 'Connexion', loginId, error: 'Trop de tentatives. Réessayez dans 15 minutes.' });
  }
  const client = loginId && db.getClientByLogin(loginId);
  if (!client || !(await bcrypt.compare(password, client.password_hash))) {
    recordFailure(ipKey, idKey);
    return res.status(401).render('client/login', { title: 'Connexion', loginId, error: 'Identifiant ou mot de passe incorrect.' });
  }
  clearFailures(ipKey, idKey);
  db.touchLogin(client.id);
  req.session = { clientId: client.id, pv: passwordStamp(client.password_hash) };
  res.redirect(client.form_submitted_at ? '/espace' : '/espace/fiche');
});

router.post('/deconnexion', (req, res) => {
  req.session = null;
  res.redirect('/connexion');
});

// --- Espace client ---
router.get('/espace', requireClient, loadClient, (req, res) => {
  if (!req.client.form_submitted_at) return res.redirect('/espace/fiche');
  res.render('client/dashboard', {
    title: 'Mon espace',
    requests: db.listRequestsForClient(req.client.id),
    canEdit: canEditForm(req.client),
  });
});

router.get('/espace/fiche', requireClient, loadClient, (req, res) => {
  if (req.client.form_submitted_at && !canEditForm(req.client)) return res.redirect('/espace');
  res.render('client/form', { title: 'Ma fiche', values: req.client, errors: {}, formError: null });
});

router.post('/espace/fiche', requireClient, loadClient, uploadPdf, async (req, res) => {
  const client = req.client;
  if (client.form_submitted_at && !canEditForm(client)) return res.redirect('/espace');

  const { data, errors } = validateForm(req.body);
  const pdfError = req.uploadError || checkPdf(req.file);
  // Un PDF valide est enregistré tout de suite : le client n'a pas à le rejoindre en cas d'erreur ailleurs.
  if (req.file && !pdfError) {
    const saved = savePdf(req.file);
    deletePdf(client.pdf_file);
    db.setPdf(client.id, saved);
    Object.assign(client, { pdf_file: saved.file, pdf_name: saved.name });
    if (client.form_submitted_at) db.addEvent(client.id, 'Avis d’imposition remplacé par le client');
  }
  if (pdfError) errors.avis = pdfError;
  else if (!client.pdf_file) errors.avis = 'Joignez votre avis d’imposition au format PDF.';

  if (Object.keys(errors).length) {
    return res.status(400).render('client/form', {
      title: 'Ma fiche',
      values: { ...client, ...req.body, pdf_file: client.pdf_file, pdf_name: client.pdf_name },
      errors,
      formError: 'Certains champs sont à corriger.',
    });
  }

  const firstTime = !client.form_submitted_at;
  db.updateClientForm(client.id, data, null);
  db.addEvent(client.id, firstTime ? 'Fiche envoyée par le client' : 'Fiche modifiée par le client');
  await notifyAdmin(
    `${firstTime ? 'Nouvelle fiche' : 'Fiche modifiée'} – ${data.nom} (${client.login_id})`,
    `${data.nom} (${client.login_id}) a ${firstTime ? 'envoyé' : 'modifié'} sa fiche.\n\n${config.baseUrl}${config.adminPath}/clients/${client.id}`,
  );
  req.flash('success', firstTime ? 'Merci ! Votre fiche a bien été envoyée.' : 'Votre fiche a été mise à jour.');
  res.redirect('/espace');
});

router.get('/espace/pdf', requireClient, loadClient, async (req, res) => {
  const file = await ensurePdf(req.client.pdf_file);
  if (!file) return res.status(404).send('Aucun fichier.');
  res.download(file, req.client.pdf_name || 'avis.pdf');
});

router.post('/espace/demandes', requireClient, loadClient, async (req, res) => {
  const subject = str(req.body?.subject, 150);
  const message = str(req.body?.message, 5000);
  if (!subject || !message) {
    req.flash('error', 'Indiquez un objet et un message pour votre demande.');
    return res.redirect('/espace#demandes');
  }
  db.createRequest(req.client.id, subject, message);
  db.addEvent(req.client.id, `Nouvelle demande : ${subject}`);
  await notifyAdmin(
    `Nouvelle demande – ${req.client.nom || req.client.login_id}`,
    `Objet : ${subject}\n\n${message}\n\n${config.baseUrl}${config.adminPath}/clients/${req.client.id}`,
  );
  req.flash('success', 'Votre demande a bien été envoyée. Nous revenons vers vous rapidement.');
  res.redirect('/espace#demandes');
});

// --- Mot de passe ---
router.get('/espace/mot-de-passe', requireClient, loadClient, (req, res) => {
  res.render('client/password', { title: 'Changer mon mot de passe', error: null });
});

router.post('/espace/mot-de-passe', requireClient, loadClient, async (req, res) => {
  const current = str(req.body?.current, 100);
  const next = str(req.body?.next, 100);
  const confirm = str(req.body?.confirm, 100);
  let error = null;
  if (!(await bcrypt.compare(current, req.client.password_hash))) error = 'Le mot de passe actuel est incorrect.';
  else if (next.length < 8) error = 'Le nouveau mot de passe doit contenir au moins 8 caractères.';
  else if (next !== confirm) error = 'Les deux mots de passe ne correspondent pas.';
  if (error) return res.status(400).render('client/password', { title: 'Changer mon mot de passe', error });
  const hash = await bcrypt.hash(next, 10);
  db.setPassword(req.client.id, hash);
  req.session.pv = passwordStamp(hash);
  db.addEvent(req.client.id, 'Mot de passe modifié par le client');
  req.flash('success', 'Votre mot de passe a été modifié.');
  res.redirect('/espace');
});

module.exports = router;
