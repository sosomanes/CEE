# CEE – Espace commerciaux Groupe Expert Écologie

Site pour l'opération PAC air/eau :

- **Admin** (adresse secrète, par défaut `/espace-gestion-rgwukg43y3`, modifiable avec la variable `ADMIN_PATH`) : vous ajoutez un commercial avec son email. Un **identifiant** (`GEE-XXXXXX`) et un **mot de passe** sont générés automatiquement et lui sont envoyés. Vous voyez tous les dossiers (filtrables par commercial et par étape), vous faites avancer chaque dossier, répondez aux demandes, gardez une note interne et l'historique.
- **Commercial** (`/connexion`) : il se connecte avec ses accès et crée **autant de dossiers clients qu'il veut**. Pour chaque dossier, il remplit la fiche (informations client, relevé technique, date d'installation si elle est connue) et joint **deux documents, un seul PDF chacun** : l'avis d'imposition et le justificatif de domicile du client. Il suit ensuite l'avancement de chacun de ses dossiers et peut envoyer une demande sur un dossier. Il ne voit que ses propres dossiers.

## Étapes d'un dossier

1. Dossier reçu – devis en préparation (dès que le commercial l'envoie)
2. Devis signé
3. Photos avant travaux réalisées
4. Date d'installation fixée
5. Installation terminée

Le commercial peut modifier un dossier jusqu'à la signature du devis. Ensuite, il passe par une demande.

Un commercial qui quitte l'équipe peut être **désactivé** : il ne peut plus se connecter et ses dossiers restent consultables.

## Lancer le site en local

Il faut Node.js 22.13 ou plus récent.

```bash
npm install
cp .env.example .env   # puis modifier les valeurs
npm start
```

- Espace commerciaux : http://localhost:3000/connexion
- Admin : http://localhost:3000/espace-gestion-rgwukg43y3 (identifiants `ADMIN_USER` / `ADMIN_PASSWORD` du fichier `.env`)

Sans configuration SMTP, les emails ne partent pas. Ils sont enregistrés dans `data/outbox/` et les accès s'affichent à l'écran dans l'admin.

## Envoi des emails

Renseignez `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` et `MAIL_FROM` dans `.env`. Vous pouvez utiliser la boîte mail de votre entreprise ou un service comme Brevo ou Resend. `ADMIN_NOTIFY_EMAIL` (optionnel) reçoit une alerte à chaque fiche ou demande envoyée.

## Données

Tout est stocké dans le dossier `DATA_DIR` (par défaut `data/`) :
- `cee.sqlite` : la base de données (commerciaux, dossiers, demandes, historique) ;
- `uploads/` : les PDF ;
- `outbox/` : les emails non envoyés.

**Sauvegardez ce dossier.** En production, il doit se trouver sur un disque persistant.

## Mise en ligne

Le site a besoin d'un serveur Node.js avec un disque persistant, par exemple Render (avec un « Disk »), Railway, Fly.io ou un petit VPS. GitHub Pages ne suffit pas.

Variables à définir en production : `NODE_ENV=production`, `BASE_URL` (l'adresse publique en https), `ADMIN_USER`, `ADMIN_PASSWORD`, `SESSION_SECRET`, `DATA_DIR` (le chemin du disque persistant) et les variables SMTP.

### Sur Netlify (gratuit, pour tester)

Le fichier `netlify.toml` est prêt. Le site tourne dans une fonction Netlify ; la base et les PDF sont gardés dans **Netlify Blobs**.
1. Sur https://app.netlify.com : **Add new project → Import an existing project → GitHub → CEE**.
2. Ne touchez pas aux réglages de build (ils viennent de `netlify.toml`).
3. Dans **Environment variables**, ajoutez `ADMIN_PASSWORD` (le mot de passe de l'admin).
4. **Deploy**. L'adresse est du type `https://xxxx.netlify.app`.

Limites de ce mode : PDF de 2 Mo maximum par document, et deux enregistrements exactement simultanés peuvent s'écraser. Pour un usage réel, préférez un hébergement Node.js classique (ci-dessous).

### Sur Render

Le fichier `render.yaml` est prêt :
1. Sur https://render.com, connectez-vous avec GitHub puis cliquez sur **New → Blueprint**.
2. Choisissez le dépôt **CEE**.
3. Render demande `ADMIN_PASSWORD` : choisissez le mot de passe de l'admin.
4. Validez. Le site est en ligne à l'adresse `https://cee-xxxx.onrender.com`.

L'offre gratuite efface les données à chaque redémarrage (tests uniquement). Pour un usage réel : passez le service sur une offre payante, ajoutez un **Disk** monté sur `/var/data` et définissez `DATA_DIR=/var/data`.

## Sécurité

- Les mots de passe des commerciaux sont chiffrés (bcrypt). Ils ne s'affichent qu'une fois, au moment de leur création.
- Quand un mot de passe change (nouveaux accès ou changement par le commercial), toutes les autres sessions de ce commercial sont déconnectées.
- Les tentatives de connexion sont limitées : 10 essais par 15 minutes, par adresse IP et par identifiant. Réglez `TRUST_PROXY` selon l'hébergement, sinon l'adresse IP peut être falsifiée.
- En-têtes de sécurité : politique de contenu (CSP) qui n'autorise que les scripts du site, HSTS en production, protection contre l'intégration dans d'autres sites.
- Les formulaires venant d'un autre site sont refusés.
- Les PDF sont vérifiés (extension et contenu réel), limités à 10 Mo chacun, et ne sont accessibles qu'au commercial qui a créé le dossier et à l'admin.
- L'admin n'est pas à `/admin` (qui affiche « Page introuvable ») mais à une adresse secrète réglable avec `ADMIN_PATH`. C'est une protection en plus : le mot de passe reste indispensable.
- Les pages ne sont pas indexées par les moteurs de recherche (`robots.txt` et balise `noindex`).
