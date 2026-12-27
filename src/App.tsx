import { useEffect, useMemo, useRef, useState } from "react";
import { soundManager } from "./utils/audio";

const TWO_PI = Math.PI * 2;
const SECTOR_ANGLE = TWO_PI / 20;
const BOARD_RADIUS = 170;
const DOUBLE_INNER_RADIUS = 162;
const TRIPLE_OUTER_RADIUS = 107;
const TRIPLE_INNER_RADIUS = 99;
const OUTER_BULL_RADIUS = 15.9;
const INNER_BULL_RADIUS = 6.35;
const RETICLE_LIMIT = 210;
const POWER_SWEET_SPOT = 72;
const PLAYER_NAMES = ["Joueur 1", "Joueur 2"] as const;
const PLAYER_COLORS = ["#38bdf8", "#fb7185"] as const;
// L'ordre officiel des secteurs sur une cible de fléchettes en partant du haut (12h) dans le sens horaire :
const SECTOR_VALUES = [20, 1, 18, 4, 13, 6, 10, 15, 2, 17, 3, 19, 7, 16, 8, 11, 14, 9, 12, 5] as const;

type GameMode = 301 | 501;
type RingType = "MISS" | "SINGLE" | "DOUBLE" | "TRIPLE" | "OUTER_BULL" | "BULL";

type Point = {
  x: number;
  y: number;
};

type ScoreHit = {
  score: number;
  label: string;
  ring: RingType;
  multiplier: number;
  segment: number | null;
  radius: number;
  angleIndex: number | null;
};

type DartModel = {
  id: number;
  x: number;
  y: number;
  rotation: number;
  color: string;
  fresh: boolean;
};

type ThrowRecord = {
  id: number;
  player: number;
  score: number;
  label: string;
  remaining: number;
  bust: boolean;
  checkout: boolean;
  power: number;
};

type FlightModel = {
  id: number;
  start: Point;
  target: Point;
  power: number;
  progress: number;
  color: string;
};

type ThrowContext = {
  scores: number[];
  currentPlayer: number;
  turnOpeningScore: number;
  dartsUsed: number;
  turnThrows: ThrowRecord[];
  throwTotals: number[];
};

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

function clampPoint(point: Point, maxRadius: number): Point {
  const radius = Math.hypot(point.x, point.y);

  if (radius <= maxRadius || radius === 0) {
    return point;
  }

  const scale = maxRadius / radius;
  return {
    x: point.x * scale,
    y: point.y * scale,
  };
}

function polarToCartesian(radius: number, angle: number): Point {
  return {
    x: radius * Math.cos(angle),
    y: radius * Math.sin(angle),
  };
}

function sectorPath(innerRadius: number, outerRadius: number, startAngle: number, endAngle: number) {
  const largeArcFlag = endAngle - startAngle > Math.PI ? 1 : 0;
  const outerStart = polarToCartesian(outerRadius, startAngle);
  const outerEnd = polarToCartesian(outerRadius, endAngle);
  const innerEnd = polarToCartesian(innerRadius, endAngle);
  const innerStart = polarToCartesian(innerRadius, startAngle);

  return [
    `M ${outerStart.x} ${outerStart.y}`,
    `A ${outerRadius} ${outerRadius} 0 ${largeArcFlag} 1 ${outerEnd.x} ${outerEnd.y}`,
    `L ${innerEnd.x} ${innerEnd.y}`,
    `A ${innerRadius} ${innerRadius} 0 ${largeArcFlag} 0 ${innerStart.x} ${innerStart.y}`,
    "Z",
  ].join(" ");
}

function describeHit(ring: RingType, segment: number | null) {
  if (ring === "MISS") return "Raté";
  if (ring === "BULL") return "Dans le mille";
  if (ring === "OUTER_BULL") return "Bulle extérieure";
  if (segment === null) return "Raté";

  const prefix = ring === "DOUBLE" ? "Double" : ring === "TRIPLE" ? "Triple" : "Simple";
  return `${prefix} ${segment}`;
}

function getScoreForPoint(point: Point): ScoreHit {
  const radius = Math.hypot(point.x, point.y);

  if (radius > BOARD_RADIUS) {
    return {
      score: 0,
      label: "Raté",
      ring: "MISS",
      multiplier: 0,
      segment: null,
      radius,
      angleIndex: null,
    };
  }

  if (radius <= INNER_BULL_RADIUS) {
    return {
      score: 50,
      label: "Dans le mille",
      ring: "BULL",
      multiplier: 2,
      segment: 25,
      radius,
      angleIndex: null,
    };
  }

  if (radius <= OUTER_BULL_RADIUS) {
    return {
      score: 25,
      label: "Bulle extérieure",
      ring: "OUTER_BULL",
      multiplier: 1,
      segment: 25,
      radius,
      angleIndex: null,
    };
  }

  const theta = Math.atan2(point.y, point.x);
  const clockwiseFromTop = (theta + Math.PI / 2 + TWO_PI) % TWO_PI;
  const angleIndex = Math.floor(((clockwiseFromTop + SECTOR_ANGLE / 2) % TWO_PI) / SECTOR_ANGLE);
  const segment = SECTOR_VALUES[angleIndex];

  if (radius >= DOUBLE_INNER_RADIUS) {
    return {
      score: segment * 2,
      label: describeHit("DOUBLE", segment),
      ring: "DOUBLE",
      multiplier: 2,
      segment,
      radius,
      angleIndex,
    };
  }

  if (radius >= TRIPLE_INNER_RADIUS && radius <= TRIPLE_OUTER_RADIUS) {
    return {
      score: segment * 3,
      label: describeHit("TRIPLE", segment),
      ring: "TRIPLE",
      multiplier: 3,
      segment,
      radius,
      angleIndex,
    };
  }

  return {
    score: segment,
    label: describeHit("SINGLE", segment),
    ring: "SINGLE",
    multiplier: 1,
    segment,
    radius,
    angleIndex,
  };
}

function resolveImpactFromAim(aim: Point, power: number) {
  const powerDelta = power - POWER_SWEET_SPOT;
  const scale = 1 + powerDelta / 320;
  const gravityDrop = (POWER_SWEET_SPOT - power) * 0.72;
  const lateralDrift = Math.sin((power / 100) * Math.PI * 1.4) * 1.4;
  const distanceFactor = Math.hypot(aim.x, aim.y) / 70;
  const jitter = 2.5 + Math.abs(powerDelta) * 0.18 + distanceFactor * 1.35;
  const jitterX = (Math.random() - 0.5) * jitter * 2;
  const jitterY = (Math.random() - 0.5) * jitter * 2;

  return clampPoint(
    {
      x: aim.x * scale + jitterX + lateralDrift,
      y: aim.y * scale + gravityDrop + jitterY,
    },
    RETICLE_LIMIT,
  );
}

