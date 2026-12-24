import { type ReactNode, useEffect, useRef, useState } from "react";

import { cn } from "./lib/utils";
import { melt, squeak } from "./sound";

const BODY = "M32 10C48 10 60 21 60 37C60 50 52 54 32 54C12 54 4 50 4 37C4 21 16 10 32 10Z";
/** The same curves as in `BODY`, so that one can turn into the other. */
const RESTING = "M32 15C49 15 62 25 62 39C62 51 53 54 32 54C11 54 2 51 2 39C2 25 15 15 32 15Z";
const PUDDLE = "M32 35C45 35 51 42 61 46C76 52 68 55 32 55C-4 55 -12 52 3 46C13 42 19 35 32 35Z";
/** Around 0,0. */
const SPIRAL = "M0 0a1 1 0 0 1 2 0a2 2 0 0 1-4 0a3 3 0 0 1 6 0a4 4 0 0 1-8 0";
/** Milliseconds between two pictures of its sleep, which is slow enough to look smooth. */
const STEP = 66;
/** Pokes in a row that melt it. */
const TOO_MANY = 5;
const HIDDEN = "mochi-hidden";

export const isHidden = () => localStorage.getItem(HIDDEN) !== null;
export const hide = (hidden: boolean) =>
  hidden ? localStorage.setItem(HIDDEN, "1") : localStorage.removeItem(HIDDEN);

const still = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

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

