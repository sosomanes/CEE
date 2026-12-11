# CEE – Espace client Groupe Expert Écologie

Site pour l'opération PAC air/eau :

- **Admin** (`/admin`) : vous invitez un client en écrivant l'email qu'il va recevoir. Un **identifiant** (`GEE-XXXXXX`) et un **mot de passe** sont générés automatiquement et envoyés dans cet email. Vous suivez ensuite chaque client : fiche, avis d'imposition (PDF), statut du dossier, date d'installation, demandes, note interne et historique.
- **Client** (`/connexion`) : il se connecte avec ses accès, remplit la fiche (relevé technique et informations) et joint **un seul fichier, uniquement en PDF** (son avis d'imposition). Il suit ensuite l'avancement de son dossier et peut envoyer des demandes.

## Étapes du dossier

1. Accès envoyé
2. Fiche reçue – devis en préparation (passe automatiquement à cette étape quand le client envoie sa fiche)
3. Devis signé
4. Photos avant travaux réalisées
5. Date d'installation fixée
6. Installation terminée

Le client peut modifier sa fiche jusqu'à la signature du devis. Ensuite, il passe par une demande.

## Lancer le site en local

Il faut Node.js 22.13 ou plus récent.

```bash
npm install
cp .env.example .env   # puis modifier les valeurs
npm start
```

- Espace client : http://localhost:3000/connexion
- Admin : http://localhost:3000/admin (identifiants `ADMIN_USER` / `ADMIN_PASSWORD` du fichier `.env`)

Sans configuration SMTP, les emails ne partent pas. Ils sont enregistrés dans `data/outbox/` et les accès s'affichent à l'écran dans l'admin.

## Envoi des emails

Renseignez `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` et `MAIL_FROM` dans `.env`. Vous pouvez utiliser la boîte mail de votre entreprise ou un service comme Brevo ou Resend. `ADMIN_NOTIFY_EMAIL` (optionnel) reçoit une alerte à chaque fiche ou demande envoyée.

## Données

Tout est stocké dans le dossier `DATA_DIR` (par défaut `data/`) :
- `cee.sqlite` : la base de données (clients, fiches, demandes, historique) ;
- `uploads/` : les PDF ;
- `outbox/` : les emails non envoyés.

**Sauvegardez ce dossier.** En production, il doit se trouver sur un disque persistant.

## Mise en ligne

Le site a besoin d'un serveur Node.js avec un disque persistant, par exemple Render (avec un « Disk »), Railway, Fly.io ou un petit VPS. GitHub Pages ne suffit pas.

Variables à définir en production : `NODE_ENV=production`, `BASE_URL` (l'adresse publique en https), `ADMIN_USER`, `ADMIN_PASSWORD`, `SESSION_SECRET`, `DATA_DIR` (le chemin du disque persistant) et les variables SMTP.

## Sécurité

- Les mots de passe des clients sont chiffrés (bcrypt). Ils ne s'affichent qu'une fois, au moment de leur création.
- Les tentatives de connexion sont limitées (10 essais par 15 minutes).
- Les formulaires venant d'un autre site sont refusés.
- Les PDF sont vérifiés (extension et contenu réel), limités à 10 Mo, et ne sont accessibles qu'au client concerné et à l'admin.
- Les pages ne sont pas indexées par les moteurs de recherche.
