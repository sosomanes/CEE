// Points d'accroche pour le stockage des PDF.
// Par défaut (serveur classique) les PDF restent sur le disque et rien de plus n'est fait.
// Sur Netlify, netlify/functions/app.js remplace ces fonctions pour copier les PDF dans Netlify Blobs.
module.exports = {
  /** Appelé après l'écriture d'un PDF sur le disque. */
  onSaved(name, buffer) {}, // eslint-disable-line no-unused-vars
  /** Appelé après la suppression d'un PDF. */
  onDeleted(name) {}, // eslint-disable-line no-unused-vars
  /** Doit rendre le PDF disponible sur le disque s'il n'y est pas (async). */
  async fetchMissing(name, localPath) {}, // eslint-disable-line no-unused-vars
};
