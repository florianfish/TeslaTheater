# AGENTS.md — Tesla IPTV

Guide pour les agents IA et les développeurs qui interviennent sur ce dépôt.

## Périmètre

- Chaînes **TV en direct** (`isLive` côté M3U, `get_live_streams` pour Xtream).
- **Films (VOD)**, si la source a l'option `movies` : `isMovie` côté M3U, `get_vod_categories` / `get_vod_streams` pour Xtream, fiche `get_vod_info` lue à la demande. Stockés chiffrés dans `/data/movies/<source>.json`, servis page par page (`/api/movies`). Les fichiers passent par le même relais (plages `Range` transmises).
- **Séries**, si la source a l'option `series` : épisodes `/series/` regroupés par nom (`parseEpisodeName`) côté M3U ; `get_series_categories` / `get_series` pour Xtream, saisons et épisodes lus à la demande (`get_series_info`). Stockées dans `/data/series/<source>.json`.
- **Versions d'un film** (`server/versions.ts`) : `versionKey` (titre sans préfixe, accents ni indications 4K/VOSTFR/HDR…, plus l'année) regroupe le catalogue ; `/api/movies` n'envoie qu'une affiche par clé (`versions: n`), `/api/movies/:id` liste les `versions` avec leur libellé. Index calculé une fois par catalogue chargé (WeakMap).
- **Détail son / vidéo** (`server/media.ts`) : champs `video` / `audio` de Xtream (`get_vod_info`, épisodes de `get_series_info`), sinon `ffprobe` sur le fichier (en mémoire, borné). `/api/movies/:id/media` et `/api/series/:id/episodes/:ep/media` ; `?probe=0` n'analyse pas (le lecteur ne doit pas ouvrir une 2e connexion chez le fournisseur pendant la lecture).
- **Conversion du son** : `/transcode/<jeton>/<ref>?t=` (même jeton et même ref chiffrée que le relais) lance ffmpeg sans shell : vidéo copiée, son AAC stéréo de la piste `a` (0:a:N, index des pistes de `/media`), MP4 fragmenté. Le lecteur demande d'abord `/transcode/…/start?t=` (image clé précédente, ffprobe) et passe ce `t` : c'est l'origine exacte du flux (ffmpeg reçoit t + 10 ms, sinon il repart de l'image clé d'avant). `-copyts` : sous-titres (`s`, `sid`, sortie WebVTT sur le descripteur 3, relus via `/subtitles/<jeton>/<sid>?from=`) en temps du film. 3 conversions au plus, ffmpeg tué à la fermeture de la requête. Côté client (`VodPlayer`), la position affichée vaut `offset + currentTime`. Ne jamais journaliser l'URL du fournisseur (erreurs ffmpeg filtrées).
- **Audio seul** (chaînes) : `/audio/<jeton>/<ref>` (ffmpeg, `-vn`, AAC ADTS). Aucune image n'est envoyée ni affichée. Ne jamais ajouter de moyen de garder la vidéo en roulant ou de contourner le blocage du navigateur Tesla : le son seul est l'alternative retenue.
- Favoris, reprise et choix de qualité (`src/quality.ts`) sont propres à chaque appareil (stockage local du navigateur).
- **Pas de guide des programmes (EPG)** : choix explicite.
- Filtre par pays : par préfixe de groupe (`matchesTags`). `FR` garde « FR| SPORT » mais pas « FRANCE » ni « FRENCH » : il faut un séparateur après le préfixe.

## Règles de sécurité (ne pas régresser)

- **Aucune URL ni aucun identifiant du fournisseur ne doit sortir vers le navigateur, sauf si l'option `direct_play` est activée** (champ `direct` des réponses `/play`, via `playInfo`). Sources et chaînes sont chiffrées dans `/data` ; le client ne reçoit que des `stream/<jeton>/<ref chiffrée>`. Des tests le vérifient (`tests/api.test.ts`).
- Le relais n'accepte que des URL chiffrées par l'instance : **pas de proxy ouvert**.
- **L'IP client ne vient d'un en-tête que selon `trusted_proxy`** (`clientIp`) : `zoraxy` = dernière adresse de `X-Forwarded-For` (ou `X-Real-IP`), `cloudflare` = `CF-Connecting-IP`, `none` = adresse de la connexion. Ne jamais croire `CF-Connecting-IP` hors du mode `cloudflare`. Schéma et hôte publics : `forwardedProto` / `forwardedHost`.
- Les requêtes venant de `172.30.32.2` (proxy Ingress du Supervisor) sont administrateur. Aucun autre en-tête ni aucune autre IP ne doit donner ce rôle.
- Cookies `HttpOnly`, `SameSite=Lax`, `Secure` derrière HTTPS. Les jetons sont stockés hachés (SHA-256).
- `robots.txt` interdit tout ; en-tête `X-Robots-Tag: noindex`.

## Conventions

- Textes de l'interface, commentaires et changelog **en français**.
- Chemins relatifs partout (`api/…`, `base: './'`, routes dans le hash) : l'application est servie sous le préfixe de l'Ingress.
- Interface pensée pour l'écran Tesla (1280×800 utiles) : cibles tactiles ≥ 48 px (64 px pour les actions principales), texte ≥ 15 px, thème sombre, aucune fonction réservée au survol.
- Toute nouveauté visible passe dans la section `## À venir` de `tesla-iptv/CHANGELOG.md` (obligatoire pour publier une version).

## Vérifier

```bash
npm run lint && npm test && npm run build && npm run test:e2e
```
