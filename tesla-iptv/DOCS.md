# Tesla IPTV

Tes chaînes TV IPTV dans le navigateur de la Tesla : playlist M3U ou compte Xtream Codes, chaînes en direct seulement, filtrées par pays (FR, FRANCE…). L'accès est privé : chaque appareil est jumelé par QR code puis protégé par un code PIN.

## Installation

1. **Paramètres → Modules complémentaires → Boutique → ⋮ → Dépôts**, ajouter `https://github.com/florianfish/TeslaTheater`.
2. Installer **Tesla IPTV**.
3. Onglet **Configuration** : renseigner au minimum le **Mot de passe administrateur** (12 caractères ou plus) et le **Code PIN**, puis démarrer l'add-on.
4. Cocher **Afficher dans la barre latérale** : depuis Home Assistant, tu es administrateur sans autre mot de passe (ajout des sources, appareils).

## Accès depuis la Tesla (HTTPS)

Le navigateur de la voiture doit joindre l'add-on par une adresse HTTPS publique. Le plus simple, sans ouvrir de port sur la box : un tunnel Cloudflare (add-on « Cloudflared ») sur un sous-domaine dédié, par exemple `tv.exemple.fr`.

- Faire pointer ce sous-domaine vers l'add-on Tesla IPTV, port `3000` : par son nom d'hôte interne (visible sur la page **Infos** de l'add-on), ou par un port renseigné dans l'onglet **Réseau**.
- Renseigner cette adresse dans l'option **Adresse publique** : c'est elle qu'encode le QR code de jumelage.
- Ne pas exposer Home Assistant lui-même sur ce sous-domaine.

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

Le menu **Séries** fonctionne comme les films : fiche avec saisons et épisodes, reprise au dernier épisode vu, épisode suivant lancé à la fin.

Le menu **Films** affiche les affiches par catégorie, avec une recherche. La fiche d'un film (résumé, genre, durée : comptes Xtream seulement) propose **Lecture**, ou **Reprendre** à l'endroit où on s'était arrêté sur cet appareil.

Formats : le navigateur lit les MP4 (H.264 / AAC) et la plupart des MKV en H.264. Un film en **HEVC (H.265)** peut ne pas s'afficher, et une piste audio **AC3 / DTS** peut rester muette : choisir alors une autre version du film chez le fournisseur.

## Favoris et qualité

L'application s'ouvre sur **Favoris** : chaînes (étoile pendant la lecture), films et séries (bouton **Favori** sur leur fiche), et ce qui est en cours. Favoris et reprises sont propres à chaque appareil.

Sur **Live TV**, les boutons **Qualité** filtrent les chaînes d'après leur nom (puis leur groupe) : **HD** (et les chaînes sans indication) affichée par défaut, **4K** pour une connexion rapide, **RAW** pour les flux de secours. Le choix est gardé sur l'appareil.

## Sécurité

- Seuls les appareils jumelés (cookie sécurisé, 90 jours par défaut) et l'administrateur accèdent aux chaînes. 5 codes PIN faux révoquent l'appareil.
- La liste des appareils (**Réglages**) permet d'en révoquer un ; ses liens de lecture cessent aussitôt de fonctionner.
- Les adresses et identifiants des sources sont chiffrés dans `/data` (clé propre à l'instance, `/data/secret.key`) et ne sont jamais envoyés au navigateur : la voiture ne voit que des liens opaques vers l'add-on, valables quelques heures.
- L'add-on ne relaie que les flux des sources enregistrées : ce n'est pas un proxy ouvert.
- Le site n'est pas indexé (`robots.txt`, en-tête `X-Robots-Tag`).

## Débit

Les flux passent par l'add-on, donc par la connexion de la maison : compter 3 à 8 Mbit/s en envoi par chaîne HD regardée. Les flux sont relayés sans réencodage (faible charge pour le Khadas ou le Raspberry Pi).

## Formats

Les flux HLS (`.m3u8`) sont lus partout ; les flux MPEG-TS (`.ts`) sont lus par mpegts.js. Pour un compte Xtream, l'add-on demande toujours le format HLS.

## Données

Sources, chaînes et appareils sont stockés dans le dossier persistant de l'add-on (`/data`), inclus dans les sauvegardes Home Assistant. Favoris et dernières chaînes regardées restent dans le navigateur de chaque appareil.
