// =========================================================================
// Búsqueda Minimax con poda alfa-beta para juegos de adversarios (Damas).
//
// Damas es un juego de suma cero con información perfecta: en cada turno
// un jugador (MAX, la IA) intenta maximizar la evaluación del tablero y el
// otro (MIN, el rival) intenta minimizarla. Minimax es el algoritmo
// estándar para este tipo de juegos porque, a diferencia de A* (pensado
// para encontrar el camino más corto/barato en un grafo con UN solo
// agente), retropropaga el peor caso desde las hojas hasta la raíz: la IA
// solo confía en una jugada si sigue siendo buena incluso asumiendo que el
// rival responde óptimamente. La poda alfa-beta descarta ramas que no
// pueden cambiar la decisión final, sin alterar el resultado.
// =========================================================================

import {
  type Board,
  type GameOptions,
  type Move,
  type PieceColor,
  applyMove,
  getLegalMoves,
  opponent,
} from "@checkers/shared";
import { evaluate, type HeuristicProfile } from "./heuristic.js";

export interface SearchResult {
  move: Move;
  score: number;
  nodes: number;
}

interface SearchParams {
  board: Board;
  turn: PieceColor;
  depth: number;
  profile: HeuristicProfile;
  options?: GameOptions;
}

// Puntuación de victoria/derrota, ajustada por profundidad para preferir
// el mate más rápido (o retrasar la derrota lo más posible).
const WIN_SCORE = 100_000;

// Límite de nodos explorados: si una rama profunda se dispara (tableros
// grandes, muchas capturas encadenadas), cortamos y evaluamos como si
// fuera el horizonte, en vez de colgar el cómputo.
const MAX_NODES = 200_000;

export function minimaxSearch({
  board,
  turn,
  depth,
  profile,
  options,
}: SearchParams): SearchResult {
  const rootMoves = getLegalMoves(board, turn, options);
  if (rootMoves.length === 0) throw new Error("no_legal_moves");

  // Ordenar capturas primero mejora mucho la poda alfa-beta.
  rootMoves.sort((a, b) => b.captures.length - a.captures.length);

  const perspective = turn; // color de la IA: MAX
  let nodes = 0;

  function search(
    b: Board,
    t: PieceColor,
    d: number,
    alpha: number,
    beta: number,
  ): number {
    nodes++;

    const legal = getLegalMoves(b, t, options);

    // Sin movimientos → quien mueve pierde. Restar/sumar `d` favorece
    // ganar rápido y perder tarde.
    if (legal.length === 0) {
      return t === perspective ? -WIN_SCORE - d : WIN_SCORE + d;
    }

    if (d <= 0 || nodes >= MAX_NODES) {
      return evaluate(b, perspective, profile, options);
    }

    legal.sort((a, c) => c.captures.length - a.captures.length);

    if (t === perspective) {
      // Nodo MAX.
      let best = -Infinity;
      for (const m of legal) {
        const nb = applyMove(b, m);
        const val = search(nb, opponent(t), d - 1, alpha, beta);
        if (val > best) best = val;
        if (val > alpha) alpha = val;
        if (alpha >= beta) break; // poda beta
      }
      return best;
    }

    // Nodo MIN.
    let best = Infinity;
    for (const m of legal) {
      const nb = applyMove(b, m);
      const val = search(nb, opponent(t), d - 1, alpha, beta);
      if (val < best) best = val;
      if (val < beta) beta = val;
      if (alpha >= beta) break; // poda alfa
    }
    return best;
  }

  let bestMove: Move = rootMoves[0]!;
  let bestScore = -Infinity;
  let alpha = -Infinity;
  const beta = Infinity;

  for (const m of rootMoves) {
    const nb = applyMove(board, m);
    const score = search(nb, opponent(turn), depth - 1, alpha, beta);
    if (score > bestScore) {
      bestScore = score;
      bestMove = m;
    }
    if (score > alpha) alpha = score;
  }

  return { move: bestMove, score: bestScore, nodes };
}
