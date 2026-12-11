// Limiteur simple de tentatives de connexion (en mémoire).
const WINDOW_MS = 15 * 60 * 1000;
const MAX_ATTEMPTS = 10;
const attempts = new Map();

function tooManyAttempts(key) {
  const entry = attempts.get(key);
  if (!entry || Date.now() - entry.start > WINDOW_MS) return false;
  return entry.count >= MAX_ATTEMPTS;
}
function recordFailure(key) {
  const entry = attempts.get(key);
  if (!entry || Date.now() - entry.start > WINDOW_MS) attempts.set(key, { start: Date.now(), count: 1 });
  else entry.count++;
}
const clearFailures = (key) => attempts.delete(key);

function requireAdmin(req, res, next) {
  if (req.session && req.session.admin) return next();
  res.redirect('/admin/connexion');
}
function requireClient(req, res, next) {
  if (req.session && req.session.clientId) return next();
  res.redirect('/connexion');
}

module.exports = { tooManyAttempts, recordFailure, clearFailures, requireAdmin, requireClient };
