const express = require('express');
const bcrypt = require('bcryptjs');
const db = require('../db');
const config = require('../config');
const { STEP_KEYS } = require('../constants');
const { requireCommercial, tooManyAttempts, recordFailure, clearFailures } = require('../auth');
const { DOCS, DOC_KEYS, uploadPdf, savePdf, deletePdf, pdfPath, ensurePdf, validateForm } = require('../form');
const { notifyAdmin } = require('../mail');
const { str, passwordStamp } = require('../util');

const router = express.Router();
// Le commercial peut modifier un dossier tant que le devis n'est pas signé.
const canEdit = (d) => d.status === 'fiche_recue';

function loadCommercial(req, res, next) {
  const c = db.getCommercial(req.session.commercialId);
  // Session révoquée si le compte est supprimé, désactivé, ou si son mot de passe a changé.
  if (!c || !c.active || req.session.pv !== passwordStamp(c.password_hash)) {
    req.session = null;
    return res.redirect('/connexion');
  }
  req.commercial = c;
  res.locals.commercial = c;
  next();
}

/** Charge un dossier appartenant au commercial connecté (sinon 404). */
function loadDossier(req, res, next) {
  const d = db.getDossier(Number(req.params.id));
  if (!d || d.commercial_id !== req.commercial.id) {
    return res.status(404).render('error', { title: 'Introuvable', message: 'Ce dossier n’existe pas.' });
  }
  req.dossier = d;
  next();
}

const auth = [requireCommercial, loadCommercial];
const who = (c) => c.nom || c.login_id;

router.get('/', (req, res) => res.redirect(req.session.commercialId ? '/espace' : '/connexion'));

// --- Connexion ---
router.get('/connexion', (req, res) => {
  if (req.session.commercialId) return res.redirect('/espace');
  res.render('commercial/login', { title: 'Connexion', error: null, loginId: '' });
});

router.post('/connexion', async (req, res) => {
  const loginId = str(req.body?.login_id, 20).toUpperCase();
  const password = str(req.body?.password, 100);
  const ipKey = 'com-ip:' + req.ip;
  const idKey = 'com-id:' + loginId;
  const fail = (status, error) => res.status(status).render('commercial/login', { title: 'Connexion', loginId, error });
  if (tooManyAttempts(ipKey, idKey)) return fail(429, 'Trop de tentatives. Réessayez dans 15 minutes.');
  const c = loginId && db.getCommercialByLogin(loginId);
  if (!c || !(await bcrypt.compare(password, c.password_hash))) {
    recordFailure(ipKey, idKey);
    return fail(401, 'Identifiant ou mot de passe incorrect.');
  }
  if (!c.active) return fail(403, 'Votre accès a été désactivé. Contactez votre responsable.');
  clearFailures(ipKey, idKey);
  db.touchLogin(c.id);
  req.session = { commercialId: c.id, pv: passwordStamp(c.password_hash) };
  res.redirect('/espace');
});

router.post('/deconnexion', (req, res) => {
  req.session = null;
  res.redirect('/connexion');
});

// --- Mes dossiers ---
router.get('/espace', auth, (req, res) => {
  const status = STEP_KEYS.includes(req.query.statut) ? req.query.statut : '';
  const q = str(req.query.q, 100);
  res.render('commercial/dashboard', {
    title: 'Mes dossiers',
    dossiers: db.listDossiers({ commercialId: req.commercial.id, status, q }),
    counts: db.countByStatus(req.commercial.id),
    status,
    q,
  });
});

// --- Formulaire (création et modification) ---
function renderForm(res, { dossier = null, values, errors = {}, formError = null, status = 200 }) {
  res.status(status).render('commercial/form', {
    title: dossier ? `Modifier – ${dossier.nom}` : 'Nouveau dossier',
    dossier,
    values,
    errors,
    formError,
  });
}

/** Documents déposés lors d'une création qui avait des erreurs : gardés en session pour ne pas les redemander. */
function pendingDocs(req) {
  const out = {};
  for (const key of DOC_KEYS) {
    const p = req.session.pendingDocs && req.session.pendingDocs[key];
    if (p && pdfPath(p.file)) out[key] = p;
  }
  return out;
}
/** Valeurs des documents pour la vue : avis -> pdf_file/pdf_name, justif -> justif_file/justif_name. */
function docValues(docs) {
  const v = {};
  for (const [key, doc] of Object.entries(docs)) {
    const c = db.DOC_COLS[key];
    v[`${c}_file`] = doc.file;
    v[`${c}_name`] = doc.name;
  }
  return v;
}

router.get('/espace/dossiers/nouveau', auth, (req, res) => {
  renderForm(res, { values: docValues(pendingDocs(req)) });
});

router.post('/espace/dossiers/nouveau', auth, uploadPdf, async (req, res) => {
  const { data, errors } = validateForm(req.body);
  const docs = pendingDocs(req);
  // Un PDF valide est gardé tout de suite : pas besoin de le rejoindre s'il y a une erreur ailleurs.
  for (const [key, file] of Object.entries(req.docs)) {
    if (docs[key]) deletePdf(docs[key].file);
    docs[key] = savePdf(file);
  }
  req.session.pendingDocs = docs;
  for (const d of DOCS) {
    if (req.uploadErrors[d.key]) errors[d.key] = req.uploadErrors[d.key];
    else if (!docs[d.key]) errors[d.key] = d.missing;
  }

  if (Object.keys(errors).length) {
    return renderForm(res, {
      status: 400,
      values: { ...req.body, ...docValues(docs) },
      errors,
      formError: 'Certains champs sont à corriger.',
    });
  }

  const id = db.createDossier(req.commercial.id, data, docs);
  req.session.pendingDocs = null;
  db.addEvent(id, `Dossier créé par ${who(req.commercial)}`);
  await notifyAdmin(
    `Nouveau dossier – ${data.nom} (${who(req.commercial)})`,
    `${who(req.commercial)} a créé le dossier de ${data.nom}.\n\n${config.baseUrl}${config.adminPath}/dossiers/${id}`,
  );
  req.flash('success', `Le dossier de ${data.nom} a bien été envoyé.`);
  res.redirect(`/espace/dossiers/${id}`);
});

