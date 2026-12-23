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
   révélé : se révéler est un vrai choix, possible à tout moment (même pendant le tour d'un autre : l'action en cours
   attend, puis reprend). Une fois révélé, son objectif est visible de tous. À son tour : lancer les dés (d6 + d4) pour changer de pièce,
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
Utile pour régler les PV des personnages ou les cartes d'un nouveau thème. Les robots sont les bots du jeu (`--duel` mesure leur force contre des bots naïfs) :
c'est une tendance, pas une vérité. Avec l'exemple, héros et méchants gagnent chacun environ une partie sur deux
(héros 60 % à 5 joueurs), un neutre sur deux gagne, et une partie dure 35 à 55 tours.

## Fichier de configuration

Exemple complet : [`examples/chalet-maudit.json`](examples/chalet-maudit.json) (aussi proposé sur
l'accueil via « utiliser l'exemple »). Le schéma est décrit dans
[`src/shared/types.ts`](src/shared/types.ts) (`GameConfig`). En résumé :

Dans n'importe quel texte du thème, `{4-5:une fois|6+:deux fois}` n'affiche que la version de la table en
cours (chaque taille de 4 à 10 doit avoir sa tranche).

| Clé | Contenu |
| --- | --- |
| `name`, `description` | Titre et accroche de l'univers |
| `camps.hero / villain / neutral` | Nom du camp et but (les camps n'ont pas de pouvoir : ils sont sur les personnages). Dans `description`, `{kos}` est remplacé par le nombre de KO qui fait gagner les méchants |
| `objectives` | Objectifs des neutres (voir Victoires) ; chaque personnage en désigne un avec `objective` |
| `rooms` | Exactement 6 pièces ; `dice` couvre 2 à 10 sauf 7 (7 = au choix). Effet : `draw` (pioche), `heal`, `hurtOrHeal`. `image` (facultatif) : illustration de la pièce sur le plateau, URL https ou `data:` (SVG en couleurs accepté) |
| `wings` | Noms des 3 ailes, affichées l'une au-dessus de l'autre, du haut vers le bas (les pièces y sont réparties au hasard à chaque partie) |
| `decks` | Pioches et cartes (voir effets ci-dessous), `copies` pour les doublons |
| `characters` | Au moins 4 : `name`, `nickname`, `hp`, `quote`, `avatar` (emoji ou URL d'image), `color`, `powers` (voir ci-dessous) |
| `distribution` | Facultatif : `{ "5": [héros, méchants, neutres], … }` |

### Victoires

Les héros et les méchants ont une liste `win` de façons de gagner, une seule suffit : `{ "type": "ko", "camp": …,
"min": … }` est vraie quand `min` joueurs (un nombre, par tranche au besoin, ou `"all"`) sont KO parmi ceux que
désigne `camp` (`hero`, `villain`, `neutral` ou `not-…`). Si les deux camps gagnent au même instant, les héros
l'emportent. Dans la `description` d'un camp, `{kos}` devient le nombre à atteindre.

Un objectif a une liste `all` de conditions, toutes vraies à la fin de la partie :

| `type` | Vraie si le joueur… |
| --- | --- |
| `alive`, `ko` | est debout, est KO |
| `firstKo` | a été le premier KO |
| `hidden` | ne s'est jamais révélé |
| `hp` | a `max` PV ou moins |
| `count` | a au moins `min` et au plus `max` de `what` : `items`, `kos`, `kosOnOwnTurn`, `cardsPlayed` (cartes subies ou gardées), `cardsGiven`, `marks` (avec `mark`), `kept` (cartes gardées), `lies` (camps mentis), `heals` (soins qui ont rendu au moins 1 PV). Les cartes se filtrent par `decks` ou `tag` |
| `pickedWins`, `pickedKo` | a misé en secret sur un joueur qui gagne avec son camp (`instead: true` : il prend sa place), ou qui est KO |
| `any` | remplit au moins une des conditions de `of` |

```json
{ "id": "regime", "name": "Régime strict", "text": "Debout à la fin sans avoir mangé de viande.",
  "all": [{ "type": "alive" }, { "type": "count", "what": "cardsPlayed", "tag": "animal", "max": 0 }] }
```

### Cartes

Une carte a un `name`, un `text`, au besoin des `copies` et des `tags` (étiquettes libres, ex. `"animal"`, que des
pouvoirs peuvent viser). Elle a ensuite soit `item` (un objet qu'on garde : ses modificateurs), soit `do` (des
effets, voir plus bas). Avec `do`, `target` fait choisir un joueur (`other`, `otherWithItems`, `room` ou `wing`),
et `secret: true` la donne en secret à cette cible : ses dégâts ne sont imputés à personne.

```json
{ "id": "fondue", "name": "Fondue partagée", "text": "2 PV à un joueur, 1 à toi.", "target": "other",
  "do": [{ "type": "heal", "who": "target", "amount": 2 }, { "type": "heal", "who": "self", "amount": 1 }] }
```

### Pouvoirs des personnages

Un personnage a une liste `powers`, faite de briques à combiner. Chaque pouvoir a un `name`, un `text` (affiché
au joueur), un `when` et, au besoin, une phrase de journal `log` (`{name}` : le porteur, `{target}` : la cible,
l'attaquant ou le piocheur).

| `when` | Quand il agit | Champs |
| --- | --- | --- |
| `passive` | En permanence | `mods` |
| `turn` | Bouton pendant son tour, une fois par tour | `do`, `uses`, `target` |
| `insteadOfMove` | Bouton à la place du déplacement, le tour se termine | `do`, `uses`, `target` |
| `drawing` | En piochant : il regarde `look` cartes et en garde une (`rest` : `"top"` ou `"discard"` pour les autres, `deck` pour une seule pioche) | `look`, `rest`, `deck` |
| `insteadOfAttack` | Bouton à la place de l'attaque, le tour se termine | `do`, `uses`, `target` |
| `ko` | Quand un joueur tombe KO | idem, plus `whose` (`others` par défaut, ou `roomOthers`) et `first` (le premier KO seulement) |
| `attacked` | Après avoir survécu à une attaque qui a fait des dégâts | `do`, `uses`, `per`, `target`, `choice` |
| `attackHit` | Après une de ses attaques qui a fait des dégâts | idem |
| `beforeHurt` | Avant des dégâts, qu'on peut encore changer | idem, plus `whose` (`self` ou `roomOthers`) et `lethal` |
| `hurt` | Après des dégâts | idem, plus `whose` (`self`, `roomOthers` ou `others`) |
| `draw` | Quand une carte est piochée, avant qu'elle agisse | idem, plus `deck`, `tag`, `whose` (`self` ou `roomOthers`) |

- `mods` : `attackBonus`, `defense`, `healBonus`, `cardHealBonus`, `lootCount` (nombres), et `missToOne`, `rerollMiss`,
  `randomOnSeven`, `playsLast`, `untargetableBeforeFirstTurn`, `d4Attack`, `longReach` (attaquer aussi dans une aile voisine), `splash` (nombre : une attaque qui touche blesse aussi les autres de la pièce de la cible), `regen`, `leech`, `thorns` (nombres : PV au début de son tour, PV par attaque qui touche, dégâts rendus à l'attaquant), `chooseCamp` (`true` : devant une carte secrète qui juge son camp, il choisit
  celui qu'il montre ; tous les destinataires confirment alors, pour que rien ne le trahisse). Les objets utilisent les mêmes, plus `maxHp`.
- `camp` (facultatif) : `hero`, `villain` ou `neutral` ; le personnage n'a alors ce pouvoir que dans ce camp.
  Chacun ne voit que la version qui le concerne.
- `choice` : `"auto"` (par défaut), la réaction part toute seule ; `"ask"`, le joueur décide. Hors de son tour, il a
  15 s (`reactionSeconds` à la racine du fichier), puis c'est « non », et le chrono du tour l'attend.
- `per: "round"` : `uses` se recharge au début de chacun de ses tours.
- `lethal: true` : la réaction `beforeHurt` ne part que si les dégâts mettraient KO.
- Les dégâts causés par une réaction à des dégâts n'en déclenchent pas d'autres.
- `target` : `near` (son aile ou une voisine), `anyone` (soi compris), `other`, `otherWithItems`, `room`, `roomAndSelf`, `wing` ou `revealed`.
- Une pioche `"keepable": true` laisse garder la carte piochée pour la jouer plus tard, à son tour.
- Cette carte n'est vue que par le piocheur. Gardée, elle se vole ou se récupère sur un KO comme un objet ;
  celui qui la prend ne sait pas ce qu'elle est avant de la jouer.
- `hidden: true` : le pouvoir agit même si son porteur ne s'est pas révélé.
- `hp` d'un personnage : un nombre, ou `{ "base": 8, "die": 4 }` (tiré au lancement).
- Tout nombre (`amount`, `uses`, `mods`) peut dépendre de la table : `{ "4-5": 1, "6+": 2 }`.

### Effets (cartes et pouvoirs)

| `type` | Ce qu'il fait |
| --- | --- |
| `heal`, `damage` | `amount` PV (`heal` accepte `"full"` ; en réaction à des dégâts, `"same"` : autant qu'eux ; après un `roll`, `"roll"` : la face) |
| `setDamage` | Les blessures du joueur deviennent égales à `amount` |
| `chooseRoom` | Choisir sa pièce au lieu de lancer les dés (bouton `turn`) |
| `reach` | Attaquer aussi dans une aile voisine pendant ce tour (bouton `turn`) |
| `extraTurn` | Rejouer un tour juste après le sien |
| `reveal` | Le porteur, ou le joueur `who`, est révélé de force |
| `shield` | Le joueur ne peut plus être attaqué jusqu'à son prochain tour |
| `ifState` | `then` si le joueur est `is` (`wounded` ou `revealed`), sinon `else` |
| `mark` | Note `name` sur le porteur, qu'un objectif compte avec `what: "marks"` |
| `designate` | Change le joueur sur qui le porteur a misé |
| `announceCamp` | Annonce à tous le camp d'un joueur ; avec `lie: true`, le porteur choisit ce qu'il annonce |
| `copyPowers` | Le porteur prend les pouvoirs qu'a le joueur visé |
| `takeOver` | Prend `amount` dégâts à la place d'un voisin (`beforeHurt`, `whose: "roomOthers"`) |
| `endure` | Reste à `hp` PV (`beforeHurt` sur soi) |
| `rerollAttack` | L'attaquant relance ses dés (`beforeHurt` sur soi) |
| `counterAttack` | Attaque aussitôt son attaquant (`attacked`) |
| `peekCamp` | Découvre en secret le camp du joueur visé |
| `boostAttack` | Prochaine attaque du tour : `factor` (multiplie) ou `bonus` (ajoute) ; `who` : `self` |
| `stealItem` | Prend un objet au joueur visé ; `else` : effets s'il n'en a pas |
| `pull` | Attire le joueur dans ta pièce |
| `roll` | Un d6 : `then` si la face est dans `on`, sinon `else` |
| `ifCamp` | `then` si le joueur visé est du `camp` (`hero`, `not-villain`…), sinon `else` |
| `dealCard` | Une carte de la pioche `deck` est donnée au joueur visé, qui la subit |
| `drawExtra` | Pioche une carte de plus ; `offer: true` : la donner à quelqu'un ou la détruire (réaction `draw`) |
| `discardCard`, `giveCard` | Détruit la carte piochée, ou la fait passer au joueur visé (réaction `draw`) |

Les effets qui visent un joueur ont un `who` : `self`, `target`, `attacker` (réaction `attacked`), `victim` (réactions `attackHit`, `beforeHurt`,
`hurt`), `drawer`
(réaction `draw`), `room`, `roomOthers`, `wingOthers`, `others` (tous sauf le porteur) ou `targetRoom` (toute la pièce de la cible). Chacun accepte un `log` qui remplace la phrase du journal
(`{name}` : qui subit, `{self}`, `{amount}`, `{roll}`, `{card}`).

```json
{ "name": "Décharge", "text": "Deux fois : 1 dégât à qui tu veux, et tu te soignes de 1.",
  "when": "turn", "uses": 2, "target": "other",
  "do": [{ "type": "damage", "who": "target", "amount": 1 }, { "type": "heal", "who": "self", "amount": 1 }] }
```

Une mécanique qui n'existe pas encore s'ajoute comme une brique générale (`src/shared/powers.ts` et
`src/server/effects.ts`), jamais pour un personnage ou une carte en particulier. Un second thème de test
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
