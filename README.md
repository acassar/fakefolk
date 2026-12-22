# Fakefolk

Jeu de plateau en ligne, de 4 à 10 joueurs, à rôles cachés. Le moteur est **générique** : l'univers, les
lieux, les cartes et les personnages viennent d'un fichier JSON chargé par l'hôte à la création du salon.
Rien de propre à votre groupe n'a besoin d'être dans ce dépôt.

## Lancer en local

```bash
npm install
npm run dev        # serveur sur :3001 + interface Vite sur :5173
npm test           # moteur de jeu + parties simulées
```

## Production

```bash
npm install
npm run build
PORT=3000 npm start   # sert l'interface et le serveur de jeu sur le même port
```

Ou avec Docker : `docker build -t fakefolk . && docker run -p 3000:3000 fakefolk`.
Un seul processus suffit ; les parties vivent en mémoire (un redémarrage les efface).

## Comment on joue

1. L'hôte ouvre le site, choisit un pseudo et crée le salon. Sans fichier, on joue avec les 10 personnages
   fictifs par défaut (`examples/chalet-maudit.json`, portraits en SVG intégrés) ; sinon il dépose son propre fichier.
2. Il partage le code à 4 lettres. Chacun rejoint ; le salon montre le paquet des personnages.
   Pas assez de monde ? L'hôte clique « + Ajouter un bot » pour compléter la table (ou jouer seul contre
   des bots). Les bots ne voient que ce qu'un joueur verrait à leur place, attendent que les annonces soient lues
   et jouent avec un petit délai (`BOT_DELAY_MS`, 2000 par défaut). Les annonces ont un bouton « OK » : quand tous
   les humains qui la voient ont cliqué, on passe à la suite (durées dans `src/shared/pace.ts`).
3. Au lancement, le paquet est mélangé et distribué : chacun découvre sa carte (personnage + camp secret :
   héros, méchants, neutres) pendant quelques secondes. Personnage et camp restent cachés jusqu'à ce que le
   joueur se révèle (on ne voit que les dégâts encaissés des autres), et les traits ne s'activent qu'une fois
   révélé : se révéler est un vrai choix. À son tour : lancer les dés (d6 + d4) pour changer de pièce,
   utiliser la pièce, puis attaquer quelqu'un de la même aile.
4. Recharger la page ou perdre la connexion n'est pas grave : on revient dans la partie automatiquement.
5. Pas de limite de temps par défaut. Dans le salon, l'hôte peut fixer un temps par tour (1 à 5 min) :
   un compte à rebours s'affiche et le tour passe tout seul à zéro. Le chrono est gelé pendant une pause,
   avec au moins 10 s pour reprendre.
6. En fin de partie, l'écran de victoire montre des titres rigolos (« Gros bras », « Main de beurre »…)
   et un tableau de chiffres par joueur. Ces chiffres restent cachés pendant la partie, ils trahiraient les camps.
   Les noms des titres se changent dans `theme.texts` (clés `award_…`).

## Équilibre

`npm run simulate -- mon-theme.json` (ajouter `--classic` pour comparer avec des traits toujours actifs) fait jouer des milliers de parties entre robots, de 4 à 10 joueurs,
et affiche le taux de victoire de chaque camp, celui de chaque objectif neutre et la durée en tours.
Utile pour régler les PV des personnages ou les cartes d'un nouveau thème. Les robots sont simples :
c'est une tendance, pas une vérité. Avec l'exemple, on obtient environ 40 à 65 % pour les héros selon
la taille de table, un neutre sur quatre gagnant, et 55 à 75 tours par partie (soit 30 à 45 min à
environ 30 s par tour).

## Fichier de configuration

Exemple complet : [`examples/chalet-maudit.json`](examples/chalet-maudit.json) (aussi proposé sur
l'accueil via « utiliser l'exemple »). Le schéma est décrit dans
[`src/shared/types.ts`](src/shared/types.ts) (`GameConfig`). En résumé :