router.get('/espace/dossiers/:id', auth, loadDossier, (req, res) => {
  res.render('commercial/dossier', {
    title: req.dossier.nom,
    d: req.dossier,
    requests: db.listRequestsForDossier(req.dossier.id),
    canEdit: canEdit(req.dossier),
  });
});

router.get('/espace/dossiers/:id/modifier', auth, loadDossier, (req, res) => {
  if (!canEdit(req.dossier)) return res.redirect(`/espace/dossiers/${req.dossier.id}`);
  renderForm(res, { dossier: req.dossier, values: req.dossier });
});

router.post('/espace/dossiers/:id/modifier', auth, loadDossier, uploadPdf, async (req, res) => {
  const d = req.dossier;
  if (!canEdit(d)) return res.redirect(`/espace/dossiers/${d.id}`);
  const { data, errors } = validateForm(req.body);
  for (const doc of DOCS) {
    const c = db.DOC_COLS[doc.key];
    const file = req.docs[doc.key];
    if (file) {
      const had = !!d[`${c}_file`];
      const saved = savePdf(file);
      deletePdf(d[`${c}_file`]);
      db.setDoc(d.id, doc.key, saved);
      Object.assign(d, { [`${c}_file`]: saved.file, [`${c}_name`]: saved.name });
      db.addEvent(d.id, `${doc.label} ${had ? 'remplacé' : 'ajouté'} par le commercial`);
    }
    if (req.uploadErrors[doc.key]) errors[doc.key] = req.uploadErrors[doc.key];
    else if (!d[`${c}_file`]) errors[doc.key] = doc.missing;
  }

  if (Object.keys(errors).length) {
    return renderForm(res, {
      status: 400,
      dossier: d,
      values: { ...d, ...req.body, pdf_file: d.pdf_file, pdf_name: d.pdf_name, justif_file: d.justif_file, justif_name: d.justif_name },
      errors,
      formError: 'Certains champs sont à corriger.',
    });
  }
  db.updateDossierForm(d.id, data);
  db.addEvent(d.id, 'Fiche modifiée par le commercial');
  await notifyAdmin(
    `Dossier modifié – ${data.nom}`,
    `${who(req.commercial)} a modifié le dossier de ${data.nom}.\n\n${config.baseUrl}${config.adminPath}/dossiers/${d.id}`,
  );
  req.flash('success', 'Le dossier a été mis à jour.');
  res.redirect(`/espace/dossiers/${d.id}`);
});

router.get('/espace/dossiers/:id/pdf', auth, loadDossier, async (req, res) => {
  const c = db.DOC_COLS[req.query.doc] || 'pdf';
  const file = await ensurePdf(req.dossier[`${c}_file`]);
  if (!file) return res.status(404).send('Aucun fichier.');
  res.download(file, req.dossier[`${c}_name`] || 'document.pdf');
});

router.post('/espace/dossiers/:id/demandes', auth, loadDossier, async (req, res) => {
  const d = req.dossier;
  const subject = str(req.body?.subject, 150);
  const message = str(req.body?.message, 5000);
  if (!subject || !message) {
    req.flash('error', 'Indiquez un objet et un message pour votre demande.');
    return res.redirect(`/espace/dossiers/${d.id}#demandes`);
  }
  db.createRequest(d.id, subject, message);
  db.addEvent(d.id, `Nouvelle demande : ${subject}`);
  await notifyAdmin(
    `Nouvelle demande – ${d.nom} (${who(req.commercial)})`,
    `Objet : ${subject}\n\n${message}\n\n${config.baseUrl}${config.adminPath}/dossiers/${d.id}`,
  );
  req.flash('success', 'Votre demande a bien été envoyée.');
  res.redirect(`/espace/dossiers/${d.id}#demandes`);
});

// --- Mot de passe ---
router.get('/espace/mot-de-passe', auth, (req, res) => {
  res.render('commercial/password', { title: 'Changer mon mot de passe', error: null });
});

router.post('/espace/mot-de-passe', auth, async (req, res) => {
  const current = str(req.body?.current, 100);
  const next = str(req.body?.next, 100);
  const confirm = str(req.body?.confirm, 100);
  let error = null;
  if (!(await bcrypt.compare(current, req.commercial.password_hash))) error = 'Le mot de passe actuel est incorrect.';
  else if (next.length < 8) error = 'Le nouveau mot de passe doit contenir au moins 8 caractères.';
  else if (next !== confirm) error = 'Les deux mots de passe ne correspondent pas.';
  if (error) return res.status(400).render('commercial/password', { title: 'Changer mon mot de passe', error });
  const hash = await bcrypt.hash(next, 10);
  db.setPassword(req.commercial.id, hash);
  req.session.pv = passwordStamp(hash);
  req.flash('success', 'Votre mot de passe a été modifié.');
  res.redirect('/espace');
});

module.exports = router;
