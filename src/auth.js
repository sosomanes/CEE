// Limiteur simple de tentatives de connexion (en mémoire).
const config = require('./config');

const WINDOW_MS = 15 * 60 * 1000;
const MAX_ATTEMPTS = 10;
// Le compteur global de l'admin est plus large, pour qu'un attaquant ne puisse pas bloquer l'admin à lui seul.
const maxFor = (key) => (key === 'admin-user' ? 50 : MAX_ATTEMPTS);
const attempts = new Map();

function tooManyAttempts(...keys) {
  return keys.some((key) => isBlocked(key));
}
function isBlocked(key) {
  const entry = attempts.get(key);
  if (!entry || Date.now() - entry.start > WINDOW_MS) return false;
  return entry.count >= maxFor(key);
}
function recordFailure(...keys) {
  keys.forEach(recordOne);
}
function recordOne(key) {
  const entry = attempts.get(key);
  if (!entry || Date.now() - entry.start > WINDOW_MS) attempts.set(key, { start: Date.now(), count: 1 });
  else entry.count++;
}
const clearFailures = (...keys) => keys.forEach((key) => attempts.delete(key));

// Nettoyage périodique pour que la mémoire ne grossisse pas indéfiniment.
setInterval(() => {
  const limit = Date.now() - WINDOW_MS;
  for (const [key, entry] of attempts) if (entry.start < limit) attempts.delete(key);
}, WINDOW_MS).unref();

function requireAdmin(req, res, next) {
  if (req.session && req.session.admin) return next();
  res.redirect(config.adminPath + '/connexion');
}
function requireCommercial(req, res, next) {
  if (req.session && req.session.commercialId) return next();
  res.redirect('/connexion');
}

module.exports = { tooManyAttempts, recordFailure, clearFailures, requireAdmin, requireCommercial };
