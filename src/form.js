const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const multer = require('multer');
const config = require('./config');
const files = require('./files');
const { CHOICES } = require('./constants');
const { str, isEmail } = require('./util');

// Documents du dossier : un seul PDF pour chacun.
const DOCS = [
  { key: 'avis', label: 'Avis d’imposition', missing: 'Joignez l’avis d’imposition du client au format PDF.' },
  { key: 'justif', label: 'Justificatif de domicile', missing: 'Joignez le justificatif de domicile du client au format PDF.' },
];
const DOC_KEYS = DOCS.map((d) => d.key);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: config.maxPdfBytes, files: DOCS.length, fields: 30 },
}).fields(DOCS.map((d) => ({ name: d.key, maxCount: 1 })));

/**
 * Middleware multer. Remplit req.docs = { avis: file, justif: file }
 * et req.uploadErrors = { avis: '…' } avec des messages lisibles.
 */
function uploadPdf(req, res, next) {
  upload(req, res, (err) => {
    req.docs = {};
    req.uploadErrors = {};
    if (err) {
      const msg = err.code === 'LIMIT_FILE_SIZE'
        ? `Le fichier dépasse ${config.maxPdfMb} Mo.`
        : err.code === 'LIMIT_UNEXPECTED_FILE' || err.code === 'LIMIT_FILE_COUNT'
          ? 'Un seul fichier PDF est accepté.'
          : 'Le fichier n’a pas pu être envoyé.';
      req.uploadErrors[DOC_KEYS.includes(err.field) ? err.field : 'avis'] = msg;
      return next();
    }
    for (const key of DOC_KEYS) {
      const file = req.files && req.files[key] && req.files[key][0];
      if (!file) continue;
      const bad = checkPdf(file);
      if (bad) req.uploadErrors[key] = bad;
      else req.docs[key] = file;
    }
    next();
  });
}

/** Vérifie que le fichier est bien un PDF (extension, type et contenu). */
function checkPdf(file) {
  if (!file) return null;
  const isPdfName = /\.pdf$/i.test(file.originalname || '');
  const isPdfContent = file.buffer && file.buffer.subarray(0, 5).toString('latin1') === '%PDF-';
  if (!isPdfName || !isPdfContent) return 'Seuls les fichiers PDF sont acceptés.';
  return null;
}

function savePdf(file) {
  const name = crypto.randomBytes(16).toString('hex') + '.pdf';
  fs.writeFileSync(path.join(config.dataDir, 'uploads', name), file.buffer);
  files.onSaved(name, file.buffer);
  const original = path.basename(file.originalname).replace(/[^\p{L}\p{N} ._()-]/gu, '_').slice(0, 120) || 'avis.pdf';
  return { file: name, name: original };
}

function deletePdf(fileName) {
  if (!fileName || !/^[a-f0-9]{32}\.pdf$/.test(fileName)) return;
  fs.rmSync(path.join(config.dataDir, 'uploads', fileName), { force: true });
  files.onDeleted(fileName);
}

function pdfPath(fileName) {
  if (!fileName || !/^[a-f0-9]{32}\.pdf$/.test(fileName)) return null;
  return path.join(config.dataDir, 'uploads', fileName);
}

/** Valide la fiche. Retourne { data, errors }. */
function validateForm(body) {
  const b = body || {};
  const errors = {};
  const data = {
    nom: str(b.nom, 120),
    adresse: str(b.adresse, 300),
    telephone: str(b.telephone, 30),
    contact_email: str(b.contact_email, 254),
    surface: str(b.surface, 10).replace(',', '.'),
    compteur: str(b.compteur, 20),
    type_chauffage: str(b.type_chauffage, 20),
    nb_radiateurs: str(b.nb_radiateurs, 5),
    type_radiateurs: str(b.type_radiateurs, 20),
    isolation: str(b.isolation, 20),
    chaudiere: str(b.chaudiere, 20),
    marque_chaudiere: str(b.marque_chaudiere, 100),
  };

  if (!data.nom) errors.nom = 'Indiquez le nom et prénom du client.';
  if (!data.adresse) errors.adresse = 'Indiquez l’adresse complète du client.';
  if (!/^[+0-9 .()-]{6,30}$/.test(data.telephone)) errors.telephone = 'Indiquez un numéro de téléphone valide.';
  if (data.contact_email && !isEmail(data.contact_email)) errors.contact_email = 'Indiquez une adresse email valide.';

  const surface = Number(data.surface);
  if (!data.surface || !Number.isFinite(surface) || surface <= 0 || surface > 10000) errors.surface = 'Indiquez la surface chauffée en m².';
  else data.surface = surface;

  for (const field of ['compteur', 'type_chauffage', 'isolation', 'chaudiere']) {
    if (!CHOICES[field][data[field]]) errors[field] = 'Choisissez une option.';
  }

  const hasRadiators = data.type_chauffage === 'radiateurs' || data.type_chauffage === 'les_deux';
  if (hasRadiators) {
    const n = Number(data.nb_radiateurs);
    if (!Number.isInteger(n) || n < 1 || n > 200) errors.nb_radiateurs = 'Indiquez le nombre de radiateurs.';
    else data.nb_radiateurs = n;
    if (!CHOICES.type_radiateurs[data.type_radiateurs]) errors.type_radiateurs = 'Choisissez une option.';
  } else {
    data.nb_radiateurs = null;
    data.type_radiateurs = null;
  }

  if (!data.marque_chaudiere) errors.marque_chaudiere = 'Indiquez la marque de la chaudière.';

  data.installation_date = str(b.installation_date, 10);
  if (!data.installation_date) data.installation_date = null;
  else if (!/^\d{4}-\d{2}-\d{2}$/.test(data.installation_date) || Number.isNaN(Date.parse(data.installation_date))) {
    errors.installation_date = 'Indiquez une date valide.';
  }

  return { data, errors };
}

/** Chemin local du PDF, récupéré depuis le stockage externe si besoin. */
async function ensurePdf(fileName) {
  const p = pdfPath(fileName);
  if (!p) return null;
  if (!fs.existsSync(p)) await files.fetchMissing(fileName, p);
  return fs.existsSync(p) ? p : null;
}

module.exports = { DOCS, DOC_KEYS, uploadPdf, checkPdf, savePdf, deletePdf, pdfPath, ensurePdf, validateForm };
