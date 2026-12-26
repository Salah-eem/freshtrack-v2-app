# FreshTrack 2.0

Gestion des lots et des dates de péremption des commerces alimentaires : comptes commerçants, multi-magasins, lecture EAN/QR quand le navigateur le permet, OCR des dates et alertes.

## Hébergement

- Frontend statique : [Vercel](https://freshtrack-v2-app.vercel.app), dossier `public/`.
- API Express : service Render `freshtrack-v2-api`, à activer après validation du plan Render.
- PostgreSQL : nouvelle base `freshtrack-v2-db` (Francfort, Render gratuit, expiration prévue le 25 janvier 2027).
- Le dépôt et les services de l'ancien `Salah-eem/fresh-track` **ne sont pas utilisés**.
- Cloudinary n'est pas nécessaire : l'OCR traite les photos en mémoire sans conservation permanente.

## Mise en route Render

Plan Blueprint : `render.yaml`. Le plan capture uniquement la nouvelle base `freshtrack-v2-db` et crée `freshtrack-v2-api`. Les variables `DATABASE_URL` et `JWT_SECRET` sont provisionnées automatiquement (respectivement par Render et par génération aléatoire). `APP_ORIGIN` est `https://freshtrack-v2-app.vercel.app`.

Une fois le Blueprint approuvé, vérifier le déploiement, puis `https://freshtrack-v2-api.onrender.com/api/health`. Le service démarre avec `npm run db:migrate && npm start`. Modifier `public/vercel.json` si l'URL Render est différente.

## SMTP et notifications

Pour envoyer des messages, configurer `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` dans Render, et déployer séparément le cron `node server/run-notifications.js`, planifié chaque heure pour tenir compte de 08:00 à Bruxelles (heure été/hiver). Tant que ce job n'est pas créé, **aucune notification garantie lorsque le backend dort**. Ne pas configurer le cron sur un service gratuit qui se met en veille.

## Démarrage local

Copier `.env.example` dans `.env` et définir une chaîne `JWT_SECRET` aléatoire d'au moins 32 caractères, une `DATABASE_URL` PostgreSQL locale et les informations SMTP si souhaitées.

```bash
npm install
npm run db:migrate
npm test
npm start
```

Ouvrir http://localhost:3000.

## Sécurité

Ne jamais committer `.env`, JWT_SECRET, DATABASE_URL ni les identifiants SMTP. La connexion utilise des cookies HttpOnly/SameSite, des jetons CSRF, la validation d'origine et des vérifications d'appartenance aux magasins. Avant une exploitation SaaS publique : ajouter vérification des e-mails, réinitialisation de mot de passe, sauvegardes et tests de charge et de bout en bout.

Le statut Vercel READY ne confirme pas à lui seul que l'API ou la base sont opérationnelles.
