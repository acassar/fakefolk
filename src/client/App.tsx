import { useEffect, useRef, useState } from "react";
import type { GameConfig, GameView } from "../shared/types";
import { validateConfig } from "../shared/config";
import { send, socket } from "./socket";
import { Lobby } from "./Lobby";
import { Board } from "./Board";
import { ThemeProvider, useTheme } from "./theme";
import { makeT } from "../shared/texts";
import { atTable } from "../shared/tableText";

export function App() {
  const [view, setView] = useState<GameView | null>(null);
  const [draft, setDraft] = useState<GameConfig | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Le fichier de configuration arrive une fois à l'entrée dans un salon ; ensuite, seul l'état change.
  const configRef = useRef<GameConfig | null>(null);

  useEffect(() => {
    const onConfig = (c: GameConfig) => {
      configRef.current = c;
    };
    // Les textes suivent la taille de la table : le thème n'est recalculé que quand elle change.
    let shown: { from: GameConfig; players: number; config: GameConfig } | null = null;
    const onState = (v: Omit<GameView, "config">) => {
      const from = configRef.current;
      if (!from) return;
      const players = v.players.length;
      if (shown?.from !== from || shown.players !== players) shown = { from, players, config: atTable(from, players) };
      setView({ ...v, config: shown.config });
    };
    socket.on("config", onConfig);
    const onConnect = () => {
      const code = localStorage.getItem("lastCode");
      const name = localStorage.getItem("name") ?? "";
      const spectate = localStorage.getItem("spectate") === "1";
      if (code) send("join", { code, name, spectate }).then((r) => !r.ok && localStorage.removeItem("lastCode"));
    };
    socket.on("state", onState);
    socket.on("connect", onConnect);
    if (socket.connected) onConnect();
    return () => {
      socket.off("state", onState);
      socket.off("config", onConfig);
      socket.off("connect", onConnect);
    };
  }, []);

  useEffect(() => {
    if (!error) return;
    const id = setTimeout(() => setError(null), 6000);
    return () => clearTimeout(id);
  }, [error]);

  // Titre de l'onglet : signale ton tour et les pauses (on joue en vocal, la fenêtre n'est pas toujours devant).
  const name = (view?.config ?? draft)?.name ?? "Fakefolk";
  const running = !!view && view.phase !== "lobby" && view.phase !== "over";
  const paused = running && view.waitingFor.length > 0;
  const myTurn = running && (view.current === view.you || !!view.decision);
  useEffect(() => {
    const t = makeT((view?.config ?? draft)?.theme?.texts);
    document.title = (paused ? `⏸ ${t("paused")} · ` : myTurn ? `▶ ${t("yourTurn")} · ` : "") + name;
  }, [name, paused, myTurn, view?.config, draft]);

  const leave = async () => {
    await send("leave");
    localStorage.removeItem("lastCode");
    setView(null);
  };

  return (
    <ThemeProvider config={view?.config ?? draft}>
      <div className="app">
        {error && (
          <div className="toast" role="alert" onClick={() => setError(null)}>
            {error}
          </div>
        )}
        {!view && <Home onError={setError} config={draft} setConfig={setDraft} />}
        {view?.phase === "lobby" && <Lobby view={view} onError={setError} onLeave={leave} />}
        {view && view.phase !== "lobby" && <Board view={view} onError={setError} onLeave={leave} />}
      </div>
    </ThemeProvider>
  );
}

interface HomeProps {
  onError: (e: string) => void;
  config: GameConfig | null;
  setConfig: (c: GameConfig) => void;
}

function Home({ onError, config, setConfig }: HomeProps) {
  const { t } = useTheme();
  const [name, setName] = useState(localStorage.getItem("name") ?? "");
  const [code, setCode] = useState("");
  const [spectate, setSpectate] = useState(false);
  const [isDefault, setIsDefault] = useState(false);
  /** Vrai dès que l'hôte a déposé son propre fichier : le chargement de l'exemple ne doit plus l'écraser. */
  const ownFile = useRef(false);

  const remember = (c?: string) => {
    localStorage.setItem("name", name);
    if (c) localStorage.setItem("lastCode", c);
  };

  const accept = (parsed: unknown, byDefault = false) => {
    const errors = validateConfig(parsed);
    if (errors.length) return onError(errors.join("\n"));
    setConfig(parsed as GameConfig);
    setIsDefault(byDefault);
  };

  const loadFile = async (file: File) => {
    ownFile.current = true;
    try {
      accept(JSON.parse(await file.text()));
    } catch {
      onError("JSON ?");
    }
  };

  const loadExample = async () => {
    try {
      const res = await fetch("/examples/chalet-maudit.json");
      const example = await res.json();
      // Si l'hôte a déposé son fichier pendant le chargement, on ne l'écrase pas.
      if (ownFile.current) return;
      accept(example, true);
    } catch {
      // Sans réseau, l'hôte peut toujours charger son propre fichier.
    }
  };

  // Personnages par défaut : on peut créer un salon tout de suite, sans fichier.
  useEffect(() => {
    if (!config) loadExample();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const create = async () => {
    if (!config) return;
    const r = await send("create", { config, name });
    if (!r.ok) return onError(r.error);
    localStorage.setItem("spectate", "0");
    remember(r.code);
  };

  const join = async () => {
    const r = await send("join", { code, name, spectate });
    if (!r.ok) return onError(r.error);
    localStorage.setItem("spectate", spectate ? "1" : "0");
    remember(r.code);
  };

  return (
    <div className="home">
      <div>
        <h1>{config?.name ?? t("homeTitle")}</h1>
        <p className="muted">{config?.description ?? t("homeSubtitle")}</p>
      </div>
      <label className="col" style={{ maxWidth: 320, gap: 6 }}>
        <span className="label">{t("nickname")}</span>
        <input className="field" value={name} maxLength={20} onChange={(e) => setName(e.target.value)} />
      </label>
      <div className="home-cards">
        <section className="panel">
          <h3>{t("createRoom")}</h3>
          <p className="muted small" style={{ margin: 0 }}>{t("createRoomHelp")}</p>
          <label className="dropzone">
            <input type="file" hidden accept=".json,application/json" onChange={(e) => e.target.files?.[0] && loadFile(e.target.files[0])} />
            {config ? (
              <span className="ok">
                {t(isDefault ? "configDefault" : "configReady", { name: config.name, count: config.characters.length })}
              </span>
            ) : (
              <span className="muted">.json</span>
            )}
          </label>
          {!isDefault && <button className="btn btn--link" onClick={() => { ownFile.current = false; loadExample(); }}>{t("useExample")}</button>}
          <button className="btn btn--primary" onClick={create} disabled={!config || !name.trim()}>{t("create")}</button>
        </section>
        <section className="panel">
          <h3>{t("joinRoom")}</h3>
          <p className="muted small" style={{ margin: 0 }}>{t("joinRoomHelp")}</p>
          <input className="field field--code" value={code} maxLength={4} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="····" />
          <label className="row small" style={{ gap: 8 }}>
            <input type="checkbox" checked={spectate} onChange={(e) => setSpectate(e.target.checked)} />
            {t("justWatch")}
          </label>
          <button className="btn btn--primary" onClick={join} disabled={code.length !== 4 || !name.trim()}>{t("join")}</button>
        </section>
      </div>
    </div>
  );
}
