import { Crosshair, Sparkles, Trophy } from "lucide-react";
import { Link } from "@tanstack/react-router";
import { SignedIn, SignedOut, SignInButton } from "@clerk/clerk-react";
import { motion } from "framer-motion";

export function HomePage() {
  return (
    <div>
      <motion.div
        initial={{ y: -10, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        transition={{ duration: 0.4 }}
      >
        <h1 className="title">Elige qué hacer</h1>
        <p className="subtitle">
          Juega contra la computadora, revisa el ranking global o gestiona tu
          cuenta premium.
        </p>
      </motion.div>

      <div className="row">
        <motion.div
          className="card col"
          whileHover={{ y: -4 }}
          transition={{ duration: 0.2 }}
        >
          <span className="feature-icon accent">
            <Crosshair size={22} />
          </span>
          <h3 style={{ marginTop: 0 }}>Empieza a jugar</h3>
          <p className="muted">
            Elige dificultad y juega contra la computadora. Capturas obligatorias,
            coronación, y multi-saltos.
          </p>
          <SignedIn>
            <Link to="/play" className="btn">
              Nueva partida
            </Link>
          </SignedIn>
          <SignedOut>
            <SignInButton mode="modal">
              <button className="btn">Inicia sesión para jugar</button>
            </SignInButton>
          </SignedOut>
        </motion.div>

        <motion.div
          className="card col"
          whileHover={{ y: -4 }}
          transition={{ duration: 0.2 }}
        >
          <span className="feature-icon trophy">
            <Trophy size={22} />
          </span>
          <h3 style={{ marginTop: 0 }}>Ranking global</h3>
          <p className="muted">
            Compite por victorias y rapidez. El ranking ordena por wins, win
            rate y menor cantidad de movimientos por victoria.
          </p>
          <Link to="/ranking" className="btn secondary">
            Ver ranking
          </Link>
        </motion.div>

        <motion.div
          className="card col"
          whileHover={{ y: -4 }}
          transition={{ duration: 0.2 }}
        >
          <span className="feature-icon premium">
            <Sparkles size={22} />
          </span>
          <h3 style={{ marginTop: 0 }}>Premium</h3>
          <p className="muted">
            Desbloquea skins de fichas (Océano, Neón, Oro). Pago con Stripe,
            cancela cuando quieras.
          </p>
          <Link to="/premium" className="btn ghost">
            Ver planes
          </Link>
        </motion.div>
      </div>
    </div>
  );
}
