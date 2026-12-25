/**
 * Canopy's trees: deterministic, grown once per feed from its id.
 *
 * A tree is grown by space colonisation (branches reach for points scattered
 * through the crown), so its bare skeleton is as true as its full crown. All
 * coordinates are tree units: the foot of the trunk is 0,0, y goes up as
 * negative numbers, and the crown tops out near -100. The component scales the
 * whole thing with one transform, so a resize never regrows anything.
 *
 * Leaves come in LEAF_BANDS groups of equal size. Band i falls when usage
 * reaches 100 * (i + 1) / LEAF_BANDS, so the crown is the remaining allowance
 * and bare branches mean the limit. Each band also has a few leaves that lie on
 * the ground once it has fallen.
 *
 * No imports, so the generator can also run outside the app.
 */

export const TREE_SPECIES = ["oak", "willow", "poplar", "umbrella", "birch", "maple", "larch", "cedar"] as const;
export type TreeSpecies = (typeof TREE_SPECIES)[number];

/** Known feeds keep a fixed species, so a provider is always the same kind of tree. */
const SPECIES_BY_ID: Readonly<Record<string, TreeSpecies>> = {
  claude: "oak",
  "claude-fable": "willow",
  codex: "poplar",
  "grok-sub": "umbrella",
  cursor: "maple",
  openai: "birch",
  opencode: "cedar",
  antigravity: "larch",
  "antigravity-3p": "birch",
  anthropic: "maple",
  grok: "cedar",
  kimi: "birch",
  "kimi-api": "poplar",
  zai: "larch",
};

export const LEAF_BANDS = 20;
/** Leaf tones, in drawing order: shaded, middle, sunlit. The wood is drawn after the shaded leaves. */
export const LEAF_TONES = 3;

export type Tree = {
  species: TreeSpecies;
  /** One filled outline: trunk, branches and twigs, each tapering. */
  wood: string;
  /** `leaves[tone][band]`: a path of leaf shapes, or "" when the band has none in that tone. */
  leaves: string[][];
  /** `litter[band]`: that band's leaves on the ground. */
  litter: string[];
  /** Half the crown's width and its height, tree units. */
  half: number;
  height: number;
  leafCount: number;
};

/** FNV-1a: a stable 32-bit hash of an id. */
export function hashId(id: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < id.length; i += 1) h = Math.imul(h ^ id.charCodeAt(i), 0x01000193) >>> 0;
  return h >>> 0;
}

/** mulberry32: a small seeded generator, uniform in [0, 1). */
export function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The part of a seed that names the feed: a detail tree's `id#2` is the same species as `id`. */
export function speciesFor(id: string): TreeSpecies {
  const base = id.split("#")[0];
  return SPECIES_BY_ID[base] ?? TREE_SPECIES[hashId(base) % TREE_SPECIES.length];
}

type Habit = {
  /** Crown width over tree height, at its natural spread. */
  spread: number;
  /** Height of the crown's lowest leaves, 0-100. */
  base: number;
  /** Half-width of the crown at `t` (0 bottom, 1 top), 0-1. */
  profile: (t: number) => number;
  /** Clump radius in units and its flatness (height over width). */
  clump: number;
  flat: number;
  clumps: number;
  /** How far up the crown the trunk runs as a leader, 0-1. */
  leader: number;
  /** Sideways wander of the trunk, units. */
  bend: number;
  leaf: { length: number; width: number };
  /** Trunk thickness multiplier. */
  girth: number;
  /** How steeply limbs climb away from the trunk: 1 reaches up, 0 straight out, below 0 droops. */
  climb: number;
  /** Share of the leaves that hang on strands. */
  weep?: number;
};

const arch = (t: number, at: number, foot: number) =>
  t < at ? foot + (1 - foot) * Math.sin((t / at) * (Math.PI / 2)) : Math.sqrt(Math.max(0, 1 - ((t - at) / (1 - at)) ** 2));