function getFlightPose(flight: FlightModel) {
  const eased = 1 - Math.pow(1 - flight.progress, 3);
  const x = flight.start.x + (flight.target.x - flight.start.x) * eased;
  const baseY = flight.start.y + (flight.target.y - flight.start.y) * eased;
  const arcHeight = 18 + (100 - flight.power) * 0.45;
  const gravity = (POWER_SWEET_SPOT - flight.power) * 0.08;
  const y = baseY - Math.sin(flight.progress * Math.PI) * arcHeight + gravity * Math.pow(flight.progress, 2);
  const angle = (Math.atan2(flight.target.y - y, flight.target.x - x) * 180) / Math.PI;
  const scale = 1.14 - eased * 0.24;

  return { x, y, angle, scale };
}

function getCheckoutHint(remaining: number) {
  if (remaining > 170) return "Privilégiez le Triple 20 (T20) pour descendre rapidement.";
  if (remaining === 170) return "Le gros poisson ! T20 • T20 • Bulle (Dans le mille)";
  if (remaining === 167) return "T20 • T19 • Bulle";
  if (remaining === 164) return "T20 • T18 • Bulle";
  if (remaining === 161) return "T20 • T17 • Bulle";
  if (remaining === 160) return "T20 • T20 • Double 20 (D20)";

  if (remaining === 50) return "Victoire directe sur la bulle centrale !";
  if (remaining <= 40 && remaining % 2 === 0) return `Tir direct sur Double ${remaining / 2} (D${remaining / 2})`;
  if (remaining === 32) return "Fermeture classique : Double 16 (D16)";
  if (remaining === 24) return "Belle sortie : Double 12 (D12)";
  if (remaining === 16) return "Fermeture de sécurité : Double 8 (D8)";
  if (remaining === 12) return "Visez le Double 6 (D6)";
  if (remaining === 8) return "Visez le Double 4 (D4)";
  if (remaining === 2) return "Visez le Double 1 (D1)";

  if (remaining <= 60) return "Préparation simple ou tir direct en double possible.";
  if (remaining <= 100) return "Le Triple 20 (T20) reste la voie royale.";

  return "Restez sur le T20 pour vous laisser un double favori.";
}

function DartGlyph({ color, wobble = false }: { color: string; wobble?: boolean }) {
  return (
    <g className={wobble ? "dart-wobble" : undefined}>
      <polygon points="-18,0 -4,-4.4 -4,4.4" fill="#f8fafc" stroke="#94a3b8" strokeWidth="0.8" />
      <rect x="-4" y="-2.3" width="24" height="4.6" rx="2.2" fill={color} />
      <rect x="11" y="-2" width="10" height="4" rx="1.8" fill="#0f172a" opacity="0.65" />
      <path d="M 21 -7 L 34 0 L 21 7" fill={color} opacity="0.75" />
      <path d="M 22 -8 L 39 0 L 22 8" fill="none" stroke="#e2e8f0" strokeWidth="1" opacity="0.8" />
      <path d="M 20 0 L 39 0" stroke="#e2e8f0" strokeWidth="1" opacity="0.55" />
    </g>
  );
}

