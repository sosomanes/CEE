const fs = require('fs');
const path = require('path');
const nodemailer = require('nodemailer');
const config = require('./config');

const settings = require('./settings');

// Le transporteur est recréé quand les réglages changent (page Paramètres).
let cached = { key: null, transporter: null };
function getTransporter() {
  const s = settings.smtp();
  if (!s.host) return null;
  const key = JSON.stringify([s.host, s.port, s.secure, s.user, s.pass]);
  if (cached.key !== key) {
    cached = {
      key,
      transporter: nodemailer.createTransport({
        host: s.host,
        port: s.port,
        secure: s.secure,
        auth: s.user ? { user: s.user, pass: s.pass } : undefined,
        // Délais courts : sur Netlify une requête est coupée au bout de 10 secondes.
        connectionTimeout: 7000,
        greetingTimeout: 7000,
        socketTimeout: 8000,
      }),
    };
  }
  return cached.transporter;
}

const isConfigured = () => !!settings.smtp().host;

/** Traduit les erreurs SMTP courantes en français. */
function explain(err) {
  const m = String(err && err.message || err);
  if (/Invalid login|Username and Password not accepted|535|authentication failed/i.test(m)) return 'identifiant ou mot de passe SMTP refusé (pour Gmail, utilisez un « mot de passe d’application »)';
  if (/ENOTFOUND|EAI_AGAIN/.test(m)) return 'serveur SMTP introuvable (vérifiez l’adresse du serveur)';
  if (/ETIMEDOUT|timeout|ECONNREFUSED|ECONNRESET/i.test(m)) return 'le serveur SMTP ne répond pas (vérifiez le port et le mode sécurisé)';
  if (/wrong version number|SSL routines/i.test(m)) return 'mode sécurisé incorrect (port 465 : activé ; port 587 : désactivé)';
  if (/sender|from address|not owned|553|550/i.test(m)) return 'adresse d’expéditeur refusée par le serveur (utilisez une adresse autorisée par votre compte)';
  return m;
}

/**
 * Envoie un email texte. Sans SMTP configuré, l'email est enregistré dans data/outbox.
 * Retourne { sent: true } ou { sent: false, error }.
 */
async function sendMail({ to, subject, text }) {
  const transporter = getTransporter();
  if (!transporter) {
    const dir = path.join(config.dataDir, 'outbox');
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `${Date.now()}-${to.replace(/[^a-z0-9@._-]/gi, '_')}.txt`);
    fs.writeFileSync(file, `À : ${to}\nObjet : ${subject}\n\n${text}\n`);
    return { sent: false, error: 'envoi des emails non configuré (Paramètres)' };
  }
  try {
    await transporter.sendMail({ from: settings.smtp().from, to, subject, text });
    return { sent: true };
  } catch (err) {
    console.error('[mail] Échec de l’envoi :', err.message);
    return { sent: false, error: explain(err) };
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
  const to = settings.smtp().notify;
  if (!to) return;
  await sendMail({ to, subject, text });
}

module.exports = { sendMail, fillInvite, notifyAdmin, isConfigured, DEFAULT_INVITE_SUBJECT, DEFAULT_INVITE_BODY };
