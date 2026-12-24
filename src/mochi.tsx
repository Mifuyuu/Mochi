import { type ReactNode, useEffect, useRef, useState } from "react";

const BODY = "M32 10C48 10 60 21 60 37C60 50 52 54 32 54C12 54 4 50 4 37C4 21 16 10 32 10Z";
const HIDDEN = "mochi-hidden";

/** The mark in `assets/logo.svg`: a mochi folded like an envelope. */
export function Logo({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 64 64" className={className} aria-hidden>
      <mask id="fold">
        <path fill="#fff" d="M0 0H64V64H0Z" />
        <path
          d="M2 20L26 38Q32 42 38 38L62 20"
          fill="none"
          stroke="#000"
          strokeWidth="4.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </mask>
      <path fill="currentColor" mask="url(#fold)" d={BODY} />
    </svg>
  );
}

/** Mochi, with words and what to do below. Its eyes follow the pointer, and it can be poked. */
export function Mochi({ asleep = false, children }: { asleep?: boolean; children?: ReactNode }) {
  const [hidden, setHidden] = useState(() => localStorage.getItem(HIDDEN) !== null);
  const [woken, setWoken] = useState(0);
  const eyes = useRef<SVGGElement>(null);
  const body = useRef<SVGGElement>(null);
  const sleeping = asleep && woken === 0;

  useEffect(() => {
    if (hidden || sleeping) return;
    const look = (event: PointerEvent) => {
      const at = body.current?.getBoundingClientRect();
      if (!at || !eyes.current) return;
      const x = event.clientX - (at.left + at.width / 2);
      const y = event.clientY - (at.top + at.height / 2);
      const far = Math.max(Math.hypot(x, y), 120);
      eyes.current.style.transform = `translate(${(x / far) * 3.5}px, ${(y / far) * 3}px)`;
    };
    window.addEventListener("pointermove", look);
    return () => window.removeEventListener("pointermove", look);
  }, [hidden, sleeping]);

  // Poked awake, it falls asleep again.
  useEffect(() => {
    if (woken === 0) return;
    const timer = setTimeout(() => setWoken(0), 4000);
    return () => clearTimeout(timer);
  }, [woken]);

  const poke = () => {
    setWoken((times) => times + 1);
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    body.current?.animate(
      ["1, 1", "1.18, 0.74", "0.9, 1.14", "1.07, 0.94", "0.98, 1.02", "1, 1"].map((scale) => ({
        transform: `scale(${scale})`,
      })),
      { duration: 620, easing: "ease-out" },
    );
  };
  const toggle = () => {
    if (hidden) localStorage.removeItem(HIDDEN);
    else localStorage.setItem(HIDDEN, "1");
    setHidden(!hidden);
  };

  return (
    <div className="group flex h-full flex-col items-center justify-center gap-4 p-8 text-center">
      {!hidden && (
        <button
          type="button"
          onClick={poke}
          aria-label={sleeping ? "Mochi, asleep" : "Mochi"}
          className="rounded-3xl outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          <svg viewBox="-4 -6 80 64" className="h-32 overflow-visible" aria-hidden>
            <defs>
              <radialGradient id="mochi-ground">
                <stop stopColor="#7a4a1e" stopOpacity="0.38" />
                <stop offset="1" stopColor="#7a4a1e" stopOpacity="0" />
              </radialGradient>
              {/* Darker towards the edge, as soft round things are. */}
              <radialGradient id="mochi-dough" cx="0.42" cy="0.3" r="0.8">
                <stop stopColor="#fffaec" />
                <stop offset="0.45" stopColor="#fff0cd" />
                <stop offset="0.8" stopColor="#fbdca3" />
                <stop offset="1" stopColor="#eebf7c" />
              </radialGradient>
              <radialGradient id="mochi-light">
                <stop stopColor="#fff" stopOpacity="0.95" />
                <stop offset="1" stopColor="#fff" stopOpacity="0" />
              </radialGradient>
            </defs>
            <ellipse cx="32" cy="54.5" rx="31" ry="4.5" fill="url(#mochi-ground)" />
            <g ref={body} style={{ transformOrigin: "32px 54px" }}>
              <path d={BODY} fill="url(#mochi-dough)" />
              <ellipse cx="22" cy="20" rx="12" ry="6.5" transform="rotate(-28 22 20)" fill="url(#mochi-light)" />
              <g
                ref={eyes}
                className="mochi-eyes"
                stroke="#5a3820"
                fill="none"
                strokeWidth="2.2"
                strokeLinecap="round"
              >
                {sleeping ? (
                  <path d="M17 33.5q3.5 3 7 0M40 33.5q3.5 3 7 0" />
                ) : (
                  <path strokeWidth="6" d="M20.5 33v.6M43.5 33v.6" />
                )}
                <path d="M27.5 38q2.25 3 4.5 0q2.25 3 4.5 0" />
              </g>
            </g>
            {sleeping && (
              <g className="fill-muted-foreground font-semibold">
                <text x="57" y="12" fontSize="9" className="mochi-z">
                  z
                </text>
                <text x="64" y="2" fontSize="12" className="mochi-z" style={{ animationDelay: "0.5s" }}>
                  z
                </text>
              </g>
            )}
          </svg>
        </button>
      )}
      {children}
      <button
        type="button"
        onClick={toggle}
        className="rounded text-xs text-muted-foreground opacity-0 outline-none group-hover:opacity-100 focus-visible:opacity-100 focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        {hidden ? "Show Mochi" : "Hide Mochi"}
      </button>
    </div>
  );
}
