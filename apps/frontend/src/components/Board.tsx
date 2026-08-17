// =========================================================================
// Tablero interactivo de damas, estilo "mesa de billar":
//   - Marco de madera con coordenadas A-... arriba/abajo y 1-... a los lados
//   - Tamaño dinámico (8 / 10 / 12)
//   - Animación de "reparto" de fichas al iniciar la partida (stagger)
//   - Toggle showMoves para resaltar destinos
//
// Recibe un snapshot externo y emite onMove(move). No conoce reglas: sólo
// dibuja y resalta jugadas legales devueltas por el shared engine.
// =========================================================================

import { Crown } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  type Board as BoardT,
  type GameOptions,
  type Move,
  type PieceColor,
  type Position,
  type Square,
  boardSize,
  getColor,
  getLegalMoves,
  isDarkSquare,
  isKing,
  positionsEqual,
} from "@checkers/shared";
import type { SkinDef } from "../lib/skins.js";
import { playDealSound } from "../lib/sounds.js";

interface Props {
  board: BoardT;
  turn: PieceColor;
  playerColor: PieceColor;
  interactive: boolean;
  skin: SkinDef;
  onMove: (move: Move) => void;
  /** Si está esperando a la computadora (deshabilita interacciones). */
  awaitingAi?: boolean;
  /** Reglas: forceJumps y showMoves. */
  options?: GameOptions;
  /** Si es true, las fichas aparecen con stagger (animación de reparto). */
  dealing?: boolean;
  /** Casillas del camino recorrido en la jugada que se está animando (origen
   * + cada aterrizaje), para dejar un rastro visible mientras dura un
   * multi-salto — así el camino queda marcado aunque el salto sea rápido. */
  trail?: Position[];
  /** Casillas de fichas recién comidas durante la animación en curso; cada
   * una muestra un destello que se apaga solo. */
  captureFlashes?: Position[];
  /** Ficha atacante en pleno multi-salto: se dibuja como overlay flotante
   * que se desliza de casilla en casilla (en vez de teletransportarse recién
   * al final), mientras la pieza real de `board` en su casilla de origen se
   * oculta para no duplicarla. */
  travelingPiece?: { square: Square; row: number; col: number } | null;
  /** Casilla donde el overlay `travelingPiece` recién terminó de aterrizar:
   * la ficha "real" de esa casilla (ya presente en `board`) se dibuja sin su
   * animación de entrada (pop-in), porque el overlay que se está desvaneciendo
   * ahí mismo ya venía mostrando la ficha — sin esto, se ve como que la ficha
   * desaparece y vuelve a aparecer de la nada en el mismo lugar. */
  justLandedSquare?: Position | null;
}

const LETTERS = "ABCDEFGHIJKL";

