// Étapes d'un dossier client, reprises de la partie « Validation du dossier » de la fiche.
const STEPS = [
  { key: 'fiche_recue', label: 'Dossier reçu – devis en préparation', info: 'Le dossier et l’avis d’imposition ont bien été reçus. Le devis est en préparation.' },
  { key: 'devis_signe', label: 'Devis signé', info: 'Le devis a été signé par le client.' },
  { key: 'photos', label: 'Photos avant travaux réalisées', info: 'Les photos avant travaux ont été réalisées.' },
  { key: 'date_fixee', label: 'Date d’installation fixée', info: 'La date d’installation de la pompe à chaleur est fixée.' },
  { key: 'termine', label: 'Installation terminée', info: 'L’installation est terminée.' },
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
