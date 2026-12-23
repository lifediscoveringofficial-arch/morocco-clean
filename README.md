# Maroc Propre · المغرب نظيف

Site citoyen pour signaler un endroit à nettoyer ou à réparer au Maroc, et constater quand c'est réglé.

- **Signaler** : une photo (appareil photo du téléphone ou galerie), l'endroit sur la carte, une catégorie. La date de la photo est lue automatiquement dans l'image, sinon c'est la date d'envoi. La position est lue dans la photo si elle y est, sinon par le GPS du téléphone, sinon en touchant la carte.
- **Grande carte** : points rouges pour les endroits à régler, verts pour les endroits réglés. Filtres par état et par catégorie, fond plan ou satellite.
- **Réglé** : n'importe quel citoyen peut reprendre une photo de l'endroit et le marquer réglé. La fiche montre alors la photo avant et après, et le délai.
- **Classement des villes** : nombre de signalements et pourcentage réglé.
- **En français, anglais et arabe**, pensé d'abord pour le téléphone.
- **Aucun back-office**, aucun compte. Le site se gère seul.

## Protection contre les abus, sans modérateur

- Les photos sont redessinées et réencodées dans le navigateur avant l'envoi : toutes les métadonnées cachées (modèle du téléphone, GPS d'origine…) disparaissent. Seules la date et la position choisies sont envoyées.
- Floutage par simple toucher sur la photo (visages, plaques).
- Photos limitées à 1,5 Mo, JPEG uniquement, impossibles à remplacer ou supprimer.
- Limite d'envois par appareil et pour tout le site (10 signalements par heure et par appareil).
- 3 alertes de citoyens différents (photo inappropriée, visage visible, doublon, faux problème) : le signalement est masqué automatiquement.
- 2 citoyens disent « ce n'est pas réglé » : l'endroit redevient rouge.
- Un signalement en double à moins de 40 m est détecté et l'utilisateur est invité à confirmer l'existant.
- Badge « photo prise sur place » quand la position du téléphone est à moins de 300 m de l'endroit.
- La base n'accepte que des points au Maroc et des villes de la liste ; le public ne peut jamais modifier ni supprimer.

## Deux modes

1. **Mode démo** (par défaut, `js/config.js` vide) : tout fonctionne mais les signalements restent dans le navigateur, avec des exemples au départ.
2. **Mode partagé** : les signalements sont stockés dans [Supabase](https://supabase.com) (offre gratuite : base Postgres + stockage des photos) et visibles par tous.

## Mettre en ligne

### 1. Base de données (Supabase, gratuit)

1. Créer un compte sur supabase.com, puis un projet (région Europe, la plus proche du Maroc).
2. Ouvrir **SQL Editor** > **New query**, coller tout le contenu de `supabase/setup.sql`, cliquer **Run**.
3. Ouvrir **Project Settings** > **API** (ou **Data API**) et relever l'URL du projet et la clé publique (`anon` ou `publishable`). Cette clé est faite pour être visible dans un site : les règles du fichier SQL limitent ce qu'elle permet.
4. Dans ce dépôt, modifier `js/config.js` et coller ces deux valeurs dans `SUPABASE_URL` et `SUPABASE_KEY`.

Ne jamais mettre la clé `service_role` (ou `secret`) dans le site.

### 2. Site (GitHub Pages, gratuit)

Dans le dépôt : **Settings** > **Pages** > **Deploy from a branch** > branche `main`, dossier `/ (root)`. Le site est servi quelques minutes plus tard à l'adresse indiquée.

## Structure

```
index.html            page unique
css/style.css         styles
js/config.js          réglages (Supabase)
js/i18n.js            textes français, anglais et arabe, catégories
js/cities.js          villes du Maroc et coordonnées
js/maroc-shape.js     contour du Maroc (fond de secours hors ligne)
js/photo.js           lecture de la date et de la position, réduction, floutage
js/store.js           stockage (Supabase ou local)
js/app.js             carte, formulaire, fiches, classement
lib/                  Leaflet, exifr, supabase-js (copies locales)
supabase/setup.sql    tables, règles d'accès, limites, masquage automatique
```

Ajouter une ville : l'ajouter dans `js/cities.js` et dans la table `cities` (une ligne `insert into public.cities (slug) values ('nom');`).

## Crédits

Fonds de carte © contributeurs OpenStreetMap, imagerie satellite © Esri. Bibliothèques : Leaflet (BSD-2), exifr (MIT), supabase-js (MIT).