export function Board({
  board,
  turn,
  playerColor,
  interactive,
  skin,
  onMove,
  awaitingAi,
  options,
  dealing,
  trail,
  captureFlashes,
  travelingPiece,
  justLandedSquare,
}: Props) {
  const size = boardSize(board);
  // Cuando el jugador es "black" se voltea el tablero para que sus fichas
  // estén siempre en la parte de abajo, como es convención en damas.
  const flipped = playerColor === "black";
  const [selected, setSelected] = useState<Position | null>(null);
  const [dealtCount, setDealtCount] = useState(0);

  const trailSet = useMemo(
    () => new Set((trail ?? []).map((p) => `${p.row}:${p.col}`)),
    [trail],
  );
  const captureFlashSet = useMemo(
    () => new Set((captureFlashes ?? []).map((p) => `${p.row}:${p.col}`)),
    [captureFlashes],
  );

  // Lista ordenada de las celdas oscuras que tendrán pieza al iniciar.
  const dealOrder = useMemo(() => {
    const order: Position[] = [];
    // Alternamos rojas (abajo) y negras (arriba) para que se reparta uno a uno
    // a cada bando, como en la animación de gametable.org.
    const reds: Position[] = [];
    const blacks: Position[] = [];
    for (let row = 0; row < size; row++) {
      for (let col = 0; col < size; col++) {
        const s = board[row]?.[col];
        if (!s || s === ".") continue;
        if (s === "r" || s === "R") reds.push({ row, col });
        else blacks.push({ row, col });
      }
    }
    // Recorremos rojas en orden inverso (filas más cercanas al jugador primero).
    reds.sort((a, b) => b.row - a.row || a.col - b.col);
    blacks.sort((a, b) => a.row - b.row || a.col - b.col);
    const n = Math.max(reds.length, blacks.length);
    for (let i = 0; i < n; i++) {
      if (i < reds.length) order.push(reds[i]!);
      if (i < blacks.length) order.push(blacks[i]!);
    }
    return order;
  }, [board, size]);

  const dealtSet = useMemo(() => {
    if (!dealing) return null;
    const s = new Set<string>();
    for (let i = 0; i < dealtCount; i++) {
      const p = dealOrder[i];
      if (p) s.add(`${p.row}:${p.col}`);
    }
    return s;
  }, [dealing, dealtCount, dealOrder]);

  // Avanza el reparto pieza a pieza.
  useEffect(() => {
    if (!dealing) return;
    if (dealtCount >= dealOrder.length) return;
    const t = setTimeout(() => {
      playDealSound();
      setDealtCount((c) => c + 1);
    }, 60);
    return () => clearTimeout(t);
  }, [dealing, dealtCount, dealOrder.length]);

  // Si dealing pasa de true a false, asumimos que se reparte instantáneo.
  useEffect(() => {
    if (!dealing) setDealtCount(dealOrder.length);
    else setDealtCount(0);
  }, [dealing, dealOrder.length]);

  const showMoves = options?.showMoves ?? true;

  const legal = useMemo(
    () => getLegalMoves(board, playerColor, options),
    [board, playerColor, options],
  );

  const myTurn = turn === playerColor && interactive && !awaitingAi;

  const movesFromSelected = useMemo<Move[]>(
    () => (selected ? legal.filter((m) => positionsEqual(m.from, selected)) : []),
    [legal, selected],
  );

  const movableOrigins = useMemo(() => {
    const set = new Set<string>();
    for (const m of legal) set.add(key(m.from));
    return set;
  }, [legal]);

  function key(p: Position) {
    return `${p.row}:${p.col}`;
  }

  function clickSquare(row: number, col: number) {
    if (!myTurn) return;
    const piece = board[row]?.[col] ?? ".";

    if (getColor(piece as Square) === playerColor) {
      if (movableOrigins.has(key({ row, col }))) {
        setSelected({ row, col });
      }
      return;
    }

    if (selected) {
      const move = movesFromSelected.find(
        (m) => m.to.row === row && m.to.col === col,
      );
      if (move) {
        onMove(move);
        setSelected(null);
      }
    }
  }

  const destinations = new Map<string, Move>();
  for (const m of movesFromSelected) destinations.set(key(m.to), m);

  // Letras y números de coordenadas, invertidos si el tablero está volteado.
  const letters = flipped
    ? LETTERS.slice(0, size).split("").reverse()
    : LETTERS.slice(0, size).split("");
  const nums = flipped
    ? Array.from({ length: size }, (_, i) => i + 1)
    : Array.from({ length: size }, (_, i) => size - i);

  return (
    <div className="table-wrap">
      <div className="board-frame" style={{ "--n": size } as React.CSSProperties}>
          {/* Letras arriba (invertidas para efecto 3D) */}
          <div className="coord-row coord-row-top">
            <span className="coord-corner" />
            {letters.map((l) => (
              <span key={`tl-${l}`} className="coord coord-flip">
                {l}
              </span>
            ))}
            <span className="coord-corner" />
          </div>

          <div className="board-mid">
            {/* Números izquierda */}
            <div className="coord-col">
              {nums.map((n) => (
                <span key={`ln-${n}`} className="coord">
                  {n}
                </span>
              ))}
            </div>

            {/* El tablero */}
            <div
              className="board"
              style={
                {
                  gridTemplateColumns: `repeat(${size}, 1fr)`,
                  gridTemplateRows: `repeat(${size}, 1fr)`,
                } as React.CSSProperties
              }
            >
              {Array.from({ length: size }).map((_, rowIdx) =>
                Array.from({ length: size }).map((__, colIdx) => {
                  // Si el tablero está volteado, invertimos filas y columnas.
                  const row = flipped ? size - 1 - rowIdx : rowIdx;
                  const col = flipped ? size - 1 - colIdx : colIdx;
                  const dark = isDarkSquare(row, col);
                  const piece = (board[row]?.[col] ?? ".") as Square;
                  const isSelected =
                    selected !== null && positionsEqual(selected, { row, col });
                  const dest = destinations.get(key({ row, col }));
                  const isCap = !!dest && dest.captures.length > 0;
                  const isDest = !!dest && !isCap;
                  const posKey = `${row}:${col}`;
                  const isTrail = trailSet.has(posKey);
                  const isCaptureFlash = captureFlashSet.has(posKey);

                  const classNames = ["square"];
                  classNames.push(dark ? "dark" : "light");
                  if (isSelected) classNames.push("selected");
                  if (showMoves && isDest) classNames.push("dest");
                  if (showMoves && isCap) classNames.push("cap");
                  if (isTrail) classNames.push("trail");

                  const showPiece =
                    piece !== "." &&
                    (!dealing || dealtSet?.has(`${row}:${col}`)) &&
                    // La ficha recién comida desaparece en el mismo instante
                    // que suena la mordida, en vez de quedarse dibujada
                    // hasta que se aplica el snapshot final del salto.
                    !isCaptureFlash &&
                    // La casilla de origen del multi-salto se oculta mientras
                    // dura: la ficha real ahí se reemplaza por el overlay
                    // `travelingPiece`, que sí se desliza casilla a casilla.
                    !(trail && trail.length > 0 && trail[0]!.row === row && trail[0]!.col === col);

                  return (
                    <div
                      key={`${rowIdx}-${colIdx}`}
                      className={classNames.join(" ")}
                      onClick={() => clickSquare(row, col)}
                    >
                      <AnimatePresence>
                        {showPiece && (
                          <PieceDot
                            key={`p-${rowIdx}-${colIdx}-${piece}`}
                            square={piece}
                            skin={skin}
                            skipEnter={
                              !!justLandedSquare &&
                              justLandedSquare.row === row &&
                              justLandedSquare.col === col
                            }
                          />
                        )}
                      </AnimatePresence>
                      {showMoves && isDest && <span className="dest-dot" />}
                      {showMoves && isCap && <span className="cap-dot" />}
                      {isCaptureFlash && (
                        <motion.span
                          key={`flash-${rowIdx}-${colIdx}`}
                          className="capture-flash"
                          initial={{ opacity: 1, scale: 0.5 }}
                          animate={{ opacity: 0, scale: 1.7 }}
                          transition={{ duration: 0.3, ease: "easeOut" }}
                        />
                      )}
                    </div>
                  );
                }),
              )}
              <AnimatePresence>
                {travelingPiece && (
                  <TravelingPieceOverlay
                    key="traveling-piece"
                    square={travelingPiece.square}
                    row={travelingPiece.row}
                    col={travelingPiece.col}
                    size={size}
                    flipped={flipped}
                    skin={skin}
                  />
                )}
              </AnimatePresence>
            </div>

            {/* Números derecha (invertidos para efecto 3D) */}
            <div className="coord-col coord-col-right">
              {nums.map((n) => (
                <span key={`rn-${n}`} className="coord coord-flip">
                  {n}
                </span>
              ))}
            </div>
          </div>

          {/* Letras abajo */}
          <div className="coord-row coord-row-bottom">
            <span className="coord-corner" />
            {letters.map((l) => (
              <span key={`bl-${l}`} className="coord">
                {l}
              </span>
            ))}
            <span className="coord-corner" />
          </div>
        </div>
      </div>
    );
  }

