# 📺 Tesla IPTV

Interface web pour regarder **tes propres chaînes TV et films IPTV** (playlist M3U ou compte Xtream Codes) dans le navigateur de la Tesla. Elle est privée : chaque appareil est jumelé par QR code puis protégé par un code PIN. Elle s'installe comme **add-on Home Assistant** (amd64 / aarch64, par exemple sur un Khadas ou un Raspberry Pi).

## Fonctionnalités

- **Sources** : URL M3U ou compte Xtream Codes. **Chaînes TV en direct**, et **films (VOD)** et **séries** si les options sont cochées.
- **Filtre par pays** à l'ajout : garde les groupes qui commencent par `FR`, `FRANCE` (modifiable : `BE`, `CH`…), avec un aperçu du nombre de chaînes et des groupes gardés avant d'enregistrer.
- **Accueil pensé pour l'écran de la voiture** : grosses cibles tactiles, catégories, recherche, favoris, « Reprendre ».
- **Films** : affiches par catégorie, recherche, fiche (résumé, genre, durée pour Xtream), lecture avec barre de position, −10 s / +30 s et **reprise** là où on s'était arrêté (mémorisée sur chaque appareil).
- **Séries** : saisons, épisodes, reprise au dernier épisode vu, épisode suivant enchaîné.
- **Son et vidéo** : détail des pistes sur chaque fiche ; son AC3 / DTS converti en AAC à la volée par ffmpeg (image non réencodée).
- **Favoris** (page d'accueil) : chaînes, films et séries favoris, et « Reprendre ».
- **Qualité** des chaînes : HD par défaut, 4K et RAW (flux de secours) à activer au besoin.
- **Lecteur plein écran** : HLS (hls.js) et MPEG-TS (mpegts.js), chaîne précédente / suivante, zapping dans le groupe, piste audio, qualité.
- **Accès privé** :
  - jumelage de chaque appareil par **QR code** validé depuis le téléphone (mot de passe administrateur), ou depuis la barre latérale de Home Assistant ;
  - **code PIN** à l'ouverture et après inactivité, 5 erreurs révoquent l'appareil ;
  - liste des **appareils autorisés**, révocation immédiate.
- **Relais des flux** : la voiture ne parle qu'à l'add-on, en HTTPS. Adresses et identifiants du fournisseur sont chiffrés (AES-256-GCM) dans `/data` et ne sont jamais envoyés au navigateur (sauf option **Lecture directe**, désactivée par défaut). Liens de lecture opaques, signés, à durée limitée, et pas de relais ouvert.

## 🏠 Add-on Home Assistant

Le dépôt est aussi un dépôt d'add-ons Home Assistant (`repository.yaml` + dossier `tesla-iptv/`). L'interface s'affiche dans la barre latérale de HA via Ingress (tu y es administrateur).

1. **Paramètres → Modules complémentaires → Boutique → ⋮ → Dépôts** : ajouter `https://github.com/florianfish/TeslaTheater`.
2. Installer **Tesla IPTV**, renseigner le mot de passe administrateur et le code PIN, démarrer.
3. Rendre l'add-on joignable en HTTPS pour la voiture (Zoraxy avec un certificat Let's Encrypt sur un sous-domaine dédié, voir la documentation de l'add-on), et renseigner cette adresse dans l'option **Adresse publique**.

Voir [tesla-iptv/DOCS.md](tesla-iptv/DOCS.md) pour la configuration détaillée.

Les données (sources, chaînes, appareils, clé de chiffrement) sont dans `/data`, donc incluses dans les sauvegardes HA.

### Publier une version

Lancer à la main le workflow **Version de l'add-on** (`.github/workflows/addon-release.yml`), avec le type mineure, correctif ou majeure. Il enchaîne :

1. les tests ;
2. le nouveau numéro de version dans `tesla-iptv/config.yaml` ;
3. la section « ## À venir » du changelog, renommée avec ce numéro ;
4. le tag `addon-vX.Y.Z` ;
5. les images `amd64` / `aarch64` sur GHCR (`addon-image.yml`). Home Assistant propose alors la mise à jour.

La version 1.0.0 est déjà dans `config.yaml` : pour la toute première image, lancer directement **Image de l'add-on** (`addon-image.yml`, Run workflow).

> Les paquets GHCR sont privés à leur création : passer `tesla-iptv-amd64` et `tesla-iptv-aarch64` en **Public** (GitHub › Packages › Package settings) pour que Home Assistant puisse les télécharger.

## Développement

Prérequis : Node.js 24 (`.nvmrc`), et ffmpeg pour le détail son / vidéo et la conversion du son (facultatif : sans lui, ces fonctions sont simplement absentes).

```bash
npm ci --legacy-peer-deps
cp .env.example .env    # ADMIN_PASSWORD, PIN_CODE…
npm run dev             # http://localhost:3000 (données dans ./data)
```

| Commande | Rôle |
|---|---|
| `npm run lint` | Typage TypeScript |
| `npm test` | Tests unitaires et API (Vitest), avec un faux fournisseur IPTV (M3U, Xtream, HLS) |
| `npm run build` | Front Vite (`dist/`) et serveur empaqueté (`dist/server.cjs`) |
| `npm run test:e2e` | Parcours navigateur (Playwright) : jumelage par QR, code PIN, accueil (après `npm run build`) |

Le workflow `.github/workflows/ci.yml` exécute l'ensemble à chaque push et pull request. Il construit et démarre aussi l'image Docker de l'add-on.

Hors Home Assistant : `docker compose up -d`, avec les mêmes options en variables d'environnement.

## Architecture

```
server.ts                 Express : API, relais des flux, front (Vite en dev, dist/ en prod)
server/config.ts          Options : variables d'environnement, sinon /data/options.json (add-on)
server/crypto.ts          Clé de l'instance (/data/secret.key), AES-256-GCM, jetons signés
server/store.ts           store.json (sources, appareils, sessions admin) + channels/<source>.json
server/playlist.ts        Lecture M3U / Xtream, filtre TV en direct, filtre par pays, réécriture HLS
server/sources.ts         Ajout, aperçu, actualisation des sources
server/auth.ts            Jumelage QR, code PIN, sessions, Ingress HA (172.30.32.2 = admin)
server/proxy.ts           Relais des flux et des logos
server/media.ts           Détail son / vidéo (Xtream, ffprobe), conversion du son AC3/DTS → AAC (ffmpeg)
src/                      React 19 + Tailwind 4 (écrans : Pairing, Pin, Home, Player, Sources, Devices, Approve)
tesla-iptv/               Add-on Home Assistant (config.yaml, DOCS, CHANGELOG, traductions)
```

## API

| Méthode | Route | Accès |
|---|---|---|
| `GET` | `/api/health` | public |
| `GET` | `/api/me` | public (état de la session) |
| `POST` | `/api/admin/login` | mot de passe administrateur (5 essais / 15 min) |
| `POST` | `/api/pair/start`, `GET /api/pair/:id`, `GET /api/pair/:id/qr.svg` | public (voiture en cours de jumelage) |
| `POST` | `/api/pair/approve` | administrateur |
| `POST` | `/api/unlock`, `/api/lock` | appareil jumelé |
| `GET` | `/api/channels`, `/api/channels/:id/play` | appareil déverrouillé ou administrateur |
| `GET/POST/PUT/DELETE` | `/api/sources…` | appareil déverrouillé ou administrateur |
| `GET/DELETE` | `/api/devices…` | appareil déverrouillé ou administrateur |
| `POST` | `/api/devices/revoke-all` | administrateur |
| `GET` | `/api/search?q=` | appareil déverrouillé ou administrateur |
| `GET` | `/api/movies…`, `/api/series…` (dont `…/media`) | appareil déverrouillé ou administrateur |
| `GET` | `/stream/:jeton/:ref` | jeton de lecture signé (appareil non révoqué) |
| `GET` | `/transcode/:jeton/:ref?t=&a=&s=&sid=`, `…/start?t=` | jeton de lecture signé (conversion du son, sous-titres, par ffmpeg) |
| `GET` | `/audio/:jeton/:ref` | jeton de lecture signé (chaîne en audio seul, AAC) |
| `GET` | `/subtitles/:jeton/:sid?from=` | jeton de lecture signé (sous-titres WebVTT de la conversion en cours) |
| `GET` | `/logo/:ref` | appareil déverrouillé ou administrateur |
