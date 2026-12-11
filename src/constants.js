// Étapes du dossier, reprises de la partie « Validation du dossier » de la fiche.
const STEPS = [
  { key: 'invite', label: 'Accès envoyé', client: 'Votre espace est prêt : merci de remplir votre fiche et de joindre votre avis d’imposition.' },
  { key: 'fiche_recue', label: 'Fiche reçue – devis en préparation', client: 'Nous avons bien reçu votre fiche et votre avis d’imposition. Votre devis est en préparation.' },
  { key: 'devis_signe', label: 'Devis signé', client: 'Votre devis a été signé. Merci pour votre confiance !' },
  { key: 'photos', label: 'Photos avant travaux réalisées', client: 'Les photos avant travaux ont été réalisées.' },
  { key: 'date_fixee', label: 'Date d’installation fixée', client: 'La date d’installation de votre pompe à chaleur est fixée.' },
  { key: 'termine', label: 'Installation terminée', client: 'Votre installation est terminée.' },
];
const STEP_KEYS = STEPS.map((s) => s.key);
const stepLabel = (key) => (STEPS.find((s) => s.key === key) || { label: key }).label;

const REQUEST_STATUSES = [
  { key: 'nouvelle', label: 'Nouvelle' },
  { key: 'en_cours', label: 'En cours' },
  { key: 'traitee', label: 'Traitée' },
];
const requestLabel = (key) => (REQUEST_STATUSES.find((s) => s.key === key) || { label: key }).label;

// Champs à choix de la fiche (« Relevé technique »).
const CHOICES = {
  compteur: { monophase: 'Monophasé', triphase: 'Triphasé' },
  type_chauffage: { radiateurs: 'Radiateurs', plancher: 'Plancher chauffant', les_deux: 'Les deux' },
  type_radiateurs: { aluminium: 'Aluminium', fonte: 'Fonte', acier: 'Acier' },
  isolation: { faible: 'Faible', moyenne: 'Moyenne', bonne: 'Bonne' },
  chaudiere: { gaz: 'Gaz', fioul: 'Fioul' },
};
const choiceLabel = (field, value) => (CHOICES[field] && CHOICES[field][value]) || '';

module.exports = { STEPS, STEP_KEYS, stepLabel, REQUEST_STATUSES, requestLabel, CHOICES, choiceLabel };
