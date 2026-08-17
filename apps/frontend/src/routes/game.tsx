// =========================================================================
// Vista de una partida en curso. Tablero + estado + WS sync.
// =========================================================================

import { Bot, Dices, Handshake, Move as MoveIcon, Shuffle, Skull, Trophy } from "lucide-react";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import {
  SignedIn,
  SignedOut,
  SignInButton,
  useAuth,
} from "@clerk/clerk-react";
import { useNavigate, useParams } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { AnimatePresence, motion } from "framer-motion";
import {
  type GameSnapshot,
  type Move,
  type Position,
  type Square,
  type WsServerEvent,
  applyMove,
  countPieces,
  getPiece,
  movePath,
} from "@checkers/shared";

function lighten(hex: string): string {
  const m = hex.replace("#", "");
  if (m.length !== 6) return hex;
  const r = parseInt(m.slice(0, 2), 16);
  const g = parseInt(m.slice(2, 4), 16);
  const b = parseInt(m.slice(4, 6), 16);
  const mix = (c: number) => Math.min(255, Math.round(c + (255 - c) * 0.35));
  return `rgb(${mix(r)}, ${mix(g)}, ${mix(b)})`;
}
import { Board } from "../components/Board.js";
import { api } from "../lib/api.js";
import { env } from "../lib/env.js";
import { playCaptureSound, playMoveSound } from "../lib/sounds.js";
import { getSkin, readSkinId } from "../lib/skins.js";
import { openGameSocket } from "../lib/ws.js";

export function GamePage() {
  return (
    <>
      <SignedOut>
        <div className="card">
          <p>Inicia sesión para ver esta partida.</p>
          <SignInButton mode="modal">
            <button className="btn">Iniciar sesión</button>
          </SignInButton>
        </div>
      </SignedOut>
      <SignedIn>
        <GameInner />
      </SignedIn>
    </>
  );
}

/**
 * Pausa antes de mostrar el resultado de un movimiento sin captura (propio
 * o de la computadora), para que se perciba natural.
 */
const BASE_MOVE_DELAY_MS = 550;
/** Pausa extra para una captura simple (un solo salto). */
const CAPTURE_STEP_DELAY_MS = 500;
/** Cuánto tarda la ficha atacante en deslizarse de una casilla a la
 * siguiente durante un multi-salto (tiene que calzar con la transición de
 * `TravelingPieceOverlay` en Board.tsx: 0.2s). El sonido de la mordida suena
 * recién cuando este deslizamiento termina — es decir, cuando la ficha
 * REALMENTE aterriza — no antes. */
const HOP_MS = 200;
/** Pausa después de aterrizar + sonar la mordida, antes del próximo salto. */
const BITE_GAP_MS = 180;
/** Tiempo total que suma cada ficha comida (usado para la duración total). */
const CAPTURE_MARK_MS = HOP_MS + BITE_GAP_MS;
/** Pausa mínima final con el rastro completo visible, antes de aplicar el
 * snapshot final (que hace aparecer la ficha en su casilla de aterrizaje).
 * Corta a propósito para que el "pop" de la ficha quede pegado al sonido de
 * la última mordida, no varios cientos de ms después. */
const TRAIL_SETTLE_MS = 180;
/**
 * Pausa de "pensando" antes de que la IA revele CUALQUIER jugada (con o sin
 * captura), sumada al tiempo normal de revelado. Le da al jugador tiempo de
 * asimilar el tablero — sobre todo después de comer él mismo — antes de que
 * la IA reaccione.
 */
const AI_THINK_MS = 700;
/** Pausa extra de "pensando" cuando la jugada de la IA además captura —
 * se suma a AI_THINK_MS, no lo reemplaza. */
const AI_CAPTURE_THINK_MS = 1400;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Espera a que el navegador efectivamente pinte el cambio de estado que
 * acabamos de disparar. `setTimeout` corre en su propio reloj, ajeno a si
 * React ya renderizó y el browser ya pintó — con 3+ capturas seguidas el
 * costo acumulado de re-render puede empezar a quedar atrás del reloj fijo,
 * y el sonido (que suena al toque, sin esperar nada) se adelanta cada vez
 * más al destello real en pantalla. Anclar cada paso al pintado real evita
 * que ese desfase se acumule sin importar cuántas fichas coma la jugada.
 */