const HABITS: Record<TreeSpecies, Habit> = {
  oak: { spread: 1.14, base: 25, profile: (t) => arch(t, 0.36, 0.62), clump: 14, flat: 0.72, clumps: 17, leader: 0.25, bend: 3, leaf: { length: 4.3, width: 2.7 }, girth: 1.5, climb: 0.45 },
  willow: { spread: 1.08, base: 44, profile: (t) => arch(t, 0.3, 0.7), clump: 13, flat: 0.7, clumps: 13, leader: 0.12, bend: 4, leaf: { length: 5, width: 1.5 }, girth: 1.35, climb: 0.7, weep: 0.68 },
  poplar: { spread: 0.36, base: 11, profile: (t) => arch(t, 0.42, 0.5) ** 0.9, clump: 8, flat: 1.4, clumps: 18, leader: 0.92, bend: 1.2, leaf: { length: 3.7, width: 2.4 }, girth: 1, climb: 1.9 },
  umbrella: { spread: 1.34, base: 62, profile: (t) => arch(t, 0.22, 0.86), clump: 13, flat: 0.44, clumps: 16, leader: 0.02, bend: 5, leaf: { length: 3.7, width: 1.9 }, girth: 1.2, climb: 0.75 },
  birch: { spread: 0.6, base: 24, profile: (t) => arch(t, 0.34, 0.45), clump: 9.5, flat: 0.85, clumps: 16, leader: 0.88, bend: 4, leaf: { length: 3.1, width: 2.1 }, girth: 0.75, climb: 1.2 },
  maple: { spread: 0.88, base: 24, profile: (t) => arch(t, 0.45, 0.5), clump: 12.5, flat: 0.9, clumps: 17, leader: 0.35, bend: 2, leaf: { length: 4.5, width: 3.4 }, girth: 1.2, climb: 0.9 },
  larch: { spread: 0.68, base: 11, profile: (t) => 0.08 + 0.92 * (1 - t) ** 0.85, clump: 10.5, flat: 0.36, clumps: 23, leader: 0.98, bend: 0.8, leaf: { length: 3.7, width: 1.5 }, girth: 1, climb: -0.15 },
  cedar: { spread: 1.12, base: 34, profile: (t) => arch(t, 0.2, 0.8) ** 0.8, clump: 15, flat: 0.3, clumps: 10, leader: 0.8, bend: 8, leaf: { length: 3.6, width: 1.7 }, girth: 1.3, climb: 0.35 },
};

type P = { x: number; y: number };
type Clump = P & { rx: number; ry: number };
type Node = P & { parent: number; r: number; kids: number[] };

const n1 = (v: number) => {
  const s = (Math.round(v * 10) / 10).toString();
  return s === "-0" ? "0" : s;
};

/** One leaf: a pointed oval from its stem at `x,y`, `length` long at `angle`. */
function leafPath(x: number, y: number, angle: number, length: number, width: number): string {
  const dx = Math.cos(angle) * length;
  const dy = Math.sin(angle) * length;
  const px = -Math.sin(angle) * width;
  const py = Math.cos(angle) * width;
  return `M${n1(x)} ${n1(y)}q${n1(dx * 0.45 + px)} ${n1(dy * 0.45 + py)} ${n1(dx)} ${n1(dy)}q${n1(-dx * 0.55 - px)} ${n1(-dy * 0.55 - py)} ${n1(-dx)} ${n1(-dy)}`;
}

/** Clumps of foliage spread evenly through the crown's outline. */
function crownClumps(h: Habit, half: number, rand: () => number): Clump[] {
  const out: Clump[] = [];
  const tall = 100 - h.base;
  const reach = Math.min(h.clump, half * 0.62);
  for (let i = 0; i < h.clumps; i += 1) {
    let best: Clump | null = null;
    let bestD = -1;
    for (let k = 0; k < 24; k += 1) {
      const t = rand();
      const rx = reach * (0.82 + rand() * 0.36);
      const ry = rx * h.flat;
      const y = -(h.base + ry + t * (tall - 2 * ry));
      const at = (-y - h.base) / tall;
      const w = Math.max(0, half * h.profile(at) - rx * 0.8);
      const x = (rand() * 2 - 1) * w;
      let d = Infinity;
      for (const c of out) d = Math.min(d, Math.hypot((x - c.x) / 1, (y - c.y) / Math.max(0.45, h.flat)));
      if (d > bestD) {
        bestD = d;
        best = { x, y, rx, ry };
      }
    }
    if (best) out.push(best);
  }
  return out;
}

function pointIn(c: Clump, rand: () => number): P {
  const a = rand() * Math.PI * 2;
  const r = Math.sqrt(rand());
  return { x: c.x + Math.cos(a) * r * c.rx, y: c.y + Math.sin(a) * r * c.ry };
}

