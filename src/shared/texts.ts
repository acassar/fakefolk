// Tous les textes affichés par le jeu (interface et journal). Un thème peut remplacer
// n'importe quelle clé via `theme.texts`. Les {variables} sont remplacées à l'affichage.
export const DEFAULT_TEXTS = {
  // Unités
  hp: "PV",
  damageUnit: "dégât(s)",

  // Accueil
  homeTitle: "Fakefolk",
  homeSubtitle: "Un jeu de rôles cachés en ligne, de 4 à 10 joueurs. Toi et tes amis, dans l’univers de votre choix.",
  nickname: "Ton pseudo",
  createRoom: "Créer un salon",
  createRoomHelp: "Joue avec les personnages par défaut, ou dépose le fichier de configuration de ton univers.",
  useExample: "Revenir aux personnages par défaut",
  create: "Créer",
  joinRoom: "Rejoindre",
  joinRoomHelp: "Entre le code donné par l'hôte.",
  join: "Rejoindre",
  configReady: "Prêt : {name}",
  configDefault: "Par défaut : {name} ({count} personnages). Clique pour charger ton fichier.",

  // Salon
  roomCode: "Code du salon",
  leave: "Quitter",
  players: "Joueurs",
  host: "hôte",
  startGame: "Lancer la partie",
  waitingHost: "En attente du lancement par l'hôte.",
  addBot: "+ Ajouter un bot",
  removeBot: "Retirer",
  botTag: "bot",
  botName: "Bot {n}",
  botsHelp: "Pas assez d'amis ? Complète la table avec des bots, ou joue seul contre eux.",
  needPlayersReveal: "Il faut au moins {min} joueurs",
  tooManyPlayers: "Trop de joueurs pour {count} personnages",

  // Pioches sur le plateau
  decksTitle: "Pioches",
  deckCount: "Reste : {n}",
  deckDrawnIn: "Se pioche : {rooms}.",
  deckLeft: "Encore {n} carte(s) sur {total}. Vide, elle est remélangée avec sa défausse.",

  // Mode révélation
  revealModeDeck: "Le paquet",
  revealModeDeckHelp: "Chacun recevra une de ces cartes au hasard, avec son camp. Les deux restent secrets jusqu'à sa révélation.",
  dealtAtStart: "carte tirée au lancement",
  dealShuffle: "On mélange le paquet…",
  dealDeal: "Distribution des cartes…",
  dealYourCard: "Ta carte",
  dealOthersLook: "Chacun découvre sa carte…",
  traitAsleep: "actif une fois révélé",
  hiddenCharacter: "Personnage caché",
  damageTaken: "−{n} {hp} encaissé(s)",
  unhurt: "Pas encore touché(e)",
  logRevealMode: "Mode révélation : personnages et camps restent secrets, et les traits ne s'activent qu'une fois le joueur révélé.",
  logYourCharacter: "Tu as tiré : {name}.",
  logTraitAwake: "Le trait « {trait} » de {name} s'active !",

  // Partie
  yourTurn: "À toi de jouer",
  turnOf: "Au tour de {name}",
  sevenAnywhere: "7 · au choix",
  yourCampCard: "Ta carte camp",
  yourTrait: "Ton trait",
  secret: "Secret",
  holdToSee: "Maintiens appuyé pour la voir",
  revealed: "révélée",
  objective: "Objectif",
  power: "Pouvoir",
  used: "utilisé",
  stepMove: "Ton tour · étape 1 sur 3",
  stepRoom: "Ton tour · étape 2 sur 3",
  stepAttack: "Ton tour · étape 3 sur 3",
  roll: "Lancer les dés",
  chooseRoom: "Tu as fait 7 : choisis où aller.",
  useRoom: "Utiliser la pièce",
  doNothing: "Ne rien faire",
  hurtTarget: "{amount} dégâts à {name}",
  healMe: "Me soigner de {amount} {hp}",
  chooseTarget: "Choisis la cible :",
  attackQuestion: "Attaquer quelqu'un dans ton aile ?",
  doubled: "Dégâts doublés !",
  attack: "Attaquer {name}",
  nobodyInRange: "Personne à portée.",
  endTurn: "Finir le tour",
  reveal: "Me révéler",
  confirmReveal: "Révéler ton camp à tout le monde ?",
  confirmRevealTrait: "Révéler ton personnage et ton camp à tout le monde ? Ton trait s'activera.",
  usePower: "Pouvoir : {name}",
  steal: "Voler {name}",
  spyOn: "Espionner {name}",
  napButton: "{trait} (+{amount} {hp}, fin du tour)",
  lastRoll: "Derniers dés",
  log: "Journal",
  notInRoom: "pas encore entré(e)",
  disconnected: "déconnecté",
  winners: "Gagnants",
  ko: "KO",
  theme: "Thème",
  paused: "Partie en pause",
  waitingFor: "On attend le retour de {names}.",
  continueWithout: "Continuer sans {name}",
  continueHelp: "Ses tours seront passés jusqu'à son retour.",
  away: "absent(e)",
  justWatch: "Juste regarder (spectateur)",
  youWatch: "Tu regardes la partie",
  spectatorsList: "Spectateurs : {names}",
  soundOn: "Son : oui",
  soundOff: "Son : non",

  // Journal (côté serveur)
  logJoin: "{name} entre dans le salon.",
  logStart: "La partie commence !",
  logYourCamp: "Ton camp secret : {camp}.",
  logYourObjective: "Ton objectif : {name} — {text}",
  logTurn: "C'est à {name} de jouer.",
  logNap: "{name} fait la sieste et récupère {amount} {hp}.",
  logSevenLost: "{name} fait 7 mais se perd en route…",
  logSevenChoose: "{name} fait 7 et choisit sa destination.",
  logMove: "{name} fait {sum} et va dans : {room}.",
  logMoveNoRoll: "{name} va dans : {room}.",
  logRoomHeal: "{name} profite de : {room} (+{amount} {hp}).",
  logRoomHurt: "{name} inflige {amount} dégâts à {target} ({room}).",
  logEmptyDeck: "La pioche {deck} est vide.",
  logDrawSecret: "{name} pioche une carte {deck}.",
  logYourCard: "Ta carte {deck} : {card} — {text}",
  logDraw: "{name} pioche {card} : {text}",
  logNoTarget: "Personne à cibler, la carte est défaussée.",
  logKeepItem: "{name} garde l'objet {card}.",
  logHealed: "{name} est soigné(e) de {amount} {hp}.",
  logAim: "{name} vise {target}.",
  logRiskyFail: "Dé : {roll}. Ça lui revient dans la figure !",
  logRiskyOk: "Dé : {roll}. {target} prend {amount} dégâts.",
  logGambleOk: "Dé : {roll}. Bonne pioche !",
  logGambleKo: "Dé : {roll}. Aïe.",
  logPulled: "{name} est attiré(e) dans : {room}.",
  logRagotSent: "{name} glisse une carte {deck} à {target}.",
  logRagotReceived: "Carte reçue de {name} : {card} — {text}",
  logRagotNothing: "{name} n'est pas concerné(e).",
  logRagotHeal: "{name} récupère {amount} {hp}.",
  logRagotGive: "{target} donne {card} à {name}.",
  logRagotDamage: "{name} perd {amount} {hp}.",
  logSteal: "{name} chipe {card} à {target}.",
  logRerollMiss: "{name} rate… et conteste avec mauvaise foi. Relance !",
  logQuote: "{name} : « {quote} »",
  logMiss: "{name} attaque {target} et rate ({d6} et {d4}).",
  logAttack: "{name} attaque {target} : {amount} {damageUnit} ({d6} et {d4}).",
  logVengeful: "{target} est rancunier(ère) : {name} perd {amount} {hp}.",
  logReveal: "{name} se révèle : {camp} !",
  logPower: "{name} utilise {power}.",
  logPowerHeal: "{name} utilise {power} et revient à {amount} {hp}.",
  logPowerDouble: "{name} utilise {power} : sa prochaine attaque ce tour fera double dégâts.",
  logSpy: "{name} espionne {target}…",
  logSpyResult: "{target} est : {camp}.",
  logKo: "{name} est KO ! C'était : {camp}.",
  logLoot: "{name} récupère {card}.",
  logWin: "Victoire : {camp} !",
  logWinners: "Gagnants : {names}.",
  logPaused: "{name} s'est déconnecté(e) : partie en pause.",
  logResumed: "Tout le monde est là, la partie reprend.",
  logAway: "On continue sans {name} : ses tours seront passés jusqu'à son retour.",

  // Temps par tour
  turnTimer: "Temps par tour",
  timerOff: "Sans limite",
  timerSeconds: "{n} s",
  timerMinutes: "{n} min",
  timeLeft: "Temps restant",
  logTimeout: "Temps écoulé pour {name} : tour suivant.",
  logTimer: "Temps par tour : {time}.",

  // Statistiques de fin de partie
  statsTitle: "Les chiffres de la partie",
  statsSummary: "{minutes} min · {turns} tours",
  awardsTitle: "Les titres",
  statPlayer: "Joueur",
  statTurns: "Tours",
  statDealt: "Infligés",
  statTaken: "Encaissés",
  statHealed: "Soignés",
  statKos: "KO",
  statCards: "Cartes",
  statMisses: "Ratés",
  award_bruiser: "Gros bras",
  award_bruiser_text: "{value} dégâts infligés",
  award_bigHit: "Coup de massue",
  award_bigHit_text: "{value} dégâts d'un seul coup",
  award_hunter: "Chasseur",
  award_hunter_text: "{value} KO",
  award_punchingBag: "Sac de frappe",
  award_punchingBag_text: "{value} dégâts encaissés",
  award_survivor: "Increvable",
  award_survivor_text: "{value} {hp} récupérés",
  award_unlucky: "Main de beurre",
  award_unlucky_text: "{value} attaque(s) ratée(s)",
  award_tourist: "Touriste",
  award_tourist_text: "{value} déplacements",
  award_reader: "Rat de bibliothèque",
  award_reader_text: "{value} cartes piochées",
  award_hoarder: "Collectionneur",
  award_hoarder_text: "{value} objet(s) obtenu(s)",
};

