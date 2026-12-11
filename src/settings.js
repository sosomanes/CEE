// Paramètres modifiables depuis l'admin (envoi des emails).
// Une valeur enregistrée dans l'admin a priorité sur la variable d'environnement correspondante.
const crypto = require('crypto');
const config = require('./config');
const db = require('./db');

// Le mot de passe SMTP est chiffré (AES-256-GCM) avec une clé dérivée de SESSION_SECRET.
const key = () => crypto.createHash('sha256').update('cee-smtp:' + config.sessionSecret).digest();

function encrypt(text) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key(), iv);
  const data = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
  return [iv, cipher.getAuthTag(), data].map((b) => b.toString('base64')).join('.');
}
function decrypt(payload) {
  try {
    const [iv, tag, data] = payload.split('.').map((p) => Buffer.from(p, 'base64'));
    const decipher = crypto.createDecipheriv('aes-256-gcm', key(), iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
  } catch {
    return null; // clé changée : le mot de passe doit être ressaisi
  }
}

/** Réglages d'envoi effectifs (admin, sinon variables d'environnement). */
function smtp() {
  const get = (k) => db.getSetting(k);
  const storedPass = get('smtp_pass');
  const pass = storedPass ? decrypt(storedPass) : null;
  const host = get('smtp_host') || config.smtp.host;
  const port = Number(get('smtp_port')) || config.smtp.port;
  const secureSetting = get('smtp_secure');
  const user = get('smtp_user') || config.smtp.user;
  const fromEmail = get('mail_from_email');
  const fromName = get('mail_from_name') || config.companyName;
  let from = config.mailFrom;
  if (fromEmail) from = `"${fromName.replace(/"/g, '')}" <${fromEmail}>`;
  else if (get('smtp_user') && !process.env.MAIL_FROM) from = `"${fromName.replace(/"/g, '')}" <${user}>`;
  return {
    host,
    port,
    secure: secureSetting !== null ? secureSetting === '1' : (get('smtp_port') ? port === 465 : config.smtp.secure),
    user,
    pass: pass ?? (storedPass ? '' : config.smtp.pass),
    passUnreadable: !!storedPass && pass === null,
    passStored: !!storedPass,
    from,
    fromName: get('mail_from_name') || '',
    fromEmail: fromEmail || '',
    notify: get('admin_notify_email') || config.adminNotifyEmail,
    fromEnv: !get('smtp_host') && !!config.smtp.host,
  };
}

function saveSmtp(values) {
  for (const k of ['smtp_host', 'smtp_port', 'smtp_secure', 'smtp_user', 'mail_from_name', 'mail_from_email', 'admin_notify_email']) {
    db.setSetting(k, values[k]);
  }
  if (values.clear_pass) db.setSetting('smtp_pass', null);
  else if (values.smtp_pass) db.setSetting('smtp_pass', encrypt(values.smtp_pass));
}

module.exports = { smtp, saveSmtp };
