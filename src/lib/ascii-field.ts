/**
 * Shape-aware ASCII field, inspired by:
 * https://alexharri.com/blog/ascii-rendering
 *
 * Samples 6 regions per cell and picks the character whose
 * precomputed shape vector is nearest — so edges stay sharp.
 */

const CHARSET =
  " .'`^\",:;Il!i><~+_-?][}{1)(|\\/tfjrxnuvczXYUJCLQ0OZmwqpdbkhao*#MW&8%B@$";

const CELL_W = 10;
const CELL_H = 18;
const TARGET_FPS = 18;
const FRAME_MS = 1000 / TARGET_FPS;

/** Six sampling points in cell-local [0,1] space (staggered 2×3). */
const SAMPLE_POINTS: Array<[number, number]> = [
  [0.28, 0.22],
  [0.72, 0.18],
  [0.28, 0.5],
  [0.72, 0.5],
  [0.28, 0.82],
  [0.72, 0.78],
];

type CharEntry = { ch: string; shape: Float32Array };

function luminance(r: number, g: number, b: number): number {
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
}

function dist2(a: Float32Array, b: Float32Array): number {
  let sum = 0;
  for (let i = 0; i < a.length; i++) {
    const d = a[i]! - b[i]!;
    sum += d * d;
  }
  return sum;
}

function buildCharset(): CharEntry[] {
  const measure = document.createElement("canvas");
  measure.width = CELL_W;
  measure.height = CELL_H;
  const mctx = measure.getContext("2d", { willReadFrequently: true });
  if (!mctx) return [];

  mctx.font = `bold ${CELL_H}px ui-monospace, "SF Mono", Menlo, Consolas, monospace`;
  mctx.textBaseline = "top";
  mctx.textAlign = "left";

  const raw: Array<{ ch: string; shape: Float32Array }> = [];

  for (const ch of CHARSET) {
    mctx.fillStyle = "#000";
    mctx.fillRect(0, 0, CELL_W, CELL_H);
    mctx.fillStyle = "#fff";
    mctx.fillText(ch, 0, 0);

    const { data } = mctx.getImageData(0, 0, CELL_W, CELL_H);
    const shape = new Float32Array(SAMPLE_POINTS.length);

    for (let s = 0; s < SAMPLE_POINTS.length; s++) {
      const [nx, ny] = SAMPLE_POINTS[s]!;
      const cx = nx * CELL_W;
      const cy = ny * CELL_H;
      const radius = Math.min(CELL_W, CELL_H) * 0.22;
      let hit = 0;
      let total = 0;

      for (let y = 0; y < CELL_H; y++) {
        for (let x = 0; x < CELL_W; x++) {
          const dx = x + 0.5 - cx;
          const dy = y + 0.5 - cy;
          if (dx * dx + dy * dy > radius * radius) continue;
          total++;
          const i = (y * CELL_W + x) * 4;
          if (data[i]! > 128) hit++;
        }
      }

      shape[s] = total > 0 ? hit / total : 0;
    }

    raw.push({ ch, shape });
  }

  const max = new Float32Array(SAMPLE_POINTS.length);
  for (const { shape } of raw) {
    for (let i = 0; i < shape.length; i++) {
      if (shape[i]! > max[i]!) max[i] = shape[i]!;
    }
  }

  return raw.map(({ ch, shape }) => {
    const normalized = new Float32Array(shape.length);
    for (let i = 0; i < shape.length; i++) {
      normalized[i] = max[i]! > 0 ? shape[i]! / max[i]! : 0;
    }
    return { ch, shape: normalized };
  });
}

function nearestChar(chars: CharEntry[], sample: Float32Array): string {
  let best = chars[0]!.ch;
  let bestD = Infinity;
  for (const entry of chars) {
    const d = dist2(entry.shape, sample);
    if (d < bestD) {
      bestD = d;
      best = entry.ch;
    }
  }
  return best;
}

/**
 * Crescent geometry from public/duskworks-mark.svg:
 * main circle (128,128) r=71.68, cut by circle (71.68,184.32) r=71.68.
 */
const MARK_VIEW = 256;
const MARK_R = 71.68;
const MARK_CUT_X = 71.68 - 128; // -56.32
const MARK_CUT_Y = 184.32 - 128; // +56.32

