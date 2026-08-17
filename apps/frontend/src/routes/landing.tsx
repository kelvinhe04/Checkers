import { ArrowRight, Cloud, Crosshair, Crown, Play, Repeat } from "lucide-react";
import { Link } from "@tanstack/react-router";
import { SignedIn, SignedOut, SignInButton } from "@clerk/clerk-react";
import { motion } from "framer-motion";
import { createInitialBoard } from "@checkers/shared";
import { Board } from "../components/Board.js";
import { getSkin } from "../lib/skins.js";

const CHIPS = [
  { icon: Crosshair, label: "Capturas obligatorias" },
  { icon: Repeat, label: "Multi-salto" },
  { icon: Crown, label: "Coronación" },
  { icon: Cloud, label: "Guardado en la nube" },
];

const HERO_BOARD = createInitialBoard(8);
const HERO_SKIN = getSkin("classic");

/**
 * Pantalla de entrada: solo el hero, a pantalla completa, sin nav ni nada
 * más. El resto de la app (nav, dashboard) vive detrás de las rutas /home,
 * /play, /ranking, etc.
 */
export function LandingPage() {
  return (
    <div className="landing-page">
      <div className="landing-hero-grid">
        <motion.div
          className="landing-hero-copy"
          initial={{ x: -16, opacity: 0 }}
          animate={{ x: 0, opacity: 1 }}
          transition={{ duration: 0.5 }}
        >
          <span className="landing-kicker">
            <Crown size={14} /> Damas online, gratis para empezar
          </span>

          <h1 className="landing-title">
            Domina el tablero contra la computadora
          </h1>
          <p className="landing-subtitle">
            Juega contra la IA con tres niveles de dificultad, compite en el
            ranking global y retoma tus partidas donde las dejaste, en
            cualquier dispositivo.
          </p>

          <div className="landing-cta-row">
            <SignedIn>
              <Link to="/home" className="btn btn-lg">
                Entrar <ArrowRight size={18} />
              </Link>
            </SignedIn>
            <SignedOut>
              <SignInButton mode="modal">
                <button className="btn btn-lg">
                  Jugar gratis <Play size={18} />
                </button>
              </SignInButton>
            </SignedOut>
            <Link to="/ranking" className="btn secondary btn-lg">
              Ver ranking
            </Link>
          </div>

          <div className="landing-chips">
            {CHIPS.map(({ icon: Icon, label }) => (
              <span key={label} className="landing-chip">
                <Icon size={14} /> {label}
              </span>
            ))}
          </div>
        </motion.div>

        <motion.div
          className="landing-hero-visual"
          initial={{ opacity: 0, scale: 0.92 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ duration: 0.6, delay: 0.1 }}
        >
          <div className="landing-hero-visual-glow" aria-hidden="true" />
          <motion.div
            className="landing-board-float"
            animate={{ y: [0, -14, 0] }}
            transition={{ duration: 5, repeat: Infinity, ease: "easeInOut" }}
          >
            <div className="landing-board-object">
              <Board
                board={HERO_BOARD}
                turn="red"
                playerColor="red"
                interactive={false}
                skin={HERO_SKIN}
                onMove={() => {}}
                options={{ forceJumps: true, showMoves: false }}
              />
            </div>
          </motion.div>
        </motion.div>
      </div>
    </div>
  );
}