export type TextKey = keyof typeof DEFAULT_TEXTS;

/** « de Le Gourmand » → « du Gourmand », « à Les Jumeaux » → « aux Jumeaux » (noms venant du thème). */
const CONTRACT: Record<string, Record<string, string>> = {
  de: { le: "du", les: "des" }, De: { le: "Du", les: "Des" },
  à: { le: "au", les: "aux" }, À: { le: "Au", les: "Aux" },
};

export function makeT(overrides?: Partial<Record<string, string>>) {
  const get = (k: string) => {
    const o = overrides?.[k];
    return typeof o === "string" ? o : DEFAULT_TEXTS[k as TextKey];
  };
  return (key: TextKey, vars: Record<string, string | number> = {}) => {
    const tpl = get(key);
    // Sans lookbehind : les vieux Safari (iOS < 16.4) refuseraient de charger le jeu.
    return tpl.replace(/(?:(^|[\s(«'’])(de|De|à|À) )?\{(\w+)\}/g, (_, lead: string | undefined, prep: string | undefined, k: string) => {
      const value = k in vars ? String(vars[k]) : k in DEFAULT_TEXTS ? get(k) : `{${k}}`;
      if (!prep) return value;
      const m = /^(le|les) (.*)$/is.exec(value);
      const merged = m && CONTRACT[prep][m[1].toLowerCase()];
      return (lead ?? "") + (merged ? `${merged} ${m[2]}` : `${prep} ${value}`);
    });
  };
}