| Clé | Contenu |
| --- | --- |
| `name`, `description` | Titre et accroche de l'univers |
| `camps.hero / villain / neutral` | Nom du camp et but (les camps n'ont pas de pouvoir : ils sont sur les personnages). Dans `description`, `{kos}` est remplacé par le nombre de KO qui fait gagner les méchants |
| `objectives` | Objectifs secrets des neutres (`survive`, `collect` + `count`, `koOnOwnTurn`) |
| `rooms` | Exactement 6 pièces ; `dice` couvre 2 à 10 sauf 7 (7 = au choix). Effet : `draw` (pioche), `heal`, `hurtOrHeal`. `image` (facultatif) : illustration de la pièce sur le plateau, URL https ou `data:` (SVG en couleurs accepté) |
| `wings` | Noms des 3 ailes, affichées l'une au-dessus de l'autre, du haut vers le bas (les pièces y sont réparties au hasard à chaque partie) |
| `decks` | Pioches et cartes (voir effets ci-dessous), `copies` pour les doublons |
| `characters` | Au moins 4 : `name`, `nickname`, `hp`, `quote`, `avatar` (emoji ou URL d'image), `color`, `powers` (voir ci-dessous) |
| `distribution` | Facultatif : `{ "5": [héros, méchants, neutres], … }` |
| `villainKoGoal` | Facultatif : `{ "9": 4, … }`, nombre de personnages hors méchants à mettre KO pour que les méchants gagnent (par défaut 3, et 4 à partir de 9 joueurs) |

Effets de cartes : `healSelf`, `damageSelf`, `healRoom`, `healTargetAndSelf`, `damageWing`,
`damageTarget` (`range`: `any` ou `wing`), `risky`, `gamble`, `stealItem`, `pullToMyRoom`,
`item` (`mods`: `attackBonus`, `defense`, `maxHp`, `missToOne`) et `ragot` (carte donnée en secret :
`condition` = `hero`, `villain`, `neutral` ou `not-…` ; `action` = `damage`, `heal`, `giveItemOrDamage`).

### Pouvoirs des personnages

Un personnage a une liste `powers`, faite de briques à combiner. Chaque pouvoir a un `name`, un `text` (affiché
au joueur), un `when` et, au besoin, une phrase de journal `log` (`{name}` : le porteur, `{target}` : la cible
ou l'attaquant).

| `when` | Quand il agit | Champs |
| --- | --- | --- |
| `passive` | En permanence | `mods` |
| `turn` | Bouton pendant son tour, une fois par tour | `do`, `uses`, `target` |
| `insteadOfMove` | Bouton à la place du déplacement, le tour se termine | `do`, `uses`, `target` |
| `attacked` | Après avoir survécu à une attaque qui a fait des dégâts | `do` |

- `mods` : `attackBonus`, `defense`, `cardHealBonus`, `lootCount` (nombres), et `missToOne`, `rerollMiss`,
  `randomOnSeven`, `playsLast`, `untargetableBeforeFirstTurn` (`true`). Les objets utilisent les mêmes, plus `maxHp`.
- `camp` (facultatif) : `hero`, `villain` ou `neutral` ; le personnage n'a alors ce pouvoir que dans ce camp.
  Chacun ne voit que la version qui le concerne.
- `do` : liste d'effets `heal` + `amount` (ou `"full"`), `damage` + `amount`, `peekCamp`, `boostAttack` +
  `factor`, `stealItem`. Chacun a un `who` : `self`, `target` ou `attacker` (avec `attacked`).
- `target` : `other` (un autre joueur) ou `otherWithItems` (un autre joueur qui a un objet).
- Tout nombre (`amount`, `uses`, `mods`) peut dépendre de la table : `{ "4-5": 1, "6+": 2 }`.

```json
{ "name": "Décharge", "text": "Deux fois : 1 dégât à qui tu veux, et tu te soignes de 1.",
  "when": "turn", "uses": 2, "target": "other",
  "do": [{ "type": "damage", "who": "target", "amount": 1 }, { "type": "heal", "who": "self", "amount": 1 }] }
```

Une mécanique qui n'existe pas encore s'ajoute comme une brique générale (`src/shared/powers.ts` et
`src/server/effects.ts`), jamais pour un personnage en particulier. Un second thème de test
([`tests/fixtures/theme-orbite.json`](tests/fixtures/theme-orbite.json)) vérifie que le moteur reste neutre.

Le fichier est vérifié au chargement : en cas d'erreur, la liste des problèmes s'affiche.

## Sécurité du secret

Le camp de chaque joueur reste sur le serveur. Chaque navigateur reçoit une vue filtrée : son propre camp,
les camps révélés, et rien d'autre. Ouvrir la console ne permet pas de tricher.

## Thème (`theme`, facultatif)

Tout l'habillage vient aussi du fichier de configuration ; sans `theme`, un thème neutre s'applique.

| Clé | Contenu |
| --- | --- |
| `modes` | Un ou plusieurs jeux de couleurs (ex. Nuit et Neige), au choix du joueur : `colors` (fond, surfaces, texte, accent, plateau…), `camps`, `decks` (couleur par pioche), `pawns` (10 couleurs, dans l'ordre des pions) |
| `pawns` | Pions que chaque joueur choisit dans le salon : au moins 10 `{ id, name, figure }`. `figure` est un petit personnage debout, de proportions 2:3, pieds en bas : SVG en ligne (`currentColor` y prend la couleur du pion) ou image https ou `data:` à fond transparent. `walk` (facultatif) est la même en marche, tournée vers la gauche (SVG animé, GIF) ; sans lui, la figurine sautille. `attack` et `draw` (facultatifs, SVG en ligne seulement) sont les gestes d'attaque et de pioche, joués une fois (`DECK` y prend la couleur de la pioche). Avec une simple silhouette (`icon`, SVG en ligne ou image) à la place, une figurine neutre la porte sur le ventre. Sans cette liste, 10 figurines par défaut : reine, magicien, pirate, astronaute, robot, chevalier, viking, ninja, chat, cuistot |
| `fonts` | `stylesheet` (https, ex. Google Fonts), `title`, `text` |
| `radius` | `s`, `m`, `l` |
| `icons` | `camps`, `decks`, `actions` : SVG en ligne (colorié comme le texte) ou URL https |
| `sounds` | `roll`, `move`, `draw`, `attack`, `damage`, `heal`, `reveal`, `ko`, `turn`, `win`, `click` : URL https ou `data:audio`. Sans fichier, un son synthétique est joué ; `""` coupe un son |
| `texts` | Remplace n'importe quel texte de l'interface ou du journal (clés dans [`src/shared/texts.ts`](src/shared/texts.ts)) |
| `logo`, `backgroundImage` | Images en https |
| `board` | Décor du plateau, sobre par défaut : `top` (`flat`, `roof`, `snowyRoof`) ou `topImage` (illustration https ou `data:image/`), `walls` (3 motifs, un par aile : `plain`, `planks`, `stripes`, `stone`), `floor` (`plain`, `planks`), `links` entre les ailes (`none`, `stairs`, `ladder`) |

Les animations (dés 3D, pioche, coups, révélation, victoire) suivent les couleurs du thème et se coupent
quand le système demande de réduire les animations. Les dés sont toujours tirés par le serveur.