export default function App() {
  const [mode, setMode] = useState<GameMode>(501);
  const [scores, setScores] = useState<number[]>([501, 501]);
  const [currentPlayer, setCurrentPlayer] = useState(0);
  const [turnOpeningScore, setTurnOpeningScore] = useState(501);
  const [dartsUsed, setDartsUsed] = useState(0);
  const [winner, setWinner] = useState<number | null>(null);
  const [message, setMessage] = useState("Déplacez le viseur, maintenez le clic/doigt pour charger la puissance, puis relâchez au bon moment !");
  const [aim, setAim] = useState<Point>({ x: 0, y: -78 });
  const [charging, setCharging] = useState(false);
  const [chargePower, setChargePower] = useState(28);
  const [flight, setFlight] = useState<FlightModel | null>(null);
  const [boardDarts, setBoardDarts] = useState<DartModel[]>([]);
  const [recentThrows, setRecentThrows] = useState<ThrowRecord[]>([]);
  const [turnThrows, setTurnThrows] = useState<ThrowRecord[]>([]);
  const [throwTotals, setThrowTotals] = useState<number[]>([0, 0]);

  // Commandes Onboarding et Audio
  const [showOnboarding, setShowOnboarding] = useState(true);
  const [musicMuted, setMusicMuted] = useState(soundManager.isMusicMuted);
  const [sfxMuted, setSfxMuted] = useState(soundManager.isSfxMuted);

  const boardRef = useRef<SVGSVGElement | null>(null);
  const chargeFrameRef = useRef<number | null>(null);
  const flightFrameRef = useRef<number | null>(null);
  const chargePowerRef = useRef(chargePower);
  const nextDartId = useRef(1);
  const timeoutRefs = useRef<number[]>([]);

  const hoveredHit = useMemo(() => getScoreForPoint(aim), [aim]);
  const checkoutHint = useMemo(() => getCheckoutHint(scores[currentPlayer]), [currentPlayer, scores]);
  const visitScore = turnOpeningScore - scores[currentPlayer];
  const livePowerDelta = Math.abs(chargePower - POWER_SWEET_SPOT);

  const sectorGeometry = useMemo(
    () =>
      SECTOR_VALUES.map((value, index) => {
        const center = -Math.PI / 2 + index * SECTOR_ANGLE;
        const start = center - SECTOR_ANGLE / 2;
        const end = center + SECTOR_ANGLE / 2;
        const numberPosition = polarToCartesian(194, center);

        return {
          value,
          index,
          start,
          end,
          numberPosition,
        };
      }),
    [],
  );

  useEffect(() => {
    chargePowerRef.current = chargePower;
  }, [chargePower]);

  useEffect(() => {
    // Démarre la musique douce s'il n'y a pas de mute par défaut
    if (!soundManager.isMusicMuted) {
      soundManager.startMusic();
    }
    return () => {
      if (chargeFrameRef.current) cancelAnimationFrame(chargeFrameRef.current);
      if (flightFrameRef.current) cancelAnimationFrame(flightFrameRef.current);
      timeoutRefs.current.forEach((timeoutId) => window.clearTimeout(timeoutId));
    };
  }, []);

  const handleToggleMusic = () => {
    soundManager.playClick();
    const muted = soundManager.toggleMusic();
    setMusicMuted(muted);
  };

  const handleToggleSfx = () => {
    soundManager.playClick();
    const muted = soundManager.toggleSfx();
    setSfxMuted(muted);
  };

  const clearBoardSoon = (delay = 950) => {
    const timeoutId = window.setTimeout(() => setBoardDarts([]), delay);
    timeoutRefs.current.push(timeoutId);
  };

  const fadeDartWobble = (dartId: number, delay = 1100) => {
    const timeoutId = window.setTimeout(() => {
      setBoardDarts((current) => current.map((dart) => (dart.id === dartId ? { ...dart, fresh: false } : dart)));
    }, delay);

    timeoutRefs.current.push(timeoutId);
  };

  const resetGame = (nextMode: GameMode = mode) => {
    soundManager.playClick();
    if (chargeFrameRef.current) {
      cancelAnimationFrame(chargeFrameRef.current);
      chargeFrameRef.current = null;
    }

    if (flightFrameRef.current) {
      cancelAnimationFrame(flightFrameRef.current);
      flightFrameRef.current = null;
    }

    timeoutRefs.current.forEach((timeoutId) => window.clearTimeout(timeoutId));
    timeoutRefs.current = [];

    setMode(nextMode);
    setScores([nextMode, nextMode]);
    setCurrentPlayer(0);
    setTurnOpeningScore(nextMode);
    setDartsUsed(0);
    setWinner(null);
    setMessage(`Nouvelle partie de ${nextMode} lancée. À ${PLAYER_NAMES[0]} de jouer !`);
    setCharging(false);
    setChargePower(28);
    setFlight(null);
    setBoardDarts([]);
    setRecentThrows([]);
    setTurnThrows([]);
    setThrowTotals([0, 0]);
    setAim({ x: 0, y: -78 });
  };

  const updateAimFromClient = (clientX: number, clientY: number) => {
    if (!boardRef.current) return;

    const bounds = boardRef.current.getBoundingClientRect();
    const x = ((clientX - bounds.left) / bounds.width) * 480 - 240;
    const y = ((clientY - bounds.top) / bounds.height) * 480 - 240;
    setAim(clampPoint({ x, y }, RETICLE_LIMIT));
  };

  const beginCharging = () => {
    if (winner !== null || flight || charging || showOnboarding) return;

    setCharging(true);
    setMessage(`Concentration de ${PLAYER_NAMES[currentPlayer]}... Relâchez dans la zone idéale (72%) !`);

    const startedAt = performance.now();

    const tick = (now: number) => {
      const elapsed = now - startedAt;
      const cycle = (elapsed % 1700) / 850;
      const ratio = cycle <= 1 ? cycle : 2 - cycle;
      const nextPower = Math.round(20 + ratio * 80);
      setChargePower(nextPower);
      chargeFrameRef.current = requestAnimationFrame(tick);
    };

    chargeFrameRef.current = requestAnimationFrame(tick);
  };

  const finishThrow = (context: ThrowContext, landing: Point, hit: ScoreHit, power: number, dartId: number) => {
    const updatedScores = [...context.scores];
    const updatedTotals = [...context.throwTotals];
    updatedTotals[context.currentPlayer] += 1;

    const stuckDart: DartModel = {
      id: dartId,
      x: landing.x,
      y: landing.y,
      rotation: -10 + Math.random() * 20,
      color: PLAYER_COLORS[context.currentPlayer],
      fresh: true,
    };

    setBoardDarts((current) => [...current.slice(-2), stuckDart]);
    fadeDartWobble(dartId);

    const proposedRemaining = context.scores[context.currentPlayer] - hit.score;
    const dartsThisVisit = context.dartsUsed + 1;

    let nextPlayer = context.currentPlayer;
    let nextOpeningScore = context.turnOpeningScore;
    let nextDartsUsed = dartsThisVisit;
    let nextTurnThrows = [...context.turnThrows];
    let bust = false;
    let checkout = false;
    let nextMessage = "";

    // GESTION DU REBOND/DÉPASSEMENT ET SCORE DES FLÉCHETTES
    if (proposedRemaining < 0 || proposedRemaining === 1) {
      bust = true;
      soundManager.playBust();
      updatedScores[context.currentPlayer] = context.turnOpeningScore;
      nextPlayer = 1 - context.currentPlayer;
      nextOpeningScore = context.scores[nextPlayer];
      nextDartsUsed = 0;
      nextTurnThrows = [];
      nextMessage = `❌ DÉPASSEMENT (Trop de points) pour ${PLAYER_NAMES[context.currentPlayer]} sur ${hit.label}. On passe au ${PLAYER_NAMES[nextPlayer]}.`;
      clearBoardSoon();
    } else if (proposedRemaining === 0) {
      // Pour gagner, il faut impérativement finir par un DOUBLE ou un BULLSEYE
      if (hit.ring === "DOUBLE" || hit.ring === "BULL") {
        checkout = true;
        soundManager.playWin();
        updatedScores[context.currentPlayer] = 0;
        nextTurnThrows = [
          ...context.turnThrows,
          {
            id: dartId,
            player: context.currentPlayer,
            score: hit.score,
            label: hit.label,
            remaining: 0,
            bust: false,
            checkout: true,
            power,
          },
        ];
        nextMessage = `🎉 MAGNIFIQUE ! ${PLAYER_NAMES[context.currentPlayer]} ferme la partie avec un ${hit.label} et REMPORTE LA MANCHE !`;
      } else {
        bust = true;
        soundManager.playBust();
        updatedScores[context.currentPlayer] = context.turnOpeningScore;
        nextPlayer = 1 - context.currentPlayer;
        nextOpeningScore = context.scores[nextPlayer];
        nextDartsUsed = 0;
        nextTurnThrows = [];
        nextMessage = `⚠️ Règle du Double Sortie : Vous devez finir par un segment Double ou Bulle. Volée annulée, à ${PLAYER_NAMES[nextPlayer]} !`;
        clearBoardSoon();
      }
    } else {
      // Score valide
      if (hit.ring === "MISS") {
        soundManager.playImpact("miss");
      } else if (hit.ring === "DOUBLE" || hit.ring === "TRIPLE" || hit.ring === "BULL") {
        soundManager.playImpact("bonus");
      } else {
        soundManager.playImpact("normal");
      }

      updatedScores[context.currentPlayer] = proposedRemaining;
      nextTurnThrows = [
        ...context.turnThrows,
        {
          id: dartId,
          player: context.currentPlayer,
          score: hit.score,
          label: hit.label,
          remaining: proposedRemaining,
          bust: false,
          checkout: false,
          power,
        },
      ];

      if (dartsThisVisit >= 3) {
        nextPlayer = 1 - context.currentPlayer;
        nextOpeningScore = context.scores[nextPlayer];
        nextDartsUsed = 0;
        nextTurnThrows = [];
        nextMessage = `Fin de la volée pour ${PLAYER_NAMES[context.currentPlayer]} (Reste ${proposedRemaining}). Au tour de ${PLAYER_NAMES[nextPlayer]}.`;
        clearBoardSoon();
      } else if (hit.score === 0) {
        nextMessage = `${PLAYER_NAMES[context.currentPlayer]} manque la cible. Encore ${3 - dartsThisVisit} fléchette${dartsThisVisit === 2 ? "" : "s"}.`;
      } else {
        nextMessage = `${PLAYER_NAMES[context.currentPlayer]} réussit un ${hit.label} (+${hit.score} pts). Encore ${3 - dartsThisVisit} fléchette${dartsThisVisit === 2 ? "" : "s"}.`;
      }
    }

    const throwRecord: ThrowRecord = {
      id: dartId,
      player: context.currentPlayer,
      score: hit.score,
      label: hit.label,
      remaining: bust ? context.turnOpeningScore : updatedScores[context.currentPlayer],
      bust,
      checkout,
      power,
    };

    setThrowTotals(updatedTotals);
    setScores(updatedScores);
    setCurrentPlayer(checkout ? context.currentPlayer : nextPlayer);
    setTurnOpeningScore(checkout ? context.turnOpeningScore : nextOpeningScore);
    setDartsUsed(checkout ? dartsThisVisit : nextDartsUsed);
    setTurnThrows(nextTurnThrows);
    setRecentThrows((current) => [throwRecord, ...current].slice(0, 10));
    setMessage(nextMessage);

    if (checkout) {
      setWinner(context.currentPlayer);
    }
  };

  const launchThrow = () => {
    if (winner !== null || flight) return;

    soundManager.playThrow();

    const power = chargePowerRef.current;
    const dartId = nextDartId.current++;
    const aimAtRelease = { ...aim };
    const landing = resolveImpactFromAim(aimAtRelease, power);
    const hit = getScoreForPoint(landing);
    const context: ThrowContext = {
      scores: [...scores],
      currentPlayer,
      turnOpeningScore,
      dartsUsed,
      turnThrows: [...turnThrows],
      throwTotals: [...throwTotals],
    };

    const animationDuration = 420 + (100 - power) * 2.4;
    const startedAt = performance.now();

    const flightModel: FlightModel = {
      id: dartId,
      start: { x: aimAtRelease.x * 0.18, y: 218 },
      target: landing,
      power,
      progress: 0,
      color: PLAYER_COLORS[currentPlayer],
    };

    const animate = (now: number) => {
      const progress = clamp((now - startedAt) / animationDuration, 0, 1);
      setFlight({ ...flightModel, progress });

      if (progress < 1) {
        flightFrameRef.current = requestAnimationFrame(animate);
        return;
      }

      setFlight(null);
      flightFrameRef.current = null;
      finishThrow(context, landing, hit, power, dartId);
    };

    flightFrameRef.current = requestAnimationFrame(animate);
  };

  const releaseThrow = (shouldLaunch: boolean) => {
    if (!charging) return;

    if (chargeFrameRef.current) {
      cancelAnimationFrame(chargeFrameRef.current);
      chargeFrameRef.current = null;
    }

    setCharging(false);

    if (shouldLaunch) {
      launchThrow();
    }
  };

  const handlePointerMove = (event: React.PointerEvent<SVGSVGElement>) => {
    updateAimFromClient(event.clientX, event.clientY);
  };

  const handlePointerDown = (event: React.PointerEvent<SVGSVGElement>) => {
    if (showOnboarding) return;
    event.preventDefault();
    updateAimFromClient(event.clientX, event.clientY);
    event.currentTarget.setPointerCapture(event.pointerId);
    beginCharging();
  };

  const handlePointerUp = (event: React.PointerEvent<SVGSVGElement>) => {
    if (showOnboarding) return;
    updateAimFromClient(event.clientX, event.clientY);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    releaseThrow(true);
  };

  const handlePointerCancel = (event: React.PointerEvent<SVGSVGElement>) => {
    if (showOnboarding) return;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    releaseThrow(false);
  };

  const averagePerThree = scores.map((score, index) => {
    const darts = throwTotals[index];
    if (darts === 0) return "0.0";
    return (((mode - score) / darts) * 3).toFixed(1);
  });

  const reticleColor = charging ? PLAYER_COLORS[currentPlayer] : "#f8fafc";
  const flightPose = flight ? getFlightPose(flight) : null;

  const highlightOverlay = (() => {
    if (hoveredHit.ring === "MISS") return null;

    if (hoveredHit.ring === "BULL") {
      return <circle r={INNER_BULL_RADIUS} fill="rgba(56, 189, 248, 0.24)" stroke="rgba(255,255,255,0.85)" strokeWidth="1.2" />;
    }

    if (hoveredHit.ring === "OUTER_BULL") {
      return <circle r={OUTER_BULL_RADIUS} fill="rgba(56, 189, 248, 0.2)" stroke="rgba(255,255,255,0.75)" strokeWidth="1.2" />;
    }

    const index = hoveredHit.angleIndex ?? 0;
    const center = -Math.PI / 2 + index * SECTOR_ANGLE;
    const start = center - SECTOR_ANGLE / 2;
    const end = center + SECTOR_ANGLE / 2;

    let inner = OUTER_BULL_RADIUS;
    let outer = TRIPLE_INNER_RADIUS;

    if (hoveredHit.ring === "TRIPLE") {
      inner = TRIPLE_INNER_RADIUS;
      outer = TRIPLE_OUTER_RADIUS;
    } else if (hoveredHit.ring === "DOUBLE") {
      inner = DOUBLE_INNER_RADIUS;
      outer = BOARD_RADIUS;
    } else if (hoveredHit.radius > TRIPLE_OUTER_RADIUS) {
      inner = TRIPLE_OUTER_RADIUS;
      outer = DOUBLE_INNER_RADIUS;
    }

    return (
      <path
        d={sectorPath(inner, outer, start, end)}
        fill="rgba(56, 189, 248, 0.16)"
        stroke="rgba(255,255,255,0.72)"
        strokeWidth="1.1"
      />
    );
  })();

  return (
    <div className="min-h-screen bg-[radial-gradient(circle_at_top,_#1e293b,_#020617_60%)] text-white select-none">
      <div className="mx-auto flex min-h-screen max-w-7xl flex-col gap-6 px-4 py-5 sm:px-6 lg:px-8">
        
        {/* EN-TÊTE PRINCIPAL */}
        <header className="rounded-3xl border border-white/10 bg-white/5 px-5 py-5 shadow-2xl shadow-black/20 backdrop-blur-sm sm:px-6">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-2 rounded-full border border-cyan-400/30 bg-cyan-400/10 px-3 py-1 text-xs font-semibold uppercase tracking-[0.25em] text-cyan-200">
                  Simulateur de Fléchettes
                </span>
                <span className="rounded-full bg-slate-800 px-3 py-1 text-xs font-medium text-slate-300 border border-slate-700">
                  Créé par Hylst - Geoffroy avec IA
                </span>
                <span className="rounded-full bg-slate-800 px-3 py-1 text-xs font-medium text-slate-300 border border-slate-700">
                  Graphismes générés par IA
                </span>
              </div>
              <h1 className="text-3xl font-black tracking-tight sm:text-4xl text-transparent bg-clip-text bg-gradient-to-r from-white via-slate-200 to-cyan-300">
                L'Arène des Fléchettes
              </h1>
            </div>

            {/* BARRE D'OUTILS (Mode, Musique, Onboarding, Reset) */}
            <div className="flex flex-wrap items-center gap-3">
              <div className="inline-flex items-center gap-2 rounded-2xl border border-white/10 bg-slate-950/60 p-1">
                {[301, 501].map((value) => (
                  <button
                    key={value}
                    type="button"
                    onClick={() => resetGame(value as GameMode)}
                    className={`rounded-xl px-4 py-2 text-sm font-semibold transition cursor-pointer ${
                      mode === value ? "bg-cyan-400 text-slate-950 shadow-lg shadow-cyan-400/30 font-bold" : "text-slate-200 hover:bg-white/10"
                    }`}
                  >
                    {value}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-2 bg-slate-950/60 border border-white/10 p-1 rounded-2xl">
                <button
                  type="button"
                  onClick={handleToggleMusic}
                  title={musicMuted ? "Activer la musique" : "Couper la musique"}
                  className={`p-2.5 rounded-xl text-sm font-semibold transition cursor-pointer flex items-center justify-center ${
                    musicMuted ? "bg-rose-500/20 text-rose-300 hover:bg-rose-500/30" : "bg-cyan-500/20 text-cyan-300 hover:bg-cyan-500/30"
                  }`}
                >
                  {musicMuted ? "🔇 Musique" : "🎵 Musique"}
                </button>
                <button
                  type="button"
                  onClick={handleToggleSfx}
                  title={sfxMuted ? "Activer les effets sonores" : "Couper les effets sonores"}
                  className={`p-2.5 rounded-xl text-sm font-semibold transition cursor-pointer flex items-center justify-center ${
                    sfxMuted ? "bg-rose-500/20 text-rose-300 hover:bg-rose-500/30" : "bg-cyan-500/20 text-cyan-300 hover:bg-cyan-500/30"
                  }`}
                >
                  {sfxMuted ? "🔕 SFX" : "🔊 SFX"}
                </button>
              </div>

              <button
                type="button"
                onClick={() => {
                  soundManager.playClick();
                  setShowOnboarding(true);
                }}
                className="rounded-2xl border border-white/15 bg-amber-500/10 hover:bg-amber-500/20 px-4 py-2 text-sm font-semibold text-amber-200 transition cursor-pointer"
              >
                📖 Guide & Règles
              </button>

              <button
                type="button"
                onClick={() => resetGame(mode)}
                className="rounded-2xl border border-white/15 bg-white/10 px-4 py-2 text-sm font-semibold text-white transition hover:bg-white/15 cursor-pointer"
              >
                🔄 Relancer
              </button>
            </div>
          </div>
        </header>

        {/* CONTENU CENTRAL (Panneaux joueurs + Cible SVG interactive) */}
        <div className="grid flex-1 gap-6 xl:grid-cols-[360px_minmax(0,1fr)]">
          <aside className="space-y-6">
            {/* SCORES DES JOUEURS */}
            <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-1">
              {PLAYER_NAMES.map((name, index) => {
                const isActive = currentPlayer === index && winner === null;
                const isWinner = winner === index;
                return (
                  <div
                    key={name}
                    className={`rounded-3xl border p-5 shadow-xl backdrop-blur-sm transition ${
                      isWinner
                        ? "border-emerald-400/50 bg-emerald-400/15 shadow-emerald-950/30"
                        : isActive
                          ? "border-cyan-400/40 bg-white/10 shadow-cyan-950/20 ring-2 ring-cyan-400/20"
                          : "border-white/10 bg-white/5 opacity-75"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="h-3.5 w-3.5 rounded-full shadow-md" style={{ backgroundColor: PLAYER_COLORS[index] }} />
                          <p className="text-base font-bold text-slate-100">{name}</p>
                        </div>
                        <p className="mt-1 text-xs uppercase tracking-[0.25em] text-slate-400">Objectif {mode}</p>
                      </div>
                      <div
                        className={`rounded-full px-3 py-1 text-xs font-bold uppercase tracking-[0.2em] ${
                          isWinner
                            ? "bg-emerald-400 text-slate-950 shadow-md"
                            : isActive
                              ? "bg-cyan-400 text-slate-950 shadow-md"
                              : "bg-slate-800/80 text-slate-300"
                        }`}
                      >
                        {isWinner ? "🏆 Vainqueur" : isActive ? "🎯 Au pas de tir" : "En attente"}
                      </div>
                    </div>

                    <div className="mt-5 flex items-end justify-between gap-4">
                      <div>
                        <div className="text-5xl font-black tracking-tight sm:text-6xl text-white">{scores[index]}</div>
                        <p className="mt-2 text-xs font-medium text-slate-300">Moy. 3 fléchettes : <span className="text-cyan-300 font-bold">{averagePerThree[index]}</span></p>
                      </div>
                      <div className="rounded-2xl border border-white/10 bg-slate-950/60 px-4 py-3 text-right shadow-inner">
                        <p className="text-[10px] uppercase tracking-[0.2em] text-slate-400 font-semibold">Fléchettes</p>
                        <p className="text-2xl font-black text-white">{throwTotals[index]}</p>
                      </div>
                    </div>
                  </div>
                );
              })}
            </section>

            {/* DÉTAILS DE LA VOLÉE EN COURS */}
            <section className="rounded-3xl border border-white/10 bg-white/5 p-5 shadow-xl backdrop-blur-sm">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-[0.25em] text-cyan-200">Volée en cours</p>
                  <h2 className="mt-1 text-xl font-black text-white">{PLAYER_NAMES[currentPlayer]}</h2>
                </div>
                <div className="rounded-2xl border border-white/10 bg-slate-950/60 px-4 py-3 text-center shadow-inner">
                  <p className="text-[10px] uppercase tracking-[0.2em] text-slate-400 font-semibold">Points volée</p>
                  <p className="text-2xl font-black text-cyan-400">{visitScore}</p>
                </div>
              </div>

              {/* PASTILLES FLÉCHETTES DE LA VOLÉE */}
              <div className="mt-5 grid gap-3 sm:grid-cols-3 xl:grid-cols-3">
                {[0, 1, 2].map((dartIndex) => {
                  const filled = dartsUsed > dartIndex && winner === null;
                  return (
                    <div
                      key={dartIndex}
                      className={`rounded-2xl border px-3 py-3 text-center text-sm font-bold transition-all ${
                        filled
                          ? "border-cyan-400/60 bg-cyan-400/20 text-cyan-200 shadow-sm"
                          : "border-white/10 bg-slate-950/40 text-slate-400"
                      }`}
                    >
                      Tir {dartIndex + 1}
                    </div>
                  );
                })}
              </div>

              {/* JAUGE DE PUISSANCE AU CHARGEMENT */}
              <div className="mt-5 rounded-2xl border border-white/10 bg-slate-950/60 p-4 shadow-inner">
                <div className="flex items-center justify-between text-xs font-bold uppercase tracking-[0.2em] text-slate-200">
                  <span>Force du lancer</span>
                  <span className="text-cyan-300">{chargePower}%</span>
                </div>
                <div className="mt-3 relative h-4 overflow-hidden rounded-full bg-slate-900 border border-white/5">
                  <div
                    className="h-full rounded-full bg-[linear-gradient(90deg,_#38bdf8,_#22c55e,_#f59e0b,_#fb7185)] transition-[width] duration-75 shadow-sm"
                    style={{ width: `${chargePower}%` }}
                  />
                  {/* Marqueur de la zone idéale (72%) */}
                  <div className="absolute top-0 bottom-0 left-[72%] w-1 bg-white shadow-[0_0_8px_white] z-10" title="Zone idéale (72%)" />
                </div>
                <div className="mt-3 flex items-center justify-between text-xs text-slate-300 font-medium">
                  <span>🎯 Idéal : 72%</span>
                  <span className={livePowerDelta <= 6 ? "text-emerald-400 font-bold" : livePowerDelta <= 16 ? "text-amber-400" : "text-rose-400"}>
                    {livePowerDelta <= 6 ? "✨ Parfait" : livePowerDelta <= 16 ? "👍 Correct" : "🌪️ Instable"}
                  </span>
                </div>
              </div>

              {/* CONSEIL DE FERMETURE (CHECKOUT) */}
              <div className="mt-5 rounded-2xl border border-white/10 bg-slate-950/60 p-4 shadow-inner">
                <p className="text-xs font-bold uppercase tracking-[0.2em] text-amber-300 flex items-center gap-2">
                  <span>💡 Stratégie recommandée</span>
                </p>
                <p className="mt-2 text-sm font-medium text-slate-200 leading-relaxed">{checkoutHint}</p>
              </div>
            </section>

            {/* LOG DES DERNIERS LANCERS */}
            <section className="rounded-3xl border border-white/10 bg-white/5 p-5 shadow-xl backdrop-blur-sm">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-[0.25em] text-cyan-200">Historique</p>
                  <h2 className="mt-1 text-xl font-bold text-white">Dernières fléchettes</h2>
                </div>
              </div>

              <div className="mt-4 space-y-2 max-h-64 overflow-y-auto pr-1">
                {recentThrows.length === 0 ? (
                  <div className="rounded-2xl border border-dashed border-white/15 bg-slate-950/30 px-4 py-8 text-center text-sm text-slate-400 font-medium">
                    Aucun lancer. Démarrez en touchant la cible !
                  </div>
                ) : (
                  recentThrows.map((throwItem) => (
                    <div
                      key={throwItem.id}
                      className="flex items-center justify-between gap-3 rounded-2xl border border-white/10 bg-slate-950/50 px-4 py-3 hover:bg-slate-950/70 transition"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="h-2.5 w-2.5 rounded-full flex-shrink-0" style={{ backgroundColor: PLAYER_COLORS[throwItem.player] }} />
                          <p className="truncate text-sm font-bold text-white">{PLAYER_NAMES[throwItem.player]}</p>
                        </div>
                        <p className="mt-1 text-xs font-semibold text-slate-300">
                          {throwItem.bust ? `💥 ${throwItem.label} (dépassement)` : throwItem.checkout ? `🏆 ${throwItem.label} (Victoire)` : throwItem.label}
                        </p>
                      </div>
                      <div className="text-right">
                        <p className="text-base font-black text-cyan-300">+{throwItem.score} pts</p>
                        <p className="text-[11px] font-medium text-slate-400">Reste {throwItem.remaining} • Force {throwItem.power}%</p>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </section>
          </aside>

          {/* ZONE PRINCIPALE DE JEU (Cible et statut interactif) */}
          <section className="relative overflow-hidden rounded-[2rem] border border-white/10 bg-white/5 p-3 shadow-2xl shadow-black/20 backdrop-blur-sm sm:p-5 flex flex-col justify-between">
            <div className="absolute inset-0 bg-[radial-gradient(circle_at_center,_rgba(56,189,248,0.06),_transparent_60%)] pointer-events-none" />

            {/* BANDEAU STATUT AU DESSUS DE LA CIBLE */}
            <div className="flex flex-col gap-4 rounded-3xl border border-white/10 bg-slate-950/60 px-5 py-4 sm:flex-row sm:items-center sm:justify-between shadow-md mb-4">
              <div>
                <p className="text-xs font-bold uppercase tracking-[0.25em] text-cyan-300">État de la partie</p>
                <h2 className="mt-1 text-2xl font-black text-white">
                  {winner !== null ? `🎉 ${PLAYER_NAMES[winner]} REMPORTE LA PARTIE !` : `🎯 ${PLAYER_NAMES[currentPlayer]} au pas de tir`}
                </h2>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-xs sm:text-sm font-semibold text-slate-200">
                <div className="rounded-xl border border-white/10 bg-white/5 px-3 py-2">Mode : <span className="text-cyan-300 font-bold">{mode}</span></div>
                <div className="rounded-xl border border-white/10 bg-white/5 px-3 py-2">Tirs restants : <span className="text-amber-300 font-bold">{winner !== null ? 0 : 3 - dartsUsed}</span></div>
                <div className="rounded-xl border border-white/10 bg-white/5 px-3 py-2">Cible survolée : <span className="text-emerald-300 font-bold">{hoveredHit.label}</span> ({hoveredHit.score} pts)</div>
              </div>
            </div>

            {/* MESSAGE D'AIDE ET D'ACTION EN DIRECT */}
            <div className="bg-cyan-500/10 border border-cyan-500/30 rounded-2xl p-3 px-5 mb-4 text-center shadow-inner">
              <p className="text-sm sm:text-base font-bold text-cyan-100">{message}</p>
            </div>

            {/* LA CIBLE SVG INTERACTIVE */}
            <div className="relative flex min-h-[440px] flex-1 items-center justify-center overflow-hidden rounded-[2rem] border border-white/10 bg-[radial-gradient(circle_at_center,_rgba(15,23,42,0.85),_rgba(2,6,23,0.98))] p-2 sm:min-h-[560px] shadow-inner">
              <svg
                ref={boardRef}
                viewBox="-240 -240 480 480"
                className="aspect-square h-full w-full max-h-[720px] select-none touch-none cursor-crosshair"
                onPointerMove={handlePointerMove}
                onPointerDown={handlePointerDown}
                onPointerUp={handlePointerUp}
                onPointerCancel={handlePointerCancel}
                role="img"
                aria-label="Cible de fléchettes interactive"
              >
                <defs>
                  <radialGradient id="boardGlow" cx="50%" cy="50%" r="58%">
                    <stop offset="0%" stopColor="#0f172a" />
                    <stop offset="68%" stopColor="#020617" />
                    <stop offset="100%" stopColor="#000000" />
                  </radialGradient>
                  <radialGradient id="feltGlow" cx="50%" cy="45%" r="55%">
                    <stop offset="0%" stopColor="rgba(255,255,255,0.08)" />
                    <stop offset="100%" stopColor="rgba(255,255,255,0)" />
                  </radialGradient>
                  <filter id="shadow" x="-20%" y="-20%" width="140%" height="140%">
                    <feDropShadow dx="3" dy="5" stdDeviation="4" floodColor="#000" floodOpacity="0.6" />
                  </filter>
                </defs>

                {/* Structure de base de la cible */}
                <circle r="230" fill="url(#boardGlow)" />
                <circle r="186" fill="#111827" stroke="#fbbf24" strokeWidth="2.5" opacity="0.95" filter="url(#shadow)" />
                <circle r="180" fill="url(#feltGlow)" opacity="0.7" />
                <circle r={BOARD_RADIUS} fill="#0b1120" stroke="#cbd5e1" strokeWidth="2" />

                {/* Rendu des 20 secteurs (Simples, Doubles, Triples) */}
                {sectorGeometry.map((sector, index) => {
                  const singleColor = index % 2 === 0 ? "#f8fafc" : "#111827";
                  const ringColor = index % 2 === 0 ? "#dc2626" : "#16a34a"; // Rouge et Vert

                  return (
                    <g key={sector.value}>
                      <path
                        d={sectorPath(OUTER_BULL_RADIUS, TRIPLE_INNER_RADIUS, sector.start, sector.end)}
                        fill={singleColor}
                        stroke="#94a3b8"
                        strokeWidth="0.6"
                      />
                      <path
                        d={sectorPath(TRIPLE_INNER_RADIUS, TRIPLE_OUTER_RADIUS, sector.start, sector.end)}
                        fill={ringColor}
                        stroke="#94a3b8"
                        strokeWidth="0.5"
                      />
                      <path
                        d={sectorPath(TRIPLE_OUTER_RADIUS, DOUBLE_INNER_RADIUS, sector.start, sector.end)}
                        fill={singleColor}
                        stroke="#94a3b8"
                        strokeWidth="0.6"
                      />
                      <path
                        d={sectorPath(DOUBLE_INNER_RADIUS, BOARD_RADIUS, sector.start, sector.end)}
                        fill={ringColor}
                        stroke="#94a3b8"
                        strokeWidth="0.5"
                      />
                    </g>
                  );
                })}

                {/* Bullseye central */}
                <circle r={OUTER_BULL_RADIUS} fill="#16a34a" stroke="#cbd5e1" strokeWidth="1.2" />
                <circle r={INNER_BULL_RADIUS} fill="#dc2626" stroke="#f8fafc" strokeWidth="1.2" />

                {/* Filets d'araignée métalliques (Spider) */}
                <circle r={TRIPLE_INNER_RADIUS} fill="none" stroke="rgba(255,255,255,0.3)" strokeWidth="1" />
                <circle r={TRIPLE_OUTER_RADIUS} fill="none" stroke="rgba(255,255,255,0.3)" strokeWidth="1" />
                <circle r={DOUBLE_INNER_RADIUS} fill="none" stroke="rgba(255,255,255,0.3)" strokeWidth="1" />
                <circle r={BOARD_RADIUS} fill="none" stroke="rgba(255,255,255,0.35)" strokeWidth="1.2" />

                {/* Surbrillance de la zone actuellement visée */}
                {highlightOverlay}

                {/* Chiffres tout autour de la cible */}
                {sectorGeometry.map((sector, index) => {
                  const labelFill = index % 2 === 0 ? "#fef3c7" : "#fde68a";
                  return (
                    <text
                      key={`${sector.value}-label`}
                      x={sector.numberPosition.x}
                      y={sector.numberPosition.y}
                      fill={labelFill}
                      fontSize="18"
                      fontWeight="900"
                      textAnchor="middle"
                      dominantBaseline="middle"
                      stroke="#020617"
                      strokeWidth="2.5"
                      paintOrder="stroke"
                      style={{ letterSpacing: "0.03em" }}
                    >
                      {sector.value}
                    </text>
                  );
                })}

                <circle r="210" fill="none" stroke="rgba(255,255,255,0.12)" strokeWidth="2" />

                {/* Fléchettes plantées dans la cible avec animations de tremblement */}
                {boardDarts.map((dart) => (
                  <g key={dart.id} transform={`translate(${dart.x} ${dart.y}) rotate(${dart.rotation})`} className="pointer-events-none" filter="url(#shadow)">
                    <DartGlyph color={dart.color} wobble={dart.fresh} />
                  </g>
                ))}

                {/* Fléchette en plein vol */}
                {flight && flightPose ? (
                  <g
                    transform={`translate(${flightPose.x} ${flightPose.y}) rotate(${flightPose.angle}) scale(${flightPose.scale})`}
                    className="pointer-events-none"
                    filter="url(#shadow)"
                  >
                    <DartGlyph color={flight.color} />
                  </g>
                ) : null}

                {/* Viseur de ciblage (Reticle) */}
                <g transform={`translate(${aim.x} ${aim.y})`} className="pointer-events-none reticle-pulse">
                  <circle r={12 + chargePower * 0.02} fill="none" stroke={reticleColor} strokeWidth="2.2" opacity="0.95" />
                  <circle r="25" fill="none" stroke="rgba(56,189,248,0.85)" strokeWidth="1.2" strokeDasharray="6 5" />
                  <path d="M -18 0 H 18" stroke={reticleColor} strokeWidth="1.8" strokeLinecap="round" />
                  <path d="M 0 -18 V 18" stroke={reticleColor} strokeWidth="1.8" strokeLinecap="round" />
                  <circle r="3" fill={reticleColor} />
                </g>
              </svg>

              {/* Écran de Victoire */}
              {winner !== null ? (
                <div className="absolute inset-0 flex items-center justify-center bg-slate-950/75 p-6 backdrop-blur-sm z-20">
                  <div className="rounded-[2.5rem] border-2 border-emerald-400 bg-gradient-to-b from-slate-900 to-emerald-950 px-10 py-8 text-center shadow-2xl max-w-md animate-bounce">
                    <p className="text-xs font-bold uppercase tracking-[0.3em] text-emerald-300">Manche terminée</p>
                    <h3 className="mt-2 text-4xl font-black text-white">{PLAYER_NAMES[winner]} GAGNE !</h3>
                    <p className="mt-3 text-sm font-medium text-emerald-100">
                      Superbe maîtrise. Prêt à relancer la revanche en 301 ou 501 ?
                    </p>
                    <button
                      type="button"
                      onClick={() => resetGame(mode)}
                      className="mt-6 w-full rounded-2xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black py-4 px-6 text-base transition shadow-lg shadow-emerald-500/30 cursor-pointer"
                    >
                      Jouer la Revanche 🎯
                    </button>
                  </div>
                </div>
              ) : null}
            </div>

            {/* PIED DE PAGE : RÈGLES / ASTUCES PHYSIQUES */}
            <div className="mt-4 grid gap-4 lg:grid-cols-3">
              <div className="rounded-2xl border border-white/10 bg-slate-950/60 p-4 shadow-inner">
                <h4 className="text-xs font-bold uppercase tracking-[0.2em] text-cyan-300 flex items-center gap-2">
                  <span>🎯 Le Lancer et la Force</span>
                </h4>
                <p className="mt-2 text-xs text-slate-300 leading-relaxed font-medium">
                  Maintenez le clic ou le doigt sur la cible pour armer le bras. Relâchez impérativement autour de <strong className="text-white font-bold">72%</strong>. Un lancer trop fort ou trop faible fera dévier la fléchette de son objectif !
                </p>
              </div>

              <div className="rounded-2xl border border-white/10 bg-slate-950/60 p-4 shadow-inner">
                <h4 className="text-xs font-bold uppercase tracking-[0.2em] text-amber-300 flex items-center gap-2">
                  <span>🏆 Règle de Fermeture (Double Sortie)</span>
                </h4>
                <p className="mt-2 text-xs text-slate-300 leading-relaxed font-medium">
                  Pour atteindre exactement 0 point et gagner, votre dernière fléchette doit obligatoirement atterrir dans l'anneau extérieur <strong className="text-white font-bold">Double</strong> ou dans la <strong className="text-white font-bold">Bulle centrale (50 pts)</strong>.
                </p>
              </div>

              <div className="rounded-2xl border border-white/10 bg-slate-950/60 p-4 shadow-inner">
                <h4 className="text-xs font-bold uppercase tracking-[0.2em] text-emerald-300 flex items-center gap-2">
                  <span>✨ Crédits et Conception</span>
                </h4>
                <p className="mt-2 text-xs text-slate-300 leading-relaxed font-medium">
                  Jeu de précision développé et conçu avec passion par <strong className="text-cyan-200">Hylst - Geoffroy en collaboration avec l'IA</strong>. Immersif avec déviation liée à la puissance et animations d'impact. Graphismes générés par IA.
                </p>
              </div>
            </div>
          </section>
        </div>
      </div>

      {/* MODAL ONBOARDING / TUTORIEL INTERACTIF */}
      {showOnboarding ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/85 p-4 sm:p-6 backdrop-blur-md">
          <div className="relative w-full max-w-2xl rounded-[2.5rem] border border-cyan-500/40 bg-gradient-to-b from-slate-900 via-slate-900 to-slate-950 p-6 sm:p-8 shadow-2xl text-slate-200 flex flex-col max-h-[90vh]">
            
            {/* Header modal */}
            <div className="flex items-center justify-between border-b border-white/10 pb-4">
              <div>
                <span className="inline-block rounded-full bg-cyan-400/20 px-3 py-1 text-[11px] font-bold uppercase tracking-[0.25em] text-cyan-300 border border-cyan-400/30">
                  Bienvenue dans l'Arène
                </span>
                <h2 className="mt-1 text-2xl sm:text-3xl font-black text-white">Guide Rapide</h2>
              </div>
              <button
                type="button"
                onClick={() => {
                  soundManager.playClick();
                  setShowOnboarding(false);
                }}
                className="rounded-full bg-white/10 p-2 text-slate-300 hover:bg-white/20 hover:text-white transition cursor-pointer"
                title="Fermer"
              >
                <svg className="h-6 w-6" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
                  <path d="M18 6L6 18M6 6l12 12" />
                </svg>
              </button>
            </div>

            {/* Corps modal scrollable */}
            <div className="my-6 space-y-6 overflow-y-auto pr-2 text-sm sm:text-base leading-relaxed flex-1 font-medium">
              
              {/* Point 1 : Visée et Tir */}
              <div className="flex items-start gap-4 bg-white/5 p-4 rounded-2xl border border-white/5">
                <div className="flex h-12 w-12 flex-shrink-0 items-center justify-center rounded-2xl bg-cyan-400 text-slate-950 font-black text-xl shadow-md">
                  1
                </div>
                <div>
                  <h3 className="font-extrabold text-white sm:text-lg">Viser et Doser la Force</h3>
                  <p className="mt-1 text-slate-300">
                    Déplacez votre pointeur sur la cible. <strong>Maintenez le clic ou le doigt appuyé</strong> pour faire monter la jauge de force, puis <strong>relâchez-le lorsque la jauge est à 72%</strong> (dans la zone idéale) pour un tir droit et parfait !
                  </p>
                </div>
              </div>

              {/* Point 2 : Le score et les zones */}
              <div className="flex items-start gap-4 bg-white/5 p-4 rounded-2xl border border-white/5">
                <div className="flex h-12 w-12 flex-shrink-0 items-center justify-center rounded-2xl bg-amber-400 text-slate-950 font-black text-xl shadow-md">
                  2
                </div>
                <div>
                  <h3 className="font-extrabold text-white sm:text-lg">Comprendre les Zones de la Cible</h3>
                  <p className="mt-1 text-slate-300">
                    Chaque volée comporte 3 fléchettes. L'anneau extérieur double les points (<strong>Double</strong>), l'anneau intermédiaire les triple (<strong>Triple</strong>, le T20 rapporte 60 pts). Au centre, la bulle verte vaut 25 pts et la rouge 50 pts (<strong>Dans le mille</strong>).
                  </p>
                </div>
              </div>

              {/* Point 3 : Les règles de fin */}
              <div className="flex items-start gap-4 bg-white/5 p-4 rounded-2xl border border-white/5">
                <div className="flex h-12 w-12 flex-shrink-0 items-center justify-center rounded-2xl bg-emerald-400 text-slate-950 font-black text-xl shadow-md">
                  3
                </div>
                <div>
                  <h3 className="font-extrabold text-white sm:text-lg">La Règle de Fermeture (Double Sortie)</h3>
                  <p className="mt-1 text-slate-300">
                    Pour remporter un match de 301 ou 501, votre score final doit tomber <strong>exactement à 0</strong> ET votre ultime fléchette doit atterrir dans un <strong>segment Double</strong> ou dans la <strong>bulle centrale</strong>. Un dépassement de points annule votre volée.
                  </p>
                </div>
              </div>

              {/* Point 4 : Son et Crédits */}
              <div className="flex items-start gap-4 bg-white/5 p-4 rounded-2xl border border-white/5">
                <div className="flex h-12 w-12 flex-shrink-0 items-center justify-center rounded-2xl bg-rose-400 text-slate-950 font-black text-xl shadow-md">
                  4
                </div>
                <div>
                  <h3 className="font-extrabold text-white sm:text-lg">Musique & Ambiance</h3>
                  <p className="mt-1 text-slate-300">
                    Une musique d'ambiance et des effets sonores réactifs accompagnent chacun de vos tirs. Vous pouvez les activer/désactiver à tout moment via la barre supérieure. Jeu créé par <span className="text-cyan-300 font-bold">Hylst - Geoffroy</span>.
                  </p>
                </div>
              </div>

            </div>

            {/* Footer modal : bouton pour jouer */}
            <div className="pt-2">
              <button
                type="button"
                onClick={() => {
                  soundManager.playClick();
                  setShowOnboarding(false);
                }}
                className="w-full rounded-2xl bg-cyan-400 hover:bg-cyan-300 text-slate-950 font-black py-4 px-6 text-lg transition shadow-lg shadow-cyan-400/25 cursor-pointer flex items-center justify-center gap-2"
              >
                <span>🚀 Entrer au pas de tir et Commencer !</span>
              </button>
            </div>

          </div>
        </div>
      ) : null}

    </div>
  );
}
