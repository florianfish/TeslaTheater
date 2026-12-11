# Tesla IPTV

Tes chaînes TV IPTV dans le navigateur de la Tesla : playlist M3U ou compte Xtream Codes, chaînes en direct seulement, filtrées par pays (FR, FRANCE…). L'accès est privé : chaque appareil est jumelé par QR code puis protégé par un code PIN.

## Installation

1. **Paramètres → Modules complémentaires → Boutique → ⋮ → Dépôts**, ajouter `https://github.com/florianfish/TeslaTheater`.
2. Installer **Tesla IPTV**.
3. Onglet **Configuration** : renseigner au minimum le **Mot de passe administrateur** (12 caractères ou plus) et le **Code PIN**, puis démarrer l'add-on.
4. Cocher **Afficher dans la barre latérale** : depuis Home Assistant, tu es administrateur sans autre mot de passe (ajout des sources, appareils).

## Accès depuis la voiture (HTTPS)

Le navigateur de la voiture joint l'add-on par une adresse HTTPS publique, par exemple `tv.exemple.fr`. Le certificat est fourni par **Zoraxy** (Let's Encrypt) ; Cloudflare ne sert qu'au DNS.

1. **Cloudflare (DNS)** : enregistrement `A` (et `AAAA` en IPv6) `tv` vers l'IP publique de la box, en **DNS only** (nuage gris).
2. **Box** : rediriger le port **443** vers la machine qui fait tourner Zoraxy (et le port **80** si le certificat est obtenu par challenge HTTP).
3. **Zoraxy** :
   - règle de proxy `tv.exemple.fr` → add-on Tesla IPTV, port `3000` (nom d'hôte interne visible sur la page **Infos** de l'add-on, ou port renseigné dans l'onglet **Réseau**) ;
   - certificat Let's Encrypt par **ACME HTTP-01** (port 80 ouvert), ou par **DNS-01** avec un jeton d'API Cloudflare limité à la zone (`Zone → DNS → Modifier` sur ce seul domaine) si le port 80 reste fermé.
4. Option **Adresse publique** : `https://tv.exemple.fr`. C'est elle qu'encode le QR code de jumelage (sans elle, l'add-on reprend l'hôte transmis par Zoraxy dans `X-Forwarded-Host` / `Host`).
5. Option **Proxy de confiance** : `zoraxy` (défaut). L'adresse du client, pour les limites d'essais (mot de passe, PIN, jumelage), est alors la dernière de `X-Forwarded-For`, celle qu'ajoute Zoraxy ; un `CF-Connecting-IP` envoyé par un visiteur est ignoré. `cloudflare` ne se justifie que si le nuage orange (proxy Cloudflare) est activé, `none` si rien n'est devant l'add-on.

Ne pas exposer Home Assistant lui-même sur ce sous-domaine.

À savoir :

- l'IP publique de la box est visible de quiconque résout `tv.exemple.fr` ;
- plus de limite de débit ni de conditions Cloudflare sur la vidéo : les flux passent directement de la box à la voiture.

## Lecture directe (option)

Par défaut, toutes les vidéos passent par l'add-on : la voiture ne voit jamais l'adresse du fournisseur ni tes identifiants. Avec l'option **Lecture directe**, le navigateur reçoit aussi l'adresse du fournisseur et la lit d'abord en direct (plus de débit, la box ne relaie plus la vidéo). En cas d'échec, il repasse tout seul par l'add-on, sans message :

- page en HTTPS et fournisseur en `http://` : la même adresse est tentée en `https://` (le navigateur bloque le contenu non chiffré) ;
- refus du fournisseur (CORS pour les chaînes HLS), erreur réseau, ou aucune image après 8 secondes ;
- un fournisseur qui a échoué n'est plus tenté en direct jusqu'à la fermeture de l'onglet.

Le lecteur indique **Directe** ou **Via le serveur**, et l'état de l'option apparaît dans **Réglages → Sécurité**. Les identifiants du fournisseur sont visibles dans le navigateur des appareils jumelés : option réservée à un usage personnel.

## Jumeler la voiture

1. Ouvrir l'adresse publique dans le navigateur de la Tesla : un QR code et un code de vérification s'affichent.
2. Scanner le QR code avec le téléphone, se connecter avec le mot de passe administrateur, vérifier que le code est le même, toucher **Autoriser**. (Sans mot de passe administrateur : ouvrir Tesla IPTV dans la barre latérale de Home Assistant, **Réglages → Autoriser un appareil**, et saisir le code.)
3. La voiture passe d'elle-même au **code PIN**, puis à la liste des chaînes.

Ajouter un raccourci vers la page dans les favoris du navigateur de la Tesla.

## Ajouter une source

Menu **Sources** :

- **URL M3U** : l'adresse de la playlist fournie par l'abonnement (`…get.php?…&type=m3u_plus`).
- **Xtream Codes** : serveur, identifiant, mot de passe.

Le filtre **Garder uniquement les groupes qui commencent par** est prérempli avec `FR` et `FRANCE` : il garde par exemple « FR| SPORT », « FRANCE HD », « [FR] Info », mais pas « FRENCH » ni « UK| NEWS ». Ajouter `BE`, `CH`… au besoin. **Tester la connexion** montre combien de chaînes seront gardées et quels groupes, avant d'enregistrer.

## Films

Cocher **Importer aussi les films (VOD)** et **Importer aussi les séries** à l'ajout de la source, ou toucher **Films** / **Séries** sur une source existante (vert : activé). Le même filtre par pays s'applique à leurs catégories.

Les versions d'un même film (« Dune », « Dune 4K HDR », « FR - Dune VOSTFR »…) n'ont qu'une affiche dans le catalogue. Leur fiche liste chaque version avec sa définition, ses langues et ses sous-titres : toucher une version pour la choisir, puis **Lecture**. Les fichiers sont analysés l'un après l'autre (une connexion à la fois chez le fournisseur).

Les **Favoris** affichent aussi les rangées **Nouveaux films** et **Séries mises à jour** (les plus récents ajoutés chez le fournisseur), et une puce **Nouveautés** dans les catalogues Films et Séries les liste tous. Il faut un compte Xtream (une liste M3U ne donne pas de date) ; pour un catalogue déjà importé, toucher le bouton d’actualisation de la source pour récupérer les dates.

Le menu **Séries** fonctionne comme les films : fiche avec saisons et épisodes, reprise au dernier épisode vu, épisode suivant lancé à la fin.

Le menu **Films** affiche les affiches par catégorie, avec une recherche. La fiche d'un film (résumé, genre, durée : comptes Xtream seulement) propose **Lecture**, ou **Reprendre** à l'endroit où on s'était arrêté sur cet appareil.

Formats : le navigateur lit les MP4 (H.264 / AAC) et la plupart des MKV en H.264. La fiche d'un film ou d'une série indique la définition, le codec vidéo et les pistes audio (annoncés par le compte Xtream, sinon lus dans le fichier en quelques secondes).

- Piste audio **AC3 / DTS** (Dolby Digital, souvent en 5.1) : le navigateur ne la lit pas. L'add-on la convertit en AAC stéréo pendant la lecture (ffmpeg) : automatiquement si la fiche l'a détectée, sinon avec le bouton **Activer le son** du lecteur. L'image est recopiée sans réencodage, la charge reste faible. Un déplacement dans le film relance la conversion à la nouvelle position (une ou deux secondes).
- **Plusieurs pistes audio** (VF, VO, audiodescription…) : le bouton **Pistes audio** du lecteur permet de changer de piste, à la même position. Il apparaît quand la fiche du film ou de la série a été ouverte avant la lecture (c'est elle qui analyse le fichier).
- **Sous-titres** intégrés au fichier (SRT, ASS, WebVTT) : bouton **Sous-titres** du lecteur, lui aussi affiché quand la fiche a été ouverte avant. Ils passent par la conversion du serveur. Les sous-titres en image (PGS, VobSub, fréquents sur les Blu-ray) ne sont pas lisibles.
- Image en **HEVC (H.265)** : peut ne pas s'afficher (signalé sur la fiche). La conversion de l'image demanderait trop de calcul au Khadas : choisir alors une autre version du film chez le fournisseur.

## Recherche

Le menu **Recherche** cherche dans les chaînes, les films et les séries de la source active (deux lettres au moins, accents et majuscules ignorés). Les résultats s'affichent par rubrique ; le retour depuis une chaîne ramène à la recherche en cours.

## Secours automatique

Quand une chaîne ne répond pas (introuvable chez le fournisseur, ou aucune image pendant 12 secondes), le lecteur passe tout seul sur une autre version de la même chaîne : « TF1 HD » → « TF1 » d'une autre catégorie → « TF1 4K » → « VIP: TF1 RAW ». Un message indique la version choisie. Chaque version n'est essayée qu'une fois ; choisir une chaîne à la main repart de zéro.

## Audio seul

Dans le lecteur d'une chaîne, **Audio seul** coupe l'image : l'add-on ne garde que le son (ffmpeg, AAC 128 kbit/s) et l'écran affiche seulement le nom de la chaîne. Le débit tombe à environ 0,13 Mbit/s, et rien n'est à l'écran : c'est le mode pour écouter une chaîne d'info ou un match en roulant. Le mode reste actif en zappant ; **Revenir à la vidéo** le quitte.

## Favoris et qualité

L'application s'ouvre sur **Favoris** : chaînes (étoile pendant la lecture), films et séries (bouton **Favori** sur leur fiche), et ce qui est en cours. Favoris et reprises sont propres à chaque appareil.

Sur **Live TV**, les boutons **Qualité** filtrent les chaînes d'après leur nom (puis leur groupe) : **HD** (et les chaînes sans indication) affichée par défaut, **4K** pour une connexion rapide, **RAW** pour les flux de secours. Le choix est gardé sur l'appareil.

## Sécurité

- Seuls les appareils jumelés (cookie sécurisé, 90 jours par défaut) et l'administrateur accèdent aux chaînes. 5 codes PIN faux révoquent l'appareil.
- La liste des appareils (**Réglages**) permet d'en révoquer un ; ses liens de lecture cessent aussitôt de fonctionner.
- Les adresses et identifiants des sources sont chiffrés dans `/data` (clé propre à l'instance, `/data/secret.key`) et ne sont jamais envoyés au navigateur, sauf si l'option **Lecture directe** est activée : la voiture ne voit que des liens opaques vers l'add-on, valables quelques heures.
- Les limites d'essais se basent sur l'adresse IP du client donnée par le **proxy de confiance** seulement : un en-tête forgé par un visiteur ne permet pas de les contourner.
- L'add-on ne relaie que les flux des sources enregistrées : ce n'est pas un proxy ouvert.
- Le site n'est pas indexé (`robots.txt`, en-tête `X-Robots-Tag`).

## Débit

Les flux passent par l'add-on, donc par la connexion de la maison : compter 3 à 8 Mbit/s en envoi par chaîne HD regardée. Les flux sont relayés sans réencodage (faible charge pour le Khadas ou le Raspberry Pi).

## Formats

Les flux HLS (`.m3u8`) sont lus partout ; les flux MPEG-TS (`.ts`) sont lus par mpegts.js. Pour un compte Xtream, l'add-on demande toujours le format HLS.

## Données

Sources, chaînes et appareils sont stockés dans le dossier persistant de l'add-on (`/data`), inclus dans les sauvegardes Home Assistant. Favoris et dernières chaînes regardées restent dans le navigateur de chaque appareil.