function PieceDot({
  square,
  skin,
  skipEnter,
}: {
  square: Square;
  skin: SkinDef;
  /** No animar el pop-in: la ficha ya estaba visible ahí mismo un instante
   * antes, vía el overlay `travelingPiece` que se está desvaneciendo. */
  skipEnter?: boolean;
}) {
  const color = getColor(square);
  if (!color) return null;
  const king = isKing(square);
  const fill =
    color === "red"
      ? king
        ? skin.palette.redKing
        : skin.palette.red
      : king
        ? skin.palette.blackKing
        : skin.palette.black;
  const stroke =
    color === "red" ? skin.palette.redStroke : skin.palette.blackStroke;

  return (
    <motion.div
      layout
      initial={skipEnter ? false : { scale: 0, opacity: 0, y: -40 }}
      animate={{ scale: 1, opacity: 1, y: 0 }}
      exit={{
        scale: 0,
        opacity: 0,
        // Salida rápida y lineal en vez del spring compartido: una ficha
        // recién comida tiene que desaparecer casi al toque del sonido de
        // la mordida, no con el settle lento (~350-450ms) de un spring.
        transition: { duration: 0.12, ease: "easeIn" },
      }}
      transition={{ type: "spring", stiffness: 360, damping: 22 }}
      className={`piece ${king ? "king" : ""}`}
      style={
        {
          background: `radial-gradient(circle at 30% 30%, ${lighten(fill)} 0%, ${fill} 65%)`,
          border: `3px solid ${stroke}`,
        } as React.CSSProperties
      }
    >
      {king && <Crown size="40%" color={skin.palette.kingMark} style={{ position: "absolute", top: "50%", left: "50%", transform: "translate(-50%, -50%)" }} />}
    </motion.div>
  );
}