/** Brand crescent scene — crisp edges so shape-aware ASCII can lock on. */
function paintScene(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  t: number,
): void {
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, w, h);

  const cx = w * (0.66 + Math.sin(t * 0.12) * 0.02);
  const cy = h * (0.46 + Math.cos(t * 0.1) * 0.025);
  const scale = (Math.min(w, h) * 0.72) / MARK_VIEW;
  const r = MARK_R * scale;
  const cutX = MARK_CUT_X * scale;
  const cutY = MARK_CUT_Y * scale;

  // Soft halo behind the mark
  const glowR = r * 2.1;
  const glow = ctx.createRadialGradient(cx, cy, r * 0.2, cx, cy, glowR);
  glow.addColorStop(0, "rgba(255,255,255,0.22)");
  glow.addColorStop(0.45, "rgba(255,255,255,0.06)");
  glow.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, w, h);

  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(Math.sin(t * 0.08) * 0.06);

  // Even-odd fill of two equal circles = the mark crescent
  ctx.fillStyle = "#fff";
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.arc(cutX, cutY, r, 0, Math.PI * 2);
  ctx.fill("evenodd");

  ctx.restore();
}

export function mountAsciiField(canvas: HTMLCanvasElement): () => void {
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const chars = buildCharset();
  if (chars.length === 0) return () => {};

  const ctx = canvas.getContext("2d");
  if (!ctx) return () => {};

  const scene = document.createElement("canvas");
  const sceneCtx = scene.getContext("2d", { willReadFrequently: true });
  if (!sceneCtx) return () => {};

  const sample = new Float32Array(SAMPLE_POINTS.length);
  let raf = 0;
  let running = true;
  let start = performance.now();
  let lastFrame = 0;

  const resize = () => {
    const rect = canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.max(1, Math.floor(rect.width * dpr));
    canvas.height = Math.max(1, Math.floor(rect.height * dpr));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const cols = Math.max(1, Math.ceil(rect.width / CELL_W));
    const rows = Math.max(1, Math.ceil(rect.height / CELL_H));
    scene.width = cols * CELL_W;
    scene.height = rows * CELL_H;

    return { cols, rows, width: rect.width, height: rect.height };
  };

  let grid = resize();

  const drawFrame = (t: number) => {
    paintScene(sceneCtx, scene.width, scene.height, t);
    const { data } = sceneCtx.getImageData(0, 0, scene.width, scene.height);

    ctx.clearRect(0, 0, grid.width, grid.height);
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, grid.width, grid.height);
    ctx.font = `${CELL_H}px ui-monospace, "SF Mono", Menlo, Consolas, monospace`;
    ctx.textBaseline = "top";
    ctx.textAlign = "left";
    ctx.fillStyle = "rgba(237, 237, 237, 0.72)";

    for (let row = 0; row < grid.rows; row++) {
      let line = "";
      for (let col = 0; col < grid.cols; col++) {
        for (let s = 0; s < SAMPLE_POINTS.length; s++) {
          const [nx, ny] = SAMPLE_POINTS[s]!;
          const x = Math.min(scene.width - 1, Math.floor((col + nx) * CELL_W));
          const y = Math.min(scene.height - 1, Math.floor((row + ny) * CELL_H));
          const i = (y * scene.width + x) * 4;
          sample[s] = luminance(data[i]!, data[i + 1]!, data[i + 2]!);
        }
        line += nearestChar(chars, sample);
      }
      ctx.fillText(line, 0, row * CELL_H);
    }
  };

  const loop = (now: number) => {
    if (!running) return;
    raf = requestAnimationFrame(loop);
    if (now - lastFrame < FRAME_MS) return;
    lastFrame = now;
    drawFrame((now - start) / 1000);
  };

  const onResize = () => {
    grid = resize();
    if (reduced) drawFrame(0);
  };

  const io = new IntersectionObserver(
    ([entry]) => {
      const visible = entry?.isIntersecting ?? false;
      if (visible && !running) {
        running = true;
        start = performance.now();
        if (!reduced) raf = requestAnimationFrame(loop);
      } else if (!visible && running) {
        running = false;
        cancelAnimationFrame(raf);
      }
    },
    { threshold: 0.05 },
  );
  io.observe(canvas);

  window.addEventListener("resize", onResize);

  if (reduced) {
    drawFrame(0);
  } else {
    raf = requestAnimationFrame(loop);
  }

  return () => {
    running = false;
    cancelAnimationFrame(raf);
    io.disconnect();
    window.removeEventListener("resize", onResize);
  };
}