function nextPaint(): Promise<void> {
  return new Promise((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
  });
}

function moveRevealDelay(capturesCount: number): number {
  if (capturesCount <= 0) return BASE_MOVE_DELAY_MS;
  return BASE_MOVE_DELAY_MS + CAPTURE_STEP_DELAY_MS;
}

/** Duración total que tomará `playMoveReveal` para esta jugada. */
function moveRevealDuration(move: Move, preThinkMs = 0): number {
  const base =
    move.captures.length > 1
      ? move.captures.length * CAPTURE_MARK_MS + TRAIL_SETTLE_MS
      : moveRevealDelay(move.captures.length);
  return base + preThinkMs;
}

interface RevealSetters {
  /** Casillas del camino completo (origen + cada aterrizaje). */
  setTrail: (p: Position[]) => void;
  /** Casillas de las fichas comidas — cada una dispara su destello en Board.tsx. */
  setCaptureFlashes: (p: Position[]) => void;
  /** Posición actual de la ficha atacante mientras dura el multi-salto. */
  setTravelingPiece: (
    p: { square: Square; row: number; col: number } | null,
  ) => void;
}

/**
 * Revela la jugada. Si es un multi-salto (2+ capturas), la ficha atacante se
 * dibuja como overlay flotante (`travelingPiece`) que se DESLIZA de casilla
 * en casilla — no se queda quieta hasta el final — y el sonido de cada
 * mordida suena justo cuando ese deslizamiento termina (la ficha ya aterrizó
 * de verdad), no antes. Para una jugada simple (0 o 1 captura) solo espera
 * el delay base y reproduce el sonido correspondiente.
 */
async function playMoveReveal(
  move: Move,
  pieceSymbol: Square,
  { setTrail, setCaptureFlashes, setTravelingPiece }: RevealSetters,
  opts: { playEndSound?: boolean; preThinkMs?: number } = {},
): Promise<void> {
  const playEndSound = opts.playEndSound ?? true;

  if (opts.preThinkMs) await sleep(opts.preThinkMs);

  if (move.captures.length <= 1) {
    await sleep(moveRevealDelay(move.captures.length));
    if (playEndSound) {
      if (move.captures.length > 0) playCaptureSound();
      else playMoveSound();
    }
    return;
  }

  const path = movePath(move); // [from, aterrizaje1, ..., to]
  const trail: Position[] = [path[0]!];
  const flashes: Position[] = [];
  setTrail([...trail]);
  setTravelingPiece({ square: pieceSymbol, row: path[0]!.row, col: path[0]!.col });
  await nextPaint();

  for (let i = 0; i < move.captures.length; i++) {
    // 1) La ficha atacante se desliza hasta el próximo aterrizaje...
    const landing = path[i + 1]!;
    setTravelingPiece({ square: pieceSymbol, row: landing.row, col: landing.col });
    await sleep(HOP_MS);

    // 2) ...y justo cuando aterriza (no antes) come: destello + sonido.
    flashes.push(move.captures[i]!);
    setCaptureFlashes([...flashes]);
    trail.push(landing);
    setTrail([...trail]);
    playCaptureSound();
    await sleep(BITE_GAP_MS);
  }

  await sleep(TRAIL_SETTLE_MS);
  // OJO: trail/captureFlashes/travelingPiece NO se limpian acá a propósito.
  // Si los limpiáramos antes de que el caller aplique el snapshot final, la
  // ficha atacante desaparecería (overlay ya no está, pieza real todavía no
  // existe en `board`) hasta que el snapshot llegue — un parpadeo feo. Cada
  // caller limpia con finishCaptureReveal() DESPUÉS de aplicar su snapshot.
}