const STEP = 1.8;
const REACH = 24;
const KILL = 2.7;

/** Trunk first, then branches that grow toward the points until each is reached. */
function growWood(h: Habit, points: P[], rand: () => number): Node[] {
  const nodes: Node[] = [{ x: 0, y: 0, parent: -1, r: 0, kids: [] }];
  const add = (x: number, y: number, parent: number) => {
    nodes.push({ x, y, parent, r: 0, kids: [] });
    nodes[parent].kids.push(nodes.length - 1);
  };
  const top = h.base + (100 - h.base) * h.leader * 0.94;
  const phase = rand() * Math.PI * 2;
  const turn = 0.7 + rand() * 0.6;
  const steps = Math.max(4, Math.round(top / STEP));
  for (let i = 1; i <= steps; i += 1) {
    const v = i / steps;
    const x = h.bend * (Math.sin(phase + v * Math.PI * turn * 1.4) - Math.sin(phase)) * Math.min(1, v * 1.6);
    add(x, -top * v, nodes.length - 1);
  }
  const near = points.map(() => ({ i: -1, d: Infinity }));
  const alive = points.map(() => true);
  let from = Math.max(1, Math.floor((h.base * 0.72) / STEP));
  for (let round = 0; round < 90; round += 1) {
    const pull = new Map<number, P>();
    for (let p = 0; p < points.length; p += 1) {
      if (!alive[p]) continue;
      const best = near[p];
      for (let i = from; i < nodes.length; i += 1) {
        // A limb would rather leave the wood below its point than beside it, by `climb`.
        const dx = points[p].x - nodes[i].x;
        const up = nodes[i].y - points[p].y;
        const straight = Math.hypot(dx, up);
        const off = up - h.climb * Math.abs(dx);
        const d = straight < KILL ? straight : straight * 0.62 + 0.38 * Math.hypot(dx, off < 0 ? off * 1.8 : off);
        if (d < best.d) {
          best.d = d;
          best.i = i;
        }
      }
      if (best.d < KILL) {
        alive[p] = false;
        continue;
      }
      if (best.d > REACH && round > 12) continue;
      const n = nodes[best.i];
      const len = Math.hypot(points[p].x - n.x, points[p].y - n.y) || 1;
      const sum = pull.get(best.i) ?? { x: 0, y: 0 };
      sum.x += (points[p].x - n.x) / len;
      sum.y += (points[p].y - n.y) / len;
      pull.set(best.i, sum);
    }
    if (pull.size === 0) break;
    from = nodes.length;
    for (const [i, sum] of pull) {
      const n = nodes[i];
      if (n.kids.length >= 3) continue;
      const q = n.parent >= 0 ? nodes[n.parent] : { x: n.x, y: n.y + 1 };
      // A branch keeps some of its heading, so it bends instead of kinking.
      const len = Math.hypot(sum.x, sum.y) || 1;
      const hl = Math.hypot(n.x - q.x, n.y - q.y) || 1;
      const vx = sum.x / len + (0.55 * (n.x - q.x)) / hl + (rand() - 0.5) * 0.35;
      const vy = sum.y / len + (0.55 * (n.y - q.y)) / hl + (rand() - 0.5) * 0.35;
      const vl = Math.hypot(vx, vy) || 1;
      const x = n.x + (vx / vl) * STEP;
      const y = n.y + (vy / vl) * STEP;
      // A point no limb can close on would sprout the same twig for ever.
      if (n.kids.some((k) => Math.hypot(nodes[k].x - x, nodes[k].y - y) < STEP * 0.5)) continue;
      add(x, y, i);
    }
    if (nodes.length === from) break;
    if (nodes.length > 1400) break;
  }
  return nodes;
}

const TWIG = 0.22;
const PIPE = 2.3;

/** Branch thickness by the pipe rule: a limb is as thick as everything it carries. */
function thicken(nodes: Node[], girth: number) {
  for (let i = nodes.length - 1; i >= 0; i -= 1) {
    const n = nodes[i];
    if (n.kids.length === 0) n.r = TWIG;
    else n.r = Math.max(TWIG, n.kids.reduce((s, k) => s + nodes[k].r ** PIPE, 0) ** (1 / PIPE));
  }
  const foot = nodes[0].r || 1;
  for (const n of nodes) {
    n.r *= 1 + (girth - 1) * Math.min(1, n.r / foot);
    // The trunk flares where it meets the ground.
    if (-n.y < 9) n.r *= 1 + 0.75 * (1 + n.y / 9) ** 2;
  }
}