/** Mochi, with words and what to do below. Its eyes follow the pointer, and it can be poked, but not too often. */
export function Mochi({ asleep = false, children }: { asleep?: boolean; children?: ReactNode }) {
  // It is changed in Settings, where Mochi is not shown.
  const [hidden] = useState(isHidden);
  const [woken, setWoken] = useState(0);
  const eyes = useRef<SVGGElement>(null);
  const body = useRef<SVGGElement>(null);
  const sleeping = asleep && woken === 0;
  const melted = woken >= TOO_MANY;
  const shape = melted ? PUDDLE : sleeping ? RESTING : BODY;

  useEffect(() => {
    if (hidden || sleeping || melted) return;
    const look = (event: PointerEvent) => {
      const at = body.current?.getBoundingClientRect();
      if (!at || !eyes.current) return;
      const x = event.clientX - (at.left + at.width / 2);
      const y = event.clientY - (at.top + at.height / 2);
      const far = Math.max(Math.hypot(x, y), 120);
      eyes.current.style.transform = `translate(${(x / far) * 3.5}px, ${(y / far) * 3}px)`;
    };
    window.addEventListener("pointermove", look);
    return () => {
      window.removeEventListener("pointermove", look);
      eyes.current?.style.removeProperty("transform");
    };
  }, [hidden, sleeping, melted]);

  useEffect(() => {
    const asleep = body.current;
    if (!sleeping || !asleep || still()) return;
    // Not `transform`, which a poke uses at the same time.
    const breath = asleep.animate(
      [
        { scale: "1 1", easing: "ease-in-out" },
        { scale: "0.985 1.05", offset: 0.45 },
        { scale: "0.985 1.05", offset: 0.55, easing: "ease-in-out" },
        { scale: "1 1" },
      ],
      { duration: 4200, iterations: Infinity },
    );
    // At the full rate of the screen this took a third of a processor core, for as long as it slept.
    const all = asleep.ownerSVGElement!.getAnimations({ subtree: true });
    const endless = all.filter((one) => one.effect?.getTiming().iterations === Infinity);
    for (const one of endless) one.pause();
    let time = 0;
    const timer = setInterval(() => {
      // It holds still while the user works in another program.
      if (!document.hasFocus()) return;
      time += STEP;
      for (const one of endless) one.currentTime = time;
    }, STEP);
    return () => {
      clearInterval(timer);
      const { scale } = getComputedStyle(asleep);
      breath.cancel();
      asleep.animate({ scale: [scale, "1 1"] }, { duration: 400, easing: "ease-out" });
    };
  }, [sleeping, hidden]);

  // Left alone, it falls asleep again, or gets back into shape.
  useEffect(() => {
    if (woken === 0) return;
    const timer = setTimeout(() => {
      setWoken(0);
      if (melted) wobble();
    }, 4000);
    return () => clearTimeout(timer);
  }, [woken, melted]);

  const wobble = () => {
    if (still()) return;
    body.current?.animate(
      ["1, 1", "1.18, 0.74", "0.9, 1.14", "1.07, 0.94", "0.98, 1.02", "1, 1"].map((scale) => ({
        transform: `scale(${scale})`,
      })),
      { duration: 620, easing: "ease-out" },
    );
  };
  const poke = () => {
    setWoken((times) => times + 1);
    if (woken + 1 === TOO_MANY) melt();
    else squeak();
    wobble();
  };

  return (
    <div className="flex h-full flex-col items-center justify-center gap-4 p-8 text-center">
      {!hidden && (
        <button
          type="button"
          // The mouse does not focus it, or a frame would show with the next key. Tab still does.
          onMouseDown={(event) => event.preventDefault()}
          onClick={poke}
          aria-label={sleeping ? "Mochi, asleep" : melted ? "Mochi, dizzy" : "Mochi"}
          className="rounded-3xl outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          <svg viewBox="-4 -6 80 64" className={cn("mochi h-32 overflow-visible", sleeping && "mochi-asleep")} aria-hidden>
            <clipPath id="mochi-body">
              <path d={shape} />
            </clipPath>
            <ellipse cx="32" cy="54.5" rx={melted ? 40 : 29} ry="3.2" fill="#b98a55" opacity="0.25" />
            <g ref={body} className="mochi-body">
              {/* Room around it. Without, its edge shows as a thin line while it moves. */}
              <path d="M-24 -18H88V82H-24Z" fill="transparent" pointerEvents="none" />
              {/* Flat colors only: the body in its shade, and the same shape in the light. */}
              <g clipPath="url(#mochi-body)">
                <path d={shape} fill="#fbdca4" />
                <path d={shape} fill="#fff0cf" transform="translate(-2.5 -4.5)" />
              </g>
              <path d={shape} fill="none" stroke="#dba663" strokeWidth="1.6" />
              <path
                d={
                  melted
                    ? "M6.5 47.8q3.5-1.2 6.5-3.2"
                    : sleeping
                      ? "M11.5 28.5q3.4-5.6 9.8-7.6"
                      : "M13 24.5q3.2-6 9.5-8.3"
                }
                fill="none"
                stroke="#fff"
                strokeWidth="2.6"
                strokeLinecap="round"
              />
              <g style={{ transform: `translateY(${melted ? 11.5 : sleeping ? 3 : 0}px)` }}>
                <g
                  ref={eyes}
                  className="mochi-eyes"
                  stroke="#5a3820"
                  fill="none"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                >
                  {melted ? (
                    [20.5, 43.5].map((x) => (
                      <g key={x} transform={`translate(${x} 33)`} strokeWidth="1.3">
                        <path d={SPIRAL} className="mochi-dizzy" />
                      </g>
                    ))
                  ) : (
                    // They close slowly, as one form turns into the other.
                    <path
                      strokeWidth={sleeping ? 2.2 : 6}
                      d={sleeping ? "M17 33.5q3.5 3 7 0M40 33.5q3.5 3 7 0" : "M20.5 33q0 .3 0 .6M43.5 33q0 .3 0 .6"}
                    />
                  )}
                  <path
                    d={
                      melted
                        ? "M27 38.5q1.25-2 2.5 0t2.5 0t2.5 0t2.5 0"
                        : sleeping
                          ? "M29 38.5q1.5 1.8 3 0q1.5 1.8 3 0"
                          : "M27.5 38q2.25 3 4.5 0q2.25 3 4.5 0"
                    }
                  />
                </g>
              </g>
            </g>
            {sleeping && (
              <g className="fill-muted-foreground font-semibold" fontSize="11">
                {[0, 1, 2].map((n) => (
                  <text
                    key={n}
                    x="52"
                    y="14"
                    className="mochi-z"
                    style={{
                      transform: `translate(${n * 6}px, ${n * -9}px) scale(${0.7 + n * 0.25})`,
                      animationDelay: `${1 + n * 1.4}s`,
                    }}
                  >
                    z
                  </text>
                ))}
              </g>
            )}
          </svg>
        </button>
      )}
      {children}
    </div>
  );
}