/** Limpia el estado visual de un multi-salto ya terminado — debe llamarse
 * DESPUÉS de aplicar el snapshot final (ver el comentario al final de
 * playMoveReveal). Marca brevemente `justLandedSquare` para que la ficha
 * "real" que aparece ahí no repita el pop-in que el overlay ya mostró. */
function finishCaptureReveal(
  move: Move,
  { setTrail, setCaptureFlashes, setTravelingPiece }: RevealSetters,
  setJustLandedSquare: (p: Position | null) => void,
): void {
  if (move.captures.length > 1) {
    setJustLandedSquare({ row: move.to.row, col: move.to.col });
    setTimeout(() => setJustLandedSquare(null), 500);
  }
  setTrail([]);
  setCaptureFlashes([]);
  setTravelingPiece(null);
}

function GameInner() {
  const { gameId } = useParams({ from: "/game/$gameId" });
  const auth = useAuth();
  const navigate = useNavigate();
  const tokenGetter = () => auth.getToken({ template: env.clerkJwtTemplate });

  const [snapshot, setSnapshot] = useState<GameSnapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [awaitingAi, setAwaitingAi] = useState(false);
  const [wsStatus, setWsStatus] = useState<"connecting" | "open" | "closed">(
    "connecting",
  );
  /** Si entramos por primera vez en moveCount=0, ejecutamos la animación de reparto una sola vez. */
  const [dealing, setDealing] = useState(false);
  /** Evita que triggerAiTurn se llame dos veces por el mismo turno (WS + REST aplican el mismo snapshot). */
  const aiTurnPendingRef = useRef(false);
  /** Controla cuándo mostrar el modal de fin de partida (separado de finished para dar tiempo al sonido). */
  const [showGameOver, setShowGameOver] = useState(false);
  /** True mientras hay una revelación de jugada de la IA en curso (sonido + snapshot pendientes). */
  const pendingAiSoundRef = useRef(false);
  /** Delay real usado para el movimiento de IA pendiente (varía según capturas); lo reutiliza game_over. */
  const pendingAiDelayRef = useRef(BASE_MOVE_DELAY_MS);
  /** moveCount (ply) de la última jugada de la IA ya reclamada para sonido/reveal.
   * Hay TRES vías que pueden enterarse de la misma jugada de la IA (el push
   * de WS, la respuesta REST de /move dentro de handleMove, y el efecto que
   * llama a /ai-turn) — usar el ply como llave, en vez de un simple booleano
   * "pendiente", garantiza que una jugada puntual sólo se anuncie una vez sin
   * importar cuál de las tres vías llegue primero ni el orden/timing entre
   * ellas. */
  const claimedAiMoveCountRef = useRef<number | null>(null);
  function claimAiMove(moveCount: number): boolean {
    if (claimedAiMoveCountRef.current === moveCount) return false;
    claimedAiMoveCountRef.current = moveCount;
    return true;
  }
  /** Rastro de casillas recorridas y destellos de captura de un multi-salto recién jugado. */
  const [trail, setTrail] = useState<Position[]>([]);
  const [captureFlashes, setCaptureFlashes] = useState<Position[]>([]);
  /** Ficha atacante deslizándose durante un multi-salto en curso (null si no hay uno). */
  const [travelingPiece, setTravelingPiece] = useState<
    { square: Square; row: number; col: number } | null
  >(null);
  /** Casilla donde acaba de "aterrizar" una ficha que venía de un multi-salto — ver finishCaptureReveal. */
  const [justLandedSquare, setJustLandedSquare] = useState<Position | null>(null);
  const revealSetters = { setTrail, setCaptureFlashes, setTravelingPiece };
  /** Espejo de `snapshot` leíble de forma síncrona en el handler de WS, para
   * no tener que meter efectos secundarios (sonido, playMoveReveal) dentro
   * de un updater funcional de setState — React StrictMode invoca esos
   * updaters dos veces en dev para detectar impurezas, lo que duplicaba el
   * sonido de la jugada de la IA. */
  const snapshotRef = useRef<GameSnapshot | null>(null);
  useEffect(() => {
    snapshotRef.current = snapshot;
  }, [snapshot]);

  // Leer premium desde el perfil del backend (no de Clerk publicMetadata,
  // que no se actualiza automáticamente al comprar).
  const { data: profile } = useQuery({
    queryKey: ["me"],
    queryFn: () => api.getProfile(tokenGetter),
  });
  const premium = profile?.premiumActive ?? false;

  const skin = useMemo(() => {
    const s = getSkin(snapshot?.skinId ?? readSkinId());
    if (s.premium && !premium) return getSkin("classic");
    return s;
  }, [snapshot?.skinId, premium]);

  useEffect(() => {
    let cancelled = false;
    setError(null);
    setShowGameOver(false);
    api
      .getGame(gameId, tokenGetter)
      .then((snap) => {
        if (!cancelled) {
          setSnapshot(snap);
          if (snap.status !== "active") setShowGameOver(true);
          // Si la partida está recién creada (sin movimientos), animamos reparto.
          if (snap.moveCount === 0 && snap.status === "active") {
            setDealing(true);
            // Duración total aproximada: piezas × 60ms + margen.
            const pieces = countDealable(snap);
            setTimeout(() => setDealing(false), pieces * 60 + 400);
          }
        }
      })
      .catch((err: Error) => {
        if (!cancelled) setError(err.message);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gameId]);

  useEffect(() => {
    let handle: { close: () => void } | null = null;
    let cancelled = false;

    tokenGetter().then((token) => {
      if (cancelled || !token) return;
      handle = openGameSocket({
        gameId,
        token,
        onStatus: setWsStatus,
        onEvent: (raw) => {
          const e = raw as WsServerEvent;
          switch (e.type) {
            case "ai_thinking":
              setAwaitingAi(true);
              break;
            case "move_applied": {
              if (e.by === "red" || e.by === "black") {
                const prev = snapshotRef.current;
                const isAiMove = prev !== null && e.by === prev.aiColor;
                if (isAiMove) {
                  if (!claimAiMove(e.snapshot.moveCount)) {
                    // Ya la reclamó el POST del jugador (handleMove) o el
                    // efecto de /ai-turn — no duplicar sonido ni pausa.
                    break;
                  }
                  pendingAiSoundRef.current = true;
                  const preThinkMs =
                    AI_THINK_MS + (e.move.captures.length > 0 ? AI_CAPTURE_THINK_MS : 0);
                  pendingAiDelayRef.current = moveRevealDuration(e.move, preThinkMs);
                  const aiPieceSymbol = getPiece(prev.board, e.move.from.row, e.move.from.col);
                  playMoveReveal(e.move, aiPieceSymbol, revealSetters, { preThinkMs }).then(() => {
                    setSnapshot(e.snapshot);
                    finishCaptureReveal(e.move, revealSetters, setJustLandedSquare);
                    setAwaitingAi(false);
                    pendingAiSoundRef.current = false;
                  });
                } else {
                  // Player's own move: apply immediately (sound already played)
                  setSnapshot(e.snapshot);
                }
              } else {
                setSnapshot(e.snapshot);
                setAwaitingAi(false);
              }
              break;
            }
            case "game_over": {
              // Esperar a que el sonido del último movimiento termine antes de mostrar el modal.
              // Si hay un movimiento de la IA pendiente: su delay real (sonido aún no suena) + margen.
              // Si el último movimiento fue del jugador: solo un margen para que el sonido corto acabe.
              const SOUND_TAIL_MS = 250;
              const gameOverDelay = pendingAiSoundRef.current
                ? pendingAiDelayRef.current + SOUND_TAIL_MS
                : SOUND_TAIL_MS;
              setTimeout(() => {
                setSnapshot(e.snapshot);
                setAwaitingAi(false);
                setShowGameOver(true);
              }, gameOverDelay);
              break;
            }
            case "error":
              setError(e.message);
              setAwaitingAi(false);
              break;
            case "state":
              setSnapshot(e.snapshot);
              break;
          }
        },
      });
    });

    return () => {
      cancelled = true;
      handle?.close();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gameId]);

  useEffect(() => {
    if (!dealing && snapshot && snapshot.currentTurn === snapshot.aiColor && snapshot.status === "active") {
      // Si awaitingAi ya está activo, api.playMove está procesando el turno de la IA internamente: no llamar triggerAiTurn.
      if (awaitingAi || aiTurnPendingRef.current) return;
      aiTurnPendingRef.current = true;
      setAwaitingAi(true);
      api.triggerAiTurn(gameId, tokenGetter).then((res) => {
        if (!res.move) {
          // No había jugada de IA que animar (no era su turno realmente).
          setSnapshot(res.snapshot);
          setAwaitingAi(false);
          aiTurnPendingRef.current = false;
          return;
        }
        const aiMove = res.move;
        if (!claimAiMove(res.snapshot.moveCount)) {
          // El push de WS para esta misma jugada ya la está revelando; esa
          // vía es la que apaga awaitingAi cuando termine.
          aiTurnPendingRef.current = false;
          return;
        }
        pendingAiSoundRef.current = true;
        const preThinkMs = AI_THINK_MS + (aiMove.captures.length > 0 ? AI_CAPTURE_THINK_MS : 0);
        pendingAiDelayRef.current = moveRevealDuration(aiMove, preThinkMs);
        const aiPieceSymbol = getPiece(snapshot.board, aiMove.from.row, aiMove.from.col);
        playMoveReveal(aiMove, aiPieceSymbol, revealSetters, { preThinkMs }).then(() => {
          setSnapshot(res.snapshot);
          finishCaptureReveal(aiMove, revealSetters, setJustLandedSquare);
          setAwaitingAi(false);
          aiTurnPendingRef.current = false;
          pendingAiSoundRef.current = false;
        });
      }).catch((err: Error) => {
        setError(err.message);
        setAwaitingAi(false);
        aiTurnPendingRef.current = false;
      });
    } else {
      aiTurnPendingRef.current = false;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dealing, snapshot]);

  // Fallback: si el WS no envía game_over (reconexión, WS desconectado),
  // mostrar el modal cuando el snapshot ya refleje partida terminada.
  useEffect(() => {
    if (snapshot && snapshot.status !== "active" && !showGameOver) {
      const timer = setTimeout(() => setShowGameOver(true), 400);
      return () => clearTimeout(timer);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [snapshot?.status]);

  async function handleMove(move: Move) {
    if (!snapshot) return;

    // Feedback inmediato al hacer clic — pero solo para 0/1 captura. Para un
    // multi-salto (2+), el sonido de cada mordida lo dispara el loop de
    // playMoveReveal más abajo, en sincronía con su propio destello; sonar
    // acá también adelantaría un "crack" suelto antes de que el reveal ni
    // siquiera arranque (recién arranca después del round-trip al backend).
    if (move.captures.length === 1) playCaptureSound();
    else if (move.captures.length === 0) playMoveSound();

    setAwaitingAi(true);
    const boardBeforePlayerMove = snapshot.board;
    try {
      // El backend ya calcula y aplica la respuesta de la IA en esta misma
      // petición (res.aiMove), así que res.snapshot llega con AMBAS jugadas
      // hechas. Si la mostráramos de una, la IA "movería al toque" sin dar
      // tiempo a reaccionar. Por eso se revela en dos pasos separados.
      const res = await api.playMove(gameId, move, tokenGetter);

      // 1) Solo mi jugada: marca el camino si fue multi-salto (el sonido ya
      //    sonó al hacer clic, no se repite al final).
      const myPieceSymbol = getPiece(boardBeforePlayerMove, move.from.row, move.from.col);
      await playMoveReveal(move, myPieceSymbol, revealSetters, { playEndSound: false });

      if (!res.aiMove) {
        setSnapshot(res.snapshot);
        finishCaptureReveal(move, revealSetters, setJustLandedSquare);
        setAwaitingAi(false);
        return;
      }

      const boardAfterPlayerMove = applyMove(boardBeforePlayerMove, move);
      setSnapshot((cur) =>
        cur
          ? {
              ...cur,
              board: boardAfterPlayerMove,
              currentTurn: cur.aiColor,
              moveCount: cur.moveCount + 1,
            }
          : cur,
      );
      finishCaptureReveal(move, revealSetters, setJustLandedSquare);

      if (!claimAiMove(res.snapshot.moveCount)) {
        // El evento de WS (o el efecto de /ai-turn) ya está revelando esta
        // jugada de la IA con su propio tiempo de espera — no duplicar
        // sonido ni pausa acá; esa otra vía es la que apaga awaitingAi.
        return;
      }
      pendingAiSoundRef.current = true;
      const preThinkMs = AI_THINK_MS + (res.aiMove.captures.length > 0 ? AI_CAPTURE_THINK_MS : 0);
      pendingAiDelayRef.current = moveRevealDuration(res.aiMove, preThinkMs);
      const aiPieceSymbol = getPiece(boardAfterPlayerMove, res.aiMove.from.row, res.aiMove.from.col);
      // 2) Ahora sí, con su propia pausa de "pensando" (más larga si va a
      //    comer), se revela el movimiento de la computadora.
      await playMoveReveal(res.aiMove, aiPieceSymbol, revealSetters, { preThinkMs });
      setSnapshot(res.snapshot);
      finishCaptureReveal(res.aiMove, revealSetters, setJustLandedSquare);
      setAwaitingAi(false);
      pendingAiSoundRef.current = false;
    } catch (err) {
      setError((err as Error).message);
      setAwaitingAi(false);
    }
  }

  if (error && !snapshot) {
    return (
      <div className="card">
        <p style={{ color: "var(--danger)" }}>Error: {error}</p>
        <button className="btn" onClick={() => navigate({ to: "/play" })}>
          Volver al lobby
        </button>
      </div>
    );
  }

  if (!snapshot) return <p className="muted">Cargando partida…</p>;

  const isPlayerTurn =
    snapshot.status === "active" && snapshot.currentTurn === snapshot.playerColor;
  const finished = snapshot.status !== "active";

  let bannerIcon: ReactNode = null;
  let banner: string;
  let bannerClass = "muted";
  if (finished) {
    if (snapshot.status === `won_${snapshot.playerColor}`) {
      banner = "¡Ganaste!";
      bannerClass = "success";
      bannerIcon = <Trophy size={16} />;
    } else if (snapshot.status === `won_${snapshot.aiColor}`) {
      banner = "Ganó la computadora";
      bannerClass = "danger";
      bannerIcon = <Skull size={16} />;
    } else {
      banner = "Empate";
      bannerIcon = <Handshake size={16} />;
    }
  } else if (dealing) {
    banner = "Repartiendo fichas…";
    bannerIcon = <Dices size={16} />;
  } else if (awaitingAi) {
    banner = "La computadora está pensando…";
    bannerIcon = <Bot size={16} />;
  } else if (isPlayerTurn) {
    banner = "Tu turno";
    bannerClass = "turn-player";
  } else {
    banner = "Turno de la computadora";
    bannerClass = "turn-ai";
  }

  return (
    <div className="game-page">
      <div className="status-banner">
        <div className="status-left">
          <span className={`badge ${bannerClass}`}>
            {bannerIcon}
            <span className="badge-text">{banner}</span>
          </span>
          <div className="status-vs">
            <span className="vs-player">Tú</span>
            <span className="vs-label">vs</span>
            <span className="vs-ai">computadora</span>
          </div>
        </div>

        <div className="status-right">
          <div className="stat-chip" title="Movimientos realizados">
            <MoveIcon size={12} />
            <span>{snapshot.moveCount}</span>
          </div>
          {(() => {
            const pc = countPieces(snapshot.board);
            const playerTotal = snapshot.playerColor === "red"
              ? pc.redPawns + pc.redKings
              : pc.blackPawns + pc.blackKings;
            const aiTotal = snapshot.aiColor === "red"
              ? pc.redPawns + pc.redKings
              : pc.blackPawns + pc.blackKings;
            const playerColor = snapshot.playerColor === "red" ? skin.palette.red : skin.palette.black;
            const aiColor = snapshot.aiColor === "red" ? skin.palette.red : skin.palette.black;
            return (
              <>
                <div className="stat-chip" title="Tus fichas restantes">
                  <span style={{
                    width: 11,
                    height: 11,
                    borderRadius: "50%",
                    background: `radial-gradient(circle at 30% 30%, ${lighten(playerColor)} 0%, ${playerColor} 65%)`,
                    border: `2px solid ${snapshot.playerColor === "red" ? skin.palette.redStroke : skin.palette.blackStroke}`,
                    display: "inline-block",
                    boxShadow: "inset 0 -1.5px 0 rgba(0,0,0,0.28), inset 0 1px 0 rgba(255,255,255,0.14), 0 1.5px 3.5px rgba(0,0,0,0.5)",
                  }} />
                  <span>{playerTotal}</span>
                </div>
                <div className="stat-chip" title="Fichas restantes de la computadora">
                  <span style={{
                    width: 11,
                    height: 11,
                    borderRadius: "50%",
                    background: `radial-gradient(circle at 30% 30%, ${lighten(aiColor)} 0%, ${aiColor} 65%)`,
                    border: `2px solid ${snapshot.aiColor === "red" ? skin.palette.redStroke : skin.palette.blackStroke}`,
                    display: "inline-block",
                    boxShadow: "inset 0 -1.5px 0 rgba(0,0,0,0.28), inset 0 1px 0 rgba(255,255,255,0.14), 0 1.5px 3.5px rgba(0,0,0,0.5)",
                  }} />
                  <span>{aiTotal}</span>
                </div>
              </>
            );
          })()}
          <div className="stat-chip" title="Dificultad">
            <Bot size={12} />
            <span className="stat-capitalize">{{ easy: "Fácil", medium: "Medio", hard: "Difícil" }[snapshot.difficulty]}</span>
          </div>
          <div className="stat-chip" title="Tamaño del tablero">
            <Shuffle size={12} />
            <span>{snapshot.boardSize}×{snapshot.boardSize}</span>
          </div>
        </div>
      </div>

      <Board
        board={snapshot.board}
        turn={snapshot.currentTurn}
        playerColor={snapshot.playerColor}
        interactive={!finished && !dealing}
        skin={skin}
        awaitingAi={awaitingAi || dealing}
        onMove={handleMove}
        options={snapshot.options}
        dealing={dealing}
        trail={trail}
        captureFlashes={captureFlashes}
        travelingPiece={travelingPiece}
        justLandedSquare={justLandedSquare}
      />

      <AnimatePresence>
        {showGameOver && (
          <motion.div
            className="game-over-backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.25 }}
          >
            <motion.div
              className="game-over-modal"
              initial={{ scale: 0.85, opacity: 0, y: 20 }}
              animate={{ scale: 1, opacity: 1, y: 0 }}
              exit={{ scale: 0.85, opacity: 0, y: 20 }}
              transition={{ type: "spring", stiffness: 340, damping: 26, delay: 0.05 }}
            >
              <div className={`game-over-icon ${bannerClass}`}>{bannerIcon}</div>
              <h2 className="game-over-title">{banner}</h2>
              <div className="game-over-actions">
                <button className="btn" onClick={() => navigate({ to: "/play" })}>
                  Nueva partida
                </button>
                <button
                  className="btn ghost"
                  onClick={() => navigate({ to: "/ranking" })}
                >
                  Ver ranking
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {error && (
        <p style={{ color: "var(--danger)", marginTop: 12 }}>{error}</p>
      )}
    </div>
  );
}

function countDealable(snap: GameSnapshot): number {
  let n = 0;
  for (const row of snap.board) {
    for (const sq of row) if (sq !== ".") n++;
  }
  return n;
}