/** Every limb as a tapering outline, all wound the same way so one fill joins them. */
function woodPath(nodes: Node[]): string {
  const parts: string[] = [];
  const starts: number[] = [0];
  while (starts.length) {
    const start = starts.pop() as number;
    const chain: number[] = nodes[start].parent >= 0 ? [nodes[start].parent, start] : [start];
    let at = start;
    while (nodes[at].kids.length) {
      const kids = nodes[at].kids;
      let next = kids[0];
      for (const k of kids) if (nodes[k].r > nodes[next].r) next = k;
      for (const k of kids) if (k !== next) starts.push(k);
      chain.push(next);
      at = next;
    }
    if (chain.length < 2) continue;
    const left: string[] = [];
    const right: string[] = [];
    // Every second node is enough for a smooth limb and halves the path.
    const kept = chain.filter((_, i) => i === 0 || i === chain.length - 1 || i % 2 === 1);
    kept.forEach((id, i) => {
      const a = nodes[kept[Math.max(0, i - 1)]];
      const b = nodes[kept[Math.min(kept.length - 1, i + 1)]];
      const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
      // A side limb leaves its parent at its own thickness, not the parent's.
      const r = i === 0 && kept.length > 1 && id !== start ? nodes[kept[1]].r * 1.15 : nodes[id].r;
      const nx = (-(b.y - a.y) / len) * r;
      const ny = ((b.x - a.x) / len) * r;
      const n = nodes[id];
      left.push(`${n2(n.x + nx)} ${n2(n.y + ny)}`);
      right.push(`${n2(n.x - nx)} ${n2(n.y - ny)}`);
    });
    parts.push(`M${left.join("L")}L${right.reverse().join("L")}Z`);
  }
  return parts.join("");
}
const n2 = (v: number) => {
  const s = (Math.round(v * 100) / 100).toString();
  return s === "-0" ? "0" : s;
};

/**
 * Grows the tree for `seed` (a feed id, or `id#2` for its second window).
 * `aspect` is the crown's room, width over height; a narrow column gets a
 * slimmer tree. `light` is where the sun stands, -1 left to 1 right.
 */