/** Ficha atacante durante un multi-salto: un overlay absoluto que se desliza
 * de casilla en casilla (en vez de estar quieta hasta que se aplica el
 * snapshot final), así el sonido de cada mordida coincide con el momento en
 * que la ficha realmente aterriza en pantalla. La duración del deslizamiento
 * (0.2s) tiene que calzar con HOP_MS en game.tsx. */
function TravelingPieceOverlay({
  square,
  row,
  col,
  size,
  flipped,
  skin,
}: {
  square: Square;
  row: number;
  col: number;
  size: number;
  flipped: boolean;
  skin: SkinDef;
}) {
  const color = getColor(square);
  if (!color) return null;
  const king = isKing(square);
  const fill =
    color === "red"
      ? king
        ? skin.palette.redKing
        : skin.palette.red
      : king
        ? skin.palette.blackKing
        : skin.palette.black;
  const stroke =
    color === "red" ? skin.palette.redStroke : skin.palette.blackStroke;
  const visRow = flipped ? size - 1 - row : row;
  const visCol = flipped ? size - 1 - col : col;
  const pct = 100 / size;

  return (
    <motion.div
      style={{
        position: "absolute",
        width: `${pct}%`,
        height: `${pct}%`,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        pointerEvents: "none",
        zIndex: 5,
      }}
      initial={false}
      animate={{ top: `${visRow * pct}%`, left: `${visCol * pct}%`, opacity: 1 }}
      exit={{
        // Se desvanece en vez de desaparecer de golpe, para que el hand-off
        // con la ficha "real" que aparece debajo (ver justLandedSquare) no
        // se note como un parpadeo.
        opacity: 0,
        transition: { duration: 0.15, ease: "easeOut" },
      }}
      transition={{ duration: 0.2, ease: "easeInOut" }}
    >
      <div
        className={`piece ${king ? "king" : ""}`}
        style={
          {
            background: `radial-gradient(circle at 30% 30%, ${lighten(fill)} 0%, ${fill} 65%)`,
            border: `3px solid ${stroke}`,
          } as React.CSSProperties
        }
      >
        {king && <Crown size="40%" color={skin.palette.kingMark} style={{ position: "absolute", top: "50%", left: "50%", transform: "translate(-50%, -50%)" }} />}
      </div>
    </motion.div>
  );
}

function lighten(hex: string): string {
  const m = hex.replace("#", "");
  if (m.length !== 6) return hex;
  const r = parseInt(m.slice(0, 2), 16);
  const g = parseInt(m.slice(2, 4), 16);
  const b = parseInt(m.slice(4, 6), 16);
  const mix = (c: number) => Math.min(255, Math.round(c + (255 - c) * 0.35));
  return `rgb(${mix(r)}, ${mix(g)}, ${mix(b)})`;
}
