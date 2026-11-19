/**
 * Educational diagram: the nine centers — name + function — and how energy
 * moves through the channels to the Throat, colored by circuitry.
 *
 * Everything factual comes from Kaycee's own synced library (.cache/chunks.json):
 *   - each center's Type ("Pressure", "Motor", "Awareness", "Identity",
 *     "Manifestation") from the HD Centers database
 *   - each channel's Circuit from the HD Channels database, back-filled from the
 *     HD Circuits database where the channel row leaves it blank
 * The bodygraph itself is the branded design=delphi SVG, blanked of all
 * activations so it reads as a teaching template rather than someone's chart.
 *
 * Flow direction rule (deterministic, no guessing): the Throat is the only
 * center that manifests, so every channel points at the endpoint that is closer
 * to the Throat, measured in hops across the 36-channel graph. Where both ends
 * are the same number of hops away, the lower center on the page feeds the
 * higher one. See FLOW_OVERRIDE below to correct any single channel by hand.
 *
 * Outputs (~/Desktop/Mandala Renderer Output/Educational/):
 *   Bodygraph - Energy Flow.html        interactive: circuit toggles, motion, skins
 *   Bodygraph - Energy Flow (Night).png/.svg
 *   Bodygraph - Energy Flow (Paper).png/.svg
 *
 * Zero LLM cost. One mybodygraph call the first time (the blank template is
 * then cached at .cache/blank-bodygraph.svg); ENERGY_REFETCH=1 to refresh it.
 *
 * Run:  npx tsx scripts/energy-flow-diagram.ts            # the teaching diagram
 *       npx tsx scripts/energy-flow-diagram.ts bryan      # that client's own chart
 */

import { gzipSync, gunzipSync } from "node:zlib";
import { config as loadEnv } from "dotenv";
loadEnv({ path: ".env.local", override: true });

import { randomBytes } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { Script } from "node:vm";
import type { SupabaseClient } from "@supabase/supabase-js";
import { join } from "node:path";

import { CHANNELS } from "@/lib/hd/channels";
import { CENTER_GATES, centerOf, type Center } from "@/lib/hd/gate-center";
import { loadLibraryChunks } from "@/lib/hd/chunks-source";
import { cacheDir, cacheRoot, tryMkdir } from "@/lib/cache-dir";
import { recordOps } from "@/lib/ops/record";
import { chartByToken, briefFromRecord, reliabilityForChart } from "@/lib/hd/chart-record";
import { type Cycles } from "@/lib/chart/cycles";
import { cyclesFor } from "@/lib/hd/cycles-node";
import { designMomentFor } from "@/lib/hd/return-chart";
import {
  reliabilityOf, settled, unsettledChannels, unsettledCenters, unsettledGates,
  centreField, NEEDS_EXACT, VARIABLE_FIELDS, type Reliability,
} from "@/lib/hd/time-accuracy";
import { longitudeOf, GATE_RANGES, GATE_ARC_DEGREES, LINE_ARC_DEGREES } from "@/lib/hd/gate-longitude";
import type { CenterName, Chart } from "@/lib/chart/types";
import { gateName } from "@/lib/hd/gate-names";
import { buildVariableHeader, type VariableName } from "@/lib/chart/variables";
import variablesLookup from "@/lib/chart/variables-lookup.json";

/** One variable's line in pieces, each piece keyed to its row in Kaycee's HD
 *  Variable Components database, so every designation can carry its own Delphi
 *  Basic. Same words, same order as buildVariableHeader. Kaycee, 2026-09-13: "I
 *  would like all of those designations to be clickable with the delphi basic
 *  info." A piece with no key is punctuation. */
function variableParts(key: string, colorNumber: number, toneNumber: number, arrow: "left" | "right") {
  const L = variablesLookup as unknown as {
    bodyToneNames: string[]; mindToneNames: string[];
    modeLabels: Record<string, { left: string; right: string }>;
    byVariable: Record<string, { colorNumber: number; colorName: string; leftSubVariant: string | null;
      rightSubVariant: string | null; transference: string | null; distraction: string | null }[]>;
  };
  const variable = key.charAt(0).toUpperCase() + key.slice(1);
  const shown = variable === "Determination" ? "Digestion" : variable;
  const body = variable === "Determination" || variable === "Environment";
  const c = L.byVariable[variable]?.find((x) => x.colorNumber === colorNumber);
  if (!c) return [];
  const side = arrow === "left" ? "Left" : "Right";
  const sub = arrow === "left" ? c.leftSubVariant : c.rightSubVariant;
  const parts: { text: string; key?: string }[] = [
    { text: `Color ${colorNumber}: ${c.colorName}`, key: `${shown}|Color|${colorNumber}` },
    { text: ", " },
    { text: `${side} Arrow`, key: `${shown}|Arrow Mode|${arrow === "left" ? 1 : 2}` },
    { text: " | " },
    { text: L.modeLabels[variable]?.[arrow] ?? "", key: `${shown}|Arrow Mode|${arrow === "left" ? 1 : 2}` },
  ];
  if (sub) parts.push({ text: ": " }, { text: sub, key: `${shown}|${side} Variant|${colorNumber}` });
  const tone = (body ? L.bodyToneNames : L.mindToneNames)[toneNumber - 1];
  parts.push({ text: ", " }, { text: `Tone ${toneNumber}: ${tone}`, key: `${body ? "Body" : "Mind"}|Tone|${toneNumber}` });
  const extra = variable === "Motivation" ? ["Transference", c.transference]
    : variable === "Perspective" ? ["Distraction", c.distraction] : null;
  if (extra && extra[1]) {
    const other = L.byVariable[variable].find((x) => x.colorName === extra[1]);
    // its own text, not the color's: Transference and Distraction mean something
    // different from having that color. Kaycee, 2026-09-13: "Definitely need their own text."
    parts.push({ text: `, ${extra[0]}: ` }, { text: extra[1], key: other ? `${shown}|${extra[0]}|${other.colorNumber}` : undefined });
  }
  return parts;
}

/** The same pieces as rows for the control panel: what each designation is,
 *  and its value. */
function variableRows(parts: { text: string; key?: string }[]) {
  const keyed = parts.filter((p) => p.key);
  const rows: { label: string; value: string; key: string }[] = [];
  for (const p of keyed) {
    const [, comp] = p.key!.split("|");
    const m = p.text.match(/^(Color|Tone) (\d+): (.+)$/);
    if (m) { rows.push({ label: m[1], value: `${m[2]} \u00b7 ${m[3]}`, key: p.key! }); continue; }
    if (comp === "Arrow Mode") {
      const prev = rows.find((r) => r.key === p.key);
      if (prev) prev.value = `${prev.value} \u00b7 ${p.text}`;
      else rows.push({ label: "Arrow", value: p.text.replace(/ Arrow$/, ""), key: p.key! });
      continue;
    }
    if (comp === "Left Variant" || comp === "Right Variant") { rows.push({ label: "Variant", value: p.text, key: p.key! }); continue; }
  }
  // Transference or Distraction: the last keyed Color piece after a label
  const i = parts.findIndex((p) => /Transference|Distraction/.test(p.text));
  if (i > -1 && parts[i + 1]?.key) {
    rows.push({ label: parts[i].text.replace(/[,:\s]/g, ""), value: parts[i + 1].text, key: parts[i + 1].key! });
  }
  return rows;
}
import { loadLibraryNames } from "@/lib/hd/library-names";
import { renderFullMandala } from "@/lib/render/mandala";
import { getAstro, locate, type AstroChart } from "@/lib/astro";
import { buildWorldData, type WorldData } from "@/lib/world";
import { enrichChart, crossAspects, SIGN_RULER, HOUSE_RULER, rulerLabel,
  type ChartExtras } from "@/lib/astro-extras";
import { HOUSES, HOUSES_INTRO } from "@/lib/hd/houses";
import { renderWheel, renderHouseLayer, GLYPH as ASTRO_GLYPH } from "./astro-wheel";
import { getConnectionChart } from "@/lib/hd/relationship";
import type { ChartSide, Planet } from "@/lib/render/mandala.types";
import { getChart, getTimezoneForLocation } from "@/lib/mybodygraph";
import { CLIENTS, clientFromSlug, clientOutputDir, type ClientBrief, placeForLookup } from "./client-roster";
import { loadDayRead, type DayRead } from "@/lib/transit/reads";
import { castSkyAt } from "@/lib/transit/sky";

// ── palettes ────────────────────────────────────────────────────────────────
// Circuit colors: saturated, they carry the moving light.
// One colour family per circuit group, so a glance says which family a channel
// belongs to before it says which circuit. Kaycee, 2026-09-13: "make all of the
// individual circuitry some shade of blue". Individual blues, Collective greens,
// Tribal warm orange and red, Integration purple.
const CIRCUITS = [
  { id: "ind-knowing",  name: "Individual: Knowing",                group: "Individual",  color: "#3d7fe0" },
  { id: "ind-centering",name: "Individual: Centering",              group: "Individual",  color: "#8ec0ff" },
  { id: "col-logic",    name: "Collective: Understanding (Logic)",  group: "Collective",  color: "#2fa35f" },
  { id: "col-abstract", name: "Collective: Sensing (Abstract)",     group: "Collective",  color: "#9ad88a" },
  { id: "tri-ego",      name: "Tribal: Ego",                        group: "Tribal",      color: "#ff9f1c" },
  { id: "tri-defense",  name: "Tribal: Defense",                    group: "Tribal",      color: "#ef4b4b" },
  { id: "integration",  name: "Integration",                        group: "Integration", color: "#a77ee0" },
] as const;
type CircuitId = (typeof CIRCUITS)[number]["id"];

// Center function colors: pastel, they only tint the center and label chip.
const FUNCTIONS: Record<string, string> = {
  Pressure: "#cbb8f0",
  Motor: "#f3a9a2",
  Awareness: "#a5dbe6",
  Identity: "#f0dca6",
  Manifestation: "#e7bff0",
};
const FUNCTION_ORDER = ["Pressure", "Motor", "Awareness", "Identity", "Manifestation"];

// Per-channel direction override, e.g. { "26-44": 44 } to make gate 44's end the
// source. Empty by default; the rule in the header decides everything.
const FLOW_OVERRIDE: Record<string, number> = {};

/**
 * The provider names centres as "splenic center", "solar plexus center". The
 * page keys them as "spleen", "solar-plexus". One translation, in one place, so
 * a connection's centres line up with the drawing.
 */
function centerKeyFromName(name: string): Center | null {
  const t = String(name).toLowerCase().replace(/\s*center(s)?$/, "").trim();
  const map: Record<string, Center> = {
    head: "head", ajna: "ajna", throat: "throat", g: "g", "self": "g",
    heart: "heart", ego: "heart", will: "heart",
    splenic: "spleen", spleen: "spleen",
    sacral: "sacral", "solar plexus": "solar-plexus", emotional: "solar-plexus",
    root: "root",
  };
  return map[t] ?? null;
}

// Center -> the short name the panel's rows use.
const CENTER_LABEL: Record<Center, string> = {
  head: "Head",
  ajna: "Ajna",
  throat: "Throat",
  g: "G",
  heart: "Heart",
  spleen: "Spleen",
  sacral: "Sacral",
  "solar-plexus": "Solar Plexus",
  root: "Root",
};

// An undefined centre is white on the branded bodygraph.
const OPEN_CENTER_FILL = "#ffffff";

const CENTER_SVG_ID: Record<Center, string> = {
  head: "head-center",
  ajna: "ajna-center",
  throat: "throat-center",
  g: "g-center",
  heart: "heart-center",
  spleen: "splenic-center",
  sacral: "sacral-center",
  "solar-plexus": "solar-plexus-center",
  root: "root-center",
};

// Center -> the page title Kaycee uses in her HD Centers database.
const CENTER_LIB_TITLE: Record<Center, string> = {
  head: "Head",
  ajna: "Ajna",
  throat: "Throat",
  g: "G (Identity)",
  heart: "Ego (Heart, Will)",
  spleen: "Spleen",
  sacral: "Sacral",
  "solar-plexus": "Solar Plexus (Emotional)",
  root: "Root",
};

// Short display name for the label card (her library title, tightened).
const CENTER_DISPLAY: Record<Center, string> = {
  head: "Head",
  ajna: "Ajna",
  throat: "Throat",
  g: "G / Identity",
  heart: "Ego / Heart",
  spleen: "Spleen",
  sacral: "Sacral",
  "solar-plexus": "Solar Plexus",
  root: "Root",
};

// Which side of the bodygraph each label card sits on.
const LABEL_SIDE: Record<Center, "L" | "R"> = {
  head: "L", ajna: "R", throat: "L", g: "R", spleen: "L",
  heart: "R", sacral: "L", "solar-plexus": "R", root: "L",
};

// ── skins ───────────────────────────────────────────────────────────────────
interface Skin {
  id: string;
  bg: string;          // page / canvas background
  ink: string;         // gate numbers + body text
  muted: string;       // secondary text
  tube: string;        // empty channel interior
  border: string;      // channel + center outlines
  faintBorder: string; // the undefined skeleton behind a real chart
  centerFill: string;  // base center fill, tinted by function on top
  tintAlpha: number;   // how strongly the function color tints a center
  card: string;        // label card background
  cardEdge: string;
}
const PAPER: Skin = {
  id: "paper", bg: "#ffffff", ink: "#1c1a2e", muted: "#6b6790",
  tube: "#f4f2fa", border: "#b8b4d0", centerFill: "#ffffff", tintAlpha: 0.42,
  faintBorder: "#dcd8ea",
  card: "rgba(132,80,149,.06)", cardEdge: "rgba(132,80,149,.22)",
};

// Planetary placement columns, in the order Kaycee's standalone placement
// images use (scripts/export-mandala-pngs.ts). Same order, same glyphs, so the
// tables in here read as the ones she already hands out.
const PLANET_ROWS = [
  "Sun", "Earth", "Moon", "North Node", "South Node", "Mercury", "Venus",
  "Mars", "Jupiter", "Saturn", "Uranus", "Neptune", "Pluto",
] as const;
/**
 * Shown, but never part of the mechanics.
 *
 * Kaycee, 2026-09-12: "I know I've yelled at you about never showing chiron and
 * Lilith, but they do need to be added here." So they appear in the placement
 * columns and among the planets that can be switched off, and nowhere else:
 * they do not light a gate, hang a leg, define a centre, complete a channel or
 * count toward a connection. Every one of those reads from the thirteen.
 */
const PLANET_EXTRAS = ["Chiron", "Lilith"] as const;
const ALL_PLANET_ROWS = [...PLANET_ROWS, ...PLANET_EXTRAS] as const;
const PLANET_GLYPHS: Record<string, string> = {
  Sun: "\u2609", Earth: "\u2295", Moon: "\u263D", "North Node": "\u260A", "South Node": "\u260B",
  Mercury: "\u263F", Venus: "\u2640", Mars: "\u2642", Jupiter: "\u2643", Saturn: "\u2644",
  Uranus: "⛢", Neptune: "\u2646", Pluto: "\u2647",
  Chiron: "\u26B7", Lilith: "\u26B8",
};
const PROFILE_LINES: Record<number, string> = {
  1: "Investigator", 2: "Hermit", 3: "Martyr", 4: "Opportunist", 5: "Heretic", 6: "Role Model",
};
const planetId = (p: string) => p.toLowerCase().replace(/\s+/g, "-");
/** Display name -> the mandala renderer's planet key. */
const MANDALA_PLANET: Record<string, Planet> = {
  Sun: "sun", Earth: "earth", Moon: "moon", "North Node": "north-node",
  "South Node": "south-node", Mercury: "mercury", Venus: "venus", Mars: "mars",
  Jupiter: "jupiter", Saturn: "saturn", Uranus: "uranus", Neptune: "neptune",
  Pluto: "pluto",
};
const DESIGN_RED = "#e06666";
// Solid highlight gold. Kaycee's pick, and the same gold the transit overlay
// uses for client placements, so a lit channel and a client transit read alike.
const HL_GOLD = "#f1c232";

// Kaycee's booking page. Client charts link straight to the individual sessions
// so anyone holding a chart can book without going back through her.
const BOOKING_URL = "https://cal.com/DelphiHumanDesign";
const BOOKING_SESSIONS = [
  { slug: "foundation-session", name: "Foundation Session", meta: "2 hr &middot; $200" },
  { slug: "relationship-session", name: "Relationship Session", meta: "2 hr &middot; $300" },
  { slug: "birth-time-rectification", name: "Birth Time Rectification", meta: "2 hr &middot; $250" },
];

// Drop-In is not for everybody holding a chart. It is hidden from the public
// booking page on purpose, and it is for people who have already sat down with
// her. That reasoning held while only her own roster had charts; the moment a
// stranger could make one from the website it started offering a returning
// client's session to somebody she has never met. Kaycee, 2026-09-10: "I only
// want that to appear for clients of mine who have had a foundation or
// rectification session. Not for basic charts or on the wider booking page."
const DROP_IN = { slug: "drop-in", name: "Drop-In", meta: "30 min &middot; $50" };

/** Whether this chart belongs to somebody who has actually sat down with her. */
function isEstablishedClient(brief: ClientBrief): boolean {
  const tier = (brief as { tier?: string }).tier;
  return !tier || tier === "seed";        // her own roster, built from the CLI
}



const TABLE_W = 132, TABLE_GAP = 22;
const TUBE = 8.7;                       // channel width in the delphi design

// ── canvas layout ──────────────────────────────────────────────────────────
// Two compositions off the same geometry: the teaching diagram keeps its center
// labels and legend, a client chart drops them, runs the bodygraph much larger
// and flanks it with the placement columns.
const BG_W = 400, BG_H = 693;          // the delphi SVG's own viewBox

interface Layout {
  sc: number; tx: number; ty: number; coreW: number; h: number;
  labels: boolean; tables: boolean;
}
function layoutFor(client: boolean, legend: boolean): Layout {
  if (client) {
    const sc = 1.36;
    return { sc, tx: 62, ty: 84, coreW: BG_W * sc + 124, h: 84 + BG_H * sc + (legend ? 190 : 34),
      labels: false, tables: true };
  }
  const sc = 1.06;
  return { sc, tx: 392, ty: 128, coreW: 1180, h: legend ? 1064 : 894, labels: true, tables: false };
}

let LY: Layout = layoutFor(false, true);
let OX = 0;                             // left offset once the tables are in
const toCanvasX = (x: number) => OX + LY.tx + x * LY.sc;
const toCanvasY = (y: number) => LY.ty + y * LY.sc;

// ── tiny SVG geometry (rect / polygon / path bounding boxes) ────────────────
interface BBox { x1: number; y1: number; x2: number; y2: number }
const bboxOfPoints = (pts: [number, number][]): BBox => ({
  x1: Math.min(...pts.map((p) => p[0])), y1: Math.min(...pts.map((p) => p[1])),
  x2: Math.max(...pts.map((p) => p[0])), y2: Math.max(...pts.map((p) => p[1])),
});
const cx = (b: BBox) => (b.x1 + b.x2) / 2;
const cy = (b: BBox) => (b.y1 + b.y2) / 2;

/** Every absolute point a path visits (endpoints and control points). Good
 *  enough for a bounding box; these are straight-edged bodygraph legs. */
function pathPoints(d: string): [number, number][] {
  const toks = d.match(/[a-zA-Z]|-?\d*\.?\d+(?:e[-+]?\d+)?/gi) ?? [];
  const pts: [number, number][] = [];
  let i = 0, cmd = "", x = 0, y = 0, sx = 0, sy = 0;
  const num = () => Number(toks[i++]);
  while (i < toks.length) {
    if (/[a-zA-Z]/.test(toks[i])) { cmd = toks[i++]; }
    const rel = cmd === cmd.toLowerCase();
    const C = cmd.toUpperCase();
    if (C === "Z") { x = sx; y = sy; continue; }
    if (C === "M" || C === "L" || C === "T") {
      const nx = num(), ny = num();
      x = rel ? x + nx : nx; y = rel ? y + ny : ny;
      if (C === "M") { sx = x; sy = y; if (cmd === "M") cmd = "L"; else cmd = "l"; }
      pts.push([x, y]);
    } else if (C === "H") { const nx = num(); x = rel ? x + nx : nx; pts.push([x, y]); }
    else if (C === "V") { const ny = num(); y = rel ? y + ny : ny; pts.push([x, y]); }
    else if (C === "C" || C === "S" || C === "Q" || C === "A") {
      const n = C === "C" ? 6 : C === "S" || C === "Q" ? 4 : 7;
      const v: number[] = [];
      for (let k = 0; k < n; k++) v.push(num());
      if (C === "A") { x = rel ? x + v[5] : v[5]; y = rel ? y + v[6] : v[6]; pts.push([x, y]); }
      else {
        for (let k = 0; k + 1 < v.length; k += 2) {
          const px = rel ? x + v[k] : v[k], py = rel ? y + v[k + 1] : v[k + 1];
          pts.push([px, py]);
        }
        x = rel ? x + v[n - 2] : v[n - 2]; y = rel ? y + v[n - 1] : v[n - 1];
      }
    } else { i++; }
  }
  return pts;
}

interface El { tag: string; attrs: string; raw: string }
function bboxOfEl(el: El): BBox {
  const at = (n: string) => {
    const m = el.attrs.match(new RegExp(`\\b${n}="([^"]*)"`));
    return m ? m[1] : "";
  };
  if (el.tag === "rect") {
    const x = +at("x"), y = +at("y"), w = +at("width"), h = +at("height");
    return { x1: x, y1: y, x2: x + w, y2: y + h };
  }
  if (el.tag === "polygon" || el.tag === "polyline") {
    const n = (at("points").match(/-?\d*\.?\d+/g) ?? []).map(Number);
    const pts: [number, number][] = [];
    for (let i = 0; i + 1 < n.length; i += 2) pts.push([n[i], n[i + 1]]);
    return bboxOfPoints(pts);
  }
  return bboxOfPoints(pathPoints(at("d")));
}

/** Re-emit a shape with our own presentation attributes and no id. */
function reshape(el: El, extra: string): string {
  const keep = ["d", "points", "x", "y", "width", "height", "rx", "ry", "cx", "cy", "r"];
  const kept = keep
    .map((n) => {
      const m = el.attrs.match(new RegExp(`\\b${n}="([^"]*)"`));
      return m ? `${n}="${m[1]}"` : "";
    })
    .filter(Boolean)
    .join(" ");
  return `<${el.tag} ${kept} ${extra}></${el.tag}>`;
}

/** The substring of a <g id="..."> ... matching </g>. */
function groupBody(svg: string, id: string): string | null {
  const open = svg.indexOf(`<g id="${id}"`);
  if (open < 0) return null;
  const start = svg.indexOf(">", open) + 1;
  let depth = 1, i = start;
  const re = /<g\b|<\/g>/g;
  re.lastIndex = start;
  let m: RegExpExecArray | null;
  while ((m = re.exec(svg))) {
    depth += m[0] === "</g>" ? -1 : 1;
    if (depth === 0) { i = m.index; break; }
  }
  return svg.slice(start, i);
}

function elementsIn(body: string, idPrefix: string): Map<string, El> {
  const out = new Map<string, El>();
  const re = new RegExp(`<(rect|polygon|polyline|path)\\s+id="(${idPrefix}[\\d-]*)"([^>]*)>`, "g");
  let m: RegExpExecArray | null;
  while ((m = re.exec(body))) {
    if (!out.has(m[2])) out.set(m[2], { tag: m[1], attrs: m[3], raw: m[0] });
  }
  return out;
}

// ── the branded blank bodygraph ─────────────────────────────────────────────
const BLANK_CACHE = join(cacheRoot(), "blank-bodygraph.svg");

async function blankBodygraph(): Promise<string> {
  if (existsSync(BLANK_CACHE) && !process.env.ENERGY_REFETCH) {
    return readFileSync(BLANK_CACHE, "utf8");
  }
  // Any moment works: every activation is stripped below. Fixed so reruns are
  // byte-identical.
  const chart = await getChart({
    birthDate: "2000-01-01", birthTime: "12:00", timezone: "UTC",
    latitude: 0, longitude: 0, brandedSvg: true,
  });
  const svg = chart.bodygraphSvg ?? chart.chartImageSvg;
  if (!svg || !svg.includes("<svg")) {
    throw new Error("mybodygraph returned no branded SVG (design=delphi). Cannot build the diagram.");
  }
  if (!tryMkdir(cacheRoot())) return svg;
  try {
    writeFileSync(BLANK_CACHE, svg);
  } catch { /* same: caching is a convenience */ }
  return svg;
}

/** Inner markup of the fetched SVG, with every personal activation removed. */
function neutralize(svg: string, skin: Skin, faint = false, active?: Set<number>): string {
  let s = svg.replace(/^[\s\S]*?<svg\b[^>]*>/, "").replace(/<\/svg>\s*$/, "");
  // activated gate legs (both sides) -> empty
  s = s.replace(/(id="(?:personality|design)-[\d-]+"[^>]*?)fill="[^"]*"/g, '$1fill="none"');
  // gate-number highlight discs -> gone
  s = s.replace(/(<path id="_\d+"[^>]*?)fill="[^"]*"/g, '$1fill="none"');
  // channel interiors + outlines + gate numbers -> skin colors
  s = s.replace(/(<path id="channel-back"[^>]*?)fill="[^"]*"/, `$1class="tube" fill="${skin.tube}"`);
  s = s.replace(/(<path id="ChannelBorders"[^>]*?)stroke="[^"]*"/,
    `$1class="edge" stroke="${faint ? skin.faintBorder : skin.border}"`);
  // gate numbers: an activated gate reads in brand purple and bold, the rest
  // step back so the activations carry the eye
  const activeCol = skin.id === "night" ? mix("#845095", "#ffffff", 0.5) : "#845095";
  s = s.replace(/<text\b([^>]*)>([\s\S]*?)<\/text>/g, (_m, attrs: string, inner: string) => {
    const n = Number((inner.replace(/<[^>]*>/g, "").match(/\d+/) ?? [])[0]);
    const on = !!active && !!n && active.has(n);
    const rest = attrs.replace(/\s(?:fill|font-weight|class)="[^"]*"/g, "");
    const col = on ? activeCol : active ? skin.muted : skin.ink;
    return `<text${rest} class="gnum${on ? " act" : ""}"${n ? ` data-gate="${n}"` : ""} ` +
      `fill="${col}"${on ? ' font-weight="600"' : ""}>${inner}</text>`;
  });
  s = s.replace(/font-family:\s*[^;"]+/g, "font-family: Montserrat, system-ui, sans-serif");
  return s;
}

/** The chart as mybodygraph draws it, untouched: personality legs black,
 *  design legs red, defined centers in their own colors. Only the hooks the
 *  page needs are added, so the traditional view stays traditional. */
function tagChart(svg: string): string {
  let s = svg;
  s = s.replace(/font-family:\s*[^;"]+/g, "font-family: Montserrat, system-ui, sans-serif");
  for (const [center, id] of Object.entries(CENTER_SVG_ID) as [Center, string][]) {
    const m = s.match(new RegExp(`<path id="${id}"[^>]*?fill="([^"]*)"`));
    const own = m?.[1] ?? "#ffffff";
    s = s.replace(new RegExp(`<path id="${id}"`),
      `<path class="cshape" data-center="${center}" data-on="${own}" data-off="#ffffff" id="${id}"`);
  }
  // The design encodes the side in the fill, not the id: black is Personality,
  // red is Design, and a gate held on both sides gets the black leg with the
  // red one laid over half of it. Tag them so the toggles can act on a side.
  // `personality-N` is the full-width leg; `design-N` is a half-width overlay
  // drawn on top of it. Only the full one gets the highlight glow, otherwise the
  // overlay's inner edge glows too and reads as a line down the channel.
  s = s.replace(
    /<(rect|polygon|polyline|path)\s+id="(personality|design)-(\d+)[\d-]*"([^>]*?)fill="(#000000|#e06666)"/g,
    (_m, tag: string, which: string, gate: string, rest: string, fill: string) =>
      `<${tag} class="pleg" data-gate="${gate}"${which === "personality" ? ' data-full="1"' : ""} ` +
      `data-fill="${fill === "#e06666" ? "red" : "black"}"${rest}fill="${fill}"`,
  );
  // each channel's own group, so a highlight can outline both legs as one shape
  // rather than stroking each and drawing a seam where they meet
  s = s.replace(/<g id="(_[\d][\d\-]*(?:-G)?)"/g, (m, id: string) => {
    const nums = (id.match(/\d+/g) ?? []).map(Number);
    if (nums.length !== 2) return m;
    return `<g class="chgrp" data-ch="${pairKey(nums[0], nums[1])}" id="${id}"`;
  });

  // the filled disc behind an activated gate number
  s = s.replace(/<path id="_(\d+)"([^>]*?)fill="#000000"/g,
    (_m, gate: string, rest: string) => `<path class="gdisc" data-gate="${gate}"${rest}fill="#000000"`);
  // the gate numbers themselves, so a number can drop back to dark when its
  // disc is hidden
  s = s.replace(/<text\b([^>]*)>([\s\S]*?)<\/text>/g, (_m, attrs: string, inner: string) => {
    const n = (inner.replace(/<[^>]*>/g, "").match(/\d+/) ?? [])[0];
    return `<text${attrs} class="pnum"${n ? ` data-gate="${n}"` : ""}>${inner}</text>`;
  });
  return s;
}

/** The tagged chart without its wrapper, for dropping into the canvas.
 *
 *  Bridge gates get their legs tagged on the way through. A bridge gate is one
 *  the client does NOT carry, so the design leaves its leg unfilled and there is
 *  nothing on the chart to point at. Tagging it means the Bridge gates toggle
 *  can draw the missing half, and the whole channel becomes visible: their leg
 *  in its own colour, the gate they lack in bridge pink. */
/** Tag the legs of gates the client does not carry but which would bridge their
 *  split, so the Bridge gates toggle has something to paint. Shared by the
 *  traditional chart and the small bodygraph at the centre of the mandala. */
function bridgeLegs(tagged: string, bridgeGates: number[]): string {
  let s = tagged;
  for (const g of new Set(bridgeGates)) {
    s = s.replace(new RegExp(`(<text[^>]*class="pnum)(" data-gate="${g}")`),
      (_m, a: string, b: string) => `${a} bnum${b}`);
    s = s.replace(new RegExp(`(<[a-z]+ [^>]*?id="personality-${g}"[^>]*?)fill="[^"]*"`),
      (_m, head: string) => `${head.replace('id="', 'class="bleg" data-gate="' + g + '" id="')}fill="none"`);
  }
  return s;
}

function plainInner(svg: string, bridgeGates: number[] = []): string {
  const s = bridgeLegs(tagChart(svg), bridgeGates);
  return s.replace(/^[\s\S]*?<svg\b[^>]*>/, "").replace(/<\/svg>\s*$/, "");
}

/** Center shapes: skin fill blended with the center's function color, neutral
 *  rim. Centers that do two jobs (Root, Solar Plexus) carry both tints. Each
 *  shape also carries its defined and open looks, so the page can switch a
 *  center as the visible definition changes. */
function paintCenters(
  inner: string, skin: Skin, fn: Record<Center, string[]>, defined?: Set<Center>,
): string {
  let s = inner;
  const grads: string[] = [];
  for (const [center, id] of Object.entries(CENTER_SVG_ID) as [Center, string][]) {
    const tints = fn[center].map((f) => mix(skin.centerFill, FUNCTIONS[f], skin.tintAlpha));
    let onFill = tints[0];
    if (tints.length > 1) {
      const gid = `fn-${center}-${skin.id}`;
      grads.push(
        `<linearGradient id="${gid}" x1="0" y1="0" x2="0.85" y2="1">` +
        tints.map((t, i) => `<stop offset="${Math.round((i / (tints.length - 1)) * 100)}%" stop-color="${t}"></stop>`).join("") +
        `</linearGradient>`,
      );
      onFill = `url(#${gid})`;
    }
    const isOpen = defined ? !defined.has(center) : false;
    const tag = s.match(new RegExp(`<path id="${id}"[^>]*>`));
    if (!tag) throw new Error(`branded SVG has no ${id} shape to paint`);
    const cleaned = tag[0]
      .replace(/\s(?:fill|stroke|stroke-width|fill-opacity|class)="[^"]*"/g, "")
      .replace(/>$/, ` class="cshape${isOpen ? " open" : ""}" data-center="${center}" ` +
        `data-on="${onFill}" data-off="${skin.centerFill}" data-dash="3 3" ` +
        `fill="${isOpen ? skin.centerFill : onFill}" stroke="${skin.border}" stroke-width="1.1"` +
        `${isOpen ? ' stroke-dasharray="3 3"' : ""}>`);
    s = s.replace(tag[0], cleaned);
  }
  return `<defs>${grads.join("")}</defs>${s}`;
}

// ── the day's read, lifted from Kaycee's own transit report ─────────────────
// The morning report already writes a grounded paragraph for every person on
// the roster, followed by the exact completions driving it. Rather than
// generating anything new (which would cost a Claude call per view and say
// something different from what she read at breakfast), the chart page quotes
// that report. The completions list is what makes hovering the prose reliable:
// it names the gates and channels the paragraph is about, so nothing has to be
// guessed out of free text.

/** The sky for one date, cached on disk. A past moment never changes, so it is
 *  cast once and reused for every client and every rebuild after. Kaycee's plan
 *  has unlimited charts, so this is about speed, not money. */
async function skyForDate(date: string, time: string): Promise<{ planet: string; gate: number; line: number; fixingState: string }[]> {
  const dir = cacheDir("transits");
  const file = join(dir, `sky-${date}-${time.replace(":", "")}.json`);
  if (existsSync(file)) {
    try { return JSON.parse(readFileSync(file, "utf8")); } catch { /* fall through and re-cast */ }
  }
  const moment = await castSkyAt(date, time, "UTC");
  const out = moment.positions.map((p) => ({
    planet: p.planet, gate: p.gate, line: p.line, fixingState: p.fixingState,
  }));
  mkdirSync(dir, { recursive: true });
  try {
    writeFileSync(file, JSON.stringify(out));
  } catch { /* a cache miss next time is cheaper than a failed chart */ }
  return out;
}

const shiftDate = (date: string, days: number) => {
  const d = new Date(date + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

// ── transit overlay ─────────────────────────────────────────────────────────
// Kaycee's colours: the client in island teal, today's sky in neutral
// charcoal. Charcoal rather than a colour on purpose: the two awareness
// centers are purple, so indigo and magenta discs sink into them, and the warm
// end is already spoken for by the design red in the columns. Neutral dark is
// the only family free on this chart, and "the weather" should not look like a
// second identity anyway. Gold stays reserved for highlights, so nothing on the chart is
// permanently wearing the colour that means "you are pointing at this".
// Because every
// gate's leg is its own shape, a channel that one of each completes comes out
// two-toned on its own, which is the point: you can see it is a temporary
// bridge rather than part of their design.
const CLIENT_TINT = "#0d9488";
// A connection chart drops black-and-red, because on two overlaid charts that
// reads as four things at once. Each person gets one colour instead: the darker
// tone for their Personality, the lighter for their Design. Kaycee, 2026-09-01:
// "one color for person 1 (A dark version for p and a light version for d) and
// another for person 2."
const PERSON_A = "#845095";                     // the Delphi purple
const PERSON_B = "#0d9488";                     // the same teal the transit view gives the client
const personInk = (base: string, side: "personality" | "design") =>
  side === "personality" ? base : mix(base, "#ffffff", 0.42);

const TRANSIT_INK = "#2b2b33";

// What the Delphi design fills a DEFINED centre with. Harvested from the
// roster's own charts rather than guessed: pressure and motor centres grey,
// awareness centres purple, throat and G yellow. Needed because a transit can
// define a center that is open in the client's chart, and the client's own SVG
// only knows the colour of the centres they already have.
const DEFINED_CENTER_FILL: Record<Center, string> = {
  head: "#bcbcbc", ajna: "#a86bbd", throat: "#fbf7b2", g: "#fbf7b2",
  heart: "#bcbcbc", "solar-plexus": "#a86bbd", sacral: "#bcbcbc",
  spleen: "#a86bbd", root: "#bcbcbc",
};

/**
 * The pair on one bodygraph.
 *
 * Built from the client's own chart SVG, the same source the individual view
 * draws, so it is the same graph in the same colours rather than a second
 * drawing that has to be kept in step. Only two things change: centers defined
 * by the two charts together take the defined fill, and the partner's gates are
 * marked as carried.
 *
 * The provider's own composite comes back with no colour at all, under every
 * design including their stock one, so it cannot be used for this.
 */
function compositeInner(
  raw: string,
  a: { personality: number[]; design: number[] },
  b: { personality: number[]; design: number[] },
  definedTogether: Set<Center>,
): string {
  let s = tagChart(raw);

  // Every leg is repainted by whose placement it is and which side of them it
  // came from. Black and red are dropped entirely here: on two overlaid charts
  // they read as four different things.
  // Ordered A then B, so on a gate they share the full leg is person one and the
  // overlay is person two, rather than whichever was written last.
  const partyOf = new Map<number, string>();
  const claim = new Map<number, string[]>();
  const mark = (gates: number[], colour: string) => {
    for (const g of gates) {
      const list = claim.get(g) ?? [];
      if (!list.includes(colour)) list.push(colour);
      claim.set(g, list);
    }
  };
  mark(a.personality, personInk(PERSON_A, "personality"));
  mark(a.design, personInk(PERSON_A, "design"));
  mark(b.personality, personInk(PERSON_B, "personality"));
  mark(b.design, personInk(PERSON_B, "design"));

  // A gate both of them carry is drawn the way a doubled gate already is on her
  // charts: the full-width leg in one colour with the half-width overlay laid
  // over it in the other. Same geometry the design uses for a placement held on
  // both sides, so a shared gate reads as two colours rather than one winning.
  for (const [g, colours] of claim) {
    const full = colours[0];
    const over = colours.length > 1 ? colours[1] : colours[0];
    // A leg the client already carries has been through tagChart, which keeps
    // data-gate and data-full but drops the id. One that only the partner
    // carries was never touched and still has its id. Both shapes are matched,
    // or every gate of the client's stays black and red.
    const paint = (re: RegExp, colour: string) => {
      s = s.replace(re, (m: string) => m.replace(/\sfill="[^"]*"$/, ` fill="${colour}"`));
    };
    paint(new RegExp(`<[a-z]+ [^>]*class="pleg"[^>]*data-gate="${g}"[^>]*data-full="1"[^>]*?\\sfill="[^"]*"`), full);
    paint(new RegExp(`<[a-z]+ [^>]*class="pleg"(?![^>]*data-full)[^>]*data-gate="${g}"[^>]*?\\sfill="[^"]*"`), over);
    // whose leg this is, so either person can be taken off the chart
    partyOf.set(g, colours.length > 1 ? "both" : (colours[0] === personInk(PERSON_A, "personality")
      || colours[0] === personInk(PERSON_A, "design") ? "a" : "b"));
    paint(new RegExp(`<[a-z]+ [^>]*class="gdisc"[^>]*data-gate="${g}"[^>]*?\\sfill="[^"]*"`), full);
    s = s.replace(new RegExp(`(<[a-z]+ [^>]*?id="personality-${g}"[^>]*?)fill="[^"]*"`),
      (_m, head: string) =>
        `${head.replace('id="', 'class="pleg" data-full="1" data-gate="' + g + '" id="')}fill="${full}"`);
    s = s.replace(new RegExp(`(<[a-z]+ [^>]*?id="design-${g}"[^>]*?)fill="[^"]*"`),
      (_m, head: string) =>
        `${head.replace('id="', 'class="pleg" data-gate="' + g + '" id="')}fill="${over}"`);
    s = s.replace(new RegExp(`(<path [^>]*?id="_${g}"[^>]*?)fill="[^"]*"`),
      (_m, head: string) =>
        `${head.replace('id="', 'class="gdisc" data-gate="' + g + '" id="')}fill="${full}"`);
  }

  // The Integration channel's legs carry compound ids (34-10, 34-57, 10-57,
  // 10-20, 34-20) that a per-gate pass never reaches, so any leg still wearing
  // the single-chart black or red is recoloured here from whoever holds it.
  s = s.replace(
    /(<[a-z]+ [^>]*class="(?:pleg|gdisc)"[^>]*data-gate="(\d+)"[^>]*?)\sfill="(?:#000000|#e06666)"/g,
    (_m: string, head: string, gate: string) => {
      const colours = claim.get(Number(gate));
      if (!colours) return `${head} fill="#ffffff"`;
      const isOverlay = !head.includes('data-full="1"');
      const c = isOverlay && colours.length > 1 ? colours[1] : colours[0];
      return `${head} fill="${c}"`;
    },
  );

  s = s.replace(/(<[a-z]+ [^>]*class="(?:pleg|gdisc)"[^>]*data-gate="(\d+)")/g,
    (_m: string, head: string, gate: string) => {
      const who = partyOf.get(Number(gate));
      const full = head.includes('data-full="1"');
      // on a shared gate the full leg is person one and the overlay person two
      const party = who === "both" ? (full ? "a" : "b") : who;
      return party ? `${head} data-party="${party}"` : head;
    });

  // Every gate is tagged, not only the ones this pair happens to carry. The
  // partner is chosen after the page is built, so a leg that is nobody's today
  // has to be findable when somebody brings that gate tomorrow. Untagged legs
  // were why most of a live partner's gates never appeared.
  for (let g = 1; g <= 64; g++) {
    if (claim.has(g)) continue;
    s = s.replace(new RegExp(`(<[a-z]+ [^>]*?id="personality-${g}"[^>]*?)\\sfill="[^"]*"`),
      (_m, head: string) =>
        `${head.replace('id="', 'class="pleg" data-full="1" data-gate="' + g + '" id="')} fill="none"`);
    s = s.replace(new RegExp(`(<[a-z]+ [^>]*?id="design-${g}"[^>]*?)\\sfill="[^"]*"`),
      (_m, head: string) =>
        `${head.replace('id="', 'class="pleg" data-gate="' + g + '" id="')} fill="none"`);
    s = s.replace(new RegExp(`(<path [^>]*?id="_${g}"[^>]*?)\\sfill="[^"]*"`),
      (_m, head: string) =>
        `${head.replace('id="', 'class="gdisc" data-gate="' + g + '" id="')} fill="none"`);
  }

  // Centres the two charts define together, in the fills harvested from her own
  // charts. Same treatment the transit view uses for a center the sky defines.
  for (const center of Object.keys(CENTER_SVG_ID) as Center[]) {
    s = s.replace(new RegExp(`(<path class="cshape" data-center="${center}"[^>]*?)fill="([^"]*)"`),
      (_m, head: string) =>
        // White, not whatever the source SVG carried. Taking it from the source
        // recorded the client's own defined centres as their "open" colour, so
        // those centres could never blank when he was taken off the chart:
        // Kaycee, 2026-09-01, on the Root. The transit view above keeps the
        // source fill on purpose, because there "open" means his own chart.
        `${head}data-openfill="${OPEN_CENTER_FILL}" data-litfill="${DEFINED_CENTER_FILL[center]}" ` +
        `fill="${definedTogether.has(center) ? DEFINED_CENTER_FILL[center] : OPEN_CENTER_FILL}"`);
  }
  return s.replace(/^[\s\S]*?<svg\b[^>]*>/, "").replace(/<\/svg>\s*$/, "");
}

/**
 * Tag every gate this chart does not carry so a sky can light it later.
 *
 * The transit canvas has always done this, which is why Transit Only works
 * there. The bodygraph in the mandala's hub never did, so it had nothing to
 * light for the ten gates of today's sky that Kaycee does not carry and showed
 * three of thirteen. Kaycee, 2026-10-05: "Why does the Transit Only view work
 * great on the Bodygraph view, but not on The Wheel view. That makes zero
 * sense to me. Aren't they exactly the same?" They were not: same information,
 * two different drawings, only one of them prepared for a transit.
 *
 * Unlike transitInner this keeps the outer svg, because the mandala nests the
 * whole thing into its hub.
 */
function tagSkyGates(svg: string, natal: Set<number>): string {
  let s = svg;
  for (let g = 1; g <= 64; g++) {
    // Every gate, not only the ones this person lacks. A gate they carry
    // INSIDE a defined channel is drawn by the channel shape, so its own leg
    // was left untagged and nothing could ever paint it: on a connection the
    // big drawing lit gate 60 for the other person and the hub could not.
    // tagChart has already been over this and puts its class first, so the
    // pattern below only ever finds a leg nobody has claimed. Those stay
    // invisible until something paints them, exactly as before.
    void natal;
    s = s.replace(new RegExp(`(<[a-z]+ id="personality-${g}"[^>]*?)fill="[^"]*"`),
      (_m, head: string) =>
        `${head.replace('id="', 'class="tleg" data-gate="' + g + '" id="')}fill="none"`);
    s = s.replace(new RegExp(`(<path id="_${g}"[^>]*?)fill="[^"]*"`),
      (_m, head: string) =>
        `${head.replace('id="', 'class="tdisc" data-gate="' + g + '" id="')}fill="none"`);
  }
  return s;
}

/** The client's chart with a moment's sky laid over it. */
function transitInner(
  raw: string,
  natal: Set<number>,
  transit: Set<number>,
  definedNow: Set<Center>,
): string {
  let s = tagChart(raw);

  // 1. the client's own legs and discs turn gold, keeping exactly the legs the
  //    design drew: recolour what is already filled, never add a leg, or we
  //    would invent an activation they do not have.
  s = s.replace(/(<[a-z]+ class="pleg" data-gate="\d+"[^>]*?)fill="(?:#000000|#e06666)"/g,
    (_m, head: string) => `${head}fill="${CLIENT_TINT}"`);
  s = s.replace(/(<path class="gdisc" data-gate="\d+"[^>]*?)fill="#000000"/g,
    (_m, head: string) => `${head}fill="${CLIENT_TINT}"`);

  // 2. the sky's own gates. A transit is a single activation, so it takes the
  //    full-width personality leg. Gates the client already carries stay gold:
  //    the transit is reinforcing something of theirs, not adding to it.
  // Tag every gate the client does not carry, not just today's, so the page can
  // repaint itself for any date the picker asks for.
  const paintable = new Set<number>();
  for (let g = 1; g <= 64; g++) if (!natal.has(g)) paintable.add(g);
  // A gate they BOTH carry is two-toned rather than left wholly in the client's
  // colour: their full-width leg stays, and the half-width overlay takes the
  // sky's ink, exactly as a doubled placement is drawn. Kaycee, 2026-09-01:
  // "It should work that way on the transit chart too... It just shows the
  // client color."
  // data-sky marks the half that belongs to the sky. Without it the runtime
  // repaint below puts the client's tint back over every leg on this canvas,
  // which is why a gate carried by both kept reading as the client's alone.
  //
  // Every gate the client carries is marked, not just the ones in the sky at
  // build time. The date picker repaints this chart for any moment, and a mark
  // baked to one minute is wrong twice over: a gate the chosen day activates
  // can never darken, and a gate that only today's sky touched stays darkened
  // on every other day, showing a transit that is not there. Kaycee, 2026-09-10,
  // looking at 5 June 2027: "I would expect gate 15 to be teal and black here."
  // The colour is decided at runtime from the date on screen; the mark only says
  // which half is the sky's to paint.
  for (const g of natal) {
    const lit = transit.has(g);
    // Teal is the sky. A gate the client carries keeps its own side's colour
    // until the sky arrives on it, and then that half reads teal.
    s = s.replace(
      new RegExp(`(<[a-z]+ [^>]*class="pleg"(?![^>]*data-full)[^>]*data-gate="${g}"[^>]*?)\\sfill="[^"]*"`),
      (_m, head: string) => `${head} data-sky="1" fill="${lit ? CLIENT_TINT : "#000000"}"`);
    s = s.replace(new RegExp(`(<[a-z]+ [^>]*?id="design-${g}"[^>]*?)\\sfill="[^"]*"`),
      (_m, head: string) =>
        `${head.replace('id="', 'class="pleg" data-gate="' + g + '" data-sky="1" id="')} ` +
        `fill="${lit ? CLIENT_TINT : DESIGN_RED}"`);
  }

  for (const g of paintable) {
    const lit = transit.has(g);
    // The design writes "empty" three different ways: none, #ffffff and
    // rgba(0, 0, 0, 0). These gates are unactivated in the client's chart by
    // definition, so replace whatever fill is there rather than matching one
    // spelling of nothing.
    const fill = lit ? CLIENT_TINT : "none";
    s = s.replace(new RegExp(`(<[a-z]+ id="personality-${g}"[^>]*?)fill="[^"]*"`),
      (_m, head: string) => `${head.replace('id="', 'class="tleg" data-gate="' + g + '" id="')}fill="${fill}"`);
    s = s.replace(new RegExp(`(<path id="_${g}"[^>]*?)fill="[^"]*"`),
      (_m, head: string) => `${head.replace('id="', 'class="tdisc" data-gate="' + g + '" id="')}fill="${fill}"`);
  }

  // The gate number has to flip with the disc under it. The design writes white
  // numbers on its black discs; white on gold is about 2:1 and unreadable, and
  // the transit's own gates start as dark numbers on nothing.
  const setNum = (gate: number, col: string) => {
    s = s.replace(new RegExp(`(<text[^>]*?)fill="[^"]*"([^>]*class="pnum)("\\s+data-gate="${gate}")`),
      (_m, a: string, b: string, c: string) => `${a}fill="${col}"${b} on-disc${c}`);
  };
  // Every disc on this view is dark, teal or charcoal, so every number sitting
  // on one is white. A gate with no disc under it keeps its ordinary dark
  // number: the date picker adds and removes the class as days change.
  for (const g of natal) setNum(g, "#ffffff");
  for (const g of transit) if (!natal.has(g)) setNum(g, "#ffffff");

  // 3. a center defined only by a transit-completed channel has to show as
  //    defined, or the chart says the opposite of what the overlay means
  // Each centre keeps the fill it wears when open, so stepping to a date where
  // nothing completes there can put it back. Captured before anything is
  // repainted, or "open" would just mean "however today happened to look".
  for (const center of Object.keys(CENTER_SVG_ID) as Center[]) {
    s = s.replace(new RegExp(`(<path class="cshape" data-center="${center}"[^>]*?)fill="([^"]*)"`),
      (_m, head: string, open: string) =>
        `${head}data-openfill="${open}" data-litfill="${DEFINED_CENTER_FILL[center]}" ` +
        `fill="${definedNow.has(center) ? DEFINED_CENTER_FILL[center] : open}"`);
  }
  return s.replace(/^[\s\S]*?<svg\b[^>]*>/, "").replace(/<\/svg>\s*$/, "");
}

// ── color helpers ───────────────────────────────────────────────────────────
function hexToRgb(h: string): [number, number, number] {
  const m = h.replace("#", "");
  return [parseInt(m.slice(0, 2), 16), parseInt(m.slice(2, 4), 16), parseInt(m.slice(4, 6), 16)];
}
const hx = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, "0");
function mix(a: string, b: string, amt: number): string {
  const A = hexToRgb(a), B = hexToRgb(b);
  return `#${hx(A[0] + (B[0] - A[0]) * amt)}${hx(A[1] + (B[1] - A[1]) * amt)}${hx(A[2] + (B[2] - A[2]) * amt)}`;
}

// ── a real chart, when one is asked for ────────────────────────────────────
/** The chart API names the emotional center "solar plexus"; our gate map keys
 *  it "solar-plexus". Mapping explicitly, because a silent miss here would draw
 *  a defined center as open. */
const CENTER_FROM_API: Record<CenterName, Center> = {
  head: "head", ajna: "ajna", throat: "throat", g: "g", heart: "heart",
  "solar plexus": "solar-plexus", sacral: "sacral", spleen: "spleen", root: "root",
};

interface ClientCtx {
  /** the raw design instant, for reading the design side's astrology */
  designUtc: string;
  /** the birth instant, for anything read at the moment itself: retrograde,
   *  and so the two sides are each measured at their own moment */
  birthUtc: string;
  /** The birth details as given, for the form that corrects them. The
   *  subtitle holds them formatted for reading, which is no use to an input. */
  birthLocalDate: string;
  birthLocalTime: string;
  birthZone: string;
  slug: string;
  name: string;
  svg: string;                  // their branded SVG, activations and all
  channels: Set<string>;        // defined channels, "low-high"
  centers: Set<Center>;         // defined centers
  gates: Set<number>;           // every activated gate, for hanging legs
  meta: { label: string; value: string; field?: string; couldBe?: string[] }[];
  report: ReportText;
  variables: { key: string; label: string; arrow: "left" | "right"; theme: string;
    side: "design" | "personality"; unsettled?: boolean; couldBe?: string[] }[];
  acts: { side: "personality" | "design"; core: boolean; planet: string; gate: number; line: number;
    fix: string; color: number; tone: number; base: number }[];
  subtitle: { personality: string[]; design: string[] };
  outDir: string;
  /** Whether this is somebody Kaycee has actually sat down with. Decides
   *  whether the returning-client session is offered. */
  established: boolean;
  /** What this chart is allowed to claim, given how well the time is known. */
  reliability: Reliability;
  /** Saturn, Uranus and Kiron, computed rather than read out of a report. */
  cycles: Cycles | null;
  /** Drawn, but visibly not settled: true at some hours of the window and not
   *  others. Kept apart from the sets above so the solid parts of the drawing
   *  are true whatever hour the person was actually born. */
  pending: { channels: Set<string>; centers: Set<Center>; gates: Set<number>;
    /** A gate one side holds all day and the other only sometimes: the steady
     *  leg is drawn as her own and only the wandering leg is left open. */
    legs: { personality: Set<number>; design: Set<number> } };
}

/** "15:00" -> "3:00 PM". The chart speaks the way a person does. */
function twelveHour(hhmm: string): string {
  const [h, m] = hhmm.split(":");
  const hour = Number(h);
  const suffix = hour < 12 ? "AM" : "PM";
  const twelve = hour % 12 === 0 ? 12 : hour % 12;
  return `${twelve}:${m} ${suffix}`;
}

const capitalise = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

/**
 * "PRL DLR": the four arrows in one line.
 *
 * P is the personality side, top arrow then bottom: Motivation, then
 * Perspective. D is the design side the same way: Determination, then
 * Environment. That is the order they sit in on the chart and the order her own
 * variable library is titled in.
 */
function phsNotation(chart: Chart): string {
  const v = chart.variables;
  if (!v) return "";
  const a = (x?: { arrow?: string }) => (x?.arrow === "left" ? "L" : x?.arrow === "right" ? "R" : "");
  const p = a(v.motivation) + a(v.perspective);
  const d = a(v.determination) + a(v.environment);
  return p.length === 2 && d.length === 2 ? `P${p} D${d}` : "";
}

/** "2 / 4" -> "2 / 4 Hermit Opportunist", the way Kaycee names it. */
function profileWithLines(value: string): string {
  const lines = (value.match(/\d/g) ?? []).map(Number).map((n) => PROFILE_LINES[n]).filter(Boolean);
  return `${value} ${lines.join(" ")}`.trim();
}

/**
 * Whether this chart gets Kaycee's written synthesis in its popups.
 *
 * Her own roster always does. A chart made through the portal does only when it
 * has been bought: the free tier shows the library's own language, which is the
 * hook, and leaves the synthesis as the thing worth paying for.
 */
function entitledToReports(brief: ClientBrief): boolean {
  const tier = (brief as { tier?: string }).tier;
  if (!tier) return true;                       // roster: unchanged
  return tier === "seed" || tier === "purchased";
}

/** The shape loadReports returns when there is nothing to show. */
function emptyReports(): ReportText {
  return { centers: {}, channels: {}, gates: {}, props: {}, cycles: [], conjunctions: {} };
}

async function loadClient(brief: ClientBrief): Promise<ClientCtx> {
  // A chart from the database already knows its timezone, resolved by the
  // provider when the chart was made. Resolving it again would be a second
  // question with its own chance of a different answer.
  const tz = brief.birthTimezone ?? await getTimezoneForLocation(placeForLookup(brief));
  const chart = await getChart({
    birthDate: brief.birthDate, birthTime: brief.birthTime, timezone: tz,
    locationQuery: placeForLookup(brief), brandedSvg: true,
  });
  const svg = chart.bodygraphSvg ?? chart.chartImageSvg;
  if (!svg || !svg.includes("<svg")) {
    throw new Error(`mybodygraph returned no branded SVG for ${brief.name}.`);
  }

  // The life cycle dates, for every chart rather than only one with a written
  // report. lib/chart/cycles is the existing path, validated against Maia
  // Mechanics to the minute on twelve of twelve sample points, so it is used
  // rather than a second implementation. Kaycee, 2026-09-12: "the cycle dates
  // should be returned with the api data for all charts... We've figured it out
  // before."
  //
  // Never fatal. It shells out to Python, which is there on her machine and may
  // not be inside the function that builds a chart for somebody on the website.
  // A chart with no cycle dates is worth far more than no chart.
  //
  // All four, computed here, with no network call and no Python. Saturn and
  // Uranus come from astronomy-engine; Kiron from a table sampled once out of
  // Swiss Ephemeris, because it is the one body that library does not carry and
  // asking bodygraph.com for it cost about sixty five calls per chart for an
  // answer that is the same for everybody. Kaycee, 2026-09-12: "I don't want to
  // have to make that many calls per chart, that's silly."
  //
  // Checked against the Swiss Ephemeris reference across five births and twenty
  // cycles on 2026-09-12: every date identical to the day, every retrograde
  // pass count identical. scripts/check-cycles.ts is that comparison and
  // lib/chart/cycles.ts is still the reference it runs against.
  /** A UTC instant as the wall clock at a place, "YYYY-MM-DD HH:MM".
   *
   *  The connection endpoint reads a date and time as LOCAL to the place it
   *  is given, which is right for a birth and wrong for a return: a return
   *  happens at an instant, and handing over its UTC digits with a natal
   *  place would have cast Kaycee's Saturn Return seven hours out and put a
   *  different ascendant on it. */
  const localAt = (utc: string, zone: string): string => {
    if (!utc || !zone) return "";
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", hour12: false,
    }).formatToParts(new Date(utc));
    const get = (t: string) => parts.find((x) => x.type === t)?.value ?? "";
    const hh = get("hour") === "24" ? "00" : get("hour");
    return `${get("year")}-${get("month")}-${get("day")} ${hh}:${get("minute")}`;
  };

  let cycles: Cycles | null = null;
  try {
    const local = await cyclesFor({ birthUtc: chart.birth.utcDate });
    const blank = { firstPass: "", firstPassDatetime: "", allPasses: [], status: "unknown" as const, windowEnd: null };
    const shape = (label: string) => {
      const c = local.find((x) => x.label === label);
      return c
        ? { firstPass: c.firstPass,
            firstPassDatetime: c.firstPassUtc,
            // What the chart service is given, because it reads a time as
            // local to the place it is handed.
            castLocal: localAt(c.firstPassUtc, chart.birth.timezone),
            designUtc: designMomentFor(c.firstPassUtc)?.toISOString() ?? "",
            allPasses: c.allPasses,
            status: c.status, windowEnd: c.allPasses[c.allPasses.length - 1] ?? null }
        : blank;
    };
    cycles = {
      saturnReturn: shape("Saturn Return"),
      uranusOpposition: shape("Uranus Opposition"),
      chironReturn: shape("Kiron Return"),
      secondSaturnReturn: shape("Second Saturn Return"),
    };
  } catch (e) {
    console.warn(`  cycle dates unavailable: ${e instanceof Error ? e.message : e}`);
  }

  // How well the birth time is known, and therefore what this chart may claim.
  // A roster chart has no accuracy on it because every one of those times came
  // from Kaycee. "I was told the time" runs as exact, on her instruction: the
  // chart is cast normally and the person is told separately that the exact
  // time matters. Only "roughly" and "I don't know" are scanned.
  const accuracy = brief.timeAccuracy ?? "document";
  const reliability = brief.reliability
    ?? ((accuracy === "approximate" || accuracy === "unknown")
      ? await reliabilityOf({
          accuracy, birthDate: brief.birthDate, birthTime: brief.birthTime,
          timezone: tz, locationQuery: placeForLookup(brief),
        })
      : settled(accuracy));

  // Option 2, Kaycee's choice: solid means true at every hour of the window.
  // Anything that comes and goes moves out of the solid sets and into `pending`
  // so it can be drawn as visibly unfinished rather than quietly wrong. A
  // channel that is absent at the hour we cast for but present at others also
  // belongs there, which is why this adds as well as removes.
  const pendingParts = {
    channels: unsettledChannels(reliability),
    centers: new Set([...unsettledCenters(reliability)] as Center[]),
    gates: unsettledGates(reliability),
    legs: { personality: new Set<number>(), design: new Set<number>() },
  };
  const settledChannels = new Set(chart.channels.map((c) => pairKey(c.gates[0], c.gates[1])));
  for (const id of pendingParts.channels) settledChannels.delete(id);
  // A centre defined at every hour is hers, even when a different channel does
  // the defining early and late. Kaycee, 2026-09-20: "she definitely has her
  // Ajna defined. That's not a maybe, that center should be colored in." Her
  // Ajna reads "defined via 23-43 4-63" at one hour and "defined via 23-43" at
  // another: the wiring moved, the centre never went open. Only a centre that
  // actually opens at some hour is drawn unfinished.
  for (const key of [...pendingParts.centers]) {
    const field = centreField(key);
    const u = field ? reliability.unsettled.get(field) : undefined;
    if (u && u.couldBe.length && u.couldBe.every((v) => String(v).startsWith("defined"))) {
      pendingParts.centers.delete(key as Center);
    }
  }
  const settledCenters = new Set(
    chart.centers.filter((c) => c.defined).map((c) => CENTER_FROM_API[c.name]),
  );
  for (const key of pendingParts.centers) settledCenters.delete(key);
  // built from the 13-planet set below, not the raw response: Chiron and Lilith
  // are not part of the placements Kaycee works from, so they must not light a
  // gate or hang a leg
  // birth reads in its own local time, everything else in UTC
  const fmt = (iso: string, zone: string, withPlace: boolean): string[] => {
    const d = new Date(iso);
    const day = new Intl.DateTimeFormat("en-US",
      { timeZone: zone, month: "long", day: "numeric", year: "numeric" }).format(d);
    const time = new Intl.DateTimeFormat("en-US",
      { timeZone: zone, hour: "numeric", minute: "2-digit", hour12: true }).format(d);
    const label = zone === "UTC"
      ? "UTC"
      : (new Intl.DateTimeFormat("en-US", { timeZone: zone, timeZoneName: "short" })
          .formatToParts(d).find((p) => p.type === "timeZoneName")?.value ?? "");
    const lines = [`${day}  \u00b7  ${time}${label ? ` ${label}` : ""}`];
    if (withPlace && brief.birthPlace) lines.push(brief.birthPlace);
    return lines;
  };
  // Chiron and Lilith ride along for the placement columns and the planet
  // switches, and are flagged so nothing mechanical counts them. `core` is what
  // every gate, leg, centre and channel reads from.
  const acts = (["personality", "design"] as const).flatMap((side) =>
    chart.activations[side].filter((a) => (ALL_PLANET_ROWS as readonly string[]).includes(a.planet)).map((a) => ({
      side,
      core: (PLANET_ROWS as readonly string[]).includes(a.planet),
      planet: a.planet as string,
      gate: a.gate,
      line: a.line,
      fix: /exalt/i.test(a.fixingState ?? "") ? "\u25B2"
        : /detriment/i.test(a.fixingState ?? "") ? "\u25BD" : "",
      // colour, tone and base pin the longitude to about 0.0007 degrees, which
      // is what settles the twelve gate-lines that straddle a sign boundary
      color: a.color ?? 1, tone: a.tone ?? 1, base: a.base ?? 1,
    })),
  );

  const gates = new Set<number>(acts.filter((a) => a.core).map((a) => a.gate));
  // A planet that only shifts a line stays on the same gate and the drawing is
  // unaffected; one that crosses into a different gate takes its leg with it,
  // so both gates are pending and neither is drawn as settled.
  //
  // Unless somebody else is holding that gate all day. Kaycee, 2026-09-20, on
  // Sabrina Carpenter's 25: "she would for sure have it defined in the
  // bodygraph". Her design Jupiter sits in 25 at every hour; her Moon wanders
  // through 25 as well, and the Moon's wandering was marking the gate itself as
  // a maybe. What is uncertain there is which side carries it, never whether she
  // has it. A gate a steady planet holds is drawn as her own.
  const sideName = (a: { side: string }) => (a.side === "design" ? "Design" : "Personality");
  // A planet that moves is not the same as a planet that changes gate. Design
  // Earth may read 4.4 at one hour and 4.6 at another and never leave gate 4:
  // the line moved, the gate did not, and the gate is hers either way. Kaycee,
  // 2026-09-20, on Sabrina Carpenter's 4: "It's for sure on the design side
  // earth and north node placements ... this is a problem we need to fix across
  // the whole chart."
  const holdsItsGate = (side: string, planet: string, gate: number): boolean => {
    const u = reliability.unsettled.get(`${side} ${planet}`);
    if (!u) return true;
    const couldBe = new Set(u.couldBe.map((v) => Number(String(v).split(".")[0])).filter(Boolean));
    return couldBe.size <= 1 && (couldBe.size === 0 || couldBe.has(gate));
  };
  const steadyBySide = { Personality: new Set<number>(), Design: new Set<number>() };
  for (const a of acts) {
    if (!a.core) continue;
    if (holdsItsGate(sideName(a), a.planet, a.gate)) steadyBySide[sideName(a)].add(a.gate);
  }
  const steady = new Set<number>([...steadyBySide.Personality, ...steadyBySide.Design]);
  // Kaycee, 2026-09-20: "I would want to be able to see that her moon gates
  // change ... but I would expect to see at least half of a design placement as
  // a for sure thing, and maybe the personality half gets the maybe treatment."
  // So a gate is only open where the wandering is: the side that holds it all
  // day is drawn solid, the side that comes and goes is left open.
  const pendingLegs = { personality: new Set<number>(), design: new Set<number>() };
  for (const g of pendingParts.gates) {
    if (!steadyBySide.Personality.has(g)) pendingLegs.personality.add(g);
    if (!steadyBySide.Design.has(g)) pendingLegs.design.add(g);
    if (steady.has(g)) pendingParts.gates.delete(g);
    else gates.delete(g);
  }

  return {
    slug: brief.slug,
    name: brief.name,
    svg,
    acts,
    subtitle: {
      personality: fmt(chart.birth.utcDate, tz, true),
      design: fmt(chart.birth.designUtcDate, "UTC", false),
    },
      /** the raw design instant, for reading the design side's astrology */
      designUtc: chart.birth.designUtcDate,
      birthUtc: chart.birth.utcDate,
      birthLocalDate: String(chart.birth.localDate ?? "").slice(0, 10),
      birthLocalTime: String(chart.birth.localDate ?? "").slice(11, 16),
      birthZone: chart.birth.timezone ?? "",
    channels: settledChannels,
    centers: settledCenters,
    gates,
    reliability,
    cycles,
    pending: { ...pendingParts, legs: pendingLegs },
    // Kaycee's written synthesis, and only for a chart entitled to it. Reports
    // are found on disk by the person's name, so a portal chart for somebody who
    // happens to share a name with a client would have picked theirs up. What
    // decides it is the tier on the chart, not what is lying in a folder.
    established: isEstablishedClient(brief),
    report: entitledToReports(brief)
      ? loadReports(brief.slug, brief.name, clientOutputDir(brief), {
          signature: chart.signature.value, notSelf: chart.notSelfTheme.value,
        })
      : emptyReports(),
    // the four PHS arrows, in the clusters the report cover uses: Design red on
    // the left, Personality black on the right
    // The four arrows turn over on colour and tone, which move every seventeen
    // minutes and every three. Kaycee, 2026-09-12: "I think we should do that
    // for the variables in all cases of unknown birth times." So these go
    // whether or not the scan happened to catch them moving: catching nothing
    // across a sample is luck, not evidence.
    variables: [
      // Kaycee calls it Digestion, as the Foundation Report does. Kaycee,
      // 2026-09-13: "I prefer digestion." The birth time scan still names the
      // field Determination, which is what unsettled is keyed by below.
      { key: "determination", label: "Digestion", side: "design" as const,
        arrow: chart.variables.determination.arrow, theme: chart.variables.determination.theme },
      { key: "environment", label: "Environment", side: "design" as const,
        arrow: chart.variables.environment.arrow, theme: chart.variables.environment.theme },
      { key: "motivation", label: "Motivation", side: "personality" as const,
        arrow: chart.variables.motivation.arrow, theme: chart.variables.motivation.theme },
      { key: "perspective", label: "Perspective", side: "personality" as const,
        arrow: chart.variables.perspective.arrow, theme: chart.variables.perspective.theme },
    ].map((v) => {
      // The same line the Foundation Report carries, built by the same code:
      // "Color 3: Thirst, Right Arrow | Passive: Cold, Tone 6: Touch". Kaycee,
      // 2026-09-13: "This is the level of information I expect to see."
      const src = { determination: ["design", "Sun"], environment: ["design", "North Node"],
        motivation: ["personality", "Sun"], perspective: ["personality", "North Node"] }[v.key]!;
      const a = chart.activations[src[0] as "design" | "personality"].find((x) => x.planet === src[1]);
      const detail = a ? buildVariableHeader({
        variable: (v.key.charAt(0).toUpperCase() + v.key.slice(1)) as VariableName,
        colorNumber: a.color, toneNumber: a.tone, arrow: v.arrow,
      }).replace(/^[^-]+-\s*/, "") : "";
      const parts = a ? variableParts(v.key, a.color, a.tone, v.arrow) : [];
      const withDetail = { ...v, detail, parts, rows: variableRows(parts), color: a?.color ?? 0, tone: a?.tone ?? 0 };
      return reliability.exact
        ? withDetail
        : { ...withDetail, unsettled: true,
            couldBe: reliability.unsettled.get(v.key === "determination" ? "Determination" : v.label)?.couldBe ?? [] };
    }),
    // A field the scan watched move is not given a value. Kaycee, 2026-09-12:
    // "Is it possible to return some kind of message like Exact Birth Time
    // Required... in those fields if it changes?" What it could instead be is
    // on the field itself, a click away, so the chart stays uncluttered.
    meta: [
      { label: "Profile", value: profileWithLines(chart.profile.value), field: "Profile" },
      { label: "Type", value: chart.type.value, field: "Type" },
      // The signature and the not-self theme are what a type feels like when it
      // is working and when it is not, so they belong against it rather than
      // four rows away. Kaycee, 2026-09-12: "can we actually move frequencies
      // just below type, it kind of belongs there."
      { label: "Frequencies", value: `${chart.signature.value} / ${chart.notSelfTheme.value}`, field: "Signature" },
      { label: "Strategy", value: chart.strategy.value, field: "Strategy" },
      { label: "Authority", value: chart.authority.value, field: "Authority" },
      // The four arrows as the notation Kaycee's library indexes them by, which
      // is how a practitioner reads them at a glance. Personality first, top
      // then bottom, then Design the same way, matching where they sit on the
      // chart. Kaycee, 2026-09-12: "can we ad the PXX DXX designation to the
      // header info under Authority?"
      { label: "Variables", value: phsNotation(chart), field: "Variables" },
      { label: "Definition", value: chart.definition.value, field: "Definition" },
      { label: "Incarnation Cross", value: chart.incarnationCross.value, field: "Incarnation Cross" },
    ].map((m) => {
      // The notation is the four arrows in one line, so it is withheld exactly
      // when they are: on any chart whose birth time is not exact. Without this
      // the header would print a confident PLR DLL above four arrows that each
      // say they cannot be known.
      if (m.field === "Variables" && !reliability.exact) {
        return { ...m, value: NEEDS_EXACT, couldBe: [] as string[] };
      }
      const u = reliability.unsettled.get(m.field);
      return u ? { ...m, value: NEEDS_EXACT, couldBe: u.couldBe } : m;
    }),
    outDir: clientOutputDir(brief),
  };
}

// ── his own reports ────────────────────────────────────────────────────────
// The Foundation and Planetary Overview markdown are already on disk from the
// report run. Same files and same section shapes the interactive chart reads,
// so a popup here says exactly what his report says.

function reportPath(slug: string, name: string, outDir: string, kind: "foundation" | "planetary"): string | null {
  const candidates: string[] = [];
  for (const sl of [slug, name.toLowerCase().replace(/[^a-z0-9]+/g, "-")]) {
    const p = `.cache/reports/${sl}-${kind}.md`;
    if (existsSync(p)) candidates.push(p);
  }
  // reports also live in the client's own folder, versioned by hand
  // ("Max Jones - Foundation - v2.md"), so take the most recent one
  const want = kind === "foundation" ? /foundation/i : /planetary/i;
  if (existsSync(outDir)) {
    for (const f of readdirSync(outDir)) {
      if (f.endsWith(".md") && want.test(f)) candidates.push(join(outDir, f));
    }
  }
  if (!candidates.length) return null;
  return candidates.sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0];
}

/** Paragraphs under a report section, stopping at the next heading or rule. */
function sectionParas(lines: string[], start: number): string[] {
  const paras: string[] = [];
  // Stop at a heading or a rule, and nothing else. This used to stop at a
  // bolded gate bullet too, which cut every gate out of the click-through text.
  // It only ever hit reports that bolded them: "- **Gate 61: ...**" was dropped
  // while "- Gate 64: ..." survived, so whichever format the model happened to
  // choose decided whether a client's gates reached their chart. The gates are
  // the specific part; they are the reason to open the panel at all.
  const stop = (l: string) => /^#/.test(l) || /^---/.test(l.trim());
  let j = start;
  while (j < lines.length && !stop(lines[j])) {
    while (j < lines.length && lines[j].trim() === "") j++;
    if (j < lines.length && stop(lines[j])) break;
    const buf: string[] = [];
    while (j < lines.length && lines[j].trim() !== "" && !stop(lines[j])) { buf.push(lines[j].trim()); j++; }
    if (buf.length) paras.push(buf.join(" "));
  }
  return paras;
}

const cleanProse = (paras: string[]): string =>
  paras
    .map((t) => t.replace(/^\s*>\s*/, "").replace(/^TLDR:?\s*/i, "").replace(/\*\*/g, "").trim())
    .filter(Boolean)
    .join("\n\n");

interface ReportText {
  /** gate -> the Planetary Overview's prose for that conjunction */
  conjunctions: Record<number, string>;
  centers: Record<string, string>;    // center id -> prose
  channels: Record<string, string>;   // "low-high" -> prose
  gates: Record<string, string>;      // "personality|Sun" -> prose
  props: Record<string, string>;      // "profile" | "type" | ... -> prose
  cycles: { label: string; date: string; status: string; text: string }[];
}

/** Reports name the centers differently from run to run ("Heart", "Ego (Heart,
 *  Will)", "G", "G (Identity)"), so match on the words rather than a fixed key. */
function centerFromHeading(label: string): Center | null {
  const t = label.trim().toLowerCase();
  if (/^head\b/.test(t)) return "head";
  if (/^ajna\b/.test(t)) return "ajna";
  if (/^throat\b/.test(t)) return "throat";
  if (/^g\b/.test(t) || t.startsWith("g (")) return "g";
  if (/ego|heart|will/.test(t)) return "heart";
  if (/solar|emotional/.test(t)) return "solar-plexus";
  if (/sacral/.test(t)) return "sacral";
  if (/spleen|splenic/.test(t)) return "spleen";
  if (/root/.test(t)) return "root";
  return null;
}

function loadReports(
  slug: string, name: string, outDir: string, freq: { signature: string; notSelf: string },
): ReportText {
  const out: ReportText = { centers: {}, channels: {}, gates: {}, props: {}, cycles: [], conjunctions: {} };

  const foundation = reportPath(slug, name, outDir, "foundation");
  if (foundation) {
    const lines = readFileSync(foundation, "utf8").split("\n");
    for (let i = 0; i < lines.length; i++) {
      const c = lines[i].match(/^###\s+(.+?)\s+\|\s+.+?\s+\|\s+(Defined|Undefined|Open)\s*$/);
      if (c) {
        const center = centerFromHeading(c[1]);
        if (center) {
          out.centers[center] = cleanProse(sectionParas(lines, i + 1));
          continue;
        }
      }
      const ch = lines[i].match(/^##\s+\((\d+)\s*-\s*(\d+)\)/);
      if (ch) { out.channels[pairKey(+ch[1], +ch[2])] = cleanProse(sectionParas(lines, i + 1)); continue; }
      // the four variables, e.g. "## Digestion - Color 6: Light | Left Active..."
      // the signature / not-self pair, wherever the report keeps it
      // (Bryan's sits as "## Satisfaction and Frustration" under Strategy)
      const fh = lines[i].match(/^#{2,3}\s+(.+?)\s*$/);
      if (fh && !out.props.frequencies) {
        const t = fh[1].toLowerCase();
        const sig = freq.signature.toLowerCase(), ns = freq.notSelf.toLowerCase();
        if (sig && ns && t.includes(sig) && t.includes(ns)) {
          out.props.frequencies = ["\u00a7" + fh[1].trim(), cleanProse(sectionParas(lines, i + 1))]
            .filter(Boolean).join("\n\n");
        }
      }
      const v = lines[i].match(/^##\s+(Digestion|Environment|Motivation|Perspective)\s+-\s+(.+?)\s*$/);
      if (v) {
        const key = v[1] === "Digestion" ? "determination" : v[1].toLowerCase();
        out.props[`var-${key}`] = ["\u00a7" + v[2].trim(), cleanProse(sectionParas(lines, i + 1))]
          .filter(Boolean).join("\n\n");
      }
    }
  }

  // The property sections are titled differently from run to run: "# Your
  // Profile" or "# Your Profile: 5/1 The Heretic Investigator", Type, Strategy
  // and Authority sometimes merged under one heading with their own subheads.
  // Match on the words, and let a subhead claim its own property.
  if (foundation) {
    const lines = readFileSync(foundation, "utf8").split("\n");
    const keysIn = (title: string): string[] => {
      const t = title.toLowerCase();
      if (/\bcenters?\b|\bchannels?\b|variables|timeline|how to use/.test(t)) return [];
      const found: string[] = [];
      if (/\bprofile\b/.test(t)) found.push("profile");
      if (/\btype\b/.test(t)) found.push("type");
      if (/\bstrategy\b/.test(t)) found.push("strategy");
      if (/\bauthority\b/.test(t)) found.push("authority");
      if (/\bdefinition\b/.test(t)) found.push("definition");
      if (/\bcross\b/.test(t)) found.push("cross");
      return found;
    };
    let h1Keys: string[] = [];
    let subKeys: string[] = [];
    let h1Buf: string[] = [];
    let subBuf: string[] = [];
    const put = (keys: string[], buf: string[], overwrite: boolean) => {
      if (!keys.length || !buf.length) return;
      for (const k of keys) if (overwrite || !out.props[k]) out.props[k] = buf.join("\n\n");
    };
    const flushSub = () => { put(subKeys, subBuf, true); subKeys = []; subBuf = []; };
    const flushH1 = () => { flushSub(); put(h1Keys, h1Buf, false); h1Keys = []; h1Buf = []; };
    for (const raw of lines) {
      const h1 = raw.match(/^#\s+(.+?)\s*$/);
      if (h1) { flushH1(); h1Keys = keysIn(h1[1]); continue; }
      if (!h1Keys.length) continue;
      const sub = raw.match(/^#{2,3}\s+(.+?)\s*$/);
      if (sub) {
        flushSub();
        const own = keysIn(sub[1]);
        // a subhead only claims a property when it names just that one
        if (own.length === 1 && h1Keys.length > 1) { subKeys = own; subBuf = ["\u00a7" + sub[1].trim()]; }
        else h1Buf.push("\u00a7" + sub[1].trim());
        continue;
      }
      const t = raw.replace(/^\s*>\s*/, "").replace(/\*\*/g, "").trim();
      if (!t || /^-{3,}$/.test(t)) continue;
      const line = t.replace(/^TLDR:?\s*/i, "");
      if (subKeys.length) subBuf.push(line); else h1Buf.push(line);
    }
    flushH1();
  }

  const planetary = reportPath(slug, name, outDir, "planetary");
  if (planetary) {
    const lines = readFileSync(planetary, "utf8").split("\n");
    for (let i = 0; i < lines.length; i++) {
      const m = lines[i].match(/^##\s+(P|D)-(.+?)\s+\|\s+\d+\.\d+:/);
      if (!m) continue;
      const side = m[1] === "P" ? "personality" : "design";
      out.gates[`${side}|${m[2].trim()}`] = cleanProse(sectionParas(lines, i + 1));
    }
    // The Conjunctions chapter: one H2 per gate holding two or more planets on
    // the same side, headed "## Gate 12: Standstill | P-Sun, P-North Node". The
    // stats panel lists those gates; this is what it should say when one opens.
    let inConj = false;
    for (let i = 0; i < lines.length; i++) {
      const h1 = lines[i].match(/^#\s+(.+?)\s*$/);
      if (h1) { inConj = /^conjunctions?$/i.test(h1[1].trim()); continue; }
      if (!inConj) continue;
      const g = lines[i].match(/^##\s+Gate\s+(\d{1,2})\b/i);
      if (g) out.conjunctions[Number(g[1])] = cleanProse(sectionParas(lines, i + 1));
    }

    // the cross also has its own chapter here, with the profile-on-cross piece
    // the Foundation report does not always carry
    const crossParts: string[] = [];
    let inCross = false;
    for (const raw of lines) {
      const h1 = raw.match(/^#\s+(.+?)\s*$/);
      if (h1) { inCross = /\bcross\b/i.test(h1[1]); continue; }
      if (!inCross) continue;
      const sub = raw.match(/^#{2,3}\s+(.+?)\s*$/);
      if (sub) { crossParts.push("\u00a7" + sub[1].trim()); continue; }
      const t = raw.replace(/^\s*>\s*/, "").replace(/\*\*/g, "").trim();
      if (t && !/^-{3,}$/.test(t)) crossParts.push(t.replace(/^TLDR:?\s*/i, ""));
    }
    if (crossParts.length) {
      out.props.cross = [out.props.cross, crossParts.join("\n\n")].filter(Boolean).join("\n\n");
    }
  }

  // the life cycles, from the report's own timeline chapter
  if (foundation) {
    const lines = readFileSync(foundation, "utf8").split("\n");
    let inTimeline = false;
    for (let i = 0; i < lines.length; i++) {
      const h1 = lines[i].match(/^#\s+(.+?)\s*$/);
      if (h1) { inTimeline = /timeline|cycles?/i.test(h1[1]); continue; }
      if (!inTimeline) continue;
      const m = lines[i].match(/^##\s+(.+?):\s*(.+?)\s*\|\s*(.+?)\s*$/);
      if (m) {
        out.cycles.push({
          label: m[1].trim(), date: m[2].trim(), status: m[3].trim(),
          text: cleanProse(sectionParas(lines, i + 1)),
        });
      }
    }
  }

  // the profile popup opens at the lines themselves; the how-a-profile-works
  // preamble is not what Kaycee needs in front of a client
  if (out.props.profile) {
    const paras = out.props.profile.split("\n\n");
    const first = paras.findIndex((t) => t.startsWith("\u00a7") && /\bline\b/i.test(t));
    if (first > 0) out.props.profile = paras.slice(first).join("\n\n");
  }
  return out;
}

// ── Kaycee's library ────────────────────────────────────────────────────────
interface Chunk {
  source_kind?: string;
  title?: string;
  body?: string;
  metadata?: Record<string, string>;
}
// The library comes from the chunks table when it can be reached, and from the
// local dump otherwise, so a chart builds the same way here and on a server.
// Set HD_LIBRARY_LOCAL=1 to force the local copy while working on a sync that
// has not been pushed.
async function loadChunks(): Promise<Chunk[]> {
  return await loadLibraryChunks({ preferLocal: process.env.HD_LIBRARY_LOCAL === "1" });
}

function centerFunctions(chunks: Chunk[]): Record<Center, string[]> {
  const byTitle = new Map<string, Chunk>();
  for (const c of chunks) if (c.source_kind === "center") byTitle.set((c.title ?? "").trim(), c);
  const out = {} as Record<Center, string[]>;
  for (const [center, title] of Object.entries(CENTER_LIB_TITLE) as [Center, string][]) {
    const row = byTitle.get(title);
    const type = row?.metadata?.Type;
    if (!type) throw new Error(`HD Centers: no Type for "${title}" — cannot label its function.`);
    const parts = type.split(",").map((t) => t.trim()).filter(Boolean);
    for (const p of parts) if (!FUNCTIONS[p]) throw new Error(`Unknown center function "${p}" on ${title}.`);
    out[center] = parts;
  }
  return out;
}

/** Defined, undefined and open are three different things in Human Design, not
 *  two: undefined means the centre carries an activated gate but no completed
 *  channel, open means it carries nothing at all. Kaycee writes all three. */
interface CenterStates { theme: string; themes: string; defined: string; undefined: string; open: string }

/**
 * Kaycee's own words for an entry, wherever she put them.
 *
 * The field is called "Delphi Basic" in some databases, "Delphi Basic
 * Description" in others and "Delphi Free Chart" in the Channels, because it
 * was added at different times over months. That is a naming accident, not a
 * decision, and the chart should not care: it asks for her text and takes
 * whichever column holds it.
 *
 * Nothing else is client text. The Definitive Book's Keynote, Function and
 * DBHD Description are reference material for her and for the report engine,
 * and they were appearing on client cards above her own writing. Kaycee,
 * 2026-09-13: "I just want what's in the Delphi Basic field to show up
 * everywhere and remove the garbage data that's been pushed."
 *
 * If she adds another name for it one day, add it here and it works everywhere
 * at once. There is one list.
 */
const DELPHI_FIELDS = [
  "Delphi Basic",
  "Delphi Basic Description",
  "Delphi Free Chart",
] as const;

function delphiText(metadata?: Record<string, string> | null): string {
  const m = metadata ?? {};
  for (const f of DELPHI_FIELDS) {
    const t = (m[f] ?? "").toString().trim();
    if (t) return t;
  }
  return "";
}

interface GateMeta { name: string; circuit: string;
  quarter: string; basic: string; bridge: string }
/** Per-gate detail from her HD Gates database, for the gate popups. */
function gateMeta(chunks: Chunk[]): Record<number, GateMeta> {
  const out: Record<number, GateMeta> = {};
  for (const c of chunks) {
    if (c.source_kind !== "gate") continue;
    const m = c.metadata ?? {};
    const n = Number(m["Gate #"] ?? (c.title ?? "").match(/\d+/)?.[0]);
    if (!n) continue;
    out[n] = {
      name: (m["Gate Name"] ?? c.title ?? "").replace(/^\d+:\s*/, "").trim(),
      circuit: (m["Human Design Circuits"] ?? "").trim(),
      quarter: (m.Quarter ?? m["HD Quarters"] ?? "").replace(/^\d+:\s*/, "").trim(),
      // Kaycee's own words for the free tier, and for what this gate would do
      // if it arrived to bridge a split. Both authored per gate in Notion.
      basic: delphiText(m),
      bridge: (m["Delphi Bridge Text"] ?? "").trim(),
    };
  }
  return out;
}

/**
 * Kaycee's own short text for a value, whatever kind of value it is.
 *
 * Built so a withheld field can show what the difference between its possible
 * answers actually means: somebody told their Type is either Generator or
 * Projector learns nothing from the two words alone. Kaycee, 2026-09-12: "it
 * would help people see the difference and why it matters."
 *
 * Keyed by kind and by the value as it is written on a chart, so the lookup
 * works from the answer rather than from a database id. Only entries that
 * actually carry Delphi Basic text are included: a kind she has not written yet
 * simply has no hover, and starts having one the moment the column is filled
 * and the sync runs. Kaycee, 2026-09-12: "I know I still need to add Delphi
 * Basic columns to some of the databases... I'd like the function to be there."
 *
 * Today that means gates and profiles. Type, Authority, Definition and the
 * variables are wired and waiting.
 */
function basicByValue(chunks: Chunk[]): Record<string, Record<string, string>> {
  const out: Record<string, Record<string, string>> = {
    type: {}, authority: {}, profile: {}, definition: {}, gate: {}, variable: {}, channel: {},
    cross: {}, planet: {}, strategy: {}, frequencies: {}, profile_line: {}, variable_component: {},
    // the name of the page each cross key came from, so the chart can refuse
    // text whose cross is not the cross the provider named
    cross_page: {},
  };
  // "Triple Split Definition" and "Triple Split" have to land on the same key,
  // and so do "1 / 3" and "1/3: The Investigator Martyr".
  const norm = normValue;

  for (const c of chunks) {
    const kind = c.source_kind ?? "";
    // Strategy and Frequencies belong to Type, so their text lives on the Types
    // rows in two columns of their own, added 2026-09-13 with Kaycee's go-ahead.
    if (kind === "type") {
      const m = c.metadata ?? {};
      const k = normValue(c.title ?? "");
      if ((m["Delphi Strategy Basic"] ?? "").trim()) out.strategy[k] = m["Delphi Strategy Basic"].trim();
      if ((m["Delphi Frequencies Basic"] ?? "").trim()) out.frequencies[k] = m["Delphi Frequencies Basic"].trim();
    }
    const basic = delphiText(c.metadata);
    if (!basic) continue;
    // HD Variable Components: keyed by variable, component and number, the way
    // variableParts names each piece
    if (kind === "variable_component") {
      const m = c.metadata ?? {};
      const n = parseInt(String(m.Number ?? ""), 10);
      if (m.Variable && m.Component && n) {
        const v = String(m.Variable).startsWith("Body") ? "Body" : String(m.Variable).startsWith("Mind") ? "Mind" : m.Variable;
        out.variable_component[`${v}|${m.Component}|${n}`] = basic;
      }
      continue;
    }
    if (kind === "gate") {
      const n = Number((c.metadata ?? {})["Gate #"] ?? (c.title ?? "").match(/\d+/)?.[0]);
      if (n) out.gate[String(n)] = basic;
      continue;
    }
    // A cross is named three or four ways ("RAC of Eden 3", "Right Angle Cross
    // of Eden (11/12 | 46/25)"). Her Crosses database carries the gates in the
    // Cross field and the angle in the title, and it takes both, plus which
    // gate is the Personality Sun, to name one cross and one only.
    if (kind === "cross") {
      const k = crossKey(`${c.title ?? ""} ${(c.metadata ?? {}).Cross ?? ""}`);
      if (k && !(k in out.cross)) { out.cross[k] = basic; out.cross_page[k] = String(c.title ?? ""); }
      continue;
    }
    if (!(kind in out)) continue;
    const key = norm(c.title ?? "");
    if (key) out[kind][key] = basic;
  }
  return out;
}

/**
 * A cross, keyed the way a cross is actually told apart: its angle, its
 * Personality Sun, and its four gates. "Left Angle Cross of Demands (52/58 |
 * 21/48)" reads "L#52#21/48/52/58".
 *
 * Kaycee, 2026-09-15: the cross text was wrong on several charts. Two reasons,
 * both fixed by this key. Fifty of her quads are two crosses, a Juxtaposition
 * and a Left or Right Angle on the same four gates, so keying on the gates
 * alone let one overwrite the other and a Left Angle chart read the
 * Juxtaposition words. And the four variants of one cross differ only in which
 * gate is the Personality Sun, which the gates in order carry but two of her
 * entries pair up wrongly ("RAC of Eden 4 (11/6 | 12/36)", "LAC of Cycles 2
 * (54/32 | 53/42)"), so the sun and the set of gates are keyed apart. Text
 * without an angle gets no key, and the chart shows nothing rather than the
 * wrong cross.
 */
function crossKey(v: string): string {
  const m = v.match(/\(([\d\s/|]+)\)/);
  if (!m) return "";
  const a = /\b(lac|left angle)\b/i.test(v) ? "L" : /\b(rac|right angle)\b/i.test(v) ? "R"
    : /\b(jc|juxtaposition)\b/i.test(v) ? "J" : "";
  const g = m[1].split(/[^0-9]+/).filter(Boolean);
  if (!a || g.length !== 4) return "";
  return `${a}#${g[0]}#${[...g].sort((x, y) => Number(x) - Number(y)).join("/")}`;
}
/** "Left Angle Cross of Demands (52/58 | 21/48)" and "LAC of Demands" are both "demands". */
function crossName(v: string): string {
  return v.toLowerCase()
    .replace(/\((?:[\d\s/|]+)\)/g, "")
    .replace(/^\s*(the\s+)?(right angle|left angle|juxtaposition)\s+cross\s+of\s+/, "")
    .replace(/^\s*(rac|lac|jc)\s+of\s+/, "")
    .replace(/\bthe\b/g, "")
    .replace(/\d+/g, "")
    .replace(/[^a-z]/g, "");
}
const normValue = (v: string) =>
  v.toLowerCase().split(":")[0].replace(/\bdefinition\b/g, "").replace(/[^a-z0-9/]/g, "");

/**
 * Her Delphi Basic for one header field, as the chart writes the value.
 *
 * The chart provider and her databases name some answers differently. Where
 * the difference is a spelling, it is mapped here. "Ego" is two entries in her
 * Authorities database, Ego Manifested and Ego Projected, and which one is
 * decided by Type, never guessed. "Split Definition" is either Simple-Split or
 * Wide Split, and nothing on the chart says which yet, so it gets no text
 * rather than the wrong one.
 */
function metaBasic(field: string, value: string, type: string,
  lib: Record<string, Record<string, string>>): string {
  const t = (kind: string, v: string) => lib[kind]?.[normValue(v)] ?? "";
  switch (field) {
    case "Type": return t("type", value);
    case "Strategy": return t("strategy", type);
    case "Signature": return t("frequencies", type);
    // the header writes "1 / 3 Investigator Martyr"; her entry is "1/3: ..."
    case "Profile": return t("profile", (value.match(/\d\s*\/\s*\d/) ?? [""])[0]);
    case "Variables": return t("variable", value);
    case "Definition": return t("definition", value);
    case "Incarnation Cross": {
      // The provider names the cross; her library only supplies the words for it.
      // The chart never shows a page whose name is not the name the provider
      // gave, so a mismatched page can never reach a client's chart quietly.
      // Kaycee, 2026-09-16: "there are multiple crosses for the same gate ...
      // how do we make sure this doesn't happen in the future?"
      const k = crossKey(value);
      const text = lib.cross?.[k] ?? "";
      if (!text) return "";
      const page = lib.cross_page?.[k] ?? "";
      if (crossName(page) !== crossName(value)) {
        console.warn(`  ! no cross text: the provider says "${value}" and the nearest page is "${page}"`);
        return "";
      }
      return text;
    }
    case "Authority": {
      const a = value.trim().toLowerCase();
      if (a === "ego") return t("authority", type === "Manifestor" ? "Ego Manifested" : "Ego Projected");
      if (a === "lunar") return t("authority", "Lunar Authority");
      if (a === "mental") return t("authority", "Environment (Mental Projectors)");
      if (a === "self projected" || a === "self-projected") return t("authority", "Self Projected");
      return t("authority", value);
    }
    default: return "";
  }
}

/** The three states of a center in Kaycee's own words. Her HD Centers database
 *  carries both her fields and the Definitive Book's: the DBHD ones open with an
 *  all-caps banner and a population percentage and are written about a reader in
 *  the third person, hers are written to the person holding the chart. The chart
 *  is a client-facing document, so it uses hers. */
/** The opening n sentences of a passage, for somewhere too small to hold it all. */
function firstSentences(text: string, n: number): string {
  const clean = (text ?? "").replace(/\s+/g, " ").trim();
  const m = clean.match(new RegExp(`^(?:[^.!?]+[.!?]+){1,${n}}`));
  return (m ? m[0] : clean).trim();
}

function centerStates(chunks: Chunk[]): Record<Center, CenterStates> {
  const byTitle = new Map<string, Chunk>();
  for (const c of chunks) if (c.source_kind === "center") byTitle.set((c.title ?? "").trim(), c);
  const out = {} as Record<Center, CenterStates>;
  for (const [center, title] of Object.entries(CENTER_LIB_TITLE) as [Center, string][]) {
    const m = byTitle.get(title)?.metadata ?? {};
    const field = (key: string) => {
      const t = (m[key] ?? "").trim();
      if (!t) throw new Error(`HD Centers: "${title}" has no ${key}. The chart has nothing to say about that state.`);
      return t;
    };
    out[center] = {
      theme: (m["Not Self Themes"] ?? "").trim(),
      // what the centre is the center of, from her Themes column (added 09-13)
      themes: (m.Themes ?? "").trim(),
      defined: field("Delphi Defined Basic"),
      undefined: field("Delphi Undefined Basic"),
      open: field("Delphi Open Basic"),
    };
  }
  return out;
}

/** The tropical sign a placement falls in. The Rave wheel is fixed against the
 *  ecliptic, so a gate and line already name a longitude, and the sign is that
 *  longitude in thirty degree slices from 0 Aries. Checked against the Black
 *  Book anchor: gate 41 line 1 sits at 2 Aquarius. */
const ZODIAC = ["Aries", "Taurus", "Gemini", "Cancer", "Leo", "Virgo",
  "Libra", "Scorpio", "Sagittarius", "Capricorn", "Aquarius", "Pisces"] as const;
const ZODIAC_GLYPH: Record<string, string> = {
  Aries: "\u2648", Taurus: "\u2649", Gemini: "\u264A", Cancer: "\u264B",
  Leo: "\u264C", Virgo: "\u264D", Libra: "\u264E", Scorpio: "\u264F",
  Sagittarius: "\u2650", Capricorn: "\u2651", Aquarius: "\u2652", Pisces: "\u2653",
};
function signOf(gate: number, line: number, color = 1, tone = 1, base = 1) {
  const lon = longitudeOf(gate, line, color, tone, base);
  const norm = ((lon % 360) + 360) % 360;
  return { sign: ZODIAC[Math.floor(norm / 30)], degree: norm % 30, longitude: norm };
}

/** Sign is decided by where the planet actually is, not by which gate it is in.
 *  A gate spans 5.625 degrees so twelve gates cross a sign boundary, but at line
 *  level only twelve of the 384 gate-lines do, and the full fixing settles even
 *  those. Splitting a whole transitional gate in half was tried and was wrong in
 *  every case: the boundary falls at 0.98, 0.31 or 0.64 of the way through, never
 *  the middle, so Saturn at 50.2 came out half Scorpio when it is plainly Libra.
 *
 *  ON_BOUNDARY_LINES is kept only to note which placements sit on a boundary at
 *  all, since Kaycee reads that off the mandala. */
const SIGN_AT = (lon: number) => ZODIAC[Math.floor(((((lon % 360) + 360) % 360)) / 30)];
const SIGNS_BY_GATE: Record<number, string[]> = Object.fromEntries(
  GATE_RANGES.map((r) => {
    const first = SIGN_AT(r.start);
    const last = SIGN_AT(r.start + GATE_ARC_DEGREES - 1e-6);
    return [r.gate, first === last ? [first] : [first, last]];
  }),
);
/** The gate.line pairs whose 0.9375 degrees cross a boundary: twelve of 384. */
function lineOnBoundary(gate: number, line: number): string[] | null {
  const r = GATE_RANGES.find((x) => x.gate === gate);
  if (!r) return null;
  const a = r.start + (line - 1) * LINE_ARC_DEGREES;
  const b = a + LINE_ARC_DEGREES - 1e-9;
  return SIGN_AT(a) === SIGN_AT(b) ? null : [SIGN_AT(a), SIGN_AT(b)];
}

/** One or two sentences for the pills in a card: circuits and channel types from
 *  her library, the defined / open states from HD Centers, quarters too once the
 *  HD Quarters database is synced (it is not yet, so those simply have none). */
function tagInfo(chunks: Chunk[]): Record<string, string> {
  const out: Record<string, string> = {};
  const twoSentences = (t: string) => {
    const clean = t.replace(/\s+/g, " ").trim();
    const m = clean.match(/^(?:[^.!?]+[.!?]+){1,2}/);
    return (m ? m[0] : clean.slice(0, 220)).trim();
  };
  // Her Delphi Basic goes in whole; only the older Description is cut short.
  const put = (key: string, text: string, whole = true) => {
    const t = whole ? (text ?? "").replace(/\s+/g, " ").trim() : twoSentences(text ?? "");
    if (key && t) out[key.trim().toLowerCase()] = t;
  };
  for (const c of chunks) {
    const m = c.metadata ?? {};
    const name = (m.Name ?? c.title ?? "").trim();
    // Pills read her Delphi Basic. Kaycee, 2026-09-13: "There should be Delphi
    // Basic fields for those." Channel Types has none and keeps Description:
    // "the descriptions we had were fine." 
    if (c.source_kind === "circuit") put(name, delphiText(m));
    if (c.source_kind === "channel_type") put(name, m.Description ?? "", false);
    if (c.source_kind === "quarter") put(`quarter of ${name.replace(/^\d+:\s*/, "")}`, delphiText(m));
  }

  // No generic tooltip for the Defined / Undefined / Open pills. It used to be
  // the Definitive Book's text taken off whichever centre the library happened
  // to list first, which meant the Throat's "Defined" pill explained the Root.
  // Each centre's card now carries Kaycee's own text for the state it is in.
  return out;
}

function centerBiology(chunks: Chunk[]): Record<Center, string> {
  const byTitle = new Map<string, Chunk>();
  for (const c of chunks) if (c.source_kind === "center") byTitle.set((c.title ?? "").trim(), c);
  const out = {} as Record<Center, string>;
  for (const [center, title] of Object.entries(CENTER_LIB_TITLE) as [Center, string][]) {
    out[center] = (byTitle.get(title)?.metadata?.Biology ?? "").trim();
  }
  return out;
}

const pairKey = (a: number, b: number) => (a < b ? `${a}-${b}` : `${b}-${a}`);

/** channel -> { circuit id, her channel name, her Delphi Basic }, from HD Channels,
 *  back-filled from the HD Circuits database where a row leaves Circuit blank. */
interface ChannelMeta { circuit: CircuitId; name: string; basic: string; type: string }
function channelCircuits(chunks: Chunk[]): Map<string, ChannelMeta> {
  const byName = new Map<string, CircuitId>();
  for (const c of CIRCUITS) byName.set(c.name.toLowerCase(), c.id);
  const resolve = (raw: string | undefined): CircuitId | null => {
    const id = byName.get((raw ?? "").trim().toLowerCase());
    return id ?? null;
  };

  // reverse direction: each circuit page lists its channels
  const fromCircuitDb = new Map<string, CircuitId>();
  for (const c of chunks) {
    if (c.source_kind !== "circuit") continue;
    const id = resolve(c.metadata?.Name ?? c.title);
    if (!id) continue;
    for (const m of (c.metadata?.["Human Design Channels"] ?? "").matchAll(/(\d{1,2})\s*-\s*(\d{1,2})/g)) {
      fromCircuitDb.set(pairKey(+m[1], +m[2]), id);
    }
  }

  const out = new Map<string, ChannelMeta>();
  for (const c of chunks) {
    if (c.source_kind !== "channel") continue;
    const name = (c.metadata?.Name ?? c.title ?? "").trim();
    const m = name.match(/(\d{1,2})\s*-\s*(\d{1,2})/);
    if (!m) continue;
    const key = pairKey(+m[1], +m[2]);
    const circuit = resolve(c.metadata?.Circuit) ?? fromCircuitDb.get(key) ?? null;
    if (!circuit) throw new Error(`No circuit for channel ${key} ("${name}") in the library.`);
    out.set(key, {
      circuit, name,
      // Channel Type and the circuit are classification and stay: Kaycee,
      // 2026-09-13, "I still want to know the channel type and the circuitry,
      // gate center". Keynote is The Definitive Book's and goes; her own text
      // takes its place, which no chart was showing at all before now.
      basic: delphiText(c.metadata as Record<string, string> | undefined),
      type: (c.metadata?.["Channel Type"] ?? c.metadata?.Type ?? "").trim(),
    });
  }
  for (const ch of CHANNELS) {
    const key = pairKey(ch.gates[0], ch.gates[1]);
    if (!out.has(key)) {
      const circuit = fromCircuitDb.get(key);
      if (!circuit) throw new Error(`Channel ${key} is missing from the synced HD Channels database.`);
      out.set(key, { circuit, name: `${key}: The Channel of ${ch.name}`, basic: "", type: "" });
    }
  }
  return out;
}

// ── channel geometry, pulled straight out of the branded SVG ────────────────
interface HalfGeom {
  gate: number;
  el: El;
  box: BBox;
  /** unit vector pointing the way the light travels through this half */
  ux: number; uy: number;
  /** how far the light travels along that axis */
  len: number;
  /** rotation (degrees) of the axis, for the sweeping band */
  deg: number;
  /** midpoint of the half, the band's pivot */
  mx: number; my: number;
  /** a few legs in the integration cluster are drawn once but belong to two
   *  channels; those share the tube as parallel stripes */
  stripe: number; stripes: number;
}
interface ChannelGeom {
  key: string;
  gates: [number, number];
  circuit: CircuitId;
  name: string;
  basic: string;
  type: string;
  source: Center;
  target: Center;
  srcGate: number;
  tgtGate: number;
  slot: number;          // cascade position (0 = furthest from the Throat)
  halves: HalfGeom[];    // [source half, target half]; a few are one piece
  arrow: { x: number; y: number; ux: number; uy: number };
}

/** Every point a shape is built from. */
function shapePoints(el: El): [number, number][] {
  const at = (n: string) => el.attrs.match(new RegExp(`\\b${n}="([^"]*)"`))?.[1] ?? "";
  if (el.tag === "rect") {
    const x = +at("x"), y = +at("y"), w = +at("width"), h = +at("height");
    return [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
  }
  if (el.tag === "polygon" || el.tag === "polyline") {
    const n = (at("points").match(/-?\d*\.?\d+/g) ?? []).map(Number);
    const pts: [number, number][] = [];
    for (let i = 0; i + 1 < n.length; i += 2) pts.push([n[i], n[i + 1]]);
    return pts;
  }
  return pathPoints(at("d"));
}

/** A channel leg is a long thin shape, so its principal axis is the direction
 *  energy travels through it. Straight legs and the diagonal ones in the
 *  integration cluster both come out right, which bounding boxes alone did not.
 *  `toward` only fixes the sign: which end is upstream. */
function halfGeom(gate: number, el: El, box: BBox, toward: [number, number]): HalfGeom {
  const pts = shapePoints(el);
  const n = pts.length || 1;
  const mx = pts.reduce((a, p) => a + p[0], 0) / n;
  const my = pts.reduce((a, p) => a + p[1], 0) / n;
  let sxx = 0, syy = 0, sxy = 0;
  for (const [px, py] of pts) {
    sxx += (px - mx) ** 2; syy += (py - my) ** 2; sxy += (px - mx) * (py - my);
  }
  const theta = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  let ux = Math.cos(theta), uy = Math.sin(theta);
  if (ux * toward[0] + uy * toward[1] < 0) { ux = -ux; uy = -uy; }

  const proj = pts.map(([px, py]) => (px - mx) * ux + (py - my) * uy);
  const len = pts.length ? Math.max(...proj) - Math.min(...proj) : 0;
  return {
    gate, el, box, ux, uy, len,
    deg: (Math.atan2(uy, ux) * 180) / Math.PI,
    mx, my, stripe: 0, stripes: 1,
  };
}

/** Every <g> in the branded SVG that could hold a leg for a given channel, most
 *  specific first. Most channels have their own two-gate group; the integration
 *  cluster shares a four-gate group for the pieces it does not draw separately. */
function channelGroupFinder(svg: string): (a: number, b: number) => string[] {
  const groups: { id: string; nums: number[] }[] = [];
  for (const m of svg.matchAll(/<g id="(_[\d][\d\-]*(?:-G)?)"/g)) {
    groups.push({ id: m[1], nums: (m[1].match(/\d+/g) ?? []).map(Number) });
  }
  return (a, b) =>
    groups
      .filter((g) => g.nums.includes(a) && g.nums.includes(b))
      .sort((x, y) => x.nums.length - y.nums.length)
      .map((g) => g.id);
}

/** The leg shape gate N owns for this channel. The design draws a separate
 *  variant per active-channel combination, so take the most specific group that
 *  has one; the integration cluster falls through to the four-gate group. */
function legFor(svg: string, groupIds: string[], gate: number): El | null {
  for (const gid of groupIds) {
    const body = groupBody(svg, gid);
    if (!body) continue;
    const els = elementsIn(body, "personality-");
    const exact = els.get(`personality-${gate}`);
    if (exact) return exact;
    for (const [id, el] of els) if (new RegExp(`^personality-${gate}(-|$)`).test(id)) return el;
  }
  return null;
}

/** Direction of flow and the cascade schedule, from the channel graph. */
function flowModel(circuits: Map<string, ChannelMeta>, centerY: Record<Center, number>) {
  const edges = CHANNELS.map((c) => ({
    key: pairKey(c.gates[0], c.gates[1]),
    gates: c.gates as [number, number],
    ca: centerOf(c.gates[0]),
    cb: centerOf(c.gates[1]),
  }));

  // hops from each center to the Throat across the whole 36-channel graph
  const adj = new Map<Center, Center[]>();
  for (const e of edges) {
    (adj.get(e.ca) ?? adj.set(e.ca, []).get(e.ca)!).push(e.cb);
    (adj.get(e.cb) ?? adj.set(e.cb, []).get(e.cb)!).push(e.ca);
  }
  const dist = new Map<Center, number>([["throat", 0]]);
  let frontier: Center[] = ["throat"];
  while (frontier.length) {
    const next: Center[] = [];
    for (const c of frontier) {
      for (const n of adj.get(c) ?? []) {
        if (!dist.has(n)) { dist.set(n, dist.get(c)! + 1); next.push(n); }
      }
    }
    frontier = next;
  }

  // direction: toward the Throat; ties go from the lower center to the higher
  const dir = new Map<string, { source: Center; target: Center; srcGate: number; tgtGate: number }>();
  for (const e of edges) {
    const [ga, gb] = e.gates;
    let srcGate: number;
    const forced = FLOW_OVERRIDE[e.key];
    if (forced === ga || forced === gb) srcGate = forced;
    else {
      const da = dist.get(e.ca)!, db = dist.get(e.cb)!;
      if (da !== db) srcGate = da > db ? ga : gb;
      else srcGate = centerY[e.ca] > centerY[e.cb] ? ga : gb;
    }
    const tgtGate = srcGate === ga ? gb : ga;
    dir.set(e.key, { source: centerOf(srcGate), target: centerOf(tgtGate), srcGate, tgtGate });
  }

  // longest run of hops from a center down to the Throat, following the arrows
  const outFrom = new Map<Center, Center[]>();
  for (const e of edges) {
    const d = dir.get(e.key)!;
    (outFrom.get(d.source) ?? outFrom.set(d.source, []).get(d.source)!).push(d.target);
  }
  const depthMemo = new Map<Center, number>();
  const depth = (c: Center): number => {
    if (c === "throat") return 0;
    const hit = depthMemo.get(c);
    if (hit !== undefined) return hit;
    depthMemo.set(c, 0); // guard against any unexpected cycle
    const d = Math.max(0, ...(outFrom.get(c) ?? []).map((n) => 1 + depth(n)));
    depthMemo.set(c, d);
    return d;
  };
  const maxDepth = Math.max(...(Object.keys(CENTER_SVG_ID) as Center[]).map(depth));

  return { dir, slotOf: (source: Center) => (maxDepth - depth(source)) * 2, slots: maxDepth * 2 + 2 };
}

function buildChannels(
  svg: string,
  circuits: Map<string, ChannelMeta>,
  centerBox: Record<Center, BBox>,
): { channels: ChannelGeom[]; slots: number } {
  const groupFor = channelGroupFinder(svg);
  const centerY = Object.fromEntries(
    (Object.keys(centerBox) as Center[]).map((c) => [c, cy(centerBox[c])]),
  ) as Record<Center, number>;
  const { dir, slotOf, slots } = flowModel(circuits, centerY);

  const channels: ChannelGeom[] = [];
  for (const ch of CHANNELS) {
    const key = pairKey(ch.gates[0], ch.gates[1]);
    const gids = groupFor(ch.gates[0], ch.gates[1]);
    if (!gids.length) throw new Error(`branded SVG has no group for channel ${key}`);
    const d = dir.get(key)!;
    const meta = circuits.get(key)!;

    const found = [d.srcGate, d.tgtGate]
      .map((g) => ({ gate: g, el: legFor(svg, gids, g) }))
      .filter((l): l is { gate: number; el: El } => l.el !== null)
      .map((l) => ({ ...l, box: bboxOfEl(l.el) }));
    if (!found.length) throw new Error(`no leg shapes at all for channel ${key}`);

    // sign each leg off the centers it joins: the upstream leg leads away from
    // its own center, the downstream leg points into the one it feeds
    const src = [cx(centerBox[d.source]), cy(centerBox[d.source])] as [number, number];
    const tgt = [cx(centerBox[d.target]), cy(centerBox[d.target])] as [number, number];
    const halves: HalfGeom[] = found.length === 2
      ? found.map((leg, i) => halfGeom(leg.gate, leg.el, leg.box,
          i === 0
            ? [cx(leg.box) - src[0], cy(leg.box) - src[1]]
            : [tgt[0] - cx(leg.box), tgt[1] - cy(leg.box)]))
      : [halfGeom(found[0].gate, found[0].el, found[0].box, [tgt[0] - src[0], tgt[1] - src[1]])];

    // the arrowhead rides the middle of the channel: for a two-leg channel that
    // is where the legs meet, upstream end of the downstream leg
    const t = halves[halves.length - 1];
    const back = halves.length === 2 ? t.len * 0.5 : 0;
    const ax = t.mx - t.ux * back, ay = t.my - t.uy * back;
    channels.push({
      key, gates: ch.gates as [number, number], circuit: meta.circuit, name: meta.name,
      basic: meta.basic, type: meta.type,
      source: d.source, target: d.target, srcGate: d.srcGate, tgtGate: d.tgtGate,
      slot: slotOf(d.source), halves: halves as HalfGeom[], arrow: { x: ax, y: ay, ux: t.ux, uy: t.uy },
    });
  }
  // a leg drawn once but shared by two channels (gate 20 in the integration
  // cluster) becomes parallel stripes so both circuits stay readable
  const usage = new Map<string, HalfGeom[]>();
  for (const ch of channels) {
    for (const h of ch.halves) {
      const k = shapeKey(h.el);
      (usage.get(k) ?? usage.set(k, []).get(k)!).push(h);
    }
  }
  for (const [, list] of usage) {
    if (list.length < 2) continue;
    list.forEach((h, i) => { h.stripe = i; h.stripes = list.length; });
  }
  // arrows sit on their own stripe
  for (const ch of channels) {
    const t = ch.halves[ch.halves.length - 1];
    const off = ((t.stripe + 0.5) / t.stripes - 0.5) * TUBE;
    ch.arrow = { x: ch.arrow.x - t.uy * off, y: ch.arrow.y + t.ux * off, ux: t.ux, uy: t.uy };
  }

  // sanity: every arrow must point at the center it feeds, or the geometry
  // guesswork above has drifted and the picture would teach the wrong thing
  for (const ch of channels) {
    const tb = centerBox[ch.target];
    const dot = ch.arrow.ux * (cx(tb) - ch.arrow.x) + ch.arrow.uy * (cy(tb) - ch.arrow.y);
    if (dot <= 0) {
      throw new Error(
        `arrow on ${ch.name} points away from the ${ch.target} center (dot ${dot.toFixed(1)})`,
      );
    }
  }

  return { channels, slots };
}

/** Identity of a shape, so two channels reusing one leg can be detected. */
/** Which legs are the same drawn shape. It compared only a rect's left edge,
 *  so legs in the same column (47 and 5; 23, 8, 14, 1 and 2) were taken for one
 *  shared leg and split into half-width stripes with their arrows pushed off
 *  centre. Kaycee, 2026-09-13: "some of the circuitry arrows are misaligned and
 *  the coloring is not uniform". The whole shape decides now. */
function shapeKey(el: El): string {
  const a = el.attrs;
  const pick = (k: string) => a.match(new RegExp(`\\b${k}="([^"]*)"`))?.[1] ?? "";
  if (el.tag === "rect") return `rect|${pick("x")}|${pick("y")}|${pick("width")}|${pick("height")}`;
  return el.tag + "|" + (pick("d") || pick("points") || a);
}

// ── brand marks ─────────────────────────────────────────────────────────────
// The logo, the know thyself mark and the tab icon ship with the code, so a
// chart built on the server has them. They used to be read from Kaycee's Desktop.
const BRAND_DIR = join(process.cwd(), "assets", "brand");

/** An SVG from the brand folder as a data URI, or "" if it is not there. */
function brandMark(file: string): string {
  const path = join(BRAND_DIR, file);
  // Never the reason a chart cannot be made (Kaycee, 2026-09-13); the push check
  // guarantees these files are in the code, so this is only a last resort.
  if (!existsSync(path)) { console.error(`brand mark missing: ${path}`); return ""; }
  return `data:image/svg+xml;base64,${readFileSync(path).toString("base64")}`;
}

// The Delphi D as the browser tab icon. The brand file is a 750x750 canvas with
// the letter sitting off-centre on a white background that overruns the canvas,
// which at 16px would render as a speck in a white field. So: lift the glyph out
// and re-mount it on a square cropped to the letter, with a white rounded plate
// behind it so it stays legible on a dark tab strip as well as a light one. The
// crop is measured from this specific file; if the logo is ever redrawn, the
// icon needs re-measuring, and the fallback below keeps it merely ugly, never
// broken.
const FAVICON_BOX = "112 95 556 556";

function favicon(): string {
  const path = join(BRAND_DIR, "Delphi Small Logo.svg");
  if (!existsSync(path)) { console.error(`brand mark missing: ${path}`); return ""; }
  const src = readFileSync(path, "utf8");
  const glyph = /<path[^>]*\sd="([^"]+)"/.exec(src)?.[1];
  const svg = glyph
    ? `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${FAVICON_BOX}">` +
      `<rect x="112" y="95" width="556" height="556" rx="98" fill="#ffffff"/>` +
      `<g transform="translate(140,0)"><g transform="translate(4.588807,587.006321)">` +
      `<path fill="#845095" d="${glyph}"/></g></g></svg>`
    : src;
  return `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;
}

// ── brand font (Montserrat) ─────────────────────────────────────────────────
// Shipped with the code rather than fetched and cached. The cache lived in
// .cache/fonts, which does not exist on a server and cannot be created there:
// the first chart anybody made through the website died on
// "ENOENT: mkdir '.cache/fonts'". Kaycee, from her phone, 2026-09-09.
// Montserrat is under the Open Font License, so it travels with the repo.
const FONT_BUNDLED = "assets/fonts";
const FONT_DIR = join(cacheRoot(), "fonts");
const FONT_WEIGHTS = [400, 600];

/** Where this weight actually is, bundled first. */
function fontPath(w: number): string | null {
  for (const dir of [FONT_BUNDLED, FONT_DIR]) {
    const p = join(dir, `Montserrat-${w}.ttf`);
    if (existsSync(p)) return p;
  }
  return null;
}

async function montserrat(): Promise<Map<number, Buffer>> {
  const out = new Map<number, Buffer>();
  // Everything present already: the ordinary case, and the only one on a server.
  if (FONT_WEIGHTS.every((w) => fontPath(w))) {
    for (const w of FONT_WEIGHTS) out.set(w, readFileSync(fontPath(w)!));
    return out;
  }
  try {
    mkdirSync(FONT_DIR, { recursive: true });
  } catch {
    // Read-only filesystem. Nothing to cache into, and nothing worth failing for.
    return out;
  }
  const missing = FONT_WEIGHTS.filter((w) => !existsSync(join(FONT_DIR, `Montserrat-${w}.ttf`)));
  if (missing.length) {
    try {
      const css = await (await fetch(
        `https://fonts.googleapis.com/css2?family=Montserrat:wght@${FONT_WEIGHTS.join(";")}`,
        { headers: { "User-Agent": "Mozilla/4.0" } },   // old UA => .ttf instead of .woff2
      )).text();
      const blocks = css.split("@font-face");
      for (const w of FONT_WEIGHTS) {
        const block = blocks.find((b) => b.includes(`font-weight: ${w}`));
        const url = block?.match(/url\((https:[^)]+\.ttf)\)/)?.[1];
        if (!url) continue;
        const buf = Buffer.from(await (await fetch(url)).arrayBuffer());
        try {
          writeFileSync(join(FONT_DIR, `Montserrat-${w}.ttf`), buf);
        } catch { /* the bundled copy is the one that matters */ }
      }
    } catch {
      console.warn("  (could not fetch Montserrat; falling back to system fonts)");
    }
  }
  for (const w of FONT_WEIGHTS) {
    const p = fontPath(w);
    if (p) out.set(w, readFileSync(p));
  }
  return out;
}

// ── canvas ──────────────────────────────────────────────────────────────────
const FONT_STACK = "Montserrat, 'Helvetica Neue', Helvetica, Arial, sans-serif";
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const r2 = (n: number) => Math.round(n * 100) / 100;

/** One side of a connection, as the provider describes them. */
interface ConnectionPerson {
  name: string;
  type: string;
  strategy: string;
  authority: string;
  age?: number;
  definedCenters: string[];
  openCenters: string[];
  channels: string[];
  gates: number[];
  personality: { planet: string; gate: number; line: number; fixingState?: string }[];
  design: { planet: string; gate: number; line: number; fixingState?: string }[];
}

/**
 * A connection, flattened for the page.
 *
 * The chart is a baked file, so the pair is resolved at build time and travels
 * with it. Everything the Relationship module draws and every list in the
 * control panel comes from here.
 */
interface ConnectionScene {
  a: ConnectionPerson;
  b: ConnectionPerson;
  definedTogether: string[];
  openTogether: string[];
  definitionLabel: string;
  channels: { kind: string; label: string; name: string; gates: number[] }[];
  bodygraphSvg?: string;
}

interface SceneData {
  /** a second person, present only when the chart was built with a partner */
  connection?: ConnectionScene;
  /** natal astrology, present only on a client chart */
  astro?: AstroChart;
  /** The World, astro-cartography: each side's sky, for an exact birth time. */
  world?: WorldData | null;
  /** the design side, read at the design instant */
  astroDesign?: AstroChart;
  /** what the provider does not send: Earth, retrograde, combustion, dignity,
   *  unaspected bodies and the derivable house systems, per side, plus the
   *  aspects between the two charts. */
  astroExtras?: { personality: ChartExtras; design: ChartExtras | null;
    synastry: ReturnType<typeof crossAspects> };
  client?: ClientCtx;                       // set when rendering a real chart
  inner: Record<string, string>;            // skin id -> neutralized bodygraph markup
  plain?: string;                           // the chart as the design draws it
  transit?: string;                         // the same chart with today's sky over it
  /** the pair on one graph, drawn from the same source as `plain` */
  composite?: string;
  sky?: { date: string; time: string; positions: { planet: string; gate: number; line: number; fixingState: string }[] };
  read?: DayRead;
  channels: ChannelGeom[];
  slots: number;
  centerBox: Record<Center, BBox>;
  fn: Record<Center, string[]>;
  biology: Record<Center, string>;
  tagInfo: Record<string, string>;
  gateInfo: Record<number, GateMeta>;
  /** Kaycee's short text per value, by kind. Empty for a kind she has not
   *  written a Delphi Basic column for yet. */
  basicLib?: Record<string, Record<string, string>>;
  states: Record<Center, CenterStates>;
  lineName: (g: number, l: number) => string;
  anchors: Record<number, { x: number; y: number }>;
}

interface LabelSpot { x: number; y: number; side: "L" | "R"; ax: number; ay: number }

function placeLabels(centerBox: Record<Center, BBox>, maxY: number): Record<Center, LabelSpot> {
  const out = {} as Record<Center, LabelSpot>;
  for (const side of ["L", "R"] as const) {
    const list = (Object.keys(CENTER_SVG_ID) as Center[])
      .filter((c) => LABEL_SIDE[c] === side)
      .sort((a, b) => cy(centerBox[a]) - cy(centerBox[b]));
    let last = -Infinity;
    for (const c of list) {
      const y = Math.min(Math.max(toCanvasY(cy(centerBox[c])), last + 84), maxY);
      last = y;
      out[c] = {
        x: side === "L" ? OX + LY.tx - 48 : OX + LY.tx + BG_W * LY.sc + 48,
        y,
        side,
        ax: side === "L" ? toCanvasX(centerBox[c].x1) : toCanvasX(centerBox[c].x2),
        ay: toCanvasY(cy(centerBox[c])),
      };
    }
  }
  return out;
}

function labelCard(center: Center, spot: LabelSpot, fns: string[], skin: Skin, isOpen: boolean): string {
  const anchor = spot.side === "L" ? "end" : "start";
  const dir = spot.side === "L" ? -1 : 1;
  const name = CENTER_DISPLAY[center].toUpperCase();
  // function chips, laid out away from the bodygraph
  let cxp = 0;
  const order = spot.side === "L" ? [...fns].reverse() : fns;
  const chips = order.map((f) => {
    const w = 15 + f.length * 7.2;
    const x = spot.side === "L" ? -(cxp + w) : cxp;
    cxp += w + 7;
    // filled chip = this center is defined; outlined chip = open in this chart
    const box = isOpen
      ? `fill="none" stroke="${FUNCTIONS[f]}" stroke-width="1" stroke-opacity=".8"`
      : `fill="${FUNCTIONS[f]}" fill-opacity="${skin.id === "night" ? 0.85 : 0.55}"`;
    return (
      `<g class="chip"><rect x="${r2(x)}" y="6" rx="8" height="17" width="${r2(w)}" ${box}></rect>` +
      `<text x="${r2(x + w / 2)}" y="18.5" text-anchor="middle" font-size="10" ` +
      `letter-spacing=".06em" font-weight="600" ` +
      `fill="${isOpen ? skin.muted : "#231f33"}">${esc(f.toUpperCase())}</text></g>`
    );
  }).join("");

  const elbow = spot.x + dir * 14;
  const leader =
    `<path class="leader" d="M ${r2(spot.x + dir * 6)},${r2(spot.y)} L ${r2(elbow)},${r2(spot.y)} ` +
    `L ${r2(spot.ax - dir * 6)},${r2(spot.ay)}" fill="none" stroke="${skin.border}" ` +
    `stroke-width="1" stroke-linecap="round" stroke-linejoin="round" stroke-dasharray="1 3"></path>` +
    `<circle cx="${r2(spot.ax - dir * 6)}" cy="${r2(spot.ay)}" r="2.2" fill="${skin.border}"></circle>`;

  return (
    `${leader}<g class="clabel" data-center="${center}" transform="translate(${r2(spot.x)},${r2(spot.y)})">` +
    `<text x="0" y="-4" text-anchor="${anchor}" font-size="15.5" font-weight="600" ` +
    `letter-spacing=".1em" fill="${skin.ink}">${esc(name)}</text>${chips}</g>`
  );
}

function legendBlock(x: number, y: number, skin: Skin, stack = false): string {
  const head = (t: string, lx: number, ly: number) =>
    `<text x="${lx}" y="${ly}" font-size="10" font-weight="600" letter-spacing=".18em" ` +
    `fill="${skin.muted}">${esc(t)}</text>`;
  let s = head("CENTER FUNCTION", x, y);
  let cxp = x;
  for (const f of FUNCTION_ORDER) {
    const w = 15 + f.length * 7.2;
    s += `<rect x="${r2(cxp)}" y="${y + 10}" rx="8" width="${r2(w)}" height="17" fill="${FUNCTIONS[f]}" ` +
      `fill-opacity="${skin.id === "night" ? 0.85 : 0.55}"></rect>` +
      `<text x="${r2(cxp + w / 2)}" y="${y + 22.5}" text-anchor="middle" font-size="10" ` +
      `font-weight="600" letter-spacing=".06em" fill="#231f33">${esc(f.toUpperCase())}</text>`;
    cxp += w + 8;
  }
  const x2 = stack ? x : x + 560;
  const y2 = stack ? y + 48 : y;
  s += head("CIRCUITRY", x2, y2);
  CIRCUITS.forEach((c, i) => {
    const col = i % 2, row = Math.floor(i / 2);
    const lx = x2 + col * 250, ly = y2 + 14 + row * 19;
    s += `<rect x="${lx}" y="${ly - 8}" width="22" height="4" rx="2" fill="${c.color}"></rect>` +
      `<text x="${lx + 30}" y="${ly - 2}" font-size="11" fill="${skin.ink}">${esc(c.name)}</text>`;
  });
  return s;
}

/** The Herschel Uranus symbol, drawn rather than typed: that codepoint is not
 *  in the fonts resvg can reach, so it rasterizes as tofu. Same drawing as the
 *  standalone placement images. */
function uranusGlyph(x: number, y: number, color: string, scale = 1): string {
  const c = x + 5 * scale;
  return `<g stroke="${color}" stroke-width="1.4" fill="none" stroke-linecap="round">` +
    `<line x1="${c - 4.4}" y1="${y - 10.5}" x2="${c - 4.4}" y2="${y - 2.2}"></line>` +
    `<line x1="${c + 4.4}" y1="${y - 10.5}" x2="${c + 4.4}" y2="${y - 2.2}"></line>` +
    `<line x1="${c - 4.4}" y1="${y - 6.4}" x2="${c + 4.4}" y2="${y - 6.4}"></line>` +
    `<line x1="${c}" y1="${y - 6.4}" x2="${c}" y2="${y - 0.8}"></line>` +
    `<circle cx="${c}" cy="${y + 1}" r="1.7" fill="${color}" stroke="none"></circle></g>`;
}

/** A planet glyph in a placement table, marked so hovering the glyph itself
 *  reads the planet (her Planets Delphi Basic) and the rest of the row reads
 *  the gate. */
function pglyph(planet: string, inner: string): string {
  return `<g class="pgl" data-pname="${esc(planet)}">${inner}</g>`;
}

/** Placement column, pared to glyph and gate.line. The planet name and gate
 *  name live in the hover tip and the click card instead. Design red on the
 *  left, Personality on the right, same order as her placement images. */
function placementTable(
  side: "Personality" | "Design", client: ClientCtx, skin: Skin, x: number, y: number,
): string {
  const isDesign = side === "Design";
  const key = isDesign ? "design" : "personality";
  const accent = isDesign ? DESIGN_RED : skin.ink;
  const headCol = isDesign ? DESIGN_RED : "#845095";
  const zebra = skin.id === "night" ? "rgba(255,255,255,.045)" : "#f6f2f7";
  const subs = isDesign ? client.subtitle.design : client.subtitle.personality;

  const glyphX = 14, gateX = 52, rowH = 30;
  const byPlanet = new Map(client.acts.filter((a) => a.side === key).map((a) => [a.planet, a]));

  let s = `<g class="ptable" data-side="${key}" transform="translate(${x},${y})">`;
  s += `<text x="${TABLE_W / 2}" y="0" text-anchor="middle" font-size="13" font-weight="600" ` +
    `letter-spacing=".16em" fill="${accent}">${side.toUpperCase()}</text>`;
  subs.forEach((line, i) => {
    s += `<text x="${TABLE_W / 2}" y="${17 + i * 13}" text-anchor="middle" font-size="8.5" ` +
      `fill="${skin.muted}">${esc(line)}</text>`;
  });
  const headY = 24 + subs.length * 13;
  s += `<line x1="6" y1="${headY}" x2="${TABLE_W - 6}" y2="${headY}" stroke="${headCol}" stroke-width="1.2"></line>`;

  ALL_PLANET_ROWS.forEach((planet, i) => {
    const a = byPlanet.get(planet);
    if (!a) return;
    const ry = headY + 28 + i * rowH;
    s += `<g class="prow" data-planet="${planetId(planet)}" data-side="${key}" ` +
      `data-gate="${a.gate}" data-line="${a.line}">`;
    s += `<rect x="2" y="${ry - 19}" width="${TABLE_W - 4}" height="${rowH}" rx="7" ` +
      `fill="${i % 2 === 1 ? zebra : "transparent"}"></rect>`;
    s += pglyph(planet, planet === "Uranus"
      ? uranusGlyph(glyphX, ry, accent, 1.15)
      : `<text x="${glyphX}" y="${ry}" font-size="17" fill="${accent}">${esc(PLANET_GLYPHS[planet])}</text>`);
    s += `<text x="${gateX}" y="${ry}" font-size="15" font-weight="600" fill="${accent}">${a.gate}.${a.line}</text>`;
    if (a.fix) {
      s += `<text x="${gateX + 36}" y="${ry}" font-size="12" fill="${accent}">${a.fix}</text>`;
    }
    s += `</g>`;
  });
  return s + `</g>`;
}

/**
 * One person's column on a connection chart.
 *
 * Modelled on the transit view's merged column, which is how Kaycee already
 * reads two parties side by side: one row per planet, both of that person's
 * sides in the row. Their colour carries who it is, the darker tone for
 * Personality and the lighter for Design, so black and red are free to go.
 */
function pairTable(
  person: { name: string; personality: { planet: string; gate: number; line: number }[];
            design: { planet: string; gate: number; line: number }[] },
  base: string, skin: Skin, x: number, y: number, side: "left" | "right",
): string {
  const zebra = skin.id === "night" ? "rgba(255,255,255,.045)" : "#f6f2f7";
  const rowH = 30, W = TABLE_W + 18;
  const byP = new Map(person.personality.map((p) => [p.planet, p]));
  const byD = new Map(person.design.map((p) => [p.planet, p]));
  const dark = personInk(base, "personality");
  const light = personInk(base, "design");
  let s = `<g class="ptable" data-side="pair-${side}" transform="translate(${x},${y})">`;
  s += `<text x="${W / 2}" y="0" text-anchor="middle" font-size="12" font-weight="600" ` +
    `letter-spacing=".16em" fill="${dark}">${esc(person.name.toUpperCase())}</text>`;
  const headY = 18;
  s += `<line x1="6" y1="${headY}" x2="${W - 6}" y2="${headY}" stroke="${dark}" stroke-width="1.6"></line>`;
  s += `<text x="${W * 0.3}" y="${headY + 15}" text-anchor="middle" font-size="9" ` +
    `letter-spacing=".12em" fill="${dark}">PERS</text>`;
  s += `<text x="${W * 0.78}" y="${headY + 15}" text-anchor="middle" font-size="9" ` +
    `letter-spacing=".12em" fill="${light}">DESIGN</text>`;
  ALL_PLANET_ROWS.forEach((planet, i) => {
    const p = byP.get(planet), d = byD.get(planet);
    if (!p && !d) return;
    const ry = headY + 40 + i * rowH;
    if (i % 2 === 0) {
      s += `<rect x="4" y="${ry - 19}" width="${W - 8}" height="${rowH - 4}" rx="6" fill="${zebra}"></rect>`;
    }
    s += pglyph(planet, `<text x="${W / 2}" y="${ry}" text-anchor="middle" font-size="13" fill="${skin.muted}">` +
      `${esc(PLANET_GLYPHS[planet] ?? planet)}</text>`);
    if (p) {
      s += `<text class="prow" data-gate="${p.gate}" x="${W * 0.3}" y="${ry}" text-anchor="middle" ` +
        `font-size="14" font-weight="600" fill="${dark}">${p.gate}.${p.line}</text>`;
    }
    if (d) {
      s += `<text class="prow" data-gate="${d.gate}" x="${W * 0.78}" y="${ry}" text-anchor="middle" ` +
        `font-size="14" font-weight="600" fill="${light}">${d.gate}.${d.line}</text>`;
    }
  });
  return s + `</g>`;
}

/** The transit view's own columns, as Kaycee laid them out: the client's two
 *  sides folded into one on the left with the planet glyph between the two
 *  numbers, and the sky on the right with its glyph on the outside. One row per
 *  planet, so the eye can run straight across from their placement to today's. */
function mergedClientTable(client: ClientCtx, skin: Skin, x: number, y: number): string {
  const zebra = skin.id === "night" ? "rgba(255,255,255,.045)" : "#f6f2f7";
  const rowH = 30, W = TABLE_W + 18;
  const byP = new Map(client.acts.filter((a) => a.side === "personality").map((a) => [a.planet, a]));
  const byD = new Map(client.acts.filter((a) => a.side === "design").map((a) => [a.planet, a]));
  let s = `<g class="ptable" data-side="merged" transform="translate(${x},${y})">`;
  s += `<text x="${W / 2}" y="0" text-anchor="middle" font-size="12" font-weight="600" ` +
    `letter-spacing=".16em" fill="${CLIENT_TINT}">${esc(client.name.toUpperCase())}</text>`;
  const headY = 18;
  s += `<line x1="6" y1="${headY}" x2="${W - 6}" y2="${headY}" stroke="${CLIENT_TINT}" stroke-width="1.6"></line>`;
  ALL_PLANET_ROWS.forEach((planet, i) => {
    const d = byD.get(planet), pp = byP.get(planet);
    if (!d && !pp) return;
    const ry = headY + 28 + i * rowH;
    s += `<g class="prow" data-planet="${planetId(planet)}" data-side="merged"` +
      `${pp ? ` data-gate="${pp.gate}" data-line="${pp.line}"` : ""}>`;
    s += `<rect x="2" y="${ry - 19}" width="${W - 4}" height="${rowH}" rx="7" ` +
      `fill="${i % 2 === 1 ? zebra : "transparent"}"></rect>`;
    if (d) s += `<text x="${W / 2 - 22}" y="${ry}" text-anchor="end" font-size="14" font-weight="600" ` +
      `fill="${DESIGN_RED}">${d.gate}.${d.line}</text>`;
    s += pglyph(planet, planet === "Uranus"
      ? uranusGlyph(W / 2 - 8, ry, skin.ink, 1.05)
      : `<text x="${W / 2}" y="${ry}" text-anchor="middle" font-size="16" fill="${skin.ink}">${esc(PLANET_GLYPHS[planet])}</text>`);
    if (pp) s += `<text x="${W / 2 + 22}" y="${ry}" font-size="14" font-weight="600" ` +
      `fill="${skin.ink}">${pp.gate}.${pp.line}</text>`;
    s += `</g>`;
  });
  return s + `</g>`;
}

/** "2026-08-26" reads as a serial number. Which day the column is showing is
 *  the one thing a client has to be able to see at a glance, so it is spelled. */
const SHORT_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
function shortDate(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  return `${SHORT_MONTHS[m - 1]} ${d}, ${y}`;
}

/** Today's sky, one row per body, glyph on the outside edge. Carries the same
 *  exaltation and detriment marks the client's own columns do. */
function transitTable(sky: NonNullable<SceneData["sky"]>, skin: Skin, x: number, y: number): string {
  const zebra = skin.id === "night" ? "rgba(255,255,255,.045)" : "#f6f2f7";
  const rowH = 30, W = TABLE_W;
  const byPlanet = new Map(sky.positions.map((p) => [p.planet, p]));
  const fixMark = (f: string) => (f === "Exalted" ? "\u25B2" : f === "Detriment" ? "\u25BC" : "");
  let s = `<g class="ptable" data-side="transit" transform="translate(${x},${y})">`;
  s += `<text x="${W / 2}" y="0" text-anchor="middle" font-size="12" font-weight="600" ` +
    `letter-spacing=".16em" fill="${TRANSIT_INK}">TRANSIT</text>`;
  s += `<text class="tdate" x="${W / 2}" y="17" text-anchor="middle" font-size="13" ` +
    `font-weight="700" fill="${TRANSIT_INK}">${esc(shortDate(sky.date))}</text>`;
  s += `<text class="ttime" x="${W / 2}" y="29" text-anchor="middle" font-size="10.5" ` +
    `font-weight="600" fill="${TRANSIT_INK}" opacity=".72">${esc(sky.time)} UTC</text>`;
  const headY = 36;
  s += `<line x1="6" y1="${headY}" x2="${W - 6}" y2="${headY}" stroke="${TRANSIT_INK}" stroke-width="1.6"></line>`;
  ALL_PLANET_ROWS.forEach((planet, i) => {
    const a = byPlanet.get(planet);
    if (!a) return;
    const ry = headY + 28 + i * rowH;
    s += `<g class="trow" data-planet="${esc(planet)}" data-gate="${a.gate}" data-line="${a.line}">`;
    s += `<rect x="2" y="${ry - 19}" width="${W - 4}" height="${rowH}" rx="7" ` +
      `fill="${i % 2 === 1 ? zebra : "transparent"}"></rect>`;
    s += `<text class="tfx" data-planet="${esc(planet)}" x="12" y="${ry}" font-size="11" ` +
      `fill="${TRANSIT_INK}">${fixMark(a.fixingState)}</text>`;
    s += `<text class="tgl" data-planet="${esc(planet)}" x="30" y="${ry}" font-size="15" ` +
      `font-weight="600" fill="${TRANSIT_INK}">${a.gate}.${a.line}</text>`;
    s += pglyph(planet, planet === "Uranus"
      ? uranusGlyph(W - 26, ry, TRANSIT_INK, 1.15)
      : `<text x="${W - 18}" y="${ry}" font-size="17" fill="${TRANSIT_INK}">${esc(PLANET_GLYPHS[planet])}</text>`);
    s += `</g>`;
  });
  return s + `</g>`;
}

/** The four PHS variable arrows around the head, same placement, size and
 *  colors as the standalone bodygraph image Kaycee already hands out
 *  (scripts/export-mandala-pngs.ts): Design red on the left, Personality black
 *  on the right, Determination above Environment, Motivation above Perspective. */
function variableArrows(d: SceneData): string {
  if (!d.client) return "";
  const spots: Record<string, [number, number]> = {
    determination: [70, 72], environment: [70, 112],
    motivation: [330, 72], perspective: [330, 112],
  };
  const size = 13;
  return `<g class="varrows">` + d.client.variables.map((v) => {
    const [x, y] = spots[v.key];
    const color = v.side === "design" ? DESIGN_RED : "#333333";
    const pts = v.arrow === "left"
      ? `${x + size},${y - size} ${x + size},${y + size} ${x - size},${y}`
      : `${x - size},${y - size} ${x - size},${y + size} ${x + size},${y}`;
    // An arrow that cannot be claimed is drawn as an outline. It still points
    // the way the cast says, because leaving it out would look like an answer
    // too, and an empty space says nothing about why it is empty.
    return `<polygon class="varrow${v.unsettled ? " pendarrow" : ""}" data-var="${v.key}" data-label="${esc(v.label)}" ` +
      `data-theme="${esc(v.theme)}" data-arrow="${v.arrow}" points="${pts}" ` +
      (v.unsettled
        ? `fill="none" stroke="${color}" stroke-width="1.6" stroke-dasharray="4 3"`
        : `fill="${color}"`) + `></polygon>`;
  }).join("") + `</g>`;
}

/** One invisible ring per activated gate, lit when its placement row is hovered
 *  and clickable for the gate's own description. No glyphs on the chart itself:
 *  the columns carry the placements, this only points at them. */
/** All gold: a translucent core and one bright ring, separated from whatever is
 *  underneath by a glow rather than a second color (gold over purple went brown). */
function goldRing(x: number, y: number, r: number): string {
  return `<circle class="hl-fill" cx="${r2(x)}" cy="${r2(y)}" r="${r2(r - 0.5)}" fill="#ffcc00" opacity=".28"></circle>` +
    `<circle class="hl-ring" cx="${r2(x)}" cy="${r2(y)}" r="${r2(r)}" fill="none" stroke="#ffcc00" stroke-width="3"></circle>`;
}

/** Islands of definition, and the gates that would join them. Both are plain
 *  graph facts: islands are the connected components of the defined centers,
 *  and a bridge is a gate that would complete a channel between two different
 *  islands. Never a guess. */
function definitionMap(d: SceneData): {
  islands: Center[][];
  bridges: { gate: number; key: string; partner: number }[];
} {
  if (!d.client) return { islands: [], bridges: [] };
  const defined = d.client.channels;
  const adj = new Map<Center, Set<Center>>();
  for (const c of d.client.centers) adj.set(c, new Set());
  for (const ch of d.channels) {
    if (!defined.has(ch.key)) continue;
    const a = centerOf(ch.gates[0]), b = centerOf(ch.gates[1]);
    adj.get(a)?.add(b);
    adj.get(b)?.add(a);
  }
  const seen = new Set<Center>();
  const islands: Center[][] = [];
  for (const start of adj.keys()) {
    if (seen.has(start)) continue;
    const group: Center[] = [];
    const stack: Center[] = [start];
    seen.add(start);
    while (stack.length) {
      const cur = stack.pop()!;
      group.push(cur);
      for (const n of adj.get(cur) ?? []) if (!seen.has(n)) { seen.add(n); stack.push(n); }
    }
    islands.push(group);
  }
  const islandOf = new Map<Center, number>();
  islands.forEach((g, i) => g.forEach((c) => islandOf.set(c, i)));

  const bridges: { gate: number; key: string; partner: number }[] = [];
  for (const ch of d.channels) {
    if (defined.has(ch.key)) continue;
    const [g1, g2] = ch.gates;
    const have1 = d.client.gates.has(g1), have2 = d.client.gates.has(g2);
    if (have1 === have2) continue;                    // needs exactly one side present
    const mine = have1 ? g1 : g2, missing = have1 ? g2 : g1;
    const i1 = islandOf.get(centerOf(mine)), i2 = islandOf.get(centerOf(missing));
    if (i1 === undefined || i2 === undefined || i1 === i2) continue;
    bridges.push({ gate: missing, key: ch.key, partner: mine });
  }
  return { islands, bridges };
}

function gateHalos(d: SceneData, skin: Skin): string {
  if (!d.client) return "";
  const gates = [...new Set(d.client.acts.filter((a) => a.core).map((a) => a.gate))];
  const bridges = definitionMap(d).bridges;
  const bridgeRings = [...new Set(bridges.map((b) => b.gate))].map((g) => {
    const a = d.anchors[g];
    if (!a) return "";
    const x = toCanvasX(a.x + 4.5), y = toCanvasY(a.y - 3.5);
    // One solid pink disc carrying its own number. The disc is drawn over the
    // chart, so the gate's own number would sit underneath it: it is hidden
    // while bridges are on and this one takes its place.
    return `<g class="bridge" data-gate="${g}">` +
      `<circle cx="${r2(x)}" cy="${r2(y)}" r="11" fill="#d24dff"></circle>` +
      `<text x="${r2(x)}" y="${r2(y + 3.9)}" text-anchor="middle" font-size="11" ` +
      `font-weight="600" fill="#ffffff">${g}</text></g>`;
  }).join("");
  return `<g class="bridges">${bridgeRings}</g><g class="halos">` + gates.map((g) => {
    const a = d.anchors[g];
    if (!a) return "";
    const x = toCanvasX(a.x + 4.5), y = toCanvasY(a.y - 3.5);
    return `<g class="halo" data-gate="${g}">` + goldRing(x, y, 11) +
      `<circle cx="${r2(x)}" cy="${r2(y)}" r="12" fill="transparent"></circle></g>`;
  }).join("") + `</g>`;
}

function buildCanvas(
  skin: Skin, d: SceneData,
  opts: { animate: boolean; legend: boolean; plain?: boolean; transit?: boolean; composite?: boolean },
): string {
  LY = layoutFor(!!d.client, opts.legend);
  const H = LY.h;
  OX = LY.tables ? TABLE_W + TABLE_GAP : 0;
  const tableMarkup = d.client
    ? (opts.composite && d.connection
        // a connection chart reads one person down each side, the way the
        // transit view already reads the client against the sky
        ? pairTable(d.connection.a, PERSON_A, skin, 4, 96, "left") +
          pairTable(d.connection.b, PERSON_B, skin, OX + LY.coreW + TABLE_GAP - 10, 96, "right")
        : opts.transit && d.sky
        ? mergedClientTable(d.client, skin, 4, 96) +
          transitTable(d.sky, skin, OX + LY.coreW + TABLE_GAP - 10, 96)
        : placementTable("Design", d.client, skin, 12, 96) +
          placementTable("Personality", d.client, skin, OX + LY.coreW + TABLE_GAP - 10, 96))
    : "";
  const spots = placeLabels(d.centerBox, H - (opts.legend ? 190 : 40));

  // the light band: brighter than the channel on a dark ground, deeper on paper
  const grads = CIRCUITS.map((c) => {
    const hot = skin.id === "night" ? mix(c.color, "#ffffff", 0.45) : mix(c.color, "#2a1f33", 0.12);
    return (
      `<linearGradient id="beam-${c.id}-${skin.id}" x1="0" y1="0" x2="1" y2="0">` +
      `<stop offset="0%" stop-color="${c.color}" stop-opacity="0"></stop>` +
      `<stop offset="45%" stop-color="${hot}" stop-opacity=".95"></stop>` +
      `<stop offset="55%" stop-color="${hot}" stop-opacity=".95"></stop>` +
      `<stop offset="100%" stop-color="${c.color}" stop-opacity="0"></stop></linearGradient>`
    );
  }).join("");

  const fillOpacity = d.client
    ? (skin.id === "night" ? 0.7 : 0.66)
    : (skin.id === "night" ? 0.34 : 0.42);

  /** A band running the length of a leg, rotated onto its axis. Used both for
   *  the flat channel color (when a leg is shared) and the moving light. */
  const band = (h: HalfGeom, attrs: string, moving: boolean, extra = ""): string => {
    const full = Math.hypot(h.box.x2 - h.box.x1, h.box.y2 - h.box.y1) + 4;
    const height = h.stripes === 1 ? full : TUBE / h.stripes;
    const y = h.stripes === 1
      ? h.my - height / 2
      : h.my - TUBE / 2 + h.stripe * height;
    const w = moving ? 20 : h.len * 2;
    return (
      `<g transform="rotate(${r2(h.deg)} ${r2(h.mx)} ${r2(h.my)})">` +
      `<rect x="${r2(h.mx - w / 2)}" y="${r2(y)}" width="${r2(w)}" height="${r2(height)}" ` +
      `${attrs}${extra}></rect></g>`
    );
  };

  // in the plain view the channels are only hit areas: the design has already
  // colored them the traditional way
  // Gates 10, 34 and 57 reach into Integration and into an Individual circuit,
  // and their library page names both. Where a gate's own circuits are doubled
  // like that, its leg carries both colours side by side rather than picking
  // one: Kaycee, 2026-09-07. Everything else keeps the single channel colour,
  // because a channel belongs to one circuit.
  const legDefs: string[] = [];
  const doubledFill = (gate: number, channelColor: string): string => {
    const named = String(d.gateInfo[gate]?.circuit ?? "").split(",")
      .map((n) => n.trim()).filter(Boolean);
    if (named.length < 2) return "";
    const cols = named.map((n) => {
      const hit = CIRCUITS.find((c) => c.name.trim().toLowerCase() === n.toLowerCase());
      return hit ? hit.color : null;
    }).filter(Boolean) as string[];
    if (cols.length < 2) return "";
    // the channel's own colour first, so the leg still reads as its channel
    const order = cols.indexOf(channelColor) > 0 ? [channelColor, cols.find((c) => c !== channelColor)!] : cols;
    const id = `dbl-${gate}-${order[0].slice(1)}-${order[1].slice(1)}`;
    if (!legDefs.some((s) => s.indexOf(`id="${id}"`) > -1)) {
      legDefs.push(`<linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1">` +
        `<stop offset="50%" stop-color="${order[0]}"/>` +
        `<stop offset="50%" stop-color="${order[1]}"/></linearGradient>`);
    }
    return `url(#${id})`;
  };
  const flows = d.channels.map((ch) => {
    const color = CIRCUITS.find((c) => c.id === ch.circuit)!.color;
    if (opts.plain) {
      const shapes = ch.halves.map((h) => reshape(h.el, `fill="transparent"`)).join("");
      return `<g class="ch" data-ch="${ch.key}" data-circuit="${ch.circuit}">${shapes}</g>`;
    }
    const parts: string[] = [];
    const live = !d.client || d.client.channels.has(ch.key);

    // an activated gate whose partner never showed up: draw the leg alone, dim,
    // no arrow and no light, because nothing flows through half a channel
    if (!live) {
      const hang = ch.halves.filter((h) => d.client!.gates.has(h.gate));
      if (!hang.length) return "";
      const shapes = hang.map((h, i) => {
        const cid = `hp-${ch.key}-${i}-${skin.id}`;
        const paint = doubledFill(h.gate, color) || color;
        const body = h.stripes === 1
          ? reshape(h.el, `fill="${paint}" fill-opacity="0.3"`)
          : `<clipPath id="${cid}">${reshape(h.el, "")}</clipPath><g clip-path="url(#${cid})">` +
            band(h, `fill="${paint}" fill-opacity="0.3"`, false) + `</g>`;
        return `<g class="leg" data-gate="${h.gate}">${body}</g>`;
      }).join("");
      return `<g class="ch hang" data-ch="${ch.key}" data-circuit="${ch.circuit}">${shapes}</g>`;
    }

    ch.halves.forEach((h, i) => {
      const cid = `cp-${ch.key}-${i}-${skin.id}`;
      const clipped = h.stripes > 1 || opts.animate;
      const leg: string[] = [];
      if (clipped) leg.push(`<clipPath id="${cid}">${reshape(h.el, "")}</clipPath>`);

      if (h.stripes === 1) {
        leg.push(reshape(h.el, `fill="${color}" fill-opacity="${fillOpacity}"`));
      } else {
        leg.push(`<g clip-path="url(#${cid})">` +
          band(h, `fill="${color}" fill-opacity="${fillOpacity}"`, false) + `</g>`);
      }

      if (opts.animate) {
        const travel = h.len / 2 + 20;
        const slot = ch.slot + i;
        leg.push(`<g clip-path="url(#${cid})">` +
          band(h, `class="beam" fill="url(#beam-${ch.circuit}-${skin.id})"`, true,
            ` style="--L:${r2(travel)};animation-delay:calc(var(--period) * -${r2(slot / d.slots)})"`) +
          `</g>`);
      }
      parts.push(`<g class="leg" data-gate="${h.gate}">${leg.join("")}</g>`);
    });

    const a = ch.arrow;
    const nx = -a.uy, ny = a.ux;
    const tip = [a.x + a.ux * 5.2, a.y + a.uy * 5.2];
    const b1 = [a.x - a.ux * 3.4 + nx * 4.1, a.y - a.uy * 3.4 + ny * 4.1];
    const b2 = [a.x - a.ux * 3.4 - nx * 4.1, a.y - a.uy * 3.4 - ny * 4.1];
    parts.push(
      `<polygon class="arrow" data-g1="${ch.srcGate}" data-g2="${ch.tgtGate}" ` +
      `points="${tip.map(r2).join(",")} ${b1.map(r2).join(",")} ${b2.map(r2).join(",")}" ` +
      `fill="${skin.id === "night" ? mix(color, "#ffffff", 0.35) : mix(color, "#2a1f33", 0.28)}"></polygon>`,
    );

    return `<g class="ch" data-ch="${ch.key}" data-circuit="${ch.circuit}">${parts.join("")}</g>`;
  }).join("");

  const labels = LY.labels
    ? (Object.keys(CENTER_SVG_ID) as Center[])
        .map((c) => labelCard(c, spots[c], d.fn[c], skin, false))
        .join("")
    : "";

  const W = LY.coreW + (LY.tables ? 2 * (TABLE_W + TABLE_GAP) : 0);
  const header = d.client
    ? (opts.composite && d.connection
        // both names, each in their own colour, so the chart says whose it is
        ? `<text x="${r2(OX + LY.coreW / 2)}" y="58" text-anchor="middle" font-size="24" ` +
          `font-weight="600" letter-spacing=".02em">` +
          `<tspan fill="${personInk(PERSON_A, "personality")}">${esc(d.connection.a.name)}</tspan>` +
          `<tspan fill="${skin.muted}" font-weight="400"> and </tspan>` +
          `<tspan fill="${personInk(PERSON_B, "personality")}">${esc(d.connection.b.name)}</tspan>` +
          `</text>`
        : `<text class="cname" x="${r2(OX + LY.coreW / 2)}" y="58" text-anchor="middle" font-size="27" ` +
          `font-weight="600" letter-spacing=".02em" fill="${skin.ink}">${esc(d.client.name)}</text>` +
          // Filled in by the page, because the moment changes after the file is
          // baked. Empty and hidden on every chart that is not a transit.
          `<text class="tname" x="${r2(OX + LY.coreW / 2)}" y="58" text-anchor="middle" font-size="27" ` +
          `font-weight="600" letter-spacing=".02em" fill="${skin.ink}"></text>` +
          // Kaycee, 2026-09-12: "We should also make it clear what time we are
          // using for the estimate for each day segment." One line, clickable
          // for the rest, so the chart says it without explaining itself.
          (d.client.reliability.window
            ? `<text class="castline" x="${r2(OX + LY.coreW / 2)}" y="79" text-anchor="middle" ` +
              `font-size="12" letter-spacing=".08em" fill="#845095">` +
              `Chart Cast at ${esc(twelveHour(d.client.reliability.window.castFor))}</text>`
            : ""))
    : `<text x="${OX + 52}" y="60" font-size="25" font-weight="600" letter-spacing=".02em" ` +
      `fill="${skin.ink}">The Nine Centers and the Flow to the Throat</text>` +
      `<text x="${OX + 52}" y="86" font-size="13" fill="${skin.muted}">` +
      `Every channel carries its energy toward the Throat, the only center that can manifest. ` +
      `Color shows which circuit the channel belongs to.</text>`;
  return (
    `<svg class="canvas${opts.plain ? " plain" : ""}${opts.transit ? " transit" : ""}${opts.composite ? " composite" : ""}" data-skin="${opts.transit ? "transit" : opts.plain ? "plain" : skin.id}" viewBox="0 0 ${r2(W)} ${r2(H)}" ` +
    `data-vb-wide="0 0 ${r2(W)} ${r2(H)}" data-vb-core="${r2(OX)} 0 ${r2(LY.coreW)} ${r2(H)}" ` +
    `xmlns="http://www.w3.org/2000/svg" font-family="${FONT_STACK}">` +
    `<rect x="0" y="0" width="${r2(W)}" height="${r2(H)}" fill="${skin.bg}"></rect>` +
    `<defs>${grads}</defs>` +
    header +
    tableMarkup +
    `<g class="labels">${labels}</g>` +
    `<g transform="translate(${OX + LY.tx},${LY.ty}) scale(${LY.sc})">${opts.composite ? d.composite : opts.transit ? d.transit : opts.plain ? d.plain : d.inner[skin.id]}<g class="flows">${flows}</g>${variableArrows(d)}</g>` +
    gateHalos(d, skin) +
    (opts.legend ? `<g class="legend">${legendBlock(OX + 30, H - (d.client ? 170 : 96), skin, !!d.client)}</g>` : "") +
    `</svg>`
  );
}

/** The branded mandala with this chart's placements, for the Mandala view.
 *  Rendered by lib/render/mandala.ts, the same wheel the reports use, so the
 *  two never drift apart. Planet toggles reach it through data-planet. */
function mandalaView(d: SceneData): string {
  if (!d.client) return "";
  const acts = d.client.acts
    .filter((a) => MANDALA_PLANET[a.planet])
    .map((a) => ({
      side: a.side as ChartSide,
      planet: MANDALA_PLANET[a.planet],
      gate: a.gate,
      line: a.line,
    }));
  const pick = (side: "personality" | "design", planet: string) =>
    d.client!.acts.find((a) => a.side === side && a.planet === planet)?.gate ?? 0;
  const svg = renderFullMandala(
    {
      clientName: d.client.name,
      activations: acts,
      cross: {
        personalitySun: pick("personality", "Sun"),
        personalityEarth: pick("personality", "Earth"),
        designSun: pick("design", "Sun"),
        designEarth: pick("design", "Earth"),
      },
      bodygraphSvg: tagSkyGates(
        bridgeLegs(tagChart(d.client.svg), definitionMap(d).bridges.map((b) => b.gate)),
        new Set(d.client.acts.map((a) => a.gate)),
      ),
    },
    { size: 1200, glyphScale: 1.8 },
  );
  // The renderer drops the bodygraph into the hub as a nested SVG, centered in a
  // square of side 2 * 0.18 * size and letterboxed to its 400x693 viewBox. Same
  // arithmetic here puts a ring on any gate of that little chart, so the wheel
  // and the bodygraph at its center point at the same thing.
  const S = 1200, R = S * 0.18, side = 2 * R;
  const sc = side / BG_H;
  const ox = S / 2 - R + (side - BG_W * sc) / 2;
  const oy = S / 2 - R;
  const rings = Object.entries(d.anchors).map(([g, a]) => {
    const cx0 = ox + (a.x + String(g).length * 3.1) * sc;
    const cy0 = oy + (a.y - 3.5) * sc;
    return `<g class="hubring" data-gate="${g}">${goldRing(cx0, cy0, 9 * sc)}</g>`;
  }).join("");
  return `<div class="mname">${esc(d.client?.name ?? "")}</div><div class="mandala">${svg.replace(/<\/svg>\s*$/, `<g class="hubrings">${rings}</g></svg>`)}</div>`;
}

/**
 * The cycles a chart shows: computed dates for everybody, with Kaycee's own
 * written passage where a Foundation report has one.
 *
 * Before this, a chart without that report showed nothing at all where the
 * dates belong, which is the wrong way round: the dates are arithmetic and
 * belong to every chart, while the writing is the thing that is bought.
 */
/** "2033-07-13" as "July 13, 2033". The cycle rows mixed her written dates,
 *  which read like this, with raw ISO spans for any cycle her report had not
 *  written up, so one row in four looked like a database field. */
/** "2027-06-05T20:49:45Z" as "June 5, 2027 - 20:49 UTC".
 *
 *  Always UTC. Kaycee, 2026-10-05: "We should always report these times as UTC
 *  as we don't know where the person will be at that time in the future. Some
 *  people move very far away from their birth location." It is also how Maia
 *  Mechanics reports them, which is what these were checked against: her
 *  Uranus Opposition agrees to the minute and its design moment to two. */
function cycleMoment(utc: string): string {
  const d = new Date(utc ?? "");
  if (Number.isNaN(d.getTime())) return "";
  const MONTHS = ["January", "February", "March", "April", "May", "June", "July",
    "August", "September", "October", "November", "December"];
  const hh = String(d.getUTCHours()).padStart(2, "0");
  const mm = String(d.getUTCMinutes()).padStart(2, "0");
  return `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}, ${d.getUTCFullYear()} \u00b7 ${hh}:${mm} UTC`;
}

function cycleDay(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso ?? "");
  if (!m) return iso ?? "";
  const MONTHS = ["January", "February", "March", "April", "May", "June", "July",
    "August", "September", "October", "November", "December"];
  return `${MONTHS[Number(m[2]) - 1]} ${Number(m[3])}, ${m[1]}`;
}

function mergedCycles(d: SceneData): {
  label: string; date: string; status: string; text: string;
  passes?: string[]; first?: string; last?: string; utc?: string;
  moment?: string; designMoment?: string;
}[] {
  const written = new Map((d.client?.report.cycles ?? []).map((c) => [c.label.toLowerCase(), c]));
  const c = d.client?.cycles;
  if (!c) return d.client?.report.cycles ?? [];

  // Dates only, unless a Foundation report has written words for this person.
  // Her lifecycle library entries are written for the operator, not the client:
  // "Do NOT use roof-language in non-6-line reports", "Saturn Return is a
  // light-reading, not a darkness-reading". True and useful, and none of it is
  // a client's to read. What a client should be told about a Saturn Return is
  // Kaycee's to write, not this file's to improvise.
  const rows: {
    label: string; date: string; status: string; text: string;
    passes?: string[]; first?: string; last?: string; utc?: string;
    moment?: string; designMoment?: string;
  }[] = [];
  const put = (label: string, cy: {
    firstPass: string; allPasses: string[]; status: string;
    firstPassDatetime?: string; castLocal?: string; designUtc?: string;
  }) => {
    if (!cy.firstPass) return;
    const mine = written.get(label.toLowerCase());
    const first = cy.allPasses[0] ?? cy.firstPass;
    const last = cy.allPasses[cy.allPasses.length - 1] ?? cy.firstPass;
    // The exact date and the span are two different facts and the row carries
    // both, always. The span used to be dropped the moment her report had
    // written a date for a cycle, which is every cycle that has already
    // happened. Kaycee, 2026-10-05: "For some reason we remove the range when
    // it's passed, but it's still important."
    rows.push({
      label,
      date: mine?.date || cycleDay(first),
      status: mine?.status || cy.status,
      text: mine?.text ?? "",
      passes: cy.allPasses,
      first: cycleDay(first),
      last: cycleDay(last),
      // The clock at the natal place: what the chart service is handed, since
      // it reads a time as local to the place it is given.
      utc: cy.castLocal ?? "",
      // What is shown, always in UTC, with the cycle's own design moment.
      moment: cycleMoment(cy.firstPassDatetime ?? ""),
      designMoment: cycleMoment(cy.designUtc ?? ""),
    });
  };
  put("Saturn Return", c.saturnReturn);
  put("Uranus Opposition", c.uranusOpposition);
  put("Kiron Return", c.chironReturn);
  put("Second Saturn Return", c.secondSaturnReturn);
  return rows;
}

// ── interactive page ────────────────────────────────────────────────────────
/** Every derivable house system drawn for one chart, keyed by name. */
function houseLayersFor(chart: AstroChart, extra: ChartExtras): Record<string, string> {
  return {
    placidus: renderHouseLayer(chart.houses.map((h) => h.abs_pos), chart.ascendant),
    whole: renderHouseLayer(extra.cusps.whole, chart.ascendant),
    equal: renderHouseLayer(extra.cusps.equal, chart.ascendant),
    porphyry: renderHouseLayer(extra.cusps.porphyry, chart.ascendant),
  };
}

function buildHtml(d: SceneData, canvases: string, mandala: string, astro: string,
  fonts: Map<number, Buffer>): string {
  const logoSrc = brandMark("Delphi Logo.svg");
  const knowSrc = brandMark("Know Thyself.svg");
  const iconSrc = favicon();
  // On a client chart these dock into the empty corner of the stage instead of
  // the panel, which is where the panel's height was coming from. The teaching
  // diagram has room, so there they stay in the panel.
  const viewControls = `<div class="sec" id="modsec" hidden>CHART TYPE</div>
    <div class="row" id="modrow" hidden>
      <button id="mSelf" class="on" data-help="Your own chart, from your birth moment: your design on its own." data-help-label="Individual">Individual</button>
      <button id="mVariations" data-help="Your chart at every time of your birth day: each card is a stretch of the day where the chart reads differently." data-help-label="Variations">Variations</button>
      <button id="mTransit" data-help="Today's sky over your chart: the planets activating your gates now, and the channels they complete for you." data-help-label="Transit">Transit</button>
      <button id="mRelation" data-help="Two charts read together: the centers you define as a pair, and the channels that connect you." data-help-label="Relationship">Relationship</button>
    </div>
    <div class="sec" id="viewsec" hidden>VIEW</div>
    <div class="row" id="viewrow" hidden>
      <button id="vPlain" class="on" data-help="Your nine centers, the channels between them, and every gate you carry." data-help-label="Bodygraph">Bodygraph</button>
      <button id="vBody" data-help="Your channels by circuit, the families of energy they belong to: Individual, Tribal, Collective and Integration." data-help-label="Circuits">Circuits</button>
      <button id="vMandala" data-help="The wheel your chart comes from: all 64 gates in zodiac order, with your planets where they fall." data-help-label="The Wheel">The Wheel</button>
      <button id="vAstro" data-help="Your natal astrology chart: signs, houses, planets and the aspects between them." data-help-label="Astrology">Astrology</button>
      ${d.world ? `<button id="vWorld" data-help="Where on Earth each of your planets was on the Ascendant, Descendant, Midheaven or IC when you were born." data-help-label="The World">The World</button>` : ""}
    </div>
    <details class="drop showdrop" id="placements" hidden>
      <summary>Show<span class="offcount" id="offcount" hidden></span></summary>
      <div class="row" id="siderow">
        <button id="sideP" class="on" data-help="The conscious side, calculated from the moment of birth. What you know about yourself and can talk about. Shown in black." data-help-label="Personality">Personality</button>
        <button id="sideD" class="on" data-help="The unconscious side, calculated about 88 days before birth. The body you were given rather than the self you know. Shown in red." data-help-label="Design">Design</button>
      </div>
      <div class="row" id="hangrow">
        <button id="defined" class="on" data-help="The channels you carry completely, both gates. These are fixed and always on." data-help-label="Defined Channels">Defined Channels</button>
        <button id="hang" class="on" data-help="Gates where you hold one end of a channel but not the other. They look for the missing gate in the people around you." data-help-label="Hanging Gates">Hanging Gates</button>
        <button id="tables" class="on" data-help="Shows and hides the two columns of placements either side of the chart." data-help-label="Columns">Placement Columns</button>
      </div>
      <div class="pgrouplab">Planets</div>
      <div class="row" id="pgroups"></div>
      <div class="pgrid" id="planets"></div>
      <div class="row pallnone"><button id="pAll">All</button><button id="pNone">None</button></div>
    </details>
    <div class="row" id="actrow" hidden>
      <button id="reset" class="gold" data-help="Returns your chart to how it first opened." data-help-label="Reset">Reset</button>
      <button id="snap" data-help="Saves a picture of your chart as it looks now." data-help-label="Save Image">Save Image</button>
      <button id="copytxt" data-help="Copies your chart details as text, to paste wherever you need them." data-help-label="Copy Chart Data">Copy Chart Data</button>
    </div>`;
  const face = [...fonts.entries()].map(([w, buf]) =>
    `@font-face{font-family:Montserrat;font-style:normal;font-weight:${w};font-display:swap;` +
    `src:url(data:font/ttf;base64,${buf.toString("base64")}) format('truetype');}`,
  ).join("");

  const payload = {
    // the pair, when this chart was built with one
    connection: d.connection ?? null,
    // what the page needs to redraw the two columns for a partner chosen later
    // The sign a placement falls in is fixed by its gate and line, so it is the
    // same for anybody and can be worked out here once rather than asked for.
    signByGateLine: (() => {
      const o: Record<string, string> = {};
      for (let g = 1; g <= 64; g++) {
        for (let l = 1; l <= 6; l++) o[`${g}.${l}`] = signOf(g, l).sign;
      }
      return o;
    })(),
    // Kaycee's short text per value, so a withheld field can show what the
    // difference between its possible answers means rather than just naming them.
    basicLib: d.basicLib ?? {},
    planetGlyphs: PLANET_GLYPHS,
    planetOrder: ALL_PLANET_ROWS,
    tableGeom: { w: TABLE_W + 18, rowH: 30, leftX: 4, rightX: OX + LY.coreW + TABLE_GAP - 10, y: 96 },
    // Which gates sit in which center, so the panel can tell an undefined center
    // (no channel, but gates activated) from an open one (nothing activated).
    centerGates: CENTER_GATES,
    centerRows: (Object.keys(CENTER_GATES) as Center[]).map((k) => ({ key: k, label: CENTER_LABEL[k] })),
    astro: d.astro ? { ...d.astro, design: d.astroDesign ?? null } : null,
    world: d.world ?? null,
    astroExtras: d.astroExtras ?? null,
    // The wheel's own glyph table, keyed by the provider's names, so the grid
    // draws each body exactly as the wheel does. The chart's other table is
    // keyed by display name and is missing Uranus, which is how the grid came
    // to print "Ur".
    astroGlyphs: ASTRO_GLYPH,
    // The same house ring cast under each system the Ascendant can give us,
    // so picking one redraws the wheel and not just the panel's numbers.
    astroHouseLayers: d.astroExtras && d.astro
      ? {
          personality: houseLayersFor(d.astro, d.astroExtras.personality),
          design: d.astroDesign && d.astroExtras.design
            ? houseLayersFor(d.astroDesign, d.astroExtras.design) : null,
        }
      : null,
    // Kaycee's rulership table, 2026-10-05, modern with the traditional ruler
    // in parentheses. Sent rather than repeated inside the page script, so
    // there is one copy of it and lib/astro-extras.ts is where it lives.
    astroRulers: {
      sign: Object.fromEntries(Object.entries(SIGN_RULER).map(([k, v]) => [k, rulerLabel(v)])),
      house: Object.fromEntries(Object.entries(HOUSE_RULER).map(([k, v]) => [k, rulerLabel(v)])),
    },
    read: d.read ?? null,
    cycles: d.client ? mergedCycles(d) : [],
    client: d.client
      ? { name: d.client.name,
          dates: {
            birth: d.client.subtitle.personality[0] ?? "",
            // Also where a return is cast: traditionally the natal location,
            // and the one place the provider has already resolved for them.
            place: d.client.subtitle.personality[1] ?? "",
            // What the correction form opens on.
            rawDate: d.client.birthLocalDate,
            rawTime: d.client.birthLocalTime,
            zone: d.client.birthZone,
            design: d.client.subtitle.design[0] ?? "",
          },
          cycles: mergedCycles(d),
          islands: definitionMap(d).islands,
          bridges: definitionMap(d).bridges,
          channelList: d.channels
            .filter((c) => d.client!.channels.has(c.key))
            .sort((a, b) => a.gates[0] - b.gates[0])
            .map((c) => ({
              key: c.key,
              label: `(${c.key}) ${c.name.replace(/^[^:]*:\s*/, "")}`,
              circuit: c.circuit,
            })),
          variables: d.client.variables.map((v) => ({
            ...v, report: d.client!.report.props[`var-${v.key}`] ?? "",
          })),
          meta: d.client.meta.map((m) => ({
            ...m,
            key: m.label.toLowerCase().replace(/^incarnation cross$/, "cross"),
            report: d.client!.report.props[m.label.toLowerCase().replace(/^incarnation cross$/, "cross")] ?? "",
            wide: /cross|frequencies/i.test(m.label),
            basic: m.couldBe ? "" : metaBasic(m.field ?? m.label, m.value,
              d.client!.meta.find((x) => x.field === "Type")?.value ?? "", d.basicLib ?? {}),
          })),
          defined: [...d.client.channels], centers: [...d.client.centers],
          // Option 2: solid means true at every hour of the window. These are
          // the parts that come and go, drawn as visibly unfinished so nothing
          // on the picture is ever wrong, only visibly pending.
          pending: {
            channels: [...d.client.pending.channels],
            centers: [...d.client.pending.centers],
            gates: [...d.client.pending.gates],
            legs: {
              personality: [...d.client.pending.legs.personality],
              design: [...d.client.pending.legs.design],
            },
          },
          time: {
            exact: d.client.reliability.exact,
            accuracy: d.client.reliability.accuracy,
            window: d.client.reliability.window,
            identityUnsettled: d.client.reliability.identityUnsettled,
            unsettled: [...d.client.reliability.unsettled.values()].map((u) => ({
              field: u.field, kind: u.kind, couldBe: u.couldBe,
              spans: u.spans ?? [],
            })),
            // What the wheel may claim: the angles and the house ring are never
            // settled without an exact time, and the Moon is the one planet
            // that can cross a sign inside a birth window.
            astro: d.client.reliability.astro ?? null,
          } }
      : null,
    channels: d.channels.map((c) => ({
      key: c.key, name: c.name, circuit: c.circuit,
      circuitName: CIRCUITS.find((x) => x.id === c.circuit)!.name,
      from: CENTER_DISPLAY[c.source], to: CENTER_DISPLAY[c.target],
      cFrom: c.source, cTo: c.target,
      srcGate: c.srcGate, tgtGate: c.tgtGate, basic: c.basic, type: c.type,
      live: !d.client || d.client.channels.has(c.key),
      pending: !!d.client && d.client.pending.channels.has(c.key),
      report: d.client?.report.channels[c.key] ?? "",
    })),
    centers: (Object.keys(CENTER_SVG_ID) as Center[]).map((c) => {
      // Undefined and open are not the same centre. Undefined carries an
      // activated gate with no channel completing it; open carries nothing at
      // all, and is conditioned far more indiscriminately. The chart used to
      // call both "Open", which loses the distinction Kaycee teaches.
      const defined = d.client ? d.client.centers.has(c) : null;
      const carries = d.client ? [...d.client.gates].some((g) => centerOf(g) === c) : false;
      const state = defined === null ? null : defined ? "defined" : carries ? "undefined" : "open";
      const pending = !!d.client && d.client.pending.centers.has(c);
      return {
        // The body-part associations are off until Kaycee has corrected them.
        // Kaycee, 2026-09-13: "please remove the body part associations from the
        // centers, I need to fix those." Every display reads this one field.
        id: c, name: CENTER_DISPLAY[c], fns: d.fn[c], biology: "", themes: d.states[c].themes,
        defined, state, pending,
        // The scan's own name for this centre, carried rather than rebuilt from
        // the display name: the two vocabularies do not match on Heart or G.
        pendField: centreField(c),
        stateLabel: state ? state.charAt(0).toUpperCase() + state.slice(1) : "",
        stateText: state ? d.states[c][state] : "",
        // the tooltip is 250px wide, so the hover gets the opening sentences and
        // the card gets the rest
        stateShort: state ? firstSentences(d.states[c][state], 2) : "",
        report: d.client?.report.centers[c] ?? "",
        // All three readings, so an unsettled centre can show what each of its
        // possible states would mean rather than only the one it was cast in.
        stateTexts: { defined: d.states[c].defined, undefined: d.states[c].undefined, open: d.states[c].open },
        notSelf: d.states[c].theme,
      };
    }),
    placements: d.client
      ? d.client.acts.map((a) => ({
          side: a.side, planet: a.planet, pid: planetId(a.planet),
          // Chiron and Lilith are false: shown and switchable, never counted
          core: a.core,
          gate: a.gate, line: a.line, fix: a.fix,
          gateName: d.gateInfo[a.gate]?.name ?? gateName(a.gate),
          lineName: d.lineName(a.gate, a.line),
          circuit: d.gateInfo[a.gate]?.circuit ?? "",
          quarter: d.gateInfo[a.gate]?.quarter ?? "",
          // Her general words for this gate. A chart with no synthesis of its
          // own still says something real, the way a center already does.
          basic: d.gateInfo[a.gate]?.basic ?? "",
          center: CENTER_DISPLAY[centerOf(a.gate)], cid: centerOf(a.gate),
          sign: signOf(a.gate, a.line, a.color, a.tone, a.base).sign,
          signDeg: r2(signOf(a.gate, a.line, a.color, a.tone, a.base).degree),
          onBoundary: lineOnBoundary(a.gate, a.line),
          report: d.client!.report.gates[`${a.side}|${a.planet}`] ?? "",
        }))
      : [],
    circuits: CIRCUITS.map((c) => ({
      ...c, total: d.channels.filter((ch) => ch.circuit === c.id).length,
    })),
    tagInfo: d.tagInfo,
    lineNames: PROFILE_LINES,
    groupInfo: Object.fromEntries(
      ["Individual", "Collective", "Tribal", "Integration"].map((g) => {
        const first = CIRCUITS.find((c) => c.group === g);
        // A family has no row of its own in HD Circuits, only Integration does,
        // so a family says nothing rather than borrowing its first circuit's
        // Delphi Basic under the family's name.
        void first;
        return [g, d.tagInfo[g.toLowerCase()] ?? ""];
      }),
    ),
    gateLib: Object.fromEntries(
      Array.from({ length: 64 }, (_, i) => i + 1).map((g) => [g, {
        name: d.gateInfo[g]?.name ?? gateName(g),
        circuit: d.gateInfo[g]?.circuit ?? "",
        quarter: d.gateInfo[g]?.quarter ?? "",
        basic: d.gateInfo[g]?.basic ?? "",
        bridge: d.gateInfo[g]?.bridge ?? "",
        center: CENTER_DISPLAY[centerOf(g)], cid: centerOf(g),
        // The sign of each of the six lines. Kaycee, 2026-10-05: "The database
        // should have the sign for every gate... Some are on sign boundaries
        // though so you have to look at the lines." A gate spans 5.625 degrees
        // so twelve gates straddle a boundary, but at line level only twelve
        // of the 384 gate-lines do, and those are flagged: on one of those the
        // full fixing decides it, and anything reading this without a fixing
        // is taking the line's midpoint.
        signs: [1, 2, 3, 4, 5, 6].map((ln) => signOf(g, ln, 3, 3, 3).sign),
        bdry: [1, 2, 3, 4, 5, 6].map((ln) => lineOnBoundary(g, ln)),
      }]),
    ),
    sky: d.sky ? { date: d.sky.date, time: d.sky.time, positions: d.sky.positions.map((p) => ({
      planet: p.planet, gate: p.gate, line: p.line, fixingState: p.fixingState,
    })) } : null,
    natalGates: d.client ? [...new Set(d.client.acts.filter((a) => a.core).map((a) => a.gate))].sort((a, b) => a - b) : [],
    zodiac: ZODIAC.map((z) => ({ name: z, glyph: ZODIAC_GLYPH[z] })),
    conjunctionText: d.client?.report.conjunctions ?? {},
    houses: HOUSES,
    housesIntro: HOUSES_INTRO,
    // the four angles, and what each one marks
    angles: {
      As: ["Ascendant", "The sign rising on the eastern horizon at the moment of birth. Self-image, physical appearance, and the first impression you make."],
      Ds: ["Descendant", "Opposite the Ascendant. One-on-one partnerships, marriage, business contracts, and open enemies."],
      Mc: ["Midheaven", "The highest point of the chart. Career, public reputation, social status, and professional ambitions."],
      Ic: ["Imum Coeli", "The lowest point, opposite the Midheaven. Home, family roots, parents or primary caregivers, and private foundation."],
    },
    signsByGate: SIGNS_BY_GATE,
    // `extra` is Chiron and Lilith: shown, switchable, and off until somebody
    // asks. Kaycee, 2026-09-12: "They are relevant for the astrology section and
    // some advanced HD practitioners like to see them. By default they should be
    // off though."
    planets: ALL_PLANET_ROWS.map((p) => ({
      id: planetId(p), name: p,
      extra: (PLANET_EXTRAS as readonly string[]).includes(p),
    })),
    functions: FUNCTION_ORDER.map((f) => ({ name: f, color: FUNCTIONS[f] })),
  };

  // one cascade step is a fixed slice of the loop, so the light hands off from
  // channel to channel instead of every channel pulsing at once
  const step = r2((100 / d.slots) * 1.35);

  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<!-- What a shared link shows. Deliberately the brand rather than the chart:
     a preview is cached and re-shown by every messaging app it passes through,
     and somebody's bodygraph is their data, not a thumbnail. Kaycee noticed the
     host's own logo showing when she pasted a link to her phone, 2026-09-09. -->
<meta property="og:title" content="Delphi Human Design">
<meta property="og:description" content="A Human Design chart, cast and drawn by Delphi.">
<meta property="og:image" content="https://charts.delphihd.com/og.png">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Delphi Human Design">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:image" content="https://charts.delphihd.com/og.png">
<title>${esc(d.client ? `${d.client.name} - Delphi Human Design` : "The Nine Centers and the Flow to the Throat")}</title>
${iconSrc ? `<link rel="icon" href="${iconSrc}">` : ""}
<style>
${face}
:root { --period: 9s; --purple: #845095; --gnum-off: #6b6790; --gnum-on: #845095; }
* { box-sizing: border-box; }
[hidden] { display:none !important; }
body { margin:0; font-family:${FONT_STACK}; background:#ffffff; color:#1c1a2e; }
/* The wrap is exactly one screen tall, never taller. It used to be min-height,
   so a tall panel grew the page and the bodygraph scrolled away with it. Fixed
   height means the panel overflows inside itself instead, and the chart holds
   still while the reading scrolls beside it. box-sizing is border-box globally,
   so the padding is already inside the 100vh. */
.wrap { display:flex; gap:18px; padding:12px; height:100vh; align-items:flex-start; position:relative; }
.brandmark { position:absolute; pointer-events:none; user-select:none; }
.brandmark.logo { left:14px; top:10px; width:132px; opacity:.92; }
.brandmark.know { right:6px; bottom:4px; width:170px; opacity:.75; }
.stage { flex:1 1 auto; min-width:0; position:relative; display:flex; justify-content:center; }
.card { position:absolute; z-index:5; width:266px; padding:14px 32px 14px 15px; border-radius:14px; font-size:12px;
  line-height:1.55; background:rgba(255,255,255,.98); border:1px solid rgba(132,80,149,.28); color:#1c1a2e;
  box-shadow:0 14px 34px rgba(60,40,80,.18); pointer-events:auto; }
.card[hidden] { display:none; }
.card b { display:block; font-size:13.5px; font-weight:600; margin-bottom:5px; }
.card .kn { display:block; font-style:italic; opacity:.9; margin-bottom:7px; }
.card .meta { display:block; opacity:.66; }
.card .tag { display:inline-block; font-size:9.5px; font-weight:600; letter-spacing:.08em; padding:2px 8px;
  border-radius:8px; margin:0 5px 7px 0; color:#231f33; }
.card .body p:first-child { font-style:italic; opacity:.9; }
.card .meta i { opacity:.75; font-style:normal; letter-spacing:.04em; }
.card .tag.ghost { background:none !important; border:1px solid currentColor; color:inherit; opacity:.6; margin-left:5px; }
.card .tag.has { cursor:help; }
.card .tag.has:hover { outline:1.5px solid rgba(132,80,149,.5); outline-offset:1px; }
.card .close { position:absolute; top:6px; right:8px; background:none; border:0; font-size:17px; line-height:1;
  opacity:.5; padding:2px 5px; color:inherit; }
.card .close:hover { opacity:1; background:none; }
svg.canvas.plain { display:none; }
svg.canvas { display:none; max-height:calc(100vh - 28px); max-width:100%; width:auto; height:auto; margin:0 auto; }
body.skin-paper svg.canvas[data-skin="paper"] { display:block; }
body.view-plain svg.canvas[data-skin="paper"] { display:none !important; }
body.view-plain svg.canvas.plain:not(.transit) { display:block; }
svg.canvas.transit { display:none; }
body.view-transit svg.canvas:not(.transit) { display:none !important; }
/* Two transit drawings now: the plain body, and the circuit-coloured one. */
/* Both directions have to shout, because each is overriding the other's
   !important. Written once without it, the hide won unconditionally and the
   Circuits view under a transit drew nothing at all. */
body.view-transit:not(.tr-circuits) svg.canvas.transit.plain { display:block !important; }
body.view-transit:not(.tr-circuits) svg.canvas.transit:not(.plain) { display:none !important; }
body.view-transit.tr-circuits svg.canvas.transit.plain { display:none !important; }
body.view-transit.tr-circuits svg.canvas.transit:not(.plain) { display:block !important; }

/* Transit Only is the sky with nothing underneath it. Kaycee, 2026-10-05:
   "Sometimes people just want to view the transit without interference."
   The person's own legs and discs come off exactly as the party control
   already takes them off, rather than by a second set of rules. */
/* Transit Only on The Wheel: the client's own glyphs and spokes come off and
   the sky's layer is what is left. The gate ring's shading is baked into the
   wheel's structure and stays. */
/* Two colours on The Wheel as well: the person's bodies are black whichever
   side they are, and the sky's layer is the teal. */
body.mod-transit .mandala [data-side="design"] { fill:#000000; stroke:#000000; }
/* A gate this person does not carry is drawn into the hub ready to be claimed,
   and stays out of sight until something claims it. The sky claims it under a
   transit; the other person claims it on a connection. Unclaimed it is still
   fill:none, and the pair painter hides what neither of them carries outright,
   so letting it through here shows nothing that is not theirs. */
/* On a connection the wheel is read as two people, so the planets round it are
   told apart the way the legs are: this person purple, the other teal, each
   with the lighter tone for their design side. Kaycee, 2026-10-08: "I would
   expect that Person 1's glyphs would be purple and person 2's glyphs would be
   teal." */
body.mod-relation .mandala [data-side="personality"] { fill:#845095; stroke:#845095; }
body.mod-relation .mandala [data-side="design"] { fill:#b89ac2; stroke:#b89ac2; }
body.mod-relation .mandala .pairb-personality [data-side] { fill:#0d9488; stroke:#0d9488; }
body.mod-relation .mandala .pairb-design [data-side] { fill:#73c1ba; stroke:#73c1ba; }
body:not(.mod-relation) .mandala .pairb { display:none; }
body:not(.mod-transit):not(.mod-relation) .mandala .tleg,
body:not(.mod-transit):not(.mod-relation) .mandala .tdisc { display:none; }
body.tr-alone .mandala [data-side="personality"],
body.tr-alone .mandala [data-side="design"] { display:none; }
body.tr-alone svg.canvas.transit .pleg,
body.tr-alone svg.canvas.transit .gdisc,
body.tr-alone svg.canvas.transit .ptable[data-side="merged"],
body.tr-alone svg.canvas.transit .castline { display:none; }
/* Transit Only is nobody's chart, so it carries the moment instead of a name.
   Kaycee, 2026-10-05: "if transit only is selected can we remove the name at
   the top and only put the date, time and location? Add the name back if
   anything else is selected." */
.tname { display:none; }
body.tr-alone svg.canvas.transit .cname { display:none; }
body.tr-alone svg.canvas.transit .tname { display:block; }
body.view-transit { background:#ffffff; color:#1c1a2e; }
body.view-transit .bridge, body.view-transit .halo { display:none; }
/* The client tint is a light purple and the awareness centers are a mid purple,
   so a gate disc sitting on the spleen or the solar plexus disappears into it.
   A thin dark rim gives every disc an edge on any centre colour. */
svg.canvas.transit .gdisc { stroke:#101014; stroke-width:1.1; }
svg.canvas.transit .pnum.on-disc, svg.canvas.transit .pnum.on-disc.off { fill:#ffffff !important; opacity:1 !important; }
/* Only a disc with something in it gets a rim. Every gate the client does not
   carry is a paintable transit disc now, so rimming them all drew a black ring
   around every unactivated gate on the chart. */
svg.canvas.transit .tdisc:not([fill="none"]) { stroke:#0a5f57; stroke-width:1.1; }
/* a transit gate lit from its column or from the read */
svg.canvas.transit .tleg.lit { fill:#f1c232 !important; }
svg.canvas.transit .tdisc.lit { stroke:#f1c232 !important; stroke-width:3 !important; }
/* and the client's own gates light exactly the same way, so hovering their
   column rings the gate rather than covering it */
svg.canvas.transit .gdisc.lit { stroke:#f1c232 !important; stroke-width:3 !important; }
body.view-plain { background:#ffffff; color:#1c1a2e; }
body.view-astro .panel,
body.view-transit .panel, body.view-plain .panel { background:rgba(132,80,149,.06); border-color:rgba(132,80,149,.22); }
body.view-transit .card, body.view-plain .card { background:rgba(255,255,255,.98); border-color:rgba(132,80,149,.28);
  color:#1c1a2e; box-shadow:0 14px 34px rgba(60,40,80,.18); }
body.view-transit .tip, body.view-plain .tip { background:rgba(255,255,255,.98); color:#1c1a2e; border-color:rgba(132,80,149,.25); }
/* Circuitry works on the bodygraph and the mandala too. Kaycee, 2026-09-13:
   "Can we add the circuitry toggle to the bodygraph and mandala views as well?" */
body.view-transit:not(.tr-circuits) #circdrop { display:none; }
/* a gate number sitting on a hidden disc has to come back to dark */
.pnum.off { fill:#1c1a2e !important; }
/* the traditional chart carries its own coloring: leave the gate numbers alone */
body.view-plain svg.canvas .gnum, body.view-transit svg.canvas .gnum { fill:inherit; font-weight:inherit; }
.panel { flex:0 0 306px; align-self:stretch; padding:18px 16px; border-radius:16px;
  background:rgba(132,80,149,.06); border:1px solid rgba(132,80,149,.22);
  /* the panel matches the bodygraph's height, so on a short laptop screen its
     content used to push the page taller and scroll the chart out of view.
     Scrolling inside the panel instead keeps the bodygraph whole and keeps the
     booking links reachable at any window size. */
  min-height:0; overflow-y:auto; scrollbar-width:thin; }
.panel h1 { font-size:16px; margin:0 0 4px; font-weight:600; letter-spacing:.01em; }
.panel p.sub { font-size:11.5px; line-height:1.5; margin:0 0 16px; opacity:.72; }
details.drop { margin-top:12px; border-top:1px solid rgba(132,80,149,.18); padding-top:8px; }
details.drop > summary { font-size:9.5px; letter-spacing:.18em; font-weight:600; opacity:.62; cursor:pointer;
  text-transform:uppercase; list-style:none; padding:3px 0; }
details.drop > summary::-webkit-details-marker { display:none; }
details.drop > summary::after { content:" \\25BE"; color:var(--purple); opacity:1; font-size:12px; }
details.drop[open] > summary::after { content:" \\25B4"; }
.tip { position:absolute; z-index:6; pointer-events:none; padding:7px 10px; border-radius:9px; font-size:11px;
  line-height:1.5; background:rgba(255,255,255,.98); color:#1c1a2e; border:1px solid rgba(132,80,149,.25);
  box-shadow:0 8px 22px rgba(60,40,80,.18); max-width:250px; }
.tip[hidden] { display:none; }
.tip b { display:block; font-size:12px; }
.tip .tipbody { display:block; margin-top:5px; font-size:10.5px; line-height:1.5; }
.tip .tiptags { display:block; margin-top:5px; }
.tip .tag { display:inline-block; font-size:8.5px; font-weight:600; letter-spacing:.08em; padding:1px 7px;
  border-radius:8px; margin:0 4px 3px 0; color:#231f33; }
.tip .tag.ghost { background:none; border:1px solid currentColor; color:inherit; opacity:.6; }
.halo > *:not(:last-child) { opacity:0; transition:opacity .2s; }
.halo.on > *:not(:last-child) { opacity:1; }
.halo.on .hl-fill { opacity:.28; }
.card .body { max-height:46vh; overflow-y:auto; margin-top:8px; }
.card .body p { margin:0 0 8px; }
.card .body h4 { margin:12px 0 5px; font-size:11px; font-weight:600; letter-spacing:.1em;
  text-transform:uppercase; opacity:.62; }
.card .body h4:first-child { margin-top:0; }
.sec { font-size:9.5px; letter-spacing:.18em; font-weight:600; opacity:.6; margin:12px 0 6px; }
.grp { font-size:10.5px; letter-spacing:.1em; opacity:.55; margin:10px 0 4px; font-weight:600; }
label.cc { display:flex; align-items:center; gap:8px; font-size:12px; cursor:pointer; padding:3px 0; }
label.cc input { accent-color:var(--purple); cursor:pointer; }
.sw { width:20px; height:4px; border-radius:2px; flex:0 0 20px; }
.row { display:flex; gap:7px; flex-wrap:wrap; margin-top:6px; }
button { font-family:inherit; font-size:11px; padding:5px 10px; border-radius:20px; border:1px solid transparent;
  cursor:pointer; background:rgba(132,80,149,.2); color:inherit; transition:all .15s; }
button:hover { background:rgba(132,80,149,.34); }
button.on { background:var(--purple); color:#fff; }
.chips { display:flex; flex-wrap:wrap; gap:6px; }
.chips span { font-size:9.5px; font-weight:600; letter-spacing:.06em; padding:3px 9px; border-radius:9px; color:#231f33; }
.readout { margin-top:16px; padding:12px; border-radius:12px; min-height:104px; font-size:11.5px; line-height:1.55;
  background:rgba(132,80,149,.05); border:1px solid rgba(132,80,149,.16); }
.readout b { display:block; font-size:13px; margin-bottom:3px; }
.readout .meta { opacity:.65; }
.hint { font-size:10.5px; opacity:.5; margin-top:10px; line-height:1.5; }
#pmeta { font-size:11px; line-height:1.45; margin:12px 0 4px; padding-top:12px;
  border-top:1px solid rgba(132,80,149,.22);
  display:grid; grid-template-columns:1fr 1fr; gap:2px 10px; }
#pmeta .prop.wide { grid-column:1 / -1; }
#pmeta .prop span { display:block; font-size:9px; letter-spacing:.1em; text-transform:uppercase; opacity:.5; }
#pmeta span { opacity:.6; }
#pmeta .prop { padding:3px 6px; margin:0 -2px; border-radius:7px; }
#pmeta .prop.has { cursor:pointer; }
#pmeta .prop.has:hover { background:rgba(132,80,149,.22); }
/* a zero is information, not an absence: Kaycee, 2026-09-13, "we need to show
   zero values as well, they are informative" */
label.cc.absent { opacity:.8; }
.grp .cnt { float:right; font-size:10.5px; }
.grp.grpinfo { cursor:pointer; }
.grp.grpinfo:hover { opacity:.85; color:var(--purple); }
label.cc .cnt { margin-left:auto; font-size:10.5px; opacity:.55; }
body.nohang .ch.hang { display:none; }

@keyframes sweep {
  0%   { transform: translateX(calc(var(--L) * -1px)); }
  ${step}% { transform: translateX(calc(var(--L) * 1px)); }
  100% { transform: translateX(calc(var(--L) * 1px)); }
}
.beam { animation: sweep var(--period) linear infinite; }
body.paused .beam { animation-play-state: paused; }
body.nomotion .beam { display:none; }
.ch { cursor:pointer; }
.varrow { cursor:pointer; }
.mandala [data-planet], .mandala [data-gatecell], .mandala [data-hex] { cursor:pointer; }
.mandala [data-planet]:hover { stroke-width:3; }
.mandala [data-gatecell]:hover, .mandala [data-hex]:hover { opacity:.72; }
.hubring { opacity:0; transition:opacity .15s; pointer-events:none; }
.mandala .pleg, .mandala .pnum, .mandala .gdisc, .mandala .cshape { cursor:pointer; }
.hubring.on { opacity:1; }
.varrow:hover { opacity:.75; }
@keyframes hlpulse { 0%,100% { opacity:1; } 50% { opacity:.5; } }
/* A highlighted channel takes a solid colour, never a glow.
   A drop-shadow traces EVERY edge inside the group, including the seam where
   the two legs meet and the notches where they join the gate discs, so it reads
   as a smudge around a black bar rather than a lit channel. It also never
   recolours the channel itself, and its radius is in screen pixels so its
   weight drifts with the window size. Filling the legs is unambiguous at any
   zoom and has no soft edge that can be subtly wrong.
   Plain view: the real legs live in .chgrp (from the branded SVG) and .ch is
   only a transparent hit area. Circuit view: .ch carries the drawn shapes. */
/* Every drawn shape, at any depth: the legs sit inside nested groups, and a
   fill on a group never beats a fill attribute on the path inside it, so a
   direct-child selector recolours only half the channel. */
svg.canvas.plain .gdisc.in-isle { fill:var(--isle) !important; }
svg.canvas.plain .pleg.in-isle { fill:var(--isle) !important; }
svg.canvas.plain .chgrp.in-isle path, svg.canvas.plain .chgrp.in-isle polygon,
svg.canvas.plain .chgrp.in-isle rect { fill:var(--isle) !important; }
svg.canvas:not(.plain) .ch.in-isle path, svg.canvas:not(.plain) .ch.in-isle polygon,
svg.canvas:not(.plain) .ch.in-isle rect { fill:var(--isle) !important; }
svg.canvas.plain .chgrp.hot path, svg.canvas.plain .chgrp.hot polygon,
svg.canvas.plain .chgrp.hot rect { fill:${HL_GOLD} !important; }
svg.canvas:not(.plain) .ch.hot path, svg.canvas:not(.plain) .ch.hot polygon,
svg.canvas:not(.plain) .ch.hot rect { fill:${HL_GOLD} !important; }
/* The bodygraph at the mandala's hub is not an svg.canvas, so both rules above
   missed it entirely: hot() was marking its channels correctly and nothing was
   painting them, which is why its gates and centers lit and the channel itself
   never did. Kaycee, 2026-09-10: "the channels are still not highlighting on
   the mandala view." */
.mandala .chgrp.hot path, .mandala .chgrp.hot polygon, .mandala .chgrp.hot rect,
.mandala .ch.hot path, .mandala .ch.hot polygon, .mandala .ch.hot rect { fill:${HL_GOLD} !important; }
/* a single gate's leg lights the same way, solid rather than glowing */
svg.canvas:not(.plain) .leg.lit path, svg.canvas:not(.plain) .leg.lit polygon,
svg.canvas:not(.plain) .leg.lit rect { fill:${HL_GOLD} !important; }
svg.canvas.plain .pleg.lit { fill:${HL_GOLD} !important; }
.cshape.lit { stroke:#ffcc00 !important; stroke-width:3.4 !important;
  filter: drop-shadow(0 0 3px rgba(255,204,0,.85)); }
/* NOT SETTLED
   Kaycee, 2026-09-12: "2 seems most inline with our educational purpose."
   Solid means true at every hour of this person's birth window. Anything that
   comes and goes is drawn open, in the colour it would have had, so the picture
   is never wrong and a beginner can see exactly which parts of themselves the
   missing hour is costing them. Open, not faded: a faded centre reads as a
   weaker version of defined, which is the wrong idea entirely. */
.cshape.pending { fill:#ffffff !important;
  stroke:#845095 !important; stroke-width:2.2 !important;
  stroke-dasharray:7 5; stroke-linecap:round; }
/* A channel that depends on the hour takes its own colour rather than an
   outline.
   
   A channel is two legs meeting in the middle, so outlining each one drew both
   of their inner ends and left a line across the join. Kaycee, 2026-09-12: "Is
   it possible to remove the horizontal line between the gates... It's on all of
   the speculative/dotted channels." The highlight code hit the same seam years
   ago and solved it by outlining the pair as one shape, which cannot be done
   here: the legs are separate elements sharing an edge.
   
   So they are not outlined at all. A leg is about nine units wide, too narrow
   to carry a dash or a hatch without reading as noise, and a filled leg has no
   inner edge to draw. Purple rather than a faded black, because the chart
   already says not-settled in purple everywhere else, and a faded channel would
   read as a weaker version of a real one rather than an open question. */
.chgrp.pending path, .chgrp.pending polygon, .chgrp.pending rect,
.ch.pending path, .ch.pending polygon, .ch.pending rect,
polygon.pending, rect.pending, path.pending,
.pleg.pending {
  fill:#c9b0d6 !important; stroke:none !important; }
.gdisc.pending { fill:#f3ecf6 !important; stroke:#845095 !important;
  stroke-width:1.3 !important; stroke-dasharray:3 2.5; }
.pnum.pending { fill:#2b2b33 !important; opacity:1 !important; }
.castonly { margin:2px 0 10px; font-size:11px; font-weight:600; letter-spacing:.06em;
  color:#845095; }
.castat { margin:0 0 4px; font-size:12px; letter-spacing:.02em; opacity:.75; }
.possible { margin:8px 0 2px; font-size:11px; font-weight:700; letter-spacing:.08em;
  text-transform:uppercase; color:#845095; }
/* one of the answers a withheld field could have had, with its own text */
.opt { border-bottom:1px dotted #845095; cursor:help; }
.opt:hover { background:#f3ecf6; }
/* the same open treatment wherever a view redraws the thing */
.mandala [data-gatecell].pending path, .mandala [data-hex].pending {
  stroke:#845095 !important; stroke-width:1.6 !important; stroke-dasharray:3 3; }
.gateband.pending { stroke:#845095 !important; stroke-dasharray:3 3; }
/* the wheel's angles and houses, drawn open for the same reason the bodygraph's
   centres are: they depend entirely on the hour */
.astro .angle.pending { fill:#845095 !important; opacity:.45; }
.astro .hnum.pending { fill:#845095 !important; opacity:.42; }
.astro .cusp.pending { stroke:#845095 !important; stroke-dasharray:4 4; opacity:.5 !important; }
.astro .housesector.pending { opacity:.35 !important; }
.astro .angle.pending, .astro .hnum.pending, .astro [data-aplanet].pending { cursor:pointer; }
.astro [data-aplanet].pending { fill:#845095 !important; }
/* a placement whose planet lands on a different gate at a different hour */
.prow.pending text { font-style:italic; }
.prow.pending rect:first-child { stroke:#845095; stroke-width:1; stroke-dasharray:3 3; }
/* A withheld field in the header. The value sits in its own span so it can be
   styled, which means it lands on the rule that shrinks and capitalises the
   label beside it: every property below is undoing that, deliberately. */
.prop .needtime { display:inline; text-transform:none !important; letter-spacing:0 !important;
  font-size:12px !important; font-weight:500 !important; font-style:italic;
  color:#845095 !important; opacity:1 !important; }
.prop .pendmark { display:inline-block !important; text-transform:none !important;
  font-size:10px !important; letter-spacing:.2px !important; }
.couldbe { margin:6px 0 0; padding:0 0 0 16px; }
.couldbe li { margin:3px 0; }
.couldbe .whn { display:block; font-size:11px; opacity:.6; letter-spacing:.02em; }
.pendarrow { cursor:pointer; }
/* the legend badge and the fields that had to withhold a value */
.pendmark { display:inline-block; margin-left:6px; padding:1px 6px; border-radius:9px;
  border:1px dashed #845095; color:#845095; font-size:10px; font-weight:700;
  letter-spacing:.4px; cursor:pointer; vertical-align:middle; }
.pendmark:hover { background:#845095; color:#fff; }
.needtime { color:#845095; font-style:italic; }
/* and the wheel echoes it */
.mhi { animation:hlpulse 1.2s ease-in-out infinite; }
/* The cell is lit by filling it, not by tracing its border. An outline round
   the gate read as the edge of the box rather than as the placement in it.
   Kaycee, 2026-10-08: "it highlights the edge of the gate for some reason. I
   don't understand. It looks dumb." */
.mandala [data-gatecell].lit path { fill:#f6e4a8 !important; }
/* The lit stretch of the spoke that carries on through the gate number box
   and the hexagram box. Drawn with the spoke and invisible until the gate is
   lit, so nothing new appears at rest or in a static export. It sits UNDER
   the boxes it crosses, which is why the fills still read. */
.mandala line.sptip { pointer-events:none; }
.mandala line.sptip.lit { stroke:#c79a2e !important; stroke-width:3.4 !important;
  stroke-opacity:1 !important; }
/* The hexagram's own box, lit the same way its gate is. */
.mandala rect.hexbox { pointer-events:none; }
.mandala rect.hexbox.lit { fill:#f6e4a8 !important; }
.mandala [data-hex].lit { opacity:1 !important; }
.mandala line[data-gate]:not(.g-divide).lit { stroke:#c79a2e !important; stroke-width:3.4 !important; stroke-opacity:1 !important; }
/* A gate divider is the edge of a box, never a thing to highlight. */
.mandala line.g-divide.lit { stroke:#666666 !important; stroke-width:0.7 !important; }
.mandala text[data-gate].lit { font-weight:bold; }
${CIRCUITS.map((c) => `body.off-${c.id} .ch[data-circuit="${c.id}"]:not(.hang) { display:none; }`).join("\n")}
/* On the bodygraph and the mandala's hub a channel is its drawn legs, so a
   circuit switched off fades them rather than cutting holes in the drawing. */
${CIRCUITS.map((c) => {
  const keys = d.channels.filter((ch) => ch.circuit === c.id).map((ch) => ch.key);
  return keys.length
    ? keys.map((k) => `body.off-${c.id} svg.canvas.plain .chgrp[data-ch="${k}"], body.off-${c.id} .mandala .chgrp[data-ch="${k}"]`).join(",\n") + " { opacity:.12; }"
    : "";
}).join("\n")}
body.nodefined .ch:not(.hang) { display:none; }
/* a deselected planet or side leaves the placement columns alone, dropping out
   of the mandala; its table row just dims */
${ALL_PLANET_ROWS.map((p) => {
  const id = planetId(p);
  // A switched-off planet dims in the columns, because it is still one of the
  // thirteen and the row belongs there. Chiron and Lilith are not: off means
  // gone, since they are off by default and a permanently greyed pair at the
  // foot of every column reads as something missing rather than something
  // optional. Kaycee, 2026-09-12: "By default they should be off."
  const extra = (PLANET_EXTRAS as readonly string[]).includes(p);
  return `body.off-p-${id} .mandala [data-planet="${id}"] { display:none; }\n` +
    `body.off-p-${id} .prow[data-planet="${id}"] { ${extra ? "display:none" : "opacity:.3"}; }`;
}).join("\n")}
body.off-s-personality .mandala [data-side="personality"] { display:none; }
body.off-s-design .mandala [data-side="design"] { display:none; }
/* the astrology wheel answers to the same two toggles: personality, design, or
   both at once, which is the overlay. Same person, two moments, one zodiac. */
/* A side toggle hides the ring laid OVER the chart, never the chart itself.
   Without the exemption, choosing the design chart and then hiding the design
   side left an empty wheel, which is what it did: Kaycee, 2026-10-05, "Now the
   design glyphs are gone entirely." */
body.off-s-personality .astro [data-side="personality"]:not([data-ring="main"]) { display:none; }
body.off-s-design .astro [data-side="design"]:not([data-ring="main"]) { display:none; }
body.off-s-personality .prow[data-side="personality"],
body.off-s-design .prow[data-side="design"] { opacity:.3; }
/* the gate number follows whatever is still showing */
body.chart svg.canvas .gnum { fill:var(--gnum-off); font-weight:400; }
body.chart svg.canvas .gnum.lit { fill:var(--gnum-on); font-weight:600; }
body.notables .ptable { display:none; }
#viewrow button, #actrow button, #hangrow button, #siderow button { font-size:10.5px; padding:5px 8px; }
#modrow button { font-size:10.5px; padding:5px 9px; font-weight:600; }
/* A control that cannot apply here reads as unavailable rather than vanishing,
   so the set of chart views stays the same shape whichever chart is open. */
button.disabled, button:disabled { opacity:.32; cursor:not-allowed; }
button.disabled:hover, button:disabled:hover { background:var(--paper); color:inherit; }
/* client charts: the view controls sit in the stage's empty lower-left corner
   rather than in the panel, so the panel only carries the reading itself */
.viewdock.docked { position:absolute; left:0; bottom:2px; z-index:5; width:154px;
  padding:8px 10px 10px; border-radius:12px; background:rgba(255,255,255,.93);
  border:1px solid rgba(132,80,149,.18); backdrop-filter:blur(3px);
  box-shadow:0 6px 18px rgba(60,40,80,.08);
  /* Open, Show is taller than the chart beside it, and the dock is pinned to
     the bottom: the top of it went off the edge and could not be reached.
     Kaycee, 2026-09-12: "is it possible to still be able to scroll to the top
     of the panel with the Show toggle open?" */
  /* and it stops below the logo, scrolling for the rest, rather than growing
     up into it. Kaycee, 2026-10-11: "the left hand control panel crowds the
     logo when the Show box is open." */
  max-height:calc(100% - 96px); overflow-y:auto; overscroll-behavior:contain; }
.viewdock.docked::-webkit-scrollbar { width:6px; }
.viewdock.docked::-webkit-scrollbar-thumb { background:rgba(132,80,149,.28); border-radius:3px; }
.viewdock.docked .sec { margin:0 0 7px; }
.viewdock.docked .row { flex-direction:column; align-items:stretch; margin-top:6px; gap:6px; }
.viewdock.docked button { width:100%; text-align:center; }
/* the three views are a mode switch, one at a time, so they read in the ink
   family rather than the purple one: charcoal when off, black when on. The
   purple pills below them are independent filters. Selected also takes full
   white and more weight, because black against charcoal alone is too small a
   step to tell at a glance. */
/* CHART is a mode switch too, one at a time, so it takes the same segmented
   shape as the views below it. Kaycee, 2026-09-12: "let's see it." It keeps the
   purple family rather than the charcoal one, because two identical stacks one
   above the other would be worse than two loose rows: you could not tell at a
   glance which switch you were reaching for. */
.viewdock.docked #modrow { gap:0; }
.viewdock.docked #modrow button { border-radius:0; border:1px solid rgba(132,80,149,.32);
  background:rgba(132,80,149,.07); color:#2b2b33; font-weight:600; }
.viewdock.docked #modrow button + button { border-top:0; }
.viewdock.docked #modrow button:first-child { border-radius:10px 10px 0 0; }
.viewdock.docked #modrow button:last-child { border-radius:0 0 10px 10px; }
.viewdock.docked #modrow button.on { background:var(--purple); border-color:var(--purple); color:#fff; }
/* The Variations module (Kaycee, 2026-09-17): the birth day as the charts it
   holds, one card per stretch, beside the dock and over the chart. */
.varpanel { position:absolute; top:0; right:0; bottom:0; left:0; z-index:4; background:#fff; overflow:auto; padding:6px 8px 20px 176px; }
body.mod-variations .varpanel { display:block; }
body:not(.mod-variations) .varpanel { display:none !important; }
body.mod-variations #tip, body.mod-variations #card { display:none !important; }
.varhead { font-size:11px; letter-spacing:.12em; text-transform:uppercase; color:var(--purple); font-weight:600; margin:2px 0 10px; }
.varsave { display:block; width:100%; margin:12px 0 4px; font:inherit; font-size:11.5px;
  padding:7px 10px; border-radius:9px; border:0; cursor:pointer;
  background:var(--gold, #c9a227); color:#fff; }
.varsave:hover { filter:brightness(1.06); }
.prop.varlocked { pointer-events:none; }
.vargrid { display:grid; grid-template-columns:repeat(auto-fill, minmax(190px, 1fr)); gap:10px; }
.varcard { display:block; text-align:left; background:#fff; color:#1c1a2e; border:1px solid rgba(132,80,149,.2); border-radius:12px; padding:8px 10px 10px; cursor:pointer; font:inherit; }
.varcard:hover { border-color:rgba(132,80,149,.55); box-shadow:0 6px 18px rgba(60,40,80,.1); }
.varcard.yours { border:2px solid var(--purple); }
.varcard .vtime { font-size:12px; font-weight:600; color:var(--purple); }
.vyours { display:inline-block; margin-top:3px; font-size:10px; letter-spacing:.1em; text-transform:uppercase; background:var(--purple); color:#fff; border-radius:8px; padding:1px 7px; }
.varcard .vbody svg, .varfocus .vbody svg { width:100%; height:auto; display:block; }
.varcard .vbody { margin:4px 0 2px; }
.vfields { display:grid; grid-template-columns:auto 1fr; gap:1px 8px; font-size:11.5px; line-height:1.35; }
.vfields dt { color:#6b6478; }
.vfields dd { margin:0; }
.vfields .chg { color:var(--purple); font-weight:600; }
.varfocus { display:grid; grid-template-columns:minmax(0, 1.1fr) minmax(0, 1fr); gap:16px; align-items:start; }
.varfocus .vtime { font-size:15px; font-weight:600; color:var(--purple); margin-bottom:6px; }
.varfocus .vfields { font-size:13px; gap:4px 12px; }
.varclose { float:right; border:0; background:transparent; font-size:22px; line-height:1; color:#6b6478; cursor:pointer; padding:0 4px; }
.varstatus { font-size:13px; color:#6b6478; padding:20px 4px; }
/* An opened variation shows its placements, and marks what moved: a different
   gate is a different theme, a different line the same theme read another way,
   so they are never the same mark. Kaycee, 2026-09-20. */
.vtables { display:grid; grid-template-columns:1fr 1fr; gap:14px; margin-top:12px; }
.vtable { font-size:12px; }
.vtable .vhead { font-size:9.5px; letter-spacing:.14em; text-transform:uppercase; color:#6b6478; margin-bottom:4px; }
.vtable.design .vhead { color:#e06666; }
.vrow { display:grid; grid-template-columns:18px 1fr; gap:6px; align-items:baseline; line-height:1.7; }
.vrow .vg { width:16px; text-align:center; color:#6b6478; }
.vtable.design .vrow .vg { color:#e06666; }
.vrow .vp { font-variant-numeric:tabular-nums; }
.gatechg { background:rgba(132,80,149,.14); border-radius:5px; padding:0 4px; color:#845095; font-weight:600; }
.linechg { border-bottom:2px solid #c79a2e; padding-bottom:1px; }
.vkey { display:flex; flex-wrap:wrap; align-items:center; gap:6px 14px; font-size:11px; color:#6b6478;
  margin-top:12px; padding-top:10px; border-top:1px solid rgba(132,80,149,.14); }
.vkey .vkeyitem { display:inline-flex; align-items:center; gap:6px; }
.vkey .vkeynote { opacity:.75; }
.vkey .gatechg, .vkey .linechg { font-size:11px; font-variant-numeric:tabular-nums; }
@media (max-width: 760px) { .varpanel { padding-left:8px; } .varfocus { grid-template-columns:1fr; } }
/* Variations on a phone (Kaycee, 2026-10-11, the view-by-view review): the
   panel was pinned over the stage and slid under the Chart Type card, with a
   2,100px grid scrolling inside a 600px box. Here it is part of the page
   under the controls, and the variations are one at a time, swiped sideways,
   the next one showing at the edge so it reads as something to swipe. */
@media (max-width: 760px) {
  .varpanel { position:static; width:100%; box-sizing:border-box; overflow:visible; padding:4px 0 12px; }
  body.mod-variations .wrap .stage svg.canvas { display:none !important; }
  .vargrid { display:flex; overflow-x:auto; scroll-snap-type:x mandatory; gap:10px; padding:2px 2px 10px;
    scrollbar-width:none; -webkit-overflow-scrolling:touch; }
  .vargrid::-webkit-scrollbar { display:none; }
  .vargrid > .varcard { flex:0 0 84%; scroll-snap-align:center; }
}
.viewdock.docked #viewrow { gap:0; }
.viewdock.docked #viewrow button { border-radius:0; }
.viewdock.docked #viewrow button:first-child { border-radius:10px 10px 0 0; }
.viewdock.docked #viewrow button:last-child { border-radius:0 0 10px 10px; }
.viewdock.docked #viewrow button + button { border-top-color:rgba(255,255,255,.18); }
/* SHOW, in the dock
   The dock asked three different questions and looked like one list of six
   rows. Kaycee, 2026-09-12: "Just trying to make that side a little neater in
   general and intuitive/user friendly."
   
   So it reads as three now. Which chart. Which view. What is drawn on it. The
   third is one closed line holding every filter there is: the two sides, the
   two kinds of channel, the placement columns and the thirteen planets. The
   two mode switches above it never move, because those are navigation and
   hiding them would cost a click every time.
   
   Not called Definition, which Kaycee suggested: the panel opposite already has
   a DEFINITION section and that is the Human Design term, so two of them would
   read as the same thing to exactly the beginner this is built for.
   
   The filters stay <button> elements rather than becoming real checkboxes,
   because every handler in the page toggles their .on class; the tick is drawn
   by CSS from that same class, so it looks like a checkbox and stays wired. */
.viewdock.docked .showdrop { margin-top:10px; padding-top:8px;
  border-top:1px solid rgba(132,80,149,.18); }
.viewdock.docked .showdrop > summary { margin:0; padding:0;
  display:flex; align-items:center; justify-content:space-between; }

/* ONE SCALE, ONE COLOUR
   Kaycee, 2026-09-12: "Just be consistent with text colors, fonts and sizes
   basically." Everything that can be ticked inside Show is the same size, the
   same weight and the same two colours: the ink when off, the purple when on.
   Section labels are the small uppercase the rest of the panel already uses. */
.viewdock.docked .showdrop { --tick:11px; --tickgap:18px; --lbl:11px; }
.viewdock.docked .showdrop #siderow,
.viewdock.docked .showdrop #hangrow { gap:0; margin-top:8px; }
.viewdock.docked .showdrop #hangrow { margin-top:9px; }
.viewdock.docked .showdrop #siderow button,
.viewdock.docked .showdrop #hangrow button,
.viewdock.docked .showdrop .pgrid label {
  font-size:var(--lbl); font-weight:500; letter-spacing:0; line-height:1.5;
  text-align:left; }
/* The label is always the same ink, ticked or not. Kaycee, 2026-09-12: "can you
   make all of the options black text though". The box carries the state; the
   word is just the word, and a list where half the labels change colour reads
   as two kinds of thing when it is one. */
.viewdock.docked .showdrop #siderow button,
.viewdock.docked .showdrop #hangrow button {
  background:transparent; border:0; color:#2b2b33; opacity:.86;
  padding:3px 0 3px var(--tickgap); position:relative; width:100%; }
.viewdock.docked .showdrop #siderow button::before,
.viewdock.docked .showdrop #hangrow button::before {
  content:""; position:absolute; left:0; top:50%; transform:translateY(-50%);
  width:var(--tick); height:var(--tick); border-radius:3px; box-sizing:border-box;
  border:1.4px solid rgba(43,43,51,.4); background:transparent; }
.viewdock.docked .showdrop #siderow button.on::before,
.viewdock.docked .showdrop #hangrow button.on::before {
  background:var(--purple); border-color:var(--purple); }
/* the tick itself, kept small: it reads as a mark, not a fill */
.viewdock.docked .showdrop #siderow button.on::after,
.viewdock.docked .showdrop #hangrow button.on::after {
  content:""; position:absolute; left:3.6px; top:calc(50% - 3.2px);
  width:2.6px; height:5.4px; border:solid #fff; border-width:0 1.5px 1.5px 0;
  transform:rotate(42deg); }

/* the planets use real checkboxes, so they are sized to match the drawn ones */
.viewdock.docked .showdrop .pgrid { grid-template-columns:1fr 1fr; gap:0 8px; margin-top:5px; }
.viewdock.docked .showdrop .pgrid label {
  display:flex; align-items:center; gap:6px; padding:3px 0; color:#2b2b33;
  opacity:.86; cursor:pointer; }
.viewdock.docked .showdrop .pgrid input { width:var(--tick); height:var(--tick);
  margin:0; accent-color:var(--purple); flex:0 0 var(--tick); }

.varrow-item { font-size:11px; line-height:1.45; padding:4px 6px; margin:0 -6px;
  border-radius:7px; cursor:pointer; display:flex; flex-direction:column; gap:1px; }
.varrow-item:hover { background:rgba(132,80,149,.14); }
.varrow-item > span { font-size:9px; letter-spacing:.1em; text-transform:uppercase;
  opacity:.5; }
/* one row per designation, laid out like a Circuitry row: name left, value right */
.vcomp { display:flex; align-items:baseline; gap:8px; font-size:12px; padding:2px 6px; margin:0 -6px;
  border-radius:6px; }
/* in the panel the rows sit indented under their variable, so each section reads
   as one group. Kaycee, 2026-09-13: "indent the components". */
#varlist .vcomp { margin-left:8px; }
.vcomp .vk { opacity:.55; font-size:10.5px; flex:0 0 78px; }
.vcomp .vv { margin-left:auto; text-align:right; }
.vcomp.vpart { cursor:pointer; border-bottom:0; }
.vcomp.vpart:hover { background:rgba(132,80,149,.14); }
.varrow-item > span.vname { cursor:pointer; }
.varrow-item > span.vname:hover { opacity:.85; color:var(--purple); }
.vcard { margin-top:2px; }
.vcard-row { padding:5px 0; border-top:1px solid rgba(132,80,149,.14); }
.vcard-row:first-child { border-top:0; }
.vcard .vcomp { margin:0; padding:0; font-weight:600; }
.vcard .vk { font-weight:400; }
.vdesc { font-size:11.5px; line-height:1.5; opacity:.85; margin-top:2px; }
.offcount { font-size:9px; font-weight:600; letter-spacing:.06em; color:var(--purple);
  background:rgba(132,80,149,.12); border-radius:8px; padding:1px 6px; margin-left:auto;
  margin-right:6px; text-transform:none; }
/* room above the second switch, so the two are not one block of buttons.
   Kaycee, 2026-09-12: "can you add a space or a line below the word view" and
   then "above the word view I mean". */
.viewdock.docked #viewsec { margin-top:13px; }
.pgrouplab { font-size:9px; letter-spacing:.16em; font-weight:600; opacity:.45;
  text-transform:uppercase; margin:12px 0 0; color:#2b2b33; }
.viewdock.docked .showdrop #pgroups { flex-direction:row; flex-wrap:wrap; gap:4px; margin-top:6px; }
.viewdock.docked .showdrop #pgroups button,
.viewdock.docked .showdrop .pallnone button {
  width:auto; flex:1 1 auto; font-size:10px; font-weight:600; letter-spacing:.02em;
  padding:4px 6px; }
.viewdock.docked .showdrop .pallnone { flex-direction:row; gap:5px; margin-top:9px; }
.viewdock.docked .showdrop .pallnone button { flex:1; }
/* the actions are not filters, and should not look like the list above them */
.viewdock.docked #actrow { margin-top:10px; padding-top:9px;
  border-top:1px solid rgba(132,80,149,.18); }
#viewrow button { background:#4d4d55; color:rgba(255,255,255,.82); }
#viewrow button:hover { background:#3d3d45; color:#fff; }
#viewrow button.on, #viewrow button.on:hover { background:#111111; color:#fff; font-weight:600; }
button.gold { background:#c79a2e; color:#fff; }
button.gold:hover { background:#b0871f; }
.todaysec, .datesec { display:none; margin-top:10px; border-top:1px solid rgba(132,80,149,.18); padding-top:9px; }
body.view-transit .todaysec, body.view-transit .datesec { display:block; }
/* Under the Transit chart type the moment IS the control, so it sits at the top
   of the panel and stays there whichever view is open. Kaycee, 2026-10-05:
   "bump everything in the right side control panel down and put the date/time
   picker at the top on all views... So it stays visible." */
body.mod-transit .panel { display:flex; flex-direction:column; }
/* The tabs stay at the top of the panel: the moment sits under them, not
   above them. Kaycee, 2026-10-05: "we should move the Home Dates and Stats buttons
   back to the top of the control panel on all views". */
body.mod-transit .panel #ptabs { order:-2; }
body.mod-transit .datesec { display:block !important; order:-1; margin-top:0;
  border-top:none; padding-top:0; padding-bottom:13px; margin-bottom:13px;
  border-bottom:1px solid rgba(132,80,149,.18); }
body.mod-transit .datesec .todaylab { margin-bottom:8px; }
body.mod-transit .datepick { gap:6px; }
body.mod-transit #trwhere { margin-top:14px; }
body.mod-transit #trAgainst { margin-top:10px; }
/* The grid takes the wheel's place, so it only means anything where the wheel
   is. Kaycee, 2026-10-05: "the aspect grid button is only relevant on the
   astrology view." */
.trgridbtn { display:none; width:100%; margin-top:10px; }
.trtimes { display:none; margin-top:12px; }
body.mod-transit .trtimes { display:block; }
.trbody { padding:7px 0; border-top:1px solid rgba(132,80,149,.12); }
.trbody:first-child { border-top:0; }
.trhead { display:flex; justify-content:space-between; align-items:baseline; gap:8px;
  font-size:11.5px; margin-bottom:4px; }
.trhead i { font-style:normal; font-weight:600; }
.trhead span { opacity:.72; }
.trspan { display:grid; grid-template-columns:30px 1fr 54px; gap:6px; align-items:center;
  font-size:10px; margin-top:3px; }
.trspan i { font-style:normal; opacity:.55; letter-spacing:.08em; text-transform:uppercase; }
.trspan > span { opacity:.78; white-space:nowrap; }
.trspan .track { grid-column:1 / -1; height:5px; border-radius:3px;
  background:rgba(132,80,149,.14); overflow:hidden; }
.trspan .track .fill { height:100%; background:#0d9488; border-radius:3px; }
.trspan b { font-weight:600; opacity:.6; text-align:right; white-space:nowrap; }
.trtime { margin-top:7px; }
.trtlab { font-size:10px; letter-spacing:.07em; text-transform:uppercase; opacity:.55;
  margin-top:5px; }
/* The same size as the description text under it, so the tooltip reads as one
   thing. Kaycee, 2026-10-05: "can we make the bulleted text the same size as
   the description text?" */
.trtval { margin-left:12px; font-size:10.5px; line-height:1.5; opacity:.85; }
body.mod-transit.view-astro .trgridbtn { display:block; }
body.mod-transit .dfield,
body.mod-transit #trPlace, body.mod-transit #trAgainst { padding:6px 8px; }
.todaysec > summary { font-size:9.5px; letter-spacing:.18em; font-weight:600; opacity:.62; cursor:pointer;
  text-transform:uppercase; padding:3px 0; list-style:none; }
.todaysec > summary::-webkit-details-marker { display:none; }
.todaysec > summary::after { content:" \\25B4"; color:var(--purple); font-size:12px; }
.todaysec:not([open]) > summary::after { content:" \\25BE"; }
.datepick { display:flex; align-items:center; gap:4px; }
.dstep { flex:0 0 auto; font-size:13px; line-height:1; padding:3px 6px; }
.dfield { flex:1 1 auto; min-width:0; font-family:inherit; font-size:11px; padding:4px 6px;
  border-radius:7px; border:1px solid rgba(132,80,149,.25); background:rgba(255,255,255,.7); color:inherit; }
.dtoday { flex:0 0 auto; font-size:9.5px; padding:4px 7px; visibility:hidden; }
.dtoday.show { visibility:visible; }
.tfield { flex:0 0 auto; width:82px; }
/* The native pickers' own calendar and clock glyphs cost about 20px each and
   buy nothing: both fields are typed into or stepped with the arrows, and the
   whole row only fits on one line without them. */
.dfield::-webkit-calendar-picker-indicator { display:none; }
.dfield::-webkit-inner-spin-button { display:none; }
.datesec.loading .datepick { opacity:.45; pointer-events:none; }
.noread { font-size:11.5px; opacity:.62; line-height:1.5; margin-top:6px; }
/* in the transit view the panel is about today, not about their design.
   Show is not part of that: it used to be the placements drawer on the right
   and is now the dock's filters, which apply to every view. Kaycee,
   2026-09-12: "we lost the Show toggle on the transit, relationship and
   astrology views." */
body.view-transit #chandrop, body.view-transit #defdrop { display:none; }
.todaylab { font-size:9.5px; letter-spacing:.18em; font-weight:600; opacity:.62;
  text-transform:uppercase; margin-bottom:6px; }
.todayread { font-size:11.5px; line-height:1.62; }
.rref { border-bottom:1px dotted rgba(132,80,149,.55); cursor:pointer; }
.rref:hover, .rref.on { background:rgba(241,194,50,.30); border-bottom-color:#c79a2e; }
.todaylist { margin-top:8px; font-size:10.5px; line-height:1.5; }
.todaylist .cmp { padding:3px 6px; margin:0 -6px; border-radius:6px; cursor:pointer; }
.todaylist .cmp:hover { background:rgba(241,194,50,.22); }
.todaylist .cmp b { font-weight:600; }
.todaylist .brdg { color:#0d9488; font-weight:600; }
.survey { margin-top:11px; border-top:1px solid rgba(132,80,149,.14); padding-top:9px; }
.survey .qlab { font-size:11px; font-weight:600; margin-bottom:6px; }
.survey .qrow { display:flex; gap:5px; }
.survey .qbtn { flex:1; font-size:10.5px; padding:5px 4px; }
.survey .qbtn.on { background:var(--purple); color:#fff; }
.survey .qnote { width:100%; margin-top:6px; font-family:inherit; font-size:11px; padding:5px 7px;
  border-radius:7px; border:1px solid rgba(132,80,149,.25); background:rgba(255,255,255,.7);
  color:inherit; resize:vertical; }
.survey .qsend { display:flex; align-items:center; gap:8px; margin-top:6px; }
.survey .qgo { font-size:10.5px; padding:5px 12px; background:#c79a2e; color:#fff; }
.survey .qmsg { font-size:10.5px; opacity:.75; }
/* a sent response replaces the form rather than sitting under it, so it is
   obvious it went and there is nothing left to press twice */
.survey .qdone { display:none; }
.survey.sent .qlab, .survey.sent .qrow, .survey.sent .qnote, .survey.sent .qsend { display:none; }
.survey.sent .qdone { display:flex; align-items:center; gap:7px; font-size:13.5px; font-weight:600;
  color:#0d9488; padding:9px 10px; border-radius:9px; background:rgba(13,148,136,.10);
  border:1px solid rgba(13,148,136,.30); }
.survey.sent .qdone::before { content:"\\2713"; font-size:15px; }
.booknote { margin-top:10px; border-top:1px solid rgba(132,80,149,.18); padding-top:8px; }
.booknote .booklab { font-size:9.5px; letter-spacing:.18em; font-weight:600; opacity:.62;
  text-transform:uppercase; margin-bottom:5px; }
.booknote a { display:flex; justify-content:space-between; align-items:baseline; gap:8px;
  text-decoration:none; color:var(--purple); font-size:11px; font-weight:600; padding:3px 7px;
  border-radius:7px; margin-bottom:1px; }
.booknote a:hover { background:rgba(132,80,149,.12); }
.booknote a em { font-style:normal; font-weight:500; font-size:10px; opacity:.6; }
.bridge { opacity:0; transition:opacity .2s; pointer-events:none; }
/* The half of the channel the client does not carry, drawn in the same pink as
   the bridge ring so the whole channel reads as one shape: their leg in its own
   colour, the missing leg in pink. Only while Bridge gates is on. */
.bleg { fill:none; transition:fill .2s; }
body.show-bridges .bleg { fill:#d24dff !important; opacity:.62; }
body.show-bridges .pnum.bnum { opacity:0; }
body.show-bridges .bleg.on { fill:#d24dff !important; opacity:1; }
/* Pointing at a bridging gate shows the leg it would complete, in bridge pink,
   whether or not the Bridge gates toggle happens to be on. Without this,
   hovering a gate in the Bridges list lit its disc and left the leg invisible,
   so there was nothing to see where the channel would actually close.
   Kaycee, 2026-09-10: "make sure the bridging gate leg highlights in pink on
   mouseover." */
.bleg.lit { fill:#d24dff !important; opacity:1; }
body.show-bridges .bridge { opacity:1; }
.bridge.on { opacity:1 !important; }
.bridge.on circle { stroke:#f1c232; stroke-width:3; }
.isle { font-size:11.5px; line-height:1.6; padding:3px 0; }
.isle b { font-weight:600; }
.isle .brg { cursor:pointer; border-bottom:1px dotted rgba(132,80,149,.6); }
.isle .brg:hover { color:var(--purple); }
.basic { margin-top:8px; font-size:12.5px; line-height:1.62; }
.brgt { margin-top:4px; font-size:12px; line-height:1.55; opacity:.85; }
.isle .dot { display:inline-block; width:9px; height:9px; border-radius:50%; margin-right:6px;
  vertical-align:middle; }
.tabs { display:flex; gap:6px; margin:-4px 0 12px; }
.tabbtn { flex:1; font-size:11.5px; padding:6px 8px; border-radius:9px; background:rgba(132,80,149,.12);
  border:1px solid transparent; }
.tabbtn.on { background:var(--purple); color:#fff; }
.pane[hidden] { display:none !important; }
.chan-item { font-size:11.5px; padding:4px 7px; margin:0 -7px; border-radius:7px; cursor:pointer;
  display:flex; align-items:center; gap:7px; }
.chan-item:hover { background:rgba(132,80,149,.14); }
.chan-item .sw { width:14px; height:4px; border-radius:2px; flex:0 0 14px; }
#tab-dates h4, #tab-stats h4, #relhome h4 { font-size:9.5px; letter-spacing:.18em; font-weight:600; opacity:.6; margin:16px 0 7px;
  text-transform:uppercase; }
/* The dates tab had no size of its own, so the birth and design lines fell
   back to the page size and towered over everything around them. Kaycee,
   2026-09-12: "can we fix the text sizes on the dates tab to match the rest of
   the control panel? It's all over the place right now." These are the Home
   panel's numbers, so the two tabs read as one panel. */
#tab-dates .line, .pane .line { font-size:11px; line-height:1.45; opacity:.6; }
#tab-dates .line span, .pane .line span { font-size:11px; opacity:1; }
.cyc { font-size:11px; line-height:1.45; padding:6px 7px; margin:0 -7px 2px; border-radius:7px; cursor:pointer; }
.cyc:hover { background:rgba(132,80,149,.14); }
.cyc b { display:block; font-weight:600; font-size:11px; }
.cyc span { opacity:.62; }
/* The span sits under the date as a subordinate fact: same family, a step
   smaller and a step quieter, so the exact date stays the thing you read. */
.cyc .cycspan { display:block; font-size:10px; opacity:.45; margin-top:1px; }
.cyc .cycpull { margin-top:5px; font-size:10px; padding:3px 9px; }
.ebwrap { margin:6px 0 2px; }
.ebopen { font-size:10px; padding:3px 9px; }
.ebform { margin-top:8px; }
.eblab { display:block; font-size:9.5px; letter-spacing:.12em; text-transform:uppercase;
  opacity:.55; margin:7px 0 3px; }
.ebfield { width:100%; box-sizing:border-box; font:inherit; font-size:11px; padding:5px 7px;
  border:1px solid rgba(132,80,149,.25); border-radius:7px; background:#fff; color:var(--ink); }
#ebPlaceList { list-style:none; margin:4px 0 0; padding:0; border-radius:8px; overflow:hidden; }
#ebPlaceList button { width:100%; text-align:left; font:inherit; font-size:11px; padding:5px 8px;
  border:0; background:rgba(132,80,149,.06); cursor:pointer; }
#ebPlaceList button:hover { background:rgba(132,80,149,.14); }
.ebsave { width:100%; margin-top:10px; font-size:10.5px; padding:5px 9px; }
.ebnote { font-size:10.5px; line-height:1.5; opacity:.7; margin-top:6px; }
.ebnote.bad { color:#9c4a28; opacity:1; }
.bar { display:grid; grid-template-columns:78px 1fr 26px; align-items:center; gap:7px; font-size:11.5px;
  margin-bottom:3px; }
.bar { cursor:default; padding:1px 6px; margin-left:-6px; margin-right:-6px; border-radius:6px; }
.bar:hover { background:rgba(132,80,149,.12); }
.bar i { font-style:normal; opacity:.75; }
.bar.grp { margin-top:6px; }
.bar.grp i { opacity:1; font-weight:600; letter-spacing:.05em; text-transform:uppercase; font-size:10px; }
.bar.sub i { padding-left:9px; }
.drop.bdry { margin-top:8px; }
.bdrylist { list-style:disc; margin:4px 0 2px; padding-left:17px; }
.bdrylist li { font-size:11px; line-height:1.65; opacity:.8; }
.k-sign .bar { grid-template-columns:94px 1fr 26px; }
.bar .track { height:7px; border-radius:4px; background:rgba(132,80,149,.14); overflow:hidden; }
.bar .fill { height:100%; background:var(--purple); border-radius:4px; }
.bar b { text-align:right; font-weight:600; font-size:11px; }
.pgrid { display:grid; grid-template-columns:1fr 1fr; gap:0 10px; }
.pgrid label { font-size:11.5px; }
.side-d { color:${DESIGN_RED}; }
.prow rect { transition:fill .12s; }
.prow.hi rect, .trow.hi rect { fill:rgba(132,80,149,.32); }
.trow { cursor:pointer; }
.mandala { display:none; }
body.view-mandala .mandala { display:block; }
.astro { display:none; }
body.view-astro .astro { display:block; }
body.view-astro svg.canvas, body.view-astro .mandala { display:none !important; }
body.view-astro { background:#ffffff; color:#1c1a2e; }
body.view-astro .astro { display:flex; align-items:center; justify-content:center; width:100%;
  /* The same box whatever is inside it. The grid is shorter than the wheel, so
     without this the chart area collapsed around it and the dock and the mark,
     both pinned to the bottom of that area, rode up and clipped. Kaycee,
     2026-10-05: "can they stay in the same place as the wheel view?" */
  height:calc(100vh - 36px); }
body.view-astro .astro svg { height:calc(100vh - 36px); width:auto; max-width:100%; display:block; }
/* The World, astro-cartography: its own styles, scoped under .world, then
   shown only in its view. Kaycee, 2026-10-10, named it. */
${d.world ? readFileSync(join(process.cwd(), "assets", "world", "world.css"), "utf8") : ""}
.world { display:none !important; }
body.view-world .world { display:flex !important; flex-direction:column; width:100%; height:calc(100vh - 36px);
  background:#faf8fb; overflow:hidden; }
body.view-world svg.canvas, body.view-world .mandala, body.view-world .astro { display:none !important; }
body.view-world { background:#ffffff; color:#1c1a2e; }
/* channels, hanging gates and the placement columns are the bodygraph's */
body.view-world #hangrow { display:none; }
/* The World's planets are its own Lines menu, so the panel's planet list,
   which would do nothing here, steps aside. */
body.view-world #pgroups, body.view-world #planets, body.view-world .pgrouplab,
body.view-world .pallnone { display:none !important; }
/* The logo sits over the stage's top left; the map's tools keep to the right
   of it and the map starts below it. Kaycee, 2026-10-11: "We lost the Delphi
   logo when The World is clicked." */
body.view-world .brandmark.logo { z-index:6; }
body.view-world .world { background:transparent !important; }
body.view-world .world .w-bar.in-chart { padding-left:160px; }
/* The dock owns the stage's lower left. A square wheel leaves that corner
   empty; a world map is wide and ran under it, so the map keeps clear of the
   dock's column. */
@media (min-width: 900px) { body.view-world .world .w-stage { padding-left:172px; } }
/* Compare Places spans the map, so it starts where the map does, clear of the
   panel and dock on the left. Kaycee, 2026-10-11. */
@media (min-width: 900px) { body.view-world .world #w-compare { left:196px; } }
/* Find My Places lives in the right-hand panel, under its tabs, in The World
   only. Kaycee, 2026-10-11: the box "still covers up too much of the map". */
#worldside { display:none; }
body.view-world #worldside { display:block; }
/* Under the date picker and the people, not above them: those decide what
   the map shows. The pair's bodygraph drawers and the wheel's Swap
   Perspective have nothing to say on a map. Kaycee, 2026-10-11. */
body.view-world #relhome > details, body.view-world #relswap { display:none !important; }
/* The World on a phone: the chart controls in two compact rows above the
   map, with nothing between them and it. Kaycee approved the mockup,
   2026-10-11. Reset, Save Image and Copy Chart Data stay in the other views. */
@media (max-width: 760px) {
  /* Every view on a phone, as The World was first (Kaycee, 2026-10-11, from
     the view-by-view review): the top card took a third of the screen. Chart
     Type and View are two slim rows; Show is one slim row that opens as a
     sheet from the bottom, and Reset, Save Image and Copy Chart Data move
     into it (placeActions, in the page script). */
  .viewdock.docked .sec { display:none !important; }
  .viewdock.docked { padding:6px 8px; }
  .viewdock.docked .row { margin:2px 0; }
  .viewdock.docked button { padding:6px 11px; font-size:12px; }
  .brandmark.logo { width:84px; }
  .stage { gap:4px; }
  .viewdock.docked .showdrop { margin-top:4px; padding-top:6px; }
  .viewdock.docked .showdrop[open] { position:fixed; left:0; right:0; bottom:0; top:auto; z-index:40; margin:0;
    max-height:72vh; overflow:auto; background:#fff; border-radius:18px 18px 0 0; padding:16px 16px 22px;
    box-shadow:0 -8px 30px rgba(47,42,51,.22); }
  .viewdock.docked .showdrop .row { flex-wrap:wrap; overflow:visible; }
  .viewdock.docked .showdrop #actrow { margin-top:14px; padding-top:12px; border-top:1px solid rgba(132,80,149,.15); }
  /* the columns are off the drawing on a phone, so their switch has nothing to do */
  #tables { display:none !important; }
  /* Circuits is a switch on the Bodygraph on a phone, not a view of its own */
  #vBody { display:none !important; }
  /* The bodygraph takes the full width: the drawing is widened so its centre
     fills the phone and the planet columns either side fall outside it. They
     come back on a tap, from the bar above the drawing. */
  .stage { overflow-x:clip; }
  .wrap .stage svg.canvas { width:146%; max-width:none; max-height:none; align-self:flex-start; margin-left:-22.4%; }
  body:not(.view-astro):not(.view-world):not(.view-mandala) .phonebar { display:flex; }
  body.mod-transit #circpill, body.mod-variations .phonebar { display:none !important; }
  .phonebar { order:-1; width:100%; justify-content:space-between; align-items:center; gap:6px; padding:2px 4px 0; box-sizing:border-box; }
  .phonebar button { font:inherit; font-size:12px; padding:6px 12px; border-radius:999px; border:1px solid rgba(132,80,149,.3);
    background:#fff; color:var(--ink, #1c1a2e); cursor:pointer; }
  .phonebar .circpill.on { background:#845095; border-color:#845095; color:#fff; }
  /* the drawing's own columns give way to the slim ones beside it */
  body.has-sidecols .wrap .stage svg.canvas > .ptable { visibility:hidden; }
  .sidecols { position:absolute; left:0; right:0; pointer-events:none; display:flex; flex-direction:column; padding:0 2px; }
  .sidecols .sname { text-align:center; color:#1c1a2e; padding:0 0 .5em; line-height:1.25; }
  .sidecols .sname .sdate { color:#6b6790; }
  .sidecols .scols { flex:1; display:flex; justify-content:space-between; align-items:stretch; }
  .sidecols .scol.right { margin-left:auto; }
  body.has-sidecols .wrap .stage svg.canvas > .cname, body.has-sidecols .wrap .stage svg.canvas > .tname { visibility:hidden; }
  /* Every word in the columns in the name's own font, size and weight
     (set from the name, in buildCols); the headings too. Kaycee,
     2026-10-11: "fonts will be of similar styles and sizes and everything on
     the page will be harmoniously aligned." Each row is a fixed grid of glyph,
     number and arrow, so every glyph and every decimal lines up. */
  .sidecols .scol { width:auto; display:flex; flex-direction:column; justify-content:flex-start; gap:.15em; pointer-events:auto; }
  /* the heading wraps to the column's width rather than widening it: a long
     name stretched a transit's column and pulled its numbers away from their
     glyphs (Kaycee, 2026-10-11) */
  .sidecols .shead { color:#6b6790; letter-spacing:.16em; text-align:center; padding:0 .2em .45em; margin-bottom:.35em;
    border-bottom:1px solid rgba(132,80,149,.4); width:0; min-width:100%; box-sizing:border-box; white-space:normal; }
  .sidecols .prow, .sidecols .trow { display:grid; grid-template-columns:1.15em auto .8em; align-items:center; column-gap:.4em;
    line-height:1.2; padding:.32em .45em; border-radius:.55em; white-space:nowrap; cursor:pointer; font-variant-numeric:tabular-nums; }
  .sidecols .sg { display:flex; align-items:center; justify-content:center; width:1.15em; height:1.15em; }
  .sidecols .sgl { width:100%; height:100%; overflow:visible; display:block; }
  .sidecols .sn { text-align:right; }
  .sidecols .srow .sn { text-align:center; }
  .sidecols .srow { display:grid; grid-template-columns:1.15em auto auto; align-items:center; column-gap:.55em; line-height:1.2;
    padding:.32em .45em; border-radius:.55em; white-space:nowrap; font-variant-numeric:tabular-nums; }
  .sidecols .srow:nth-child(odd):not(.shead2) { background:#f6f2f7; }
  .sidecols .shead2 { padding-top:0; padding-bottom:0; letter-spacing:.08em; }
  .sidecols .shead:empty { display:none; }
  .sidecols .sa { font-size:.7em; text-align:left; }
  .sidecols .prow.hi, .sidecols .trow.hi { background:rgba(132,80,149,.22); }
  /* a gate's details sit along the bottom of the screen on a phone, never
     over the bodygraph they explain */
  .tip { position:fixed !important; left:8px !important; right:8px !important; top:auto !important; bottom:8px !important; max-width:none !important; z-index:45; }
  .phonetop { order:-1; width:100%; box-sizing:border-box; padding:0 4px; }
  .phonetop .datesec { margin:0 0 4px; padding-top:6px; }
  body:not(.mod-relation) .phonetop #relpick, body:not(.mod-relation) .phonetop #partyrow { display:none !important; }
  .phonetop #relpick { margin:4px 0 6px; }
  .phonetop #partyrow { margin:2px 0 6px; display:flex; gap:6px; flex-wrap:wrap; }
  .phonetop #partyrow[hidden] { display:none; }
  .phonetop #partyrow button { font-size:12px; padding:6px 11px; }
  /* Astrology: the desktop's fixed-height box left about 140px blank above
     and below the wheel on a phone. The wheel sets the height here. */
  body.view-astro .astro { height:auto; }
  body.view-astro .astro svg { height:auto; width:100%; }
  /* The wheels zoom with Safari's own pinch, as the bodygraph does. */

  /* the person's name over The Wheel, as every other view carries it */
  body.view-mandala:not(.mod-relation) .mname { display:block; }
  /* room for the side panel on a desktop; on a phone the panel is above */
  body.view-world .world .w-bar.in-chart { padding-left:0; }
  /* Find My Places lives in the panel on a desktop; on a phone that is below
     the map, so it comes up from the bottom like everything else here. */
  body.view-world #worldside #w-find.open { position:fixed; left:0; right:0; bottom:0; top:auto; z-index:30;
    max-height:52vh; overflow:auto; background:#fff; border-radius:18px 18px 0 0; margin:0;
    padding:24px 16px 16px; border:1px solid #d9d0e0; box-shadow:0 -8px 30px rgba(47,42,51,.18); }
}
.phonebar, .mname { display:none; }
/* Report A Problem: a quiet link under the sessions, and its panel */
.reportlink { display:block; margin:12px 0 0; padding:0; border:0; background:none; font:inherit; font-size:11.5px;
  color:#6b6790; text-decoration:underline; text-underline-offset:2px; cursor:pointer; }
.reportbox { position:fixed; inset:0; background:rgba(28,26,46,.45); z-index:60; display:flex; align-items:center; justify-content:center; padding:16px; }
.reportbox[hidden] { display:none; }
.reportbox .rbin { background:#fff; border-radius:16px; padding:16px; width:100%; max-width:440px; box-shadow:0 18px 50px rgba(28,26,46,.25); }
.reportbox .rbpic { display:block; width:100%; max-height:34vh; object-fit:contain; border:1px solid rgba(132,80,149,.2); border-radius:10px; margin:0 0 10px; background:#faf8fb; min-height:60px; }
.reportbox textarea { width:100%; box-sizing:border-box; font:inherit; font-size:16px; padding:10px; border:1px solid rgba(132,80,149,.3); border-radius:10px; resize:vertical; }
.reportbox .rbrow { display:flex; gap:8px; margin-top:10px; }
.reportbox .rbrow button { font:inherit; font-size:13px; font-weight:600; padding:8px 16px; border-radius:999px; border:1px solid rgba(132,80,149,.3); background:#fff; color:#845095; cursor:pointer; }
.reportbox .rbrow button.gold { background:#c79a2e; border-color:#c79a2e; color:#fff; }
.reportbox .rbrow button[disabled] { opacity:.5; }
.reportbox .rbnote { font-size:12.5px; color:#3d3644; margin-top:8px; min-height:1em; }
@media (max-width: 760px) { .reportbox { align-items:flex-end; padding:0; } .reportbox .rbin { max-width:none; border-radius:18px 18px 0 0; } }
.mname { text-align:center; font-size:19px; font-weight:600; color:#1c1a2e; padding:4px 0 0; width:100%; }
#worldside #w-find { position:static; width:auto; max-height:none; overflow:visible; box-shadow:none;
  border:0; border-radius:0; padding:4px 0 12px; margin:0 0 10px; border-bottom:1px solid rgba(132,80,149,.18);
  background:transparent; }
#worldside #w-find .grid { grid-template-columns:1fr 1fr; }
/* the classic set on opening; the rest is a click away rather than a deletion */
body:not(.astro-all) .astro .asp.extra { display:none; }
.astro [data-asign], .astro [data-aplanet], .astro [data-house], .astro [data-angle] { cursor:pointer; }
.astro text[data-house]:hover, .astro text[data-angle]:hover { opacity:1; font-weight:600; }
.tip .pill { display:inline-block; padding:2.5px 8px; border-radius:999px; font-size:9px;
  font-weight:600; letter-spacing:.08em; text-transform:uppercase; margin:5px 5px 1px 0;
  line-height:1.5; }
/* element: the wheel's own four colours, so the pill matches the band under the cursor */
.tip .pill.fire { background:#845095; color:#fff; }
.tip .pill.water { background:#c9a7d4; color:#3a2b40; }
.tip .pill.earth { background:#9b9aa0; color:#fff; }
.tip .pill.air { background:#5f5a66; color:#fff; }
/* modality: one gold family, so the category reads before the value does */
.tip .pill.cardinal { background:#c9971f; color:#fff; }
.tip .pill.fixed { background:#8a6a14; color:#fff; }
.tip .pill.mutable { background:#e3c05c; color:#3a2f10; }
.tip .pill.house { background:transparent; color:inherit; opacity:.6;
  border:1px solid currentColor; }
.astro text[data-aplanet]:hover { font-weight:600; }
.astro .spoke { pointer-events:none; transition:opacity .12s; }
/* the house sectors exist to be filled, not to be hovered: left clickable
   they swallow the pointer before it reaches a house number or a glyph */
.astro .housesector { pointer-events:none; }
.astro path.lit-band { fill:#fbf7b2 !important; fill-opacity:1 !important;
  stroke:#c9a728 !important; stroke-width:1.6 !important; stroke-opacity:1 !important; }
.astro path.housesector.lit-band { fill-opacity:.6 !important; stroke:none !important; }
/* a gate number changes colour when it is picked out; it does not thicken.
   Bold gold on a small numeral turns it into a smudge. */
.astro text.lit-band { fill:#845095 !important; opacity:1 !important; }
.astro .lit-glyph { fill:#f1c232 !important; font-weight:700; }
.astro .hov-glyph { fill:#f1c232 !important; font-weight:700; }
/* highlights fill rather than merely outline: on a wheel this busy an outline
   is easy to miss. The soft yellow is the defined Throat's own colour. */
.astro path.hov-band { fill:#fbf7b2 !important; fill-opacity:1 !important;
  stroke:#c9a728 !important; stroke-width:1.4 !important; stroke-opacity:1 !important; }
.astro path.signband.hov-band { fill:#fbf7b2 !important; fill-opacity:1 !important; }
.astro path.housesector.hov-band { fill-opacity:.55 !important; stroke:none !important; }
.astro line.hov-cusp { stroke:#f1c232 !important; stroke-width:2.4 !important; opacity:1 !important; }
/* per-planet toggles for the wheel, keyed on the astronomical name because the
   chart and the astrology endpoint name the nodes differently */
/* One set of planet toggles for the whole chart. The astrology view used to
   carry its own grid in the Placements section, so a planet switched off on
   the bodygraph was still on the wheel. Kaycee, 2026-10-05: "Remove the
   individual planet radio buttons, this functionality needs to be built into
   the show section." These map the Show section's ids onto the provider's
   own names for the same bodies. */
body.off-p-sun .astro [data-aplanet="Sun"] { display:none; }
body.off-p-earth .astro [data-aplanet="Earth"] { display:none; }
body.off-p-moon .astro [data-aplanet="Moon"] { display:none; }
body.off-p-mercury .astro [data-aplanet="Mercury"] { display:none; }
body.off-p-venus .astro [data-aplanet="Venus"] { display:none; }
body.off-p-mars .astro [data-aplanet="Mars"] { display:none; }
body.off-p-jupiter .astro [data-aplanet="Jupiter"] { display:none; }
body.off-p-saturn .astro [data-aplanet="Saturn"] { display:none; }
body.off-p-uranus .astro [data-aplanet="Uranus"] { display:none; }
body.off-p-neptune .astro [data-aplanet="Neptune"] { display:none; }
body.off-p-pluto .astro [data-aplanet="Pluto"] { display:none; }
body.off-p-north-node .astro [data-aplanet="True_Node"] { display:none; }
body.off-p-south-node .astro [data-aplanet="Mean_Node"] { display:none; }
body.off-p-chiron .astro [data-aplanet="Chiron"] { display:none; }
body.off-p-lilith .astro [data-aplanet="Mean_Lilith"] { display:none; }
.astro text.hov-band { fill:#845095 !important; opacity:1 !important; }
#astrohome .pl-row { cursor:default; border-radius:5px; margin:0 -5px; padding:0 5px; }
#astrohome .pl-row:hover { background:rgba(241,194,50,.16); }
body:not(.astro-all) #astroaspects .line.extra { display:none; }
/* The renderer colours each ring by the side it belongs to, so nothing is
   repainted here. It used to be, which is how a design wheel carrying the
   personality as its inner ring ended up with both rings in the design red. */
/* Personality and Design are a control on a connection as much as on one
   person: turning Personality off is how the two design charts are read
   together. Kaycee, 2026-10-08: "would it be possible to add a button to view
   the design charts together". The grid sits with them rather than on a row
   of its own. Synastry means this person's own two sides and has nothing to
   say on a connection. */
body:not(.mod-self):not(.mod-relation) #astrosiderow { display:none; }
/* Synastry means one person's personality against their own design. On a
   connection Personality, Design and the perspective switch already say
   everything it could, so it is not offered there. */
body:not(.mod-self) #astrosynrow { display:none; }
/* Which chart you are reading, then what is laid over it: two questions, so a
   line between them. Kaycee, 2026-10-05. */
#astrosynrow { margin-top:7px; padding-top:7px; border-top:1px solid rgba(132,80,149,.16); }
#astrotransitrow { margin-top:7px; padding-top:7px; border-top:1px solid rgba(132,80,149,.16); }
#astrotransitwhen { margin-top:8px; }
#astrotransitwhen .two { display:grid; grid-template-columns:1fr auto; gap:6px; }
#astrotransitwhen input { width:100%; font:inherit; font-size:11.5px; padding:5px 8px; margin-top:6px;
  border:1px solid rgba(132,80,149,.25); border-radius:8px; background:#fff; color:var(--ink); }
#astrotransitwhen .two input { margin-top:0; }
#trPlaceList { list-style:none; margin:4px 0 0; padding:0; border-radius:8px; overflow:hidden; }
#trPlaceList button { width:100%; text-align:left; font:inherit; font-size:11.5px; padding:5px 8px;
  border:0; background:rgba(132,80,149,.06); color:var(--ink); cursor:pointer; }
#trPlaceList button:hover { background:rgba(132,80,149,.14); }
/* A bare native select renders in the browser's own near-black. Matched to the
   house-system select so the panel reads as one set of controls. */
#trPlace, #trAgainst { width:100%; box-sizing:border-box; font:inherit; font-size:11px;
  padding:3px 6px; border:1px solid rgba(132,80,149,.25); border-radius:7px;
  background:#fff; color:var(--ink); }
#trAgainst { margin-top:6px; }
/* The UTC label is gone: the place field says UTC itself. A failure still has
   to be loud, so the note survives for that alone. */
.trnote { display:none; font-size:10.5px; margin-top:5px; line-height:1.4; }
.trnote.bad { display:block; color:#9c4a28; opacity:1; }
.trnote.said { display:block; opacity:.6; }
.astro.loading { opacity:.45; }
/* Kaycee's list, 2026-10-05. The marks that ride beside a coordinate: her
   subscript capital R for retrograde, a C for combustion, and dignity as a
   word because a glyph would collide with the bodygraph's filled and open. */
.retro { font-size:8.5px; font-weight:700; vertical-align:sub; margin-left:2px; opacity:.75; }
.cbst { display:inline-block; margin-left:3px; font-size:8.5px; font-weight:700; line-height:1;
  padding:1px 3px; border-radius:3px; background:rgba(241,194,50,.3); color:#7a5c07; cursor:help; }
.dgn { display:inline-block; margin-left:3px; font-size:8px; letter-spacing:.04em; line-height:1;
  padding:1px 3px; border-radius:3px; text-transform:uppercase; }
.dgn.domicile { background:rgba(132,80,149,.16); color:#845095; }
.dgn.detriment { background:rgba(132,80,149,.07); color:var(--muted); }
.rul { font-style:normal; opacity:.5; font-size:10px; }
/* On a synastry row the second body belongs to the design side, in the red
   the bodygraph and the wheel already use for it. */
.dsidenm { color:#e06666; font-weight:600; }
.tsidenm { color:#0d9488; font-weight:600; }
.bar.tallybar { grid-template-columns:62px 1fr 22px; cursor:help; }
.bar.tallybar .track, .bar.split .track { display:flex; }
.bar.tallybar .pfill, .bar.split .pfill { background:#2f2a33; }
.bar.tallybar .dfill, .bar.split .dfill { background:#e06666; }
/* A transit on the stage is counted in the teal it is drawn in. */
.bar.tallybar .tfill, .bar.split .tfill { background:#0d9488; }
.bar .fill:first-child { border-radius:4px 0 0 4px; }
.bar .fill:last-child { border-radius:0 4px 4px 0; }
/* A synastry line appears for the body or the row you are pointing at. */
.astro .asp.cross { opacity:0; transition:opacity .12s; }
.astro .asp.cross.lit { opacity:.85; }
/* The aspect grid, in the space the wheel uses: two sets of bodies on the two
   axes and the aspect where they meet, which is how a synastry is actually
   read. Kaycee asked for it, 2026-10-05. */
.agrid { overflow:auto; padding:6px 2px 10px; max-width:100%; }
/* The grid is a rectangle where the wheel is a circle, so the floating dock,
   which only ever overlapped the wheel's empty corner, sat on top of the first
   column. It clears the dock's 154 pixels and centres in what is left. */
body.view-astro .astro .agrid { max-height:calc(100vh - 36px); margin-left:164px; }
@media (max-width: 760px) { body.view-astro .astro .agrid { margin-left:0; } }
.agrid .dax { text-align:center; margin-bottom:6px; color:#e06666;
  font-size:10px; letter-spacing:.14em; text-transform:uppercase; font-weight:600; }
.agrid .gwrap { display:flex; align-items:center; justify-content:center; gap:4px; }
/* Personality labels the rows, so it reads up the side of them. */
.agrid .pax { writing-mode:vertical-rl; transform:rotate(180deg); color:#2f2a33;
  font-size:10px; letter-spacing:.14em; text-transform:uppercase; font-weight:600; }
/* A body conjunct its own design position, where that was never in doubt. */
.agrid td.expected { opacity:.3; }
.agrid td.expected:hover { opacity:1; }
.agrid .akey { display:flex; flex-wrap:wrap; justify-content:center; gap:4px 10px; margin-top:10px; }
.agrid .ak { display:inline-flex; align-items:center; gap:4px; font-size:10px;
  letter-spacing:.04em; opacity:.72; }
.agrid .ak b { display:inline-flex; align-items:center; justify-content:center;
  width:17px; height:17px; border-radius:4px; font-size:11px; }
.agrid .ak.hard b { background:rgba(192,96,60,.13); color:#9c4a28; }
.agrid .ak.soft b { background:rgba(132,80,149,.13); color:var(--purple); }
.agrid .ak.conj b { background:rgba(201,162,39,.18); color:#7a5c07; }
.agrid .ak.min b  { background:rgba(120,120,130,.10); color:#6f6880; }
.agrid table { border-collapse:collapse; margin:0 auto; font-size:12px; }
.agrid th, .agrid td { width:30px; height:30px; text-align:center; vertical-align:middle;
  border:1px solid rgba(132,80,149,.12); padding:0; }
.agrid th { font-weight:600; font-size:15px; line-height:1; }
.agrid th.rowh { color:#2f2a33; }
.agrid th.colh { color:#e06666; }
/* The transit axis in the transit's own teal, matching its placements. Same
   specificity as the two rules above, so it has to come after them. */
.agrid .tdax { color:#0d9488; }
.agrid th.tcolh { color:#0d9488; }
.agrid th.corner { border:0; }
.agrid td.has { cursor:help; font-size:14px; }
.agrid td.hard { background:rgba(192,96,60,.13); color:#9c4a28; }
.agrid td.soft { background:rgba(132,80,149,.13); color:var(--purple); }
.agrid td.conj { background:rgba(201,162,39,.18); color:#7a5c07; }
.agrid td.min  { background:rgba(120,120,130,.10); color:#6f6880; font-size:12px; }
.agrid .glab { display:block; font-size:8.5px; letter-spacing:.04em; opacity:.5; }
#astrogridrow { margin-top:4px; }
/* Variables belongs to the Human Design views. Kaycee, 2026-10-05: remove it
   from the astrology home page, but it "still needs to be viewable for the
   human design modules". */
body.view-astro #vardrop { display:none; }
/* A section inside a section: the same header the parent uses, stepped in so
   the nesting is visible. Kaycee, 2026-10-05: "indent ... and make the font the
   same style/color as the rest of the toggle headers". */
.drop.sub { margin:2px 0 0 12px; }
.drop.sub > summary { font-size:9.5px; letter-spacing:.18em; font-weight:600; opacity:.62;
  text-transform:uppercase; padding:3px 0; }
.drop.sub > summary b { font-weight:600; opacity:.55; letter-spacing:0; }
.drop.sub .drop.sub { margin-left:12px; }
/* The house system picker, labelled in the same hand as the lines above it. */
#astrohsrow { align-items:center; gap:8px; }
.hslab { font-size:11px; opacity:.62; white-space:nowrap; }
#astroHouseSystem { flex:1; font:inherit; font-size:11px; padding:3px 6px;
  border:1px solid rgba(132,80,149,.25); border-radius:7px; background:#fff; color:var(--ink); }
.line.none span { opacity:.4; }
#astrohouses .rul, #astrometa .rul { margin-left:6px; }
/* Both sides of a placement on one line. */
#astroplanets .aptbl { grid-template-columns:auto 1fr auto; }
#astroplanets .aptbl .hn { opacity:.45; text-align:right; }
#astroplanets .aptbl .vl { white-space:nowrap; }
body.hs-other #astrohouses::before { content:''; }
/* this view's home tab is astrology, not Human Design */
#astrohome { display:none; }
body.view-astro #astrohome { display:block; }
/* The Relationship module answers with the pair. The Human Design sections that
   describe one person stand down while it is open, the same way the Astrology
   view already does. */
/* Either party can be taken off a two-party chart: the pair, or the client and
   the sky. The other side stays exactly as it was drawn. */
/* Taking a person off the chart takes them off every drawing of it. The
   buttons only ever reached the composite bodygraph, so on the astrology view
   they did nothing at all. Kaycee, 2026-10-08: "the buttons to remove a
   person from the chart don't really do anything." */
body.off-party-a .astro [data-person="a"],
body.off-party-b .astro [data-person="b"],
body.off-party-a .astro .pairasp[data-apwho="a"],
body.off-party-b .astro .pairasp[data-apwho="b"],
body.off-party-a .mandala [data-party="a"],
body.off-party-b .mandala [data-party="b"] { display:none; }
body.off-party-a svg.canvas.composite [data-party="a"],
body.off-party-b svg.canvas.composite [data-party="b"] { display:none; }
body.off-party-a svg.canvas.composite .ptable[data-side="pair-left"],
body.off-party-b svg.canvas.composite .ptable[data-side="pair-right"] { display:none; }
body.off-party-a svg.canvas.transit .pleg,
body.off-party-a svg.canvas.transit .gdisc { display:none; }
body.off-party-b svg.canvas.transit .tleg,
body.off-party-b svg.canvas.transit .tdisc { display:none; }
body.off-party-a svg.canvas.transit .ptable[data-side="merged"],
body.off-party-b svg.canvas.transit .ptable[data-side="transit"] { display:none; }

/* The Relationship module draws the provider's composite: both people on one
   bodygraph. The individual chart stands down while it is showing, the same way
   the wheel replaces it in the Astrology view. */
/* The pair's chart is a canvas like any other, so it inherits every rule the
   individual chart already has. It shows only in the Relationship module, and
   the single-person canvases stand down while it does. */
svg.canvas.composite { display:none; }
body.mod-relation:not(.view-astro):not(.view-mandala):not(.view-world) svg.canvas.composite { display:block; }
body.mod-relation:not(.view-astro):not(.view-mandala):not(.view-world) svg.canvas:not(.composite) { display:none !important; }
body:not(.mod-relation) svg.canvas.composite { display:none !important; }

/* The pair reads as two columns so a difference is a glance, not a search. Type
   comes from the panel's own scale: h1 16, sub 11.5, and the same 11.5 body the
   other lists use. Nothing here invents a size. */
/* The pair's tab uses the panel's own vocabulary: h4 headings and .line bodies,
   the same as Dates and Stats. Only what is genuinely new to this tab is
   defined here, so all four tabs stay one thing. */
/* The pair's panel belongs to the relationship chart and appears nowhere else. */
#relhome { display:none; }
body.mod-relation #relhome { display:block; }

#relhome .two { display:grid; grid-template-columns:1fr 1fr; gap:0 10px; }
#relhome .two .who { font-size:9px; letter-spacing:.1em; text-transform:uppercase;
  opacity:.75; padding-bottom:3px; border-bottom:1.5px solid currentColor; margin-bottom:5px; }
#relhome .two .val { font-size:11.5px; line-height:1.6; }
#relhome .two .val.dim { opacity:.45; }
#relhome .relch, #relhome .relpl, #relhome .relcen {
  display:flex; justify-content:space-between; gap:8px;
  font-size:11.5px; line-height:1.6; padding:3px 6px; margin:0 -2px;
  border-radius:7px; cursor:default; }
#relhome .relch span, #relhome .relpl span { font-weight:400; }
#relhome .relch .dim, #relhome .relpl .dim { font-variant-numeric:tabular-nums; opacity:.55; }
#relhome .relkind { font-size:9.5px; letter-spacing:.18em; text-transform:uppercase;
  opacity:.6; font-weight:600; margin:16px 0 7px; display:flex; justify-content:space-between; }
#relhome .relnone { font-size:11.5px; line-height:1.6; opacity:.45; padding:2px 0 4px; }
#relhome .relch:hover, #relhome .relpl:hover, #relhome .relcen:hover { background:rgba(132,80,149,.22); }
#relhome .relch.hi, #relhome .relpl.hi, #relhome .relcen.hi { background:#fbf7b2; }
#relhome .relcen.open { opacity:.5; }
#relhome #partyrow { margin:2px 0 12px; }
/* A connection's stat bar carries both people in one track, so the row reads as
   a share rather than two numbers to compare by eye. */
.bar.rel .track { display:flex; overflow:hidden; }
.bar.rel .seg { height:100%; }
.bar.rel .seg:first-child { border-radius:5px 0 0 5px; }
.bar.rel .seg:last-child { border-radius:0 5px 5px 0; }
.bar.rel b { font-variant-numeric:tabular-nums; }
.bar.rel b .sl { opacity:.35; margin:0 2px; }

/* Label down the left, one column each. Same type as the rest of the panel. */
#relhome .ptbl, #astroplanets .ptbl, #astrometa .ptbl { display:grid; grid-template-columns:auto 1fr 1fr; gap:0 8px;
  font-size:11.5px; line-height:1.6; align-items:baseline; }
/* The centers table: a row per center, a column each and one for the pair. The
   letter carries the state, so it is sized and weighted to be read down a column. */
#relcentres .ctbl { display:grid; grid-template-columns:auto 1fr 1fr 1fr; gap:0 6px;
  font-size:11.5px; line-height:1.6; align-items:baseline; }
#relcentres .ctbl .hd { font-size:9px; letter-spacing:.1em; text-transform:uppercase;
  font-weight:600; display:flex; align-items:flex-end; align-self:stretch; min-height:2.6em;
  padding-bottom:3px; border-bottom:1.5px solid currentColor; margin-bottom:4px; text-align:center;
  justify-content:center; }
#relcentres .ctbl .lb { opacity:.55; padding:2px 0; white-space:nowrap; cursor:default; }
#relcentres .ctbl .vl { padding:2px 0; text-align:center; font-weight:600; }
#relcentres .ctbl .s-D { color:#845095; }
#relcentres .ctbl .s-U { color:#6b6790; opacity:.75; }
#relcentres .ctbl .s-O { color:#6b6790; opacity:.35; }
#relcentres .ctbl .lb.hi, #relcentres .ctbl .lb:hover { opacity:1; }
#relcentres .ctbl .bandrow { grid-column:1 / -1; font-size:9px; letter-spacing:.1em;
  text-transform:uppercase; opacity:.4; padding:7px 0 2px; border-top:1px solid currentColor;
  margin-top:3px; cursor:default; }
#relcentres .ctbl .bandrow:first-of-type { border-top:none; margin-top:0; padding-top:2px; }
.statfoot { text-align:right; font-size:10px; letter-spacing:.06em; text-transform:uppercase;
  opacity:.45; padding:4px 2px 2px; }
#relcentres .ctbl .tally { border-top:1px solid currentColor; margin-top:4px; padding-top:4px;
  opacity:.75; font-weight:600; white-space:nowrap; }
/* A long name wraps to two lines and a short one does not, so the names sit on
   the baseline and every rule under them lands at the same height. The empty
   corner cell carries no rule at all. */
#relhome .ptbl .hd, #astroplanets .ptbl .hd, #astrometa .ptbl .hd { font-size:9px; letter-spacing:.1em; text-transform:uppercase;
  font-weight:600; display:flex; align-items:flex-end; align-self:stretch; min-height:2.6em;
  padding-bottom:3px; border-bottom:1.5px solid currentColor; margin-bottom:4px; }
#relhome .ptbl .hd:empty, #astroplanets .ptbl .hd:empty, #astrometa .ptbl .hd:empty { border-bottom:none; }
#relhome .ptbl .lb, #astroplanets .ptbl .lb, #astrometa .ptbl .lb { opacity:.55; padding:2px 0; }
#relhome .ptbl .vl, #astroplanets .ptbl .vl, #astrometa .ptbl .vl { font-variant-numeric:tabular-nums; padding:2px 0; }
/* A sign and degree is longer than a gate number, so this panel's columns are cut
   to fit one on a line. The bodygraph comparison table keeps its own widths. */
#astroplanets .ptbl, #astrometa .ptbl { grid-template-columns:auto 1fr 1fr; gap:0 6px; }
#astroplanets .ptbl .lb, #astrometa .ptbl .lb { padding-right:2px; white-space:nowrap; }
#astroplanets .ptbl .vl, #astrometa .ptbl .vl { font-size:10.5px; white-space:nowrap; }
#relhome .ptbl .lb[data-gates] { cursor:default; }
#relhome .ptbl .lb.hi, #relhome .ptbl .lb.hi + .vl, #relhome .ptbl .lb.hi + .vl + .vl {
  background:#fbf7b2; border-radius:5px; }

#relhome #partyrow button { font-size:10.5px; padding:5px 9px; }
#relpick { margin:10px 0 14px; }
#relpick input { width:100%; box-sizing:border-box; font-family:inherit; font-size:11.5px;
  padding:5px 8px; margin-bottom:6px; border-radius:8px; border:1px solid rgba(132,80,149,.28);
  background:var(--paper); color:inherit; }
#relpick select { width:100%; box-sizing:border-box; font-family:inherit; font-size:11.5px;
  padding:5px 8px; margin-bottom:8px; border-radius:8px; border:1px solid rgba(132,80,149,.28);
  background:var(--paper); color:inherit; }
#relpick .relsave { display:flex; align-items:center; gap:6px; cursor:pointer;
  font-size:11px; opacity:.72; margin:0 0 8px; }
#relpick .relsave input { width:auto; margin:0; }
/* A chart that is already saved brings its own birth details, so the fields
   for typing them have nothing to say. */
#relpick.chosen #relName, #relpick.chosen .two, #relpick.chosen #relPlace,
#relpick.chosen #relPlaceList, #relpick.chosen #relSaveRow { display:none; }
#relpick .two { gap:0 6px; }
#relpick .two input { margin-bottom:6px; }
#relStatus { min-height:14px; }
#relPlaceList { margin:-4px 0 6px; }
#relPlaceList div { font-size:11.5px; line-height:1.5; padding:4px 8px; border-radius:7px; cursor:pointer; }
#relPlaceList div:hover, #relPlaceList div.on { background:rgba(132,80,149,.22); }
#relPlace.unset { border-color:rgba(224,102,102,.6); }

body.mod-relation #pmeta, body.mod-relation #chandrop,
body.mod-relation #defdrop, body.mod-relation #circdrop { display:none !important; }
body.mod-relation #datesec, body.mod-relation #todaysec { display:none !important; }
body.view-astro #pmeta, body.view-astro #circdrop,
body.view-astro #todaysec, body.view-astro #chandrop,
body.view-astro #defdrop { display:none !important; }
body.view-world #pmeta, body.view-world #circdrop,
body.view-world #todaysec, body.view-world #chandrop,
body.view-world #defdrop, body.view-world #vardrop { display:none !important; }
/* The astrology view hands the panel to its own sections, but the moment being
   cast is not one of them: it decides which chart the view is drawing. Hidden
   here it took the picker away in exactly the view Kaycee was working in. */
body.view-astro:not(.mod-transit) #datesec { display:none !important; }
/* The astrology view is an astrology panel. The pair's HD drawers belong to the
   bodygraph views; the picker and the two party buttons stay, because changing
   who the chart is of is not a view. */
body.view-astro #relhome > details { display:none !important; }
/* The wheel is the only drawing with a base person, so the switch lives there. */
#relswap { display:none; }
body.mod-relation.view-astro #relswap { display:inline-flex; }

#astroplanets .line, #astrohouses .line, #astroaspects .line { display:grid;
  grid-template-columns:74px 1fr auto; gap:6px; font-size:11.5px; line-height:1.85; }
#astroplanets .line i, #astrohouses .line i, #astroaspects .line i { font-style:normal; opacity:.55; }
body.view-mandala svg.canvas { display:none !important; }

/* ── On a phone ──────────────────────────────────────────────────────────────
   The desktop layout stands the panel beside the chart and floats the controls
   over the drawing's left edge. At 375px those three things land on top of one
   another: the panel covered the logo, the bodygraph was pushed off screen, and
   the chart and view buttons were cut off.
   Nothing above this line changes. Below it the page becomes one column, in the
   order somebody reads it: what they came for, how to change it, then the
   detail. Kaycee, 2026-09-09: "people live on their phones so I think it's on
   us to figure it out." */
@media (max-width: 760px) {
  body { overflow-y: auto; }
  .wrap {
    flex-direction: column;
    height: auto;
    min-height: 100vh;
    gap: 12px;
    padding: 10px 10px 28px;
    align-items: stretch;
  }

  /* The wordmark sat over the panel once the panel moved. It has its own line. */
  .brandmark.logo { position: static; width: 104px; margin: 2px auto 0; display: block; }
  .brandmark.know { display: none; }

  /* The stage is a row on desktop, which put the controls beside the drawing and
     squeezed it into a third of the width. On a phone it is a column: controls,
     then chart, each with the full width. */
  .stage { width: 100%; flex-direction: column; align-items: center; gap: 10px; }
  .stage svg.canvas, .stage .mandala svg, .stage .astro svg {
    max-width: 100%; height: auto; max-height: 62vh;
  }

  /* The controls stop floating over the drawing and become a row above it that
     scrolls sideways, so every button is reachable with a thumb. */
  .viewdock.docked {
    position: static; width: auto; order: -1; margin: 0 0 4px;
    padding: 8px; backdrop-filter: none; background: rgba(255,255,255,.96);
  }
  .viewdock.docked .row {
    flex-direction: row; flex-wrap: nowrap; overflow-x: auto; gap: 6px;
    scrollbar-width: none; -webkit-overflow-scrolling: touch;
  }
  .viewdock.docked .row::-webkit-scrollbar { display: none; }
  .viewdock.docked button { width: auto; white-space: nowrap; flex: 0 0 auto; padding: 8px 13px; }
  .viewdock.docked .sec { margin: 6px 0 2px; }

  /* The panel is a full-width section under the chart rather than a column
     beside it, and it scrolls with the page instead of inside itself. */
  .panel {
    flex: 1 1 auto; width: 100%; align-self: auto;
    overflow-y: visible; max-height: none; border-radius: 14px;
  }

  /* Anything that hovers has to be reachable and readable at this size. */
  .tip { max-width: 84vw; font-size: 12.5px; }
  .card { position: fixed; left: 8px !important; right: 8px; bottom: 8px; top: auto !important; width: auto; max-height: 36vh; overflow-y: auto; }
}

/* A phone held sideways is mostly screen height, so give the drawing more of it. */
@media (max-width: 900px) and (orientation: landscape) {
  .stage svg.canvas, .stage .mandala svg, .stage .astro svg { max-height: 86vh; }
}
.mandala { border-radius:18px; overflow:hidden; }
body.view-mandala .mandala svg { max-height:calc(100vh - 28px); width:auto; height:auto; margin:0 auto; display:block; }
</style></head>
<body class="skin-paper${d.client ? " chart" : ""}">
<div class="wrap">
  ${logoSrc ? `<img class="brandmark logo" src="${logoSrc}" alt="Delphi">` : ""}
  <div class="stage">${canvases}${mandala}${astro}${d.world ? `<div class="world" id="worldview"></div>` : ""}<div class="tip" id="tip" hidden></div><div class="card" id="card" hidden></div>${knowSrc ? `<img class="brandmark know" src="${knowSrc}" alt="Know thyself">` : ""}${d.client ? `<div class="varpanel" id="varpanel"></div><div class="viewdock docked">${viewControls}</div><div class="phonebar" id="phonebar"><button id="circpill" class="circpill">Circuits</button></div><div class="phonetop" id="phonetop"></div>` : ""}</div>
  <aside class="panel">
${d.client ? "" : `<h1 id="ptitle">Centers, function, and flow</h1>
    <p class="sub" id="psub">Nine centers, each labeled with what it does. The moving light follows every channel toward the Throat, the only center that turns energy into expression.</p>`}
    <div class="tabs" id="ptabs" hidden>
      <button class="tabbtn on" data-tab="home">Home</button>
      <button class="tabbtn" data-tab="dates">Dates</button>
      <button class="tabbtn" data-tab="stats">Stats</button>
    </div>

${d.client ? "" : viewControls}

    <div id="tab-dates" class="pane" hidden></div>
    <div id="tab-stats" class="pane" hidden></div>

    <!-- Outside the tabs on purpose. Nested in the Home tab it vanished the
         moment another view took the panel over, which is what Kaycee hit:
         "the picker disappears so I couldn't swith from personality and design
         anyways." As a direct child of the panel it survives every view, and
         order:-1 puts it at the top under the Transit chart type. -->
    <div class="datesec" id="datesec">
      <div class="todaylab">Date</div>
      <div class="datepick">
        <button class="dstep" id="dprev" title="Previous day">&#8249;</button>
        <input class="dfield" id="dfield" type="date">
        <button class="dstep" id="dnext" title="Next day">&#8250;</button>
        <input class="dfield tfield" id="tfield" type="time" step="60">
        <button class="dtoday" id="dtoday" title="Jump to right now">Now</button>
      </div>
      <div id="trwhere">
        <div class="todaylab">Location</div>
        <input id="trPlace" type="text" autocomplete="off" placeholder="UTC">
        <div id="trPlaceList"></div>
        <select id="trAgainst">
          <option value="">Transit Only</option>
          <option value="whole">Over the whole chart</option>
          <option value="personality">Over the personality</option>
          <option value="design">Over the design</option>
        </select>
        <button id="trGrid" class="trgridbtn">Aspect Grid</button>
        <div class="trnote" id="trNote"></div>
      </div>
      <details class="drop trtimes" id="trTimes">
        <summary>Transit Placements</summary>
        <div id="trTimesBody"></div>
      </details>
    </div>
    <div id="tab-home" class="pane">
    <div id="relhome">
      <div id="relpick">
        <div class="todaylab" id="relWholab" hidden>Connect with</div>
        <select id="relWho" hidden></select>
        <input id="relName" type="text" placeholder="Their name" autocomplete="off">
        <div class="two">
          <input id="relDate" type="date">
          <input id="relTime" type="time">
        </div>
        <input id="relPlace" type="text" placeholder="Start typing a city" autocomplete="off">
        <div id="relPlaceList"></div>
        <label class="relsave" id="relSaveRow" hidden>
          <input id="relSave" type="checkbox">Save this chart to my account</label>
        <div class="row">
          <button id="relGo" class="gold">Create Chart</button>
          <button id="relBack" hidden>Back To My Chart</button>
        </div>
        <div id="relStatus" class="relnone"></div>
      </div>
      <div class="row" id="partyrow">
        <button id="partyA" class="on" data-help="" data-help-label="">A</button>
        <button id="partyB" class="on" data-help="" data-help-label="">B</button>
        <button id="relswap" data-help="The wheel is drawn in one person's houses. This swaps which of you that is." data-help-label="Swap Perspective">Swap Perspective</button>
      </div>
      <details class="drop" open><summary>Between You</summary>
        <div id="relchannels"></div>
      </details>
      <details class="drop" open><summary>Side by Side</summary>
        <div id="relside"></div>
      </details>
      <details class="drop"><summary>Placements</summary>
        <div id="relplacements"></div>
      </details>
      <details class="drop"><summary>Centers</summary>
        <div id="relcentres"></div>
      </details>
    </div>
${d.world ? `<div class="world-side" id="worldside"></div>` : ""}

    <div id="pmeta"></div>


    <details class="drop" id="circdrop"${d.client ? "" : " open"}>
      <summary>Circuitry</summary>
      <div id="circuits"></div>
      <div class="row"><button id="all">All</button><button id="none">None</button></div>
    </details>


    <div id="astrohome">
      <div id="astrometa"></div>
      <div class="row" id="astrohsrow" hidden>
        <span class="hslab">House System</span>
        <select id="astroHouseSystem">
          <option value="placidus">Placidus</option>
          <option value="whole">Whole Sign</option>
          <option value="equal">Equal</option>
          <option value="porphyry">Porphyry</option>
        </select>
      </div>
      <div class="row" id="astrosiderow" hidden><button id="asPers" class="on">Personality</button><button id="asDes">Design</button><button id="asGrid">Aspect Grid</button></div>
      <div class="row" id="astrosynrow" hidden><button id="asSyn">Synastry</button></div>
      <details class="drop" id="apdrop"><summary>Placements</summary>
        <div id="astroplanets"></div>
      </details>
      <details class="drop"><summary>Houses</summary>
        <div id="astrohouses"></div>
      </details>
      <details class="drop"><summary>Elements</summary><div id="astroelements"></div></details>
      <details class="drop"><summary>Modes</summary><div id="astromode"></div></details>
      <details class="drop"><summary>Aspects</summary>
        <div class="row" id="asprow"><button id="aspAll">Show Every Aspect</button></div>
        <div id="astroaspects"></div>
      </details>
    </div>

    <details class="todaysec drop" id="todaysec" open>
      <summary id="todaylab">TODAY</summary>
      <div class="todayread" id="todayread"></div>
      <div class="todaylist" id="todaylist"></div>
      <div class="survey" id="survey">
        <div class="qlab">Does this land?</div>
        <div class="qrow">
          <button class="qbtn" data-a="Yes">Yes</button>
          <button class="qbtn" data-a="Sort of">Sort of</button>
          <button class="qbtn" data-a="Not really">Not really</button>
        </div>
        <textarea class="qnote" id="qnote" rows="2" placeholder="Anything you'd add? (optional)"></textarea>
        <div class="qsend"><button class="qgo" id="qgo">Send</button><span class="qmsg" id="qmsg"></span></div>
        <div class="qdone" id="qdone">Thank you. That has been sent.</div>
      </div>
    </details>
    <details class="drop" id="vardrop" hidden>
      <summary>Variables</summary>
      <div id="varlist"></div>
    </details>
    <details class="drop" id="chandrop" hidden>
      <summary>Channels</summary>
      <div id="chanlist"></div>
    </details>

    <details class="drop" id="defdrop" hidden>
      <summary>Definition</summary>
      <div class="row">
        <button id="tIslands">Islands</button>
        <button id="tBridges">Bridge gates</button>
      </div>
      <div id="deflist"></div>
    </details>

    </div>
${d.client ? `<div class="booknote"><div class="booklab">Book a session</div>${(d.client.established ? [...BOOKING_SESSIONS, DROP_IN] : BOOKING_SESSIONS).map(
      (s) => `<a href="${BOOKING_URL}/${s.slug}" target="_blank" rel="noopener"><span>${s.name}</span><em>${s.meta}</em></a>`,
    ).join("")}<button class="reportlink" id="reportlink" type="button">Report A Problem</button></div>
<div class="reportbox" id="reportbox" hidden><div class="rbin">
  <img class="rbpic" id="rbpic" alt="">
  <textarea id="rbtext" rows="4" placeholder="What happened, and how did that differ from what you were expecting? Please be as descriptive as possible."></textarea>
  <div class="rbrow"><button class="gold" id="rbsend" type="button">Send</button><button id="rbcancel" type="button">Cancel</button></div>
  <div class="rbnote" id="rbnote"></div>
</div></div>` : ""}
${d.client ? "" : `<div class="readout" id="readout"></div>`}
  </aside>
</div>
${d.client ? `<script>window.__pageErrors = []; (function () { var keep = function (m) { if (window.__pageErrors.length < 25) window.__pageErrors.push(new Date().toISOString().slice(11, 19) + ' ' + String(m).slice(0, 300)); };
  addEventListener('error', function (e) { keep((e.message || 'error') + (e.filename ? ' @' + e.lineno + ':' + e.colno : '')); });
  addEventListener('unhandledrejection', function (e) { keep('promise: ' + (e.reason && e.reason.message || e.reason)); }); })();</script>` : ""}
${d.world ? `<script>${readFileSync(join(process.cwd(), "assets", "world", "world.client.js"), "utf8").replace(/<\/script/gi, "<\\/script")}</script>` : ""}
<script>
var DATA = ${JSON.stringify(payload)};
var CLIENT_TINT_JS = ${JSON.stringify(CLIENT_TINT)};
var TRANSIT_INK_JS = ${JSON.stringify(TRANSIT_INK)};
var DESIGN_RED_JS = ${JSON.stringify(DESIGN_RED)};
// The gates the sky holds at the moment currently on screen. Seeded from the
// moment the chart was built and replaced every time the date picker moves, so
// a gate the client also carries darkens on the days it is actually transited
// and goes back to their own colour on the days it is not.
var SKY_LIT = {};
((DATA.sky && DATA.sky.positions) || []).forEach(function (p) { SKY_LIT[p.gate] = 1; });
// the brand font again, so a saved image carries it too (an SVG drawn into a
// canvas cannot reach the page's fonts)
var FONTCSS = ${JSON.stringify(face)};
var body = document.body;
var metaBy = {};

// client header
if (DATA.client) {
  document.getElementById('pmeta').innerHTML = DATA.client.meta.map(function (m) {
    // A field the scan watched move carries no value, and says so in a way that
    // cannot be mistaken for one. What it could be is a click away rather than
    // on the page: Kaycee, 2026-09-12, "the dashboard and chart page stay
    // uncluttered."
    var body = m.couldBe
      ? '<span class="needtime">' + esc(m.value) + '</span>' +
        (m.couldBe.length ? '<span class="pendmark" data-couldbe="' + m.key + '">' + m.couldBe.length + ' Possible</span>' : '')
      : m.value;
    return '<div class="prop' + (m.report || m.basic ? ' has' : '') + (m.wide ? ' wide' : '') +
      (m.couldBe ? ' unsettled' : '') +
      '" data-key="' + m.key + '"><span>' + m.label + '</span> ' + body + '</div>';
  }).join('');
  // what a withheld field could have been, and when each one applies
  // Every header field explains itself on hover in her Delphi Basic; a click pins
  // the card, which carries this person's own report when there is one.
  // Kaycee, 2026-09-13: "delphi basic descriptions as the hover and the report
  // descriptions on click".
  document.getElementById('pmeta').addEventListener('mousemove', function (e) {
    var pr = e.target.closest ? e.target.closest('.prop') : null;
    var m = pr && metaBy[pr.dataset.key];
    if (!m || !m.basic || m.couldBe) { if (!pinned) tip.hidden = true; return; }
    showTip(e, '<b>' + esc(m.value) + '</b><span class="tipbody">' + esc(m.basic) + '</span>');
  });
  document.getElementById('pmeta').addEventListener('mouseleave', function () { tip.hidden = true; });
  document.getElementById('pmeta').addEventListener('click', function (e) {
    var b = e.target.closest ? e.target.closest('.pendmark') : null;
    if (!b) return;
    e.stopPropagation();
    var m = metaBy[b.dataset.couldbe];
    if (m) openCard(b, couldBeHtml(m.label, m.field, m.couldBe));
  });
  metaBy = {}; DATA.client.meta.forEach(function (m) { metaBy[m.key] = m; });
  // The four arrows are on the chart, but only as arrows: you had to know to
  // hover one. They are listed here too, where Placements used to sit. Kaycee,
  // 2026-09-12: "we need to add the Variables toggle to the right side control
  // panel where placements was."
  (function varList() {
    var vs = DATA.client.variables || [];
    if (!vs.length) return;
    document.getElementById('vardrop').hidden = false;
    document.getElementById('varlist').innerHTML = vs.map(function (v, i) {
      var val = v.unsettled
        ? '<span class="needtime">Exact Birth Time Required</span>'
        // Each designation on its own row, like the Circuitry rows, carrying its
        // description. Kaycee, 2026-09-13: "list each component, make it look
        // pretty and match the rest of the control panel formatting, but each
        // component should carry its description on mouseover/click."
        : (v.rows || []).map(function (r) {
            var b = ((DATA.basicLib || {}).variable_component || {})[r.key] || '';
            return '<div class="vcomp' + (b ? ' vpart' : '') + '"' +
              (b ? ' data-basic="' + esc(b).split('"').join('&quot;') + '" data-label="' + esc(r.label + ': ' + r.value) + '"' : '') +
              '><span class="vk">' + esc(r.label) + '</span><span class="vv">' + esc(r.value) + '</span></div>';
          }).join('');
      // the variable's own name carries what that variable is
      var vb = ((DATA.basicLib || {}).variable_component || {})[v.label + '|Variable|1'] || '';
      return '<div class="varrow-item" data-var="' + i + '">' +
        '<span' + (vb ? ' class="vpart vname" data-basic="' + esc(vb).split('"').join('&quot;') + '" data-label="' + esc(v.label) + '"' : '') +
        '>' + esc(v.label) + '</span>' + val + '</div>';
    }).join('');
    document.getElementById('varlist').addEventListener('mousemove', function (e) {
      var o = e.target.closest ? e.target.closest('.vpart') : null;
      if (!o) { tip.hidden = true; return; }
      showTip(e, '<b>' + esc(o.dataset.label || o.textContent) + '</b>' + esc(o.dataset.basic));
    });
    document.getElementById('varlist').addEventListener('mouseleave', function () { tip.hidden = true; });
    document.getElementById('varlist').addEventListener('click', function (e) {
      var part = e.target.closest ? e.target.closest('.vpart') : null;
      if (part) {
        openCard(part, '<b>' + esc(part.dataset.label || part.textContent) + '</b><div class="basic">' + esc(part.dataset.basic) + '</div>');
        return;
      }
      var el = e.target.closest ? e.target.closest('.varrow-item') : null;
      if (el) openCard(el, varHtml(vs[+el.dataset.var]));
    });
  })();

  document.getElementById('hangrow').hidden = false;
  document.getElementById('placements').hidden = false;
  document.getElementById('chandrop').hidden = false;
  document.getElementById('defdrop').hidden = false;

  // definition: the islands, and the gates that would join them
  // Island colours. Deliberately dark enough that the white gate number on a
// filled disc stays readable: the old bright teal gave white text about 2:1,
// which looked washed out at chart size.
  var ISLE_COLORS = ['#1d4ed8', '#0d9488', '#c2410c', '#be123c'];
  var isles = DATA.client.islands || [];
  var bridges = DATA.client.bridges || [];
  var brGates = bridges.map(function (b) { return b.gate; })
    .filter(function (g, i, a) { return a.indexOf(g) === i; })
    .sort(function (a, b) { return a - b; });
  var centerName = {};
  DATA.centers.forEach(function (c) { centerName[c.id] = c.name; });
  document.getElementById('deflist').innerHTML =
    (isles.length
      ? isles.map(function (g, i) {
          return '<div class="isle"><span class="dot" style="background:' + ISLE_COLORS[i % 4] + '"></span>' +
            '<b>Island ' + (i + 1) + '</b> ' +
            g.map(function (c) { return esc(centerName[c] || c); }).join(', ') + '</div>';
        }).join('')
      : '<div class="isle">No defined centers.</div>') +
    (bridges.length
      // The list stays a list. Each gate carries what it would actually do in
      // Kaycee's words, but on hover and click rather than printed underneath:
      // seven bridging gates at four hundred characters each turned the panel
      // into a wall. Kaycee, 2026-09-10: "I was expecting mouseover/click
      // through effects."
      ? '<div class="isle" style="margin-top:7px"><b>Bridges</b> ' +
        brGates.map(function (g) {
          return '<span class="brg" data-gate="' + g + '">' + g + '</span>';
        }).join(', ') + '</div>' +
        '<div class="isle" style="opacity:.6">Each would complete a channel across the split.</div>'
      : (isles.length > 1 ? '' : '<div class="isle" style="opacity:.6">One island: nothing to bridge.</div>'));

  // every gate of a channel that sits wholly inside an island
  var isleOfGate = {};
  DATA.channels.forEach(function (c) {
    if (!DATA.client.defined || DATA.client.defined.indexOf(c.key) < 0) return;
    isles.forEach(function (g, i) {
      if (g.indexOf(c.cFrom) >= 0 && g.indexOf(c.cTo) >= 0) {
        isleOfGate[c.srcGate] = i;
        isleOfGate[c.tgtGate] = i;
      }
    });
  });
  var paintIslands = function (on) {
    [].forEach.call(document.querySelectorAll('.cshape'), function (el) {
      var idx = -1;
      isles.forEach(function (g, i) { if (g.indexOf(el.dataset.center) >= 0) idx = i; });
      if (on && idx >= 0) {
        el.style.stroke = ISLE_COLORS[idx % 4];
        el.style.strokeWidth = '4';
      } else {
        el.style.stroke = '';
        el.style.strokeWidth = '';
      }
    });
    // The channels inside an island take that island's colour as a solid fill.
    // This used to be a casing faked from nine stacked drop-shadows, which is
    // a blurry approximation of an outline and was the thing that looked wrong.
    var isleOfChannel = {};
    DATA.channels.forEach(function (c) {
      if (!DATA.client.defined || DATA.client.defined.indexOf(c.key) < 0) return;
      isles.forEach(function (g, i) {
        if (g.indexOf(c.cFrom) >= 0 && g.indexOf(c.cTo) >= 0) isleOfChannel[c.key] = i;
      });
    });
    [].forEach.call(document.querySelectorAll('.chgrp, .ch'), function (el) {
      var i = isleOfChannel[el.dataset.ch];
      var col = (on && i !== undefined) ? ISLE_COLORS[i % 4] : '';
      el.style.filter = '';
      if (col) el.style.setProperty('--isle', col); else el.style.removeProperty('--isle');
      el.classList.toggle('in-isle', !!col);
    });
    // The integration gates (57, 20, 34, 10) share a single group in the branded
    // SVG, because each belongs to more than one channel. Nothing keyed by
    // channel can reach inside it, so their legs are painted per gate. Every
    // other gate's leg sits in its channel's own group and is already handled,
    // but painting by gate is correct for those too and keeps one code path.
    [].forEach.call(document.querySelectorAll('.pleg'), function (el) {
      var i = isleOfGate[el.dataset.gate];
      var col = (on && i !== undefined) ? ISLE_COLORS[i % 4] : '';
      if (col) el.style.setProperty('--isle', col); else el.style.removeProperty('--isle');
      el.classList.toggle('in-isle', !!col);
    });
    // the gate discs at each end of those channels are part of the island
    [].forEach.call(document.querySelectorAll('.gdisc'), function (el) {
      var i = isleOfGate[el.dataset.gate];
      var col = (on && i !== undefined) ? ISLE_COLORS[i % 4] : '';
      if (col) el.style.setProperty('--isle', col); else el.style.removeProperty('--isle');
      el.classList.toggle('in-isle', !!col);
    });
  };
  // Draw the parts that depend on the hour as open rather than filled. Runs
  // once, off the scan that was done when the chart was built: nothing here
  // decides what is settled, it only draws the answer.
  (function markPending() {
    var P = (DATA.client && DATA.client.pending) || null;
    if (!P) return;
    var chs = {}, ctrs = {}, gts = {};
    P.channels.forEach(function (k) { chs[k] = 1; });
    P.centers.forEach(function (k) { ctrs[k] = 1; });
    P.gates.forEach(function (g) { gts[g] = 1; });
    [].forEach.call(document.querySelectorAll('.cshape'), function (el) {
      if (!ctrs[el.dataset.center]) return;
      el.classList.add('pending');
    });
    // A leg belongs to one side: the full-width one is Personality, the overlay
    // is Design. A gate whose Design planet sits still all day keeps its design
    // leg solid while its personality leg is left open, and the other way round.
    var legsP = {}, legsD = {};
    ((P.legs && P.legs.personality) || P.gates).forEach(function (g) { legsP[g] = 1; });
    ((P.legs && P.legs.design) || P.gates).forEach(function (g) { legsD[g] = 1; });
    var legOpen = function (el) {
      var g = el.dataset.gate;
      if (!g) return false;
      if (el.classList.contains('pleg')) return !!(el.dataset.full ? legsP[g] : legsD[g]);
      return !!gts[g];
    };
    [].forEach.call(document.querySelectorAll('.pleg'), function (el) {
      if (legOpen(el)) el.classList.add('pending');
    });
    // .chgrp is the bodygraph's own legs, .ch is the circuit view's redraw of
    // the same channel. Kaycee, 2026-09-12: "let's make sure all of this
    // carries through to the other views."
    //
    // A channel is only half a maybe when one of its gates is certain. Kaycee,
    // 2026-09-20, on the 4 end of her 4-63: "the 4 side should be red, no? It's
    // consistent across all hours of the day ... only the 63 is a maybe." So
    // the end she holds keeps its colour and only the other end is left open.
    // A channel drawn without legs of its own, as the circuit view draws it,
    // has nothing to split and is marked whole.
    var gateOpen = function (g) { return !!(gts[g] || legsP[g] || legsD[g]); };
    // A band drawn as one piece per half and no gate on it: each half is given
    // to whichever of the channel's two gates it reaches, by where it is drawn.
    // Which gate a piece of a channel belongs to, without measuring anything on
    // the page: a leg carries its gate, an unactivated leg carries it in its id
    // ("design-63"), and the band drawn across the channel is the same shape as
    // one of those legs, point for point. Kaycee, 2026-09-20, on her 4-63: "the
    // 4 side should be red ... only the 63 is a maybe."
    var idGate = function (el) {
      var id = el.getAttribute && el.getAttribute('id');
      if (!id) return '';
      var bits = String(id).split('-');
      return (bits[0] === 'personality' || bits[0] === 'design') ? bits[1] : '';
    };
    var shapeGates = {};
    [].forEach.call(document.querySelectorAll('[data-ch] polygon, [data-ch] rect, [data-ch] path'), function (el) {
      var g = (el.dataset && el.dataset.gate) || idGate(el);
      if (!g) return;
      var key = el.getAttribute('points') || el.getAttribute('d') || '';
      if (key) shapeGates[key] = g;
    });
    var pieceGate = function (el) {
      return (el.dataset && el.dataset.gate) || idGate(el) ||
        shapeGates[el.getAttribute('points') || el.getAttribute('d') || ''] || '';
    };
    [].forEach.call(document.querySelectorAll('.chgrp, .ch'), function (g) {
      var id = g.dataset.ch;
      if (!chs[id]) return;
      var ends = String(id).split('-');
      if (ends.length !== 2 || (gateOpen(ends[0]) && gateOpen(ends[1]))) { g.classList.add('pending'); return; }
      var marked = false;
      [].forEach.call(g.querySelectorAll('polygon, rect, path'), function (el) {
        var gate = pieceGate(el);
        if (!gate) return;
        var open = el.classList.contains('pleg') ? legOpen(el) : gateOpen(gate);
        if (open) { el.classList.add('pending'); marked = true; }
      });
      // nothing in it could be told apart: mark the channel whole rather than
      // leave a maybe looking settled
      if (!marked) g.classList.add('pending');
    });

    // the mandala's gate cells and the astrology ring's gate bands
    [].forEach.call(document.querySelectorAll('[data-gatecell], [data-hex], .gateband[data-gate]'), function (el) {
      var g = el.dataset.gatecell || el.dataset.hex || el.dataset.gate;
      if (gts[g]) el.classList.add('pending');
    });
    // THE WHEEL
    //
    // Measured on 2026-09-12: across a single day the Ascendant runs the whole
    // way round the zodiac, and the Midheaven with it. Every house cusp hangs
    // off the Ascendant, so every planet's house goes too. The planets
    // themselves hold: their signs are the same all day and the aspects between
    // them are planet to planet. Kaycee, 2026-09-12: "1- yes, 2-let's handle it
    // the same." So the angles and the house ring are drawn open and everything
    // else on the wheel stays as it is.
    //
    // Named and re-runnable, because the drawn wheel is replaced at runtime: by
    // the pair's wheel on a connection, and by the design chart when that side
    // is asked for. A fresh wheel arrives with none of these marks on it, so
    // running this once at load left an unsettled chart looking settled the
    // moment she switched and came back. The design horizon is exactly as
    // unknown as the personality one, so it wears the same marks.
    var markAstroPending = function () {
      var A = (DATA.client.time && DATA.client.time.astro) || null;
      if (A && A.anglesUnsettled) {
        [].forEach.call(document.querySelectorAll(
          '.astro .angle[data-angle], .astro .hnum[data-house], .astro .cusp[data-cusp], .astro .housesector[data-hsector]'
        ), function (el) { el.classList.add('pending'); });
      }
      // the Moon is the one planet that can change sign inside a window
      if (A && A.moonSigns && A.moonSigns.length > 1) {
        [].forEach.call(document.querySelectorAll('.astro [data-aplanet="Moon"]'), function (el) {
          el.classList.add('pending');
        });
      }
    };
    window.__markAstroPending = markAstroPending;
    markAstroPending();

    // and the placement rows, so a planet that lands on two different gates
    // across the window is not read as one answer
    var movers = {};
    ((DATA.client.time && DATA.client.time.unsettled) || []).forEach(function (u) {
      if (u.kind !== 'activation') return;
      // "Design North Node" -> "design|north-node", the same shape the rows
      // carry. Split and join rather than a pattern: this script is written
      // inside a template literal and a backslash does not survive it.
      var bits = u.field.split(' ');
      var pid = bits.slice(1).join(' ').toLowerCase().split(' ').join('-');
      movers[bits[0].toLowerCase() + '|' + pid] = 1;
    });
    [].forEach.call(document.querySelectorAll('.prow[data-planet]'), function (el) {
      var side = el.dataset.side, pid = el.dataset.planet;
      var hit = side === 'merged' || !side
        ? (movers['personality|' + pid] || movers['design|' + pid])
        : movers[side + '|' + pid];
      if (hit) el.classList.add('pending');
    });
  })();

  var bIsl = document.getElementById('tIslands');
  bIsl.onclick = function () { bIsl.classList.toggle('on'); paintIslands(bIsl.classList.contains('on')); };
  var bBr = document.getElementById('tBridges');
  bBr.onclick = function () { bBr.classList.toggle('on', body.classList.toggle('show-bridges')); };
  document.getElementById('deflist').addEventListener('mousemove', function (e) {
    var el = e.target.closest ? e.target.closest('.brg') : null;
    if (!el) return;
    litGate(+el.dataset.gate);
    // A bridge chip says only what the gate would do as a bridge. Kaycee,
    // 2026-09-13: "the bridge gates in the control panel should only show the
    // Bridge Gate text."
    e.stopPropagation();
    showTip(e, bridgeOnly(+el.dataset.gate, false));
  });
  document.getElementById('deflist').addEventListener('click', function (e) {
    var el = e.target.closest ? e.target.closest('.brg') : null;
    if (!el) return;
    // the page's general gate click would replace this with the full gate card
    e.stopPropagation();
    openCard(el, bridgeOnly(+el.dataset.gate, true), null, +el.dataset.gate);
  });
  function bridgeOnly(g, card) {
    var L = (DATA.gateLib || {})[g] || {};
    var text = L.bridge ? '<i>As a bridge gate,</i> ' + esc(L.bridge) : 'would complete a channel across the split';
    return '<b>Gate ' + g + '</b>' + (card ? '<span class="kn">' + esc(L.name || '') + '</span><div class="basic">' + text + '</div>'
      : esc(L.name || '') + '<span class="tipbody">' + text + '</span>');
  }

  // Save the chart exactly as it stands, with a footer of the basics and a line
  // saying which views and filters were on. The visible SVG is cloned, its
  // computed styles baked in (the page's CSS does not travel with it), drawn to
  // a canvas and handed over as a PNG.
  var BAKE = ['fill', 'fill-opacity', 'stroke', 'stroke-width', 'stroke-opacity',
    'stroke-dasharray', 'stroke-linecap', 'stroke-linejoin', 'opacity', 'display',
    'visibility', 'font-family', 'font-size', 'font-weight', 'letter-spacing', 'filter'];
  function bake(src, dst) {
    var a = src.querySelectorAll('*'), b = dst.querySelectorAll('*');
    var apply = function (from, to) {
      var cs = getComputedStyle(from), css = '';
      for (var i = 0; i < BAKE.length; i++) {
        var v = cs.getPropertyValue(BAKE[i]);
        if (v && v !== 'none' || BAKE[i] === 'display' || BAKE[i] === 'fill') css += BAKE[i] + ':' + v + ';';
      }
      to.setAttribute('style', css);
    };
    apply(src, dst);
    for (var i = 0; i < a.length && i < b.length; i++) apply(a[i], b[i]);
  }
  function activeSvg() {
    // Each view keeps its drawing somewhere different. Astrology was missing
    // here, so Save Image found nothing and returned in silence.
    if (body.classList.contains('view-astro')) return document.querySelector('.astro svg');
    if (body.classList.contains('view-mandala')) return document.querySelector('.mandala svg');
    return [].filter.call(document.querySelectorAll('svg.canvas'), function (sv) {
      return getComputedStyle(sv).display !== 'none';
    })[0];
  }
  function stateLine() {
    var bits = [];
    bits.push(body.classList.contains('view-astro') ? 'Astrology'
      : body.classList.contains('view-transit') ? 'Transit'
      : body.classList.contains('view-mandala') ? 'The Wheel'
      : body.classList.contains('view-plain') ? 'Bodygraph' : 'Circuits');
    var sides = [];
    if (!body.classList.contains('off-s-personality')) sides.push('Personality');
    if (!body.classList.contains('off-s-design')) sides.push('Design');
    bits.push(sides.length ? sides.join(' + ') : 'no placements');
    if (body.classList.contains('nodefined')) bits.push('defined channels hidden');
    if (body.classList.contains('nohang')) bits.push('hanging gates hidden');
    var off = [].filter.call(document.querySelectorAll('.cbx'), function (b) { return !b.checked; })
      .map(function (b) { return b.dataset.id; });
    if (off.length) {
      var on = DATA.circuits.filter(function (c) { return off.indexOf(c.id) < 0; })
        .map(function (c) { return c.name; });
      bits.push(on.length ? 'circuits: ' + on.join(', ') : 'no circuits');
    }
    var pOff = [].filter.call(document.querySelectorAll('.pbx'), function (b) { return !b.checked; });
    if (pOff.length) {
      bits.push('planets: ' + [].filter.call(document.querySelectorAll('.pbx'), function (b) { return b.checked; })
        .map(function (b) { return b.parentNode.textContent.trim(); }).join(', '));
    }
    if (document.getElementById('tIslands').classList.contains('on')) bits.push('islands');
    if (body.classList.contains('show-bridges')) bits.push('bridge gates');
    return bits.join('  ·  ');
  }
  // ---- Report A Problem ----------------------------------------------------
  // Kaycee, 2026-10-11, to semi-automate the bug hunt: a picture of what is on
  // the stage, made as Save Image makes one, a box for what went wrong, and
  // what the page knew, to the dashboard's Reports tab and her inbox.
  var stagePicture = function (done) {
    try {
      var svg = body.classList.contains('view-world') ? document.getElementById('w-map') : activeSvg();
      if (!svg) return done('');
      var vb = (svg.getAttribute('viewBox') || '').trim().split(/[ ,]+/).map(Number);
      var vw = vb[2] || svg.clientWidth, vh = vb[3] || svg.clientHeight;
      var clone = svg.cloneNode(true);
      var phoneCols = body.classList.contains('has-sidecols');
      if (phoneCols) body.classList.remove('has-sidecols');
      bake(svg, clone);
      if (phoneCols) body.classList.add('has-sidecols');
      clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
      clone.setAttribute('width', vw); clone.setAttribute('height', vh);
      var st = document.createElementNS('http://www.w3.org/2000/svg', 'style'); st.textContent = FONTCSS; clone.insertBefore(st, clone.firstChild);
      var img = new Image();
      img.onload = function () {
        var S = Math.min(1.5, 1600 / vw), cv = document.createElement('canvas');
        cv.width = vw * S; cv.height = vh * S;
        var g = cv.getContext('2d'); g.fillStyle = '#ffffff'; g.fillRect(0, 0, cv.width, cv.height);
        g.drawImage(img, 0, 0, cv.width, cv.height);
        done(cv.toDataURL('image/jpeg', 0.82));
      };
      img.onerror = function () { done(''); };
      img.src = 'data:image/svg+xml;base64,' + btoa(unescape(encodeURIComponent(new XMLSerializer().serializeToString(clone))));
    } catch (err) { done(''); }
  };
  var reportPic = '';
  var rb = document.getElementById('reportbox'), rl = document.getElementById('reportlink');
  if (rb && rl) {
    var rbtext = document.getElementById('rbtext'), rbsend = document.getElementById('rbsend'), rbnote = document.getElementById('rbnote'), rbpic = document.getElementById('rbpic');
    var closeReport = function () { rb.hidden = true; rbnote.textContent = ''; rbsend.disabled = false; };
    rl.onclick = function () {
      rb.hidden = false; rbnote.textContent = ''; rbsend.disabled = false; reportPic = ''; rbpic.removeAttribute('src');
      stagePicture(function (url) { reportPic = url; if (url) rbpic.src = url; });
      setTimeout(function () { rbtext.focus(); }, 50);
    };
    document.getElementById('rbcancel').onclick = closeReport;
    rb.addEventListener('click', function (e) { if (e.target === rb) closeReport(); });
    rbsend.onclick = function () {
      var what = rbtext.value.trim();
      if (!what) { rbtext.focus(); return; }
      var tok = (location.pathname.split('/c/')[1] || '').split('/')[0];
      var MODE_N = { self: 'Individual', variations: 'Variations', transit: 'Transit', relation: 'Relationship' };
      var VIEW_N = { plain: 'Bodygraph', body: 'Circuits', mandala: 'The Wheel', astro: 'Astrology', world: 'The World' };
      var touch = navigator.maxTouchPoints > 1 || (window.matchMedia && matchMedia('(pointer: coarse)').matches);
      var df = document.getElementById('dfield'), tf = document.getElementById('tfield');
      var context = {
        mode: MODE_N[curMod], view: VIEW_N[curView],
        transitAt: curMod === 'transit' && df ? (df.value + ' ' + (tf ? tf.value : '')).trim() : '',
        device: touch ? (Math.min(screen.width, screen.height) < 600 ? 'phone' : 'tablet') : 'computer',
        screen: innerWidth + 'x' + innerHeight, browser: navigator.userAgent.slice(0, 200),
        page: document.lastModified, errors: (window.__pageErrors || []).slice(-25),
        classes: body.className.slice(0, 400)
      };
      rbsend.disabled = true;
      var go = function (version) {
        context.version = version || '';
        fetch('/api/report', { method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ token: tok, what: what, context: context, image: reportPic }) })
          .then(function (r) { return r.json(); })
          .then(function (j) {
            if (!j.ok) throw new Error('not filed');
            rbnote.textContent = 'Thank you. Your report is on its way, with a picture of your screen.';
            rbtext.value = ''; setTimeout(closeReport, 2600);
          })
          .catch(function () { rbnote.textContent = 'The server did not answer. Please try again shortly.'; rbsend.disabled = false; });
      };
      fetch('/api/version').then(function (r) { return r.json(); }).then(function (v) { go(v.commit || v.deploymentId); }, function () { go(''); });
    };
  }

  document.getElementById('snap').onclick = function () {
    // The World saves its own map, with its own footer of dates and settings.
    if (body.classList.contains('view-world')) {
      var ws = document.getElementById('w-snapMap');
      if (ws) ws.click();
      return;
    }
    var svg = activeSvg();
    if (!svg) return;
    var vb = (svg.getAttribute('viewBox') || '').trim().split(' ').map(Number);
    var vw = vb[2] || svg.clientWidth, vh = vb[3] || svg.clientHeight;
    var clone = svg.cloneNode(true);
    // On a phone the drawing's own columns and name give way to the slim ones
    // beside it; the saved picture is the whole chart, so they come back for
    // the moment it is copied.
    var phoneCols = body.classList.contains('has-sidecols');
    if (phoneCols) body.classList.remove('has-sidecols');
    bake(svg, clone);
    if (phoneCols) body.classList.add('has-sidecols');
    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    clone.setAttribute('width', vw);
    clone.setAttribute('height', vh);
    var st = document.createElementNS('http://www.w3.org/2000/svg', 'style');
    st.textContent = FONTCSS;
    clone.insertBefore(st, clone.firstChild);
    var xml = new XMLSerializer().serializeToString(clone);
    var img = new Image();
    img.onload = function () {
      var S = 2, foot = 210;
      var cv = document.createElement('canvas');
      cv.width = vw * S;
      cv.height = vh * S + foot;
      var g = cv.getContext('2d');
      g.fillStyle = '#ffffff';
      g.fillRect(0, 0, cv.width, cv.height);
      g.drawImage(img, 0, 0, vw * S, vh * S);
      var y0 = vh * S + 8;
      g.strokeStyle = 'rgba(132,80,149,.35)';
      g.lineWidth = 2;
      g.beginPath(); g.moveTo(52, y0); g.lineTo(cv.width - 52, y0); g.stroke();
      var cell = function (label, value, x, y, w) {
        g.fillStyle = 'rgba(28,26,46,.5)';
        g.font = '600 15px Montserrat, sans-serif';
        g.fillText(String(label).toUpperCase(), x, y);
        g.fillStyle = '#1c1a2e';
        g.font = '400 21px Montserrat, sans-serif';
        var t = String(value);
        while (g.measureText(t).width > w && t.length > 4) t = t.slice(0, -2);
        g.fillText(t, x, y + 26);
      };
      var m = {};
      DATA.client.meta.forEach(function (r) { m[r.key] = r.value; });
      var colW = (cv.width - 104) / 4;
      var row1 = ['profile', 'type', 'strategy', 'authority'];
      row1.forEach(function (k, i) {
        cell(k === 'profile' ? 'Profile' : k, m[k] || '', 52 + i * colW, y0 + 36, colW - 18);
      });
      cell('Definition', m.definition || '', 52, y0 + 96, colW - 18);
      cell('Frequencies', m.frequencies || '', 52 + colW, y0 + 96, colW - 18);
      cell('Incarnation Cross', m.cross || '', 52 + colW * 2, y0 + 96, colW * 2 - 18);
      // the brand marks live on the page, not in the chart, so draw them in
      var logo = document.querySelector('.brandmark.logo');
      var know = document.querySelector('.brandmark.know');
      if (logo && logo.complete) g.drawImage(logo, 52, y0 + 132, 132, 66);
      if (know && know.complete) g.drawImage(know, cv.width - 52 - 170, y0 + 148, 170, 42);
      g.fillStyle = 'rgba(28,26,46,.55)';
      g.font = '400 17px Montserrat, sans-serif';
      g.fillText(stateLine(), 200, y0 + 172);
      // Hand the browser a real file, not a data URL.
      //
      // A chart is saved by the client who owns it, usually on a phone, and a
      // data URL is the fragile way to do that: Safari refuses large ones
      // outright and other browsers truncate them, so the button appears to do
      // nothing on exactly the devices these get opened on. A blob has none of
      // those limits. toDataURL stays as a fallback for anything that cannot
      // make one.
      var name = DATA.client.name + ' - ' + stateLine().split('  ·  ')[0] + '.png';
      var give = function (href, revoke) {
        var a = document.createElement('a');
        a.download = name;
        a.href = href;
        a.rel = 'noopener';
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        if (revoke) setTimeout(function () { URL.revokeObjectURL(href); }, 60000);
      };
      if (cv.toBlob) {
        cv.toBlob(function (blob) {
          if (blob && window.URL && URL.createObjectURL) give(URL.createObjectURL(blob), true);
          else give(cv.toDataURL('image/png'), false);
        }, 'image/png');
      } else {
        give(cv.toDataURL('image/png'), false);
      }
    };
    img.src = 'data:image/svg+xml;base64,' + btoa(unescape(encodeURIComponent(xml)));
  };

  // one click back to the whole chart
  document.getElementById('reset').onclick = function () {
    // Reset means how the chart opened, and it opened without Chiron and Lilith.
    [].forEach.call(document.querySelectorAll('.cbx, .pbx'), function (b) {
      b.checked = !b.classList.contains('pextra');
    });
    sync();
    document.getElementById('planets').dispatchEvent(new Event('change', { bubbles: true }));
    ['off-s-personality', 'off-s-design', 'nodefined', 'nohang', 'notables', 'show-bridges']
      .forEach(function (c) { body.classList.remove(c); });
    var wv = document.getElementById('worldview');
    if (wv && wv.world) wv.world.reset();
    ['defined', 'hang', 'sideP', 'sideD', 'tables'].forEach(function (id) {
      var b = document.getElementById(id);
      if (b) b.classList.add('on');
    });
    // The sides have one owner; reset has to clear what it remembers, or a side
    // the reader hid earlier comes back the next time anything else moves.
    if (window.__sides) {
      window.__sides.wantP = false; window.__sides.wantD = false; window.__sides.held = false;
    }
    if (window.__applySides) window.__applySides();
    bIsl.classList.remove('on');
    bBr.classList.remove('on');
    paintIslands(false);
    [].forEach.call(document.querySelectorAll('.pgrp'), function (b) { b.classList.add('on'); });
    [].forEach.call(document.querySelectorAll('svg.canvas'), function (sv) {
      sv.setAttribute('viewBox', sv.dataset.vbWide);
    });
    closeCard();
    view('plain');
    relight();
  };
  document.getElementById('ptabs').hidden = false;

  // the defined channels, in gate order
  document.getElementById('chanlist').innerHTML = (DATA.client.channelList || []).map(function (c) {
    var col = (DATA.circuits.filter(function (x) { return x.id === c.circuit; })[0] || {}).color || '#845095';
    return '<div class="chan-item" data-ch="' + c.key + '">' +
      '<span class="sw" style="background:' + col + '"></span>' + c.label + '</div>';
  }).join('') || '<div class="chan-item">No defined channels.</div>';

  // tabs
  [].forEach.call(document.querySelectorAll('.tabbtn'), function (b) {
    b.onclick = function () {
      [].forEach.call(document.querySelectorAll('.tabbtn'), function (x) { x.classList.toggle('on', x === b); });
      ['home', 'dates', 'stats'].forEach(function (t) {
        document.getElementById('tab-' + t).hidden = (t !== b.dataset.tab);
      });
    };
  });

  // dates tab
  var D = DATA.client.dates || {};
  var datesHtml = '<h4>Birth</h4><div class="line">' + esc(D.birth || '') +
    (D.place ? '<br><span>' + esc(D.place) + '</span>' : '') + '</div>' +
    // Where the birth details are shown is where they are corrected. Kaycee,
    // 2026-10-05: "People make mistakes and shouldn't have to pull multiple
    // charts." A wrong minute used to mean a second chart and a second link,
    // with the first still in somebody's inbox reading as the truth.
    '<div class="ebwrap">' +
      '<button class="ebopen" id="ebOpen">Correct these Details</button>' +
      '<div class="ebform" id="ebForm" hidden>' +
        '<label class="eblab">Birth date</label>' +
        '<input class="ebfield" id="ebDate" type="date">' +
        '<label class="eblab">Birth time</label>' +
        '<input class="ebfield" id="ebTime" type="time" step="60">' +
        '<label class="eblab">Birth place</label>' +
        '<input class="ebfield" id="ebPlace" type="text" autocomplete="off">' +
        '<div id="ebPlaceList"></div>' +
        '<label class="eblab">How well is the time known</label>' +
        '<select class="ebfield" id="ebAcc">' +
          '<option value="document">From a document</option>' +
          '<option value="told">I was told</option>' +
          '<option value="approximate">Roughly</option>' +
          '<option value="unknown">I do not know</option>' +
        '</select>' +
        '<button class="ebsave" id="ebSave">Save and redraw</button>' +
        '<div class="ebnote" id="ebNote"></div>' +
      '</div>' +
    '</div>' +
    '<h4>Design</h4><div class="line">' + esc(D.design || '') + '</div>';
  var cyc = DATA.client.cycles || [];
  if (cyc.length) {
    datesHtml += '<h4>Cycles</h4>' + cyc.map(function (c, i) {
      // The cycle's own design moment, 88 degrees of solar arc before it,
      // which is the other half of what a cycle chart is cast from. Kaycee,
      // 2026-10-05, having seen Maia report both: "Let's remove the range and
      // add the cycle design date."
      var dsg = c.designMoment
        ? '<span class="cycspan">Design &middot; ' + esc(c.designMoment) + '</span>'
        : '';
      // A return is a whole chart cast for the instant it happens, read
      // against the natal one, so it is a connection and not a transit: the
      // sky over a chart has no design side, and a return does, 88 degrees of
      // solar arc before it. Kaycee, 2026-10-05: "for each of the Cycle dates
      // we need to add an option to pull the cycle chart, but these are
      // relationship charts, not transit charts."
      var pull = c.utc
        ? '<button class="cycpull" data-cycutc="' + esc(c.utc) + '" data-cycname="' +
          esc(c.label) + '">Pull chart</button>'
        : '';
      return '<div class="cyc" data-cyc="' + i + '"><b>' + esc(c.label) + '</b>' +
        '<span>' + esc(c.moment || c.date) + ' &middot; ' + esc(c.status) + '</span>' +
        dsg + pull + '</div>';
    }).join('');
  } else {
    datesHtml += '';
  }
  document.getElementById('tab-dates').innerHTML = datesHtml;

  // Correcting the birth details. Signed-in owners only, on Kaycee's
  // instruction: a chart link gets forwarded, and a birth time quietly changed
  // by a stranger would invalidate a written report with nothing to show who
  // did it. Somebody not signed in is asked to, rather than told no: "if a
  // person isn't signed in that link should encourage them to do so."
  (function () {
    var open = document.getElementById('ebOpen');
    var form = document.getElementById('ebForm');
    var note = document.getElementById('ebNote');
    if (!open || !form) return;
    var placeChosen = '';
    var placeZone = '';
    // The place as it stands. Only a CHANGED place has to be re-picked from
    // the list; leaving it alone keeps the timezone the chart already has.
    var wasPlace = '';
    var tok = location.pathname.split('/').pop();

    var say = function (msg, bad) {
      note.className = bad ? 'ebnote bad' : 'ebnote';
      note.innerHTML = msg;
    };

    open.onclick = function () {
      if (!form.hidden) { form.hidden = true; return; }
      form.hidden = false;
      // Filled the moment it opens, never later. This used to wait for the
      // ownership check and fill in afterwards, so anything typed in the
      // meantime was overwritten by the old values and the save honestly
      // reported nothing different. Kaycee: "it said nothing was different,
      // but I changed the day so it definitely would be."
      var D2 = DATA.client.dates || {};
      document.getElementById('ebDate').value = D2.rawDate || '';
      document.getElementById('ebTime').value = D2.rawTime || '';
      document.getElementById('ebPlace').value = D2.place || '';
      placeChosen = D2.place || '';
      placeZone = D2.zone || '';
      wasPlace = D2.place || '';
      say('Checking who you are…');
      // Whether this viewer owns this chart is the server's answer, not the
      // page's: the page is a baked file and knows nothing about sessions.
      fetch('/api/my-charts').then(function (r) { return r.json(); }).then(function (j) {
        var mine = (j && j.mine) || [];
        var owns = mine.some(function (c) { return c.token === tok; });
        if (!j || !j.ok || !mine.length) {
          say('Sign in to correct your birth details. ' +
            '<a href="/portal">Sign in</a>');
          return;
        }
        if (!owns) {
          say('This chart belongs to somebody else, so its details are theirs to change.', true);
          return;
        }
        // The fields are already filled; this only clears the checking note.
        say('');
      }).catch(function () {
        say('That could not be checked just now.', true);
      });
    };

    // The place comes from the provider's own list, never a typed string: a
    // timezone guessed from a place name is where wrong charts come from.
    var pEl = document.getElementById('ebPlace');
    var pList = document.getElementById('ebPlaceList');
    var look = null;
    if (pEl) {
      pEl.addEventListener('input', function () {
        placeChosen = ''; placeZone = '';
        var q = pEl.value.trim();
        if (look) clearTimeout(look);
        if (q.length < 3) { pList.innerHTML = ''; return; }
        look = setTimeout(function () {
          fetch('/api/places?q=' + encodeURIComponent(q))
            .then(function (r) { return r.json(); })
            .then(function (j) {
              pList.innerHTML = (j.places || []).slice(0, 5).map(function (o) {
                return '<li><button type="button" data-pl="' + esc(o.value) +
                  '" data-tz="' + esc(o.timezone || '') + '">' + esc(o.value) + '</button></li>';
              }).join('');
            }).catch(function () { pList.innerHTML = ''; });
        }, 300);
      });
      pList.addEventListener('click', function (e) {
        var b = e.target.closest ? e.target.closest('[data-pl]') : null;
        if (!b) return;
        placeChosen = b.getAttribute('data-pl');
        placeZone = b.getAttribute('data-tz');
        pEl.value = placeChosen;
        pList.innerHTML = '';
      });
    }

    var save = document.getElementById('ebSave');
    if (save) save.onclick = function () {
      var acc = document.getElementById('ebAcc').value;
      var payload = {
        token: tok,
        birthDate: document.getElementById('ebDate').value,
        birthTime: document.getElementById('ebTime').value,
        place: placeChosen || document.getElementById('ebPlace').value.trim(),
        timezone: placeZone,
        timeAccuracy: acc
      };
      if (!payload.birthDate) { say('A birth date is needed.', true); return; }
      if (payload.place !== wasPlace && !placeZone) {
        say('Pick the birth place from the list so its timezone comes with it.', true);
        return;
      }
      if (acc !== 'unknown' && !payload.birthTime) {
        say('A birth time is needed, unless it is unknown.', true);
        return;
      }
      save.disabled = true;
      say('Saving and redrawing your chart…');
      // The chart is cast and published inside this request, which takes
      // several seconds, and a message that never moves looks like a page
      // that has stopped. Kaycee: "I didn't realize I needed to refresh the
      // page so I sat there for a minute."
      var waited = 0;
      var tick = setInterval(function () {
        waited += 1;
        say('Saving and redrawing your chart… ' + waited + 's');
      }, 1000);
      var stop = function () { clearInterval(tick); };
      fetch('/api/chart/edit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      }).then(function (r) {
        // A reply that is not readable is a different failure from a reply
        // that says no, and saying so beats one message for both.
        return r.json().catch(function () {
          return { ok: false, error: 'The server did not answer. Please try again shortly.' };
        });
      }).then(function (j) {
        stop();
        save.disabled = false;
        if (!j.ok) { say(j.error || 'That could not be saved.', true); return; }
        if (!j.changed || !j.changed.length) { say('Nothing was different.'); return; }
        say('Saved. Reloading your chart…');
        // Not location.reload(): the chart is a file behind a CDN and the
        // browser happily serves the copy it already has, so the page came
        // back looking unchanged until Kaycee reloaded it herself. A fresh
        // address cannot be answered from cache. The token lives in the path,
        // so a query string is free.
        setTimeout(function () {
          location.replace(location.pathname + '?saved=' + Date.now());
        }, 1200);
      }).catch(function () {
        stop();
        save.disabled = false;
        say('That could not be saved.', true);
      });
    };
  })();

  // Pulling a cycle chart is the Relationship module's own request with the
  // return's instant in place of somebody's birth: nothing here rebuilds it.
  document.getElementById('tab-dates').addEventListener('click', function (e) {
    var b = e.target.closest ? e.target.closest('.cycpull') : null;
    if (!b) return;
    e.stopPropagation();
    var utc = b.getAttribute('data-cycutc');
    var nm = b.getAttribute('data-cycname');
    var place = (DATA.client.dates || {}).place || '';
    var parts = location.pathname.split('/');
    var tok = parts[parts.length - 1];
    if (!tok || !utc || !place) { b.textContent = 'Not available here'; return; }
    // Already the clock at the natal place, which is how the endpoint reads it.
    var day = utc.slice(0, 10);
    var hm = utc.slice(11, 16);
    var was = b.textContent;
    b.textContent = 'Casting\u2026';
    b.disabled = true;
    fetch('/api/connection?token=' + tok + '&date=' + encodeURIComponent(day) +
      '&time=' + encodeURIComponent(hm) + '&place=' + encodeURIComponent(place) +
      '&name=' + encodeURIComponent(nm))
      .then(function (r) { return r.json(); })
      .then(function (j) {
        b.disabled = false;
        b.textContent = was;
        if (!j.ok) { b.textContent = 'Could not cast'; return; }
        setModule('relation');
        var back = document.getElementById('relBack');
        if (back) back.hidden = false;
        repaintPair(j);
      })
      .catch(function () {
        b.disabled = false;
        b.textContent = 'Could not cast';
      });
  });
  document.getElementById('tab-dates').addEventListener('click', function (e) {
    var el = e.target.closest ? e.target.closest('.cyc') : null;
    if (!el) return;
    var c = cyc[+el.dataset.cyc];
    if (!c.text) {
      var when = (c.passes && c.passes.length > 1)
        ? '<ul class="couldbe"><li>' + c.passes.map(esc).join('</li><li>') + '</li></ul>'
        : '';
      openCard(el, '<b>' + esc(c.label) + '</b><span class="kn">' + esc(c.status) + '</span>' +
        '<div class="body"><p class="castat">' + esc(c.date) + '</p>' + when + '</div>');
      return;
    }
    openCard(el, '<b>' + esc(c.label) + '</b><span class="kn">' + esc(c.date) + '</span>' +
      tags([{ text: c.status }]) + prose(c.text));
  });

  // When each transiting body entered the sign and the gate it is in, and when
  // it leaves. Kaycee, 2026-10-05: "We want to know, when this planet entered
  // this sign and gate and when it moves to the next sign and gate. Organize
  // it by sign, then gate." The bar is how far through the stay the chosen
  // moment is: "maybe some kind of bar for each planet that shows how much
  // time is left on the transit."
  (function () {
    var host = document.getElementById('trTimesBody');
    var seq = 0;
    var TPID = { True_Node: 'north-node', Mean_Node: 'south-node', Mean_Lilith: 'lilith' };
    var tpid = function (n) { return TPID[n] || String(n).toLowerCase().replace(/[_\s]+/g, '-'); };

    // A stay of a few hours written as two identical dates says nothing: the
    // Moon crosses a gate in about five hours. Kaycee, 2026-10-05: "For the
    // moon, can we just list the time?" So a span that begins and ends on one
    // day is written as two times, and any other short span carries both.
    var DAY_MS_T = 86400000;
    var asDay = function (d) {
      return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
    };
    var asClock = function (d) {
      return d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
    };
    /** Both ends of a span, written at whatever resolution tells them apart. */
    var fmtSpan = function (a, b) {
      var da = a ? new Date(a) : null, db = b ? new Date(b) : null;
      var ok = function (d) { return d && !isNaN(d.getTime()); };
      if (!ok(da) && !ok(db)) return '—';
      if (!ok(da)) return '— → ' + asDay(db);
      if (!ok(db)) return asDay(da) + ' → —';
      var short = (db - da) > 0 && (db - da) < 2 * DAY_MS_T;
      if (!short) return asDay(da) + ' → ' + asDay(db);
      var sameDay = da.toDateString() === db.toDateString();
      if (sameDay) return asDay(da) + ' · ' + asClock(da) + ' → ' + asClock(db);
      return asDay(da) + ' ' + asClock(da) + ' → ' + asDay(db) + ' ' + asClock(db);
    };
    var through = function (a, b, nowMs) {
      if (!a || !b) return 0;
      var x = Date.parse(a), y = Date.parse(b);
      if (!(y > x)) return 0;
      return Math.max(0, Math.min(1, (nowMs - x) / (y - x)));
    };
    var leftOf = function (b, nowMs) {
      if (!b) return '';
      var ms = Date.parse(b) - nowMs;
      if (!(ms > 0)) return '';
      var d = ms / 86400000;
      if (d < 1) return Math.max(1, Math.round(ms / 3600000)) + 'h left';
      if (d < 60) return Math.round(d) + 'd left';
      if (d < 730) return Math.round(d / 30.44) + 'mo left';
      return (Math.round(d / 36.525) / 10) + 'y left';
    };

    // The same two lines wherever a transiting body is described.
    window.__trTimingHtml = function (name) {
      var t = (window.__transitTiming || {})[tpid(name)];
      if (!t) return '';
      var now = window.__transitTimingAt || Date.now();
      var line = function (label, a, b) {
        if (!a && !b) return '';
        return '<div class="trtlab">' + label + '</div><div class="trtval">' +
          esc(fmtSpan(a, b)) +
          (leftOf(b, now) ? ' \u00b7 ' + esc(leftOf(b, now)) : '') + '</div>';
      };
      // The sign as a pill with the others, and the two spans nested under
      // their own labels below them. Kaycee, 2026-10-05: "Let's add a pill for
      // the signs and put the bullets below the pills. Do In This Sign: and In
      // This Gate: , indent the bullets slightly to signify nesting."
      return '<div class="trtime">' +
        line('In This Sign:', t.signEntered, t.signLeaves) +
        line('In This Gate:', t.gateEntered, t.gateLeaves) +
        '</div>';
    };

    /** The sign as a pill, for the tooltips that do not already name it in
     *  their title. Kaycee, 2026-10-05: "I would like astrological sign to be
     *  it's own pill and placed with the other pills... so in this case the
     *  sign pill LIBRA would be next to the SPLEEN pill and the bullets just
     *  below." */
    window.__trSignPill = function (name) {
      var t = (window.__transitTiming || {})[tpid(name)];
      // The gate's own tags are tag, not pill, and the two do not sit on one
      // line together: emitted as a pill the sign dropped onto a line of its
      // own underneath them. Built by the same helper as the rest of the row,
      // and tinted by element with the colours the Elements section uses, so
      // the tag says fire or water without spending a word on it.
      if (!t || !t.sign) return '';
      var ZOD = (DATA.zodiac || []).map(function (z) { return z.name; });
      var ELEM_BG = ['#845095', '#9b9aa0', '#5f5a66', '#c9a7d4'];
      var zi = ZOD.indexOf(t.sign);
      return tags([{ text: t.sign, bg: zi < 0 ? '' : ELEM_BG[zi % 4] }]);
    };

    window.__drawTransitTimes = function () {
      var dEl = document.getElementById('dfield'), tEl = document.getElementById('tfield');
      if (!dEl || !tEl || !dEl.value) return;
      var mine = ++seq;
      fetch('/api/transit-timing?date=' + encodeURIComponent(dEl.value) +
        '&time=' + encodeURIComponent((tEl.value || '12:00').slice(0, 5)))
        .then(function (r) { return r.json(); })
        .then(function (j) {
          if (mine !== seq || !j || !j.ok) return;
          var nowMs = Date.parse(j.date + 'T' + j.time + ':00Z');
          window.__transitTimingAt = nowMs;
          var by = {};
          j.bodies.forEach(function (b) { if (b.computable) by[tpid(b.planet)] = b; });
          window.__transitTiming = by;
          if (!host) return;
          var ORDER = DATA.planetOrder || [];
          var GL = DATA.planetGlyphs || {};
          var rank = function (nm) {
            var i = ORDER.indexOf(nm);
            return i < 0 ? 999 : i;
          };
          host.innerHTML = j.bodies.filter(function (b) { return b.computable; })
            .sort(function (x, y) { return rank(x.planet) - rank(y.planet); })
            .map(function (b) {
              var span = function (label, what, a, c) {
                return '<div class="trspan"><i>' + label + '</i><span>' + esc(what) + ' &middot; ' +
                  esc(fmtSpan(a, c)) + '</span><b>' +
                  esc(leftOf(c, nowMs)) + '</b><div class="track"><div class="fill" style="width:' +
                  Math.round(through(a, c, nowMs) * 100) + '%"></div></div></div>';
              };
              var gl = GL[b.planet] ? GL[b.planet] + '\u00a0 ' : '';
              return '<div class="trbody"><div class="trhead"><i>' + esc(gl) + esc(b.planet) +
                '</i><span>' + esc(b.sign) + ' &middot; ' + b.gate + '.' + b.line +
                '</span></div>' + span('Sign', b.sign, b.signEntered, b.signLeaves) +
                span('Gate', b.gate + '.' + b.line, b.gateEntered, b.gateLeaves) + '</div>';
            }).join('');
        }).catch(function () { /* the section simply stays as it was */ });
    };
  })();

  // The Wheel under the Transit chart type. The mandala is baked once with the
  // client's own planets and a bodygraph composited into its hub, so it is not
  // re-rendered for each moment: the sky arrives as a layer that is dropped in
  // and taken out again. Kaycee, 2026-10-05: "Oh yeah, I don't see it there."
  (function () {
    var seq = 0;
    var wheel = function () { return document.querySelector('.mandala svg'); };
    var clear = function () {
      var svg = wheel();
      if (!svg) return;
      [].forEach.call(svg.querySelectorAll('.trlayer'), function (n) { n.remove(); });
    };
    /** The sky's gates on the bodygraph in the hub. The same tags and the
     *  same colour the big bodygraph uses, so the two views answer alike. */
    var paintHub = function (on) {
      var lit = {};
      if (on) (window.__skyPositions || []).forEach(function (sp) { lit[sp.gate] = 1; });
      [].forEach.call(document.querySelectorAll('.mandala .tleg, .mandala .tdisc'),
        function (el) {
          el.setAttribute('fill', lit[el.dataset.gate] ? '#0d9488' : 'none');
        });
    };
    window.__drawTransitMandala = function (on) {
      paintHub(!!on);
      if (!on) { clear(); return; }
      var dEl = document.getElementById('dfield'), tEl = document.getElementById('tfield');
      if (!dEl || !dEl.value) return;
      var mine = ++seq;
      fetch('/api/transit-mandala?date=' + encodeURIComponent(dEl.value) +
        '&time=' + encodeURIComponent((tEl.value || '12:00').slice(0, 5)))
        .then(function (r) { return r.json(); })
        .then(function (j) {
          if (mine !== seq || !j || !j.ok) return;
          var svg = wheel();
          if (!svg) return;
          clear();
          // Before the bodygraph, never after it: the hub is composited last
          // in the wheel and is what covers the chart's own spokes. A layer
          // appended at the end draws straight over it.
          var hub = svg.querySelector('g[filter*="bodygraph-shadow"]');
          if (hub) hub.insertAdjacentHTML('beforebegin', j.layer);
          else svg.insertAdjacentHTML('beforeend', j.layer);
        })
        .catch(function () { /* the wheel simply stays as it was */ });
    };
  })();

  // stats tab
  (function () {
    // Chiron and Lilith stay out of every count; their switches still show and hide
    // them on the chart. Kaycee, 2026-09-14: "they should be off by default and
    // shouldn't show up on stats".
    var L = DATA.gateLib || {};

    // The provider names three bodies differently on its astrology endpoint
    // than the sky endpoint does, so the two are joined on the id both agree
    // on rather than on the name.
    var ASTRO_PID = { True_Node: 'north-node', Mean_Node: 'south-node', Mean_Lilith: 'lilith' };
    var pidOf = function (n) { return String(n).toLowerCase().replace(/[_\s]+/g, '-'); };

    /** The sky's activations in the same shape as the chart's own, so the
     *  counts below do not care which they are looking at. Gate and line come
     *  from the sky endpoint; the sign comes from the astrology one, which is
     *  the only place it exists. */
    var transitPlacements = function () {
      // The provider's own answer where we have it, because it is cast from
      // the exact degree. The gate library's per-line sign otherwise, which is
      // the same mapping the chart's own placements use.
      var signBy = {};
      (window.__transitSet || []).forEach(function (a) {
        signBy[ASTRO_PID[a.name] || pidOf(a.name)] = a.sign;
      });
      return (window.__skyPositions || []).map(function (sp) {
        var pid = pidOf(sp.planet);
        var lib = L[sp.gate] || {};
        return { side: 'transit', planet: sp.planet, pid: pid, core: true,
          gate: sp.gate, line: sp.line,
          sign: signBy[pid] || (lib.signs || [])[sp.line - 1] || '',
          onBoundary: !!(lib.bdry || [])[sp.line - 1] };
      }).filter(function (x) {
        // Chiron and Lilith stay out of every count, the same as the chart's.
        return x.pid !== 'chiron' && x.pid !== 'lilith' &&
          !document.body.classList.contains('off-p-' + x.pid);
      });
    };

    /** What is actually on the stage. Kaycee, 2026-10-05: "I want it to be
     *  reflective of what's actually on the stage across all views." The tab
     *  used to be built once from the chart's own activations and never looked
     *  again, so under a transit it was counting the wrong chart entirely. */
    var onStage = function () {
      var b = document.body;
      var mine = (DATA.placements || []).filter(function (x) {
        if (x.core === false) return false;
        if (b.classList.contains('off-p-' + x.pid)) return false;
        if (b.classList.contains('off-s-personality') && x.side === 'personality') return false;
        if (b.classList.contains('off-s-design') && x.side === 'design') return false;
        return true;
      });
      if (!b.classList.contains('mod-transit')) return mine;
      // Transit Only puts nobody's chart on the stage, only the sky.
      var sel = document.getElementById('trAgainst');
      return ((sel && sel.value) ? mine : []).concat(transitPlacements());
    };

    if (!window.__skyPositions) {
      window.__skyPositions = (DATA.sky && DATA.sky.positions) || [];
    }

    function renderStats(P) {
    var tally = function (keyFn) {
      var o = {};
      P.forEach(function (p) { var k = keyFn(p); if (k) o[k] = (o[k] || 0) + 1; });
      return o;
    };
    // each row remembers which placements it counts, so hovering it can light
    // them on the chart and in the columns
    var table = function (title, rows, kind) {
      var max = Math.max.apply(null, rows.map(function (r) { return r[1]; }).concat([1]));
      // what each category counts, in plain terms, on the heading itself
      var NOTE = {
        group: 'Every activation sorted by the circuit its gate belongs to. Individual keeps mutation, Tribal keeps support and bargain, Collective keeps sharing. Integration is the small group that serves survival of the self.',
        center: 'Every activation sorted by the center its gate sits in. All nine are listed. A center showing zero has no activations at all, which is as much a fact about the design as a full one.',
        sign: 'Every activation placed in the zodiac, grouped by element and heaviest first. The mandala and the zodiac are the same wheel, so each gate and line falls at an exact degree of a sign.'
      };
      var note = NOTE[kind] || '';
      return '<details class="drop k-' + kind + '"><summary' +
        (note ? ' data-help="' + esc(note) + '" data-help-label="' + esc(title) + '"' : '') +
        '>' + title + '</summary>' + rows.map(function (r) {
        var pl = (r[2] || []).map(function (p) { return p.side + ':' + p.pid; }).join(',');
        // One bar per row with the sides as segments, the same treatment the
        // Elements and Modes bars already use. Kaycee, 2026-10-05: "Can we
        // give all of the tally bars the same personality/design treatment we
        // gave the astrology specific ones? It's helpful to see the
        // design/personality spread visually." A transit on the stage is a
        // third segment, in the teal it is drawn in everywhere else.
        var c = { personality: 0, design: 0, transit: 0 };
        (r[2] || []).forEach(function (x) {
          if (c[x.side] !== undefined) c[x.side]++;
        });
        var wide = function (n) { return Math.round((n / max) * 100); };
        var segs = '';
        if (c.personality) segs += '<div class="fill pfill" style="width:' + wide(c.personality) + '%"></div>';
        if (c.design) segs += '<div class="fill dfill" style="width:' + wide(c.design) + '%"></div>';
        if (c.transit) segs += '<div class="fill tfill" style="width:' + wide(c.transit) + '%"></div>';
        if (!segs) segs = '<div class="fill" style="width:0%"></div>';
        return '<div class="bar split' + (r[3] ? ' ' + r[3] : '') + '" data-kind="' + kind +
          '" data-key="' + esc(r[0]) + '" data-pl="' + pl + '">' +
          '<i>' + esc(r[0]) + '</i><div class="track">' + segs +
          '</div><b>' + r[1] + '</b></div>';
      }).join('') + '</details>';
    };
    var pick = function (fn) { return P.filter(fn); };
    // The circuit of the channel this gate completes on this chart, if it does.
    var formedCircuit = function (gate) {
      var live = (DATA.client && DATA.client.defined) || [];
      var hit = (DATA.channels || []).filter(function (c) {
        return (c.srcGate === gate || c.tgtGate === gate) && live.indexOf(c.key) > -1;
      })[0];
      return hit ? hit.circuitName : null;
    };
    var lineRows = [1, 2, 3, 4, 5, 6].map(function (n) {
      var list = pick(function (p) { return p.line === n; });
      return ['Line ' + n, list.length, list];
    });

    // Kaycee's rule, 2026-09-07: an activation belongs to the circuit of the
    // channel it actually forms. Gates 10, 34 and 57 sit in Integration channels
    // and in Individual ones, so which it is depends on what completes. A gate
    // hanging on its own keeps the circuit its own gate page names.
    var group = function (p) {
      var formed = formedCircuit(p.gate);
      var c = formed || (L[p.gate] || {}).circuit || '';
      if (!c) return '';
      return c.split(':')[0].trim();
    };
    var groupRows = ['Individual', 'Collective', 'Tribal', 'Integration'].map(function (g) {
      var list = pick(function (p) { return group(p) === g; });
      return [g, list.length, list];
    });

    var byCenter = tally(function (p) { return (L[p.gate] || {}).center; });
    // All nine, including any centre carrying nothing. A centre with no
    // activations is a fact about the chart, not an absence of data.
    // the chart's own centre names, so "G / Identity" and "Ego / Heart" are not
    // duplicated by a hardcoded "G" and "Heart" sitting at zero beside them
    var ALL_CENTERS = (DATA.centers || []).map(function (c) { return c.name; });
    var centerKeys = ALL_CENTERS.slice();
    Object.keys(byCenter).forEach(function (k) { if (centerKeys.indexOf(k) < 0) centerKeys.push(k); });
    var centerRows = centerKeys.sort(function (a, b) { return (byCenter[b] || 0) - (byCenter[a] || 0); })
      .map(function (k) {
        return [k, byCenter[k] || 0, pick(function (p) { return (L[p.gate] || {}).center === k; })];
      });

    var byGate = {};
    P.forEach(function (p) { (byGate[p.gate] = byGate[p.gate] || []).push(p); });
    var rep = Object.keys(byGate).filter(function (g) { return byGate[g].length > 1; })
      .sort(function (a, b) { return byGate[b].length - byGate[a].length || a - b; });
    var repHtml = '<details class="drop"><summary>Replicated Gates</summary>' + (rep.length
      ? rep.map(function (g) {
          var list = byGate[g].map(function (p) {
            return (p.side === 'design' ? 'D' : 'P') + ' ' + p.planet + ' ' + p.gate + '.' + p.line;
          }).join(', ');
          return '<div class="cyc" data-gate="' + g + '"><b>Gate ' + g + ' &times; ' + byGate[g].length + '</b>' +
            '<span>' + esc(list) + '</span></div>';
        }).join('')
      : '<div class="line"><span>No gate is activated more than once.</span></div>') + '</details>';

    // Activations by sign: the wheel is fixed against the ecliptic, so every
    // placement already names a longitude and therefore a sign. Ordered round
    // the zodiac rather than by count, because that is the order she reads it in.
    // Sign is where the planet actually is. Whole numbers, no splitting.
    var ELEMENTS = [
      ['Air', ['Gemini', 'Libra', 'Aquarius']],
      ['Earth', ['Taurus', 'Virgo', 'Capricorn']],
      ['Fire', ['Aries', 'Leo', 'Sagittarius']],
      ['Water', ['Cancer', 'Scorpio', 'Pisces']]
    ];
    // U+FE0E, the text variation selector. Without it the zodiac characters
    // render as colour emoji badges, the same thing that happened on the wheel.
    var glyphOf = {};
    (DATA.zodiac || []).forEach(function (z) { glyphOf[z.name] = z.glyph + '\uFE0E'; });
    // Grouped by element, because the balance between the four is what gets read
    // first and counting it by hand off twelve rows is a chore. An element with
    // nothing in it is kept: a missing element says as much as a full one.
    var signRows = [];
    ELEMENTS.forEach(function (e) {
      var inEl = pick(function (p) { return e[1].indexOf(p.sign) > -1; });
      signRows.push([e[0], inEl.length, inEl, 'grp']);
      // every sign, heaviest first inside its element; a sign with nothing in it
      // is as much a fact about the chart as one that is full
      e[1].map(function (name) {
        return [name, pick(function (p) { return p.sign === name; })];
      }).sort(function (a, b) { return b[1].length - a[1].length; })
        .forEach(function (r) {
          signRows.push([(glyphOf[r[0]] || '') + '  ' + r[0], r[1].length, r[1], 'sub']);
        });
    });

    var conj = [];
    ['personality', 'design'].forEach(function (side) {
      var bySideGate = {};
      P.filter(function (p) { return p.side === side; }).forEach(function (p) {
        (bySideGate[p.gate] = bySideGate[p.gate] || []).push(p);
      });
      Object.keys(bySideGate).forEach(function (g) {
        if (bySideGate[g].length > 1) conj.push({ side: side, gate: +g, list: bySideGate[g] });
      });
    });
    conj.sort(function (a, b) { return b.list.length - a.list.length || a.gate - b.gate; });
    var conjHtml = '<details class="drop"><summary>Conjunctions</summary>' + (conj.length
      ? conj.map(function (c) {
          var who = c.list.map(function (p) { return p.planet + ' ' + p.gate + '.' + p.line; }).join(', ');
          var pl = c.list.map(function (p) { return p.side + ':' + p.pid; }).join(',');
          return '<div class="cyc" data-gate="' + c.gate + '" data-pl="' + pl + '" data-kind="conj" ' +
            'data-key="' + (c.side === 'design' ? 'Design' : 'Personality') + ' Gate ' + c.gate + '">' +
            '<b>' + (c.side === 'design' ? 'Design' : 'Personality') + ' &middot; Gate ' + c.gate +
            ' &times; ' + c.list.length + '</b><span>' + esc(who) + '</span></div>';
        }).join('')
      : '<div class="line"><span>No two planets share a gate on the same side.</span></div>') + '</details>';

    // Every count on this tab comes from the cast, so on a chart whose birth
    // time is a guess they are true of that hour and no other. Kaycee,
    // 2026-09-12: "do you think we should add a line to the effect of
    // Applicable for (ChartCastTime) Only?"
    var castOnly = '';
    var TW = DATA.client && DATA.client.time;
    if (TW && TW.window) {
      castOnly = '<p class="castonly">Applicable for ' + esc(clock12(TW.window.castFor)) + ' Only</p>';
    }
    document.getElementById('tab-stats').innerHTML = castOnly +
      table('Activations by Line', lineRows, 'line') +
      table('Activations by Circuit', groupRows, 'group') +
      table('Activations by Center', centerRows, 'center') +
      table('Activations by Astrological Sign', signRows, 'sign') +
      repHtml +
      conjHtml;
    }

    renderStats(onStage());
    window.__renderStats = function () {
      // On a connection the stage is two people, so the counts are theirs and
      // the bars are split by person. relStats draws exactly that and was
      // being painted over by the single-chart renderer running after it,
      // which is why the Stats tab showed one chart's 52 in two colours that
      // happen to be the same two. Kaycee, 2026-10-08: "the Home Dates and
      // Stats panels in relationship view... should be representative of
      // what's actually on the chart."
      if (document.body.classList.contains('mod-relation') && DATA.connection) {
        relStats(DATA.connection);
        return;
      }
      renderStats(onStage());
    };

    document.getElementById('tab-stats').addEventListener('click', function (e) {
      var el = e.target.closest ? e.target.closest('[data-gate]') : null;
      if (!el) return;
      var g = +el.dataset.gate;
      // a conjunction opens what the Planetary Overview wrote about it. The gate
      // library is the fallback for charts whose Planetary has no such chapter.
      if (el.dataset.kind === 'conj') {
        var ct = (DATA.conjunctionText || {})[g];
        if (ct) {
          openCard(el, '<h3>' + esc(el.dataset.key || ('Gate ' + g)) + '</h3>' +
              ct.split(String.fromCharCode(10, 10)).map(function (para) {
              return para.charAt(0) === '\u00a7'
                ? '<h4>' + esc(para.slice(1)) + '</h4>'
                : '<p>' + esc(para) + '</p>';
            }).join(''), null, g);
          return;
        }
      }
      openCard(el, gateLibHtml(g), null, g);
    });

    var statTip = function (el, e) {
      var pairedAlready = false;
      var keys = (el.dataset.pl || '').split(',').filter(Boolean);
      var list = keys.map(function (k) { return placeBy[k.split(':')[0] + '|' + k.split(':')[1]]; })
        .filter(Boolean);
      var gates = list.map(function (p) { return p.gate; });
      litGate(gates);
      markRowsFor(list);
      var head = el.dataset.key, sub = '', familyCard = '', centerHead = '';
      if (el.dataset.kind === 'line') {
        var n = String(el.dataset.key).split(' ')[1];
        head = 'Line ' + n + ': ' + ((DATA.lineNames || {})[n] || '');
        // her HD Profile Lines Delphi Basic for that line
        sub = esc(((DATA.basicLib || {}).profile_line || {})[n] || '');
      } else if (el.dataset.kind === 'group' || el.dataset.kind === 'circuit') {
        // A family has no row of its own in HD Circuits (Integration aside), so
        // it speaks through its circuits: each one's count on hover, each one's
        // Delphi Basic on the pinned card. Kaycee, 2026-09-13: "still no
        // descriptions on the circuit stats page".
        var fam = (DATA.circuits || []).filter(function (c) { return c.group === el.dataset.key; });
        if (fam.length > 1) {
          var subOf = function (p) {
            return (typeof formedCircuit === 'function' && formedCircuit(p.gate)) || ((DATA.gateLib || {})[p.gate] || {}).circuit || '';
          };
          var fr = fam.map(function (c) {
            var n = list.filter(function (p) { return String(subOf(p)).trim() === String(c.name).trim(); }).length;
            return { name: c.name, short: c.name.replace(/^[^:]+:\s*/, ''), n: n,
              text: (DATA.tagInfo || {})[String(c.name).trim().toLowerCase()] || '' };
          });
          var famText = (DATA.groupInfo || {})[el.dataset.key] || '';
          sub = (famText ? esc(famText) + '<br>' : '') +
            fr.map(function (r) { return esc(r.short) + ' ' + r.n; }).join(' &middot; ');
          familyCard = '<b>' + esc(el.dataset.key) + '</b>' +
            (famText ? '<div class="vdesc" style="margin-bottom:6px">' + esc(famText) + '</div>' : '') +
            fr.map(function (r) {
            return '<div class="vcard-row"><div class="vcomp"><span class="vk">' + esc(r.short) +
              '</span><span class="vv">' + r.n + '</span></div>' +
              (r.text ? '<div class="vdesc">' + esc(r.text) + '</div>' : '') + '</div>';
          }).join('');
        } else {
          sub = esc((DATA.groupInfo || {})[el.dataset.key] ||
            (DATA.tagInfo || {})[String(el.dataset.key).trim().toLowerCase()] || '');
        }
      } else if (el.dataset.kind === 'center') {
        var c = DATA.centers.filter(function (x) { return x.name === el.dataset.key; })[0];
        // The state label is this client's own, so it is left off a bar that
        // counts two people: the centers table says who has what.
        // the same center hover as on the chart: pills, Themes, and her text for
        // its state, which is left off a pair, where each person's state differs
        if (c) {
          var ck2 = ctrByID[c.id] || c;
          var tipC = ctrTipHtml(ck2, !!el.dataset.split);
          head = '';
          // split at the end of the heading by hand: a backslash does not
          // survive this template, so no pattern here
          var cut = tipC.indexOf('</b>') + 4;
          centerHead = tipC.slice(0, cut);
          sub = tipC.slice(cut);
        }
      } else if (el.dataset.kind === 'sign' && el.className.indexOf('grp') > -1) {
        // an element is a total, so the useful breakdown is which of its three
        // signs carries the weight, not twelve planets and their degrees
        var grp = ELEMENTS.filter(function (x) { return x[0] === el.dataset.key; })[0];
        sub = grp ? grp[1].map(function (n) {
          return n + ' ' + list.filter(function (p) { return p.sign === n; }).length;
        }).join(' &middot; ') : '';
      } else if (el.dataset.kind === 'sign') {
        // gate and degree on the same line as the planet. These used to be two
        // separate lists, planets-with-degrees above a bare list of gates, which
        // left the reader matching them up by position.
        sub = list.map(function (p) {
          return (p.side === 'design' ? 'D ' : 'P ') + p.planet + ' &middot; ' +
            p.gate + '.' + p.line + ' &middot; ' + Math.floor(p.signDeg) + '\u00b0';
        }).join('<br>');
        pairedAlready = true;
      } else if (el.dataset.kind === 'conj') {
        var g0 = list.length ? list[0].gate : null;
        var GL = g0 ? (DATA.gateLib || {})[g0] : null;
        if (GL) sub = esc(GL.name) + (GL.center ? ' &middot; ' + esc(GL.center) : '');
      }
      var gl = pairedAlready ? '' : list.map(function (p) { return p.gate + '.' + p.line; }).join(', ');
      // On a pair the bar counts both of them, so the split says whose is whose.
      var split = '';
      if (el.dataset.split) {
        var s = el.dataset.split.split('|');
        split = '<span style="color:#845095">' + esc(s[0]) + ' ' + esc(s[1]) + '</span>' +
          '<span style="opacity:.45"> &middot; </span>' +
          '<span style="color:#0d9488">' + esc(s[2]) + ' ' + esc(s[3]) + '</span><br>';
      }
      var rest = split + (sub ? sub + '<br>' : '') +
        (split ? '' : (gl ? '<span style="opacity:.7">' + esc(gl) + '</span>'
            : (list.length ? '' : 'None in this chart.')));
      if (e) showTip(e, (centerHead || '<b>' + esc(head) + '</b>') + rest);
      // the pinned card says what the hover said, in card form; a circuit family
      // lists each of its circuits with its description
      return familyCard || '<b>' + esc(head) + '</b><div class="basic">' + rest + '</div>';
    };
    // a Stats row pins the same description on click. A centre row opens the
    // centre's own card, which carries the person's report when they have one.
    document.getElementById('tab-stats').addEventListener('click', function (e) {
      if (e.target.closest && e.target.closest('[data-gate]')) return;
      var el = e.target.closest ? e.target.closest('.bar, .cyc[data-pl]') : null;
      if (!el) return;
      if (el.dataset.kind === 'center') {
        var ck = DATA.centers.filter(function (x) { return x.name === el.dataset.key; })[0];
        if (ck && ctrByID[ck.id]) { openCard(el, ctrHtml(ctrByID[ck.id]), null, gatesInCenter(ck.id)); return; }
      }
      openCard(el, statTip(el, null));
    });
    document.getElementById('tab-stats').addEventListener('mousemove', function (e) {
      // the category heading explains what its table counts
      var sm = e.target.closest ? e.target.closest('summary[data-help]') : null;
      if (sm) {
        if (!pinned) { litGate(null); markRowsFor(null); }
        showTip(e, '<b>' + esc(sm.getAttribute('data-help-label')) + '</b>' +
          '<span style="opacity:.78">' + esc(sm.getAttribute('data-help')) + '</span>');
        return;
      }
      var el = e.target.closest ? e.target.closest('.bar, .cyc[data-pl]') : null;
      if (el) { statTip(el, e); return; }
      var g = e.target.closest ? e.target.closest('[data-gate]') : null;
      if (g) return;
      if (!pinned) { litGate(null); markRowsFor(null); }
      tip.hidden = true;
    });
    document.getElementById('tab-stats').addEventListener('mouseleave', function () {
      if (!pinned) { litGate(null); markRowsFor(null); }
      tip.hidden = true;
    });
  })();

  // the channel list drives the chart like anything else
  var cl = document.getElementById('chanlist');
  cl.addEventListener('click', function (e) {
    var el = e.target.closest ? e.target.closest('.chan-item') : null;
    if (el && el.dataset.ch) {
      var lc = chByKey[el.dataset.ch];
      openCard(el, chanHtml(lc), el.dataset.ch, [lc.srcGate, lc.tgtGate]);
    }
  });
  cl.addEventListener('mousemove', function (e) {
    var el = e.target.closest ? e.target.closest('.chan-item') : null;
    if (!el || !el.dataset.ch || pinned) return;
    var c = chByKey[el.dataset.ch];
    hot(el.dataset.ch);
    litGate([c.srcGate, c.tgtGate]);
    markRowsFor((DATA.placements || []).filter(function (p) {
      return p.gate === c.srcGate || p.gate === c.tgtGate;
    }));
    showTip(e, chanTipHtml(c));
  });
  cl.addEventListener('mouseleave', function () {
    tip.hidden = true;
    if (!pinned) { hot(null); litGate(null); markRowsFor(null); }
  });
  // ── today's read ────────────────────────────────────────────────────────
  // The paragraph is quoted from Kaycee's morning report. A phrase only becomes
  // hoverable when it names something in that day's completions, so nothing is
  // guessed out of free text: a number that is not a gate in play stays plain.
  // Written without regular expressions on purpose. This script lives inside a
  // template literal, which eats single backslashes, so every escape class here
  // would silently become a literal letter.
  var SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
    'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var TODAY_LOCAL = (function () {
    var d = new Date(), p = function (n) { return (n < 10 ? '0' : '') + n; };
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
  })();
  function shortDate(iso) {
    var b = String(iso).split('-');
    return SHORT_MONTHS[+b[1] - 1] + ' ' + (+b[2]) + ', ' + b[0];
  }

  // The read is not baked into the chart any more, apart from the day it was
  // built for, which stays as an offline fallback. Everything else is fetched,
  // so this morning's words reach every chart the moment Kaycee's report runs
  // rather than waiting for all 28 to be rebuilt and republished.
  var readCache = {}, readWanted = null;
  // The baked read is a FALLBACK for when the fetch fails, not a cache entry.
  // Seeding the cache with it meant the page already "had" today's read and
  // never asked the server, so a read corrected after the chart was published
  // stayed wrong on the page forever. Joe Goodin's 702-word read kept its
  // swallowed data tables for exactly this reason after the parser was fixed.
  function chartToken() {
    var parts = location.pathname.split('/c/');
    var t = parts.length > 1 ? parts[1].split('/')[0] : '';
    return t.length === 32 ? t : '';
  }
  function fetchRead(d) {
    readWanted = d;
    if (readCache[d] !== undefined) { renderRead(readCache[d], d); return; }
    var tok = chartToken();
    // opened as a file rather than through the link: only the baked day exists
    if (!tok) { renderRead(null, d); return; }
    // Waiting, not "none written". Painting the empty state first told a client
    // their day had no reading every time the request was slow, and a cold start
    // that answered 502 left that message standing: Kaycee, 2026-09-07.
    var waitEl = document.getElementById('todayread');
    if (waitEl) waitEl.innerHTML = '<div class="noread">Loading the reading for ' +
      esc(shortDate(d)) + '\u2026</div>';
    var tries = 0;
    var ask = function () {
      tries++;
      return fetch('/api/read?token=' + tok + '&date=' + d).then(function (r) {
        if (!r.ok) throw new Error('http ' + r.status);
        return r.json();
      }).then(function (j) {
        if (!j || !j.ok) throw new Error('no read');
        if (j.entitled === false) READ_ENTITLED = false;
        readCache[d] = j.read || null;
        if (readWanted === d) renderRead(j.read || null, d);
      }).catch(function (err) {
        // A server that is waking up answers 502 for a second or two. Two more
        // goes at widening intervals, because one flaky request should never
        // read as a day Kaycee skipped.
        if (tries < 3 && readWanted === d) {
          return new Promise(function (res) { setTimeout(res, tries * 900); }).then(ask);
        }
        throw err;
      });
    };
    ask().catch(function () {
      if (readWanted !== d) return;
      // The copy baked in at publish time, used only when the server cannot be
      // reached, and only for the day it was baked for.
      if (DATA.read && DATA.read.date === d) { renderRead(DATA.read, d); return; }
      // a read that cannot be fetched is not a read that does not exist, and
      // saying so wrongly would have a client think Kaycee skipped their day
      var el = document.getElementById('todayread');
      if (el) el.innerHTML = '';
    });
  }

  /** Paint one day's read into the TODAY section. Called for the day the chart
   *  was built with, and again whenever the date picker lands on a day Kaycee
   *  has written a report for. */
  // Set by the endpoint the first time it answers: whether this chart carries
  // written readings at all, as opposed to today simply not having one.
  var READ_ENTITLED = null;
  // The read on screen now, for the survey's Send. Reads moved into
  // renderRead (c540ff2) and the survey kept asking for R, which no longer
  // existed where it runs: from 2026-08-26 Send stopped at "Sending…" on every
  // chart and no response arrived. Found 2026-11-19 when Chris Kulish tried.
  var SHOWN_READ = null;
  function renderRead(R, forDate) {
    SHOWN_READ = R || null;
    var lab0 = document.getElementById('todaylab');
    var readEl = document.getElementById('todayread');
    var listEl = document.getElementById('todaylist');
    var survey = document.getElementById('survey');
    if (!lab0) return;
    var today = TODAY_LOCAL;
    var day = (R && R.date) || forDate || today;
    // Kaycee writes one of these each morning, so a day she has not written is
    // ordinary rather than an error. The survey asks whether the read landed:
    // with no read there is nothing to answer, so it goes away.
    if (survey) survey.style.display = R ? '' : 'none';
    if (!R) {
      lab0.textContent = shortDate(day);
      // A chart that does not carry readings says nothing here. It used to sell
      // the subscription with Kaycee's name on it, on somebody else's chart.
      // Kaycee, 2026-09-13: "my name should NEVER be on other people's charts."
      readEl.innerHTML = (READ_ENTITLED === false)
        ? ''
        : '<div class="noread">No written read for this day. ' +
          "The chart above still shows that day's sky.</div>";
      listEl.innerHTML = '';
      return;
    }
    var gateOf = {}, chById = {}, chByName = {};
    R.completions.forEach(function (c) {
      gateOf[c.transitGate] = 1; gateOf[c.natalGate] = 1;
      chById[c.channel] = c.channel;
      if (c.channelName) chByName[c.channelName.toLowerCase()] = c.channel;
    });
    var isDigit = function (ch) { return ch >= '0' && ch <= '9'; };
    var isWordCh = function (ch) { return !!ch && /[A-Za-z0-9]/.test(ch); };

    var lab = lab0;
    var written = R.writtenAt ? new Date(R.writtenAt) : null;
    lab.textContent = (R.date === today ? 'TODAY · ' : '') + shortDate(R.date) +
      (written ? ' · read written ' + written.toISOString().slice(11, 16) + ' UTC' : '');

    // one pass over the text, wrapping gate numbers and channel ids
    var src = R.paragraph, out = '', i = 0;
    while (i < src.length) {
      var ch = src[i];
      if (isDigit(ch)) {
        var j = i; while (j < src.length && isDigit(src[j])) j++;
        var num = src.slice(i, j);
        // "12-22" style channel id
        if (src[j] === '-' && isDigit(src[j + 1] || '')) {
          var k = j + 1; while (k < src.length && isDigit(src[k])) k++;
          var pair = src.slice(i, k);
          if (chById[pair]) {
            out += '<span class="rref" data-ch="' + pair + '">' + pair + '</span>';
            i = k; continue;
          }
        }
        if (gateOf[+num] && !isWordCh(src[j])) {
          out += '<span class="rref" data-gate="' + num + '">' + num + '</span>';
          i = j; continue;
        }
        out += esc(num); i = j; continue;
      }
      out += esc(ch); i++;
    }

    // channel names, matched literally: they are plain words like "Mating"
    Object.keys(chByName).forEach(function (name) {
      var key = chByName[name], lower = out.toLowerCase(), at = 0, acc = '';
      while (true) {
        var p = lower.indexOf(name, at);
        if (p < 0) { acc += out.slice(at); break; }
        var before = p === 0 ? ' ' : out[p - 1], after = out[p + name.length] || ' ';
        var inTag = out.lastIndexOf('<', p) > out.lastIndexOf('>', p);
        if (!isWordCh(before) && !isWordCh(after) && !inTag) {
          acc += out.slice(at, p) + '<span class="rref" data-ch="' + key + '">' +
            out.slice(p, p + name.length) + '</span>';
        } else {
          acc += out.slice(at, p + name.length);
        }
        at = p + name.length;
      }
      out = acc;
    });
    readEl.innerHTML = out;

    listEl.innerHTML = R.completions.map(function (c) {
      return '<div class="cmp" data-ch="' + c.channel + '" data-gate="' + c.transitGate + '">' +
        '<b>' + esc(c.planet) + '</b> in ' + c.transitGate +
        ' completes <b>' + esc(c.channel) + '</b> ' + esc(c.channelName) +
        ' with their ' + c.natalGate +
        (c.bridges ? ' <span class="brdg">bridges the split</span>' : '') +
        (c.center ? ' · ' + esc(c.center) : '') +
        ' [' + esc(c.duration) + ']</div>';
    }).join('');
  }

  if (DATA.sky) {
    renderRead(DATA.read, TODAY_LOCAL);

    // hovering the prose or a completion lights exactly what the rest of the
    // panel lights, so the read and the chart behave as one object
    var liveRef = function (el) {
      if (!el) { hot(null); litGate(null); markRowsFor(null); return; }
      var chk = el.dataset.ch, g = el.dataset.gate;
      var c = chk ? chByKey[chk] : null;
      if (c) { hot(chk); litGate([c.srcGate, c.tgtGate]); }
      else if (g) { hot(null); litGate(+g); }
      markRowsFor((DATA.placements || []).filter(function (p) {
        return c ? (p.gate === c.srcGate || p.gate === c.tgtGate) : p.gate === +g;
      }));
    };
    var sec = document.getElementById('todaysec');
    sec.addEventListener('mousemove', function (e) {
      var el = e.target.closest ? e.target.closest('.rref, .cmp') : null;
      if (!pinned) liveRef(el);
    });
    sec.addEventListener('mouseleave', function () { if (!pinned) liveRef(null); });

    // ── the survey ────────────────────────────────────────────────────────
    var picked = null;
    var msg = document.getElementById('qmsg');
    [].forEach.call(document.querySelectorAll('.qbtn'), function (b) {
      b.onclick = function () {
        picked = b.dataset.a;
        [].forEach.call(document.querySelectorAll('.qbtn'), function (o) {
          o.classList.toggle('on', o === b);
        });
      };
    });
    document.getElementById('qgo').onclick = function () {
      if (!picked) { msg.textContent = 'Pick one first.'; return; }
      var parts = location.pathname.split('/c/');
      var tok = parts.length > 1 ? parts[1].split('/')[0] : '';
      if (tok.length !== 32) { msg.textContent = 'Only works on your shared link.'; return; }
      msg.textContent = 'Sending…';
      fetch('/api/chart-feedback', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          token: tok, answer: picked, readDate: (SHOWN_READ && SHOWN_READ.date) || TODAY_LOCAL,
          comment: document.getElementById('qnote').value,
        }),
      }).then(function (r) { return r.json(); }).then(function (j) {
        if (j && j.ok) { msg.textContent = ''; document.getElementById('survey').classList.add('sent'); }
        else { msg.textContent = 'That did not send, sorry.'; }
      }).catch(function () { msg.textContent = 'That did not send, sorry.'; });
    };
  }

  document.getElementById('siderow').hidden = false;
  document.getElementById('modsec').hidden = false;
  document.getElementById('modrow').hidden = false;
  document.getElementById('viewsec').hidden = false;
  document.getElementById('viewrow').hidden = false;
  // ── the date and time picker ──────────────────────────────────────────────
  // The chart is a baked file, so moving to another moment cannot re-render it
  // on the server. Instead the page asks for that moment's sky and repaints the
  // transit canvas in place: legs, discs, gate numbers, centres and the transit
  // column. The words that go with a day are baked in rather than fetched,
  // because they come out of Kaycee's own morning reports.
  //
  // Date AND time, because the Moon changes line several times a day and a
  // client who knows when something happened wants the sky at that hour, not at
  // an anchor hour someone else picked. The fields are the viewer's own local
  // clock, labelled with their zone; the instant is converted to UTC before it
  // is asked for, so the server never has to reason about anybody's timezone.
  //
  // The pills are the client's own cycle dates, read straight off their
  // Foundation report's timeline, so looking ahead to a Saturn return is one
  // click rather than arithmetic.
  (function () {
    var sec = document.getElementById('datesec');
    if (!sec || !DATA.sky) return;
    var dfield = document.getElementById('dfield');
    var tfield = document.getElementById('tfield');
    var nowBtn = document.getElementById('dtoday');
    var natal = {};
    (DATA.natalGates || []).forEach(function (g) { natal[g] = 1; });
    var UP = String.fromCharCode(0x25B2), DOWN = String.fromCharCode(0x25BC);
    var INK = '#2b2b33', DIM = '#6b6790';
    var MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july',
      'august', 'september', 'october', 'november', 'december'];

    function pad(n) { return (n < 10 ? '0' : '') + n; }
    function localDate(d) {
      return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
    }
    function localTime(d) { return pad(d.getHours()) + ':' + pad(d.getMinutes()); }
    // a local wall clock reading, back to the instant it names
    function instant(ymd, hm) {
      var a = ymd.split('-'), b = hm.split(':');
      return new Date(+a[0], +a[1] - 1, +a[2], +b[0], +b[1], 0, 0);
    }
    function clock12(hm) {
      var b = hm.split(':'), h = +b[0], ap = h < 12 ? 'AM' : 'PM';
      h = h % 12; if (h === 0) h = 12;
      return h + ':' + b[1] + ' ' + ap;
    }
    // "January 26, 2015" out of the report, without a regular expression: this
    // script lives in a template literal that eats the backslashes one needs.
    function fromLongDate(txt) {
      if (!txt) return null;
      var bits = String(txt).replace(',', ' ').split(' ').filter(Boolean);
      if (bits.length < 3) return null;
      var mi = MONTHS.indexOf(bits[0].toLowerCase());
      var day = parseInt(bits[1], 10), year = parseInt(bits[2], 10);
      if (mi < 0 || !day || !year) return null;
      return year + '-' + pad(mi + 1) + '-' + pad(day);
    }
    var TZ = (function () {
      try {
        var parts = new Intl.DateTimeFormat(undefined, { timeZoneName: 'short' })
          .formatToParts(new Date());
        for (var i = 0; i < parts.length; i++) {
          if (parts[i].type === 'timeZoneName') return parts[i].value;
        }
      } catch (e) { /* older browser: the zone label is a nicety, not the data */ }
      return '';
    })();
    if (TZ) tfield.title = 'Your local time (' + TZ + ')';

    // the moment the file was built, as the viewer's own clock reads it
    var baked = new Date(DATA.sky.date + 'T' + DATA.sky.time + ':00Z');
    var curD = localDate(baked), curT = localTime(baked);
    var cache = {};
    cache[DATA.sky.date + 'T' + DATA.sky.time] = DATA.sky.positions;

    // ── the cycle pills are gone, and should not come back like this ─────────
    //
    // They jumped the transit view to a cycle's date and kept whatever time of
    // day the picker happened to be on, so the chart they drew was that date at
    // an arbitrary hour rather than the moment of the return. Kaycee compared
    // her Uranus Opposition here against Maia Mechanics on 2026-09-12: Maia has
    // the cycle at 20:48 UTC, this drew 7:07 PM local, and the two are not the
    // same sky.
    //
    // The hour matters more than it looks. She put it plainly: "The line on the
    // sun/earth placements is incredibly important as it's a profile that sets
    // the tone for the cycle." A line is a hundred minutes of solar travel, so
    // an arbitrary hour can hand somebody the wrong profile for their cycle.
    //
    // A return chart also needs its own design side, about 88 solar degrees
    // before the return, exactly as a birth chart does. A transit view has no
    // such thing, which is why this was never the right home for it.
    //
    // The dates themselves are sound and stay on the Dates tab: computed from
    // Swiss Ephemeris data, every one matching the reference to the minute,
    // retrograde passes included. What is missing is a way to draw the return
    // itself, and that is its own piece of work. Kaycee: "We don't have to
    // tackle it now, but we should remove the inaccurate pills."

    // The moment, written wherever the chart shows it: the transit column's
    // clock, and the heading that stands in for a name under Transit Only.
    // This used to live inside repaint, which only runs when the date changes,
    // so opening on Transit left the heading blank and the clock on the
    // reader's own zone.
    function stampMoment() {
      var plEl = document.getElementById('trPlace');
      var where = (plEl && plEl.value.trim()) || 'UTC';
      var onTransit = body.classList.contains('mod-transit');
      [].forEach.call(document.querySelectorAll('.tname'), function (e) {
        e.textContent = shortDate(curD) + '  \u00b7  ' + clock12(curT) + '  \u00b7  ' + where;
      });
      [].forEach.call(document.querySelectorAll('.ttime'), function (e) {
        e.textContent = clock12(curT) + (onTransit ? ' ' + where : (TZ ? ' ' + TZ : ''));
      });
    }
    window.__stampMoment = stampMoment;

    // ── painting one moment onto the chart ───────────────────────────────────
    function repaint(d, t, positions) {
      // The World draws its transit lines for this moment too.
      document.dispatchEvent(new CustomEvent('delphi:transit', { detail: { iso: instant(d, t).toISOString() } }));
      // The stats count whatever is on the stage, and this is the sky that is
      // on it. Kept on the window so the stats tab can read it without this
      // function knowing anything about the stats.
      window.__skyPositions = positions;
      if (window.__renderStats) window.__renderStats();
      if (body.classList.contains('mod-transit')) {
        if (window.__drawTransitTimes) window.__drawTransitTimes();
        if (window.__drawTransitMandala) window.__drawTransitMandala(true);
        // A new sky changes which gates are lit, so the hub's bodygraph and
        // its defined centres are worked out again from it.
        if (typeof relight === 'function') relight();
      }
      var lit = {};
      positions.forEach(function (p) { lit[p.gate] = 1; });

      // the sky's own gates: charcoal when the transit is there, empty when not
      // The hub's bodygraph carries the same tags now, so the same sky paints
      // both and The Wheel shows all thirteen rather than the three Kaycee
      // happens to carry.
      [].forEach.call(document.querySelectorAll(
        'svg.canvas.transit .tleg, svg.canvas.transit .tdisc, .mandala .tleg, .mandala .tdisc'),
        function (el) {
          el.setAttribute('fill', lit[el.dataset.gate] ? CLIENT_TINT_JS : 'none');
        });
      // and the gates the client carries too: the half that belongs to the sky
      // takes the sky's ink on a day the sky is there, and the client's own
      // colour on a day it is not. Without this a gate they both carry could
      // only ever read two-toned for the minute the chart was built.
      SKY_LIT = lit;
      [].forEach.call(document.querySelectorAll('svg.canvas.transit .pleg[data-sky]'),
        function (el) {
          el.setAttribute('fill', lit[el.dataset.gate] ? CLIENT_TINT_JS
            : (el.dataset.fill === 'red' ? DESIGN_RED_JS : INK));
        });
      // a number is only white while there is a disc under it to sit on
      [].forEach.call(document.querySelectorAll('svg.canvas.transit .pnum[data-gate]'), function (n) {
        var g = n.dataset.gate;
        if (natal[g]) return;
        var on = !!lit[g];
        n.classList.toggle('on-disc', on);
        n.setAttribute('fill', on ? '#ffffff' : DIM);
      });

      // a center a transit has just defined has to read as defined, and a
      // centre that was only defined a moment ago has to open again
      var have = {};
      Object.keys(natal).forEach(function (g) { have[g] = 1; });
      Object.keys(lit).forEach(function (g) { have[g] = 1; });
      var def = {};
      (DATA.channels || []).forEach(function (c) {
        if (have[c.srcGate] && have[c.tgtGate]) { def[c.cFrom] = 1; def[c.cTo] = 1; }
      });
      [].forEach.call(document.querySelectorAll('svg.canvas.transit .cshape'), function (el) {
        var open = el.getAttribute('data-openfill'), on = el.getAttribute('data-litfill');
        if (open == null) return;
        el.setAttribute('fill', def[el.dataset.center] ? on : open);
      });

      // the transit column, row by row, so the eye can still run across
      var byP = {};
      positions.forEach(function (p) { byP[p.planet] = p; });
      [].forEach.call(document.querySelectorAll('.trow'), function (r) {
        var p = byP[r.dataset.planet];
        if (!p) return;
        r.dataset.gate = p.gate;
        r.dataset.line = p.line;
      });
      [].forEach.call(document.querySelectorAll('.tgl'), function (t) {
        var p = byP[t.dataset.planet];
        if (p) t.textContent = p.gate + '.' + p.line;
      });
      [].forEach.call(document.querySelectorAll('.tfx'), function (t) {
        var p = byP[t.dataset.planet];
        if (p) t.textContent = p.fixingState === 'Exalted' ? UP : p.fixingState === 'Detriment' ? DOWN : '';
      });
      [].forEach.call(document.querySelectorAll('.tdate'), function (e) { e.textContent = shortDate(d); });
      stampMoment();
      // and the words, which belong to the calendar day rather than the hour
      fetchRead(d);
    }

    // ── moving between moments ───────────────────────────────────────────────
    function go(d, t) {
      if (busyFlag || !d || !t || (d === curD && t === curT)) return;
      curD = d; curT = t;
      dfield.value = d;
      tfield.value = t;
      var iso = instant(d, t).toISOString();
      var utcD = iso.slice(0, 10), utcT = iso.slice(11, 16), key = utcD + 'T' + utcT;
      if (cache[key]) { repaint(d, t, cache[key]); litGate(null); return; }
      busyFlag = true;
      sec.classList.add('loading');
      fetch('/api/sky?date=' + utcD + '&time=' + utcT).then(function (r) { return r.json(); }).then(function (j) {
        if (!j || !j.ok) throw new Error(j && j.error ? j.error : 'no sky');
        // A server that has not learned about the time parameter answers for
        // its own anchor hour and says nothing about it, which would put the
        // wrong sky on the chart under the right clock. Make it say which
        // moment it actually cast, and refuse anything else.
        if (j.time !== utcT || j.date !== utcD) throw new Error('server sent a different moment');
        cache[key] = j.positions;
        if (curD === d && curT === t) { repaint(d, t, j.positions); litGate(null); }
      }).catch(function () {
        // loud rather than a chart that quietly shows the wrong moment
        document.getElementById('todaylab').textContent = shortDate(d);
        var read = document.getElementById('todayread');
        if (read) read.innerHTML = '';
        document.getElementById('todaylist').innerHTML = '';
      }).then(function () {
        busyFlag = false;
        sec.classList.remove('loading');
      });
    }
    var busyFlag = false;

    function shiftDay(days) {
      var d = instant(curD, curT);
      d.setDate(d.getDate() + days);
      go(localDate(d), localTime(d));
    }

    dfield.value = curD;
    tfield.value = curT;
    nowBtn.classList.add('show');
    fetchRead(curD);

    // A baked file opens on the moment it was BUILT, which is the moment it
    // stopped being now. Kaycee opened her chart the next morning and got the
    // previous evening's sky and the previous day's read, both correct for the
    // date the page thought it was on and both wrong for her. So if the build
    // moment is not still roughly now, move to now before anyone reads it.
    var STALE_MS = 45 * 60 * 1000;
    var nowStamp = new Date();
    if (Math.abs(nowStamp.getTime() - baked.getTime()) > STALE_MS) {
      go(localDate(nowStamp), localTime(nowStamp));
    }
    stampMoment();
    dfield.addEventListener('change', function () { if (dfield.value) go(dfield.value, curT); });
    tfield.addEventListener('change', function () { if (tfield.value) go(curD, tfield.value.slice(0, 5)); });
    document.getElementById('dprev').addEventListener('click', function () { shiftDay(-1); });
    document.getElementById('dnext').addEventListener('click', function () { shiftDay(1); });
    nowBtn.addEventListener('click', function () {
      var n = new Date();
      go(localDate(n), localTime(n));
    });
  })();

  document.getElementById('actrow').hidden = false;
  document.title = DATA.client.name + ' - Delphi Human Design';

  // planet checkboxes drive the tables, the marks on the chart and the mandala
  document.getElementById('planets').innerHTML = DATA.planets.map(function (p) {
    return '<label class="cc' + (p.extra ? ' extra' : '') + '">' +
      '<input type="checkbox" class="pbx' + (p.extra ? ' pextra' : '') + '" data-id="' + p.id + '"' +
      (p.extra ? '' : ' checked') + '>' + p.name + '</label>';
  }).join('');
  document.getElementById('planets').addEventListener('change', function () {
    [].forEach.call(document.querySelectorAll('.pbx'), function (b) {
      body.classList.toggle('off-p-' + b.dataset.id, !b.checked);
    });
    relight();
  });
  document.getElementById('planets').dispatchEvent(new Event('change', { bubbles: true }));
  // each planet's name in the panel reads the same as its glyph anywhere else
  document.getElementById('planets').addEventListener('mousemove', function (e) {
    var lb = e.target.closest ? e.target.closest('label.cc') : null;
    if (!lb) { tip.hidden = true; return; }
    // this list sits in the dock, outside the panel, so the page's own hover
    // handler would clear the tip straight after it appears
    e.stopPropagation();
    showTip(e, planetTipHtml(lb.textContent.trim()));
  });
  document.getElementById('planets').addEventListener('mouseleave', function () { tip.hidden = true; });
  document.getElementById('planets').addEventListener('click', function (e) {
    if (e.target.closest && e.target.closest('input')) return;
    var lb = e.target.closest ? e.target.closest('label.cc') : null;
    if (!lb || !planetBasic(lb.textContent.trim())) return;
    // the name pins its description; the tick box alone switches the planet
    e.preventDefault();
    e.stopPropagation();
    openCard(lb, planetCardHtml(lb.textContent.trim()));
  });
  // A collapsed section can hide the fact that something is switched off, so the
  // line itself says how many. Chiron and Lilith never count: they start off,
  // and a badge permanently reading "2 off" would tell nobody anything.
  var offCount = function () {
    var n = 0;
    ['sideP', 'sideD', 'defined', 'hang', 'tables'].forEach(function (id) {
      var el = document.getElementById(id);
      if (el && !el.classList.contains('on')) n++;
    });
    [].forEach.call(document.querySelectorAll('.pbx'), function (b) {
      if (!b.checked && !b.classList.contains('pextra')) n++;
    });
    var badge = document.getElementById('offcount');
    if (!badge) return;
    badge.textContent = n ? n + ' off' : '';
    badge.hidden = !n;
  };
  document.addEventListener('click', function () { setTimeout(offCount, 0); });
  document.getElementById('planets').addEventListener('change', offCount);
  offCount();

  var toggleBtn = function (id, cls) {
    var b = document.getElementById(id);
    b.onclick = function () {
      b.classList.toggle('on', !body.classList.toggle(cls));
      relight(); offCount();
      // Turning a side or a body off takes it off the stage, so the counts
      // that describe the stage have to follow it.
      if (window.__renderStats) window.__renderStats();
    };
  };
  toggleBtn('defined', 'nodefined');
  toggleBtn('hang', 'nohang');

  // ── one owner for the two side classes ────────────────────────────────────
  // Three things want a side hidden: the reader's own Personality and Design
  // buttons, the astrology view (which opens on personality alone rather than
  // meeting 26 glyphs at once), and the transit type (casting the sky over one
  // side puts the other away). All three used to write off-s-personality and
  // off-s-design straight onto the body, and the transit put them back from a
  // copy it took on the way in. The copy was taken after the astrology view had
  // already hidden design, so leaving the transit replayed a state nobody had
  // chosen, and none of them ever told the buttons. Kaycee, 2026-10-06: "If
  // cast over the design side is selected ... when I switch back to the
  // individual type the personality side is still hidden."
  // So none of them writes a class now. Each says what it wants, this works it
  // out once, and the buttons are set from the same answer, which is why they
  // can no longer disagree with the chart in front of her.
  var sides = { wantP: false, wantD: false, astro: false, cast: '', held: false };
  window.__sides = sides;
  var sidesWere = '';
  var applySides = function () {
    var offP, offD;
    if (sides.cast) {
      // The cast settles both sides by itself: the side the sky is being read
      // against is on the stage, the other is not, and over the whole chart
      // means both. It outranks the view's own habit, or the sky would be cast
      // over a side that is not being drawn.
      offP = sides.cast === 'design';
      offD = sides.cast === 'personality';
    } else {
      var astroRule = sides.astro;
      offP = sides.wantP;
      offD = sides.wantD || astroRule;
    }
    // On a connection the astrology view says which chart is being read, and
    // that is the whole answer: Personality draws the two personalities,
    // Design the two designs, Synastry all four. It outranks the view's habit
    // of opening on personality alone, which is about one person's chart.
    var av = window.__astroView;
    if (av && body.classList.contains('mod-relation') && body.classList.contains('view-astro')) {
      offP = !av.syn && av.side === 'design';
      offD = !av.syn && av.side === 'personality';
    }
    body.classList.toggle('off-s-personality', offP);
    body.classList.toggle('off-s-design', offD);
    var bp = document.getElementById('sideP'), bd = document.getElementById('sideD');
    if (bp) bp.classList.toggle('on', !offP);
    if (bd) bd.classList.toggle('on', !offD);
    // On a connection the astrology view's own two buttons mean the same
    // thing as these, so they say the same thing.
    if (body.classList.contains('mod-relation')) {
      var ap = document.getElementById('asPers'), ad = document.getElementById('asDes');
      if (ap) ap.classList.toggle('on', !offP);
      if (ad) ad.classList.toggle('on', !offD);
    }
    offCount();
    // A side coming back has to be DRAWN back. The classes alone used to be
    // enough, because nothing recomputed the drawing while the astrology
    // view's own rule was hiding design. The chart type does recompute it, so
    // leaving Relationship or Transit from the astrology view drew the
    // bodygraph without its design side, and switching back to Bodygraph only
    // lifted the class: the legs stayed as they had last been worked out.
    // Kaycee, 2026-10-08: "clicking out of the relationship type into the
    // individual type the design side is missing again."
    var now = (offP ? 'P' : '') + (offD ? 'D' : '');
    if (now !== sidesWere) {
      sidesWere = now;
      if (typeof relight === 'function') relight();
      if (window.__renderStats) window.__renderStats();
    }
  };
  window.__applySides = applySides;

  var sideBtn = function (id, which) {
    var b = document.getElementById(id);
    if (!b) return;
    b.onclick = function () {
      var hide = b.classList.contains('on');   // lit means showing, so hide it
      if (which === 'design') { sides.wantD = hide; sides.held = true; sides.astro = false; }
      else sides.wantP = hide;
      // Under a transit these buttons and the cast selector are one question
      // asked twice: casting over the design is the same as putting the
      // personality away. So a click moves the selector and the sky is recast,
      // rather than the two of them fighting over the same class.
      var sel = document.getElementById('trAgainst');
      if (sel && body.classList.contains('mod-transit')) {
        sel.value = sides.wantP ? (sides.wantD ? '' : 'design')
          : (sides.wantD ? 'personality' : 'whole');
        sel.dispatchEvent(new Event('change', { bubbles: true }));
        return;
      }
      applySides(); relight();
      // Turning a side off takes it off the stage, so the counts that describe
      // the stage have to follow it.
      if (window.__renderStats) window.__renderStats();
    };
  };
  sideBtn('sideP', 'personality');
  sideBtn('sideD', 'design');
  var setPlanets = function (on) {
    [].forEach.call(document.querySelectorAll('.pbx'), function (b) { b.checked = on; });
    document.getElementById('planets').dispatchEvent(new Event('change', { bubbles: true }));
  };
  document.getElementById('pAll').onclick = function () { setPlanets(true); };
  document.getElementById('pNone').onclick = function () { setPlanets(false); };

  // group toggles: the cross (Sun and Earth, both sides), inner, social, outer
  var GROUPS = [
    { id: 'cross', label: 'Cross', ids: ['sun', 'earth'] },
    { id: 'nodes', label: 'Nodes', ids: ['north-node', 'south-node'] },
    { id: 'inner', label: 'Inner', ids: ['moon', 'mercury', 'venus', 'mars'] },
    { id: 'outer', label: 'Outer', ids: ['jupiter', 'saturn', 'uranus', 'neptune', 'pluto'] }
  ];
  var gh = document.getElementById('pgroups');
  gh.innerHTML = GROUPS.map(function (g) {
    return '<button class="pgrp on" data-grp="' + g.id + '">' + g.label + '</button>';
  }).join('');
  gh.addEventListener('click', function (e) {
    var b = e.target.closest('.pgrp');
    if (!b) return;
    var g = GROUPS.filter(function (x) { return x.id === b.dataset.grp; })[0];
    var boxes = g.ids.map(function (id) { return document.querySelector('.pbx[data-id="' + id + '"]'); }).filter(Boolean);
    var allOn = boxes.every(function (x) { return x.checked; });
    boxes.forEach(function (x) { x.checked = !allOn; });
    b.classList.toggle('on', !allOn);
    document.getElementById('planets').dispatchEvent(new Event('change', { bubbles: true }));
  });
  // a group button reflects its planets when they are toggled individually
  document.getElementById('planets').addEventListener('change', function () {
    GROUPS.forEach(function (g) {
      var on = g.ids.some(function (id) {
        var b = document.querySelector('.pbx[data-id="' + id + '"]');
        return b && b.checked;
      });
      var btn = gh.querySelector('.pgrp[data-grp="' + g.id + '"]');
      if (btn) btn.classList.toggle('on', on);
    });
  });
  // hiding the tables also crops the canvas in, so the diagram fills the space
  var tbtn = document.getElementById('tables');
  tbtn.onclick = function () {
    var off = body.classList.toggle('notables');
    tbtn.classList.toggle('on', !off);
    [].forEach.call(document.querySelectorAll('svg.canvas'), function (sv) {
      sv.setAttribute('viewBox', off ? sv.dataset.vbCore : sv.dataset.vbWide);
    });
  };
  // The astrology wheel opens on personality alone: 26 glyphs across two rings
  // is a lot to meet at once, and Design is one click away. Restored on the way
  // out, so the bodygraph is never left with a side hidden the reader never hid,
  // and it stops managing the toggle the moment the reader uses it themselves.
  var enterAstro = function () {
    if (sides.held || sides.astro) return;
    sides.astro = true;
    applySides();
  };
  var leaveAstro = function () {
    if (!sides.astro) return;
    sides.astro = false;
    applySides();
  };
  // Synastry is the one astrology view that exists to show both sides at once,
  // so the opening-on-personality-alone rule above has to stand down for it.
  // It was not standing down, which is why a synastry chart was drawing lines
  // between a visible set and an invisible one. Kaycee, 2026-10-05: "The
  // synastry charts still aren't working."
  window.__astroBothSides = function (both) {
    if (sides.held) return;
    if (both) leaveAstro(); else enterAstro();
  };

  // Chart and view are two independent axes. The chart is whose reading this is:
  // this person alone, this person under today's sky, or this person with
  // another. The view is how it is drawn. Every view works in every chart
  // except circuits under a transit, which has no circuitry of its own.
  // ---- the Variations module --------------------------------------------
  // Kaycee, 2026-09-14/15 and 2026-09-17: every chart shows its birth day as
  // the charts it holds, one card per stretch where the reading changes, so
  // anyone can see the pattern. Cast by /api/variations the first time it is
  // opened, then kept. The card holding an exact chart's own time is marked.
  window.__variations = (function () {
    var panel = document.getElementById('varpanel');
    if (!panel) return null;
    var parts = location.pathname.split('/');
    var tok = parts[parts.length - 1];
    var list = null, loading = false;
    var FIELDS = [['type', 'Type'], ['profile', 'Profile'], ['authority', 'Authority'], ['definition', 'Definition']];
    var clock = function (hm) {
      var h = Number(hm.slice(0, 2)), hh = h % 12 === 0 ? 12 : h % 12;
      return hh + ':' + hm.slice(3, 5) + ' ' + (h < 12 ? 'AM' : 'PM');
    };
    var span = function (i) {
      var v = list[i], to = i + 1 < list.length ? list[i + 1].from : '23:59';
      return clock(v.from) + ' to ' + clock(to);
    };
    var centerName = function (c) {
      var n = String(c).split(' center').join('');
      return n.charAt(0).toUpperCase() + n.slice(1);
    };
    var differs = function (i, key) {
      if (i === 0) return false;
      var a = list[i][key], b = list[i - 1][key];
      return Array.isArray(a) ? a.slice().sort().join(',') !== b.slice().sort().join(',') : a !== b;
    };
    var fields = function (i, full) {
      var v = list[i], out = '';
      var rows = FIELDS.slice();
      if (full) rows.push(['cross', 'Incarnation Cross']);
      rows.forEach(function (f) {
        out += '<dt>' + f[1] + '</dt><dd' + (differs(i, f[0]) ? ' class="chg"' : '') + '>' + esc(v[f[0]]) + '</dd>';
      });
      out += '<dt>Channels</dt><dd' + (differs(i, 'channels') ? ' class="chg"' : '') + '>' + esc(v.channels.join(', ')) + '</dd>';
      if (full) out += '<dt>Centers</dt><dd' + (differs(i, 'centers') ? ' class="chg"' : '') + '>' + esc(v.centers.map(centerName).join(', ')) + '</dd>';
      return '<dl class="vfields">' + out + '</dl>';
    };
    var grid = function () {
      var html = '<div class="varhead">Variations</div><div class="vargrid">';
      list.forEach(function (v, i) {
        html += '<button class="varcard' + (v.yours ? ' yours' : '') + '" data-i="' + i + '">' +
          '<div class="vtime">' + span(i) + '</div>' +
          (v.yours ? '<div class="vyours">Your chart</div>' : '') +
          '<div class="vbody">' + v.svg + '</div>' + fields(i, false) + '</button>';
      });
      panel.innerHTML = html + '</div>';
      giveMetaBack();
      [].forEach.call(panel.querySelectorAll('.varcard'), function (b) {
        b.onclick = function () { open(Number(b.getAttribute('data-i'))); };
      });
      panel.scrollTop = 0;
    };
    var GLYPH = DATA.planetGlyphs || {};
    // Uranus is drawn, not typed: the chart has always drawn it by hand because
    // the character is missing from the face. Same drawing here, at text size,
    // in whatever colour the column is. Kaycee, 2026-09-20.
    var URANUS = '<svg viewBox="0 0 12 15" width="11" height="13" fill="none" stroke="currentColor" ' +
      'stroke-width="1.3" stroke-linecap="round" aria-hidden="true" style="vertical-align:-2px">' +
      '<line x1="1.6" y1="1" x2="1.6" y2="9.3"></line><line x1="10.4" y1="1" x2="10.4" y2="9.3"></line>' +
      '<line x1="1.6" y1="5.1" x2="10.4" y2="5.1"></line><line x1="6" y1="5.1" x2="6" y2="10.6"></line>' +
      '<circle cx="6" cy="12.6" r="1.6" fill="currentColor" stroke="none"></circle></svg>';
    var ORDER = (DATA.planetOrder || []).filter(function (p) { return p !== 'Chiron' && p !== 'Lilith'; });
    var byPlanet = function (rows) {
      var o = {};
      (rows || []).forEach(function (r) { o[r.planet] = r; });
      return o;
    };
    // A gate change and a line change are different news, so they are marked
    // differently: the gate in purple, the line underlined in gold.
    var tables = function (i) {
      var v = list[i], prev = i > 0 ? list[i - 1] : null;
      return '<div class="vtables">' + [['design', 'Design'], ['personality', 'Personality']].map(function (spec) {
        var mine = byPlanet(v[spec[0]]), was = prev ? byPlanet(prev[spec[0]]) : {};
        var rows = ORDER.map(function (name) {
          var r = mine[name];
          if (!r) return '';
          var b = was[name];
          var cls = b && b.gate !== r.gate ? 'gatechg' : (b && b.line !== r.line ? 'linechg' : '');
          var mark = name === 'Uranus' ? URANUS : (GLYPH[name] || '');
          return '<div class="vrow"><span class="vg" title="' + esc(name) + '">' + mark + '</span>' +
            '<span class="vp"><span class="' + cls + '">' + r.gate + '.' + r.line + '</span></span></div>';
        }).join('');
        return '<div class="vtable ' + spec[0] + '"><div class="vhead">' + spec[1] + '</div>' + rows + '</div>';
      }).join('') + '</div>' +
        (prev ? '<div class="vkey">' +
          '<span class="vkeyitem"><span class="gatechg">Gate</span> changed</span>' +
          '<span class="vkeyitem"><span class="linechg">Line</span> changed</span></div>' : '');
    };

    // The header block describes whoever is on the stage. A variation with a
    // different type and profile under a panel still reading the birth chart's
    // is the same mismatch as a tooltip answering out of the wrong chart.
    var metaWas = null;
    var SAYS = ['Profile', 'Type', 'Authority', 'Definition', 'Incarnation Cross'];
    var takeMeta = function (v) {
      var box = document.getElementById('pmeta');
      if (!box) return;
      if (metaWas === null) metaWas = box.innerHTML;
      var say = { Profile: v.profile, Type: v.type, Authority: v.authority,
        Definition: v.definition, 'Incarnation Cross': v.cross };
      [].forEach.call(box.querySelectorAll('.prop'), function (pr) {
        var lab = pr.querySelector('span');
        var name = lab ? lab.textContent.trim() : '';
        if (SAYS.indexOf(name) < 0 || !say[name]) return;
        pr.innerHTML = '<span>' + esc(name) + '</span> ' + esc(say[name]);
        // The card behind each field is this chart's own writing, which is not
        // about the variation, so it is not offered while one is up.
        pr.classList.add('varlocked');
      });
    };
    var giveMetaBack = function () {
      var box = document.getElementById('pmeta');
      if (box && metaWas !== null) { box.innerHTML = metaWas; metaWas = null; }
    };
    window.__varMetaBack = giveMetaBack;

    var open = function (i) {
      var v = list[i];
      takeMeta(v);
      panel.innerHTML = '<button class="varclose" aria-label="Close">&times;</button>' +
        '<div class="varhead">Variations</div><div class="varfocus">' +
        '<div class="vbody">' + v.svg + '</div><div><div class="vtime">' + span(i) + '</div>' +
        (v.yours ? '<div class="vyours" style="margin-bottom:8px">Your chart</div>' : '') +
        fields(i, true) +
        '<button class="varsave" data-from="' + esc(v.from) + '">Save this Variation</button>' +
        tables(i) + '</div></div>';
      panel.querySelector('.varclose').onclick = function () { giveMetaBack(); grid(); };
      // Saving opens its own window: the name wants changing more often than
      // not, and the chart it makes is a chart like any other, so it lands
      // where a chart lands rather than inside this panel.
      var sv = panel.querySelector('.varsave');
      if (sv) sv.onclick = function () {
        window.open('/chart/save?from=' + encodeURIComponent(tok) +
          '&time=' + encodeURIComponent(sv.getAttribute('data-from')), '_blank');
      };
      panel.scrollTop = 0;
    };
    return function (on) {
      if (!on || list || loading) return;
      if (!/^[a-f0-9]{32}$/.test(tok)) { panel.innerHTML = '<div class="varstatus">Variations open on a published chart.</div>'; return; }
      loading = true;
      panel.innerHTML = '<div class="varstatus">Reading your birth day&hellip;</div>';
      fetch('/api/variations?token=' + tok).then(function (r) { return r.json(); }).then(function (j) {
        loading = false;
        if (!j || !j.ok || !j.variations || !j.variations.length) throw new Error('none');
        list = j.variations;
        grid();
      }).catch(function () {
        loading = false;
        panel.innerHTML = '<div class="varstatus">Your birth day could not be read just now.</div>';
      });
    };
  })();

  var MODULES = ['self', 'variations', 'transit', 'relation'];
  var VIEWS = ['plain', 'body', 'mandala', 'astro', 'world'];
  var curMod = 'self';
  var curView = 'plain';

  var applyView = function () {
    // and the one view it does have is the one it opens on
    if (curMod === 'variations' && curView !== 'plain') curView = 'plain';
    // The World answers to every chart type but Variations: transit lines over
    // the chart's own, and on a Relationship both people's lines. Kaycee,
    // 2026-10-11.
    var v = curView;
    // Circuits mean nothing over a transit: the button is disabled rather than
    // hidden, and the drawing falls back to the plain body.
    // Bodygraph used to be swapped out from under the reader in transit,
    // because only the plain canvas had a transit drawn on it. Both do now.
    // Kaycee, 2026-10-05: "The bodygraph button shouldn't be disabled."

    if (v === 'astro') enterAstro(); else leaveAstro();

    // Circuits is signalled by the ABSENCE of a view class, which is how the
    // stylesheet has always read it. Setting one here would hide the circuit
    // drawing rather than show it.
    var transit = curMod === 'transit' && (v === 'plain' || v === 'body');
    body.classList.toggle('view-astro', v === 'astro');
    body.classList.toggle('view-world', v === 'world');
    // The World is drawn the first time it is opened: its map is a shared
    // file, fetched once, and the chart carries only its own sky.
    if (v === 'world' && DATA.world && window.DelphiWorld) {
      var wtok = (location.pathname.split('/c/')[1] || '').split('/')[0];
      window.DelphiWorld.mount(document.getElementById('worldview'), DATA.world, {
        geometry: '/world/world-v1.json',
        api: { places: '/api/places', place: '/api/place', relocate: '/api/relocate',
          sky: '/api/world-sky', timeline: '/api/world-timeline', journal: '/api/journal' },
        token: wtok.length === 32 ? wtok : '',
        fontCss: FONTCSS,
        planets: DATA.planets,
        findHost: document.getElementById('worldside'),
        connection: DATA.connection || null,
        // the moment the file was built, until the date picker says otherwise
        transitAt: DATA.sky ? DATA.sky.date + 'T' + DATA.sky.time + ':00Z' : '',
      });
    }
    body.classList.toggle('view-mandala', v === 'mandala');
    body.classList.toggle('view-plain', v === 'plain' && !transit);
    body.classList.toggle('view-transit', transit);
    body.classList.toggle('tr-circuits', transit && v === 'body');

    [['plain', 'vPlain'], ['body', 'vBody'], ['mandala', 'vMandala'], ['astro', 'vAstro'], ['world', 'vWorld']]
      .forEach(function (pair) {
        var b = document.getElementById(pair[1]);
        if (!b) return;
        b.classList.toggle('on', pair[0] === curView);
        // A variation is a reading of one moment of the birth day, not a chart
        // this page holds: there is no wheel, no astrology and no circuitry
        // cast for it. Kaycee, 2026-10-08: "All views except for Bodygraph
        // should be greyed out when Variations is selected, if someone wants
        // to explore a timepoint more closely they can save that chart."
        var off = curMod === 'variations' && pair[0] !== 'plain';
        b.disabled = off;
        b.classList.toggle('disabled', off);
      });
    if (typeof reportView === 'function') reportView();
    if (typeof phoneBar === 'function') phoneBar();
  };

  // Which view a reader is on, for the dashboard's Visits tab: one small
  // beacon each time it changes, nothing waits on it and nothing shows.
  // Kaycee, 2026-10-11, for the mobile work. Only from a chart link: a saved
  // copy of the page has no token and says nothing.
  var lastReported = '';
  var reportCount = 0;
  var reportView = function () {
    var tok = (location.pathname.split('/c/')[1] || '').split('/')[0];
    if (tok.length !== 32 || !navigator.sendBeacon || reportCount > 60) return;
    var MODE_NAME = { self: 'Individual', variations: 'Variations', transit: 'Transit', relation: 'Relationship' };
    var VIEW_NAME = { plain: 'Bodygraph', body: 'Circuits', mandala: 'The Wheel', astro: 'Astrology', world: 'The World' };
    var what = MODE_NAME[curMod] + ' \u00b7 ' + VIEW_NAME[curView];
    if (what === lastReported) return;
    lastReported = what; reportCount++;
    // An iPad asks for the desktop site, so its own word for itself is a Mac
    // with a touch screen.
    var touch = navigator.maxTouchPoints > 1 || (window.matchMedia && matchMedia('(pointer: coarse)').matches);
    var small = Math.min(screen.width, screen.height) < 600;
    var device = touch ? (small ? 'phone' : 'tablet') : 'computer';
    try {
      navigator.sendBeacon('/api/chart-visit', new Blob([JSON.stringify({ token: tok, what: what, device: device })], { type: 'text/plain' }));
    } catch (e) { /* never in the reader's way */ }
  };

  var setModule = function (id) {
    curMod = id;
    MODULES.forEach(function (k) {
      body.classList.toggle('mod-' + k, k === id);
      var b = document.getElementById(k === 'self' ? 'mSelf' : k === 'variations' ? 'mVariations' : k === 'transit' ? 'mTransit' : 'mRelation');
      if (b) b.classList.toggle('on', k === id);
    });
    applyView();
    // the wheel belongs to whichever chart is up too: the synastry wheel on a
    // connection, this person's own wheel anywhere else
    var abox = document.querySelector('.astro');
    if (abox) {
      var pair = window.__pairWheel ? window.__pairWheel() : (DATA.connection && DATA.connection.wheelSvg);
      if (id === 'relation' && pair) {
        if (!window.__soloWheel) window.__soloWheel = abox.innerHTML;
        if (abox.innerHTML !== pair) abox.innerHTML = pair;
      } else if (window.__soloWheel && abox.innerHTML !== window.__soloWheel) {
        abox.innerHTML = window.__soloWheel;
      }
      // a replaced wheel is a wheel with none of the unsettled marks on it
      if (window.__markAstroPending) window.__markAstroPending();
    }
    // the astrology panel belongs to whichever chart is up: the pair on a
    // connection, this person alone anywhere else
    if (id !== 'self' && window.__astroSide) window.__astroSide('personality');
    if (window.__paintAstroRows) window.__paintAstroRows();
    if (window.__paintAstroMeta) window.__paintAstroMeta();
    if (window.__paintAstroHouses) window.__paintAstroHouses();
    if (window.__paintAspects) window.__paintAspects();
    // labels follow the chart, and both parties come back on when it changes
    if (typeof labelParties === 'function') labelParties();
    if (typeof partyBtns !== 'undefined' && partyBtns) {
      partyBtns.forEach(function (x) { if (x) x.classList.add('on'); });
    }
    // and the page with them: the buttons came back on while the classes that
    // actually hide a person stayed, so the drawings disagreed with the buttons
    body.classList.remove('off-party-a', 'off-party-b');
    if (window.__variations) window.__variations(id === 'variations');
    if (id !== 'variations' && window.__varMetaBack) window.__varMetaBack();
    // The chart type is the hub: it says whether there is a transit at all,
    // and every view then draws the same thing its own way.
    if (window.__applyAgainst) window.__applyAgainst(id === 'transit');
    if (window.__astroTransit) window.__astroTransit(id === 'transit');
    // The hub is a bodygraph, so it answers to the chart type like the big one.
    if (window.__pairMandala) window.__pairMandala(id === 'relation');
  };

  var view = function (id) {

    curView = id;
    applyView();
  };

  document.getElementById('vBody').onclick = function () { view('body'); };
  document.getElementById('vPlain').onclick = function () { view('plain'); };
  document.getElementById('vMandala').onclick = function () { view('mandala'); };
  ['self', 'variations', 'transit', 'relation'].forEach(function (k) {
    var b = document.getElementById(k === 'self' ? 'mSelf' : k === 'variations' ? 'mVariations' : k === 'transit' ? 'mTransit' : 'mRelation');
    if (b) b.onclick = function () { setModule(k); };
  });
  // A chart built without a partner has no Relationship module to show, so the
  // button says so by being unavailable rather than opening an empty panel.
  // The chart is always available on a client page; it simply opens with nobody
  // chosen yet.
  // The two columns beside the chart: this person on the left, whoever they
  // picked on the right. Rebuilt from the API answer, because the page was baked
  // before anybody was chosen and the columns it shipped with are one person's.
  var PLANET_GLYPH_JS = DATA.planetGlyphs || {};
  var PLANET_ORDER_JS = DATA.planetOrder || [];
  function pairColumns(conn) {
    var svg = document.querySelector('svg.canvas.composite');
    if (!svg) return;
    var geo = DATA.tableGeom || { w: 150, rowH: 30, leftX: 4, rightX: 700, y: 96 };
    var A_P = '#845095', A_D = '#b89ac2', B_P = '#0d9488', B_D = '#73c1ba';
    var NS = 'http://www.w3.org/2000/svg';
    [].forEach.call(svg.querySelectorAll('.ptable'), function (t) { t.remove(); });

    [[conn.a, A_P, A_D, geo.leftX, 'left'], [conn.b, B_P, B_D, geo.rightX, 'right']]
      .forEach(function (spec) {
        var person = spec[0], dark = spec[1], light = spec[2], x = spec[3];
        var g = document.createElementNS(NS, 'g');
        g.setAttribute('class', 'ptable');
        g.setAttribute('data-side', 'pair-' + spec[4]);
        g.setAttribute('transform', 'translate(' + x + ',' + geo.y + ')');
        var txt = function (s, xx, yy, size, fill, weight, anchor) {
          var e = document.createElementNS(NS, 'text');
          e.setAttribute('x', xx); e.setAttribute('y', yy);
          e.setAttribute('font-size', size); e.setAttribute('fill', fill);
          if (weight) e.setAttribute('font-weight', weight);
          if (anchor) e.setAttribute('text-anchor', anchor);
          e.textContent = s;
          return e;
        };
        g.appendChild(txt(String(person.name || '').toUpperCase(), geo.w / 2, 0, 12, dark, '600', 'middle'));
        var line = document.createElementNS(NS, 'line');
        line.setAttribute('x1', 6); line.setAttribute('y1', 18);
        line.setAttribute('x2', geo.w - 6); line.setAttribute('y2', 18);
        line.setAttribute('stroke', dark); line.setAttribute('stroke-width', '1.6');
        g.appendChild(line);
        g.appendChild(txt('PERS', geo.w * 0.3, 33, 9, dark, null, 'middle'));
        g.appendChild(txt('DESIGN', geo.w * 0.78, 33, 9, light, null, 'middle'));
        var byP = {}, byD = {};
        (person.personality || []).forEach(function (pl) { byP[pl.planet] = pl; });
        (person.design || []).forEach(function (pl) { byD[pl.planet] = pl; });
        PLANET_ORDER_JS.forEach(function (planet, i) {
          var pp = byP[planet], dd = byD[planet];
          if (!pp && !dd) return;
          var ry = 58 + i * geo.rowH;
          // Uranus has no usable character, which is why the rest of the chart
          // draws it in strokes. Printing the word instead collided with the
          // numbers, so this row draws the same shape.
          var gl = PLANET_GLYPH_JS[planet];
          if (gl) {
            g.appendChild(txt(gl, geo.w / 2, ry, 13, '#6b6790', null, 'middle'));
          } else if (planet === 'Uranus') {
            var c = geo.w / 2, col = '#6b6790';
            var mk = function (tag, attrs) {
              var e = document.createElementNS(NS, tag);
              Object.keys(attrs).forEach(function (k) { e.setAttribute(k, attrs[k]); });
              return e;
            };
            var grp = mk('g', { stroke: col, 'stroke-width': '1.4', fill: 'none', 'stroke-linecap': 'round' });
            grp.appendChild(mk('line', { x1: c - 4.4, y1: ry - 10.5, x2: c - 4.4, y2: ry - 2.2 }));
            grp.appendChild(mk('line', { x1: c + 4.4, y1: ry - 10.5, x2: c + 4.4, y2: ry - 2.2 }));
            grp.appendChild(mk('line', { x1: c - 4.4, y1: ry - 6.4, x2: c + 4.4, y2: ry - 6.4 }));
            grp.appendChild(mk('line', { x1: c, y1: ry - 6.4, x2: c, y2: ry - 0.8 }));
            grp.appendChild(mk('circle', { cx: c, cy: ry + 1, r: 1.7, fill: col, stroke: 'none' }));
            g.appendChild(grp);
          }
          if (pp) g.appendChild(txt(pp.gate + '.' + pp.line, geo.w * 0.3, ry, 14, dark, '600', 'middle'));
          if (dd) g.appendChild(txt(dd.gate + '.' + dd.line, geo.w * 0.78, ry, 14, light, '600', 'middle'));
        });
        svg.appendChild(g);
      });
  }

  // Two people on one bodygraph, painted onto whichever drawing is asked for:
  // the big composite canvas, or the bodygraph in the hub of the mandala. One
  // implementation, because they are the same drawing at two sizes and the
  // standing rule is that a change to one is a change to the other. Kaycee,
  // 2026-10-08: "why would the small bodygraph not match the big bodygraph?"
  // The hub carries the same geometry: a full-width leg and a half-width
  // overlay on every gate, so a gate they share reads as two colours there
  // too. It differs in one way only, and that way helps: gates this person
  // does not carry were tagged for the sky, which is exactly what is needed
  // for the gates only the other person brings.
  // The two people's inks, named once: the painter below and the heading on the
  // drawing both need them, and they have to be the same two colours.
  var A_P = '#845095', A_D = '#b89ac2', B_P = '#0d9488', B_D = '#73c1ba';
  function paintPairInto(root, conn) {
    var gset = function (list) {
      var o = {}; (list || []).forEach(function (x) { o[x.gate || x] = 1; }); return o;
    };
    var ap = gset(conn.a.personality), ad = gset(conn.a.design);
    var bp = gset(conn.b.personality), bd = gset(conn.b.design);
    [].forEach.call(root.querySelectorAll('.pleg, .tleg, .gdisc, .tdisc'), function (el) {
      var g = el.dataset.gate;
      var mine = ap[g] || ad[g], theirs = bp[g] || bd[g];
      if (!mine && !theirs) { el.style.display = 'none'; return; }
      el.style.display = '';
      var overlay = !el.hasAttribute('data-full') && el.classList.contains('pleg');
      // on a shared gate the full leg is person one and the overlay person two
      var who = (mine && theirs) ? (overlay ? 'b' : 'a') : (mine ? 'a' : 'b');
      el.setAttribute('data-party', who);
      el.setAttribute('fill', who === 'a' ? (ap[g] ? A_P : A_D) : (bp[g] ? B_P : B_D));
    });
    var lit = {};
    (conn.definedTogether || []).forEach(function (c) {
      // no regex: the template literal eats the backslashes
      var key = String(c).toLowerCase().split(' center')[0].trim();
      if (key === 'splenic') key = 'spleen';
      if (key === 'solar plexus') key = 'solar-plexus';
      lit[key] = 1;
    });
    [].forEach.call(root.querySelectorAll('.cshape[data-center]'), function (el) {
      var on = !!lit[el.dataset.center];
      // The hub's centres were drawn without the two fills recorded on them.
      // The big drawing has them, centre for centre, so it answers for both.
      var twin = el.dataset.litfill ? null
        : document.querySelector('svg.canvas.composite .cshape[data-center="' + el.dataset.center + '"]');
      var litFill = el.dataset.litfill || (twin && twin.dataset.litfill) || el.getAttribute('fill');
      el.setAttribute('fill', on ? litFill : (el.dataset.openfill || '#ffffff'));
    });
  }

  // The hub is the ONE drawing every chart type shares, unlike the composite
  // canvas which exists only for a connection. So what it looked like before
  // the pair is kept whole and put back on the way out, or Individual and
  // Transit would inherit somebody else's colours.
  var hubBeforePair = null;
  window.__pairMandala = function (on) {
    var hub = document.querySelector('.mandala');
    if (!hub) return;
    if (!on || !DATA.connection) {
      if (hubBeforePair !== null) { hub.innerHTML = hubBeforePair; hubBeforePair = null; }
      return;
    }
    // a second connection is painted onto the untouched hub, not onto the
    // first one's leftovers
    if (hubBeforePair === null) hubBeforePair = hub.innerHTML;
    else hub.innerHTML = hubBeforePair;
    paintPairInto(hub, DATA.connection);
    // Their planets, laid over the wheel the way the sky's are. Before the
    // bodygraph, never after it: the hub is composited last and a layer added
    // at the end draws straight over it.
    var layer = DATA.connection.mandalaLayer;
    if (layer) {
      var wheel = hub.querySelector('svg');
      var under = wheel && wheel.querySelector('g[filter*="bodygraph-shadow"]');
      if (under) under.insertAdjacentHTML('beforebegin', layer);
      else if (wheel) wheel.insertAdjacentHTML('beforeend', layer);
    }
  };

  function repaintPair(conn) {
    var svg = document.querySelector('svg.canvas.composite');
    if (!svg) return;
    paintPairInto(svg, conn);
    var head = svg.querySelector('text');
    if (head) {
      head.innerHTML = '<tspan fill="' + A_P + '">' + esc(conn.a.name) + '</tspan>' +
        '<tspan fill="#6b6790" font-weight="400"> and </tspan>' +
        '<tspan fill="' + B_P + '">' + esc(conn.b.name) + '</tspan>';
    }
    DATA.connection = conn;
    // The World draws the other person too, from the sky this carries.
    document.dispatchEvent(new CustomEvent('delphi:connection', { detail: conn }));
    if (window.__pairMandala) window.__pairMandala(curMod === 'relation');
    relDates(conn);
    pairColumns(conn);
    relStats(conn);
    // The synastry wheel arrives drawn, so the Astrology view on a connection
    // shows the pair without asking the reader for anything further.
    if (conn.wheelSvg) {
      var astroBox = document.querySelector('.astro');
      if (astroBox) {
          if (!window.__soloWheel) window.__soloWheel = astroBox.innerHTML;
        astroBox.innerHTML = window.__pairWheel ? window.__pairWheel() : conn.wheelSvg;
      }
    }
    paintRelationship();
    // The placements panel now has a second person to show.
    //
    // This read id, which is setModule's parameter and does not exist here:
    // repaintPair threw a ReferenceError on this line every single time, after
    // the pair had already been drawn. The Relationship module's own catch
    // turned that into "Chart could not be generated. Please try again." on
    // top of a chart that had in fact been generated. Found on 2026-10-05 by
    // calling repaintPair from the cycle pills, which reported the same
    // failure over a chart that was plainly there.
    if (curMod !== 'self' && window.__astroSide) window.__astroSide('personality');
    if (window.__paintAstroRows) window.__paintAstroRows();
    if (window.__paintAstroMeta) window.__paintAstroMeta();
    if (window.__paintAstroHouses) window.__paintAstroHouses();
    if (window.__paintAspects) window.__paintAspects();
    // the two buttons are named after who is on the chart, so they follow the pick
    if (typeof labelParties === 'function') labelParties();
  }

  // ---- workshop stage: a pair, worked out by the Stage ----------------------------
  // Only on a chart opened from the workshop folder on the laptop (never a live
  // link), and only when the Stage asks with #stage-cond. The Stage sends the pair
  // in the same shape the connection answer has, so the Relationship module draws
  // it exactly as it would. Kaycee, 2026-09-13.
  var stageLocal = location.protocol === 'file:' || location.hostname === '127.0.0.1' || location.hostname === 'localhost';
  if (stageLocal && (location.hash || '').indexOf('stage-cond') > -1) {
    document.body.classList.add('stage-cond');
    var sc = document.createElement('style');
    sc.textContent = 'body.stage-cond .viewdock, body.stage-cond .brandmark, body.stage-cond #relpick, body.stage-cond #relBack { display:none !important; }' +
      '.stagepanel { position:fixed; z-index:4; background:#fff; border:1px solid rgba(132,80,149,.2); border-radius:14px; padding:12px 14px; font-size:13px; line-height:1.45; font-family:inherit; letter-spacing:normal; color:#3b3550; box-shadow:0 8px 22px rgba(60,40,80,.1); }' +
      '.stagepanel { overflow:auto; }' +
      '.stagepanel .sec + .sec { border-top:1px solid rgba(132,80,149,.2); margin-top:8px; padding-top:8px; }' +
      '.stagepanel .hd { display:flex; justify-content:space-between; align-items:baseline; font-size:15px; font-weight:600; }' +
      '.stagepanel .hd b { font-size:24px; }' +
      '.stagepanel .k { font-size:10px; letter-spacing:.12em; text-transform:uppercase; color:#6b6790; }' +
      '.stagepanel ul { margin:6px 0 0; padding-left:16px; }' +
      '.stagepanel li { margin:3px 0; }' +
      '.stagepanel .tg { border-top:1px solid rgba(132,80,149,.2); margin-top:8px; padding-top:6px; }';
    document.head.appendChild(sc);
    window.addEventListener('message', function (ev) {
      var m = ev.data || {};
      if (m.type !== 'delphi-stage-pair' || !m.conn) return;
      var rb = document.getElementById('mRelation');
      if (rb) rb.click();
      repaintPair(m.conn);
      // centers neither defines alone but the two of them define together, in gold
      (m.newCenters || []).forEach(function (c) {
        [].forEach.call(document.querySelectorAll('svg.canvas.composite .cshape[data-center="' + c + '"]'), function (el) {
          el.setAttribute('fill', '#e9c46a');
        });
      });
      // what each person brings to the other, in a panel under their own column
      [].forEach.call(document.querySelectorAll('.stagepanel'), function (el) { el.remove(); });
      var place = function () {
        [['left', m.panelA], ['right', m.panelB]].forEach(function (pair) {
          if (!pair[1]) return;
          var t = document.querySelector('svg.canvas.composite .ptable[data-side="pair-' + pair[0] + '"]');
          if (!t) return;
          var el = document.querySelector('.stagepanel[data-side="' + pair[0] + '"]');
          if (!el) {
            el = document.createElement('div');
            el.className = 'stagepanel';
            el.setAttribute('data-side', pair[0]);
            el.innerHTML = pair[1];
            document.body.appendChild(el);
          }
          // beside the bodygraph, under the first person's column, as wide as the room allows
          var r = t.getBoundingClientRect();
          // up to the bodygraph's left edge, so the drawing is never covered
          var body = Infinity;
          [].forEach.call(document.querySelectorAll('svg.canvas.composite .cshape'), function (c) { body = Math.min(body, c.getBoundingClientRect().left); });
          var room = (body === Infinity ? r.right : body) - 24;
          var w = Math.max(200, Math.min(340, room));
          el.style.width = w + 'px';
          el.style.left = Math.max(8, Math.min(r.left, room - w + 8)) + 'px';
          el.style.top = (r.bottom + 18) + 'px';
          el.style.maxHeight = (window.innerHeight - r.bottom - 30) + 'px';
        });
      };
      setTimeout(place, 60);
      window.addEventListener('resize', place);
    });
    if (window.parent !== window) window.parent.postMessage({ type: 'delphi-stage-ready' }, '*');
  }

  // The birth place is chosen from the provider's own list, never typed freehand.
  // Whatever the reader types is only a search; what gets sent to draw the chart
  // is the canonical value the provider handed back, so a place that appears in
  // this list always resolves when the chart is drawn.
  var placeInput = document.getElementById('relPlace');
  var placeList = document.getElementById('relPlaceList');
  var placeChosen = '';
  // The provider answers the place and its timezone together, and saving a
  // chart needs both: a timezone guessed from a place name later is the same
  // mistake arriving by a different door.
  var placeZone = '';
  if (placeInput && placeList) {
    var placeTimer = null;
    var showPlaces = function (places) {
      if (!places.length) { placeList.innerHTML = ''; return; }
      placeList.innerHTML = places.map(function (p) {
        return '<div data-value="' + esc(p.value) + '" data-tz="' +
          esc(p.timezone || '') + '">' + esc(p.value) + '</div>';
      }).join('');
      [].forEach.call(placeList.children, function (row) {
        row.onclick = function () {
          placeChosen = row.dataset.value;
          placeZone = row.dataset.tz || '';
          placeInput.value = placeChosen;
          placeInput.classList.remove('unset');
          placeList.innerHTML = '';
        };
      });
    };
    placeInput.oninput = function () {
      placeChosen = '';
      placeZone = '';
      placeInput.classList.add('unset');
      var q = placeInput.value.trim();
      if (placeTimer) clearTimeout(placeTimer);
      if (q.length < 2) { placeList.innerHTML = ''; return; }
      placeTimer = setTimeout(function () {
        fetch('/api/places?q=' + encodeURIComponent(q))
          .then(function (r) { return r.json(); })
          .then(function (j) { showPlaces((j && j.places) || []); })
          .catch(function () { placeList.innerHTML = ''; });
      }, 220);
    };
  }

  // ── somebody signed in already has charts ────────────────────────────────
  // Their own, their children's, and for an analyst their clients'. Asking
  // them to type a birth time they have already given us is what makes a tool
  // feel like a form. Kaycee, 2026-10-06: "give people who are signed in the
  // option of choosing a preexisting, saved chart or to create a new one...
  // If create new is selected I would like to give them the option to save
  // that chart as well."
  //
  // The list comes from /api/my-charts, which answers from the session cookie
  // and nothing else, so a forwarded link never exposes anybody's charts. The
  // page itself only learns a name, a birth date and a token: the birth time
  // and place stay on the server, and the connection is cast from the record
  // rather than from anything sent back up.
  var relPick = document.getElementById('relpick');
  var relWho = document.getElementById('relWho');
  var relWhoLab = document.getElementById('relWholab');
  var relSaveRow = document.getElementById('relSaveRow');
  var relSave = document.getElementById('relSave');
  var myToken = location.pathname.split('/').pop();
  var savedGroup = null;
  if (relWho) {
    var opt = function (value, text) {
      var o = document.createElement('option');
      o.value = value; o.textContent = text;
      return o;
    };
    var listed = function (c) { return opt(c.token, c.name + (c.born ? ' \u00b7 ' + c.born : '')); };
    var group = function (label) {
      var g = document.createElement('optgroup');
      g.label = label;
      relWho.appendChild(g);
      return g;
    };
    relWho.appendChild(opt('', 'Someone new'));
    savedGroup = group('Your charts');
    var clientGroup = null;
    var reveal = function () {
      if (!savedGroup.children.length && !(clientGroup && clientGroup.children.length)) return;
      relWho.hidden = false;
      if (relWhoLab) relWhoLab.hidden = false;
    };
    // Added to the list the moment it is saved, so the chart somebody just
    // made is there to pick without reloading the page.
    window.__relAddSaved = function (c) {
      savedGroup.appendChild(listed(c));
      reveal();
    };
    fetch('/api/my-charts').then(function (r) { return r.json(); }).then(function (j) {
      if (!j || !j.ok) return;
      if (j.signedIn && relSaveRow) relSaveRow.hidden = false;
      var notThisOne = function (c) { return c.token !== myToken; };
      (j.mine || []).filter(notThisOne).forEach(function (c) { savedGroup.appendChild(listed(c)); });
      var theirs = (j.clients || []).filter(notThisOne);
      if (theirs.length) {
        clientGroup = group('Your clients');
        theirs.forEach(function (c) { clientGroup.appendChild(listed(c)); });
      }
      reveal();
    }).catch(function () {});
    relWho.onchange = function () {
      if (relPick) relPick.classList.toggle('chosen', !!relWho.value);
    };
  }

  var relGo = document.getElementById('relGo');
  if (relGo) {
    relGo.onclick = function () {
      var status = document.getElementById('relStatus');
      // No regex: this script lives inside a template literal, which eats the
    // backslashes and turns the pattern into a comment.
    var parts = location.pathname.split('/');
    var token = parts[parts.length - 1];
      var d = document.getElementById('relDate').value;
      var t = document.getElementById('relTime').value;
      // the canonical value from the list, not what was typed
    var pl = placeChosen || document.getElementById('relPlace').value.trim();
      var nm = document.getElementById('relName').value.trim();
      var chosen = relWho ? relWho.value : '';
      var keep = !chosen && relSave && relSaveRow && !relSaveRow.hidden && relSave.checked;
      if (!token) { status.textContent = 'This only works on a published chart.'; return; }
      var q = '/api/connection?token=' + token + '&other=' + encodeURIComponent(chosen);
      if (!chosen) {
        if (!d || !t || !pl) { status.textContent = 'Birth date, time and place are all needed.'; return; }
    if (!placeChosen) {
      status.textContent = 'Pick the birth place from the list so it matches one the chart service knows.';
      return;
    }
        if (keep && !nm) { status.textContent = 'A name is needed to save this chart.'; return; }
        q = '/api/connection?token=' + token + '&date=' + encodeURIComponent(d) +
            '&time=' + encodeURIComponent(t) + '&place=' + encodeURIComponent(pl) +
            '&name=' + encodeURIComponent(nm);
      }
      // Saving happens after the connection is drawn, never before it. Casting
      // and publishing a whole chart takes about as long again, and the thing
      // she asked for is on screen either way.
      var keepIt = function () {
        if (!keep) return;
        status.textContent = 'Saving to your charts\u2026';
        fetch('/api/portal/chart', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: nm, birthDate: d, birthTime: t,
            place: pl, timezone: placeZone, timeAccuracy: 'told' }),
        }).then(function (r) { return r.json(); }).then(function (sv) {
          if (!sv || !sv.ok) { status.textContent = 'That chart could not be saved.'; return; }
          status.textContent = 'Saved to your charts.';
          relSave.checked = false;
          if (window.__relAddSaved) window.__relAddSaved({ token: sv.token, name: nm, born: d });
        }).catch(function () { status.textContent = 'That chart could not be saved.'; });
      };
      status.textContent = 'Reading their chart\u2026';
      relGo.disabled = true;
      fetch(q)
        .then(function (r) { return r.json(); })
        .then(function (j) {
          relGo.disabled = false;
          if (!j.ok) { status.textContent = j.error || 'That did not work.'; return; }
          status.textContent = '';
          document.getElementById('relBack').hidden = false;
          repaintPair(j);
          keepIt();
        })
        .catch(function (e) {
          relGo.disabled = false;
          // One plain message whatever went wrong. Kaycee, 2026-09-13: no
          // technical detail on a client's screen.
          void e;
          status.textContent = 'Chart could not be generated. Please try again.';
        });
    };
  }
  // Whose houses the wheel is drawn in. Both wheels arrive with the connection,
  // so the switch is a swap of what is already here, not another fetch.
  var baseIsB = false;
  window.__pairWheel = function () {
    var C = DATA.connection;
    if (!C) return null;
    // Whose houses, and on which horizon. A design chart is cast at its own
    // moment and has its own ascendant and houses, so with the personalities
    // switched off the wheel is rebuilt on the design horizon rather than
    // laying two designs in a frame that belongs to a birth moment.
    var av = window.__astroView;
    var onDesign = !!(av && av.side === 'design');
    if (baseIsB) {
      return (onDesign && C.wheelSvgBD) ? C.wheelSvgBD : (C.wheelSvgB || C.wheelSvg);
    }
    return (onDesign && C.wheelSvgAD) ? C.wheelSvgAD : C.wheelSvg;
  };
  var relswap = document.getElementById('relswap');
  if (relswap) {
    relswap.onclick = function () {
      var C = DATA.connection;
      if (!C || !C.wheelSvgB) return;
      baseIsB = !baseIsB;
      var abox = document.querySelector('.astro');
      // each wheel carries its own title, base person named first, so swapping
      // the drawing swaps whose perspective it says it is
      if (abox) abox.innerHTML = window.__pairWheel();
      relswap.classList.toggle('on', baseIsB);
    };
  }

  var relBack = document.getElementById('relBack');
  if (relBack) {
    relBack.onclick = function () {
      // back to just this chart: the single wheel returns with it
      var abox = document.querySelector('.astro');
      if (abox && window.__soloWheel) abox.innerHTML = window.__soloWheel;
      DATA.connection = null;
      document.dispatchEvent(new CustomEvent('delphi:connection', { detail: null }));
      if (window.__pairMandala) window.__pairMandala(false);
      relDates(null);
      if (window.__paintAstroRows) window.__paintAstroRows();
      if (window.__paintAstroMeta) window.__paintAstroMeta();
      if (window.__paintAspects) window.__paintAspects();
      if (SAVED) repaintPair(SAVED); else location.reload();
      relBack.hidden = true;
      document.getElementById('relStatus').textContent = '';
    };
  }

  // The Stats tab on a connection chart: one bar per row, split by person, so a
  // count reads as "how much each of us brings" rather than two tables to hold in
  // your head. Kaycee, 2026-09-01: "one bar per stat that shows the count for
  // each segmented by color."
  /** The Dates tab on a connection: two people were on the chart and it still
   *  showed one person's birth, design and cycles with nothing saying whose.
   *  Both are named, and the other person's own birth and design moment sit
   *  beside them. Their cycles are not here: nobody has cast them. */
  function relDates(conn) {
    var pane = document.getElementById('tab-dates');
    if (!pane) return;
    var old = document.getElementById('reldates');
    if (old) old.remove();
    [].forEach.call(pane.querySelectorAll('.whosedates'), function (n) { n.remove(); });
    if (!conn) return;
    var b = conn.bBirth || {};
    var box = document.createElement('div');
    box.id = 'reldates';
    box.innerHTML = '<h4>' + esc(conn.b.name) + '</h4>' +
      '<div class="line">' + esc(b.born || '') +
      (b.place ? '<br><span>' + esc(b.place) + '</span>' : '') + '</div>' +
      (b.design ? '<h4>Design</h4><div class="line">' + esc(b.design) + '</div>' : '');
    var mine = document.createElement('h4');
    mine.className = 'whosedates';
    mine.textContent = conn.a.name;
    pane.insertBefore(box, pane.firstChild);
    pane.insertBefore(mine, box.nextSibling);
  }

  function relStats(conn) {
    var pane = document.getElementById('tab-stats');
    if (!pane || !conn) return;
    var COL_A = '#845095', COL_B = '#0d9488';
    var lib = DATA.gateLib || {};
    var all = function (person) {
      return (person.personality || []).map(function (x) { return { p: x, side: 'personality' }; })
        .concat((person.design || []).map(function (x) { return { p: x, side: 'design' }; }));
    };
    var A = all(conn.a), B = all(conn.b);

    var tally = function (list, keyOf) {
      var o = {};
      list.forEach(function (r) {
        var k = keyOf(r);
        if (k == null) return;
        o[k] = (o[k] || 0) + 1;
      });
      return o;
    };
    // The number on a bar is the two of them together; the mouseover splits it,
    // and carries the same description the individual chart's stats carry.
    var possible = A.length + B.length;
    var section = function (title, keys, keyOf, note, kind) {
      var ta = tally(A, keyOf), tb = tally(B, keyOf);
      var max = 1;
      keys.forEach(function (k) { max = Math.max(max, (ta[k] || 0) + (tb[k] || 0)); });
      var body = keys.map(function (k) {
        var a = ta[k] || 0, b = tb[k] || 0;
        var wa = Math.round((a / max) * 100), wb = Math.round((b / max) * 100);
        return '<div class="bar rel" data-kind="' + kind + '" data-key="' + esc(String(k)) + '"' +
          ' data-split="' + esc(conn.a.name) + '|' + a + '|' + esc(conn.b.name) + '|' + b + '">' +
          '<i>' + esc(String(k)) + '</i>' +
          '<div class="track">' +
            '<div class="seg" style="width:' + wa + '%;background:' + COL_A + '"></div>' +
            '<div class="seg" style="width:' + wb + '%;background:' + COL_B + '"></div>' +
          '</div>' +
          '<b>' + (a + b) + '</b></div>';
      }).join('');
      // what the numbers are out of, so a bar of 9 has a size
      var foot = '<div class="statfoot">' + possible + ' possible</div>';
      return '<details class="drop" open><summary' +
        (note ? ' data-help="' + esc(note) + '" data-help-label="' + esc(title) + '"' : '') +
        '>' + title + '</summary>' + body + foot + '</details>';
    };

    var centers = ['head', 'ajna', 'throat', 'g', 'heart', 'spleen', 'sacral', 'solar-plexus', 'root'];
    var centerName = {};
    Object.keys(lib).forEach(function (g) { if (lib[g].cid) centerName[lib[g].cid] = lib[g].center; });
    var circuits = [];
    Object.keys(lib).forEach(function (g) {
      var c = lib[g].circuit;
      if (c && circuits.indexOf(c) < 0) circuits.push(c);
    });

    // Signs, grouped by element the way the individual chart groups them. The
    // sign is fixed by gate and line, so it needs nothing fetched for either
    // person: 41.1 is 2 degrees of Aquarius on anybody's chart.
    var SIGN_OF = DATA.signByGateLine || {};
    var ELEMENTS = [
      ['Air', ['Gemini', 'Libra', 'Aquarius']],
      ['Earth', ['Taurus', 'Virgo', 'Capricorn']],
      ['Fire', ['Aries', 'Leo', 'Sagittarius']],
      ['Water', ['Cancer', 'Scorpio', 'Pisces']]
    ];
    var signOfRow = function (r) { return SIGN_OF[r.p.gate + '.' + r.p.line] || null; };
    var elementOfRow = function (r) {
      var s = signOfRow(r);
      for (var i = 0; i < ELEMENTS.length; i++) if (ELEMENTS[i][1].indexOf(s) > -1) return ELEMENTS[i][0];
      return null;
    };

    // Circuits grouped the way the Circuitry tab groups them: the family total
    // first, its circuits under it. Reading the balance between the three is the
    // point, and counting it off a flat list is a chore.
    var circuitSection = function () {
      var byGroup = [];
      (DATA.circuits || []).forEach(function (c) {
        var g = byGroup.filter(function (x) { return x.name === c.group; })[0];
        if (!g) { g = { name: c.group, list: [] }; byGroup.push(g); }
        if (g.list.indexOf(c.name) < 0) g.list.push(c.name);
      });
      // Gates 10, 34 and 57 sit in Integration channels and in Individual ones,
      // so their Circuits field in the library names both. The value is shown
      // exactly as it reads there, filed under the family it names first.
      // How these should be counted is Kaycee's call, not settled here.
      circuits.forEach(function (n) {
        var known = byGroup.some(function (g) { return g.list.indexOf(n) > -1; });
        if (known) return;
        var head = String(n).split(':')[0].split(',')[0].trim();
        var g = byGroup.filter(function (x) { return x.name === head; })[0];
        if (!g) { g = { name: head || 'Other', list: [] }; byGroup.push(g); }
        g.list.push(n);
      });
      // Kaycee's rule, 2026-09-07: an activation belongs to the circuit of the
      // channel it actually forms for that person. Gates 10, 34 and 57 reach into
      // Integration and into Individual, so what completes decides it; a gate
      // hanging on its own keeps the circuit its own gate page names.
      var gateSetOf = function (person) {
        var s = {};
        (person.gates || []).forEach(function (g) { s[g] = 1; });
        return s;
      };
      var setA = gateSetOf(conn.a), setB = gateSetOf(conn.b);
      var keyFor = function (set) {
        return function (r) {
          var g = r.p.gate;
          var hit = (DATA.channels || []).filter(function (c) {
            return (c.srcGate === g || c.tgtGate === g) && set[c.srcGate] && set[c.tgtGate];
          })[0];
          if (hit) return hit.circuitName;
          var L = lib[g];
          return L ? L.circuit : null;
        };
      };
      var keyOf = keyFor(setA);
      var ta = tally(A, keyFor(setA)), tb = tally(B, keyFor(setB));
      var max = 1;
      byGroup.forEach(function (g) {
        var sa = 0, sb = 0;
        g.list.forEach(function (n) { sa += ta[n] || 0; sb += tb[n] || 0; });
        max = Math.max(max, sa + sb);
      });
      var bar = function (label, a, b, cls, kind) {
        var wa = Math.round((a / max) * 100), wb = Math.round((b / max) * 100);
        return '<div class="bar rel' + (cls ? ' ' + cls : '') + '" data-kind="' + kind +
          '" data-key="' + esc(label) + '"' +
          ' data-split="' + esc(conn.a.name) + '|' + a + '|' + esc(conn.b.name) + '|' + b + '">' +
          '<i>' + esc(label) + '</i>' +
          '<div class="track">' +
            '<div class="seg" style="width:' + wa + '%;background:' + COL_A + '"></div>' +
            '<div class="seg" style="width:' + wb + '%;background:' + COL_B + '"></div>' +
          '</div><b>' + (a + b) + '</b></div>';
      };
      var body = '';
      byGroup.forEach(function (g) {
        var sa = 0, sb = 0;
        g.list.forEach(function (n) { sa += ta[n] || 0; sb += tb[n] || 0; });
        body += bar(g.name, sa, sb, 'grp', 'group');
        g.list.forEach(function (n) {
          body += bar(n, ta[n] || 0, tb[n] || 0, null, 'circuit');
        });
      });
      return '<details class="drop" open><summary data-help="' +
        'Every activation sorted by the circuit its gate belongs to, gathered into its family.' +
        '" data-help-label="Activations by Circuit">Activations by Circuit</summary>' +
        body + '<div class="statfoot">' + possible + ' possible</div></details>';
    };

    var html =
      section('Activations by Line', ['Line 1', 'Line 2', 'Line 3', 'Line 4', 'Line 5', 'Line 6'],
        function (r) { return 'Line ' + r.p.line; },
        '', 'line') +
      section('Activations by Center',
        centers.map(function (c) { return centerName[c] || c; }),
        function (r) { var L = lib[r.p.gate]; return L ? L.center : null; },
        'Every activation sorted by the center its gate sits in. All nine are listed.', 'center') +
      circuitSection() +
      section('Activations by Element', ELEMENTS.map(function (e) { return e[0]; }),
        elementOfRow,
        'Every activation placed in the zodiac and grouped by element. Fixed by gate and line, so it needs nothing looked up.', 'sign') +
      section('Activations by Sign',
        ELEMENTS.reduce(function (acc, e) { return acc.concat(e[1]); }, []),
        signOfRow,
        'Every activation placed in the zodiac. All twelve are listed; a sign with nothing in it says as much as a full one.', 'sign');

    // Conjunctions, one drawer per person: two or more of their planets in the
    // same gate on the same side.
    var conjFor = function (person, colour) {
      var out = [];
      ['personality', 'design'].forEach(function (side) {
        var byGate = {};
        (person[side] || []).forEach(function (pl) { (byGate[pl.gate] = byGate[pl.gate] || []).push(pl); });
        Object.keys(byGate).forEach(function (g) {
          if (byGate[g].length > 1) out.push({ side: side, gate: +g, list: byGate[g] });
        });
      });
      out.sort(function (x, y) { return y.list.length - x.list.length || x.gate - y.gate; });
      var rows = out.length
        ? out.map(function (c) {
            var who = c.list.map(function (pl) { return pl.planet + ' ' + pl.gate + '.' + pl.line; }).join(', ');
            return '<div class="cyc" data-gates="' + c.gate + '">' +
              '<b style="color:' + colour + '">' +
              (c.side === 'design' ? 'Design' : 'Personality') + ' &middot; Gate ' + c.gate +
              ' &times; ' + c.list.length + '</b><span>' + esc(who) + '</span></div>';
          }).join('')
        : '<div class="line"><span>No two planets share a gate on the same side.</span></div>';
      return '<details class="drop"><summary>' + esc(person.name) + ' &middot; Conjunctions</summary>' +
        rows + '</details>';
    };
    html += conjFor(conn.a, COL_A) + conjFor(conn.b, COL_B);
    pane.innerHTML = html;
  }

  function paintShared() {
    var conn = DATA.connection;
    var svg = document.querySelector('svg.canvas.composite');
    if (!conn || !svg) return;
    var offA = body.classList.contains('off-party-a');
    var offB = body.classList.contains('off-party-b');
    var set = function (list) { var o = {}; (list || []).forEach(function (x) { o[x.gate] = 1; }); return o; };
    var ap = set(conn.a.personality), ad = set(conn.a.design);
    var bp = set(conn.b.personality), bd = set(conn.b.design);
    var A_P = '#845095', A_D = '#b89ac2', B_P = '#0d9488', B_D = '#73c1ba';
    [].forEach.call(svg.querySelectorAll('.pleg, .gdisc'), function (el) {
      var g = el.dataset.gate;
      var mine = ap[g] || ad[g], theirs = bp[g] || bd[g];
      if (!mine && !theirs) { el.style.display = 'none'; return; }
      // whoever is still on the chart owns the whole gate
      var who = offA ? 'b' : offB ? 'a' : ((mine && theirs)
        ? (el.hasAttribute('data-full') ? 'a' : 'b')
        : (mine ? 'a' : 'b'));
      if ((who === 'a' && !mine) || (who === 'b' && !theirs)) { el.style.display = 'none'; return; }
      el.style.display = '';
      el.setAttribute('data-party', who);
      el.setAttribute('fill', who === 'a' ? (ap[g] ? A_P : A_D) : (bp[g] ? B_P : B_D));
    });
    // A center defined only by the two of them together is not defined when one
    // of them steps off the chart, so the centers follow whoever is still on it.
    // All three lists come from the provider; none of this is worked out here.
    var defined = offA ? conn.b.definedCenters
      : offB ? conn.a.definedCenters
      : conn.definedTogether;
    var lit = {};
    (defined || []).forEach(function (c) {
      var key = String(c).toLowerCase().split(' center')[0].trim();
      if (key === 'splenic') key = 'spleen';
      if (key === 'solar plexus') key = 'solar-plexus';
      lit[key] = 1;
    });
    [].forEach.call(svg.querySelectorAll('.cshape[data-center]'), function (el) {
      var on = !!lit[el.dataset.center];
      el.setAttribute('fill', on ? (el.dataset.litfill || el.getAttribute('fill'))
        : (el.dataset.openfill || '#ffffff'));
    });
  }

  var relBtn = document.getElementById('mRelation');
  if (relBtn && !DATA.client) { relBtn.disabled = true; relBtn.classList.add('disabled'); }
  paintRelationship();
  // The two parties on a two-party chart. Labels follow whichever chart is open,
  // because "A" and "B" mean nothing to somebody reading their own chart.
  var partyBtns = [document.getElementById('partyA'), document.getElementById('partyB')];
  function labelParties() {
    var names = curMod === 'relation' && DATA.connection
      ? [DATA.connection.a.name, DATA.connection.b.name]
      : [(DATA.client && DATA.client.name) || 'This chart', 'Today\u2019s sky'];
    var notes = curMod === 'relation'
      ? ['Take the first person off the chart, leaving the second alone.',
         'Take the second person off the chart, leaving the first alone.']
      : ['Take their own chart off, leaving only what the sky is doing.',
         'Take the sky off, leaving their chart alone.'];
    partyBtns.forEach(function (b, i) {
      if (!b) return;
      b.textContent = names[i];
      b.setAttribute('data-help-label', names[i]);
      b.setAttribute('data-help', notes[i]);
    });
  }
  partyBtns.forEach(function (b, i) {
    if (!b) return;
    b.onclick = function () {
      var cls = i === 0 ? 'off-party-a' : 'off-party-b';
      var other = i === 0 ? 'off-party-b' : 'off-party-a';
      // never hide both: turning one off brings the other back
      if (body.classList.contains(other)) body.classList.remove(other);
      body.classList.toggle(cls);
      partyBtns.forEach(function (x, j) {
        if (x) x.classList.toggle('on', !body.classList.contains(j === 0 ? 'off-party-a' : 'off-party-b'));
      });
      // With one of them taken off, a gate they share should read wholly as the
      // person still on the chart; left alone it keeps both tones and looks as
      // though both were still there.
      paintShared();
    };
  });
  setModule('self');
  // ---- copy what is on screen, as plain text -------------------------------
  // Chart data only. Never report prose. The format follows chart2txt's shape
  // because it pastes cleanly anywhere, but every value comes from our own Data
  // Pass: chart2txt miscalculates incarnation crosses and is not a reference.
  (function () {
    var btn = document.getElementById('copytxt');
    if (!btn) return;

    var NL = String.fromCharCode(10);
    var metaOf = function (key) {
      var m = ((DATA.client || {}).meta || []).filter(function (x) { return x.key === key; })[0];
      return m ? m.value : '';
    };
    var titleCase = function (t) {
      return String(t).split(' ').map(function (w) {
        return w ? w.charAt(0).toUpperCase() + w.slice(1) : w;
      }).join(' ');
    };
    var centreName = function (id) {
      var c = (DATA.centers || []).filter(function (x) { return x.id === id; })[0];
      return c ? c.name : titleCase(id.replace('-', ' '));
    };

    var hdText = function () {
      var C = DATA.client || {}, L = [];
      var push = function (x) { L.push(x); };
      push('[METADATA]'); push('chart_type: human_design'); push('');
      push('[CHART: ' + C.name + ']');
      push('[BIRTHDATA] ' + (C.dates || {}).place + ' | ' + (C.dates || {}).birth);
      push('');
      push('[TYPE]');
      ['type', 'strategy', 'authority', 'definition', 'profile', 'cross'].forEach(function (k) {
        var v = metaOf(k);
        if (!v) return;
        var label = k === 'cross' ? 'Incarnation Cross' : titleCase(k);
        push(label + ': ' + v);
      });
      var isl = C.islands || [];
      if (isl.length > 1) {
        push('Definition Islands: ' + isl.map(function (grp) {
          return '[' + grp.map(centreName).join('+') + ']';
        }).join(' + '));
      }
      push('');
      push('[CENTERS]');
      ['defined', 'undefined', 'open'].forEach(function (st) {
        var names = (DATA.centers || []).filter(function (c) { return c.state === st; })
          .map(function (c) { return c.name; });
        if (names.length) push(titleCase(st) + ': ' + names.join(', '));
      });
      // client.channelList is what this chart actually carries; DATA.channels is
      // all 36 with the geometry. Cross-reference so we print only her own.
      var mine = {};
      ((C.channelList) || []).forEach(function (c) { mine[c.key] = true; });
      var chans = (DATA.channels || []).filter(function (c) { return mine[c.key]; });
      if (chans.length) {
        push(''); push('[CHANNELS]');
        chans.forEach(function (c) {
          var nm = String(c.name || '');
          var colon = nm.indexOf(': ');
          if (colon > -1) nm = nm.slice(colon + 2);
          if (nm.indexOf('The Channel of ') === 0) nm = nm.slice(15);
          push(c.key + ' (' + nm + '): ' + c.from + ' <-> ' + c.to);
        });
      }
      var byGate = {};
      (DATA.placements || []).forEach(function (p) {
        var g = byGate[p.gate] = byGate[p.gate] || { name: p.gateName, sides: {} };
        g.sides[p.side] = true;
      });
      var gateNums = Object.keys(byGate).map(Number).sort(function (a, b) { return a - b; });
      var hanging = (DATA.natalGates || []);
      if (hanging.length) {
        push(''); push('[HANGING GATES]');
        push('(Gates not part of a complete channel)');
        hanging.slice().sort(function (a, b) { return a - b; }).forEach(function (g) {
          var lib = (DATA.gateLib || {})[g] || {};
          push(g + ': ' + (byGate[g] ? byGate[g].name : (lib.name || '')) + ' | ' + (lib.center || ''));
        });
      }
      push(''); push('[GATES]');
      gateNums.forEach(function (g) {
        var e = byGate[g], lib = (DATA.gateLib || {})[g] || {};
        var side = e.sides.personality && e.sides.design ? 'Both'
          : e.sides.personality ? 'Personality' : 'Design';
        push(g + ': ' + e.name + ' | ' + (lib.center || '') + ' (' + side + ')');
      });
      ['personality', 'design'].forEach(function (side) {
        var rows = (DATA.placements || []).filter(function (p) { return p.side === side; });
        if (!rows.length) return;
        push(''); push('[' + side.toUpperCase() + ' ACTIVATIONS]');
        var at = {};
        rows.forEach(function (p) { at[p.planet] = p.gate + '.' + p.line; });
        var pair = function (a, b) {
          if (!at[a] && !(b && at[b])) return null;
          var left = a + ': ' + (at[a] || '-');
          return (b && at[b]) ? left + '    ' + b + ': ' + at[b] : left;
        };
        [pair('Sun', 'Earth'), pair('Moon', ''), pair('North Node', 'South Node'),
         pair('Mercury', 'Venus'), pair('Mars', 'Jupiter'), pair('Saturn', 'Uranus'),
         pair('Neptune', 'Pluto')].forEach(function (r) { if (r) push(r); });
      });
      return L.join(NL);
    };

    var astroText = function () {
      var A = DATA.astro || {}, C = DATA.client || {}, L = [];
      var deg = function (v) {
        var d = Math.floor(v), m = Math.round((v - d) * 60);
        if (m === 60) { d += 1; m = 0; }
        return d + '\u00b0' + (m < 10 ? '0' : '') + m + "'";
      };
      var SIGN = ['Aries', 'Taurus', 'Gemini', 'Cancer', 'Leo', 'Virgo',
        'Libra', 'Scorpio', 'Sagittarius', 'Capricorn', 'Aquarius', 'Pisces'];
      var signAt = function (abs) { return SIGN[Math.floor(abs / 30) % 12] + ' ' + deg(abs % 30); };
      L.push('[METADATA]'); L.push('chart_type: natal'); L.push('');
      L.push('[CHART: ' + C.name + ']');
      L.push('[BIRTHDATA] ' + (C.dates || {}).place + ' | ' + (C.dates || {}).birth);
      L.push('');
      L.push('[ANGLES]');
      L.push('Ascendant: ' + signAt(A.ascendant || 0));
      L.push('Midheaven: ' + signAt(A.mc || 0));
      if ((A.houses || []).length) {
        L.push(''); L.push('[HOUSE CUSPS]');
        A.houses.forEach(function (h, i) { L.push((i + 1) + ': ' + h.sign + ' ' + deg(h.position)); });
      }
      L.push(''); L.push('[PLANETS]');
      (A.planets || []).forEach(function (p) {
        L.push((p.label || p.name) + ': ' + deg(p.position) + ' ' + p.sign +
          (p.house ? ', ' + p.house.replace(/_/g, ' ') : ''));
      });
      var asp = (A.aspects || []).filter(function (x) { return x.aspect !== 'conjunction' || true; });
      if (asp.length) {
        L.push(''); L.push('[ASPECTS]');
        asp.slice().sort(function (a, b) { return Math.abs(a.orbit) - Math.abs(b.orbit); })
          .forEach(function (x) {
            L.push(x.p1_name.replace(/_/g, ' ') + ' ' + x.aspect + ' ' +
              x.p2_name.replace(/_/g, ' ') + ': ' + Math.abs(x.orbit).toFixed(1) + '\u00b0');
          });
      }
      return L.join(NL);
    };

    btn.onclick = function () {
      var txt = body.classList.contains('view-astro') ? astroText() : hdText();
      var done = function (ok) {
        btn.textContent = ok ? 'Copied' : 'Press Cmd C';
        setTimeout(function () { btn.textContent = 'Copy Chart Data'; }, 2000);
      };
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(txt).then(function () { done(true); }, function () { done(false); });
      } else {
        var ta = document.createElement('textarea');
        ta.value = txt; document.body.appendChild(ta); ta.select();
        try { document.execCommand('copy'); done(true); } catch (err) { done(false); }
        document.body.removeChild(ta);
      }
    };

    // The whole chart's data, ready to save as a PDF: what Copy Chart Data
    // gives, both halves, on a page of its own. Opened from the portal's
    // delete window, so a person erasing a chart can keep its data first.
    // Kaycee, 2026-10-11.
    // After the rest of the page has set itself up, so nothing it does later
    // trips over a page that has been replaced.
    if (/[?&]export=data(&|$)/.test(location.search)) setTimeout(function () {
      var esc = function (t) { return String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;'); };
      var parts = [hdText()];
      if (DATA.astro) parts.push(astroText());
      document.title = (DATA.client || {}).name + ' - Chart Data';
      document.body.className = '';
      document.body.innerHTML = '<div style="max-width:760px;margin:0 auto;padding:28px 22px;font-family:Montserrat,-apple-system,sans-serif;color:#1c1a2e">' +
        '<h1 style="font-size:22px;font-weight:600;color:#845095;margin:0 0 18px">' + esc((DATA.client || {}).name) + '</h1>' +
        parts.map(function (t) { return '<pre style="white-space:pre-wrap;font:12px/1.55 Menlo,Consolas,monospace;margin:0 0 26px;page-break-inside:auto">' + esc(t) + '</pre>'; }).join('') +
        '</div>';
      setTimeout(function () { window.print(); }, 600);
    }, 0);
  })();

  // ---- On a phone: the slim top, Circuits as a switch, columns on a tap ----
  // Kaycee, 2026-10-11, from the view-by-view review: "1- yes, great idea"
  // (Circuits a switch on Bodygraph), "2- tap to see" (the planet columns off
  // the drawing). Nothing here touches a desktop: every piece is phone-only
  // by CSS, and the moved buttons go back where they were when wider.
  var phoneMQ = window.matchMedia ? window.matchMedia('(max-width: 760px)') : { matches: false };
  var placeActions = function () {
    var act = document.getElementById('actrow'), sh = document.getElementById('placements');
    if (!act || !sh) return;
    if (phoneMQ.matches) { if (act.parentNode !== sh) sh.appendChild(act); }
    else if (act.parentNode === sh) sh.parentNode.insertBefore(act, sh.nextSibling);
  };
  // What changes the chart goes up top on a phone: the Transit date, and the
  // Relationship person and people buttons, which sat 700px down the panel.
  // A marker keeps each one's place in the panel for when it is wider again.
  var topMoves = ['datesec', 'relpick', 'partyrow'].map(function (id) {
    var el = document.getElementById(id);
    if (!el) return null;
    var mark = document.createComment(id);
    el.parentNode.insertBefore(mark, el);
    return { el: el, mark: mark };
  }).filter(Boolean);
  var placeTop = function () {
    var top = document.getElementById('phonetop');
    if (!top) return;
    topMoves.forEach(function (m) {
      if (phoneMQ.matches) { if (m.el.parentNode !== top) top.appendChild(m.el); }
      else if (m.el.parentNode === top) m.mark.parentNode.insertBefore(m.el, m.mark.nextSibling);
    });
  };
  // A pair's long readings start folded on a phone.
  if (phoneMQ.matches) [].forEach.call(document.querySelectorAll('#relhome > details'), function (d) { d.open = false; });
  if (phoneMQ.addEventListener) phoneMQ.addEventListener('change', function () { placeActions(); placeTop(); phoneBar(); });
  placeActions(); placeTop();
  var circ = document.getElementById('circpill');
  if (circ) circ.onclick = function () { view(curView === 'body' ? 'plain' : 'body'); };
  var visibleCanvas = function () {
    return [].filter.call(document.querySelectorAll('svg.canvas'), function (c) { return getComputedStyle(c).display !== 'none'; })[0];
  };
  // The placement columns stay beside the bodygraph on a phone, slim: the
  // glyph and gate.line in type large enough to read, running the height of
  // the drawing, with the bodygraph narrowed between them. Kaycee,
  // 2026-10-11: they "need to be columns", that is how people are used to
  // seeing them, and the link she teaches with ("if someone clicks the gate in
  // the placement table it highlights it in the bodygraph") has to stay on
  // screen. A drawer and a sheet both broke it; the way the established apps
  // lay it out (her screenshots) keeps it. Each row is the drawing's own row
  // retold: same data-side and data-planet, so a tap reads exactly as a hover
  // does on a desktop and a gate lights its row here through litGate.
  var cols = null, BG = 0.82;
  var placeCols = function () {
    var canvas = visibleCanvas();
    if (!cols || !canvas) return;
    canvas.style.marginBottom = '';
    var s = cols.parentNode.getBoundingClientRect(), r = canvas.getBoundingClientRect();
    cols.style.top = (r.top - s.top) + 'px';
    cols.style.minHeight = '';
    // a narrowed bodygraph can be shorter than its columns: the drawing's
    // space grows to hold them, so they never run into the panel below
    var over = cols.getBoundingClientRect().bottom - r.bottom;
    if (over > 0) canvas.style.marginBottom = (over + 10) + 'px';
  };
  // A pair's column, as the browser version draws it: one per person, each row
  // the glyph, then their Personality gate in their dark colour and their
  // Design gate in the light one, under PERS and DESIGN. The name is not
  // repeated over the column: the names over the drawing carry the same two
  // colours. Kaycee, 2026-10-11: "If we have to remove the names from the
  // columns that's fine, you can indicate by color who is who at the top."
  var pairRows = function (t, col, h) {
    var NS = 'http://www.w3.org/2000/svg', w = 150, byY = {};
    [].forEach.call(t.children, function (el) {
      var y = el.tagName === 'text' ? +el.getAttribute('y') : null;
      if (el.tagName === 'g') { var l = el.querySelector('line'); y = l ? Math.round(+l.getAttribute('y1') + 10.5) : null; }
      if (y == null || isNaN(y)) return;
      (byY[y] = byY[y] || []).push(el);
    });
    var ys = Object.keys(byY).map(Number).sort(function (a, b) { return a - b; });
    var labels = ys.filter(function (y) { return y > 18 && y < 50; })[0];
    h.textContent = '';
    if (labels != null) {
      // PERS and DESIGN, in their colours, over the two numbers
      var hr = document.createElement('div'); hr.className = 'srow shead2';
      hr.appendChild(document.createElement('span')).className = 'sg';
      byY[labels].sort(function (a, b) { return +a.getAttribute('x') - +b.getAttribute('x'); }).forEach(function (tx) {
        var sp = document.createElement('span'); sp.className = 'sn'; sp.textContent = tx.textContent;
        sp.style.color = tx.getAttribute('fill'); hr.appendChild(sp);
      });
      h.appendChild(hr);
    }
    ys.filter(function (y) { return y >= 50; }).forEach(function (y) {
      var d = document.createElement('div'); d.className = 'srow';
      var gcell = document.createElement('span'); gcell.className = 'sg'; d.appendChild(gcell);
      var nums = [];
      byY[y].forEach(function (el) {
        var x = el.tagName === 'text' ? +el.getAttribute('x') : w / 2;
        if (Math.abs(x - w / 2) < 6) {
          var mini = document.createElementNS(NS, 'svg'); mini.setAttribute('class', 'sgl');
          mini.appendChild(el.cloneNode(true));
          mini.setAttribute('viewBox', (w / 2 - 9) + ' ' + (y - 13) + ' 18 18');
          gcell.appendChild(mini);
        } else nums.push(el);
      });
      nums.sort(function (a, b) { return +a.getAttribute('x') - +b.getAttribute('x'); });
      // two number cells always, so a planet with only one side keeps its column
      [w * 0.3, w * 0.78].forEach(function (cx) {
        var n = document.createElement('span'); n.className = 'sn';
        var tx = nums.filter(function (e) { return Math.abs(+e.getAttribute('x') - cx) < 8; })[0];
        if (tx) { n.textContent = tx.textContent; n.style.color = tx.getAttribute('fill'); }
        d.appendChild(n);
      });
      col.appendChild(d);
    });
  };
  var buildCols = function () {
    [].forEach.call(document.querySelectorAll('div.sidecols'), function (c) { c.remove(); }); cols = null;
    document.body.classList.remove('has-sidecols');
    [].forEach.call(document.querySelectorAll('svg.canvas'), function (c) { c.style.width = ''; c.style.marginLeft = ''; c.style.marginBottom = ''; });
    if (!phoneMQ.matches) return;
    var canvas = visibleCanvas();
    if (!canvas) return;
    var tables = [].filter.call(canvas.querySelectorAll(':scope > .ptable'), function (t) { return getComputedStyle(t).display !== 'none'; });
    if (!tables.length) return;
    var x = function (t) { return t.getBoundingClientRect().left; };
    tables.sort(function (a, b) { return x(a) - x(b); });
    cols = document.createElement('div'); cols.className = 'sidecols';
    // The name, and a transit's moment under it, written over the drawing at
    // the columns' own size: narrowing the bodygraph would otherwise shrink
    // them to about 7px, half the size of the columns beside it.
    var head = document.createElement('div'); head.className = 'sname';
    [].forEach.call(canvas.querySelectorAll(':scope > .cname, :scope > .tname'), function (tx) {
      if (!tx.textContent.trim() || getComputedStyle(tx).display === 'none') return;
      var line = document.createElement('div');
      // a pair's heading is each name in its own colour: kept, so the colours
      // say whose column is whose
      if (tx.querySelector('tspan')) {
        [].forEach.call(tx.querySelectorAll('tspan'), function (ts) {
          var sp = document.createElement('span'); sp.textContent = ts.textContent;
          if (ts.getAttribute('fill')) sp.style.color = ts.getAttribute('fill');
          if (ts.getAttribute('font-weight')) sp.style.fontWeight = ts.getAttribute('font-weight');
          line.appendChild(sp);
        });
      } else line.textContent = tx.textContent.trim();
      if (tx.classList.contains('tname')) line.className = 'sdate';
      head.appendChild(line);
    });
    cols.appendChild(head);
    var row = document.createElement('div'); row.className = 'scols'; cols.appendChild(row);
    // the name over the drawing sets the type for every word in the columns
    var nameEl = canvas.querySelector('.cname');
    var vbw = (canvas.getAttribute('viewBox') || '0 0 976').split(/[ ,]+/).map(Number)[2];
    if (nameEl) {
      var ncs = getComputedStyle(nameEl);
      var px = parseFloat(nameEl.getAttribute('font-size') || ncs.fontSize) * canvas.getBoundingClientRect().width / vbw;
      // half the name's full-width size: the bodygraph is the star (Kaycee,
      // 2026-10-11: "make the text in the tables and the name about half that
      // size. The bodygraph image is SUPER small")
      cols.style.fontFamily = ncs.fontFamily; cols.style.fontWeight = ncs.fontWeight; cols.style.fontSize = (px * 0.55).toFixed(2) + 'px';
    }
    tables.forEach(function (t, i) {
      var G = 0;
      [].forEach.call(t.querySelectorAll('.pgl'), function (g) { var b = g.getBBox(); G = Math.max(G, b.width, b.height); });
      G += 2;
      var col = document.createElement('div');
      // the side it sits on in the drawing, so a lone Transit column stays
      // on the right as it is on a desktop
      var cr = canvas.getBoundingClientRect(), tr = t.getBoundingClientRect();
      var onLeft = tr.left + tr.width / 2 < cr.left + cr.width / 2;
      col.className = 'scol ' + (onLeft ? 'left' : 'right') + ' s-' + t.getAttribute('data-side');
      var head = t.querySelector(':scope > text');
      var h = document.createElement('div'); h.className = 'shead';
      // Delphi's own column, as the desktop draws it: the heading in its
      // side's colour over a rule of the same colour (Kaycee, 2026-10-11: "We
      // are Delphi and we want our style to stand out")
      if (head && head.getAttribute('fill')) h.style.color = head.getAttribute('fill');
      var rule = t.querySelector(':scope > line');
      if (rule && rule.getAttribute('stroke')) h.style.borderBottomColor = rule.getAttribute('stroke');
      h.textContent = head ? head.textContent.trim() : '';
      col.appendChild(h);
      if (/^pair-/.test(t.getAttribute('data-side') || '')) { pairRows(t, col, h); row.appendChild(col); return; }
      [].forEach.call(t.querySelectorAll('.prow, .trow'), function (row) {
        var d = document.createElement('div');
        d.className = row.getAttribute('class');
        // the row's own tint, every other row, as on the desktop
        var bgr = row.querySelector(':scope > rect');
        if (bgr && bgr.getAttribute('fill') && bgr.getAttribute('fill') !== 'transparent') d.style.background = bgr.getAttribute('fill');
        [].forEach.call(row.attributes, function (a) { if (a.name.indexOf('data-') === 0) d.setAttribute(a.name, a.value); });
        // the glyph as the chart draws it (Uranus, for one, is drawn in lines,
        // not a font character), then the numbers and any variable arrow
        // every glyph at one scale, centred in the same square, so a small
        // symbol is not blown up to the size of a large one
        var gcell = document.createElement('span'); gcell.className = 'sg'; d.appendChild(gcell);
        var pg = row.querySelector('.pgl');
        if (pg) {
          var mini = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
          mini.setAttribute('class', 'sgl');
          mini.appendChild(pg.cloneNode(true)); gcell.appendChild(mini);
          var gb = pg.getBBox(), cx = gb.x + gb.width / 2, cy = gb.y + gb.height / 2;
          mini.setAttribute('viewBox', (cx - G / 2) + ' ' + (cy - G / 2) + ' ' + G + ' ' + G);
        }
        // each number in its own colour: a transit's combined column carries
        // the design and the personality side by side, red and black
        var ncell = document.createElement('span'); ncell.className = 'sn';
        var acell = document.createElement('span'); acell.className = 'sa';
        [].filter.call(row.querySelectorAll('text'), function (tx) { return !tx.closest('.pgl') && tx.textContent.trim(); })
          .forEach(function (tx) {
            var v = tx.textContent.trim();
            // a variable's arrow has a cell of its own, so numbers line up
            if (!/[0-9]/.test(v)) { acell.textContent = v; if (tx.getAttribute('fill')) acell.style.color = tx.getAttribute('fill'); return; }
            var sp = document.createElement('span');
            sp.textContent = (ncell.childNodes.length ? ' ' : '') + v;
            if (tx.getAttribute('fill')) sp.style.color = tx.getAttribute('fill');
            ncell.appendChild(sp);
          });
        d.appendChild(ncell); d.appendChild(acell);
        col.appendChild(d);
      });
      row.appendChild(col);
    });
    document.querySelector('.stage').appendChild(cols);
    document.body.classList.add('has-sidecols');
    // one width for every number in a column, so they line up on the decimal
    var alignNumbers = function () {
      // per position in the row: a pair's PERS numbers share one width and
      // its DESIGN numbers another
      [].forEach.call(cols.querySelectorAll('.scol'), function (c) {
        var rows = c.querySelectorAll('.prow, .trow, .srow'), w = [];
        [].forEach.call(c.querySelectorAll('.sn'), function (n) { n.style.width = ''; });
        [].forEach.call(rows, function (r) { [].forEach.call(r.querySelectorAll('.sn'), function (n, i) { w[i] = Math.max(w[i] || 0, n.getBoundingClientRect().width); }); });
        [].forEach.call(rows, function (r) { [].forEach.call(r.querySelectorAll('.sn'), function (n, i) { n.style.width = Math.ceil(w[i]) + 'px'; }); });
      });
    };
    alignNumbers();
    // each column as wide as its rows need; the bodygraph takes what is left
    var sw = cols.getBoundingClientRect().width, cs = cols.querySelectorAll('.scol');
    var widthOf = function () { return [].reduce.call(cs, function (a, c) { return a + c.getBoundingClientRect().width; }, 0); };
    var used = widthOf();
    // Too wide to leave the bodygraph its room (a transit's two-number
    // column): everything in the columns, the name included, comes down in
    // size together, so it all stays one size.
    var room = sw * (1 - 0.46) - 8;
    if (used > room) {
      cols.style.fontSize = (parseFloat(getComputedStyle(cols).fontSize) * room / used).toFixed(2) + 'px';
      alignNumbers(); used = widthOf();
    }
    var bg = Math.max(0.46, Math.min(BG, (sw - used - 8) / sw));
    var lc = cols.querySelector('.scol.left'), leftW = lc ? lc.getBoundingClientRect().width : 0;
    // centred in the space between the two columns, which can differ in width
    var start = leftW + (sw - used - bg * sw) / 2;
    canvas.style.width = (146 * bg) + '%';
    canvas.style.marginLeft = (start / sw * 100 - 22.4 * bg) + '%';
    placeCols();
  };
  document.addEventListener('click', function (e) {
    var row = e.target.closest && e.target.closest('.sidecols .prow, .sidecols .trow');
    if (!row) return;
    // the drawing's own hover, so a row tapped here reads as a desktop hover:
    // its gate lit on the bodygraph, its details beside it
    e.stopPropagation();
    row.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: e.clientX, clientY: e.clientY }));
  }, true);
  window.addEventListener('resize', placeCols);
  if (window.ResizeObserver) new ResizeObserver(placeCols).observe(document.querySelector('.stage'));
  // Circuits above the drawing; the columns build themselves with each view.
  var phoneBar = function () {
    if (circ) circ.classList.toggle('on', curView === 'body');
    buildCols();
  };
  phoneBar();
  // The drawing repaints its columns after the view opens: a second person's
  // pair columns arrive once their chart loads, and a transit's numbers change
  // with the date. The slim columns are rebuilt each time, just after the
  // drawing has finished. Kaycee, 2026-10-11: "in relationship view it still
  // only shows my placements."
  ['delphi:connection', 'delphi:transit'].forEach(function (name) {
    document.addEventListener(name, function () { setTimeout(phoneBar, 60); });
  });
  // So is any change to what the page shows (Transit Only or over the chart,
  // the people buttons, a side switched off), all of which are classes on the
  // body. Its own marker is left out, or rebuilding would set it off again.
  var lastState = '', stateTimer = 0;
  new MutationObserver(function () {
    var now = body.className.split(' ').filter(function (c) { return c && c !== 'has-sidecols'; }).join(' ');
    if (now === lastState) return;
    lastState = now;
    clearTimeout(stateTimer); stateTimer = setTimeout(phoneBar, 60);
  }).observe(body, { attributes: true, attributeFilter: ['class'] });
  // Pinch inside a wheel on a phone, by its viewBox, so the page itself never
  // zooms and every hover and tap keeps working on the drawing.
  var wheelZoom = function (svg) {
    if (!svg || svg.getAttribute('data-zoom')) return;
    svg.setAttribute('data-zoom', '1');
    var base = (svg.getAttribute('viewBox') || '').split(/[ ,]+/).map(Number);
    if (base.length !== 4) return;
    var vb = base.slice(), pts = {}, pinch = null, drag = null, lastTap = 0;
    var set = function () {
      var k = base[2] / vb[2];
      if (k <= 1.001) { vb = base.slice(); }
      vb[0] = Math.min(Math.max(vb[0], base[0]), base[0] + base[2] - vb[2]);
      vb[1] = Math.min(Math.max(vb[1], base[1]), base[1] + base[3] - vb[3]);
      svg.setAttribute('viewBox', vb.join(' '));
      svg.classList.toggle('zoomed', k > 1.001);
    };
    var at = function (x, y) { var r = svg.getBoundingClientRect(); return [vb[0] + (x - r.left) / r.width * vb[2], vb[1] + (y - r.top) / r.height * vb[3]]; };
    svg.addEventListener('pointerdown', function (e) {
      if (e.pointerType !== 'touch' || !phoneMQ.matches) return;
      pts[e.pointerId] = [e.clientX, e.clientY];
      var ids = Object.keys(pts);
      if (ids.length === 2) {
        var a = pts[ids[0]], b = pts[ids[1]];
        pinch = { d: Math.max(120, Math.hypot(a[0] - b[0], a[1] - b[1])), w: vb[2], h: vb[3] }; drag = null;
      } else if (ids.length === 1) {
        var now = Date.now();
        if (now - lastTap < 300) { vb = base.slice(); set(); }
        lastTap = now;
        if (svg.classList.contains('zoomed')) drag = { x: e.clientX, y: e.clientY, vb: vb.slice() };
      }
    });
    svg.addEventListener('pointermove', function (e) {
      if (!pts[e.pointerId]) return;
      pts[e.pointerId] = [e.clientX, e.clientY];
      var ids = Object.keys(pts);
      if (pinch && ids.length >= 2) {
        var a = pts[ids[0]], b = pts[ids[1]], d = Math.max(120, Math.hypot(a[0] - b[0], a[1] - b[1]));
        var mid = at((a[0] + b[0]) / 2, (a[1] + b[1]) / 2);
        var k = Math.min(6, Math.max(1, (base[2] / pinch.w) * d / pinch.d));
        var w = base[2] / k, h = base[3] / k;
        vb = [mid[0] - (mid[0] - vb[0]) * w / vb[2], mid[1] - (mid[1] - vb[1]) * h / vb[3], w, h];
        set();
      } else if (drag) {
        var r = svg.getBoundingClientRect();
        vb[0] = drag.vb[0] - (e.clientX - drag.x) / r.width * vb[2];
        vb[1] = drag.vb[1] - (e.clientY - drag.y) / r.height * vb[3];
        set();
      }
    });
    var lift = function (e) { delete pts[e.pointerId]; if (Object.keys(pts).length < 2) pinch = null; if (!Object.keys(pts).length) drag = null; };
    window.addEventListener('pointerup', lift); window.addEventListener('pointercancel', lift);
  };
  // The wheels take Safari's own pinch, as the bodygraph always has: it is
  // the smoothest there is, and nothing on a wheel needs its own (Kaycee,
  // 2026-10-11). wheelZoom is kept, unused, should a wheel ever need it.

  var va0 = document.getElementById('vAstro');
  if (va0) va0.onclick = function () { view('astro'); };
  var vw0 = document.getElementById('vWorld');
  if (vw0) vw0.onclick = function () { view('world'); };


  // The Astrology view answers with astrology. The Human Design sections of the
  // home tab are hidden by CSS in this view and these stand in their place, so
  // the panel is talking about the same chart as the wheel beside it.
  if (DATA.astro) {
    var A = DATA.astro;
    // The two sides, named once. Everything that looks a placement up has to
    // ask for a side rather than assume the wheel on screen is the birth one,
    // because it may be the design chart, with the personality as its ring.
    var PERS = DATA.astro, DES = DATA.astro.design || null;
    var HOUSE_N = { First_House: 1, Second_House: 2, Third_House: 3, Fourth_House: 4,
      Fifth_House: 5, Sixth_House: 6, Seventh_House: 7, Eighth_House: 8,
      Ninth_House: 9, Tenth_House: 10, Eleventh_House: 11, Twelfth_House: 12 };
    var ZSIGN = ['Aries', 'Taurus', 'Gemini', 'Cancer', 'Leo', 'Virgo',
      'Libra', 'Scorpio', 'Sagittarius', 'Capricorn', 'Aquarius', 'Pisces'];
    var MINOR_PT = { Chiron: 1, Mean_Lilith: 1, Mean_Node: 1, True_Node: 1 };
    var CLASSIC = { conjunction: 1, opposition: 1, square: 1, trine: 1, sextile: 1 };
    var dg = function (v) {
      var d = Math.floor(v), m = Math.round((v - d) * 60);
      if (m === 60) { d += 1; m = 0; }
      return d + '\u00b0' + (m < 10 ? '0' : '') + m + "'";
    };
    var pretty = function (n) { return n.replace(/_/g, ' '); };
    // Which gate a planet sits in. The astrology endpoint calls the nodes
    // True_Node and Mean_Node; the chart calls them North Node and South Node,
    // so match on the label the data carries rather than the raw key. One
    // lookup, used by both the hover and the click, so they cannot drift apart.
    // One tooltip for a planet, wherever it is hovered: the wheel, the summary
    // lines, or the placements list. Built once so the three cannot drift.
    var planetTip = function (nm, side, who) {
      // A transit column header is a transiting body. Kaycee hovered the
      // transit Neptune on the grid and was given the chart's Neptune in
      // Libra, with its gate and a natal reading attached. 2026-10-05.
      var isTr = side === 'transit';
      var pl = byName(nm, side, who);
      if (!pl) return '';
      var pill = function (w) {
        if (!w) return '';
        return '<span class="pill ' + esc(String(w).toLowerCase()) + '">' + esc(w) + '</span>';
      };
      var sideNm = isTr ? 'Transit ' : (side === 'design' ? 'Design ' : '');
      // The chart's gate for this body is not the transiting body's gate.
      // The person was handed in and then not passed on, so the Gate pill in
      // EVERY tooltip was read out of this chart whoever was being hovered.
      // That is why fixing one surface after another never finished it: the
      // leak was inside the thing they all call. Kaycee, 2026-10-08: "How do
      // we get this right? This feels like everything is going off the rails."
      var g = isTr ? 0 : gateForPlanet(nm, side, who);
      return '<b>' + esc(sideNm + (pl.label || pretty(pl.name))) + ' in ' + esc(pl.sign) +
        ' ' + dg(pl.position) + '</b>' +
        pill(pl.quality) + pill(pl.element) +
        (HOUSE_N[pl.house] ? '<span class="pill house">House ' + HOUSE_N[pl.house] + '</span>' : '') +
        (g ? '<span class="pill house">Gate ' + g + '</span>' : '') +
        (!isTr && planetBasic(pl.label || pretty(pl.name))
          ? '<br><span style="opacity:.78">' +
            esc(planetBasic(pl.label || pretty(pl.name))) + '</span>' : '') +
        (isTr && window.__trTimingHtml ? window.__trTimingHtml(nm) : '');
    };

    // The geometry of an aspect, which is fact rather than interpretation.
    // What each one MEANS is Kaycee's to write; this says only what it is.
    var ASPECT_GEOMETRY = {
      conjunction: 'Two planets at the same degree, 0 degrees apart.',
      opposition: 'Two planets facing each other across the wheel, 180 degrees apart.',
      square: 'Two planets 90 degrees apart, a quarter of the wheel.',
      trine: 'Two planets 120 degrees apart, a third of the wheel.',
      sextile: 'Two planets 60 degrees apart, a sixth of the wheel.',
      quincunx: 'Two planets 150 degrees apart.',
      quintile: 'Two planets 72 degrees apart, a fifth of the wheel.',
      semisextile: 'Two planets 30 degrees apart.'
    };

    var gateForPlanet = function (nm, side, who) {
      var src = chartFor(who, side);
      var pl = ((src.planets) || []).filter(function (x) { return x.name === nm; })[0];
      var want = String((pl && pl.label) || nm).replace('_', ' ').toLowerCase();
      // The second person's gates live on the connection, not in this page's
      // own placement list, so their row lights their gate and not the client's.
      var C = DATA.connection;
      if (who === 'b' && C && C.b) {
        var theirs = (side === 'design' ? C.b.design : C.b.personality) || [];
        var m = theirs.filter(function (q) {
          return String(q.planet || '').replace('_', ' ').toLowerCase() === want;
        })[0];
        return m ? m.gate : null;
      }
      var hit = (DATA.placements || []).filter(function (q) {
        return q.side === side && q.planet.toLowerCase() === want;
      })[0];
      return hit ? hit.gate : null;
    };

    var labelOf = function (n) {
      var p = byName(n);
      return p && p.label ? p.label : pretty(n);
    };
    // The design side is a different reading of the same planet, with its own
    // sign, degree and house. Looking one up by name alone returns the
    // personality reading, so a design glyph drawn in exactly the right place
    // reported the wrong coordinates. The side is not optional.
    // Which person's chart to read. Without this, hovering the second person's
    // glyph looked their planet up in the first person's chart and reported the
    // wrong sign and degree for every one of their placements.
    var chartFor = function (who, side) {
      var C = DATA.connection;
      if (who === 'b' && C) return side === 'design' ? (C.astroDesign || {}) : (C.astro || {});
      return side === 'design' ? (DES || {}) : (PERS || {});
    };
    // The ONE place that answers "a body of this name, on this side: which set
    // does it come from?" Four surfaces used to decide this for themselves (the
    // wheel's hover, its click, the grid's column headers, and the wheel's own
    // main ring under Transit Only) and all four quietly treated an unknown
    // side as the personality. So a transiting body was answered out of the
    // birth chart: Kaycee was told transit Neptune was in Libra, which is where
    // her chart's Neptune is, while the sky had it in Aries. Each of those was
    // fixed on its own and the next surface still had it, which is why this
    // lives in one function now. A side nobody recognises returns nothing
    // rather than somebody else's placement. 2026-10-05.
    var byName = function (n, side, who) {
      if (side === 'transit') {
        var tl = window.__transitSet || [];
        for (var t = 0; t < tl.length; t++) if (tl[t].name === n) return tl[t];
        return null;
      }
      var list = (chartFor(who, side).planets) || [];
      for (var i = 0; i < list.length; i++) if (list[i].name === n) return list[i];
      return null;
    };
    var sun = byName('Sun'), moon = byName('Moon');

    // Which side the panel is describing, and the facts the provider does not
    // send for it. Kaycee's list, 2026-10-05.
    var EX = DATA.astroExtras || null;
    var curSide = 'personality';
    var extras = function (side) {
      if (!EX) return null;
      return (side || curSide) === 'design' ? EX.design : EX.personality;
    };
    var RULER = (DATA.astroRulers || { sign: {}, house: {} });
    var houseSystem = 'placidus';

    // Earth is a Human Design placement with its own gate, line, colour, tone
    // and base, so its coordinate is read from that data rather than taken as
    // the Sun's opposite. It sits where Ra puts it, straight after the Sun.
    var planetsOf = function (side) {
      var src = (side || curSide) === 'design' ? (DES || PERS) : PERS;
      return ((src && src.planets) || []);
    };

    // The house a placement falls in, under whichever system is chosen. Whole
    // Sign, Equal and Porphyry are arithmetic on an Ascendant already in hand,
    // so they switch on a page that has already been built; Placidus is the
    // provider's own answer and is left exactly as it came.
    var cuspsNow = function (side) {
      var x = extras(side);
      if (!x || houseSystem === 'placidus') return null;
      return x.cusps[houseSystem] || null;
    };
    var houseNumber = function (pl, side) {
      var c = cuspsNow(side);
      if (!c) return HOUSE_N[pl.house] || '';
      var norm = function (d) { return ((d % 360) + 360) % 360; };
      for (var i = 0; i < 12; i++) {
        var span = norm(c[(i + 1) % 12] - c[i]);
        if (norm(pl.abs_pos - c[i]) < span) return i + 1;
      }
      return 1;
    };

    var retroOf = function (name, side) {
      var x = extras(side);
      return !!(x && x.retrograde && x.retrograde[name] === true);
    };
    var combustOf = function (name, side) {
      var x = extras(side);
      if (!x) return null;
      var hit = (x.combust || []).filter(function (c) { return c.planet === name && c.combust; })[0];
      return hit || null;
    };
    var dignityOf = function (name, side) {
      var x = extras(side);
      return (x && x.dignity && x.dignity[name]) || '';
    };
    /** The small subscript capital R Kaycee asked for, 2026-10-05. */
    var retroMark = function (name, side) {
      return retroOf(name, side) ? '<sub class="retro">R</sub>' : '';
    };
    var marks = function (name, side) {
      var out = retroMark(name, side);
      var c = combustOf(name, side);
      if (c) out += '<span class="cbst" data-cbst="' + esc(String(Math.round(c.separation * 100) / 100)) +
        '|' + esc(String(c.limit)) + '">C</span>';
      // A glyph here would collide with the bodygraph's own filled and open
      // vocabulary, so dignity is a word, short enough to sit in the row.
      var d = dignityOf(name, side);
      if (d) out += '<span class="dgn ' + esc(d) + '">' + (d === 'domicile' ? 'dom' : 'det') + '</span>';
      return out;
    };

    /** A collapsed section inside a section. Both sides, each closed. */
    var sub = function (label, inner) {
      return '<details class="drop sub"><summary>' + label + '</summary>' + inner + '</details>';
    };

    var paintAstroMeta = function () {
    // Read again on every paint, FOR THE SIDE ON SCREEN. Without the side the
    // lookup answers with the personality every time, so these two lines sat
    // on the birth chart while the four angles under them followed the switch:
    // Kaycee, 2026-10-05, "The Sun and Moon info in the control panel need to
    // change with the personality/design buttons like the others do."
    sun = byName('Sun', curSide); moon = byName('Moon', curSide);
    var relMeta = (body.classList.contains('mod-relation') && DATA.connection
      && DATA.connection.astro) ? DATA.connection : null;
    if (relMeta) {
      // The four headline placements read as a table too, so the pair lines up
      // the same way it does everywhere else on this view.
      var t = {};
      // The other person has two sides as well. This column was always their
      // personality, so switching to Design changed one column and not the
      // other. Kaycee, 2026-10-08: "his info in the control panel doesn't
      // change when design is selected."
      var theirSide = chartFor('b', curSide);
      (theirSide.planets || []).forEach(function (p) { t[p.name] = p; });
      var sgn = function (deg) {
        return ZSIGN[Math.floor(deg / 30) % 12] + ' ' + dg(deg % 30);
      };
      var mrow = function (label, mark, mine, theirs) {
        return '<div class="lb"' + mark + '>' + label + '</div>' +
          '<div class="vl"' + mark + ' data-person="a">' + mine + '</div>' +
          '<div class="vl"' + mark + ' data-person="b">' + theirs + '</div>';
      };
      document.getElementById('astrometa').innerHTML =
        '<div class="ptbl">' +
        '<div class="hd"></div>' +
        '<div class="hd" style="color:#845095">' + esc(relMeta.a.name) + '</div>' +
        '<div class="hd" style="color:#0d9488">' + esc(relMeta.b.name) + '</div>' +
        (sun ? mrow('Sun', ' data-prow="Sun"', sun.sign + ' ' + dg(sun.position),
          t.Sun ? esc(t.Sun.sign) + ' ' + dg(t.Sun.position) : '\u2014') : '') +
        (moon ? mrow('Moon', ' data-prow="Moon"', moon.sign + ' ' + dg(moon.position),
          t.Moon ? esc(t.Moon.sign) + ' ' + dg(t.Moon.position) : '\u2014') : '') +
        mrow('Ascendant', ' data-angrow="As"', sgn(A.ascendant), sgn(theirSide.ascendant)) +
        mrow('Midheaven', ' data-angrow="Mc"', sgn(A.mc), sgn(theirSide.mc)) +
        '</div>';
      return;
    }
    // All four angles, not two. Kaycee, 2026-10-05: "Add IC and Descendant."
    // The Descendant and IC are the exact opposites of the Ascendant and
    // Midheaven, so they are read from them rather than asked for.
    var angleRow = function (mark, label, deg) {
      var d = ((deg % 360) + 360) % 360;
      var sgn = ZSIGN[Math.floor(d / 30) % 12];
      return '<div class="line pl-row" data-angrow="' + mark + '"><span>' + label + '</span> ' +
        sgn + ' ' + dg(d % 30) +
        (RULER.sign[sgn] ? '<i class="rul">' + esc(RULER.sign[sgn]) + '</i>' : '') + '</div>';
    };
    // Both of these carry the ruler of their sign, the same as the angles.
    var lumRow = function (p, label) {
      if (!p) return '';
      var r = RULER.sign[p.sign];
      return '<div class="line pl-row" data-prow="' + label + '" data-side="' + curSide + '">' +
        '<span>' + label + '</span> ' + esc(p.sign) + ' ' + dg(p.position) +
        (r ? '<i class="rul">' + esc(r) + '</i>' : '') + '</div>';
    };
    document.getElementById('astrometa').innerHTML =
      lumRow(sun, 'Sun') + lumRow(moon, 'Moon') +
      angleRow('As', 'Ascendant', A.ascendant) +
      angleRow('Ds', 'Descendant', A.ascendant + 180) +
      angleRow('Mc', 'Midheaven', A.mc) +
      angleRow('Ic', 'Imum Coeli', A.mc + 180);
    };
    window.__paintAstroMeta = paintAstroMeta;
    paintAstroMeta();

    // On a connection the placements read as a table, both people side by side,
    // the same shape the bodygraph view uses. Alone it stays a plain list.
    // Named, because the pair can arrive or leave long after this runs.
    var paintAstroRows = function () {
    var relAstro = (body.classList.contains('mod-relation') && DATA.connection
      && DATA.connection.astro) ? DATA.connection : null;
    if (relAstro) {
      var them = {};
      // their side of the reading, the same side this person's column is on
      (chartFor('b', curSide).planets || []).forEach(function (p) { them[p.name] = p; });
      document.getElementById('astroplanets').innerHTML =
        '<div class="ptbl">' +
        '<div class="hd"></div>' +
        '<div class="hd" style="color:#845095">' + esc(relAstro.a.name) + '</div>' +
        '<div class="hd" style="color:#0d9488">' + esc(relAstro.b.name) + '</div>' +
        A.planets.map(function (p) {
          var q = them[p.name];
          var pr = ' data-prow="' + esc(p.name) + '"';
          return '<div class="lb"' + pr + '>' +
            esc(p.label || pretty(p.name)) + '</div>' +
            '<div class="vl"' + pr + ' data-person="a">' + esc(p.sign) + ' ' + dg(p.position) + '</div>' +
            '<div class="vl"' + pr + ' data-person="b">' +
            (q ? esc(q.sign) + ' ' + dg(q.position) : '\u2014') + '</div>';
        }).join('') + '</div>';
    } else {
      // Kaycee, 2026-10-05: "if they can be on the same table without looking
      // crowded then put them on one table, if they look crowded put them in
      // two tables in sub-toggles, I'm worried that the house number will make
      // it too crowded."
      //
      // Built both ways and measured at the panel's real width. One table
      // overflowed at 315 pixels against 272 available, and the design column
      // clipped, exactly the worry she named. So it is two, each side in its
      // own sub-toggle, with the coordinate and the house as columns inside.
      var sideRows = function (side) {
        return '<div class="ptbl aptbl">' +
          planetsOf(side).map(function (p) {
            // Every cell carries the side, not just the coordinate: the hover
            // reads it off whichever one the pointer is over.
            var pr = ' data-prow="' + esc(p.name) + '" data-side="' + side + '"';
            return '<div class="lb"' + pr + '>' + esc(p.label || pretty(p.name)) + '</div>' +
              '<div class="vl"' + pr + '>' + esc(p.sign) + ' ' +
              dg(p.position) + marks(p.name, side) + '</div>' +
              '<div class="vl hn"' + pr + '>' + houseNumber(p, side) + '</div>';
          }).join('') + '</div>';
      };
      var hasDes = !!(EX && EX.design && DES);
      document.getElementById('astroplanets').innerHTML = hasDes
        ? sub('Personality', sideRows('personality')) + sub('Design', sideRows('design'))
        : sideRows('personality');
    }
    };
    window.__paintAstroRows = paintAstroRows;
    paintAstroRows();

    // hovering a row in the panel lights that planet on the wheel, the same way
    // the stats rows light gates. The chart is the answer to the list.
    var wheelEl = document.querySelector('.astro');
    var rowsEl = document.getElementById('astroplanets');
    if (wheelEl && rowsEl) {
      var lightSign = function (nm, side, who) {
        var src = chartFor(who, side);
        var pl = ((src.planets) || []).filter(function (x) { return x.name === nm; })[0];
        if (!pl) return;
        var sb = wheelEl.querySelector('path.signband[data-asign="' + pl.sign + '"]');
        if (sb) sb.classList.add('hov-band');
      };
      var lightGate = function (nm, side, who) {
        var g = gateForPlanet(nm, side, who);
        if (!g) return;
        [].forEach.call(wheelEl.querySelectorAll('.gateband[data-gate="' + g + '"]'),
          function (n) { n.classList.add('hov-band'); });
      };
      // Kaycee, 2026-10-05: "Yes to the Hover Only lines." A synastry line
      // shows for the body or the row being pointed at and for nothing else,
      // so every line on screen is an answer to a question just asked.
      var litCross = function (name, side) {
        [].forEach.call(wheelEl.querySelectorAll('.asp.cross'), function (l) {
          var pair = (l.getAttribute('data-cross') || '').split('|');
          var mine = side === 'design' ? pair[1] === name
            : side === 'personality' ? pair[0] === name
            : (pair[0] === name || pair[1] === name);
          l.classList.toggle('lit', !!mine);
        });
      };
      var litCrossPair = function (p1, p2) {
        [].forEach.call(wheelEl.querySelectorAll('.asp.cross'), function (l) {
          l.classList.toggle('lit', l.getAttribute('data-cross') === p1 + '|' + p2);
        });
      };
      var clearCross = function () {
        [].forEach.call(wheelEl.querySelectorAll('.asp.cross.lit'),
          function (l) { l.classList.remove('lit'); });
      };
      var clearHover = function () {
        clearCross();
        tip.hidden = true;
        [].forEach.call(wheelEl.querySelectorAll('.hov-band'), function (n) { n.classList.remove('hov-band'); });
        [].forEach.call(wheelEl.querySelectorAll('.hov-cusp'), function (n) { n.classList.remove('hov-cusp'); });
        [].forEach.call(wheelEl.querySelectorAll('.hov-glyph'), function (n) { n.classList.remove('hov-glyph'); });
        [].forEach.call(wheelEl.querySelectorAll('.spoke'), function (l) {
          if (l.getAttribute('data-hov')) { l.setAttribute('opacity', '0'); l.removeAttribute('data-hov'); }
        });
      };
      rowsEl.addEventListener('mousemove', function (e) {
        var r = e.target.closest ? e.target.closest('[data-prow]') : null;
        clearHover();
        if (!r) return;
        var nm = r.getAttribute('data-prow');
        // A cell in the second column belongs to the second person, so it reads
        // their placement rather than the client's.
        // A cell belongs to one person, so it lights only theirs. The label at
        // the head of the row belongs to both, so it lights both.
        var who = r.getAttribute('data-person');
        // Which side this row belongs to. It used to be hard-coded to the
        // personality, so hovering a design placement answered with the
        // personality's sign, house and dignity: Kaycee, 2026-10-05, "Why is
        // the design mars in house 12 Aquarius showing an in domicile tag?"
        // Her design Mars is in neither.
        var rside = r.getAttribute('data-side') === 'design' ? 'design' : 'personality';
        litCross(nm, rside);
        showTip(e, planetTip(nm, rside, who));
        var only = who ? '[data-person="' + who + '"]' : '';
        [].forEach.call(
          wheelEl.querySelectorAll('[data-aplanet="' + nm + '"][data-side="' + rside + '"]' + only),
          function (n) { n.classList.add('hov-glyph'); });
        var sp = wheelEl.querySelector('[data-spoke="' + rside + ':' + nm + '"]' + only);
        if (sp) { sp.setAttribute('opacity', '.5'); sp.setAttribute('data-hov', '1'); }
        lightGate(nm, rside, who);
        lightSign(nm, rside, who);
      });
      rowsEl.addEventListener('mouseleave', clearHover);

      // the four summary lines at the top: Sun, Moon, Ascendant, Midheaven
      var metaRows = document.getElementById('astrometa');
      if (metaRows) {
        metaRows.addEventListener('mousemove', function (e) {
          var r = e.target.closest ? e.target.closest('[data-prow],[data-angrow]') : null;
          clearHover();
          if (!r) return;
          var nm = r.getAttribute('data-prow');
          if (nm) {
            // the same side the row is describing, not always the birth one
            // A summary row carries no side of its own: it shows whichever
            // chart the view is reading, so that is the side it answers for.
            var ds = r.getAttribute('data-side');
            var ms = ds ? (ds === 'design' ? 'design' : 'personality') : curSide;
            var mw = r.getAttribute('data-person');
            var mOnly = mw ? '[data-person="' + mw + '"]' : '';
            showTip(e, planetTip(nm, ms, mw));
            [].forEach.call(
              wheelEl.querySelectorAll('[data-aplanet="' + nm + '"][data-side="' + ms + '"]' + mOnly),
              function (n) { n.classList.add('hov-glyph'); });
            var sp = wheelEl.querySelector('[data-spoke="' + ms + ':' + nm + '"]' + mOnly);
            if (sp) { sp.setAttribute('opacity', '.5'); sp.setAttribute('data-hov', '1'); }
            lightGate(nm, ms, mw);
            return;
          }
          // an angle: light it and its opposite, since they are one axis
          var an = r.getAttribute('data-angrow');
          var aa = (DATA.angles || {})[an];
          if (aa) showTip(e, '<b>' + esc(aa[0]) + '</b><span style="opacity:.78">' + esc(aa[1]) + '</span>');
          var pairFor = { As: ['As', 'Ds'], Mc: ['Mc', 'Ic'] };
          (pairFor[an] || [an]).forEach(function (a) {
            var el = wheelEl.querySelector('text[data-angle="' + a + '"]');
            if (el) el.classList.add('hov-glyph');
          });
        });
        metaRows.addEventListener('mouseleave', clearHover);
      }

      // houses: light the house number on the wheel and its cusp
      var hRows = document.getElementById('astrohouses');
      if (hRows) {
        hRows.addEventListener('mousemove', function (e) {
          var r = e.target.closest ? e.target.closest('[data-hrow]') : null;
          clearHover();
          if (!r) return;
          var hn = +r.getAttribute('data-hrow');
          var hh = (DATA.houses || []).filter(function (x) { return x.number === hn; })[0];
          if (hh) {
            showTip(e, '<b>' + esc(hh.name) + '</b>' +
              '<span class="pill house">' + esc(hh.group) + '</span>' +
              '<br><span style="opacity:.78">' + esc(hh.blurb) + '</span>');
          }
          var h = wheelEl.querySelector('text.hnum[data-house="' + hn + '"]');
          if (h) h.classList.add('hov-glyph');
          // and the two cusps that bound it, so the slice reads as a slice
          [hn, hn === 12 ? 1 : hn + 1].forEach(function (c) {
            var cl = wheelEl.querySelector('line.cusp[data-cusp="' + c + '"]');
            if (cl) cl.classList.add('hov-cusp');
          });
          var sec = wheelEl.querySelector('path.housesector[data-hsector="' + hn + '"]');
          if (sec) sec.classList.add('hov-band');
        });
        hRows.addEventListener('mouseleave', clearHover);
      }

      // aspects: light both ends and show the chord between them
      var aRows = document.getElementById('astroaspects');
      if (aRows) {
        aRows.addEventListener('mousemove', function (e) {
          var r = e.target.closest ? e.target.closest('[data-arow]') : null;
          clearHover();
          if (!r) return;
          // The row carries the aspect it was drawn with. Searching A.aspects
          // for the pair by name reported a DIFFERENT measurement between the
          // same two bodies, which is the same fault the grid cells had: the
          // natal Venus-Saturn and the transiting one are unrelated and rarely
          // agree. Transit rows were not in that set at all, so they had no
          // tooltip. 2026-10-05.
          var pair = r.getAttribute('data-arow').split('|');
          var rAsp = r.getAttribute('data-aspect');
          var isTrRow = r.getAttribute('data-pairkind') === 'transit';
          if (rAsp) {
            var geo = ASPECT_GEOMETRY[rAsp] || '';
            showTip(e, '<b>' + esc(labelOf(pair[0])) + ' ' + esc(rAsp) + ' ' +
              (isTrRow ? 'Transit ' : '') + esc(labelOf(pair[1])) + '</b>' +
              '<span class="pill house">orb ' + esc(r.getAttribute('data-orb')) + '\u00b0</span>' +
              (geo ? '<br><span style="opacity:.78">' + esc(geo) + '</span>' : ''));
          }
          // Which side these two belong to. On a synastry row the first body
          // is the personality's and the second the design's; everywhere else
          // both belong to whichever chart the row is listed under.
          var rowSide = r.getAttribute('data-side');
          var synRow = r.getAttribute('data-syn') === '1';
          if (synRow) litCrossPair(pair[0], pair[1]);
          pair.forEach(function (nm, i) {
            var sd = isTrRow ? (i === 0 ? (rowSide === 'design' ? 'design' : 'personality') : 'transit')
              : synRow ? (i === 0 ? 'personality' : 'design')
              : (rowSide === 'design' ? 'design' : 'personality');
            [].forEach.call(wheelEl.querySelectorAll('[data-aplanet="' + nm + '"][data-side="' + sd + '"]'),
              function (n) { n.classList.add('hov-glyph'); });
            var sp = wheelEl.querySelector('[data-spoke="' + sd + ':' + nm + '"]');
            if (sp) { sp.setAttribute('opacity', '.45'); sp.setAttribute('data-hov', '1'); }
            lightGate(nm, sd);
          });
        });
        aRows.addEventListener('mouseleave', clearHover);
      }
    }

    var houseRowsFor = function (side) {
      var src = side === 'design' ? DES : PERS;
      if (!src) return '';
      var c = cuspsNow(side);
      var list = c
        ? c.map(function (lon) {
            var d = ((lon % 360) + 360) % 360;
            return { sign: ZSIGN[Math.floor(d / 30) % 12], position: d % 30 };
          })
        : (src.houses || []);
      return list.map(function (h, i) {
        var r = RULER.sign[h.sign] || '';
        return '<div class="line pl-row" data-hrow="' + (i + 1) + '"><i>House ' + (i + 1) +
          '</i><span>' + esc(h.sign) + ' ' + dg(h.position) + '</span><i class="rul">' + esc(r) + '</i></div>';
      }).join('');
    };

    var paintHouses = function () {
      var box = document.getElementById('astrohouses');
      if (!box) return;
      var hasDesign = !!(EX && EX.design && DES);
      box.innerHTML = hasDesign
        ? sub('Personality', houseRowsFor('personality')) + sub('Design', houseRowsFor('design'))
        : houseRowsFor('personality');
    };
    window.__paintAstroHouses = paintHouses;
    paintHouses();

    // Mode. Kaycee, 2026-10-05: Variables comes off this page and the
    // placements are grouped by modality instead, every mode listed even when
    // it is empty, so a chart with nothing cardinal says so rather than hiding
    // the fact.
    var MODES = ['Cardinal', 'Fixed', 'Mutable'];
    var ELEMENTS = ['Fire', 'Earth', 'Air', 'Water'];
    /**
     * A tally, the same shape as Activations by Astrological Sign on the Stats
     * tab: a label, a bar and a count, with the placements themselves on the
     * mouseover rather than listed out again.
     *
     * One bar per category, not one per side. Kaycee, 2026-10-05: "can we
     * still have these on one bar, but use red to indicate design and purple
     * for personality?" So the track carries two segments and the count is the
     * two sides added together, with the split in the colours and the hover.
     */
    var FIELD = { mode: 'quality', element: 'element' };
    var tallyBars = function (kind) {
      var keys = kind === 'mode' ? MODES : ELEMENTS;
      var field = FIELD[kind];
      var rows = keys.map(function (k) {
        return {
          key: k,
          p: planetsOf('personality').filter(function (x) { return x[field] === k; }),
          d: DES ? planetsOf('design').filter(function (x) { return x[field] === k; }) : [],
        };
      });
      var max = Math.max.apply(null, rows.map(function (r) { return r.p.length + r.d.length; }).concat([1]));
      return rows.map(function (r) {
        var tot = r.p.length + r.d.length;
        return '<div class="bar tallybar" data-kind="' + kind + '" data-key="' + esc(r.key) + '">' +
          '<i>' + esc(r.key) + '</i><div class="track">' +
          '<div class="fill pfill" style="width:' + Math.round((r.p.length / max) * 100) + '%"></div>' +
          '<div class="fill dfill" style="width:' + Math.round((r.d.length / max) * 100) + '%"></div>' +
          '</div><b>' + tot + '</b></div>';
      }).join('');
    };
    var paintMode = function () {
      var m = document.getElementById('astromode');
      if (m) m.innerHTML = tallyBars('mode');
      var el = document.getElementById('astroelements');
      if (el) el.innerHTML = tallyBars('element');
    };
    window.__paintAstroMode = paintMode;
    paintMode();

    // The placements behind a bar, sorted by side and saying which.
    var tallyTip = function (e) {
      var b = e.target.closest ? e.target.closest('.tallybar') : null;
      if (!b) { tip.hidden = true; return; }
      var kind = b.getAttribute('data-kind'), key = b.getAttribute('data-key');
      var field = FIELD[kind];
      var block = function (label, side, colour) {
        var list = planetsOf(side).filter(function (x) { return x[field] === key; });
        if (!list.length) return '';
        return '<br><span style="color:' + colour + ';font-weight:600">' + label + '</span>' +
          '<br><span style="opacity:.78">' + list.map(function (p) {
            return esc((p.label || pretty(p.name)) + ' ' + p.sign + ' ' + dg(p.position));
          }).join('<br>') + '</span>';
      };
      showTip(e, '<b>' + esc(key) + '</b>' +
        block('Personality', 'personality', '#2f2a33') +
        (DES ? block('Design', 'design', '#e06666') : ''));
    };
    ['astromode', 'astroelements'].forEach(function (id) {
      var box = document.getElementById(id);
      if (!box) return;
      box.addEventListener('mousemove', tallyTip);
      box.addEventListener('mouseleave', function () { tip.hidden = true; });
    });

    // Both people's aspects when there are two, each under their own name, the
    // same sets the wheel draws.
    var paintAspects = function () {
      var isPlanet = {};
      A.planets.forEach(function (p) { isPlanet[p.name] = 1; });
      var sideTag = 'personality';
      var one = function (list, colour) {
        return (list || []).filter(function (x) {
          return isPlanet[x.p1_name] && isPlanet[x.p2_name];
        }).map(function (x) {
          var core = CLASSIC[x.aspect] && !MINOR_PT[x.p1_name] && !MINOR_PT[x.p2_name] &&
            Math.abs(x.orbit) <= 6;
          return '<div class="line pl-row ' + (core ? 'core' : 'extra') +
            '" data-side="' + (sideTag || 'personality') + '"' +
            ' data-arow="' + esc(x.p1_name) + '|' + esc(x.p2_name) + '"' +
            ' data-aspect="' + esc(x.aspect) + '" data-orb="' +
            (Math.round(Math.abs(x.orbit) * 10) / 10) + '"' +
            (colour ? ' style="border-left:2px solid ' + colour + ';padding-left:6px"' : '') +
            '><i>' + esc(labelOf(x.p1_name)) +
            '</i><span>' + esc(x.aspect) + ' ' + esc(labelOf(x.p2_name)) + '</span><i>' +
            (Math.round(Math.abs(x.orbit) * 10) / 10) + '\u00b0</i></div>';
        }).join('');
      };
      var KINDS = ['conjunction', 'opposition', 'square', 'trine', 'sextile'];
      var cap = function (w) { return w.charAt(0).toUpperCase() + w.slice(1); };
      var C = (body.classList.contains('mod-relation') && DATA.connection
        && DATA.connection.astro) ? DATA.connection : null;
      var box = document.getElementById('astroaspects');
      if (C) {
        box.innerHTML =
          '<div class="relsub" style="color:#845095">' + esc(C.a.name) + '</div>' +
          one(A.aspects, '#845095') +
          '<div class="relsub" style="color:#0d9488">' + esc(C.b.name) + '</div>' +
          one(C.astro.aspects, '#0d9488');
        return;
      }
      // One sub-toggle per kind inside one per side, so every count belongs to
      // a named chart. Kaycee, 2026-10-05: "Can we separate this section out by
      // personality and design as well?"
      var named = {};
      KINDS.forEach(function (k) { named[k] = 1; });
      var none = '<div class="line none"><i></i><span>0</span><i></i></div>';
      var kindsFor = function (side) {
        var src = side === 'design' ? DES : PERS;
        if (!src) return '';
        var known = {};
        (src.planets || []).forEach(function (q) { known[q.name] = 1; });
        // Counted after the same filter the list uses. Other said two and
        // showed nothing, because both were aspects to a house cusp and those
        // are dropped as meaningless chords. A count that disagrees with its
        // own list is worse than no count. Kaycee found it, 2026-10-05.
        var usable = (src.aspects || []).filter(function (a) {
          return known[a.p1_name] && known[a.p2_name];
        });
        var rest = usable.filter(function (a) { return !named[a.aspect]; });
        var lone = (extras(side) || {}).unaspected || [];
        // A count has to agree with the list under it. The classic set hides
        // the wide and the minor, so counting everything gave a heading that
        // promised rows the panel was busy hiding, and the Other group, which
        // is nothing but minor aspects, read "2" over an empty box. Count what
        // is actually on screen, and let Other appear only when it has
        // something to show. Kaycee found it, 2026-10-05.
        var showAll = body.classList.contains('astro-all');
        var shown = function (list) {
          return showAll ? list : list.filter(function (a) {
            return !MINOR_PT[a.p1_name] && !MINOR_PT[a.p2_name] && Math.abs(a.orbit) <= 6;
          });
        };
        sideTag = side;
        return KINDS.map(function (k) {
          var list = shown(usable.filter(function (a) { return a.aspect === k; }));
          return sub(cap(k) + ' <b>' + list.length + '</b>', list.length ? one(list, null) : none);
        }).join('') +
          // Named rather than lumped. Kaycee, 2026-10-05: "what counts as
          // other?" Measured across three charts, the only minor aspect this
          // provider ever returns is the quintile, so a group called Other was
          // hiding a single known thing behind a vague word. She asked for
          // them kept, and they are shown rather than held behind the classic
          // set: every one measured came in under a degree, which is tighter
          // than most of what the classic set does show.
          (rest.length
            ? sub(cap(rest[0].aspect) + ' <b>' + rest.length + '</b>',
                one(rest, null).split('line pl-row extra').join('line pl-row core'))
            : '') +
          sub('Unaspected <b>' + lone.length + '</b>',
            lone.length
              ? lone.map(function (n) {
                  return '<div class="line pl-row" data-prow="' + esc(n) + '" data-side="' + side +
                    '"><i>' + esc(labelOf(n)) + '</i><span></span><i></i></div>';
                }).join('')
              : none);
      };
      // With synastry on, the list is the aspects between the two sides, which
      // is the only thing on this page the provider does not supply.
      if (body.classList.contains('astro-syn') && EX && EX.synastry) {
        var syn = EX.synastry;
        var synAll = body.classList.contains('astro-all');
        box.innerHTML = KINDS.map(function (k) {
          var list = syn.filter(function (a) {
            if (a.aspect !== k) return false;
            return synAll || (!MINOR_PT[a.p1_name] && !MINOR_PT[a.p2_name] && Math.abs(a.orbit) <= 6);
          });
          return sub(cap(k) + ' <b>' + list.length + '</b>',
            list.length
              ? list.map(function (a) {
                  // The first body is the personality's, the second the
                  // design's. The design one is written in the design red
                  // rather than labelled, which is the colour the whole chart
                  // already uses for that side and costs no extra words.
                  var MINORP = { Chiron: 1, Mean_Lilith: 1, Mean_Node: 1, True_Node: 1 };
                  var core = !MINORP[a.p1_name] && !MINORP[a.p2_name] && Math.abs(a.orbit) <= 6;
                  return '<div class="line pl-row ' + (core ? 'core' : 'extra') +
                    '" data-syn="1" data-arow="' + esc(a.p1_name) + '|' + esc(a.p2_name) +
                    '" data-aspect="' + esc(a.aspect) + '" data-orb="' +
                    (Math.round(Math.abs(a.orbit) * 10) / 10) + '">' +
                    '<i>' + esc(labelOf(a.p1_name)) + '</i><span>' + esc(a.aspect) +
                    ' <b class="dsidenm">' + esc(labelOf(a.p2_name)) + '</b></span><i>' +
                    (Math.round(Math.abs(a.orbit) * 10) / 10) + '\u00b0</i></div>';
                }).join('')
              : none);
        }).join('');
        return;
      }
      box.innerHTML = (EX && EX.design && DES)
        ? sub('Personality', kindsFor('personality')) + sub('Design', kindsFor('design'))
        : kindsFor('personality');
    };
    window.__paintAspects = paintAspects;
    paintAspects();

    // Personality or design, as two whole charts rather than one chart wearing a
    // second ring. Switching swaps the drawn wheel and repoints everything the
    // panel reads, so the houses, angles, placements and aspects all belong to
    // the chart on screen. Hidden when there is no design chart to show, which
    // is any chart cast without a birth time.
    var sideRow = document.getElementById('astrosiderow');
    var designTpl = document.getElementById('aswheel-design');
    var liveAstro = document.querySelector('.astro');
    if (sideRow && liveAstro && designTpl && DES && DES.houses && DES.houses.length) {
      var tplOf = function (id) {
        var t = document.getElementById(id);
        return t ? t.innerHTML : '';
      };
      var drawn = {
        personality: liveAstro.innerHTML, design: designTpl.innerHTML,
        'personality-syn': tplOf('aswheel-personality-syn'),
        'design-syn': tplOf('aswheel-design-syn'),
      };
      var synOn = false;
      var bPers = document.getElementById('asPers');
      var bDes = document.getElementById('asDes');
      var bSyn = document.getElementById('asSyn');
      var showSide = function (side) {
        if (!drawn[side]) return;
        curSide = side;
        A = side === 'design' ? DES : PERS;
        // The chart type says WHAT is drawn; the view only says how. On a
        // connection the astrology view belongs to the pair, the same way the
        // bodygraph does, and the same way the transit type governs every
        // view. The pair wheel was being put up and then overwritten here by
        // this person alone, so the second person appeared only after Swap
        // Perspective was pressed. Kaycee, 2026-10-08: "when I switch to the
        // astrology view in relationship mode it defaults to just my
        // astrology chart and I have to click a lot of buttons to get the
        // second person to show."
        // What the astrology view is looking at: which chart, and whether the
        // other side is on the wheel with it. The side classes and the choice
        // of wheel both read this, so one answer drives both.
        window.__astroView = { syn: synOn, side: side };
        if (window.__applySides) window.__applySides();
        var pair = (body.classList.contains('mod-relation') && window.__pairWheel)
          ? window.__pairWheel() : null;
        liveAstro.innerHTML = pair
          || (synOn && drawn[side + '-syn'] ? drawn[side + '-syn'] : drawn[side]);
        // setModule stashes the solo wheel when the pair takes the stage and
        // puts it back afterwards. Keep it pointing at the side she chose, or
        // coming back from a connection would restore the other chart under a
        // panel still describing this one.
        window.__soloWheel = drawn[side];
        liveAstro.classList.toggle('on-design', side === 'design');
        if (window.__evenWheelGlyphs) window.__evenWheelGlyphs(liveAstro);
        if (window.__markAstroPending) window.__markAstroPending();
        if (!body.classList.contains('mod-relation')) {
          bPers.classList.toggle('on', side !== 'design');
          bDes.classList.toggle('on', side === 'design');
        }
        paintAstroMeta(); paintAstroRows(); paintHouses(); paintMode(); paintAspects();
      };
      // These mean exactly what they mean on one person. Personality is the
      // personality chart on its own horizon, Design is the design chart on
      // its own, Synastry is the two together, and the perspective switch
      // says whose horizon it is cast on. A connection is that same set of
      // choices with another person in it. Kaycee, 2026-10-08: "We have it
      // right for the individual type... Now we're just adding another
      // person to the mix."
      bPers.addEventListener('click', function () { showSide('personality'); });
      bDes.addEventListener('click', function () { showSide('design'); });
      // Synastry rides on whichever side is up, so it reads from the
      // personality's horizon or the design's, which is the "and vice versa".
      if (bSyn && drawn['personality-syn']) {
        bSyn.addEventListener('click', function () {
          synOn = !synOn;
          bSyn.classList.toggle('on', synOn);
          body.classList.toggle('astro-syn', synOn);
          // both sets visible, which is the whole point of the view
          if (window.__astroBothSides) window.__astroBothSides(synOn);
          showSide(curSide);
        });
      } else if (bSyn) {
        bSyn.hidden = true;
      }
      window.__astroSide = showSide;
      sideRow.hidden = false;

      // ── the sky over this chart ──────────────────────────────────────────
      // Kaycee, 2026-10-05: "We already have a Transit button on the left side
      // control panel under Chart Type... I want that to be the hub for all
      // transit work, not extra buttons on the astrology view." She is right,
      // and it is what she asked for the first time. The chart type decides
      // whether there is a transit at all; the view only decides how you are
      // looking at it. So nothing here is a control. This listens.
      // The date and the time are the picker's own, already on the left: a
      // second pair would be two answers to one question.
      var trPlace = document.getElementById('trPlace');
      var trList = document.getElementById('trPlaceList');
      var trAgainst = document.getElementById('trAgainst');
      var trNote = document.getElementById('trNote');
      var trChosen = null;      // a place the provider knows, or null for UTC
      var trSeq = 0;
      var trShowing = false;

      var paintTransits = function (list) {
        var none = '<div class="line none"><i></i><span>0</span><i></i></div>';
        var row = function (a) {
          return '<div class="line pl-row core" data-arow="' + esc(a.natal) + '|' +
            esc(a.transit) + '" data-aspect="' + esc(a.aspect) + '" data-orb="' +
            a.orbit + '" data-pairkind="transit" data-side="' + esc(a.side || 'personality') +
            '"><i>' + esc(labelOf(a.natal)) + '</i><span>' +
            esc(a.aspect) + ' <b class="tsidenm">' + esc(labelOf(a.transit)) + '</b></span><i>' +
            a.orbit + '\u00b0</i></div>';
        };
        var slow = list.filter(function (a) { return !a.moon; });
        var moon = list.filter(function (a) { return a.moon; });
        // The Moon apart: thirteen degrees a day means its aspects last hours,
        // and mixed in they drown the slow ones.
        document.getElementById('astroaspects').innerHTML =
          sub('Transit to chart <b>' + slow.length + '</b>', slow.length ? slow.map(row).join('') : none) +
          sub('Moon <b>' + moon.length + '</b>', moon.length ? moon.map(row).join('') : none);
      };

      /** Draw the astrology view for whatever the chart type currently says. */
      var drawTransit = function () {
        if (!liveAstro) return;
        var against = trAgainst ? trAgainst.value : '';
        var tok = chartToken();
        // Transit Only is the sky by itself and needs no chart at all. Only
        // casting it OVER something does.
        if (!tok && against) {
          if (trNote) { trNote.className = 'trnote bad'; trNote.textContent = 'open this chart by its link to cast a transit'; }
          return;
        }
        var mine = ++trSeq;
        trShowing = true;
        liveAstro.classList.add('loading');
        if (trNote) { trNote.className = 'trnote said'; trNote.textContent = 'Casting\u2026'; }
        var dEl = document.getElementById('dfield');
        var tEl = document.getElementById('tfield');
        var q = '/api/transit-wheel?token=' + encodeURIComponent(tok || '') +
          '&date=' + encodeURIComponent((dEl && dEl.value) || '') +
          '&time=' + encodeURIComponent((tEl && tEl.value) || '12:00') +
          '&mode=' + (against ? 'over' : 'alone') +
          '&side=' + (against === 'design' ? 'design' : 'personality') +
          (against === 'whole' ? '&whole=1' : '') +
          (trChosen ? '&place=' + encodeURIComponent(trChosen) : '');
        fetch(q).then(function (r) { return r.json(); }).then(function (j) {
          if (mine !== trSeq) return;            // a newer change already won
          // Nor may it land after the chart type has moved on. A cast takes
          // ten seconds or so; switching to Relationship inside that window
          // left the sky's wheel sitting on top of the pair, because this
          // only ever checked whether a NEWER TRANSIT had been asked for.
          if (!body.classList.contains('mod-transit')) return;
          liveAstro.classList.remove('loading');
          if (!j.ok) {
            trNote.className = 'trnote bad';
            trNote.textContent = j.error || 'that could not be cast';
            return;
          }
          liveAstro.innerHTML = j.wheelSvg;
          // The sky's own placements, so a hover over a transiting body is
          // answered from the transit and not from the birth chart.
          window.__transitSet = j.transitPlanets || null;
          window.__transitRetro = j.transitRetro || null;
          window.__transitAspects = j.aspects || [];
          if (window.__transitGridOn && window.__showAstroGrid) window.__showAstroGrid(true);
          if (window.__evenWheelGlyphs) window.__evenWheelGlyphs(liveAstro);
          if (window.__markAstroPending) window.__markAstroPending();
          paintTransits(j.aspects || []);
          // UTC needs no label: the place field says UTC itself. A real place
          // still gets confirmed, because that one changes what was cast.
          trNote.className = j.utc ? 'trnote' : 'trnote said';
          trNote.textContent = j.utc ? '' : ('Local time in ' + j.place);
        }).catch(function () {
          if (mine !== trSeq) return;
          liveAstro.classList.remove('loading');
          trNote.className = 'trnote bad';
          trNote.textContent = 'that could not be cast';
        });
      };

      // Called by setModule and by the date picker: the chart type and the
      // moment are the only two things that decide what this view shows.
      // The selector is the control for the whole chart type, not just this
      // view. Kaycee, 2026-10-05: "the personality and design selections don't
      // do anything." They drive the same side toggles the view section already
      // uses, so the bodygraph and the mandala answer to them too.
      window.__applyAgainst = function (on) {
        var v = on && trAgainst ? trAgainst.value : '';
        body.classList.toggle('tr-alone', !!on && !v);
        // The cast is one of the three things that can put a side away, and the
        // only one that is nobody's own choice. It is stated here and resolved
        // in the one place, so leaving the transit needs no copy of anything.
        if (window.__sides) {
          window.__sides.cast = on ? v : '';
          if (window.__applySides) window.__applySides();
        }
        if (!on) trSeq++;   // nothing still in the air may land after this
        if (!on) {
          // Leaving the transit type puts its grid away with it.
          if (window.__transitGridOn) {
            window.__transitGridOn = false;
            var gb = document.getElementById('trGrid');
            if (gb) { gb.classList.remove('on'); gb.textContent = 'Aspect Grid'; }
            if (window.__showAstroGrid) window.__showAstroGrid(false);
          }
        }
        if (typeof relight === 'function') relight();
        if (window.__stampMoment) window.__stampMoment();
        if (window.__renderStats) window.__renderStats();
        if (on && window.__drawTransitTimes) window.__drawTransitTimes();
        if (window.__drawTransitMandala) window.__drawTransitMandala(!!on);
      };

      window.__astroTransit = function (on) {
        if (on) { drawTransit(); return; }
        if (!trShowing) return;
        trShowing = false;
        showSide(curSide);
        paintAspects();
      };
      ['trAgainst', 'dfield', 'tfield'].forEach(function (id) {
        var el = document.getElementById(id);
        if (el) el.addEventListener('change', function () {
          if (!body.classList.contains('mod-transit')) return;
          window.__applyAgainst(true);
          drawTransit();
        });
      });

      // The grid control lives with the moment, under the picker, because it
      // is another way of reading the same cast rather than a property of the
      // wheel. It takes the astrology view over, so it switches there first.
      var trGridBtn = document.getElementById('trGrid');
      if (trGridBtn) {
        trGridBtn.addEventListener('click', function () {
          var want = !body.classList.contains('astro-grid');
          window.__transitGridOn = want;
          trGridBtn.classList.toggle('on', want);
          trGridBtn.textContent = want ? 'Chart' : 'Aspect Grid';
          if (want && !body.classList.contains('view-astro')) {
            var va = document.getElementById('vAstro');
            if (va) va.click();
            setTimeout(function () { if (window.__showAstroGrid) window.__showAstroGrid(true); }, 450);
            return;
          }
          if (window.__showAstroGrid) window.__showAstroGrid(want);
        });
      }

      // The place, from the provider's own list, never a typed string: a
      // timezone guessed from a place name is where wrong charts come from.
      var trLookup = null;
      if (trPlace) {
        trPlace.addEventListener('input', function () {
          trChosen = null;
          var q = trPlace.value.trim();
          if (trLookup) clearTimeout(trLookup);
          if (q.length < 3) { trList.innerHTML = ''; return; }
          trLookup = setTimeout(function () {
            fetch('/api/places?q=' + encodeURIComponent(q)).then(function (r) { return r.json(); })
              .then(function (j) {
                trList.innerHTML = (j.places || []).slice(0, 5).map(function (o) {
                  return '<li><button type="button" data-place="' + esc(o.value) + '">' +
                    esc(o.value) + '</button></li>';
                }).join('');
              }).catch(function () { trList.innerHTML = ''; });
          }, 300);
        });
        trList.addEventListener('click', function (e) {
          var b = e.target.closest ? e.target.closest('[data-place]') : null;
          if (!b) return;
          trChosen = b.getAttribute('data-place');
          trPlace.value = trChosen;
          trList.innerHTML = '';
          if (window.__stampMoment) window.__stampMoment();
          if (body.classList.contains('mod-transit')) drawTransit();
        });
      }

      // The grid: both sets of bodies on the two axes with the aspect where
      // they meet, which is how a synastry is actually read. It takes the
      // wheel's place rather than a panel slot, because it needs the width and
      // because it is the same relationship drawn another way. Kaycee asked
      // for it below the pills, 2026-10-05, and only in this view.
      var ASTRO_ID = { Sun: 'sun', Earth: 'earth', Moon: 'moon', Mercury: 'mercury',
        Venus: 'venus', Mars: 'mars', Jupiter: 'jupiter', Saturn: 'saturn',
        Uranus: 'uranus', Neptune: 'neptune', Pluto: 'pluto', True_Node: 'north-node',
        Mean_Node: 'south-node', Chiron: 'chiron', Mean_Lilith: 'lilith' };
      var ASPECT_GLYPH = { conjunction: 'C', opposition: 'O', square: 'S',
        trine: 'T', sextile: 'X', quintile: 'Q' };
      var ASPECT_CLASS = { conjunction: 'conj', opposition: 'hard', square: 'hard',
        trine: 'soft', sextile: 'soft', quintile: 'min' };
      var on = function (p) { return !body.classList.contains('off-p-' + (ASTRO_ID[p.name] || '')); };
      // The chart's own glyph table, keyed the way it is keyed everywhere else:
      // by the name on screen, not the provider's.
      var glyphFor = function (p) {
        var nm = p.label || pretty(p.name);
        return (DATA.astroGlyphs || {})[p.name] || (DATA.planetGlyphs || {})[nm] || nm.slice(0, 2);
      };
      var gridRow = document.getElementById('astrosynrow');
      var bGrid = document.getElementById('asGrid');
      var gridOn = false, wheelHeld = '';
      /**
       * A body conjunct its own design position is only news for some of them.
       * Measured across sixty births spread over forty years: Uranus, Neptune
       * and Pluto land within ten degrees of themselves every single time,
       * Chiron 95 per cent, Saturn 87, and the nodes creep about five degrees
       * in the whole 88 days. Mars manages it 7 per cent of the time and only
       * when it turns retrograde, Jupiter about half. The Sun, Moon, Mercury
       * and Venus cannot do it at all.
       *
       * So the slow ones are muted rather than hidden: Kaycee wants to see an
       * unexpected one, 2026-10-05, and the expected ones were shouting. This
       * only holds because the two charts are a fixed 88 days apart. A
       * synastry between two people has no such gap and nothing is muted
       * there, which was her own point.
       */
      var EXPECTED_SAME = { Saturn: 1, Uranus: 1, Neptune: 1, Pluto: 1,
        Chiron: 1, True_Node: 1, Mean_Node: 1 };
      var expectedPair = function (a) {
        return a.p1_name === a.p2_name && a.aspect === 'conjunction' && !!EXPECTED_SAME[a.p1_name];
      };
      var buildGrid = function () {
        // Whose aspects these are depends on the chart type, not on this view.
        // Alone it is this person's two sides; on a connection it is the two
        // PEOPLE, which is what a synastry grid normally means.
        var C = (body.classList.contains('mod-relation') && DATA.connection
          && DATA.connection.synastry) ? DATA.connection : null;
        // The grid reads whichever chart the view is on. It was pinned to the
        // personality on both axes, so with Design selected the headers named
        // personality placements AND the aspects behind them were the
        // personality's: a design grid that was not a design grid. Kaycee,
        // 2026-10-08: "When design is selected, in the astrology grid, with
        // the aspect grid open, the headers still show the personality
        // placements."
        var gSide = (C && curSide === 'design') ? 'design' : 'personality';
        var rows = (C ? planetsOf(gSide) : planetsOf('personality')).filter(on);
        var theirs = C ? (gSide === 'design' ? (C.astroDesign || C.astro) : C.astro) : null;
        var cols = C ? (((theirs || {}).planets) || []).filter(on)
          : planetsOf('design').filter(on);
        var colSide = C ? gSide : 'design';
        var rowSideTag = C ? gSide : 'personality';
        var at = {};
        var list = C
          ? ((gSide === 'design' ? C.synastryDesign : C.synastry) || C.synastry)
          : EX.synastry;
        (list || []).forEach(function (a) { at[a.p1_name + '|' + a.p2_name] = a; });
        var head = '<th class="corner"></th>' + cols.map(function (c) {
          return '<th class="colh" data-head="' + esc(c.name) + '" data-hside="' + colSide +
            '"' + (C ? ' data-hperson="b"' : '') + '>' +
            esc(glyphFor(c)) + '</th>';
        }).join('');
        var bodyRows = rows.map(function (r) {
          return '<tr><th class="rowh" data-head="' + esc(r.name) + '" data-hside="' + rowSideTag + '"' +
            (C ? ' data-hperson="a"' : '') + '>' +
            esc(glyphFor(r)) + '</th>' +
            cols.map(function (c) {
              var a = at[r.name + '|' + c.name];
              if (!a) return '<td></td>';
              // Two people have no fixed 88 days between them, so nothing is
              // muted as expected: that rule only holds for one person's own
              // two sides, which was Kaycee's own point.
              var exp = !C && expectedPair(a);
              return '<td class="has ' + (ASPECT_CLASS[a.aspect] || 'min') +
                (exp ? ' expected' : '') + '" data-cell="' +
                esc(r.name) + '|' + esc(c.name) + '" data-aspect="' + esc(a.aspect) +
                '" data-orb="' + (Math.round(Math.abs(a.orbit) * 10) / 10) +
                '" data-pairkind="' + (C ? 'pair' : 'design') +
                '" data-rowside="' + rowSideTag + '" data-expected="' + (exp ? '1' : '0') +
                '">' + (ASPECT_GLYPH[a.aspect] || '?') +
                '<span class="glab">' + (Math.round(Math.abs(a.orbit) * 10) / 10) + '</span></td>';
            }).join('') + '</tr>';
        }).join('');
        var KEY = [['C', 'conjunction', 'conj'], ['O', 'opposition', 'hard'],
          ['S', 'square', 'hard'], ['T', 'trine', 'soft'],
          ['X', 'sextile', 'soft'], ['Q', 'quintile', 'min']];
        var key = '<div class="akey">' + KEY.map(function (k) {
          return '<span class="ak ' + k[2] + '"><b>' + k[0] + '</b>' + k[1] + '</span>';
        }).join('') + '</div>';
        // The axes are named after whoever is on them.
        var xName = C ? esc(C.b.name) : 'Design';
        var yName = C ? esc(C.a.name) : 'Personality';
        return '<div class="agrid">' +
          '<div class="dax">' + xName + '</div>' +
          '<div class="gwrap"><div class="pax">' + yName + '</div>' +
          '<table><thead><tr>' + head + '</tr></thead><tbody>' +
          bodyRows + '</tbody></table></div>' + key + '</div>';
      };
      /**
       * The astrological glyphs are not in Montserrat, so each one arrives
       * from whatever symbol face the machine falls back to, at whatever size
       * that face drew it. Measured here: the Sun's ink was 6.9 pixels tall
       * next to Venus at 13.5, which is what Kaycee saw, 2026-10-05: "the sun
       * glyph looks tiny and mars and venus are very thin."
       *
       * Hand-tuned sizes would only be right on the machine they were tuned
       * on, because the fallback differs by platform. So the page measures
       * each glyph in the font it actually got and scales it to one ink
       * height, which comes out even everywhere. A hair of stroke evens the
       * weight between the solid glyphs and the outlined ones.
       */
      // The wheel's glyphs come from whichever font has them, and their ink
      // heights are nothing like each other at one font-size: Venus reads huge
      // beside Saturn, Uranus and Neptune. Kaycee, 2026-10-05: "Why is venus so
      // giant and uranus, saturn and neptune are so small? Can we equalize the
      // sizes?" Each is measured and scaled to the same ink height. They are
      // centred on their ring, so resizing them does not walk them off it.
      var evenWheelGlyphs = function (root) {
        if (!root) return;
        var cv = document.createElement('canvas');
        var ctx = cv.getContext('2d');
        if (!ctx) return;
        var BASE = 40;
        // One ink height for every ring, and a smaller one when the wheel is
        // carrying three sets. A tri-wheel has three bands to fit between the
        // house numbers and the ticks, which leaves each band two rings about
        // sixteen apart, and a fifteen-high glyph does not clear that. The
        // size is the only free variable left: the bands cannot move without
        // running into the rings either side of them.
        var sides = {};
        [].forEach.call(root.querySelectorAll('.pglyph'), function (t) {
          sides[t.getAttribute('data-side') || '?'] = 1;
        });
        var inkTarget = 15;
        void sides;
        [].forEach.call(root.querySelectorAll('.pglyph'), function (t) {
          var target = inkTarget;
          ctx.font = '400 ' + BASE + 'px ' + getComputedStyle(t).fontFamily;
          var m = ctx.measureText(t.textContent || '');
          var h = (m.actualBoundingBoxAscent || 0) + (m.actualBoundingBoxDescent || 0);
          if (!h) return;
          t.setAttribute('font-size',
            Math.max(12, Math.min(30, BASE * target / h)).toFixed(1));
        });
      };
      window.__evenWheelGlyphs = evenWheelGlyphs;

      var evenGlyphs = function (root) {
        var cv = document.createElement('canvas');
        var cx = cv.getContext('2d');
        if (!cx) return;
        var BASE = 15, TARGET = 10.5;
        var cells = [].slice.call(root.querySelectorAll('th[data-head]'));
        var sized = [];
        cells.forEach(function (th) {
          var cs = getComputedStyle(th);
          cx.font = '600 ' + BASE + 'px ' + cs.fontFamily;
          var m = cx.measureText(th.textContent || '');
          var h = (m.actualBoundingBoxAscent || 0) + (m.actualBoundingBoxDescent || 0);
          if (!h) return;
          var px = Math.max(11, Math.min(26, BASE * TARGET / h));
          th.style.fontSize = px.toFixed(1) + 'px';
          sized.push({ el: th, px: px });
        });
        // Equal height is not equal weight. A face draws its strokes in
        // proportion to the size it is asked for, so the tall glyphs, which
        // had to shrink most to match the others, came out as hairlines:
        // Kaycee, 2026-10-05, "now venus and mars are too thin haha". Venus
        // lands at about 11 pixels where the Sun needs 23, so it is drawn at
        // half the weight. The stroke added back is proportional to how far
        // each one had to shrink, which puts them all at the same apparent
        // thickness without touching their shape.
        var biggest = sized.reduce(function (n, x) { return Math.max(n, x.px); }, 0);
        sized.forEach(function (x) {
          var add = 0.15 + 0.05 * (biggest - x.px);
          x.el.style.webkitTextStroke = Math.min(0.8, add).toFixed(2) + 'px currentColor';
        });
      };

      // The same grid, with the sky on one axis instead of the design side.
      // Kaycee, 2026-10-05: "And the Aspect Grid view under the date picker."
      var buildTransitGrid = function () {
        var tset = (window.__transitSet || []).filter(on);
        var asp = window.__transitAspects || [];
        var selEl = document.getElementById('trAgainst');
        var mode = selEl ? selEl.value : '';
        var sides = mode === 'whole' ? ['personality', 'design']
          : [mode === 'design' ? 'design' : 'personality'];
        var at = {};
        asp.forEach(function (a) {
          at[(a.side || 'personality') + ':' + a.natal + '|' + a.transit] = a;
        });
        var head = '<th class="corner"></th>' + tset.map(function (c) {
          return '<th class="colh tcolh" data-head="' + esc(c.name) + '" data-hside="transit">' +
            esc(glyphFor(c)) + '</th>';
        }).join('');
        var bodyRows = '';
        sides.forEach(function (sd) {
          planetsOf(sd).filter(on).forEach(function (r) {
            bodyRows += '<tr><th class="rowh" data-head="' + esc(r.name) +
              '" data-hside="' + sd + '">' + esc(glyphFor(r)) + '</th>' +
              tset.map(function (c) {
                var a = at[sd + ':' + r.name + '|' + c.name];
                if (!a) return '<td></td>';
                return '<td class="has ' + (ASPECT_CLASS[a.aspect] || 'min') +
                  '" data-cell="' + esc(r.name) + '|' + esc(c.name) +
                  '" data-aspect="' + esc(a.aspect) +
                  '" data-orb="' + (Math.round(Math.abs(a.orbit) * 10) / 10) +
                  '" data-pairkind="transit" data-rowside="' + sd + '">' +
                  (ASPECT_GLYPH[a.aspect] || '?') + '<span class="glab">' +
                  (Math.round(Math.abs(a.orbit) * 10) / 10) + '</span></td>';
              }).join('') + '</tr>';
          });
        });
        var TKEY = [['C', 'conjunction', 'conj'], ['O', 'opposition', 'hard'],
          ['S', 'square', 'hard'], ['T', 'trine', 'soft'],
          ['X', 'sextile', 'soft'], ['Q', 'quintile', 'min']];
        var tkey = '<div class="akey">' + TKEY.map(function (k) {
          return '<span class="ak ' + k[2] + '"><b>' + k[0] + '</b>' + k[1] + '</span>';
        }).join('') + '</div>';
        return '<div class="agrid">' +
          '<div class="dax tdax">Transit</div>' +
          '<div class="gwrap"><div class="pax">Chart</div>' +
          '<table><thead><tr>' + head + '</tr></thead><tbody>' +
          bodyRows + '</tbody></table></div>' + tkey + '</div>';
      };

      var showGrid = function (want) {
        gridOn = want;
        bGrid.classList.toggle('on', gridOn);
        // The grid is a synastry whether or not the pill is lit, so both sides
        // are in play while it is open. Without this, opening the grid from the
        // personality view left the design column headers hidden by the rule
        // that hides an overlaid ring: Kaycee, 2026-10-05, "Where did the
        // design headers go?"
        if (window.__astroBothSides) window.__astroBothSides(gridOn || synOn);
        // The wheel's own hover handler is bound to this same container and
        // runs after the grid's, so without this it hid every tooltip the grid
        // had just shown.
        body.classList.toggle('astro-grid', gridOn);
        if (gridOn) {
          // Hold the wheel only if a grid is not already standing in for it,
          // or reopening would stash the grid and have nothing to go back to.
          if (!body.classList.contains('astro-grid-held')) {
            wheelHeld = liveAstro.innerHTML;
            body.classList.add('astro-grid-held');
          }
          liveAstro.innerHTML = body.classList.contains('mod-transit')
            ? buildTransitGrid() : buildGrid();
          evenGlyphs(liveAstro);
        } else {
          body.classList.remove('astro-grid-held');
          liveAstro.innerHTML = wheelHeld || drawn[curSide];
          if (window.__evenWheelGlyphs) window.__evenWheelGlyphs(liveAstro);
          if (window.__markAstroPending) window.__markAstroPending();
        }
      };
      window.__showAstroGrid = showGrid;
      if (bGrid && EX && EX.synastry && EX.synastry.length) {
        gridRow.hidden = false;
        bGrid.addEventListener('click', function () { showGrid(!gridOn); });
        // A cell says it in words, so the letter never has to be decoded.
        liveAstro.addEventListener('mousemove', function (e) {
          if (!gridOn) return;
          var c = e.target.closest ? e.target.closest('td.has') : null;
          // a header glyph reads as its placement, the same words the wheel gives
          var h = e.target.closest ? e.target.closest('th[data-head]') : null;
          if (h) {
            e.stopPropagation();
            var hs = h.getAttribute('data-hside');
            // WHOSE body this header is. planetTip has always been able to
            // answer for either person; this one surface was not telling it,
            // so both Suns on a connection grid reported her personality Sun.
            // Kaycee, 2026-10-08: "both tool tips for the sun positions in
            // the aspect grid show my personality Gate 12 in Gemini for all
            // of mine and Patrick's sun placements, which we know isn't
            // true... I would expect those tool tips to represent what's on
            // the chart."
            showTip(e, planetTip(h.getAttribute('data-head'),
              hs === 'design' || hs === 'transit' ? hs : 'personality',
              h.getAttribute('data-hperson')));
            return;
          }
          if (!c) { tip.hidden = true; return; }
          // The cell carries its own aspect. This used to look the pair up in
          // the chart's personality-to-design synastry whichever grid was on
          // screen, so on a transit grid it found the natal pair of the same
          // two names and reported THAT: Kaycee's cell said trine 0.1 and the
          // tooltip said square 7.7, and her Uranus opposition read as a
          // conjunction. Pairs with no natal aspect had nothing to find, which
          // is why the rest came up blank. 2026-10-05.
          var pair = (c.getAttribute('data-cell') || '').split('|');
          var asp = c.getAttribute('data-aspect');
          if (!asp) { tip.hidden = true; return; }
          var kind = c.getAttribute('data-pairkind') || 'design';
          var rowSide = c.getAttribute('data-rowside');
          // On a connection both ends are a Sun or a Moon belonging to
          // somebody, so each is named after its person rather than left to
          // be guessed from which axis it sits on.
          var C2 = (kind === 'pair' && DATA.connection) ? DATA.connection : null;
          var sideWord = (rowSide === 'design' ? 'Design ' : '');
          var firstNm = C2 ? (C2.a.name + "'s " + sideWord + labelOf(pair[0]))
            : sideWord + labelOf(pair[0]);
          var secondNm = C2 ? (C2.b.name + "'s " + sideWord + labelOf(pair[1]))
            : (kind === 'transit' ? 'Transit ' : '') + labelOf(pair[1]);
          // The page hides the tooltip for any pointer move it does not
          // recognise, and a grid cell is not something it knows about, so the
          // tip was being built and then hidden again in the same move.
          e.stopPropagation();
          showTip(e, '<b><span style="color:' + (C2 ? '#845095' : '#2f2a33') + '">' + esc(firstNm) + '</span> ' +
            esc(asp) + ' <span style="color:' + (kind === 'transit' || kind === 'pair' ? '#0d9488' : '#e06666') +
            '">' + esc(secondNm) + '</span></b>' +
            '<span class="pill house">orb ' + esc(c.getAttribute('data-orb')) + '\u00b0</span>' +
            (c.getAttribute('data-expected') === '1'
              ? '<span class="pill">Expected over 88 days</span>' : ''));
        });
        liveAstro.addEventListener('mouseleave', function () { if (gridOn) tip.hidden = true; });
      }
      // the grid belongs to synastry, so leaving synastry puts the wheel back
      var wasSyn = showSide;
      showSide = function (side) { if (gridOn) showGrid(false); wasSyn(side); };
      window.__astroSide = showSide;
    }

    // Placidus is what the provider returns and what the wheel is drawn from.
    // Whole Sign, Equal and Porphyry are arithmetic on an Ascendant already in
    // hand, so they change the numbers in the panel on a page that has already
    // been built. The drawn house ring stays Placidus and says so, rather than
    // showing one system and listing another.
    var hsRow = document.getElementById('astrohsrow');
    var hsSel = document.getElementById('astroHouseSystem');
    if (hsRow && hsSel && EX) {
      hsRow.hidden = false;
      var drawHouses = function () {
        var layers = DATA.astroHouseLayers;
        if (!layers) return;
        var set = curSide === 'design' ? layers.design : layers.personality;
        var g = document.querySelector('.astro .houselayer');
        if (!g || !set || !set[houseSystem]) return;
        g.innerHTML = set[houseSystem];
        if (window.__markAstroPending) window.__markAstroPending();
      };
      window.__drawAstroHouses = drawHouses;
      hsSel.addEventListener('change', function () {
        houseSystem = hsSel.value;
        body.classList.toggle('hs-other', houseSystem !== 'placidus');
        paintAstroRows(); paintHouses(); drawHouses();
      });
    }

    // Hovering the wheel. Element and modality belong to the sign itself, so
    // they are counted rather than asked for; the sentence is the provider's
    // own, cut to one line. Nothing here is written by us.
    var astroEl = document.querySelector('.astro');
    if (astroEl) {
      var clearWheelCross = function () {
        [].forEach.call(astroEl.querySelectorAll('.asp.cross.lit'),
          function (l) { l.classList.remove('lit'); });
      };
      astroEl.addEventListener('mousemove', function (e) {
        if (body.classList.contains('astro-grid')) return;   // the grid answers for itself
        var t = e.target.closest
          ? e.target.closest('[data-asign],[data-aplanet],[data-house],[data-angle]') : null;
        clearWheelCross();
        // a glyph lights every synastry line it is one end of
        var gp = t && t.getAttribute('data-aplanet');
        if (gp) {
          // Each line says which set each of its ends belongs to, so a glyph
          // lights the lines it is genuinely an end of. Keyed on position
          // alone, a transit Mars lit natal Mars's lines and none of its own.
          var gsd = t.getAttribute('data-side') || 'personality';
          [].forEach.call(astroEl.querySelectorAll('.asp.cross'), function (l) {
            var pr = (l.getAttribute('data-cross') || '').split('|');
            if ((pr[0] === gp && (l.getAttribute('data-c1side') || 'personality') === gsd) ||
                (pr[1] === gp && (l.getAttribute('data-c2side') || 'design') === gsd)) {
              l.classList.add('lit');
            }
          });
        }
        if (!t) { tip.hidden = true; return; }
        // a house number, and one of the four angles
        var hn = t.getAttribute('data-house');
        if (hn) {
          e.stopPropagation();
          var hh = (DATA.houses || []).filter(function (x) { return String(x.number) === hn; })[0];
          if (!hh) { tip.hidden = true; return; }
          showTip(e, '<b>' + esc(hh.name) + '</b>' +
            '<span class="pill house">' + esc(hh.group) + '</span>' +
            (RULER.house[hn] ? '<span class="pill">Ruled by ' + esc(RULER.house[hn]) + '</span>' : '') +
            (t.classList.contains('pending')
              ? '<span style="color:#845095">Exact Birth Time Required</span>'
              : '') +
            '<br><span style="opacity:.78">' + esc(hh.blurb) + '</span>');
          return;
        }
        var an = t.getAttribute('data-angle');
        if (an) {
          e.stopPropagation();
          var aa = (DATA.angles || {})[an];
          if (!aa) { tip.hidden = true; return; }
          // Kaycee, 2026-10-05: "Angles: Include coordinate, sign and
          // planetary ruler." All four are read off the Ascendant and the
          // Midheaven, which the chart already holds.
          var adeg = an === 'As' ? A.ascendant : an === 'Ds' ? A.ascendant + 180
            : an === 'Mc' ? A.mc : A.mc + 180;
          adeg = ((adeg % 360) + 360) % 360;
          var asgn = ZSIGN[Math.floor(adeg / 30) % 12];
          showTip(e, '<b>' + esc(aa[0]) + ' ' + esc(asgn) + ' ' + dg(adeg % 30) + '</b>' +
            (RULER.sign[asgn] ? '<span class="pill">Ruled by ' + esc(RULER.sign[asgn]) + '</span>' : '') +
            (t.classList.contains('pending')
              ? '<span style="color:#845095">Exact Birth Time Required</span>'
              : '') +
            '<span style="opacity:.78">' + esc(aa[1]) + '</span>');
          return;
        }
        // the mandala's own planet handler sits further up and would answer for
        // this one otherwise, with a transit read instead of an astrology one
        e.stopPropagation();
        var pill = function (word) {
          if (!word) return '';
          return '<span class="pill ' + esc(String(word).toLowerCase()) + '">' + esc(word) + '</span>';
        };
        var html;
        if (t.getAttribute('data-asign')) {
          var nm = t.getAttribute('data-asign');
          var note = (A.signs || {})[nm] || {};
          html = '<b>' + esc(nm) + (note.symbol ? ' &middot; ' + esc(note.symbol) : '') + '</b>' +
            pill(note.quality) + pill(note.element) +
            (RULER.sign[nm] ? '<span class="pill">Ruled by ' + esc(RULER.sign[nm]) + '</span>' : '') +
            (note.blurb ? '<br><span style="opacity:.78">' + esc(note.blurb) + '</span>' : '') +
            (note.theme ? '<br><span style="opacity:.5">' + esc(note.element) +
              ' signs: ' + esc(note.theme.toLowerCase()) + '</span>' : '');
        } else {
          var tside = t.getAttribute('data-side') || 'personality';
          var isTr = tside === 'transit';
          var pl = byName(t.getAttribute('data-aplanet'), tside,
            t.getAttribute('data-person'));
          if (!pl) { tip.hidden = true; return; }
          var sideNm = isTr ? 'Transit ' : (t.getAttribute('data-side') === 'design' ? 'Design ' : '');
          // The house a planet sits in is the Ascendant's answer, so on a chart
          // whose hour is a guess it is not the planet's to give. The sign and
          // the degree are, except for the Moon, which can cross a sign inside
          // a birth window and says which ones it could be.
          var TW = DATA.client && DATA.client.time;
          var AST = TW && TW.astro;
          // A transit is cast at an hour the reader chose, so it has none of
          // the birth-time doubt the chart carries: its house is settled and
          // its Moon is not spread across a birth window.
          var housePill = (AST && AST.anglesUnsettled && !isTr)
            ? '<span class="pill house">House needs an exact time</span>'
            : (HOUSE_N[pl.house] ? '<span class="pill house">House ' + HOUSE_N[pl.house] + '</span>' : '');
          var moonNote = '';
          if (!isTr && pl.name === 'Moon' && AST && AST.moonSigns && AST.moonSigns.length > 1) {
            moonNote = '<span style="color:#845095">Could be ' +
              AST.moonSigns.map(function (m) { return esc(m.value); }).join(' or ') + '</span>';
          }
          var side2 = t.getAttribute('data-side') === 'design' ? 'design' : 'personality';
          // Dignity and combustion are worked out for the chart's own sides, so
          // they are not the transit's to borrow. Better silent than wrong.
          var cb = isTr ? null : combustOf(pl.name, side2);
          var dgY = isTr ? null : dignityOf(pl.name, side2);
          html = '<b>' + esc(sideNm + (pl.label || pretty(pl.name))) + ' in ' + esc(pl.sign) +
            ' ' + dg(pl.position) + '</b>' + moonNote +
            pill(pl.quality) + pill(pl.element) + housePill +
            ((isTr ? (window.__transitRetro || {})[pl.name] === true : retroOf(pl.name, side2))
              ? '<span class="pill">Retrograde</span>' : '') +
            (dgY ? '<span class="pill">' + (dgY === 'domicile' ? 'In domicile' : 'In detriment') + '</span>' : '') +
            (cb ? '<span class="pill house">Combust ' +
              (Math.round(cb.separation * 10) / 10) + '\u00b0</span>' : '') +
            // The planet blurb describes a natal placement: what this body
            // means in somebody's chart. A transiting Mars is not that, and
            // Kaycee is right that recycling it says something false. Until
            // there is transit-specific wording of hers to show, a transit
            // states its facts and keeps quiet.
            (!isTr && planetBasic(pl.label || pretty(pl.name))
              ? '<br><span style="opacity:.72">' +
                esc(planetBasic(pl.label || pretty(pl.name))) + '</span>' : '') +
            // When it entered this sign and this gate, and when it leaves.
            (isTr && window.__trTimingHtml ? window.__trTimingHtml(pl.name) : '');
        }
        showTip(e, html);
      });
      astroEl.addEventListener('mouseleave', function () {
        tip.hidden = true;
        clearWheelCross();
      });

      // Click a planet: light the spoke from its gate through its sign to its
      // house, and mark the three bands it crosses. Everything already knows
      // where it is; this only reveals the connection.
      var clearPicked = function () {
        [].forEach.call(astroEl.querySelectorAll('.spoke'), function (l) { l.setAttribute('opacity', '0'); });
        [].forEach.call(astroEl.querySelectorAll('.lit-band'), function (n) { n.classList.remove('lit-band'); });
        [].forEach.call(astroEl.querySelectorAll('.lit-glyph'), function (n) { n.classList.remove('lit-glyph'); });
        // On a connection the chords are put away again with everything else.
        [].forEach.call(astroEl.querySelectorAll('.pairasp'), function (n) { n.setAttribute('opacity', '0'); });
      };
      astroEl.addEventListener('click', function (e) {
        var g = e.target.closest ? e.target.closest('[data-aplanet]') : null;
        if (!g) { clearPicked(); return; }
        var name = g.getAttribute('data-aplanet');
        var side = g.getAttribute('data-side') || 'personality';
        // WHOSE body this is. The side alone was being read, so on a
        // connection the other person's Neptune was answered out of this
        // person's chart and lit this person's Neptune with it. Kaycee,
        // 2026-10-08: "Why does person 1's neptune light up when I click on
        // person 2's neptune?" Same mistake the sky's bodies used to make,
        // on the one surface that had not been taught the difference.
        var who = g.getAttribute('data-person');
        var already = g.classList.contains('lit-glyph');
        clearPicked();
        if (already) return;
        // A transiting body is not the chart's planet of the same name.
        // Kaycee, 2026-10-05: "Why does this transiting pluto light up Leo
        // when I click it?" Transit Pluto is in Aquarius; Leo is where her
        // natal Pluto sits, which is what this was reading.
        var isTrClick = side === 'transit';
        var pl = byName(name, side, who);
        if (!pl) return;
        var only = who ? '[data-person="' + who + '"]' : '';
        var spoke = astroEl.querySelector('[data-spoke="' + side + ':' + name + '"]' + only);
        if (spoke) spoke.setAttribute('opacity', '.85');
        [].forEach.call(
          astroEl.querySelectorAll('[data-aplanet="' + name + '"][data-side="' + side + '"]' + only),
          function (n) { n.classList.add('lit-glyph'); });
        var sb = astroEl.querySelector('[data-asign="' + pl.sign + '"]');
        if (sb) sb.classList.add('lit-band');
        // The houses drawn on a bi-wheel are the BASE person's. The other
        // person's planet sits in one of them, which is not the house their
        // own chart files it under, so theirs lights no house rather than the
        // wrong one.
        var hn = who === 'b' ? 0 : HOUSE_N[pl.house];
        if (hn) {
          var hEl = astroEl.querySelector('text.hnum[data-house="' + hn + '"]');
          if (hEl) hEl.classList.add('lit-band');
        }
        // The chart's gate for this body is not the transit's gate, and the
        // two endpoints name their bodies differently, so a transit lights its
        // sign and its house and leaves the gate ring alone rather than
        // lighting somebody else's gate.
        // The lines this body makes in its own chart, and only this body's.
        // Two full webs on sight is what made a connection unreadable.
        [].forEach.call(astroEl.querySelectorAll('.pairasp'), function (l) {
          var theirs = l.getAttribute('data-apwho') === (who || 'a');
          var a1 = l.getAttribute('data-ap1'), a2 = l.getAttribute('data-ap2');
          if (!theirs || (a1 !== name && a2 !== name)) return;
          l.setAttribute('opacity', '.75');
          // The body at the other end is part of the answer, so it lights
          // too. A line on its own leaves the reader tracing it across the
          // wheel to find out what it reached. Kaycee, 2026-10-08: "would it
          // be possible to highlight the glyphs of the other planets involved
          // in the aspect when one is clicked?" Both ends of these are the
          // personality's, which is the set they are worked out from.
          var far = a1 === name ? a2 : a1;
          [].forEach.call(
            astroEl.querySelectorAll('[data-aplanet="' + far + '"][data-side="personality"]' + only),
            function (n) { n.classList.add('lit-glyph'); });
        });
        var gate = isTrClick ? 0 : gateForPlanet(name, side, who);
        if (gate) {
          [].forEach.call(astroEl.querySelectorAll('.gateband[data-gate="' + gate + '"]'),
            function (n) { n.classList.add('lit-band'); });
        }
      });
    }

    var ab = document.getElementById('aspAll');
    ab.onclick = function () {
      var on = body.classList.toggle('astro-all');
      ab.classList.toggle('on', on);
      ab.textContent = on ? 'Show the Classic Set' : 'Show Every Aspect';
      // the counts belong to the set on screen, so they are written again
      if (window.__paintAspects) window.__paintAspects();
    };
  } else {
    var vaGone = document.getElementById('vAstro');
    if (vaGone) vaGone.remove();
  }
}


if (DATA.client) relight();

// circuit toggles
var host = document.getElementById('circuits');
var groups = {};
DATA.circuits.forEach(function (c) { (groups[c.group] = groups[c.group] || []).push(c); });
var liveIn = function (c) {
  return DATA.channels.filter(function (x) { return x.circuit === c.id && x.live; }).length;
};
host.innerHTML = Object.keys(groups).map(function (g) {
  // The family's own total, so the balance between the families reads at a
  // glance. Kaycee, 2026-09-13: "Can we add a total to the main circuits?"
  var gn = 0, gt = 0;
  groups[g].forEach(function (c) { gn += liveIn(c); gt += c.total; });
  return '<div class="grp' + ((DATA.groupInfo || {})[g] ? ' grpinfo' : '') + '" data-group="' + g + '">' + g.toUpperCase() +
    (DATA.client ? '<span class="cnt">' + gn + '/' + gt + '</span>' : '') + '</div>' +
    groups[g].map(function (c) {
    var n = DATA.channels.filter(function (x) { return x.circuit === c.id && x.live; }).length;
    var absent = DATA.client && n === 0;
    return '<label class="cc' + (absent ? ' absent' : '') + '">' +
      '<input type="checkbox" class="cbx" data-id="' + c.id + '" checked>' +
      '<span class="sw" style="background:' + c.color + '"></span>' +
      c.name.replace(/^[^:]+:\\s*/, '') +
      (DATA.client ? '<span class="cnt">' + n + '/' + c.total + '</span>' : '') + '</label>';
  }).join('');
}).join('');
function sync() {
  [].forEach.call(document.querySelectorAll('.cbx'), function (b) {
    body.classList.toggle('off-' + b.dataset.id, !b.checked);
  });
}
host.addEventListener('change', sync);
// each circuit in the panel reads its HD Circuits Delphi Basic
host.addEventListener('mousemove', function (e) {
  var lb = e.target.closest ? e.target.closest('label.cc') : null;
  var bx = lb && lb.querySelector('.cbx');
  var c = bx && DATA.circuits.filter(function (x) { return x.id === bx.dataset.id; })[0];
  var info = c && (DATA.tagInfo || {})[String(c.name).trim().toLowerCase()];
  if (!info) { tip.hidden = true; return; }
  showTip(e, '<b>' + esc(c.name) + '</b><span class="tipbody">' + esc(info) + '</span>');
});
host.addEventListener('mouseleave', function () { tip.hidden = true; });
// a family heading reads its own HD Circuits row, hover and click alike
host.addEventListener('mousemove', function (e) {
  var gh = e.target.closest ? e.target.closest('.grp.grpinfo') : null;
  if (!gh) return;
  showTip(e, '<b>' + esc(gh.dataset.group) + '</b><span class="tipbody">' + esc(DATA.groupInfo[gh.dataset.group]) + '</span>');
});
host.addEventListener('click', function (e) {
  var gh = e.target.closest ? e.target.closest('.grp.grpinfo') : null;
  if (!gh) return;
  openCard(gh, '<b>' + esc(gh.dataset.group) + '</b><div class="basic">' + esc(DATA.groupInfo[gh.dataset.group]) + '</div>');
});
host.addEventListener('click', function (e) {
  if (e.target.closest && e.target.closest('input')) return;
  var lb = e.target.closest ? e.target.closest('label.cc') : null;
  var bx = lb && lb.querySelector('.cbx');
  var c = bx && DATA.circuits.filter(function (x) { return x.id === bx.dataset.id; })[0];
  var info = c && (DATA.tagInfo || {})[String(c.name).trim().toLowerCase()];
  if (!info) return;
  // the name pins the description; the tick box alone switches the circuit
  e.preventDefault();
  openCard(lb, '<b>' + esc(c.name) + '</b><div class="basic">' + esc(info) + '</div>');
});
document.getElementById('all').onclick = function () {
  [].forEach.call(document.querySelectorAll('.cbx'), function (b) { b.checked = true; }); sync();
};
document.getElementById('none').onclick = function () {
  [].forEach.call(document.querySelectorAll('.cbx'), function (b) { b.checked = false; }); sync();
};


// One place decides what a deselected planet or side does to the chart: the
// gate's leg goes, its number stops being lit, and on the traditional view the
// leg falls back to the side that is still showing.
function relight() {
  if (!DATA.client) return;
  var offP = {}, offS = {};
  [].forEach.call(document.querySelectorAll('.pbx'), function (b) { if (!b.checked) offP[b.dataset.id] = 1; });
  offS.personality = body.classList.contains('off-s-personality');
  offS.design = body.classList.contains('off-s-design');

  var live = {}, liveP = {}, liveD = {}, liveT = {};
  (DATA.placements || []).forEach(function (p) {
    if (offP[p.pid] || offS[p.side]) return;
    live[p.gate] = 1;
    if (p.side === 'personality') liveP[p.gate] = 1; else liveD[p.gate] = 1;
  });
  // Under the Transit chart type the sky is on the stage too, so it counts
  // towards what is lit and therefore towards which channels stand and which
  // centres are defined. Under Transit Only the chart is not on the stage at
  // all and the sky is the whole of it. Kaycee, 2026-10-05: "It would be nice
  // to at least see the transits represented on the bodygraph too... under
  // transit only it would show only the transits."
  if (body.classList.contains('mod-transit')) {
    var trSel = document.getElementById('trAgainst');
    if (!(trSel && trSel.value)) { live = {}; liveP = {}; liveD = {}; }
    (window.__skyPositions || []).forEach(function (sp) {
      live[sp.gate] = 1;
      liveT[sp.gate] = 1;
    });
  }

  [].forEach.call(document.querySelectorAll('svg.canvas .gnum'), function (t) {
    t.classList.toggle('lit', !!live[t.dataset.gate]);
  });
  // circuit view: the colored leg belongs to its gate
  [].forEach.call(document.querySelectorAll('svg.canvas .leg'), function (g) {
    g.style.display = live[g.dataset.gate] ? '' : 'none';
  });
  [].forEach.call(document.querySelectorAll('svg.canvas .arrow'), function (a) {
    a.style.display = (live[a.dataset.g1] && live[a.dataset.g2]) ? '' : 'none';
  });
  // which channels still stand, and so which centers are still defined
  var noDef = body.classList.contains('nodefined');
  var noHang = body.classList.contains('nohang');
  var defCenters = {}, inDefined = {};
  DATA.channels.forEach(function (c) {
    if (!live[c.srcGate] || !live[c.tgtGate]) return;
    inDefined[c.srcGate] = 1; inDefined[c.tgtGate] = 1;
    // with the defined channels hidden there is no definition to color
    if (noDef) return;
    defCenters[c.cFrom] = 1; defCenters[c.cTo] = 1;
  });
  [].forEach.call(document.querySelectorAll('.cshape'), function (el) {
    // The overlay's definition is natal PLUS whatever the sky is completing,
    // and it changes with the date picker. This repaint only knows the natal
    // chart, so left alone it runs on load and paints every transit-defined
    // centre back to open. The transit canvas owns its own centres.
    var sv = el.closest ? el.closest('svg.canvas') : null;
    // The pair's chart owns its centres for the same reason the transit one does:
    // its definition is the two charts together, which this repaint knows nothing
    // about. Left in, it painted every jointly-defined centre back to open and the
    // composite came out identical to the individual chart.
    if (sv && (sv.classList.contains('transit') || sv.classList.contains('composite'))) return;
    var on = !!defCenters[el.dataset.center];
    el.setAttribute('fill', on ? el.dataset.on : el.dataset.off);
    el.classList.toggle('open', !on);
    if (el.dataset.dash) el.setAttribute('stroke-dasharray', on ? 'none' : el.dataset.dash);
  });

  // traditional view: black is Personality, red is Design, and the defined /
  // hanging buttons act on the legs the design itself drew
  [].forEach.call(document.querySelectorAll('.pleg'), function (el) {
    // The pair's chart is left alone entirely. This loop hides any leg the CLIENT
    // does not carry, which on a connection chart hid half of the other person:
    // Tiff's gate 18 was drawn in her colour and then hidden, while the panel
    // still listed 18-58 between them.
    var svc = el.closest ? el.closest('svg.canvas') : null;
    if (svc && svc.classList.contains('composite')) return;
    var g = el.dataset.gate;
    var hidden = !live[g] ||
      (noDef && inDefined[g]) ||
      (noHang && !inDefined[g]);
    if (hidden) { el.style.display = 'none'; return; }
    el.style.display = '';
    var col = el.dataset.fill === 'red' ? '#e06666' : '#000000';
    if (el.dataset.fill === 'black' && !liveP[g] && liveD[g]) col = '#e06666';
    if (el.dataset.fill === 'red' && !liveD[g] && liveP[g]) col = '#000000';
    // On the overlay the client is ONE colour, not two: this repaint runs on
    // load and on every toggle, and without this it puts the traditional black
    // and red straight back over the overlay's own fills.
    var sv = el.closest ? el.closest('svg.canvas') : null;
    // The chart keeps its own black and red here, and the SKY is the teal.
    // Kaycee, 2026-10-05: "can we make the transits teal and retain the
    // personality/design black and red? It's confusing that the transits are
    // black in that view and the chart is teal." col already holds the
    // traditional colour for this leg, so only the sky's half is overridden.
    // A transit bodygraph is two colours and no more. Three things can land
    // on one gate and a leg has two halves, so there is nowhere honest to put
    // a third: an outline on a four-pixel leg eats forty per cent of it, and
    // nobody reads gate discs for this. Kaycee, 2026-10-05: "On transit
    // bodygraphs, let's go back to two colors. Transit in teal, person in
    // black. If they want to dig into all of the sides they can do it in the
    // individual view."
    //
    // The sky is teal, the person is black, and a gate they both carry reads
    // teal, because the sky arriving on a gate somebody already holds is the
    // thing a transit chart exists to show. The same holds on The Wheel:
    // "make sure that decision carries on both the bodygraph and wheel views."
    var onTransitChart = (sv && sv.classList.contains('transit')) ||
      (!sv && body.classList.contains('mod-transit'));
    if (onTransitChart) {
      var skyHere = sv && sv.classList.contains('transit')
        ? !!(el.dataset.sky && SKY_LIT[g])
        : !!liveT[g];
      col = skyHere ? CLIENT_TINT_JS : '#000000';
    }
    // The pair's chart carries its own colours, one per person. This repaint knows
    // only the traditional black and red and would put them straight back over it,
    // which is what made the connection chart look like a single chart after load.
    if (sv && sv.classList.contains('composite')) return;
    el.setAttribute('fill', col);
  });
  [].forEach.call(document.querySelectorAll('.gdisc'), function (el) {
    el.style.display = live[el.dataset.gate] ? '' : 'none';
  });
  [].forEach.call(document.querySelectorAll('.pnum'), function (el) {
    el.classList.toggle('off', !live[el.dataset.gate]);
  });
}

// hover shows a light tip, click pins the full description over the bodygraph
var readout = document.getElementById('readout');
var card = document.getElementById('card');
// Hovering one of the possible answers says what it would mean, in Kaycee's own
// words. A popup on a popup, which she asked for and which is the only place
// the difference between Generator and Projector can actually be shown.
// a designation inside a variable card pins its own description when clicked
card.addEventListener('click', function (e) {
  var part = e.target.closest ? e.target.closest('.vpart') : null;
  if (!part) return;
  e.stopPropagation();
  openCard(part, '<b>' + esc(part.textContent) + '</b><div class="basic">' + esc(part.dataset.basic) + '</div>');
});
card.addEventListener('mousemove', function (e) {
  var o = e.target.closest ? e.target.closest('.opt') : null;
  if (!o) return;
  // The document's own mousemove hides the tip while a card is open, and it
  // runs after this one, so without stopping here the text appears and is
  // wiped in the same gesture. Kaycee, 2026-09-12: "the delphi basic gate
  // mouseovers aren't working on the options for the uncertain placements."
  e.stopPropagation();
  showTip(e, '<b>' + esc(o.textContent) + '</b>' + esc(o.dataset.basic));
});
card.addEventListener('mouseleave', function () { tip.hidden = true; });
var tip = document.getElementById('tip');
var stage = document.querySelector('.stage');
var chByKey = {}; DATA.channels.forEach(function (c) { chByKey[c.key] = c; });
var ctrByID = {}; DATA.centers.forEach(function (c) { ctrByID[c.id] = c; });
var placeBy = {}; (DATA.placements || []).forEach(function (p) { placeBy[p.side + '|' + p.pid] = p; });
var byGate = {}; (DATA.placements || []).forEach(function (p) { (byGate[p.gate] = byGate[p.gate] || []).push(p); });
var fnColor = {}; DATA.functions.forEach(function (f) { fnColor[f.name] = f.color; });
var circColor = {}; DATA.circuits.forEach(function (c) { circColor[c.id] = c.color; });
var pinned = null;
var varBy = {};
if (DATA.client && DATA.client.variables) {
  DATA.client.variables.forEach(function (v) { varBy[v.key] = v; });
}

function esc(t) { return String(t == null ? '' : t).replace(/&/g, '&amp;').replace(/</g, '&lt;'); }
function show(html) { if (readout) readout.innerHTML = html; }
// Where each channel group sat before anything was hovered. SVG has no
// z-index, so the only way to raise a shape is to move it later in the
// document, and the only way to put it back is to remember where it was.
var chHome = null;
function rememberChannelOrder() {
  if (chHome) return;
  chHome = [];
  [].forEach.call(document.querySelectorAll('.ch, .chgrp'), function (g) {
    chHome.push({ el: g, parent: g.parentNode, next: g.nextSibling });
  });
}
function hot(key) {
  rememberChannelOrder();
  // .chgrp holds the drawn legs in the plain view, .ch in the circuit view
  [].forEach.call(document.querySelectorAll('.ch, .chgrp'), function (g) {
    g.classList.toggle('hot', !!key && g.dataset.ch === key);
  });
  // Put every group back where the design drew it, then raise only the hot one.
  //
  // The integration channels overlap: 10-34, 20-34 and 34-57 each carry their
  // own copy of the stretch between the Sacral and the junction, drawn one on
  // top of another. Highlighting 10-34 really did colour its legs gold, and a
  // neighbouring channel's black copy was painted over the top, so the middle
  // of the channel looked dead. Kaycee, 2026-09-10: "the leg in the middle
  // isn't highlighting because it's assigned to gate 20."
  for (var i = 0; i < chHome.length; i++) {
    var h = chHome[i];
    if (h.el.classList.contains('hot')) continue;
    if (h.el.nextSibling !== h.next) h.parent.insertBefore(h.el, h.next);
  }
  if (key) {
    var lift = document.querySelectorAll('.ch.hot, .chgrp.hot');
    [].forEach.call(lift, function (g) { if (g.parentNode) g.parentNode.appendChild(g); });
  }
}

/** Which channel a hover over overlapping legs actually means.
 *
 *  Several integration channels lie on the same pixels, and the one that
 *  happens to be topmost is not necessarily the one this person carries.
 *  Reporting a channel they do not have is worse than saying nothing.
 *  Kaycee, 2026-09-10: "when I hover over the gate 10 leg it only shows the
 *  10-57 which isn't active in my chart." */
function chanUnder(e, el) {
  var mine = (DATA.client && DATA.client.defined) || [];
  var here = el && el.dataset ? el.dataset.ch : null;
  if (!here || mine.indexOf(here) >= 0) return here;
  if (!document.elementsFromPoint) return here;
  var stack = document.elementsFromPoint(e.clientX, e.clientY);
  for (var i = 0; i < stack.length; i++) {
    var g = stack[i].closest ? stack[i].closest('[data-ch]') : null;
    if (g && mine.indexOf(g.dataset.ch) >= 0) return g.dataset.ch;
  }
  return here;
}
function markCenter(cid) {
  // a center outlines even when it holds no activated gate
  [].forEach.call(document.querySelectorAll('.cshape'), function (el) {
    if (cid && el.dataset.center === cid) el.classList.add('lit');
  });
}
function gatesInCenter(cid) {
  return (DATA.placements || []).filter(function (p) { return p.cid === cid; })
    .map(function (p) { return p.gate; });
}
function sidesOf(r) {
  // a merged row stands for both of the client's sides at once
  if (r.dataset.side === 'merged') {
    return [placeBy['personality|' + r.dataset.planet], placeBy['design|' + r.dataset.planet]].filter(Boolean);
  }
  var one = placeBy[r.dataset.side + '|' + r.dataset.planet];
  return one ? [one] : [];
}
function markRows(cid) {
  [].forEach.call(document.querySelectorAll('.prow'), function (r) {
    r.classList.toggle('hi', !!cid && sidesOf(r).some(function (p) { return p.cid === cid; }));
  });
}
/** Highlight exactly these placements in the columns. */
function markRowsFor(list) {
  var want = {};
  (list || []).forEach(function (p) { want[p.side + '|' + p.pid] = 1; });
  [].forEach.call(document.querySelectorAll('.prow'), function (r) {
    r.classList.toggle('hi', sidesOf(r).some(function (p) { return want[p.side + '|' + p.pid]; }));
  });
}
// ---- the Relationship module ---------------------------------------------
//
// Everything here comes from the provider's own connection response: the four
// connection types with their channels, both people's placements, and the
// centres they define together. Nothing is worked out on this side.
//
// Hovering any row lights the gates it names on whichever chart is drawn, the
// same as every other list in this panel, and every row explains itself.
// The four connection types arrive named but with their description fields
// empty, and writing that language is Kaycee's, not mine. Rows carry the
// provider's own names and gates; the explanations stay blank until she
// supplies them, at which point they drop straight in here.

function relRow(cls, label, note, gates) {
  return '<div class="' + cls + '" data-gates="' + gates.join(',') + '"' +
    (note ? ' data-help-label="' + esc(label) + '" data-help="' + esc(note) + '"' : '') +
    '><span>' + esc(label) + '</span>' +
    (gates.length ? '<span class="dim">' + gates.join(' - ') + '</span>' : '') + '</div>';
}

function paintRelationship() {
  // Read at call time: this runs before the rest of the panel is set up, and a
  // hoisted copy was still undefined when it did.
  var REL = DATA.connection;
  // With nobody chosen, the tab is the picker and an explanation of what it does.
  // Everything that describes a pair stays out of the way until there is one.
  var pairParts = ['relchannels', 'relside', 'relplacements', 'relcentres'];
  var haveOne = !!REL;
  [].forEach.call(document.querySelectorAll('#relhome details'), function (d) {
    d.hidden = !haveOne;
  });
  document.getElementById('partyrow').hidden = !haveOne;
  if (!haveOne) {
    // Nothing above the picker: with nobody chosen there is nothing to say.
    return;
  }
  // Declared here, not at the top of the script: this function runs before the
  // rest of the panel is built, and module-scope assignments had not happened
  // yet when it did.
  var KIND_NOTE = { electromagnetic: '', companionship: '', dominance: '', compromise: '' };
  var KIND_NAME = { electromagnetic: 'Electromagnetic', companionship: 'Companionship',
    dominance: 'Dominance', compromise: 'Compromise' };
  if (!REL) return;
  // Nothing goes here. The names are already on the chart, and a summary line
  // repeating them is noise. Kaycee, 2026-09-01: "There should be NOTHING here."

  var order = ['electromagnetic', 'companionship', 'dominance', 'compromise'];
  var html = '';
  order.forEach(function (kind) {
    var list = REL.channels.filter(function (c) { return c.kind === kind; });
    html += '<div class="relkind" data-help-label="' + KIND_NAME[kind] + '" data-help="' +
      esc(KIND_NOTE[kind]) + '">' + KIND_NAME[kind] +
      '<span class="dim">' + (list.length || 'none') + '</span></div>';
    if (!list.length) {
      html += '<div class="relnone">Nothing between you here.</div>';
      return;
    }
    list.forEach(function (c) {
      html += relRow('relch k-' + kind, c.name, KIND_NOTE[kind], c.gates);
    });
  });
  var ch = document.getElementById('relchannels');
  if (ch) ch.innerHTML = html;

  // One table: what it is down the left, one column each. Kaycee, 2026-09-01,
  // with a sketch: a row per attribute rather than a heading per attribute, so
  // a difference is a glance and the panel stays short.
  var A = REL.a, B = REL.b;
  var COL_A = '#845095', COL_B = '#0d9488';
  var rows = '<div class="ptbl">' +
    '<div class="hd"></div>' +
    '<div class="hd" style="color:' + COL_A + '">' + esc(A.name) + '</div>' +
    '<div class="hd" style="color:' + COL_B + '">' + esc(B.name) + '</div>';
  var row = function (label, a, b, gates, aGates, bGates) {
    rows += '<div class="lb"' + (gates ? ' data-gates="' + gates + '"' : '') + '>' + esc(label) + '</div>' +
      '<div class="vl"' + (aGates ? ' data-gates="' + aGates + '"' : '') + '>' +
      (a ? esc(a) : '\u2014') + '</div>' +
      '<div class="vl"' + (bGates ? ' data-gates="' + bGates + '"' : '') + '>' +
      (b ? esc(b) : '\u2014') + '</div>';
  };
  // Everything the individual chart's home panel carries, for both of them.
  var vr = function (theme, arrow) {
    if (!theme) return '';
    return theme + (arrow ? ' (' + arrow + ')' : '');
  };
  var AV = A.variables || {}, BV = B.variables || {};
  row('Profile', A.profile, B.profile);
  row('Type', A.type, B.type);
  row('Strategy', A.strategy, B.strategy);
  row('Authority', A.authority, B.authority);
  row('Definition', A.definition, B.definition);
  row('Frequencies',
    A.signature ? A.signature + ' / ' + A.notSelfTheme : '',
    B.signature ? B.signature + ' / ' + B.notSelfTheme : '');
  row('Incarnation Cross', A.incarnationCross, B.incarnationCross);
  row('Digestion', vr(A.digestion, AV.digestion), vr(B.digestion, BV.digestion));
  row('Environment', vr(A.environment, AV.environment), vr(B.environment, BV.environment));
  row('Motivation', vr(A.motivation, AV.motivation), vr(B.motivation, BV.motivation));
  row('Perspective', vr(A.perspective, AV.perspective), vr(B.perspective, BV.perspective));
  row('Centers', A.definedCenters.length + ' of 9', B.definedCenters.length + ' of 9');
  // each person's channels light their own gates; the label lights both sets
  var chGates = function (person) {
    var out = [];
    (person.channels || []).forEach(function (c) {
      String(c).split('-').forEach(function (n) {
        var v = parseInt(n, 10);
        if (v) out.push(v);
      });
    });
    return out.join(',');
  };
  row('Channels', (A.channels || []).join(', '), (B.channels || []).join(', '),
    chGates(A) + (chGates(B) ? ',' + chGates(B) : ''), chGates(A), chGates(B));
  rows += '</div>';

  // Placements get their own toggle, the way they do on the individual chart,
  // so the panel opens on who these two are rather than on 30 planet rows.
  var prows = '<div class="ptbl">' +
    '<div class="hd" style="opacity:.5;border-bottom:none">pers / design</div>' +
    '<div class="hd" style="color:' + COL_A + '">' + esc(A.name) + '</div>' +
    '<div class="hd" style="color:' + COL_B + '">' + esc(B.name) + '</div>';


  var byPlanet = {};
  [['a', A], ['b', B]].forEach(function (pair) {
    ['personality', 'design'].forEach(function (k) {
      (pair[1][k] || []).forEach(function (pl) {
        byPlanet[pl.planet] = byPlanet[pl.planet] || {};
        byPlanet[pl.planet][pair[0] + k] = pl;
      });
    });
  });
  // Dark is personality, light is design, the same reading the chart itself uses.
  var A_D = '#b89ac2', B_D = '#73c1ba';
  // Each placement carries what it is, so hovering one answers about THAT
  // placement: this person, this side, this gate and line. The cell lights the
  // chart and said nothing, while the same table on an individual chart has
  // always explained itself. Kaycee, 2026-10-08: "what happened to the
  // placement table mouseovers in the relationship view?"
  var cell = function (pers, des, dark, light, who, planet) {
    var bits = [];
    var one = function (pl, colour, side) {
      return '<b style="color:' + colour + '" data-pgate="' + pl.gate +
        '" data-pline="' + pl.line + '" data-pside="' + side +
        '" data-pplanet="' + esc(planet) + '" data-pwho="' + esc(who) + '">' +
        pl.gate + '.' + pl.line + '</b>';
    };
    if (pers) bits.push(one(pers, dark, 'personality'));
    if (des) bits.push(one(des, light, 'design'));
    return bits.join(' ');
  };
  // The label heads the row and belongs to both of them, so it lights both. A
  // cell belongs to one person, so it lights only that person's gates.
  var prow = function (label, a, b, allGates, aGates, bGates) {
    prows += '<div class="lb" data-gates="' + allGates + '">' + esc(label) + '</div>' +
      '<div class="vl" data-gates="' + aGates + '">' + (a || '\u2014') + '</div>' +
      '<div class="vl" data-gates="' + bGates + '">' + (b || '\u2014') + '</div>';
  };
  Object.keys(byPlanet).forEach(function (planet) {
    var e = byPlanet[planet];
    var pick = function (keys) {
      var out = [];
      keys.forEach(function (k) { if (e[k]) out.push(e[k].gate); });
      return out.join(',');
    };
    prow(planet, cell(e.apersonality, e.adesign, COL_A, A_D, A.name, planet),
      cell(e.bpersonality, e.bdesign, COL_B, B_D, B.name, planet),
      pick(['apersonality', 'adesign', 'bpersonality', 'bdesign']),
      pick(['apersonality', 'adesign']), pick(['bpersonality', 'bdesign']));
  });
  prows += '</div>';
  var sideBox = document.getElementById('relside');
  if (sideBox) sideBox.innerHTML = rows;
  var placeBox = document.getElementById('relplacements');
  if (placeBox) placeBox.innerHTML = prows;

  var cen = document.getElementById('relcentres');
  if (cen) {
    // Every center, a column each and one for the two of them together.
    // D is defined. U is undefined: no channel, but gates activated in it.
    // O is open: nothing activated there at all.
    var ckey = function (c) {
      var k = String(c).toLowerCase().split(' center')[0].trim();
      if (k === 'splenic') k = 'spleen';
      if (k === 'solar plexus' || k === 'emotional') k = 'solar-plexus';
      if (k === 'self') k = 'g';
      if (k === 'ego' || k === 'will') k = 'heart';
      return k;
    };
    var defSet = function (list) {
      var s = {};
      (list || []).forEach(function (c) { s[ckey(c)] = 1; });
      return s;
    };
    var gateSet = function (gates) {
      var s = {};
      (gates || []).forEach(function (g) { s[g] = 1; });
      return s;
    };
    var defA = defSet(A.definedCenters), defB = defSet(B.definedCenters);
    var defBoth = defSet(REL.definedTogether);
    var gA = gateSet(A.gates), gB = gateSet(B.gates);
    var state = function (key, defined, gates) {
      if (defined[key]) return 'D';
      var list = (DATA.centerGates || {})[key] || [];
      for (var i = 0; i < list.length; i++) if (gates[list[i]]) return 'U';
      return 'O';
    };
    var crows = '<div class="ctbl">' +
      '<div class="hd" style="border-bottom:none"></div>' +
      '<div class="hd" style="color:' + COL_A + '">' + esc(A.name) + '</div>' +
      '<div class="hd" style="color:' + COL_B + '">' + esc(B.name) + '</div>' +
      '<div class="hd">Together</div>';
    var both = {};
    Object.keys(gA).forEach(function (g) { both[g] = 1; });
    Object.keys(gB).forEach(function (g) { both[g] = 1; });
    // Defined together at the top, then what the two of you build between you,
    // then what stays undefined, then what is open in all three. Within a band,
    // the centers each of you already carry come first.
    var RANK = { D: 0, U: 1, O: 2 };
    var scored = (DATA.centerRows || []).map(function (c) {
      return {
        c: c,
        sa: state(c.key, defA, gA),
        sb: state(c.key, defB, gB),
        st: state(c.key, defBoth, both),
      };
    });
    scored.sort(function (x, y) {
      if (RANK[x.st] !== RANK[y.st]) return RANK[x.st] - RANK[y.st];
      var xd = (x.sa === 'D' ? 1 : 0) + (x.sb === 'D' ? 1 : 0);
      var yd = (y.sa === 'D' ? 1 : 0) + (y.sb === 'D' ? 1 : 0);
      if (xd !== yd) return yd - xd;
      return RANK[x.sa] + RANK[x.sb] - RANK[y.sa] - RANK[y.sb];
    });
    // Three things happen in the defined band and they are not the same thing:
    // centers you both carry, centers one of you carries and the other receives,
    // and centers that exist only because you are together.
    var bandOf = function (r) {
      if (r.st !== 'D') return r.st === 'U' ? 'und' : 'open';
      if (r.sa === 'D' && r.sb === 'D') return 'both';
      return (r.sa === 'D' || r.sb === 'D') ? 'one' : 'between';
    };
    var BAND_NOTE = {
      both: 'You both carry these.',
      one: 'One of you carries it, the other meets it.',
      between: 'Defined only by the two of you together.',
      und: 'Undefined in Relationship',
      open: 'Open in Relationship'
    };
    var BAND_NAME = { both: 'Both of you', one: 'One of you', between: 'Between you',
      und: 'Undefined together', open: 'Open together' };
    var lastBand = null;
    var tally = { a: 0, b: 0, t: 0 };
    scored.forEach(function (row) {
      var c = row.c, sa = row.sa, sb = row.sb, st = row.st;
      var band = bandOf(row);
      if (band !== lastBand) {
        crows += '<div class="bandrow" data-help="' + esc(BAND_NOTE[band]) + '"' +
          ' data-help-label="' + esc(BAND_NAME[band]) + '">' + esc(BAND_NAME[band]) + '</div>';
        lastBand = band;
      }
      if (sa === 'D') tally.a++;
      if (sb === 'D') tally.b++;
      if (st === 'D') tally.t++;
      // the label lights what both of them have in that center; a cell lights
      // only that person's, the same rule the other tables follow
      var inCentre = (DATA.centerGates || {})[c.key] || [];
      var held = function (set) {
        return inCentre.filter(function (g) { return set[g]; }).join(',');
      };
      var ga = held(gA), gb = held(gB), gboth = held(both);
      // the same description the individual chart gives a center
      var meta = (DATA.centers || []).filter(function (x) { return x.id === c.key; })[0];
      var note = meta ? (meta.fns || []).join(' + ') + (meta.biology ? '. ' + meta.biology : '') : '';
      crows += '<div class="lb" data-center="' + c.key + '" data-gates="' + gboth + '"' +
        (note ? ' data-help="' + esc(note) + '" data-help-label="' + esc(c.label) + ' Center"' : '') +
        '>' + esc(c.label) + '</div>' +
        '<div class="vl s-' + sa + '" data-center="' + c.key + '" data-gates="' + ga + '">' + sa + '</div>' +
        '<div class="vl s-' + sb + '" data-center="' + c.key + '" data-gates="' + gb + '">' + sb + '</div>' +
        '<div class="vl s-' + st + '" data-center="' + c.key + '" data-gates="' + gboth + '">' + st + '</div>';
    });
    // How many each of you carries alone, and how many stand between you.
    crows += '<div class="lb tally">Defined</div>' +
      '<div class="vl tally">' + tally.a + ' of 9</div>' +
      '<div class="vl tally">' + tally.b + ' of 9</div>' +
      '<div class="vl tally">' + tally.t + ' of 9</div>' +
      '<div class="lb statfoot" style="grid-column:1 / -1">9 possible</div>';
    cen.innerHTML = crows + '</div>' +
      '<div class="relsub" style="opacity:.55;text-transform:none;letter-spacing:0">' +
      'D defined &middot; U undefined &middot; O open</div>';
  }

  // Running the pair against somebody else.
  //
  // The page is a baked file with no provider key, so it asks /api/connection,
  // the same way the transit picker asks /api/sky. The answer repaints the chart
  // in place: legs by whose gate it is, centers by what the two define together.
  // Nothing is rebuilt and nothing is saved.
  var SAVED = DATA.connection;

  // Hover lights the chart. Same behaviour as every other list here.
  [].forEach.call(document.querySelectorAll('#relhome [data-gates]'), function (row) {
    var gates = (row.dataset.gates || '').split(',').filter(Boolean).map(Number);
    row.onmouseenter = function () { litGate(gates); row.classList.add('hi'); };
    row.onmouseleave = function () { litGate(null); row.classList.remove('hi'); };
  });
  // A placement in the pair table explains itself the way one on an individual
  // chart does, through the same builder so the two cannot drift: the gate,
  // its line, the Delphi Basic reading, and a pill saying whose it is. The
  // person's name matters more here than anywhere: two people's Suns sit side
  // by side and a tooltip that did not say which would be worse than none.
  var relHome = document.getElementById('relhome');
  if (relHome) {
    relHome.addEventListener('mousemove', function (e) {
      var b = e.target.closest ? e.target.closest('b[data-pgate]') : null;
      if (!b) return;
      var side = b.getAttribute('data-pside');
      showTip(e, gateTipHtml(+b.getAttribute('data-pgate'), [{
        gate: +b.getAttribute('data-pgate'),
        line: +b.getAttribute('data-pline'),
        side: side,
        planet: b.getAttribute('data-pplanet'),
      }], '<span class="pill">' + esc(b.getAttribute('data-pwho')) + '</span>'));
    });
    relHome.addEventListener('mouseleave', function () {
      var t = document.getElementById('tip');
      if (t) t.hidden = true;
    });
  }
  // A centers-table cell carries both a center and the gates held in it, so it
  // lights both. Assigning onmouseenter twice would have kept only the last one.
  [].forEach.call(document.querySelectorAll('#relhome [data-center]'), function (row) {
    var gates = (row.dataset.gates || '').split(',').filter(Boolean).map(Number);
    row.onmouseenter = function () {
      markCenter(row.dataset.center);
      if (gates.length) litGate(gates);
      row.classList.add('hi');
    };
    row.onmouseleave = function () {
      [].forEach.call(document.querySelectorAll('.cshape'), function (el) { el.classList.remove('lit'); });
      if (gates.length) litGate(null);
      row.classList.remove('hi');
    };
  });
}

function litGate(gates) {
  var want = {};
  if (gates != null) [].concat(gates).forEach(function (g) { want[g] = 1; });
  [].forEach.call(document.querySelectorAll('.halo'), function (h) {
    h.classList.toggle('on', !!want[h.dataset.gate]);
  });
  // the sky's own gates have no halo, because the client does not carry them:
  // their leg and disc take the highlight directly
  [].forEach.call(document.querySelectorAll('.tleg, .tdisc, .bleg, .gdisc'), function (e) {
    e.classList.toggle('lit', !!want[e.dataset.gate]);
  });
  // the transit column follows the same set, whatever asked for it
  [].forEach.call(document.querySelectorAll('.trow'), function (r) {
    r.classList.toggle('hi', !!want[+r.dataset.gate]);
  });
  // and so does the client's own placement table. Only the transit column was
  // following the highlight, so hovering a gate on a client chart left the
  // placement rows showing whatever the last center hover had set: the whole
  // center rather than the gate under the cursor. This also gives a channel its
  // rows for free, because a channel lights both its gates. Kaycee, 2026-09-10:
  // "when an active gate is hovered over in the bodygraph its associated
  // placements on the placement tables will also be highlighted."
  [].forEach.call(document.querySelectorAll('.prow'), function (r) {
    r.classList.toggle('hi', sidesOf(r).some(function (p) { return !!want[p.gate]; }));
  });
  // the wheel and the bodygraph at its hub follow the same highlight
  [].forEach.call(document.querySelectorAll('.hubring'), function (h) {
    h.classList.toggle('on', !!want[h.dataset.gate]);
  });
  [].forEach.call(document.querySelectorAll('.mandala [data-gatecell], .mandala [data-hex]'), function (c) {
    var on = !!want[c.dataset.gatecell || c.dataset.hex];
    c.classList.toggle('lit', on);
    c.classList.toggle('mhi', on);
  });
  // NOT the gate dividers. They carry a gate number because they are the
  // boundary of that gate's cell, and lighting one drew a gold stroke down
  // ONE SIDE of the hexagram's box, which is the thing being complained
  // about. Kaycee, 2026-10-08: "I want the line to highlight gold, BUT NOT
  // THE FUCKING BORDER OF THE HEXAGRAM BOX... I would like the entire box
  // that the hexagram sits in to light up the same color as the gate number
  // box." The spoke lights; the boxes fill; nothing is outlined.
  [].forEach.call(document.querySelectorAll(
    '.mandala line[data-gate]:not(.g-divide), .mandala text[data-gate]'), function (e) {
    var on = !!want[e.dataset.gate];
    e.classList.toggle('lit', on);
    e.classList.toggle('mhi', on);
  });
  // the gate's own leg on whichever chart is showing
  [].forEach.call(document.querySelectorAll('.leg, .pleg'), function (el) {
    el.classList.toggle('lit', !!want[el.dataset.gate]);
  });
  [].forEach.call(document.querySelectorAll('.bridge'), function (b) {
    b.classList.toggle('on', !!want[b.dataset.gate]);
  });
  // and the center that gate sits in
  var cens = {};
  Object.keys(want).forEach(function (g) {
    var L = (DATA.gateLib || {})[g];
    if (L && L.cid) cens[L.cid] = 1;
  });
  [].forEach.call(document.querySelectorAll('.cshape'), function (el) {
    el.classList.toggle('lit', !!cens[el.dataset.center]);
  });
}
// a deep pill colour takes white text so the label stays readable
function isDark(hex) {
  var h = String(hex || '').replace('#', '');
  if (h.length !== 6) return false;
  var r = parseInt(h.slice(0, 2), 16), g = parseInt(h.slice(2, 4), 16), b = parseInt(h.slice(4, 6), 16);
  return (0.299 * r + 0.587 * g + 0.114 * b) < 150;
}
function tags(list) {
  var info = DATA.tagInfo || {};
  return list.filter(Boolean).map(function (t) {
    var d = info[String(t.text).trim().toLowerCase()];
    return '<span class="tag' + (t.bg ? '' : ' ghost') + (d ? ' has' : '') + '"' +
      (d ? ' data-info="' + esc(d) + '" data-label="' + esc(t.text) + '"' : '') +
      (t.bg ? ' style="background:' + t.bg + (isDark(t.bg) ? ';color:#fff' : '') + '"' : '') + '>' + esc(t.text).toUpperCase() + '</span>';
  }).join('');
}
function prose(text) {
  if (!text) return '';
  return '<div class="body">' + text.split('\\n\\n').map(function (p) {
    return p.charAt(0) === '\u00a7'
      ? '<h4>' + esc(p.slice(1)) + '</h4>'
      : '<p>' + esc(p) + '</p>';
  }).join('') + '</div>';
}
// What a field could have been, and when. One card, used by the header, the
// arrows and the bodygraph, so a withheld field says the same thing wherever
// somebody meets it.
function couldBeHtml(label, field, couldBe) {
  var T = (DATA.client && DATA.client.time) || null;
  var w = T && T.window;
  var u = T && T.unsettled.filter(function (x) { return x.field === field; })[0];
  var out = '<b>' + esc(label) + '</b>' +
    '<span class="kn">Exact Birth Time Required</span>';
  if (w) {
    out += '<div class="body"><p class="castat">Chart Cast at ' + esc(clock12(w.castFor)) + '</p></div>';
  }
  if (couldBe && couldBe.length) {
    out += '<div class="body"><p class="possible">' + couldBe.length + ' Possible</p><ul class="couldbe">';
    for (var i = 0; i < couldBe.length; i++) {
      var when = '';
      if (u && u.spans) {
        for (var j = 0; j < u.spans.length; j++) {
          if (u.spans[j].value === couldBe[i]) {
            when = clock12(u.spans[j].from) + ' to ' + clock12(u.spans[j].to);
            break;
          }
        }
      }
      out += '<li>' + optTag(field, couldBe[i]) +
        (when ? '<span class="whn">' + esc(when) + '</span>' : '') + '</li>';
    }
    out += '</ul></div>';
  }
  // Kaycee's own approved wording, the same as on the form that made this
  // chart: the short certificate most people keep does not carry the time, the
  // long form does. Written here rather than invented, so somebody does not
  // meet two different explanations on the same journey.
  out += '<div class="body"><p>The short birth certificate most people keep does not carry the time, but the long form does, and nearly anyone can request one from the office of vital records where they were born. Ask for the <em>long form</em>, sometimes called the vault copy.</p>' +
    '<p><a href="https://cal.com/delphihumandesign/birth-time-rectification" target="_blank" rel="noreferrer">Book A Rectification Session</a></p></div>';
  return out;
}

// Which of Kaycee's databases holds the short text for a field's answers.
// A field that is not here, or a kind whose Delphi Basic column is not filled
// in yet, simply gets no hover. Nothing breaks and nothing needs changing when
// she writes one: the text appears on the next sync.
function libKindFor(field) {
  if (field === 'Type') return 'type';
  if (field === 'Authority') return 'authority';
  if (field === 'Profile') return 'profile';
  if (field === 'Definition') return 'definition';
  if (field === 'Incarnation Cross') return 'cross';
  if (field.indexOf('Personality ') === 0 || field.indexOf('Design ') === 0) return 'gate';
  if (field.indexOf('Channel ') === 0) return 'channel';
  return 'variable';
}

// "Triple Split Definition" and "Triple Split" have to reach the same entry,
// and so do "1 / 3" and "1/3". Built by hand rather than with a pattern,
// because this script lives inside a template literal and a backslash does not
// survive it.
function libKeyFor(kind, value) {
  var v = String(value == null ? '' : value);
  if (kind === 'gate') return v.split('.')[0];
  if (kind === 'channel') return v;
  // a cross is keyed by its angle, its Personality Sun and its four gates,
  // "R#36#6/11/12/36", the way crossKey does it
  if (kind === 'cross') {
    var open = v.lastIndexOf('('), close = v.lastIndexOf(')');
    if (!(open >= 0 && close > open)) return '';
    var low = v.toLowerCase();
    var a = low.indexOf('left angle') > -1 ? 'L' : low.indexOf('right angle') > -1 ? 'R'
      : low.indexOf('juxtaposition') > -1 ? 'J' : '';
    var inner = v.slice(open + 1, close), num = '', g = [];
    for (var i = 0; i <= inner.length; i++) {
      var ch = i < inner.length ? inner.charAt(i) : ' ';
      if (ch >= '0' && ch <= '9') { num += ch; continue; }
      if (num) { g.push(num); num = ''; }
    }
    if (!a || g.length !== 4) return '';
    return a + '#' + g[0] + '#' + g.slice().sort(function (x, y) { return Number(x) - Number(y); }).join('/');
  }
  var low = v.toLowerCase().split(':')[0];
  if (kind === 'definition') low = low.split('definition').join('');
  var out = '';
  for (var i = 0; i < low.length; i++) {
    var ch = low.charAt(i);
    if ((ch >= 'a' && ch <= 'z') || (ch >= '0' && ch <= '9') || ch === '/') out += ch;
  }
  return out;
}

function basicFor(field, value) {
  // A centre's possible answers are states, not library entries, and Kaycee has
  // written all three. Kaycee, 2026-09-12: "I would expect to see mouseovers
  // for the different center definition possibilities."
  if (field.slice(-7) === ' centre') {
    var c = (DATA.centers || []).filter(function (x) { return x.pendField === field; })[0];
    if (!c || !c.stateTexts) return '';
    var key = value.slice(0, 7) === 'defined' ? 'defined' : value === 'open' ? 'open' : 'undefined';
    return c.stateTexts[key] || '';
  }
  var lib = DATA.basicLib || {};
  var kind = libKindFor(field);
  var table = lib[kind] || {};
  return table[libKeyFor(kind, value)] || '';
}

// "defined (design)" reads as "defined". Which side defines it is operator
// detail, and the centre is either theirs at that hour or it is not.
// Kaycee, 2026-09-12: "You can remove the (design) designation on that bullet."
//
// And a field that simply is not there reads as "Not Defined" rather than a
// dash. Only a channel can be absent, so there is no other case to worry about,
// and an em dash beside a time range looks like a value we failed to work out.
// Kaycee, 2026-09-12: "instead of a dash for that bullet could it say Not
// Defined?"
function plainValue(v) {
  var t = String(v);
  if (t === '\u2014' || t === '-') return 'Not Defined';
  var i = t.indexOf(' (');
  if (i >= 0) t = t.slice(0, i);
  // "defined via (10-34)" and "open" are how the scan writes them; a bullet is
  // a label and reads as one. Kaycee, 2026-09-12: "the Defined bullet should
  // also be capitalized."
  return t.charAt(0).toUpperCase() + t.slice(1);
}

// One answer in the list. Carries its own text when there is one, so hovering
// it says what the difference actually means rather than just naming it.
function optTag(field, value) {
  // A centre defined by one channel early and another later reads as "defined"
  // twice, which looks like nothing changed. Kaycee, 2026-09-12: "Would it be
  // possible to show the channel that would be defining it for both options?"
  // The word keeps the centre reading; each channel carries its own.
  if (field.slice(-7) === ' centre' && String(value).indexOf('defined via ') === 0) {
    var ids = String(value).slice(12).split(' ');
    var head = wrapOpt('Defined', basicFor(field, 'defined'));
    var parts = [];
    for (var i = 0; i < ids.length; i++) parts.push(wrapOpt('(' + ids[i] + ')', channelText(ids[i])));
    return head + ' via ' + parts.join(' ');
  }
  var shown = plainValue(value);
  return wrapOpt(shown, basicFor(field, value));
}

function wrapOpt(shown, basic) {
  if (!basic) return esc(shown);
  return '<span class="opt" data-basic="' + esc(basic).split('"').join('&quot;') + '">' +
    esc(shown) + '</span>';
}

// A channel's own words. Kaycee's Delphi Basic column for channels is not
// written yet and starts appearing here the moment it is; until then the
// channel's name is still worth more than its two gate numbers alone.
function channelText(id) {
  var basic = ((DATA.basicLib || {}).channel || {})[id] || '';
  var c = (DATA.channels || []).filter(function (x) { return x.key === id; })[0];
  var name = c ? c.name : '';
  if (basic) return name ? name + '. ' + basic : basic;
  return name;
}

// What an unsettled field says. Kaycee, 2026-09-12, giving the whole spec:
// "All it should say is Gate 30.1 The Gate Name, The Line Name and then Chart
// Cast at XXX Time, X# Possible, then list the bullets the way they are with
// mouseovers." No narration about why it is drawn the way it is, no sentence
// restating the heading. The bullets carry her own text on hover.
function pendingNote(field) {
  var T = (DATA.client && DATA.client.time) || null;
  if (!T || !T.window) return '';
  var u = T.unsettled.filter(function (x) { return x.field === field; })[0];
  if (!u) return '';
  var out = '<div class="body"><p class="castat">Chart Cast at ' + esc(clock12(T.window.castFor)) + '</p>';
  if (u.spans && u.spans.length) {
    out += '<p class="possible">' + u.spans.length + ' Possible</p><ul class="couldbe"><li>' +
      u.spans.map(function (s) {
        return optTag(field, s.value) + '<span class="whn">' + clock12(s.from) + ' to ' + clock12(s.to) + '</span>';
      }).join('</li><li>') + '</li></ul>';
  }
  return out + '</div>';
}

function capFirst(t) { return String(t || '').charAt(0).toUpperCase() + String(t || '').slice(1); }

// "15:00" -> "3:00 PM", so the chart speaks the way a person does.
function clock12(hhmm) {
  var bits = String(hhmm || '').split(':');
  var h = Number(bits[0]), m = bits[1] || '00';
  var ap = h < 12 ? 'AM' : 'PM';
  var h12 = h % 12; if (h12 === 0) h12 = 12;
  return h12 + ':' + m + ' ' + ap;
}

// A variable's line with each designation carrying its Delphi Basic: hover to
// read it, click to pin it.
function varPartsHtml(v) {
  if (!v.parts || !v.parts.length) return esc(v.detail || v.theme);
  var lib = (DATA.basicLib || {}).variable_component || {};
  return v.parts.map(function (p) {
    var b = p.key ? lib[p.key] : '';
    return b ? '<span class="vpart opt" data-basic="' + esc(b).split('"').join('&quot;') + '">' + esc(p.text) + '</span>'
      : esc(p.text);
  }).join('');
}
function varHtml(v) {
  // the scan's field is still called Determination; the heading says Digestion
  if (v.unsettled) return couldBeHtml(v.label, v.key === 'determination' ? 'Determination' : v.label, v.couldBe || []);
  // A teaching card: each designation on its own row with what it means written
  // underneath, so the arrow explains itself without hunting. Kaycee,
  // 2026-09-13: "Same with the arrow boxes ... we're making a teaching tool."
  var lib = (DATA.basicLib || {}).variable_component || {};
  var rows = (v.rows || []).map(function (r) {
    var b = lib[r.key] || '';
    return '<div class="vcard-row"><div class="vcomp"><span class="vk">' + esc(r.label) +
      '</span><span class="vv">' + esc(r.value) + '</span></div>' +
      (b ? '<div class="vdesc">' + esc(b) + '</div>' : '') + '</div>';
  }).join('');
  var vb = lib[v.label + '|Variable|1'] || '';
  return '<b>' + esc(v.label) + '</b>' +
    (vb ? '<div class="vdesc" style="margin-bottom:6px">' + esc(vb) + '</div>' : '') +
    tags([{ text: v.side === 'design' ? 'Design' : 'Personality',
            bg: v.side === 'design' ? '#e06666' : '#c9b6e4' },
          { text: v.arrow + ' arrow' }]) +
    (rows ? '<div class="vcard">' + rows + '</div>' : '<span class="kn">' + varPartsHtml(v) + '</span>') +
    prose(v.report);
}
// One gate behaviour for every view. Each view had grown its own handler, so a
// gate said something on the bodygraph, less on the mandala and nothing at all
// on the astrology ring, and somebody wanting to know about gate 12 had to go
// back to the bodygraph to find out. Kaycee, 2026-09-10: "The same gate 12 info
// should appear on the bodygraph, mandala, circuits and astrology. It helps
// people make the connections."
//
// Every view draws a gate under a different name: a halo or a leg or a disc on
// the bodygraph, a cell or a hexagram on the mandala, a band on the astrology
// ring, a chip in the definition list. This reads the gate off any of them, so
// the answer below can be the same one every time.
/** Whether this gate is one of the ones that would join this chart's split. */
function isBridge(g) {
  return ((DATA.client && DATA.client.bridges) || []).some(function (b) { return b.gate === +g; });
}
function gateFromTarget(t) {
  if (!t || !t.closest) return 0;
  var el = t.closest('[data-gatecell],[data-hex],.gateband[data-gate],.halo[data-gate],' +
    '.pleg[data-gate],.pnum[data-gate],.gdisc[data-gate],.tleg[data-gate],.tdisc[data-gate],' +
    '.bleg[data-gate],.brg[data-gate],.bridge[data-gate]');
  if (!el) return 0;
  var g = +(el.dataset.gatecell || el.dataset.hex || el.dataset.gate);
  return (g >= 1 && g <= 64) ? g : 0;
}
function chanFromTarget(t) {
  if (!t || !t.closest) return null;
  var el = t.closest('[data-ch]');
  return el && chByKey[el.dataset.ch] ? el.dataset.ch : null;
}
// The pills a gate wears, in one place, so the hover and the card on every view
// show the same ones in the same colours. Kaycee, 2026-09-13: "make sure that
// the gate mouseovers are consistent across views and that the pills are color
// coded and show up on mouse over." Side and planet in the chart's red and
// lavender, the circuit in its own circuit colour, the quarter in the mandala's
// quarter colour, the centre in its function colour.
var circByName = {};
DATA.circuits.forEach(function (c) { circByName[String(c.name).trim().toLowerCase()] = c.color; });
// the same fills the mandala paints its four quarters with
var QUARTER_BG = { initiation: '#fbf7b2', civilization: '#e8e8e8', duality: '#f5d4d4', mutation: '#e8d8ed' };
function centerBg(cid) {
  var c = (DATA.centers || []).filter(function (x) { return x.id === cid; })[0];
  return c && c.fns && c.fns.length ? fnColor[c.fns[0]] : null;
}
// Her Planets database, Delphi Basic, for a planet wherever it is hovered: the
// astrology wheel, its summary, the placement tables. Settled with Kaycee on
// 2026-09-13; the chart provider's own planet blurb is not shown.
function planetBasic(name) {
  var key = libKeyFor('planet', String(name || '').split('_').join(' '));
  return ((DATA.basicLib || {}).planet || {})[key] || '';
}
function planetCardHtml(name) {
  var b = planetBasic(name);
  return '<b>' + esc(name) + '</b>' + (b ? '<div class="basic">' + esc(b) + '</div>' : '');
}
function planetTipHtml(name) {
  var b = planetBasic(name);
  return '<b>' + esc(name) + '</b>' + (b ? '<span class="tipbody">' + esc(b) + '</span>' : '');
}
function sidePill(p, withLine) {
  return { text: (p.side === 'design' ? 'Design ' : 'Personality ') + p.planet +
      (withLine ? ' ' + p.gate + '.' + p.line : ''),
    bg: p.side === 'design' ? '#e06666' : '#c9b6e4' };
}
function gatePills(L, here, withLine) {
  return tags((here || []).map(function (p) { return sidePill(p, withLine); }).concat([
    L.circuit ? { text: L.circuit, bg: circByName[String(L.circuit).trim().toLowerCase()] } : null,
    L.quarter ? { text: 'Quarter of ' + L.quarter, bg: QUARTER_BG[String(L.quarter).trim().toLowerCase()] } : null,
    L.center ? { text: L.center, bg: centerBg(L.cid) } : null]));
}

// The short form, for a hover. The long form is the card, which is gateLibHtml
// and already knows whether this chart carries the gate. Every view's gate
// hover comes through here: the bodygraph, the mandala, the astrology ring,
// the placements list and the bridge chips.
/** "north-node" as "North Node". The mandala tags its bodies by id. */
function prettyPlanet(id) {
  return String(id || '').split('-').map(function (w) {
    return w.charAt(0).toUpperCase() + w.slice(1);
  }).join(' ');
}
function gateTipHtml(g, only, extraPill, underPills) {
  var L = (DATA.gateLib || {})[g] || {};
  var here = only || byGate[g] || [];
  // A hover on one placement leads with its line. A hover on the gate itself
  // names each of this chart's placements in it, line and all, on its pill.
  var one = only && here.length === 1 ? here[0] : null;
  // A placement that lands elsewhere at another hour is not read the gate's
  // text as if it were theirs, the same rule the card keeps.
  var moving = here.some(function (p) {
    return pendingNote((p.side === 'design' ? 'Design ' : 'Personality ') + p.planet);
  });
  return '<b>Gate ' + g + (one ? '.' + one.line : '') + '</b>' + esc(L.name || '') +
    (one && one.lineName ? ' &middot; ' + esc(one.lineName) : '') +
    '<span class="tiptags">' + gatePills(L, here, !one) + (extraPill || '') + '</span>' +
    (underPills || '') +
    (DATA.client && !here.length ? '<span style="opacity:.68">Not activated in this chart.</span>' : '') +
    // Her Delphi Basic, never the Definitive Book's Keynote. Kaycee, 2026-09-13:
    // "I just want what's in the Delphi Basic field to show up everywhere."
    (L.basic && !moving ? '<span class="tipbody">' + esc(L.basic) + '</span>' : '');
}
function gateLibHtml(gate) {
  var L = (DATA.gateLib || {})[gate] || {};
  var here = (byGate[gate] || []);
  if (here.length) {
    return here.map(gateHtml).join('<hr style="border:0;border-top:1px solid rgba(128,128,128,.25);margin:10px 0">');
  }
  return '<b>Gate ' + gate + '</b><span class="kn">' + esc(L.name || '') + '</span>' +
    gatePills(L, [], false) +
    // Keynote and Function come from The Definitive Book, not from Kaycee, and
    // they were sitting above her own words on every gate card. Her Delphi
    // Basic is the client's text now and the only one. Kaycee, 2026-09-13: "I
    // just want what's in the Delphi Basic field to show up everywhere and
    // remove the garbage data that's been pushed."

    (L.basic ? '<div class="basic">' + esc(L.basic) + '</div>' : '') +
    (isBridge(gate) && L.bridge
      ? '<div class="basic"><i>As a bridge gate,</i> ' + esc(L.bridge) + '</div>' : '') +
    '<span class="meta">Not activated in this chart.</span>';
}
function propHtml(m) {
  // Their own reading when this chart has one, her Delphi Basic otherwise.
  return '<b>' + esc(m.value) + '</b><span class="meta">' + esc(m.label) + '</span>' +
    (m.report ? prose(m.report) : (m.basic ? '<div class="basic">' + esc(m.basic) + '</div>' : ''));
}

// A channel's hover: its name, circuit and type, and her Delphi Basic. The
// card on click carries the person's report when they have one.
// Channel pills, the same way a gate's: circuit in its circuit colour, the
// channel type in its own. Kaycee, 2026-09-13: "pills for the circuit and
// channel type in the channel boxes ... similar to the gates".
var CHANTYPE_BG = { 'generated': '#f3a9a2', 'projected': '#a5dbe6',
  'manifested': '#e7bff0', 'manifesting generated': '#f0dca6', 'manifested generated': '#f0dca6' };
function chanPills(c) {
  return tags([{ text: c.circuitName, bg: circColor[c.circuit] },
    c.type ? { text: c.type, bg: CHANTYPE_BG[String(c.type).trim().toLowerCase()] } : null]);
}
function chanTipHtml(c) {
  return '<b>' + esc(c.name) + '</b>' +
    '<span class="tiptags">' + chanPills(c) + '</span>' +
    (c.basic ? '<span class="tipbody">' + esc(c.basic) + '</span>' : '');
}
function chanHtml(c) {
  return '<b>' + esc(c.name) + '</b>' +
    (c.pending ? pendingNote('Channel ' + c.key) : '') +
    (DATA.client && !c.live && !c.pending ? '<span class="meta">Not defined in this chart.</span>' : '') +
    chanPills(c) +
    '<span class="meta">Gate ' + c.srcGate + ' in the ' + esc(c.from) + ' feeds gate ' + c.tgtGate +
    ' in the ' + esc(c.to) + '.</span>' +
    (c.report ? prose(c.report)
              : (c.basic ? '<div class="basic">' + esc(c.basic) + '</div>' : ''));
}
// The center type as pills in its function colours, the same as a gate's
// pills, then her Themes, then her Delphi text for the state it is in.
// Kaycee, 2026-09-13: "add that to the centers mouseovers ... make pills for
// the center type."
function ctrPills(k) {
  return tags(k.fns.map(function (f) { return { text: f, bg: fnColor[f] }; }));
}
function ctrTipHtml(k, noState) {
  var st = noState ? '' : (k.pending ? ' &middot; Not settled' : k.stateLabel ? ' &middot; ' + k.stateLabel : '');
  return '<b>' + esc(k.name) + st + '</b>' +
    '<span class="tiptags">' + ctrPills(k) + '</span>' +
    (k.themes ? '<span class="tipbody">' + esc(k.themes) + '</span>' : '') +
    (!noState && !k.pending && k.stateShort ? '<span class="tipbody">' + esc(k.stateShort) + '</span>' : '');
}
function ctrHtml(k) {
  var t = k.fns.map(function (f) { return { text: f, bg: fnColor[f] }; });
  // An unsettled centre must not wear the label of the hour it happened to be
  // cast at, and must not be read the description that goes with it. Somebody
  // whose Sacral is defined for half their window would otherwise be handed the
  // undefined Sacral reading in full, which is a worse answer than no answer.
  if (k.pending) t.push({ text: 'Not settled', bg: '#845095' });
  else if (k.stateLabel) t.push({ text: k.stateLabel });
  var extra = '';
  if (!k.pending && k.state && k.state !== 'defined' && k.notSelf) {
    extra += '<span class="meta"><i>Not-self theme:</i> ' + esc(k.notSelf) + '</span>';
  }
  // their own reading first when this chart has one, Kaycee's general text for
  // the state otherwise, so a center always says something
  return '<b>' + esc(k.name) + '</b>' + tags(t) +
    (k.themes ? '<div class="basic">' + esc(k.themes) + '</div>' : '') +
    (k.pending ? pendingNote(k.pendField) : '') +
    (k.biology ? '<span class="meta">' + esc(k.biology) + '</span>' : '') + extra +
    prose(k.pending ? k.report : (k.report || k.stateText));
}
function gateHtml(p) {
  var sideName = p.side === 'design' ? 'Design' : 'Personality';
  var moves = pendingNote(sideName + ' ' + p.planet);
  // A planet that lands on a different gate at a different hour gets the short
  // card and nothing else. Reading somebody the full description of the gate we
  // happened to cast is the same mistake as labelling an unsettled centre: it
  // is one of several answers, presented as the answer.
  if (moves) {
    return '<b>Gate ' + p.gate + '.' + p.line + (p.fix ? ' ' + p.fix : '') + '</b>' +
      '<span class="kn">' + esc(p.gateName) + (p.lineName ? ' · ' + esc(p.lineName) : '') + '</span>' +
      moves;
  }
  return '<b>Gate ' + p.gate + '.' + p.line + (p.fix ? ' ' + p.fix : '') + '</b>' +
    '<span class="kn">' + esc(p.gateName) + (p.lineName ? ' · ' + esc(p.lineName) : '') + '</span>' +
    gatePills((DATA.gateLib || {})[p.gate] || {}, [p], false) +

    (p.report ? prose(p.report)
              : (p.basic ? '<div class="basic">' + esc(p.basic) + '</div>' : ''));
}

function openCard(el, html, key, gate) {
  card.innerHTML = '<button class="close" aria-label="Close">&times;</button>' + html;
  card.hidden = false;
  var s = stage.getBoundingClientRect(), r = el.getBoundingClientRect();
  if (el.closest('.panel')) {
    card.style.left = Math.max(8, s.width - card.offsetWidth - 8) + 'px';
    card.style.top = Math.max(8, Math.min(r.top - s.top, s.height - card.offsetHeight - 8)) + 'px';
    pinned = true; hot(null); litGate(null); tip.hidden = true;
    return;
  }
  var x = r.left - s.left + r.width / 2 - card.offsetWidth / 2;
  var y = r.top - s.top + r.height / 2 - card.offsetHeight / 2;
  x = Math.max(8, Math.min(x + (r.left - s.left < s.width / 2 ? 1 : -1) * (r.width / 2 + 140), s.width - card.offsetWidth - 8));
  y = Math.max(8, Math.min(y, s.height - card.offsetHeight - 8));
  card.style.left = x + 'px';
  card.style.top = y + 'px';
  pinned = key || true;
  hot(key || null);
  litGate(gate == null ? null : gate);
  tip.hidden = true;
}
function closeCard() { card.hidden = true; pinned = null; hot(null); litGate(null); markRows(null); }

function showTip(e, html) {
  tip.innerHTML = html;
  tip.hidden = false;
  var s = stage.getBoundingClientRect();
  var x = e.clientX - s.left + 16, y = e.clientY - s.top + 16;
  tip.style.left = Math.min(x, s.width - tip.offsetWidth - 8) + 'px';
  tip.style.top = Math.min(y, s.height - tip.offsetHeight - 8) + 'px';
}

document.addEventListener('click', function (e) {
  if (e.target.closest && e.target.closest('.close')) { closeCard(); return; }
  if (e.target.closest && e.target.closest('.card')) return;
  var va = e.target.closest ? e.target.closest('.varrow') : null;
  if (va && varBy[va.dataset.var]) { openCard(va, varHtml(varBy[va.dataset.var])); return; }
  // Hover gives the tip, click pins the same thing as a card, everywhere.
  // Kaycee, 2026-09-13: "make sure to be consistent across views".
  var pgc = e.target.closest ? e.target.closest('.pgl') : null;
  if (pgc) { openCard(pgc, planetCardHtml(pgc.dataset.pname)); return; }
  var qc = e.target.closest ? e.target.closest('.mandala .q-label, .mandala .q-sector') : null;
  if (qc) {
    var QNc = ['Initiation', 'Civilization', 'Duality', 'Mutation'];
    var qic = qc.classList.contains('q-label') ? +qc.dataset.quarter
      : [].indexOf.call(qc.parentNode.querySelectorAll('.q-sector'), qc);
    var qtc = QNc[qic] && (DATA.tagInfo || {})['quarter of ' + QNc[qic].toLowerCase()];
    if (qtc) { openCard(qc, '<b>Quarter of ' + QNc[qic] + '</b><div class="basic">' + esc(qtc) + '</div>'); return; }
  }
  var trc = e.target.closest ? e.target.closest('.trow') : null;
  if (trc) { openCard(trc, gateLibHtml(+trc.dataset.gate), null, +trc.dataset.gate); return; }
  // the mandala: a planet on its spoke, or any gate cell on the wheel
  var mp = e.target.closest ? e.target.closest('.mandala [data-planet]') : null;
  if (mp) {
    var pl = placeBy[mp.dataset.side + '|' + mp.dataset.planet];
    if (pl) { openCard(mp, gateHtml(pl), null, pl.gate); return; }
  }
  var cell = e.target.closest ? e.target.closest('.mandala [data-gatecell], .mandala [data-hex]') : null;
  if (cell) {
    var g = cell.dataset.gatecell || cell.dataset.hex;
    if (g) { openCard(cell, gateLibHtml(+g), null, +g); return; }
  }
  // a gate on the little bodygraph at the hub: its leg, its number or its disc
  var hg = e.target.closest ? e.target.closest('.mandala .pleg, .mandala .pnum, .mandala .gdisc') : null;
  if (hg && hg.dataset.gate) { openCard(hg, gateLibHtml(+hg.dataset.gate), null, +hg.dataset.gate); return; }
  var prop = e.target.closest ? e.target.closest('#pmeta .prop.has') : null;
  if (prop && metaBy[prop.dataset.key]) { openCard(prop, propHtml(metaBy[prop.dataset.key])); return; }
  var row = e.target.closest ? e.target.closest('.prow') : null;
  if (row) {
    var p = placeBy[row.dataset.side + '|' + row.dataset.planet];
    if (p) { openCard(row, gateHtml(p), null, p.gate); return; }
  }
  var halo = e.target.closest ? e.target.closest('.halo') : null;
  if (halo) {
    var list = byGate[halo.dataset.gate] || [];
    if (list.length) { openCard(halo, list.map(gateHtml).join('<hr style="border:0;border-top:1px solid rgba(128,128,128,.25);margin:10px 0">'), null, halo.dataset.gate); return; }
  }
  var ch = e.target.closest ? e.target.closest('.ch') : null;
  if (ch) {
    var cc = chByKey[ch.dataset.ch];
    openCard(ch, chanHtml(cc), ch.dataset.ch, [cc.srcGate, cc.tgtGate]);
    return;
  }
  var ct = e.target.closest ? e.target.closest('[data-center]') : null;
  if (ct && ctrByID[ct.dataset.center]) {
    openCard(ct, ctrHtml(ctrByID[ct.dataset.center]), null, gatesInCenter(ct.dataset.center));
    markCenter(ct.dataset.center);
    markRows(ct.dataset.center);
    return;
  }
  // a gate or a channel in a view with no click handler of its own
  var cg = gateFromTarget(e.target);
  if (cg) { openCard(e.target, gateLibHtml(cg), null, cg); return; }
  var ck = chanFromTarget(e.target);
  if (ck) {
    var cch = chByKey[ck];
    openCard(e.target, chanHtml(cch), ck, [cch.srcGate, cch.tgtGate]);
    return;
  }
  if (!e.target.closest || !e.target.closest('.panel')) closeCard();
});
document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closeCard(); });
stage.addEventListener('mouseleave', function (e) {
  // heading into the panel: it has its own hover behaviour, leave it alone
  if (e.relatedTarget && e.relatedTarget.closest && e.relatedTarget.closest('.panel')) return;
  tip.hidden = true;
  if (!pinned) { hot(null); litGate(null); markRowsFor(null); }
});

document.addEventListener('mousemove', function (e) {
  // every VIEW panel button explains itself. Checked before the panel bail-out
  // below, because on a client chart these buttons dock into the stage rather
  // than the panel, and they need to work in both places.
  var hb = e.target.closest ? e.target.closest('[data-help]') : null;
  if (hb) {
    showTip(e, '<b>' + esc(hb.getAttribute('data-help-label')) + '</b>' +
      '<span style="opacity:.78">' + esc(hb.getAttribute('data-help')) + '</span>');
    return;
  }
  // the panel has its own hover behaviour (stat rows, channel list, properties);
  // this handler must not clear what those just set
  if (e.target.closest && e.target.closest('.panel')) return;
  // a pill inside a card explains itself, even while that card is pinned
  var tg = e.target.closest ? e.target.closest('.tag.has') : null;
  if (tg) {
    showTip(e, '<b>' + esc(tg.dataset.label) + '</b>' + esc(tg.dataset.info));
    return;
  }
  // off the pill: the tip goes, even while a card is pinned
  if (pinned) { tip.hidden = true; return; }
  var pg = e.target.closest ? e.target.closest('.pgl') : null;
  if (pg) {
    hot(null); markRows(null); litGate(null);
    showTip(e, planetTipHtml(pg.dataset.pname));
    return;
  }
  var va = e.target.closest ? e.target.closest('.varrow') : null;
  if (va && varBy[va.dataset.var]) {
    var v = varBy[va.dataset.var];
    hot(null); litGate(null); markRows(null);
    // what the variable is, in her words, above this person's line. Kaycee,
    // 2026-09-13: "add the variable level descriptions to the arrows on mouseover"
    var vdesc = ((DATA.basicLib || {}).variable_component || {})[v.label + '|Variable|1'] || '';
    showTip(e, '<b>' + esc(v.label) + '</b>' + (v.unsettled
      ? '<span style="color:#845095">Exact Birth Time Required</span>'
      : esc(v.detail || (v.theme + ' \u00b7 ' + v.arrow + ' arrow'))) +
      (vdesc ? '<span class="tipbody">' + esc(vdesc) + '</span>' : ''));
    return;
  }
  var mp = e.target.closest ? e.target.closest('.mandala [data-planet]') : null;
  if (mp) {
    // A transiting body on the wheel is not in this chart's placements, so it
    // answers from the transit the way it does in every other view. Kaycee,
    // 2026-10-05: "Can we add the mouseovers to the transiting planet glyphs
    // on the wheel view?" The layer tags them with the mandala's own planet
    // id, which is the key the timings are already held under.
    // A body belonging to the other person on a connection. It is laid over
    // the wheel by the same renderer the sky uses, so without this it fell
    // into the branch below and announced itself as a transit.
    var mw = mp.dataset.person;
    if (mw && DATA.connection) {
      var CN = DATA.connection;
      var whoM = mw === 'b' ? CN.b : CN.a;
      var sideM = mp.dataset.side === 'design' ? 'design' : 'personality';
      var wantM = String(mp.dataset.planet);
      // no regex: this script lives in a template literal, which eats the
      // backslashes
      var idOf = function (n) {
        return String(n).toLowerCase().split('_').join('-').split(' ').join('-');
      };
      var hitM = ((sideM === 'design' ? whoM.design : whoM.personality) || [])
        .filter(function (q) { return idOf(q.planet) === wantM; })[0];
      var gateM = hitM ? hitM.gate : +mp.dataset.gate;
      hot(null); markRows(null); litGate(gateM);
      showTip(e, '<b>' + esc(whoM.name) + '\u2019s ' +
        (sideM === 'design' ? 'Design ' : '') + esc(prettyPlanet(wantM)) +
        (hitM ? ' ' + hitM.gate + '.' + hitM.line : '') + '</b>' +
        gateTipHtml(gateM, null));
      return;
    }
    if (mp.dataset.side === 'transit') {
      var tp = mp.dataset.planet;
      var tt = (window.__transitTiming || {})[tp];
      var tgate = tt ? tt.gate : +mp.dataset.gate;
      hot(null); markRows(null); litGate(tgate);
      showTip(e, '<b>Transit ' + esc(prettyPlanet(tp)) +
        (tt ? ' ' + tt.gate + '.' + tt.line : '') + '</b>' +
        gateTipHtml(tgate, null,
          window.__trSignPill ? window.__trSignPill(tp) : '',
          window.__trTimingHtml ? window.__trTimingHtml(tp) : ''));
      return;
    }
    var mpl = placeBy[mp.dataset.side + '|' + mp.dataset.planet];
    if (mpl) {
      hot(null); markRows(null); litGate(mpl.gate);
      showTip(e, gateTipHtml(mpl.gate, [mpl]));
      return;
    }
  }
  var cell = e.target.closest ? e.target.closest('.mandala [data-gatecell], .mandala [data-hex]') : null;
  if (cell) {
    var cg = cell.dataset.gatecell || cell.dataset.hex;
    var L = (DATA.gateLib || {})[cg];
    if (L) {
      hot(null); markRows(null); litGate(+cg);
      showTip(e, gateTipHtml(+cg));
      return;
    }
  }
  // the four quarters on the mandala read their HD Quarters Delphi Basic, the
  // same text as a gate's quarter pill. Kaycee, 2026-09-13. The renderer draws
  // them in this order and marks only the labels, so a band is known by its place.
  var qel = e.target.closest ? e.target.closest('.mandala .q-label, .mandala .q-sector') : null;
  if (qel) {
    var QN = ['Initiation', 'Civilization', 'Duality', 'Mutation'];
    var qi = qel.classList.contains('q-label') ? +qel.dataset.quarter
      : [].indexOf.call(qel.parentNode.querySelectorAll('.q-sector'), qel);
    var qt = QN[qi] && (DATA.tagInfo || {})['quarter of ' + QN[qi].toLowerCase()];
    if (qt) {
      hot(null); markRows(null); litGate(null);
      showTip(e, '<b>Quarter of ' + QN[qi] + '</b><span class="tipbody">' + esc(qt) + '</span>');
      return;
    }
  }
  var hg = e.target.closest ? e.target.closest('.mandala .pleg, .mandala .pnum, .mandala .gdisc') : null;
  if (hg && hg.dataset.gate) {
    hot(null); markRows(null); litGate(+hg.dataset.gate);
    showTip(e, gateTipHtml(+hg.dataset.gate));
    return;
  }
  var trow = e.target.closest ? e.target.closest('.trow') : null;
  if (trow) {
    var tg = +trow.dataset.gate;
    hot(null); markRows(null); litGate(tg);
    showTip(e, '<b>Transit ' + esc(trow.dataset.planet) + ' ' + esc(tg + '.' + trow.dataset.line) + '</b>' +
      gateTipHtml(tg,
        null,
        window.__trSignPill ? window.__trSignPill(trow.dataset.planet) : '',
        window.__trTimingHtml ? window.__trTimingHtml(trow.dataset.planet) : ''));
    return;
  }
  var row = e.target.closest ? e.target.closest('.prow') : null;
  if (row && row.dataset.side === 'merged') {
    var both = sidesOf(row);
    if (!both.length) return;
    litGate(both.map(function (x) { return x.gate; }));
    // one hover per gate, the same one every view gives it
    showTip(e, both.map(function (x) { return gateTipHtml(x.gate, [x]); })
      .join('<hr style="border:0;border-top:1px solid rgba(128,128,128,.25);margin:6px 0">'));
    return;
  }
  if (row) {
    var p = placeBy[row.dataset.side + '|' + row.dataset.planet];
    if (!p) return;
    litGate(p.gate);
    showTip(e, gateTipHtml(p.gate, [p]));
    show('<b>' + esc(p.gateName) + ' ' + p.gate + '.' + p.line + '</b><span class="meta">' +
      (p.side === 'design' ? 'Design ' : 'Personality ') + esc(p.planet) + ' in the ' + esc(p.center) +
      '. Click for the full reading.</span>');
    return;
  }
  var halo = e.target.closest ? e.target.closest('.halo') : null;
  if (halo) {
    litGate(halo.dataset.gate);
    showTip(e, gateTipHtml(+halo.dataset.gate));
    return;
  }
  var ch = e.target.closest ? e.target.closest('[data-ch]') : null;
  if (ch && chByKey[chanUnder(e, ch)]) {
    var c = chByKey[chanUnder(e, ch)];
    hot(c.key); litGate([c.srcGate, c.tgtGate]);
    showTip(e, chanTipHtml(c));
    show('<b>' + esc(c.name) + '</b><span class="meta">' + esc(c.circuitName) +
      (c.type ? ' · ' + esc(c.type) : '') +
      '<br>Gate ' + c.srcGate + ' in the ' + esc(c.from) + ' feeds gate ' + c.tgtGate + ' in the ' + esc(c.to) + '.</span>');
    return;
  }
  var ct = e.target.closest ? e.target.closest('[data-center]') : null;
  if (ct && ctrByID[ct.dataset.center]) {
    var k = ctrByID[ct.dataset.center];
    hot(null); litGate(gatesInCenter(ct.dataset.center)); markCenter(ct.dataset.center); markRows(ct.dataset.center);
    showTip(e, ctrTipHtml(k));
    show('<b>' + esc(k.name) + (k.pending ? ' &middot; Not settled' : k.stateLabel ? ' &middot; ' + k.stateLabel : '') +
      '</b><span class="meta">' + k.fns.join(' + ') +
      (k.biology ? '<br>' + esc(k.biology) : '') + '</span>' + prose(k.stateText));
    return;
  }
  // Nothing above claimed it. Before giving up, ask whether this is a gate or a
  // channel drawn by a view that has no handler of its own: the mandala's ring,
  // the astrology bands, a bridge chip. They all answer the same as the bodygraph.
  var ug = gateFromTarget(e.target);
  if (ug) {
    hot(null); markRows(null); litGate(ug);
    showTip(e, gateTipHtml(ug));
    return;
  }
  var uk = chanFromTarget(e.target);
  if (uk) {
    var uc = chByKey[uk];
    hot(uk); litGate([uc.srcGate, uc.tgtGate]);
    showTip(e, chanTipHtml(uc));
    return;
  }
  hot(null); litGate(null); markRows(null); tip.hidden = true;
  if (!e.target.closest || !e.target.closest('.panel')) {
    show('');
  }
});

// ---- workshop stage: Origins -------------------------------------------------------
// Ra Uru Hu's chart on the Stage's Origins page, only from the laptop: the chart with
// its tables, nothing else, and the Stage's element cards light parts of it.
// Kaycee, 2026-09-14.
(function () {
  var local = location.protocol === 'file:' || location.hostname === '127.0.0.1' || location.hostname === 'localhost';
  if (!local || (location.hash || '').indexOf('origin-view') < 0) return;
  var body = document.body;
  body.classList.add('stage-origin');
  var P = 'svg.canvas.plain:not(.transit):not(.composite) ';
  var st = document.createElement('style');
  st.textContent =
    'body.stage-origin .panel, body.stage-origin .viewdock, body.stage-origin .brandmark, body.stage-origin #tip { display:none !important; }' +
    'body.stage-origin .wrap { display:block; padding:0; }' +
    'body.stage-origin .stage { position:fixed; inset:0; width:auto; height:auto; }' +
    'body.stage-origin svg.canvas, body.stage-origin .mandala svg { max-height:100vh; }' +
    'body.stage-origin ' + P + '.cshape, body.stage-origin ' + P + '.pleg, body.stage-origin ' + P + '.gdisc, body.stage-origin ' + P + '.prow text { transition:opacity .4s, fill .4s, stroke .4s; }' +
    'body.ohl-centers ' + P + '.cshape { stroke:#845095 !important; stroke-width:4px !important; }' +
    'body.ohl-channels ' + P + '.pleg { filter:drop-shadow(0 0 3px rgba(132,80,149,.9)); }' +
    'body.ohl-channels ' + P + '.cshape { opacity:.35; }' +
    'body.ohl-gates ' + P + '.gdisc { fill:#845095 !important; }' +
    'body.ohl-gates ' + P + '.og, body.ohl-lines ' + P + '.ol { fill:#845095 !important; font-weight:700; }' +
    'body.ohl-lines ' + P + '.ol { font-size:19px; }' +
    'body.ohl-planets ' + P + '.pgl text { fill:#845095 !important; font-size:21px; }' +
    'body.ohl-sides ' + P + '.ptable { filter:drop-shadow(0 0 6px rgba(132,80,149,.55)); }';
  document.head.appendChild(st);
  // gate and line as two pieces, so each can be lit on its own
  [].forEach.call(document.querySelectorAll(P + '.prow'), function (r) {
    var t = [].filter.call(r.querySelectorAll(':scope > text'), function (x) { return x.textContent.indexOf('.') > 0; })[0];
    if (!t) return;
    var parts = t.textContent.split('.');
    var NS = 'http://www.w3.org/2000/svg';
    t.textContent = '';
    var g = document.createElementNS(NS, 'tspan'); g.setAttribute('class', 'og'); g.textContent = parts[0];
    var l = document.createElementNS(NS, 'tspan'); l.setAttribute('class', 'ol'); l.textContent = '.' + parts[1];
    t.appendChild(g); t.appendChild(l);
  });
  window.addEventListener('message', function (ev) {
    var m = ev.data || {};
    if (m.type !== 'delphi-stage-hl') return;
    body.className = body.className.split(' ').filter(function (c) { return c.indexOf('ohl-') !== 0; }).join(' ');
    if (m.el) body.classList.add('ohl-' + m.el);
    var wantWheel = m.el === 'wheel';
    var inWheel = body.classList.contains('view-mandala');
    var btn = document.getElementById(wantWheel ? 'vMandala' : 'vPlain');
    if (btn && wantWheel !== inWheel) btn.click();
  });
})();

// ---- workshop stage: privacy on the big screen --------------------------------------
// Any chart the Stage opens (only from the laptop): first name only, and no birth
// date, time or place. Kaycee, 2026-09-14.
(function () {
  var local = location.protocol === 'file:' || location.hostname === '127.0.0.1' || location.hostname === 'localhost';
  var h = location.hash || '';
  if (!local || h.indexOf('stage-') < 0) return;
  var first = '';
  h.slice(1).split('&').forEach(function (kv) {
    var i = kv.indexOf('=');
    if (i > 0 && kv.slice(0, i) === 'n') first = decodeURIComponent(kv.slice(i + 1));
  });
  var st = document.createElement('style');
  st.textContent = '.ptable text[font-size="8.5"], .tabbtn[data-tab="dates"], #tab-dates, #pmeta .when, .stagehide { display:none !important; }';
  document.head.appendChild(st);
  var full = (typeof DATA !== 'undefined' && DATA.client && DATA.client.name) || '';
  if (!full) return;
  var shown = first || full.split(' ')[0];
  document.title = shown;
  var swap = function (root) {
    var walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null);
    var n;
    while ((n = walk.nextNode())) {
      if (n.nodeValue.indexOf(full) > -1) n.nodeValue = n.nodeValue.split(full).join(shown);
      else if (n.nodeValue.toUpperCase().indexOf(full.toUpperCase()) > -1) n.nodeValue = n.nodeValue.split(full.toUpperCase()).join(shown.toUpperCase());
    }
  };
  swap(document.body);
  // parts of the page are drawn later (the pair columns, the panel), so look again
  new MutationObserver(function (list) {
    list.forEach(function (m) { [].forEach.call(m.addedNodes, function (x) { if (x.nodeType === 1) swap(x); else if (x.nodeType === 3 && x.parentNode) swap(x.parentNode); }); });
  }).observe(document.body, { childList: true, subtree: true });
})();

// ---- workshop stage -------------------------------------------------------------
// Only when the workshop Stage opens this page with #stage-build in the address.
// A chart opened any other way never runs this. Kaycee, 2026-09-13: Build a Chart
// uses the person's own Wheel with the placement tables beside it, design first.
(function () {
  var local = location.protocol === 'file:' || location.hostname === '127.0.0.1' || location.hostname === 'localhost';
  if (!local || (location.hash || '').indexOf('stage-build') < 0) return;
  var body = document.body;
  var vm = document.getElementById('vMandala');
  if (vm) vm.click();
  body.classList.add('stage-build');
  var css = document.createElement('style');
  css.textContent =
    'body.stage-build .panel, body.stage-build .viewdock, body.stage-build .brandmark, body.stage-build #tip { display:none !important; }' +
    'body.stage-build .wrap { display:block; padding:0; }' +
    'body.stage-build .stage { position:fixed; inset:0; width:auto; height:auto; }' +
    'body.stage-build .mandala { position:absolute; left:22vw; right:22vw; top:0; bottom:0; display:flex; align-items:center; justify-content:center; }' +
    'body.stage-build .mandala svg { max-height:98vh; max-width:100%; }' +
    'body.stage-build svg.sbtable { position:fixed; top:9vh; height:88vh; width:20vw; }' +
    'body.stage-build .sb-hide { visibility:hidden; }' +
    'body.stage-build .sb-in { animation:sbIn .6s ease; }' +
    '@keyframes sbIn { from { opacity:0; } to { opacity:1; } }';
  document.head.appendChild(css);
  var NS = 'http://www.w3.org/2000/svg';
  var wheel = document.querySelector('.mandala svg');
  var canvas = document.querySelector('svg.canvas:not(.composite)');
  if (!wheel || !canvas) return;
  // the two placement tables, copied from the bodygraph view to either side
  var tables = {};
  ['design', 'personality'].forEach(function (side, i) {
    var src = canvas.querySelector('.ptable[data-side="' + side + '"]');
    if (!src) return;
    var t = document.createElementNS(NS, 'svg');
    t.setAttribute('class', 'sbtable');
    t.style[i === 0 ? 'left' : 'right'] = '1vw';
    var g = src.cloneNode(true);
    g.removeAttribute('transform');
    // the pill above already says which side this is, so the heading names the moment
    // instead: Design Date and Birth Date (Kaycee, 2026-09-15)
    var head = g.querySelector(':scope > text');
    if (head) head.textContent = side === 'design' ? 'DESIGN DATE' : 'BIRTH DATE';
    t.appendChild(g);
    document.body.appendChild(t);
    var b = g.getBBox();
    t.setAttribute('viewBox', (b.x - 6) + ' ' + (b.y - 6) + ' ' + (b.width + 12) + ' ' + (b.height + 12));
    tables[side] = t;
  });
  // everything a placement lights, blanked until its planet arrives
  var cells = [].slice.call(wheel.querySelectorAll('[data-gatecell] .g-cell'));
  cells.forEach(function (c) {
    c.setAttribute('data-sb-fill', c.getAttribute('fill') || ''); c.setAttribute('data-sb-op', c.getAttribute('fill-opacity') || '');
    c.setAttribute('data-sb-stroke', c.getAttribute('stroke') || '');
    c.setAttribute('fill', '#ffffff'); c.setAttribute('fill-opacity', '1');
  });
  var nums = [].slice.call(wheel.querySelectorAll('.pnum'));
  nums.forEach(function (n) {
    n.setAttribute('data-sb-numfill', n.getAttribute('fill') || ''); n.setAttribute('data-sb-cls', n.getAttribute('class') || '');
    n.setAttribute('fill', '#000000'); n.setAttribute('class', 'pnum off');
  });
  var hide = function (sel, root) { [].forEach.call((root || wheel).querySelectorAll(sel), function (el) { el.classList.add('sb-hide'); }); };
  hide('[data-planet][data-side]'); hide('.pleg'); hide('.gdisc');
  Object.keys(tables).forEach(function (k) { hide('.prow', tables[k]); });
  var centers = [].slice.call(wheel.querySelectorAll('.cshape'));
  centers.forEach(function (c) { c.setAttribute('data-sb-cfill', c.getAttribute('fill') || ''); c.setAttribute('fill', c.getAttribute('data-off') || '#ffffff'); });
  var CG = { head: [64, 61, 63], ajna: [47, 24, 4, 17, 43, 11], throat: [62, 23, 56, 35, 12, 45, 33, 8, 31, 20, 16],
    g: [7, 1, 13, 10, 15, 2, 46, 25], heart: [21, 40, 26, 51], spleen: [48, 57, 44, 50, 32, 28, 18],
    'solar-plexus': [6, 37, 22, 36, 30, 55, 49], sacral: [5, 14, 29, 59, 9, 3, 42, 27, 34], root: [53, 60, 52, 19, 39, 41, 58, 38, 54] };
  var seq = [];
  ['design', 'personality'].forEach(function (side) {
    if (!tables[side]) return;
    [].forEach.call(tables[side].querySelectorAll('.prow'), function (r) {
      seq.push({ side: side, planet: r.getAttribute('data-planet'), gate: +r.getAttribute('data-gate'), row: r });
    });
  });
  // what has arrived so far, and which sides are switched on
  var arrived = [], sideOn = { design: true, personality: true };
  var bar = document.createElement('div');
  bar.className = 'sbsides';
  bar.innerHTML = '<button data-s="design" class="on">Design</button><button data-s="personality" class="on">Personality</button>';
  document.body.appendChild(bar);
  var bcss = document.createElement('style');
  // each side's switch sits at the top of its own column (Kaycee, 2026-09-15)
  bcss.textContent = 'body.stage-build .sbsides { position:fixed; left:1vw; right:1vw; top:2vh; height:0; z-index:5; }' +
    'body.stage-build .sbsides button { position:absolute; top:0; width:20vw; }' +
    'body.stage-build .sbsides button[data-s="design"] { left:0; }' +
    'body.stage-build .sbsides button[data-s="personality"] { right:0; }' +
    'body.stage-build .sbsides button { font:600 13px Montserrat, sans-serif; letter-spacing:.08em; text-transform:uppercase; padding:7px 16px; border-radius:16px; cursor:pointer; background:#fff; border:1.5px solid #d9cfe0; color:#6b6790; }' +
    'body.stage-build .sbsides button[data-s="design"].on { background:#e06666; border-color:#e06666; color:#fff; }' +
    'body.stage-build .sbsides button[data-s="personality"].on { background:#2f2a33; border-color:#2f2a33; color:#fff; }' +
    'body.stage-build svg.sbtable.sboff { opacity:.25; }';
  document.head.appendChild(bcss);
  [].forEach.call(bar.querySelectorAll('button'), function (btn) {
    btn.onclick = function () {
      var k = btn.getAttribute('data-s');
      sideOn[k] = !sideOn[k];
      btn.classList.toggle('on', sideOn[k]);
      render(null);
    };
  });
  var setVis = function (el, on, fresh) {
    el.classList.toggle('sb-hide', !on);
    if (on && fresh) { el.classList.remove('sb-in'); void el.getBoundingClientRect(); el.classList.add('sb-in'); }
  };
  var render = function (fresh) {
    var gates = {};
    Object.keys(tables).forEach(function (k) { tables[k].classList.toggle('sboff', !sideOn[k]); });
    [].forEach.call(wheel.querySelectorAll('[data-planet][data-side]'), function (el) { setVis(el, false); });
    [].forEach.call(wheel.querySelectorAll('.pleg, .gdisc'), function (el) { setVis(el, false); });
    cells.forEach(function (c) { c.setAttribute('fill', '#ffffff'); c.setAttribute('fill-opacity', '1'); });
    nums.forEach(function (n) { n.setAttribute('fill', '#000000'); n.setAttribute('class', 'pnum off'); });
    arrived.forEach(function (a) {
      var isNew = a === fresh;
      setVis(a.row, true, isNew);
      if (!sideOn[a.side]) return;
      var g = a.gate, fill = a.side === 'design' ? 'red' : 'black';
      gates[g] = true;
      [].forEach.call(wheel.querySelectorAll('[data-side="' + a.side + '"][data-planet="' + a.planet + '"]'), function (el) { setVis(el, true, isNew); });
      [].forEach.call(wheel.querySelectorAll('.pleg[data-gate="' + g + '"][data-fill="' + fill + '"], .gdisc[data-gate="' + g + '"]'), function (el) { setVis(el, true, isNew); });
      var cell = wheel.querySelector('[data-gatecell="' + g + '"] .g-cell');
      if (cell) { cell.setAttribute('fill', cell.getAttribute('data-sb-fill')); cell.setAttribute('fill-opacity', cell.getAttribute('data-sb-op')); }
      [].forEach.call(wheel.querySelectorAll('.pnum[data-gate="' + g + '"]'), function (n) { n.setAttribute('fill', n.getAttribute('data-sb-numfill')); n.setAttribute('class', n.getAttribute('data-sb-cls')); });
    });
    // a center is defined when a channel into it is complete on the sides switched on
    var lit = {};
    [].forEach.call(wheel.querySelectorAll('.chgrp'), function (ch) {
      var ids = (ch.getAttribute('data-ch') || '').split('-').map(Number);
      if (!gates[ids[0]] || !gates[ids[1]]) return;
      centers.forEach(function (c) {
        var list = CG[c.getAttribute('data-center')] || [];
        if (list.indexOf(ids[0]) > -1 || list.indexOf(ids[1]) > -1) lit[c.getAttribute('data-center')] = true;
      });
    });
    centers.forEach(function (c) {
      var on = lit[c.getAttribute('data-center')];
      c.setAttribute('fill', on ? (c.getAttribute('data-sb-cfill') || c.getAttribute('data-on') || '#bcbcbc') : (c.getAttribute('data-off') || '#ffffff'));
    });
  };
  var i = 0;
  var step = function () {
    if (i >= seq.length) return;
    var a = seq[i++];
    arrived.push(a);
    render(a);
    setTimeout(step, 1100);
  };
  setTimeout(step, 900);
})();
</script></body></html>`;
}

// ── publishing a client link ────────────────────────────────────────────────
// Uploads the built HTML to the private `charts` bucket and prints the link.
// The token is created once per client and reused, so republishing refreshes
// what a link already sent shows, rather than minting a new address.

// charts.delphihd.com, never the apex: delphihd.com serves Kaycee's Wix site.
const SITE = process.env.DELPHI_SITE_URL ?? "https://charts.delphihd.com";

/**
 * Refuse to publish a page whose own script does not parse. The page is one
 * template literal, and a backslash inside it silently vanishes, so a pattern
 * that is fine in the editor can arrive as a syntax error that stops every
 * hover and click on the chart. On 2026-09-13 exactly that reached the sandbox
 * chart. Loud and before upload, so it can never reach a client's link.
 */
function assertPageScriptsParse(html: string): void {
  const re = /<script>([\s\S]*?)<\/script>/g;
  let m: RegExpExecArray | null;
  let i = 0;
  while ((m = re.exec(html))) {
    i++;
    try { new Script(m[1]); }
    catch (e) {
      throw new Error(`chart page script ${i} does not parse (${e instanceof Error ? e.message : e}). Nothing was published.`);
    }
  }
}

/**
 * Nothing goes out carrying another cross's words.
 *
 * Kaycee, 2026-09-16: "We shouldn't need a backup if they are published
 * correctly the first time. That's my expectation." The lookup and its guard
 * already refuse a mismatch; this reads the finished page one last time, the
 * way a client would, and refuses the publish outright if the paragraph under
 * the cross belongs to a different cross than the one the provider named.
 */
function assertCrossTextBelongs(html: string, who: string): void {
  const m = html.match(/\{[^{}]*"field":"Incarnation Cross"[^{}]*\}/);
  if (!m) return;
  const value = (m[0].match(/"value":"([^"]*)"/) ?? ["", ""])[1];
  const basic = (m[0].match(/"basic":"([^"]*)"/) ?? ["", ""])[1];
  if (!value || !basic) return;
  // Her text opens by naming the cross ("The Left Angle Cross of Demands
  // highlights ..."), so the words that follow "Cross of" have to be the cross
  // the provider named. Text that never names a cross is left alone.
  const said = basic.match(/(right angle|left angle|juxtaposition)\s+cross\s+of\s+(.{0,60})/i);
  if (!said) return;
  const bare = (s: string) => s.toLowerCase().replace(/\bthe\b/g, "").replace(/\d+/g, "").replace(/[^a-z]/g, "");
  const wanted = crossName(value);
  const angleSaid = said[1].toLowerCase(), angleWanted = value.toLowerCase();
  const angleOk = angleWanted.includes(angleSaid);
  if (!wanted || (angleOk && bare(said[2]).startsWith(wanted))) return;
  throw new Error(`${who}: the provider says "${value}" but the text under it is about the ${said[1]} Cross of ${said[2].trim()}. Nothing was published.`);
}

/**
 * Every section a client chart is supposed to have, present on the page.
 *
 * Kaycee, 2026-10-03, after a chart went out without its astrology: that must
 * not be possible. The page is read one last time before it goes anywhere, and
 * a missing piece stops the publish instead of reaching her.
 */
function assertNothingMissing(html: string, who: string): void {
  const wanted: [string, RegExp][] = [
    ["the bodygraph", /class="canvas plain"/],
    ["the mandala", /class="[^"]*mandala/],
    ["the astrology wheel", /class="astro/],
    ["the placement tables", /class="ptable"/],
    ["the panel", /id="pmeta"|class="meta/],
  ];
  // The World, when the chart carries one (an exact birth time): the data, the
  // view's container and its script, all three.
  if (/"world":\{"v":1/.test(html)) {
    wanted.push(["The World's view", /id="worldview"/], ["The World's script", /window\.DelphiWorld/]);
  }
  const missing = wanted.filter(([, re]) => !re.test(html)).map(([name]) => name);
  if (missing.length) {
    throw new Error(`${who}: the chart is missing ${missing.join(" and ")}. Nothing was published.`);
  }
}

async function publishChart(client: ClientCtx, html: string): Promise<string> {
  assertPageScriptsParse(html);
  assertCrossTextBelongs(html, client.name);
  assertNothingMissing(html, client.name);
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set to publish");
  const { createClient: createSupabase } = await import("@supabase/supabase-js");
  const db = createSupabase(url, key, { auth: { persistSession: false } });

  const slug = client.slug;
  // Two shapes of link row, and this only ever looked for one of them.
  //
  // A chart made by the website, a public figure or a sandbox carries its own
  // token as its client_slug, so a lookup by slug finds it. A chart from
  // Kaycee's roster carries a human slug, "kaycee", and a build from --token
  // arrives here with the TOKEN in client.slug. The slug lookup missed, so
  // instead of republishing her chart this minted a second link beside it, on
  // 2026-10-05, the first time a roster chart was rebuilt by token. Her real
  // link was left showing the old chart and a stray one pointed at the new.
  //
  // So the token is looked up too, and a chart that exists in the database is
  // never given a second link: if its row cannot be found, that is a fault to
  // stop on, not a reason to make one up.
  type LinkField = "client_slug" | "token";
  const byField = async (field: LinkField) => (await db
    .from("client_charts").select("token, storage_path").eq(field, slug).maybeSingle()).data;
  let existing = await byField("client_slug");
  if (!existing) existing = await byField("token");
  if (!existing) {
    const known = await db.from("charts").select("token").eq("token", slug).maybeSingle();
    if (known.data) {
      throw new Error(`${client.name}: chart ${slug} is in the database but has no link row, so nothing was published and no second link was made.`);
    }
  }

  const token = existing?.token ?? randomBytes(16).toString("hex");
  const path = existing?.storage_path ?? `${slug}/${token}.html`;

  // Keep the version we are about to overwrite. A publish writes to one fixed
  // address, so before this there was no way back from a bad build except
  // regenerating the report. Copies live beside the chart under versions/ and
  // the newest five are kept; --rollback lists and restores them.
  let rolledFrom = "";
  let previousHtml = "";
  if (existing) {
    const prev = await db.storage.from("charts").download(path);
    if (prev.data) {
      previousHtml = await prev.data.text();
      const stamp = new Date().toISOString().replace(/[:.]/g, "-");
      // Beside the published file, not beside the slug this build happened to
      // be run under. A roster chart rebuilt by --token arrives here with the
      // token as its slug, which filed its history in a second folder and
      // split it in two.
      const folder = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : slug;
      // Compressed: a chart page is about 3.4 MB and under 1 MB gzipped, and
      // uncompressed copies took the project past the free plan's storage on
      // 2026-10-11 (2.65 GB of copies against 0.29 GB of live charts). Kaycee
      // is staying on the free plan until launch.
      rolledFrom = `${folder}/versions/${token}-${stamp}.html.gz`;
      const kept = await db.storage.from("charts").upload(rolledFrom, gzipSync(Buffer.from(previousHtml, "utf8"), { level: 9 }), {
        contentType: "application/gzip",
        upsert: true,
      });
      if (kept.error) {
        // A failed backup must not cost her the publish, but it must be visible.
        console.warn(`  ! could not keep a rollback copy: ${kept.error.message}`);
        rolledFrom = "";
      } else {
        await pruneVersions(db, folder, token);
      }
    }
  }

  // Storage caches an object for an hour by default, so a republished chart
  // would keep serving yesterday's file to the client holding the link. The
  // link is the same address every time, so the file behind it has to be the
  // one just uploaded.
  const up = await db.storage.from("charts").upload(path, Buffer.from(html, "utf8"), {
    contentType: "text/html; charset=utf-8",
    cacheControl: "0",
    upsert: true,
  });
  if (up.error) throw new Error(`upload failed: ${up.error.message}`);

  const row = {
    token, client_slug: slug, client_name: client.name,
    storage_path: path, updated_at: new Date().toISOString(), revoked_at: null,
  };
  const saved = existing
    ? await db.from("client_charts").update(row).eq("client_slug", slug)
    : await db.from("client_charts").insert(row);
  if (saved.error) throw new Error(`link record failed: ${saved.error.message}`);

  // The handful of facts a list of charts needs, written by the same publish
  // that drew the page so the two can never disagree. Kaycee, 2026-10-05, on
  // the portal: "Let's make the column headers profile, type, authority,
  // definition, personality Sun." None of them are stored on the row and all
  // of them cost a cast, which is not a thing to do twenty times to draw a
  // list. A failure here must not cost her the publish: the chart is the
  // deliverable and this is a convenience on top of it.
  try {
    const say = (label: string) => client.meta.find((m) => m.label === label)?.value ?? "";
    const sun = client.acts.find((a) => a.side === "personality" && a.planet === "Sun");
    await db.from("charts").update({
      summary: {
        profile: say("Profile"),
        type: say("Type"),
        authority: say("Authority"),
        definition: say("Definition"),
        personalitySun: sun ? `${sun.gate}.${sun.line}` : "",
        cross: say("Incarnation Cross"),
        at: new Date().toISOString(),
      },
    }).eq("token", token);
  } catch (e) {
    console.warn(`  ! summary not written: ${e instanceof Error ? e.message : e}`);
  }

  await recordChange(client, { previousHtml, nextHtml: html, rolledFrom });

  return `${SITE}/c/${token}`;
}

/** Keep the newest five rollback copies per chart; older ones are removed. */
// The folder the copies are actually kept in, beside the published file. It
// was the slug, which for any chart filed under its token or a renamed slug
// pointed at a folder nobody wrote to: nothing was ever cleared there, and
// charts averaged nine copies against five (found 2026-10-11).
async function pruneVersions(db: SupabaseClient, folder: string, token: string): Promise<void> {
  const listed = await db.storage.from("charts").list(`${folder}/versions`, { limit: 1000 });
  if (listed.error || !listed.data) return;
  const mine = listed.data
    .filter((f: { name: string }) => f.name.startsWith(`${token}-`))
    .map((f: { name: string }) => f.name)
    .sort();                                  // ISO stamps sort chronologically
  const stale = mine.slice(0, Math.max(0, mine.length - KEEP_VERSIONS));
  if (stale.length) {
    await db.storage.from("charts").remove(stale.map((n) => `${folder}/versions/${n}`));
  }
}

const KEEP_VERSIONS = 5;

/**
 * The change log. Every publish writes one line: who, when, what moved, and the
 * rollback copy it can be undone from. Kaycee asked for this alongside rollback
 * on 2026-08-30, after a 36 chart sweep went out with no record of what changed.
 *
 * "What changed" is answered honestly rather than precisely: the report prose
 * and the page around it are separated, because a chart republished for a new
 * view is a different event from one republished because the report was rewritten.
 */
async function recordChange(
  client: ClientCtx,
  args: { previousHtml: string; nextHtml: string; rolledFrom: string },
): Promise<void> {
  const { previousHtml, nextHtml, rolledFrom } = args;
  const at = new Date().toISOString();

  let what: string;
  if (!previousHtml) {
    what = "first publish";
  } else if (previousHtml === nextHtml) {
    what = "no change";
  } else {
    const before = reportProseOf(previousHtml);
    const after = reportProseOf(nextHtml);
    const proseMoved = before !== after;
    const pageMoved = previousHtml.length - before.length !== nextHtml.length - after.length
      || stripProse(previousHtml, before) !== stripProse(nextHtml, after);
    what = proseMoved && pageMoved ? "report text and page"
      : proseMoved ? "report text"
      : "page only";
    if (proseMoved) {
      const delta = after.length - before.length;
      what += ` (${delta >= 0 ? "+" : ""}${delta} characters of prose)`;
    }
  }

  const entry = { at, slug: client.slug, client: client.name, what, rollback: rolledFrom };

  // A note in a log, which is not worth a chart. On a server there is nowhere
  // to write it and that must not be fatal.
  const dir = cacheDir("charts");
  if (tryMkdir(dir)) {
    try {
      appendFileSync(join(dir, "changelog.jsonl"), `${JSON.stringify(entry)}\n`, "utf8");
    } catch { /* the chart matters; the note does not */ }
  }
  // The cloud copy is the one a publish from the website leaves, since the
  // server has no folder to keep the note in. Never fatal, like the file.
  await recordOps("chart_publish", JSON.stringify(entry));

  const day = at.slice(0, 10);
  const time = at.slice(11, 16);
  const line = `| ${day} ${time} | ${client.name} | ${what} | ${rolledFrom ? "yes" : "none"} |`;
  const header = [
    "# Chart change log",
    "",
    "Every chart publish, newest at the bottom. Written automatically by the chart",
    "builder; do not edit by hand. \"Rollback\" says whether the version this replaced",
    "was kept and can be restored.",
    "",
    "| When (UTC) | Client | What changed | Rollback |",
    "|---|---|---|---|",
    "",
  ].join("\n");
  // The change log is Kaycee's record of what she changed and when, kept beside
  // the code. A chart published by the website has nowhere to write it and no
  // business trying: this is her log, not the deploy's.
  try {
    if (!existsSync(CHANGELOG_MD)) writeFileSync(CHANGELOG_MD, header, "utf8");
    appendFileSync(CHANGELOG_MD, `${line}\n`, "utf8");
  } catch { /* read-only filesystem: the chart is what matters */ }
}

const CHANGELOG_MD = "docs/CHART_CHANGELOG.md";

/** The report prose baked into a published chart, isolated from the page around it. */
function reportProseOf(html: string): string {
  const chunks = html.match(/<script id="reporttext"[^>]*>([\s\S]*?)<\/script>/g);
  return chunks ? chunks.join("") : "";
}

function stripProse(html: string, prose: string): string {
  return prose ? html.split(prose).join("") : html;
}

/**
 * Restore a chart from one of its kept versions.
 *
 * With no version named, this lists what is available and stops, because
 * restoring the wrong build silently is worse than making her pick. With one
 * named, it publishes that copy back to the live address; the version being
 * replaced is itself kept first, so a rollback can be rolled back.
 */
async function rollbackChart(brief: { slug: string; name: string }, version?: string): Promise<void> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set");
  const { createClient: createSupabase } = await import("@supabase/supabase-js");
  const db = createSupabase(url, key, { auth: { persistSession: false } });

  const { data: rec } = await db
    .from("client_charts")
    .select("token, storage_path")
    .eq("client_slug", brief.slug)
    .maybeSingle();
  if (!rec) throw new Error(`${brief.name} has no published chart`);

  // the copies sit beside the published file, as publishChart keeps them
  const sp = String(rec.storage_path ?? "");
  const folder = sp.includes("/") ? sp.slice(0, sp.lastIndexOf("/")) : brief.slug;
  const listed = await db.storage.from("charts").list(`${folder}/versions`, { limit: 1000 });
  const stampOf = (n: string) => n.slice(rec.token.length + 1).replace(/\.html(\.gz)?$/, "");
  const mine = (listed.data ?? [])
    .filter((f) => f.name.startsWith(`${rec.token}-`))
    .map((f) => f.name)
    .sort()
    .reverse();                                   // newest first

  if (!mine.length) {
    console.log(`no kept versions for ${brief.name}. Nothing to roll back to.`);
    return;
  }

  if (!version) {
    console.log(`kept versions for ${brief.name}, newest first:`);
    for (const n of mine) {
      console.log(`  ${stampOf(n)}`);
    }
    console.log(`\nrestore one with:  --rollback ${stampOf(mine[0])}`);
    return;
  }

  const target = mine.find((n) => n === version || stampOf(n) === version || n.includes(version));
  if (!target) throw new Error(`no kept version matching "${version}" for ${brief.name}`);

  const got = await db.storage.from("charts").download(`${folder}/versions/${target}`);
  if (!got.data) throw new Error(`could not read ${target}`);
  const raw = Buffer.from(await got.data.arrayBuffer());
  const html = (target.endsWith(".gz") ? gunzipSync(raw) : raw).toString("utf8");

  await publishChart(
    { slug: brief.slug, name: brief.name } as ClientCtx,
    html,
  );
  console.log(`✓ ${brief.name} rolled back to ${stampOf(target)}`);
  console.log(`  ${SITE}/c/${rec.token}`);
}

/** Pull a link. The chart stays in storage; the route stops serving it. */
async function unpublishChart(slug: string): Promise<boolean> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("Supabase env vars are missing");
  const { createClient: createSupabase } = await import("@supabase/supabase-js");
  const db = createSupabase(url, key, { auth: { persistSession: false } });
  const { data, error } = await db
    .from("client_charts")
    .update({ revoked_at: new Date().toISOString() })
    .eq("client_slug", slug)
    .select("token");
  if (error) throw new Error(error.message);
  return !!data?.length;
}

// ── main ────────────────────────────────────────────────────────────────────
/** All 64 gate-number labels -> their position in the SVG's own coordinates. */
function gateAnchors(svg: string): Record<number, { x: number; y: number }> {
  const out: Record<number, { x: number; y: number }> = {};
  const re = /<text\b[^>]*transform="translate\(([\d.]+)\s+([\d.]+)\)[^>]*>([\s\S]*?)<\/text>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(svg))) {
    // strip the inner <tspan> tags first: their x="0" y="0" attributes would
    // otherwise be read as the gate number
    const n = (m[3].replace(/<[^>]*>/g, "").match(/\d+/) ?? [])[0];
    if (n) out[+n] = { x: +m[1], y: +m[2] };
  }
  return out;
}

function centerBoxes(svg: string): Record<Center, BBox> {
  const out = {} as Record<Center, BBox>;
  for (const [center, id] of Object.entries(CENTER_SVG_ID) as [Center, string][]) {
    const m = svg.match(new RegExp(`<path id="${id}"([^>]*)>`));
    if (!m) throw new Error(`branded SVG has no ${id} shape`);
    out[center] = bboxOfEl({ tag: "path", attrs: m[1], raw: m[0] });
  }
  return out;
}

async function rasterize(svg: string, width: number): Promise<Buffer> {
  const { Resvg } = await import("@resvg/resvg-js");
  const fontFiles = FONT_WEIGHTS
    .map((w) => join(FONT_DIR, `Montserrat-${w}.ttf`))
    .filter((p) => existsSync(p));
  const r = new Resvg(svg, {
    fitTo: { mode: "width", value: width },
    font: { fontFiles, loadSystemFonts: true, defaultFontFamily: "Montserrat" },
  });
  return r.render().asPng();
}

/**
 * The builder, as something that can be called rather than only run.
 *
 * It was 7,000 lines inside a block that started itself, which is fine for a
 * command and impossible for a web request. The body is unchanged: it takes the
 * same arguments it always did, and the command line below hands it the same
 * ones. What is new is that a server can ask for a chart too.
 */
export async function runBuilder(argv: string[] = process.argv.slice(2)): Promise<void> {
  // no argument: the teaching diagram. A client slug: that person's own chart.
  const args = argv;
  const wantPublish = args.includes("--publish");
  const wantUnpublish = args.includes("--unpublish");
  // --with <slug> builds the Relationship module against that person. The pair is
  // resolved now and baked in, because the published page has no server to ask
  // later. Parsed before the client slug so the partner is never mistaken for it.
  const withIdx = args.indexOf("--with");
  const partnerSlug = withIdx >= 0 ? args[withIdx + 1] : undefined;
  // Only skip the partner's slug when --with was actually given: with no flag,
  // withIdx is -1 and this was excluding argument 0, which is the client.
  const slug = args.find((a, i) => !a.startsWith("--") && !(withIdx >= 0 && i === withIdx + 1))
    ?? process.env.CLIENT;

  if (args.includes("--rollback")) {
    if (!slug) throw new Error("--rollback needs a client slug");
    const brief = clientFromSlug(slug);
    const which = args[args.indexOf("--rollback") + 1];
    await rollbackChart(brief, which && !which.startsWith("--") ? which : undefined);
    return;
  }

  if (wantUnpublish) {
    if (!slug) throw new Error("--unpublish needs a client slug");
    const brief = clientFromSlug(slug);
    const pulled = await unpublishChart(brief.slug);
    console.log(pulled
      ? `✓ link pulled for ${brief.name}; it now returns not found`
      : `no published link found for ${brief.name}`);
    return;
  }
  // Two ways in. A slug is somebody on Kaycee's roster, whose deliverables land
  // in her Desktop folder. A token is a chart in the database, made by somebody
  // on the website, which has no folder and no roster entry: it is built to a
  // scratch directory and published to storage under the token it already has.
  const tokenArg = args.includes("--token") ? args[args.indexOf("--token") + 1] : undefined;
  let fromDb = false;
  let brief: ClientBrief | undefined;
  if (tokenArg) {
    const record = await chartByToken(tokenArg);
    if (!record) throw new Error(`no chart in the database with token ${tokenArg}`);
    brief = briefFromRecord(record) as ClientBrief;
    // Scanned once and kept on the row, so rebuilding a chart does not spend
    // forty calls working out the same answer again.
    brief.reliability = await reliabilityForChart(record);
    fromDb = true;
  } else if (slug) {
    brief = clientFromSlug(slug);
  }
  const built = brief;
  const client = brief ? await loadClient(brief) : undefined;

  // CHART_OUT_DIR lets the workshop deck keep each attendee's finished chart
  // beside it, so the room can open anyone's real chart with no signal.
  const outDir = fromDb
    ? (process.env.CHART_OUT_DIR || mkdtempSync(join(tmpdir(), "delphi-chart-")))
    : client
      ? client.outDir
      : join(process.env.HOME ?? "", "Desktop", "Mandala Renderer Output", "Educational");
  mkdirSync(outDir, { recursive: true });

  const chunks = await loadChunks();
  const fn = centerFunctions(chunks);
  const biology = centerBiology(chunks);
  const circuits = channelCircuits(chunks);

  const raw = client ? client.svg : await blankBodygraph();
  const centerBox = centerBoxes(raw);
  const { channels, slots } = buildChannels(raw, circuits, centerBox);

  const inner: Record<string, string> = {};
  for (const skin of [PAPER]) {
    inner[skin.id] = paintCenters(
      neutralize(raw, skin, !!client, client?.gates), skin, fn, client?.centers);

  }

  const libNames = loadLibraryNames();
  const gateInfo = gateMeta(chunks);
  const basicLib = basicByValue(chunks);
  const tags = tagInfo(chunks);
  const states = centerStates(chunks);
  const anchors = gateAnchors(raw);
  if (client && Object.keys(anchors).length < 64) {
    console.warn(`  only ${Object.keys(anchors).length}/64 gate anchors parsed; some placement marks will be missing`);
  }
  // Today's sky, laid over the client's chart. A transit gate completes a
  // channel with one of their natal gates, and that channel defines a center
  // even when the centre is open in their own design, so the combined set is
  // what the overlay must draw.
  let transitInnerSvg: string | undefined;
  let sky: SceneData["sky"];
  let dayRead: DayRead | undefined;
  if (client) {
    const now = new Date();
    const date = now.toISOString().slice(0, 10);
    const time = now.toISOString().slice(11, 16);
    const moment = await castSkyAt(date, time, "UTC");
    const tGates = new Set(moment.positions.map((p) => p.gate));
    const both = new Set<number>([...client.gates, ...tGates]);
    const liveChannels = channels.filter((c) => both.has(c.srcGate) && both.has(c.tgtGate));
    const definedNow = new Set<Center>();
    for (const c of liveChannels) { definedNow.add(c.source); definedNow.add(c.target); }
    transitInnerSvg = transitInner(raw, client.gates, tGates, definedNow);
    sky = {
      date, time,
      positions: moment.positions.map((p) => ({
        planet: p.planet, gate: p.gate, line: p.line, fixingState: p.fixingState,
      })),
    };
    dayRead = loadDayRead(client.name, date, CLIENTS[client.slug]?.id) ?? undefined;
    console.log(dayRead
      ? `Today's read: ${dayRead.paragraph.split(" ").length} words, ${dayRead.completions.length} completion(s) from ${date}`
      : `Today's read: none found for ${date} (no transit report yet)`);
    console.log("Reads: fetched from /api/read; today's is baked in as a fallback.");
    const newlyDefined = [...definedNow].filter((c) => !client.centers.has(c));
    console.log(`Transit (${date} ${time} UTC): ${tGates.size} gates` +
      `, ${liveChannels.length - channels.filter((c) => client.channels.has(c.key)).length} channel(s) completed` +
      `, centers newly defined: ${newlyDefined.join(", ") || "(none)"}`);
  }

  const scene: SceneData = {
    client, inner, plain: client ? plainInner(raw, definitionMap({ client, channels } as SceneData).bridges.map((b) => b.gate)) : undefined,
    transit: transitInnerSvg, sky, read: dayRead,
    channels, slots, centerBox, fn, biology, anchors,
    gateInfo, basicLib, states, tagInfo: tags, lineName: (g, l) => libNames.line(g, l),
  };
  const fonts = await montserrat();

  if (client) {
    const defined = channels.filter((c) => client.channels.has(c.key));
    console.log(`${client.name}: ${client.meta.map((m) => `${m.label} ${m.value}`).join(" | ")}`);
    console.log(`Defined centers: ${[...client.centers].join(", ") || "(none)"}`);
    console.log(`Defined channels: ${defined.length}`);
    for (const c of defined.sort((a, b) => a.slot - b.slot)) {
      console.log(`  ${c.name}  (${CIRCUITS.find((x) => x.id === c.circuit)!.name})`);
    }
    const hanging = channels
      .filter((c) => !client.channels.has(c.key))
      .flatMap((c) => c.halves.filter((h) => client.gates.has(h.gate)).map((h) => `${h.gate} (${c.key})`));
    console.log(`Hanging gates: ${hanging.join(", ") || "(none)"}`);
  } else {
    console.log(`Channels mapped: ${channels.length}/36`);
    console.log("Flow directions (source gate -> target gate):");
    for (const c of [...channels].sort((a, b) => a.slot - b.slot)) {
      console.log(`  [${c.slot}] ${c.srcGate} (${c.source}) -> ${c.tgtGate} (${c.target})  ${c.name}`);
    }
  }

  // the client file is the thing she hands over, so it carries the brand name
  const stem = client ? `${client.name} - Delphi Human Design` : "Bodygraph - Energy Flow";
  // The natal wheel, for the Astrology view. Only a client chart has a birth
  // moment to draw, and a failure here must not cost her the whole chart: the
  // view simply does not appear.
  let astroChart: AstroChart | null = null;
  let astroDesign: AstroChart | null = null;
  if (client) {
    try {
      // the same person the chart was built from, whether that came from the
      // roster or the database; resolving the slug again would look the token
      // up in the roster and fail
      const brief = built!;
      astroChart = await getAstro({
        birthDate: brief.birthDate, birthTime: brief.birthTime,
        place: placeForLookup(brief),
      });
      // The design side is the same person at the design moment, which the HD
      // response gives us exactly. A second reading of the same endpoint, not a
      // different kind of chart.
      const designUtc = client.designUtc;
      if (designUtc) {
        astroDesign = await getAstro({
          birthDate: brief.birthDate, birthTime: brief.birthTime,
          place: placeForLookup(brief), atUtc: designUtc,
        });
      }
    } catch (err) {
      // A chart with a section missing is not a chart. Kaycee, 2026-10-03:
      // "DON'T EVER SERVE ME A CHART WITH A FUCKING SECTION MISSING AGAIN."
      // Jim Jones built without his astrology because the provider's location
      // list has no Lynn, Indiana, and the build carried on regardless.
      throw new Error(
        `astrology could not be cast: ${(err as Error).message} ` +
        "(nothing published; the birth place must be one the provider knows)",
      );
    }
  }
  // The pair, when the chart was built with one. Failing to reach the provider
  // costs the Relationship module and nothing else, so it is caught here rather
  // than taking the whole chart down.
  // The Relationship chart always exists on a client chart, and opens as their
  // chart alone. Nobody is paired with anybody until the reader picks them: a
  // partner baked in by default would show a stranger on somebody's own page.
  if (client && !partnerSlug) {
    const own = client.acts.filter((a) => a.core && a.side === "personality").map((a) => a.gate);
    const ownD = client.acts.filter((a) => a.core && a.side === "design").map((a) => a.gate);
    scene.composite = compositeInner(
      raw,
      { personality: [...new Set(own)], design: [...new Set(ownD)] },
      { personality: [], design: [] },
      client.centers,
    );
  }

  if (client && partnerSlug) {
    try {
      const pb = clientFromSlug(partnerSlug);
      const me = clientFromSlug(slug!);
      const tzOf = async (c: { birthPlace: string }) => getTimezoneForLocation(placeForLookup(c as never));
      const conn = await getConnectionChart(
        { name: me.name, birthDate: me.birthDate, birthTime: me.birthTime, birthTimezone: await tzOf(me) },
        { name: pb.name, birthDate: pb.birthDate, birthTime: pb.birthTime, birthTimezone: await tzOf(pb) },
      );
      scene.connection = {
        a: conn.a,
        b: conn.b,
        definedTogether: conn.definedTogether,
        openTogether: conn.openTogether,
        definitionLabel: conn.definitionLabel,
        channels: conn.channels.map((c) => ({ kind: c.kind, label: c.label, name: c.name, gates: c.gates })),
        bodygraphSvg: conn.bodygraphSvg,
      };
      console.log(`  connection: ${conn.a.name} + ${conn.b.name}, ${conn.channels.length} channels between them`);
      // Drawn here, from the client's own chart SVG, because the provider's
      // composite comes back with no colour under any design including their
      // stock one. Same source graph as the individual view, same centre fills,
      // so the two charts cannot drift apart.
      const jointCentres = new Set<Center>(conn.definedTogether.map((n) => centerKeyFromName(n))
        .filter((c): c is Center => !!c));
      const gatesOf = (side: { gate: number }[]) => [...new Set(side.map((p) => p.gate))];
      scene.composite = compositeInner(
        raw,
        { personality: gatesOf(conn.a.personality), design: gatesOf(conn.a.design) },
        { personality: gatesOf(conn.b.personality), design: gatesOf(conn.b.design) },
        jointCentres,
      );
    } catch (err) {
      console.log(`  connection unavailable: ${(err as Error).message}`);
    }
  }

  // The astrology view, both ways round. The personality wheel carries the design
  // planets as an inner ring, which is the bi-wheel convention and all it can be:
  // the design moment has its own horizon, so its houses and angles cannot be
  // drawn on somebody else's. Kaycee, 2026-10-05: "I thought we had created a
  // feature in the astrology module that allowed someone to create a full
  // astrology chart using their design date." The chart was always cast; only the
  // view was missing. So the design moment is drawn a second time as a chart in
  // its own right, on its own horizon, with its own houses, angles and aspects.
  //
  // It ships inert in a template and is swapped into the live container on
  // request. Every listener in the astrology view is bound to that container
  // rather than to the glyphs inside it, so a swap costs nothing to rewire.
  if (astroChart) scene.astro = astroChart;
  if (astroDesign) scene.astroDesign = astroDesign;

  // The World, astro-cartography, for a birth time exact enough to place an
  // angle ("told" counts: Kaycee, 2026-10-10, "told is fine for a map"). Like
  // every other section, a chart that should have it is not published without
  // it: Chiron's place comes from NASA Horizons, and if that cannot be reached
  // the build stops here and says so. docs/ASTROCARTOGRAPHY_PLAN.md.
  if (client && astroChart && astroDesign && client.reliability.exact) {
    try {
      const place = placeForLookup(built!);
      const basic: Record<string, string> = {};
      for (const c of chunks) {
        if (c.source_kind !== "planet") continue;
        const t = delphiText(c.metadata);
        if (t) basic[(c.title ?? "").trim()] = t;
      }
      scene.world = await buildWorldData({
        person: client.name,
        born: { date: built!.birthDate, time: built!.birthTime, place },
        birthplace: await locate(place),
        utc: client.birthUtc, designUtc: client.designUtc,
        astro: { personality: astroChart, design: astroDesign },
        activations: {
          personality: client.acts.filter((a) => a.side === "personality"),
          design: client.acts.filter((a) => a.side === "design"),
        },
        basic,
      });
    } catch (err) {
      throw new Error(`The World could not be drawn: ${(err as Error).message} (nothing published)`);
    }
  }

  // Everything the provider does not send. Earth comes from the Human Design
  // data, where it is a placement in its own right with gate, line, colour,
  // tone and base, so its longitude is read rather than inferred from the Sun.
  if (astroChart && client) {
    const earthLon = (side: "personality" | "design"): number | null => {
      const e = client.acts.find((a) => a.side === side && a.planet === "Earth");
      return e ? longitudeOf(e.gate, e.line, e.color, e.tone, e.base) : null;
    };
    const birthWhen = new Date(client.birthUtc);
    scene.astroExtras = {
      personality: enrichChart(astroChart, birthWhen, earthLon("personality")),
      design: astroDesign
        ? enrichChart(astroDesign, new Date(client.designUtc), earthLon("design"))
        : null,
      synastry: astroDesign ? crossAspects(astroChart.planets, astroDesign.planets) : [],
    };
    // Earth joins the chart's own body list, right after the Sun where Ra puts
    // it, so the wheel draws it, the hover finds it and the Show toggles reach
    // it without any of them learning about a special case.
    const withEarth = (chart: AstroChart, extra: ChartExtras | null) => {
      if (!extra?.earth) return;
      const at = chart.planets.findIndex((q) => q.name === "Sun");
      chart.planets.splice(at < 0 ? chart.planets.length : at + 1,
        0, extra.earth as unknown as AstroChart["planets"][number]);
    };
    withEarth(astroChart, scene.astroExtras.personality);
    if (astroDesign) withEarth(astroDesign, scene.astroExtras.design);
  }

  const gateRings = client
    ? [[...new Set(client.acts.map((a) => a.gate))],
       [...new Set(client.acts.filter((a) => a.side === "personality").map((a) => a.gate))],
       [...new Set(client.acts.filter((a) => a.side === "design").map((a) => a.gate))]] as const
    : [[], [], []] as const;
  const cross = scene.astroExtras?.synastry ?? [];
  // The moment each wheel was cast, for the corners. Only the date: the hour
  // is on the Dates tab and a corner is a label, not a record.
  // Each corner carries when and where its wheel was cast: the date and hour
  // on one line, the place on the next, the way her reference bi-wheel does.
  const whenBorn = [scene.client?.subtitle.personality[0] ?? "",
    scene.client?.subtitle.personality[1] ?? ""];
  const whenDesign = [scene.client?.subtitle.design[0] ?? "",
    scene.client?.subtitle.design[1] ?? scene.client?.subtitle.personality[1] ?? ""];
  const bornThenDesign = [whenBorn, whenDesign];
  const designThenBorn = [whenDesign, whenBorn];
  const astroHtml = astroChart
    ? `<div class="astro">${renderWheel(astroChart, client!.name, astroDesign, "ascendant",
        gateRings[0], gateRings[1], gateRings[2], null, undefined, null, null,
        "personality", null, null, null, false, bornThenDesign)}</div>` +
      (astroDesign
        ? `<template id="aswheel-design">${renderWheel(astroDesign, client!.name, null, "ascendant",
            gateRings[0], gateRings[1], gateRings[2], null, undefined, null, null, "design",
            null, null, null, false, designThenBorn)}</template>` +
          // The same two wheels with the aspects between the sides drawn on
          // them, which is what a synastry of one person is. Each side keeps
          // its own horizon, so reading it from the design is a different
          // chart rather than the same picture relabelled.
          `<template id="aswheel-personality-syn">${renderWheel(astroChart, client!.name, astroDesign,
            "ascendant", gateRings[0], gateRings[1], gateRings[2], null, undefined, null, null,
            "personality", null, cross, null, false, bornThenDesign)}</template>` +
          `<template id="aswheel-design-syn">${renderWheel(astroDesign, client!.name, astroChart,
            "ascendant", gateRings[0], gateRings[1], gateRings[2], null, undefined, null, null,
            "design", null, cross, null, false, designThenBorn)}</template>`
        : "")
    : "";
  const htmlPath = join(outDir, `${stem}.html`);
  const canvases = [PAPER]
    .map((sk) => buildCanvas(sk, scene, { animate: true, legend: false }))
    .join("\n") +
    (client ? "\n" + buildCanvas(PAPER, scene, { animate: false, legend: false, plain: true }) : "") +
    (client ? "\n" + buildCanvas(PAPER, scene, { animate: false, legend: false, plain: true, transit: true }) : "") +
    // Circuits over a transit. The button was disabled because this drawing
    // did not exist and the view fell back to the plain one. Kaycee,
    // 2026-10-05: "I think we disabled the Circuit button, but I think we
    // could add it back here."
    (client ? "\n" + buildCanvas(PAPER, scene, { animate: false, legend: false, transit: true }) : "")
      // the pair, drawn by the same builder as the chart above it
      + (scene.composite ? "\n" + buildCanvas(PAPER, scene, { animate: false, legend: false, plain: true, composite: true }) : "");
  const html = buildHtml(scene, canvases, mandalaView(scene), astroHtml, fonts);
  writeFileSync(htmlPath, html);
  console.log(`\n✓ ${htmlPath}`);

  if (wantPublish) {
    if (!client) throw new Error("--publish needs a client slug");
    const link = await publishChart(client, html);
    console.log(`✓ link: ${link}`);
  }


  // The still and its raster are Kaycee's deliverables, for her folder. A chart
  // built for the website has nowhere to put them and no need of them, and the
  // rasteriser is a native library that has no business inside a web request.
  if (!args.includes("--no-png")) {
    const still = buildCanvas(PAPER, scene, { animate: false, legend: true });
    writeFileSync(join(outDir, `${stem}.svg`), still);
    writeFileSync(join(outDir, `${stem}.png`), await rasterize(still, 2360));
    console.log(`✓ ${join(outDir, `${stem}.png`)}`);
  }
}

// Run when this file is the command, stay quiet when it is imported.
if (process.argv[1] && process.argv[1].endsWith("energy-flow-diagram.ts")) {
  runBuilder().catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  });
}

