const fs = require('fs');
const path = require('path');
const nodemailer = require('nodemailer');
const config = require('./config');

const transporter = config.smtp.host
  ? nodemailer.createTransport({
      host: config.smtp.host,
      port: config.smtp.port,
      secure: config.smtp.secure,
      auth: config.smtp.user ? { user: config.smtp.user, pass: config.smtp.pass } : undefined,
    })
  : null;

/**
 * Envoie un email texte. Sans SMTP configuré, l'email est enregistré dans data/outbox.
 * Retourne { sent: true } ou { sent: false, error }.
 */
async function sendMail({ to, subject, text }) {
  if (!transporter) {
    const dir = path.join(config.dataDir, 'outbox');
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `${Date.now()}-${to.replace(/[^a-z0-9@._-]/gi, '_')}.txt`);
    fs.writeFileSync(file, `À : ${to}\nObjet : ${subject}\n\n${text}\n`);
    return { sent: false, error: 'SMTP non configuré (email enregistré dans data/outbox).' };
  }
  try {
    await transporter.sendMail({ from: config.mailFrom, to, subject, text });
    return { sent: true };
  } catch (err) {
    console.error('[mail] Échec de l’envoi :', err.message);
    return { sent: false, error: err.message };
  }
}

const DEFAULT_INVITE_SUBJECT = `Vos accès à votre espace client – ${config.companyName}`;
const DEFAULT_INVITE_BODY = `Bonjour,

Dans le cadre de votre projet d'installation de pompe à chaleur air/eau, nous vous avons créé un espace client.

Merci de vous y connecter pour remplir votre fiche et nous transmettre votre avis d'imposition (au format PDF).

Lien : {lien}
Identifiant : {identifiant}
Mot de passe : {mot_de_passe}

Vous pourrez ensuite suivre l'avancement de votre dossier et nous envoyer vos demandes depuis cet espace.

Cordialement,
${config.companyName}`;

/** Remplace les variables du message ; ajoute les accès si l'admin les a retirées du texte. */
function fillInvite(body, { loginId, password }) {
  const link = `${config.baseUrl}/connexion`;
  let text = body
    .replaceAll('{lien}', link)
    .replaceAll('{identifiant}', loginId)
    .replaceAll('{mot_de_passe}', password);
  if (!text.includes(loginId) || !text.includes(password)) {
    text += `\n\n---\nVos accès :\nLien : ${link}\nIdentifiant : ${loginId}\nMot de passe : ${password}\n`;
  }
  return text;
}

async function notifyAdmin(subject, text) {
  if (!config.adminNotifyEmail) return;
  await sendMail({ to: config.adminNotifyEmail, subject, text });
}

module.exports = { sendMail, fillInvite, notifyAdmin, DEFAULT_INVITE_SUBJECT, DEFAULT_INVITE_BODY, smtpConfigured: !!transporter };