export function growTree(seed: string, aspect: number, leafCount: number, light: number): Tree {
  const species = speciesFor(seed);
  const h = HABITS[species];
  const rand = seeded(hashId(seed));
  const half = Math.max(12, Math.min(h.spread, Math.max(0.3, aspect)) * 50);
  const clumps = crownClumps(h, half, rand);
  const area = clumps.map((c) => c.rx * c.ry);
  const total = area.reduce((a, b) => a + b, 0);
  const pick = () => {
    let r = rand() * total;
    for (let i = 0; i < clumps.length; i += 1) {
      r -= area[i];
      if (r <= 0) return i;
    }
    return clumps.length - 1;
  };

  const points = Array.from({ length: 330 }, () => pointIn(clumps[pick()], rand));
  const nodes = growWood(h, points, rand);

  // Fewer leaves are drawn larger, so a small tree still fills its crown.
  const fine = Math.sqrt(480 / leafCount);
  type Leaf = { x: number; y: number; angle: number; length: number; width: number; tone: number; order: number };
  const leaves: Leaf[] = [];
  const lx = light * 0.75;
  const ly = -Math.sqrt(1 - lx * lx);
  const bias = clumps.map(() => rand());
  const place = (x: number, y: number, clump: number, angle: number) => {
    const c = clumps[clump];
    const lit = ((x - c.x) / c.rx) * lx * 0.55 + ((y - c.y) / c.ry) * ly * 0.75 + (x / half) * lx * 0.5 + (rand() - 0.5) * 0.55;
    const size = (0.8 + rand() * 0.45) * fine;
    leaves.push({ x, y, angle, length: h.leaf.length * size, width: h.leaf.width * size, tone: lit, order: rand() * 0.72 + bias[clump] * 0.28 });
  };

  const strands: P[][] = [];
  if (h.weep) {
    // Hanging strands from the crown's outer twigs, each a chain of leaves.
    const tips = nodes.filter((n, i) => i > 6 && n.kids.length === 0);
    const count = Math.min(tips.length, 58);
    for (let i = 0; i < count; i += 1) {
      const tip = tips[Math.floor((i * tips.length) / count)];
      const outward = Math.min(1, Math.abs(tip.x) / half);
      const drop = Math.min(-tip.y - 7 - rand() * 10, 16 + outward * 34 + rand() * 10);
      if (drop < 6) continue;
      const strand: P[] = [];
      const lean = Math.sign(tip.x || 1) * (1 + rand() * 3);
      for (let d = 0; d <= drop; d += 2.6) strand.push({ x: tip.x + lean * Math.sin((d / drop) * 1.8), y: tip.y + d });
      strands.push(strand);
    }
  }
  const hung = strands.reduce((s, q) => s + q.length, 0);
  const onStrands = h.weep && hung ? Math.round(leafCount * h.weep) : 0;
  for (let i = 0; i < onStrands; i += 1) {
    const s = strands[Math.floor(rand() * strands.length)];
    const p = s[Math.floor(rand() * s.length)];
    let clump = 0;
    for (let k = 1; k < clumps.length; k += 1) if (Math.abs(clumps[k].x - s[0].x) < Math.abs(clumps[clump].x - s[0].x)) clump = k;
    place(p.x + (rand() - 0.5) * 1.6, p.y, clump, Math.PI / 2 + (rand() - 0.5) * 1.1);
    leaves[leaves.length - 1].tone = (p.x / half) * lx * 0.6 - ((p.y - s[0].y) / 50) * 0.8 + (rand() - 0.4) * 0.9;
  }
  for (let i = onStrands; i < leafCount; i += 1) {
    const k = pick();
    const p = pointIn(clumps[k], rand);
    const c = clumps[k];
    const out = Math.atan2((p.y - c.y) / c.ry, (p.x - c.x) / c.rx);
    place(p.x, p.y, k, out + (rand() - 0.5) * 1.8);
  }

  // Tones by rank, so every tree has the same balance of shade and light.
  const byTone = [...leaves].sort((a, b) => a.tone - b.tone);
  byTone.forEach((l, i) => {
    const q = i / byTone.length;
    l.tone = q < 0.34 ? 0 : q < 0.76 ? 1 : 2;
    // Leaves in the shade are drawn larger, so they close the crown into one mass.
    if (l.tone === 0) {
      l.length *= 1.22;
      l.width *= 1.3;
    }
  });
  const byOrder = [...leaves].sort((a, b) => a.order - b.order);
  const paths = Array.from({ length: LEAF_TONES }, () => Array.from({ length: LEAF_BANDS }, () => [] as string[]));
  const litter = Array.from({ length: LEAF_BANDS }, () => [] as string[]);
  byOrder.forEach((l, i) => {
    const band = Math.min(LEAF_BANDS - 1, Math.floor((i * LEAF_BANDS) / byOrder.length));
    paths[l.tone][band].push(leafPath(l.x - Math.cos(l.angle) * l.length * 0.5, l.y - Math.sin(l.angle) * l.length * 0.5, l.angle, l.length, l.width));
    // A third of them stay in sight on the ground.
    if (i % 3 === 0) {
      const x = l.x * 0.9 + (rand() - 0.5) * half * 0.9;
      litter[band].push(leafPath(x, 0.4 - rand() * 1.8, (rand() - 0.5) * 0.7 + (rand() < 0.5 ? Math.PI : 0), l.length * 0.72, l.width * 0.5));
    }
  });

  thicken(nodes, h.girth);
  let wood = woodPath(nodes);
  for (const s of strands) {
    const kept = s.filter((_, i) => i % 3 === 0 || i === s.length - 1);
    const down = kept.map((p, i) => `${n2(p.x - 0.22 * (1 - i / kept.length))} ${n2(p.y)}`);
    const up = kept.map((p, i) => `${n2(p.x + 0.22 * (1 - i / kept.length))} ${n2(p.y)}`).reverse();
    wood += `M${up.join("L")}L${down.join("L")}Z`;
  }
  return {
    species,
    wood,
    leaves: paths.map((tone) => tone.map((band) => band.join(""))),
    litter: litter.map((band) => band.join("")),
    half,
    height: 100,
    leafCount: leaves.length,
  };
}

/** Whether leaf band `band` is still on the tree at `p` percent used. */
export function bandUp(band: number, p: number): boolean {
  return p < (100 * (band + 1)) / LEAF_BANDS;
}
