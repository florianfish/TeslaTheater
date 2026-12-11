# Changelog

## À venir

- Lecteur de films et d'épisodes : **choix de la piste audio** (VF / VO…) quand le fichier en a plusieurs. La piste choisie est convertie par le serveur, à la même position. La fiche liste toutes les pistes, avec leur nom (« VFF », « VO »…).
- **Sous-titres intégrés** (SRT, ASS, WebVTT d'un MKV) : bouton « Sous-titres » dans le lecteur, texte agrandi pour l'écran de la voiture. Ils sont sortis par la même conversion que le son (une seule connexion chez le fournisseur). Les sous-titres en image (PGS, VobSub) ne sont pas pris en charge.
- Chaînes en direct : mode **Audio seul** (bouton dans le lecteur). Le serveur ne garde que le son (AAC, environ 0,13 Mbit/s au lieu de 3 à 8) et aucune image n'est affichée : écoute d'une chaîne d'info comme une radio, y compris en roulant. Le mode reste actif en zappant ; chaîne précédente / suivante aussi depuis les commandes multimédia.
- Chaînes : **secours automatique**. Si une chaîne ne répond pas (introuvable, ou aucune image pendant 12 s), le lecteur passe sur une autre version de la même chaîne (même qualité dans une autre catégorie, sinon 4K, sinon RAW), avec un message. Chaque version n'est essayée qu'une fois.
- Films : les **versions d'un même film** (4K, HDR, VOSTFR, MULTI…) sont regroupées sous une seule affiche (« 3 versions »). La fiche les liste avec leur format (définition, langues, sous-titres) pour choisir la bonne.
- **Recherche globale** (nouveau menu « Recherche ») : une seule barre pour les chaînes, les films et les séries de la source active, sans tenir compte des accents ; les titres qui commencent par la recherche d'abord.
- Accueil : rangées **Nouveaux films** et **Séries mises à jour**, et puce **Nouveautés** dans les catalogues (comptes Xtream ; actualiser la source une fois pour récupérer les dates).
- Conversion du son : la position affichée, la reprise et les sauts sont maintenant exacts (la conversion démarre sur une image clé, qui pouvait être quelques secondes avant la position demandée).

## 1.4.0

- Films et séries : la fiche affiche le **détail son et vidéo** (définition, codec, pistes audio et langues), avec un avertissement si le navigateur ne peut pas lire l'image (HEVC) ou le son.
- **Son AC3 / DTS** : bouton « Activer le son » dans le lecteur. Le serveur convertit la piste en AAC stéréo pendant la lecture (ffmpeg, image recopiée sans réencodage). La conversion démarre d'elle-même quand le format est déjà connu, et un déplacement dans le film la relance à la nouvelle position.
- ffmpeg est ajouté à l'image de l'add-on.

## 1.3.0

- Lecteur : débit de la lecture en cours (Mbit/s) affiché à côté de « Directe » / « Via le serveur », pour les chaînes, films et épisodes.

## 1.2.0

- L'application s'ouvre sur **Favoris** : chaînes, films et séries favoris, et « Reprendre ». Les films et séries se mettent en favori depuis leur fiche.
- **Séries** (M3U et Xtream) : option par source, catalogue, fiche avec saisons et épisodes, reprise au dernier épisode vu, épisode suivant enchaîné.
- Live TV : filtre de **qualité** (HD par défaut ; 4K et RAW à activer), gardé sur chaque appareil. Le zapping suit le même filtre.
- Téléphone : barre du bas à 6 entrées sans texte coupé.
- Option **Lecture directe** (désactivée par défaut) : le navigateur lit d'abord le flux chez le fournisseur, et repasse sans message par le serveur en cas d'échec (contenu mixte, CORS, réseau, rien après 8 s). Badge « Directe » / « Via le serveur » dans le lecteur, état affiché dans Réglages.
- Option **Proxy de confiance** (`zoraxy` par défaut, `cloudflare`, `none`) : l'adresse IP du client pour les limites d'essais ne vient plus de `CF-Connecting-IP` sans Cloudflare devant (en-tête qui pouvait être forgé).
- Documentation : accès par Zoraxy (Let's Encrypt), Cloudflare en DNS seul.

## 1.1.0

- **Films (VOD)** : option « Importer aussi les films » sur chaque source (M3U ou Xtream), même filtre par pays que les chaînes.
- Nouveau menu **Films** : affiches par catégorie, recherche, fiche du film (résumé, genre, durée pour Xtream).
- Lecteur de films : barre de position, −10 s / +30 s, et reprise là où on s'était arrêté (mémorisée sur chaque appareil). Message si le format vidéo ou la piste audio (AC3/DTS) n'est pas lu par le navigateur.
- Les fausses chaînes servant de titres (« #### FRANCE #### », « ★★ SPORT ★★ », « ## FR ## »…) sont masquées tout de suite, même dans les sources importées avant, sans avoir à les actualiser.
- Catégories sur une seule ligne qui défile (au doigt, ou à la molette sur PC) au lieu de plusieurs lignes.
- Noms des chaînes sans le préfixe répété du fournisseur (« VIP: FRANCE 2 » → « FRANCE 2 », « PRIME: CNN » → « CNN »).
- Version affichée discrètement en bas du menu (et dans Réglages sur téléphone).
- Les sources sont actualisées une minute après le démarrage de l'add-on.

## 1.0.2

- Le message « Connexion au flux perdue » ne s'affiche plus pendant que la vidéo joue : seulement si l'image reste figée plus de 4 secondes, et il disparaît dès qu'elle repart.
- Lecteur plus tolérant aux coupures passagères du fournisseur (jusqu'à 6 nouveaux essais avant d'abandonner).
- Journal de l'add-on : les coupures côté fournisseur IPTV sont notées (« Relais : serveur.tld a répondu 509 »), sans adresse complète ni identifiants.

## 1.0.1

- Téléphone : lecteur adapté au portrait et au paysage (barres compactes, titre lisible, boutons en icônes) ; la liste des chaînes s'ouvre et se ferme avec un bouton au lieu de couvrir la vidéo.
- Téléphone : menu en bas de l'écran d'accueil en portrait, liste des appareils et des sources plus lisibles.
- Le message « Connexion au flux perdue » disparaît dès que la vidéo repart.
- Les fausses chaînes servant de titres dans les playlists (« #### FRANCE VIP #### ») ne sont plus importées. Actualiser la source pour les retirer.
- Noms de groupes en lettres en exposant (« ᵛᴵᴾ ᴿᴬᵂ ») affichés normalement, initiales des chaînes sans logo plus parlantes.

## 1.0.0

- Première version : chaînes TV en direct depuis une playlist M3U ou un compte Xtream Codes, dans le navigateur de la Tesla.
- Filtre par pays à l'ajout d'une source (groupes qui commencent par FR, FRANCE… modifiables), avec aperçu du nombre de chaînes gardées. Films et séries ignorés.
- Accès privé : jumelage de chaque appareil par QR code validé depuis le téléphone, code PIN, verrouillage après inactivité, liste des appareils autorisés et révocation.
- Les flux passent par l'add-on (HTTPS) : adresses et identifiants du fournisseur chiffrés, jamais envoyés au navigateur.
- Lecteur plein écran : chaîne précédente / suivante, zapping dans le groupe, favoris, piste audio et qualité.
