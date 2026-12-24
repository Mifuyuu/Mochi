const root = document.documentElement;
const isDark = () => matchMedia("(prefers-color-scheme: dark)").matches;
const DURATION = 1400;
/** The colors of mochi fillings: strawberry, yuzu, matcha, soda and taro. */
const COLORS = [
  [255, 176, 192],
  [255, 221, 140],
  [196, 226, 170],
  [166, 214, 236],
  [206, 182, 242],
] as const;
/** The band is so soft that few pixels do. The browser smooths them when it makes them larger. */
const WIDTH = 160;
const HEIGHT = 100;

/** Paints the band where its edge is `front` window heights from where it came. `time` goes from 0 to 1. */
function paint(canvas: CanvasRenderingContext2D, dark: boolean, front: number, time: number) {
  const image = canvas.createImageData(WIDTH, HEIGHT);
  const strength = 0.88 * Math.min(1, time / 0.1, (1 - time) / 0.2);
  for (let y = 0, at = 0; y < HEIGHT; y++) {
    const way = dark ? 1 - y / (HEIGHT - 1) : y / (HEIGHT - 1);
    for (let x = 0; x < WIDTH; x++, at += 4) {
      const across = x / (WIDTH - 1);
      const waves = 0.05 * Math.sin(across * 5 + time * 5) + 0.03 * Math.sin(across * 11 - time * 7 + 1);
      const behind = front * Math.sqrt(1 - ((across - 0.5) / 1.2) ** 2) + waves - way;
      const flow = 0.16 * Math.sin(way * 5 + across * 4 + time * 4) + 0.1 * Math.sin(across * 9 - way * 3 - time * 5);
      const hue = (behind * 1.1 + across * 0.45 + flow + time + 9) * COLORS.length * 0.7;
      const from = COLORS[Math.floor(hue) % COLORS.length]!;
      const to = COLORS[Math.ceil(hue) % COLORS.length]!;
      for (let i = 0; i < 3; i++) image.data[at + i] = from[i]! + (to[i]! - from[i]!) * (hue % 1);
      image.data[at + 3] = 255 * strength * Math.exp(-((behind / (behind > 0 ? 0.36 : 0.17)) ** 2));
    }
  }
  canvas.putImageData(image, 0, 0);
}

/**
 * Lets a band of light go over the window while `change` gives it another theme: up into the dark,
 * down into the light. `to` says whether it will be dark, if that is known. Fails if `change` does.
 */
export async function sweep(change: () => Promise<unknown>, to?: boolean) {
  const was = isDark();
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  // Safari has transitions since 18.
  if (still || to === was || !document.startViewTransition || document.querySelector(".sweep")) return change();
  const band = document.createElement("canvas");
  band.className = "sweep";
  band.width = WIDTH;
  band.height = HEIGHT;
  const canvas = band.getContext("2d")!;
  const move = (time: number) => {
    // From just outside the window until all of the band has left it.
    const front = -0.35 + 2.3 * (0.5 - Math.cos(Math.PI * time) / 2);
    root.style.setProperty("--front", String(Math.max(front, 0.001)));
    root.style.setProperty("--clear", `${Math.max(0, 1 - 0.3 / Math.max(front, 0.001)) * 100}%`);
    paint(canvas, !was, front, time);
  };
  root.style.setProperty("--from", was ? "0%" : "100%");
  move(0);
  root.classList.add("sweeping");
  const transition = document.startViewTransition(async () => {
    await change();
    // The page hears of it a little later. It is not drawn meanwhile, so there is no event either.
    for (let i = 0; i < 30 && isDark() === was; i++) await new Promise((done) => setTimeout(done, 10));
    if (isDark() === was) transition.skipTransition();
    else document.body.append(band);
  });
  let going = true;
  transition.ready.then(
    () => {
      const start = performance.now();
      const next = () => {
        if (!going) return;
        move(Math.min(1, (performance.now() - start) / DURATION));
        requestAnimationFrame(next);
      };
      next();
    },
    // Such as in a hidden window. The theme changes all the same.
    () => {},
  );
  try {
    await transition.finished;
  } finally {
    going = false;
    band.remove();
    root.classList.remove("sweeping");
  }
}
