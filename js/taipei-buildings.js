// js/taipei-buildings.js
// Procedural buildings for registry tiles (buildings increment).
//
// The geodata's blocks are raster components: each carries only a bbox,
// a centroid and an area — no lot rects, no frontage frames (see
// tools/taipei/GEO_CONTRACT.md). This module subdivides those bboxes
// into plausible lots and plans one building box per lot. The planner
// (planTaipeiBuildings) is pure data — no three.js — so tests can pin
// its invariants. RENDERING is not done here: taipeiCityBlocksOptions
// adapts a plan into the lot list upstream's own building system
// (js/buildings.js buildCityBlocks) consumes, so Taipei's buildings are
// built by the exact machinery Manhattan renders with — facade boxes,
// TSL facade materials, cornices, rooftop gear, quadtree detail
// streaming. (The first Taipei increment rendered the plan itself with
// a custom InstancedMesh + setColorAt material; those buildings never
// appeared on mobile WebGPU — issue #11. Only the Taipei 101 massing,
// a plain Mesh group, is still built here.)
//
// Placement rules (all deterministic — a hash of block/lot index, never
// Math.random, so plans are byte-stable across runs and machines):
//   - Blocks under 150 m² are skipped, and so is any block whose
//     centroid falls inside a park, water or green-land polygon
//     (issue #114: farmland / nature / recreation ground, e.g. the
//     Guandu plain and the riverside bands, carry no city lots).
//   - A block's bbox is inset by 3 m (the street-section band the ground
//     builder draws around each roadbed lives in that margin), then cut
//     into a lot grid: frontage 15–25 m, depth 15–22 m per lot, with a
//     1.2–3 m gap between neighbouring footprints. Very large blocks
//     (> 40,000 m² — campuses, depots, riverside tracts) use a coarser
//     pitch and a higher vacancy rate so they don't read as carpet.
//   - Issue #124: the fine-grain rule. The #107 reality check found
//     ordinary blocks reading half-empty from the air (coverage
//     0.23–0.27 of block land against a real 0.39–0.61+, grain ~15 m
//     against a real 9–14 m), and the #124 study showed grain and
//     coverage are the same defect: only 14–21% of grid candidates
//     survive the exact ribbon verdicts, because a ~20 m cell
//     straddles ribbons and edges a ~11 m cell fits between. A block
//     whose REAL door-plate density (height-layer door points inside
//     the block's bbox, per hectare of block land) is ≥ 60/ha is old
//     fine fabric — Datong medians ~72/ha, the planned east ~35/ha —
//     and subdivides fine instead: frontage pitch 9–12.5 m, depth
//     pitch 12.5–16.5 m, gap 0.4–1.2 m, vacancy 4%, a 2 m inset
//     (fine fabric fronts its lanes near-flush) and a 6 m minimum
//     lot width. Big blocks are never fine. One real signal, no
//     traced footprints, no hand-drawn zones; coarse blocks
//     subdivide exactly as before, so the planned districts keep
//     their grain (see the study on issue #124).
//   - Issue #218: the density is a runtime option (the settings
//     gear passes opts.density): 'coarse' disables the fine rule
//     (the pre-#124 plan), 'dense' keeps the classifier but
//     tightens the fine pitch to ~7.5–10.5 m frontage (the
//     ~7–11 m draft the #124 study measured). The default
//     'fine' is this header's plan, byte for byte.
//   - Issue #106: a block face that fronts a collector-or-better road
//     (tertiary rank ≥ 2, measured per block edge — see the frontage
//     section in the planner) packs its row to ZERO side gap with no
//     vacancy holes: Taipei's main streets are continuous party-wall
//     frontages, not detached slabs. Faces on lanes/alleys keep the
//     gapped subdivision above.
//   - The tile is a union of boxes (issue #60): a block whose centroid
//     is outside every box is skipped, and a lot whose centre or any
//     footprint corner leaves the union is dropped — nothing is
//     planned over a dropped band.
//   - A lot is dropped when its centre falls inside a park/water or
//     green-land polygon (exact point-in-polygon, so a park that merely overlaps a
//     block's bbox still stays empty — Da'an Forest Park above all),
//     when its footprint intersects the Taipei 101 landmark site, or
//     when it fails the exact ribbon tests of issue #65 (below):
//     the footprint grown by ROAD_MARGIN_M must not intersect any
//     roadbed/path ribbon segment rectangle, and a lot flanked on
//     opposite sides by ribbons of the same named carriageway sits
//     inside that road's divided span (a median/separator strip) and
//     is dropped too. (The pre-#65 centre/corner sampling could not
//     see a ribbon slicing a lot through two edges — 2,606 of the
//     2,621 lot∩ribbon intersections citywide were that case — nor
//     the planted strips between a boulevard's separate carriageway
//     beds, where whole lot columns stood on the Dunhua medians.)
//   - Heights are contextual, from distance to the tile origin (Taipei
//     101) and the best road class adjacent to the lot:
//       < 650 m from origin (Xinyi core)      → 25–60 m
//       next to a secondary-or-better road    → 12–30 m
//       everything else (residential lanes)   →  8–18 m
//     Issue #106 adds the frontage regime on top: a lot standing in a
//     block face that fronts a main road draws its height from that
//     face's class instead (the Xinyi core band still wins there):
//       primary-or-better face (rank ≥ 4)     → 24–54 m
//       secondary face (rank 3)               → 18–42 m
//       tertiary/collector face (rank 2)      → 15–30 m
//     — the Taipei pattern of tall continuous walls on the big roads
//     with the low walk-up fabric behind them in the lanes.
//   - Issue #185: the street-wall pull. A lot standing in a block
//     face that fronts a major road (rank ≥ 3, the #106 face
//     classification) is pulled toward that street after the plan is
//     complete, until its face sits on the street section's outer
//     edge — carriageway edge plus the section band drawn there
//     (sidewalk band by class; the arcade reach; nothing for shared
//     or painted sections). The grid above leaves every frontage
//     face the 3 m inset plus half the lot gap behind that edge,
//     and a turned grid can leave one most of a cell behind it;
//     real Taipei fronts its avenues flush (the user's Fuxing
//     corridor photo: facades on the walkway edge, no pale margin).
//     The pull moves positions only — size, height, height source,
//     colour, facade family and signs are all preserved (see the
//     pull section for its two guards) — and interior lots and
//     minor-road frontages are never touched.
//   - Issue #128: where the height layer (geodata.heights, built by
//     tools/taipei/build-heights.py from the OGDL permit/door
//     datasets and OSM height tags) carries a REAL signal for a lot,
//     the real height wins over every band above — permit floors,
//     then an OSM footprint's height/levels at the lot centre, then
//     the median door floors of the lot's block face. Lots with no
//     signal of their own blend their band draw with the median real
//     height within 100 m (the neighbourhood field). Every lot is
//     labelled (hSrc) real vs estimated; see the join section in the
//     planner and HEIGHT_JOIN below.
//   - Colours come from a Taipei-plausible palette (concrete greys,
//     tile beige, brick) with a small per-lot brightness jitter.
//
// Taipei 101 itself is a massing placeholder, not a model: a podium
// plus the tower's signature eight identical stacked, flared
// trapezoid tiers, a narrower top section and a spire, at the
// landmark's true 508 m overall height, in dark
// glass-green. It stands on the northern part of the landmark site so
// the tile's spawn points (at the landmark point, south of it) stay in
// the open. Detailed facade treatment is later scope.
//
// Issue #40 gives the placeholder its real base and its ornaments.
// The podium is the Taipei 101 Mall massing: two 30 m blocks (the
// mall's L wrapped around the tower zone; outline from the geodata
// "Taipei 101 MALL" footprint) flanking an open entrance court on
// the tower axis — the court is the gameplay simplification that
// keeps the spawn point in the open — plus the mall's signature
// sweeping curved roof as a half-frustum shell over the court's west
// side (the bright shell measures ~48 × 75 m on Esri z18 satellite).
// The published podium main roof is 124 ft ≈ 37.8 m (CTBUH diagram
// data); 30 m keeps the mall subordinate to the first tier's flare.
// The eight tier joints wear the tower's ornaments as ONE merged
// light-tone soup: a disc at each corner of every joint (the real
// ruyi stand ≥ 8 m tall at the segment corners; the disc is the
// simplification the souvenir models also use), a square plaque at
// each face centre (the "money box" symbol between facade
// sections), and — only at the first joint, where the real building
// puts them — four large coin discs, one per face ("the four discs
// mounted on each face of the building where the pedestal meets the
// tower represent coins" — Wikipedia, Taipei 101, Symbolism).
//
// The same massing treatment covers the other notable structures
// around 101 (LANDMARK_STRUCTURES below, issue #26): each is a small
// set of plain parts — boxes, rectangular frustums, one ridge roof,
// one slanted cap, one twisted stack — at its true position (real
// lat/lon run through the geodata builder's exact frame math) and
// true total height, with ONE signature silhouette feature modelled
// and the rest left plain. Their sites (and Taipei City Hall's open
// Civic Plaza) are registered alongside the 101 site so the generic
// lot planner keeps off them. Facade detail stays out of scope
// (issue #17 owns surfaces).
//
// Buildings are visual only: no colliders (the options pass
// colliders: false), no interiors, no shop signs (the localization
// increment owns signage). Lots front their street: each block's lot
// grid turns to the block's dominant frontage angle (issue #62, see
// the orientation section below), and a turned lot carries its angle
// as `rot`; blocks on the true grids stay axis-aligned exactly as
// before. The plan's per-lot colours are no longer used for
// rendering — upstream's facade materials carry their own palettes —
// but stay in the plan as data.

const PALETTE = [
  [0.62, 0.59, 0.55], // concrete grey
  [0.55, 0.52, 0.48], // darker concrete
  [0.68, 0.64, 0.58], // light concrete
  [0.78, 0.71, 0.60], // tile beige
  [0.72, 0.65, 0.55], // sand tile
  [0.64, 0.46, 0.37], // brick
  [0.58, 0.40, 0.33], // dark brick
  [0.82, 0.79, 0.74], // plaster off-white
  [0.56, 0.59, 0.59], // grey-blue tile
  [0.70, 0.62, 0.52], // ochre tile
];

const CLASS_RANK = { motorway: 6, trunk: 5, primary: 4, secondary: 3, tertiary: 2 };

// Issue #216, the user-confirmed facing rule (2026-10-29): a
// frontage lot faces the CLOSEST road; if a MAIN road is close,
// it faces the main road instead (mimic 文湖街 / 復興南路, where
// buildings angle to the diagonal arterial). "Main" is rank >= 3
// (secondary or better); "close" is within FACING_MAIN_CLOSE_M of
// the closest face's gap. Faces arrive measured: { axis, dir,
// rank, gap, segAng, ... } — gap is the sample-min distance from
// the face to the bed's section edge. Returns the winning face.
// Ties: closest gap wins; a gap tie goes to the higher rank; a
// main-road tie goes to the smallest gap.
export const FACING_MAIN_RANK = 3;
export const FACING_MAIN_CLOSE_M = 10;
export function chooseFacingFace(faces) {
  if (!faces || !faces.length) return null;
  let closest = faces[0];
  for (const f of faces) {
    if (f.gap < closest.gap - 1e-9 || (Math.abs(f.gap - closest.gap) <= 1e-9 && f.rank > closest.rank)) closest = f;
  }
  let main = null;
  for (const f of faces) {
    if (f.rank < FACING_MAIN_RANK) continue;
    if (f.gap > closest.gap + FACING_MAIN_CLOSE_M) continue;
    if (!main || f.rank > main.rank || (f.rank === main.rank && f.gap < main.gap)) main = f;
  }
  return main || closest;
}
const NON_CARRIAGEWAY = new Set(['footway', 'path', 'steps', 'pedestrian', 'cycleway', 'corridor', 'elevator', 'crossing', 'platform', 'traffic_island']);

// Deterministic 0..1 hash of an integer seed (splitmix-style finaliser).
function hash01(seed) {
  let h = (seed | 0) ^ 0x9e3779b9;
  h = Math.imul(h ^ (h >>> 16), 2246822507);
  h = Math.imul(h ^ (h >>> 13), 3266489909);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

function ringBbox(ring) {
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (let i = 0; i + 1 < ring.length; i += 2) {
    if (ring[i] < minX) minX = ring[i];
    if (ring[i] > maxX) maxX = ring[i];
    if (ring[i + 1] < minZ) minZ = ring[i + 1];
    if (ring[i + 1] > maxZ) maxZ = ring[i + 1];
  }
  return { minX, maxX, minZ, maxZ };
}

// Even-odd ray cast against a flat [x, z, ...] ring (closing duplicate
// point, if present, is harmless: it adds a zero-length edge).
export function pointInRing(x, z, ring) {
  let inside = false;
  const n = ring.length / 2;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = ring[i * 2], zi = ring[i * 2 + 1];
    const xj = ring[j * 2], zj = ring[j * 2 + 1];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

// Shortest distance from a point to a flat ring's boundary.
function distToRing(x, z, ring) {
  let best = Infinity;
  const n = ring.length / 2;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const d = distToSegment(x, z, ring[j * 2], ring[j * 2 + 1], ring[i * 2], ring[i * 2 + 1]);
    if (d < best) best = d;
  }
  return best;
}

function distToSegment(px, pz, ax, az, bx, bz) {
  const dx = bx - ax, dz = bz - az;
  const len2 = dx * dx + dz * dz;
  let t = len2 > 0 ? ((px - ax) * dx + (pz - az) * dz) / len2 : 0;
  t = Math.max(0, Math.min(1, t));
  const ex = ax + t * dx - px, ez = az + t * dz - pz;
  return Math.hypot(ex, ez);
}

// Uniform-grid index over road centreline segments. A segment is filed
// under every cell its bbox (expanded by QUERY_R) touches, so a point
// query only needs its own cell to find every segment within QUERY_R.
const GRID_CELL = 48;
const QUERY_R = 34;
function buildSegmentGrid(entries) {
  const grid = new Map();
  const key = (gx, gz) => gx * 100003 + gz;
  for (const e of entries) {
    for (let i = 0; i + 3 < e.pts.length; i += 2) {
      const ax = e.pts[i], az = e.pts[i + 1], bx = e.pts[i + 2], bz = e.pts[i + 3];
      const seg = { ax, az, bx, bz, half: Math.max((e.width || 3) / 2, 0.75), rank: CLASS_RANK[e.highway] || 1 };
      const gx0 = Math.floor((Math.min(ax, bx) - QUERY_R) / GRID_CELL), gx1 = Math.floor((Math.max(ax, bx) + QUERY_R) / GRID_CELL);
      const gz0 = Math.floor((Math.min(az, bz) - QUERY_R) / GRID_CELL), gz1 = Math.floor((Math.max(az, bz) + QUERY_R) / GRID_CELL);
      for (let gx = gx0; gx <= gx1; gx++) for (let gz = gz0; gz <= gz1; gz++) {
        const k = key(gx, gz);
        let bucket = grid.get(k);
        if (!bucket) grid.set(k, bucket = []);
        bucket.push(seg);
      }
    }
  }
  return { grid, key };
}

// ---- Exact ribbon exclusion (issue #65) ----
//
// Ribbons are the per-segment butt-cap rectangles the ground renderer
// draws (half = max(width/2, 0.75)) — the same construction the
// landmark overlap test audits against, so "no intersection" here
// means no intersection with what is actually rendered as road.
const ROAD_MARGIN_M = 0.5;       // footprint clearance kept off every ribbon edge
const CORRIDOR_GAP_MAX_M = 20;   // same-name flank reach for the median test
const RIBBON_GRID_CELL = 48;
const RIBBON_REACH_M = ROAD_MARGIN_M + CORRIDOR_GAP_MAX_M + 6; // grid filing slack

function buildRibbonRects(entries, flank) {
  const rects = [];
  for (const e of entries) {
    const half = Math.max((e.width || 3) / 2, 0.75);
    const pts = e.pts || [];
    for (let i = 0; i + 3 < pts.length; i += 2) {
      const ax = pts[i], az = pts[i + 1], bx = pts[i + 2], bz = pts[i + 3];
      const dx = bx - ax, dz = bz - az, len = Math.hypot(dx, dz);
      if (len < 0.01) continue;
      const ux = dx / len, uz = dz / len;
      const nx = (-dz / len) * half, nz = (dx / len) * half;
      const xs = [ax + nx, bx + nx, bx - nx, ax - nx];
      const zs = [az + nz, bz + nz, bz - nz, az - nz];
      rects.push({
        name: e.name || '', flank, ux, uz,
        minX: Math.min(...xs), maxX: Math.max(...xs),
        minZ: Math.min(...zs), maxZ: Math.max(...zs),
        corners: [xs[0], zs[0], xs[1], zs[1], xs[2], zs[2], xs[3], zs[3]],
      });
    }
  }
  return rects;
}

// Rects are filed under every cell their bbox (expanded by
// RIBBON_REACH_M) touches, so a query over the cells a lot's bbox
// touches finds every rect that could intersect the lot or flank it
// within CORRIDOR_GAP_MAX_M.
function buildRibbonGrid(rects) {
  const grid = new Map();
  const key = (gx, gz) => gx * 100003 + gz;
  rects.forEach((r, idx) => {
    const gx0 = Math.floor((r.minX - RIBBON_REACH_M) / RIBBON_GRID_CELL);
    const gx1 = Math.floor((r.maxX + RIBBON_REACH_M) / RIBBON_GRID_CELL);
    const gz0 = Math.floor((r.minZ - RIBBON_REACH_M) / RIBBON_GRID_CELL);
    const gz1 = Math.floor((r.maxZ + RIBBON_REACH_M) / RIBBON_GRID_CELL);
    for (let gx = gx0; gx <= gx1; gx++) for (let gz = gz0; gz <= gz1; gz++) {
      const k = key(gx, gz);
      let bucket = grid.get(k);
      if (!bucket) grid.set(k, bucket = []);
      bucket.push(idx);
    }
  });
  return { grid, key };
}

// The interval where a ribbon rect crosses the horizontal line z
// (resp. the vertical line x), or null when the line misses the rect.
// The flank tests must use these true crossings, never the rect's
// bbox: a slanted segment's bbox overhangs the rect at any given z,
// and a bbox-based flank test misses the very bed that borders the
// lot (the Dunhua median columns survived a bbox flank test on
// 0.1–0.8 m of bbox overhang).
function ribbonSpanAtZ(r, z) {
  const c = r.corners;
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < 8; i += 2) {
    const x1 = c[i], z1 = c[i + 1], x2 = c[(i + 2) % 8], z2 = c[(i + 3) % 8];
    if (z1 === z) { if (x1 < lo) lo = x1; if (x1 > hi) hi = x1; }
    if ((z1 < z && z2 > z) || (z2 < z && z1 > z)) {
      const x = x1 + ((z - z1) * (x2 - x1)) / (z2 - z1);
      if (x < lo) lo = x;
      if (x > hi) hi = x;
    }
  }
  return lo <= hi ? [lo, hi] : null;
}
function ribbonSpanAtX(r, x) {
  const c = r.corners;
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < 8; i += 2) {
    const x1 = c[i], z1 = c[i + 1], x2 = c[(i + 2) % 8], z2 = c[(i + 3) % 8];
    if (x1 === x) { if (z1 < lo) lo = z1; if (z1 > hi) hi = z1; }
    if ((x1 < x && x2 > x) || (x2 < x && x1 > x)) {
      const z = z1 + ((x - x1) * (z2 - z1)) / (x2 - x1);
      if (z < lo) lo = z;
      if (z > hi) hi = z;
    }
  }
  return lo <= hi ? [lo, hi] : null;
}

// Separating-axis test of one ribbon rect against an axis-aligned lot
// rect. The caller has already established bbox overlap, which covers
// the lot's own two axes; only the ribbon's axes are projected here.
function ribbonHitsLot(r, minX, maxX, minZ, maxZ) {
  const c = r.corners;
  for (const [axx, azz] of [[r.ux, r.uz], [-r.uz, r.ux]]) {
    let rMin = Infinity, rMax = -Infinity;
    for (let i = 0; i < 8; i += 2) {
      const p = c[i] * axx + c[i + 1] * azz;
      if (p < rMin) rMin = p;
      if (p > rMax) rMax = p;
    }
    let lMin = Infinity, lMax = -Infinity;
    for (const [px, pz] of [[minX, minZ], [maxX, minZ], [maxX, maxZ], [minX, maxZ]]) {
      const p = px * axx + pz * azz;
      if (p < lMin) lMin = p;
      if (p > lMax) lMax = p;
    }
    if (rMax < lMin || lMax < rMin) return false;
  }
  return true;
}
//
// Every entry was verified against published sources (Wikipedia /
// CTBUH Skyscraper Center; heights are the published architectural /
// roof heights) and a reference photo (URLs in the PR). Positions are
// real lat/lon converted with the geodata builder's own frame math
// (tools/taipei/build-taipei-geodata.mjs: WGS84 radii at the origin),
// so a structure stands where it stands in the world. `parts` are
// declarative massing primitives the renderer
// (createTaipeiLandmarkTowers) turns into plain meshes:
//
//   box      { w, d, h, y0?, dx?, dz?, rotY? }   block; rotY turns
//              it in the tile plane (planner convention — the
//              renderer negates it for THREE, see
//              createTaipeiLandmarkTowers)
//   frustum  { wB, dB, wT, dT, h, y0?, topDropX? }
//              rectangular frustum; topDropX lowers the +x top edge
//              by that many metres (a diagonal-cut crown)
//   ridge    { w, d, h, ridgeH, y0? }   hip roof: side walls to h,
//              then slopes up to a ridge along x at h + ridgeH
//   cylinder { r, h, y0?, dx?, dz?, rz? }   rz gives an elliptical
//              plan: radius r along x, rz along z (a scaled cylinder)
//   dome     { rx, rz, h, y0?, dx?, dz? }   half-ellipsoid: radii rx
//              (x) and rz (z), rising h above y0
//   wheel    { y0, h, dx?, dz? }   Ferris wheel: y0 = bottom
//              elevation, h = diameter (rim + spokes + cabins in
//              the tile x-y plane). Airborne mass — its ground
//              contact is separate box parts (issue #186).
//
// `site` is the lot-exclusion rectangle (centred on the structure,
// dx/dz offset allowed); `plaza` is an extra exclusion rectangle that
// carries NO mass — open ground that must stay open.

const FRAME_A = 6378137.0, FRAME_E2 = 6.69437999014e-3;
export function latLonToTile(lat, lon, originLatLon) {
  const [lat0, lon0] = originLatLon;
  const phi0 = (lat0 * Math.PI) / 180, sin0 = Math.sin(phi0);
  const nRad = FRAME_A / Math.sqrt(1 - FRAME_E2 * sin0 * sin0);
  const mRad = (FRAME_A * (1 - FRAME_E2)) / Math.pow(1 - FRAME_E2 * sin0 * sin0, 1.5);
  const kx = (Math.PI / 180) * nRad * Math.cos(phi0); // metres per degree lon
  const ky = (Math.PI / 180) * mRad;                  // metres per degree lat
  return [Math.round((lon - lon0) * kx * 10) / 10, Math.round(-(lat - lat0) * ky * 10) / 10];
}

// Tao Zhu Yin Yuan's twist as stacked segments: a plain base, then
// 21 floor slabs each rotated 4.5° past the one below (the real
// tower's DNA twist totals 90° from bottom to top), and the rooftop
// helipad as a thin disc whose top is the true 93.2 m.
function taoZhuParts() {
  const parts = [{ type: 'box', w: 58, d: 42, h: 5 }];
  const segH = (92.7 - 5) / 21;
  for (let i = 0; i < 21; i++) {
    parts.push({ type: 'box', w: 50, d: 32, h: segH, y0: 5 + i * segH, rotY: (i * 4.5 * Math.PI) / 180 });
  }
  parts.push({ type: 'cylinder', r: 10, h: 0.5, y0: 92.7 });
  return parts;
}

// Issue #166 (Tianmu/Beitou batch): a school running track as flat
// painted parts — a capsule (one rotated box for the straights plus
// unrotated discs at the ends, since cylinder parts cannot rotate)
// in rust red with a narrower green infield capsule on top. (cx, cz)
// is the capsule centre in structure space, `straight` the distance
// between the end-disc centres, `width` the full track width and
// `fieldWidth` the infield width.
// Issue #166 (Tianmu/Beitou batch): a school running track as flat
// painted parts — a capsule (one rotated box for the straights plus
// unrotated discs at the ends, since cylinder parts cannot rotate)
// in rust red with a narrower green infield capsule on top. (cx, cz)
// is the capsule centre in structure space, `straight` the distance
// between the end-disc centres, `width` the full track width and
// `fieldWidth` the infield width.
function trackCapsuleParts(cx, cz, straight, width, fieldWidth, rotY, trackColor, fieldColor) {
  const ex = (straight / 2) * Math.cos(rotY), ez = (straight / 2) * Math.sin(rotY);
  const capsule = (w, h) => [
    { type: 'box', w: straight, d: w, h, y0: 0.02, dx: cx, dz: cz, rotY, flat: trackColor },
    { type: 'cylinder', r: w / 2, h, y0: 0.02, dx: cx + ex, dz: cz + ez, flat: trackColor },
    { type: 'cylinder', r: w / 2, h, y0: 0.02, dx: cx - ex, dz: cz - ez, flat: trackColor },
  ];
  const field = capsule(fieldWidth, 0.36).map((p) => ({ ...p, flat: fieldColor }));
  return [...capsule(width, 0.3), ...field];
}

// Issue #316: the unit royal palm (the boot's palmTreeGeometry,
// js/taipei-boot.js — trunk 5.8 m + crown, ~6.2 m total). A mature
// royal palm is slimmer than the stylised unit: its crown radius is
// ~0.23x its height against the unit's ~0.33x, so instances scale
// horizontally by PALM_CROWN_SLIM (0.7) of the vertical scale.
// PALM_TRUNK_R0 is the unit trunk's base radius (0.15 m); the trunk
// radius at grade for a palm of height h is palmTrunkRadius(h) —
// the issue-#42 audit reads palms as that trunk disc.
export const PALM_UNIT_H = 6.15;
export const PALM_TRUNK_R0 = 0.15;
export const PALM_CROWN_SLIM = 0.7;
export function palmTrunkRadius(h) {
  return PALM_TRUNK_R0 * (h / PALM_UNIT_H) * PALM_CROWN_SLIM;
}

// Issue #316: the unit royal palm as one non-indexed geometry with
// a colour attribute — the same 8 parts the boot's palmTreeGeometry
// builds via its mergeColouredParts, reproduced here because the
// planner cannot import the boot (circular import). Trunk: tapered
// cylinder (r 0.15 -> 0.09, 5.8 m); crown: icosahedron at 5.85 m;
// 6 fronds, 2.0 m boxes fanned 60 deg apart, tilted -0.45 rad,
// alternating greens. Total height ~6.15 m (PALM_UNIT_H), 112 tris.
function palmUnitGeometry(THREE) {
  const parts = [];
  const addPart = (geo, color, opts = {}) => {
    const g = geo.index ? geo.toNonIndexed() : geo;
    if (opts.pre) opts.pre(g);
    if (opts.s) g.scale(opts.s[0], opts.s[1], opts.s[2]);
    if (opts.r) {
      if (opts.r[2]) g.rotateZ(opts.r[2]);
      if (opts.r[0]) g.rotateX(opts.r[0]);
      if (opts.r[1]) g.rotateY(opts.r[1]);
    }
    const p = opts.p || [0, 0, 0];
    g.translate(p[0], p[1], p[2]);
    const pos = g.getAttribute('position');
    const colors = new Float32Array(pos.count * 3);
    const c = new THREE.Color(color);
    for (let i = 0; i < pos.count; i++) { colors[i * 3] = c.r; colors[i * 3 + 1] = c.g; colors[i * 3 + 2] = c.b; }
    parts.push({ pos: pos.array, nor: g.getAttribute('normal').array, colors });
  };
  addPart(new THREE.CylinderGeometry(0.09, 0.15, 5.8, 5), 0x7a6248, { p: [0, 2.9, 0] });
  addPart(new THREE.IcosahedronGeometry(0.3, 0), 0x5d7038, { p: [0, 5.85, 0] });
  for (let k = 0; k < 6; k++) {
    addPart(new THREE.BoxGeometry(2.0, 0.05, 0.44), k % 2 ? 0x42743a : 0x4d8142, {
      p: [0, 5.8, 0],
      r: [0, (k * Math.PI) / 3 + 0.3, -0.45],
      pre: (g) => g.translate(1.05, 0, 0),
    });
  }
  const total = parts.reduce((s, p) => s + p.pos.length, 0);
  const positions = new Float32Array(total);
  const normals = new Float32Array(total);
  const colors = new Float32Array(total);
  let o = 0;
  for (const p of parts) { positions.set(p.pos, o); normals.set(p.nor, o); colors.set(p.colors, o); o += p.pos.length; }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geo;
}

// Issue #316: royal-palm rows along a polyline — the NTU 椰林大道
// avenue. Stations every `spacing` metres along the centreline
// `pts` (anchor-relative [dx, dz] pairs), one palm on EACH side at
// ±offset from the centreline, the two rows staggered by half a
// spacing so the palms do not stand in facing pairs. Each palm is
// { type: 'palm', dx, dz, h, rotY }: h is the total height
// (h ± hJitter by a deterministic hash of side + station index),
// rotY the hashed frond-star rotation. Stations start `inset`
// metres inside each end of the polyline so the end palms do not
// sit on the junction at either end. The rows follow the
// polyline's curve (the offset is the unit normal of the segment
// each station stands on). `exclusions` are [dx, dz, r] discs on
// the row lines where a side drive crosses the row: a station
// inside one is skipped, so no palm ever stands in a driveway
// mouth (the avenue has 17 such crossings — the campus drives
// that Tee into it, measured from the geodata roadbeds; see the
// NTU entry). A station is also SKIPPED when its offset point
// lands within `minSep` of the previously kept palm on the same
// row: on the inside of a bend the offset curve compresses (the
// avenue's west end turns ~20° per digitised vertex, and the inner
// row collapses to 3.7 m at the kink) — the planter's rule, not a
// spacing change. Pure function of its inputs — the plan
// determinism test re-runs it.
function palmRowParts(pts, { offset, spacing, h, hJitter = 0, inset = 4, minSep = 7.5, exclusions = [], seed = 316 }) {
  let total = 0;
  const segs = [];
  for (let i = 0; i + 1 < pts.length; i++) {
    const dx = pts[i + 1][0] - pts[i][0], dz = pts[i + 1][1] - pts[i][1];
    const len = Math.hypot(dx, dz);
    segs.push({ ax: pts[i][0], az: pts[i][1], dx, dz, len, start: total });
    total += len;
  }
  const at = (s) => {
    let seg = segs[segs.length - 1];
    for (const g of segs) { if (s <= g.start + g.len) { seg = g; break; } }
    const t = Math.min(1, Math.max(0, (s - seg.start) / seg.len));
    const inv = 1 / seg.len;
    return { x: seg.ax + seg.dx * t, z: seg.az + seg.dz * t, nx: -seg.dz * inv, nz: seg.dx * inv };
  };
  const parts = [];
  for (const side of [1, -1]) {
    const phase = side > 0 ? 0 : spacing / 2;
    let idx = 0;
    let prev = null;
    for (let s = inset + phase; s <= total - inset; s += spacing, idx++) {
      const p = at(s);
      const dx = Math.round((p.x + side * offset * p.nx) * 10) / 10;
      const dz = Math.round((p.z + side * offset * p.nz) * 10) / 10;
      if (exclusions.some(([ex, ez, er]) => Math.hypot(dx - ex, dz - ez) < er)) continue;
      if (prev && Math.hypot(dx - prev[0], dz - prev[1]) < minSep) continue;
      const jh = hash01(seed * 1000 + idx * 2 + (side > 0 ? 1 : 0));
      const jr = hash01(seed * 2000 + idx * 2 + (side > 0 ? 1 : 0));
      parts.push({
        type: 'palm',
        dx,
        dz,
        h: Math.round((h + (jh - 0.5) * 2 * hJitter) * 10) / 10,
        rotY: Math.round(jr * Math.PI * 2 * 100) / 100,
      });
      prev = [dx, dz];
    }
  }
  return parts;
}

// Issue #334: Jianguo High School perimeter fence — red-brick base
// (紅磚) with vertical iron bars (豎立鐵條) above, from the school's own
// fence (Wikimedia 2023 elevated photo + Esri satellite). The fence LINE
// is the generator's schoolFenceParts output for the Jianguo ground
// (relation 3392608), precomputed by calling planSchoolCampuses with a
// synthetic geodata (only the Jianguo ground, landmarkSites: []) and
// re-based from the ring centroid to the registry anchor — worst
// wall-vs-ring distance 0.07 m. The FORM is the real fence, not the
// generator's solid 2.5 m wall: a 1.0 m red-brick base, 1.1 m of vertical
// iron bars every 0.3 m, a dark top rail, and red-brick piers at the ring
// joints + intermediate every ~8 m. Segments are [cx, cz, len, rotY]
      // (registry-relative). The main gate is the 南海路正門 on the north edge
      // (a 10 m opening on the entrance axis from the roundabout, #344); the
      // generator's west-gate gap stays closed, and the old south-edge gate gap
      // is closed with a filler segment (the only gate is the north one). The
      // gate itself, the statue and the trees are
// static parts in the registry entry, not generated here.
// Colours: brick 0x9c4a36 (the 紅樓 brick), iron 0x232323, stone 0x9f988e.
const JIANGUO_FENCE_BRICK = 0x9c4a36;
const JIANGUO_FENCE_IRON = 0x232323;
const JIANGUO_FENCE_STONE = 0x9f988e;
const JIANGUO_FENCE_WALLS = [
  [-109.1, -82.6, 32.9, -0.28],
  [-72.5, -94.5, 44.1, -0.28],
  [-93.5, -87.8, 1.4, 1.291],
  [23.6, -120.8, 129.9, -0.264],
  [108.1, -98.9, 24.7, 1.323],
  [121.8, -44.9, 74.7, 1.323],
  [36.3, 105.6, 126.8, 2.9],
  [128.6, 82.9, 51.3, 2.899],
  [88.3, -129.2, 17.7, 1.337],
  [67.1, -114.8, 47.9, 2.895],
  [45.3, -102.9, 12.3, 1.342],
  [75.9, -103.9, 60, -0.234],
  [142.2, 34, 88.3, 1.312],
  [-39.5, 124.3, 9.4, 2.9],
  [-30, 122, 9.9, 2.9],
  [-87.6, 100, 100.7, -2.614],
  [-145.5, 66.4, 33.3, -2.616],
  [-143.4, 49, 18.5, -0.499],
  [-138.5, 36.7, 17, -1.95],
  [-127.2, 24, 30.4, -0.322],
  [-114.7, 11.9, 15.2, -1.824],
  [-114.6, 2.3, 6, -0.821],
  [-113.9, -4.4, 9.4, -1.862],
  [-111.3, -11.4, 9.3, -0.564],
  [-112.3, -36.2, 45.9, -1.838],
  [-155.7, 55.7, 9.5, -0.506],
];
const JIANGUO_FENCE_JOINTS = [
  [-93.3, -87.1],
  [-124.9, -78.1],
  [86.3, -137.7],
  [111.1, -86.9],
  [105.1, -110.9],
  [131, -8.7],
  [97.9, 90.4],
  [103.7, 89.1],
  [153.5, 76.7],
  [90.4, -120.6],
  [43.9, -109],
  [46.7, -96.9],
  [-44.1, 125.4],
  [-131.1, 74.7],
  [-159.9, 58],
  [-135.3, 44.6],
  [-151.5, 53.4],
  [-141.6, 28.8],
  [-112.8, 19.2],
  [-116.6, 4.5],
  [-112.6, 0.1],
  [-115.2, -8.9],
  [-107.4, -13.9],
];
function jianguoFenceParts() {
  const parts = [];
  const r1 = (v) => Math.round(v * 10) / 10;
  for (const [cx, cz, len, rotY] of JIANGUO_FENCE_WALLS) {
    const c = Math.cos(rotY), sn = Math.sin(rotY);
    parts.push({ type: 'box', w: len, d: 0.35, h: 1.0, dx: cx, dz: cz, rotY, flat: JIANGUO_FENCE_BRICK });
    parts.push({ type: 'box', w: len, d: 0.1, h: 0.08, y0: 2.06, dx: cx, dz: cz, rotY, flat: JIANGUO_FENCE_IRON });
    const nBars = Math.floor((len - 0.3) / 0.3) + 1;
    for (let i = 0; i < nBars; i++) {
      const t = -len / 2 + 0.15 + i * 0.3;
      parts.push({ type: 'box', w: 0.06, d: 0.06, h: 1.1, y0: 1.0, dx: r1(cx + t * c), dz: r1(cz + t * sn), flat: JIANGUO_FENCE_IRON });
    }
    for (let k = 1; ; k++) {
      const t = -len / 2 + 8 * k;
      if (t >= len / 2 - 4) break;
      const px = r1(cx + t * c), pz = r1(cz + t * sn);
      parts.push({ type: 'box', w: 0.6, d: 0.6, h: 2.3, dx: px, dz: pz, flat: JIANGUO_FENCE_BRICK });
      parts.push({ type: 'box', w: 0.75, d: 0.75, h: 0.12, y0: 2.3, dx: px, dz: pz, flat: JIANGUO_FENCE_STONE });
    }
  }
  for (const [jx, jz] of JIANGUO_FENCE_JOINTS) {
    parts.push({ type: 'box', w: 0.6, d: 0.6, h: 2.3, dx: jx, dz: jz, flat: JIANGUO_FENCE_BRICK });
    parts.push({ type: 'box', w: 0.75, d: 0.75, h: 0.12, y0: 2.3, dx: jx, dz: jz, flat: JIANGUO_FENCE_STONE });
  }
  return parts;
}

// Issue #333: stadium-outline points for a capsule (track) mesh.
// Local (u,v): u along the capsule axis, v across it. The outline is
// the flat capsule's footprint exactly: straights at v=±r between the
// end-disc centres (u=±half), semicircles of radius r about them,
// densified so consecutive points are <= ~4 m apart (chord sagitta
// ~0.1 m). Points run counter-clockwise viewed from above, so a strip
// between two outlines triangulated (A[i], A[j], B[j]) /
// (A[i], B[j], B[i]) faces up. nStraight/nArc are FIXED counts (from
// the outer outline) so two outlines of different radii pair
// index-to-index in a strip.
function stadiumOutlinePoints(half, r, nStraight, nArc) {
  const pts = [];
  for (let i = 0; i <= nStraight; i++) pts.push([-half + (2 * half * i) / nStraight, r]);
  for (let i = 1; i <= nArc; i++) {
    const a = Math.PI / 2 - (Math.PI * i) / nArc;
    pts.push([half + r * Math.cos(a), r * Math.sin(a)]);
  }
  for (let i = 1; i <= nStraight; i++) pts.push([half - (2 * half * i) / nStraight, -r]);
  for (let i = 1; i < nArc; i++) {
    const a = -Math.PI / 2 - (Math.PI * i) / nArc;
    pts.push([-half + r * Math.cos(a), r * Math.sin(a)]);
  }
  return pts;
}

// Issue #333: the Qingjiang running track as two baked-vertex mesh
// parts following the draped ground — used ONLY when the boot injects
// opts.groundAt (the bare plan keeps the flat 6-part capsule from
// trackCapsuleParts, exactly like s.lift). The capsule sits on a
// saddle (drape 9.6..12.4 m, 2.75 m of relief, varying along the axis
// as well as across it), so no flat or terraced box construction can
// seat it: a uniform lift floats the low side ~2.5 m, strips fail on
// the along-axis range (1.26 m > the 0.30 m slab) and the disc tips.
// The mesh is the road-ribbon construction applied to an area: the
// stadium outline densified at ~4 m, each vertex at the draped ground
// + 0.32 (ring) / + 0.38 (field) — the flat slab's top heights — with
// a skirt from the ring's outer outline down to the ground so nothing
// floats from any angle. The field carries a mid ring (half-scale
// outline) so no fan triangle spans more than ~11 m: the ground sags
// up to 0.26 m under a 22 m fan (measured min clearance 0.117 m),
// ~0.06 m under an 11 m one. Vertices are in structure space —
// (dx, dz) from the anchor, y relative to the structure lift — so the
// renderer sits the mesh at the anchor and it rides s.lift.
function drapedCapsuleParts(cx, cz, straight, width, fieldWidth, rotY, trackColor, fieldColor, anchorX, anchorZ, groundAt, lift) {
  const half = straight / 2;
  const nStraight = Math.max(2, Math.ceil(straight / 4));
  const nArc = Math.max(4, Math.ceil((Math.PI * (width / 2)) / 4));
  const n = 2 * nStraight + 2 * nArc;
  const c = Math.cos(rotY), s = Math.sin(rotY);
  const toLocal = (u, v) => [cx + u * c - v * s, cz + u * s + v * c];
  const gRel = (dx, dz) => groundAt(anchorX + dx, anchorZ + dz) - lift;
  const outer = stadiumOutlinePoints(half, width / 2, nStraight, nArc);
  const inner = stadiumOutlinePoints(half, fieldWidth / 2, nStraight, nArc);
  const mid = stadiumOutlinePoints(half / 2, fieldWidth / 4, nStraight, nArc);
  // Verts are laid out in blocks so the triangle indices stay
  // readable. Ring: outer top [0..n), inner top [n..2n), skirt-top
  // duplicates [2n..3n) (same positions as the outer top, so the lip
  // keeps crisp normals — the strip and the skirt never share a
  // vertex), skirt bottom [3n..4n). Field: inner top [0..n), mid top
  // [n..2n), centre [2n].
  const ringVerts = [], ringTris = [], fieldVerts = [], fieldTris = [];
  let ringMin = Infinity, ringMax = -Infinity, fieldMin = Infinity, fieldMax = -Infinity;
  const pushV = (arr, dx, dz, y) => { arr.push(dx, y, dz); };
  for (let i = 0; i < n; i++) {
    const [ox, oz] = toLocal(outer[i][0], outer[i][1]);
    pushV(ringVerts, ox, oz, gRel(ox, oz) + 0.32);
  }
  for (let i = 0; i < n; i++) {
    const [ix, iz] = toLocal(inner[i][0], inner[i][1]);
    pushV(ringVerts, ix, iz, gRel(ix, iz) + 0.32);
  }
  for (let i = 0; i < n; i++) {
    const [ox, oz] = toLocal(outer[i][0], outer[i][1]);
    pushV(ringVerts, ox, oz, gRel(ox, oz) + 0.32);
    ringMax = Math.max(ringMax, gRel(ox, oz) + 0.32);
  }
  for (let i = 0; i < n; i++) {
    const [ox, oz] = toLocal(outer[i][0], outer[i][1]);
    const g = gRel(ox, oz);
    pushV(ringVerts, ox, oz, g - 0.02);
    ringMin = Math.min(ringMin, g - 0.02);
  }
  for (let i = 0; i < n; i++) {
    const [ix, iz] = toLocal(inner[i][0], inner[i][1]);
    ringMax = Math.max(ringMax, gRel(ix, iz) + 0.32);
  }
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    ringTris.push(i, j, n + j, i, n + j, n + i); // strip
    ringTris.push(2 * n + i, 3 * n + i, 3 * n + j, 2 * n + i, 3 * n + j, 2 * n + j); // skirt
  }
  for (let i = 0; i < n; i++) {
    const [ix, iz] = toLocal(inner[i][0], inner[i][1]);
    const g = gRel(ix, iz);
    pushV(fieldVerts, ix, iz, g + 0.38);
    fieldMin = Math.min(fieldMin, g + 0.38);
    fieldMax = Math.max(fieldMax, g + 0.38);
  }
  for (let i = 0; i < n; i++) {
    const [mx, mz] = toLocal(mid[i][0], mid[i][1]);
    const g = gRel(mx, mz);
    pushV(fieldVerts, mx, mz, g + 0.38);
    fieldMin = Math.min(fieldMin, g + 0.38);
    fieldMax = Math.max(fieldMax, g + 0.38);
  }
  const cg = gRel(cx, cz);
  pushV(fieldVerts, cx, cz, cg + 0.38);
  fieldMin = Math.min(fieldMin, cg + 0.38);
  fieldMax = Math.max(fieldMax, cg + 0.38);
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    fieldTris.push(i, j, n + j, i, n + j, n + i); // strip
    fieldTris.push(2 * n, n + i, n + j); // fan
  }
  return [
    { type: 'mesh', flat: trackColor, dx: cx, dz: cz, rotY, w: straight + width, d: width, y0: ringMin, h: ringMax - ringMin, verts: ringVerts, tris: ringTris },
    { type: 'mesh', flat: fieldColor, dx: cx, dz: cz, rotY, w: straight + fieldWidth, d: fieldWidth, y0: fieldMin, h: fieldMax - fieldMin, verts: fieldVerts, tris: fieldTris },
  ];
}

// Issue #333: expand a `capsule` placeholder part. Bare plan (no
// groundAt): the flat 6-part capsule, byte-identical to the
// trackCapsuleParts call the placeholder replaces. Draped plan: the
// 2-part draped mesh, vertices baked in structure space (y relative
// to the structure lift).
function expandCapsuleParts(part, s, groundAt, lift) {
  if (!groundAt) {
    return trackCapsuleParts(part.cx, part.cz, part.straight, part.width, part.fieldWidth, part.rotY, part.trackColor, part.fieldColor);
  }
  return drapedCapsuleParts(part.cx, part.cz, part.straight, part.width, part.fieldWidth, part.rotY, part.trackColor, part.fieldColor, s.x, s.z, groundAt, lift);
}

// Issue #353: expand a `cksroof` placeholder part. The Memorial
// Hall's smooth octagonal roof is a baked-vertex mesh (the #333
// capsule precedent for generated mesh geometry) — static, so the
// planner expands it on every plan, bare or draped. No other
// consumer ever sees the `cksroof` type.
function expandCksRoofParts(part) {
  return cksRoofMeshParts(part);
}

// Issue #353: the Chiang Kai-shek Memorial Hall roof as one smooth
// octagonal mesh. The real roof is a blue-tiled octagonal double
// eave (Esri z18 top-down: the dark octagon with the gold finial at
// its centre, flats facing the hall's axes; front photos
// photo-cks-1/2.jpg: two tiers, the lower skirt flatter and wider,
// the upper steeper, both eaves' corners kicked up). The nine
// stepped boxes read as a minecraft cube stack, so the roof is
// rebuilt as a single baked-vertex mesh: an octagon of flat-to-flat
// 80 -> 71 m over the 8 m lower skirt and 65 -> 43 m over the 14 m
// upper roof — the same #116/#138 profile and total height
// (40.5 -> 62.5) and the same blue tile colour — now a continuous
// surface with a smooth concave profile, a flat ledge between the
// tiers, and the eave corners raised (upturned eaves).
// Rings are densified with the flat midpoints (16 points: 8 vertices
// + 8 midpoints) so the eave edge can curve up toward the corners.
// Winding follows the capsule: points run counter-clockwise viewed
// from above, strips triangulated (A[i], A[j], B[j]) / (A[i], B[j],
// B[i]) face up (signed area in (x,z) < 0 — pinned by the #353 test).
// The ledge and the top cap duplicate their rings (the capsule's
// skirt-top trick) so the double-eave step and the cap edge stay
// crisp; within each tier the rings share vertices, so
// computeVertexNormals smooths the profile. The mesh part's w/d are
// the octagon's corner-to-corner (86.6 m) — the drive collider's OBB
// cover, over-covering the diagonal faces as the #333 capsule's OBB
// over-covers its rounded ends. The octagon's flat-to-flat is NOT
// re-measured from the satellite: the Esri roof image is displaced
// ~14 m NNW by parallax (the 50 m roof leans in the off-nadir view)
// and the shadow extends further, so the #116 80 m profile stands.
function cksRoofMeshParts(part) {
  const rotY = part.rotY || 0;
  const c = Math.cos(rotY), s = Math.sin(rotY);
  const toStructure = (u, v) => [u * c - v * s, u * s + v * c];
  const COS225 = Math.cos(Math.PI / 8); // 22.5 deg
  // One octagon ring, 16 points, counter-clockwise viewed from above
  // (vertices at 22.5 - 45k deg, flat midpoints at -45k deg). The
  // vertices are raised by `up` (the upturned-eave kick); the
  // midpoints stay at the ring height, so each eave edge sags down
  // at its middle and rises at the corners.
  const ring = (flatWidth, y, up) => {
    const R = flatWidth / (2 * COS225);
    const half = flatWidth / 2;
    const pts = [];
    for (let k = 0; k < 8; k++) {
      const aV = ((22.5 - 45 * k) * Math.PI) / 180;
      const aM = ((-45 * k) * Math.PI) / 180;
      pts.push([R * Math.cos(aV), R * Math.sin(aV), y + up]);
      pts.push([half * Math.cos(aM), half * Math.sin(aM), y]);
    }
    return pts;
  };
  // Profile rings (flat-to-flat width, height, corner upturn).
  // Skirt: 5 rings, ease t^1.6 (flares at the eave, steepens up).
  // Upper: 7 rings, ease t^1.3. The ledge is the strip from the
  // skirt's top ring to the upper's bottom ring (same height, so it
  // reads flat, rising 1.0 m at the corners with the upper eave).
  const skirt = [0, 0.25, 0.5, 0.75, 1].map((t) => ring(80 - 9 * Math.pow(t, 1.6), 40.5 + 8 * t, 2 * (1 - t)));
  const upper = [0, 1 / 6, 2 / 6, 3 / 6, 4 / 6, 5 / 6, 1].map((t) => ring(65 - 22 * Math.pow(t, 1.3), 48.5 + 14 * t, 1 * (1 - t)));
  const verts = [], tris = [];
  const pushRing = (pts) => {
    const base = verts.length / 3;
    for (const [u, v, y] of pts) {
      const [dx, dz] = toStructure(u, v);
      verts.push(dx, y, dz);
    }
    return base;
  };
  const strip = (aBase, bBase) => {
    for (let i = 0; i < 16; i++) {
      const j = (i + 1) % 16;
      tris.push(aBase + i, aBase + j, bBase + j, aBase + i, bBase + j, bBase + i);
    }
  };
  const skirtBases = skirt.map(pushRing);
  const ledgeOuter = pushRing(skirt[4]); // duplicate of the skirt top
  const upperBases = upper.map(pushRing);
  const capRing = pushRing(upper[6]); // duplicate of the upper top
  const capCentre = verts.length / 3;
  verts.push(0, 62.5, 0);
  for (let r = 0; r < 4; r++) strip(skirtBases[r], skirtBases[r + 1]);
  strip(ledgeOuter, upperBases[0]);
  for (let r = 0; r < 6; r++) strip(upperBases[r], upperBases[r + 1]);
  for (let i = 0; i < 16; i++) {
    const j = (i + 1) % 16;
    tris.push(capCentre, capRing + i, capRing + j);
  }
  return [{
    type: 'mesh', flat: part.flat, rotY,
    w: 86.6, d: 86.6, y0: 40.5, h: 22, verts, tris,
  }];
}

// Issue #364: expand a `hiproof` placeholder part. A smooth double-eaved
// Chinese hip roof as a baked-vertex mesh (the #353 cksroof precedent,
// generalised from octagon to rectangle) — static, so the planner
// expands it on every plan, bare or draped. No other consumer ever sees
// the `hiproof` type.
function expandHipRoofParts(part) {
  return hipRoofMeshParts(part);
}

// Issue #364: a smooth hip roof as one baked-vertex mesh. The real
// palace roofs (Grand Hotel, Main Station, the two 兩廳院 halls, the
// Liberty Square Arch) are continuous sloped surfaces with upturned
// eaves — the stepped boxes read as a minecraft cube stack, so each
// roof is rebuilt as a single mesh: rectangular rings (8 points: 4
// corners + 4 edge midpoints), corners kicked up, eased concave
// profile, a flat ledge between the two eave tiers when the upper eave
// is inset, and a flat ridge cap on top. Same eave footprint and total
// height as the stepped boxes it replaces.
// Rings run counter-clockwise viewed from above (decreasing angle, the
// capsule/CKS convention); strips triangulated (A[i], A[j], B[j]) /
// (A[i], B[j], B[i]) face up (signed area in (x,z) < 0 — pinned by the
// #364 test). The mesh part's w/d are the eave footprint (the drive
// collider's OBB cover). The ridge top is a flat (ridge x ridgeD) cap.
function hipRoofMeshParts(part) {
  const rotY = part.rotY || 0;
  const c = Math.cos(rotY), s = Math.sin(rotY);
  const dx0 = part.dx || 0, dz0 = part.dz || 0;
  const toStructure = (u, v) => [u * c - v * s + dx0, u * s + v * c + dz0];
  const W = part.w, D = part.d;
  const y0 = part.y0 || 0, H = part.h;
  const ridge = part.ridge !== undefined ? part.ridge : W - D;
  const ridgeD = part.ridgeD !== undefined ? part.ridgeD : 1;
  const split = part.split !== undefined ? part.split : 0.5;
  const up = part.up !== undefined ? part.up : 2;
  const up2 = part.up2 !== undefined ? part.up2 : up * 0.75;
  // Lower tier top and upper tier eave (defaults mirror the CKS
  // 80 -> 71 skirt and 71 -> 65 upper step).
  const w1 = part.w1 !== undefined ? part.w1 : W - 9;
  const d1 = part.d1 !== undefined ? part.d1 : D - 9;
  const w2 = part.w2 !== undefined ? part.w2 : w1 - 6;
  const d2 = part.d2 !== undefined ? part.d2 : d1 - 6;
  const y1 = y0 + H * split;
  const y2 = y0 + H;
  const hasLedge = w2 < w1 || d2 < d1;
  // One rectangular ring, 8 points, counter-clockwise viewed from above
  // (decreasing angle, the CKS order): corner, midpoint, corner,
  // midpoint... Corners are raised by `kick` (upturned eave); edge
  // midpoints stay at the ring height, so each eave edge sags at its
  // middle and rises at the corners.
  const ring = (a, b, y, kick) => [
    [a, -b, y + kick], [0, -b, y], [-a, -b, y + kick], [-a, 0, y],
    [-a, b, y + kick], [0, b, y], [a, b, y + kick], [a, 0, y],
  ];
  const verts = [], tris = [];
  const pushRing = (pts) => {
    const base = verts.length / 3;
    for (const [u, v, y] of pts) {
      const [px, pz] = toStructure(u, v);
      verts.push(px, y, pz);
    }
    return base;
  };
  const strip = (aBase, bBase) => {
    for (let i = 0; i < 8; i++) {
      const j = (i + 1) % 8;
      tris.push(aBase + i, aBase + j, bBase + j, aBase + i, bBase + j, bBase + i);
    }
  };
  // One tier's profile rings: eased shrink from the tier's eave to its
  // top, the corner kick fading from kickA at the eave to kickB at the top.
  const tierRings = (a0, b0, a1, b1, yA, yB, n, ease, kickA, kickB) => {
    const rings = [];
    for (let k = 0; k < n; k++) {
      const t = k / (n - 1);
      const e = Math.pow(t, ease);
      rings.push(ring(
        a0 + (a1 - a0) * e, b0 + (b1 - b0) * e,
        yA + (yB - yA) * t, kickA + (kickB - kickA) * t,
      ));
    }
    return rings;
  };
  let topBase;
  if (split >= 1) {
    // Single tier: 7 rings from the eave to the ridge cap.
    const rings = tierRings(W / 2, D / 2, ridge / 2, ridgeD / 2, y0, y2, 7, 1.3, up, 0);
    const bases = rings.map(pushRing);
    for (let r = 0; r < 6; r++) strip(bases[r], bases[r + 1]);
    topBase = bases[6];
  } else {
    // Lower tier: 5 rings, ease t^1.6 (flares at the eave, steepens up).
    // Upper tier: 7 rings, ease t^1.3. When the upper eave is inset, the
    // ledge is the strip from the lower top ring to the upper bottom ring
    // (same height, so it reads flat); when it sits exactly on the lower
    // top, the two tiers share that ring (which then carries the upper
    // eave's kick).
    const lowerKickB = hasLedge ? 0 : up2;
    const lower = tierRings(W / 2, D / 2, w1 / 2, d1 / 2, y0, y1, 5, 1.6, up, lowerKickB);
    const lowerBases = lower.map(pushRing);
    for (let r = 0; r < 4; r++) strip(lowerBases[r], lowerBases[r + 1]);
    const upper = tierRings(w2 / 2, d2 / 2, ridge / 2, ridgeD / 2, y1, y2, 7, 1.3, up2, 0);
    if (hasLedge) {
      const ledgeOuter = pushRing(lower[4]); // duplicate of the lower top
      const upperBases = upper.map(pushRing);
      strip(ledgeOuter, upperBases[0]);
      for (let r = 0; r < 6; r++) strip(upperBases[r], upperBases[r + 1]);
      topBase = upperBases[6];
    } else {
      const upperBases = upper.slice(1).map(pushRing); // skip the shared bottom ring
      for (let r = 0; r < 6; r++) strip(r === 0 ? lowerBases[4] : upperBases[r - 1], upperBases[r]);
      topBase = upperBases[5];
    }
  }
  // Ridge cap: flat quad over the top ring's corners (points 0, 2, 4, 6).
  tris.push(topBase + 0, topBase + 2, topBase + 4, topBase + 0, topBase + 4, topBase + 6);
  return [{
    type: 'mesh', flat: part.flat, rotY,
    w: W, d: D, y0, h: H, verts, tris,
  }];
}

// Tianmu Baseball Stadium (issue #166): the project's first
// stadium form — an elliptical stepped bowl of tangent segment
// boxes around an open field, generated like taoZhuParts().
// Siting is measured, not eyeballed (posted on issue #166): the
// OSM stadium-grounds way 172953503 spans lon 121.53163–121.53446
// and the Red Line corridor's east edge is lon 121.533, so the
// bowl straddles the tile edge (≈90% of the grounds east of it).
// Per the decision recorded on the issue, the bowl is modelled
// COMPLETE at its true position — only drawn geometry crosses
// the edge; no ground, lots or roads are generated past it. The
// field centre (satellite digitisation, Esri z18) is
// (25.11380, 121.53360) — dx 46.4, dz −17.7 in structure space;
// the OSM stands outline (way 518853867) spans lon
// 121.53213–121.53415, lat 25.11278–25.11450 around it.
function tianmuStadiumParts() {
  const FC = { x: 46.4, z: -17.7 }; // measured field centre
  const parts = [
    // Warning-track ring (rust) under the grass ellipse, then the
    // dirt infield diamond (axis home→centre-field at +37°).
    { type: 'cylinder', r: 67, rz: 63, h: 0.3, y0: 0.02, dx: FC.x, dz: FC.z, flat: 0x9c5a40 },
    { type: 'cylinder', r: 62, rz: 58, h: 0.36, y0: 0.02, dx: FC.x, dz: FC.z, flat: 0x4e7d32 },
    { type: 'box', w: 50, d: 50, h: 0.14, y0: 0.36, dx: 10.1, dz: -15.5, rotY: -0.646, flat: 0xc2a06b },
  ];
  const seg = (a, b, h, d, w, phiDeg, flat) => {
    const phi = (phiDeg * Math.PI) / 180;
    // Ellipse tangent direction (map angle) -> authored rotY.
    const alphaT = Math.atan2(b * Math.cos(phi), -a * Math.sin(phi));
    parts.push({ type: 'box', w, d, h, dx: FC.x + a * Math.cos(phi), dz: FC.z - b * Math.sin(phi), rotY: -alphaT, flat });
  };
  // Main bowl: two stepped tiers wrapping home plate (west) and
  // both foul lines; phi is CCW from east in map space. The NE
  // outfield stays low, as on the real bowl.
  for (let phi = 95; phi <= 335; phi += 15) {
    seg(76, 64, 8.5, 13, 22, phi, 0xd6d0c2);
    seg(89, 76, 14, 13, 25, phi, 0xcac3b2);
  }
  // Outfield berm seating: one low tier.
  for (let phi = -30; phi <= 90; phi += 15) seg(82, 68, 5, 10, 23, phi, 0xd6d0c2);
  // The white scalloped shell canopy over the main stand behind
  // home (phi ≈ 196°): three flattened domes centred on the
  // mid-tier line so they roof the stands instead of hovering
  // over the outer wall, the middle shell a step higher.
  for (const [phi, y0] of [[178, 14], [196, 14.8], [214, 14]]) {
    const p = (phi * Math.PI) / 180;
    parts.push({ type: 'dome', rx: 15, rz: 10, h: 7, y0, dx: FC.x + 82 * Math.cos(p), dz: FC.z - 69 * Math.sin(p), flat: { color: 0xf4f1ea, roughness: 0.6, metalness: 0.05 } });
  }
  // Centre-field scoreboard on the berm.
  parts.push({ type: 'box', w: 18, d: 2.5, h: 9, y0: 5, dx: FC.x + 65.5, dz: FC.z - 40.9, rotY: -2.216, flat: 0x1c2733 });
  // Four light towers at the rim; the 30 m overall height is an
  // estimate from photographs (no published figure).
  for (const phi of [-40, 40, 150, 232]) {
    const p = (phi * Math.PI) / 180;
    const ex = 95 * Math.cos(p), nz = 82 * Math.sin(p);
    const alphaT = Math.atan2(82 * Math.cos(p), -95 * Math.sin(p));
    parts.push({ type: 'box', w: 1.8, d: 1.8, h: 30, dx: FC.x + ex, dz: FC.z - nz, flat: 0x8f979e });
    parts.push({ type: 'box', w: 8, d: 3, h: 3, y0: 27, dx: FC.x + ex, dz: FC.z - nz, rotY: -alphaT, flat: 0xd8dde2 });
  }
  return parts;
}

// Expo Dome 爭艷館 (issue #273): the former Chungshan Soccer
// Stadium (中山足球場, built 1989 over the 1923 圓山運動場), renamed
// Expo Dome for the 2010 Taipei International Flora Exposition, now
// an exhibition hall in Taipei Expo Park's Yuanshan Park area. Siting
// measured from Esri z18 satellite (0.541 m/px) via latLonToTile:
// the bowl is a rounded-rectangle/oval ~193 m E-W × ~204 m N-S,
// centre tile (-4415, -4048); the main hall's light-grey roof is
// ~73 × 137 m, centre ~14 m west of the bowl centre; the entrance
// canopy's white folded roof is ~158 × 45 m, centre ~128 m north
// of the bowl centre. The published 184 × 300 m figure (Wikipedia)
// does NOT match the satellite — the 300 m includes the plaza
// approach, not the bowl — so the satellite measurement governs.
// Heights are photo-based estimates (no published metric figure):
// the bowl rim sits just above the ~10 m tree canopy (rim 14 m),
// the single-storey hall is 10 m, and the folded canopy roof peaks
// at 17 m (eave 11 m + 6 m fold).
function expoDomeParts() {
  const parts = [
    // Main exhibition hall: light-grey flat roof, shrunk from the
    // measured 73 × 137 m to 68 × 118 m so its corners stay inside
    // the bowl's interior opening (the real hall's corners tuck
    // under the stands).
    { type: 'box', w: 68, d: 118, h: 10, dx: -10, dz: -4, flat: 0xb7c2b5 },
    // Courtyard: the tan open ground east of the hall, a flat slab
    // that slides under the stands at its east edge.
    { type: 'box', w: 40, d: 100, h: 0.3, y0: 0.02, dx: 38, dz: -4, flat: 0xc2a06b },
  ];
  const seg = (a, b, h, d, w, phiDeg, flat, y0 = 0) => {
    const phi = (phiDeg * Math.PI) / 180;
    // Ellipse tangent direction (map angle) -> authored rotY.
    const alphaT = Math.atan2(b * Math.cos(phi), -a * Math.sin(phi));
    parts.push({ type: 'box', w, d, h, y0, dx: a * Math.cos(phi), dz: -b * Math.sin(phi), rotY: -alphaT, flat });
  };
  // Bowl ring: two stepped tiers wrapping the full ellipse (the
  // real bowl is a complete ring — the grandstands wrap all four
  // sides), plus a thin railing band on the rim (the traditional
  // Chinese railing in the photos, white like the bowl).
  for (let phi = 0; phi < 360; phi += 15) {
    seg(82, 86, 7, 12, 22, phi, 0xe8e4da);
    seg(92, 98, 13, 12, 24, phi, 0xefece4);
    seg(96, 101, 1, 2.5, 24, phi, 0xf7f5ef, 13);
  }
  // Entrance canopy: six folded-roof ridges side by side along
  // E-W (rotY = π/2 turns each ridge to run N-S, slopes facing
  // E/W, giving the folded zigzag profile 11 → 17 → 11 … along
  // E-W), plus thin steel columns at the seven eave lines so
  // the roof does not float. Six folds (not four): the Esri
  // satellite shows ~6 fold bands across the 160 m roof, and
  // the narrower folds (26.7 m vs 40 m) steepen the slopes
  // 17° → 24°, so the folds read from above as alternating
  // light/dark bands like the satellite; alternate ridges
  // carry a slightly darker grey to reinforce the banding.
  // Ridges honour dx/dz and rotY here (issue #273: the
  // renderer + the #42 overlap audit were extended for
  // offset/rotated ridges — pre-#273 ridges all sit at the
  // anchor with rotY 0, so nothing else moves).
  const foldW = 160 / 6;
  for (let i = 0; i < 6; i++) {
    const dx = -64 + foldW * (i + 0.5);
    parts.push({ type: 'ridge', w: 46, d: foldW, h: 0, ridgeH: 6, y0: 11, dx, dz: -128, rotY: Math.PI / 2, flat: i % 2 === 0 ? 0xd8dde2 : 0xb0bac4 });
  }
  for (let i = 0; i <= 6; i++) {
    const dx = -64 + foldW * i;
    for (const dz of [-149, -106]) {
      parts.push({ type: 'box', w: 1.2, d: 1.2, h: 11, dx, dz, flat: 0x8f979e });
    }
  }
  return parts;
}

// Issue #326: 台北天文館 (Taipei Astronomical Museum) — the
// planetarium in Shilin (No. 363 Jihe Rd), opened 1996/1997, a
// 4-storey museum on a 1.8 ha site with Asia's biggest
// planetarium (325 seats, 180° screen). RE-SITED and REBUILT:
// #278 built the RING as the planetarium and the DRUM+SLAB as the
// NTSEC, but the user's 2026-11-06 report + Google 3D screenshots
// prove it is the other way round — the RING is the 科教館 (NTSEC,
// west) and the planetarium (east) is the rectangular exhibition
// block + dome. Re-measured from Esri z18 satellite (0.541 m/px)
// via latLonToTile; the measurement log is in ntsec326-evidence/
// (measure326.mjs, anchors326.json). The exhibition block is a
// ~85x40 m rectangle, long axis NW-SE at ~36 deg (rotY +0.62), 4
// storeys (~20 m, estimated). The signature is the 35 m dome
// (published diameter) on a 4.5 m drum = 22 m total — and it is
// WHITE (0xf4f1ea), not gold: the user's Google 3D screenshots show
// it white in both views (the Esri imagery is stale — the dome
// still shows yellow/gold there). A small white observatory dome
// (~10 m) sits beside it. The 85x40 size is the satellite fit: the
// block's measured diagonal is ~93 m, which matches an 85x40
// rectangle (94 m), not the 95x65 first estimate (115 m — that
// double-counted the forecourt). The whole group is shifted ~10 m
// SE (dx+8, dz+6) from the satellite-measured centre: the Jihe Rd
// / Meilun St junction sits only ~2 m from the block's NW edge at
// the measured spot, and a 12.8 m roadbed there clips the block
// unless the group sits ~10 m SE (issue #42 audit; the shift is
// inside the ~5 m measurement scatter plus the junction's own
// placement uncertainty). The site's drape is 2.57-3.13 m (group
// lift ~2.62 m at the anchor), so the block carries no skirt — the
// drape lift puts the group base at the local ground, and the
// block's south edge stays seated.
function planetariumParts() {
  const parts = [];
  // Exhibition block: 85x40 m, 4 storeys (~20 m, estimated), long
  // axis NW-SE (rotY +0.62). Shifted ~10 m SE (dx+8, dz+6) to clear
  // the Jihe Rd / Meilun St junction (see the header comment). Uses
  // the structure facade (prewar windows) — no flat override, so it
  // reads as a museum block with windows, not a blank white box.
  parts.push({ type: 'box', w: 85, d: 40, h: 20, dx: 8, dz: 6, rotY: 0.62 });
  // Big dome: 35 m sphere (published) on a 4.5 m drum. Top 4.5 +
  // 17.5 = 22 m. WHITE (the user's screenshots govern; Esri is
  // stale). The domes move with the block (whole building shifts as
  // a unit): dx-6, dz-33 = measured dx-14, dz-39 from the block
  // centre plus the +8/+6 shift. The drum is r=17, a plinth the
  // sphere overhangs.
  parts.push({ type: 'cylinder', r: 17, h: 4.5, dx: -6, dz: -33, flat: 0xf4f1ea });
  parts.push({
    type: 'dome', rx: 17.5, rz: 17.5, h: 17.5, y0: 4.5, dx: -6, dz: -33,
    flat: { color: 0xf4f1ea, roughness: 0.6, metalness: 0.05 },
  });
  // Small white observatory dome beside the big dome (measured
  // dx+3, dz-21 from the true block centre, plus the +8/+6 shift).
  parts.push({ type: 'cylinder', r: 5, h: 3, dx: 11, dz: -15, flat: 0xf4f1ea });
  parts.push({
    type: 'dome', rx: 5, rz: 5, h: 5, y0: 3, dx: 11, dz: -15,
    flat: { color: 0xf4f1ea, roughness: 0.6, metalness: 0.05 },
  });
  return parts;
}

// Issue #326: 科教館 (National Taiwan Science Education Center) —
// the science museum in Shilin (No. 189 Shishang Rd), moved to its
// current building in 2003. RE-SITED and REBUILT: #278 built the
// DRUM+SLAB as the NTSEC, but the user's 2026-11-06 report + Google
// 3D screenshots prove the RING is the NTSEC (west) and the drum+
// slab belonged to the planetarium's grounds (a separate beige
// complex east of the planetarium). Re-measured from Esri z18
// satellite (0.541 m/px) via latLonToTile; the measurement log is in
// ntsec326-evidence/ (measure326.mjs, anchors326.json). The form is
// a COMPLETE circular ring ~114 m across (outer r~57, wall ~12 m
// thick, centreline r~51), 4 storeys (~16 m), white, with a glass
// band at the top rim (the top 2 m), a long bar/slab running across
// it E-W slightly south of centre (~149x15 m, ~14 m tall, estimated,
// tilted ~6 deg), a glass atrium block in the centre (~49x49 m,
// ~14 m tall, estimated, ~15 m NORTH of the ring centre), and a
// cylindrical tower at the south-east (~22 m diameter, ~20 m tall,
// estimated). The ring is built as 24 tangent segments (the Expo
// Dome bowl pattern) — a COMPLETE circle, no omissions. The geodata
// road chords through the ring (士商路 straight chord, 基河路396巷
// drive, a 5 m service drive) are artefacts; the real roads curve
// around the building. The roadbeds are re-routed/cleared in the
// generation map (see build-generation-map.mjs, issue #326 rule),
// NOT by cutting the ring — the ring stays complete (issue #42
// audit). The site's drape is 0.00 everywhere, so no lift or skirt.
function ntsecParts() {
  const parts = [];
  // Ring wall: 24 tangent segments around r=51 (wall ~12 m thick),
  // leaving the courtyard (r < 45) open for the atrium block. The
  // segment math is the Expo Dome bowl's (ellipse tangent direction
  // -> authored rotY), with a = b = 51 for the circle. The white
  // wall is 14 m tall; the top 2 m is a glass band (a separate
  // segment on top, y0 14, h 2), so the ring reads 16 m total with
  // the glass rim the user's screenshots show.
  const seg = (phiDeg, w, d, h, y0, flat) => {
    const phi = (phiDeg * Math.PI) / 180;
    const alphaT = Math.atan2(51 * Math.cos(phi), -51 * Math.sin(phi));
    parts.push({
      type: 'box', w, d, h, y0,
      dx: 51 * Math.cos(phi), dz: -51 * Math.sin(phi), rotY: -alphaT, flat,
    });
  };
  for (let phi = 0; phi < 360; phi += 15) {
    seg(phi, 14, 12, 14, 0, 0xe8e4da);
    seg(phi, 14, 12, 2, 14, 0x2e4a5a);
  }
  // Long bar/slab across the ring (E-W, slightly south of centre).
  // ~149 m long, ~15 m wide, ~14 m tall (estimated), tilted ~6 deg
  // (east end south, rotY +0.09). It passes through the ring wall
  // on both sides (the real slab extends ~20 m beyond the ring) —
  // the bar and the ring intersect, which is real (the slab is
  // attached to / passes through the ring).
  parts.push({ type: 'box', w: 149, d: 15, h: 14, dx: 1, dz: 25, rotY: 0.09, flat: 0xe8e4da });
  // Glass atrium block in the centre (~49x49 m, ~14 m tall,
  // estimated), ~15 m NORTH of the ring centre (dx+3, dz-15). NOT
  // south-east as #278 placed it — the satellite puts it north.
  parts.push({
    type: 'box', w: 49, d: 49, h: 14, dx: 3, dz: -15,
    facade: { kind: 'curtain', glassTint: 0x2e4a5a, frameTint: 0x8a929a, windowWidth: 3, floorHeight: 4, litProbability: 0.3, warmth: 0.5, reflectivity: 0.9, seed: 57.472 },
  });
  // Cylindrical tower at the south-east (~22 m diameter, ~20 m tall,
  // estimated), a standalone cylinder ~16 m east of the ring wall.
  parts.push({ type: 'cylinder', r: 11, h: 20, dx: 84, dz: -4, flat: 0xd8d2c4 });
  return parts;
}

// Issue #278: 台北榮總 (Taipei Veterans General Hospital) — the
// Shipai hospital campus. Siting measured from the OSM footprints
// (tools/taipei/data/osm_heights.json) via latLonToTile; the
// measurement log is in specials278-evidence/ (ring2.py). The
// 中正樓 (Chung-cheng Building) OSM ring is a U: a north slab
// ~164 × 30 m (the 24-storey tower, published height 112 m) with a
// west leg ~26 × 117 m and an east leg ~21 × 104 m; the tower is
// modelled as a 104 m slab + an 8 m stepped crown = 112 m. The
// other modelled masses are the 思源樓 (Shih-yuan Building, bent
// slab, 12 floors ≈ 40 m) and the east ward block (11 floors ≈
// 38 m). The outpatient podium is omitted (see vghParts). Main
// buildings only — not every ward block. Drape is 0 across the
// whole campus.
//
// The Chung-cheng U is modelled NARROWER than the OSM ring (130 m
// instead of 164 m, legs moved inward to the slab's ends): the
// geodata draws the campus's internal service drives as straight
// lines that cut through the OSM footprints — a north-south drive
// at x ≈ -4600 and another at x ≈ -4455 bracket a 139 m clear gap,
// so the 164 m U cannot fit clear of them, and the same drives run
// along the legs. The real drives run between the buildings; the
// straight geodata lines are an artefact. The U keeps its form
// (tower + crown + two legs) at a reduced width (issue #42 audit).
// The outpatient podium is shifted 30 m south for the same reason
// (a west-east service drive runs through its OSM spot).
function vghParts() {
  return [
    // Chung-cheng tower slab (north slab of the U), 104 m.
    // Narrowed 164 -> 130 m to fit the clear gap between the two
    // north-south service drives (x ≈ -4600 and x ≈ -4455), and
    // shifted 5 m north (dz 27 -> 22) to clear the east-west service
    // drive that runs along its south face (the tower's entrance
    // drive; the real drive sits against the face, the model sets
    // the slab back so the footprint clears the roadbed).
    { type: 'box', w: 130, d: 30, h: 104, dx: -4, dz: 22 },
    // Stepped crown on the tower: 104 + 8 = 112 m (published).
    { type: 'box', w: 60, d: 20, h: 8, y0: 104, dx: -4, dz: 22, flat: 0xd8d2c4 },
    // West leg of the U (south from the tower's west end). Moved
    // east (dx -76 -> -56) to the narrowed slab's west end, clear
    // of the x ≈ -4600 service drive.
    { type: 'box', w: 26, d: 117, h: 40, dx: -56, dz: -42.5 },
    // East leg of the U (south from the tower's east end). Moved
    // west (dx +64.5 -> +50) to the narrowed slab's east end, clear
    // of the x ≈ -4448 service drive.
    { type: 'box', w: 21, d: 104, h: 40, dx: 50, dz: -31 },
    // Shih-yuan Building: a bent slab, two boxes.
    { type: 'box', w: 80, d: 70, h: 40, dx: -130, dz: -125, rotY: -0.35 },
    { type: 'box', w: 55, d: 40, h: 40, dx: -160, dz: -85, rotY: 0.45 },
    // The outpatient podium (68 x 33 m, 4 floors, south of the
    // tower) is OMITTED: the geodata draws two parallel east-west
    // service drives 23 m apart across its OSM spot (z ≈ -9778 and
    // z ≈ -9801), leaving no 33 m deep slot for it clear of the
    // roadbeds, and moving it north puts it on the tower legs while
    // moving it south puts it on the southern drive. The real drives
    // run around the podium; the straight geodata lines bracket it.
    // East ward block.
    { type: 'box', w: 85, d: 55, h: 38, dx: 125, dz: -19.5 },
  ];
}

const LANDMARK_STRUCTURES = [
  {
    // 272 m, 48F, completed 2018 (Wikipedia / CTBUH). Dark tapered
    // shaft over the 7-storey Breeze Nan Shan mall podium, topped by
    // the sloped diamond crown — modelled as a ridge roof.
    // 微風南山 Breeze Nan Shan is NOT a separate structure: it is
    // this complex's podium department store, so the podium mass
    // below is its representation.
    // Position/footprint corrected in issue #42 from the OSM
    // building outlines (ways 383731054 南山廣場 + 513491894
    // 微風南山): the published coordinate is the complex's west
    // entrance, and the original single 150×105 podium box reached
    // ~44 m south across 松廉路. The podium is now three boxes on
    // the real outlines, kept west of the 松壽路20巷 ribbon that
    // clips the outline's NE notch; the axis sits under the tower
    // (z18 satellite: the dark slab stands centre-complex).
    id: 'taipei-nan-shan-plaza', name: 'Taipei Nan Shan Plaza', nameZh: '臺北南山廣場',
    lat: 25.0344, lon: 121.566982, realHeight: 272, color: 0x2c3540,
    site: { w: 242, d: 64, dx: -5, dz: -1 },
    // Issue #298 (2026-11-08, user re-open: "just black skyscraper
    // look mundane"): the #283 rework read the crown feature but the
    // MASS still read as a black slab — the shaft's fine dark grid
    // vanishes at distance, the crown was one flat pale box, and the
    // podium was three dark boxes with no terrace read. The night
    // render (breeze298-evidence/refs/ref-nanshan-night.png) shows
    // the real building's three signatures: (1) strong verticals —
    // a pale fin down the SE corner edge and warm glowing strips at
    // the tower's front corners; (2) a LIT louvered crown — a warm
    // vertical-louver band under a flat cap, not a solid pale box;
    // (3) a stepped podium — white terrace bands with planting on
    // the south face and the red Breeze sign on the top band. The
    // daytime street photo (refs/ref-nanshan-day.jpg) adds the fourth:
    // a dark screened rooftop box over the west podium. All four are
    // built below as geometry. Terrace slabs project 2 m south of
    // the podium face where clearance allows (measured: 3.75 m worst
    // at x=100 on the west face, 14 m on the centre face) and STOP
    // either side of the 松壽路20巷 notch (roadbed touches the face
    // at x≈260 — no slab spans x 245..275). The screened box sits
    // flush with the west podium's south face, not cantilevered:
    // the real box cantilevers ~5 m over the lower base, which the
    // 3.75 m service-road clearance does not allow (disclosed).
    facade: { kind: 'curtain', glassTint: 0x1b2836, frameTint: 0x8a97a3, windowWidth: 3.0, floorHeight: 4.2, litProbability: 0.40, warmth: 0.65, reflectivity: 0.92, seed: 57.11 },
    sign: { text: 'Breeze', w: 30, h: 5, y: 31, dx: 20, dz: 28.4, bg: '#ece5d3', fg: '#c8372d', accent: '#c8372d' },
    parts: [
      { type: 'box', w: 108, d: 54, h: 30, dx: -77, dz: 1, facade: { kind: 'curtain', glassTint: 0x2a3745, frameTint: 0x59636e, windowWidth: 3.2, floorHeight: 3.6, litProbability: 0.42, warmth: 0.6, reflectivity: 0.9, seed: 57.12 } },
      { type: 'box', w: 66, d: 58, h: 34, dx: 20, dz: -1, facade: { kind: 'curtain', glassTint: 0x2a3745, frameTint: 0x59636e, windowWidth: 3.2, floorHeight: 3.6, litProbability: 0.42, warmth: 0.6, reflectivity: 0.9, seed: 57.12 } },
      { type: 'box', w: 48, d: 38, h: 34, dx: 90, dz: 8, facade: { kind: 'curtain', glassTint: 0x2a3745, frameTint: 0x59636e, windowWidth: 3.2, floorHeight: 3.6, litProbability: 0.42, warmth: 0.6, reflectivity: 0.9, seed: 57.12 } },
      // Mall entrance canopy + colonnade on the main podium's south face.
      { type: 'box', w: 40, d: 4, h: 1, y0: 8, dx: 20, dz: 30, flat: 0x2c3540 },
      { type: 'cylinder', r: 0.6, h: 8, dx: 4, dz: 31, flat: 0x6d7885 },
      { type: 'cylinder', r: 0.6, h: 8, dx: 14, dz: 31, flat: 0x6d7885 },
      { type: 'cylinder', r: 0.6, h: 8, dx: 26, dz: 31, flat: 0x6d7885 },
      { type: 'cylinder', r: 0.6, h: 8, dx: 36, dz: 31, flat: 0x6d7885 },
      // Podium roof parapet, south + east edges.
      { type: 'box', w: 66, d: 1, h: 1.5, y0: 34, dx: 20, dz: 27.5, flat: 0x2c3540 },
      { type: 'box', w: 1, d: 58, h: 1.5, y0: 34, dx: 52.5, dz: -1, flat: 0x2c3540 },
      // #298: stepped podium terraces on the south face — white
      // bands + planted shrub rows, three levels (y0 10/18/26),
      // projecting 2 m south of the face. Two runs: west+centre
      // (x 107.5..245) and east (x 275..310) — nothing spans the
      // 松壽路20巷 notch at x 245..275. Shrub rows sit on each slab's
      // outer edge; three small trees on the top west terrace.
      { type: 'box', w: 137.5, d: 2, h: 1.2, y0: 10, dx: -23.75, dz: 29, flat: 0xe8e2d4 },
      { type: 'box', w: 130, d: 2, h: 1.2, y0: 18, dx: -23.75, dz: 29, flat: 0xe8e2d4 },
      { type: 'box', w: 122, d: 2, h: 1.2, y0: 26, dx: -23.75, dz: 29, flat: 0xe8e2d4 },
      { type: 'box', w: 35, d: 2, h: 1.2, y0: 10, dx: 92.5, dz: 28, flat: 0xe8e2d4 },
      { type: 'box', w: 35, d: 2, h: 1.2, y0: 18, dx: 92.5, dz: 28, flat: 0xe8e2d4 },
      { type: 'box', w: 35, d: 2, h: 1.2, y0: 26, dx: 92.5, dz: 28, flat: 0xe8e2d4 },
      { type: 'box', w: 131.5, d: 0.8, h: 1, y0: 11.2, dx: -23.75, dz: 29.6, flat: 0x4a7038 },
      { type: 'box', w: 124, d: 0.8, h: 1, y0: 19.2, dx: -23.75, dz: 29.6, flat: 0x4a7038 },
      { type: 'box', w: 116, d: 0.8, h: 1, y0: 27.2, dx: -23.75, dz: 29.6, flat: 0x4a7038 },
      { type: 'box', w: 29, d: 0.8, h: 1, y0: 11.2, dx: 92.5, dz: 28.6, flat: 0x4a7038 },
      { type: 'box', w: 29, d: 0.8, h: 1, y0: 19.2, dx: 92.5, dz: 28.6, flat: 0x4a7038 },
      { type: 'box', w: 29, d: 0.8, h: 1, y0: 27.2, dx: 92.5, dz: 28.6, flat: 0x4a7038 },
      { type: 'dome', rx: 1.6, rz: 1.6, h: 2.2, y0: 27.2, dx: -60, dz: 29.4, flat: 0x4a7038 },
      { type: 'dome', rx: 1.6, rz: 1.6, h: 2.2, y0: 27.2, dx: -24, dz: 29.4, flat: 0x4a7038 },
      { type: 'dome', rx: 1.6, rz: 1.6, h: 2.2, y0: 27.2, dx: 12, dz: 29.4, flat: 0x4a7038 },
      // #298: dark screened rooftop box over the west podium (the
      // daytime photo's big dark box) + pale coping + south-face
      // mullion strips suggesting the screen. Flush with the west
      // podium's south face (dz 28); the real cantilever is not
      // modelled — see the header comment.
      { type: 'box', w: 96, d: 44, h: 10, y0: 30, dx: -77, dz: 6, flat: 0x3a3f45 },
      { type: 'box', w: 96, d: 44, h: 0.8, y0: 40, dx: -77, dz: 6, flat: 0x9fb4a6 },
      { type: 'box', w: 1, d: 0.6, h: 10, y0: 30, dx: -110, dz: 28.2, flat: 0x6d7885 },
      { type: 'box', w: 1, d: 0.6, h: 10, y0: 30, dx: -88, dz: 28.2, flat: 0x6d7885 },
      { type: 'box', w: 1, d: 0.6, h: 10, y0: 30, dx: -66, dz: 28.2, flat: 0x6d7885 },
      { type: 'box', w: 1, d: 0.6, h: 10, y0: 30, dx: -44, dz: 28.2, flat: 0x6d7885 },
      { type: 'frustum', wB: 52, dB: 40, wT: 47, dT: 36, h: 208, y0: 34 },
      // #298: shaft corner fins — the photo's signature verticals.
      // The shaft tapers 52x40 -> 47x36 over y 34..242, so each
      // 52 m segment sits at its midpoint's interpolated corner
      // (Fubon-truss precedent): halfW 25.69/25.06/24.44/23.81,
      // halfD 19.75/19.25/18.75/18.25. South corners warm (the night
      // render's glowing edge strips); north corners pale silver.
      { type: 'box', w: 1.4, d: 1.4, h: 52, y0: 34, dx: 25.69, dz: 19.75, flat: 0xffe1a6 },
      { type: 'box', w: 1.4, d: 1.4, h: 52, y0: 86, dx: 25.06, dz: 19.25, flat: 0xffe1a6 },
      { type: 'box', w: 1.4, d: 1.4, h: 52, y0: 138, dx: 24.44, dz: 18.75, flat: 0xffe1a6 },
      { type: 'box', w: 1.4, d: 1.4, h: 52, y0: 190, dx: 23.81, dz: 18.25, flat: 0xffe1a6 },
      { type: 'box', w: 1.4, d: 1.4, h: 52, y0: 34, dx: -25.69, dz: 19.75, flat: 0xffe1a6 },
      { type: 'box', w: 1.4, d: 1.4, h: 52, y0: 86, dx: -25.06, dz: 19.25, flat: 0xffe1a6 },
      { type: 'box', w: 1.4, d: 1.4, h: 52, y0: 138, dx: -24.44, dz: 18.75, flat: 0xffe1a6 },
      { type: 'box', w: 1.4, d: 1.4, h: 52, y0: 190, dx: -23.81, dz: 18.25, flat: 0xffe1a6 },
      { type: 'box', w: 1.4, d: 1.4, h: 52, y0: 34, dx: 25.69, dz: -19.75, flat: 0xd8dde2 },
      { type: 'box', w: 1.4, d: 1.4, h: 52, y0: 86, dx: 25.06, dz: -19.25, flat: 0xd8dde2 },
      { type: 'box', w: 1.4, d: 1.4, h: 52, y0: 138, dx: 24.44, dz: -18.75, flat: 0xd8dde2 },
      { type: 'box', w: 1.4, d: 1.4, h: 52, y0: 190, dx: 23.81, dz: -18.25, flat: 0xd8dde2 },
      { type: 'box', w: 1.4, d: 1.4, h: 52, y0: 34, dx: -25.69, dz: -19.75, flat: 0xd8dde2 },
      { type: 'box', w: 1.4, d: 1.4, h: 52, y0: 86, dx: -25.06, dz: -19.25, flat: 0xd8dde2 },
      { type: 'box', w: 1.4, d: 1.4, h: 52, y0: 138, dx: -24.44, dz: -18.75, flat: 0xd8dde2 },
      { type: 'box', w: 1.4, d: 1.4, h: 52, y0: 190, dx: -23.81, dz: -18.25, flat: 0xd8dde2 },
      // #298: louvered crown — the solid pale box is replaced by a
      // lighter-glass core (curtain, warm-lit, wide bays) with 12
      // proud warm louver fins around it, a flat pale cap on top
      // (tops at exactly 272) and the thin SE corner fin kept.
      { type: 'box', w: 42, d: 31, h: 26, y0: 242, facade: { kind: 'curtain', glassTint: 0x3a4a58, frameTint: 0xd8dde2, windowWidth: 3.0, floorHeight: 4.2, litProbability: 0.5, warmth: 0.8, reflectivity: 0.9, seed: 57.15 } },
      { type: 'box', w: 1.5, d: 0.8, h: 26, y0: 242, dx: -15.75, dz: 16.2, flat: 0xffe1a6 },
      { type: 'box', w: 1.5, d: 0.8, h: 26, y0: 242, dx: -5.25, dz: 16.2, flat: 0xffe1a6 },
      { type: 'box', w: 1.5, d: 0.8, h: 26, y0: 242, dx: 5.25, dz: 16.2, flat: 0xffe1a6 },
      { type: 'box', w: 1.5, d: 0.8, h: 26, y0: 242, dx: 15.75, dz: 16.2, flat: 0xffe1a6 },
      { type: 'box', w: 1.5, d: 0.8, h: 26, y0: 242, dx: -15.75, dz: -16.2, flat: 0xffe1a6 },
      { type: 'box', w: 1.5, d: 0.8, h: 26, y0: 242, dx: -5.25, dz: -16.2, flat: 0xffe1a6 },
      { type: 'box', w: 1.5, d: 0.8, h: 26, y0: 242, dx: 5.25, dz: -16.2, flat: 0xffe1a6 },
      { type: 'box', w: 1.5, d: 0.8, h: 26, y0: 242, dx: 15.75, dz: -16.2, flat: 0xffe1a6 },
      { type: 'box', w: 0.8, d: 1.5, h: 26, y0: 242, dx: 21.7, dz: -7.75, flat: 0xffe1a6 },
      { type: 'box', w: 0.8, d: 1.5, h: 26, y0: 242, dx: 21.7, dz: 7.75, flat: 0xffe1a6 },
      { type: 'box', w: 0.8, d: 1.5, h: 26, y0: 242, dx: -21.7, dz: -7.75, flat: 0xffe1a6 },
      { type: 'box', w: 0.8, d: 1.5, h: 26, y0: 242, dx: -21.7, dz: 7.75, flat: 0xffe1a6 },
      { type: 'box', w: 46, d: 35, h: 4, y0: 268, flat: 0x9fb4a6 },
      { type: 'box', w: 2, d: 2, h: 30, y0: 242, dx: 21, dz: 16, flat: 0x2c3540 },
    ],
    farParts: [
      { type: 'box', w: 108, d: 54, h: 30, dx: -77, dz: 1 },
      { type: 'box', w: 66, d: 58, h: 34, dx: 20, dz: -1 },
      { type: 'box', w: 48, d: 38, h: 34, dx: 90, dz: 8 },
      // #298: top terrace band + rooftop screened box, far read.
      { type: 'box', w: 122, d: 2, h: 1.2, y0: 26, dx: -23.75, dz: 29, flat: 0xe8e2d4 },
      { type: 'box', w: 96, d: 44, h: 10, y0: 30, dx: -77, dz: 6, flat: 0x3a3f45 },
      { type: 'frustum', wB: 52, dB: 40, wT: 47, dT: 36, h: 208, y0: 34 },
      { type: 'box', w: 42, d: 31, h: 26, y0: 242 },
      { type: 'box', w: 46, d: 35, h: 4, y0: 268 },
      { type: 'box', w: 2, d: 2, h: 30, y0: 242, dx: 21, dz: 16 },
    ],
  },
  {
    // 280 m, 56F (CTBUH). Topped out and fully clad — CTBUH lists it
    // Completed (2025); the two Hyatt hotels inside are not yet open.
    // ACPV (architect): a green "bamboo shoot" — pleated shaft that
    // narrows gently all the way up to a slanted shoot-tip cut.
    // Footprint corrected in issue #42 from the OSM outline (way
    // 1339580862): the real plan is a narrow 41.6 × 92.4 m slab, so
    // the podium is that slab (not the original 96 × 72 box, which
    // spilled across 松智路15巷) and the shoot's frustums run long
    // in z to match; the east faces stay inside the outline, clear
    // of the construction-road ribbon hugging its east edge.
    id: 'the-sky-taipei', name: 'The Sky Taipei', nameZh: '台北天空塔',
    lat: 25.036458, lon: 121.566047, realHeight: 280, color: 0x5d7a6c,
    site: { w: 44, d: 96, dx: 0, dz: -2 },
    // Issue #283 (2026-10-30): the design render
    // (xinyi283-evidence/refs/ref-skyscraper.jpg) shows the pleated
    // sage-green slab under a slanted shoot-tip cut, on a low dark
    // banded podium. The tip gains a thin fin on its high (-x) edge
    // and the podium an entrance canopy + roof band; the pleats stay
    // the curtain factory's narrow bays (windowWidth must stay ≥ 2
    // per the facades test).
    facade: { kind: 'curtain', glassTint: 0x51665c, frameTint: 0x9fb4a6, windowWidth: 2.2, floorHeight: 4.6, litProbability: 0.3, warmth: 0.5, reflectivity: 0.94, seed: 57.13 },
    parts: [
      // Podium stops at the construction-road ribbon along the
      // outline's north edge (issue #42 audit: the ribbon's south
      // edge reaches z ≈ -424 in tile coords).
      { type: 'box', w: 37, d: 78, h: 22, dz: 4 },
      // Podium entrance canopy + colonnade on the south face.
      { type: 'box', w: 30, d: 4, h: 1, y0: 7, dz: 44, flat: 0x3a4440 },
      { type: 'cylinder', r: 0.6, h: 7, dx: -10, dz: 45, flat: 0x9fb4a6 },
      { type: 'cylinder', r: 0.6, h: 7, dx: 0, dz: 45, flat: 0x9fb4a6 },
      { type: 'cylinder', r: 0.6, h: 7, dx: 10, dz: 45, flat: 0x9fb4a6 },
      // Podium roof band, south edge.
      { type: 'box', w: 37, d: 1, h: 1.5, y0: 20, dz: 42.5, flat: 0x3a4440 },
      { type: 'frustum', wB: 35, dB: 47, wT: 31, dT: 42, h: 120, y0: 22 },
      { type: 'frustum', wB: 31, dB: 42, wT: 27, dT: 37, h: 118, y0: 142 },
      { type: 'frustum', wB: 27, dB: 37, wT: 25, dT: 35, h: 20, y0: 260, topDropX: 14 },
      // Thin fin on the tip's high (-x) edge.
      { type: 'box', w: 2, d: 20, h: 6, y0: 274, dx: -11, flat: 0x51665c },
    ],
    farParts: [
      { type: 'box', w: 37, d: 78, h: 22, dz: 4 },
      { type: 'frustum', wB: 35, dB: 47, wT: 31, dT: 42, h: 120, y0: 22 },
      { type: 'frustum', wB: 31, dB: 42, wT: 27, dT: 37, h: 118, y0: 142 },
      { type: 'frustum', wB: 27, dB: 37, wT: 25, dT: 35, h: 20, y0: 260, topDropX: 14 },
    ],
  },
  {
    // 266.3 m, 56F, completed 2022 (Wikipedia / Fubon). Renzo
    // Piano's crystalline shard: a square shaft with cut-back notch
    // corners (the exposed perimeter bracing lives in the notch —
    // facade territory, not massing) tapering steadily to a slanted
    // top; the low Fubon Art Museum block stands east of the tower.
    // Position corrected in issue #42: the batch-1 coordinate stood
    // ~72 m NW of the tower, ON 松高路 — the axis is now the OSM
    // tower footprint's centroid (way 1010525370 富邦信義A25總部,
    // 45.8 × 44.1 m), and the east blocks are the real annex (way
    // 1131522119) and museum (way 1131522120 富邦美術館) outlines.
    id: 'fubon-xinyi-a25', name: 'Fubon Xinyi A25', nameZh: '富邦信義A25',
    lat: 25.039629, lon: 121.570578, realHeight: 266.3, color: 0x8fa5b5,
    site: { w: 120, d: 74, dx: 36, dz: 14 },
    // Issue #283 (2026-10-30): the street photo
    // (xinyi283-evidence/refs/ref-fubon-a25.jpg) shows the shard's
    // signature — a full-height exposed diagonal-brace truss down one
    // corner, under a slanted glass top. The truss is 5 stacked dark
    // strips hugging the SE corner (one per 50 m, each at the
    // corner's interpolated position as the shaft tapers 43 → 32)
    // with one pale cross-bar per segment. True diagonals need a
    // pitched primitive the registry does not have — the recessed
    // dark channel + pale rungs suggest the truss (disclosed).
    facade: { kind: 'prewar', stoneColor: 0xb9bdc2, trimColor: 0x8f959c, windowGlassColor: 0x27384a, windowWidth: 3.0, floorHeight: 4.4, litProbability: 0.3, warmth: 0.55, seed: 57.14 },
    parts: [
      { type: 'box', w: 47, d: 16, h: 12, dx: 51, dz: 8 },
      { type: 'box', w: 56, d: 21, h: 15, dx: 66, dz: 38 },
      { type: 'frustum', wB: 43, dB: 43, wT: 32, dT: 32, h: 250 },
      { type: 'frustum', wB: 32, dB: 32, wT: 30, dT: 30, h: 16.3, y0: 250, topDropX: 10 },
      // Corner brace truss: dark strips + pale rungs, SE corner.
      { type: 'box', w: 2.5, d: 1.2, h: 50, y0: 0, dx: 20.95, dz: 20.95, rotY: Math.PI / 4, flat: 0x2a3138 },
      { type: 'box', w: 3.5, d: 0.6, h: 0.8, y0: 25, dx: 20.95, dz: 20.95, rotY: Math.PI / 4, flat: 0xc8ccd0 },
      { type: 'box', w: 2.5, d: 1.2, h: 50, y0: 50, dx: 19.85, dz: 19.85, rotY: Math.PI / 4, flat: 0x2a3138 },
      { type: 'box', w: 3.5, d: 0.6, h: 0.8, y0: 75, dx: 19.85, dz: 19.85, rotY: Math.PI / 4, flat: 0xc8ccd0 },
      { type: 'box', w: 2.5, d: 1.2, h: 50, y0: 100, dx: 18.75, dz: 18.75, rotY: Math.PI / 4, flat: 0x2a3138 },
      { type: 'box', w: 3.5, d: 0.6, h: 0.8, y0: 125, dx: 18.75, dz: 18.75, rotY: Math.PI / 4, flat: 0xc8ccd0 },
      { type: 'box', w: 2.5, d: 1.2, h: 50, y0: 150, dx: 17.65, dz: 17.65, rotY: Math.PI / 4, flat: 0x2a3138 },
      { type: 'box', w: 3.5, d: 0.6, h: 0.8, y0: 175, dx: 17.65, dz: 17.65, rotY: Math.PI / 4, flat: 0xc8ccd0 },
      { type: 'box', w: 2.5, d: 1.2, h: 50, y0: 200, dx: 16.55, dz: 16.55, rotY: Math.PI / 4, flat: 0x2a3138 },
      { type: 'box', w: 3.5, d: 0.6, h: 0.8, y0: 225, dx: 16.55, dz: 16.55, rotY: Math.PI / 4, flat: 0xc8ccd0 },
      // Museum-block entrance canopy + colonnade (south face).
      { type: 'box', w: 24, d: 3, h: 1, y0: 6, dx: 66, dz: 49.5, flat: 0x8f959c },
      { type: 'cylinder', r: 0.5, h: 6, dx: 58, dz: 50.5, flat: 0x8f959c },
      { type: 'cylinder', r: 0.5, h: 6, dx: 74, dz: 50.5, flat: 0x8f959c },
      // Annex roof band, south edge.
      { type: 'box', w: 47, d: 1, h: 1, y0: 11, dx: 51, dz: 15.5, flat: 0x8f959c },
      // Thin fin on the slanted top's high (-x) edge.
      { type: 'box', w: 2, d: 8, h: 4, y0: 262.3, dx: -13, flat: 0x8fa5b5 },
    ],
    farParts: [
      { type: 'box', w: 47, d: 16, h: 12, dx: 51, dz: 8 },
      { type: 'box', w: 56, d: 21, h: 15, dx: 66, dz: 38 },
      { type: 'frustum', wB: 43, dB: 43, wT: 32, dT: 32, h: 250 },
      { type: 'frustum', wB: 32, dB: 32, wT: 30, dT: 30, h: 16.3, y0: 250, topDropX: 10 },
    ],
  },
  {
    // 212 m, 46F, completed 2015 (Wikipedia / CTBUH). The massing
    // is TWO combined rectangular slabs — a taller main slab and a
    // stepped, slightly shorter secondary slab joined along the
    // top section — on a wide, low, curved-front mall podium (the
    // user's reference photo, 2026-10-24; this replaces the earlier
    // massing, a single slab under a four-step staircase crown,
    // which the photo contradicts). 微風信義 Breeze Xinyi is NOT a
    // separate structure: it is the department store inside this
    // tower (忠孝東路五段68號 — the podium, B2–4F, plus the
    // restaurants at 45–47F), so the podium mass below is its
    // representation (the Breeze Nan Shan precedent above).
    // Position is issue #42's re-pin to the OSM outline (way
    // 378443967 國泰置地廣場, 122.3 × 78.8 m → tile (186.2,
    // −829.5)); the podium takes the outline's own ellipse — the
    // curved south front — pulled in slightly at the SW corner,
    // clear of the service drive that notches that corner (the
    // issue #42/#43 audits: min clearance 3.0 m, overlap 0).
    id: 'cathay-landmark', name: 'Cathay Landmark', nameZh: '國泰置地廣場',
    lat: 25.040488, lon: 121.566845, realHeight: 212, color: 0x51606e,
    site: { w: 126, d: 82, dx: 0, dz: 0 },
    // Issue #283 (2026-10-30): the two slabs keep their combined
    // massing but gain setback crown caps (the boxes shorten by the
    // cap height, tops stay 212 / 194 — the batch-3 test's slab-top
    // computation is updated with a written reason), and the curved
    // podium gains an entrance arcade: cylinder columns + a thin
    // canopy on its south front. No new boxes (the batch-3 test
    // counts exactly 2 box slabs) — the caps ARE boxes, not
    // frustums: the renderer centres every frustum/ridge on the
    // landmark pin (js/taipei-buildings.js, createTaipeiLandmark-
    // Towers), so a frustum cap would render over the pin instead
    // of over its offset slab — and the #42 audit reads frustums
    // pin-centred too, so the W cap as a frustum overlapped roads
    // by 14 m². A box cap sits exactly over its slab.
    facade: { kind: 'curtain', glassTint: 0x20384e, frameTint: 0xa8b2ba, windowWidth: 2.4, floorHeight: 4.2, litProbability: 0.33, warmth: 0.55, reflectivity: 0.93, seed: 57.15 },
    sign: { text: 'Breeze', w: 44, h: 6, y: 14, dx: 4, dz: 39.9, bg: '#22262c', fg: '#ece5d3', accent: '#c8372d' },
    parts: [
      { type: 'cylinder', r: 58.5, rz: 38.5, h: 26, dx: 4, dz: 1, facade: { kind: 'curtain', glassTint: 0x2c3e50, frameTint: 0x7e8894, windowWidth: 4.6, floorHeight: 3.6, litProbability: 0.45, warmth: 0.6, reflectivity: 0.9, seed: 57.16 } },
      // Podium entrance arcade: columns + canopy, south front.
      { type: 'cylinder', r: 0.7, h: 8, dx: -14, dz: 39.5, flat: 0x7e8894 },
      { type: 'cylinder', r: 0.7, h: 8, dx: 4, dz: 39.5, flat: 0x7e8894 },
      { type: 'cylinder', r: 0.7, h: 8, dx: 22, dz: 39.5, flat: 0x7e8894 },
      { type: 'box', w: 44, d: 4, h: 1, y0: 8, dx: 4, dz: 38, flat: 0x2c3e50 },
      { type: 'box', w: 32, d: 34, h: 178, y0: 26, dx: -11, dz: 6 },
      { type: 'box', w: 28, d: 30, h: 8, y0: 204, dx: -11, dz: 6 },
      { type: 'box', w: 22, d: 34, h: 160, y0: 26, dx: 16, dz: 6 },
      { type: 'box', w: 19, d: 30, h: 8, y0: 186, dx: 16, dz: 6 },
    ],
    farParts: [
      { type: 'cylinder', r: 58.5, rz: 38.5, h: 26, dx: 4, dz: 1 },
      { type: 'box', w: 32, d: 34, h: 178, y0: 26, dx: -11, dz: 6 },
      { type: 'box', w: 28, d: 30, h: 8, y0: 204, dx: -11, dz: 6 },
      { type: 'box', w: 22, d: 34, h: 160, y0: 26, dx: 16, dz: 6 },
      { type: 'box', w: 19, d: 30, h: 8, y0: 186, dx: 16, dz: 6 },
    ],
  },
  {
    // 154 m, 30F, completed 2004 (Wikipedia / CTBUH). Stone-clad
    // slab over the Eslite Xinyi podium, signed by its open pergola
    // crown: two side fins and the beams spanning between them —
    // the "grille" silhouette over the roof.
    // Footprint corrected in issue #42 to the OSM outline (way
    // 228938184 統一國際大樓, 108.8 × 59.1 m): the batch-1 podium
    // (128 × 82) overshot the real outline on every side.
    id: 'uni-president-international-tower', name: 'Uni-President International Tower', nameZh: '統一國際大樓',
    lat: 25.039709, lon: 121.565405, realHeight: 154, color: 0x9a958c,
    site: { w: 112, d: 62, dx: 0, dz: 0 },
    // Issue #283 (2026-10-30): the pergola crown was already
    // geometric; the rework adds the ground-floor arcade (columns +
    // canopy on the podium's south front), vertical ribs on the slab,
    // and 2 more pergola cross-beams (3 → 5, top stays 154).
    facade: { kind: 'prewar', stoneColor: 0xb3a78d, trimColor: 0x8d8271, windowGlassColor: 0x2a3542, windowWidth: 2.8, floorHeight: 4.8, litProbability: 0.3, warmth: 0.62, seed: 57.17 },
    parts: [
      // Main slab + a mid-height east strip: the bus-station drives
      // east of the tower notch the outline's NE and SE corners
      // (issue #42 audit), so no single box fits the outline.
      { type: 'box', w: 92, d: 57, h: 30, dx: -7 },
      { type: 'box', w: 12, d: 30, h: 30, dx: 45, dz: -7 },
      // Podium arcade: canopy + colonnade, south front.
      { type: 'box', w: 50, d: 4, h: 1, y0: 8, dx: -7, dz: 30, flat: 0x8d8271 },
      { type: 'cylinder', r: 0.6, h: 8, dx: -27, dz: 31, flat: 0x8d8271 },
      { type: 'cylinder', r: 0.6, h: 8, dx: -14, dz: 31, flat: 0x8d8271 },
      { type: 'cylinder', r: 0.6, h: 8, dx: -1, dz: 31, flat: 0x8d8271 },
      { type: 'cylinder', r: 0.6, h: 8, dx: 12, dz: 31, flat: 0x8d8271 },
      { type: 'box', w: 60, d: 40, h: 114, y0: 30 },
      // Slab ribs, south face.
      { type: 'box', w: 1.5, d: 1, h: 114, y0: 30, dx: -24, dz: 20.5, flat: 0x8d8271 },
      { type: 'box', w: 1.5, d: 1, h: 114, y0: 30, dx: -12, dz: 20.5, flat: 0x8d8271 },
      { type: 'box', w: 1.5, d: 1, h: 114, y0: 30, dx: 0, dz: 20.5, flat: 0x8d8271 },
      { type: 'box', w: 1.5, d: 1, h: 114, y0: 30, dx: 12, dz: 20.5, flat: 0x8d8271 },
      { type: 'box', w: 1.5, d: 1, h: 114, y0: 30, dx: 24, dz: 20.5, flat: 0x8d8271 },
      { type: 'box', w: 2.5, d: 40, h: 10, y0: 144, dx: -28.75, flat: 0x9a8f7a },
      { type: 'box', w: 2.5, d: 40, h: 10, y0: 144, dx: 28.75, flat: 0x9a8f7a },
      { type: 'box', w: 60, d: 3, h: 2, y0: 152, dz: -14, flat: 0x9a8f7a },
      { type: 'box', w: 60, d: 3, h: 2, y0: 152, dz: -7, flat: 0x9a8f7a },
      { type: 'box', w: 60, d: 3, h: 2, y0: 152, dz: 0, flat: 0x9a8f7a },
      { type: 'box', w: 60, d: 3, h: 2, y0: 152, dz: 7, flat: 0x9a8f7a },
      { type: 'box', w: 60, d: 3, h: 2, y0: 152, dz: 14, flat: 0x9a8f7a },
    ],
    farParts: [
      { type: 'box', w: 92, d: 57, h: 30, dx: -7 },
      { type: 'box', w: 12, d: 30, h: 30, dx: 45, dz: -7 },
      { type: 'box', w: 60, d: 40, h: 114, y0: 30 },
      { type: 'box', w: 2.5, d: 40, h: 10, y0: 144, dx: -28.75 },
      { type: 'box', w: 2.5, d: 40, h: 10, y0: 144, dx: 28.75 },
    ],
  },
  {
    // 93.2 m, 21F, completed 2018 (Wikipedia). Vincent Callebaut's
    // DNA tower: every floor rotates 4.5°, 90° in total (see
    // taoZhuParts). The greenery that wraps the real balconies is
    // facade/surface work (issue #17), not massing.
    id: 'tao-zhu-yin-yuan', name: 'Tao Zhu Yin Yuan', nameZh: '陶朱隱園',
    lat: 25.0386, lon: 121.5704, realHeight: 93.2, color: 0x8b978c,
    site: { w: 72, d: 56, dx: 0, dz: 0 },
    // Issue #283 (2026-10-30): the twist is untouched (21 segments,
    // 4.5° each — the batch-3 test's rotY assertions still hold);
    // the rework adds a planted podium ring at the base and an
    // entrance canopy + colonnade on the south face.
    facade: { kind: 'prewar', stoneColor: 0xa9b3a4, trimColor: 0x87917f, windowGlassColor: 0x223140, windowWidth: 3.0, floorHeight: 4.17, litProbability: 0.38, warmth: 0.75, seed: 57.18 },
    parts: [
      ...taoZhuParts(),
      // Planted podium ring (flat green ellipse the base sits in).
      { type: 'cylinder', r: 30, rz: 26, h: 1.5, y0: 0, flat: 0x5a7a4a },
      // Entrance canopy + colonnade, south face of the base.
      { type: 'box', w: 16, d: 3, h: 1, y0: 5, dz: 22.5, flat: 0x87917f },
      { type: 'cylinder', r: 0.5, h: 5, dx: -5, dz: 23.5, flat: 0x87917f },
      { type: 'cylinder', r: 0.5, h: 5, dx: 5, dz: 23.5, flat: 0x87917f },
    ],
    farParts: taoZhuParts(),
  },
  {
    // 142.92 m, 34F, completed 1988 (Wikipedia / CTBUH) — Taiwan's
    // tallest building 1988–90. A sheer brown-stone slab along
    // Keelung Road with no setbacks at all; the signature is the
    // unbroken slab itself, closed by a slightly inset top band.
    // Position corrected in issue #42: the batch-1 axis put the
    // slab's east edge on the 莊敬路 ribbon and its west edge into
    // the complex's forecourt drives; the slab now stands inside
    // the OSM outline (way 137077756 國貿大樓, 65.2 × 67 m) at the
    // placement the overlap audit verifies clear of the forecourt
    // drive loop and the 莊敬路 diagonal ribbon — 36 × 60 m, the
    // depth trimmed from 64 because no full-depth placement inside
    // the parcel clears both.
    id: 'twtc-international-trade-building', name: 'TWTC International Trade Building', nameZh: '台北世界貿易中心國際貿易大樓',
    lat: 25.034444, lon: 121.561334, realHeight: 142.92, color: 0x7a5c50,
    site: { w: 68, d: 70, dx: -12.5, dz: 2.4 },
    // Issue #283 (2026-10-30): the slab's brown-stone grid is now
    // geometry — vertical ribs on the west + east faces; the single
    // top box becomes a 2-tier top band (top stays 142.92); the
    // Keelung Rd (west) face gains an entrance canopy + colonnade.
    facade: { kind: 'prewar', stoneColor: 0x8a6a58, trimColor: 0x6e5546, windowGlassColor: 0x1f2c3c, windowWidth: 2.6, floorHeight: 4.1, litProbability: 0.3, warmth: 0.6, seed: 57.19 },
    parts: [
      { type: 'box', w: 36, d: 60, h: 137.92 },
      // Vertical stone ribs, west + east faces.
      { type: 'box', w: 1, d: 1.5, h: 137.92, dx: -18.5, dz: -25, flat: 0x6e5546 },
      { type: 'box', w: 1, d: 1.5, h: 137.92, dx: -18.5, dz: -15, flat: 0x6e5546 },
      { type: 'box', w: 1, d: 1.5, h: 137.92, dx: -18.5, dz: -5, flat: 0x6e5546 },
      { type: 'box', w: 1, d: 1.5, h: 137.92, dx: -18.5, dz: 5, flat: 0x6e5546 },
      { type: 'box', w: 1, d: 1.5, h: 137.92, dx: -18.5, dz: 15, flat: 0x6e5546 },
      { type: 'box', w: 1, d: 1.5, h: 137.92, dx: -18.5, dz: 25, flat: 0x6e5546 },
      { type: 'box', w: 1, d: 1.5, h: 137.92, dx: 18.5, dz: -18, flat: 0x6e5546 },
      { type: 'box', w: 1, d: 1.5, h: 137.92, dx: 18.5, dz: -6, flat: 0x6e5546 },
      { type: 'box', w: 1, d: 1.5, h: 137.92, dx: 18.5, dz: 6, flat: 0x6e5546 },
      { type: 'box', w: 1, d: 1.5, h: 137.92, dx: 18.5, dz: 18, flat: 0x6e5546 },
      // Entrance canopy + colonnade, west (Keelung Rd) face.
      { type: 'box', w: 4, d: 24, h: 1, y0: 7, dx: -19.5, dz: 0, flat: 0x6e5546 },
      { type: 'cylinder', r: 0.5, h: 7, dx: -21, dz: -8, flat: 0x6e5546 },
      { type: 'cylinder', r: 0.5, h: 7, dx: -21, dz: 0, flat: 0x6e5546 },
      { type: 'cylinder', r: 0.5, h: 7, dx: -21, dz: 8, flat: 0x6e5546 },
      // 2-tier top band (top stays 142.92).
      { type: 'box', w: 34, d: 60, h: 3, y0: 137.92 },
      { type: 'box', w: 30, d: 60, h: 2, y0: 140.92 },
    ],
    farParts: [
      { type: 'box', w: 36, d: 60, h: 137.92 },
      { type: 'box', w: 34, d: 60, h: 3, y0: 137.92 },
      { type: 'box', w: 30, d: 60, h: 2, y0: 140.92 },
    ],
  },
  {
    // 54.42 m, 12F, completed 1994 (Wikipedia), 市府路1號. The seat
    // of the city government is not a tower but a long municipal
    // slab whose PLAN is the famous 雙十 (double-ten): two
    // cross-shaped wings sharing a spine — massed as that spine
    // plus its two crossbars, so the 十十 reads from the air (the
    // satellite view confirms the envelope, ~140 × 216 m).
    // 市民廣場 Civic Plaza, the open ceremonial ground in front of
    // its west facade across 市府路, is registered as open ground:
    // exclusion with no mass. (It is also a geodata park polygon;
    // the explicit rect keeps the intent testable.)
    id: 'taipei-city-hall', name: 'Taipei City Hall', nameZh: '臺北市市政大樓',
    lat: 25.0375, lon: 121.56444, realHeight: 54.42, color: 0x8a7f72,
    site: { w: 152, d: 228, dx: 0, dz: 0 },
    // Issue #283 (2026-10-30): the 雙十 plan is untouched; the
    // west (plaza) face of the centre bar gains an entrance portico
    // (columns + canopy), and each bar gains a roof cornice band on
    // its outer edge (top stays 54.42).
    facade: { kind: 'prewar', stoneColor: 0x9d968a, trimColor: 0x7d766b, windowGlassColor: 0x24303e, windowWidth: 3.0, floorHeight: 4.5, litProbability: 0.26, warmth: 0.6, seed: 57.20 },
    plaza: { w: 96, d: 34, dx: -193.5, dz: -22.5 },
    parts: [
      { type: 'box', w: 36, d: 216, h: 54.42 },
      { type: 'box', w: 140, d: 36, h: 54.42, dz: -52 },
      { type: 'box', w: 140, d: 36, h: 54.42, dz: 52 },
      // West entrance portico (plaza side), centre bar.
      { type: 'box', w: 4, d: 30, h: 1, y0: 7, dx: -19.5, dz: 0, flat: 0x7d766b },
      { type: 'cylinder', r: 0.6, h: 7, dx: -21, dz: -10, flat: 0x7d766b },
      { type: 'cylinder', r: 0.6, h: 7, dx: -21, dz: -3, flat: 0x7d766b },
      { type: 'cylinder', r: 0.6, h: 7, dx: -21, dz: 3, flat: 0x7d766b },
      { type: 'cylinder', r: 0.6, h: 7, dx: -21, dz: 10, flat: 0x7d766b },
      // Roof cornice bands, outer edges.
      { type: 'box', w: 1, d: 216, h: 1.5, y0: 52.9, dx: -17.5, dz: 0, flat: 0x7d766b },
      { type: 'box', w: 1, d: 216, h: 1.5, y0: 52.9, dx: 17.5, dz: 0, flat: 0x7d766b },
      { type: 'box', w: 140, d: 1, h: 1.5, y0: 52.9, dz: -69.5, flat: 0x7d766b },
      { type: 'box', w: 140, d: 1, h: 1.5, y0: 52.9, dz: 69.5, flat: 0x7d766b },
    ],
    farParts: [
      { type: 'box', w: 36, d: 216, h: 54.42 },
      { type: 'box', w: 140, d: 36, h: 54.42, dz: -52 },
      { type: 'box', w: 140, d: 36, h: 54.42, dz: 52 },
    ],
  },
  {
    // Issue #165: the Four Seasons Hotel Taipei (Yuanta), on the
    // Xinyi D3 block directly across Xinyi Road from Taipei 101 —
    // modelled COMPLETED, the Twin Towers (#135) precedent: the
    // tower topped out in 2026 and the hotel is due to open in 2028.
    // 180 m architectural height, 31F above ground / 4 below, 260
    // keys (RSHP project sheet: architects RSHP with C.C. Jen
    // Architects, for Yuan Lih Construction 元利建設; site area
    // 5,121 m2). CTBUH lists a tower GFA of 77,000 m2; the zh
    // tall-buildings list's 181.4 m spire figure is the same tower
    // measured to the louvre tips — the registry carries the
    // architect's published 180 m.
    // Position is the published coordinate (Wikipedia infobox /
    // parcel centroid of the OSM construction parcel, way
    // 186083333 信義計畫區D3街廓), and the site rect takes that
    // parcel's measured extent (tile x -116..+34, z +29..+107: the
    // full D3 block between Xinyi Rd Sec 5 and Songren Rd, fronting
    // Songzhi Rd on the east). OSM carries no building outline for
    // the tower yet, so the plate is design-derived, stated
    // honestly: the RSHP cover render's east elevation is a
    // six-bay glazed slab ~54 m long; the slab's depth reads
    // ~0.55-0.6 of its length in the same render, giving the
    // 32 x 54 m plate below, standing at the parcel's NE corner
    // over a full-width glazed podium (~30 m in the renders: the
    // exoskeleton-framed lobby/ballroom stack) that runs west
    // along Xinyi Road. The signature crown — a slanted glass-
    // louvre array leaning back (NW) over the top floors — is
    // three thin slabs stepping NW, the stepped-taper idiom.
    id: 'four-seasons-hotel-taipei', name: 'Four Seasons Hotel Taipei (Yuanta)', nameZh: '元利四季酒店',
    lat: 25.0325, lon: 121.56472, realHeight: 180, color: 0x46586a,
    site: { w: 150, d: 78, dx: -13.2, dz: 12.4 },
    // Issue #283 (2026-10-30): the RSHP design's bronze exoskeleton
    // reads on the podium (vertical strips + horizontal band) and as
    // louvre fins on the tower slab's east/west faces; the stepped
    // louvre crown gains 2 thin vertical glass fins on its top step.
    facade: { kind: 'curtain', glassTint: 0x3d4f5e, frameTint: 0xa8875a, windowWidth: 2.4, floorHeight: 5.6, litProbability: 0.35, warmth: 0.62, reflectivity: 0.92, seed: 165.11 },
    parts: [
      { type: 'box', w: 86, d: 54, h: 30, dx: -22, dz: 1.5 },
      // Podium exoskeleton: vertical bronze strips + horizontal band, south face.
      { type: 'box', w: 1, d: 1, h: 30, dx: -58, dz: 28.8, flat: 0xa8875a },
      { type: 'box', w: 1, d: 1, h: 30, dx: -40, dz: 28.8, flat: 0xa8875a },
      { type: 'box', w: 1, d: 1, h: 30, dx: -22, dz: 28.8, flat: 0xa8875a },
      { type: 'box', w: 1, d: 1, h: 30, dx: -4, dz: 28.8, flat: 0xa8875a },
      { type: 'box', w: 1, d: 1, h: 30, dx: 14, dz: 28.8, flat: 0xa8875a },
      { type: 'box', w: 86, d: 1, h: 1.5, y0: 15, dx: -22, dz: 28.8, flat: 0xa8875a },
      { type: 'box', w: 32, d: 54, h: 132, y0: 30 },
      // Tower louvre fins, east + west faces.
      { type: 'box', w: 1, d: 1.5, h: 132, y0: 30, dx: -16.3, dz: -13, flat: 0xa8875a },
      { type: 'box', w: 1, d: 1.5, h: 132, y0: 30, dx: -16.3, dz: 0, flat: 0xa8875a },
      { type: 'box', w: 1, d: 1.5, h: 132, y0: 30, dx: -16.3, dz: 13, flat: 0xa8875a },
      { type: 'box', w: 1, d: 1.5, h: 132, y0: 30, dx: 16.3, dz: -13, flat: 0xa8875a },
      { type: 'box', w: 1, d: 1.5, h: 132, y0: 30, dx: 16.3, dz: 0, flat: 0xa8875a },
      { type: 'box', w: 1, d: 1.5, h: 132, y0: 30, dx: 16.3, dz: 13, flat: 0xa8875a },
      { type: 'box', w: 30, d: 50, h: 6, y0: 162, dx: -1.5, dz: -1.5 },
      { type: 'box', w: 27, d: 46, h: 6, y0: 168, dx: -3, dz: -3 },
      { type: 'box', w: 24, d: 42, h: 6, y0: 174, dx: -4.5, dz: -4.5 },
      // Thin vertical glass fins on the top crown step.
      { type: 'box', w: 1, d: 30, h: 4, y0: 176, dx: -14, dz: -4.5, flat: 0x3d4f5e },
      { type: 'box', w: 1, d: 30, h: 4, y0: 176, dx: 5, dz: -4.5, flat: 0x3d4f5e },
    ],
    farParts: [
      { type: 'box', w: 86, d: 54, h: 30, dx: -22, dz: 1.5 },
      { type: 'box', w: 32, d: 54, h: 132, y0: 30 },
      { type: 'box', w: 30, d: 50, h: 6, y0: 162, dx: -1.5, dz: -1.5 },
      { type: 'box', w: 27, d: 46, h: 6, y0: 168, dx: -3, dz: -3 },
      { type: 'box', w: 24, d: 42, h: 6, y0: 174, dx: -4.5, dz: -4.5 },
    ],
  },
  {
    // Issue #165: Farglory Financial Center, Songgao Rd 1 —
    // completed 2013, the district's third tower at 208.3 m, 32F
    // (tall-buildings study; OSM way 289834528 carries height 208).
    // The axis is that outline's minimum-area-rect centre (tile
    // (-80.5, -733.1); the rect measures 47.1 x 40.9 m, long axis
    // 1.1 deg off the tile axes, so the plate is axis-aligned) and
    // the shaft plate is the outline trimmed ~1 m a side, the #42
    // convention. Esri satellite (z19) shows NO podium — the stone
    // shaft meets the ground directly behind its Songgao Rd
    // entrance canopy — so the massing is the shaft alone under
    // the signature classical crown: a tapering cap and finial
    // block (the real crown is a domed, temple-form cap; the
    // frustum + finial is the registry's idiom for it).
    id: 'farglory-financial-center', name: 'Farglory Financial Center', nameZh: '遠雄金融中心',
    lat: 25.039606, lon: 121.564201, realHeight: 208.3, color: 0xc98a6d,
    site: { w: 52, d: 46, dx: 0, dz: 0 },
    // Issue #283 (2026-10-30): the crown is rebuilt as a stepped
    // temple cap (two tapering frustums + finial, top stays 208.3);
    // the stone shaft gains vertical ribs on its south + east faces
    // and an entrance canopy on the south (Songgao Rd) face.
    facade: { kind: 'prewar', stoneColor: 0xd8a583, trimColor: 0xa87a5c, windowGlassColor: 0x2a3a4a, windowWidth: 2.6, floorHeight: 5.8, litProbability: 0.3, warmth: 0.6, seed: 165.21 },
    parts: [
      { type: 'box', w: 45, d: 39, h: 190 },
      // Shaft ribs, south + east faces.
      { type: 'box', w: 1.5, d: 1, h: 190, dx: -15, dz: 19.8, flat: 0xa87a5c },
      { type: 'box', w: 1.5, d: 1, h: 190, dx: -5, dz: 19.8, flat: 0xa87a5c },
      { type: 'box', w: 1.5, d: 1, h: 190, dx: 5, dz: 19.8, flat: 0xa87a5c },
      { type: 'box', w: 1.5, d: 1, h: 190, dx: 15, dz: 19.8, flat: 0xa87a5c },
      { type: 'box', w: 1, d: 1.5, h: 190, dx: 22.8, dz: -10, flat: 0xa87a5c },
      { type: 'box', w: 1, d: 1.5, h: 190, dx: 22.8, dz: 0, flat: 0xa87a5c },
      { type: 'box', w: 1, d: 1.5, h: 190, dx: 22.8, dz: 10, flat: 0xa87a5c },
      // Entrance canopy + colonnade, south face.
      { type: 'box', w: 20, d: 4, h: 1, y0: 7, dz: 21, flat: 0xa87a5c },
      { type: 'cylinder', r: 0.5, h: 7, dx: -6, dz: 22.5, flat: 0xa87a5c },
      { type: 'cylinder', r: 0.5, h: 7, dx: 6, dz: 22.5, flat: 0xa87a5c },
      // Stepped temple crown: two tapering frustums + finial.
      { type: 'frustum', wB: 45, dB: 39, wT: 34, dT: 30, h: 8, y0: 190 },
      { type: 'frustum', wB: 34, dB: 30, wT: 24, dT: 22, h: 6, y0: 198 },
      { type: 'box', w: 8, d: 8, h: 4.3, y0: 204 },
    ],
    farParts: [
      { type: 'box', w: 45, d: 39, h: 190 },
      { type: 'frustum', wB: 45, dB: 39, wT: 34, dT: 30, h: 8, y0: 190 },
      { type: 'frustum', wB: 34, dB: 30, wT: 24, dT: 22, h: 6, y0: 198 },
      { type: 'box', w: 8, d: 8, h: 4.3, y0: 204 },
    ],
  },
  {
    // Issue #165: Shin Kong Mitsukoshi Xinyi Place A4, Songgao Rd
    // 19 (opened 2005). One of the four department-store halls of
    // the Xinyi Place cluster, registered per hall (the Songshan
    // terminal pattern) so each hall's site rect hugs its own
    // measured outline. Footprint: OSM way 274647897's
    // minimum-area rect, 84.1 x 66.2 m axis-aligned at tile
    // (166.5, -740.5); the plate is the rect trimmed ~1 m a side.
    // Height is ESTIMATED (flagged): no published figure — the
    // store is 6 floors above ground (zh-Wikipedia, Shin Kong
    // Mitsukoshi article) at a 5.5 m department-store floor
    // height = 33 m. Flat slab + thin roof cap, the cluster's
    // shared simple roof form. The plate is trimmed harder than
    // the usual ~1 m: unnamed service drives in the geodata reach
    // into the outline's west strip (their roadbeds end at tile
    // x 129.2 at z -740 and x 129.7 at z -768 — the real building
    // arcades over them), so the slab is two boxes east of
    // x 130.7: the main mass plus a narrower north strip — the
    // #42 audit's trim convention, as on the batch-1 podiums.
    // Issue #255: the red steel frame the user photographed is
    // A8's, NOT A4's — proven by the Esri/OSM overlay
    // (xinyi255-evidence/esri-xinyi-overlaid.jpg: the red
    // pergola sits inside A8's outline) and by the photo's
    // viewpoint (Xiangti Ave facing south, Breeze Songgao on
    // the left). A4 keeps its pale treatment, made glassier:
    // the Xinyi Place halls are "giant, very long low-rise
    // structures of gleaming glass and exposed steel girders
    // that have the look of a small fleet of cruise liners"
    // (taiwaneverything.cc / travelintaiwan.net, Apr 2025).
    // Geometry unchanged (it already matches OSM way
    // 274647897's rect); the logo band is new.
    id: 'shin-kong-mitsukoshi-a4', name: 'Shin Kong Mitsukoshi Xinyi Place A4', nameZh: '新光三越信義新天地A4館',
    lat: 25.039673, lon: 121.566652, realHeight: 33, estimated: true, color: 0xb0aa9e,
    site: { w: 86, d: 68, dx: 0, dz: 0 },
    facade: { kind: 'curtain', glassTint: 0xa8b8bc, frameTint: 0x8f8a80, windowWidth: 4.6, floorHeight: 5.5, litProbability: 0.45, warmth: 0.6, reflectivity: 0.5, seed: 165.31 },
    sign: { glyphs: 4, w: 26, h: 3, y: 24, dx: 0, dz: 33.6, bg: '#3a3f45', fg: '#ddd6c2' },
    // REWORK (2026-10-30, user verdict: the specials read as
    // cubes): the hall front in the reference photo
    // (xinyi255-rework-evidence/ref-a4.jpg) is open terraces,
    // not a closed glass box — dark steel columns, glowing
    // vertical lantern strips, red awnings, a steel pergola rim.
    // The south face gets 3 terrace ledges (proud 1 m, the site
    // edge allows no more), 8 steel columns, 4 lantern strips,
    // 8 red awnings and the roof rim. The awning red is 0xc23a2e,
    // NOT A8's 0xb02a1e (the test pins zero A8-red on A4).
    // farParts mirrors every near part (the test pins
    // farParts.length == parts.length for A4).
    parts: [
      { type: 'box', w: 74, d: 57, h: 31.5, dx: 1, dz: 4.5 },
      { type: 'box', w: 74, d: 9, h: 31.5, dx: 4, dz: -27.5 },
      { type: 'box', w: 74, d: 57, h: 1.5, y0: 31.5, dx: 1, dz: 4.5 },
      { type: 'box', w: 74, d: 9, h: 1.5, y0: 31.5, dx: 4, dz: -27.5 },
      // Terrace ledges on the south face (proud 1 m, site edge).
      { type: 'box', w: 74, d: 3, h: 1, y0: 10, dx: 1, dz: 32.5, flat: 0x1c1f22 },
      { type: 'box', w: 74, d: 3, h: 1, y0: 20, dx: 1, dz: 32.5, flat: 0x1c1f22 },
      { type: 'box', w: 74, d: 3, h: 1, y0: 28, dx: 1, dz: 32.5, flat: 0x1c1f22 },
      // Exposed dark steel columns on the south face.
      { type: 'box', w: 0.8, d: 0.8, h: 30, dx: -31, dz: 33.5, flat: 0x1c1f22 },
      { type: 'box', w: 0.8, d: 0.8, h: 30, dx: -22, dz: 33.5, flat: 0x1c1f22 },
      { type: 'box', w: 0.8, d: 0.8, h: 30, dx: -13, dz: 33.5, flat: 0x1c1f22 },
      { type: 'box', w: 0.8, d: 0.8, h: 30, dx: -4, dz: 33.5, flat: 0x1c1f22 },
      { type: 'box', w: 0.8, d: 0.8, h: 30, dx: 5, dz: 33.5, flat: 0x1c1f22 },
      { type: 'box', w: 0.8, d: 0.8, h: 30, dx: 14, dz: 33.5, flat: 0x1c1f22 },
      { type: 'box', w: 0.8, d: 0.8, h: 30, dx: 23, dz: 33.5, flat: 0x1c1f22 },
      { type: 'box', w: 0.8, d: 0.8, h: 30, dx: 32, dz: 33.5, flat: 0x1c1f22 },
      // Glowing vertical lantern strips between the columns.
      { type: 'box', w: 0.8, d: 0.3, h: 20, y0: 8, dx: -26.5, dz: 33.4, flat: 0xe8d9a0 },
      { type: 'box', w: 0.8, d: 0.3, h: 20, y0: 8, dx: -8.5, dz: 33.4, flat: 0xe8d9a0 },
      { type: 'box', w: 0.8, d: 0.3, h: 20, y0: 8, dx: 9.5, dz: 33.4, flat: 0xe8d9a0 },
      { type: 'box', w: 0.8, d: 0.3, h: 20, y0: 8, dx: 27.5, dz: 33.4, flat: 0xe8d9a0 },
      // Red awnings over the terrace fronts (two levels).
      { type: 'box', w: 6, d: 2, h: 0.3, y0: 12, dx: -27, dz: 33, flat: 0xc23a2e },
      { type: 'box', w: 6, d: 2, h: 0.3, y0: 12, dx: -9, dz: 33, flat: 0xc23a2e },
      { type: 'box', w: 6, d: 2, h: 0.3, y0: 12, dx: 9, dz: 33, flat: 0xc23a2e },
      { type: 'box', w: 6, d: 2, h: 0.3, y0: 12, dx: 27, dz: 33, flat: 0xc23a2e },
      { type: 'box', w: 6, d: 2, h: 0.3, y0: 22, dx: -27, dz: 33, flat: 0xc23a2e },
      { type: 'box', w: 6, d: 2, h: 0.3, y0: 22, dx: -9, dz: 33, flat: 0xc23a2e },
      { type: 'box', w: 6, d: 2, h: 0.3, y0: 22, dx: 9, dz: 33, flat: 0xc23a2e },
      { type: 'box', w: 6, d: 2, h: 0.3, y0: 22, dx: 27, dz: 33, flat: 0xc23a2e },
      // Dark steel pergola rim on the roof edge.
      { type: 'box', w: 74, d: 1, h: 1, y0: 31.5, dx: 1, dz: 33.5, flat: 0x1c1f22 },
      { type: 'box', w: 74, d: 1, h: 1, y0: 31.5, dx: 4, dz: -32.5, flat: 0x1c1f22 },
      { type: 'box', w: 1, d: 57, h: 1, y0: 31.5, dx: -36.5, dz: 4.5, flat: 0x1c1f22 },
      { type: 'box', w: 1, d: 57, h: 1, y0: 31.5, dx: 38.5, dz: 4.5, flat: 0x1c1f22 },
    ],
    farParts: [
      { type: 'box', w: 74, d: 57, h: 31.5, dx: 1, dz: 4.5 },
      { type: 'box', w: 74, d: 9, h: 31.5, dx: 4, dz: -27.5 },
      { type: 'box', w: 74, d: 57, h: 1.5, y0: 31.5, dx: 1, dz: 4.5 },
      { type: 'box', w: 74, d: 9, h: 1.5, y0: 31.5, dx: 4, dz: -27.5 },
      { type: 'box', w: 74, d: 3, h: 1, y0: 10, dx: 1, dz: 32.5, flat: 0x1c1f22 },
      { type: 'box', w: 74, d: 3, h: 1, y0: 20, dx: 1, dz: 32.5, flat: 0x1c1f22 },
      { type: 'box', w: 74, d: 3, h: 1, y0: 28, dx: 1, dz: 32.5, flat: 0x1c1f22 },
      { type: 'box', w: 0.8, d: 0.8, h: 30, dx: -31, dz: 33.5, flat: 0x1c1f22 },
      { type: 'box', w: 0.8, d: 0.8, h: 30, dx: -22, dz: 33.5, flat: 0x1c1f22 },
      { type: 'box', w: 0.8, d: 0.8, h: 30, dx: -13, dz: 33.5, flat: 0x1c1f22 },
      { type: 'box', w: 0.8, d: 0.8, h: 30, dx: -4, dz: 33.5, flat: 0x1c1f22 },
      { type: 'box', w: 0.8, d: 0.8, h: 30, dx: 5, dz: 33.5, flat: 0x1c1f22 },
      { type: 'box', w: 0.8, d: 0.8, h: 30, dx: 14, dz: 33.5, flat: 0x1c1f22 },
      { type: 'box', w: 0.8, d: 0.8, h: 30, dx: 23, dz: 33.5, flat: 0x1c1f22 },
      { type: 'box', w: 0.8, d: 0.8, h: 30, dx: 32, dz: 33.5, flat: 0x1c1f22 },
      { type: 'box', w: 0.8, d: 0.3, h: 20, y0: 8, dx: -26.5, dz: 33.4, flat: 0xe8d9a0 },
      { type: 'box', w: 0.8, d: 0.3, h: 20, y0: 8, dx: -8.5, dz: 33.4, flat: 0xe8d9a0 },
      { type: 'box', w: 0.8, d: 0.3, h: 20, y0: 8, dx: 9.5, dz: 33.4, flat: 0xe8d9a0 },
      { type: 'box', w: 0.8, d: 0.3, h: 20, y0: 8, dx: 27.5, dz: 33.4, flat: 0xe8d9a0 },
      { type: 'box', w: 6, d: 2, h: 0.3, y0: 12, dx: -27, dz: 33, flat: 0xc23a2e },
      { type: 'box', w: 6, d: 2, h: 0.3, y0: 12, dx: -9, dz: 33, flat: 0xc23a2e },
      { type: 'box', w: 6, d: 2, h: 0.3, y0: 12, dx: 9, dz: 33, flat: 0xc23a2e },
      { type: 'box', w: 6, d: 2, h: 0.3, y0: 12, dx: 27, dz: 33, flat: 0xc23a2e },
      { type: 'box', w: 6, d: 2, h: 0.3, y0: 22, dx: -27, dz: 33, flat: 0xc23a2e },
      { type: 'box', w: 6, d: 2, h: 0.3, y0: 22, dx: -9, dz: 33, flat: 0xc23a2e },
      { type: 'box', w: 6, d: 2, h: 0.3, y0: 22, dx: 9, dz: 33, flat: 0xc23a2e },
      { type: 'box', w: 6, d: 2, h: 0.3, y0: 22, dx: 27, dz: 33, flat: 0xc23a2e },
      { type: 'box', w: 74, d: 1, h: 1, y0: 31.5, dx: 1, dz: 33.5, flat: 0x1c1f22 },
      { type: 'box', w: 74, d: 1, h: 1, y0: 31.5, dx: 4, dz: -32.5, flat: 0x1c1f22 },
      { type: 'box', w: 1, d: 57, h: 1, y0: 31.5, dx: -36.5, dz: 4.5, flat: 0x1c1f22 },
      { type: 'box', w: 1, d: 57, h: 1, y0: 31.5, dx: 38.5, dz: 4.5, flat: 0x1c1f22 },
    ],
  },
  {
    // Issue #165: Shin Kong Mitsukoshi Xinyi Place A8, Songgao Rd
    // 12 (opened 2002) — the cluster's long slab south of Songgao
    // Rd: OSM way 274647896's minimum-area rect, 48.9 x 137.9 m
    // axis-aligned at tile (181.4, -585.0); plate trimmed ~1 m a
    // side. Height ESTIMATED (flagged): 7 floors above ground
    // (zh-Wikipedia) x 5.5 m = 38.5 m.
    // Issue #255 (correction): THE RED STEEL FRAME IS A8'S. The
    // user's Street View photo (Songren Rd, 101 behind) shows the
    // building wrapped in a red/orange-red exposed-steel
    // exoskeleton — diagonal bracing, red columns and beams over
    // dark glass. The Esri/OSM overlay proves it is A8: the red
    // rectangular pergola + the blue/white circular rooftop
    // feature sit inside OSM way 274647896 (A8), whose OSM
    // colour tag is itself #FF0000. The photo's viewpoint
    // (Xiangti Ave facing south, Breeze Songgao on the left)
    // puts A8 on the right. The #165 entry's pale prewar slab
    // is therefore corrected: dark glass curtain with pale
    // frame bands + the red exoskeleton (corner + face columns,
    // horizontal band courses, roof pergola grid) + the rooftop
    // disc. Massing, site and height unchanged; the frame parts
    // stay inside the existing slab's plan except the two band
    // courses, trimmed flush on the WEST face (the #42 audit
    // caught a 0.25 m² clip on the service drive there) and
    // proud 0.7 m on the east. The roofline tops at 38.5 m
    // exactly: the cap thins to a 0.3 m lip at 37.3 m and the
    // red pergola rises 1.2 m above it. The frame drops out of the far version
    // (sub-pixel past 700 m) — the slab stays visible.
    id: 'shin-kong-mitsukoshi-a8', name: 'Shin Kong Mitsukoshi Xinyi Place A8', nameZh: '新光三越信義新天地A8館',
    lat: 25.038272, lon: 121.5668, realHeight: 38.5, estimated: true, color: 0xb5ab97,
    site: { w: 53, d: 151, dx: 0, dz: 0 },
    facade: { kind: 'curtain', glassTint: 0x39434a, frameTint: 0xd8d5cc, windowWidth: 3.4, floorHeight: 5.5, litProbability: 0.45, warmth: 0.6, reflectivity: 0.5, seed: 165.32 },
    // REWORK (2026-10-30, user verdict: the specials read as
    // cubes): the user's Street View photo shows the A8 face as
    // horizontal PALE-STONE / dark-glass banding with a dark red
    // ground floor and a tall red vertical sign band with gold
    // characters — the PR's all-dark-glass plate + red frame
    // missed the stone rhythm. Three pale stone band courses
    // (y0 6/18/30) interleave with the existing red bands
    // (12/24); a dark-red base band wraps the ground floor; and
    // one roof-pergola cross-beam (dz 0) is replaced by a tall
    // red sign band on the east face, so the 0xb02a1e count
    // stays 23 (14 columns + 2 red bands + 6 pergola beams +
    // 1 sign band) and every red part stays thin (min dim ≤ 1.2).
    parts: [
      { type: 'box', w: 49, d: 147, h: 37 },
      { type: 'box', w: 49, d: 149, h: 0.3, y0: 37 },
      // Red exoskeleton: corner columns + long-face columns.
      { type: 'box', w: 1.2, d: 1.2, h: 37.3, dx: -23.5, dz: -72, flat: 0xb02a1e },
      { type: 'box', w: 1.2, d: 1.2, h: 37.3, dx: 23.5, dz: -72, flat: 0xb02a1e },
      { type: 'box', w: 1.2, d: 1.2, h: 37.3, dx: -23.5, dz: 72, flat: 0xb02a1e },
      { type: 'box', w: 1.2, d: 1.2, h: 37.3, dx: 23.5, dz: 72, flat: 0xb02a1e },
      { type: 'box', w: 1, d: 1, h: 37.3, dx: -24.5, dz: -48, flat: 0xb02a1e },
      { type: 'box', w: 1, d: 1, h: 37.3, dx: 24.5, dz: -48, flat: 0xb02a1e },
      { type: 'box', w: 1, d: 1, h: 37.3, dx: -24.5, dz: -24, flat: 0xb02a1e },
      { type: 'box', w: 1, d: 1, h: 37.3, dx: 24.5, dz: -24, flat: 0xb02a1e },
      { type: 'box', w: 1, d: 1, h: 37.3, dx: -24.5, dz: 0, flat: 0xb02a1e },
      { type: 'box', w: 1, d: 1, h: 37.3, dx: 24.5, dz: 0, flat: 0xb02a1e },
      { type: 'box', w: 1, d: 1, h: 37.3, dx: -24.5, dz: 24, flat: 0xb02a1e },
      { type: 'box', w: 1, d: 1, h: 37.3, dx: 24.5, dz: 24, flat: 0xb02a1e },
      { type: 'box', w: 1, d: 1, h: 37.3, dx: -24.5, dz: 48, flat: 0xb02a1e },
      { type: 'box', w: 1, d: 1, h: 37.3, dx: 24.5, dz: 48, flat: 0xb02a1e },
      // Horizontal band courses, proud of the facade.
      { type: 'box', w: 49.6, d: 148.5, h: 0.8, y0: 12, dx: 0.4, flat: 0xb02a1e },
      { type: 'box', w: 49.6, d: 148.5, h: 0.8, y0: 24, dx: 0.4, flat: 0xb02a1e },
      // Pale stone band courses (the photo's stone rhythm).
      { type: 'box', w: 49.6, d: 148.5, h: 0.8, y0: 6, dx: 0.4, flat: 0xd8d5cc },
      { type: 'box', w: 49.6, d: 148.5, h: 0.8, y0: 18, dx: 0.4, flat: 0xd8d5cc },
      { type: 'box', w: 49.6, d: 148.5, h: 0.8, y0: 30, dx: 0.4, flat: 0xd8d5cc },
      // Dark-red ground-floor base band (the photo's dark red base).
      { type: 'box', w: 49.6, d: 148.5, h: 2, y0: 0, dx: 0.4, flat: 0x5a1a14 },
      // Roof pergola grid (one E-W cross-beam replaced by the
      // vertical sign band below — red count stays 23).
      { type: 'box', w: 1, d: 149, h: 1.2, y0: 37.3, dx: -23.5, flat: 0xb02a1e },
      { type: 'box', w: 1, d: 149, h: 1.2, y0: 37.3, dx: 23.5, flat: 0xb02a1e },
      { type: 'box', w: 49, d: 1, h: 1.2, y0: 37.3, dz: -72, flat: 0xb02a1e },
      { type: 'box', w: 49, d: 1, h: 1.2, y0: 37.3, dz: -36, flat: 0xb02a1e },
      { type: 'box', w: 49, d: 1, h: 1.2, y0: 37.3, dz: 36, flat: 0xb02a1e },
      { type: 'box', w: 49, d: 1, h: 1.2, y0: 37.3, dz: 72, flat: 0xb02a1e },
      // Tall red vertical sign band on the east face (the photo's
      // red sign band with gold characters).
      { type: 'box', w: 0.8, d: 3, h: 30, y0: 4, dx: 24.8, dz: 0, flat: 0xb02a1e },
      // Rooftop disc (the blue/white circular feature on satellite).
      { type: 'cylinder', r: 8, h: 1, y0: 37.3, dz: 40, flat: 0xa8c8d8 },
    ],
    farParts: [
      { type: 'box', w: 49, d: 147, h: 37 },
      { type: 'box', w: 49, d: 149, h: 0.3, y0: 37 },
    ],
  },
  {
    // Issue #165: Shin Kong Mitsukoshi Xinyi Place A9, Songshou Rd
    // 9 (opened 2003) — the west slab of the Xiangti Ave pair:
    // OSM way 269773067's minimum-area rect, 38.2 x 137.1 m
    // axis-aligned at tile (168.7, -404.0); plate trimmed ~1 m a
    // side. (The neighbouring way 269773066 is NAMED "A9" in OSM
    // but its address/amenity tags are Songshou Rd 20, the VieShow
    // Cinemas building — not part of this cluster.) Height
    // ESTIMATED (flagged): 9 floors above ground (zh-Wikipedia)
    // x 5.5 m = 49.5 m — the cluster's tallest hall. The plate
    // is shifted east inside the outline: a service drive in the
    // geodata runs under the hall's west arcade (its roadbed
    // reaches tile x 152.2 at z -367), so the west face stops
    // east of it — the #42 trim convention.
    id: 'shin-kong-mitsukoshi-a9', name: 'Shin Kong Mitsukoshi Xinyi Place A9', nameZh: '新光三越信義新天地A9館',
    lat: 25.036641, lon: 121.566674, realHeight: 49.5, estimated: true, color: 0xc2b8a4,
    site: { w: 41, d: 149, dx: 0, dz: 0 },
    facade: { kind: 'prewar', stoneColor: 0xcac0ae, trimColor: 0x9d9480, windowGlassColor: 0x2c3e50, windowWidth: 3.4, floorHeight: 5.5, litProbability: 0.45, warmth: 0.6, seed: 165.33 },
    // Issue #300 (2026-11-07): the user's live read was "big red
    // cube" (the VieShow east block beside it); A9 itself read as a
    // flat beige slab — the pilaster strips were thin, the east-face
    // arcade covered only 40 m of the 145 m face, the roof was flat
    // beige, and there was no signage. The NEWT plaza photo
    // (vieshow300-evidence/refs/ref-a9-newt.jpg) shows the east
    // (Xiangti Ave) face as a dark-framed open terrace structure:
    // warm glowing vertical lantern columns, red awnings, railings
    // and warm interiors under a dark roof with greenery. The
    // rework below adds that terrace read as geometry — dark floor
    // bands, lantern strips, red awnings, a longer arcade — plus a
    // 新光三越 glyph band at the top of the east face.
    sign: { glyphs: 4, w: 16, h: 3, y: 44, dx: 20.8, dz: 0, rotY: Math.PI / 2, bg: '#3a3f45', fg: '#e8cf9a' },
    // Issue #283 (2026-10-30): the long N-S stone slab shortens by
    // the parapet height (top stays 49.5); the rework adds a
    // ground-floor arcade (canopy + colonnade) on the long east
    // (plaza) face, pilaster strips on both long faces (the west
    // strips stay 1.1 m east of the service-drive roadbed edge at
    // tile x 152.2 — the #42 trim convention above), roof parapets
    // and a roof terrace box.
    parts: [
      { type: 'box', w: 34, d: 145, h: 46.5, dx: 2.5 },
      // Ground-floor arcade: canopy + colonnade, east face.
      // #300: the canopy runs 80 m (was 40) with 8 columns (was 4).
      { type: 'box', w: 3, d: 80, h: 1, y0: 6, dx: 20.5, dz: 0, flat: 0x9d9480 },
      { type: 'cylinder', r: 0.5, h: 6, dx: 21.5, dz: -35, flat: 0x9d9480 },
      { type: 'cylinder', r: 0.5, h: 6, dx: 21.5, dz: -25, flat: 0x9d9480 },
      { type: 'cylinder', r: 0.5, h: 6, dx: 21.5, dz: -15, flat: 0x9d9480 },
      { type: 'cylinder', r: 0.5, h: 6, dx: 21.5, dz: -5, flat: 0x9d9480 },
      { type: 'cylinder', r: 0.5, h: 6, dx: 21.5, dz: 5, flat: 0x9d9480 },
      { type: 'cylinder', r: 0.5, h: 6, dx: 21.5, dz: 15, flat: 0x9d9480 },
      { type: 'cylinder', r: 0.5, h: 6, dx: 21.5, dz: 25, flat: 0x9d9480 },
      { type: 'cylinder', r: 0.5, h: 6, dx: 21.5, dz: 35, flat: 0x9d9480 },
      // Dark terrace floor bands, east face (the dark-framed open
      // terraces in the NEWT photo), proud 0.3 m.
      { type: 'box', w: 34.6, d: 145.6, h: 2, y0: 14, dx: 2.5, flat: 0x3a3f45 },
      { type: 'box', w: 34.6, d: 145.6, h: 2, y0: 29, dx: 2.5, flat: 0x3a3f45 },
      // Warm glowing lantern strips, east face (the vertical light
      // columns in the NEWT photo), proud ~0.9 m, running the
      // terrace zone y 4..44.
      { type: 'box', w: 0.5, d: 1, h: 40, y0: 4, dx: 20.2, dz: -60, flat: 0xffd9a0 },
      { type: 'box', w: 0.5, d: 1, h: 40, y0: 4, dx: 20.2, dz: -36, flat: 0xffd9a0 },
      { type: 'box', w: 0.5, d: 1, h: 40, y0: 4, dx: 20.2, dz: -12, flat: 0xffd9a0 },
      { type: 'box', w: 0.5, d: 1, h: 40, y0: 4, dx: 20.2, dz: 12, flat: 0xffd9a0 },
      { type: 'box', w: 0.5, d: 1, h: 40, y0: 4, dx: 20.2, dz: 36, flat: 0xffd9a0 },
      { type: 'box', w: 0.5, d: 1, h: 40, y0: 4, dx: 20.2, dz: 60, flat: 0xffd9a0 },
      // Red awnings, east face (the red stripes over the shopfronts
      // in the NEWT photo), crossing the lantern strips.
      { type: 'box', w: 2, d: 145, h: 0.8, y0: 8, dx: 20.5, flat: 0xc23a2e },
      { type: 'box', w: 2, d: 145, h: 0.8, y0: 19, dx: 20.5, flat: 0xc23a2e },
      { type: 'box', w: 2, d: 145, h: 0.8, y0: 31.2, dx: 20.5, flat: 0xc23a2e },
      // Pilaster strips, both long faces.
      { type: 'box', w: 1, d: 1.5, h: 46.5, dx: 20, dz: -48, flat: 0xe0d9c6 },
      { type: 'box', w: 1, d: 1.5, h: 46.5, dx: 20, dz: -24, flat: 0xe0d9c6 },
      { type: 'box', w: 1, d: 1.5, h: 46.5, dx: 20, dz: 0, flat: 0xe0d9c6 },
      { type: 'box', w: 1, d: 1.5, h: 46.5, dx: 20, dz: 24, flat: 0xe0d9c6 },
      { type: 'box', w: 1, d: 1.5, h: 46.5, dx: 20, dz: 48, flat: 0xe0d9c6 },
      { type: 'box', w: 1, d: 1.5, h: 46.5, dx: -15, dz: -48, flat: 0xe0d9c6 },
      { type: 'box', w: 1, d: 1.5, h: 46.5, dx: -15, dz: -24, flat: 0xe0d9c6 },
      { type: 'box', w: 1, d: 1.5, h: 46.5, dx: -15, dz: 0, flat: 0xe0d9c6 },
      { type: 'box', w: 1, d: 1.5, h: 46.5, dx: -15, dz: 24, flat: 0xe0d9c6 },
      { type: 'box', w: 1, d: 1.5, h: 46.5, dx: -15, dz: 48, flat: 0xe0d9c6 },
      // Roof parapets (east + west edges) + roof terrace box.
      { type: 'box', w: 1, d: 145, h: 1.5, y0: 46.5, dx: 19, dz: 0, flat: 0x59595b },
      { type: 'box', w: 1, d: 145, h: 1.5, y0: 46.5, dx: -14, dz: 0, flat: 0x59595b },
      { type: 'box', w: 16, d: 30, h: 1.5, y0: 48, dx: 2.5, dz: 0, flat: 0x59595b },
    ],
    farParts: [
      { type: 'box', w: 34, d: 145, h: 46.5, dx: 2.5 },
    ],
  },
  {
    // Issue #165: Shin Kong Mitsukoshi Xinyi Place A11, Songsou
    // Rd 11 (opened 1997, the cluster's first hall) — the east
    // slab of the Xiangti Ave pair: OSM way 391309615's main-body
    // rect, 51.7 x 148 m axis-aligned at tile (227.2, -404.0).
    // The outline's narrow south tab is the skybridge toward
    // VieShow across Songshou Rd — NOT modelled (it would cross
    // the roadbed). Height ESTIMATED (flagged): 6 floors above
    // ground (zh-Wikipedia) x 5.5 m = 33 m. The plate is shifted
    // west inside the outline: the skybridge drive's roadbed
    // crosses the outline's east face at z -370 (it reaches tile
    // x 248.8), so the east face stops west of it — the #42 trim
    // convention.
    id: 'shin-kong-mitsukoshi-a11', name: 'Shin Kong Mitsukoshi Xinyi Place A11', nameZh: '新光三越信義新天地A11館',
    lat: 25.036641, lon: 121.567255, realHeight: 33, estimated: true, color: 0xcfc5ab,
    site: { w: 54, d: 150, dx: 0, dz: 0 },
    facade: { kind: 'prewar', stoneColor: 0xd8cdb4, trimColor: 0xa79b7f, windowGlassColor: 0x2c3e50, windowWidth: 3.4, floorHeight: 5.5, litProbability: 0.45, warmth: 0.6, seed: 165.34 },
    // Issue #283 (2026-10-30): the long N-S stone slab shortens by
    // the parapet height (top stays 33); the rework adds a
    // ground-floor arcade (canopy + colonnade) on the long west
    // (plaza) face with a wider centre entrance portico, pilaster
    // strips on both long faces, roof parapets and a roof terrace
    // box. The east pilasters stay 2.1 m west of the skybridge-drive
    // roadbed edge at tile x 248.8 (the #42 trim convention above).
    parts: [
      { type: 'box', w: 44, d: 146, h: 30, dx: -3 },
      // Ground-floor arcade: canopy + colonnade, west face.
      { type: 'box', w: 3, d: 44, h: 1, y0: 6, dx: -26, dz: 0, flat: 0xa79b7f },
      { type: 'cylinder', r: 0.5, h: 6, dx: -27, dz: -16, flat: 0xa79b7f },
      { type: 'cylinder', r: 0.5, h: 6, dx: -27, dz: -5, flat: 0xa79b7f },
      { type: 'cylinder', r: 0.5, h: 6, dx: -27, dz: 5, flat: 0xa79b7f },
      { type: 'cylinder', r: 0.5, h: 6, dx: -27, dz: 16, flat: 0xa79b7f },
      // Wider centre entrance portico.
      { type: 'box', w: 6, d: 16, h: 1, y0: 7.5, dx: -27.5, dz: 0, flat: 0xa79b7f },
      { type: 'cylinder', r: 0.5, h: 7.5, dx: -29.5, dz: -6, flat: 0xa79b7f },
      { type: 'cylinder', r: 0.5, h: 7.5, dx: -29.5, dz: 6, flat: 0xa79b7f },
      // Pilaster strips, both long faces.
      { type: 'box', w: 1, d: 1.5, h: 30, dx: -25.5, dz: -48, flat: 0xe8dfc8 },
      { type: 'box', w: 1, d: 1.5, h: 30, dx: -25.5, dz: -24, flat: 0xe8dfc8 },
      { type: 'box', w: 1, d: 1.5, h: 30, dx: -25.5, dz: 0, flat: 0xe8dfc8 },
      { type: 'box', w: 1, d: 1.5, h: 30, dx: -25.5, dz: 24, flat: 0xe8dfc8 },
      { type: 'box', w: 1, d: 1.5, h: 30, dx: -25.5, dz: 48, flat: 0xe8dfc8 },
      { type: 'box', w: 1, d: 1.5, h: 30, dx: 19.5, dz: -48, flat: 0xe8dfc8 },
      { type: 'box', w: 1, d: 1.5, h: 30, dx: 19.5, dz: -24, flat: 0xe8dfc8 },
      { type: 'box', w: 1, d: 1.5, h: 30, dx: 19.5, dz: 0, flat: 0xe8dfc8 },
      { type: 'box', w: 1, d: 1.5, h: 30, dx: 19.5, dz: 24, flat: 0xe8dfc8 },
      { type: 'box', w: 1, d: 1.5, h: 30, dx: 19.5, dz: 48, flat: 0xe8dfc8 },
      // Roof parapets (east + west edges) + roof terrace box.
      { type: 'box', w: 1, d: 146, h: 1.5, y0: 30, dx: 18.5, dz: 0, flat: 0x59595b },
      { type: 'box', w: 1, d: 146, h: 1.5, y0: 30, dx: -24.5, dz: 0, flat: 0x59595b },
      { type: 'box', w: 20, d: 30, h: 1.5, y0: 31.5, dx: -3, dz: 0, flat: 0x59595b },
    ],
    farParts: [
      { type: 'box', w: 44, d: 146, h: 30, dx: -3 },
    ],
  },
  {
    // Issue #255: TWTC Exhibition Hall 1 （台北世貿一館 / 展覽大樓）,
    // No. 5, Hsin-Yi Rd Sec 5 (opened 1986) — the four-in-one
    // TWTC complex's exhibition hall (EN Wikipedia). 7 floors,
    // 159,329 m²; no published height: height ESTIMATED (flagged)
    // 38 m — a tall showground floor + 6 upper floors. OSM way
    // 137077752's stepped outline wraps the International Trade
    // Building's east and south sides (see the #255 satellite
    // overlay); the plate below is the main mass only, trimmed
    // inside the outline, and the SW terrace lobe is a separate
    // wing so no part reaches the tower's plate. The base is
    // split north/south: the north half's east face is pulled
    // to x -190, where the outline jogs west (the #42 audit
    // caught a roadbed clip at the full-width face). The signature
    // is the stepped ziggurat of green-tinted glass terraces
    // under the big dark-green glazed pyramid at the centre
    // (Esri z19 stitch, xinyi255-evidence/esri-twtc-overlaid.jpg).
    // The pyramid frustum is centred on the entry (the frustum
    // audit + renderer both centre it on the structure), so the
    // entry's lat/lon IS the pyramid centre, tile (-262, -112).
    id: 'twtc-exhibition-hall-1', name: 'TWTC Exhibition Hall 1', nameZh: '台北世貿一館',
    lat: 25.034011, lon: 121.562404, realHeight: 38, estimated: true, color: 0x5a7a68,
    site: { w: 212, d: 200, dx: -18, dz: -3 },
    facade: { kind: 'curtain', glassTint: 0x3e6b57, frameTint: 0x7d8a7a, windowWidth: 6.0, floorHeight: 5.5, litProbability: 0.3, warmth: 0.5, reflectivity: 0.65, seed: 255.11 },
    sign: { glyphs: 6, w: 34, h: 3.4, y: 7, dx: 0, dz: 86.5, bg: '#3a3f45', fg: '#ddd6c2' },
    // REWORK (2026-10-30, user verdict: the specials read as
    // cubes): the stepped ziggurat is right, but the curtain
    // factory paints every up-facing terrace top dark gravel,
    // so the terraces read grey, not green glass. Two
    // green-glass deck slabs cover the exposed terrace rings
    // (mid-box top at y0 22, upper-box top at y0 30 — the
    // pyramid and upper box rise through them). The base strip
    // is south-face only: the east face carries the #42
    // roadbed-clip line (pulled to tile x -190), so no proud
    // strip may cross it. The far version needs no change: far
    // boxes render flat in the structure colour (green), never
    // through the curtain factory, so no gravel roof shows far.
    parts: [
      { type: 'box', w: 158, d: 88, h: 12, dx: -7, dz: 42 },
      { type: 'box', w: 162, d: 88, h: 12, dx: -5, dz: -46 },
      { type: 'box', w: 36, d: 44, h: 12, dx: -66, dz: -78 },
      { type: 'box', w: 150, d: 158, h: 10, y0: 12, dx: -2, dz: -2 },
      { type: 'box', w: 128, d: 136, h: 8, y0: 22, dx: -2, dz: -2 },
      { type: 'frustum', wB: 76, dB: 76, wT: 10, dT: 10, h: 8, y0: 30, flat: { color: 0x1c4536, roughness: 0.35, metalness: 0.3 } },
      // Green-glass terrace deck slabs (the grey-gravel fix).
      { type: 'box', w: 150, d: 158, h: 0.5, y0: 22, dx: -2, dz: -2, flat: { color: 0x3e6b57, roughness: 0.15, metalness: 0.4 } },
      { type: 'box', w: 128, d: 136, h: 0.5, y0: 30, dx: -2, dz: -2, flat: { color: 0x3e6b57, roughness: 0.15, metalness: 0.4 } },
      // Green-glass base strip on the south (entrance) face.
      { type: 'box', w: 158, d: 1, h: 1.5, y0: 0, dx: -7, dz: 86.5, flat: { color: 0x3e6b57, roughness: 0.15, metalness: 0.4 } },
    ],
    farParts: [
      { type: 'box', w: 158, d: 88, h: 12, dx: -7, dz: 42 },
      { type: 'box', w: 162, d: 88, h: 12, dx: -5, dz: -46 },
      { type: 'box', w: 36, d: 44, h: 12, dx: -66, dz: -78 },
      { type: 'box', w: 150, d: 158, h: 10, y0: 12, dx: -2, dz: -2 },
      { type: 'box', w: 128, d: 136, h: 8, y0: 22, dx: -2, dz: -2 },
      { type: 'frustum', wB: 76, dB: 76, wT: 10, dT: 10, h: 8, y0: 30, flat: { color: 0x1c4536, roughness: 0.35, metalness: 0.3 } },
    ],
  },
  {
    // Issue #255: Grand Hyatt Taipei （台北君悅酒店）, No. 2,
    // Songshou Rd (opened Sept 1990, architect Haigo T. H. Shen,
    // 853 rooms — EN Wikipedia / Hyatt). Height CONFLICT, resolved
    // for the published figure: EN Wikipedia 104 m / 27 stories
    // vs OSM way 137077760 height=85 / levels=25 — adopted 104 m
    // (27 floors x ~3.8 m fits it). OSM's #F5DEB3 wheat colour
    // is wrong against the satellite: the tower reads as a
    // brown-bronze gridded curtain wall. Massing: a three-sided
    // courtyard block (nickkembel.com: "shaped like a three-sided
    // courtyard home … looking down on a swimming pool on the
    // rooftop of the five-story lobby") — 18 m podium, three
    // 86 m wings around the pool court open to the south
    // (Songshou Rd entrance), octagonal terracotta roof feature
    // on the north wing (satellite). Entrance wordmark only: no
    // rooftop sign could be verified, so none is modelled.
    // Issue #255: Grand Hyatt Taipei （台北君悅酒店）, No. 2,
    // Songshou Rd (opened Sept 1990, architect Haigo T. H. Shen,
    // 853 rooms — EN Wikipedia / Hyatt). Height CONFLICT, resolved
    // for the published figure: EN Wikipedia 104 m / 27 stories
    // vs OSM way 137077760 height=85 / levels=25 — adopted 104 m
    // (27 floors x ~3.8 m fits the published figure); OSM value
    // noted as superseded.
    // REWORK (2026-10-30, user verdict: the specials read as
    // cubes): the PR's three dark-bronze slabs contradict the
    // street photo (xinyi255-rework-evidence/ref-hyatt-twtc.jpg,
    // Wikimedia) — the real hotel is PALE STONE wings + podium
    // with a dark curved-glass centre bay, stepped wing tops, a
    // planted podium roof and a GRAND HYATT rooftop sign. The
    // satellite top-down read (brown-bronze) does not survive the
    // street view, so the facade goes curtain -> prewar (pale
    // stone, dark windows) and the colour follows for the far
    // version. The U opens south toward Songshou Rd: the centre
    // bay is recessed 9 m behind the wing faces, the wings step
    // (lower slab + inset step box, tops still 100 m), the
    // octagonal roof feature is a terracotta frustum pavilion
    // (top 104 m), and the pool disc rides on the planted roof.
    // Massing shaped around the complex's 5 m service loop (the
    // #42 audit: the full-rect podium crossed the loop's south
    // and east legs). The slab segments top at 100 m and the
    // octagonal roof feature rises 4 m to the published 104 m.
    // The tower slab is three segments split by
    // the loop's E-W leg, the lobby podium sits south of the
    // slab, and a low entrance block fronts the forecourt —
    // the U/courtyard read survives, the drives stay clear.
    // Issue #288 (2026-10-31, user live report: "the north side
    // is clearly missing entire base and driveway entrance"):
    // the rework's podium covered only the SOUTH half (dz +12),
    // so the three wings and the bay (dz -17) started at y0 18
    // with nothing under them — from Xinyi Rd the tower floated
    // 18 m up and the north driveway had no entrance. References
    // (hyatt288-evidence/): OSM way 137077760, footprint
    // x[-308,-170] z[-297,-213] — the building covers the north
    // strip at ground level; the Esri satellite (north forecourt
    // + driveway loop between the wings); the north street photo
    // (ref-hyatt-exterior-trip.jpg — full-width 5-storey pale
    // podium + GRAND HYATT wordmark under the wings, forecourt +
    // driveway in front). Fix: an 18 m north base under each wing
    // and under the bay, same pale prewar stone, footprints
    // EXACTLY the wings'/bay's — the loop's north leg runs
    // between the wings in front of the bay, so no base may cross
    // it (the #42 test). The driveway entrance is a loggia
    // recessed into the bay base's north face (25 m wide, 8 m
    // deep, 7 m tall: stone canopy + two columns + dark-glass
    // lobby wall), facing the loop's north leg. A projecting
    // porte-cochere canopy over the loop road itself is NOT
    // modelled: the #42 test is a 2D footprint check and any
    // solid mass over the roadbed fails it, however high it sits.
    // The north wordmark is not modelled either — one sign per
    // structure and the south entrance keeps it; a second sign
    // is follow-up work, not this fix.
    id: 'grand-hyatt-taipei', name: 'Grand Hyatt Taipei', nameZh: '台北君悅酒店',
    lat: 25.035310, lon: 121.562638, realHeight: 104, color: 0xd8cfc0,
    site: { w: 136, d: 82, dx: 0, dz: 0 },
    facade: { kind: 'prewar', stoneColor: 0xd8cfc0, trimColor: 0xa89a80, windowGlassColor: 0x2c3a48, windowWidth: 3.2, floorHeight: 3.8, litProbability: 0.35, warmth: 0.6, seed: 255.12 },
    sign: { text: 'GRAND HYATT', w: 30, h: 3, y: 5, dx: -6, dz: 42.6, bg: '#3a2e20', fg: '#e8dcc0' },
    parts: [
      { type: 'box', w: 112, d: 32, h: 18, dx: -3, dz: 12 },
      { type: 'box', w: 108, d: 14, h: 8, dx: -6, dz: 35 },
      // Issue #294 (user: "detail the south entrance too"): the
      // south porte-cochere was a plain 8 m block. The street
      // photo (hyatt294-evidence/ref-south-portecochere-tabi.jpg)
      // shows the real form: a colonnade of massive square
      // stone-clad columns carrying the podium overhang, with
      // the dark-glass lobby wall recessed behind them and the
      // GRAND HYATT wordmark on the face above the opening.
      // Modelled the same way (ATT colonnade precedent): a
      // pale-stone canopy slab at y0 7 — just above the sign
      // (sign spans y 3.5..6.5, so the slab clears it by 0.5 m)
      // — projecting 10 m south of the face, 8 stone columns
      // 1.5 x 1.5 x 7 at 9.5 m spacing under its south edge,
      // and a dark-glass lobby wall on the face behind them.
      // The grid is offset by half a bay (4.75 m) so a 9.5 m
      // gap — not a column — stands on the sign's axis (dx -6):
      // the wordmark reads clean from the approach, as in the
      // photo (the first build put the centre column squarely
      // over the sign's middle from the on-axis view).
      // Footprint x -282.4..-206.4, z -213.9..-203.9: 0 lots
      // under it (hyatt294-lots.mjs) and the nearest roadbed
      // south is ~197 m away, so the overlap test is unaffected.
      // Near-only detail (ATT precedent): the far version keeps
      // the bare 8 m block, like ATT's colonnade.
      { type: 'box', w: 76, d: 10, h: 0.8, y0: 7, dx: -6, dz: 47, flat: 0xd8cfc0 },
      { type: 'box', w: 70, d: 1, h: 7, dx: -6, dz: 42, flat: { color: 0x232830, roughness: 0.25, metalness: 0.55 } },
      { type: 'box', w: 1.5, d: 1.5, h: 7, dx: -39.25, dz: 51, flat: 0xd8cfc0 },
      { type: 'box', w: 1.5, d: 1.5, h: 7, dx: -29.75, dz: 51, flat: 0xd8cfc0 },
      { type: 'box', w: 1.5, d: 1.5, h: 7, dx: -20.25, dz: 51, flat: 0xd8cfc0 },
      { type: 'box', w: 1.5, d: 1.5, h: 7, dx: -10.75, dz: 51, flat: 0xd8cfc0 },
      { type: 'box', w: 1.5, d: 1.5, h: 7, dx: -1.25, dz: 51, flat: 0xd8cfc0 },
      { type: 'box', w: 1.5, d: 1.5, h: 7, dx: 8.25, dz: 51, flat: 0xd8cfc0 },
      { type: 'box', w: 1.5, d: 1.5, h: 7, dx: 17.75, dz: 51, flat: 0xd8cfc0 },
      { type: 'box', w: 1.5, d: 1.5, h: 7, dx: 27.25, dz: 51, flat: 0xd8cfc0 },
      // Planted podium roof (the green hedge line in the photo) +
      // pool disc raised onto it.
      { type: 'box', w: 112, d: 32, h: 0.5, y0: 18, dx: -3, dz: 12, flat: { color: 0x4a7a3a, roughness: 0.9, metalness: 0.02 } },
      { type: 'cylinder', r: 10, h: 0.6, y0: 18.5, dx: 0, dz: 12, flat: 0x7fa8b8 },
      // Issue #288: the north base (the wings and the bay used to
      // start at y0 18 with nothing under them) + the driveway
      // entrance loggia. The base boxes copy the wings'/bay's
      // footprints exactly — the loop's north leg runs between
      // the wings in front of the bay (z ≈ -284), so a
      // full-width base would cross the roadbed and fail the #42
      // test; the gap between the wings IS the driveway. The bay
      // base is split around the loggia: a 25 m wide, 8 m deep,
      // 7 m tall recess in its north face, stone canopy over it,
      // two columns at its mouth, dark-glass lobby wall at its
      // back. The canopy's north edge (z -281) stops at the
      // loop's south edge — no solid mass over the road.
      // West base (under the west wing).
      { type: 'box', w: 30, d: 28, h: 18, dx: -44.6, dz: -17.1 },
      // East base (under the east wing).
      { type: 'box', w: 27, d: 28, h: 18, dx: 40.9, dz: -17.1 },
      // Bay base, split around the entrance loggia: west block,
      // east block, and the back block behind the porch.
      { type: 'box', w: 14, d: 16, h: 18, dx: -20.6, dz: -17 },
      { type: 'box', w: 14, d: 16, h: 18, dx: 18.4, dz: -17 },
      { type: 'box', w: 25, d: 8, h: 18, dx: -1.1, dz: -13.1 },
      // Entrance loggia: stone canopy over the porch, two columns
      // at its mouth, dark-glass lobby wall at its back.
      { type: 'box', w: 25, d: 8, h: 0.8, y0: 7, dx: -1.1, dz: -21.1, flat: 0xd8cfc0 },
      { type: 'box', w: 0.8, d: 0.8, h: 7, dx: -12.6, dz: -24.1, flat: 0xd8cfc0 },
      { type: 'box', w: 0.8, d: 0.8, h: 7, dx: 10.4, dz: -24.1, flat: 0xd8cfc0 },
      { type: 'box', w: 20, d: 1, h: 7, dx: -1.1, dz: -17.1, flat: { color: 0x232830, roughness: 0.25, metalness: 0.55 } },
      // West wing: lower slab + inset step box (stepped top, 100 m).
      { type: 'box', w: 30, d: 28, h: 64, y0: 18, dx: -44.6, dz: -17.1 },
      { type: 'box', w: 22, d: 20, h: 18, y0: 82, dx: -44.6, dz: -17.1 },
      // East wing: same step.
      { type: 'box', w: 27, d: 28, h: 64, y0: 18, dx: 40.9, dz: -17.1 },
      { type: 'box', w: 19, d: 20, h: 18, y0: 82, dx: 40.9, dz: -17.1 },
      // Centre bay: recessed dark glass (the concave bay in the
      // photo, faked as a deep recess — no curved part exists),
      // with pale floor bands across it. The bands are 2 m tall:
      // at street level in the midday sun (NW sun, south faces in
      // shadow) 1 m bands vanished and the bay read as a black
      // void (probe-hyatt-south / probe-hyatt-close); the 2 m
      // bands give the bay its floor rhythm from the south.
      // Gate 2026-10-30: the bay sits at dz -17, NOT -20 — at -20
      // its north face crossed the 5 m service loop's roadbed
      // (the #42 test failed, 90 m2); -17 clears the loop's south
      // edge by ~0.9 m, as the old slab did. The bands stay flush
      // with the bay's south face (dz -9.5).
      { type: 'box', w: 53, d: 16, h: 82, y0: 18, dx: -1.1, dz: -17, flat: { color: 0x232830, roughness: 0.25, metalness: 0.55 } },
      { type: 'box', w: 53, d: 1, h: 2, y0: 38, dx: -1.1, dz: -9.5, flat: 0xe8dcc0 },
      { type: 'box', w: 53, d: 1, h: 2, y0: 58, dx: -1.1, dz: -9.5, flat: 0xe8dcc0 },
      { type: 'box', w: 53, d: 1, h: 2, y0: 78, dx: -1.1, dz: -9.5, flat: 0xe8dcc0 },
      // Issue #299 (user live report 2026-11-02, north side): the bay's
      // dark top face read from above as a detached dark slab floating
      // over the tower — the roofline never read as one plane. The
      // satellite roof is light grey, so the bay gets a pale-stone
      // roof cap (the #300 VieShow-cap precedent): the roofline now
      // reads as one connected pale plane (wing steps + bay cap),
      // the dark glass stays on the vertical faces where it belongs.
      { type: 'box', w: 53, d: 16, h: 0.5, y0: 100, dx: -1.1, dz: -17, flat: 0xd8cfc0 },
      // Octagonal terracotta roof feature as a frustum pavilion
      // (was a flat cylinder disc — read as a floating plate).
      // Issue #299: re-seated on the bay — the old 24x24 frustum was
      // authored at dx -1, dz -10 but the renderer centred frustums
      // on the pin (see createTaipeiLandmarkTowers), so it rendered
      // 10 m north of its seat with only 12.5% of its base supported
      // (504 m2 over the courtyard void). The renderer now honours
      // dx/dz for frustums, and the feature is re-sized to the bay
      // it sits on: 20x16 base (the bay is 53x16, so the base fits
      // its depth exactly), centred on the bay (dx -1.1, dz -17),
      // 100% supported, top still 104 m.
      { type: 'frustum', wB: 20, dB: 16, wT: 14, dT: 11, h: 4, y0: 100, dx: -1.1, dz: -17, flat: 0xc98a6b },
    ],
    farParts: [
      { type: 'box', w: 112, d: 32, h: 18, dx: -3, dz: 12 },
      { type: 'box', w: 108, d: 14, h: 8, dx: -6, dz: 35 },
      // Issue #288: the north base survives into the far version
      // (all five blocks are storey mass) — the loggia dressing
      // (canopy, columns, glass) drops, as the bands and pool do.
      { type: 'box', w: 30, d: 28, h: 18, dx: -44.6, dz: -17.1 },
      { type: 'box', w: 27, d: 28, h: 18, dx: 40.9, dz: -17.1 },
      { type: 'box', w: 14, d: 16, h: 18, dx: -20.6, dz: -17 },
      { type: 'box', w: 14, d: 16, h: 18, dx: 18.4, dz: -17 },
      { type: 'box', w: 25, d: 8, h: 18, dx: -1.1, dz: -13.1 },
      { type: 'box', w: 30, d: 28, h: 64, y0: 18, dx: -44.6, dz: -17.1 },
      { type: 'box', w: 22, d: 20, h: 18, y0: 82, dx: -44.6, dz: -17.1 },
      { type: 'box', w: 27, d: 28, h: 64, y0: 18, dx: 40.9, dz: -17.1 },
      { type: 'box', w: 19, d: 20, h: 18, y0: 82, dx: 40.9, dz: -17.1 },
      { type: 'box', w: 53, d: 16, h: 82, y0: 18, dx: -1.1, dz: -17, flat: { color: 0x232830, roughness: 0.25, metalness: 0.55 } },
      // Issue #299: pale roof cap on the bay (see the near version) —
      // the far roofline reads as one connected pale plane too.
      { type: 'box', w: 53, d: 16, h: 0.5, y0: 100, dx: -1.1, dz: -17, flat: 0xd8cfc0 },
      // Issue #299: octagonal roof feature re-seated on the bay
      // (20x16 base, bay centre) — see the near version.
      { type: 'frustum', wB: 20, dB: 16, wT: 14, dT: 11, h: 4, y0: 100, dx: -1.1, dz: -17, flat: 0xc98a6b },
    ],
  },
  {
    // Issue #255: ATT 4 FUN, No. 12, Songshou Rd (opened 29 Aug
    // 2011, architect Kris Yao — EN/zh Wikipedia): the 2010
    // refit of New York New York (opened Mar 2000, American
    // modern style). Floor counts CONFLICT: EN Wikipedia 10
    // above / 3 below vs the zh-Wikipedia table's 11 above / 1
    // below (B2–B3 parking) — adopted 11 x 4.2 m = 46 m
    // ESTIMATED (flagged). OSM way 234589397, dark grey
    // (#696969): a dark-glass curtain box, setback top floor,
    // roof terraces, the 'ATT 4 FUN' facade wordmark. NO red
    // steel frame — the red frame in the user's photo is A8's
    // (see the A8 entry + xinyi255-evidence/REFERENCE_PACK.md).
    // REWORK (2026-10-30, user verdict: the specials read as
    // cubes): the night photo (xinyi255-rework-evidence/ref-att.jpg)
    // shows the slab is only half the building — its signature is
    // the SLOPED VISOR CROWN (a wide angled roof cap, high on the
    // west, dropping to the east, with the LED edge glowing
    // magenta/green along it) over an open lit GROUND COLONNADE
    // and a red ATT block at the corner. The crown is a frustum
    // with topDropX 3 (the +x edge drops; the east roof box sits
    // lower, on the dropped side); the LED edge is a thin purple
    // strip at the crown foot; the colonnade is 8 dark columns +
    // a canopy slab on the south face; the red block is the
    // ground-level brand block. Top stays 46 m (west roof box).
    id: 'att-4-fun', name: 'ATT 4 FUN', nameZh: 'ATT 4 FUN',
    lat: 25.035328, lon: 121.566041, realHeight: 46, estimated: true, color: 0x696969,
    site: { w: 54, d: 88, dx: 0, dz: 0 },
    facade: { kind: 'curtain', glassTint: 0x2e3438, frameTint: 0x1c1f22, windowWidth: 4.2, floorHeight: 4.2, litProbability: 0.5, warmth: 0.5, reflectivity: 0.6, seed: 255.13 },
    sign: { text: 'ATT 4 FUN', w: 26, h: 4, y: 30, dx: 0, dz: 42.6, bg: '#101114', fg: '#f2f2f2', accent: '#c8372d' },
    parts: [
      { type: 'box', w: 50, d: 84, h: 39 },
      // Sloped visor crown (was a flat setback box).
      { type: 'frustum', wB: 50, dB: 84, wT: 44, dT: 60, h: 5, y0: 39, topDropX: 3 },
      // LED crown edge (the magenta/green glow in the night photo).
      { type: 'box', w: 51, d: 85, h: 0.6, y0: 39, flat: { color: 0x7a2a68, roughness: 0.4, metalness: 0.3 } },
      // Roof boxes re-seated on the sloped crown (west high, east low).
      // The west box is taller so the silhouette still tops at 46 m.
      { type: 'box', w: 20, d: 14, h: 3.5, y0: 42.5, dx: -10, dz: -12 },
      { type: 'box', w: 14, d: 10, h: 2, y0: 41, dx: 12, dz: 6 },
      // Ground colonnade: 8 dark columns + canopy slab (south face).
      { type: 'box', w: 52, d: 4, h: 0.8, y0: 6, dz: 42, flat: 0x1c1f22 },
      { type: 'box', w: 0.8, d: 0.8, h: 6, dx: -21, dz: 42.5, flat: 0x1c1f22 },
      { type: 'box', w: 0.8, d: 0.8, h: 6, dx: -15, dz: 42.5, flat: 0x1c1f22 },
      { type: 'box', w: 0.8, d: 0.8, h: 6, dx: -9, dz: 42.5, flat: 0x1c1f22 },
      { type: 'box', w: 0.8, d: 0.8, h: 6, dx: -3, dz: 42.5, flat: 0x1c1f22 },
      { type: 'box', w: 0.8, d: 0.8, h: 6, dx: 3, dz: 42.5, flat: 0x1c1f22 },
      { type: 'box', w: 0.8, d: 0.8, h: 6, dx: 9, dz: 42.5, flat: 0x1c1f22 },
      { type: 'box', w: 0.8, d: 0.8, h: 6, dx: 15, dz: 42.5, flat: 0x1c1f22 },
      { type: 'box', w: 0.8, d: 0.8, h: 6, dx: 21, dz: 42.5, flat: 0x1c1f22 },
      // Red brand block at the SE corner (ground level).
      { type: 'box', w: 6, d: 3, h: 4, dx: 20, dz: 42, flat: 0xc8372d },
    ],
    farParts: [
      { type: 'box', w: 50, d: 84, h: 39 },
      { type: 'frustum', wB: 50, dB: 84, wT: 44, dT: 60, h: 5, y0: 39, topDropX: 3 },
    ],
  },
  {
    // REWORK (2026-10-30, user verdict: the specials read as
    // cubes): the night photo (xinyi255-rework-evidence/ref-bellavita.jpg)
    // shows the palace is all facade rhythm, not a flat beige
    // box — a ground-floor ARCADE of round arches with lit
    // shopfronts, tall stone PILASTERS with arched windows
    // between them, and a tall curved GLASS BAY at the corner.
    // True arches are not in the part vocabulary, so the arcade
    // reads as pier rhythm: a dark shopfront band + projecting
    // stone piers + lintel on the west (Songren Rd) and south
    // faces, tall pilasters above, and the SW corner pavilion
    // replaced by a curved glass cylinder bay. The dome is
    // flatter (h 6 -> 4, it read as a balloon) and deeper glass,
    // on a stone curb ring. Tops stay 42 m (pavilions).
    // Issue #255: Bellavita （寶麗廣塲）, No. 28, Songren Rd
    // (opened 21 Sept 2009, 9 floors above / 4 below, 49,593 m²,
    // architects P&T Group & Chu-Yuan Lee — EN Wikipedia).
    // European palace style with an atrium fountain + palms;
    // height ESTIMATED (flagged) 42 m (9 floors x ~4.5 m +
    // corner pavilions). OSM way 274646859: the satellite shows
    // the cream palace block, the central OVAL glass skylight
    // dome and the patterned roof borders (see
    // esri-xinyi-overlaid.jpg). NOT the Taichung "La Bella
    // Vita" residential tower that shares search results.
    id: 'bellavita', name: 'Bellavita', nameZh: '寶麗廣塲',
    lat: 25.039680, lon: 121.567725, realHeight: 42, estimated: true, color: 0xddd3b8,
    site: { w: 100, d: 68, dx: 0, dz: 0 },
    facade: { kind: 'prewar', stoneColor: 0xddd3b8, trimColor: 0xb5a888, windowGlassColor: 0x3a4a52, windowWidth: 3.0, floorHeight: 4.5, litProbability: 0.4, warmth: 0.7, seed: 255.14 },
    sign: { text: 'BELLAVITA', w: 34, h: 3.6, y: 12, dx: -48.6, dz: 0, rotY: -Math.PI / 2, bg: '#2e2a20', fg: '#e8d9a8' },
    parts: [
      { type: 'box', w: 96, d: 64, h: 36 },
      { type: 'box', w: 98, d: 66, h: 2, y0: 36 },
      { type: 'box', w: 14, d: 14, h: 42, dx: -40, dz: -24 },
      { type: 'box', w: 14, d: 14, h: 42, dx: 40, dz: -24 },
      { type: 'box', w: 14, d: 14, h: 42, dx: 40, dz: 24 },
      // SW corner pavilion -> curved glass bay (the arched glass
      // corner in the photo; the other three pavilions stay).
      { type: 'cylinder', r: 8, h: 36, dx: -40, dz: 24, flat: { color: 0x3a4a52, roughness: 0.12, metalness: 0.5 } },
      { type: 'cylinder', r: 8.5, h: 1, y0: 36, dx: -40, dz: 24, flat: 0xb5a888 },
      // Ground-floor arcade, west face (Songren Rd): dark
      // shopfront band + stone piers + lintel.
      { type: 'box', w: 0.3, d: 64, h: 6, y0: 0.5, dx: -48.1, flat: 0x1e1a14 },
      { type: 'box', w: 1.2, d: 1.2, h: 7, y0: 0, dx: -48.6, dz: -24, flat: 0xd8c49a },
      { type: 'box', w: 1.2, d: 1.2, h: 7, y0: 0, dx: -48.6, dz: -12, flat: 0xd8c49a },
      { type: 'box', w: 1.2, d: 1.2, h: 7, y0: 0, dx: -48.6, dz: 0, flat: 0xd8c49a },
      { type: 'box', w: 1.2, d: 1.2, h: 7, y0: 0, dx: -48.6, dz: 12, flat: 0xd8c49a },
      { type: 'box', w: 1.2, d: 1.2, h: 7, y0: 0, dx: -48.6, dz: 24, flat: 0xd8c49a },
      { type: 'box', w: 1.2, d: 66, h: 1, y0: 7, dx: -48.6, flat: 0xd8c49a },
      // Ground-floor arcade, south face: same rhythm.
      { type: 'box', w: 96, d: 0.3, h: 6, y0: 0.5, dz: 32.1, flat: 0x1e1a14 },
      { type: 'box', w: 1.2, d: 1.2, h: 7, y0: 0, dx: -36, dz: 32.6, flat: 0xd8c49a },
      { type: 'box', w: 1.2, d: 1.2, h: 7, y0: 0, dx: -18, dz: 32.6, flat: 0xd8c49a },
      { type: 'box', w: 1.2, d: 1.2, h: 7, y0: 0, dx: 0, dz: 32.6, flat: 0xd8c49a },
      { type: 'box', w: 1.2, d: 1.2, h: 7, y0: 0, dx: 18, dz: 32.6, flat: 0xd8c49a },
      { type: 'box', w: 1.2, d: 1.2, h: 7, y0: 0, dx: 36, dz: 32.6, flat: 0xd8c49a },
      { type: 'box', w: 98, d: 1.2, h: 1, y0: 7, dz: 32.6, flat: 0xd8c49a },
      // Tall stone pilasters, west face (between the arched
      // windows in the photo).
      { type: 'box', w: 1.5, d: 1.5, h: 26, y0: 8, dx: -48.6, dz: -18, flat: 0xd8c49a },
      { type: 'box', w: 1.5, d: 1.5, h: 26, y0: 8, dx: -48.6, dz: -6, flat: 0xd8c49a },
      { type: 'box', w: 1.5, d: 1.5, h: 26, y0: 8, dx: -48.6, dz: 6, flat: 0xd8c49a },
      { type: 'box', w: 1.5, d: 1.5, h: 26, y0: 8, dx: -48.6, dz: 18, flat: 0xd8c49a },
      // Tall stone pilasters, south face.
      { type: 'box', w: 1.5, d: 1.5, h: 26, y0: 8, dx: -27, dz: 32.6, flat: 0xd8c49a },
      { type: 'box', w: 1.5, d: 1.5, h: 26, y0: 8, dx: -9, dz: 32.6, flat: 0xd8c49a },
      { type: 'box', w: 1.5, d: 1.5, h: 26, y0: 8, dx: 9, dz: 32.6, flat: 0xd8c49a },
      { type: 'box', w: 1.5, d: 1.5, h: 26, y0: 8, dx: 27, dz: 32.6, flat: 0xd8c49a },
      // Oval glass skylight dome: flatter + deeper glass, on a
      // stone curb ring (was a pale balloon).
      { type: 'cylinder', r: 27, rz: 18, h: 1, y0: 36, flat: 0xb5a888 },
      { type: 'dome', rx: 26, rz: 17, h: 4, y0: 36, flat: { color: 0x7fa8a0, roughness: 0.15, metalness: 0.5 } },
    ],
    farParts: [
      { type: 'box', w: 96, d: 64, h: 36 },
      { type: 'box', w: 98, d: 66, h: 2, y0: 36 },
      { type: 'box', w: 14, d: 14, h: 42, dx: -40, dz: -24 },
      { type: 'box', w: 14, d: 14, h: 42, dx: 40, dz: -24 },
      { type: 'box', w: 14, d: 14, h: 42, dx: 40, dz: 24 },
      { type: 'cylinder', r: 8, h: 36, dx: -40, dz: 24, flat: { color: 0x3a4a52, roughness: 0.12, metalness: 0.5 } },
      { type: 'dome', rx: 26, rz: 17, h: 4, y0: 36, flat: { color: 0x7fa8a0, roughness: 0.15, metalness: 0.5 } },
    ],
  },
  {
    // Issue #289: Nan Shan Xinyi A21 Green Ring Tower （南山A21綠環塔),
    // on the former TWTC Hall 3 site — under construction (started
    // 2024-04-18, completion expected 2028; 43 floors, office +
    // dining), modelled COMPLETED, the Four Seasons (#135) precedent:
    // the designed form is what the tile shows. 232.7 m (EN Wikipedia
    // 232.6 m). Design (archasia render,
    // xinyi289-evidence/ref-a21-render.webp): a cylindrical glass
    // tower with a ring-shaped open-air platform band at ~62% height,
    // a green disc roof, a flared podium base, and a small circular
    // green-roofed annex at the south foot.
    // OSM carries no building/construction way for the site (Hall 3
    // demolished; the PBF has no parcel), so the plate is
    // design-derived, stated honestly: the pin is the published
    // coordinate (25.0356, 121.5647), tile (-30.3, -288.0); the site
    // rect takes the whole block bounded by 松壽路 (N), 市府路 (W),
    // 松智路 (E) and the 101 mall (S) — the satellite shows the
    // excavated pit spanning roughly x -139..+47, z -322..-233.
    // The tower mass is shifted 5 m south of the pin (dz 5 on every
    // part): centred on the pin, the ring band's north edge (z -316)
    // would cross the 松壽路 roadbed (south edge ≈ -314) — the
    // overlap test audits parts, not pins, and the published
    // coordinate carries ~11 m of precision, so the shift keeps the
    // mass inside the plot and clear of the road.
    id: 'nan-shan-xinyi-a21', name: 'Nan Shan Xinyi A21 Green Ring Tower', nameZh: '南山A21綠環塔',
    lat: 25.0356, lon: 121.5647, realHeight: 232.7, color: 0x7fa8a0,
    site: { w: 184, d: 88, dx: -20, dz: 16 },
    // Issue #57: pale green-tinted curtain glass, light frame.
    facade: { kind: 'curtain', glassTint: 0x5d8a80, frameTint: 0xa8b8b0, windowWidth: 2.6, floorHeight: 4.2, litProbability: 0.32, warmth: 0.5, reflectivity: 0.9, seed: 289.11 },
    parts: [
      // Flared podium base, elliptical in plan (the tower is a
      // cylinder); its north edge (z -307) stays clear of the
      // 松壽路 roadbed (south edge ≈ -314).
      { type: 'cylinder', r: 27, rz: 24, h: 7, dz: 5 },
      // Glass shaft, 225 m over the podium.
      { type: 'cylinder', r: 26, h: 225, y0: 7, dz: 5 },
      // Ring-shaped open-air platform band at ~62% height, planted
      // green, stepping 2 m out from the shaft; north edge z -311,
      // 3 m clear of the 松壽路 roadbed.
      { type: 'cylinder', r: 28, h: 4, y0: 140, dz: 5, flat: { color: 0x4a7c59, roughness: 0.9, metalness: 0.0 } },
      // Green disc roof: the published 232.7 m is the disc's top.
      { type: 'cylinder', r: 26, h: 0.7, y0: 232, dz: 5, flat: { color: 0x4a7c59, roughness: 0.9, metalness: 0.0 } },
      // Circular annex at the south foot, green roof.
      { type: 'cylinder', r: 11, h: 5, dx: -10, dz: 47 },
      { type: 'dome', rx: 11, rz: 11, h: 2, y0: 5, dx: -10, dz: 47, flat: { color: 0x4a7c59, roughness: 0.9, metalness: 0.0 } },
    ],
    farParts: [
      { type: 'cylinder', r: 27, rz: 24, h: 7, dz: 5 },
      { type: 'cylinder', r: 26, h: 225, y0: 7, dz: 5 },
      { type: 'cylinder', r: 28, h: 4, y0: 140, dz: 5, flat: { color: 0x4a7c59, roughness: 0.9, metalness: 0.0 } },
      { type: 'cylinder', r: 26, h: 0.7, y0: 232, dz: 5, flat: { color: 0x4a7c59, roughness: 0.9, metalness: 0.0 } },
      { type: 'cylinder', r: 11, h: 5, dx: -10, dz: 47 },
    ],
  },
  {
    // Issue #289: Cathay Financial Center （國泰金融中心 / 國泰金融會議廳),
    // 松仁路7號 — the hall itself is the 1F conference venue at
    // 松仁路9號; the building modelled is the 26-storey, 105 m tower
    // (completed 2002, architect Tokutoshi Torii). NOT Cathay Landmark
    // 國泰置地廣場 (registry line 640) — a different building.
    // Position/footprint from the OSM outline (way 309155290,
    // 67.0 × 117.5 m, tile (420.4, -577.7)): a wide north block
    // (x 387..454, z -636..-593) stepping narrower toward the south
    // (west edge 387 → 391.5 → 392.6 → 395.4 → 398.3; south edge
    // z ≈ -519). Satellite (xinyi289-evidence/crop-cathay.jpg): an
    // octagonal dome (~24 m across, pale, circular skylight) at the
    // north end of the roof, dark bronze-green glass mid-section, a
    // green roof garden on the south podium; the entrance photo
    // (ref-cathay.jpg) shows the dark glass tower + big curved
    // entrance canopy + giant gold-coin sculptures at the 松仁路
    // (west) entrance plaza — the canopy is modelled, the coins are
    // sculpture, not massing.
    id: 'cathay-financial-center', name: 'Cathay Financial Center', nameZh: '國泰金融中心',
    lat: 25.038205, lon: 121.569169, realHeight: 105, color: 0x2e4a3a,
    site: { w: 76, d: 122, dx: -2, dz: 0 },
    // Issue #57: dark bronze-green curtain glass.
    facade: { kind: 'curtain', glassTint: 0x2e4a3a, frameTint: 0x8a7a5a, windowWidth: 3.0, floorHeight: 3.8, litProbability: 0.3, warmth: 0.55, reflectivity: 0.88, seed: 289.12 },
    parts: [
      // Main tower slab on the north block (26F × ~3.8 m).
      { type: 'box', w: 64, d: 42, h: 99, dz: -37 },
      // Octagonal dome at the north end of the roof (the satellite's
      // pale dome with a circular skylight); its top is the published
      // 105 m.
      { type: 'dome', rx: 12, rz: 12, h: 6, y0: 99, dz: -44, flat: { color: 0xd8d2c4, roughness: 0.6, metalness: 0.1 } },
      // Stepped south podium: mid wing, then the narrower south wing.
      { type: 'box', w: 50, d: 36, h: 12, dz: 2 },
      { type: 'box', w: 44, d: 32, h: 8, dz: 34 },
      // Green roof garden on the south podium.
      { type: 'box', w: 44, d: 32, h: 0.5, y0: 8, dz: 34, flat: { color: 0x4a7c59, roughness: 0.9, metalness: 0.0 } },
      // Curved entrance canopy, proud of the west (松仁路) face.
      { type: 'box', w: 4, d: 20, h: 1, y0: 6, dx: -34, dz: -26, flat: { color: 0xd8d2c4, roughness: 0.6, metalness: 0.1 } },
    ],
    farParts: [
      { type: 'box', w: 64, d: 42, h: 99, dz: -37 },
      { type: 'dome', rx: 12, rz: 12, h: 6, y0: 99, dz: -44, flat: { color: 0xd8d2c4, roughness: 0.6, metalness: 0.1 } },
      { type: 'box', w: 50, d: 36, h: 12, dz: 2 },
      { type: 'box', w: 44, d: 32, h: 8, dz: 34 },
    ],
  },
  {
    // Issue #289: Walsin Lihwa Building （華新麗華大廈), 松智路1號,
    // A6 plot — 134.6 m, 27 floors, completed 2009 (Wikipedia; one
    // EIA filing gives 125.66 m, the registry carries the published
    // 134.6 m). Position/footprint from the OSM outline (way
    // 228938182, 51.4 × 59.7 m, tile (112.6, -628.1)): an
    // essentially axis-aligned rect with small jogs/notches. Photo
    // (xinyi289-evidence/ref-walsin.jpg): a dark glass curtain tower
    // with strong horizontal banding, a stepped/notched crown with a
    // dark cap, over a pale stone-clad podium base. 松智路9巷 runs
    // along the parcel's south edge (z -543) and up its east side
    // (x 145–148); the plate is trimmed west of it.
    id: 'walsin-lihwa-building', name: 'Walsin Lihwa Building', nameZh: '華新麗華大廈',
    lat: 25.038659, lon: 121.566116, realHeight: 134.6, color: 0x2c3540,
    site: { w: 56, d: 64, dx: 0, dz: 0 },
    // Issue #57: dark curtain glass, pale stone podium.
    facade: { kind: 'curtain', glassTint: 0x1b2836, frameTint: 0x6d7885, windowWidth: 3.2, floorHeight: 3.6, litProbability: 0.32, warmth: 0.55, reflectivity: 0.9, seed: 289.13 },
    parts: [
      // Pale stone-clad podium base.
      { type: 'box', w: 49, d: 57, h: 10, facade: { kind: 'prewar', stoneColor: 0xd8d2c4, trimColor: 0xb5a888, windowGlassColor: 0x2c3e50, windowWidth: 3.0, floorHeight: 4.0, litProbability: 0.3, warmth: 0.6, seed: 289.14 } },
      // Dark glass shaft, 112 m over the podium.
      { type: 'box', w: 46, d: 54, h: 112, y0: 10 },
      // Strong horizontal banding: thin pale band courses at three
      // heights, 0.3 m proud of the shaft.
      { type: 'box', w: 46.6, d: 54.6, h: 0.4, y0: 40, flat: 0xb5a888 },
      { type: 'box', w: 46.6, d: 54.6, h: 0.4, y0: 75, flat: 0xb5a888 },
      { type: 'box', w: 46.6, d: 54.6, h: 0.4, y0: 110, flat: 0xb5a888 },
      // Stepped/notched crown: two steps + a dark cap; the cap's top
      // is the published 134.6 m.
      { type: 'box', w: 40, d: 48, h: 6, y0: 122 },
      { type: 'box', w: 32, d: 40, h: 4, y0: 128 },
      { type: 'box', w: 28, d: 36, h: 2.6, y0: 132, flat: 0x1e242c },
    ],
    farParts: [
      { type: 'box', w: 49, d: 57, h: 10, facade: { kind: 'prewar', stoneColor: 0xd8d2c4, trimColor: 0xb5a888, windowGlassColor: 0x2c3e50, windowWidth: 3.0, floorHeight: 4.0, litProbability: 0.3, warmth: 0.6, seed: 289.14 } },
      { type: 'box', w: 46, d: 54, h: 112, y0: 10 },
      { type: 'box', w: 40, d: 48, h: 6, y0: 122 },
      { type: 'box', w: 28, d: 36, h: 2.6, y0: 132, flat: 0x1e242c },
    ],
  },
  {
    // Issue #289: Taipei Vie Show Cinemas Xinyi （台北信義威秀影城),
    // 松壽路20號, A16/A17 plots — opened 1998-01-24 as Warner Village
    // （華納威秀）, Taiwan's first cinema named 影城; 15 halls, 2,681
    // seats, incl. 4DX. Two blocks in an H-shape around a central
    // courtyard, connected by a 2F skybridge (char.tw). West (A16)
    // block = 3 floors (halls 1–11 on 3F; 1F shops, 2F ticket office
    // / food court); east (A17) block = 2 floors (halls 12–18 on 2F;
    // 1F shops). The signature is the bright-red building masses
    // around the courtyard ("信義威秀中庭空間，鮮紅色建築主體，反而是
    // 大眾對它的主要印象" — char.tw), with movie publicity boards in
    // the courtyard and the main entry from the side courtyard /
    // skybridge to the 2F ticket office. Heights ESTIMATED (flagged):
    // west 20 m (5+6+9), east 14 m (5+9).
    // Position/footprint: the east block is OSM way 269773066
    // (48.2 × 84.9 m, tile (226.7, -253.5)) — OSM names it "新光三越
    // 台北信義新天地 A9", but it is the VieShow building, not A9
    // (the A9 registry comment already records this). The west block
    // has no OSM building outline; its plate comes from parcel way
    // 555866070 (A16, 40.8 × 95.0 m, tile (164.8, -259.3)), trimmed
    // east of 松壽路16巷 and the service-drive stub at z -233 (the
    // #42 trim convention). A11's skybridge toward VieShow across
    // Songshou Rd is NOT modelled (it would cross the roadbed).
    id: 'vieshow-cinemas-xinyi', name: 'Vie Show Cinemas Taipei Hsin Yi', nameZh: '台北信義威秀影城',
    lat: 25.035336, lon: 121.566960, realHeight: 20, estimated: true, color: 0xefe9dc,
    site: { w: 112, d: 100, dx: 0, dz: 0 },
    // Issue #300 (2026-11-07): the user's live read was "big red
    // cube" — both blocks were solid red with flat red roofs, the
    // marquee only on the south face, the skybridge dark red and
    // occluded, the courtyard poster board a blank cream slab. The
    // real building is red AND white ("兩棟紅白相間建築物",
    // vscinemas description; the TechNews daytime photo and the
    // vscinemas night photo in vieshow300-evidence/refs/): white
    // faces with red horizontal bands, a huge red film-strip in a
    // blue frame with a film-reel hub over the VIESHOW sign, a row
    // of colourful shopfront billboards at ground level, and
    // open-air balcony levels with railings. The blocks below are
    // now warm white with red bands; the marquee sculpture, the
    // colourful poster boards and a white skybridge with a red base
    // make the courtyard legible from the helicopter angles.
    // Facade treatment never renders — every part carries its own
    // flat override — it is pinned here so the structure resolves
    // a facade treatment like every other landmark.
    facade: { kind: 'prewar', stoneColor: 0xefe9dc, trimColor: 0x7e1a12, windowGlassColor: 0x2c3e50, windowWidth: 3.0, floorHeight: 4.0, litProbability: 0.35, warmth: 0.6, seed: 289.15 },
    // The marquee on the south face (toward the 101 mall), resized
    // #300: the VIESHOW board is now 24x4 at y 9, sitting below the
    // blue marquee frame (y 11.5..19.5) — the old 24x7 board at y 12
    // filled the frame zone with black.
    sign: { text: 'VIESHOW', w: 24, h: 4, y: 9, dx: -31.4, dz: 46.5, bg: '#14100e', fg: '#ffd23e', accent: '#d21f1f' },
    parts: [
      // West (A16) block, 3 floors, warm white with red bands — 19.5 m
      // + the 0.5 m grey roof cap below = the 20 m realHeight exactly
      // (taipei.test.mjs: massing must top out at its true height).
      { type: 'box', w: 36, d: 92, h: 19.5, dx: -31.4, flat: { color: 0xefe9dc, roughness: 0.85, metalness: 0.05 } },
      // East (A17) block, 2 floors, warm white with red bands.
      { type: 'box', w: 46, d: 83, h: 14, dx: 29.1, dz: 6, flat: { color: 0xefe9dc, roughness: 0.85, metalness: 0.05 } },
      // Red wrap bands, both blocks (proud 0.3 m all round — the
      // "紅白相間" banding in the reference photos).
      { type: 'box', w: 36.6, d: 92.6, h: 1.2, y0: 5.4, dx: -31.4, flat: 0xa82318 },
      { type: 'box', w: 36.6, d: 92.6, h: 1.2, y0: 11.4, dx: -31.4, flat: 0xa82318 },
      { type: 'box', w: 46.6, d: 83.6, h: 1.0, y0: 4.5, dx: 29.1, dz: 6, flat: 0xa82318 },
      { type: 'box', w: 46.6, d: 83.6, h: 1.0, y0: 9.5, dx: 29.1, dz: 6, flat: 0xa82318 },
      // Red columns breaking the west block's south + west faces
      // into bays (proud ~0.7 m; the south pair flanks the marquee
      // frame, the west row matches the balcony rhythm).
      { type: 'box', w: 0.8, d: 0.8, h: 20, dx: -46.5, dz: 46.4, flat: 0x8c1d14 },
      { type: 'box', w: 0.8, d: 0.8, h: 20, dx: -16.5, dz: 46.4, flat: 0x8c1d14 },
      { type: 'box', w: 0.8, d: 0.8, h: 20, dx: -49.7, dz: -30, flat: 0x8c1d14 },
      { type: 'box', w: 0.8, d: 0.8, h: 20, dx: -49.7, dz: -10, flat: 0x8c1d14 },
      { type: 'box', w: 0.8, d: 0.8, h: 20, dx: -49.7, dz: 10, flat: 0x8c1d14 },
      { type: 'box', w: 0.8, d: 0.8, h: 20, dx: -49.7, dz: 30, flat: 0x8c1d14 },
      // 2F skybridge across the courtyard, rebuilt #300: white with
      // a red base band and a dark glass band on its south face —
      // the old dark-red bridge vanished against the red blocks.
      // (Roof way 1339263105: x 184.5..200, z -272.2..-267.3.)
      { type: 'box', w: 20, d: 6, h: 5, y0: 6.5, dx: -3.6, dz: -10.2, flat: { color: 0xf2ede2, roughness: 0.85, metalness: 0.05 } },
      { type: 'box', w: 20.4, d: 6.4, h: 0.8, y0: 6.5, dx: -3.6, dz: -10.2, flat: 0xa82318 },
      { type: 'box', w: 18, d: 0.3, h: 2, y0: 8.5, dx: -3.6, dz: -7.5, flat: 0x2c3540 },
      // Marquee sculpture on the west block's south face: the blue
      // frame, the red film-strip and the white reel hub from the
      // reference photos. (The photos also show a pole + finial above
      // the roofline, but no part may top above the 20 m realHeight —
      // taipei.test.mjs — so the pole is not modelled.)
      { type: 'box', w: 1, d: 0.5, h: 8, y0: 11.5, dx: -45.4, dz: 46.6, flat: 0x1d4e9e },
      { type: 'box', w: 1, d: 0.5, h: 8, y0: 11.5, dx: -17.4, dz: 46.6, flat: 0x1d4e9e },
      { type: 'box', w: 29, d: 0.5, h: 1, y0: 18.5, dx: -31.4, dz: 46.6, flat: 0x1d4e9e },
      { type: 'box', w: 29, d: 0.5, h: 1, y0: 11.5, dx: -31.4, dz: 46.6, flat: 0x1d4e9e },
      { type: 'box', w: 24, d: 0.5, h: 2.5, y0: 14.5, dx: -31.4, dz: 46.7, flat: 0xd21f1f },
      { type: 'box', w: 3, d: 0.6, h: 3, y0: 14.25, dx: -31.4, dz: 46.8, flat: 0xf5f2ea },
      // Dark shopfront band at ground level, west block south face.
      { type: 'box', w: 36, d: 0.4, h: 5, y0: 0.5, dx: -31.4, dz: 46.2, flat: 0x1e1a14 },
      // Colourful shopfront billboards on the dark band (the ad
      // panels in the reference photos), between the red columns.
      { type: 'box', w: 8, d: 0.4, h: 3.5, y0: 1, dx: -41.5, dz: 46.5, flat: 0xc23a2e },
      { type: 'box', w: 8, d: 0.4, h: 3.5, y0: 1, dx: -31.4, dz: 46.5, flat: 0xe07b2a },
      { type: 'box', w: 8, d: 0.4, h: 3.5, y0: 1, dx: -21.5, dz: 46.5, flat: 0x2a5a9e },
      // Movie-poster boards on the courtyard faces (three colourful
      // panels per face, replacing the single blank cream slab that
      // read as a white rectangle from the east).
      { type: 'box', w: 0.4, d: 5.5, h: 6, y0: 6, dx: -12.8, dz: 4, flat: 0xc23a2e },
      { type: 'box', w: 0.4, d: 5.5, h: 6, y0: 6, dx: -12.8, dz: 12, flat: 0x2a5a9e },
      { type: 'box', w: 0.4, d: 5.5, h: 6, y0: 6, dx: -12.8, dz: 20, flat: 0xe07b2a },
      { type: 'box', w: 0.4, d: 5.5, h: 6, y0: 6, dx: 5.8, dz: 4, flat: 0x2a5a9e },
      { type: 'box', w: 0.4, d: 5.5, h: 6, y0: 6, dx: 5.8, dz: 12, flat: 0xe07b2a },
      { type: 'box', w: 0.4, d: 5.5, h: 6, y0: 6, dx: 5.8, dz: 20, flat: 0xc23a2e },
      // Billboard wall on the east block's south face (the big ad
      // panels in the TechNews photo).
      { type: 'box', w: 12, d: 0.4, h: 6, y0: 6, dx: 15, dz: 47.8, flat: 0x2a5a9e },
      { type: 'box', w: 12, d: 0.4, h: 6, y0: 6, dx: 29, dz: 47.8, flat: 0xe07b2a },
      { type: 'box', w: 12, d: 0.4, h: 6, y0: 6, dx: 43, dz: 47.8, flat: 0x1e1a14 },
      // Grey roof caps (the roofs were flat red planes from above).
      // The west cap sits on the 19.5 m block and tops out at exactly
      // 20 m; the west block carries no rooftop boxes (any box on its
      // roof would top above the 20 m realHeight). The east block's
      // cap + stone box + AC units all top at or below 20 m.
      { type: 'box', w: 34, d: 90, h: 0.5, y0: 19.5, dx: -31.4, flat: 0x3a3f45 },
      { type: 'box', w: 44, d: 81, h: 0.5, y0: 14, dx: 29.1, dz: 6, flat: 0x3a3f45 },
      { type: 'box', w: 6, d: 8, h: 2, y0: 14, dx: 29.1, dz: 6, flat: 0xcfc9bb },
      { type: 'box', w: 3, d: 3, h: 1, y0: 14, dx: 15, dz: -20, flat: 0x8a8a8a },
      { type: 'box', w: 3, d: 3, h: 1, y0: 14, dx: 43, dz: 25, flat: 0x8a8a8a },
    ],
    farParts: [
      { type: 'box', w: 36, d: 92, h: 19.5, dx: -31.4, flat: { color: 0xefe9dc, roughness: 0.85, metalness: 0.05 } },
      { type: 'box', w: 46, d: 83, h: 14, dx: 29.1, dz: 6, flat: { color: 0xefe9dc, roughness: 0.85, metalness: 0.05 } },
      { type: 'box', w: 20, d: 6, h: 5, y0: 6.5, dx: -3.6, dz: -10.2, flat: { color: 0xf2ede2, roughness: 0.85, metalness: 0.05 } },
      { type: 'box', w: 20.4, d: 6.4, h: 0.8, y0: 6.5, dx: -3.6, dz: -10.2, flat: 0xa82318 },
      { type: 'box', w: 36.6, d: 92.6, h: 1.2, y0: 5.4, dx: -31.4, flat: 0xa82318 },
      { type: 'box', w: 36.6, d: 92.6, h: 1.2, y0: 11.4, dx: -31.4, flat: 0xa82318 },
      { type: 'box', w: 46.6, d: 83.6, h: 1.0, y0: 4.5, dx: 29.1, dz: 6, flat: 0xa82318 },
      { type: 'box', w: 46.6, d: 83.6, h: 1.0, y0: 9.5, dx: 29.1, dz: 6, flat: 0xa82318 },
      { type: 'box', w: 34, d: 90, h: 0.5, y0: 19.5, dx: -31.4, flat: 0x3a3f45 },
      { type: 'box', w: 44, d: 81, h: 0.5, y0: 14, dx: 29.1, dz: 6, flat: 0x3a3f45 },
    ],
  },
  {
    // 64 m above ground, built 2023 (Wikipedia / Farglory). The
    // great shallow dome over an elliptical drum — the signature is
    // the dome itself. The published structural height, 74.5 m,
    // measures from the sunken field 10.5 m below grade; the massing
    // height is the 64 m that stands above the street. Interior
    // span 230 × 170 m (zh-Wikipedia); the drum takes that span as
    // its exterior ellipse, which also keeps its south rim clear of
    // Zhongxiao Road's roadbed (~99 m from the centre to its edge).
    id: 'taipei-dome', name: 'Taipei Dome', nameZh: '臺北大巨蛋',
    lat: 25.042306, lon: 121.560083, realHeight: 64, color: 0xcfc9bb,
    site: { w: 270, d: 200, dx: 0, dz: 0 },
    // Issue #283 (2026-10-30): the aerial photo
    // (xinyi283-evidence/refs/ref-dome.webp) shows the drum's 2 pale
    // panel bands over a dark glass base strip — now flush cylinders
    // (same radii, no footprint change) — plus a Gate 1 canopy under
    // the glyph band on the north rim.
    facade: { kind: 'curtain', glassTint: 0xb7b1a1, frameTint: 0xa39c8c, windowWidth: 7.6, floorHeight: 5.5, litProbability: 0.05, warmth: 0.5, reflectivity: 0.5, seed: 57.21 },
    sign: { glyphs: 7, w: 40, h: 4.5, y: 11, dx: 0, dz: -95.4, rotY: Math.PI, bg: '#3a3f45', fg: '#ddd6c2' },
    parts: [
      { type: 'cylinder', r: 125, rz: 95, h: 22 },
      // Dark glass base strip (h 3) + 2 pale panel bands, flush.
      { type: 'cylinder', r: 125, rz: 95, h: 3, y0: 0, flat: 0x2c3540 },
      { type: 'cylinder', r: 125, rz: 95, h: 1.5, y0: 8, flat: 0xd8d2c2 },
      { type: 'cylinder', r: 125, rz: 95, h: 1.5, y0: 16, flat: 0xd8d2c2 },
      // Gate 1 canopy + colonnade, north rim (under the glyph band).
      { type: 'box', w: 30, d: 4, h: 1, y0: 6.5, dz: -96, flat: 0x3a3f45 },
      { type: 'cylinder', r: 0.6, h: 6.5, dx: -10, dz: -97, flat: 0x3a3f45 },
      { type: 'cylinder', r: 0.6, h: 6.5, dx: 10, dz: -97, flat: 0x3a3f45 },
      // The cap is a smooth titanium shell: the curtain factory's
      // hardcoded dark gravel-roof branch would take over its
      // up-facing normals, so the cap wears a flat silvery metal
      // tone instead (the drum keeps the panel grid).
      { type: 'dome', rx: 125, rz: 95, h: 42, y0: 22, flat: { color: 0xcac5b6, roughness: 0.42, metalness: 0.35 } },
    ],
    farParts: [
      { type: 'cylinder', r: 125, rz: 95, h: 22 },
      { type: 'dome', rx: 125, rz: 95, h: 42, y0: 22 },
    ],
  },
  {
    // 30.4 m, completed 1972 — the official building data carried in
    // the zh-Wikipedia article body (the infobox's 29.6 m is the
    // rounded figure); a 100 m-square hall on a raised terrace in
    // Zhongshan Park, kept as hall mass only — the park around it
    // stays open ground. The upswept palace roof is STYLIZED at
    // massing level (the simplicity-over-fidelity rule): two stepped
    // frustum tiers read as the rising eaves, a ridge closes the
    // peak, and four corner pylon blocks mark the upturned corners;
    // the roof's true curvature is not modelled. The published
    // coordinate (25.0400, 121.5600) is rounded to the arc second and
    // lands ~30 m west of the building; lat/lon below is refined so
    // the mass stands on the OSM footprint the geodata itself
    // carries (−475.1, −776.5; 112.1 × 114.6 m).
    id: 'sun-yat-sen-memorial-hall', name: 'Sun Yat-sen Memorial Hall', nameZh: '國父紀念館',
    lat: 25.04001, lon: 121.5603, realHeight: 30.4, color: 0x9c8a66,
    site: { w: 124, d: 124, dx: 0, dz: 0 },
    // Issue #57: warm sandstone walls; the palace roof tiers, ridge
    // and corner pylons stay flat ochre (glazed-tile tone), the
    // terrace flat stone. A gold glyph band marks the entrance.
    facade: { kind: 'prewar', stoneColor: 0xbfae8e, trimColor: 0x9a8a68, windowGlassColor: 0x2c3844, windowWidth: 3.2, floorHeight: 5.2, litProbability: 0.22, warmth: 0.7, seed: 57.22 },
    sign: { glyphs: 6, w: 30, h: 3, y: 11.5, dx: 0, dz: 48.4, bg: '#4a3826', fg: '#e8cf9a' },
    parts: [
      { type: 'box', w: 108, d: 108, h: 1.5, flat: 0xa89a80 },
      { type: 'box', w: 96, d: 96, h: 15.5, y0: 1.5 },
      { type: 'frustum', wB: 104, dB: 104, wT: 90, dT: 90, h: 4, y0: 17, flat: 0xa06a42 },
      { type: 'frustum', wB: 90, dB: 90, wT: 74, dT: 74, h: 3.5, y0: 21, flat: 0xa06a42 },
      { type: 'ridge', w: 74, d: 74, h: 0, ridgeH: 5.9, y0: 24.5, flat: 0xa06a42 },
      { type: 'box', w: 5, d: 5, h: 3.5, y0: 21, dx: -42, dz: -42, flat: 0xa06a42 },
      { type: 'box', w: 5, d: 5, h: 3.5, y0: 21, dx: 42, dz: -42, flat: 0xa06a42 },
      { type: 'box', w: 5, d: 5, h: 3.5, y0: 21, dx: -42, dz: 42, flat: 0xa06a42 },
      { type: 'box', w: 5, d: 5, h: 3.5, y0: 21, dx: 42, dz: 42, flat: 0xa06a42 },
    ],
  },
  {
    // Batch 3 (issue #43). 151 m: this is the Taipei City Hall Bus
    // Station complex (市府轉運站, 忠孝東路五段10號) — W Taipei
    // occupies floors 8–31 of the tower. Height 151 m per
    // Wikipedia's tallest-buildings list and its Xinyi Planning
    // District table (the complex's own article says 150 m; the
    // OSM outline, way 312729918 at 160.3 × 85.6 m, is tagged
    // 145.4 m — the published 151 m is used). The complex is
    // built AROUND its bus loop: a service roadbed in the geodata
    // rings the station court through the middle of the outline,
    // and the merged Keelung Road roadbed swath clips the
    // outline's west strip, so the podium is massed as the three
    // blocks that stand clear of every roadbed — the south
    // (Uni-Hankyu) block, the north strip and the east block —
    // with the tower on the east block, where the hotel slab
    // actually rises. Issue #43 audit: min clearance 1.4 m,
    // overlap 0.
    id: 'w-taipei', name: 'W Taipei', nameZh: '台北W飯店',
    lat: 25.0405433, lon: 121.5647998, realHeight: 151, color: 0x8fa8b8,
    site: { w: 168, d: 104, dx: 26, dz: -4 },
    // Issue #283 (2026-10-30): the night photo
    // (xinyi283-evidence/refs/ref-w.png) shows the tower's signature
    // — a red-lit vertical fin strip up the south face by the W mark
    // — under a setback crown cap, over a projecting entrance canopy.
    // The tower box shortens by the cap height (top stays 151); the
    // batch-3 test's tower-top assertion is updated with a written
    // reason.
    facade: { kind: 'curtain', glassTint: 0x18222c, frameTint: 0x8b95a1, windowWidth: 2.8, floorHeight: 4.2, litProbability: 0.36, warmth: 0.6, reflectivity: 0.92, seed: 57.23 },
    sign: { text: 'W', w: 12, h: 12, y: 130, dx: 73, dz: 14.4, bg: '#10151b', fg: '#f2f2f2' },
    parts: [
      { type: 'box', w: 128, d: 14, h: 17, dx: 14, dz: 36.2 },
      { type: 'box', w: 96, d: 13, h: 17, dx: 34, dz: -34.3 },
      { type: 'box', w: 58, d: 58, h: 17, dx: 73, dz: -8 },
      { type: 'box', w: 52, d: 40, h: 126, y0: 17, dx: 73, dz: -6 },
      // Setback crown cap (top stays 151). A box, not a frustum:
      // the renderer centres frustums on the landmark pin, so a
      // frustum cap would render over the pin instead of the tower
      // — and the #42 audit reads frustums pin-centred, so it
      // overlapped roads by 14 m².
      { type: 'box', w: 46, d: 34, h: 8, y0: 143, dx: 73, dz: -6 },
      // Red vertical fin strip on the tower's south face, by the W sign.
      { type: 'box', w: 2, d: 1, h: 120, y0: 20, dx: 60, dz: 14.5, flat: 0xc8372d },
      // Tower fins, east + west faces.
      { type: 'box', w: 1, d: 1.5, h: 126, y0: 17, dx: 46.7, dz: -16, flat: 0x8b95a1 },
      { type: 'box', w: 1, d: 1.5, h: 126, y0: 17, dx: 46.7, dz: 0, flat: 0x8b95a1 },
      { type: 'box', w: 1, d: 1.5, h: 126, y0: 17, dx: 46.7, dz: 8, flat: 0x8b95a1 },
      { type: 'box', w: 1, d: 1.5, h: 126, y0: 17, dx: 99.3, dz: -16, flat: 0x8b95a1 },
      { type: 'box', w: 1, d: 1.5, h: 126, y0: 17, dx: 99.3, dz: 0, flat: 0x8b95a1 },
      { type: 'box', w: 1, d: 1.5, h: 126, y0: 17, dx: 99.3, dz: 8, flat: 0x8b95a1 },
      // Entrance canopy + colonnade on the east podium block.
      { type: 'box', w: 24, d: 4, h: 1, y0: 6, dx: 73, dz: 21, flat: 0x10151b },
      { type: 'cylinder', r: 0.5, h: 6, dx: 65, dz: 22.5, flat: 0x8b95a1 },
      { type: 'cylinder', r: 0.5, h: 6, dx: 81, dz: 22.5, flat: 0x8b95a1 },
    ],
    farParts: [
      { type: 'box', w: 128, d: 14, h: 17, dx: 14, dz: 36.2 },
      { type: 'box', w: 96, d: 13, h: 17, dx: 34, dz: -34.3 },
      { type: 'box', w: 58, d: 58, h: 17, dx: 73, dz: -8 },
      { type: 'box', w: 52, d: 40, h: 126, y0: 17, dx: 73, dz: -6 },
      { type: 'box', w: 46, d: 34, h: 8, y0: 143, dx: 73, dz: -6 },
    ],
  },
  {
    // Batch 3 (issue #43). The 1937 tobacco factory (製菸工廠):
    // a 165 × 93 m two-storey Baroque-revival hall around a
    // central courtyard (zh-Wikipedia; OSM relation 3067837
    // measures 167.1 × 95.7 m), massed as one hall block under a
    // ridge roof — the courtyard is not cut out (hall mass only,
    // the park around it stays open; the SYS Hall precedent) —
    // plus the boiler room (鍋爐房, OSM way 228920411) and its
    // chimney SE of the hall, the park's two recognisable parts.
    // No published chimney height exists and no height tag was
    // found for it in OSM: the chimney's 30 m is an ESTIMATE, from
    // the stack's proportion against the two-storey hall in
    // photographs of the park, and it is the entry's tallest
    // part, so realHeight follows it. Issue #43 audit: min
    // clearance 7.9 m, overlap 0.
    id: 'songshan-cultural-park', name: 'Songshan Cultural and Creative Park', nameZh: '松山文創園區',
    lat: 25.0436127, lon: 121.5602251, realHeight: 30, color: 0x8a6a54,
    site: { w: 244, d: 140, dx: 33, dz: 18 },
    // Issue #283 (2026-10-30): the factory hall gains a west
    // entrance portico (columns + canopy, under the glyph band) and
    // pilasters on its west + south faces; the chimney gains a cap
    // ring (top stays 30) and the boiler room a cap (top 10).
    facade: { kind: 'prewar', stoneColor: 0x9a6a52, trimColor: 0x7c5540, windowGlassColor: 0x232f3a, windowWidth: 3.2, floorHeight: 5.0, litProbability: 0.28, warmth: 0.72, seed: 57.24 },
    sign: { glyphs: 6, w: 38, h: 3.4, y: 7.2, dx: -82.9, dz: 0, rotY: -Math.PI / 2, bg: '#4a3226', fg: '#e6d9c3' },
    parts: [
      { type: 'box', w: 165, d: 93, h: 10 },
      { type: 'ridge', w: 165, d: 93, h: 0, ridgeH: 4, y0: 10, flat: 0x6e4a38 },
      // West entrance portico (under the glyph band) + hall pilasters.
      { type: 'box', w: 4, d: 30, h: 1, y0: 4, dx: -84, dz: 0, flat: 0x7c5540 },
      { type: 'cylinder', r: 0.5, h: 4, dx: -85.5, dz: -10, flat: 0x7c5540 },
      { type: 'cylinder', r: 0.5, h: 4, dx: -85.5, dz: -3, flat: 0x7c5540 },
      { type: 'cylinder', r: 0.5, h: 4, dx: -85.5, dz: 3, flat: 0x7c5540 },
      { type: 'cylinder', r: 0.5, h: 4, dx: -85.5, dz: 10, flat: 0x7c5540 },
      { type: 'box', w: 1, d: 1.5, h: 10, dx: -83, dz: -30, flat: 0xb08a6e },
      { type: 'box', w: 1, d: 1.5, h: 10, dx: -83, dz: -10, flat: 0xb08a6e },
      { type: 'box', w: 1, d: 1.5, h: 10, dx: -83, dz: 10, flat: 0xb08a6e },
      { type: 'box', w: 1, d: 1.5, h: 10, dx: -83, dz: 30, flat: 0xb08a6e },
      { type: 'box', w: 1.5, d: 1, h: 10, dx: -60, dz: 47, flat: 0xb08a6e },
      { type: 'box', w: 1.5, d: 1, h: 10, dx: -20, dz: 47, flat: 0xb08a6e },
      { type: 'box', w: 1.5, d: 1, h: 10, dx: 20, dz: 47, flat: 0xb08a6e },
      { type: 'box', w: 1.5, d: 1, h: 10, dx: 60, dz: 47, flat: 0xb08a6e },
      { type: 'box', w: 17, d: 25, h: 8, dx: 140.4, dz: 69.3 },
      // Boiler-room cap (top 10). A box, not a ridge: the renderer
      // centres ridges on the landmark pin, so a ridge would render
      // over the hall instead of the offset boiler room.
      { type: 'box', w: 17, d: 25, h: 2, y0: 8, dx: 140.4, dz: 69.3, flat: 0x6e4a38 },
      { type: 'cylinder', r: 3.2, h: 30, dx: 140.4, dz: 61.6, flat: 0x8a5a44 },
      // Chimney cap ring (top stays 30).
      { type: 'cylinder', r: 3.8, h: 1, y0: 29, dx: 140.4, dz: 61.6, flat: 0x7c5540 },
    ],
    farParts: [
      { type: 'box', w: 165, d: 93, h: 10 },
      { type: 'box', w: 17, d: 25, h: 8, dx: 140.4, dz: 69.3 },
      { type: 'cylinder', r: 3.2, h: 30, dx: 140.4, dz: 61.6 },
    ],
  },
  {
    // Batch 3 (issue #43). 誠品生活松菸 is the retail inside the
    // Taipei New Horizon Building (臺北文創大樓, Toyo Ito) — the
    // terraced crescent at the park's NE corner (OSM way
    // 229059792, 164.7 × 68.4 m): the mall at B1–3F, eslite
    // hotel and offices above, 14 storeys. NO height in metres
    // is published anywhere (only floor counts), so 63 m is an
    // ESTIMATE — 14 levels at a 4.5 m mixed mall/office/hotel
    // floor-to-floor average — and the entry is flagged
    // estimated. The OSM building parts step down across the
    // west half (the terraces); the slab sits on the outline's
    // southern two-thirds, clear of the park service roadbed
    // that dips across the outline's north edge. Issue #43
    // audit: min clearance 2.3 m, overlap 0.
    id: 'eslite-spectrum-songyan', name: 'Eslite Spectrum Songyan', nameZh: '誠品生活松菸',
    lat: 25.0445705, lon: 121.5613061, realHeight: 63, estimated: true, color: 0xb0aca2,
    site: { w: 156, d: 68, dx: -8, dz: 4 },
    // Issue #283 (2026-10-30): the design reference
    // (xinyi283-evidence/refs/ref-eslite.jpg) shows a pale stone fin
    // grid over ribbon windows with a terraced roofline stepping
    // down. The west block becomes 3 terrace steps (34/24/14,
    // stepping down west); the main slab's south face gains a fin
    // grid (fins clear of the eslite wordmark band) + 2 horizontal
    // bands, and an entrance canopy under the sign.
    facade: { kind: 'prewar', stoneColor: 0xcac2b2, trimColor: 0xa39a88, windowGlassColor: 0x26313e, windowWidth: 2.6, floorHeight: 4.5, windowRatioX: 0.78, windowRatioY: 0.62, litProbability: 0.34, warmth: 0.62, seed: 57.25 },
    sign: { text: 'eslite', w: 40, h: 4.6, y: 10, dx: 2, dz: 30.4, bg: '#173f35', fg: '#f0ead8' },
    parts: [
      { type: 'box', w: 120, d: 46, h: 63, dx: 2, dz: 7 },
      // Fin grid, south face (clear of the wordmark band, dx -18..22).
      { type: 'box', w: 1, d: 1, h: 63, dx: -45, dz: 30.5, flat: 0xd8d2c4 },
      { type: 'box', w: 1, d: 1, h: 63, dx: -33, dz: 30.5, flat: 0xd8d2c4 },
      { type: 'box', w: 1, d: 1, h: 63, dx: -21, dz: 30.5, flat: 0xd8d2c4 },
      { type: 'box', w: 1, d: 1, h: 63, dx: 27, dz: 30.5, flat: 0xd8d2c4 },
      { type: 'box', w: 1, d: 1, h: 63, dx: 39, dz: 30.5, flat: 0xd8d2c4 },
      { type: 'box', w: 1, d: 1, h: 63, dx: 51, dz: 30.5, flat: 0xd8d2c4 },
      { type: 'box', w: 120, d: 1, h: 1.5, y0: 20, dx: 2, dz: 30.5, flat: 0xd8d2c4 },
      { type: 'box', w: 120, d: 1, h: 1.5, y0: 40, dx: 2, dz: 30.5, flat: 0xd8d2c4 },
      // Entrance canopy + colonnade under the eslite sign.
      { type: 'box', w: 44, d: 3, h: 1, y0: 6, dx: 2, dz: 31.5, flat: 0xa39a88 },
      { type: 'cylinder', r: 0.5, h: 6, dx: -14, dz: 32.5, flat: 0xa39a88 },
      { type: 'cylinder', r: 0.5, h: 6, dx: 2, dz: 32.5, flat: 0xa39a88 },
      { type: 'cylinder', r: 0.5, h: 6, dx: 18, dz: 32.5, flat: 0xa39a88 },
      // West block as 3 terrace steps, stepping down west (top 34).
      { type: 'box', w: 26, d: 40, h: 34, dx: -39, dz: -2 },
      { type: 'box', w: 16, d: 40, h: 24, dx: -60, dz: -2 },
      { type: 'box', w: 10, d: 40, h: 14, dx: -73, dz: -2 },
    ],
    farParts: [
      { type: 'box', w: 120, d: 46, h: 63, dx: 2, dz: 7 },
      { type: 'box', w: 26, d: 40, h: 34, dx: -39, dz: -2 },
      { type: 'box', w: 16, d: 40, h: 24, dx: -60, dz: -2 },
      { type: 'box', w: 10, d: 40, h: 14, dx: -73, dz: -2 },
    ],
  },
  {
    // Batch 3 (issue #43). ESTIMATED HEIGHT — no published
    // overall height exists for Taipei Arena (its zh-Wikipedia
    // article carries no height field at all; the often-quoted
    // 42.3 m is KAOHSIUNG Arena — never use it). Estimate
    // method: brightness transects across the Esri z18 satellite
    // frame put the sunlit dome plateau's rim at ≈ 22 m,
    // cross-checked against the published programme (5 storeys
    // above ground, 2 basement); the shallow cap adds ≈ 9 m
    // from the roof profile in photographs → 31 m (bracket
    // 27–35 m), flagged estimated. The footprint is the OSM
    // outline (way 244001544, 158.8 × 160.7 m, 19,498 m²; the
    // published site area is 5,986 坪 ≈ 19,788 m²): the silver
    // egg — an elliptical drum under a shallow dome cap — with
    // the ice-rink annex (冰上樂園, its 61 × 30 m rink) attached
    // east. Issue #43 audit: min clearance 1.0 m, overlap 0.
    id: 'taipei-arena', name: 'Taipei Arena', nameZh: '臺北小巨蛋',
    lat: 25.0507173, lon: 121.5501273, realHeight: 31, estimated: true, color: 0xcac5b8,
    site: { w: 172, d: 174, dx: 0, dz: 0 },
    // Issue #57: silvery shell panels (the curtain factory at
    // near-zero lit windows and wide panels, as on the Dome).
    facade: { kind: 'curtain', glassTint: 0xb2b6b8, frameTint: 0x969ca0, windowWidth: 6.8, floorHeight: 5.5, litProbability: 0.04, warmth: 0.5, reflectivity: 0.6, seed: 57.26 },
    parts: [
      { type: 'cylinder', r: 74, rz: 80, h: 22, dx: -5 },
      { type: 'dome', rx: 74, rz: 80, h: 9, y0: 22, dx: -5, flat: { color: 0xc4c8ca, roughness: 0.42, metalness: 0.35 } },
      { type: 'box', w: 50, d: 82, h: 13, dx: 46, dz: -4 },
    ],
  },
  {
    // Station district batch (issue #74, expansion phase 2).
    // 244.15 m, 51F, completed 1993 (Wikipedia / CTBUH; the OSM
    // outline way 204711206 carries the same tagged height). For
    // a decade Taiwan's tallest building: a beige stone-clad slab
    // over its department-store podium, closed by the stepped
    // pyramid crown that still anchors the station skyline. The
    // OSM outline (40.9 × 85.1 m) is the tower way itself; the
    // podium stays inside it (its NW corner is trimmed — the
    // outline's north-west taper is left unbuilt), the shaft
    // stands on the podium's north half, and the crown is one
    // frustum taper to a small cap: 22 + 194 + 24 + 4.15 = 244.15.
    //
    // Issues #98/#99 (facing audit; evidence in the PR): the
    // front is NORTH. The office portal — the gold 新光人壽保險
    // 摩天大樓 band zh-Wikipedia captions 正面外牆題字, the
    // inscription on the FRONT exterior wall — flanked by the
    // Mitsukoshi entrances, opens on the forecourt on Zhongxiao
    // West Road, and the store fills the tower's own B2–13F
    // (zh floor table): there is no separate low podium. The
    // #74 massing got both wrong — the glyph band sat on the
    // shaft's SOUTH face, and the podium was a 22 m annexe
    // offset south with the shaft protruding past its north
    // edge. The base is now the full 13-storey store (52 m)
    // inside the outline, a 6 m mechanical band stepping back
    // on E/W/S (the terraces the east elevation shows), and
    // the shaft rising from it with its north face flush with
    // the base's: 52 + 6 + 158 + 24 + 4.15 = 244.15. The glyph
    // band moves to the shaft's north face.
    id: 'shin-kong-life-tower', name: 'Shin Kong Life Tower', nameZh: '新光人壽保險大樓',
    lat: 25.046166, lon: 121.515295, realHeight: 244.15, color: 0xd2c6c2,
    site: { w: 52, d: 96, dx: 1, dz: 10 },
    // Issue #57 machinery: pale rose-grey stone grid on shaft and base
    // (the base a wider-bayed retail variant); issue #154 audit:
    // the real shaft is pale pink granite (user's photo, sampled
    // #d5cbca), not beige — so the stone/trim shift rose-grey,
    // and the crown is a STEPPED rose crown (3 setbacks + cap),
    // not a smooth frustum. The Chinese name the real building
    // carries is an abstract glyph band on the shaft's north face
    // (the front — issue #98; before the audit it sat on the south).
    facade: { kind: 'prewar', stoneColor: 0xd2c6c2, trimColor: 0xa89a96, windowGlassColor: 0x2c3844, windowWidth: 2.8, floorHeight: 4.4, litProbability: 0.32, warmth: 0.6, seed: 57.27 },
    sign: { glyphs: 4, w: 20, h: 3.6, y: 205, dx: 0, dz: -21.4, rotY: Math.PI, bg: '#33302a', fg: '#e8dfc8' },
    parts: [
      { type: 'box', w: 38, d: 80, h: 52, dx: 1.7, dz: 19, facade: { kind: 'prewar', stoneColor: 0xd2c6c2, trimColor: 0xa89a96, windowGlassColor: 0x2c3844, windowWidth: 4.6, floorHeight: 4.0, litProbability: 0.4, warmth: 0.62, seed: 57.33 } },
      { type: 'box', w: 36, d: 76, h: 6, y0: 52, dx: 0.8, dz: 17, flat: 0xd2c6c2 },
      { type: 'box', w: 34, d: 42, h: 158, y0: 58 },
      { type: 'box', w: 34, d: 42, h: 8, y0: 216, flat: 0xc49cae },
      { type: 'box', w: 27, d: 34, h: 8, y0: 224, flat: 0xc49cae },
      { type: 'box', w: 18, d: 24, h: 8, y0: 232, flat: 0xbd8f9f },
      { type: 'box', w: 9, d: 14, h: 4.15, y0: 240, flat: 0x9a7a86 },
    ],
  },
  {
    // Station district batch (issue #74). 48 m published (the
    // OSM height tag on way 23641610 says 30 m — wrong; the
    // station house is six floors under a tall red hip roof).
    // The OSM outline (178.5 × 153.7 m) is the whole station
    // block, and like the district grid it slants ~10° against
    // the tile frame; the massing is a house (150 × 96 m)
    // placed inside the outline with margin on every side.
    // Issue #116: the house now carries the outline's measured
    // slant — min-rect long-axis azimuth 100.65° on way
    // 23641610 (edge family 100.6/10.6) — so every part is
    // rotated by rotY 0.1859 rad (10.65°) about the pin, offsets
    // rotated with it; the front (south face, sign, porticos)
    // now faces azimuth 190.65°, as built. The 臺北車站 characters over the south
    // entrance are an abstract glyph band, and two red-capped
    // entrance porticos stand on the south face (issue #98,
    // from the south-facade reference photo). Placement
    // disclosure (issue #74): the house sits +11 m east of the
    // outline centre — at centre, its NW corner clipped the
    // diagonal 承德路一段 roadbed ribbon west of the block
    // (0.52 m² on the house, 38.8 m² on the eaves); shifted
    // east and with the eaves trimmed to 154 × 100 it clears
    // the ribbon and stays inside the outline on every side.
    //
    // Issue #98 (facing audit; evidence in the PR): the front
    // was already south — the glyph band's side was right —
    // but the roof was wrong twice over. The #74 "clock tower"
    // box does not exist: the south-facade photo and the
    // satellite both show ONE red hip roof with a central flat
    // skylight deck and no tower of any kind (the only clock
    // is a small LED panel on the facade). The tower box is
    // deleted, and the roof is re-profiled from three chunky
    // slabs (a ziggurat read) to six fine steps inside the
    // audited 154 × 100 eaves footprint, rising to the same
    // skylight deck: 27 + 6 × 3.25 + 1.5 = 48. A true frustum
    // hip was measured and rejected: the frustum/ridge
    // primitives are centre-locked, and a centred 148 m roof
    // clipped the 承德路 ribbon by 19.48 m² (the audit's own
    // number), so the stepped boxes stay — every step inside
    // the footprint the audit already clears.
    id: 'taipei-main-station', name: 'Taipei Main Station', nameZh: '臺北車站',
    lat: 25.047652, lon: 121.517046, realHeight: 48, color: 0xcbb694,
    site: { w: 186, d: 162, dx: 0, dz: 0 },
    facade: { kind: 'prewar', stoneColor: 0xd6c8ac, trimColor: 0xa08b6a, windowGlassColor: 0x2a3540, windowWidth: 3.2, floorHeight: 4.2, litProbability: 0.34, warmth: 0.62, seed: 57.28 },
    sign: { glyphs: 4, w: 30, h: 4, y: 20, dx: 3.0, dz: 43.7, rotY: -0.1859, bg: '#7c3a2c', fg: '#efe6d0' },
    parts: [
      { type: 'box', w: 150, d: 96, h: 27, dx: 11.9, dz: -3.9, rotY: 0.1859 },
      // Issue #364: the roof is one smooth hip mesh (see
      // hipRoofMeshParts) — the six stepped boxes read as a ziggurat.
      // Same eave footprint (154 x 100), same profile (27 -> 46.5) and
      // terracotta colour (the night photo: warm orange-brown hip roof),
      // now a continuous sloped surface with upturned eave corners and
      // a flat 62 x 12 ridge deck for the skylight to sit on.
      { type: 'hiproof', w: 154, d: 100, y0: 27, h: 19.5, ridge: 62, ridgeD: 12, dx: 11.9, dz: -3.9, rotY: 0.1859, flat: 0x9c4a38, up: 2, split: 1 },
      { type: 'box', w: 62, d: 12, h: 1.5, y0: 46.5, dx: 11.9, dz: -3.9, rotY: 0.1859, flat: 0xd8d4c8 },
      { type: 'box', w: 16, d: 5, h: 6, dx: -34.7, dz: 38.7, rotY: 0.1859 },
      { type: 'box', w: 18, d: 7, h: 1.2, y0: 6, dx: -34.7, dz: 38.7, rotY: 0.1859, flat: 0x9c4a38 },
      { type: 'box', w: 16, d: 5, h: 6, dx: 39.9, dz: 52.8, rotY: 0.1859 },
      { type: 'box', w: 18, d: 7, h: 1.2, y0: 6, dx: 39.9, dz: 52.8, rotY: 0.1859, flat: 0x9c4a38 },
      // Issue #154 audit (T3): ground-floor arcade — the real station's
      // front is a colonnade of arched openings; the registry has no arch
      // primitive, so the rhythm is suggested by dark recessed panels
      // between the pale piers (12 m rhythm, skipping +-36 where the
      // entrance porticos stand). Rectangular, not truly arched.
      { type: 'box', w: 3.5, d: 0.6, h: 5.5, y0: 0.5, dx: -55.9, dz: 32.2, rotY: 0.1859, flat: 0x2a3540 },
      { type: 'box', w: 3.5, d: 0.6, h: 5.5, y0: 0.5, dx: -44.1, dz: 34.4, rotY: 0.1859, flat: 0x2a3540 },
      { type: 'box', w: 3.5, d: 0.6, h: 5.5, y0: 0.5, dx: -20.6, dz: 38.8, rotY: 0.1859, flat: 0x2a3540 },
      { type: 'box', w: 3.5, d: 0.6, h: 5.5, y0: 0.5, dx: -8.8, dz: 41.1, rotY: 0.1859, flat: 0x2a3540 },
      { type: 'box', w: 3.5, d: 0.6, h: 5.5, y0: 0.5, dx: 3.0, dz: 43.3, rotY: 0.1859, flat: 0x2a3540 },
      { type: 'box', w: 3.5, d: 0.6, h: 5.5, y0: 0.5, dx: 14.8, dz: 45.5, rotY: 0.1859, flat: 0x2a3540 },
      { type: 'box', w: 3.5, d: 0.6, h: 5.5, y0: 0.5, dx: 26.6, dz: 47.7, rotY: 0.1859, flat: 0x2a3540 },
      { type: 'box', w: 3.5, d: 0.6, h: 5.5, y0: 0.5, dx: 50.2, dz: 52.1, rotY: 0.1859, flat: 0x2a3540 },
      { type: 'box', w: 3.5, d: 0.6, h: 5.5, y0: 0.5, dx: 62.0, dz: 54.4, rotY: 0.1859, flat: 0x2a3540 },
    ],
  },
  {
    // Taipei Twin Towers (issue #135): the COMPLETED design
    // west of Taipei Main Station, modelled ahead of the real
    // towers (construction began 2022-11-11; completion 2027
    // per Taipei DORTS). Two blue-glass towers of unequal
    // height over the C1/D1 parcels between the station and
    // 延平北路一段:
    //   D1 (west parcel): 369 m overall — SOM's project page
    //     (som.com/projects/taipei-twin-towers: building height
    //     369 m, 73 stories, site area 31,600 m² for the pair)
    //     and contractor Kumagai Gumi's release (D1 369 m /
    //     73F, C1 289 m / 56F). Taipei DORTS gives D1 70 floors
    //     / ~360 m to the main roof, so the model's shaft steps
    //     to 349 and a 20 m crown step closes to 369.
    //   C1 (east parcel): 289 m overall (Kumagai Gumi, above;
    //     DORTS: 53 floors / ~280 m) — shaft steps to 279 and
    //     a 10 m crown step closes to 289.
    // Tower plates measured from the OSM construction
    // outlines (taiwan.osm.pbf 2026-10-23): D1 = way
    // 1502280746, min-area rect 76 × 48 m axis-aligned E-W;
    // C1 = way 1502280687, 66 × 42 m with its long axis at
    // +11.4° in the tile plane — the station grid's skew (cf.
    // the station's rotY 0.1859) — so C1's parts carry rotY
    // 0.199 and D1's none. NO podium bridges 重慶北路一段,
    // which splits the parcels: one slab per parcel, south
    // edges aligned so the pair reads as the renders' shared
    // podium (27 m — the terraced base reads about 1/13 of
    // D1's height in SOM's renders; the design's mid-rise
    // slabs behind the towers are not modelled). The design's bullet taper reads as three shaft
    // steps + a crown step per tower. site = the C1 parcel
    // (OSM block way 204616538), plaza = the D1 parcel (way
    // 204616537) — the City Hall precedent: exclusion without
    // mass, so both parcels stay lot-free.
    id: 'taipei-twin-towers', name: 'Taipei Twin Towers', nameZh: '台北雙子星',
    lat: 25.04877, lon: 121.51316, realHeight: 369, color: 0x3a5570,
    site: { w: 163, d: 160, dx: 114, dz: 32 },
    plaza: { w: 165, d: 160, dx: -66, dz: -12 },
    facade: { kind: 'curtain', glassTint: 0x2c4a68, frameTint: 0xb9c6d2, windowWidth: 2.8, floorHeight: 4.6, litProbability: 0.3, warmth: 0.35, reflectivity: 0.93, seed: 135.1 },
    parts: [
      // D1 podium (west parcel), trimmed to the parcel's
      // road frame: south edge north of the station pickup
      // lanes along 北平西路 (ribbons at z ≈ -1696..-1709),
      // west edge clear of the slanting 延平北路一段 ribbon,
      // north edge south of 鄭州路.
      { type: 'box', w: 112, d: 95, h: 27, dx: -76, dz: -12, facade: { kind: 'curtain', glassTint: 0x7d94a8, frameTint: 0xd9dde1, windowWidth: 3.4, floorHeight: 4.4, litProbability: 0.28, warmth: 0.4, seed: 135.2 } },
      // D1 tower, 369 m: measured 76 × 48 plate, stepped.
      { type: 'box', w: 74, d: 46, h: 208, dx: -90, dz: -10 },
      { type: 'box', w: 67, d: 42, h: 96, y0: 208, dx: -90, dz: -10 },
      { type: 'box', w: 58, d: 37, h: 45, y0: 304, dx: -90, dz: -10 },
      { type: 'box', w: 47, d: 30, h: 20, y0: 349, dx: -90, dz: -10 },
      // C1 podium (east parcel, on the station grid's skew),
      // in two boxes: no single rotated slab both contains
      // the tower plate and clears the parcel's road frame
      // (the 鄭州路/市民大道 curve north, the pickup lanes
      // south — measured against the #42 audit) — so a plinth
      // fitted to the tower plate plus a lower terrace
      // reaching east toward the station, stepped 0.6 m down
      // where they overlap.
      { type: 'box', w: 88, d: 50, h: 27, dx: 92, dz: 8, rotY: 0.199, facade: { kind: 'curtain', glassTint: 0x7d94a8, frameTint: 0xd9dde1, windowWidth: 3.4, floorHeight: 4.4, litProbability: 0.28, warmth: 0.4, seed: 135.3 } },
      { type: 'box', w: 120, d: 48, h: 26.4, dx: 125, dz: 8, rotY: 0.199, facade: { kind: 'curtain', glassTint: 0x7d94a8, frameTint: 0xd9dde1, windowWidth: 3.4, floorHeight: 4.4, litProbability: 0.28, warmth: 0.4, seed: 135.3 } },
      // C1 tower, 289 m: measured 66 × 42 plate at rotY 0.199.
      { type: 'box', w: 64, d: 40, h: 188, dx: 92, dz: 12, rotY: 0.199 },
      { type: 'box', w: 58, d: 37, h: 66, y0: 188, dx: 92, dz: 12, rotY: 0.199 },
      { type: 'box', w: 51, d: 33, h: 25, y0: 254, dx: 92, dz: 12, rotY: 0.199 },
      { type: 'box', w: 42, d: 28, h: 10, y0: 279, dx: 92, dz: 12, rotY: 0.199 },
    ],
  },
  {
    // Station district batch (issue #74). 70 m published: the
    // white hall on its three-level stepped terrace in the
    // memorial park, under the blue double-eaved roof. The OSM
    // terrace way (1052759757, tagged 14.5 m — the terrace top)
    // is a loose trace of the ~120 m-square platform, rotated
    // against the frame with the park's own diagonal paths; the
    // massing keeps the platform's true scale as three clean
    // steps (the SYS Hall stylization precedent), the hall's
    // walls in white stone, and the octagonal roof read as two
    // stepped square eave tiers under a gold finial: 14.5
    // (terrace) + 26 (hall) + 12 + 10 (eaves) + 7.5 (finial)
    // = 70.
    // Issue #116: the whole hall group now sits on the park's
    // measured axis — min-rect on the terrace way gives axis
    // azimuths 118.21/28.21°, so every centre part carries
    // rotY 0.4924 rad (28.21°) with its offset rotated about
    // the pin, and the authored WEST front (issue #98) now
    // faces azimuth 298.21°, toward Liberty Square as built.
    // The two roof frustums become stepped box tiers (the
    // Main Station / Beimen precedent: frustum parts cannot
    // rotate in the renderer or the issue-#42 audit, boxes
    // can), each step's footprint taken from the frustum
    // profile at the step's base. The perimeter wall runs
    // further down are NOT rotated with the group: they were
    // fitted to the park polygon's own edges (verified in
    // #116: run families 117.9/28.7/117.5° track the polygon
    // edges 117.9/28.7/117.3°, and the west chord runs 16.5°
    // because the 中山南路 boundary itself is not parallel
    // to the park axis — the park is not a parallelogram).
    // Issue #138 (detail pass): the hall's walls are now BLANK
    // white stone (flat) — the cited photos (facing-evidence/
    // refs/photo-cks-1/2) show no openings but the great arch
    // and the red plaque, so the prewar window grid the block
    // used to carry is gone (the #131 gate folded into #138).
    // The #98 hall-face staircase came out: in the photos the
    // 89 steps climb the TERRACE only (84 granite + 5 hall
    // steps, zh-Wikipedia) and the arch's sill is the terrace
    // top — the old stair mass hid the lower wall and squeezed
    // the arch into a slit at y0 24. The arch is rebuilt at the
    // terrace top at the bronze doors' published scale (the
    // doors are 16 m tall): stepped dark opening, bronze door
    // leaf, pale surround, plaque above. The terrace treads
    // widen 26 -> 40 m (photo: twin stairs + the carved 御路
    // span most of the front) and gain their ramp strips. The
    // Liberty Square Arch （自由廣場牌樓， 30 m tall x 80 m wide,
    // 五間六柱， zh-Wikipedia) is added below at the west wall's
    // 38 m gate gap, its centre 7 m inside the wall line so its
    // 80 m span clears the wall ends; published distance from
    // the hall's centre line is 470 m (the modelled gap centre
    // sits at 465 m on the same axis). Finial slims 3.2 -> 2.4
    // (the audit's oversized-finial note).
    id: 'chiang-kai-shek-memorial-hall', name: 'Chiang Kai-shek Memorial Hall', nameZh: '中正紀念堂',
    lat: 25.034811, lon: 121.521519, realHeight: 70, color: 0xdfd9cc,
    site: { w: 150, d: 150, dx: 0, dz: 0 },
    facade: { kind: 'prewar', stoneColor: 0xe9e5db, trimColor: 0xcac4b4, windowGlassColor: 0x2e3a46, windowWidth: 3.4, floorHeight: 5.2, litProbability: 0.22, warmth: 0.6, seed: 57.29 },
    parts: [
      { type: 'box', w: 118, d: 118, h: 4.8, rotY: 0.4924, flat: 0xa39a8b },
      { type: 'box', w: 104, d: 104, h: 4.8, y0: 4.8, rotY: 0.4924, flat: 0xa39a8b },
      { type: 'box', w: 90, d: 90, h: 4.9, y0: 9.6, rotY: 0.4924, flat: 0xaca294 },
      // Issue #138 gate revision: the hall body BATTERS — the
      // photos show walls visibly wider at the base than at the
      // top. The straight 62 m box becomes six stepped tiers,
      // plan 66 -> 59 m over the 26 m wall height. The tiers are
      // offset along the local x so the WEST face stays on the
      // plane the #138 arch assembly is seated on (arch, plaque
      // and stairs untouched); the taper reads on the other
      // three faces and in the front silhouette's width.
      { type: 'box', w: 66, d: 66, h: 4.33, y0: 14.5, dx: 1.8, dz: 0.9, rotY: 0.4924, flat: 0xe9e5db },
      { type: 'box', w: 64.6, d: 64.6, h: 4.33, y0: 18.83, dx: 1.1, dz: 0.6, rotY: 0.4924, flat: 0xe9e5db },
      { type: 'box', w: 63.2, d: 63.2, h: 4.33, y0: 23.17, dx: 0.5, dz: 0.3, rotY: 0.4924, flat: 0xe9e5db },
      { type: 'box', w: 61.8, d: 61.8, h: 4.33, y0: 27.5, dx: -0.1, dz: 0, rotY: 0.4924, flat: 0xe9e5db },
      { type: 'box', w: 60.4, d: 60.4, h: 4.33, y0: 31.83, dx: -0.7, dz: -0.4, rotY: 0.4924, flat: 0xe9e5db },
      { type: 'box', w: 59, d: 59, h: 4.33, y0: 36.17, dx: -1.3, dz: -0.7, rotY: 0.4924, flat: 0xe9e5db },
      // Issue #138: moulded base + cornice bands on the blank
      // hall block, a pale fascia under the first eave tier and
      // a lighter-blue ridge cap under the finial. The base and
      // cornice bands follow the battered tiers they wrap (the
      // base band rides tier 1's offset, the cornice tier 6's).
      { type: 'box', w: 67.2, d: 67.2, h: 1.8, y0: 14.5, dx: 1.8, dz: 0.9, rotY: 0.4924, flat: 0xd9d3c3 },
      { type: 'box', w: 60.4, d: 60.4, h: 1.5, y0: 39.0, dx: -1.3, dz: -0.7, rotY: 0.4924, flat: 0xf0ebdf },
      { type: 'box', w: 71, d: 71, h: 0.8, y0: 39.9, rotY: 0.4924, flat: 0xe9e5db },
      { type: 'box', w: 20, d: 4.5, h: 1.2, y0: 62.2, rotY: 0.4924, flat: 0x2a5a9e },
      // Issue #353: the roof is one smooth octagonal mesh (see
      // cksRoofMeshParts) — the nine stepped boxes read as a
      // minecraft cube stack. Same profile (80 -> 71 skirt,
      // 65 -> 43 upper, 40.5 -> 62.5) and blue tile colour, now a
      // continuous double eave with upturned corners.
      { type: 'cksroof', rotY: 0.4924, flat: 0x1e4d8c },
      { type: 'cylinder', r: 2.4, h: 7.5, y0: 62.5, flat: 0xcfa14e },
      // Issue #98: the front the references show, authored on
      // the WEST face (the Liberty Square side): the stair
      // climbs the terrace's west face in three giant treads.
      // Issue #138: treads widened to the photos' span and
      // given the pale central 御路 ramp strips; the arch now
      // sits at the terrace top — pale surround proudest, the
      // stepped dark opening behind it, the bronze door leaf
      // (16 m doors, zh-Wikipedia) inset at its base, the red
      // plaque above the surround.
      { type: 'box', w: 40, d: 5, h: 4.8, dx: -54.3, dz: -28.9, rotY: 0.4924, flat: 0xb3aa99 },
      { type: 'box', w: 40, d: 7, h: 9.6, dx: -49.0, dz: -26.1, rotY: 0.4924, flat: 0xb3aa99 },
      { type: 'box', w: 40, d: 9, h: 14.5, dx: -43.7, dz: -23.3, rotY: 0.4924, flat: 0xb3aa99 },
      { type: 'box', w: 5, d: 11, h: 0.32, y0: 4.8, dx: -54.2, dz: -29.1, rotY: 0.4924, flat: 0xefe9db },
      { type: 'box', w: 7, d: 11, h: 0.32, y0: 9.6, dx: -48.9, dz: -26.2, rotY: 0.4924, flat: 0xefe9db },
      { type: 'box', w: 9, d: 11, h: 0.32, y0: 14.5, dx: -43.6, dz: -23.4, rotY: 0.4924, flat: 0xefe9db },
      { type: 'box', w: 1.8, d: 2.4, h: 18.6, y0: 14.5, dx: -24.4, dz: -21.5, rotY: 0.4924, flat: 0xf2ecdd },
      { type: 'box', w: 1.8, d: 2.4, h: 18.6, y0: 14.5, dx: -31.4, dz: -8.5, rotY: 0.4924, flat: 0xf2ecdd },
      { type: 'box', w: 1.8, d: 17.2, h: 1.7, y0: 33.2, dx: -27.9, dz: -15.0, rotY: 0.4924, flat: 0xf2ecdd },
      { type: 'box', w: 0.8, d: 12.4, h: 15.0, y0: 14.5, dx: -28.1, dz: -15.1, rotY: 0.4924, flat: 0x16110c },
      { type: 'box', w: 0.8, d: 9.6, h: 1.9, y0: 29.5, dx: -28.1, dz: -15.1, rotY: 0.4924, flat: 0x16110c },
      { type: 'box', w: 0.8, d: 6.2, h: 1.7, y0: 31.4, dx: -28.1, dz: -15.1, rotY: 0.4924, flat: 0x16110c },
      { type: 'box', w: 0.5, d: 8.6, h: 8.0, y0: 14.5, dx: -28.4, dz: -15.2, rotY: 0.4924, flat: { color: 0x6b4f2e, roughness: 0.5, metalness: 0.6 } },
      { type: 'box', w: 0.7, d: 3.6, h: 4.6, y0: 35.4, dx: -27.8, dz: -14.9, rotY: 0.4924, flat: 0x7a2e22 },
      // The perimeter wall (user request, 2026-10-24): the whole
      // memorial park is enclosed by a thin white ROOFED CORRIDOR
      // wall — white walls under a blue tile roof, ~1,200 m of it
      // (taiwanobsessed visitor guide; EN Wikipedia for the gates).
      // Modelled as white runs (h 3, 0.8 thick) with a blue roof
      // cap (h 0.55, 1.7 wide) following the 中正紀念公園 polygon's
      // four corner-to-corner edges, inset 2.5 m, ends pulled 6 m
      // off the corners (satellite: refs/sat-cks-park-z17-overlay
      // .jpg). Gate gaps where the real gates are (EN Wikipedia):
      // the main gate （大中至正 / Liberty Square Arch) WEST on
      // 中山南路 at the square axis (38 m), 大忠門 NORTH on 信義路
      // 一段 on the hall's cross-axis (16 m), 大孝門 SOUTH on
      // 愛國東路 on the cross-axis (16 m); the 杭州南路一段 east
      // edge runs continuous. Two further 16 m breaks (one each
      // on the north and south runs) are NOT gates: the
      // generation map carries a 6.4 m bed named 林森南路車行
      // 地下道 diagonally across the park (an underpass in the
      // data — never modelled, per the standing rule), and the
      // wall yields where that modelled bed crosses it. The
      // road-overlap audit covers these parts like any other —
      // they must stay at 0.000 m².
      { type: 'box', w: 142.9, d: 0.8, h: 3, dx: -385.1, dz: -305.1, rotY: 1.8592, flat: 0xe9e4d4, despawnFar: true },
      { type: 'box', w: 142.9, d: 1.7, h: 0.55, y0: 3, dx: -385.1, dz: -305.1, rotY: 1.8592, flat: 0x2c4a7c, despawnFar: true },
      // Issue #353: the west gate gap was 64.1 m wide and 12.8 m off
      // the square axis (the south run started 26 m too far south);
      // the gap is re-cut to the 38 m the #138 note intends, centred
      // on the axis crossing — the south run is extended 26 m north
      // (131.5 -> 157.5 m, centre 13 m north along the run), the north
      // run is untouched (its end was already exact). The west runs
      // keep their direction: the OSM park polygon's west edge is
      // genuinely skewed ~12 deg from the arch (measured end-to-end),
      // so the fence follows the real boundary and the gate is
      // aligned by the centred opening, not by rotating the wall.
      { type: 'box', w: 157.5, d: 0.8, h: 3, dx: -438.7, dz: -124.5, rotY: 1.8592, flat: 0xe9e4d4, despawnFar: true },
      { type: 'box', w: 157.5, d: 1.7, h: 0.55, y0: 3, dx: -438.7, dz: -124.5, rotY: 1.8592, flat: 0x2c4a7c, despawnFar: true },
      { type: 'box', w: 260.5, d: 0.8, h: 3, dx: -342.4, dz: 20.4, rotY: 0.4872, flat: 0xe9e4d4, despawnFar: true },
      { type: 'box', w: 260.5, d: 1.7, h: 0.55, y0: 3, dx: -342.4, dz: 20.4, rotY: 0.4872, flat: 0x2c4a7c, despawnFar: true },
      { type: 'box', w: 138.7, d: 0.8, h: 3, dx: -151.9, dz: 121.4, rotY: 0.4872, flat: 0xe9e4d4, despawnFar: true },
      { type: 'box', w: 138.7, d: 1.7, h: 0.55, y0: 3, dx: -151.9, dz: 121.4, rotY: 0.4872, flat: 0x2c4a7c, despawnFar: true },
      { type: 'box', w: 171.8, d: 0.8, h: 3, dx: -0.6, dz: 201.5, rotY: 0.4872, flat: 0xe9e4d4, despawnFar: true },
      { type: 'box', w: 171.8, d: 1.7, h: 0.55, y0: 3, dx: -0.6, dz: 201.5, rotY: 0.4872, flat: 0x2c4a7c, despawnFar: true },
      { type: 'box', w: 336.7, d: 0.8, h: 3, dx: 164.3, dz: 91.6, rotY: -1.0704, flat: 0xe9e4d4, despawnFar: true },
      { type: 'box', w: 336.7, d: 1.7, h: 0.55, y0: 3, dx: 164.3, dz: 91.6, rotY: -1.0704, flat: 0x2c4a7c, despawnFar: true },
      { type: 'box', w: 176.3, d: 0.8, h: 3, dx: 164.4, dz: -104.8, rotY: -2.6617, flat: 0xe9e4d4, despawnFar: true },
      { type: 'box', w: 176.3, d: 1.7, h: 0.55, y0: 3, dx: 164.4, dz: -104.8, rotY: -2.6617, flat: 0x2c4a7c, despawnFar: true },
      { type: 'box', w: 138.2, d: 0.8, h: 3, dx: 10.7, dz: -184.8, rotY: -2.6617, flat: 0xe9e4d4, despawnFar: true },
      { type: 'box', w: 138.2, d: 1.7, h: 0.55, y0: 3, dx: 10.7, dz: -184.8, rotY: -2.6617, flat: 0x2c4a7c, despawnFar: true },
      { type: 'box', w: 330.3, d: 0.8, h: 3, dx: -211.3, dz: -300.3, rotY: -2.6617, flat: 0xe9e4d4, despawnFar: true },
      { type: 'box', w: 330.3, d: 1.7, h: 0.55, y0: 3, dx: -211.3, dz: -300.3, rotY: -2.6617, flat: 0x2c4a7c, despawnFar: true },
      // Issue #138: the Liberty Square Arch at the west
      // wall's gate gap (published 30 m tall x 80 m wide,
      // five bays / six pillars, blue tile roofs — zh-
      // Wikipedia). Six pillars with plinth bases, stepped
      // arch heads, a stepped frieze, dark plaque panels and
      // stepped blue roofs (centre 30.4 m, mid 24.5, ends
      // 21.9); the roofs use 0x26548f, a shade off the hall
      // eaves' 0x1e4d8c, so the test's six-eave pin stands.
      { type: 'box', w: 5.6, d: 6.4, h: 1.2, dx: -386.7, dz: -248.6, rotY: 2.0632, flat: 0xdfd9c8 },
      { type: 'box', w: 4, d: 5, h: 15.8, dx: -386.7, dz: -248.6, rotY: 2.0632, flat: 0xe9e4d4 },
      { type: 'box', w: 5.6, d: 6.4, h: 1.2, dx: -392.4, dz: -238.0, rotY: 2.0632, flat: 0xdfd9c8 },
      { type: 'box', w: 4, d: 5, h: 15.8, dx: -392.4, dz: -238.0, rotY: 2.0632, flat: 0xe9e4d4 },
      { type: 'box', w: 6.6, d: 6.4, h: 1.2, dx: -399.7, dz: -224.4, rotY: 2.0632, flat: 0xdfd9c8 },
      { type: 'box', w: 5, d: 5, h: 18, dx: -399.7, dz: -224.4, rotY: 2.0632, flat: 0xe9e4d4 },
      { type: 'box', w: 6.6, d: 6.4, h: 1.2, dx: -409.7, dz: -205.8, rotY: 2.0632, flat: 0xdfd9c8 },
      { type: 'box', w: 5, d: 5, h: 18, dx: -409.7, dz: -205.8, rotY: 2.0632, flat: 0xe9e4d4 },
      { type: 'box', w: 5.6, d: 6.4, h: 1.2, dx: -417.0, dz: -192.2, rotY: 2.0632, flat: 0xdfd9c8 },
      { type: 'box', w: 4, d: 5, h: 15.8, dx: -417.0, dz: -192.2, rotY: 2.0632, flat: 0xe9e4d4 },
      { type: 'box', w: 5.6, d: 6.4, h: 1.2, dx: -422.7, dz: -181.6, rotY: 2.0632, flat: 0xdfd9c8 },
      { type: 'box', w: 4, d: 5, h: 15.8, dx: -422.7, dz: -181.6, rotY: 2.0632, flat: 0xe9e4d4 },
      { type: 'box', w: 15, d: 5, h: 1.6, y0: 15.5, dx: -404.7, dz: -215.1, rotY: 2.0632, flat: 0xe9e4d4 },
      { type: 'box', w: 11, d: 5, h: 1.5, y0: 17.1, dx: -404.7, dz: -215.1, rotY: 2.0632, flat: 0xe9e4d4 },
      { type: 'box', w: 6.5, d: 5, h: 1.4, y0: 18.6, dx: -404.7, dz: -215.1, rotY: 2.0632, flat: 0xe9e4d4 },
      { type: 'box', w: 10.5, d: 5, h: 1.5, y0: 12.8, dx: -395.9, dz: -231.4, rotY: 2.0632, flat: 0xe9e4d4 },
      { type: 'box', w: 7.5, d: 5, h: 1.4, y0: 14.3, dx: -395.9, dz: -231.4, rotY: 2.0632, flat: 0xe9e4d4 },
      { type: 'box', w: 4, d: 5, h: 1.3, y0: 15.7, dx: -395.9, dz: -231.4, rotY: 2.0632, flat: 0xe9e4d4 },
      { type: 'box', w: 10.5, d: 5, h: 1.5, y0: 12.8, dx: -413.5, dz: -198.8, rotY: 2.0632, flat: 0xe9e4d4 },
      { type: 'box', w: 7.5, d: 5, h: 1.4, y0: 14.3, dx: -413.5, dz: -198.8, rotY: 2.0632, flat: 0xe9e4d4 },
      { type: 'box', w: 4, d: 5, h: 1.3, y0: 15.7, dx: -413.5, dz: -198.8, rotY: 2.0632, flat: 0xe9e4d4 },
      { type: 'box', w: 7.5, d: 5, h: 1.4, y0: 10, dx: -389.6, dz: -243.3, rotY: 2.0632, flat: 0xe9e4d4 },
      { type: 'box', w: 5, d: 5, h: 1.3, y0: 11.4, dx: -389.6, dz: -243.3, rotY: 2.0632, flat: 0xe9e4d4 },
      { type: 'box', w: 2.8, d: 5, h: 1.2, y0: 12.7, dx: -389.6, dz: -243.3, rotY: 2.0632, flat: 0xe9e4d4 },
      { type: 'box', w: 7.5, d: 5, h: 1.4, y0: 10, dx: -419.8, dz: -186.9, rotY: 2.0632, flat: 0xe9e4d4 },
      { type: 'box', w: 5, d: 5, h: 1.3, y0: 11.4, dx: -419.8, dz: -186.9, rotY: 2.0632, flat: 0xe9e4d4 },
      { type: 'box', w: 2.8, d: 5, h: 1.2, y0: 12.7, dx: -419.8, dz: -186.9, rotY: 2.0632, flat: 0xe9e4d4 },
      { type: 'box', w: 5.5, d: 5, h: 2, y0: 18, dx: -399.7, dz: -224.4, rotY: 2.0632, flat: 0xe9e4d4 },
      { type: 'box', w: 5.5, d: 5, h: 2, y0: 18, dx: -409.7, dz: -205.8, rotY: 2.0632, flat: 0xe9e4d4 },
      { type: 'box', w: 32, d: 5.6, h: 2.6, y0: 20, dx: -404.7, dz: -215.1, rotY: 2.0632, flat: 0xe9e4d4 },
      { type: 'box', w: 25, d: 5.6, h: 2.2, y0: 15.8, dx: -391.2, dz: -240.2, rotY: 2.0632, flat: 0xe9e4d4 },
      { type: 'box', w: 25, d: 5.6, h: 2.2, y0: 15.8, dx: -418.2, dz: -190.0, rotY: 2.0632, flat: 0xe9e4d4 },
      { type: 'box', w: 11, d: 0.4, h: 2.2, y0: 20.3, dx: -402.1, dz: -213.7, rotY: 2.0632, flat: 0x2e2a26 },
      { type: 'box', w: 11, d: 0.4, h: 2.2, y0: 20.3, dx: -407.3, dz: -216.5, rotY: 2.0632, flat: 0x2e2a26 },
      // Issue #364: the arch's five blue roofs are smooth hip meshes
      // (see hipRoofMeshParts) — the stepped boxes read as stacks at
      // close range. Same footprints, profiles and blue tile colour.
      { type: 'hiproof', w: 36, d: 7, y0: 22.6, h: 7.8, ridge: 29, dx: -404.7, dz: -215.1, rotY: 2.0632, flat: 0x26548f, up: 0.8, split: 1 },
      { type: 'hiproof', w: 19, d: 6.6, y0: 18, h: 6.5, ridge: 12.4, dx: -393.4, dz: -236.2, rotY: 2.0632, flat: 0x26548f, up: 0.7, split: 1 },
      { type: 'hiproof', w: 19, d: 6.6, y0: 18, h: 6.5, ridge: 12.4, dx: -416.0, dz: -194.0, rotY: 2.0632, flat: 0x26548f, up: 0.7, split: 1 },
      { type: 'hiproof', w: 12.5, d: 6.2, y0: 18, h: 3.9, ridge: 6.3, dx: -387.9, dz: -246.3, rotY: 2.0632, flat: 0x26548f, up: 0.6, split: 1 },
      { type: 'hiproof', w: 12.5, d: 6.2, y0: 18, h: 3.9, ridge: 6.3, dx: -421.5, dz: -183.9, rotY: 2.0632, flat: 0x26548f, up: 0.6, split: 1 },
    ],
  },
  {
    // Station district batch (issue #74). One of the twin
    // palace halls flanking Liberty Square (the north hall):
    // cream walls under a golden Chinese hip roof, massed as a
    // plinth, a wall block, a frustum hip and a ridge crest.
    // Height 37 m is the OSM tag on way 1052759775 (118.5 ×
    // 113.7 m outline) — no figure is published anywhere, so
    // the entry is flagged estimated.
    // Issue #98 due diligence: the name was challenged during
    // the facing sweep and VERIFIED correct — way 1052759775's
    // own OSM tags (name 國家音樂廳, addr 中山南路) sit at this
    // entry's lat/lon (one-pass locations read of the PBF; the
    // south way 1052759776 is likewise the theatre by its tags).
    // A crossed two-pass probe + an unordered Wikipedia list
    // phrase briefly suggested a swap; the tags govern — do not
    // "fix" this again. See facing-evidence FACTS.md §6.
    // Issue #116: this hall's own way measures the park axis
    // family (longest edges at azimuth 118.2/28.5°), so the
    // hall carries rotY 0.4924 (28.21°, the ONE park axis from
    // the terrace way) like the memorial hall; the frustum +
    // ridge roof becomes stepped boxes (they cannot rotate —
    // see the memorial hall's note), profiles matched at each
    // step's base, ridge crest along the rotated local x.
    // Issue #138: walls blanked to flat cream (the cited
    // front photo shows blank walls behind the colonnade —
    // the prewar window grid is gone) and the square front
    // authored: red pillar colonnade, pale frieze, glass
    // entrance and the grand stair down the plinth. The
    // front is the local +z face, toward the square.
    id: 'national-concert-hall', name: 'National Concert Hall', nameZh: '國家音樂廳',
    lat: 25.036985, lon: 121.519262, realHeight: 37, estimated: true, color: 0xdccfa9,
    site: { w: 126, d: 121, dx: 0, dz: 0 },
    facade: { kind: 'prewar', stoneColor: 0xe6d9bc, trimColor: 0xbfae87, windowGlassColor: 0x2a3644, windowWidth: 3.4, floorHeight: 5.0, litProbability: 0.26, warmth: 0.68, seed: 57.30 },
    parts: [
      { type: 'box', w: 110, d: 105, h: 5, rotY: 0.4924, flat: 0xa89c80 },
      { type: 'box', w: 94, d: 90, h: 15, y0: 5, rotY: 0.4924, flat: 0xe6d9bc },
      { type: 'box', w: 95.4, d: 91.4, h: 1.6, y0: 5, rotY: 0.4924, flat: 0xd8cba6 },
      { type: 'box', w: 1.7, d: 1.7, h: 12.5, y0: 5, dx: -57.4, dz: 22.3, rotY: 0.4924, flat: 0x9e2b23 },
      { type: 'box', w: 1.7, d: 1.7, h: 12.5, y0: 5, dx: -50.3, dz: 26.1, rotY: 0.4924, flat: 0x9e2b23 },
      { type: 'box', w: 1.7, d: 1.7, h: 12.5, y0: 5, dx: -43.3, dz: 29.9, rotY: 0.4924, flat: 0x9e2b23 },
      { type: 'box', w: 1.7, d: 1.7, h: 12.5, y0: 5, dx: -36.2, dz: 33.7, rotY: 0.4924, flat: 0x9e2b23 },
      { type: 'box', w: 1.7, d: 1.7, h: 12.5, y0: 5, dx: -29.2, dz: 37.5, rotY: 0.4924, flat: 0x9e2b23 },
      { type: 'box', w: 1.7, d: 1.7, h: 12.5, y0: 5, dx: -22.1, dz: 41.2, rotY: 0.4924, flat: 0x9e2b23 },
      { type: 'box', w: 1.7, d: 1.7, h: 12.5, y0: 5, dx: -15.1, dz: 45.0, rotY: 0.4924, flat: 0x9e2b23 },
      { type: 'box', w: 1.7, d: 1.7, h: 12.5, y0: 5, dx: -8.0, dz: 48.8, rotY: 0.4924, flat: 0x9e2b23 },
      { type: 'box', w: 1.7, d: 1.7, h: 12.5, y0: 5, dx: -1.0, dz: 52.6, rotY: 0.4924, flat: 0x9e2b23 },
      { type: 'box', w: 1.7, d: 1.7, h: 12.5, y0: 5, dx: 6.1, dz: 56.4, rotY: 0.4924, flat: 0x9e2b23 },
      { type: 'box', w: 1.7, d: 1.7, h: 12.5, y0: 5, dx: 13.1, dz: 60.1, rotY: 0.4924, flat: 0x9e2b23 },
      { type: 'box', w: 95, d: 2.2, h: 1.6, y0: 17.5, dx: -22.0, dz: 41.1, rotY: 0.4924, flat: 0x7d8b74 },
      { type: 'box', w: 17, d: 0.8, h: 7.5, y0: 5.5, dx: -21.5, dz: 40.0, rotY: 0.4924, flat: 0x1c2833 },
      { type: 'box', w: 30, d: 2.4, h: 4.95, dx: -25.4, dz: 47.3, rotY: 0.4924, flat: 0xbdb098 },
      { type: 'box', w: 30, d: 2.4, h: 3.3, dx: -26.5, dz: 49.4, rotY: 0.4924, flat: 0xbdb098 },
      { type: 'box', w: 30, d: 2.4, h: 1.65, dx: -27.7, dz: 51.6, rotY: 0.4924, flat: 0xbdb098 },
      // Issue #364: the roof is one smooth double-eaved hip mesh (see
      // hipRoofMeshParts) — the six stepped boxes read as a stack. Same
      // eave footprint (112 x 108), same profile (20 -> 29 lower,
      // 29 -> 37 upper) and gold tile colour, now a continuous surface
      // with upturned eave corners.
      { type: 'hiproof', w: 112, d: 108, y0: 20, h: 17, ridge: 6, rotY: 0.4924, flat: 0xc79a3f, up: 2, split: 9 / 17, w1: 84, d1: 80, w2: 66, d2: 62 },
    ],
  },
  {
    // Station district batch (issue #74). The south twin of the
    // concert hall across Liberty Square — the same palace
    // recipe at its own OSM outline (way 1052759776, 122.9 ×
    // 116.0 m), the mirror of the pair. Height 37 m is the OSM
    // tag (levels 7); unpublished, so flagged estimated.
    // Name verified at issue #98 (see the north entry's note).
    // Issue #116: rotated to the park axis with the north hall
    // (its own way 1052759776 measures the same 118.2/28.5°
    // edge family); roof as stepped boxes, profiles matched.
    // Issue #138: same blank-wall + square-front treatment
    // as the concert hall; the front is the local -z face,
    // toward the square.
    id: 'national-theater', name: 'National Theater', nameZh: '國家戲劇院',
    lat: 25.035319, lon: 121.518245, realHeight: 37, estimated: true, color: 0xdccfa9,
    site: { w: 130, d: 123, dx: 0, dz: 0 },
    facade: { kind: 'prewar', stoneColor: 0xe6d9bc, trimColor: 0xbfae87, windowGlassColor: 0x2a3644, windowWidth: 3.4, floorHeight: 5.0, litProbability: 0.26, warmth: 0.68, seed: 57.31 },
    parts: [
      { type: 'box', w: 114, d: 107, h: 5, rotY: 0.4924, flat: 0xa89c80 },
      { type: 'box', w: 98, d: 92, h: 15, y0: 5, rotY: 0.4924, flat: 0xe6d9bc },
      { type: 'box', w: 99.4, d: 93.4, h: 1.6, y0: 5, rotY: 0.4924, flat: 0xd8cba6 },
      { type: 'box', w: 1.7, d: 1.7, h: 12.5, y0: 5, dx: -14.4, dz: -62.0, rotY: 0.4924, flat: 0x9e2b23 },
      { type: 'box', w: 1.7, d: 1.7, h: 12.5, y0: 5, dx: -7.0, dz: -58.0, rotY: 0.4924, flat: 0x9e2b23 },
      { type: 'box', w: 1.7, d: 1.7, h: 12.5, y0: 5, dx: 0.4, dz: -54.0, rotY: 0.4924, flat: 0x9e2b23 },
      { type: 'box', w: 1.7, d: 1.7, h: 12.5, y0: 5, dx: 7.8, dz: -50.1, rotY: 0.4924, flat: 0x9e2b23 },
      { type: 'box', w: 1.7, d: 1.7, h: 12.5, y0: 5, dx: 15.2, dz: -46.1, rotY: 0.4924, flat: 0x9e2b23 },
      { type: 'box', w: 1.7, d: 1.7, h: 12.5, y0: 5, dx: 22.6, dz: -42.1, rotY: 0.4924, flat: 0x9e2b23 },
      { type: 'box', w: 1.7, d: 1.7, h: 12.5, y0: 5, dx: 30.0, dz: -38.2, rotY: 0.4924, flat: 0x9e2b23 },
      { type: 'box', w: 1.7, d: 1.7, h: 12.5, y0: 5, dx: 37.4, dz: -34.2, rotY: 0.4924, flat: 0x9e2b23 },
      { type: 'box', w: 1.7, d: 1.7, h: 12.5, y0: 5, dx: 44.8, dz: -30.2, rotY: 0.4924, flat: 0x9e2b23 },
      { type: 'box', w: 1.7, d: 1.7, h: 12.5, y0: 5, dx: 52.2, dz: -26.2, rotY: 0.4924, flat: 0x9e2b23 },
      { type: 'box', w: 1.7, d: 1.7, h: 12.5, y0: 5, dx: 59.6, dz: -22.3, rotY: 0.4924, flat: 0x9e2b23 },
      { type: 'box', w: 99, d: 2.2, h: 1.6, y0: 17.5, dx: 22.5, dz: -41.9, rotY: 0.4924, flat: 0x7d8b74 },
      { type: 'box', w: 17, d: 0.8, h: 7.5, y0: 5.5, dx: 21.9, dz: -40.9, rotY: 0.4924, flat: 0x1c2833 },
      { type: 'box', w: 30, d: 2.4, h: 4.95, dx: 25.9, dz: -48.2, rotY: 0.4924, flat: 0xbdb098 },
      { type: 'box', w: 30, d: 2.4, h: 3.3, dx: 27.0, dz: -50.3, rotY: 0.4924, flat: 0xbdb098 },
      { type: 'box', w: 30, d: 2.4, h: 1.65, dx: 28.1, dz: -52.4, rotY: 0.4924, flat: 0xbdb098 },
      // Issue #364: the roof is one smooth double-eaved hip mesh (see
      // hipRoofMeshParts) — the six stepped boxes read as a stack. Same
      // eave footprint (116 x 110), same profile (20 -> 29 lower,
      // 29 -> 37 upper) and gold tile colour, now a continuous surface
      // with upturned eave corners.
      { type: 'hiproof', w: 116, d: 110, y0: 20, h: 17, ridge: 6, rotY: 0.4924, flat: 0xc79a3f, up: 2, split: 9 / 17, w1: 88, d1: 82, w2: 70, d2: 64 },
    ],
  },
  {
    // Station district batch (issue #74). 60 m published — the
    // central tower of the 1919 red-brick baroque block (the
    // wings are five floors). The OSM relation 206817 assembles
    // the perimeter block (102.0 × 137.7 m, long in z, facing
    // Ketagalan Boulevard east): massed as the long brick slab
    // with its two end pavilions, the tower at the centre and a
    // small frustum cap: 27 + 30 + 3 = 60. The prewar factory
    // in brick red with pale trim reads as the brick-and-band
    // facade.
    // Issue #116: the block is skewed ~5.6° off cardinal — the
    // relation's main way (39239021) measures min-rect long
    // axis azimuth 6.03° with its long edges at 95.1/96.2° and
    // 5.0–5.8° — so the slab, pavilions and tower carry rotY
    // 0.0977 (5.6°) with offsets rotated about the pin; the
    // square frustum cap becomes two stepped boxes so it can
    // rotate with them (frustum parts cannot rotate).
    // Issue #138 (detail pass): the cited front photo
    // (Wikipedia, from Ketagalan Boulevard) drives the new
    // detail — the red/white banding now exists as GEOMETRY
    // (thin white slabs at every floor line of the range and
    // both pavilions, over a grey stereobate base — the
    // official architecture page's own feature list), the
    // wings gain their pale-green hip roofs and the pavilions
    // their green pyramid caps (pavilions rise 27 -> 30 m as
    // in the photo), the entrance gains its stone portico
    // with the two guard towers the official page describes
    // flanking it (flat-roofed, +3.5 m over the range), and
    // the tower gets band rings, a white crown and a slate-
    // green stepped cap still topping out at exactly 60 m.
    // Facade grid retuned to the real five floors (5.4 m).
    id: 'presidential-office-building', name: 'Presidential Office Building', nameZh: '總統府',
    lat: 25.039994, lon: 121.511973, realHeight: 60, color: 0x9c5a41,
    site: { w: 110, d: 145, dx: 0, dz: 0 },
    facade: { kind: 'prewar', stoneColor: 0xa9603f, trimColor: 0xd9d0bd, windowGlassColor: 0x27313d, windowWidth: 3.2, floorHeight: 5.4, litProbability: 0.27, warmth: 0.58, seed: 57.32 },
    parts: [
      { type: 'box', w: 44, d: 130, h: 27, rotY: 0.0977 },
      { type: 'box', w: 54, d: 22, h: 30, dx: 5.3, dz: -53.7, rotY: 0.0977 },
      { type: 'box', w: 54, d: 22, h: 30, dx: -5.3, dz: 53.7, rotY: 0.0977 },
      // Issue #138 gate revision: the tower is SLENDER — the
      // photo puts it at ~1/8 of the facade width, where the old
      // 26 m block read at ~1/4 and barely cleared the wings.
      // The shaft is now 16.5 m square, still y0 27 and still
      // topping out (with its cap) at the published 60 m.
      { type: 'box', w: 16.5, d: 16.5, h: 27, y0: 27, rotY: 0.0977 },
      { type: 'box', w: 45.6, d: 131.6, h: 2.0, rotY: 0.0977, flat: 0x8d867b },
      { type: 'box', w: 44.7, d: 130.7, h: 0.85, y0: 5.0, rotY: 0.0977, flat: 0xd9d0bd },
      { type: 'box', w: 44.7, d: 130.7, h: 0.85, y0: 10.4, rotY: 0.0977, flat: 0xd9d0bd },
      { type: 'box', w: 44.7, d: 130.7, h: 0.85, y0: 15.8, rotY: 0.0977, flat: 0xd9d0bd },
      { type: 'box', w: 44.7, d: 130.7, h: 0.85, y0: 21.2, rotY: 0.0977, flat: 0xd9d0bd },
      { type: 'box', w: 45.2, d: 131.2, h: 1.1, y0: 25.9, rotY: 0.0977, flat: 0xd9d0bd },
      { type: 'box', w: 54.7, d: 22.7, h: 0.85, y0: 5.0, dx: 5.3, dz: -53.7, rotY: 0.0977, flat: 0xd9d0bd },
      { type: 'box', w: 54.7, d: 22.7, h: 0.85, y0: 10.4, dx: 5.3, dz: -53.7, rotY: 0.0977, flat: 0xd9d0bd },
      { type: 'box', w: 54.7, d: 22.7, h: 0.85, y0: 15.8, dx: 5.3, dz: -53.7, rotY: 0.0977, flat: 0xd9d0bd },
      { type: 'box', w: 54.7, d: 22.7, h: 0.85, y0: 21.2, dx: 5.3, dz: -53.7, rotY: 0.0977, flat: 0xd9d0bd },
      { type: 'box', w: 54.7, d: 22.7, h: 1.1, y0: 28.9, dx: 5.3, dz: -53.7, rotY: 0.0977, flat: 0xd9d0bd },
      { type: 'box', w: 54.7, d: 22.7, h: 0.85, y0: 5.0, dx: -5.3, dz: 53.7, rotY: 0.0977, flat: 0xd9d0bd },
      { type: 'box', w: 54.7, d: 22.7, h: 0.85, y0: 10.4, dx: -5.3, dz: 53.7, rotY: 0.0977, flat: 0xd9d0bd },
      { type: 'box', w: 54.7, d: 22.7, h: 0.85, y0: 15.8, dx: -5.3, dz: 53.7, rotY: 0.0977, flat: 0xd9d0bd },
      { type: 'box', w: 54.7, d: 22.7, h: 0.85, y0: 21.2, dx: -5.3, dz: 53.7, rotY: 0.0977, flat: 0xd9d0bd },
      { type: 'box', w: 54.7, d: 22.7, h: 1.1, y0: 28.9, dx: -5.3, dz: 53.7, rotY: 0.0977, flat: 0xd9d0bd },
      { type: 'box', w: 47, d: 133, h: 1.1, y0: 27, rotY: 0.0977, flat: 0x74907f },
      { type: 'box', w: 41, d: 124, h: 2.0, y0: 28.1, rotY: 0.0977, flat: 0x7fa08c },
      { type: 'box', w: 33, d: 112, h: 1.9, y0: 30.1, rotY: 0.0977, flat: 0x7fa08c },
      { type: 'box', w: 40, d: 18, h: 1.8, y0: 30, dx: 5.3, dz: -53.7, rotY: 0.0977, flat: 0x74907f },
      { type: 'box', w: 26, d: 12, h: 1.7, y0: 31.8, dx: 5.3, dz: -53.7, rotY: 0.0977, flat: 0x7fa08c },
      { type: 'box', w: 40, d: 18, h: 1.8, y0: 30, dx: -5.3, dz: 53.7, rotY: 0.0977, flat: 0x74907f },
      { type: 'box', w: 26, d: 12, h: 1.7, y0: 31.8, dx: -5.3, dz: 53.7, rotY: 0.0977, flat: 0x7fa08c },
      { type: 'box', w: 7, d: 11, h: 30.5, dx: 26.4, dz: -18.5, rotY: 0.0977 },
      { type: 'box', w: 7.7, d: 11.7, h: 0.9, y0: 30.5, dx: 26.4, dz: -18.5, rotY: 0.0977, flat: 0xd9d0bd },
      { type: 'box', w: 7, d: 11, h: 30.5, dx: 22.3, dz: 23.3, rotY: 0.0977 },
      { type: 'box', w: 7.7, d: 11.7, h: 0.9, y0: 30.5, dx: 22.3, dz: 23.3, rotY: 0.0977, flat: 0xd9d0bd },
      { type: 'box', w: 3, d: 18, h: 0.5, dx: 29.6, dz: 2.9, rotY: 0.0977, flat: 0xd9d0bd },
      { type: 'box', w: 3, d: 16.5, h: 0.5, y0: 0.5, dx: 28.1, dz: 2.8, rotY: 0.0977, flat: 0xd9d0bd },
      { type: 'box', w: 5.5, d: 14, h: 7.2, y0: 1.0, dx: 24.6, dz: 2.4, rotY: 0.0977, flat: 0xd9d0bd },
      { type: 'box', w: 6.5, d: 15.5, h: 0.8, y0: 8.2, dx: 24.6, dz: 2.4, rotY: 0.0977, flat: 0xcfc5ae },
      { type: 'box', w: 0.6, d: 5.5, h: 5.2, y0: 1.2, dx: 27.5, dz: 2.7, rotY: 0.0977, flat: 0x17120e },
      { type: 'box', w: 0.6, d: 1.8, h: 3.6, y0: 1.6, dx: 27.9, dz: -1.8, rotY: 0.0977, flat: 0x27313d },
      { type: 'box', w: 0.6, d: 1.8, h: 3.6, y0: 1.6, dx: 27.0, dz: 7.2, rotY: 0.0977, flat: 0x27313d },
      // Tower dress on the slender shaft (gate revision): the
      // white band rings keep their 7 m rhythm, shrunk to ride
      // just proud of the 16.5 m shaft; above the shaft top
      // (54 m) a white crown, then the slate-green stepped cap
      // and the small spire, still topping out at exactly 60 m.
      { type: 'box', w: 17.2, d: 17.2, h: 0.8, y0: 34, rotY: 0.0977, flat: 0xd9d0bd },
      { type: 'box', w: 17.2, d: 17.2, h: 0.8, y0: 41, rotY: 0.0977, flat: 0xd9d0bd },
      { type: 'box', w: 17.2, d: 17.2, h: 0.8, y0: 48, rotY: 0.0977, flat: 0xd9d0bd },
      { type: 'box', w: 18, d: 18, h: 2, y0: 54, rotY: 0.0977, flat: 0xd9d0bd },
      { type: 'box', w: 13.5, d: 13.5, h: 1.6, y0: 56, rotY: 0.0977, flat: 0x5d6d66 },
      { type: 'box', w: 9.5, d: 9.5, h: 1.4, y0: 57.6, rotY: 0.0977, flat: 0x5d6d66 },
      { type: 'box', w: 2, d: 2, h: 1, y0: 59, rotY: 0.0977, flat: 0x5d6d66 },
    ],
  },
  {
    // Issue #86: 北門 (Cheng-en Gate, 1884) — the gate the #77
    // junction treatment built its island for. The only Taipei
    // city gate still in its Qing form: a closed Minnan
    // blockhouse — an andesite platform pierced by ONE arched
    // passage, red-brick gatehouse walls, and a single-eaved
    // hip-and-gable roof （單簷歇山）. The platform is massed as
    // two blocks flanking the 4.5 m passage gap; the roof is
    // stacked rotated boxes (an eave slab over two tile steps
    // under a heavy ridge cap — the Main Station stepped-flat
    // roof precedent, because ridge/frustum parts cannot
    // rotate and this structure must).
    // Orientation: the long axis follows the old north-wall
    // line, which is the #77 island capsule's axis (BEIMEN_SITE
    // axis (-0.848, -0.531) in js/taipei-junctions.js; every
    // part carries rotY = atan2(-0.531, -0.848) = -2.5821), so
    // the gatehouse facades face NNE/SSW and the passage cuts
    // across the axis — north toward 大稻埕， south into the
    // walled city along 博愛路.
    // Height: no published figure exists (Wikipedia and the
    // national-monument record describe the form, give no
    // metres), so the accepted ~19 m overall estimate is used
    // and flagged estimated, decomposed 5.2 (platform) + 8.3
    // (two-storey brick gatehouse) + 0.8 (eave) + 3.5 (roof
    // steps) + 1.2 (ridge) = 19.
    // Position: the published gate point (25.047717,
    // 121.511192) converts to (-5430.5, -1630.3) — about 19 m
    // WNW of the island the #77 treatment fitted between the
    // GENERATED carriageways, and a platform centred there
    // reaches past the island's west end toward the 中華路
    // curve. The structure is therefore centred on the island
    // (capsule centre (-5412, -1622), shifted 3.5 m across-axis
    // away from the south lane whose ribbon grazes the
    // island's south edge); this entry's lat/lon back-converts
    // to exactly that spot (-5410.1, -1625.0) — the Main
    // Station +11 m placement precedent, disclosed the same
    // way. Audited: every part at 0.000 m² against every
    // roadbed ribbon (nearest clearance 1.5 m — the platform's
    // SE corner to the south lane), and the whole footprint
    // inside the island capsule.
    id: 'beimen', name: 'Beimen (Cheng-en Gate)', nameZh: '北門',
    lat: 25.04767, lon: 121.511394, realHeight: 19, estimated: true, color: 0xa55f41,
    site: { w: 34, d: 30, dx: 0, dz: 0 },
    plaza: { w: 68, d: 56, dx: 0, dz: 0 },
    facade: { kind: 'prewar', stoneColor: 0xa55f41, trimColor: 0xd8cdb6, windowGlassColor: 0x27313d, windowWidth: 3.2, floorHeight: 4.15, litProbability: 0.18, warmth: 0.6, seed: 57.34 },
    parts: [
      { type: 'box', w: 12, d: 15.5, h: 5.2, dx: 7.0, dz: 4.38, rotY: -2.5821, flat: 0x7a7263 },
      { type: 'box', w: 12, d: 15.5, h: 5.2, dx: -7.0, dz: -4.38, rotY: -2.5821, flat: 0x7a7263 },
      // The passage as a near-black plug recessed in the slot:
      // an open slot reads as two detached slabs from street
      // level (you see the city through it); the plug reads as
      // the shadowed arch tunnel from every angle.
      { type: 'box', w: 4.5, d: 13.5, h: 4.6, rotY: -2.5821, flat: 0x35302b },
      { type: 'box', w: 28.5, d: 15.5, h: 0.35, y0: 4.85, rotY: -2.5821, flat: 0x8d8578 },
      { type: 'box', w: 19, d: 12.5, h: 8.3, y0: 5.2, rotY: -2.5821 },
      { type: 'box', w: 21.5, d: 15, h: 0.8, y0: 13.5, rotY: -2.5821, flat: 0x46484a },
      { type: 'box', w: 19.5, d: 13, h: 1.8, y0: 14.3, rotY: -2.5821, flat: 0x50544e },
      { type: 'box', w: 16.5, d: 10.5, h: 1.7, y0: 16.1, rotY: -2.5821, flat: 0x50544e },
      { type: 'box', w: 13, d: 3.2, h: 1.2, y0: 17.8, rotY: -2.5821, flat: 0x5d6058 },
    ],
  },
  {
    // Issue #327: 南門 (Lijing Gate, 1884, rebuilt 1966) — the old main
    // gate, at 公園路 / 愛國西路 (the issue's "愛國西路 / 中華路" is
    // wrong: 中華路 is ~700 m west). NOT a Qing gate like 北門: the 1966
    // rebuild is a northern-palace gatehouse — grey andesite platform
    // pierced by ONE arched passage, a WHITE crenellated parapet (its
    // red-and-gold 麗正門 plaque is NOT modelled: the sign system's
    // 10 x 2.5 m floor cannot fit a plaque on a 0.9 m parapet band),
    // an open pavilion (red columns, dark
    // recessed infill, dark-green bracket band), and a GREEN glazed-tile
    // DOUBLE-eaved hip roof (重簷歇山式, the grandest of the three gates,
    // "形制與尺寸最為宏偉"). The 北門 parts pattern is reused (platform
    // blocks + passage plug + cap slab + stacked roof boxes) with a
    // parapet + merlons + colonnade pavilion in place of 北門's solid
    // brick gatehouse and grey roof; the swallow-tail ridge ends and the
    // green hollow-brick eave decoration are NOT modelled (a straight
    // gold ridge box and a dark-green bracket band stand in for them).
    // Orientation: the long axis follows the old south-wall line, which
    // here parallels 愛國西路 — the road's long segments near the gate
    // run 7.3–8.4° south of east (geodata), so rotY = 0.131. The
    // passage cuts across the axis, north into the city along 公園路.
    // Height: no published figure exists (as with 北門), so the ~17.4 m
    // estimate is used and flagged estimated, decomposed 5.2 (platform)
    // + 0.9 (parapet) + 4.5 (pavilion) + 1.0 (bracket band) + 0.8 (eave)
    // + 1.6 (lower roof) + 0.7 (upper eave) + 1.6 (upper roof) + 1.1
    // (ridge) = 17.4, and the massing tops out exactly there. Roof plan
    // from the Esri satellite stitch:
    // ~18 x 15 m; platform 28 x 16 m. Position: the published gate
    // point (25.035119, 121.514932) converts to (-5053, -234.7) — the
    // satellite roof pick is 8 m from it. Audited: every part at
    // 0.000 m² against every roadbed ribbon (the gate sits inside its
    // junction island; 愛國西路's ribbon curves around it).
    id: 'nanmen', name: 'Nanmen (Lijing Gate)', nameZh: '南門',
    lat: 25.035119, lon: 121.514932, realHeight: 17.4, estimated: true, color: 0x9e2b25,
    site: { w: 34, d: 26, dx: 0, dz: 0 },
    plaza: { w: 68, d: 52, dx: 0, dz: 0 },
    facade: { kind: 'prewar', stoneColor: 0x9e2b25, trimColor: 0xd8b25a, windowGlassColor: 0x27313d, windowWidth: 3.2, floorHeight: 4.15, litProbability: 0.18, warmth: 0.6, seed: 57.50 },
    parts: [
      { type: 'box', w: 11.75, d: 16, h: 5.2, dx: 8.1, dz: 1.1, rotY: 0.131, flat: 0x7a7263 },
      { type: 'box', w: 11.75, d: 16, h: 5.2, dx: -8.1, dz: -1.1, rotY: 0.131, flat: 0x7a7263 },
      { type: 'box', w: 4.5, d: 13.5, h: 4.6, rotY: 0.131, flat: 0x35302b },
      { type: 'box', w: 28, d: 16, h: 0.35, y0: 4.85, rotY: 0.131, flat: 0x8d8578 },
      { type: 'box', w: 28.5, d: 16.5, h: 0.9, y0: 5.2, rotY: 0.131, flat: 0xe8e4d8 },
      { type: 'box', w: 1.5, d: 0.6, h: 0.6, y0: 6.1, dx: -10.1, dz: 6.7, rotY: 0.131, flat: 0xe8e4d8 },
      { type: 'box', w: 1.5, d: 0.6, h: 0.6, y0: 6.1, dx: -8, dz: -9.1, rotY: 0.131, flat: 0xe8e4d8 },
      { type: 'box', w: 1.5, d: 0.6, h: 0.6, y0: 6.1, dx: -5.6, dz: 7.3, rotY: 0.131, flat: 0xe8e4d8 },
      { type: 'box', w: 1.5, d: 0.6, h: 0.6, y0: 6.1, dx: -3.5, dz: -8.5, rotY: 0.131, flat: 0xe8e4d8 },
      { type: 'box', w: 1.5, d: 0.6, h: 0.6, y0: 6.1, dx: -1, dz: 7.9, rotY: 0.131, flat: 0xe8e4d8 },
      { type: 'box', w: 1.5, d: 0.6, h: 0.6, y0: 6.1, dx: 1, dz: -7.9, rotY: 0.131, flat: 0xe8e4d8 },
      { type: 'box', w: 1.5, d: 0.6, h: 0.6, y0: 6.1, dx: 3.5, dz: 8.5, rotY: 0.131, flat: 0xe8e4d8 },
      { type: 'box', w: 1.5, d: 0.6, h: 0.6, y0: 6.1, dx: 5.6, dz: -7.3, rotY: 0.131, flat: 0xe8e4d8 },
      { type: 'box', w: 1.5, d: 0.6, h: 0.6, y0: 6.1, dx: 8, dz: 9.1, rotY: 0.131, flat: 0xe8e4d8 },
      { type: 'box', w: 1.5, d: 0.6, h: 0.6, y0: 6.1, dx: 10.1, dz: -6.7, rotY: 0.131, flat: 0xe8e4d8 },
      { type: 'box', w: 17, d: 11, h: 4.5, y0: 6.1, rotY: 0.131, flat: 0x2e2620 },
      { type: 'box', w: 0.5, d: 0.5, h: 4.5, y0: 6.1, dx: 7.5, dz: 6.3, rotY: 0.131, flat: 0x9e2b25 },
      { type: 'box', w: 0.5, d: 0.5, h: 4.5, y0: 6.1, dx: 8.9, dz: -4.1, rotY: 0.131, flat: 0x9e2b25 },
      { type: 'box', w: 0.5, d: 0.5, h: 4.5, y0: 6.1, dx: -8.9, dz: 4.1, rotY: 0.131, flat: 0x9e2b25 },
      { type: 'box', w: 0.5, d: 0.5, h: 4.5, y0: 6.1, dx: -7.5, dz: -6.3, rotY: 0.131, flat: 0x9e2b25 },
      { type: 'box', w: 0.5, d: 0.5, h: 4.5, y0: 6.1, dx: -0.7, dz: 5.2, rotY: 0.131, flat: 0x9e2b25 },
      { type: 'box', w: 0.5, d: 0.5, h: 4.5, y0: 6.1, dx: 0.7, dz: -5.2, rotY: 0.131, flat: 0x9e2b25 },
      { type: 'box', w: 18, d: 12, h: 1, y0: 10.6, rotY: 0.131, flat: 0x2e4a3a },
      { type: 'box', w: 20, d: 14, h: 0.8, y0: 11.6, rotY: 0.131, flat: 0x357a58 },
      { type: 'box', w: 19, d: 13, h: 1.6, y0: 12.4, rotY: 0.131, flat: 0x357a58 },
      { type: 'box', w: 17, d: 12, h: 0.7, y0: 14, rotY: 0.131, flat: 0x357a58 },
      { type: 'box', w: 15, d: 11, h: 1.6, y0: 14.7, rotY: 0.131, flat: 0x357a58 },
      { type: 'box', w: 12, d: 3, h: 1.1, y0: 16.3, rotY: 0.131, flat: 0xc9962e },
    ],
  },
  {
    // Issue #327: 東門 (Jingfu Gate, 1882, rebuilt 1966) — the east gate,
    // in the 東門圓環 roundabout where 中山南路 meets 信義路 (the issue's
    // "中山南路 / 凱達格蘭大道" is wrong: 凱達格蘭大道 is the west
    // approach into the gate, and the issue's coordinate is ~230 m off).
    // Same 1966 northern-palace vocabulary as 南門 — andesite platform,
    // white crenellated parapet (its red-and-gold 景福門 plaque is
    // NOT modelled, as with 南門 — the sign system's floor cannot fit
    // a plaque on a 0.9 m parapet band), open pavilion
    // (red columns, dark infill, dark-green bracket band), green
    // glazed-tile hip roof with swallow-tail ridge — but SINGLE-eaved,
    // and "建築結構和北門很類似" (a closed blockhouse-like stone base
    // under the pavilion). The ridge is a straight gold box (no
    // swallow-tail ends) and the green hollow-brick eave decoration is
    // a dark-green bracket band, as with 南門.
    // Orientation: the long axis follows the old EAST-wall line, which
    // is perpendicular to the south wall's 7.5° — 7.5° east of south,
    // confirmed by the satellite roof's long axis (~7.8° east of south
    // on the z19 stitch). rotY = -1.702. The gate is NOT parallel to
    // modern 中山南路 (15° WEST of south) — it is tilted ~23° relative
    // to it; that is a checkable identity fact, not a mistake. The
    // passage cuts across the axis, west into the city along 凱達格蘭
    // 大道 (the old 東門街) and east toward 松山 / 基隆.
    // Height: no published figure, so the ~16.8 m estimate is used and
    // flagged estimated, decomposed 5.2 (platform) + 0.9 (parapet) +
    // 4.5 (pavilion) + 1.0 (bracket band) + 0.8 (eave) + 1.7 (roof) +
    // 1.6 (roof) + 1.1 (ridge) = 16.8, and the massing tops out exactly
    // there. Roof plan from the Esri
    // satellite stitch: ~18 x 16 m, nearly square; platform 26 x 18 m.
    // Position: the published gate point (25.039017, 121.517662)
    // converts to (-4777.5, -666.5) — two independent satellite roof
    // picks are <15 m from it. Audited: every part at 0.000 m² against
    // every roadbed ribbon (the gate sits in the roundabout island;
    // the 東門圓環 ribbon clears the eave by 1.8 m).
    id: 'dongmen', name: 'Dongmen (Jingfu Gate)', nameZh: '東門',
    lat: 25.039017, lon: 121.517662, realHeight: 16.8, estimated: true, color: 0x9e2b25,
    site: { w: 32, d: 30, dx: 0, dz: 0 },
    plaza: { w: 64, d: 60, dx: 0, dz: 0 },
    facade: { kind: 'prewar', stoneColor: 0x9e2b25, trimColor: 0xd8b25a, windowGlassColor: 0x27313d, windowWidth: 3.2, floorHeight: 4.15, litProbability: 0.18, warmth: 0.6, seed: 57.51 },
    parts: [
      { type: 'box', w: 10.75, d: 18, h: 5.2, dx: -1, dz: -7.6, rotY: -1.702, flat: 0x7a7263 },
      { type: 'box', w: 10.75, d: 18, h: 5.2, dx: 1, dz: 7.6, rotY: -1.702, flat: 0x7a7263 },
      { type: 'box', w: 4.5, d: 15.5, h: 4.6, rotY: -1.702, flat: 0x35302b },
      { type: 'box', w: 26, d: 18, h: 0.35, y0: 4.85, rotY: -1.702, flat: 0x8d8578 },
      { type: 'box', w: 26.5, d: 18.5, h: 0.9, y0: 5.2, rotY: -1.702, flat: 0xe8e4d8 },
      { type: 'box', w: 1.5, d: 0.6, h: 0.6, y0: 6.1, dx: 10, dz: 7.2, rotY: -1.702, flat: 0xe8e4d8 },
      { type: 'box', w: 1.5, d: 0.6, h: 0.6, y0: 6.1, dx: -7.8, dz: 9.6, rotY: -1.702, flat: 0xe8e4d8 },
      { type: 'box', w: 1.5, d: 0.6, h: 0.6, y0: 6.1, dx: 9.4, dz: 3, rotY: -1.702, flat: 0xe8e4d8 },
      { type: 'box', w: 1.5, d: 0.6, h: 0.6, y0: 6.1, dx: -8.3, dz: 5.4, rotY: -1.702, flat: 0xe8e4d8 },
      { type: 'box', w: 1.5, d: 0.6, h: 0.6, y0: 6.1, dx: 8.9, dz: -1.2, rotY: -1.702, flat: 0xe8e4d8 },
      { type: 'box', w: 1.5, d: 0.6, h: 0.6, y0: 6.1, dx: -8.9, dz: 1.2, rotY: -1.702, flat: 0xe8e4d8 },
      { type: 'box', w: 1.5, d: 0.6, h: 0.6, y0: 6.1, dx: 8.3, dz: -5.4, rotY: -1.702, flat: 0xe8e4d8 },
      { type: 'box', w: 1.5, d: 0.6, h: 0.6, y0: 6.1, dx: -9.4, dz: -3, rotY: -1.702, flat: 0xe8e4d8 },
      { type: 'box', w: 1.5, d: 0.6, h: 0.6, y0: 6.1, dx: 7.8, dz: -9.6, rotY: -1.702, flat: 0xe8e4d8 },
      { type: 'box', w: 1.5, d: 0.6, h: 0.6, y0: 6.1, dx: -10, dz: -7.2, rotY: -1.702, flat: 0xe8e4d8 },
      { type: 'box', w: 16, d: 12, h: 4.5, y0: 6.1, rotY: -1.702, flat: 0x2e2620 },
      { type: 'box', w: 0.5, d: 0.5, h: 4.5, y0: 6.1, dx: 4.7, dz: -8.4, rotY: -1.702, flat: 0x9e2b25 },
      { type: 'box', w: 0.5, d: 0.5, h: 4.5, y0: 6.1, dx: -6.7, dz: -6.9, rotY: -1.702, flat: 0x9e2b25 },
      { type: 'box', w: 0.5, d: 0.5, h: 4.5, y0: 6.1, dx: 6.7, dz: 6.9, rotY: -1.702, flat: 0x9e2b25 },
      { type: 'box', w: 0.5, d: 0.5, h: 4.5, y0: 6.1, dx: -4.7, dz: 8.4, rotY: -1.702, flat: 0x9e2b25 },
      { type: 'box', w: 0.5, d: 0.5, h: 4.5, y0: 6.1, dx: 5.7, dz: -0.8, rotY: -1.702, flat: 0x9e2b25 },
      { type: 'box', w: 0.5, d: 0.5, h: 4.5, y0: 6.1, dx: -5.7, dz: 0.8, rotY: -1.702, flat: 0x9e2b25 },
      { type: 'box', w: 17, d: 13, h: 1, y0: 10.6, rotY: -1.702, flat: 0x2e4a3a },
      { type: 'box', w: 19, d: 15, h: 0.8, y0: 11.6, rotY: -1.702, flat: 0x357a58 },
      { type: 'box', w: 18, d: 14, h: 1.7, y0: 12.4, rotY: -1.702, flat: 0x357a58 },
      { type: 'box', w: 15, d: 11.5, h: 1.6, y0: 14.1, rotY: -1.702, flat: 0x357a58 },
      { type: 'box', w: 12, d: 3, h: 1.1, y0: 15.7, rotY: -1.702, flat: 0xc9962e },
    ],
  },
  {
    // Issue #327: 小南門 (Chongxi Gate, rebuilt 1966) — the little south
    // gate, at 延平南路 / 愛國西路 (the issue's "愛國西路 / 中華路
    // further west" is wrong on both counts: the gate is on 延平南路,
    // ~160 m EAST of 中華路, and the issue's coordinate is ~460 m SE).
    // The smallest of the five gates and the only 廊柱式 (colonnade-style)
    // one: a single-eaved hip roof (單簷歇山式) over a colonnade pavilion,
    // on the same andesite platform + white crenellated parapet (its
    // red-and-gold 重熙門 plaque is NOT modelled, as with the other two
    // — the sign system's floor cannot fit a plaque on a 0.9 m parapet
    // band) as the other two 1966 rebuilds. The pavilion is columns +
    // dark infill (no solid brick walls at all) — the furthest of the
    // three from 北門's closed blockhouse, and the reason the 北門 model
    // is adapted rather than copied. The passage runs 24° west of south,
    // toward 板橋, as the history says.
    // Orientation: the long axis follows the old south-wall line, which
    // bends at the city's west end — 愛國西路's long segments near the
    // gate run 22–24.5° south of east (geodata), and the satellite roof
    // tilt (~29° parapet band) agrees, so rotY = 0.419. (At 南門 the
    // same road runs 7.5° — the wall is a curve, not one straight line.)
    // Height: no published figure, so the ~15.6 m estimate is used and
    // flagged estimated, decomposed 5.2 (platform) + 0.9 (parapet) +
    // 4.0 (pavilion) + 0.9 (bracket band) + 0.7 (eave) + 1.5 (roof) +
    // 1.4 (roof) + 1.0 (ridge) = 15.6, and the massing tops out exactly
    // there. Roof plan from the Esri
    // satellite stitch: ~16 x 14 m; platform 22 x 15 m. Position: the
    // published gate point (25.036910, 121.508074) converts to
    // (-5745.1, -433.1) — the satellite roof in the centred z19 stitch
    // is 17 m from it. Audited: every part at 0.000 m² against every
    // roadbed ribbon (the gate sits in its junction traffic circle;
    // 延平南路 and 愛國西路 ribbons curve around it).
    id: 'xiaonanmen', name: 'Xiaonanmen (Chongxi Gate)', nameZh: '小南門',
    lat: 25.036910, lon: 121.508074, realHeight: 15.6, estimated: true, color: 0x9e2b25,
    site: { w: 30, d: 26, dx: 0, dz: 0 },
    plaza: { w: 60, d: 52, dx: 0, dz: 0 },
    facade: { kind: 'prewar', stoneColor: 0x9e2b25, trimColor: 0xd8b25a, windowGlassColor: 0x27313d, windowWidth: 3.2, floorHeight: 4.15, litProbability: 0.18, warmth: 0.6, seed: 57.52 },
    parts: [
      { type: 'box', w: 8.75, d: 15, h: 5.2, dx: 6.1, dz: 2.7, rotY: 0.419, flat: 0x7a7263 },
      { type: 'box', w: 8.75, d: 15, h: 5.2, dx: -6.1, dz: -2.7, rotY: 0.419, flat: 0x7a7263 },
      { type: 'box', w: 4.5, d: 12.5, h: 4.6, rotY: 0.419, flat: 0x35302b },
      { type: 'box', w: 22, d: 15, h: 0.35, y0: 4.85, rotY: 0.419, flat: 0x8d8578 },
      { type: 'box', w: 22.5, d: 15.5, h: 0.9, y0: 5.2, rotY: 0.419, flat: 0xe8e4d8 },
      { type: 'box', w: 1.5, d: 0.6, h: 0.6, y0: 6.1, dx: -9.6, dz: 3.9, rotY: 0.419, flat: 0xe8e4d8 },
      { type: 'box', w: 1.5, d: 0.6, h: 0.6, y0: 6.1, dx: -3.5, dz: -9.7, rotY: 0.419, flat: 0xe8e4d8 },
      { type: 'box', w: 1.5, d: 0.6, h: 0.6, y0: 6.1, dx: -6.3, dz: 5.3, rotY: 0.419, flat: 0xe8e4d8 },
      { type: 'box', w: 1.5, d: 0.6, h: 0.6, y0: 6.1, dx: -0.3, dz: -8.3, rotY: 0.419, flat: 0xe8e4d8 },
      { type: 'box', w: 1.5, d: 0.6, h: 0.6, y0: 6.1, dx: -3, dz: 6.8, rotY: 0.419, flat: 0xe8e4d8 },
      { type: 'box', w: 1.5, d: 0.6, h: 0.6, y0: 6.1, dx: 3, dz: -6.8, rotY: 0.419, flat: 0xe8e4d8 },
      { type: 'box', w: 1.5, d: 0.6, h: 0.6, y0: 6.1, dx: 0.3, dz: 8.3, rotY: 0.419, flat: 0xe8e4d8 },
      { type: 'box', w: 1.5, d: 0.6, h: 0.6, y0: 6.1, dx: 6.3, dz: -5.3, rotY: 0.419, flat: 0xe8e4d8 },
      { type: 'box', w: 1.5, d: 0.6, h: 0.6, y0: 6.1, dx: 3.5, dz: 9.7, rotY: 0.419, flat: 0xe8e4d8 },
      { type: 'box', w: 1.5, d: 0.6, h: 0.6, y0: 6.1, dx: 9.6, dz: -3.9, rotY: 0.419, flat: 0xe8e4d8 },
      { type: 'box', w: 14, d: 10, h: 4, y0: 6.1, rotY: 0.419, flat: 0x2e2620 },
      { type: 'box', w: 0.5, d: 0.5, h: 4, y0: 6.1, dx: 4.2, dz: 7.1, rotY: 0.419, flat: 0x9e2b25 },
      { type: 'box', w: 0.5, d: 0.5, h: 4, y0: 6.1, dx: 8.1, dz: -1.6, rotY: 0.419, flat: 0x9e2b25 },
      { type: 'box', w: 0.5, d: 0.5, h: 4, y0: 6.1, dx: -8.1, dz: 1.6, rotY: 0.419, flat: 0x9e2b25 },
      { type: 'box', w: 0.5, d: 0.5, h: 4, y0: 6.1, dx: -4.2, dz: -7.1, rotY: 0.419, flat: 0x9e2b25 },
      { type: 'box', w: 0.5, d: 0.5, h: 4, y0: 6.1, dx: -1.9, dz: 4.3, rotY: 0.419, flat: 0x9e2b25 },
      { type: 'box', w: 0.5, d: 0.5, h: 4, y0: 6.1, dx: 1.9, dz: -4.3, rotY: 0.419, flat: 0x9e2b25 },
      { type: 'box', w: 15, d: 11, h: 0.9, y0: 10.1, rotY: 0.419, flat: 0x2e4a3a },
      { type: 'box', w: 17, d: 13, h: 0.7, y0: 11, rotY: 0.419, flat: 0x357a58 },
      { type: 'box', w: 16, d: 12.5, h: 1.5, y0: 11.7, rotY: 0.419, flat: 0x357a58 },
      { type: 'box', w: 13, d: 10, h: 1.4, y0: 13.2, rotY: 0.419, flat: 0x357a58 },
      { type: 'box', w: 10, d: 2.8, h: 1, y0: 14.6, rotY: 0.419, flat: 0xc9962e },
    ],
  },
  {
    // Batch 6 (issue #103, northern phase 2): 圓山大飯店 — the
    // 1973 palace hotel on the Jiantan hill in the Red Line
    // corridor. 87 m PUBLISHED (EN/ZH Wikipedia: the main
    // building is 87 m, 14 storeys, Yang Cho-cheng; Taiwan's
    // tallest 1973-81). The front faces SOUTH over the basin
    // (the entrance porch, ceremonial steps and reflecting pond
    // are all on the south side). Form from the reference
    // photos: a tall slab in a full-height vermilion column /
    // balcony lattice, muted teal bracket bands between the
    // floors and under the eaves, and a double-eaved golden
    // glazed-tile hip roof (a wide lower eave wrapping the top
    // floor, the main roof above a pale railed gallery band).
    // Footprint from the Esri satellite stitch: the golden roof
    // plan measures ~125 x 66 m, its long axis rotated -12.4°
    // from east along the hill contour — so, like Beimen, the
    // massing is stacked rotated boxes (frustum/ridge parts
    // cannot rotate), every part at rotY = -0.216.
    // Position: the phase-1 terrain report's footprint point.
    // (The OSM POIs inside the main building — 大會廳/松鶴廳/
    // 圓苑餐廳/圓山牛排館 — cluster ~25 m NE of it, inside the
    // same footprint, and the satellite roof centroid reads SW
    // of both: an 87 m roof relief-displaced in off-nadir
    // imagery.)
    // PLAN TRIM (disclosed): the satellite roof plan measures
    // ~125 x 66 m, but the OSM drive ring as drawn hugs the
    // building — the rear service drive's ribbon runs within a
    // few metres of the north wall — so at the true plan the
    // rotated corners cross the ring's ribbons and the issue-#42
    // invariant cannot hold. The modelled plan is trimmed to a
    // 105 x 53 m lower eave over a 98 x 40 m shaft (the same
    // palace proportions, the same -12.4° axis), and the terrace
    // is shaped to the plateau inside the ring: two under-
    // building steps plus a shallow south forecourt apron.
    // Audited (issue #42): every part at 0.000 m² against every
    // roadbed ribbon; the tightest clearances are the lower
    // eave's north-east corner, 0.1 m from the rear drive's
    // ribbon, and the plinth's west corner at 0.3 m — the real
    // roof likewise overhangs close over the rear drive.
    // TERRAIN COMPROMISE (phase-1 report §6, option ii): the
    // hotel stands at SRTM ~39 m (crest ~48 m) over a basin
    // floor at ~11 m, and the world is flat — so the published
    // 87 m is spent as an 11 m two-step terrace plinth + 76 m
    // of building, keeping the total silhouette at the true
    // height with part of the hill's lift restored. The plinth
    // is modelled mass and is audited like every other part:
    // the hotel's own forecourt drives are roadbeds (nearest
    // centreline 46 m from the structure centre), and the
    // plinth steps are sized to the terrace inside that ring.
    // Decomposition: 11 (plinth) + 8 (podium) + 40 (shaft)
    // + 2.2 (teal band) + 3.4 (lower eave) + 4.6 (gallery)
    // + 2.0 (teal band) + 6.5 + 5.5 (roof steps) + 3.8
    // (ridge) = 87.
    id: 'grand-hotel', name: 'The Grand Hotel', nameZh: '圓山大飯店',
    lat: 25.0788, lon: 121.5263, realHeight: 87, color: 0xa83c26,
    site: { w: 190, d: 175, dx: 2, dz: 14 },
    facade: { kind: 'prewar', stoneColor: 0xa63c26, trimColor: 0x5f7a6a, windowGlassColor: 0x2a3540, windowWidth: 3.0, floorHeight: 4.0, litProbability: 0.3, warmth: 0.66, seed: 57.35 },
    parts: [
      { type: 'box', w: 105, d: 54, h: 5.5, dx: 1.9, dz: -0.4, rotY: -0.216, flat: 0x98917d },
      { type: 'box', w: 102, d: 47, h: 5.5, y0: 5.5, rotY: -0.216, flat: 0xa39a86 },
      // The south forecourt terrace (local (0, +33)): a
      // single-height apron in front of the entrance steps.
      // Issue #363: the terrace floats up to 6.0 m above the
      // hillside at its south edge (drape 34.17–38.18 m under it,
      // lift 40.19) — plinth it to the lowest ground under the
      // footprint; the top stays at the podium level (5.5).
      { type: 'box', w: 66, d: 12, h: 11.5, y0: -6, dx: 7.1, dz: 32.2, rotY: -0.216, flat: 0xa39a86 },
      { type: 'box', w: 100, d: 45, h: 8, y0: 11, rotY: -0.216 },
      { type: 'box', w: 98, d: 40, h: 40, y0: 19, rotY: -0.216, facade: { kind: 'prewar', stoneColor: 0xa63c26, trimColor: 0x5f7a6a, windowGlassColor: 0x232d38, windowWidth: 2.6, floorHeight: 4.2, litProbability: 0.34, warmth: 0.62, seed: 57.36 } },
      // Issue #364: the roof is one smooth double-eaved hip mesh (see
      // hipRoofMeshParts) — the seven stepped boxes read as a stack.
      // Same eave footprint (105 x 53), same profile (59 -> 71 lower,
      // 71 -> 87 upper) and gold tile colour, now a continuous surface
      // with upturned eave corners. The green band under the upper eave
      // stays (the photo's green trim); the lower green band and the
      // white mid-tier slab sat inside the slope, so they are gone.
      { type: 'box', w: 102, d: 44, h: 2.0, y0: 69.2, rotY: -0.216, flat: 0x52796a },
      { type: 'hiproof', w: 105, d: 53, y0: 59, h: 28, ridge: 52, rotY: -0.216, flat: 0xc99636, up: 2.5, split: 12 / 28, w1: 100, d1: 45, w2: 88, d2: 40 },
      // The entrance porch on the south face (local (0, +29)
      // in the building frame, rotated into tile offsets) with
      // its own small golden roof slab.
      { type: 'box', w: 30, d: 12, h: 6.5, y0: 11, dx: 6.2, dz: 28.3, rotY: -0.216 },
      { type: 'box', w: 34, d: 15, h: 1.8, y0: 17.5, dx: 6.2, dz: 28.3, rotY: -0.216, flat: 0xc99636 },
    ],
  },
  {
    // Batch 6 (issue #103, northern phase 2): 北投焚化爐 —
    // the Beitou Refuse Incineration Plant's chimney in the
    // connector box, completed 1999. Chimney height 150 m
    // PUBLISHED (ZH Wikipedia incinerator list). Position is
    // the OSM restaurant node (7775187071, 摘星樓星月360度旋轉
    // 景觀餐廳, height tag 120) — it sits on the chimney.
    // Form from the reference photos: a straight, gently
    // tapered white concrete shaft painted with a bold
    // blue/grey/orange geometric mural; at ~116-120 m a wide
    // DARK CIRCULAR drum — the observation deck (116 m,
    // Taipei DEP visitor material) and the revolving
    // restaurant (120 m, Wikivoyage; one revolution per
    // 90 min, the world's first on a chimney) — with a teal
    // glass band and a railed rim; above it a slimmer shaft
    // to a smaller top collar and cap at 150 m. (The drum is
    // circular: "star" is the restaurant's name, 摘星樓/星月,
    // not its plan.) The renderer has no tapered cylinder, so
    // the shaft is stepped cylinders; the diagonal mural is
    // beyond the part idiom — one blue-grey segment stands in
    // for its dominant blue (recorded simplification). The
    // low plant hall east of the chimney (satellite: main
    // block ~135 x 96 m) takes the entry's concrete prewar
    // grid. Flat siting is correct — the phase-1 terrain
    // report puts the plant on the genuinely flat Guandu
    // plain edge. Audited (issue #42): every part at
    // 0.000 m²; nearest clearance 5.5 m (the south annex to
    // the plant's loop drive).
    // Decomposition: 10 (base flare) + 34 + 30 + 36 (shaft)
    // + 9.5 (drum) + 1.8 (rim) + 21.7 (upper shaft) + 3.6
    // (collar) + 3.4 (cap) = 150.
    id: 'beitou-incinerator', name: 'Beitou Incinerator', nameZh: '北投焚化爐',
    lat: 25.10804, lon: 121.49940, realHeight: 150, color: 0x87a0b4,
    site: { w: 265, d: 205, dx: 58, dz: -2 },
    facade: { kind: 'prewar', stoneColor: 0xcac2b0, trimColor: 0x8d8471, windowGlassColor: 0x27333f, windowWidth: 4.2, floorHeight: 5.0, litProbability: 0.22, warmth: 0.55, seed: 57.37 },
    parts: [
      { type: 'box', w: 134, d: 96, h: 30, dx: 70, dz: -8 },
      { type: 'box', w: 120, d: 80, h: 3, y0: 30, dx: 70, dz: -8, flat: 0x8f8a80 },
      { type: 'box', w: 64, d: 44, h: 15, dx: 58, dz: 42 },
      { type: 'cylinder', r: 7.6, h: 10, flat: 0xdcd8ce },
      { type: 'cylinder', r: 6.6, h: 34, y0: 10, flat: 0xe9e6dd },
      { type: 'cylinder', r: 6.1, h: 30, y0: 44, flat: 0x6d90ad },
      { type: 'cylinder', r: 5.6, h: 36, y0: 74, flat: 0xe9e6dd },
      { type: 'cylinder', r: 11.2, h: 9.5, y0: 110, flat: { color: 0x274b57, roughness: 0.3, metalness: 0.15 } },
      { type: 'cylinder', r: 12.0, h: 1.8, y0: 119.5, flat: 0x3c4147 },
      { type: 'cylinder', r: 4.7, h: 21.7, y0: 121.3, flat: 0xdcd8ce },
      { type: 'cylinder', r: 7.8, h: 3.6, y0: 143, flat: 0x4a5058 },
      { type: 'cylinder', r: 4.9, h: 3.4, y0: 146.6, flat: 0xb9b4a8 },
    ],
  },
  {
    // Batch 7 (issue #144): 臺北表演藝術中心 — the Taipei
    // Performing Arts Center (OMA, opened 2022), immediately SW
    // of Jiantan station. A 12-storey central cube with three
    // theatres plugged into it: the Grand Theater (south), the
    // Blue Box (north) and the spherical Globe Playhouse (east)
    // — the "planet docking against the cube" of the user's
    // reference photo. Height 55 m PUBLISHED for the built
    // building (ASCE Civil Engineering Magazine, Jan 2023: "a
    // 12-story, 55 m tall central cube"; the 63 m in OMA's
    // project data is the competition scheme). The Chinese
    // structural paper （土木水利 42(2), 2015) gives the cube's
    // structural module as ~55 m tall, 50 × 50 m, the Grand
    // Theater 37 × 39 m plugged at 3F–8F of the south side and
    // the multiform theater 29 × 31 m at 3F–7F of the north.
    // Siting is measured from the OSM building relation
    // 13913132 (outline way 449040993 + its building:part ways),
    // fitted in the tile frame: the composition axis is the
    // cube's fitted centre and every box carries the outline's
    // measured axis, rotY −0.159 rad (−9.1° — both the west-face
    // chain and the north edge measure it). The cube's plan
    // envelope measures 56 × 59 m (the paper's 50 × 50 is the
    // braced core inside it) and the cube zone's WEST TOWER
    // slab 19 × 59 m along its west face. The two theatre boxes
    // take their OSM part footprints (GT 43.6 × 35.6,
    // MT 32.8 × 27.9)
    // at their plugged heights over the open plaza storey
    // (y0 9, the ground storey the whole composition is raised
    // on: corner pilotis + a ground core + the GT's own legs
    // stand in for the public-loop undercroft).
    // The sphere is an ELLIPSOID （實構築季刊： 橢圓形結構）: the
    // OSM part's arc fits a plan circle of R 22.1 m (max
    // residual 0.02 m) centred 28 m east of the cube centre
    // — the published cantilever is 26 m (New Atlas: "juts
    // outwards by 26 m"), measured from the cube's
    // structural face; against the OSM envelope's east
    // steps the disc stands 22 m proud, and the model keeps
    // the fitted disc position exactly. The Blue Box keeps
    // its part's exact size but sits 2 m south of the part's
    // north edge: the lane along the north face (OSM way
    // 1184381230) has its centreline drawn ON the building's
    // face line, so the lane's 5 m ribbon clips the true
    // footprint's NW corner by 0.91 m² in the issue-#42
    // audit — the closest legal siting, flagged here (the
    // Main Station's +11 m shift inside its outline, issue
    // #74, is the same medicine).
    // Vertically it is squashed: Ø 44 in plan × 34 tall,
    // spanning 19–53 m (the published 5F–12F band), crown
    // 2 m under the cube's 55 m roof, as the user's photo
    // shows. Two hemisphere parts
    // (one flipped) make the ball; the plan disc the issue-#42
    // audit tests is the OSM disc. The axis stands ~89 m SW of
    // the Jiantan guideway centreline; no part reaches the
    // MRT corridor, and the roadbed audit runs in the PR.
    id: 'taipei-performing-arts-center', name: 'Taipei Performing Arts Center', nameZh: '臺北表演藝術中心',
    lat: 25.085153, lon: 121.524222, realHeight: 55, color: 0x232d36,
    site: { w: 111, d: 137, dx: -1, dz: 5 },
    // The cube's corrugated dark glass (the theatres' matte
    // aluminium shells are flat overrides on their parts).
    facade: { kind: 'curtain', glassTint: 0x1c262f, frameTint: 0x707880, windowWidth: 2.4, floorHeight: 4.6, litProbability: 0.3, warmth: 0.5, reflectivity: 0.9, seed: 57.38 },
    parts: [
      { type: 'box', w: 19, d: 59, h: 48, dx: -34.8, dz: 5.8, rotY: -0.159, facade: { kind: 'curtain', glassTint: 0x151b21, frameTint: 0x565e63, windowWidth: 2.0, floorHeight: 4.0, litProbability: 0.26, warmth: 0.5, reflectivity: 0.85, seed: 57.39 } },
      { type: 'box', w: 26, d: 30, h: 9, dx: 0.3, dz: 2.0, rotY: -0.159, flat: 0x3d4143 },
      { type: 'box', w: 3.5, d: 3.5, h: 9, dx: 20.0, dz: -27.0, rotY: -0.159, flat: 0x53575a },
      { type: 'box', w: 3.5, d: 3.5, h: 9, dx: -23.5, dz: -20.0, rotY: -0.159, flat: 0x53575a },
      { type: 'box', w: 3.5, d: 3.5, h: 9, dx: 27.4, dz: 19.4, rotY: -0.159, flat: 0x53575a },
      { type: 'box', w: 3.5, d: 3.5, h: 9, dx: -16.0, dz: 26.4, rotY: -0.159, flat: 0x53575a },
      { type: 'box', w: 3.5, d: 3.5, h: 9, dx: -12.2, dz: 62.7, rotY: -0.159, flat: 0x53575a },
      { type: 'box', w: 3.5, d: 3.5, h: 9, dx: 19.4, dz: 57.6, rotY: -0.159, flat: 0x53575a },
      { type: 'box', w: 56, d: 59, h: 46, y0: 9, dx: 2.0, dz: -0.3, rotY: -0.159 },
      { type: 'box', w: 43.6, d: 35.6, h: 25, y0: 9, dx: 3.6, dz: 47.6, rotY: -0.159, flat: { color: 0xb7bbbd, roughness: 0.5, metalness: 0.3 } },
      { type: 'box', w: 32.8, d: 27.9, h: 20, y0: 9, dx: -13.9, dz: -39.7, rotY: -0.159, flat: { color: 0xb7bbbd, roughness: 0.5, metalness: 0.3 } },
      { type: 'dome', rx: 22, rz: 22, h: 17, y0: 36, dx: 29.6, dz: -4.5, flat: { color: 0xc2c5c7, roughness: 0.55, metalness: 0.25 } },
      { type: 'dome', rx: 22, rz: 22, h: 17, y0: 36, dx: 29.6, dz: -4.5, flip: true, flat: { color: 0xc2c5c7, roughness: 0.55, metalness: 0.25 } },
    ],
  },
  // Batch 8 (issue #166, Tianmu/Beitou): five registry entries —
  // a department store, the project's first stadium, and three
  // school campuses. All siting is measured from OSM footprints
  // (PBF extract) cross-checked against Esri satellite; heights
  // are floors × 3.6 m unless a figure is published, and every
  // height in this batch is flagged estimated except where the
  // registry comment says otherwise.
  {
    // Dayeh Takashimaya, 忠誠路二段 55號 — the Tianmu department
    // store inside the Red Line corridor strip. One slab on the
    // OSM outline (relation 6821492, lon 121.53111–121.53224,
    // lat 25.11118–25.11236): a 5F retail podium (21 m) fitted to
    // the outline's tilted frame (−0.175 rad — the corners are
    // pulled inboard of the outline so nothing crosses the
    // 忠誠路二段 / 53巷 carriageways), a lower NE shoulder block
    // (15 m, the parking annex under the outline's diagonal
    // north edge) and the taller east slab (parking + 12F top,
    // Wikipedia: 12 floors above ground) at 47 m ≈ 12 × 3.9 m —
    // no published metric height, so estimated. The mass split
    // is the satellite read (grey podium roof west, taller
    // slab east).
    id: 'dayeh-takashimaya', name: 'Dayeh Takashimaya', nameZh: '大葉高島屋',
    lat: 25.11177, lon: 121.531675, realHeight: 47, estimated: true, color: 0xd8c49c,
    site: { w: 122, d: 139, dx: 0, dz: 0 },
    facade: { kind: 'prewar', stoneColor: 0xd8c49c, trimColor: 0xb39b74, windowGlassColor: 0x2c3844, windowWidth: 3.4, floorHeight: 3.9, litProbability: 0.35, warmth: 0.6, seed: 57.41 },
    parts: [
      { type: 'box', w: 92, d: 110, h: 21, dx: 0, dz: -1, rotY: -0.175 },
      { type: 'box', w: 42, d: 26, h: 15, dx: 22, dz: -44, rotY: -0.175 },
      { type: 'box', w: 34, d: 108, h: 47, dx: 30, dz: -2, rotY: -0.175 },
    ],
  },
  {
    // Tianmu Baseball Stadium — stands bowl + light towers +
    // open field, generated by tianmuStadiumParts() (measured
    // siting and the tile-edge straddle are documented there and
    // on issue #166). 30 m is the light-tower estimate.
    id: 'tianmu-stadium', name: 'Tianmu Baseball Stadium', nameZh: '天母棒球場',
    lat: 25.11364, lon: 121.53314, realHeight: 30, estimated: true, color: 0xcfc8bb,
    site: { w: 190, d: 172, dx: 42, dz: -18 },
    facade: { kind: 'prewar', stoneColor: 0xcfc8bb, trimColor: 0xa9a294, windowGlassColor: 0x2e3a46, windowWidth: 4.5, floorHeight: 4.2, litProbability: 0.15, warmth: 0.5, seed: 57.42 },
    parts: tianmuStadiumParts(),
  },
  {
    // Expo Dome 爭艷館 (issue #273) — the former Chungshan Soccer
    // Stadium (中山足球場, built 1989 over the 1923 圓山運動場),
    // renamed Expo Dome for the 2010 Taipei International Flora
    // Exposition, now an exhibition hall in Taipei Expo Park's
    // Yuanshan Park area, a 1-minute walk from MRT Yuanshan
    // Station. Siting measured from Esri z18 satellite (0.541
    // m/px) via latLonToTile — the measurement log is in
    // expoDomeParts() above. Heights are photo-based estimates
    // (no published metric figure): bowl rim 14 m, hall 10 m,
    // canopy peak 17 m. The site rect covers bowl + entrance
    // canopy; 0 lots inside it and no roadbed within 12 m of
    // its edges (玉門街 15.7 m west of the bowl, 民族西路 31.2 m
    // south), so the plan moves no lots. No farParts (like
    // Tianmu Stadium): the bowl is 48 segmented tier boxes and
    // the far test requires every storey-mass part to survive
    // into the far version exactly, so a merged far silhouette
    // would be an invention, not a simplification — and
    // landmarks are exempt from the far fade anyway, so the
    // dome keeps full detail at any distance.
    id: 'expo-dome', name: 'Expo Dome', nameZh: '爭艷館',
    lat: 25.06954, lon: 121.52125, realHeight: 17, estimated: true, color: 0xefece4,
    site: { w: 200, d: 260, dx: 1, dz: -24 },
    facade: { kind: 'prewar', stoneColor: 0xefece4, trimColor: 0xd86a2c, windowGlassColor: 0x2e3a46, windowWidth: 4, floorHeight: 4.5, litProbability: 0.15, warmth: 0.5, seed: 57.46 },
    parts: expoDomeParts(),
  },
  {
    // Issue #326: 台北天文館 (Taipei Astronomical Museum) — the
    // planetarium in Shilin (No. 363 Jihe Rd), opened 1996/1997, a
    // 4-storey museum on a 1.8 ha site with Asia's biggest
    // planetarium (325 seats, 180° screen). RE-SITED: #278 put the
    // anchor on the NTSEC's grounds (lon 121.51690); the true anchor
    // is the exhibition block centre, lat 25.09517, lon 121.51884
    // (re-measured from Esri z18 satellite via latLonToTile;
    // ntsec326-evidence/measure326.mjs). The exhibition block is
    // ~95x65 m (rotY -0.62), the WHITE dome (35 m sphere, published)
    // sits at its north-east corner, and a small white dome sits
    // beside it. Heights are photo/floor-based estimates (block 4
    // storeys ≈ 20 m; dome drum 4.5 m + 17.5 m hemisphere = 22 m
    // total), so estimated: true. The site rect covers block + both
    // domes. The site's drape is 2.57-3.13 m (group lift ~2.62 m at
    // the anchor). No farParts (like Tianmu Stadium / Expo Dome):
    // landmarks are exempt from the far fade anyway, so the museum
    // keeps full detail at any distance. The red 天文館 roof sign is
    // 3 abstract glyph blocks on the block's south-east face (the
    // real sign sits on the exhibition block's roof parapet behind
    // the dome).
    id: 'taipei-astronomical-museum', name: 'Taipei Astronomical Museum', nameZh: '台北天文館',
    lat: 25.09517, lon: 121.51884, realHeight: 22, estimated: true, color: 0xe8e4da,
    site: { w: 100, d: 110, dx: 8, dz: 0 },
    facade: { kind: 'prewar', stoneColor: 0xe8e4da, trimColor: 0x8a929a, windowGlassColor: 0x2e4a5a, windowWidth: 4, floorHeight: 4, litProbability: 0.15, warmth: 0.5, seed: 57.47 },
    sign: { glyphs: 3, w: 18, h: 3, y: 16, dx: 44, dz: 31, rotY: 0.96, bg: '#3a3f45', fg: '#d21f1f' },
    parts: planetariumParts(),
  },
  {
    // Issue #326: 科教館 (National Taiwan Science Education Center)
    // — the science museum in Shilin (No. 189 Shishang Rd), moved
    // to its current building in 2003. RE-SITED: #278 put the anchor
    // on the planetarium's grounds (lon 121.52071 — a beige complex
    // east of the planetarium); the true anchor is the ring centre,
    // lat 25.09506, lon 121.51701 (re-measured from Esri z18
    // satellite via latLonToTile; ntsec326-evidence/measure326.mjs).
    // The form is a COMPLETE circular ring ~114 m across (outer
    // r~57), 4 storeys (~16 m), with a glass band at the top rim, a
    // long bar/slab across it, a glass atrium in the centre, and a
    // cylindrical tower at the south-east. Heights are photo/floor-
    // based estimates (ring 4 storeys ≈ 16 m; tower ~20 m), so
    // estimated: true. The site rect covers ring + bar + tower. The
    // site's drape is 0.00 everywhere. No farParts (like Tianmu
    // Stadium / Expo Dome): landmarks are exempt from the far fade
    // anyway, so the museum keeps full detail at any distance.
    id: 'ntsec', name: 'National Taiwan Science Education Center', nameZh: '國立臺灣科學教育館',
    lat: 25.09506, lon: 121.51701, realHeight: 20, estimated: true, color: 0xe8e4da,
    site: { w: 180, d: 130, dx: 10, dz: 0 },
    facade: { kind: 'prewar', stoneColor: 0xe8e4da, trimColor: 0x2e4a5a, windowGlassColor: 0x2e3a46, windowWidth: 4, floorHeight: 4, litProbability: 0.2, warmth: 0.5, seed: 57.48 },
    sign: { text: 'NTSEC', w: 20, h: 3, y: 14, dx: 0, dz: 57.5, bg: '#3a3f45', fg: '#ece5d3' },
    parts: ntsecParts(),
  },
  {
    // Issue #278: 台北榮總 (Taipei Veterans General Hospital) —
    // the Shipai hospital campus (No. 201 Sec. 2 Shipai Rd), founded
    // 1958/1959, 30 hectares, ~3,000 beds. Siting measured from the
    // OSM footprints (tools/taipei/data/osm_heights.json) via
    // latLonToTile. The 中正樓 (Chung-cheng Building) is a U: the
    // north slab is the 24-storey tower (published height 112 m),
    // modelled as a 104 m slab + an 8 m stepped crown; the 思源樓
    // (Shih-yuan Building) is a bent 12-storey slab west of the
    // tower, the outpatient podium is low and wide south of it, and
    // one east ward block (11 storeys) completes the campus. Main
    // buildings only — not every ward block. The 112 m is a
    // published OSM figure, so estimated is false. The site rect
    // covers the whole campus; it clears 97 procedural lots on the
    // hospital grounds (measured on the pre-#278 plan). Drape is 0
    // across the campus. No farParts (like Tianmu Stadium / Expo
    // Dome): the tower is a U of four masses and the far test
    // requires every storey-mass part to survive into the far
    // version exactly — and landmarks are exempt from the far fade
    // anyway. No sign: the tower's vertical 臺北榮民總醫院 sign has
    // no horizontal equivalent in the sign system.
    id: 'taipei-veterans-general-hospital', name: 'Taipei Veterans General Hospital', nameZh: '台北榮民總醫院',
    lat: 25.12009, lon: 121.52020, realHeight: 112, color: 0xd8d2c4,
    site: { w: 370, d: 224, dx: -5, dz: -61 }, // d 220 -> 224 to cover the tower slab shifted north
    facade: { kind: 'prewar', stoneColor: 0xd8d2c4, trimColor: 0xb0a58e, windowGlassColor: 0x2e3a46, windowWidth: 3, floorHeight: 4, litProbability: 0.25, warmth: 0.55, seed: 57.49 },
    parts: vghParts(),
  },
  {
    // Shipai Junior High School — the eastern of the two Shipai
    // campuses (relation 4630268); the named OSM buildings are
    // modelled at their measured rects: 勤學樓 (way 202909351),
    // 七年級教室 (202909352), 八年級教室 (202909364), 辦公室
    // (202909365), 廁所大樓 (202909246), 活動中心 (sports_centre
    // 202909073) and the 風雨操場 roof (202909083) as posts + a
    // slab. The 操場 (202909068) is the flat painted track
    // capsule; 籃球場 (202909060) and 游泳池 (202909082) are flat
    // slabs. No OSM levels tags — classroom blocks at an
    // estimated 4F × 3.6 m.
    id: 'shipai-junior-high', name: 'Shipai Junior High School', nameZh: '石牌國中',
    lat: 25.1159, lon: 121.5136, realHeight: 14.4, estimated: true, color: 0xd9cfc0,
    site: { w: 212, d: 208, dx: 3, dz: 4 },
    facade: { kind: 'prewar', stoneColor: 0xd9cfc0, trimColor: 0xb0a58e, windowGlassColor: 0x2e3a46, windowWidth: 2.6, floorHeight: 3.6, litProbability: 0.25, warmth: 0.55, seed: 57.43 },
    parts: [
      { type: 'box', w: 86.4, d: 10.9, h: 14.4, dx: -20.2, dz: 65.3, rotY: -0.433 },
      { type: 'box', w: 100, d: 15, h: 14.4, dx: -31.8, dz: 34.2, rotY: -0.443 },
      { type: 'box', w: 113, d: 10.9, h: 14.4, dx: 11.1, dz: 89.7, rotY: -0.447 },
      { type: 'box', w: 62.7, d: 10.8, h: 14.4, dx: 23.2, dz: 44.3, rotY: 1.108 },
      { type: 'box', w: 14.5, d: 10.3, h: 7.2, dx: -47.5, dz: 96.4, rotY: 1.072 },
      { type: 'box', w: 30.7, d: 19.6, h: 10, dx: 50.4, dz: 11.1, rotY: 0.984 },
      { type: 'box', w: 0.9, d: 0.9, h: 6.5, dx: 49.6, dz: 30, flat: 0xb9bcbe },
      { type: 'box', w: 0.9, d: 0.9, h: 6.5, dx: 62, dz: 56.4, flat: 0xb9bcbe },
      { type: 'box', w: 0.9, d: 0.9, h: 6.5, dx: 30.8, dz: 38.8, flat: 0xb9bcbe },
      { type: 'box', w: 0.9, d: 0.9, h: 6.5, dx: 43.2, dz: 65.2, flat: 0xb9bcbe },
      { type: 'box', w: 31.3, d: 22.8, h: 0.7, y0: 6.5, dx: 46.4, dz: 47.6, rotY: 1.129, flat: 0x8a8d90 },
      ...trackCapsuleParts(-8.1, -45.4, 44, 48, 40, -2.107, 0xa04a30, 0x4e7d32),
      { type: 'box', w: 38.5, d: 57.3, h: 0.25, y0: 0.02, dx: -70.7, dz: -3.3, rotY: -0.419, flat: 0x3f6d8e },
      { type: 'box', w: 43.7, d: 29.3, h: 0.35, y0: 0.02, dx: 82.7, dz: 68.7, rotY: 1.117, flat: 0x3f8fbf },
      // Perimeter fence (#328): the generator's schoolFenceParts output for
      // this OSM ring (relation 4630268), precomputed by planSchoolCampuses
      // with the registry skip lifted and pasted as static parts — registry
      // campuses are skipped by the generator, which is why the fence was
      // missing. Gate + posts + lintel + 14 fence-line trees.
      { type: 'box', w: 93.8, d: 0.35, h: 2.5, dx: -98.2, dz: -1.6, rotY: 1.449, flat: 0xd8d4c8 },
      { type: 'box', w: 68.95, d: 0.35, h: 2.5, dx: -76, dz: 75.3, rotY: 1.0734, flat: 0xd8d4c8 },
      { type: 'box', w: 52.67, d: 0.35, h: 2.5, dx: -47, dz: 128.8, rotY: 1.074, flat: 0xd8d4c8 },
      { type: 'box', w: 107.35, d: 0.35, h: 2.5, dx: 14, dz: 128.9, rotY: -0.4428, flat: 0xd8d4c8 },
      { type: 'box', w: 51.89, d: 0.35, h: 2.5, dx: 86, dz: 94.8, rotY: -0.4421, flat: 0xd8d4c8 },
      { type: 'box', w: 47.51, d: 0.35, h: 2.5, dx: 98.2, dz: 62.8, rotY: -2.0617, flat: 0xd8d4c8 },
      { type: 'box', w: 64.85, d: 0.35, h: 2.5, dx: 69.9, dz: 14.3, rotY: -2.1263, flat: 0xd8d4c8 },
      { type: 'box', w: 67.09, d: 0.35, h: 2.5, dx: 34.9, dz: -41.7, rotY: -2.1319, flat: 0xd8d4c8 },
      { type: 'box', w: 48.92, d: 0.35, h: 2.5, dx: 4.2, dz: -90.8, rotY: -2.1287, flat: 0xd8d4c8 },
      { type: 'box', w: 48.11, d: 0.35, h: 2.5, dx: -21.5, dz: -132, rotY: -2.1294, flat: 0xd8d4c8 },
      { type: 'box', w: 0.9, d: 0.9, h: 3.4, dx: -42.8, dz: -122.5, flat: 0xb9b2a2 },
      { type: 'box', w: 0.9, d: 0.9, h: 3.4, dx: -44.4, dz: -117.1, flat: 0xb9b2a2 },
      { type: 'box', w: 7.44, d: 1, h: 0.8, dx: -43.6, dz: -119.8, y0: 3.2, rotY: 1.8495, flat: 0xb9b2a2 },
      { type: 'box', w: 31.07, d: 0.35, h: 2.5, dx: -38.6, dz: -137.5, rotY: 1.8495, flat: 0xd8d4c8 },
      { type: 'box', w: 3.04, d: 0.35, h: 2.5, dx: -43.3, dz: -116, rotY: 0.8086, flat: 0xd8d4c8 },
      { type: 'box', w: 67.98, d: 0.35, h: 2.5, dx: -47.1, dz: -81.2, rotY: 1.7125, flat: 0xd8d4c8 },
      { type: 'box', w: 52, d: 0.35, h: 2.5, dx: -77.9, dz: -47.8, rotY: -3.132, flat: 0xd8d4c8 },
      { type: 'cylinder', r: 0.16, h: 2.1, dx: -100.3, dz: -31.6, flat: 0x6b4f35 },
      { type: 'dome', rx: 2.15, rz: 2.15, h: 2.3, y0: 1.9, dx: -100.3, dz: -31.6, flat: 0x4a7038 },
      { type: 'cylinder', r: 0.16, h: 2.1, dx: -97, dz: -5.9, flat: 0x6b4f35 },
      { type: 'dome', rx: 2.13, rz: 2.13, h: 2.2, y0: 1.9, dx: -97, dz: -5.9, flat: 0x557c40 },
      { type: 'cylinder', r: 0.16, h: 2.1, dx: -93.8, dz: 19.7, flat: 0x6b4f35 },
      { type: 'dome', rx: 2.66, rz: 2.66, h: 2.8, y0: 1.9, dx: -93.8, dz: 19.7, flat: 0x3d6335 },
      { type: 'cylinder', r: 0.16, h: 2.1, dx: -85, dz: 55.1, flat: 0x6b4f35 },
      { type: 'dome', rx: 2.23, rz: 2.23, h: 2.3, y0: 1.9, dx: -85, dz: 55.1, flat: 0x4a7038 },
      { type: 'cylinder', r: 0.16, h: 2.1, dx: -75.1, dz: 73.7, flat: 0x6b4f35 },
      { type: 'dome', rx: 2.6, rz: 2.6, h: 2.7, y0: 1.9, dx: -75.1, dz: 73.7, flat: 0x557c40 },
      { type: 'cylinder', r: 0.16, h: 2.1, dx: -65.1, dz: 92.5, flat: 0x6b4f35 },
      { type: 'dome', rx: 1.94, rz: 1.94, h: 2, y0: 1.9, dx: -65.1, dz: 92.5, flat: 0x3d6335 },
      { type: 'cylinder', r: 0.16, h: 2.1, dx: -52.1, dz: 117, flat: 0x6b4f35 },
      { type: 'dome', rx: 2.38, rz: 2.38, h: 2.5, y0: 1.9, dx: -52.1, dz: 117, flat: 0x4a7038 },
      { type: 'cylinder', r: 0.16, h: 2.1, dx: -40.4, dz: 138.8, flat: 0x6b4f35 },
      { type: 'dome', rx: 2.77, rz: 2.77, h: 2.9, y0: 1.9, dx: -40.4, dz: 138.8, flat: 0x557c40 },
      { type: 'cylinder', r: 0.16, h: 2.1, dx: -21.7, dz: 144, flat: 0x6b4f35 },
      { type: 'dome', rx: 2.06, rz: 2.06, h: 2.2, y0: 1.9, dx: -21.7, dz: 144, flat: 0x3d6335 },
      { type: 'cylinder', r: 0.16, h: 2.1, dx: -0.7, dz: 133.9, flat: 0x6b4f35 },
      { type: 'dome', rx: 2.61, rz: 2.61, h: 2.7, y0: 1.9, dx: -0.7, dz: 133.9, flat: 0x4a7038 },
      { type: 'cylinder', r: 0.16, h: 2.1, dx: 20.4, dz: 123.9, flat: 0x6b4f35 },
      { type: 'dome', rx: 2.9, rz: 2.9, h: 3, y0: 1.9, dx: 20.4, dz: 123.9, flat: 0x557c40 },
      { type: 'cylinder', r: 0.16, h: 2.1, dx: 41.4, dz: 113.9, flat: 0x6b4f35 },
      { type: 'dome', rx: 2.76, rz: 2.76, h: 2.9, y0: 1.9, dx: 41.4, dz: 113.9, flat: 0x3d6335 },
      { type: 'cylinder', r: 0.16, h: 2.1, dx: 73.9, dz: 98.6, flat: 0x6b4f35 },
      { type: 'dome', rx: 1.96, rz: 1.96, h: 2.1, y0: 1.9, dx: 73.9, dz: 98.6, flat: 0x4a7038 },
      { type: 'cylinder', r: 0.16, h: 2.1, dx: 94.8, dz: 88.8, flat: 0x6b4f35 },
      { type: 'dome', rx: 2.31, rz: 2.31, h: 2.4, y0: 1.9, dx: 94.8, dz: 88.8, flat: 0x557c40 },
    ],
  },
  {
    // Qingjiang Elementary School — campus fully inside the
    // tile (buildings span lon 121.50628–121.50783, lat
    // 25.12569–25.12721, west of the corridor's heart but well
    // east of its 121.494 edge). The five named 樓 at their OSM
    // rects: 丹鳳樓 (way 224819890), 陽明樓 (224823940, the only
    // one with an OSM levels tag: 4), 觀音樓 (224825864), 七星樓
    // (224826063), 大屯樓 (224826217), plus 活動中心 (224828172),
    // 幼兒園 (224826611). The 小操場 way (224826678) is the basketball
    // court (see the parts below, #328), not the running track. Blocks
    // at 4F × 3.6 m following 陽明樓's tag.
    id: 'qingjiang-elementary', name: 'Qingjiang Elementary School', nameZh: '清江國小',
    lat: 25.12645, lon: 121.50705, realHeight: 14.4, estimated: true, color: 0xd6c8b4,
    site: { w: 152, d: 168, dx: -5, dz: 3 },
    facade: { kind: 'prewar', stoneColor: 0xd6c8b4, trimColor: 0xab9c80, windowGlassColor: 0x2e3a46, windowWidth: 2.6, floorHeight: 3.6, litProbability: 0.25, warmth: 0.55, seed: 57.44 },
    parts: [
      { type: 'box', w: 40, d: 10.9, h: 14.4, dx: 52.5, dz: -15.5, rotY: 1.012 },
      { type: 'box', w: 26.4, d: 12.7, h: 14.4, dx: 22.2, dz: -27.7, rotY: -0.555 },
      { type: 'box', w: 44.8, d: 7.8, h: 14.4, dx: -4, dz: -32.1, rotY: 1.009 },
      { type: 'box', w: 57.9, d: 10.9, h: 14.4, dx: 26.2, dz: -56.5, rotY: 1.012 },
      { type: 'box', w: 43.8, d: 10.2, h: 14.4, dx: -10.1, dz: -63.1, rotY: -0.555 },
      { type: 'box', w: 44.8, d: 27.6, h: 10, dx: -51.5, dz: 61, rotY: -0.55 },
      { type: 'box', w: 29.4, d: 7.2, h: 7.2, dx: 14.1, dz: 31.2, rotY: -0.616 },
      // The 小操場 way (224826678) outlines the basketball court, not the
      // running track — the #166 build modelled it as a rust-red/green
      // rectangle track. The real oval track (Esri satellite: centre 62 m
      // west of the anchor, 98 m long, axis -0.55 rad) is the capsule below,
      // and the way's rectangle is a blue court slab at its measured rotation.
      // Issue #333: the capsule is a placeholder part — the planner expands
      // it to the flat 6-part capsule on a bare plan and to a draped-mesh
      // capsule (ring strip + field fan + skirt, following groundAt) when
      // the boot injects groundAt. Same outline, position, orientation
      // and colours either way.
      { type: 'capsule', cx: -62, cz: -1, straight: 54, width: 44, fieldWidth: 36, rotY: -0.55, trackColor: 0xa04a30, fieldColor: 0x4e7d32 },
      { type: 'box', w: 36, d: 30, h: 0.25, y0: 0.02, dx: 31.3, dz: -3.3, rotY: -0.6, flat: 0x3f6d8e },
      // Perimeter fence (#328): as for Shipai — the generator's fence for
      // this OSM ring (relation 4793835), precomputed and pasted as static
      // parts. Gate + posts + lintel + guard house + 14 fence-line trees.
      { type: 'box', w: 94.22, d: 0.35, h: 2.5, dx: 10.8, dz: -86.1, rotY: 2.6095, flat: 0xd8d4c8 },
      { type: 'box', w: 14.03, d: 0.35, h: 2.5, dx: -35.9, dz: -58.7, rotY: 2.611, flat: 0xd8d4c8 },
      { type: 'box', w: 9.64, d: 0.35, h: 2.5, dx: -46, dz: -52.7, rotY: 2.6083, flat: 0xd8d4c8 },
      { type: 'box', w: 0.9, d: 0.9, h: 3.4, dx: -50.2, dz: -50.2, flat: 0xb9b2a2 },
      { type: 'box', w: 0.9, d: 0.9, h: 3.4, dx: -56.2, dz: -46.4, flat: 0xb9b2a2 },
      { type: 'box', w: 8.85, d: 1, h: 0.8, dx: -53.2, dz: -48.3, y0: 3.2, rotY: 2.5753, flat: 0xb9b2a2 },
      { type: 'box', w: 3.2, d: 3, h: 3, dx: -58.3, dz: -40.1, rotY: 2.5753, flat: 0xcfc8b8 },
      { type: 'box', w: 111.68, d: 0.35, h: 2.5, dx: -103.3, dz: -16.5, rotY: 2.5753, flat: 0xd8d4c8 },
      { type: 'box', w: 107.43, d: 0.35, h: 2.5, dx: -123, dz: 59.7, rotY: 1.0355, flat: 0xd8d4c8 },
      { type: 'box', w: 83.69, d: 0.35, h: 2.5, dx: -60.5, dz: 83.2, rotY: -0.5734, flat: 0xd8d4c8 },
      { type: 'box', w: 33.94, d: 0.35, h: 2.5, dx: -10.9, dz: 51.6, rotY: -0.552, flat: 0xd8d4c8 },
      { type: 'box', w: 29.65, d: 0.35, h: 2.5, dx: 16, dz: 34.5, rotY: -0.5861, flat: 0xd8d4c8 },
      { type: 'box', w: 67.77, d: 0.35, h: 2.5, dx: 58, dz: 9.9, rotY: -0.5052, flat: 0xd8d4c8 },
      // The two east walls below are set back 0.5 m west of the ring: the
      // OSM ring grazes the 公舘路 roadbed there (the ring's closest vertex
      // is 4.47 m from the road centreline) and the fence on the ring
      // overlaps it by up to 0.28 m — the landmark/road overlap rule (#42)
      // allows 0.05 m². The setback clears it with ~0.2 m to spare.
      { type: 'box', w: 49.02, d: 0.35, h: 2.5, dx: 79.2, dz: -29.7, rotY: -1.899, flat: 0xd8d4c8 },
      { type: 'box', w: 60.84, d: 0.35, h: 2.5, dx: 61.5, dz: -81.7, rotY: -1.8988, flat: 0xd8d4c8 },
      { type: 'box', w: 0.94, d: 0.35, h: 2.5, dx: 51.8, dz: -110.2, rotY: 2.583, flat: 0xd8d4c8 },
      { type: 'cylinder', r: 0.16, h: 2.1, dx: 38.7, dz: -101.5, flat: 0x6b4f35 },
      { type: 'dome', rx: 1.98, rz: 1.98, h: 2.1, y0: 1.9, dx: 38.7, dz: -101.5, flat: 0x4a7038 },
      { type: 'cylinder', r: 0.16, h: 2.1, dx: 19.2, dz: -89.9, flat: 0x6b4f35 },
      { type: 'dome', rx: 2.35, rz: 2.35, h: 2.5, y0: 1.9, dx: 19.2, dz: -89.9, flat: 0x557c40 },
      { type: 'cylinder', r: 0.16, h: 2.1, dx: -0.2, dz: -78.2, flat: 0x6b4f35 },
      { type: 'dome', rx: 2.75, rz: 2.75, h: 2.9, y0: 1.9, dx: -0.2, dz: -78.2, flat: 0x3d6335 },
      { type: 'cylinder', r: 0.16, h: 2.1, dx: -19.4, dz: -66.6, flat: 0x6b4f35 },
      { type: 'dome', rx: 2.02, rz: 2.02, h: 2.1, y0: 1.9, dx: -19.4, dz: -66.6, flat: 0x4a7038 },
      { type: 'cylinder', r: 0.16, h: 2.1, dx: -60.6, dz: -41.5, flat: 0x6b4f35 },
      { type: 'dome', rx: 2.65, rz: 2.65, h: 2.8, y0: 1.9, dx: -60.6, dz: -41.5, flat: 0x557c40 },
      { type: 'cylinder', r: 0.16, h: 2.1, dx: -79.7, dz: -29.6, flat: 0x6b4f35 },
      { type: 'dome', rx: 1.93, rz: 1.93, h: 2, y0: 1.9, dx: -79.7, dz: -29.6, flat: 0x3d6335 },
      { type: 'cylinder', r: 0.16, h: 2.1, dx: -99, dz: -17.7, flat: 0x6b4f35 },
      { type: 'dome', rx: 2.13, rz: 2.13, h: 2.2, y0: 1.9, dx: -99, dz: -17.7, flat: 0x4a7038 },
      { type: 'cylinder', r: 0.16, h: 2.1, dx: -118.5, dz: -5.6, flat: 0x6b4f35 },
      { type: 'dome', rx: 1.96, rz: 1.96, h: 2.1, y0: 1.9, dx: -118.5, dz: -5.6, flat: 0x557c40 },
      { type: 'cylinder', r: 0.16, h: 2.1, dx: -138, dz: 6.6, flat: 0x6b4f35 },
      { type: 'dome', rx: 2.82, rz: 2.82, h: 3, y0: 1.9, dx: -138, dz: 6.6, flat: 0x3d6335 },
      { type: 'cylinder', r: 0.16, h: 2.1, dx: -141.1, dz: 25.8, flat: 0x6b4f35 },
      { type: 'dome', rx: 2.4, rz: 2.4, h: 2.5, y0: 1.9, dx: -141.1, dz: 25.8, flat: 0x4a7038 },
      { type: 'cylinder', r: 0.16, h: 2.1, dx: -128.6, dz: 46.7, flat: 0x6b4f35 },
      { type: 'dome', rx: 2.39, rz: 2.39, h: 2.5, y0: 1.9, dx: -128.6, dz: 46.7, flat: 0x557c40 },
      { type: 'cylinder', r: 0.16, h: 2.1, dx: -116.3, dz: 67.6, flat: 0x6b4f35 },
      { type: 'dome', rx: 2.23, rz: 2.23, h: 2.3, y0: 1.9, dx: -116.3, dz: 67.6, flat: 0x3d6335 },
      { type: 'cylinder', r: 0.16, h: 2.1, dx: -103.9, dz: 88.5, flat: 0x6b4f35 },
      { type: 'dome', rx: 2.71, rz: 2.71, h: 2.8, y0: 1.9, dx: -103.9, dz: 88.5, flat: 0x4a7038 },
      { type: 'cylinder', r: 0.16, h: 2.1, dx: -84.3, dz: 97.7, flat: 0x6b4f35 },
      { type: 'dome', rx: 2.11, rz: 2.11, h: 2.2, y0: 1.9, dx: -84.3, dz: 97.7, flat: 0x557c40 },
    ],
  },
  {
    // Jianguo High School — full campus (relation 3392608),
    // INSIDE the tile per the user's correction on this issue:
    // the 紅樓 (way 202768775) stands at lat 25.03065–25.03101,
    // north of box A's 25.0285 south edge. The Red Building is
    // the centrepiece: brick slab (99 × 17 m on the OSM outline,
    // axis −15°) with its two end towers and grey caps; ~17 m
    // overall from photo proportions (no published figure —
    // estimated). (A porch/fountain flourish was cut at the
    // render gate: unverifiable at this scale and colliding
    // with 莊敬樓's footprint.)
    // Classroom blocks at their OSM rects and tagged levels:
    // 正誼樓 4F (202768950, an L of two slabs on its outline),
    // 莊敬樓 4F (202768788), 科學館 4F (202768580), 自強樓 4F
    // (202768582), 明道樓 3F (202768758), 格物樓 3F (202768744),
    // 活動中心 4F (202768754), 資源大樓 (1158623539, L of two
    // slabs, 5F estimated) and 夢紅樓 7F (252994053). The track
    // is the flat capsule around the rugby pitch (202768453).
    id: 'jianguo-high-school', name: 'Jianguo High School', nameZh: '建國中學',
    lat: 25.0303, lon: 121.5126, realHeight: 25.2, estimated: true, color: 0xd9d2c4,
    site: { w: 246, d: 232, dx: 6, dz: 8 },
    facade: { kind: 'prewar', stoneColor: 0xd9d2c4, trimColor: 0xb3aa97, windowGlassColor: 0x2e3a46, windowWidth: 2.8, floorHeight: 3.6, litProbability: 0.25, warmth: 0.55, seed: 57.45 },
    // Issue #365: the gold 建國中學 on the grey stone band below the
    // central gable (2018 close-up + 2023 central photos) — real CJK
    // characters, not glyph blocks. The plane is the band's own size
    // (12 x 0.8, centre y 10.4) on the band's grey (#9f988e), set 0.12 m
    // proud of the 99 m string course's north face so it never
    // z-fights either course. rotY is π + 0.262, NOT π − 0.262:
    // landmarkSignMesh takes rotY directly in THREE's convention
    // (unlike boxes, which negate it), and π − 0.262 tilts the plane
    // 30° off the face — its east half sat up to 3 m inside the main
    // box, so only 中學 rendered (caught by the frame check, fixed here).
    sign: { text: '建國中學', w: 12, h: 0.8, y: 10.4, dx: -36.57, dz: -65.06, rotY: Math.PI + 0.262, bg: '#9f988e', fg: '#d8b13c' },
    parts: [
      // 紅樓 (issue #334): the 99 x 17 m main box is kept; the plain
      // roof slab and the two towers at u = +/-40 m are replaced by
      // geometric detail from the school's own photos (Wikimedia 2018
      // close-up + 2023 front/elevated): the towers flank the ~15 m
      // central block at u = +/-14 m (the old +/-40 m put them at the
      // building's ends — wrong), a pitched roof with dormers, stone
      // string courses, arched windows, the central gable with the
      // school emblem and flagpole, the balustrade balcony, and the
      // three-arch entrance colonnade with steps.
      { type: 'box', w: 99, d: 17, h: 11, dx: -34.3, dz: -56.5, rotY: -0.262, flat: { color: 0x9c4a36, roughness: 0.92, metalness: 0.02 } },
// --- Honglou detail (#334, flipped north by #344) ---
      { type: 'ridge', w: 100, d: 18, h: 0, ridgeH: 2.6, dx: -34.3, dz: -56.5, y0: 11, rotY: -0.262, flat: 0x67635c },
      { type: 'ridge', w: 3, d: 2, h: 0, ridgeH: 1, dx: -74.1, dz: -50.5, y0: 12.2, rotY: -0.262, flat: 0x67635c },
      { type: 'ridge', w: 3, d: 2, h: 0, ridgeH: 1, dx: -59.6, dz: -54.3, y0: 12.2, rotY: -0.262, flat: 0x67635c },
      { type: 'ridge', w: 3, d: 2, h: 0, ridgeH: 1, dx: -11.3, dz: -67.3, y0: 12.2, rotY: -0.262, flat: 0x67635c },
      { type: 'ridge', w: 3, d: 2, h: 0, ridgeH: 1, dx: 3.2, dz: -71.2, y0: 12.2, rotY: -0.262, flat: 0x67635c },
      { type: 'box', w: 99, d: 0.3, h: 0.35, dx: -36.5, dz: -64.8, y0: 4.8, rotY: -0.262, flat: 0x9f988e },
      { type: 'box', w: 99, d: 0.3, h: 0.4, dx: -36.5, dz: -64.8, y0: 10.4, rotY: -0.262, flat: 0x9f988e },
      { type: 'box', w: 1.8, d: 0.06, h: 3.4, dx: -57.7, dz: -59, y0: 5.8, rotY: -0.262, flat: 0x9f988e },
      { type: 'box', w: 1.4, d: 0.12, h: 3, dx: -57.8, dz: -59.1, y0: 5.8, rotY: -0.262, flat: 0xd9d4cb },
      { type: 'box', w: 1.8, d: 0.06, h: 3.2, dx: -57.7, dz: -59, y0: 0.8, rotY: -0.262, flat: 0x9f988e },
      { type: 'box', w: 1.4, d: 0.12, h: 2.8, dx: -57.8, dz: -59.1, y0: 0.8, rotY: -0.262, flat: 0xd9d4cb },
      { type: 'box', w: 1.8, d: 0.06, h: 3.4, dx: -61.6, dz: -58, y0: 5.8, rotY: -0.262, flat: 0x9f988e },
      { type: 'box', w: 1.4, d: 0.12, h: 3, dx: -61.6, dz: -58, y0: 5.8, rotY: -0.262, flat: 0xd9d4cb },
      { type: 'box', w: 1.8, d: 0.06, h: 3.2, dx: -61.6, dz: -58, y0: 0.8, rotY: -0.262, flat: 0x9f988e },
      { type: 'box', w: 1.4, d: 0.12, h: 2.8, dx: -61.6, dz: -58, y0: 0.8, rotY: -0.262, flat: 0xd9d4cb },
      { type: 'box', w: 1.8, d: 0.06, h: 3.4, dx: -65.5, dz: -56.9, y0: 5.8, rotY: -0.262, flat: 0x9f988e },
      { type: 'box', w: 1.4, d: 0.12, h: 3, dx: -65.5, dz: -56.9, y0: 5.8, rotY: -0.262, flat: 0xd9d4cb },
      { type: 'box', w: 1.8, d: 0.06, h: 3.2, dx: -65.5, dz: -56.9, y0: 0.8, rotY: -0.262, flat: 0x9f988e },
      { type: 'box', w: 1.4, d: 0.12, h: 2.8, dx: -65.5, dz: -56.9, y0: 0.8, rotY: -0.262, flat: 0xd9d4cb },
      { type: 'box', w: 1.8, d: 0.06, h: 3.4, dx: -69.3, dz: -55.9, y0: 5.8, rotY: -0.262, flat: 0x9f988e },
      { type: 'box', w: 1.4, d: 0.12, h: 3, dx: -69.4, dz: -56, y0: 5.8, rotY: -0.262, flat: 0xd9d4cb },
      { type: 'box', w: 1.8, d: 0.06, h: 3.2, dx: -69.3, dz: -55.9, y0: 0.8, rotY: -0.262, flat: 0x9f988e },
      { type: 'box', w: 1.4, d: 0.12, h: 2.8, dx: -69.4, dz: -56, y0: 0.8, rotY: -0.262, flat: 0xd9d4cb },
      { type: 'box', w: 1.8, d: 0.06, h: 3.4, dx: -73.2, dz: -54.9, y0: 5.8, rotY: -0.262, flat: 0x9f988e },
      { type: 'box', w: 1.4, d: 0.12, h: 3, dx: -73.2, dz: -54.9, y0: 5.8, rotY: -0.262, flat: 0xd9d4cb },
      { type: 'box', w: 1.8, d: 0.06, h: 3.2, dx: -73.2, dz: -54.9, y0: 0.8, rotY: -0.262, flat: 0x9f988e },
      { type: 'box', w: 1.4, d: 0.12, h: 2.8, dx: -73.2, dz: -54.9, y0: 0.8, rotY: -0.262, flat: 0xd9d4cb },
      { type: 'box', w: 1.8, d: 0.06, h: 3.4, dx: -77.1, dz: -53.8, y0: 5.8, rotY: -0.262, flat: 0x9f988e },
      { type: 'box', w: 1.4, d: 0.12, h: 3, dx: -77.1, dz: -53.8, y0: 5.8, rotY: -0.262, flat: 0xd9d4cb },
      { type: 'box', w: 1.8, d: 0.06, h: 3.2, dx: -77.1, dz: -53.8, y0: 0.8, rotY: -0.262, flat: 0x9f988e },
      { type: 'box', w: 1.4, d: 0.12, h: 2.8, dx: -77.1, dz: -53.8, y0: 0.8, rotY: -0.262, flat: 0xd9d4cb },
      { type: 'box', w: 1.8, d: 0.06, h: 3.4, dx: -80.9, dz: -52.8, y0: 5.8, rotY: -0.262, flat: 0x9f988e },
      { type: 'box', w: 1.4, d: 0.12, h: 3, dx: -81, dz: -52.9, y0: 5.8, rotY: -0.262, flat: 0xd9d4cb },
      { type: 'box', w: 1.8, d: 0.06, h: 3.2, dx: -80.9, dz: -52.8, y0: 0.8, rotY: -0.262, flat: 0x9f988e },
      { type: 'box', w: 1.4, d: 0.12, h: 2.8, dx: -81, dz: -52.9, y0: 0.8, rotY: -0.262, flat: 0xd9d4cb },
      { type: 'box', w: 1.8, d: 0.06, h: 3.4, dx: -15.2, dz: -70.4, y0: 5.8, rotY: -0.262, flat: 0x9f988e },
      { type: 'box', w: 1.4, d: 0.12, h: 3, dx: -15.2, dz: -70.5, y0: 5.8, rotY: -0.262, flat: 0xd9d4cb },
      { type: 'box', w: 1.8, d: 0.06, h: 3.2, dx: -15.2, dz: -70.4, y0: 0.8, rotY: -0.262, flat: 0x9f988e },
      { type: 'box', w: 1.4, d: 0.12, h: 2.8, dx: -15.2, dz: -70.5, y0: 0.8, rotY: -0.262, flat: 0xd9d4cb },
      { type: 'box', w: 1.8, d: 0.06, h: 3.4, dx: -11.4, dz: -71.5, y0: 5.8, rotY: -0.262, flat: 0x9f988e },
      { type: 'box', w: 1.4, d: 0.12, h: 3, dx: -11.4, dz: -71.5, y0: 5.8, rotY: -0.262, flat: 0xd9d4cb },
      { type: 'box', w: 1.8, d: 0.06, h: 3.2, dx: -11.4, dz: -71.5, y0: 0.8, rotY: -0.262, flat: 0x9f988e },
      { type: 'box', w: 1.4, d: 0.12, h: 2.8, dx: -11.4, dz: -71.5, y0: 0.8, rotY: -0.262, flat: 0xd9d4cb },
      { type: 'box', w: 1.8, d: 0.06, h: 3.4, dx: -7.5, dz: -72.5, y0: 5.8, rotY: -0.262, flat: 0x9f988e },
      { type: 'box', w: 1.4, d: 0.12, h: 3, dx: -7.5, dz: -72.5, y0: 5.8, rotY: -0.262, flat: 0xd9d4cb },
      { type: 'box', w: 1.8, d: 0.06, h: 3.2, dx: -7.5, dz: -72.5, y0: 0.8, rotY: -0.262, flat: 0x9f988e },
      { type: 'box', w: 1.4, d: 0.12, h: 2.8, dx: -7.5, dz: -72.5, y0: 0.8, rotY: -0.262, flat: 0xd9d4cb },
      { type: 'box', w: 1.8, d: 0.06, h: 3.4, dx: -3.6, dz: -73.5, y0: 5.8, rotY: -0.262, flat: 0x9f988e },
      { type: 'box', w: 1.4, d: 0.12, h: 3, dx: -3.7, dz: -73.6, y0: 5.8, rotY: -0.262, flat: 0xd9d4cb },
      { type: 'box', w: 1.8, d: 0.06, h: 3.2, dx: -3.6, dz: -73.5, y0: 0.8, rotY: -0.262, flat: 0x9f988e },
      { type: 'box', w: 1.4, d: 0.12, h: 2.8, dx: -3.7, dz: -73.6, y0: 0.8, rotY: -0.262, flat: 0xd9d4cb },
      { type: 'box', w: 1.8, d: 0.06, h: 3.4, dx: 0.2, dz: -74.6, y0: 5.8, rotY: -0.262, flat: 0x9f988e },
      { type: 'box', w: 1.4, d: 0.12, h: 3, dx: 0.2, dz: -74.6, y0: 5.8, rotY: -0.262, flat: 0xd9d4cb },
      { type: 'box', w: 1.8, d: 0.06, h: 3.2, dx: 0.2, dz: -74.6, y0: 0.8, rotY: -0.262, flat: 0x9f988e },
      { type: 'box', w: 1.4, d: 0.12, h: 2.8, dx: 0.2, dz: -74.6, y0: 0.8, rotY: -0.262, flat: 0xd9d4cb },
      { type: 'box', w: 1.8, d: 0.06, h: 3.4, dx: 4.1, dz: -75.7, y0: 5.8, rotY: -0.262, flat: 0x9f988e },
      { type: 'box', w: 1.4, d: 0.12, h: 3, dx: 4.1, dz: -75.7, y0: 5.8, rotY: -0.262, flat: 0xd9d4cb },
      { type: 'box', w: 1.8, d: 0.06, h: 3.2, dx: 4.1, dz: -75.7, y0: 0.8, rotY: -0.262, flat: 0x9f988e },
      { type: 'box', w: 1.4, d: 0.12, h: 2.8, dx: 4.1, dz: -75.7, y0: 0.8, rotY: -0.262, flat: 0xd9d4cb },
      { type: 'box', w: 1.8, d: 0.06, h: 3.4, dx: 7.9, dz: -76.6, y0: 5.8, rotY: -0.262, flat: 0x9f988e },
      { type: 'box', w: 1.4, d: 0.12, h: 3, dx: 8, dz: -76.7, y0: 5.8, rotY: -0.262, flat: 0xd9d4cb },
      { type: 'box', w: 1.8, d: 0.06, h: 3.2, dx: 7.9, dz: -76.6, y0: 0.8, rotY: -0.262, flat: 0x9f988e },
      { type: 'box', w: 1.4, d: 0.12, h: 2.8, dx: 8, dz: -76.7, y0: 0.8, rotY: -0.262, flat: 0xd9d4cb },
      { type: 'ridge', w: 2, d: 15, h: 0, ridgeH: 3.4, dx: -36.7, dz: -65.2, y0: 11, rotY: 1.309, flat: 0x9c4a36 },
      { type: 'box', w: 2.2, d: 0.12, h: 0.6, dx: -36.7, dz: -65.7, y0: 13.4, rotY: -0.262, flat: 0x2a4a8a },
      { type: 'box', w: 1.5, d: 0.12, h: 0.6, dx: -36.7, dz: -65.7, y0: 12.8, rotY: -0.262, flat: 0x2a4a8a },
      { type: 'box', w: 0.8, d: 0.12, h: 0.6, dx: -36.7, dz: -65.7, y0: 12.2, rotY: -0.262, flat: 0x2a4a8a },
      { type: 'box', w: 12, d: 0.15, h: 0.8, dx: -36.5, dz: -64.8, y0: 10, rotY: -0.262, flat: 0x9f988e },
      { type: 'cylinder', r: 0.08, h: 4, dx: -36.7, dz: -65.2, y0: 14.4, flat: 0x9f988e },
      { type: 'box', w: 0.9, d: 0.05, h: 0.6, dx: -36.2, dz: -65.3, y0: 17.6, rotY: -0.262, flat: 0xa03a2a },
      { type: 'box', w: 15, d: 1.4, h: 0.3, dx: -36.7, dz: -65.4, y0: 5.5, rotY: -0.262, flat: 0x9f988e },
      { type: 'box', w: 15, d: 0.15, h: 0.15, dx: -36.9, dz: -66, y0: 6.5, rotY: -0.262, flat: 0x9f988e },
      { type: 'box', w: 0.08, d: 0.08, h: 0.9, dx: -43.8, dz: -64.2, y0: 5.8, rotY: -0.262, flat: 0xd9d4cb },
      { type: 'box', w: 0.08, d: 0.08, h: 0.9, dx: -43.2, dz: -64.3, y0: 5.8, rotY: -0.262, flat: 0xd9d4cb },
      { type: 'box', w: 0.08, d: 0.08, h: 0.9, dx: -42.6, dz: -64.5, y0: 5.8, rotY: -0.262, flat: 0xd9d4cb },
      { type: 'box', w: 0.08, d: 0.08, h: 0.9, dx: -42.1, dz: -64.6, y0: 5.8, rotY: -0.262, flat: 0xd9d4cb },
      { type: 'box', w: 0.08, d: 0.08, h: 0.9, dx: -41.5, dz: -64.7, y0: 5.8, rotY: -0.262, flat: 0xd9d4cb },
      { type: 'box', w: 0.08, d: 0.08, h: 0.9, dx: -40.9, dz: -64.9, y0: 5.8, rotY: -0.262, flat: 0xd9d4cb },
      { type: 'box', w: 0.08, d: 0.08, h: 0.9, dx: -40.3, dz: -65.1, y0: 5.8, rotY: -0.262, flat: 0xd9d4cb },
      { type: 'box', w: 0.08, d: 0.08, h: 0.9, dx: -39.7, dz: -65.3, y0: 5.8, rotY: -0.262, flat: 0xd9d4cb },
      { type: 'box', w: 0.08, d: 0.08, h: 0.9, dx: -39.2, dz: -65.3, y0: 5.8, rotY: -0.262, flat: 0xd9d4cb },
      { type: 'box', w: 0.08, d: 0.08, h: 0.9, dx: -38.6, dz: -65.6, y0: 5.8, rotY: -0.262, flat: 0xd9d4cb },
      { type: 'box', w: 0.08, d: 0.08, h: 0.9, dx: -38, dz: -65.7, y0: 5.8, rotY: -0.262, flat: 0xd9d4cb },
      { type: 'box', w: 0.08, d: 0.08, h: 0.9, dx: -37.4, dz: -65.9, y0: 5.8, rotY: -0.262, flat: 0xd9d4cb },
      { type: 'box', w: 0.08, d: 0.08, h: 0.9, dx: -36.9, dz: -66, y0: 5.8, rotY: -0.262, flat: 0xd9d4cb },
      { type: 'box', w: 0.08, d: 0.08, h: 0.9, dx: -36.3, dz: -66.1, y0: 5.8, rotY: -0.262, flat: 0xd9d4cb },
      { type: 'box', w: 0.08, d: 0.08, h: 0.9, dx: -35.7, dz: -66.3, y0: 5.8, rotY: -0.262, flat: 0xd9d4cb },
      { type: 'box', w: 0.08, d: 0.08, h: 0.9, dx: -35.1, dz: -66.4, y0: 5.8, rotY: -0.262, flat: 0xd9d4cb },
      { type: 'box', w: 0.08, d: 0.08, h: 0.9, dx: -34.5, dz: -66.7, y0: 5.8, rotY: -0.262, flat: 0xd9d4cb },
      { type: 'box', w: 0.08, d: 0.08, h: 0.9, dx: -34, dz: -66.7, y0: 5.8, rotY: -0.262, flat: 0xd9d4cb },
      { type: 'box', w: 0.08, d: 0.08, h: 0.9, dx: -33.4, dz: -67, y0: 5.8, rotY: -0.262, flat: 0xd9d4cb },
      { type: 'box', w: 0.08, d: 0.08, h: 0.9, dx: -32.8, dz: -67.1, y0: 5.8, rotY: -0.262, flat: 0xd9d4cb },
      { type: 'box', w: 0.08, d: 0.08, h: 0.9, dx: -32.2, dz: -67.3, y0: 5.8, rotY: -0.262, flat: 0xd9d4cb },
      { type: 'box', w: 0.08, d: 0.08, h: 0.9, dx: -31.6, dz: -67.4, y0: 5.8, rotY: -0.262, flat: 0xd9d4cb },
      { type: 'box', w: 0.08, d: 0.08, h: 0.9, dx: -31.1, dz: -67.6, y0: 5.8, rotY: -0.262, flat: 0xd9d4cb },
      { type: 'box', w: 0.08, d: 0.08, h: 0.9, dx: -30.5, dz: -67.7, y0: 5.8, rotY: -0.262, flat: 0xd9d4cb },
      { type: 'box', w: 0.08, d: 0.08, h: 0.9, dx: -29.9, dz: -67.8, y0: 5.8, rotY: -0.262, flat: 0xd9d4cb },
      { type: 'box', w: 0.4, d: 0.8, h: 0.6, dx: -41.5, dz: -64.1, y0: 4.9, rotY: -0.262, flat: 0x9f988e },
      { type: 'box', w: 0.4, d: 0.8, h: 0.6, dx: -36.7, dz: -65.4, y0: 4.9, rotY: -0.262, flat: 0x9f988e },
      { type: 'box', w: 0.4, d: 0.8, h: 0.6, dx: -31.9, dz: -66.7, y0: 4.9, rotY: -0.262, flat: 0x9f988e },
      { type: 'box', w: 1.8, d: 0.06, h: 3.4, dx: -40.8, dz: -63.6, y0: 5.8, rotY: -0.262, flat: 0x9f988e },
      { type: 'box', w: 1.4, d: 0.12, h: 3, dx: -40.8, dz: -63.6, y0: 5.8, rotY: -0.262, flat: 0xd9d4cb },
      { type: 'dome', rx: 0.7, rz: 0.12, h: 0.7, dx: -40.8, dz: -63.6, y0: 8.8, flat: 0xd9d4cb },
      { type: 'box', w: 1.8, d: 0.06, h: 3.4, dx: -36.5, dz: -64.7, y0: 5.8, rotY: -0.262, flat: 0x9f988e },
      { type: 'box', w: 1.4, d: 0.12, h: 3, dx: -36.5, dz: -64.8, y0: 5.8, rotY: -0.262, flat: 0xd9d4cb },
      { type: 'dome', rx: 0.7, rz: 0.12, h: 0.7, dx: -36.5, dz: -64.8, y0: 8.8, flat: 0xd9d4cb },
      { type: 'box', w: 1.8, d: 0.06, h: 3.4, dx: -32.1, dz: -66, y0: 5.8, rotY: -0.262, flat: 0x9f988e },
      { type: 'box', w: 1.4, d: 0.12, h: 3, dx: -32.1, dz: -66, y0: 5.8, rotY: -0.262, flat: 0xd9d4cb },
      { type: 'dome', rx: 0.7, rz: 0.12, h: 0.7, dx: -32.1, dz: -66, y0: 8.8, flat: 0xd9d4cb },
      { type: 'box', w: 15, d: 1.5, h: 0.6, dx: -36.7, dz: -65.4, rotY: -0.262, flat: 0x9f988e },
      { type: 'box', w: 0.9, d: 1.2, h: 4.2, dx: -43.5, dz: -63.4, y0: 0.6, rotY: -0.262, flat: 0x9f988e },
      { type: 'box', w: 0.9, d: 1.2, h: 4.2, dx: -38.9, dz: -64.7, y0: 0.6, rotY: -0.262, flat: 0x9f988e },
      { type: 'box', w: 0.9, d: 1.2, h: 4.2, dx: -34.4, dz: -65.9, y0: 0.6, rotY: -0.262, flat: 0x9f988e },
      { type: 'box', w: 0.9, d: 1.2, h: 4.2, dx: -29.8, dz: -67.2, y0: 0.6, rotY: -0.262, flat: 0x9f988e },
      { type: 'box', w: 3.8, d: 0.1, h: 4.2, dx: -41.2, dz: -64.1, y0: 0.6, rotY: -0.262, flat: 0x2a2a2a },
      { type: 'dome', rx: 1.9, rz: 0.3, h: 1.9, dx: -41.2, dz: -64.3, y0: 2.9, flat: 0xd9d4cb },
      { type: 'box', w: 3.8, d: 0.1, h: 4.2, dx: -36.6, dz: -65.3, y0: 0.6, rotY: -0.262, flat: 0x2a2a2a },
      { type: 'dome', rx: 1.9, rz: 0.3, h: 1.9, dx: -36.7, dz: -65.5, y0: 2.9, flat: 0xd9d4cb },
      { type: 'box', w: 3.8, d: 0.1, h: 4.2, dx: -32.1, dz: -66.5, y0: 0.6, rotY: -0.262, flat: 0x2a2a2a },
      { type: 'dome', rx: 1.9, rz: 0.3, h: 1.9, dx: -32.2, dz: -66.7, y0: 2.9, flat: 0xd9d4cb },
      { type: 'box', w: 15, d: 0.6, h: 0.2, dx: -36.9, dz: -66.4, y0: 0.4, rotY: -0.262, flat: 0x9f988e },
      { type: 'box', w: 15, d: 0.6, h: 0.2, dx: -37.1, dz: -67, y0: 0.2, rotY: -0.262, flat: 0x9f988e },
      { type: 'box', w: 15, d: 0.6, h: 0.2, dx: -37.3, dz: -67.6, rotY: -0.262, flat: 0x9f988e },
      { type: 'box', w: 13, d: 19, h: 16, dx: -48.1, dz: -53.8, rotY: -0.262, flat: 0x9c4a36 },
      { type: 'ridge', w: 14, d: 20, h: 0, ridgeH: 2.5, dx: -48.1, dz: -53.8, y0: 16, rotY: -0.262, flat: 0x67635c },
      { type: 'cylinder', r: 0.12, h: 1.5, dx: -48.1, dz: -53.8, y0: 18.5, flat: 0x9f988e },
      { type: 'box', w: 13.6, d: 19.6, h: 0.4, dx: -48.1, dz: -53.8, y0: 15.6, rotY: -0.262, flat: 0x9f988e },
      { type: 'box', w: 2.6, d: 0.06, h: 3.4, dx: -50.6, dz: -63, y0: 11.5, rotY: -0.262, flat: 0x9f988e },
      { type: 'box', w: 2.2, d: 0.12, h: 2.8, dx: -50.6, dz: -63, y0: 11.5, rotY: -0.262, flat: 0xd9d4cb },
      { type: 'dome', rx: 1.1, rz: 0.12, h: 1.1, dx: -50.6, dz: -63, y0: 14.3, flat: 0xd9d4cb },
      { type: 'box', w: 1.8, d: 0.06, h: 3.6, dx: -50.6, dz: -63, y0: 7, rotY: -0.262, flat: 0x9f988e },
      { type: 'box', w: 1.4, d: 0.12, h: 3.2, dx: -50.6, dz: -63, y0: 7, rotY: -0.262, flat: 0xd9d4cb },
      { type: 'box', w: 1.6, d: 0.06, h: 3, dx: -52.9, dz: -62.4, y0: 0.8, rotY: -0.262, flat: 0x9f988e },
      { type: 'box', w: 1.2, d: 0.12, h: 2.6, dx: -53, dz: -62.5, y0: 0.8, rotY: -0.262, flat: 0xd9d4cb },
      { type: 'box', w: 1.6, d: 0.06, h: 3, dx: -48.1, dz: -63.6, y0: 0.8, rotY: -0.262, flat: 0x9f988e },
      { type: 'box', w: 1.2, d: 0.12, h: 2.6, dx: -48.2, dz: -63.7, y0: 0.8, rotY: -0.262, flat: 0xd9d4cb },
      { type: 'box', w: 13, d: 19, h: 16, dx: -21, dz: -61.1, rotY: -0.262, flat: 0x9c4a36 },
      { type: 'ridge', w: 14, d: 20, h: 0, ridgeH: 2.5, dx: -21, dz: -61.1, y0: 16, rotY: -0.262, flat: 0x67635c },
      { type: 'cylinder', r: 0.12, h: 1.5, dx: -21, dz: -61.1, y0: 18.5, flat: 0x9f988e },
      { type: 'box', w: 13.6, d: 19.6, h: 0.4, dx: -21, dz: -61.1, y0: 15.6, rotY: -0.262, flat: 0x9f988e },
      { type: 'box', w: 2.6, d: 0.06, h: 3.4, dx: -23.5, dz: -70.2, y0: 11.5, rotY: -0.262, flat: 0x9f988e },
      { type: 'box', w: 2.2, d: 0.12, h: 2.8, dx: -23.5, dz: -70.4, y0: 11.5, rotY: -0.262, flat: 0xd9d4cb },
      { type: 'dome', rx: 1.1, rz: 0.12, h: 1.1, dx: -23.5, dz: -70.4, y0: 14.3, flat: 0xd9d4cb },
      { type: 'box', w: 1.8, d: 0.06, h: 3.6, dx: -23.5, dz: -70.2, y0: 7, rotY: -0.262, flat: 0x9f988e },
      { type: 'box', w: 1.4, d: 0.12, h: 3.2, dx: -23.5, dz: -70.4, y0: 7, rotY: -0.262, flat: 0xd9d4cb },
      { type: 'box', w: 1.6, d: 0.06, h: 3, dx: -26, dz: -69.6, y0: 0.8, rotY: -0.262, flat: 0x9f988e },
      { type: 'box', w: 1.2, d: 0.12, h: 2.6, dx: -26, dz: -69.6, y0: 0.8, rotY: -0.262, flat: 0xd9d4cb },
      { type: 'box', w: 1.6, d: 0.06, h: 3, dx: -21.1, dz: -71, y0: 0.8, rotY: -0.262, flat: 0x9f988e },
      { type: 'box', w: 1.2, d: 0.12, h: 2.6, dx: -21.1, dz: -71, y0: 0.8, rotY: -0.262, flat: 0xd9d4cb },
      // Issue #365: topiary urns along the tower bases (2023 central
      // photo — three dark stone urns with round green topiary at the
      // foot of each tower's north face). 1.3 m out from the face
      // (tower d 19, half 9.5, so 10.8 from the tower centre along
      // the north normal), spread ±3.5 m along the front; clear of
      // the colonnade steps, the wing windows and the roundabout.
      { type: 'cylinder', r: 0.35, h: 0.9, dx: -54.28, dz: -63.33, flat: 0x6b655c },
      { type: 'dome', rx: 0.45, rz: 0.45, h: 0.45, dx: -54.28, dz: -63.33, y0: 0.9, flat: 0x4e7d32 },
      { type: 'cylinder', r: 0.35, h: 0.9, dx: -50.9, dz: -64.24, flat: 0x6b655c },
      { type: 'dome', rx: 0.45, rz: 0.45, h: 0.45, dx: -50.9, dz: -64.24, y0: 0.9, flat: 0x4e7d32 },
      { type: 'cylinder', r: 0.35, h: 0.9, dx: -47.52, dz: -65.15, flat: 0x6b655c },
      { type: 'dome', rx: 0.45, rz: 0.45, h: 0.45, dx: -47.52, dz: -65.15, y0: 0.9, flat: 0x4e7d32 },
      { type: 'cylinder', r: 0.35, h: 0.9, dx: -27.18, dz: -70.63, flat: 0x6b655c },
      { type: 'dome', rx: 0.45, rz: 0.45, h: 0.45, dx: -27.18, dz: -70.63, y0: 0.9, flat: 0x4e7d32 },
      { type: 'cylinder', r: 0.35, h: 0.9, dx: -23.8, dz: -71.54, flat: 0x6b655c },
      { type: 'dome', rx: 0.45, rz: 0.45, h: 0.45, dx: -23.8, dz: -71.54, y0: 0.9, flat: 0x4e7d32 },
      { type: 'cylinder', r: 0.35, h: 0.9, dx: -20.42, dz: -72.45, flat: 0x6b655c },
      { type: 'dome', rx: 0.45, rz: 0.45, h: 0.45, dx: -20.42, dz: -72.45, y0: 0.9, flat: 0x4e7d32 },
// --- Statue + roundabout + main gate + guard booth (#334; moved north by #344) ---
      { type: 'cylinder', r: 7, h: 0.5, dx: -41.7, dz: -84, flat: 0x9c4a36 },
      { type: 'cylinder', r: 6.2, h: 0.65, dx: -41.7, dz: -84, y0: 0.5, flat: 0xa03a2a },
      { type: 'box', w: 0.6, d: 0.6, h: 0.5, dx: -43.1, dz: -78.6, y0: 1.15, rotY: -0.262, flat: 0x4e7d32 },
      { type: 'box', w: 0.6, d: 0.6, h: 0.5, dx: -36.2, dz: -82.6, y0: 1.15, rotY: -0.262, flat: 0x4e7d32 },
      { type: 'box', w: 0.6, d: 0.6, h: 0.5, dx: -47.1, dz: -85.5, y0: 1.15, rotY: -0.262, flat: 0x4e7d32 },
      { type: 'box', w: 0.6, d: 0.6, h: 0.5, dx: -40.2, dz: -89.5, y0: 1.15, rotY: -0.262, flat: 0x4e7d32 },
      { type: 'box', w: 2, d: 2, h: 0.3, dx: -41.7, dz: -84, y0: 1.15, rotY: -0.262, flat: 0x1c4536 },
      { type: 'box', w: 1.6, d: 1.6, h: 2.4, dx: -41.7, dz: -84, y0: 1.45, rotY: -0.262, flat: 0x1c4536 },
      // Issue #365: the plinth's vertical gold inscription (2023
      // central photo — gold characters down the dark-green front
      // face). The landmark-sign mechanism carries one sign per
      // structure and it is spent on the 紅樓 characters, so the
      // plinth gets four small gold marks on its north face — the
      // project's glyph-block stylization, not legible characters.
      // Face centre is the shaft centre + the north normal × 0.8,
      // marks 0.05 proud of it.
      { type: 'box', w: 0.4, d: 0.06, h: 0.35, dx: -41.92, dz: -84.82, y0: 1.775, rotY: -0.262, flat: 0xd8b13c },
      { type: 'box', w: 0.4, d: 0.06, h: 0.35, dx: -41.92, dz: -84.82, y0: 2.275, rotY: -0.262, flat: 0xd8b13c },
      { type: 'box', w: 0.4, d: 0.06, h: 0.35, dx: -41.92, dz: -84.82, y0: 2.775, rotY: -0.262, flat: 0xd8b13c },
      { type: 'box', w: 0.4, d: 0.06, h: 0.35, dx: -41.92, dz: -84.82, y0: 3.275, rotY: -0.262, flat: 0xd8b13c },
      { type: 'box', w: 1.8, d: 1.8, h: 0.25, dx: -41.7, dz: -84, y0: 3.85, rotY: -0.262, flat: 0x1c4536 },
      { type: 'box', w: 0.75, d: 0.45, h: 1.1, dx: -41.7, dz: -84, y0: 4.1, rotY: -0.262, flat: 0x8a5a3a },
      { type: 'box', w: 0.75, d: 0.45, h: 0.65, dx: -41.7, dz: -84, y0: 5.2, rotY: -0.262, flat: 0x8a5a3a },
      { type: 'cylinder', r: 0.16, h: 0.3, dx: -41.7, dz: -84, y0: 5.85, flat: 0x8a5a3a },
      { type: 'box', w: 0.18, d: 0.18, h: 0.9, dx: -41.3, dz: -84.1, y0: 5.2, rotY: -0.262, flat: 0x8a5a3a },
      { type: 'box', w: 0.18, d: 0.18, h: 0.9, dx: -42, dz: -83.9, y0: 5.2, rotY: -0.262, flat: 0x8a5a3a },
      // Issue #365: the cane, visible this time. #334 added a cane
      // cylinder (r 0.05) on the WEST side — the statue's left hand
      // when it faces the gate — but at 10 cm across, dark brown
      // against bronze and 0.1 m from the arm, it never read in the
      // render. The 2018 + 2023 photos show the cane in the RIGHT
      // hand (east side, facing the gate), a thin dark stick clear
      // of the body silhouette: r 0.08, 0.35 m east of the east arm,
      // tip on the plinth top (y0 4.1) and top just past the hand
      // (5.2) so it reads as gripped.
      { type: 'cylinder', r: 0.08, h: 1.4, dx: -40.95, dz: -84.2, y0: 4.1, flat: 0x1f1610 },
      { type: 'box', w: 0.9, d: 0.9, h: 3.4, dx: -41.7, dz: -103.2, rotY: -0.264, flat: 0x9c4a36 },
      { type: 'box', w: 1.1, d: 1.1, h: 0.15, dx: -41.7, dz: -103.2, y0: 3.4, rotY: -0.264, flat: 0x9f988e },
      { type: 'box', w: 0.9, d: 0.9, h: 3.4, dx: -51.3, dz: -100.6, rotY: -0.264, flat: 0x9c4a36 },
      { type: 'box', w: 1.1, d: 1.1, h: 0.15, dx: -51.3, dz: -100.6, y0: 3.4, rotY: -0.264, flat: 0x9f988e },
      { type: 'box', w: 12, d: 3, h: 0.3, dx: -46.5, dz: -101.9, y0: 3.6, rotY: -0.264, flat: 0xf4f1ea },
      { type: 'box', w: 4.5, d: 0.08, h: 0.08, dx: -44.1, dz: -102.5, y0: 2.12, rotY: -0.264, flat: 0x232323 },
      { type: 'box', w: 4.5, d: 0.08, h: 0.08, dx: -44.1, dz: -102.5, y0: 0.1, rotY: -0.264, flat: 0x232323 },
      { type: 'box', w: 0.08, d: 0.08, h: 2.2, dx: -42, dz: -103.1, y0: 0.1, flat: 0x232323 },
      { type: 'box', w: 0.08, d: 0.08, h: 2.2, dx: -46.2, dz: -102, y0: 0.1, flat: 0x232323 },
      { type: 'box', w: 0.06, d: 0.06, h: 2, dx: -42.4, dz: -103, y0: 0.1, flat: 0x232323 },
      { type: 'box', w: 0.06, d: 0.06, h: 2, dx: -42.7, dz: -103, y0: 0.1, flat: 0x232323 },
      { type: 'box', w: 0.06, d: 0.06, h: 2, dx: -43.1, dz: -102.9, y0: 0.1, flat: 0x232323 },
      { type: 'box', w: 0.06, d: 0.06, h: 2, dx: -43.5, dz: -102.8, y0: 0.1, flat: 0x232323 },
      { type: 'box', w: 0.06, d: 0.06, h: 2, dx: -43.9, dz: -102.6, y0: 0.1, flat: 0x232323 },
      { type: 'box', w: 0.06, d: 0.06, h: 2, dx: -44.3, dz: -102.4, y0: 0.1, flat: 0x232323 },
      { type: 'box', w: 0.06, d: 0.06, h: 2, dx: -44.7, dz: -102.3, y0: 0.1, flat: 0x232323 },
      { type: 'box', w: 0.06, d: 0.06, h: 2, dx: -45.1, dz: -102.2, y0: 0.1, flat: 0x232323 },
      { type: 'box', w: 0.06, d: 0.06, h: 2, dx: -45.5, dz: -102.1, y0: 0.1, flat: 0x232323 },
      { type: 'box', w: 0.06, d: 0.06, h: 2, dx: -45.8, dz: -102.1, y0: 0.1, flat: 0x232323 },
      { type: 'box', w: 4.5, d: 0.08, h: 0.08, dx: -48.9, dz: -101.3, y0: 2.12, rotY: -0.264, flat: 0x232323 },
      { type: 'box', w: 4.5, d: 0.08, h: 0.08, dx: -48.9, dz: -101.3, y0: 0.1, rotY: -0.264, flat: 0x232323 },
      { type: 'box', w: 0.08, d: 0.08, h: 2.2, dx: -46.8, dz: -101.8, y0: 0.1, flat: 0x232323 },
      { type: 'box', w: 0.08, d: 0.08, h: 2.2, dx: -51, dz: -100.7, y0: 0.1, flat: 0x232323 },
      { type: 'box', w: 0.06, d: 0.06, h: 2, dx: -47.2, dz: -101.7, y0: 0.1, flat: 0x232323 },
      { type: 'box', w: 0.06, d: 0.06, h: 2, dx: -47.5, dz: -101.7, y0: 0.1, flat: 0x232323 },
      { type: 'box', w: 0.06, d: 0.06, h: 2, dx: -47.9, dz: -101.6, y0: 0.1, flat: 0x232323 },
      { type: 'box', w: 0.06, d: 0.06, h: 2, dx: -48.3, dz: -101.5, y0: 0.1, flat: 0x232323 },
      { type: 'box', w: 0.06, d: 0.06, h: 2, dx: -48.7, dz: -101.4, y0: 0.1, flat: 0x232323 },
      { type: 'box', w: 0.06, d: 0.06, h: 2, dx: -49.1, dz: -101.2, y0: 0.1, flat: 0x232323 },
      { type: 'box', w: 0.06, d: 0.06, h: 2, dx: -49.5, dz: -101, y0: 0.1, flat: 0x232323 },
      { type: 'box', w: 0.06, d: 0.06, h: 2, dx: -49.9, dz: -100.9, y0: 0.1, flat: 0x232323 },
      { type: 'box', w: 0.06, d: 0.06, h: 2, dx: -50.3, dz: -100.8, y0: 0.1, flat: 0x232323 },
      { type: 'box', w: 0.06, d: 0.06, h: 2, dx: -50.6, dz: -100.8, y0: 0.1, flat: 0x232323 },
      // Guard booth (#344): west of the west pier, inside the campus.
      // The #334 mirror put it east of the east pier, on the entrance
      // drive (the drive angles SE as it runs south, so it sits on the
      // drive at z -99.6); a booth belongs beside the gate, not in the
      // driveway. West side is clear of the drive by ~10 m.
      { type: 'box', w: 3, d: 3, h: 3, dx: -53.6, dz: -95.8, rotY: -0.264, flat: 0xd9d2c4 },
      { type: 'box', w: 3.4, d: 3.4, h: 0.2, dx: -53.6, dz: -95.8, y0: 3, rotY: -0.264, flat: 0x9f988e },
      { type: 'box', w: 1.2, d: 0.06, h: 1.2, dx: -52.2, dz: -96.2, y0: 1.2, rotY: -0.264, flat: 0x2e3a46 },
// --- Generator trees along the fence line (#334) ---
      { type: 'cylinder', r: 0.16, h: 2.1, dx: -32, dz: -99.4, flat: 0x6b4f35 },
      { type: 'dome', rx: 2.8031623958144336, rz: 2.8031623958144336, h: 2.9, dx: -32, dz: -99.4, flat: 0x4a7038 },
      { type: 'cylinder', r: 0.16, h: 2.1, dx: -18, dz: -107.8, flat: 0x6b4f35 },
      { type: 'dome', rx: 2.3354861022438853, rz: 2.3354861022438853, h: 2.5, dx: -18, dz: -107.8, flat: 0x557c40 },
      { type: 'cylinder', r: 0.16, h: 2.1, dx: 2.1, dz: -113.3, flat: 0x6b4f35 },
      { type: 'dome', rx: 2.2382414155639707, rz: 2.2382414155639707, h: 2.4, dx: 2.1, dz: -113.3, flat: 0x3d6335 },
      { type: 'cylinder', r: 0.16, h: 2.1, dx: 22.2, dz: -118.9, flat: 0x6b4f35 },
      { type: 'dome', rx: 2.1356674016918986, rz: 2.1356674016918986, h: 2.2, dx: 22.2, dz: -118.9, flat: 0x4a7038 },
      { type: 'cylinder', r: 0.16, h: 2.1, dx: 42.3, dz: -124.5, flat: 0x6b4f35 },
      { type: 'dome', rx: 2.50630898992531, rz: 2.50630898992531, h: 2.6, dx: 42.3, dz: -124.5, flat: 0x557c40 },
      { type: 'cylinder', r: 0.16, h: 2.1, dx: 62.5, dz: -130.1, flat: 0x6b4f35 },
      { type: 'dome', rx: 2.8122093920595943, rz: 2.8122093920595943, h: 3, dx: 62.5, dz: -130.1, flat: 0x3d6335 },
      { type: 'cylinder', r: 0.16, h: 2.1, dx: 60.6, dz: -99, flat: 0x6b4f35 },
      { type: 'dome', rx: 2.142720332928002, rz: 2.142720332928002, h: 2.2, dx: 60.6, dz: -99, flat: 0x4a7038 },
      { type: 'cylinder', r: 0.16, h: 2.1, dx: 85.3, dz: -105.1, flat: 0x6b4f35 },
      { type: 'dome', rx: 2.0006246486213057, rz: 2.0006246486213057, h: 2.1, dx: 85.3, dz: -105.1, flat: 0x557c40 },
      { type: 'cylinder', r: 0.16, h: 2.1, dx: 106.7, dz: -97.8, flat: 0x6b4f35 },
      { type: 'dome', rx: 2.6819984862580895, rz: 2.6819984862580895, h: 2.8, dx: 106.7, dz: -97.8, flat: 0x3d6335 },
      { type: 'cylinder', r: 0.16, h: 2.1, dx: 108.8, dz: -77, flat: 0x6b4f35 },
      { type: 'dome', rx: 2.894833953678608, rz: 2.894833953678608, h: 3, dx: 108.8, dz: -77, flat: 0x4a7038 },
      { type: 'cylinder', r: 0.16, h: 2.1, dx: 116.5, dz: -58.7, flat: 0x6b4f35 },
      { type: 'dome', rx: 2.121491962438449, rz: 2.121491962438449, h: 2.2, dx: 116.5, dz: -58.7, flat: 0x557c40 },
      { type: 'cylinder', r: 0.16, h: 2.1, dx: 121.4, dz: -39.1, flat: 0x6b4f35 },
      { type: 'dome', rx: 2.8368784367106854, rz: 2.8368784367106854, h: 3, dx: 121.4, dz: -39.1, flat: 0x3d6335 },
      { type: 'cylinder', r: 0.16, h: 2.1, dx: 126.3, dz: -19.6, flat: 0x6b4f35 },
      { type: 'dome', rx: 2.4512068956159054, rz: 2.4512068956159054, h: 2.6, dx: 126.3, dz: -19.6, flat: 0x4a7038 },
      { type: 'cylinder', r: 0.16, h: 2.1, dx: 133, dz: 6, flat: 0x6b4f35 },
      { type: 'dome', rx: 2.284649210842326, rz: 2.284649210842326, h: 2.4, dx: 133, dz: 6, flat: 0x557c40 },
      // Perimeter fence + gate (issue #334): red-brick base with
      // vertical iron bars, generated from the compact segment list
      // above (the generator's fence line, re-based; the gate, statue
      // and trees are the static parts above/below).
      ...jianguoFenceParts(),
      { type: 'box', w: 61, d: 11, h: 14.4, dx: -65.1, dz: -18.3, rotY: -0.266 },
      { type: 'box', w: 38, d: 11, h: 14.4, dx: -97.6, dz: -29.8, rotY: 1.29 },
      { type: 'box', w: 33.2, d: 23, h: 14.4, dx: -27.2, dz: -32.1, rotY: 1.299 },
      { type: 'box', w: 30.3, d: 28, h: 14.4, dx: 90.9, dz: -16.6, rotY: 1.33 },
      { type: 'box', w: 41.2, d: 11.3, h: 14.4, dx: 94.9, dz: 27.7, rotY: 1.302 },
      { type: 'box', w: 72.7, d: 11, h: 10.8, dx: -95.8, dz: 56.5, rotY: 1.299 },
      { type: 'box', w: 64, d: 12.2, h: 10.8, dx: 61.2, dz: 90.3, rotY: -0.246 },
      { type: 'box', w: 56.9, d: 44.2, h: 14.4, dx: -13.1, dz: 93, rotY: -0.244 },
      { type: 'box', w: 64, d: 15, h: 18, dx: 114.1, dz: -42.1, rotY: 1.512 },
      { type: 'box', w: 36, d: 13, h: 18, dx: 90.9, dz: -62, rotY: 0.297 },
      { type: 'box', w: 48, d: 26.6, h: 25.2, dx: 74.7, dz: -86.4, rotY: -0.213 },
      { type: 'box', w: 24, d: 55, h: 0.25, y0: 0.02, dx: 60.6, dz: 10.5, rotY: -0.265, flat: 0x3f6d8e },
      { type: 'box', w: 63, d: 37, h: 0.25, y0: 0.02, dx: 52.5, dz: 60.3, rotY: -0.265, flat: 0x3f6d8e },
      { type: 'box', w: 32, d: 33, h: 0.25, y0: 0.02, dx: 118.6, dz: 16, rotY: -0.265, flat: 0x3f7d6b },
      { type: 'box', w: 26, d: 21, h: 0.25, y0: 0.02, dx: 123.1, dz: 64.1, rotY: -0.265, flat: 0x4e7d32 },
      ...trackCapsuleParts(-9.1, 28.8, 68, 60, 47.7, -0.265, 0xa04a30, 0x4e7d32),
    ],
  },
  {
    // South expansion (issue #258): National Taiwan University main
    // campus — a special site (no procedural lots inside; the school
    // kit's rust-red track is replaced by the real blue one). All
    // measurements from the PBF + Esri z18 satellite
    // (expansion-south-evidence/ntu-shida-measurements.md). The site
    // rect is a TIGHT rect around the campus core (1040 x 650 m
    // centred on tile (-2600, 1725)), NOT the full ring-0 bbox:
    // the bbox (1336 x 1173 m) is only 55% filled by the ring, and
    // using it as the site rect wrongly excluded 459 street lots in
    // its corners (SW Gongguan + NE Keelung Rd); a first shrink to
    // 1100 x 890 m still excluded 179. This rect still overlaps
    // ~43% of the ground's largest-piece bbox (the skip needs ≥35%),
    // and it contains the track, library, museum, Fu Bell and courts.
    // The northern buildings (Sports Center, Astronomy-Math, Social
    // Sciences) and the Admin Building sit outside it but inside the
    // OSM rings (or, for the Admin, on clear ground near Zhoushan Rd
    // — 0 lots within 45 m), so they render clear without a
    // keep-clear rect. Astronomy-Math is placed as fitted rects
    // (issue #315, below); the Sports Center and Social Sciences
    // were placed by #258.
    // Drunken Moon Lake needs no part — it is already in the geodata
    // water (醉月湖）. Issue #316: the 椰林大道 palm rows ARE modelled
    // now, as 108 royal palms (two rows, 54 north + 54 south,
    // staggered) along the through avenue — the new 'palm' part type
    // + palmRowParts() below. Rows at ±10 m from the geodata
    // centreline (the avenue roadbed is 8 m half-width, so the
    // trunks stand 2 m clear of the kerb; the crowns, ~3.5 m radius
    // at 15 m height, just reach the road edge as they do in the
    // Esri satellite — see palms316-evidence/). The rows run the
    // through section only (gate loop and 小椰林道 excluded), spacing
    // 8 m, heights 13–17 m (mature royal palms, ~2x the History
    // Museum's 9 m); 12 stations are skipped where campus drives
    // cross the rows and 1 more where the avenue's west-end bend
    // compresses the inner row (see palmRowParts).
    // Main Library height ~18 m (5 floors + basement, published,
    // unverified) and the Sports Center dome ~20 m are estimates.
    // Issue #315: the entry's realHeight is now 50 m — the
    // Astronomy-Math building (14 floors, fitted rects below) is
    // the campus's tallest mass, topping the 28 m Sports Center
    // dome the old height came from.
    id: 'ntu-main-campus', name: 'National Taiwan University', nameZh: '國立臺灣大學',
    lat: 25.01686, lon: 121.53956, realHeight: 50, color: 0xa06848, estimated: true,
    site: { w: 1040, d: 650, dx: -35, dz: -66 },
    facade: { kind: 'prewar', stoneColor: 0xa06848, trimColor: 0x7a4a34, windowGlassColor: 0x2e3a46, windowWidth: 2.8, floorHeight: 3.6, litProbability: 0.25, warmth: 0.55, seed: 258.11 },
    parts: [
      // Main Library 總圖書館 (satellite-measured; NO OSM way):
      // 91 x 73 m brick block, entrance faces WEST onto the plaza
      // at the east end of 椰林大道. Dark-grey flat roof with a
      // central pyramid atrium roof. Modelled 91 x 66 m, shifted
      // 6 m north: the measured 73 m depth overhung 舟山路's roadbed
      // at the south-east corner. Issue #397 rework (NTU visitor
      // centre + esri-lib/library-crop.png + Wikipedia): the large
      // arched windows echo the Old Main Library; the bell tower
      // stands on the NORTH side (the asymmetry); the west entrance
      // has a 4-storey entrance hall behind a colonnaded portico
      // onto the plaza. The portico (columns + canopy + steps) is
      // centred on the plaza (way/1557518367), not on the shifted
      // box — hence dz -50 vs the box centre -56.7. The atrium is
      // a frustum now, not a box: issue #299 made frustums honour
      // dx/dz in the renderer AND the overlap test, so the old
      // box-for-frustum workaround is gone. All rework parts
      // verified 0.00 m² against the roadbeds (ntu397-evidence/
      // overlap397c.mjs); the 92.5 x 67.5 m cornice grazed 舟山路
      // by 0.13 m², so the lip is 92 x 67 m.
      { type: 'box', w: 91, d: 66, h: 18, dx: 146.9, dz: -56.7, rotY: 0, flat: { color: 0x9c6b4a, roughness: 0.92, metalness: 0.02 } },
      { type: 'box', w: 92, d: 67, h: 1, y0: 0, dx: 146.9, dz: -56.7, rotY: 0, flat: 0xd9cbb8 },
      { type: 'box', w: 92, d: 67, h: 0.7, y0: 17.3, dx: 146.9, dz: -56.7, rotY: 0, flat: 0xd9cbb8 },
      { type: 'box', w: 91, d: 66, h: 0.8, y0: 18, dx: 146.9, dz: -56.7, rotY: 0, flat: 0x4a4a4a },
      { type: 'frustum', wB: 18, dB: 18, wT: 5, dT: 5, h: 5, y0: 18.8, dx: 141, dz: -60, flat: 0x2e3a46 },
      // Bell tower on the north side of the roof (7 x 7 m, ~10 m
      // above the roof; height estimated from the satellite).
      { type: 'box', w: 7, d: 7, h: 10, y0: 18, dx: 110, dz: -93, rotY: 0, flat: 0x9c6b4a },
      { type: 'box', w: 7.5, d: 7.5, h: 1, y0: 28, dx: 110, dz: -93, rotY: 0, flat: 0x4a4a4a },
      // Roof plant boxes (the pale rectangles on the satellite).
      { type: 'box', w: 8, d: 4, h: 1.5, y0: 18.8, dx: 120, dz: -70, rotY: 0, flat: 0xcfd2d4 },
      { type: 'box', w: 8, d: 4, h: 1.5, y0: 18.8, dx: 170, dz: -45, rotY: 0, flat: 0xcfd2d4 },
      // West entrance portico: four stone columns + canopy + steps
      // (the Breeze podium arcade precedent: cylinder columns).
      { type: 'cylinder', r: 0.7, h: 8, dx: 94, dz: -57, flat: 0xd9cbb8 },
      { type: 'cylinder', r: 0.7, h: 8, dx: 94, dz: -52, flat: 0xd9cbb8 },
      { type: 'cylinder', r: 0.7, h: 8, dx: 94, dz: -48, flat: 0xd9cbb8 },
      { type: 'cylinder', r: 0.7, h: 8, dx: 94, dz: -43, flat: 0xd9cbb8 },
      { type: 'box', w: 10, d: 20, h: 0.8, y0: 8, dx: 96.4, dz: -50, rotY: 0, flat: 0x4a4a4a },
      { type: 'box', w: 12, d: 22, h: 0.6, y0: 0, dx: 93, dz: -50, rotY: 0, flat: 0xd9cbb8 },
      // Sports Center 綜合體育館 (OSM way/39240218, building=stadium):
      // white domed hall on Xinhai Rd — low white box + white dome
      // (rx 46, rz 40, ~20 m high, unverified). Shifted 6 m south
      // and shrunk (103.8 x 91.5 m measured) so the edges clear the
      // service drives that bound it on the west, south and north
      // (the min-area rect overhung all three).
      { type: 'box', w: 95, d: 80, h: 8, dx: -442.4, dz: -520.9, rotY: -0.011, flat: { color: 0xf4f1ea, roughness: 0.6, metalness: 0.05 } },
      { type: 'dome', rx: 46, rz: 40, h: 20, y0: 8, dx: -442.4, dz: -520.9, flat: { color: 0xf4f1ea, roughness: 0.6, metalness: 0.05 } },
      // Blue running track (satellite-measured; OSM has NO leisure=track
      // oval here): outer 173 x 94 m, N-S, around the soccer pitch.
      // trackColor 0x5b91bf is the sampled blue surface (RGB 91,145,191).
      ...trackCapsuleParts(-473.8, -312.5, 79, 94, 70, 1.56, 0x5b91bf, 0x4e7d32),
      // Courts around the track (OSM leisure=pitch ways), one painted
      // slab per group: tennis row (8 courts, W of track), basketball
      // pair (N of tennis), clay tennis pair (E of track), volleyball
      // strip (E).
      { type: 'box', w: 171, d: 41, h: 0.25, y0: 0.02, dx: -472.9, dz: -199.7, rotY: 0, flat: 0x3f6d8e },
      { type: 'box', w: 34, d: 26, h: 0.25, y0: 0.02, dx: -528.4, dz: -231.9, rotY: 0, flat: 0x3f6d8e },
      { type: 'box', w: 35, d: 38, h: 0.25, y0: 0.02, dx: -399.5, dz: -253.2, rotY: 0, flat: 0xa06a4a },
      { type: 'box', w: 85, d: 26, h: 0.25, y0: 0.02, dx: -305.1, dz: -267.6, rotY: 0, flat: 0x3f7d6b },
      // Fu Bell 傅鐘 (node/472493077): small roofed pavilion on the
      // south side of 椰林大道, just east of the museum. (Roof as a
      // box, not a frustum — see the library atrium note above.)
      { type: 'box', w: 6, d: 6, h: 5, dx: -281.3, dz: -29.4, rotY: 0, flat: { color: 0x8a4a3a, roughness: 0.9, metalness: 0.02 } },
      { type: 'box', w: 7, d: 7, h: 2, y0: 5, dx: -281.3, dz: -29.4, rotY: 0, flat: 0x3a3a3a },
      // History Museum 台大校史館 (node/1707866520; the old Main
      // Library, 1930s): dark-roofed U-shaped block, modelled as a
      // single 94 x 39 m brick block + dark roof slab (2 floors, ~9 m).
      { type: 'box', w: 94, d: 39, h: 9, dx: -432.1, dz: -95.1, rotY: 0, flat: { color: 0x9c6b4a, roughness: 0.92, metalness: 0.02 } },
      { type: 'box', w: 94, d: 39, h: 0.8, y0: 9, dx: -432.1, dz: -95.1, rotY: 0, flat: 0x4a4a4a },
      // Other large named buildings (PBF min-area rects): Social
      // Sciences 社會科學院大樓 (8 floors) — shrunk and shifted
      // slightly south so its north-west corner clears the service
      // drive (the min-area rect overhung it). Admin Building
      // 行政大樓 (diagonal bar). 天文數學館 (Astronomy-Math, 14
      // floors) — fitted rects (issue #315): the min-area rect
      // (82.3 x 48.0 m) overhung 辛亥路二段 (217 m²) and a service
      // drive (377 m²), so the 44-pt OSM outline (way/191354829)
      // is modelled as four boxes, all verified 0.00 m² against
      // the roadbeds (the outline itself only grazes the drive
      // by 15 m² along its south edge). The main east block, the
      // west strip and the west mid block follow the outline's
      // staircase north-west chamfer; the diagonal NE spur is a
      // small rotated box on the fin's core. Height 50 m = 14
      // floors x 3.6 m (the facade rhythm). Modern grey glass
      // curtain facade — the satellite shows a pale grey/white
      // tower, not the campus prewar brick. The south faces sit
      // ~2–4 m north of the real wall where the drive grazes it.
      // Each box is 49.5 m + a 0.5 m pale roof cap (the #299/#300
      // cap precedent): the curtain texture would otherwise put
      // dark glass on the roof, but the Esri satellite shows a
      // pale grey-grid slab with a WHITE west section -- the caps
      // are pale grey on the main block and spur, white on the
      // two west boxes. Tops stay exactly 50 m (the pinned
      // realHeight); the caps share the boxes' footprints, so
      // they add no roadbed overlap.
      { type: 'box', w: 150, d: 22, h: 24, dx: 281.7, dz: -429.4, rotY: -3.126 },
      { type: 'box', w: 55.9, d: 23.7, h: 12, dx: 153.2, dz: 403.2, rotY: -0.758 },
      { type: 'box', w: 42.1, d: 30.4, h: 49.5, dx: -156.2, dz: -490.1, rotY: 3.132, facade: { kind: 'curtain', glassTint: 0x46586a, frameTint: 0x9aa2a8, windowWidth: 3.0, floorHeight: 3.6, litProbability: 0.35, warmth: 0.6, reflectivity: 0.85, seed: 315.11 } },
      { type: 'box', w: 42.1, d: 30.4, h: 0.5, y0: 49.5, dx: -156.2, dz: -490.1, rotY: 3.132, flat: 0xcfd2d4 },
      { type: 'box', w: 39.2, d: 8.7, h: 49.5, dx: -114.9, dz: -479.4, rotY: 3.132, facade: { kind: 'curtain', glassTint: 0x46586a, frameTint: 0x9aa2a8, windowWidth: 3.0, floorHeight: 3.6, litProbability: 0.35, warmth: 0.6, reflectivity: 0.85, seed: 315.11 } },
      { type: 'box', w: 39.2, d: 8.7, h: 0.5, y0: 49.5, dx: -114.9, dz: -479.4, rotY: 3.132, flat: 0xe8e8e8 },
      { type: 'box', w: 19.7, d: 9.7, h: 49.5, dx: -124.8, dz: -489.5, rotY: 3.132, facade: { kind: 'curtain', glassTint: 0x46586a, frameTint: 0x9aa2a8, windowWidth: 3.0, floorHeight: 3.6, litProbability: 0.35, warmth: 0.6, reflectivity: 0.85, seed: 315.11 } },
      { type: 'box', w: 19.7, d: 9.7, h: 0.5, y0: 49.5, dx: -124.8, dz: -489.5, rotY: 3.132, flat: 0xe8e8e8 },
      { type: 'box', w: 20, d: 6, h: 49.5, dx: -154.1, dz: -511.4, rotY: 3.212, facade: { kind: 'curtain', glassTint: 0x46586a, frameTint: 0x9aa2a8, windowWidth: 3.0, floorHeight: 3.6, litProbability: 0.35, warmth: 0.6, reflectivity: 0.85, seed: 315.11 } },
      { type: 'box', w: 20, d: 6, h: 0.5, y0: 49.5, dx: -154.1, dz: -511.4, rotY: 3.212, flat: 0xcfd2d4 },
      // 椰林大道 royal-palm rows (issue #316): the through avenue's
      // geodata centreline (tertiary, 15.5–16 m, two segments) in
      // anchor-relative coords — east end (the 小椰林道 junction) to
      // the west end (the gate-loop junction). The pts are the
      // geodata `roads` entries themselves (the rendered centreline),
      // NOT the raw OSM way nodes — an earlier draft used the way
      // nodes and sat up to 0.22 m off the rendered road. The last
      // centreline point (the loop curve's tip) is excluded: the
      // rows run the through section only. The street-tree planner
      // plants no sidewalk row here (its 18 m minimum exceeds the
      // 15.5 m bed), so the rows are registry parts. See palmRowParts
      // for the spacing/offset/height derivation; the overlay +
      // profile that set them are in palms316-evidence/esri316/.
      ...palmRowParts(
        [[-58.9, -50.9], [-105.5, -50.2], [-125.6, -49.9], [-145.1, -49.6], [-193.6, -48.8], [-257.1, -47.9], [-273.5, -47.7], [-281.6, -47.5], [-289.5, -47.4], [-292.8, -47.4], [-305.9, -47.2], [-369.6, -46.2], [-411.4, -45.6], [-428.6, -45.3], [-445.7, -45.1], [-487.7, -44.4], [-512.5, -44.1], [-531, -43.8], [-538.1, -42.9], [-543.5, -40.3], [-548.3, -37.1]],
        {
          offset: 10, spacing: 8, h: 15, hJitter: 2,
          // Drive crossings (issue #316): every place a campus drive
          // crosses a palm row, measured from the geodata roadbeds
          // (palms316-evidence/drive-gaps.mjs) as [dx, dz, r] — the
          // crossing's centre on the row line and its half-length
          // + 0.5 m margin, so no trunk ever stands in a driveway
          // mouth. North row (10): 小椰林道 at the east end, 垂葉榕道
          // mid-campus, and 8 unnamed service/residential drives.
          // South row (7): 小椰林道 at the east end and 6 unnamed
          // service drives. A drive that crosses between stations
          // still gets an exclusion (it guards any future station
          // shift), so not every exclusion skips a palm.
          exclusions: [
            [-61, -60.9, 2.5], [-106, -60.2, 2], [-144.9, -59.6, 2.9],
            [-193.7, -58.8, 4.4], [-257.1, -57.9, 2.9], [-306.2, -57.2, 2.9],
            [-369.8, -56.2, 4.5], [-411.5, -55.6, 2], [-445.9, -55.1, 1.9],
            [-487.7, -54.4, 3], [-59.9, -40.9, 1.6], [-105.1, -40.2, 2.9],
            [-145.4, -39.6, 2.9], [-257.1, -37.9, 2.9], [-305.6, -37.2, 2.9],
            [-428.5, -35.3, 2.8], [-487.6, -34.4, 2.9],
          ],
        },
      ),
      // ---- Issue #357: more NTU buildings (the campus read sparse).
      // Fitted rects from the OSM outlines (PBF scan, scan-full.json),
      // all verified 0.00 m² against the roadbeds (ntu357-evidence/
      // overlap357b.mjs). Heights are OSM building:levels x 3.6 m where
      // tagged, else estimated (EST) at 14 m for a standard 4-floor
      // department block. All boxes use the entry's prewar brick facade
      // (the user's 3D aerial shows the campus department buildings as
      // red-brick; Astro-Math is the only glass tower, already modelled).
      // Physics / Condensed Matter 物理凝態中心 (way/191354836, 14 floors):
      // two boxes — the min-area rect (90.7 x 37.3) overhung a service
      // drive at its east end by 78.5 m² (the outline only grazes it
      // by 3.6 m²), so the main block stops short and the east end is
      // a narrower strip whose north edge sits 1 m south of the drive.
      { type: 'box', w: 64, d: 38, h: 50, dx: -304.1, dz: -547.4, rotY: 3.127 },
      { type: 'box', w: 27, d: 17, h: 50, dx: -258.6, dz: -539.9, rotY: 3.127 },
      // Liberal Arts Teaching Hall 博雅教學館 (way/191358132, 4 floors):
      // the min-area rect (113.9 x 30.1) overhung a service-drive loop
      // at its west end by 237 m², so the rect is shortened 21 m on the
      // west (the main bar is the recognisable part; the loop-wrapped
      // west end is not modelled).
      { type: 'box', w: 93, d: 30.1, h: 14, dx: -282.0, dz: -225.4, rotY: 3.125 },
      // NTU Gym, old 臺大體育館 (way/1052252308; height EST 10 m).
      { type: 'box', w: 71.9, d: 40.2, h: 10, dx: -310.1, dz: -315.7, rotY: 3.129 },
      // Civil Engineering 土木系館 (way/191350725; height EST 14 m).
      { type: 'box', w: 112.6, d: 45.6, h: 14, dx: -126.4, dz: -111.6, rotY: -0.016 },
      // Chemical Engineering 化工館 (way/191350741; height EST 14 m).
      { type: 'box', w: 112.6, d: 26.7, h: 14, dx: -126.9, dz: -147.7, rotY: 3.127 },
      // Mechanical Engineering 機械系館 (way/1323358387; height EST 14 m).
      { type: 'box', w: 75.1, d: 38.3, h: 14, dx: 2.6, dz: -242.7, rotY: 3.110 },
      // Life Sciences 生命科學大樓 (way/191350734; height EST 14 m):
      // diagonal bar — the min-area rect (86.6 x 44.6) overhung two
      // drives by 294 m², so a thinner 76 x 30 m bar on the outline's
      // centreline (74% of the outline covered, 85% of the rect real).
      { type: 'box', w: 76, d: 30, h: 14, dx: -84.1, dz: 154.0, rotY: 2.764 },
      // Common Classroom 共同教學館 (way/191350727; height EST 14 m).
      { type: 'box', w: 81.2, d: 39.8, h: 14, dx: -198.4, dz: 118.0, rotY: 3.129 },
      // Freshman Teaching 新生教學館 (way/191354845; height EST 11 m).
      { type: 'box', w: 63.4, d: 16.9, h: 11, dx: -114.7, dz: -318.4, rotY: -0.017 },
      // Koo Library 辜振甫圖書館 (way/311536360, 2 floors).
      { type: 'box', w: 57.7, d: 50.9, h: 7, dx: 276.6, dz: -393.5, rotY: -3.126 },
      // Barry Lam Hall 博理館 (way/191358145; height EST 14 m):
      // shortened 63.6 -> 55 m on the east so the SE corner clears the
      // diagonal drive and the two E-W drives on its north edge.
      { type: 'box', w: 55, d: 28.2, h: 14, dx: 269.7, dz: -269.3, rotY: 3.129 },
      // International Building 國際大樓 (way/249701078, 12 floors):
      // a chevron (bent bar) — two diagonal boxes, the upper bar and
      // the lower arm; the min-area rect (74.8 x 72.8) overhung four
      // drives by 67.5 m² and only 57% of it is real building.
      { type: 'box', w: 64, d: 27, h: 43, dx: 57.5, dz: 402.1, rotY: 2.246 },
      { type: 'box', w: 68, d: 27, h: 43, dx: 63.0, dz: 439.1, rotY: 0.628 },
      // Student Activity Center 學生活動中心 (way/202164133; EST 14 m).
      { type: 'box', w: 63.2, d: 55.7, h: 14, dx: 322.6, dz: 328.8, rotY: -2.328 },
      // 2nd Teaching Building 第二教學大樓 (way/646382069; EST 14 m).
      { type: 'box', w: 80.5, d: 58.5, h: 14, dx: 141.8, dz: 522.5, rotY: -2.329 },
      // Humanities 人文館 (way/1323137034, 6 floors).
      { type: 'box', w: 86.0, d: 51.4, h: 22, dx: -541.7, dz: -102.2, rotY: -0.002 },
      // Hall No.2 二號館 (way/185260559, 3 floors).
      { type: 'box', w: 92.8, d: 45.9, h: 11, dx: -369.3, dz: 10.3, rotY: -0.012 },
      // Geology 地質系館 (way/191360824; height EST 14 m): a U-shaped
      // courtyard block — two arms (the 7.6 m gap between them is the
      // courtyard opening). The min-area rect (64.3 x 48.5) overhung a
      // diagonal drive at the SW corner and the N-S drive at the east.
      { type: 'box', w: 62, d: 15, h: 14, dx: -245.2, dz: 212.8, rotY: 0.048 },
      { type: 'box', w: 55, d: 21, h: 14, dx: -242.0, dz: 238.4, rotY: -0.024 },
      // Siliang Hall 思亮館 (way/191350735; height EST 14 m):
      // the min-area rect (113.3 x 27.2) overhung the E-W road along
      // its south edge by 258.5 m², so the depth is cut to 19.2 m and
      // the centre shifted 4 m north (the outline itself is clean).
      { type: 'box', w: 113.3, d: 19.2, h: 14, dx: -97.0, dz: -449.4, rotY: -0.016 },
      // Drunken Moon Lake 醉月湖 (relation/206483, outer ring
      // way/39220087): NOT in the geodata water layer, so it is a flat
      // water ellipse (axis-aligned; the real lake tilts 8.6° off N-S).
      // Centre and radii are the ring's bbox (latLonToTile); the
      // ellipse clears the roadbeds (the min-area rect overhung the
      // lakeside drive by 75 m²). Colour 0x2f6d96 = the geodata water.
      { type: 'cylinder', r: 48.6, rz: 85.25, h: 0.3, y0: 0.02, dx: -197.0, dz: -367.1, flat: 0x2f6d96 },
      // ---- Issue #397: more NTU buildings (the campus still read
      // sparse after #357) — the next tranche of named buildings.
      // Fitted rects from the OSM outlines (PBF scan, scan-full.json),
      // all verified 0.00 m² against the roadbeds (ntu397-evidence/
      // overlap397c.mjs). Heights are OSM building:levels x 3.6 m where
      // tagged, else estimated (EST) at 14 m for a standard 4-floor
      // department block. All boxes use the entry's prewar brick facade.
      // Mingda Hall 明達館 is NOT modelled: its OSM outline is crossed
      // diagonally by an unnamed service drive (265 m² outline overlap)
      // and no clean single-rect fit exists in the grid — it needs a
      // two-box split along the drive, a follow-up.
      // Agronomy 農藝館 (way/1052271460): the L-shaped block north of
      // the library — the min-area rect overhung the service drive at
      // its north edge by 161.5 m² (the outline itself crosses it by
      // 62.2 m²), so the rect is shifted 6 m south (71% coverage).
      { type: 'box', w: 62.3, d: 21.6, h: 14, dx: 120.6, dz: -152.9, rotY: 3.130 },
      // Institute of Oceanography 海洋研究所 (way/191360822): two wings
      // (the whole rect is only 51% real) — west + east arms.
      { type: 'box', w: 38.2, d: 19.2, h: 14, dx: -197.9, dz: -503.0, rotY: 1.560 },
      { type: 'box', w: 28.1, d: 21.3, h: 14, dx: -253.9, dz: -490.1, rotY: -1.584 },
      // Engineering Science & Ocean Engineering 工程科學及海洋工程學系館
      // (way/1052301475): a 178.7 m diagonal bar (the single rect is
      // only 44% real) — two boxes along the bar (74% outline covered,
      // 72% of the boxes real, the #357 Life Sciences precedent).
      { type: 'box', w: 94, d: 20, h: 14, dx: 273.5, dz: -20.6, rotY: -0.429 },
      { type: 'box', w: 70, d: 14, h: 14, dx: 366.6, dz: -52.1, rotY: -0.429 },
      // Agriculture Complex 農業綜合大樓 (way/191350740; EST 14 m).
      { type: 'box', w: 83.6, d: 30.9, h: 14, dx: -196.5, dz: 74.6, rotY: 3.093 },
      // Comprehensive Teaching Hall 綜合教學館 (way/575233307; EST 14 m).
      { type: 'box', w: 61.3, d: 31.5, h: 14, dx: -5.2, dz: -149.7, rotY: 0.044 },
      // General Teaching Hall 普通教學館 (way/1303517415, 5 floors).
      { type: 'box', w: 80.3, d: 22.5, h: 18, dx: -284.2, dz: -187.1, rotY: 3.124 },
      // Jingxian Building 敬賢樓 (way/191350736; EST 14 m): depth
      // trimmed 34.1 -> 33.1 m and shifted 1 m south to clear the drive.
      { type: 'box', w: 93.4, d: 33.1, h: 14, dx: -369.0, dz: 67.1, rotY: 0.000 },
      // Building 1 一號館 (way/1321851980, 3 floors).
      { type: 'box', w: 89.5, d: 24.5, h: 11, dx: -487.0, dz: 5.7, rotY: 3.126 },
      // Building 3 三號館 (way/191350726, 3 floors).
      { type: 'box', w: 91.4, d: 18.3, h: 11, dx: -368.0, dz: 42.0, rotY: -0.006 },
      // Building 4 四號館 (way/191350723; EST 14 m).
      { type: 'box', w: 86.9, d: 25.8, h: 14, dx: -192.9, dz: 0.6, rotY: 3.128 },
      // Building 5 五號館 (way/191350731, 2 floors): a U-shaped
      // courtyard block — two halves (97% outline covered, 68% real)
      // instead of the whole rect (100% covered but only 48% real).
      { type: 'box', w: 40.4, d: 16.8, h: 7, dx: -171.9, dz: 42.9, rotY: -0.015 },
      { type: 'box', w: 39.1, d: 38.1, h: 7, dx: -213.8, dz: 32.3, rotY: -1.585 },
      // Luming Hall 鹿鳴堂 (way/191358135; EST 14 m).
      { type: 'box', w: 50.3, d: 29.6, h: 14, dx: -198.1, dz: 192.7, rotY: 0.928 },
      // CS Building 資訊工程館 (way/113547891; EST 14 m): width
      // trimmed 45.4 -> 44.4 m and shifted 1 m west to clear the drive.
      { type: 'box', w: 44.4, d: 44.2, h: 14, dx: 209.0, dz: -293.1, rotY: 0.132 },
      // Psychology South Hall 心理系南館 (way/191358143; EST 14 m):
      // two arms (the whole rect is only 57% real).
      { type: 'box', w: 25.9, d: 19.4, h: 14, dx: 80.2, dz: -297.9, rotY: -0.005 },
      { type: 'box', w: 29.3, d: 20.6, h: 14, dx: 56.8, dz: -308.4, rotY: -1.585 },
      // Forestry Building 森林系館 (way/1052281786; EST 14 m).
      { type: 'box', w: 69.7, d: 23.1, h: 14, dx: -56.6, dz: -1.4, rotY: 3.131 },
      // Foreign Language Teaching Center 外語教學中心 (way/191358160;
      // EST 14 m).
      { type: 'box', w: 71.2, d: 24.3, h: 14, dx: 72.8, dz: -405.4, rotY: 0.031 },
      // Zongzhuo Zhang Hall 宗倬章館 (way/1323358386; EST 14 m).
      { type: 'box', w: 60.0, d: 24.9, h: 14, dx: 4.8, dz: -211.8, rotY: 3.132 },
      // Computer & Network Center 計算機及網路資訊中心 (way/191354841;
      // EST 14 m): shifted 1 m east to clear the drive.
      { type: 'box', w: 71.4, d: 23.2, h: 14, dx: 29.8, dz: -444.4, rotY: 0.000 },
      // Zhiwu Hall 知武館 (way/1285081104; EST 14 m).
      { type: 'box', w: 53.1, d: 19.7, h: 14, dx: 332.0, dz: -158.9, rotY: 3.114 },
      // Veterinary Medicine Hall 獸醫館 (way/191358138; EST 14 m).
      { type: 'box', w: 52.0, d: 21.7, h: 14, dx: 230.4, dz: -154.1, rotY: 3.138 },
      // Library & Information Studies 圖資系系館 (way/191350738; EST 14 m).
      { type: 'box', w: 36.1, d: 32.8, h: 14, dx: -16.9, dz: -112.1, rotY: -0.011 },
    ],
  },
  {
    // South expansion (issue #258): National Taiwan Normal University
    // Heping campus — a special site (no procedural lots inside).
    // All measurements from the PBF + Esri z18 satellite
    // (expansion-south-evidence/ntu-shida-measurements.md). The site
    // rect is ring 1 of relation/5671455 (the west/central block,
    // 360 x 209 m centred on tile (-3871, 808)), which overlaps
    // ~100% of the ground's largest-piece bbox, so the whole ground
    // (all 7 pieces) is suppressed as a registry campus; the parts
    // below cover rings 0–2. The field is a plain grass soccer pitch
    // — NO running track exists on this campus (campusStats
    // hasTrack False), so no trackCapsuleParts. The campus grid is
    // rotated ~5–10° off cardinal; the rotY values are kept as
    // measured, not snapped. 和平大苑 (levels=40) is EXCLUDED — the
    // tag looks wrong for this campus (verify before use).
    // NTNU Gongguan gets NO entry: only a 49 m sliver is in-tile
    // and no campus buildings lie in it.
    id: 'ntnu-heping-campus', name: 'National Taiwan Normal University', nameZh: '國立臺灣師範大學',
    lat: 25.02572, lon: 121.52661, realHeight: 30, color: 0xd9d2c4, estimated: true,
    site: { w: 360, d: 209, dx: 0, dz: 0 },
    facade: { kind: 'prewar', stoneColor: 0xd9d2c4, trimColor: 0xb3aa97, windowGlassColor: 0x2e3a46, windowWidth: 2.8, floorHeight: 3.6, litProbability: 0.25, warmth: 0.55, seed: 258.12 },
    parts: [
      // 行政大樓 (Admin), 體育館 (Gym), 博愛大樓 (10 floors),
      // 師大圖書館 (Library), 游泳館 (Pool, 2 floors) — PBF rects.
      // Admin shrunk 108.7 -> 100 m so its east edge clears the
      // service drive (the min-area rect overhung it).
      { type: 'box', w: 100, d: 26.6, h: 15, dx: 92.6, dz: -25.2, rotY: 0.081 },
      { type: 'box', w: 66.6, d: 44.8, h: 12, dx: -5.9, dz: -16.3, rotY: -3.056 },
      { type: 'box', w: 66.3, d: 37.7, h: 30, dx: 192.9, dz: -195.3, rotY: -2.975 },
      { type: 'box', w: 45.7, d: 39.4, h: 15, dx: 184.4, dz: -145.5, rotY: -2.976 },
      { type: 'box', w: 60.4, d: 42, h: 8, dx: -34.1, dz: 63.3, rotY: -3.062 },
      // Sports field 運動場 (way/202262798, sport=soccer, grass):
      // a flat green slab, N-S, tilted ~5°. No track around it.
      { type: 'box', w: 152.9, d: 72.1, h: 0.25, y0: 0.02, dx: -108.6, dz: -8.9, rotY: -1.486, flat: 0x4e7d32 },
      // 勤大樓 (10 floors). The dorms 男一舍 / 女一舍 and 樂智樓 —
      // fitted rects (issue #315): their min-area rects overhung
      // the service drives (lezhi 209 m², dorms 191–237 m²), so
      // each is modelled from its actual OSM outline, all boxes
      // verified 0.00 m² against the roadbeds. The dorms are
      // U-shaped courtyard blocks: north + south wings, the web
      // between the courtyard and the outer face, and a low
      // central block in the courtyard (h 8 m, estimated — the
      // courtyard block's height is not tagged). 樂智樓 is an
      // L (top bar + east bar); its OSM way's closing edge is a
      // diagonal across the courtyard, but the way's own vertices
      // give the top bar a straight south face, confirmed by the
      // satellite — so the top bar is modelled as a full rectangle.
      // Heights 22 m = 6 floors x 3.6 m (permit: 6 floors, both
      // dorms), 樂智樓 11 m = 3 floors x 3.6 m (OSM levels=3).
      // All use the campus prewar facade (cream — matches the
      // white/cream roofs in the satellite).
      { type: 'box', w: 86, d: 15, h: 30, dx: 43.3, dz: 83.3, rotY: -3.067 },
      // 樂智樓 (Union Building II, way/202262794, 3 floors): L-shape.
      { type: 'box', w: 39.7, d: 9.8, h: 11, dx: 171.0, dz: -36.3, rotY: -1.492 },
      { type: 'box', w: 9.4, d: 30.4, h: 11, dx: 159.5, dz: -62.3, rotY: -1.492 },
      // 男一舍 (Residence Hall A, way/604255427, 6 floors): courtyard
      // opens west; the service drive grazes its west face (24 m²)
      // and south edge (18 m²), so the wings inset ~2 m there.
      { type: 'box', w: 56.5, d: 15.1, h: 22, dx: 232.2, dz: -35.9, rotY: -3.055 },
      { type: 'box', w: 56.5, d: 13.7, h: 22, dx: 229.5, dz: -4.8, rotY: -3.055 },
      { type: 'box', w: 16.9, d: 14.6, h: 22, dx: 222.5, dz: -20.8, rotY: -3.055 },
      { type: 'box', w: 6.2, d: 7.6, h: 8, dx: 235.0, dz: -19.5, rotY: -3.055 },
      // 女一舍 (Residence Hall B, way/604255424, 6 floors): courtyard
      // opens east; the service drive grazes its east strip (27 m²)
      // and south edge (13 m²), so the wings inset ~1.5 m there.
      { type: 'box', w: 57.1, d: 15.2, h: 22, dx: 225.6, dz: 52.4, rotY: 0.090 },
      { type: 'box', w: 57.1, d: 14, h: 22, dx: 228.4, dz: 21.6, rotY: 0.090 },
      { type: 'box', w: 16.9, d: 14.4, h: 22, dx: 217.4, dz: 35.8, rotY: 0.090 },
      { type: 'box', w: 6.2, d: 7.5, h: 8, dx: 229.9, dz: 36.8, rotY: 0.090 },
    ],
  },
  {
    // Batch 8 (issues #149 + #186): the National Palace Museum on
    // its terraced hillfoot in Waishuangxi — the palace-style main
    // hall (第一展覽區/正館, OSM way 203799171: a ~140 x ~120 m
    // outline incl. terrace, building levels 4) with cream walls
    // and pale-green glazed-tile roofs, the administration pair
    // west of the ceremonial axis, the white marble 天下為公
    // pailou at the plaza, and the glass restaurant block
    // south-east. Composition measured from the OSM ways and the
    // user's aerial (npm-evidence/npm-user-photo.png; Esri
    // satellite agrees): the hall runs E-W at the grounds' north,
    // its forecourt terrace opens south to the 華表大道 — OSM's
    // named pedestrian axis, which leaves the forecourt steps at
    // (25.10143, 121.54895) and runs SSW to (25.10027, 121.54953),
    // ~65 m EAST of the hall centreline; the pailou (way
    // 1167548671) stands mid-avenue at (25.10084, 121.54940),
    // the 華表 pair below the steps. 文會堂 (way 226936389) is
    // the annex west of the hall. 研究大樓 (way 226936384,
    // height 16) is a diamond-plan
    // slab (rotY 45°) west of the axis; 第二展覽區 (way 226936385,
    // height 16) is the big green-roofed block at the grounds'
    // south-west (its OSM outline wraps a courtyard; modelled as
    // its west mass). The grounds themselves are a special site
    // (TAIPEI_GEO.npmSite, PR1 of #186): no procedural lots
    // anywhere in this entry's field. No published overall height
    // exists for the hall — 27.5 m is FORM-DERIVED (estimated:
    // true): podium 6 + 4-floor walls 13 + main hip roof 6.5,
    // with the raised central tier (box 4 + ridge 4.5) setting
    // the apex, proportions read off the user's aerial. The
    // hall's ~1.5° plan tilt and the two small 華表 pillars
    // flanking the avenue (r ~1 m at this scale) are recorded
    // simplifications: the avenue pillars ARE modelled; the
    // tilt is not (ridge parts cannot rotate).
    id: 'national-palace-museum', name: 'National Palace Museum', nameZh: '國立故宮博物院',
    lat: 25.10219, lon: 121.54859, realHeight: 27.5, color: 0xe7dec5, estimated: true,
    site: { w: 220, d: 190, dx: 0, dz: 45 },
    plaza: { w: 110, d: 300, dx: 45, dz: 210 },
    facade: { kind: 'prewar', stoneColor: 0xe8dfc6, trimColor: 0x9a8f74, windowGlassColor: 0x2c3844, windowWidth: 2.2, floorHeight: 3.3, litProbability: 0.22, warmth: 0.6, seed: 149.11 },
    parts: [
      // Terraced podium (two stone tiers) hugging the hall — the
      // grounds' service drives loop around it on every side
      // (issue-#42 audit, measured at the gate).
      { type: 'box', w: 122, d: 68, h: 3, dx: -4, dz: 1, flat: 0xcfc9bb },
      { type: 'box', w: 114, d: 62, h: 3, y0: 3, dx: -4, dz: 1, flat: 0xd8d3c4 },
      // Main hall: cream block + pale-green hip roof (ridge at the
      // origin = hall centre), raised central tier, end pavilions.
      // Issue #231 (detail pass): the tier steps read as one flat
      // green slab from the air — both ridges shared flat 0x55806a
      // and sat flush, so the raised centre and corner pavilions
      // were low-contrast. The separation is now built, not painted:
      // a dark eave shadow slab under each roof, a deeper green for
      // the raised central roof, and a lighter ridge cap along each
      // ridge. Footprint, heights and placement unchanged (apex
      // stays 27.5 m; the central cap tops out exactly at 27.5).
      { type: 'box', w: 132, d: 36, h: 13, y0: 6 },
      { type: 'box', w: 138, d: 42, h: 0.7, y0: 18.6, flat: 0x3d5c46 },
      { type: 'ridge', w: 136, d: 40, h: 0, ridgeH: 6.5, y0: 19, flat: 0x55806a },
      { type: 'box', w: 68, d: 2, h: 0.5, y0: 25.2, flat: 0x6f9a7e },
      { type: 'box', w: 46, d: 24, h: 4, y0: 19 },
      { type: 'box', w: 52, d: 29, h: 0.7, y0: 22.6, flat: 0x3d5c46 },
      { type: 'ridge', w: 50, d: 27, h: 0, ridgeH: 4.5, y0: 23, flat: 0x4a7a63 },
      { type: 'box', w: 25, d: 2, h: 0.5, y0: 27.0, flat: 0x6f9a7e },
      { type: 'box', w: 14, d: 14, h: 3.5, y0: 19, dx: -52 },
      { type: 'box', w: 14, d: 14, h: 3.5, y0: 19, dx: 52 },
      { type: 'box', w: 17.5, d: 17.5, h: 0.5, y0: 22.2, dx: -52, flat: 0x3d5c46 },
      { type: 'box', w: 17.5, d: 17.5, h: 0.5, y0: 22.2, dx: 52, flat: 0x3d5c46 },
      { type: 'box', w: 16.5, d: 16.5, h: 1.1, y0: 22.5, dx: -52, flat: 0x4a7a63 },
      { type: 'box', w: 16.5, d: 16.5, h: 1.1, y0: 22.5, dx: 52, flat: 0x4a7a63 },
      // The forecourt terrace floor on the podium's south face.
      { type: 'box', w: 112, d: 16, h: 1.2, y0: 6, dz: 25, flat: 0xd8d3c4 },
      // 文會堂 (OSM way 226936389): the annex west of the hall —
      // modelled as its north mass; the service lane bends
      // through the south of its OSM outline (a courtyard side).
      { type: 'box', w: 48, d: 30, h: 13, dx: -34, dz: 48 },
      { type: 'box', w: 50, d: 32, h: 1.3, y0: 13, dx: -34, dz: 47, flat: 0x4a7a63 },
      // Forecourt stair terraces descending to the 華表大道 head
      // (the avenue leaves the steps at (25.10143, 121.54895),
      // dx +36 — the stairs centre on it, audited clear of the
      // steps roadbeds).
      { type: 'box', w: 34, d: 10, h: 4, dx: 50, dz: 92, flat: 0xd8d3c4 },
      { type: 'box', w: 34, d: 10, h: 2, dx: 50, dz: 102, flat: 0xcfc9bb },
      // The twin 華表 pillars flanking the avenue below the steps.
      { type: 'cylinder', r: 1.0, h: 9.5, dx: 24, dz: 112, flat: 0xf2efe6 },
      { type: 'cylinder', r: 1.0, h: 9.5, dx: 52, dz: 112, flat: 0xf2efe6 },
      // 天下為公 pailou mid-avenue (OSM way 1167548671:
      // 25.10082–25.10086 x 121.54926–121.54953, a 27 m span) —
      // four white marble posts, two lintels, green rooflets.
      { type: 'box', w: 1.7, d: 1.7, h: 8.5, dx: 73, dz: 150, flat: 0xf2efe6 },
      { type: 'box', w: 1.7, d: 1.7, h: 8.5, dx: 82, dz: 150, flat: 0xf2efe6 },
      { type: 'box', w: 1.7, d: 1.7, h: 8.5, dx: 91, dz: 150, flat: 0xf2efe6 },
      { type: 'box', w: 1.7, d: 1.7, h: 8.5, dx: 100, dz: 150, flat: 0xf2efe6 },
      { type: 'box', w: 31, d: 2.4, h: 1.6, y0: 7.0, dx: 86.5, dz: 150, flat: 0xf2efe6 },
      { type: 'box', w: 33, d: 4.6, h: 0.7, y0: 8.55, dx: 86.5, dz: 150, flat: 0x4a7a63 },
      { type: 'box', w: 23, d: 2.2, h: 1.2, y0: 8.6, dx: 86.5, dz: 150, flat: 0xf2efe6 },
      { type: 'box', w: 25, d: 4.2, h: 0.7, y0: 9.75, dx: 86.5, dz: 150, flat: 0x4a7a63 },
      // 研究大樓: the diamond-plan administration slab, h 16
      // (OSM). A single service loop wraps its island on all
      // sides and the OSM outline's own corners graze that
      // loop's roadbed, so the slab is modelled at 25 m square
      // (real plan ~52 m sides incl. apron) — the largest
      // diamond the loop admits inside the audit tolerance.
      { type: 'box', w: 25, d: 25, h: 16, dx: -23, dz: 143, rotY: Math.PI / 4 },
      { type: 'box', w: 25, d: 25, h: 1.4, y0: 16, dx: -23, dz: 143, rotY: Math.PI / 4, flat: 0x4a7a63 },
      { type: 'box', w: 14, d: 14, h: 2.6, y0: 17.4, dx: -23, dz: 143, rotY: Math.PI / 4 },
      { type: 'box', w: 17, d: 17, h: 1.1, y0: 20, dx: -23, dz: 143, rotY: Math.PI / 4, flat: 0x4a7a63 },
      // 第二展覽區: the big green-roofed block, grounds SW, h 16
      // (OSM), kept east of the 113巷35弄 lane on its west flank.
      { type: 'box', w: 48, d: 72, h: 16, dx: -6, dz: 245 },
      { type: 'box', w: 48, d: 68, h: 1.6, y0: 16, dx: -6, dz: 245, flat: 0x55806a },
      { type: 'box', w: 30, d: 34, h: 3, y0: 17.6, dx: -6, dz: 245 },
      { type: 'box', w: 34, d: 38, h: 1.2, y0: 20.6, dx: -6, dz: 245, flat: 0x4a7a63 },
      // The glass restaurant block south-east of the hall among
      // the Zhishan Garden trees (plot = OSM way 226936387),
      // turned to the garden drive that loops its east side.
      { type: 'box', w: 48, d: 26, h: 12, dx: 130, dz: 186, rotY: -0.85, facade: { kind: 'curtain', glassTint: 0x6d8a94, frameTint: 0xb9bcbe, windowWidth: 3.4, floorHeight: 3.6, litProbability: 0.3, warmth: 0.55, reflectivity: 0.7, seed: 149.12 } },
    ],
  },
  {
    // Batch 8 (issue #186): Miramar Entertainment Park, Dazhi —
    // the mall and its Ferris wheel (OSM node 5121602758,
    // tourism=attraction), the registry origin AT the wheel on
    // the mall's south front. Published (zh.wikipedia,
    // 美麗華百樂園): the wheel's total height is 100 m with 48
    // cabins, boarding at the 5F roof plaza; the commonly
    // published wheel diameter is 70 m — modelled as y0 30
    // (roofline) + 70 = apex 100. Massing measured from OSM
    // way 155816458 (the mall building proper: dx -109..+56,
    // dz -98..+13 rel. the wheel) and way 1191618576 (the wider
    // complex incl. the north annex): main glass slab, the
    // curved drum at its NW, the taller IMAX east wing, and the
    // low annex north of 植福路 (which the complex bridges —
    // the roadbed runs between the two masses, audited). The
    // separate parking structure west of 敬業三路 is not
    // modelled. The wheel's ground contact is the pylon pair +
    // crossbeam (plain boxes, audited); the 'wheel' part itself
    // is airborne mass (rim/spokes/cabins) outside the audit's
    // vocabulary by design.
    id: 'miramar-entertainment-park', name: 'Miramar Entertainment Park', nameZh: '美麗華百樂園',
    lat: 25.08290, lon: 121.55772, realHeight: 100, color: 0x7fa3ad,
    site: { w: 230, d: 215, dx: -28, dz: -80 },
    facade: { kind: 'curtain', glassTint: 0x51707c, frameTint: 0xa8b0ae, windowWidth: 3.4, floorHeight: 3.8, litProbability: 0.36, warmth: 0.55, reflectivity: 0.8, seed: 186.21 },
    sign: { text: 'MIRAMAR', w: 46, h: 6.5, y: 25, dx: -24, dz: -1.2, bg: '#1d2a30', fg: '#e8f0ee', accent: '#c8372d' },
    parts: [
      // Issue #363: the main block and the round drum float up to
      // 2.0 / 1.7 m above the ground at their downhill corners
      // (drape 5.02 / 5.28 m under them, lift 6.99) — plinth both to
      // the lowest ground under their footprints; the tops stay 32.
      { type: 'box', w: 150, d: 92, h: 34, y0: -2, dx: -24, dz: -48 },
      { type: 'cylinder', r: 26, h: 33.7, y0: -1.7, dx: -78, dz: -70 },
      { type: 'box', w: 62, d: 40, h: 38, dx: 28, dz: -84, facade: { kind: 'curtain', glassTint: 0x3d5a66, frameTint: 0x9aa39f, windowWidth: 3.4, floorHeight: 3.8, litProbability: 0.3, warmth: 0.5, reflectivity: 0.8, seed: 186.22 } },
      { type: 'box', w: 120, d: 36, h: 20, dx: -10, dz: -138, flat: 0x8d9296 },
      // Boarding-plaza deck + the wheel's portal frame.
      { type: 'box', w: 36, d: 12, h: 2, y0: 29, dz: 2, flat: 0xd8d5cc },
      { type: 'box', w: 3.4, d: 3.4, h: 35, y0: 30, dx: -13.5, flat: 0xe9e7e0 },
      { type: 'box', w: 3.4, d: 3.4, h: 35, y0: 30, dx: 13.5, flat: 0xe9e7e0 },
      { type: 'box', w: 30.4, d: 3.4, h: 3.2, y0: 61.8, flat: 0xe9e7e0 },
      { type: 'wheel', y0: 30, h: 70, flat: 0xe9e7e0, cabinFlat: 0xc8ccd2 },
    ],
  },
  {
    // --- National Taiwan Museum (issue #257) ---
    // The main hall in 228 Peace Memorial Park: Greek Revival /
    // neoclassical, built 1913-1915 (architects Ichiro Nomura and
    // Eiichi Araki), pale stone, Doric hexastyle portico facing
    // north toward Xiangyang Rd, central dome 30 m, raised base
    // with wide front steps. Footprint is the OSM building outline
    // (way 1050624691, 91.0 x 32.1 m, axis-aligned): end pavilions
    // and wings at the outline's jogs, central hall with a rear
    // projection to the outline's south edge, portico + terrace
    // projecting north of the wall line as in the reference photos
    // (the OSM outline simplifies the colonnade). The dome centre
    // sits ~1/3 of the depth from the north edge, as the satellite
    // view shows. The frieze carries 7 abstract glyph blocks for
    // 國立臺灣博物館 (never real characters, per the sign rule).
    // The pediment triangle is stepped boxes — the ridge primitive
    // gables east/west and cannot face the triangle north.
    // site/plaza keep the building, terrace, steps and forecourt
    // clear of procedural lots (the park exclusion already leaves
    // the area lot-free; the rects pin that). farParts is the
    // simplified far massing for the #255-style LOD swap.
    id: 'national-taiwan-museum', name: 'National Taiwan Museum', nameZh: '國立臺灣博物館',
    lat: 25.042767, lon: 121.515052, realHeight: 30, color: 0xd6cfbc,
    site: { w: 94, d: 42, dx: -0.9, dz: -1.6 },
    plaza: { w: 64, d: 36, dx: -0.9, dz: -34 },
    facade: { kind: 'prewar', stoneColor: 0xd6cfbc, trimColor: 0xb3a98f, windowGlassColor: 0x2c3540, windowWidth: 2.6, floorHeight: 4.4, litProbability: 0.25, warmth: 0.6, seed: 57.40 },
    sign: { glyphs: 7, w: 16, h: 2.5, y: 14.1, dx: -0.8, dz: -22.2, rotY: Math.PI, bg: '#d3ccb8', fg: '#a8892f' },
    parts: [
      // Raised terrace under the whole building + portico.
      { type: 'box', w: 88, d: 36, h: 1.6, dx: -0.9, dz: -3.6, flat: 0xb9b4a6 },
      // West end pavilion / wing (outline jogs, west side).
      { type: 'box', w: 13.9, d: 17.9, h: 16, dx: -39.4, dz: -0.8 },
      { type: 'box', w: 20, d: 18.5, h: 13.5, dx: -22.4, dz: 0.9 },
      // East wing / end pavilion (the east wing is shallower, per the outline).
      { type: 'box', w: 20, d: 16, h: 13.5, dx: 20.9, dz: 0.9 },
      { type: 'box', w: 13.5, d: 15.3, h: 16, dx: 37.85, dz: -1.9 },
      // Central hall + rear projection to the outline's south edge.
      { type: 'box', w: 23.3, d: 27, h: 18.5, dx: -0.8, dz: -2 },
      { type: 'box', w: 19.4, d: 5, h: 15, dx: -0.8, dz: 11.5 },
      // Dark flat roof caps, as the satellite view shows.
      { type: 'box', w: 14.3, d: 18.3, h: 0.4, y0: 16, dx: -39.4, dz: -0.8, flat: 0x6f7377 },
      { type: 'box', w: 20.4, d: 18.9, h: 0.4, y0: 13.5, dx: -22.4, dz: 0.9, flat: 0x6f7377 },
      { type: 'box', w: 20.4, d: 16.4, h: 0.4, y0: 13.5, dx: 20.9, dz: 0.9, flat: 0x6f7377 },
      { type: 'box', w: 13.9, d: 15.7, h: 0.4, y0: 16, dx: 37.85, dz: -1.9, flat: 0x6f7377 },
      { type: 'box', w: 23.7, d: 27.4, h: 0.4, y0: 18.5, dx: -0.8, dz: -2, flat: 0x6f7377 },
      // Attic block, drum, dome (30 m) and finial.
      { type: 'box', w: 20, d: 16, h: 3.5, y0: 18.5, dx: -0.8, dz: -6 },
      { type: 'cylinder', r: 8.5, h: 4.5, y0: 19, dx: -0.8, dz: -5.2, flat: 0xd6cfbc },
      { type: 'dome', rx: 9, rz: 9, h: 6.5, y0: 23.5, dx: -0.8, dz: -5.2, flat: { color: 0x66816f, roughness: 0.45, metalness: 0.35 } },
      // Hexastyle Doric portico: 6 columns, entablature, stepped pediment.
      // The entablature is deepened to 2.6 m so the frieze band (the
      // pinned 2.5 m sign floor in landmark-facades) fits its face.
      { type: 'cylinder', r: 0.75, h: 11.2, y0: 1.6, dx: -10.4, dz: -20.5, flat: 0xe3ddcc },
      { type: 'cylinder', r: 0.75, h: 11.2, y0: 1.6, dx: -6.6, dz: -20.5, flat: 0xe3ddcc },
      { type: 'cylinder', r: 0.75, h: 11.2, y0: 1.6, dx: -2.8, dz: -20.5, flat: 0xe3ddcc },
      { type: 'cylinder', r: 0.75, h: 11.2, y0: 1.6, dx: 1.2, dz: -20.5, flat: 0xe3ddcc },
      { type: 'cylinder', r: 0.75, h: 11.2, y0: 1.6, dx: 5, dz: -20.5, flat: 0xe3ddcc },
      { type: 'cylinder', r: 0.75, h: 11.2, y0: 1.6, dx: 8.8, dz: -20.5, flat: 0xe3ddcc },
      { type: 'box', w: 27, d: 7, h: 2.6, y0: 12.8, dx: -0.8, dz: -18.5 },
      { type: 'box', w: 27, d: 7, h: 1.2, y0: 15.4, dx: -0.8, dz: -18.5 },
      { type: 'box', w: 19, d: 7, h: 1.2, y0: 16.6, dx: -0.8, dz: -18.5 },
      { type: 'box', w: 11, d: 7, h: 1.2, y0: 17.8, dx: -0.8, dz: -18.5 },
      // Wide front steps descending north from the terrace.
      { type: 'box', w: 28, d: 2, h: 0.55, y0: 1.05, dx: -0.8, dz: -20.6, flat: 0xb9b4a6 },
      { type: 'box', w: 30, d: 2, h: 0.55, y0: 0.5, dx: -0.8, dz: -22.1, flat: 0xb9b4a6 },
      { type: 'box', w: 32, d: 2, h: 0.5, y0: 0, dx: -0.8, dz: -23.6, flat: 0xb9b4a6 },
    ],
    // Issue #257: simplified far massing — flat materials only, no
    // sign, no columns or steps. Stays visible at any distance
    // (the #240 rule for specials).
    farParts: [
      { type: 'box', w: 88, d: 34, h: 14, dx: -0.9, dz: -2.6 },
      { type: 'box', w: 23.3, d: 27, h: 18.5, dx: -0.8, dz: -2 },
      { type: 'cylinder', r: 8.5, h: 4.5, y0: 19, dx: -0.8, dz: -5.2 },
      { type: 'dome', rx: 9, rz: 9, h: 6.5, y0: 23.5, dx: -0.8, dz: -5.2, flat: { color: 0x66816f, roughness: 0.45, metalness: 0.35 } },
    ],
  },
];

// Songshan Airport site structures (issue #135): the terminal
// complex on the airfield's south edge. These are SITE
// buildings, not registry landmarks — no map pins, no search
// names (taipeiLandmarkStructures reads LANDMARK_STRUCTURES
// only) — resolved through the same resolveLandmark massing
// path and returned on the plan as siteStructures; boot renders
// them with the landmark renderer. They live INSIDE the #134
// aerodrome site, where the planner's airfield rule already
// drops every procedural lot; their site rects join the
// exclusions as well, so the footprints stay clear even at the
// site's edge. Footprints segmented from the OSM terminal
// outlines (taiwan.osm.pbf 2026-10-23): way 549458178 is one
// merged outline for the whole complex (T2 + link + T1), way
// 498435030 the T2 outline, way 269541734 the observation
// deck block airside of T2. Heights are storey-based estimates
// (estimated: true — no published metric height): T1 works
// over 3-4 floors (arrivals 2F / departures 3F per the
// airport's own guidance), T2 is 3 floors with the public
// observation deck on its roof (opened 2011-11-09), so
// 16 m / 13 m + thin roof slabs reading the real buildings'
// long curved roofline as a flat cap. The outline's gate-pier
// teeth along T1's airside edge are below this scale and are
// not modelled.
const AIRPORT_TERMINAL_FACADE = { kind: 'curtain', glassTint: 0x8ea6b5, frameTint: 0xe9e7e0, windowWidth: 3.6, floorHeight: 4.2, litProbability: 0.3, warmth: 0.45, reflectivity: 0.55, seed: 135.4 };
const AIRPORT_SITE_STRUCTURES = [
  {
    id: 'songshan-terminal-t1-west', name: 'Songshan Airport Terminal 1 (west)', nameZh: '松山機場第一航廈',
    lat: 25.063942, lon: 121.551945, realHeight: 17.6, color: 0xd9d5c9, estimated: true,
    site: { w: 243, d: 83, dx: 0, dz: 0 },
    facade: AIRPORT_TERMINAL_FACADE,
    parts: [
      { type: 'box', w: 235, d: 75, h: 16 },
      { type: 'box', w: 241, d: 81, h: 1.6, y0: 16, flat: 0xcfd0cc },
    ],
  },
  {
    id: 'songshan-terminal-t1-east', name: 'Songshan Airport Terminal 1 (east)', nameZh: '松山機場第一航廈',
    lat: 25.064253, lon: 121.553728, realHeight: 17.6, color: 0xd9d5c9, estimated: true,
    site: { w: 133, d: 49, dx: 0, dz: 0 },
    facade: AIRPORT_TERMINAL_FACADE,
    parts: [
      { type: 'box', w: 125, d: 41, h: 16 },
      { type: 'box', w: 131, d: 47, h: 1.6, y0: 16, flat: 0xcfd0cc },
    ],
  },
  {
    id: 'songshan-terminal-t2', name: 'Songshan Airport Terminal 2', nameZh: '松山機場第二航廈',
    lat: 25.063932, lon: 121.550173, realHeight: 14.4, color: 0xd9d5c9, estimated: true,
    site: { w: 130, d: 80, dx: 0, dz: 0 },
    facade: AIRPORT_TERMINAL_FACADE,
    parts: [
      { type: 'box', w: 122, d: 72, h: 13 },
      { type: 'box', w: 128, d: 78, h: 1.4, y0: 13, flat: 0xcfd0cc },
    ],
  },
  {
    id: 'songshan-observation-deck', name: 'Songshan Airport Observation Deck', nameZh: '松山機場觀景台',
    lat: 25.06446, lon: 121.550407, realHeight: 10, color: 0xd9d5c9, estimated: true,
    site: { w: 98, d: 29, dx: 0, dz: 0 },
    facade: AIRPORT_TERMINAL_FACADE,
    parts: [
      { type: 'box', w: 90, d: 21, h: 9 },
      { type: 'box', w: 96, d: 27, h: 1, y0: 9, flat: 0xd8d5cc },
    ],
  },

];

// Resolve a structure definition into plan data: true tile-frame
// position, exclusion rectangles, and the distance a "how far is it"
// answer needs. Pure data, like the rest of the planner.
function resolveLandmark(def, originLatLon) {
  const [x, z] = latLonToTile(def.lat, def.lon, originLatLon);
  const rect = (r) => ({
    minX: Math.round((x + (r.dx || 0) - r.w / 2) * 10) / 10,
    maxX: Math.round((x + (r.dx || 0) + r.w / 2) * 10) / 10,
    minZ: Math.round((z + (r.dz || 0) - r.d / 2) * 10) / 10,
    maxZ: Math.round((z + (r.dz || 0) + r.d / 2) * 10) / 10,
  });
  const site = rect(def.site);
  const openGround = def.plaza ? rect(def.plaza) : null;
  return {
    id: def.id, name: def.name, nameZh: def.nameZh,
    x, z, lat: def.lat, lon: def.lon,
    realHeight: def.realHeight, height: def.realHeight,
    estimated: !!def.estimated,
    distFromOrigin: Math.round(Math.hypot(x, z)),
    color: def.color, site, openGround,
    sites: openGround ? [site, openGround] : [site],
    parts: def.parts,
    // Issue #257: simplified far massing for the LOD swap (null
    // for entries without one).
    // Issue #255: the simplified far massing (farParts), pure
    // registry data like parts — the builder swaps to it past
    // the LOD distance. Structures without farParts render
    // their full parts at every distance, as before.
    farParts: def.farParts || null,
    // Issue #57: the structure's facade treatment + optional sign,
    // pure registry data (the builders turn them into materials).
    facade: def.facade || null,
    sign: def.sign || null,
  };
}

// The registry resolved to plain marker data — the single source the
// in-game map's landmark layer reads (js/taipei-tile.js assembles the
// tile's landmark list from this plus Taipei 101 itself), so a
// structure is added in exactly one place and the map can never drift
// from the buildings that actually render.
export function taipeiLandmarkStructures(geodata) {
  const originLatLon = (geodata.frame && geodata.frame.originLatLon) || [25.033, 121.565];
  return LANDMARK_STRUCTURES.map((def) => {
    const r = resolveLandmark(def, originLatLon);
    return { id: r.id, name: r.name, nameZh: r.nameZh, x: r.x, z: r.z, height: r.realHeight, estimated: r.estimated };
  });
}

// ---- Per-block lot orientation (issue #62) ----
//
// Taipei is not one grid: the station district, Xinyi and the
// diagonal corridors all sit at different angles, and an
// axis-aligned lot grid reads wrong on every street that runs at an
// angle. Each block therefore takes a dominant angle from the
// carriageways that front it: roadbed centreline segments are
// clipped to the block's bbox grown by FRONTAGE_REACH_M (a wide
// boulevard's centreline sits that far from the land it fronts) and
// their directions accumulated at 4θ — the modulo-90° resultant, so
// the two directions of one street grid reinforce instead of
// cancelling — weighted by clipped length. The resultant is the
// block's angle only when it is both strong (coherence =
// |resultant| / total weight ≥ ORIENT_MIN_COHERENCE; a block
// fronting two grids at once has no single dominant angle) and
// actually angled (deviation from the tile axes > ORIENT_EPS_RAD;
// Taipei's true grids measure within ~3° of the axes and keep the
// axis grid, so those blocks plan byte-identically to pre-#62).
// The turned grid is laid over the same inset bbox in the block's
// frame, and the planner re-tests every exclusion on the lot's TRUE
// rotated footprint (below), so rotation never weakens an invariant
// the axis plan carries.
const FRONTAGE_REACH_M = 18;
const ORIENT_EPS_RAD = (3 * Math.PI) / 180;
const ORIENT_MIN_COHERENCE = 0.5;
const FRONTAGE_CELL = 96;

export function buildFrontageIndex(entries) {
  const grid = new Map();
  const key = (gx, gz) => gx * 100003 + gz;
  for (const e of entries) {
    const pts = e.pts || [];
    for (let i = 0; i + 3 < pts.length; i += 2) {
      const ax = pts[i], az = pts[i + 1], bx = pts[i + 2], bz = pts[i + 3];
      const len = Math.hypot(bx - ax, bz - az);
      if (len < 0.01) continue;
      const phi4 = 4 * Math.atan2(bz - az, bx - ax);
      const s = { ax, az, bx, bz, len, c4: Math.cos(phi4), s4: Math.sin(phi4) };
      const gx0 = Math.floor(Math.min(ax, bx) / FRONTAGE_CELL), gx1 = Math.floor(Math.max(ax, bx) / FRONTAGE_CELL);
      const gz0 = Math.floor(Math.min(az, bz) / FRONTAGE_CELL), gz1 = Math.floor(Math.max(az, bz) / FRONTAGE_CELL);
      for (let gx = gx0; gx <= gx1; gx++) for (let gz = gz0; gz <= gz1; gz++) {
        const k = key(gx, gz);
        let bucket = grid.get(k);
        if (!bucket) grid.set(k, bucket = []);
        bucket.push(s);
      }
    }
  }
  return { grid, key };
}

// Length of the part of segment a→b inside an axis rect (Liang–Barsky).
function clippedSegLen(ax, az, bx, bz, minX, maxX, minZ, maxZ) {
  const dx = bx - ax, dz = bz - az;
  let t0 = 0, t1 = 1;
  const p = [-dx, dx, -dz, dz], q = [ax - minX, maxX - ax, az - minZ, maxZ - az];
  for (let i = 0; i < 4; i++) {
    if (p[i] === 0) { if (q[i] < 0) return 0; continue; }
    const r = q[i] / p[i];
    if (p[i] < 0) { if (r > t1) return 0; if (r > t0) t0 = r; }
    else { if (r < t0) return 0; if (r < t1) t1 = r; }
  }
  return Math.max(0, t1 - t0) * Math.hypot(dx, dz);
}

// The block's frontage angle in radians, or 0 to keep the axis grid
// (no frontage found, no dominant direction, or within the epsilon
// of the tile axes).
export function blockOrientation(index, block) {
  const minX = block.bbox.minX - FRONTAGE_REACH_M, maxX = block.bbox.maxX + FRONTAGE_REACH_M;
  const minZ = block.bbox.minZ - FRONTAGE_REACH_M, maxZ = block.bbox.maxZ + FRONTAGE_REACH_M;
  const seen = new Set();
  let sx = 0, sy = 0, wsum = 0;
  const segs = [];
  const gx0 = Math.floor(minX / FRONTAGE_CELL), gx1 = Math.floor(maxX / FRONTAGE_CELL);
  const gz0 = Math.floor(minZ / FRONTAGE_CELL), gz1 = Math.floor(maxZ / FRONTAGE_CELL);
  for (let gx = gx0; gx <= gx1; gx++) for (let gz = gz0; gz <= gz1; gz++) {
    const bucket = index.grid.get(index.key(gx, gz));
    if (!bucket) continue;
    for (const s of bucket) {
      if (seen.has(s)) continue;
      seen.add(s);
      const w = clippedSegLen(s.ax, s.az, s.bx, s.bz, minX, maxX, minZ, maxZ);
      if (w <= 0) continue;
      sx += w * s.c4;
      sy += w * s.s4;
      wsum += w;
      segs.push({ w, c4: s.c4, s4: s.s4, phi: Math.atan2(s.bz - s.az, s.bx - s.ax) });
    }
  }
  if (!wsum) return 0;
  if (Math.hypot(sx, sy) / wsum < ORIENT_MIN_COHERENCE) {
    // Issue #386, part 2: the 4θ resultant cancels on curving
    // streets — a street that bends across the block, or a web of
    // lanes, has no single resultant even though one direction
    // dominates (Beitou's foothill lanes; 天水路's diagonal). Fall
    // back to the dominant direction (below). The fallback only runs
    // when the primary returns 0, so blocks the primary turns keep
    // their angle byte-identically and true grids stay flat.
    // Prototype (orient-prototype2.mjs): the ±15° window newly turns
    // 710 of the 3,945 primary-flat blocks; Linsen 20/32 -> 22/32 in
    // 8-22°, Xinyi core 6/6 still exactly 0. A replace-the-estimator
    // design was prototyped and REJECTED (orient-prototype.mjs:
    // 3,216 blocks change, 784 currently-turning blocks go flat).
    return blockOrientationMode(segs);
  }
  let theta = Math.atan2(sy, sx) / 4;
  if (theta < 0) theta += Math.PI / 2;
  const dev = Math.min(theta, Math.PI / 2 - theta);
  return dev > ORIENT_EPS_RAD ? theta : 0;
}

// Issue #386: the dominant-direction fallback for blockOrientation.
// Bin the clipped segments' directions (mod 90°) into
// ORIENT_MODE_BIN_DEG bins weighted by clipped length, take the peak
// bin, and recompute the 4θ resultant over the segments within
// ORIENT_MODE_WINDOW_DEG of the peak — the longest straight stretch
// of a curving street wins, and a second grid 45° away stays outside
// the window. The same coherence bar and the same axis epsilon as
// the primary apply.
const ORIENT_MODE_BIN_DEG = 5;
const ORIENT_MODE_WINDOW_DEG = 15;
function blockOrientationMode(segs) {
  let wsum = 0;
  for (const s of segs) wsum += s.w;
  const mod90 = (a) => { let m = a % (Math.PI / 2); if (m < 0) m += Math.PI / 2; return m; };
  const nBin = Math.round(90 / ORIENT_MODE_BIN_DEG);
  const bins = new Array(nBin).fill(0);
  for (const s of segs) bins[Math.floor(mod90(s.phi) / (Math.PI / 180) / ORIENT_MODE_BIN_DEG) % nBin] += s.w;
  let peak = 0;
  for (let i = 1; i < nBin; i++) if (bins[i] > bins[peak]) peak = i;
  const peakAng = (peak + 0.5) * ORIENT_MODE_BIN_DEG * (Math.PI / 180);
  const win = (ORIENT_MODE_WINDOW_DEG * Math.PI) / 180;
  let sx = 0, sy = 0, winW = 0;
  for (const s of segs) {
    let d = Math.abs(mod90(s.phi) - mod90(peakAng));
    d = Math.min(d, Math.PI / 2 - d);
    if (d > win) continue;
    sx += s.w * s.c4; sy += s.w * s.s4; winW += s.w;
  }
  if (winW / wsum < ORIENT_MIN_COHERENCE) return 0;
  let theta = Math.atan2(sy, sx) / 4;
  if (theta < 0) theta += Math.PI / 2;
  const dev = Math.min(theta, Math.PI / 2 - theta);
  return dev > ORIENT_EPS_RAD ? theta : 0;
}

// A lot's true footprint corners: centre + w along the frame's u
// axis (cosθ, sinθ), d along v (−sinθ, cosθ), as [x, z] pairs.
function lotCorners(cx, cz, w, d, cosT, sinT) {
  const hw = w / 2, hd = d / 2;
  return [
    [cx + hw * cosT - hd * sinT, cz + hw * sinT + hd * cosT],
    [cx + hw * cosT + hd * sinT, cz + hw * sinT - hd * cosT],
    [cx - hw * cosT + hd * sinT, cz - hw * sinT - hd * cosT],
    [cx - hw * cosT - hd * sinT, cz - hw * sinT + hd * cosT],
  ];
}

// Overlap area of two convex quads ([x, z] pairs in loop order):
// Sutherland–Hodgman clip of a against b's half-planes, then the
// shoelace area. Issue #217's repair pass uses it to tell a real
// collision (square metres) from the hairline touches the plan's
// own rects already exhibit across block boundaries.
function quadOverlapArea(a, b) {
  let poly = a;
  for (let i = 0; i < b.length; i++) {
    const p = b[i], q = b[(i + 1) % b.length];
    const inside = (pt) => (q[0] - p[0]) * (pt[1] - p[1]) - (q[1] - p[1]) * (pt[0] - p[0]) <= 1e-9;
    const inter = (pt, qt) => {
      const d1 = (q[0] - p[0]) * (pt[1] - p[1]) - (q[1] - p[1]) * (pt[0] - p[0]);
      const d2 = (q[0] - p[0]) * (qt[1] - p[1]) - (q[1] - p[1]) * (qt[0] - p[0]);
      const t = d1 / (d1 - d2);
      return [pt[0] + (qt[0] - pt[0]) * t, pt[1] + (qt[1] - pt[1]) * t];
    };
    const out = [];
    for (let j = 0; j < poly.length; j++) {
      const cur = poly[j], prev = poly[(j + poly.length - 1) % poly.length];
      if (inside(cur)) { if (!inside(prev)) out.push(inter(prev, cur)); out.push(cur); }
      else if (inside(prev)) out.push(inter(prev, cur));
    }
    poly = out;
    if (!poly.length) return 0;
  }
  let area = 0;
  for (let i = 0; i < poly.length; i++) {
    const [x1, z1] = poly[i], [x2, z2] = poly[(i + 1) % poly.length];
    area += x1 * z2 - x2 * z1;
  }
  return Math.abs(area / 2);
}

// Separating-axis intersection of two convex quads ([x, z] pairs in
// loop order): project both onto each quad's two edge normals.
function quadsIntersect(a, b) {
  for (const q of [a, b]) {
    for (const i of [0, 1]) {
      const [x1, z1] = q[i], [x2, z2] = q[(i + 1) % 4];
      const ex = x2 - x1, ez = z2 - z1, len = Math.hypot(ex, ez);
      if (len < 1e-9) continue;
      const ax = -ez / len, az = ex / len;
      let aMin = Infinity, aMax = -Infinity, bMin = Infinity, bMax = -Infinity;
      for (const [px, pz] of a) { const p = px * ax + pz * az; if (p < aMin) aMin = p; if (p > aMax) aMax = p; }
      for (const [px, pz] of b) { const p = px * ax + pz * az; if (p < bMin) bMin = p; if (p > bMax) bMax = p; }
      if (aMax < bMin || bMax < aMin) return false;
    }
  }
  return true;
}

// Issue #128: the real-height join's constants. The floors->metres
// factors are validated against OSM height tags by the layer builder
// (tools/taipei/build-heights.py prints the MAE table on every run);
// the heights census test asserts the generated layer's header
// factors agree with these, so the two can never drift silently.
export const HEIGHT_JOIN = {
  permitM: 3.0,        // permit floor count (surveyed outlines) -> metres
  osmLevelsM: 3.0,     // OSM building:levels -> metres (counted floors:
                       // MAE 2.10 m vs OSM height tags, n=1,705 — see
                       // build-heights.py's FACTORS note)
  doorM: 3.85,         // door max floor -> metres: a plate point names the
                       // highest REGISTERED floor, undercounting the
                       // building by its roof level, so its metres per
                       // floor run higher (validated in build-heights.py)
  faceDoorDepthM: 22,  // plate points count for a block face up to this
                       // far inside the block from the face line
  faceDoorMinDoors: 2, // a face needs at least this many plate points
                       // before its median speaks for a lot
  fieldRadiusM: 100,   // neighbourhood-field reach for signal-less lots
  fieldMinLots: 3,     // ...and at least this many real lots inside it
  // Issue #219: sanity guards on the join itself (census on the
  // issue). A donor whose outline is parcel-scale, or whose claim
  // is extreme, must be corroborated by a second source before it
  // may speak; an uncorroborated donor is skipped and its lots
  // fall through to the next tier like signal-less lots. The
  // guards live here, not in the data file, so a future refresh
  // of the layer cannot silently reintroduce the class.
  parcelSpanM: 100,    // a footprint wider than this is a parcel
                       // outline, not a building outline
  extremeHeightM: 120, // an implied height at/above this is an
                       // extreme claim (40F at the permit factor)
  corrGapM: 40,        // a corroborating footprint's bbox may sit
                       // this far from the donor's bbox
  corrDoorGrowM: 25,   // door plates corroborate from this far
                       // outside the donor's bbox
  corrFrac: 0.5,       // corroboration must support at least
                       // this share of the claim
  stepMinHeightM: 30,  // stepped massing (issue #219): only joined
  stepMinSpanM: 24,    // heights >= this on footprints >= this
                       // wide read as a complex wall worth stepping
};

// ---------- Issue #221: procedural school campuses ----------
//
// The user's directive (2026-10-27): do NOT handcraft schools one by
// one — GENERATE them. Until now there was no institutional class
// anywhere in the pipeline: a campus was just a very large raster
// block, so the lot packer built a shallow rim of generic buildings
// around an empty crater (NTUT is one 81,024 m² block), small
// campuses were built over entirely, and no track, court, fence or
// gate was ever drawn (leisure=pitch was not even extracted).
//
// The pipeline: tools/taipei/extract-from-pbf.py emits every
// amenity=school / kindergarten / university / college ground (ways
// + relations; landuse=education included) to osm_schools.json;
// build-taipei-geodata.mjs clips the rings to the tile union as
// geodata.schools; here, planSchoolCampuses() keeps every ground
// lot-free (the schoolPolys verdicts in the planner, counted like
// the airfield's) and generates a campus on each ground the data
// can bound:
//
//   * the fitted frame is the ring's minimum-area rectangle
//     (rotating calipers over the convex hull); its fill ratio
//     (ring area / rect area) grades how rectangular the ground is;
//   * the sports core is a running track from the #166 kit
//     (trackCapsuleParts: rust-red capsule, green infield) in
//     400/300/200 m classes, or — when no track fits — a courts
//     cluster + playground slab (the compact archetype);
//   * classroom slabs (3–6F, seeded lengths/heights) stand around
//     the track in U / parallel / L arrangements, plus an assembly
//     hall at one end; universities (and any ground ≥ 4.2 ha) get
//     the large archetype: taller slabs, a library-scale block,
//     courts cluster and lawns;
//   * a concrete perimeter fence follows the OSM ring itself (the
//     CKS Memorial Hall wall idiom) with a gated gap on the best
//     street frontage — two posts and a lintel — and trees inside
//     the fence line;
//   * kindergartens get the mini archetype: low slabs, a play
//     lawn and one court, never a track.
//
// Every choice is drawn from hash01() salts of a seed hashed from
// the ground's OSM type+id, so the same ground generates the same
// campus on every rebuild. Every placed part is containment-tested
// against the ring (parts that fall outside are dropped, which is
// what makes irregular/hillside grounds come out clipped instead
// of wrong), and slab rows never overlap the track or each other
// (a local-rect registry arbitrates).
//
// Skips, all recorded on plan.schools with reasons: grounds that
// already carry a registry campus (the #166 trio — 石牌國中,
// 青江國小, 建國中學 — detected by overlap with a landmark site
// rect, so any future registry campus is skipped the same way);
// grounds subsumed by a larger education ground (a campus mapped
// twice, or an affiliated school inside a university ring);
// non-largest fragments of a campus the tile union clipped into
// pieces; building-footprint-scale grounds (< 700 m² — a way
// tagging the school BUILDING, not its grounds); and grounds where
// even the compact layout places nothing (no-fit). Skipped grounds
// still exclude lots: OSM says the land is a campus either way.
// Campuses OSM maps as a bare node have no ring at all — the
// builder never emits them (the census on issue #221 names them).

const SCHOOL_TRACK_RED = 0xa04a30;   // the #166 kit's colours, so a
const SCHOOL_FIELD_GREEN = 0x4e7d32; // generated campus and a
const SCHOOL_COURT_BLUE = 0x3f6d8e;  // handcrafted one read alike
const SCHOOL_COURT_GREEN = 0x3f7d6b;
const SCHOOL_FENCE_COLOR = 0xd8d4c8;
const SCHOOL_YARD_COLOR = 0xbdb7a8;
const SCHOOL_PARKING_COLOR = 0x93969a;
const SCHOOL_LAWN_COLOR = 0x557c40;
const SCHOOL_TRUNK_COLOR = 0x6b4f35;
const SCHOOL_CANOPY_COLORS = [0x4a7038, 0x557c40, 0x3d6335];
const SCHOOL_FACADES = [
  { kind: 'prewar', stoneColor: 0xd9cfc0, trimColor: 0xb0a58e, windowGlassColor: 0x2e3a46, windowWidth: 2.6, floorHeight: 3.6, litProbability: 0.25, warmth: 0.55 },
  { kind: 'prewar', stoneColor: 0xd6c8b4, trimColor: 0xab9c80, windowGlassColor: 0x2e3a46, windowWidth: 2.6, floorHeight: 3.6, litProbability: 0.25, warmth: 0.55 },
  { kind: 'prewar', stoneColor: 0xcfd4d6, trimColor: 0x9aa4a8, windowGlassColor: 0x2e3a46, windowWidth: 3.0, floorHeight: 3.6, litProbability: 0.22, warmth: 0.5 },
  { kind: 'prewar', stoneColor: 0xdcc7b0, trimColor: 0xa87f5f, windowGlassColor: 0x2e3a46, windowWidth: 2.6, floorHeight: 3.6, litProbability: 0.25, warmth: 0.6 },
];
// Track classes: capsule overall (straight + width) x width. The
// first is the 400 m class, then 300 m, 200 m, small-200 m, mini.
const SCHOOL_TRACK_CLASSES = [
  { cls: '400m', straight: 84, width: 62 },
  { cls: '300m', straight: 64, width: 52 },
  { cls: '200m', straight: 46, width: 42 },
  { cls: '200m-s', straight: 30, width: 32 },
  { cls: 'mini', straight: 18, width: 24 },
];

function schoolSeedOf(osmType, osmId) {
  const s = `${osmType}/${osmId}`;
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return h | 0;
}

function ringPtsOf(ring) {
  const pts = [];
  for (let i = 0; i + 1 < ring.length; i += 2) pts.push([ring[i], ring[i + 1]]);
  if (pts.length > 1) {
    const [fx, fz] = pts[0], [lx, lz] = pts[pts.length - 1];
    if (Math.hypot(fx - lx, fz - lz) < 0.05) pts.pop();
  }
  return pts;
}

function ringAreaOf(pts) {
  let a = 0;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) a += pts[j][0] * pts[i][1] - pts[i][0] * pts[j][1];
  return a / 2;
}

function convexHullOf(pts) {
  const sorted = [...pts].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower = [], upper = [];
  for (const p of sorted) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
    lower.push(p);
  }
  for (let i = sorted.length - 1; i >= 0; i--) {
    const p = sorted[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
    upper.push(p);
  }
  lower.pop(); upper.pop();
  return lower.concat(upper);
}

// Minimum-area rectangle of the ring (rotating calipers over the
// hull's edge directions). Returns the frame the whole layout is
// authored in: centre C, axis angle theta (the long axis runs along
// (cos, sin) in the tile plane), long side W, short side D, and the
// fill ratio ring-area / rect-area.
function fitCampusRect(pts) {
  const hull = convexHullOf(pts);
  let best = null;
  const consider = (theta) => {
    const c = Math.cos(theta), s = Math.sin(theta);
    let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
    for (const [x, z] of hull) {
      const u = x * c + z * s, v = -x * s + z * c;
      if (u < u0) u0 = u; if (u > u1) u1 = u;
      if (v < v0) v0 = v; if (v > v1) v1 = v;
    }
    const area = (u1 - u0) * (v1 - v0);
    if (!best || area < best.area - 1e-9) best = { theta, u0, u1, v0, v1, area };
  };
  for (let i = 0; i < hull.length; i++) {
    const [ax, az] = hull[i], [bx, bz] = hull[(i + 1) % hull.length];
    if (Math.hypot(bx - ax, bz - az) < 0.01) continue;
    consider(Math.atan2(bz - az, bx - ax));
  }
  if (!best) return null;
  let { theta } = best;
  // Extents over the whole ring (not just the hull) in the frame.
  const c = Math.cos(theta), s = Math.sin(theta);
  let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
  for (const [x, z] of pts) {
    const u = x * c + z * s, v = -x * s + z * c;
    if (u < u0) u0 = u; if (u > u1) u1 = u;
    if (v < v0) v0 = v; if (v > v1) v1 = v;
  }
  let W = u1 - u0, D = v1 - v0;
  let cu = (u0 + u1) / 2, cv = (v0 + v1) / 2;
  if (D > W) { // keep W the long side: rotate the frame a quarter turn
    theta += Math.PI / 2;
    [W, D] = [D, W];
    const c2 = Math.cos(theta), s2 = Math.sin(theta);
    u0 = Infinity; u1 = -Infinity; v0 = Infinity; v1 = -Infinity;
    for (const [x, z] of pts) {
      const u = x * c2 + z * s2, v = -x * s2 + z * c2;
      if (u < u0) u0 = u; if (u > u1) u1 = u;
      if (v < v0) v0 = v; if (v > v1) v1 = v;
    }
    cu = (u0 + u1) / 2; cv = (v0 + v1) / 2;
  }
  const cc = Math.cos(theta), ss = Math.sin(theta);
  const cx = cu * cc - cv * ss, cz = cu * ss + cv * cc;
  const area = Math.abs(ringAreaOf(pts));
  return { cx, cz, theta, W, D, area, fill: area / (W * D) };
}

// One campus, generated. `frame` is the fitted rect, `gateSide` the
// local side index (0:+u end, 1:-u end, 2:+v side, 3:-v side) whose
// frontage the gate opens on. Parts come back in structure space
// (dx/dz relative to the structure origin at the ring centroid).
function generateSchoolCampus(ground, frame, gateSide, origin, opts = {}) {
  const seed = schoolSeedOf(ground.osmType, ground.osmId);
  const draw = (salt) => hash01(seed ^ (salt * 0x9e37 + 0x221));
  const kind = ground.kind;
  const isUni = kind === 'university' || kind === 'college';
  const isKinder = kind === 'kindergarten';
  const large = isUni || frame.area >= 42000;
  const clipped = frame.fill < 0.72;
  const { theta, W, D } = frame;
  const cosT = Math.cos(theta), sinT = Math.sin(theta);
  // Issue #363: seat on the draped terrain. When the boot injects
  // groundAt (threaded via planSchoolCampuses), every part is seated
  // against the terrain instead of the flat lift: base building slabs
  // get a plinth down to the lowest ground under the footprint (top
  // unchanged), thin ground sheets seat at their lowest ground, the
  // yard slab is dropped when the campus relief is large, the track
  // becomes a capsule placeholder (expanded to the draped mesh in
  // planTaipeiBuildings), and the fence splits into short seated
  // runs. Without groundAt this whole block is inert and the output
  // is byte-identical.
  const groundAtFn = typeof opts.groundAt === 'function' ? opts.groundAt : null;
  const lift = groundAtFn ? groundAtFn(origin.x, origin.z) : 0;
  const r1 = (n) => Math.round(n * 10) / 10;
  // Lowest draped ground under a rotated world-space footprint
  // (centre cx,cz; rotY; w along local x, d along local z), sampled
  // on a 7 m grid plus the corners — the DEM cannot resolve finer.
  const minGroundUnder = (cx, cz, rotY, w, d) => {
    const c = Math.cos(rotY), s = Math.sin(rotY);
    const ex = (w / 2) * Math.abs(c) + (d / 2) * Math.abs(s);
    const ez = (w / 2) * Math.abs(s) + (d / 2) * Math.abs(c);
    let min = Infinity;
    const probe = (x, z) => {
      const lx = (x - cx) * c + (z - cz) * s, lz = -(x - cx) * s + (z - cz) * c;
      if (Math.abs(lx) > w / 2 || Math.abs(lz) > d / 2) return;
      const g = groundAtFn(x, z);
      if (g < min) min = g;
    };
    for (let x = cx - ex; x <= cx + ex + 0.01; x += 7) {
      for (let z = cz - ez; z <= cz + ez + 0.01; z += 7) probe(x, z);
    }
    for (const [lx, lz] of [[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2]]) {
      probe(cx + lx * c - lz * s, cz + lx * s + lz * c);
    }
    probe(cx, cz);
    return min;
  };
  const toWorld = (u, v) => [frame.cx + u * cosT - v * sinT, frame.cz + u * sinT + v * cosT];
  const inRing = (u, v, shrink = 0) => {
    const [x, z] = toWorld(u, v);
    return pointInRing(x, z, ground.ring);
  };
  const parts = [];
  const placed = []; // local rects {u, v, w, d} (axis-aligned in the local frame)
  const overlaps = (u, v, w, d, pad = 1) => placed.some((p) =>
    Math.abs(u - p.u) < (w + p.w) / 2 + pad && Math.abs(v - p.v) < (d + p.d) / 2 + pad);
  const boxInRing = (u, v, w, d, rot) => {
    const c = Math.cos(rot), s = Math.sin(rot);
    for (const [lx, lz] of [[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2]]) {
      if (!inRing(u + lx * c - lz * s, v + lx * s + lz * c)) return false;
    }
    return true;
  };
  // Author a box part from local frame coords; registers its rect.
  const addBox = (u, v, w, d, h, opts = {}) => {
    const rot = opts.rot || 0;
    const regW = rot ? d : w, regD = rot ? w : d;
    if (!opts.skipFit) {
      if (overlaps(u, v, regW, regD, opts.pad ?? 1)) return false;
      if (!boxInRing(u, v, w, d, rot)) return false;
    }
    const [x, z] = toWorld(u, v);
    const part = { type: 'box', w, d, h, dx: Math.round((x - origin.x) * 10) / 10, dz: Math.round((z - origin.z) * 10) / 10 };
    if (opts.y0) part.y0 = opts.y0;
    const rotY = theta + rot;
    if (rotY) part.rotY = Math.round(rotY * 10000) / 10000;
    // #363: seat on the draped terrain (bare plans skip this — no
    // groundAtFn — so the output is identical there).
    if (groundAtFn) {
      if (opts.y0 === undefined && h > 0.5) {
        // Base building slab / hall: plinth down to the lowest
        // ground under the footprint; the top stays at lift + h.
        const minG = minGroundUnder(x, z, rotY, w, d);
        if (minG < lift - 0.05) {
          part.y0 = r1(minG - lift);
          part.h = r1(h + (lift - minG));
        }
      } else if (opts.y0 !== undefined && opts.y0 <= 0.1 && h <= 0.5 && opts.flat !== SCHOOL_YARD_COLOR) {
        // Thin ground sheet (court / lawn / parking): seat at the
        // lowest ground under the footprint so it never floats; the
        // uphill side buries into the slope, like a terrace.
        part.y0 = r1(minGroundUnder(x, z, rotY, w, d) - lift + opts.y0);
      }
      // The yard slab is dropped at its call site when the campus
      // relief is large; roof slabs (y0 > 0.1) sit on a seated base.
    }
    if (opts.flat !== undefined) part.flat = opts.flat;
    parts.push(part);
    if (!opts.noReg) placed.push({ u, v, w: regW, d: regD });
    if (h >= 7 && opts.flat === undefined) buildingCount++;
    return true;
  };

  let salt = 1;
  let buildingCount = 0;      // slabs + hall + library actually placed
  const M = 3.5;              // slab margin inside the fitted rect
  const slabDepth = 11 + draw(salt++) * 2.5;
  const floorsFor = (lo, hi) => lo + Math.floor(draw(salt++) * (hi - lo + 1));
  let maxTop = 0;
  const noteTop = (h) => { if (h > maxTop) maxTop = h; };

  // --- choose the sports core: largest track class that fits with
  // its arrangement's side bands, else the compact courts layout ---
  const rowBand = slabDepth + 6.5;             // row of slabs + gap to the track
  const courtBand = 25;                        // courts row + margins
  let track = null, variant = null;
  // The extract's content join vetoes the track on a ground OSM
  // maps as fully built with no sports surface of track scale
  // (NTUT: 30 building footprints, seven small courts, no track —
  // its real field sits across the expressway, off-campus): such
  // a ground takes the compact layout however big it is, instead
  // of growing a fictional running track. A ground whose data
  // carries a track — tagged as one, or one sports polygon of
  // track scale (>= 3000 m², a 200 m-class surface) — keeps the
  // track archetype through the ordinary fit below.
  const trackMapped = !!(ground.stats && (ground.stats.hasTrack || (ground.stats.largestPitchM2 || 0) >= 3000));
  const denseBuilt = !!(ground.stats && ground.stats.buildings >= 10 && !trackMapped);
  // planSchoolCampuses retries a track-only outcome with
  // forceCompact set: the compact layout's perimeter rows use
  // the frame differently and fit dense old urban plots where a
  // track leaves no slab room.
  const forceCompact = !!opts.forceCompact;
  // The fitted rect can overhang a concave ring; probe the capsule
  // (cap tips, straight edges, cap shoulders) against the ring so
  // a track never spills onto the neighbouring lots or roads.
  const trackInRing = (tc, vOff = 0) => {
    const hl = (tc.straight + tc.width) / 2 - 1, hw = tc.width / 2, hs = tc.straight / 2;
    const probes = [[0, 0], [-hl, 0], [hl, 0], [0, -hw], [0, hw], [-hs, -hw], [-hs, hw], [hs, -hw], [hs, hw],
      [-hl + tc.width / 4, -hw * 0.7], [-hl + tc.width / 4, hw * 0.7], [hl - tc.width / 4, -hw * 0.7], [hl - tc.width / 4, hw * 0.7]];
    return probes.every(([u, v]) => inRing(u, vOff + v));
  };
  if (!isKinder && !denseBuilt && !forceCompact) {
    const variants = [
      { name: 'U', bandA: rowBand, bandB: rowBand, ends: true },
      { name: 'parallel', bandA: rowBand, bandB: rowBand, ends: false },
      { name: 'L', bandA: rowBand, bandB: 6, ends: true },
      { name: 'court-side', bandA: rowBand, bandB: courtBand, ends: false },
      { name: 'bare', bandA: 6, bandB: 6, ends: false },
    ];
    // Two passes over (class, variant): pass 1 takes the largest
    // track class that fits WITH slab rows around it (seeded
    // variant preference inside the class); pass 2 allows the
    // 'bare' variant. Slabs around the track are the signature
    // look, so a smaller track with buildings beats a bigger
    // empty field (a 192x87 m ground took a bare 400 m loop over
    // a rowed 300 m one before this ordering).
    const pref = variants.map((v, i) => [draw(900 + i), i]).sort((a, b) => b[0] - a[0]).map(([, i]) => variants[i]);
    for (const allowBare of [false, true]) {
      for (const tc of SCHOOL_TRACK_CLASSES) {
        if (tc.cls === 'mini' && frame.area > 26000) continue; // a big ground never takes the mini loop
        const overallL = tc.straight + tc.width;
        for (const v of pref) {
          if (!allowBare && v.name === 'bare') continue;
          if (tc.width + v.bandA + v.bandB <= D - 1 && overallL <= W - 16 && trackInRing(tc, (v.bandA - v.bandB) / 2)) { track = tc; variant = v; break; }
        }
        if (track) break;
      }
      if (track) break;
    }
  }

  // Yard slab: a pale concrete ground sheet under the whole campus,
  // only where the fitted rect honestly sits inside the ring.
  // #363: on draped ground with real relief the terrain IS the campus
  // ground — a flat sheet floats above it downhill and buries uphill,
  // and a plinth under the whole campus would be a solid block — so
  // drop the sheet when the relief across the fitted rect exceeds
  // 2 m. (On a nearly flat campus it stays, as before.)
  let dropYard = false;
  if (groundAtFn) {
    let mn = Infinity, mx = -Infinity;
    for (const [u, v] of [[-W / 2, -D / 2], [W / 2, -D / 2], [-W / 2, D / 2], [W / 2, D / 2], [0, 0]]) {
      const [wx, wz] = toWorld(u, v);
      const g = groundAtFn(wx, wz);
      if (g < mn) mn = g;
      if (g > mx) mx = g;
    }
    dropYard = mx - mn > 2;
  }
  if (frame.fill >= 0.78 && boxInRing(0, 0, W - 5, D - 5, 0) && !dropYard) {
    addBox(0, 0, W - 5, D - 5, 0.1, { y0: 0.03, flat: SCHOOL_YARD_COLOR, noReg: true, skipFit: true });
  }

  let trackHalfW = 0, trackL = 0;
  // Asymmetric variants (L, court-side) carry different bands on
  // the two sides; the fit test budgets width + bandA + bandB
  // against D, which only closes if the track sits OFF-centre,
  // shifted toward the lighter band by half the difference. All
  // v coordinates of the track layout hang off this offset.
  const vOff = track ? (variant.bandA - variant.bandB) / 2 : 0;
  if (track) {
    trackHalfW = track.width / 2; trackL = track.straight + track.width;
    placed.push({ u: 0, v: vOff, w: trackL, d: track.width });
    const [tx, tz] = toWorld(0, vOff);
    // #363: on draped ground the track is a capsule placeholder —
    // planTaipeiBuildings expands it to the draped mesh (the flat
    // trackCapsuleParts run would float on the slope). On bare plans
    // the placeholder is never emitted, so the output is identical.
    if (groundAtFn) {
      parts.push({ type: 'capsule', cx: Math.round((tx - origin.x) * 10) / 10, cz: Math.round((tz - origin.z) * 10) / 10,
        straight: track.straight, width: track.width, fieldWidth: track.width - 12, rotY: theta,
        trackColor: SCHOOL_TRACK_RED, fieldColor: SCHOOL_FIELD_GREEN });
    } else {
      for (const p of trackCapsuleParts(Math.round((tx - origin.x) * 10) / 10, Math.round((tz - origin.z) * 10) / 10,
        track.straight, track.width, track.width - 12, theta, SCHOOL_TRACK_RED, SCHOOL_FIELD_GREEN)) parts.push(p);
    }
  }

  // --- assembly hall at one end (not the gate end when the gate is
  // an end side), sized to sit between the slab rows ---
  let hallEnd = 0; // +1: at +u end, -1: at -u end, 0: none
  if (!isKinder && W >= (track ? trackL + 46 : 78)) {
    hallEnd = gateSide === 0 ? -1 : gateSide === 1 ? 1 : (draw(salt++) < 0.5 ? 1 : -1);
    const hallD = 17 + draw(salt++) * 4;
    const hallW = Math.min(track ? track.width - 6 : D - 2 * (M + slabDepth) - 4, 36);
    const hallH = Math.round((8.5 + draw(salt++) * 4) * 10) / 10;
    // With a track, the hall anchors beyond the capsule tip (the
    // registry's AABB test would otherwise eat it); the frame
    // position wins when it is already further out.
    const hu = hallEnd * (track ? Math.max(W / 2 - M - hallD / 2, trackL / 2 + hallD / 2 + 2) : W / 2 - M - hallD / 2);
    if (hallW >= 18 && addBox(hu, vOff, hallW, hallD, hallH, { rot: Math.PI / 2 })) {
      noteTop(hallH);
      addBox(hu, vOff, hallW + 1.2, hallD + 1.2, 0.5, { y0: hallH, rot: Math.PI / 2, flat: 0x8a8d90, noReg: true, skipFit: true });
    } else hallEnd = 0;
  }

  // --- classroom slab rows ---
  const slabFloors = isKinder ? [2, 3] : large ? [4, 8] : kind === 'school' ? [3, 6] : [3, 5];
  const fillRow = (vC, uFrom, uTo, blocked = []) => {
    const ranges = [];
    let cur = uFrom;
    for (const [b0, b1] of [...blocked].sort((a, b) => a[0] - b[0])) {
      if (b0 > cur) ranges.push([cur, Math.min(b0, uTo)]);
      cur = Math.max(cur, b1);
    }
    if (cur < uTo) ranges.push([cur, uTo]);
    for (const [r0, r1] of ranges) {
      let u = r0;
      while (r1 - u >= 24) {
        let len = 26 + draw(salt++) * 32;
        if (r1 - u - len < 18) len = r1 - u; // absorb an unusable tail stub
        len = Math.min(len, r1 - u);
        const floors = floorsFor(slabFloors[0], slabFloors[1]);
        const h = Math.round(floors * 3.6 * 10) / 10;
        if (addBox(u + len / 2, vC, len, slabDepth, h)) noteTop(h);
        u += len + 4 + draw(salt++) * 5;
      }
    }
  };

  if (track) {
    const rowV = trackHalfW + 3.5 + slabDepth / 2;
    const uFrom = -W / 2 + M, uTo = W / 2 - M;
    if (variant.bandA >= rowBand) fillRow(vOff - rowV, uFrom, uTo);
    if (variant.bandB >= rowBand) fillRow(vOff + rowV, uFrom, uTo);
    if (variant.bandB >= courtBand && variant.bandA < courtBand) {
      // courts row on the +v side
      const cv = vOff + trackHalfW + 3.5 + 9;
      let cu = -trackL / 2 + 16;
      const nCourts = Math.min(3, Math.floor(trackL / 34));
      for (let i = 0; i < nCourts; i++) {
        addBox(cu, cv, 30, 18, 0.25, { y0: 0.05, flat: i % 2 ? SCHOOL_COURT_GREEN : SCHOOL_COURT_BLUE });
        cu += 34;
      }
    }
    if (variant.ends) {
      // End slabs at the non-hall end, spanning the track's
      // width, anchored just beyond the capsule tip (anchoring
      // at the frame edge left them stranded across the yard on
      // long grounds, and the AABB registry ate them when they
      // sat at the tip itself).
      const endU = (hallEnd === 1 ? -1 : 1) * (trackL / 2 + 2 + slabDepth / 2);
      let v = vOff - trackHalfW + 2;
      while (v + 22 <= vOff + trackHalfW - 1) {
        const len = Math.min(22 + draw(salt++) * 14, vOff + trackHalfW - 1 - v);
        if (len < 16) break;
        const floors = floorsFor(slabFloors[0], slabFloors[1]);
        const h = Math.round(floors * 3.6 * 10) / 10;
        if (addBox(endU, v + len / 2, len, slabDepth, h, { rot: Math.PI / 2 })) noteTop(h);
        v += len + 5;
      }
    }
  } else {
    // --- compact archetype: perimeter rows + courts/playground ---
    const rowVN = -(D / 2 - M - slabDepth / 2), rowVS = D / 2 - M - slabDepth / 2;
    const uFrom = -W / 2 + M, uTo = W / 2 - M;
    fillRow(rowVN, uFrom, uTo);
    if (!isKinder || D >= 40) fillRow(rowVS, uFrom, uTo);
    const midD = D - 2 * (M + slabDepth);
    if (midD >= 21 && W >= 52) {
      // courts row(s) in the middle band
      let cu = uFrom + 16;
      const nCourts = Math.min(isKinder ? 1 : 3, Math.floor((uTo - uFrom - 8) / 34));
      for (let i = 0; i < nCourts; i++) {
        addBox(cu, 0, 30, 18, 0.25, { y0: 0.05, flat: i % 2 ? SCHOOL_COURT_BLUE : SCHOOL_COURT_GREEN });
        cu += 34;
      }
      if (midD >= 40 && !isKinder) { // a green playground slab beside the courts
        addBox(0, midD / 2 - 8, Math.min(W - 2 * M - 4, 60), 14, 0.22, { y0: 0.05, flat: SCHOOL_LAWN_COLOR });
      }
    } else if (midD >= 10) {
      addBox(0, 0, Math.min(W - 2 * M - 4, 56), Math.min(midD - 2, 20), 0.22, { y0: 0.05, flat: isKinder ? SCHOOL_LAWN_COLOR : SCHOOL_COURT_GREEN });
    }
  }

  // --- large-campus extras: a library-scale block + lawns ---
  if (large && !isKinder) {
    const libW = 24 + draw(salt++) * 8, libD = 18 + draw(salt++) * 6;
    const libH = Math.round(floorsFor(7, 10) * 3.6 * 10) / 10;
    const corners = [[1, 1], [1, -1], [-1, 1], [-1, -1]].map((c, i) => [draw(700 + i), c]).sort((a, b) => b[0] - a[0]);
    for (const [, [su, sv]] of corners) {
      if (addBox(su * (W / 2 - M - libD / 2), sv * (D / 2 - M - libW / 2), libW, libD, libH, { rot: Math.PI / 2 })) { noteTop(libH); break; }
      if (addBox(su * (W / 2 - M - libW / 2), sv * (D / 2 - M - libD / 2), libW, libD, libH)) { noteTop(libH); break; }
    }
    for (const [su, sv] of [[1, 1], [-1, -1], [1, -1], [-1, 1]]) {
      const lw = 16 + draw(salt++) * 14, ld = 10 + draw(salt++) * 8;
      addBox(su * (W / 2 - M - lw / 2 - 2), sv * (D / 2 - M - ld / 2 - 2), lw, ld, 0.22, { y0: 0.05, flat: SCHOOL_LAWN_COLOR });
    }
  }

  // --- scatter fallback: an irregular ground whose fitted rows
  // all failed containment (a C-shaped or diagonal plot — the
  // frame's rows and centre courts all land off-ring) still gets
  // a campus: a few slabs seeded on a coarse grid over the fitted
  // rect, each containment- and overlap-tested like every other
  // part, so what lands is clipped to the ground by construction.
  let scattered = false;
  if (buildingCount === 0) {
    const cand = [];
    for (let u = -W / 2 + M + 12; u <= W / 2 - M - 12; u += 26)
      for (let v = -D / 2 + M + 8; v <= D / 2 - M - 8; v += 20) cand.push([u, v]);
    for (let i = cand.length - 1; i > 0; i--) {
      const j = Math.floor(draw(8000 + i) * (i + 1));
      [cand[i], cand[j]] = [cand[j], cand[i]];
    }
    let placedN = 0;
    for (const [u, v] of cand) {
      if (placedN >= (isKinder ? 2 : 5)) break;
      const len = isKinder ? 13 + draw(salt++) * 8 : 20 + draw(salt++) * 14;
      const floors = floorsFor(slabFloors[0], slabFloors[1]);
      const h = Math.round(floors * 3.6 * 10) / 10;
      if (addBox(u, v, len, slabDepth, h) || addBox(u, v, slabDepth, len, h, { rot: Math.PI / 2 })) { noteTop(h); placedN++; }
    }
    if (placedN > 0) {
      scattered = true;
      addBox(0, 0, 30, 18, 0.25, { y0: 0.05, flat: SCHOOL_COURT_GREEN });
    }
  }

  // --- parking near the gate (seeded, optional) ---
  if (!isKinder && draw(salt++) < 0.55) {
    const pw = 16 + draw(salt++) * 12, pd = 10 + draw(salt++) * 5;
    const sideV = gateSide === 2 ? 1 : gateSide === 3 ? -1 : (draw(salt++) < 0.5 ? 1 : -1);
    const sideU = gateSide === 0 ? 1 : gateSide === 1 ? -1 : (draw(salt++) < 0.5 ? 1 : -1);
    addBox(sideU * (W / 2 - M - pw / 2 - 1), sideV * (D / 2 - M - pd / 2 - 1), pw, pd, 0.12, { y0: 0.04, flat: SCHOOL_PARKING_COLOR });
  }

  // --- perimeter fence + gate + trees (world space, on the ring) ---
  const fence = schoolFenceParts(ground, gateSide, frame, origin, seed, groundAtFn);
  parts.push(...fence.parts);

  const archetype = isKinder ? 'kindergarten'
    : denseBuilt ? (large ? 'large-dense' : 'dense-built')
    : large ? (track ? 'large-track' : 'large-compact')
    : track ? `track-${variant.name}` : (frame.area < 5200 ? 'compact-mini' : 'compact');
  return {
    archetype: (scattered ? `${archetype}+scatter` : archetype) + (clipped ? '+clipped' : ''),
    trackClass: track ? track.cls : null,
    parts, height: Math.round((maxTop || 7.2) * 10) / 10, slabCount: buildingCount,
    gateSeg: fence.gateSeg,
  };
}

// The fence: thin concrete wall boxes along the (simplified) OSM
// ring, a gated gap where the gate side's frontage meets the ring,
// gate posts + lintel, an optional guard house, and trees inside
// the line. All parts in structure space.
function schoolFenceParts(ground, gateSide, frame, origin, seed, groundAt) {
  const draw = (salt) => hash01(seed ^ (salt * 0x9e37 + 0x221));
  // #363: on draped ground, seat the fence on the terrain. The lift
  // is the draped ground at the campus anchor (the same lift the plan
  // assigns the structure); every wall run, post, lintel and tree
  // starts at the ground under its own position. Without groundAt
  // seatY is 0 and the output is byte-identical.
  const groundAtFn = typeof groundAt === 'function' ? groundAt : null;
  const lift = groundAtFn ? groundAtFn(origin.x, origin.z) : 0;
  const seatY = (wx, wz) => (groundAtFn ? Math.round((groundAtFn(wx, wz) - lift) * 10) / 10 : 0);
  const pts = ringPtsOf(ground.ring);
  // Simplify: drop near-duplicate vertices, then merge near-collinear
  // runs (cap ~44 segments so a wiggly OSM ring stays affordable).
  const simp = [pts[0]];
  for (let i = 1; i < pts.length; i++) {
    const [px, pz] = simp[simp.length - 1];
    if (Math.hypot(pts[i][0] - px, pts[i][1] - pz) >= 1.2) simp.push(pts[i]);
  }
  const angleAt = (a, b, c) => {
    const v1 = [b[0] - a[0], b[1] - a[1]], v2 = [c[0] - b[0], c[1] - b[1]];
    const l1 = Math.hypot(...v1) || 1, l2 = Math.hypot(...v2) || 1;
    return Math.acos(Math.max(-1, Math.min(1, (v1[0] * v2[0] + v1[1] * v2[1]) / (l1 * l2))));
  };
  for (let pass = 0; pass < 4 && simp.length > 12; pass++) {
    const out = [simp[0]];
    for (let i = 1; i < simp.length; i++) {
      const prev = out[out.length - 1], cur = simp[i], next = simp[(i + 1) % simp.length];
      if (i < simp.length - 1 && angleAt(prev, cur, next) < 0.16 && Math.hypot(cur[0] - prev[0], cur[1] - prev[1]) < 34) continue;
      out.push(cur);
    }
    if (out.length === simp.length) break;
    simp.length = 0; simp.push(...out);
    if (simp.length <= 44) break;
  }
  const segs = [];
  for (let i = 0; i < simp.length; i++) {
    const a = simp[i], b = simp[(i + 1) % simp.length];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (len >= 0.8) segs.push({ a, b, len });
  }
  // Gate target: the fitted rect's gate-side midpoint, pushed to the ring.
  const cosT = Math.cos(frame.theta), sinT = Math.sin(frame.theta);
  const sideLocal = [[frame.W / 2, 0], [-frame.W / 2, 0], [0, frame.D / 2], [0, -frame.D / 2]][gateSide];
  const gx = frame.cx + sideLocal[0] * cosT - sideLocal[1] * sinT;
  const gz = frame.cz + sideLocal[0] * sinT + sideLocal[1] * cosT;
  let gateSeg = -1, gateT = 0.5, gateDist = Infinity;
  segs.forEach((sg, i) => {
    const dx = sg.b[0] - sg.a[0], dz = sg.b[1] - sg.a[1];
    const L2 = dx * dx + dz * dz || 1;
    let t = ((gx - sg.a[0]) * dx + (gz - sg.a[1]) * dz) / L2;
    t = Math.max(0, Math.min(1, t));
    const d = Math.hypot(sg.a[0] + t * dx - gx, sg.a[1] + t * dz - gz);
    if (d < gateDist) { gateDist = d; gateSeg = i; gateT = t; }
  });
  const gateW = ground.kind === 'kindergarten' ? 7 : 11 + draw(4242) * 3;
  const parts = [];
  const pushBox = (cx, cz, w, d, h, rotY, flat, y0 = 0) => {
    const part = { type: 'box', w, d, h, dx: Math.round((cx - origin.x) * 10) / 10, dz: Math.round((cz - origin.z) * 10) / 10, flat };
    if (y0) part.y0 = y0;
    if (rotY) part.rotY = Math.round(rotY * 10000) / 10000;
    parts.push(part);
  };
  const treeSpots = [];
  segs.forEach((sg, i) => {
    const dx = sg.b[0] - sg.a[0], dz = sg.b[1] - sg.a[1];
    const rotY = Math.atan2(dz, dx);
    const pieces = [];
    if (i === gateSeg) {
      const cPos = gateT * sg.len;
      const g0 = Math.max(0, cPos - gateW / 2), g1 = Math.min(sg.len, cPos + gateW / 2);
      if (g0 > 0.8) pieces.push([0, g0]);
      if (sg.len - g1 > 0.8) pieces.push([g1, sg.len]);
      // gate posts + lintel at the gap (each seated on its own ground)
      for (const gp of [g0, g1]) {
        const px = sg.a[0] + (dx * gp) / sg.len, pz = sg.a[1] + (dz * gp) / sg.len;
        pushBox(px, pz, 0.9, 0.9, 3.4, 0, 0xb9b2a2, seatY(px, pz));
      }
      const mx = sg.a[0] + (dx * (g0 + g1)) / (2 * sg.len), mz = sg.a[1] + (dz * (g0 + g1)) / (2 * sg.len);
      pushBox(mx, mz, g1 - g0 + 1.8, 1.0, 0.8, rotY, 0xb9b2a2, 3.2 + seatY(mx, mz));
      // guard house just inside the gate (seeded; dropped when the
      // spot lands outside a concave ring)
      if (draw(4243) < 0.55) {
        const inw = [(frame.cx - mx), (frame.cz - mz)];
        const il = Math.hypot(...inw) || 1;
        const hx = mx + (inw[0] / il) * 4.2 + (dx / sg.len) * (gateW / 2 + 2.6);
        const hz = mz + (inw[1] / il) * 4.2 + (dz / sg.len) * (gateW / 2 + 2.6);
        if (pointInRing(hx, hz, ground.ring)) pushBox(hx, hz, 3.2, 3, 3.0, rotY, 0xcfc8b8, seatY(hx, hz));
      }
    } else pieces.push([0, sg.len]);
    for (const [p0, p1] of pieces) {
      const len = p1 - p0;
      // #363: on draped ground a long wall run floats above the
      // downhill terrain and buries uphill, so split it into short
      // runs (<= 8 m) each seated at its own midpoint ground — the
      // fence steps down the slope like a real hillside fence. The
      // runs overlap 0.3 m so the step leaves no gap at the joint.
      // On flat ground (no groundAtFn) the run stays one piece.
      const nSub = groundAtFn ? Math.max(1, Math.ceil(len / 8)) : 1;
      for (let k = 0; k < nSub; k++) {
        const q0 = p0 + (len * k) / nSub, q1 = p0 + (len * (k + 1)) / nSub;
        const mx = sg.a[0] + (dx * (q0 + q1)) / (2 * sg.len), mz = sg.a[1] + (dz * (q0 + q1)) / (2 * sg.len);
        pushBox(mx, mz, (q1 - q0) + (nSub > 1 ? 0.3 : 0), 0.35, 2.5, rotY, SCHOOL_FENCE_COLOR, seatY(mx, mz));
      }
    }
    // tree spots along this segment, offset toward the campus centre
    const step = 20 + draw(5000 + i) * 8;
    for (let dpos = step * 0.6; dpos < sg.len - 3; dpos += step) {
      const px = sg.a[0] + (dx * dpos) / sg.len, pz = sg.a[1] + (dz * dpos) / sg.len;
      const inw = [frame.cx - px, frame.cz - pz];
      const il = Math.hypot(...inw) || 1;
      treeSpots.push([px + (inw[0] / il) * 1.8, pz + (inw[1] / il) * 1.8]);
    }
  });
  // Trees: trunk + dome canopy, capped; skipped near the gate.
  const gateC = gateSeg >= 0 ? [segs[gateSeg].a[0] + (segs[gateSeg].b[0] - segs[gateSeg].a[0]) * gateT,
                                segs[gateSeg].a[1] + (segs[gateSeg].b[1] - segs[gateSeg].a[1]) * gateT] : null;
  let trees = 0;
  for (const [tx, tz] of treeSpots) {
    if (trees >= 14) break;
    if (gateC && Math.hypot(tx - gateC[0], tz - gateC[1]) < gateW) continue;
    if (!pointInRing(tx, tz, ground.ring)) continue;
    const r = 1.9 + draw(6000 + trees) * 1.0;
    const treeY = seatY(tx, tz);
    parts.push({ type: 'cylinder', r: 0.16, h: 2.1, dx: Math.round((tx - origin.x) * 10) / 10, dz: Math.round((tz - origin.z) * 10) / 10, flat: SCHOOL_TRUNK_COLOR, ...(treeY ? { y0: treeY } : {}) });
    parts.push({ type: 'dome', rx: r, rz: r, h: Math.round(r * 1.05 * 10) / 10, y0: 1.9 + treeY, dx: Math.round((tx - origin.x) * 10) / 10, dz: Math.round((tz - origin.z) * 10) / 10, flat: SCHOOL_CANOPY_COLORS[trees % 3] });
    trees++;
  }
  return { parts, gateSeg };
}

// All campuses for a geodata: grouping, skip rules, gate frontage,
// generation. Returns { structures, report } — structures are
// resolved like resolveLandmark's output and join plan.siteStructures.
export function planSchoolCampuses(geodata, landmarkSites, carriageways, originLatLon, groundAt) {
  const report = [];
  const structures = [];
  // Tile -> lat/lon for the resolved structures, the inverse of
  // latLonToTile's frame (same default origin as resolveLandmark).
  const [lat0, lon0] = originLatLon || [25.033, 121.565];
  const phi0 = (lat0 * Math.PI) / 180, sin0 = Math.sin(phi0);
  const nRad = FRAME_A / Math.sqrt(1 - FRAME_E2 * sin0 * sin0);
  const mRad = (FRAME_A * (1 - FRAME_E2)) / Math.pow(1 - FRAME_E2 * sin0 * sin0, 1.5);
  const kx = (Math.PI / 180) * nRad * Math.cos(phi0), ky = (Math.PI / 180) * mRad;
  const toLatLon = (x, z) => [Math.round((lat0 - z / ky) * 1e6) / 1e6, Math.round((lon0 + x / kx) * 1e6) / 1e6];
  const entries = Array.isArray(geodata.schools) ? geodata.schools : [];
  // Group clipped pieces by OSM element.
  const groups = new Map();
  for (const e of entries) {
    const key = `${e.osmType}/${e.osmId}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(e);
  }
  const grounds = [];
  for (const [key, pieces] of groups) {
    pieces.sort((a, b) => b.area - a.area);
    const main = pieces[0];
    const totalArea = pieces.reduce((s, p) => s + p.area, 0);
    grounds.push({ key, osmType: main.osmType, osmId: main.osmId, kind: main.kind, name: main.name || '', ring: main.ring, area: totalArea, pieces: pieces.length, stats: main.stats || null });
  }
  grounds.sort((a, b) => b.area - a.area);
  // Road vertices near a ground, for the gate-frontage scan.
  const roadPtsNear = (bb, grow) => {
    const out = [];
    for (const bed of carriageways || []) {
      const pts = bed.pts || [];
      let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
      for (let i = 0; i + 1 < pts.length; i += 2) {
        if (pts[i] < minX) minX = pts[i]; if (pts[i] > maxX) maxX = pts[i];
        if (pts[i + 1] < minZ) minZ = pts[i + 1]; if (pts[i + 1] > maxZ) maxZ = pts[i + 1];
      }
      if (maxX < bb.minX - grow || minX > bb.maxX + grow || maxZ < bb.minZ - grow || minZ > bb.maxZ + grow) continue;
      for (let i = 0; i + 1 < pts.length; i += 2) out.push([pts[i], pts[i + 1]]);
    }
    return out;
  };
  const kept = [];
  for (const g of grounds) {
    const rep = { key: g.key, osmType: g.osmType, osmId: g.osmId, kind: g.kind, name: g.name, area: g.area, pieces: g.pieces };
    if (g.stats) rep.stats = g.stats;
    report.push(rep);
    if (g.area < 700) { rep.skip = 'building-footprint-scale (<700 m² in tile — the way tags a building, or only a tile-edge sliver of the ground falls in tile)'; continue; }
    const pts = ringPtsOf(g.ring);
    const bb = ringBbox(g.ring);
    // Registry campuses: overlap with a landmark site rect.
    let registryHit = false;
    for (const s of landmarkSites || []) {
      const ix = Math.max(0, Math.min(bb.maxX, s.maxX) - Math.max(bb.minX, s.minX));
      const iz = Math.max(0, Math.min(bb.maxZ, s.maxZ) - Math.max(bb.minZ, s.minZ));
      if (ix * iz >= 0.35 * (bb.maxX - bb.minX) * (bb.maxZ - bb.minZ)) { registryHit = true; break; }
    }
    if (registryHit) { rep.skip = 'registry campus (handcrafted — #166)'; continue; }
    // Subsumption: >= 85% of this ring's vertices inside a kept larger ground.
    let subsumedBy = null;
    for (const big of kept) {
      let inside = 0;
      for (const [x, z] of pts) if (pointInRing(x, z, big.ring)) inside++;
      if (pts.length && inside / pts.length >= 0.85) { subsumedBy = big.key; break; }
    }
    if (subsumedBy) { rep.skip = `subsumed by ${subsumedBy}`; continue; }
    kept.push(g);
    const frame = fitCampusRect(pts);
    if (!frame) { rep.skip = 'degenerate ring'; continue; }
    rep.frame = { W: Math.round(frame.W), D: Math.round(frame.D), fill: Math.round(frame.fill * 100) / 100 };
    if (g.pieces > 1) rep.fragmentNote = `largest of ${g.pieces} clipped pieces generates; the rest stay exclusion-only`;
    // Gate side: the fitted-rect side whose midpoint (pushed 8 m
    // outward) comes closest to a carriageway vertex; fallback the
    // +v long side when no road runs within 90 m.
    const roadPts = roadPtsNear(bb, 90);
    const cosT = Math.cos(frame.theta), sinT = Math.sin(frame.theta);
    const sideMid = [[frame.W / 2, 0], [-frame.W / 2, 0], [0, frame.D / 2], [0, -frame.D / 2]];
    let gateSide = 2, gateBest = Infinity;
    sideMid.forEach(([lu, lv], si) => {
      const nx = lu === 0 ? 0 : Math.sign(lu), nz = lv === 0 ? 0 : Math.sign(lv);
      const ox = frame.cx + (lu + nx * 8) * cosT - (lv + nz * 8) * sinT;
      const oz = frame.cz + (lu + nx * 8) * sinT + (lv + nz * 8) * cosT;
      for (const [rx, rz] of roadPts) {
        const d = Math.hypot(rx - ox, rz - oz);
        if (d < gateBest) { gateBest = d; gateSide = si; }
      }
    });
    rep.gateRoadDist = gateBest === Infinity ? null : Math.round(gateBest);
    // Structure origin: ring centroid (the resolveLandmark convention).
    let ox = 0, oz = 0;
    for (const [x, z] of pts) { ox += x; oz += z; }
    const origin = { x: Math.round((ox / pts.length) * 10) / 10, z: Math.round((oz / pts.length) * 10) / 10 };
    let gen = generateSchoolCampus(g, frame, gateSide, origin, { groundAt });
    if (gen.slabCount === 0 && gen.trackClass) {
      // A track fits the ground but leaves no room a classroom
      // slab can use (dense old urban plots — 南門國小's class):
      // retry as the compact archetype before calling it no-fit.
      const retry = generateSchoolCampus(g, frame, gateSide, origin, { forceCompact: true, groundAt });
      if (retry.slabCount > 0) gen = retry;
    }
    if (gen.slabCount === 0) {
      // A campus with no classroom slab is not a campus — skip it
      // honestly (the ground still excludes lots) rather than
      // rendering a lone track or a fence around nothing.
      rep.skip = gen.trackClass
        ? 'no-fit (a track fits the ground but no classroom slab does)'
        : 'no-fit (even the compact layout places nothing)';
      continue;
    }
    rep.archetype = gen.archetype;
    rep.trackClass = gen.trackClass;
    rep.parts = gen.parts.length;
    rep.slabs = gen.slabCount;
    const facade = { ...SCHOOL_FACADES[Math.floor(hash01(schoolSeedOf(g.osmType, g.osmId) ^ 0xfacade) * SCHOOL_FACADES.length) % SCHOOL_FACADES.length], seed: 57 + Math.floor(hash01(schoolSeedOf(g.osmType, g.osmId) ^ 0x5eed) * 900) / 100 };
    const [slat, slon] = toLatLon(origin.x, origin.z);
    structures.push({
      id: `school-${g.osmType}-${g.osmId}`,
      name: g.name || `School (OSM ${g.osmType} ${g.osmId})`,
      nameZh: /[\u4e00-\u9fff]/.test(g.name) ? g.name : '',
      x: origin.x, z: origin.z,
      lat: slat, lon: slon,
      realHeight: gen.height, height: gen.height, estimated: true,
      distFromOrigin: Math.round(Math.hypot(origin.x, origin.z)),
      color: facade.stoneColor,
      site: { minX: bb.minX, maxX: bb.maxX, minZ: bb.minZ, maxZ: bb.maxZ },
      openGround: null,
      sites: [{ minX: bb.minX, maxX: bb.maxX, minZ: bb.minZ, maxZ: bb.maxZ }],
      parts: gen.parts, facade, sign: null,
      school: { key: g.key, kind: g.kind, archetype: gen.archetype, trackClass: gen.trackClass },
    });
  }
  return { structures, report };
}

export function planTaipeiBuildings(geodata, opts = {}) {
  const stats = { blocksSeen: 0, blocksFine: 0, lotsFine: 0, blocksSkippedSmall: 0, blocksSkippedParkWater: 0, blocksSkippedGreen: 0, blocksSkippedAirfield: 0, blocksSkippedSchool: 0, blocksSkippedLoop: 0, blocksSkippedNpmSite: 0, blocksSkippedOutsideUnion: 0, lotsDroppedVacancy: 0, lotsDroppedParkWater: 0, lotsDroppedGreen: 0, lotsDroppedRiverside: 0, lotsDroppedAirfield: 0, lotsDroppedSchool: 0, lotsDroppedLoop: 0, lotsDroppedNpmSite: 0, lotsDroppedTowerSite: 0, lotsDroppedRoad: 0, lotsDroppedMedian: 0, lotsDroppedOutsideUnion: 0, lotsDroppedTrackBed: 0, lotsDroppedTrackPierce: 0, lotsDroppedPier: 0, blocksRotated: 0, lotsRotated: 0, lotsPackedFrontage: 0, lotsTallFrontage: 0, heightsPermit: 0, heightsOsmHeight: 0, heightsOsmLevels: 0, heightsDoor: 0, heightsField: 0, heightsProc: 0, heightsGuardParcel: 0, heightsGuardExtreme: 0, heightsSteppedGroups: 0, heightsSteppedLots: 0, lotsFrontagePulled: 0, lotsFrontageFlush: 0, lotsFrontageHeldNoBed: 0, lotsFrontageHeldBlocked: 0, frontagePullMetres: 0, lotsFacingTurned: 0, lotsFacingHeld: 0, lotsFacingHeldNoFace: 0, lotsFacingHeldSmallTurn: 0, lotsFacingHeldFacade: 0, lotsFacingHeldClear: 0, lotsFacingHeldAlignedMain: 0, lotsFacingTurnedFull: 0, lotsFacingTurnedPartial: 0, shapeCellsRoad: 0, shapeCellsFilled: 0, shapeBands: 0, shapeBandsWedge: 0, shapeBandsStep: 0, shapeLots: 0, shapeLotsWrap: 0, shapeAreaM2: 0, shapeBandsDroppedRepair: 0 };
  // Issue #218: building-density presets (settings gear). 'fine'
  // is the shipped default: every constant it selects below is the
  // literal this code used before the option existed, so the
  // default plan is byte-identical (fingerprint-pinned in
  // tests/taipei-settings.test.mjs). 'coarse' restores the pre-#124
  // rule — the fine classifier never fires. 'dense' is the finer
  // draft measured during the #124 study (~7–11 m pitch, ~100k
  // lots): the classifier is unchanged, but fine blocks subdivide
  // at the tighter 7.5–10.5 m frontage pitch with narrower gaps
  // and walk-up vacancy. An unknown value plans as 'fine'.
  const density = opts.density === 'coarse' || opts.density === 'dense' ? opts.density : 'fine';
  // Union-of-boxes tile (issue #60): the geodata frame carries the
  // tile's boxes; ground exists only inside them. Raster blocks are
  // masked to the union by the builder, but a block's bbox can still
  // wrap a union corner, so the planner re-checks: a block whose
  // centroid is outside every box is skipped, and a lot whose centre
  // or any footprint corner leaves the union is dropped — no building
  // may hang over a dropped band. A geodata without boxes (older
  // extracts) plans exactly as before.
  const unionBoxes = Array.isArray(geodata.frame?.boxes) && geodata.frame.boxes.length ? geodata.frame.boxes : null;
  const inUnion = (x, z) => !unionBoxes || unionBoxes.some((b) => x >= b.minX && x <= b.maxX && z >= b.minZ && z <= b.maxZ);
  const polys = [];
  for (const p of geodata.parks || []) polys.push({ ring: p.ring, bb: ringBbox(p.ring) });
  for (const w of geodata.water || []) polys.push({ ring: w.ring, bb: ringBbox(w.ring) });
  const inPoly = (x, z) => {
    for (const p of polys) {
      if (x < p.bb.minX || x > p.bb.maxX || z < p.bb.minZ || z > p.bb.maxZ) continue;
      if (pointInRing(x, z, p.ring)) return true;
    }
    return false;
  };
  // Issue #102: emitted lot centres/sizes are rounded (0.1 m grid),
  // so a turned corner the planner cleared at full precision can
  // reconstruct up to ~0.07 m across a park/water edge. Guard the
  // turned-corner check with a clearance epsilon: a corner inside
  // a polygon OR within CORNER_CLEARANCE of its boundary counts as
  // in — the emitted plan then satisfies the corner invariant at
  // its own precision.
  const CORNER_CLEARANCE = 0.08;
  const nearPoly = (x, z) => {
    for (const p of polys) {
      if (x < p.bb.minX - CORNER_CLEARANCE || x > p.bb.maxX + CORNER_CLEARANCE ||
          z < p.bb.minZ - CORNER_CLEARANCE || z > p.bb.maxZ + CORNER_CLEARANCE) continue;
      if (pointInRing(x, z, p.ring)) return true;
      if (distToRing(x, z, p.ring) < CORNER_CLEARANCE) return true;
    }
    return false;
  };
  // Issue #114: green land (geodata.green — farmland, nature and
  // recreation ground from the same PBF extract) excludes urban lots
  // by the same two verdicts as park/water, counted separately so the
  // park/water numbers stay comparable across the change.
  const greenPolys = [];
  for (const p of geodata.green || []) greenPolys.push({ ring: p.ring, bb: ringBbox(p.ring) });
  const inGreen = (x, z) => {
    for (const p of greenPolys) {
      if (x < p.bb.minX || x > p.bb.maxX || z < p.bb.minZ || z > p.bb.maxZ) continue;
      if (pointInRing(x, z, p.ring)) return true;
    }
    return false;
  };
  const nearGreen = (x, z) => {
    for (const p of greenPolys) {
      if (x < p.bb.minX - CORNER_CLEARANCE || x > p.bb.maxX + CORNER_CLEARANCE ||
          z < p.bb.minZ - CORNER_CLEARANCE || z > p.bb.maxZ + CORNER_CLEARANCE) continue;
      if (pointInRing(x, z, p.ring)) return true;
      if (distToRing(x, z, p.ring) < CORNER_CLEARANCE) return true;
    }
    return false;
  };

  // Issue #137: the Tamsui riverside rule (user, 2026-10-25) — the
  // river plus a band of riverside land on BOTH banks is non-buildable
  // BY RULE, not only where OSM happens to tag a park. The builder
  // flags the Tamsui's water polygons (river: 'tamsui' — the recovered
  // bankfull polygon, relation 4010571) and carries the band width on
  // geodata.riverside.bandM. Issue #186 extends the same flag to the
  // Keelung's Dazhi reach (river: 'keelung', strip-scoped in the
  // builder). Lots inside the water already drop as
  // park/water; this distance verdict covers the untagged slivers the
  // tags miss — wharf aprons, levee strips, floodplain — which is
  // exactly where the #125 phantom lots stood (192 in the Dadaocheng
  // frame alone, on the park strip and in the river itself).
  const RIVERSIDE_BAND_M = geodata.riverside?.bandM ?? 30;
  // Flagged rivers: the Tamsui (issue #137) and, since issue #186,
  // the Keelung's Dazhi reach — the builder scopes the Keelung flag
  // to the airport-north strip, so this verdict stays strip-local
  // there while the Tamsui band runs tile-wide as before.
  const tamsuiRings = [];
  for (const w of geodata.water || []) if (w.river) tamsuiRings.push({ ring: w.ring, bb: ringBbox(w.ring) });
  const nearTamsui = (x, z) => {
    for (const p of tamsuiRings) {
      if (x < p.bb.minX - RIVERSIDE_BAND_M || x > p.bb.maxX + RIVERSIDE_BAND_M ||
          z < p.bb.minZ - RIVERSIDE_BAND_M || z > p.bb.maxZ + RIVERSIDE_BAND_M) continue;
      if (distToRing(x, z, p.ring) < RIVERSIDE_BAND_M) return true;
    }
    return false;
  };
  // Issue #134: Songshan Airport is a special site — no procedural
  // lots inside the aerodrome boundary (geodata.airfield.site, from
  // OSM relation 5421750), tested exactly like green land. The
  // terminal and parking structures are hand-built work (#135); the
  // site stays clean for them.
  const airfieldPolys = [];
  for (const s of geodata.airfield?.site || []) airfieldPolys.push({ ring: s.ring, bb: ringBbox(s.ring) });
  const inAirfield = (x, z) => {
    for (const p of airfieldPolys) {
      if (x < p.bb.minX || x > p.bb.maxX || z < p.bb.minZ || z > p.bb.maxZ) continue;
      if (pointInRing(x, z, p.ring)) return true;
    }
    return false;
  };
  const nearAirfield = (x, z) => {
    for (const p of airfieldPolys) {
      if (x < p.bb.minX - CORNER_CLEARANCE || x > p.bb.maxX + CORNER_CLEARANCE ||
          z < p.bb.minZ - CORNER_CLEARANCE || z > p.bb.maxZ + CORNER_CLEARANCE) continue;
      if (pointInRing(x, z, p.ring)) return true;
      if (distToRing(x, z, p.ring) < CORNER_CLEARANCE) return true;
    }
    return false;
  };
  // Issues #149/#186: the National Palace Museum grounds are a
  // special site on the airfield pattern (geodata.npmSite.site, from
  // OSM way 827791918) — no procedural lots on the terraces/gardens;
  // the museum itself is a registry landmark.
  const npmSitePolys = [];
  for (const s of geodata.npmSite?.site || []) npmSitePolys.push({ ring: s.ring, bb: ringBbox(s.ring) });
  const inNpmSite = (x, z) => {
    for (const p of npmSitePolys) {
      if (x < p.bb.minX || x > p.bb.maxX || z < p.bb.minZ || z > p.bb.maxZ) continue;
      if (pointInRing(x, z, p.ring)) return true;
    }
    return false;
  };
  const nearNpmSite = (x, z) => {
    for (const p of npmSitePolys) {
      if (x < p.bb.minX - CORNER_CLEARANCE || x > p.bb.maxX + CORNER_CLEARANCE ||
          z < p.bb.minZ - CORNER_CLEARANCE || z > p.bb.maxZ + CORNER_CLEARANCE) continue;
      if (pointInRing(x, z, p.ring)) return true;
      if (distToRing(x, z, p.ring) < CORNER_CLEARANCE) return true;
    }
    return false;
  };
  // Issue #213: interchange-loop interiors — land enclosed by
  // interchange carriageways (cloverleaf infields and the pockets
  // between carriageways), derived at build time into
  // geodata.loopSites by tools/taipei/build-loops.mjs. The lot
  // gauntlet's road tests clear the carriageways themselves but
  // not the ground they enclose, and OSM's green layer tags only
  // some infields; this class clears the rest, tested exactly
  // like the airfield site. A geodata without the layer (an older
  // build) plans exactly as before.
  const loopPolys = [];
  for (const s of geodata.loopSites || []) loopPolys.push({ ring: s.ring, bb: ringBbox(s.ring) });
  const inLoop = (x, z) => {
    for (const p of loopPolys) {
      if (x < p.bb.minX || x > p.bb.maxX || z < p.bb.minZ || z > p.bb.maxZ) continue;
      if (pointInRing(x, z, p.ring)) return true;
    }
    return false;
  };
  const nearLoop = (x, z) => {
    for (const p of loopPolys) {
      if (x < p.bb.minX - CORNER_CLEARANCE || x > p.bb.maxX + CORNER_CLEARANCE ||
          z < p.bb.minZ - CORNER_CLEARANCE || z > p.bb.maxZ + CORNER_CLEARANCE) continue;
      if (pointInRing(x, z, p.ring)) return true;
      if (distToRing(x, z, p.ring) < CORNER_CLEARANCE) return true;
    }
    return false;
  };

  // Issue #221: school grounds (geodata.schools — every clipped
  // piece of every education ground, generated or skipped) exclude
  // procedural lots by the same two verdicts as the airfield,
  // counted separately. The campuses themselves are generated by
  // planSchoolCampuses (below, where the landmark sites and the
  // carriageways exist) and join plan.siteStructures; this ring
  // verdict is the lot-proofing, so a skipped ground — registry,
  // subsumed, footprint-scale, no-fit — still clears its land.
  const schoolPolys = [];
  for (const s of geodata.schools || []) schoolPolys.push({ ring: s.ring, bb: ringBbox(s.ring) });
  const inSchool = (x, z) => {
    for (const p of schoolPolys) {
      if (x < p.bb.minX || x > p.bb.maxX || z < p.bb.minZ || z > p.bb.maxZ) continue;
      if (pointInRing(x, z, p.ring)) return true;
    }
    return false;
  };
  const nearSchool = (x, z) => {
    for (const p of schoolPolys) {
      if (x < p.bb.minX - CORNER_CLEARANCE || x > p.bb.maxX + CORNER_CLEARANCE ||
          z < p.bb.minZ - CORNER_CLEARANCE || z > p.bb.maxZ + CORNER_CLEARANCE) continue;
      if (pointInRing(x, z, p.ring)) return true;
      if (distToRing(x, z, p.ring) < CORNER_CLEARANCE) return true;
    }
    return false;
  };

  // Issue #128: the real-height join. geodata.heights (built by
  // tools/taipei/build-heights.py from the OGDL permit + door
  // datasets and OSM height/levels tags) is sampled per lot in
  // strict priority order — permit footprint over the lot centre,
  // then an OSM footprint there, then the door floors of the lot's
  // block face (below), then the neighbourhood field (second pass,
  // after the lot loop), then the procedural bands. Real signals
  // are never clamped to the bands: where the data says a tower
  // stands, the tower's height stands (the #115 study: Xinyi's real
  // massing far exceeds the 25–60 m core band). A geodata without
  // the layer plans exactly as before.
  const heightLayer = geodata.heights && Array.isArray(geodata.heights.footprints) ? geodata.heights : null;
  const FP_CELL = 48;
  const fpKey = (gx, gz) => gx * 100003 + gz;
  const fpGrid = new Map();
  // Issue #219: every footprint entry also carries its span, its
  // centre and the height it would donate (implied), precomputed
  // once — the sanity guards below and the stepped-massing pass
  // after the lot loop both read them.
  const fpEntries = [];
  if (heightLayer) {
    for (const f of heightLayer.footprints) {
      const bb = ringBbox(f.ring);
      const e = {
        idx: fpEntries.length, ring: f.ring, bb, src: f.src, floors: f.floors, height: f.height,
        span: Math.max(bb.maxX - bb.minX, bb.maxZ - bb.minZ),
        cx: (bb.minX + bb.maxX) / 2, cz: (bb.minZ + bb.maxZ) / 2,
        implied: f.src === 'permit'
          ? (f.floors > 0 ? f.floors * HEIGHT_JOIN.permitM : 0)
          : (f.height > 0 ? f.height : (f.floors > 0 ? f.floors * HEIGHT_JOIN.osmLevelsM : 0)),
        blocked: null,
      };
      fpEntries.push(e);
      const gx0 = Math.floor(e.bb.minX / FP_CELL), gx1 = Math.floor(e.bb.maxX / FP_CELL);
      const gz0 = Math.floor(e.bb.minZ / FP_CELL), gz1 = Math.floor(e.bb.maxZ / FP_CELL);
      for (let gx = gx0; gx <= gx1; gx++) for (let gz = gz0; gz <= gz1; gz++) {
        const k = fpKey(gx, gz);
        if (!fpGrid.has(k)) fpGrid.set(k, []);
        fpGrid.get(k).push(e);
      }
    }
  }
  // Tiers 1–2: the signal of the footprint over a point. Permits
  // win over OSM wherever both contain the point (a surveyed permit
  // outline outranks a mapper's tag), so the scan completes before
  // any OSM hit is returned.
  const footprintSignalAt = (x, z) => {
    if (!heightLayer) return null;
    const bucket = fpGrid.get(fpKey(Math.floor(x / FP_CELL), Math.floor(z / FP_CELL)));
    if (!bucket) return null;
    let permit = null, osm = null;
    for (const e of bucket) {
      if (x < e.bb.minX || x > e.bb.maxX || z < e.bb.minZ || z > e.bb.maxZ) continue;
      if (!pointInRing(x, z, e.ring)) continue;
      // Issue #219: a blocked donor (uncorroborated parcel-scale
      // or extreme claim, see the guard pass below) does not
      // speak; the scan continues so a valid second signal under
      // the same point still can.
      if (e.blocked) continue;
      if (e.src === 'permit' && e.floors > 0) { if (!permit) permit = e; }
      else if (e.src === 'osm' && !osm) osm = e;
    }
    if (permit) return { src: 'permit', floors: permit.floors, fpIdx: permit.idx };
    if (osm) {
      if (osm.height > 0) return { src: 'osm-height', height: osm.height, fpIdx: osm.idx };
      if (osm.floors > 0) return { src: 'osm-levels', floors: osm.floors, fpIdx: osm.idx };
    }
    return null;
  };
  // Tier 3 support: door plate points (flat [x, z, maxFloors]) on a
  // grid. A plate point samples the WHOLE building at its address —
  // the join therefore never reads a single door for a lot; each
  // block face pools its doors and speaks by their median (the
  // per-face pools are built in the block loop, where the faces
  // live). The #115 study's per-lot nearest-door join oscillated
  // 3 m -> 35 m along one real row of houses; a face median cannot.
  const DOOR_CELL = 24;
  const doorPts = heightLayer && Array.isArray(heightLayer.doors) ? heightLayer.doors : null;
  const doorGrid = new Map();
  if (doorPts) {
    for (let i = 0; i + 2 < doorPts.length; i += 3) {
      const k = fpKey(Math.floor(doorPts[i] / DOOR_CELL), Math.floor(doorPts[i + 1] / DOOR_CELL));
      if (!doorGrid.has(k)) doorGrid.set(k, []);
      doorGrid.get(k).push(i / 3);
    }
  }
  const medianOf = (vals) => {
    const s = [...vals].sort((a, b) => a - b);
    return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
  };

  // Issue #219: the join's sanity guards, precomputed per donor.
  // The census (on the issue) found the class: permit/OSM outlines
  // at PARCEL scale donating a whole block's floor count to every
  // lot inside (a 55F permit on a 161 x 152 m parcel made eight
  // 165 m lots in low-rise Shilin), and extreme single-source
  // claims with no second source anywhere near. A donor is
  // GUARDED when its span is parcel-scale (> parcelSpanM) or its
  // implied height is extreme (>= extremeHeightM); a guarded
  // donor still speaks only when CORROBORATED — a second footprint
  // supporting at least corrFrac of the claim with its bbox within
  // corrGapM, or door plates within corrDoorGrowM of the bbox
  // whose tallest floor, at the door factor, supports the same
  // share. Every legitimate extreme in the census is corroborated
  // (the Xinyi 54F permit by an OSM 266 m outline and 54F doors;
  // the twin 43F permits by each other); the Shilin parcel and the
  // 112 m / 165 m-span OSM outline in Beitou have nothing. Blocked
  // donors are skipped by footprintSignalAt, so their lots fall
  // through to the door / field / procedural tiers.
  if (heightLayer) {
    const CORR_CELL = 128;
    const corrGrid = new Map();
    for (const e of fpEntries) {
      const gx0 = Math.floor((e.bb.minX - HEIGHT_JOIN.corrGapM) / CORR_CELL), gx1 = Math.floor((e.bb.maxX + HEIGHT_JOIN.corrGapM) / CORR_CELL);
      const gz0 = Math.floor((e.bb.minZ - HEIGHT_JOIN.corrGapM) / CORR_CELL), gz1 = Math.floor((e.bb.maxZ + HEIGHT_JOIN.corrGapM) / CORR_CELL);
      for (let gx = gx0; gx <= gx1; gx++) for (let gz = gz0; gz <= gz1; gz++) {
        const k = fpKey(gx, gz);
        if (!corrGrid.has(k)) corrGrid.set(k, []);
        corrGrid.get(k).push(e);
      }
    }
    const bboxGap = (a, b) => Math.hypot(
      Math.max(0, Math.max(a.minX - b.maxX, b.minX - a.maxX)),
      Math.max(0, Math.max(a.minZ - b.maxZ, b.minZ - a.maxZ)));
    for (const e of fpEntries) {
      if (!e.implied) continue;
      const parcel = e.span > HEIGHT_JOIN.parcelSpanM;
      if (!parcel && e.implied < HEIGHT_JOIN.extremeHeightM) continue;
      const bar = HEIGHT_JOIN.corrFrac * e.implied;
      let corr = false;
      const gx0 = Math.floor((e.bb.minX - HEIGHT_JOIN.corrGapM) / CORR_CELL), gx1 = Math.floor((e.bb.maxX + HEIGHT_JOIN.corrGapM) / CORR_CELL);
      const gz0 = Math.floor((e.bb.minZ - HEIGHT_JOIN.corrGapM) / CORR_CELL), gz1 = Math.floor((e.bb.maxZ + HEIGHT_JOIN.corrGapM) / CORR_CELL);
      for (let gx = gx0; gx <= gx1 && !corr; gx++) for (let gz = gz0; gz <= gz1 && !corr; gz++) {
        for (const g of corrGrid.get(fpKey(gx, gz)) || []) {
          if (g === e || !g.implied || g.implied < bar) continue;
          if (bboxGap(e.bb, g.bb) <= HEIGHT_JOIN.corrGapM) { corr = true; break; }
        }
      }
      if (!corr && doorPts) {
        const grow = HEIGHT_JOIN.corrDoorGrowM;
        const dgx0 = Math.floor((e.bb.minX - grow) / DOOR_CELL), dgx1 = Math.floor((e.bb.maxX + grow) / DOOR_CELL);
        const dgz0 = Math.floor((e.bb.minZ - grow) / DOOR_CELL), dgz1 = Math.floor((e.bb.maxZ + grow) / DOOR_CELL);
        for (let gx = dgx0; gx <= dgx1 && !corr; gx++) for (let gz = dgz0; gz <= dgz1 && !corr; gz++) {
          for (const di of doorGrid.get(fpKey(gx, gz)) || []) {
            const dx = doorPts[di * 3], dz = doorPts[di * 3 + 1];
            if (dx < e.bb.minX - grow || dx > e.bb.maxX + grow || dz < e.bb.minZ - grow || dz > e.bb.maxZ + grow) continue;
            if (doorPts[di * 3 + 2] * HEIGHT_JOIN.doorM >= bar) { corr = true; break; }
          }
        }
      }
      if (!corr) {
        e.blocked = parcel ? 'parcel' : 'extreme';
        if (parcel) stats.heightsGuardParcel++; else stats.heightsGuardExtreme++;
      }
    }
  }

  // Support piers (validate's and taipei-mrt's rule): no pier point
  // — elevated-road or MRT deck — may stand inside a planned lot's
  // footprint. The builders placed both pier sets against the
  // pre-#124 plan, so the block loop owns the test now — the #185
  // pull has always re-checked its moved lots the same way. Tested
  // on the candidate's own frame, grown 0.1 m for the emitted lots'
  // 0.1 m rounding, which is what the audits use.
  const pierPtsAll = [...((geodata.elevatedRoads && geodata.elevatedRoads.piers) || []), ...((geodata.mrtDecks && geodata.mrtDecks.piers) || [])];
  const PIER_CELL_M = 64;
  const pierGridAll = new Map();
  for (const p of pierPtsAll) {
    const k = fpKey(Math.floor(p.x / PIER_CELL_M), Math.floor(p.z / PIER_CELL_M));
    let bucket = pierGridAll.get(k);
    if (!bucket) pierGridAll.set(k, bucket = []);
    bucket.push(p);
  }
  const pierHit = (cx, cz, w, d, cosT, sinT) => {
    const gx = Math.floor(cx / PIER_CELL_M), gz = Math.floor(cz / PIER_CELL_M);
    for (let ix = gx - 1; ix <= gx + 1; ix++) for (let iz = gz - 1; iz <= gz + 1; iz++) {
      for (const p of pierGridAll.get(fpKey(ix, iz)) || []) {
        const dx = p.x - cx, dz = p.z - cz;
        if (Math.abs(dx) <= w / 2 + 0.1 && Math.abs(dz) <= d / 2 + 0.1) return true;
        if (Math.abs(dx * cosT + dz * sinT) <= w / 2 + 0.1 && Math.abs(-dx * sinT + dz * cosT) <= d / 2 + 0.1) return true;
      }
    }
    return false;
  };

  // Issue #124: the fine-grain classifier. Door plates are the
  // densest real-fabric signal the tile carries (137k points): old
  // walk-up fabric registers many plates per hectare of block land,
  // planned big-parcel districts few. Count the plates inside the
  // block's bbox on the door grid built above; the threshold and the
  // calibration live in the #124 study (Datong median ~72/ha,
  // Guangfu ~35/ha; ≥ 60 classes 74% / 31% / 17% of the three sample
  // districts' land as fine). No door layer → no fine blocks, so
  // synthetic geodata plans exactly as before.
  const FINE_DOORS_PER_HA = 60;
  const blockDoorCount = (bb) => {
    if (!doorPts) return 0;
    let n = 0;
    const gx0 = Math.floor(bb.minX / DOOR_CELL), gx1 = Math.floor(bb.maxX / DOOR_CELL);
    const gz0 = Math.floor(bb.minZ / DOOR_CELL), gz1 = Math.floor(bb.maxZ / DOOR_CELL);
    for (let gx = gx0; gx <= gx1; gx++) for (let gz = gz0; gz <= gz1; gz++) {
      const bucket = doorGrid.get(fpKey(gx, gz));
      if (!bucket) continue;
      for (const di of bucket) {
        const x = doorPts[di * 3], z = doorPts[di * 3 + 1];
        if (x >= bb.minX && x <= bb.maxX && z >= bb.minZ && z <= bb.maxZ) n++;
      }
    }
    return n;
  };

  // Road ribbons the lots must keep off: merged roadbeds for carriageways
  // (raw carriageway ways as fallback), plus the non-carriageway paths.
  const carriageways = Array.isArray(geodata.roadbeds) && geodata.roadbeds.length
    ? geodata.roadbeds
    : (geodata.roads || []).filter((r) => !NON_CARRIAGEWAY.has(r.highway));
  const paths = (geodata.roads || []).filter((r) => NON_CARRIAGEWAY.has(r.highway));
  const { grid, key } = buildSegmentGrid([...carriageways, ...paths]);
  const roadInfoAt = (x, z) => {
    const bucket = grid.get(key(Math.floor(x / GRID_CELL), Math.floor(z / GRID_CELL)));
    let clearance = Infinity, rank = 0;
    if (bucket) {
      for (const s of bucket) {
        const d = distToSegment(x, z, s.ax, s.az, s.bx, s.bz);
        if (d - s.half < clearance) clearance = d - s.half;
        if (d < QUERY_R && s.rank > rank) rank = s.rank;
      }
    }
    return { clearance, rank };
  };
  // Issue #106: the best road class whose ribbon edge actually comes
  // within `reach` of a point (roadInfoAt's rank windows a flat 34 m,
  // which lets a crossing arterial claim faces it never fronts). Used
  // to classify each block face by the road that fronts IT.
  const frontageRankAt = (x, z, reach) => {
    const bucket = grid.get(key(Math.floor(x / GRID_CELL), Math.floor(z / GRID_CELL)));
    let rank = 0;
    if (bucket) {
      for (const s of bucket) {
        if (distToSegment(x, z, s.ax, s.az, s.bx, s.bz) - s.half <= reach && s.rank > rank) rank = s.rank;
      }
    }
    return rank;
  };

  // Exact ribbon verdicts (issue #65), over the same carriageway +
  // path set as the segment grid: 'road' when the margin-grown
  // footprint intersects a ribbon, 'median' when the lot is flanked
  // on opposite sides by same-name carriageway ribbons (the divided
  // span of one road — its median/separator strips are raster land
  // between separate beds, so no ribbon covers them), else null.
  const ribbonRects = [...buildRibbonRects(carriageways, true), ...buildRibbonRects(paths, false)];
  const ribbonGrid = buildRibbonGrid(ribbonRects);
  const ribbonVerdict = (cx, cz, w, d) => {
    const minX = cx - w / 2, maxX = cx + w / 2, minZ = cz - d / 2, maxZ = cz + d / 2;
    const gMinX = minX - ROAD_MARGIN_M, gMaxX = maxX + ROAD_MARGIN_M;
    const gMinZ = minZ - ROAD_MARGIN_M, gMaxZ = maxZ + ROAD_MARGIN_M;
    const west = new Map(), east = new Map(), north = new Map(), south = new Map();
    const seen = new Set();
    const gx0 = Math.floor(minX / RIBBON_GRID_CELL), gx1 = Math.floor(maxX / RIBBON_GRID_CELL);
    const gz0 = Math.floor(minZ / RIBBON_GRID_CELL), gz1 = Math.floor(maxZ / RIBBON_GRID_CELL);
    for (let gx = gx0; gx <= gx1; gx++) for (let gz = gz0; gz <= gz1; gz++) {
      const bucket = ribbonGrid.grid.get(ribbonGrid.key(gx, gz));
      if (!bucket) continue;
      for (const idx of bucket) {
        if (seen.has(idx)) continue;
        seen.add(idx);
        const r = ribbonRects[idx];
        if (r.maxX >= gMinX && r.minX <= gMaxX && r.maxZ >= gMinZ && r.minZ <= gMaxZ
          && ribbonHitsLot(r, gMinX, gMaxX, gMinZ, gMaxZ)) return 'road';
        if (r.flank && r.name) {
          const spanZ = ribbonSpanAtZ(r, cz);
          if (spanZ) {
            if (spanZ[1] <= minX + 0.5) {
              const dd = minX - spanZ[1];
              if (dd < (west.get(r.name) ?? Infinity)) west.set(r.name, dd);
            }
            if (spanZ[0] >= maxX - 0.5) {
              const dd = spanZ[0] - maxX;
              if (dd < (east.get(r.name) ?? Infinity)) east.set(r.name, dd);
            }
          }
          const spanX = ribbonSpanAtX(r, cx);
          if (spanX) {
            if (spanX[1] <= minZ + 0.5) {
              const dd = minZ - spanX[1];
              if (dd < (north.get(r.name) ?? Infinity)) north.set(r.name, dd);
            }
            if (spanX[0] >= maxZ - 0.5) {
              const dd = spanX[0] - maxZ;
              if (dd < (south.get(r.name) ?? Infinity)) south.set(r.name, dd);
            }
          }
        }
      }
    }
    for (const [name, dd] of west) {
      if (dd <= CORRIDOR_GAP_MAX_M && (east.get(name) ?? Infinity) <= CORRIDOR_GAP_MAX_M) return 'median';
    }
    for (const [name, dd] of north) {
      if (dd <= CORRIDOR_GAP_MAX_M && (south.get(name) ?? Infinity) <= CORRIDOR_GAP_MAX_M) return 'median';
    }
    return null;
  };

  // Issue #62: block frontage angles come from the same carriageway
  // set the ribbons are built from, and a turned lot's road test is
  // an exact SAT of its margin-grown true footprint against the
  // ribbon rects (the axis ribbonVerdict only ever sees the lot's
  // axis twin — the planner loop runs both, see below).
  const frontageIndex = buildFrontageIndex(carriageways);
  const rotatedRoadHit = (cx, cz, w, d, cosT, sinT) => {
    const grown = lotCorners(cx, cz, w + 2 * ROAD_MARGIN_M, d + 2 * ROAD_MARGIN_M, cosT, sinT);
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const [px, pz] of grown) {
      if (px < minX) minX = px;
      if (px > maxX) maxX = px;
      if (pz < minZ) minZ = pz;
      if (pz > maxZ) maxZ = pz;
    }
    const seen = new Set();
    const gx0 = Math.floor(minX / RIBBON_GRID_CELL), gx1 = Math.floor(maxX / RIBBON_GRID_CELL);
    const gz0 = Math.floor(minZ / RIBBON_GRID_CELL), gz1 = Math.floor(maxZ / RIBBON_GRID_CELL);
    for (let gx = gx0; gx <= gx1; gx++) for (let gz = gz0; gz <= gz1; gz++) {
      const bucket = ribbonGrid.grid.get(ribbonGrid.key(gx, gz));
      if (!bucket) continue;
      for (const idx of bucket) {
        if (seen.has(idx)) continue;
        seen.add(idx);
        const r = ribbonRects[idx];
        if (r.maxX < minX || r.minX > maxX || r.maxZ < minZ || r.minZ > maxZ) continue;
        const c = r.corners;
        const rc = [[c[0], c[1]], [c[2], c[3]], [c[4], c[5]], [c[6], c[7]]];
        if (quadsIntersect(grown, rc)) return true;
      }
    }
    return false;
  };

  // ---- MRT track clearance (issue #139) ----
  // No lot may stand on the track bed or pierce the guideway. The
  // test geometry is the emitted mrtDecks lines themselves (the
  // pipeline pre-builds the deck lines before the plan, so the
  // planner tests exactly what the renderer draws, identically in
  // the pipeline, the boot and the tests): per segment a butt-cap
  // rect at the line's width, classed at-grade by the renderer's
  // own low-bed rule. A lot whose margin-grown footprint intersects
  // an at-grade rect drops outright; against an elevated rect only
  // a lot tall enough to reach the deck underside (minus a
  // clearance) drops — low lots under a viaduct are real Taipei
  // and stay.
  const TRACK_MARGIN_M = 0.5;      // footprint clearance off the track rect, as for road ribbons
  const TRACK_CLEARANCE_M = 1.0;   // a kept lot's top stays this far below the underside
  const TRACK_LOW_BED_MAX = 0.5;   // mirrors LOW_BED_MAX in js/taipei-viaduct.js
  const trackDepth = (geodata.mrtDecks && geodata.mrtDecks.deckDepth) ?? 1.8;
  const trackRects = [];
  for (const line of (geodata.mrtDecks && geodata.mrtDecks.lines) || []) {
    const half = Math.max((line.width || 6) / 2, 0.75);
    const pts = line.pts || [];
    for (let i = 0; i + 3 < pts.length; i += 2) {
      const ax = pts[i], az = pts[i + 1], bx = pts[i + 2], bz = pts[i + 3];
      const dx = bx - ax, dz = bz - az, len = Math.hypot(dx, dz);
      if (len < 0.01) continue;
      const ux = dx / len, uz = dz / len;
      const nx = (-dz / len) * half, nz = (dx / len) * half;
      const xs = [ax + nx, bx + nx, bx - nx, ax - nx];
      const zs = [az + nz, bz + nz, bz - nz, az - nz];
      const hA = line.h[i / 2], hB = line.h[i / 2 + 1];
      trackRects.push({
        ax, az, bx, bz, ux, uz, hA, hB,
        atGrade: Math.max(hA, hB) < TRACK_LOW_BED_MAX,
        minX: Math.min(...xs), maxX: Math.max(...xs),
        minZ: Math.min(...zs), maxZ: Math.max(...zs),
        corners: [xs[0], zs[0], xs[1], zs[1], xs[2], zs[2], xs[3], zs[3]],
      });
    }
  }
  const trackGrid = trackRects.length ? buildRibbonGrid(trackRects) : null;
  // Verdict for one candidate footprint: { bed, under } — bed when
  // the margin-grown footprint crosses an at-grade track rect;
  // under = the lowest deck underside (m) along the elevated rects
  // it crosses (Infinity when it crosses none). `grown` is the
  // margin-grown footprint as corner pairs.
  const trackVerdict = (cx, cz, grown, gMinX, gMaxX, gMinZ, gMaxZ) => {
    const out = { bed: false, under: Infinity };
    if (!trackGrid) return out;
    const seen = new Set();
    const gx0 = Math.floor(gMinX / RIBBON_GRID_CELL), gx1 = Math.floor(gMaxX / RIBBON_GRID_CELL);
    const gz0 = Math.floor(gMinZ / RIBBON_GRID_CELL), gz1 = Math.floor(gMaxZ / RIBBON_GRID_CELL);
    for (let gx = gx0; gx <= gx1; gx++) for (let gz = gz0; gz <= gz1; gz++) {
      const bucket = trackGrid.grid.get(trackGrid.key(gx, gz));
      if (!bucket) continue;
      for (const idx of bucket) {
        if (seen.has(idx)) continue;
        seen.add(idx);
        const r = trackRects[idx];
        if (r.maxX < gMinX || r.minX > gMaxX || r.maxZ < gMinZ || r.minZ > gMaxZ) continue;
        const rc = [[r.corners[0], r.corners[1]], [r.corners[2], r.corners[3]], [r.corners[4], r.corners[5]], [r.corners[6], r.corners[7]]];
        if (!quadsIntersect(grown, rc)) continue;
        if (r.atGrade) { out.bed = true; continue; }
        // Lowest underside along the segment's run through the
        // footprint: sample the AABB-clipped ends plus the point
        // nearest the lot centre (the slab clip is the build-
        // elevated.mjs pattern).
        const dx = r.bx - r.ax, dz = r.bz - r.az;
        const L2 = dx * dx + dz * dz || 1e-9;
        let lo = 0, hi = 1, ok = true;
        for (const [p, qv] of [[-dx, r.ax - gMinX], [dx, gMaxX - r.ax], [-dz, r.az - gMinZ], [dz, gMaxZ - r.az]]) {
          if (Math.abs(p) < 1e-12) { if (qv < 0) { ok = false; break; } continue; }
          const t = qv / p;
          if (p < 0) lo = Math.max(lo, t); else hi = Math.min(hi, t);
          if (lo > hi) { ok = false; break; }
        }
        const ts = ok ? [lo, hi] : [];
        const tc = ((cx - r.ax) * dx + (cz - r.az) * dz) / L2;
        ts.push(Math.max(0, Math.min(1, tc)));
        for (const t of ts) {
          const u = r.hA + (r.hB - r.hA) * t - trackDepth;
          if (u < out.under) out.under = u;
        }
      }
    }
    return out;
  };

  const t101 = (geodata.landmarks || {})['Taipei 101'];
  const towerSite = t101
    ? { minX: t101.x - t101.w / 2, maxX: t101.x + t101.w / 2, minZ: t101.z - t101.d / 2, maxZ: t101.z + t101.d / 2 }
    : null;

  // Landmark structures (issue #26): resolved against the tile
  // frame's real origin, and every exclusion rectangle they register
  // (structure sites + City Hall's open plaza) joins the 101 site in
  // keeping generic lots off.
  // Sandbox (?sandbox=, js/taipei-sandbox.js): the boot passes opts.bounds
  // (the sandbox box) so registry/site structures whose pin falls outside
  // the box never render. The registry is static code, not geodata, so the
  // geo filter alone cannot keep them out; the planner's lot union
  // (frame.boxes) already keeps generic lots inside. Without bounds this
  // is a no-op and the plan is unchanged.
  const bounds = opts.bounds || null;
  const inBounds = (x, z) => !bounds || (x >= bounds.minX && x <= bounds.maxX && z >= bounds.minZ && z <= bounds.maxZ);
  const originLatLon = (geodata.frame && geodata.frame.originLatLon) || [25.033, 121.565];
  let landmarkTowers = LANDMARK_STRUCTURES.map((def) => resolveLandmark(def, originLatLon));
  if (bounds) landmarkTowers = landmarkTowers.filter((s) => inBounds(s.x, s.z));
  const landmarkSites = landmarkTowers.flatMap((s) => s.sites);
  // Songshan Airport site structures (issue #135): resolved like
  // landmarks but kept off the registry — the plan carries them
  // separately and their site rects join the exclusions (inside
  // the #134 airfield the lot rule already clears the ground;
  // the rects keep the terminal frontage clear regardless).
  const siteStructures = AIRPORT_SITE_STRUCTURES.map((def) => resolveLandmark(def, originLatLon));
  const siteStructureSites = siteStructures.flatMap((s) => s.sites);
  // Issue #221: procedurally generated school campuses join the
  // site structures and render through the same massing path. Their
  // grounds exclude lots by the exact ring verdict (schoolPolys
  // above), so the campuses' bbox sites deliberately do NOT join
  // exclusionSites — an irregular campus bbox would clear whole
  // neighbouring city blocks that are not campus land.
  const schoolPlan = planSchoolCampuses(geodata, landmarkSites, carriageways, originLatLon, opts.groundAt);
  for (const s of schoolPlan.structures) siteStructures.push(s);
  if (bounds) {
    // Airport structures outside the box drop here (their exclusion rects
    // were already computed above — harmless outside the box). School
    // structures are already inside via the geo filter; this is a
    // belt-and-braces check on their pins.
    for (let i = siteStructures.length - 1; i >= 0; i--) {
      if (!inBounds(siteStructures[i].x, siteStructures[i].z)) siteStructures.splice(i, 1);
    }
  }
  // Issue #132: drape lifts — when the boot injects opts.groundAt,
  // every registry/site structure records its lift (the draped
  // ground at its centre); the renderer (createTaipeiLandmarkTowers)
  // and the colliders (structureColliders) apply it. Without
  // groundAt the plan carries no lift field at all.
  if (typeof opts.groundAt === 'function') {
    for (const s of [...landmarkTowers, ...siteStructures]) {
      const lift = opts.groundAt(s.x, s.z);
      if (lift > 0) s.lift = lift;
    }
  }
  // Issue #333: capsule placeholders expand here — the planner is the
  // only place that knows whether the boot injected groundAt, and the
  // only place with the anchor + lift the baked vertices need. Bare
  // plans expand to the flat capsule (identical to the
  // trackCapsuleParts call the placeholder replaces); draped plans
  // expand to the 2-part draped mesh. No other consumer ever sees
  // the `capsule` type.
  // Issue #363: school tracks join the capsule expansion too — the
  // generator emits a `capsule` placeholder for a draped campus
  // (flat trackCapsuleParts on a bare plan), and this loop is the
  // only place with the anchor + lift the baked mesh needs.
  for (const s of [...landmarkTowers, ...siteStructures]) {
    if (!s.parts.some((p) => p.type === 'capsule')) continue;
    const groundAt = typeof opts.groundAt === 'function' ? opts.groundAt : null;
    const lift = groundAt ? groundAt(s.x, s.z) : 0;
    s.parts = s.parts.flatMap((p) => (p.type === 'capsule' ? expandCapsuleParts(p, s, groundAt, lift) : p));
  }
  // Issue #353: `cksroof` placeholders expand here — the Memorial
  // Hall's smooth octagonal roof is a baked-vertex mesh (same
  // precedent as the capsule above); no other consumer ever sees the
  // `cksroof` type.
  for (const s of landmarkTowers) {
    if (!s.parts.some((p) => p.type === 'cksroof')) continue;
    s.parts = s.parts.flatMap((p) => (p.type === 'cksroof' ? expandCksRoofParts(p) : p));
  }
  // Issue #364: `hiproof` placeholders expand here — smooth hip roofs
  // as baked-vertex meshes (the #353 cksroof precedent, generalised);
  // no other consumer ever sees the `hiproof` type.
  for (const s of landmarkTowers) {
    if (!s.parts.some((p) => p.type === 'hiproof')) continue;
    s.parts = s.parts.flatMap((p) => (p.type === 'hiproof' ? expandHipRoofParts(p) : p));
  }
  // MRT elevated stations (issue #118): the structures straddle the
  // guideway corridor, so their footprint bounding boxes join the
  // exclusion sites — no generic lot is planned through a station.
  // (Stations are deliberately NOT landmark-registry entries: a
  // straddling footprint cannot satisfy the registry's plan-view
  // no-road-overlap invariant.)
  const mrtSites = (geodata.mrtStations || []).map((s) => {
    // Footprint half extents of the rendered station structures —
    // mirrors mrtStationFootprint in js/taipei-mrt-stations.js (this
    // module stays import-free by convention; keep the two in sync).
    const L = s.length || 112;
    const Wd = s.width || (s.kind === 'jiantan' ? 24 : s.kind === 'beitou' ? 33 : s.kind === 'at-grade' ? 16.5 : s.kind === 'wenhu' ? 20 : s.kind === 'wenhu-open' ? 20 : s.kind === 'entrance' ? 7 : 21.5);
    const hw = s.kind === 'jiantan' ? (Wd + 2) / 2 : s.kind === 'beitou' ? (Wd + 2.6) / 2 : s.kind === 'xinbeitou' ? (Wd + 1.2) / 2 : s.kind === 'at-grade' ? (Wd + 4.6) / 2 : s.kind === 'wenhu' ? (Wd + 1.6) / 2 : s.kind === 'wenhu-open' ? (Wd + 2.2) / 2 : s.kind === 'entrance' ? (Wd + 1.6) / 2 : (Wd + 1.9) / 2;
    const hl = s.kind === 'jiantan' ? 122 : s.kind === 'beitou' ? (L + 4) / 2 : s.kind === 'xinbeitou' ? (L + 2.4) / 2 : s.kind === 'wenhu' ? (L + 1.2) / 2 : s.kind === 'wenhu-open' ? (L + 1.2) / 2 : s.kind === 'entrance' ? (L + 1.6) / 2 : L / 2;
    const cy = Math.cos(s.yaw), sy = Math.sin(s.yaw);
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const [lx, lz] of [[-hw, -hl], [hw, -hl], [hw, hl], [-hw, hl]]) {
      const px = s.x + lx * cy + lz * sy, pz = s.z - lx * sy + lz * cy;
      if (px < minX) minX = px;
      if (px > maxX) maxX = px;
      if (pz < minZ) minZ = pz;
      if (pz > maxZ) maxZ = pz;
    }
    return { minX, maxX, minZ, maxZ };
  });
  // Beitou depot (issue #139): the site rect the digest fitted over
  // the yard fan + halls joins the exclusions — but as an exact
  // rotated-rect test, not an AABB: the rect runs ~1.5 km at the
  // fan's diagonal yaw, and its AABB would swallow whole
  // neighbourhood blocks at the corners. The candidate's own
  // AABB corners are transformed into the site frame (the same
  // conservative square bound the AABB site test uses).
  const depotRect = (() => {
    const dep = geodata.mrtDepot;
    if (!dep || !dep.site) return null;
    return {
      x: dep.x, z: dep.z, cos: Math.cos(dep.yaw), sin: Math.sin(dep.yaw),
      dAlong: dep.site.dAlong, dAcross: dep.site.dAcross,
      hAlong: dep.site.along / 2, hAcross: dep.site.across / 2,
    };
  })();
  const depotHit = (cx, cz, hw, hd) => {
    if (!depotRect) return false;
    let mnA = Infinity, mxA = -Infinity, mnL = Infinity, mxL = -Infinity;
    for (const [ox, oz] of [[-hw, -hd], [hw, -hd], [hw, hd], [-hw, hd]]) {
      const dx = cx + ox - depotRect.x, dz = cz + oz - depotRect.z;
      const la = dx * depotRect.cos - dz * depotRect.sin;
      const ll = dx * depotRect.sin + dz * depotRect.cos;
      if (la < mnA) mnA = la;
      if (la > mxA) mxA = la;
      if (ll < mnL) mnL = ll;
      if (ll > mxL) mxL = ll;
    }
    return mxA >= depotRect.dAcross - depotRect.hAcross && mnA <= depotRect.dAcross + depotRect.hAcross &&
           mxL >= depotRect.dAlong - depotRect.hAlong && mnL <= depotRect.dAlong + depotRect.hAlong;
  };
  const exclusionSites = towerSite ? [towerSite, ...landmarkSites, ...mrtSites, ...siteStructureSites] : [...landmarkSites, ...mrtSites, ...siteStructureSites];

  const lots = [];
  const lotProcH = []; // issue #128: each lot's procedural draw, index-aligned with lots
  const lotFp = []; // issue #219: each lot's winning footprint entry index (or -1), index-aligned with lots
  // Issue #185: per-lot major-face records for the street-wall pull
  // (index-aligned with lots; null when the lot stands in no face of
  // rank >= FRONTAGE_PULL_MIN_RANK). vF/uF hold [dir, rank] for each
  // qualifying face on that axis; c/s are the block frame's cos/sin.
  const FRONTAGE_PULL_MIN_RANK = 3; // secondary or better, #106 face ranks
  const lotFront = [];
  // Issue #217: non-rectangular footprints. A lot keeps its planned
  // rectangle; where the road verdicts killed a neighbouring grid
  // cell (a corner remainder, a diagonal street's triangular bite, an
  // irregular leftover), the surviving lot beside the dead cell may
  // grow ONE rectangular band into it — the union of rectangle +
  // bands is the L / wedge / stepped footprint, carried as polygon
  // data (lot.shape: centre-relative [u0, v0, u1, v1] rects in the
  // lot's own frame) through the adapter into the renderer's
  // union-of-rects massing. A band is admitted only through the full
  // lot gauntlet below (the same verdicts the lot loop runs, in the
  // same order), only inside its dead cell plus the party-wall gap up
  // to the receiver's rect edge, and it is re-validated after the
  // frontage pull and the facing pass have had their say (the repair
  // pass at the end of this function) — a band that no longer abuts
  // its lot, or no longer clears, is dropped there. Vacancy, median,
  // park/green, site and track cells are never filled: only cells the
  // ROAD verdicts dropped are remainders a building may claim.
  const SHAPE_MIN_DEPTH_M = 2.0;  // a band must reach this deep past the dead cell's edge
  const SHAPE_MIN_SPAN_M = 4.0;   // ... and span at least this along the shared edge
  const SHAPE_MARCH_STEP_M = 0.5; // depth-search precision / shrink-retry grid into the dead cell
  const SHAPE_SHRINK_M = 0.08;    // stored bands pull this far in on their outer sides
  const SHAPE_LOT_OVERLAP_MAX_M2 = 1.0; // repair: a band dies to another lot only past this overlap area
  // The band gauntlet: mirrors the lot loop's verdict sequence for a
  // candidate rect (world centre cx/cz, size sw x sd in the frame
  // (cT, sT), building height h). `box` is the block's inset bbox
  // [minX, maxX, minZ, maxZ] during in-loop shaping, or null in the
  // repair pass (a pulled lot may legitimately leave the inset box).
  const bandClear = (cx, cz, sw, sd, cT, sT, h, box) => {
    const turned = Math.abs(sT) > 1e-9;
    const corners = lotCorners(cx, cz, sw, sd, cT, sT);
    if (box) {
      for (const [px, pz] of corners) {
        if (px < box[0] - 1e-9 || px > box[1] + 1e-9 || pz < box[2] - 1e-9 || pz > box[3] + 1e-9) return false;
      }
    }
    if (inPoly(cx, cz) || inGreen(cx, cz) || inAirfield(cx, cz) || inNpmSite(cx, cz) || inLoop(cx, cz) || inSchool(cx, cz)) return false;
    if (tamsuiRings.length && nearTamsui(cx, cz)) return false;
    for (const [px, pz] of corners) {
      if (nearPoly(px, pz) || nearGreen(px, pz) || nearSchool(px, pz)) return false;
      if (turned && (inPoly(px, pz) || inGreen(px, pz) || nearAirfield(px, pz) || nearNpmSite(px, pz) || nearLoop(px, pz))) return false;
      if (turned && tamsuiRings.length && nearTamsui(px, pz)) return false;
    }
    if (!inUnion(cx, cz)) return false;
    for (const [ox, oz] of [[-1, -1], [-1, 1], [1, -1], [1, 1]]) {
      if (!inUnion(cx + (ox * sw) / 2, cz + (oz * sd) / 2)) return false;
    }
    if (turned && corners.some(([px, pz]) => !inUnion(px, pz))) return false;
    for (const s of exclusionSites) {
      if (cx + sw / 2 > s.minX && cx - sw / 2 < s.maxX && cz + sd / 2 > s.minZ && cz - sd / 2 < s.maxZ) return false;
    }
    if (depotHit(cx, cz, sw / 2, sd / 2)) return false;
    let aabb = null;
    if (turned) {
      aabb = { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity };
      for (const [px, pz] of corners) {
        if (px < aabb.minX) aabb.minX = px;
        if (px > aabb.maxX) aabb.maxX = px;
        if (pz < aabb.minZ) aabb.minZ = pz;
        if (pz > aabb.maxZ) aabb.maxZ = pz;
      }
      for (const s of exclusionSites) {
        if (aabb.maxX < s.minX || aabb.minX > s.maxX || aabb.maxZ < s.minZ || aabb.minZ > s.maxZ) continue;
        if (quadsIntersect(corners, [[s.minX, s.minZ], [s.maxX, s.minZ], [s.maxX, s.maxZ], [s.minX, s.maxZ]])) return false;
      }
      if (depotHit(cx, cz, (aabb.maxX - aabb.minX) / 2, (aabb.maxZ - aabb.minZ) / 2)) return false;
    }
    if (ribbonVerdict(cx, cz, sw, sd)) return false;
    if (turned) {
      if (rotatedRoadHit(cx, cz, sw, sd, cT, sT)) return false;
      if (ribbonVerdict(cx, cz, aabb.maxX - aabb.minX, aabb.maxZ - aabb.minZ) === 'median') return false;
    }
    const tg = lotCorners(cx, cz, sw + 2 * TRACK_MARGIN_M, sd + 2 * TRACK_MARGIN_M, cT, sT);
    let tgMinX = Infinity, tgMaxX = -Infinity, tgMinZ = Infinity, tgMaxZ = -Infinity;
    for (const [px, pz] of tg) {
      if (px < tgMinX) tgMinX = px;
      if (px > tgMaxX) tgMaxX = px;
      if (pz < tgMinZ) tgMinZ = pz;
      if (pz > tgMaxZ) tgMaxZ = pz;
    }
    const track = trackVerdict(cx, cz, tg, tgMinX, tgMaxX, tgMinZ, tgMaxZ);
    if (track.bed) return false;
    if (track.under < Infinity && h > track.under - TRACK_CLEARANCE_M) return false;
    if (pierHit(cx, cz, sw, sd, cT, sT)) return false;
    return true;
  };
  // Issue #217: the road-only half of the gauntlet (the verdicts
  // that killed the cell). The shaping march binary-searches depth
  // on these cheap probes, then verifies the winning depth against
  // the full bandClear — the accepted band always passes the whole
  // gauntlet at its final size; the probes only save time.
  const roadClear = (cx, cz, sw, sd, cT, sT) => {
    if (ribbonVerdict(cx, cz, sw, sd)) return false;
    if (Math.abs(sT) > 1e-9) {
      if (rotatedRoadHit(cx, cz, sw, sd, cT, sT)) return false;
      const corners = lotCorners(cx, cz, sw, sd, cT, sT);
      let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
      for (const [px, pz] of corners) {
        if (px < minX) minX = px;
        if (px > maxX) maxX = px;
        if (pz < minZ) minZ = pz;
        if (pz > maxZ) maxZ = pz;
      }
      if (ribbonVerdict(cx, cz, maxX - minX, maxZ - minZ) === 'median') return false;
    }
    return true;
  };
  // Issue #217: per-block shaping records, reset for each block —
  // cellLotIdx maps a grid cell (col * 8192 + row) to its emitted
  // lot's index; roadCells lists the cells the road verdicts dropped.
  let cellLotIdx = new Map();
  let roadCells = [];
  const blocks = geodata.blocks || [];
  for (let bi = 0; bi < blocks.length; bi++) {
    const block = blocks[bi];
    stats.blocksSeen++;
    if (!(block.area >= 150)) { stats.blocksSkippedSmall++; continue; }
    if (inPoly(block.cx, block.cz)) { stats.blocksSkippedParkWater++; continue; }
    if (inGreen(block.cx, block.cz)) { stats.blocksSkippedGreen++; continue; }
    if (inAirfield(block.cx, block.cz)) { stats.blocksSkippedAirfield++; continue; }
    if (inNpmSite(block.cx, block.cz)) { stats.blocksSkippedNpmSite++; continue; }
    if (inLoop(block.cx, block.cz)) { stats.blocksSkippedLoop++; continue; }
    if (inSchool(block.cx, block.cz)) { stats.blocksSkippedSchool++; continue; }
    if (!inUnion(block.cx, block.cz)) { stats.blocksSkippedOutsideUnion++; continue; }
    const big = block.area > 40000;
    const pitchMul = big ? 1.7 : 1.0;
    // Issue #124: fine-grain blocks (dense real door fabric, never
    // big blocks) subdivide at shophouse pitch with party-wall gaps
    // and walk-up vacancy; every other block keeps the standard
    // subdivision byte for byte.
    const fine = density !== 'coarse' && !big && blockDoorCount(block.bbox) / (block.area / 1e4) >= FINE_DOORS_PER_HA;
    if (fine) stats.blocksFine++;
    // Fine fabric fronts its lanes near-flush (narrow or arcade
    // sections, not the full street-section band), so its inset is
    // 2 m; the ribbon verdicts still police every footprint.
    const inset = fine ? 2.0 : 3.0; // street-section band margin (see header)
    const minX = block.bbox.minX + inset, maxX = block.bbox.maxX - inset;
    const minZ = block.bbox.minZ + inset, maxZ = block.bbox.maxZ - inset;
    const innerW = maxX - minX, innerD = maxZ - minZ;
    if (innerW < 10 || innerD < 10) continue;
    const vacancy = big ? 0.30 : fine ? (density === 'dense' ? 0.03 : 0.04) : 0.13;
    const frontage = fine ? (density === 'dense' ? 7.5 + hash01(bi * 7919) * 3 : 9 + hash01(bi * 7919) * 3.5) : (15 + hash01(bi * 7919) * 10) * pitchMul;
    const depthPitch = fine ? (density === 'dense' ? 11 + hash01(bi * 104729 + 3) * 3.5 : 12.5 + hash01(bi * 104729 + 3) * 4) : (15 + hash01(bi * 104729 + 3) * 7) * pitchMul;
    // Issue #62: the block's lot grid turns to its fronting streets
    // (theta = 0 keeps the axis grid — the pre-#62 plan, byte for
    // byte). In the turned frame the grid spans the inset bbox's
    // extent along the frame axes; candidate lots whose true
    // corners leave the inset bbox are skipped in the loop below.
    const theta = blockOrientation(frontageIndex, block);
    const cosT = Math.cos(theta), sinT = Math.sin(theta);
    let cols, rows, cellW, cellD;
    if (theta) {
      stats.blocksRotated++;
      const extU = innerW * Math.abs(cosT) + innerD * Math.abs(sinT);
      const extV = innerW * Math.abs(sinT) + innerD * Math.abs(cosT);
      cols = Math.max(1, Math.round(extU / frontage));
      rows = Math.max(1, Math.round(extV / depthPitch));
      cellW = extU / cols;
      cellD = extV / rows;
    } else {
      cols = Math.max(1, Math.round(innerW / frontage));
      rows = Math.max(1, Math.round(innerD / depthPitch));
      cellW = innerW / cols;
      cellD = innerD / rows;
    }
    const ocx = (minX + maxX) / 2, ocz = (minZ + maxZ) / 2;
    cellLotIdx = new Map();
    roadCells = [];
    // Issue #106: classify the block's four faces by the road that
    // fronts each — three samples per face, pushed 7 m out from the
    // inset edge (past the block's own bbox edge, into the street
    // section), best class whose ribbon edge comes within 16 m of a
    // sample. Faces are named by the frame axis they cap: vLow/vHigh
    // are the row ends (row 0 / row rows-1), uLow/uHigh the column
    // ends. A face at rank ≥ 2 (tertiary/collector or better) packs
    // its row wall-to-wall and skips vacancy; rank ≥ 2 faces also
    // carry the tall-frontage height regime (see the height pick).
    const halfU = (cols * cellW) / 2, halfV = (rows * cellD) / 2;
    const edgeRankAt = (cu, cv, ou, ov) => {
      // Sample the face whose centre is (cu, cv) in frame coords and
      // whose outward normal is (ou, ov): points at ±30% and centre
      // along the face, pushed 7 m outward.
      let rank = 0;
      const alongU = ou === 0; // face runs along u when its normal is v
      const span = alongU ? halfU : halfV;
      for (const f of [-0.3, 0, 0.3]) {
        const fu = cu + (alongU ? f * 2 * span : 0) + ou * 7;
        const fv = cv + (alongU ? 0 : f * 2 * span) + ov * 7;
        const r = frontageRankAt(ocx + fu * cosT - fv * sinT, ocz + fu * sinT + fv * cosT, 16);
        if (r > rank) rank = r;
      }
      return rank;
    };
    const edgeRankVLow = edgeRankAt(0, -halfV, 0, -1);
    const edgeRankVHigh = edgeRankAt(0, halfV, 0, 1);
    const edgeRankULow = edgeRankAt(-halfU, 0, -1, 0);
    const edgeRankUHigh = edgeRankAt(halfU, 0, 1, 0);
    // Issue #128: this block's door plate points, pooled per face
    // in the block frame. A door belongs to a face when it stands
    // inside the block within FACE_DOOR_DEPTH of the face line (a
    // plate point sits at its building's entrance, behind the
    // frontage) and within the face's span; a corner door serves
    // both faces it touches. Doors deeper inside the block belong
    // to no face — interior lots hear from the neighbourhood field
    // instead. Pools hold door indices; a lot pools the faces it
    // stands in and takes the pooled median (see the height pick).
    const faceDoorIdx = { vLow: [], vHigh: [], uLow: [], uHigh: [] };
    if (doorPts) {
      const reach = Math.max(halfU, halfV) + HEIGHT_JOIN.faceDoorDepthM + 4;
      const gx0 = Math.floor((ocx - reach) / DOOR_CELL), gx1 = Math.floor((ocx + reach) / DOOR_CELL);
      const gz0 = Math.floor((ocz - reach) / DOOR_CELL), gz1 = Math.floor((ocz + reach) / DOOR_CELL);
      for (let gx = gx0; gx <= gx1; gx++) for (let gz = gz0; gz <= gz1; gz++) {
        const bucket = doorGrid.get(fpKey(gx, gz));
        if (!bucket) continue;
        for (const di of bucket) {
          const dx = doorPts[di * 3] - ocx, dz = doorPts[di * 3 + 1] - ocz;
          const fu = dx * cosT + dz * sinT, fv = -dx * sinT + dz * cosT;
          if (fu < -halfU - 2 || fu > halfU + 2 || fv < -halfV - 2 || fv > halfV + 2) continue;
          const dep = HEIGHT_JOIN.faceDoorDepthM;
          if (fv >= -halfV - 1 && fv <= -halfV + dep) faceDoorIdx.vLow.push(di);
          if (fv <= halfV + 1 && fv >= halfV - dep) faceDoorIdx.vHigh.push(di);
          if (fu >= -halfU - 1 && fu <= -halfU + dep) faceDoorIdx.uLow.push(di);
          if (fu <= halfU + 1 && fu >= halfU - dep) faceDoorIdx.uHigh.push(di);
        }
      }
    }
    for (let col = 0; col < cols; col++) {
      for (let row = 0; row < rows; row++) {
        const seed = Math.imul(bi + 1, 73856093) ^ Math.imul(col + 1, 19349663) ^ Math.imul(row + 1, 83492791);
        // Issue #106: which of the block's faces does this lot stand
        // in, and how are they classed? packU/packV: the lot's row
        // runs along a collector-or-better face, so its side gap
        // along that row closes to zero; frontRank is the best face
        // class the lot stands in (drives the tall regime below).
        const packU = (row === 0 && edgeRankVLow >= 2) || (row === rows - 1 && edgeRankVHigh >= 2);
        const packV = (col === 0 && edgeRankULow >= 2) || (col === cols - 1 && edgeRankUHigh >= 2);
        let frontRank = 0;
        if (row === 0) frontRank = Math.max(frontRank, edgeRankVLow);
        if (row === rows - 1) frontRank = Math.max(frontRank, edgeRankVHigh);
        if (col === 0) frontRank = Math.max(frontRank, edgeRankULow);
        if (col === cols - 1) frontRank = Math.max(frontRank, edgeRankUHigh);
        // A packed frontage row takes no vacancy holes — a missing
        // tooth is exactly what the continuous street wall is not.
        if (hash01(seed ^ 0x51ab) < (packU || packV ? 0 : vacancy)) { stats.lotsDroppedVacancy++; continue; }
        // The emitted lot centre is rounded to 0.1 m (see the push
        // below); run every exclusion test at THAT point, not the raw
        // grid centre. The two can straddle a polygon edge — the west
        // expansion regen (issue #60) produced a lot whose raw centre
        // sat 5 mm outside a park sliver while its rounded, emitted
        // centre sat inside it, passing the planner and failing the
        // audit. One point, tested once, no disagreement.
        let cx, cz;
        if (theta) {
          const fu = (col + 0.5) * cellW - (cols * cellW) / 2;
          const fv = (row + 0.5) * cellD - (rows * cellD) / 2;
          cx = Math.round((ocx + fu * cosT - fv * sinT) * 10) / 10;
          cz = Math.round((ocz + fu * sinT + fv * cosT) * 10) / 10;
        } else {
          cx = Math.round((minX + (col + 0.5) * cellW) * 10) / 10;
          cz = Math.round((minZ + (row + 0.5) * cellD) * 10) / 10;
        }
        const gap = fine ? (density === 'dense' ? 0.3 + hash01(seed ^ 0x77c3) * 0.7 : 0.4 + hash01(seed ^ 0x77c3) * 0.8) : 1.2 + hash01(seed ^ 0x77c3) * 1.8;
        // Issue #106: packed rows share party walls — no gap is
        // subtracted along the packed direction, so neighbouring
        // footprints meet at the cell boundary exactly.
        const w = cellW - (packU ? 0 : gap), d = cellD - (packV ? 0 : gap);
        // Issue #124: fine lots may run to true shophouse width
        // (6 m); the standard 7 m floor stands elsewhere.
        if (w < (fine ? 6 : 7) || d < 7) continue;
        // Issue #62: a turned lot's true footprint, from its
        // emitted (rounded) centre and the frame angle. The lot must
        // stay inside the block's inset bbox — the same ground the
        // axis grid subdivides (an uncounted skip, like w < 7).
        const corners = theta ? lotCorners(cx, cz, w, d, cosT, sinT) : null;
        let cornersAabb = null;
        if (theta) {
          cornersAabb = { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity };
          for (const [px, pz] of corners) {
            if (px < cornersAabb.minX) cornersAabb.minX = px;
            if (px > cornersAabb.maxX) cornersAabb.maxX = px;
            if (pz < cornersAabb.minZ) cornersAabb.minZ = pz;
            if (pz > cornersAabb.maxZ) cornersAabb.maxZ = pz;
          }
          if (corners.some(([px, pz]) => px < minX - 1e-9 || px > maxX + 1e-9 || pz < minZ - 1e-9 || pz > maxZ + 1e-9)) continue;
        }
        if (inPoly(cx, cz)) { stats.lotsDroppedParkWater++; continue; }
        if (theta && corners.some(([px, pz]) => nearPoly(px, pz))) { stats.lotsDroppedParkWater++; continue; }
        if (inGreen(cx, cz)) { stats.lotsDroppedGreen++; continue; }
        if (theta && corners.some(([px, pz]) => nearGreen(px, pz))) { stats.lotsDroppedGreen++; continue; }
        if (tamsuiRings.length && nearTamsui(cx, cz)) { stats.lotsDroppedRiverside++; continue; }
        if (theta && tamsuiRings.length && corners.some(([px, pz]) => nearTamsui(px, pz))) { stats.lotsDroppedRiverside++; continue; }
        if (inAirfield(cx, cz)) { stats.lotsDroppedAirfield++; continue; }
        if (theta && corners.some(([px, pz]) => nearAirfield(px, pz))) { stats.lotsDroppedAirfield++; continue; }
        if (inNpmSite(cx, cz)) { stats.lotsDroppedNpmSite++; continue; }
        if (theta && corners.some(([px, pz]) => nearNpmSite(px, pz))) { stats.lotsDroppedNpmSite++; continue; }
        if (inLoop(cx, cz)) { stats.lotsDroppedLoop++; continue; }
        if (theta && corners.some(([px, pz]) => nearLoop(px, pz))) { stats.lotsDroppedLoop++; continue; }
        if (inSchool(cx, cz)) { stats.lotsDroppedSchool++; continue; }
        // The school corner verdict runs for UNROTATED lots too
        // (their axis corners): campus grounds are not in the
        // raster block mask, so a block can straddle a boundary
        // and an axis lot centred off-campus could otherwise
        // overhang the ring by metres. (Park/green land never
        // faces this — it is masked upstream of the blocks.)
        const schoolCorners = theta ? corners
          : [[cx - w / 2, cz - d / 2], [cx + w / 2, cz - d / 2], [cx + w / 2, cz + d / 2], [cx - w / 2, cz + d / 2]];
        if (schoolCorners.some(([px, pz]) => nearSchool(px, pz))) { stats.lotsDroppedSchool++; continue; }
        if (!inUnion(cx, cz)) { stats.lotsDroppedOutsideUnion++; continue; }
        let onLandmarkSite = false;
        for (const s of exclusionSites) {
          if (cx + w / 2 > s.minX && cx - w / 2 < s.maxX && cz + d / 2 > s.minZ && cz - d / 2 < s.maxZ) { onLandmarkSite = true; break; }
        }
        if (onLandmarkSite) {
          stats.lotsDroppedTowerSite++;
          continue;
        }
        // Issue #139: the Beitou depot site, tested exactly in its
        // own frame (see depotHit above).
        if (depotHit(cx, cz, w / 2, d / 2)) { stats.lotsDroppedTowerSite++; continue; }
        if (theta) {
          // The axis test above sees the lot's axis twin; the true
          // footprint is a different quad — test it exactly (SAT)
          // against every exclusion site as well.
          let siteHit = false;
          for (const s of exclusionSites) {
            if (cornersAabb.maxX < s.minX || cornersAabb.minX > s.maxX || cornersAabb.maxZ < s.minZ || cornersAabb.minZ > s.maxZ) continue;
            if (quadsIntersect(corners, [[s.minX, s.minZ], [s.maxX, s.minZ], [s.maxX, s.maxZ], [s.minX, s.maxZ]])) { siteHit = true; break; }
          }
          if (!siteHit && depotHit(cx, cz, (cornersAabb.maxX - cornersAabb.minX) / 2, (cornersAabb.maxZ - cornersAabb.minZ) / 2)) siteHit = true;
          if (siteHit) { stats.lotsDroppedTowerSite++; continue; }
        }
        const verdict = ribbonVerdict(cx, cz, w, d);
        if (verdict === 'road') { stats.lotsDroppedRoad++; roadCells.push({ col, row }); continue; }
        if (verdict === 'median') { stats.lotsDroppedMedian++; continue; }
        if (theta) {
          // Issue #62: the axis verdict guarantees what the #65
          // audit re-derives from the emitted data; the TRUE
          // footprint must clear the ribbons exactly as well
          // (margin-grown SAT), and the median rule is re-run on
          // the footprint's axis span — its flank lines measured
          // at that span, the conservative reading: a divided
          // span that flanks the span flanks the lot. (The span's
          // own 'road' result is not used: the span is a superset
          // shape and intersection is judged on the two exact
          // footprints only.)
          if (rotatedRoadHit(cx, cz, w, d, cosT, sinT)) { stats.lotsDroppedRoad++; roadCells.push({ col, row }); continue; }
          if (ribbonVerdict(cx, cz, cornersAabb.maxX - cornersAabb.minX, cornersAabb.maxZ - cornersAabb.minZ) === 'median') { stats.lotsDroppedMedian++; continue; }
        }
        // Issue #139: the MRT track corridor. The bed half runs
        // here (it needs no height); the pierce half runs after
        // the height pick below, against track.under.
        const trackGrown = lotCorners(cx, cz, w + 2 * TRACK_MARGIN_M, d + 2 * TRACK_MARGIN_M, cosT, sinT);
        let tgMinX = Infinity, tgMaxX = -Infinity, tgMinZ = Infinity, tgMaxZ = -Infinity;
        for (const [px, pz] of trackGrown) {
          if (px < tgMinX) tgMinX = px;
          if (px > tgMaxX) tgMaxX = px;
          if (pz < tgMinZ) tgMinZ = pz;
          if (pz > tgMaxZ) tgMaxZ = pz;
        }
        const track = trackVerdict(cx, cz, trackGrown, tgMinX, tgMaxX, tgMinZ, tgMaxZ);
        if (track.bed) { stats.lotsDroppedTrackBed++; continue; }
        if (pierHit(cx, cz, w, d, cosT, sinT)) { stats.lotsDroppedPier++; continue; }
        // The ribbon verdicts say nothing about the tile union
        // (issue #60): no footprint corner may hang over a dropped
        // band, where there is no ground at all.
        let cornerOutsideUnion = false;
        for (const [ox, oz] of [[-1, -1], [-1, 1], [1, -1], [1, 1]]) {
          if (!inUnion(cx + (ox * w) / 2, cz + (oz * d) / 2)) { cornerOutsideUnion = true; break; }
        }
        if (cornerOutsideUnion) { stats.lotsDroppedOutsideUnion++; continue; }
        if (theta && corners.some(([px, pz]) => !inUnion(px, pz))) { stats.lotsDroppedOutsideUnion++; continue; }
        const { rank } = roadInfoAt(cx, cz);
        const dOrigin = Math.hypot(cx, cz);
        let lo, hi;
        if (dOrigin < 650) { lo = 25; hi = 60; }        // Xinyi commercial core
        else if (rank >= 3) { lo = 12; hi = 30; }       // boulevard / arterial frontage
        else { lo = 8; hi = 18; }                        // residential interiors
        // Issue #106: the tall-frontage regime — a lot standing in a
        // main-road face draws from that face's band instead of the
        // contextual tiers (the Xinyi core band already out-talls
        // every frontage band, so it keeps its own).
        let tallFrontage = false;
        if (dOrigin >= 650 && frontRank >= 2) {
          tallFrontage = true;
          if (frontRank >= 4) { lo = 24; hi = 54; }      // primary-or-better face
          else if (frontRank === 3) { lo = 18; hi = 42; } // secondary face
          else { lo = 15; hi = 30; }                      // tertiary / collector face
        }
        const procH = Math.round((lo + hash01(seed ^ 0x3d9a) * (hi - lo)) * 2) / 2;
        // Issue #128: a real signal overrides the band draw (see
        // the join section above for the tiers). The procedural
        // draw is still computed for every lot — it is the fallback
        // for signal-less lots, the field tier's blend partner, and
        // it keeps every hash consumer downstream byte-stable.
        let h = procH, hSrc = 'proc';
        let fpIdx = -1;
        if (heightLayer) {
          const fp = footprintSignalAt(cx, cz);
          if (fp) {
            fpIdx = fp.fpIdx;
            if (fp.src === 'permit') { h = Math.round(fp.floors * HEIGHT_JOIN.permitM * 2) / 2; hSrc = 'permit'; }
            else if (fp.src === 'osm-height') { h = Math.round(fp.height * 2) / 2; hSrc = 'osm-height'; }
            else { h = Math.round(fp.floors * HEIGHT_JOIN.osmLevelsM * 2) / 2; hSrc = 'osm-levels'; }
          } else if (doorPts) {
            // Tier 3: pool the plate points of the face(s) this
            // lot stands in; the pooled median floor speaks.
            const pool = new Set();
            if (row === 0) for (const di of faceDoorIdx.vLow) pool.add(di);
            if (row === rows - 1) for (const di of faceDoorIdx.vHigh) pool.add(di);
            if (col === 0) for (const di of faceDoorIdx.uLow) pool.add(di);
            if (col === cols - 1) for (const di of faceDoorIdx.uHigh) pool.add(di);
            if (pool.size >= HEIGHT_JOIN.faceDoorMinDoors) {
              const med = medianOf([...pool].map((di) => doorPts[di * 3 + 2]));
              h = Math.round(med * HEIGHT_JOIN.doorM * 2) / 2;
              hSrc = 'door';
            }
          }
        }
        // Issue #139 (pierce half of the track test): a lot under
        // the guideway stays only when its top keeps the clearance
        // below the lowest underside it crosses.
        if (track.under < Infinity && h > track.under - TRACK_CLEARANCE_M) { stats.lotsDroppedTrackPierce++; continue; }
        const base = PALETTE[Math.floor(hash01(seed ^ 0x9f2c) * PALETTE.length) % PALETTE.length];
        const shade = 0.92 + hash01(seed ^ 0x64d1) * 0.16;
        const color = base.map((c) => Math.max(0, Math.min(255, Math.round(c * shade * 255))));
        const lot = { x: Math.round(cx * 10) / 10, z: Math.round(cz * 10) / 10, w: Math.round(w * 10) / 10, d: Math.round(d * 10) / 10, h, color, hSrc };
        if (theta) { lot.rot = Math.round(theta * 10000) / 10000; stats.lotsRotated++; }
        if (packU || packV) stats.lotsPackedFrontage++;
        if (tallFrontage) stats.lotsTallFrontage++;
        if (fine) stats.lotsFine++;
        lots.push(lot);
        cellLotIdx.set(col * 8192 + row, lots.length - 1);
        lotProcH.push(procH);
        lotFp.push(fpIdx);
        // Issue #185: this lot's grid position and the block's four
        // face ranks, for the street-wall pull below. The direct
        // faces (vF/uF: the face rows/columns the lot stands in, at
        // rank >= FRONTAGE_PULL_MIN_RANK) are only half the story:
        // along the avenues the raster block edge sits at or inside
        // the carriageway edge, so the true first row/column often
        // dies to the ribbon tests at planning and the SURVIVING
        // front row stands one cell back, 10-25 m behind the
        // walkway. That row is the block's de-facto frontage — the
        // post-pass finds it as the outermost surviving lot of each
        // face line and pulls it too (see below).
        const vF = [], uF = [];
        if (row === 0 && edgeRankVLow >= FRONTAGE_PULL_MIN_RANK) vF.push([-1, edgeRankVLow]);
        if (row === rows - 1 && edgeRankVHigh >= FRONTAGE_PULL_MIN_RANK) vF.push([1, edgeRankVHigh]);
        if (col === 0 && edgeRankULow >= FRONTAGE_PULL_MIN_RANK) uF.push([-1, edgeRankULow]);
        if (col === cols - 1 && edgeRankUHigh >= FRONTAGE_PULL_MIN_RANK) uF.push([1, edgeRankUHigh]);
        lotFront.push({ c: cosT, s: sinT, bi, row, col, vF, uF, rVL: edgeRankVLow, rVH: edgeRankVHigh, rUL: edgeRankULow, rUH: edgeRankUHigh });
      }
    }
    // Issue #217 shaping pass: grow footprint bands from this block's
    // surviving lots into its road-dropped cells. All geometry here
    // is in the block frame, where every lot rect is axis-aligned
    // inside its own cell — so a band spanning its dead cell (plus
    // the party-wall gap up to the receiver's rect edge) cannot
    // touch any other lot, and the frame-rect overlap guard below is
    // exact (the frame map is a rigid rotation).
    if (roadCells.length && cellLotIdx.size) {
      stats.shapeCellsRoad += roadCells.length;
      const roadSet = new Set(roadCells.map((c) => c.col * 8192 + c.row));
      const accepted = []; // { li, fu0, fv0, fu1, fv1 } frame rects, this block
      const lotAxes = new Map(); // lot index -> { u, v, corner } for the wrap census
      const rectsOverlap = (a, b) => Math.min(a.fu1, b.fu1) - Math.max(a.fu0, b.fu0) > 0.01 && Math.min(a.fv1, b.fv1) - Math.max(a.fv0, b.fv0) > 0.01;
      for (const cell of roadCells) {
        const cu0 = cell.col * cellW - halfU, cu1 = cu0 + cellW;
        const cv0 = cell.row * cellD - halfV, cv1 = cv0 + cellD;
        let best = null;
        for (const [dc, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const li = cellLotIdx.get((cell.col + dc) * 8192 + (cell.row + dr));
          if (li === undefined) continue;
          const lot = lots[li];
          const fuL = (cell.col + dc + 0.5) * cellW - halfU;
          const fvL = (cell.row + dr + 0.5) * cellD - halfV;
          const alongU = dc !== 0;
          // March interval: from the receiver's rect edge (m0) to
          // the dead cell's far edge (m1), in frame coords. The
          // dead cell stands at receiver - (dc, dr): for dc > 0 it
          // is on the receiver's u-low side, so the march starts at
          // the rect's u-low edge and runs to the cell's far (u-low)
          // edge; the other three sides mirror.
          let m0, m1;
          if (alongU) { m0 = dc > 0 ? fuL - lot.w / 2 : fuL + lot.w / 2; m1 = dc > 0 ? cu0 : cu1; }
          else { m0 = dr > 0 ? fvL - lot.d / 2 : fvL + lot.d / 2; m1 = dr > 0 ? cv0 : cv1; }
          const dir = Math.sign(m1 - m0);
          const total = Math.abs(m1 - m0);
          if (total < SHAPE_MIN_DEPTH_M + SHAPE_SHRINK_M) continue;
          // Two spans: the dead cell's full cross extent (the wide
          // wedge / step), then the receiver's own cross extent (a
          // straight extension of its rect).
          const spans = alongU ? [[cv0, cv1], [fvL - lot.d / 2, fvL + lot.d / 2]] : [[cu0, cu1], [fuL - lot.w / 2, fuL + lot.w / 2]];
          for (const span of spans) {
            let [s0, s1] = span;
            // A band already accepted for THIS lot on the cross axis
            // owns the corner square past the lot's far cross edge:
            // trim this span to that arm's near edge so the two arms
            // meet instead of overlapping (the L wrap).
            const candFull = alongU
              ? { fu0: Math.min(m0, m1), fu1: Math.max(m0, m1), fv0: s0, fv1: s1 }
              : { fu0: s0, fu1: s1, fv0: Math.min(m0, m1), fv1: Math.max(m0, m1) };
            for (const acc of accepted) {
              if (acc.li !== li || !rectsOverlap(candFull, acc)) continue;
              const crossLo = alongU ? acc.fv0 : acc.fu0, crossHi = alongU ? acc.fv1 : acc.fu1;
              const cMid = alongU ? fvL : fuL;
              if (cMid <= crossLo) s1 = Math.min(s1, crossLo);
              else if (cMid >= crossHi) s0 = Math.max(s0, crossHi);
              else { s0 = 0; s1 = 0; }
            }
            if (s1 - s0 < SHAPE_MIN_SPAN_M) continue;
            // March into the cell: binary-search the depth on the
            // road-only probes (clearance is monotone in depth —
            // the candidate rects are nested), then verify the
            // winning depth against the FULL gauntlet, shrinking in
            // quarter steps until it passes. The accepted depth
            // always passes bandClear at its final size.
            const probe = (dep) => {
              const a = Math.min(m0, m0 + dir * dep), b = Math.max(m0, m0 + dir * dep);
              const fu = alongU ? (a + b) / 2 : (s0 + s1) / 2;
              const fv = alongU ? (s0 + s1) / 2 : (a + b) / 2;
              const sw = alongU ? b - a : s1 - s0;
              const sd = alongU ? s1 - s0 : b - a;
              return [ocx + fu * cosT - fv * sinT, ocz + fu * sinT + fv * cosT, sw, sd];
            };
            let keep = 0;
            {
              const [fx, fz, fsw, fsd] = probe(total);
              if (roadClear(fx, fz, fsw, fsd, cosT, sinT)) {
                keep = total;
              } else {
                let lo = 0, hi = total;
                while (hi - lo > SHAPE_MARCH_STEP_M) {
                  const mid = (lo + hi) / 2;
                  const [mx, mz, msw, msd] = probe(mid);
                  if (roadClear(mx, mz, msw, msd, cosT, sinT)) lo = mid; else hi = mid;
                }
                keep = lo;
              }
              while (keep >= SHAPE_MIN_DEPTH_M + SHAPE_SHRINK_M) {
                const [vx, vz, vsw, vsd] = probe(keep);
                if (bandClear(vx, vz, vsw, vsd, cosT, sinT, lot.h, [minX, maxX, minZ, maxZ])) break;
                keep = Math.floor((keep * 0.75) / SHAPE_MARCH_STEP_M) * SHAPE_MARCH_STEP_M;
              }
              if (keep < SHAPE_MIN_DEPTH_M + SHAPE_SHRINK_M) keep = 0;
            }
            if (!keep) continue;
            const area = keep * (s1 - s0);
            if (!best || area > best.area) best = { li, fuL, fvL, alongU, m0, dir, keep, s0, s1, area, rcol: cell.col + dc, rrow: cell.row + dr };
          }
        }
        if (!best) continue;
        const a = Math.min(best.m0, best.m0 + best.dir * best.keep), b = Math.max(best.m0, best.m0 + best.dir * best.keep);
        const rect = best.alongU
          ? { li: best.li, fu0: a, fu1: b, fv0: best.s0, fv1: best.s1 }
          : { li: best.li, fu0: best.s0, fu1: best.s1, fv0: a, fv1: b };
        // Exact guard: no overlap with any band already accepted in
        // this block (another lot's arm, or this lot's untrimmable arm).
        if (accepted.some((acc) => rectsOverlap(rect, acc))) continue;
        accepted.push(rect);
        const lot = lots[best.li];
        // Store centre-relative in the lot's frame (0.05 m grid),
        // pulled in SHAPE_SHRINK_M on the three outer sides; the
        // abutting side keeps the receiver's exact rect edge (the
        // emitted lot.w / lot.d are already 0.1-rounded, so the
        // union stays seamless and the repair pass can re-derive it).
        const r05 = (v) => Math.round(v * 20) / 20;
        let u0 = rect.fu0 - best.fuL, u1 = rect.fu1 - best.fuL;
        let v0 = rect.fv0 - best.fvL, v1 = rect.fv1 - best.fvL;
        if (best.alongU) {
          if (best.dir > 0) u1 -= SHAPE_SHRINK_M; else u0 += SHAPE_SHRINK_M;
          v0 += SHAPE_SHRINK_M; v1 -= SHAPE_SHRINK_M;
        } else {
          if (best.dir > 0) v1 -= SHAPE_SHRINK_M; else v0 += SHAPE_SHRINK_M;
          u0 += SHAPE_SHRINK_M; u1 -= SHAPE_SHRINK_M;
        }
        (lot.shape ||= []).push([r05(u0), r05(v0), r05(u1), r05(v1)]);
        stats.shapeCellsFilled++;
        stats.shapeBands++;
        stats.shapeAreaM2 += Math.round(best.area);
        // Wedge census: the dead cell touches another road-dropped
        // cell diagonally — the road edge runs diagonally through
        // the cell cluster and the band fills its triangular bite.
        const wedge = [[1, 1], [1, -1], [-1, 1], [-1, -1]].some(([dc, dr]) => roadSet.has((cell.col + dc) * 8192 + (cell.row + dr)));
        if (wedge) stats.shapeBandsWedge++; else stats.shapeBandsStep++;
        const axes = lotAxes.get(best.li) || { u: false, v: false, corner: false };
        if (best.alongU) axes.u = true; else axes.v = true;
        if ((best.rcol === 0 || best.rcol === cols - 1) && (best.rrow === 0 || best.rrow === rows - 1)) axes.corner = true;
        lotAxes.set(best.li, axes);
      }
      for (const axes of lotAxes.values()) if (axes.u && axes.v && axes.corner) stats.shapeLotsWrap++;
    }
  }

  // Issue #219: stepped massing for lots sharing one joined
  // footprint. The fine-grain planner subdivides a real complex's
  // footprint into several lots, and the join used to hand EVERY
  // one of them the footprint's full height — a uniform wall of
  // identical slabs where one complex stands (type site: the twin
  // 14-level footprints at Fuguo x Chengde, 2 lots each, all four
  // at 42 m). Now the joined height lands as the complex's
  // massing: the lot nearest the footprint's centre keeps it, and
  // each sibling steps down by rank — 0.90, 0.80, ... floored at
  // 0.55 — with a small seeded jitter so the steps do not read as
  // a staircase. Only groups tall and wide enough to read as a
  // complex wall are stepped (implied >= stepMinHeightM on a
  // footprint spanning >= stepMinSpanM, at least 2 lots); a lone
  // lot, a low building or a narrow footprint keeps the joined
  // height untouched, and hSrc still names the signal — the
  // massing is an estimate of the complex, not a new source. This
  // runs BEFORE the field tier, so the neighbourhood field samples
  // the stepped complex instead of the uniform wall (the corner's
  // field lots stood at 24-30 m on the wall's median).
  if (heightLayer) {
    const stepGroups = new Map();
    for (let i = 0; i < lots.length; i++) {
      const fi = lotFp[i];
      if (fi < 0) continue;
      const e = fpEntries[fi];
      if (!e || e.implied < HEIGHT_JOIN.stepMinHeightM || e.span < HEIGHT_JOIN.stepMinSpanM) continue;
      if (!stepGroups.has(fi)) stepGroups.set(fi, []);
      stepGroups.get(fi).push(i);
    }
    for (const [fi, idxs] of stepGroups) {
      if (idxs.length < 2) continue;
      const e = fpEntries[fi];
      idxs.sort((a, b) => {
        const da = Math.hypot(lots[a].x - e.cx, lots[a].z - e.cz);
        const db = Math.hypot(lots[b].x - e.cx, lots[b].z - e.cz);
        return da - db || lots[a].x - lots[b].x || lots[a].z - lots[b].z;
      });
      stats.heightsSteppedGroups++;
      for (let r = 1; r < idxs.length; r++) {
        const lot = lots[idxs[r]];
        const jitter = 0.96 + hash01((Math.round(lot.x * 10) * 73856093) ^ (Math.round(lot.z * 10) * 19349663) ^ (fi * 83492791)) * 0.07;
        const f = Math.max(0.55, 0.9 - 0.1 * (r - 1)) * jitter;
        const nh = Math.round(lot.h * f * 2) / 2;
        if (nh < lot.h) { lot.h = nh; stats.heightsSteppedLots++; }
      }
    }
  }

  // Issue #128 tier 4: the neighbourhood field. A lot with no real
  // signal of its own blends its procedural draw 50/50 with the
  // median of the REAL lot heights within fieldRadiusM (the #128
  // proposal: the field reaches most of the uncovered lots, and the
  // blend keeps the core/frontage/lane bands shaping them). Beyond
  // the field's reach the pure band draw stands. Field lots are
  // labelled 'field' — estimated, never real.
  if (heightLayer) {
    const CELL = HEIGHT_JOIN.fieldRadiusM;
    const fieldGrid = new Map();
    for (let i = 0; i < lots.length; i++) {
      if (lots[i].hSrc === 'proc') continue;
      const k = fpKey(Math.floor(lots[i].x / CELL), Math.floor(lots[i].z / CELL));
      if (!fieldGrid.has(k)) fieldGrid.set(k, []);
      fieldGrid.get(k).push(i);
    }
    if (fieldGrid.size) {
      for (let i = 0; i < lots.length; i++) {
        if (lots[i].hSrc !== 'proc') continue;
        const { x, z } = lots[i];
        const gx = Math.floor(x / CELL), gz = Math.floor(z / CELL);
        const near = [];
        for (let ax = gx - 1; ax <= gx + 1; ax++) for (let az = gz - 1; az <= gz + 1; az++) {
          for (const j of fieldGrid.get(fpKey(ax, az)) || []) {
            if (Math.hypot(lots[j].x - x, lots[j].z - z) <= CELL) near.push(lots[j].h);
          }
        }
        if (near.length >= HEIGHT_JOIN.fieldMinLots) {
          lots[i].h = Math.round(((lotProcH[i] + medianOf(near)) / 2) * 2) / 2;
          lots[i].hSrc = 'field';
        }
      }
    }
  }
  // Issue #139, second look (found at the #186 merge gate): the
  // field blend above is the one height change that lands AFTER
  // the block loop's pierce check, and it can raise a 'proc' lot
  // through a guideway its drawn height cleared — a field lot
  // beside the Xinbeitou branch, drawn under the clearance, was
  // blended to 14 m against a 7.2 m underside. Re-run the track
  // verdict for every field-blended lot at its final height and
  // drop the piercers, exactly as the block loop would have.
  // (Bed is position-only and cannot change here; the #185 pull
  // re-checks its own moves with final heights in pullClear.)
  if (trackGrid) {
    const dropIdx = new Set();
    for (let i = 0; i < lots.length; i++) {
      const lot = lots[i];
      if (lot.hSrc !== 'field') continue;
      const c = lot.rot ? Math.cos(lot.rot) : 1, s = lot.rot ? Math.sin(lot.rot) : 0;
      const grown = lotCorners(lot.x, lot.z, lot.w + 2 * TRACK_MARGIN_M, lot.d + 2 * TRACK_MARGIN_M, c, s);
      let mnx = Infinity, mxx = -Infinity, mnz = Infinity, mxz = -Infinity;
      for (const [px, pz] of grown) {
        if (px < mnx) mnx = px;
        if (px > mxx) mxx = px;
        if (pz < mnz) mnz = pz;
        if (pz > mxz) mxz = pz;
      }
      const track = trackVerdict(lot.x, lot.z, grown, mnx, mxx, mnz, mxz);
      if (track.under < Infinity && lot.h > track.under - TRACK_CLEARANCE_M) dropIdx.add(i);
    }
    if (dropIdx.size) {
      stats.lotsDroppedTrackPierce += dropIdx.size;
      const keptLots = lots.filter((_, i) => !dropIdx.has(i));
      lots.length = 0; lots.push(...keptLots);
      const keptProc = lotProcH.filter((_, i) => !dropIdx.has(i));
      lotProcH.length = 0; lotProcH.push(...keptProc);
      const keptFront = lotFront.filter((_, i) => !dropIdx.has(i));
      lotFront.length = 0; lotFront.push(...keptFront);
    }
  }
  for (const lot of lots) {
    if (lot.hSrc === 'permit') stats.heightsPermit++;
    else if (lot.hSrc === 'osm-height') stats.heightsOsmHeight++;
    else if (lot.hSrc === 'osm-levels') stats.heightsOsmLevels++;
    else if (lot.hSrc === 'door') stats.heightsDoor++;
    else if (lot.hSrc === 'field') stats.heightsField++;
    else stats.heightsProc++;
  }

  // ---- Issue #185: the street-wall pull ----
  // Runs after the whole plan (height join and neighbourhood field
  // included) and moves positions only: every lot keeps its size,
  // height, height source and colour, so the plan's counts by
  // height are untouched. Two guards keep the visuals honest:
  //   - facadeMatFor hashes the lot's position, so a pulled
  //     position must reproduce the lot's original facade family —
  //     probed at one height per facadeMatFor band so the equality
  //     holds at any height and the choice is height-regime
  //     independent (see the probe note at the candidate search).
  //     The search tries the flush landing first, then pull
  //     reductions (fine steps inside the ~1 m flush band the
  //     acceptance statistic measures, then coarser ones) and
  //     small shifts along the face, which re-roll the position
  //     hash without changing the setback;
  //   - the moved footprint re-passes the block loop's whole
  //     exclusion gauntlet (park/water, green, riverside, airfield,
  //     union, landmark/depot sites, ribbons + median rule, MRT
  //     bed/pierce), plus two rules the loop never needed: no
  //     overlap with another planned lot (a face the #106 sampling
  //     over-reached must not drag its building across the block
  //     in front of it), and the validate.mjs rule that no
  //     elevated-road pier stands inside a planned lot (the piers
  //     were placed against the pre-pull plan).
  // A lot that satisfies both moves; a lot that cannot keeps its
  // planned position and is counted (lotsFrontageHeldBlocked /
  // lotsFrontageHeldNoBed). Lots with no major face (direct or
  // outermost-surviving) are never candidates, so their placement
  // is byte-identical to before.
  {
    const FRONTAGE_BED_MIN_RANK = 2;  // the bed a face stands on: tertiary or better
    const FRONTAGE_PULL_MAX_M = 20;   // sanity cap — a turned grid can leave a face a cell back
    const FRONTAGE_PULL_MIN_M = 0.3;  // a face this close to its edge already reads flush
    // The sidewalk band a bed of this class grows past its
    // carriageway edge — mirrors sidewalkBandWidth in
    // js/taipei-streetscape.js (this module stays import-free;
    // keep the two in sync, the mrtSites/mrtStationFootprint
    // mirror convention).
    const frontBandWidth = (bed) => {
      const hw = bed.highway || '';
      let w;
      if (hw.endsWith('_link')) w = 1.5;
      else if (hw === 'trunk' || hw === 'primary') w = 2.5;
      else if (hw === 'secondary') w = 2.2;
      else if (hw === 'tertiary') w = 2.0;
      else w = 1.5;
      const half = Math.max((bed.width || 3) / 2, 0.75);
      return Math.min(w, Math.max(1.2, half));
    };
    const FRONT_ARCADE_BAND_W = 3.6; // ARCADE_BAND_W in js/taipei-streetscape.js
    // Fronting segments over the same carriageway set the ribbons
    // use, each carrying its street-section reach past the bed
    // edge: the drawn sidewalk band, the arcade reach, or nothing
    // (shared streets; painted walkways — that band is painted
    // INSIDE the carriageway, see js/taipei-painted.js). The
    // non-carriageway paths join them with no band: OSM maps many
    // avenue sidewalks as separate footway ways running between
    // the carriageway and the blocks, and the buildings front
    // THAT way's outer edge — a face can sit 15 m behind the bed's
    // own band edge with the mapped sidewalk in between. A path
    // segment carries no class of its own here: eligibility comes
    // from the face's major classification, and every guard in
    // pullClear (the path is itself a ribbon) still arbitrates.
    const FRONT_CELL = 48;
    const cellKey = (gx, gz) => gx * 100003 + gz;
    const frontGrid = new Map();
    const frontAdd = (pts, half, rank, band, isPath) => {
      for (let i = 0; i + 3 < pts.length; i += 2) {
        const sg = { ax: pts[i], az: pts[i + 1], bx: pts[i + 2], bz: pts[i + 3], half, rank, band, path: !!isPath };
        const gx0 = Math.floor((Math.min(sg.ax, sg.bx) - 22) / FRONT_CELL), gx1 = Math.floor((Math.max(sg.ax, sg.bx) + 22) / FRONT_CELL);
        const gz0 = Math.floor((Math.min(sg.az, sg.bz) - 22) / FRONT_CELL), gz1 = Math.floor((Math.max(sg.az, sg.bz) + 22) / FRONT_CELL);
        for (let gx = gx0; gx <= gx1; gx++) for (let gz = gz0; gz <= gz1; gz++) {
          const k = cellKey(gx, gz);
          let bucket = frontGrid.get(k);
          if (!bucket) frontGrid.set(k, bucket = []);
          bucket.push(sg);
        }
      }
    };
    for (const bed of carriageways) {
      const layout = bed.pedestrianLayout;
      const band = layout === 'sidewalk' ? frontBandWidth(bed) : layout === 'arcade' ? FRONT_ARCADE_BAND_W : 0;
      frontAdd(bed.pts || [], Math.max((bed.width || 3) / 2, 0.75), CLASS_RANK[bed.highway] || 1, band);
    }
    for (const way of paths) {
      frontAdd(way.pts || [], Math.max((way.width || 3) / 2, 0.75), FRONTAGE_BED_MIN_RANK, 0, true);
    }
    // The gap between a face (centre fx/fz, outward unit normal
    // nx/nz, unit tangent tx/tz, length len) and the street
    // section's outer edge in front of it: the minimum over the
    // bed segments the face actually stands on — in front of the
    // face, running along it, tertiary or better. Sampled at the
    // face centre and at ±40% of its length (the #106 sampling):
    // a bed running even a few degrees off the face binds at the
    // face's tight end, not its centre, and the ribbon verdict is
    // an exact area test — the centre sample alone would pull
    // the tight corner across the carriageway edge. Returns
    // { gap, band } of the binding sample (band: the winning
    // segment's section reach past the bed edge), or null when
    // no bed fronts any sample (the face stands on a lane, or
    // past the pull cap's reach).
    const frontGapAt = (fx, fz, nx, nz, tx, tz, len) => {
      let best = null;
      for (const f of [-0.4, 0, 0.4]) {
        const sx = fx + tx * f * len, sz = fz + tz * f * len;
        const bucket = frontGrid.get(cellKey(Math.floor(sx / FRONT_CELL), Math.floor(sz / FRONT_CELL)));
        if (!bucket) continue;
        for (const sg of bucket) {
          if (sg.rank < FRONTAGE_BED_MIN_RANK) continue;
          const dx = sg.bx - sg.ax, dz = sg.bz - sg.az, L2 = dx * dx + dz * dz || 1e-9;
          let t = ((sx - sg.ax) * dx + (sz - sg.az) * dz) / L2;
          t = Math.max(0, Math.min(1, t));
          const vx = sg.ax + t * dx - sx, vz = sg.az + t * dz - sz;
          const d = Math.hypot(vx, vz);
          if (d <= sg.half) continue;                 // sample inside the bed — not its frontage
          if (vx * nx + vz * nz < 0.55 * d) continue;  // bed not in front of the face
          const sl = Math.sqrt(L2);
          if (Math.abs((dx / sl) * tx + (dz / sl) * tz) < 0.8) continue; // crosses the face, not along it
          const gap = d - sg.half - sg.band;
          if (gap < -0.5) continue;                    // face already past this section edge
          if (best === null || gap < best.gap) best = { gap, band: sg.band };
        }
      }
      return best;
    };
    // Planned lots on a grid, for the overlap guard in pullClear:
    // a face the #106 classification over-reached (an avenue read
    // through a lane and the block across it) must never drag its
    // building across that block's lots. The grid is keyed on the
    // positions lots hold when the pull starts; a pulled lot moves
    // at most FRONTAGE_PULL_MAX_M, and pullClear reads every other
    // lot's CURRENT position from the lots array, so querying
    // generously around the candidate covers moved neighbours.
    const LOT_CELL = 32;
    const lotGrid = new Map();
    lots.forEach((lot, li) => {
      const r = (lot.rot ? Math.hypot(lot.w, lot.d) / 2 : Math.max(lot.w, lot.d) / 2) + 1;
      const gx0 = Math.floor((lot.x - r) / LOT_CELL), gx1 = Math.floor((lot.x + r) / LOT_CELL);
      const gz0 = Math.floor((lot.z - r) / LOT_CELL), gz1 = Math.floor((lot.z + r) / LOT_CELL);
      for (let gx = gx0; gx <= gx1; gx++) for (let gz = gz0; gz <= gz1; gz++) {
        const k = cellKey(gx, gz);
        let bucket = lotGrid.get(k);
        if (!bucket) lotGrid.set(k, bucket = []);
        bucket.push(li);
      }
    });
    // Support piers on a small grid (see the guard note). Issue
    // #124: the MRT deck piers join the elevated-road piers here —
    // the block loop tests both sets now, so a pulled lot must too.
    const pierPts = [...((geodata.elevatedRoads && geodata.elevatedRoads.piers) || []), ...((geodata.mrtDecks && geodata.mrtDecks.piers) || [])];
    const PIER_CELL = 64;
    const pierGrid = new Map();
    pierPts.forEach((p, pi) => {
      const k = cellKey(Math.floor(p.x / PIER_CELL), Math.floor(p.z / PIER_CELL));
      let bucket = pierGrid.get(k);
      if (!bucket) pierGrid.set(k, bucket = []);
      bucket.push(pi);
    });
    // The block loop's exclusion gauntlet at a pulled position.
    // The one deliberate exception is the inset-bbox test: leaving
    // the 3 m inset margin for the street section is the pull's
    // whole point — the ribbon verdicts are the real boundary.
    const pullClear = (lot, lotIndex, rec, nx, nz) => {
      const { w, d, h } = lot;
      const turned = lot.rot !== undefined;
      const corners = turned ? lotCorners(nx, nz, w, d, rec.c, rec.s) : null;
      let aabb = null;
      if (turned) {
        aabb = { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity };
        for (const [px, pz] of corners) {
          if (px < aabb.minX) aabb.minX = px;
          if (px > aabb.maxX) aabb.maxX = px;
          if (pz < aabb.minZ) aabb.minZ = pz;
          if (pz > aabb.maxZ) aabb.maxZ = pz;
        }
      }
      if (inPoly(nx, nz)) return false;
      if (turned && corners.some(([px, pz]) => nearPoly(px, pz))) return false;
      if (inGreen(nx, nz)) return false;
      if (turned && corners.some(([px, pz]) => nearGreen(px, pz))) return false;
      if (tamsuiRings.length && nearTamsui(nx, nz)) return false;
      if (turned && tamsuiRings.length && corners.some(([px, pz]) => nearTamsui(px, pz))) return false;
      if (inAirfield(nx, nz)) return false;
      if (turned && corners.some(([px, pz]) => nearAirfield(px, pz))) return false;
      if (inSchool(nx, nz)) return false;
      const schoolCorners = turned ? corners
        : [[nx - w / 2, nz - d / 2], [nx + w / 2, nz - d / 2], [nx + w / 2, nz + d / 2], [nx - w / 2, nz + d / 2]];
      if (schoolCorners.some(([px, pz]) => nearSchool(px, pz))) return false;
      if (!inUnion(nx, nz)) return false;
      for (const s of exclusionSites) {
        if (nx + w / 2 > s.minX && nx - w / 2 < s.maxX && nz + d / 2 > s.minZ && nz - d / 2 < s.maxZ) return false;
      }
      if (depotHit(nx, nz, w / 2, d / 2)) return false;
      if (turned) {
        let siteHit = false;
        for (const s of exclusionSites) {
          if (aabb.maxX < s.minX || aabb.minX > s.maxX || aabb.maxZ < s.minZ || aabb.minZ > s.maxZ) continue;
          if (quadsIntersect(corners, [[s.minX, s.minZ], [s.maxX, s.minZ], [s.maxX, s.maxZ], [s.minX, s.maxZ]])) { siteHit = true; break; }
        }
        if (!siteHit && depotHit(nx, nz, (aabb.maxX - aabb.minX) / 2, (aabb.maxZ - aabb.minZ) / 2)) siteHit = true;
        if (siteHit) return false;
      }
      if (ribbonVerdict(nx, nz, w, d)) return false;
      if (turned) {
        if (rotatedRoadHit(nx, nz, w, d, rec.c, rec.s)) return false;
        if (ribbonVerdict(nx, nz, aabb.maxX - aabb.minX, aabb.maxZ - aabb.minZ) === 'median') return false;
      }
      const trackGrown = lotCorners(nx, nz, w + 2 * TRACK_MARGIN_M, d + 2 * TRACK_MARGIN_M, rec.c, rec.s);
      let tgMinX = Infinity, tgMaxX = -Infinity, tgMinZ = Infinity, tgMaxZ = -Infinity;
      for (const [px, pz] of trackGrown) {
        if (px < tgMinX) tgMinX = px;
        if (px > tgMaxX) tgMaxX = px;
        if (pz < tgMinZ) tgMinZ = pz;
        if (pz > tgMaxZ) tgMaxZ = pz;
      }
      const track = trackVerdict(nx, nz, trackGrown, tgMinX, tgMaxX, tgMinZ, tgMaxZ);
      if (track.bed) return false;
      if (track.under < Infinity && h > track.under - TRACK_CLEARANCE_M) return false;
      for (const [ox, oz] of [[-1, -1], [-1, 1], [1, -1], [1, 1]]) {
        if (!inUnion(nx + (ox * w) / 2, nz + (oz * d) / 2)) return false;
      }
      if (turned && corners.some(([px, pz]) => !inUnion(px, pz))) return false;
      const pcx = Math.floor(nx / PIER_CELL), pcz = Math.floor(nz / PIER_CELL);
      for (let gx = pcx - 1; gx <= pcx + 1; gx++) for (let gz = pcz - 1; gz <= pcz + 1; gz++) {
        for (const pi of pierGrid.get(cellKey(gx, gz)) || []) {
          const p = pierPts[pi];
          if (Math.abs(p.x - nx) <= w / 2 && Math.abs(p.z - nz) <= d / 2) return false;
          if (turned) {
            const dx = p.x - nx, dz = p.z - nz;
            if (Math.abs(dx * rec.c + dz * rec.s) <= w / 2 && Math.abs(-dx * rec.s + dz * rec.c) <= d / 2) return false;
          }
        }
      }
      // No overlap with any other planned lot (see the lotGrid
      // note). The candidate is shrunk a hair so the exact party-
      // wall touches of packed rows do not read as overlaps.
      const cand = lotCorners(nx, nz, Math.max(w - 0.12, 0.1), Math.max(d - 0.12, 0.1), rec.c, rec.s);
      const candAabb = turned ? aabb : { minX: nx - w / 2, maxX: nx + w / 2, minZ: nz - d / 2, maxZ: nz + d / 2 };
      const reach = Math.hypot(w, d) / 2 + 34 + FRONTAGE_PULL_MAX_M;
      const seenLot = new Set();
      const lgx0 = Math.floor((nx - reach) / LOT_CELL), lgx1 = Math.floor((nx + reach) / LOT_CELL);
      const lgz0 = Math.floor((nz - reach) / LOT_CELL), lgz1 = Math.floor((nz + reach) / LOT_CELL);
      for (let gx = lgx0; gx <= lgx1; gx++) for (let gz = lgz0; gz <= lgz1; gz++) {
        for (const li of lotGrid.get(cellKey(gx, gz)) || []) {
          if (li === lotIndex || seenLot.has(li)) continue;
          seenLot.add(li);
          const o = lots[li];
          const oc = o.rot !== undefined
            ? lotCorners(o.x, o.z, o.w, o.d, Math.cos(o.rot), Math.sin(o.rot))
            : lotCorners(o.x, o.z, o.w, o.d, 1, 0);
          // AABB reject before the SAT (most neighbours are far).
          let oMinX = Infinity, oMaxX = -Infinity, oMinZ = Infinity, oMaxZ = -Infinity;
          for (const [px, pz] of oc) {
            if (px < oMinX) oMinX = px;
            if (px > oMaxX) oMaxX = px;
            if (pz < oMinZ) oMinZ = pz;
            if (pz > oMaxZ) oMaxZ = pz;
          }
          if (oMaxX < candAabb.minX || oMinX > candAabb.maxX || oMaxZ < candAabb.minZ || oMinZ > candAabb.maxZ) continue;
          if (quadsIntersect(cand, oc)) return false;
        }
      }
      return true;
    };

    // Outermost surviving lot of every block face line (see the
    // lotFront note): for each (block, face, line) the surviving
    // lot closest to that face. Lines whose first cell survived
    // resolve to that same lot (already a direct face); lines
    // whose first cell died at planning resolve one cell back —
    // that lot gains the face here.
    const outerU = new Map(), outerV = new Map();
    for (let i = 0; i < lots.length; i++) {
      const r = lotFront[i];
      const kU = `${r.bi}|${r.row}`, kV = `${r.bi}|${r.col}`;
      const cu = outerU.get(kU), cv = outerV.get(kV);
      if (!cu) outerU.set(kU, { lo: i, hi: i });
      else {
        if (r.col < lotFront[cu.lo].col) cu.lo = i;
        if (r.col > lotFront[cu.hi].col) cu.hi = i;
      }
      if (!cv) outerV.set(kV, { lo: i, hi: i });
      else {
        if (r.row < lotFront[cv.lo].row) cv.lo = i;
        if (r.row > lotFront[cv.hi].row) cv.hi = i;
      }
    }

    for (let i = 0; i < lots.length; i++) {
      const rec0 = lotFront[i];
      const lot = lots[i];
      // Effective faces: the direct ones plus any face this lot is
      // the outermost survivor of (at major rank).
      const vF = rec0.vF.slice(), uF = rec0.uF.slice();
      const ou = outerU.get(`${rec0.bi}|${rec0.row}`), ov = outerV.get(`${rec0.bi}|${rec0.col}`);
      if (ou.lo === i && rec0.col > 0 && rec0.rUL >= FRONTAGE_PULL_MIN_RANK && !uF.some(([dir]) => dir === -1)) uF.push([-1, rec0.rUL]);
      if (ou.hi === i && rec0.rUH >= FRONTAGE_PULL_MIN_RANK && !uF.some(([dir]) => dir === 1)) uF.push([1, rec0.rUH]);
      if (ov.lo === i && rec0.row > 0 && rec0.rVL >= FRONTAGE_PULL_MIN_RANK && !vF.some(([dir]) => dir === -1)) vF.push([-1, rec0.rVL]);
      if (ov.hi === i && rec0.rVH >= FRONTAGE_PULL_MIN_RANK && !vF.some(([dir]) => dir === 1)) vF.push([1, rec0.rVH]);
      if (!vF.length && !uF.length) continue;
      const rec = { c: rec0.c, s: rec0.s, vF, uF };
      const U = [rec.c, rec.s], V = [-rec.s, rec.c];
      // One pull per axis. A lot spanning a one-row/one-column
      // block stands in both faces of that axis; the more set-back
      // face wins the pull (the other face keeps its wall, one
      // pull's width further back). state: 'pull' (amount along
      // unit normal n), 'flush' (every face on its section edge),
      // 'absent' (no face on this axis), 'none' (a face exists but
      // no fronting bed in range serves it).
      const axisPull = (faces, N, T, halfExtent, faceLen) => {
        if (!faces.length) return { state: 'absent' };
        let pull = null, sawBed = false, allFlush = true;
        for (const [dir] of faces) {
          const n = [N[0] * dir, N[1] * dir];
          const fg = frontGapAt(lot.x + n[0] * halfExtent, lot.z + n[1] * halfExtent, n[0], n[1], T[0], T[1], faceLen);
          if (fg === null) { allFlush = false; continue; }
          sawBed = true;
          // The legal landing: the section edge, except that a
          // band-less section (shared/painted — its edge IS the
          // carriageway edge) keeps the ribbon rule's 0.5 m margin
          // plus a rounding hair: the face stops 0.6 m short of
          // the bed edge there instead of on it.
          const amount = fg.gap - Math.max(0, 0.6 - fg.band);
          if (amount <= 0 || fg.gap <= FRONTAGE_PULL_MIN_M) continue;
          allFlush = false;
          if (amount > FRONTAGE_PULL_MAX_M) continue;
          if (!pull || amount > pull.amount) pull = { n, amount };
        }
        if (pull) return { state: 'pull', n: pull.n, amount: pull.amount };
        if (sawBed && allFlush) return { state: 'flush' };
        return { state: 'none' };
      };
      const pullV = axisPull(rec.vF, V, U, lot.d / 2, lot.w);
      const pullU = axisPull(rec.uF, U, V, lot.w / 2, lot.d);
      const pv = pullV.state === 'pull' ? pullV.amount : 0;
      const pu = pullU.state === 'pull' ? pullU.amount : 0;
      if (!pv && !pu) {
        const settled = (s) => s.state === 'flush' || s.state === 'absent';
        if (settled(pullV) && settled(pullU) && (pullV.state === 'flush' || pullU.state === 'flush')) stats.lotsFrontageFlush++;
        else stats.lotsFrontageHeldNoBed++;
        continue;
      }
      // The facade guard: facadeMatFor hashes the lot's position,
      // so an arbitrary landing re-rolls the facade family — the
      // candidate must reproduce the lot's family. It reads lot.h
      // ONLY through the band thresholds 12/15/22/30/36/40, so
      // equality is probed at one height per band (7 probes): a
      // position that matches under every probe renders the same
      // family at ANY height, which keeps the material census
      // exact in the real plan AND makes the choice independent of
      // the height regime (the heights byte-stability test plans
      // with heights:null and expects untouched lots byte-stable —
      // a guard keyed on the lot's own h would pick different
      // landings in the two regimes). Vertical signs are NOT
      // guarded: taipeiVerticalSigns gates on h < 10 and its panel
      // count is not band-separable, and a sign's placement floats
      // were never pinned — a pulled lot's signs re-roll, and the
      // signed share stays inside its pinned band (measured
      // before/after in the #185 evidence).
      const MAT_H_PROBES = [6, 13, 18, 26, 33, 38, 50];
      const probeLot = { ...lot };
      // Guard mode (issue #256): judge landings by the pre-#256 family
      // so the new types move no lot — see facadeMatFor.
      const mats0 = MAT_H_PROBES.map((h) => { probeLot.h = h; return facadeMatFor(probeLot, { guard: true }); });
      const visualSame = (nx, nz) => {
        probeLot.x = nx; probeLot.z = nz;
        for (let k = 0; k < MAT_H_PROBES.length; k++) {
          probeLot.h = MAT_H_PROBES[k];
          if (facadeMatFor(probeLot, { guard: true }) !== mats0[k]) return false;
        }
        return true;
      };
      const nv = pullV.state === 'pull' ? pullV.n : [0, 0];
      const nu = pullU.state === 'pull' ? pullU.n : [0, 0];
      // Candidate displacements [av, au, sv, su]: pull amounts on
      // the two axes plus shifts along them (sv along U, su along
      // V). The position hash means most exact landings re-roll the
      // facade family, so the search walks offsets — pull
      // reductions (fine steps inside the flush band, then coarser
      // ones: a perpendicular ribbon clipping the pulled face's
      // corner can sit metres deep, and a lot pulled 3 m less is
      // still on its street) and shifts of up to 3 m ALONG the
      // face, which re-roll the hash without changing the face's
      // setback at all. Ordered by total offset, so the
      // least-moved acceptable position wins; the
      // gauntlet gets at most sixteen visual-passing candidates
      // per lot.
      const cands = [];
      if (pv && pu) {
        cands.push([pv, pu, 0, 0]);
        // The all-band facade probe passes only ~1 position in
        // 80, so the exact landing also gets a shift lattice
        // (shifts along the faces re-roll the hash; the overlap
        // and ribbon guards arbitrate the slide).
        for (const sv of [0.6, -0.6, 1.2, -1.2, 1.8, -1.8, 2.4, -2.4]) for (const su of [0, 0.6, -0.6, 1.2, -1.2, 1.8, -1.8, 2.4, -2.4]) cands.push([pv, pu, sv, su]);
        for (let k = 1; k <= 9; k++) {
          const dv = Math.max(0, pv - k / 10), du = Math.max(0, pu - k / 10);
          cands.push([dv, pu, 0, 0], [pv, du, 0, 0], [dv, du, 0, 0]);
        }
        // One flush face beats two almost-flush faces: the
        // single-axis fallbacks come before the deep reductions.
        cands.push([pv, 0, 0, 0], [0, pu, 0, 0]);
        for (const red of [1.4, 2.0, 2.8]) {
          const dv = Math.max(0, pv - red), du = Math.max(0, pu - red);
          cands.push([dv, pu, 0, 0], [pv, du, 0, 0], [dv, du, 0, 0]);
        }
      } else if (pv || pu) {
        const p = pv || pu;
        const pairs = [];
        for (let k = 0; k <= 9; k++) for (const s of [0, 0.25, -0.25, 0.5, -0.5, 0.75, -0.75, 1.0, -1.0, 1.25, -1.25, 1.5, -1.5, 1.75, -1.75, 2.0, -2.0, 2.25, -2.25, 2.5, -2.5, 2.75, -2.75, 3.0, -3.0]) pairs.push([k / 10, s]);
        for (const red of [1.2, 1.6, 2.0, 2.6, 3.2]) for (const s of [0, 0.75, -0.75, 1.5, -1.5, 2.25, -2.25, 3.0, -3.0]) pairs.push([red, s]);
        pairs.sort((a, b) => (a[0] + Math.abs(a[1])) - (b[0] + Math.abs(b[1])) || a[0] - b[0] || Math.abs(a[1]) - Math.abs(b[1]));
        for (const [red, s] of pairs) {
          if (pv) cands.push([Math.max(0, p - red), 0, s, 0]);
          else cands.push([0, Math.max(0, p - red), 0, s]);
        }
      }
      const seenPos = new Set([`${lot.x},${lot.z}`]);
      let applied = false, gauntletTries = 0;
      for (const [av, au, sv, su] of cands) {
        const nx = Math.round((lot.x + nv[0] * av + nu[0] * au + U[0] * sv + V[0] * su) * 10) / 10;
        const nz = Math.round((lot.z + nv[1] * av + nu[1] * au + U[1] * sv + V[1] * su) * 10) / 10;
        const posKey = `${nx},${nz}`;
        if (seenPos.has(posKey)) continue;
        seenPos.add(posKey);
        if (!visualSame(nx, nz)) continue;
        if (++gauntletTries > 16) break;
        if (!pullClear(lot, i, rec, nx, nz)) continue;
        stats.frontagePullMetres += Math.round(Math.hypot(nx - lot.x, nz - lot.z) * 10) / 10;
        lot.x = nx;
        lot.z = nz;
        stats.lotsFrontagePulled++;
        applied = true;
        break;
      }
      if (!applied) stats.lotsFrontageHeldBlocked++;
    }
    // Issue #216: facing. The pull above settles a frontage lot's
    // POSITION against its street section; this pass settles its
    // ANGLE. A lot inherits its block grid's angle (theta — the
    // dominant frontage direction of the whole block): on a
    // trapezoid block the losing face keeps the winning grid's
    // angle, on a two-grid block theta is 0 or a compromise that
    // leaves both faces skewed, and along a curved street theta is
    // the chord, wrong at both ends. (Baseline census on current
    // main: of the lots fronting a tertiary-or-better road, 35%
    // sit > 5° off it and 21% > 10°; the worst cells are the
    // northern diagonal corridors — 承德路, 文林北路 — and Dazhi.)
    // The rule, CONFIRMED by the user 2026-10-29 (it supersedes
    // the rank-first scoping first drafted for this issue): a
    // frontage lot faces the CLOSEST road; if a MAIN road is
    // close, it faces the main road instead — mimic 文湖街 /
    // 復興南路, where buildings angle to the diagonal arterial.
    // "Main" is rank >= 3 (secondary or better) and "close" is
    // within 10 m of the closest face's gap (see
    // chooseFacingFace). Corner lots take the winning face;
    // interior lots keep the grid. Eligible faces are the pull's
    // de-facto faces (the outermost surviving lot of each block
    // face line), admitted at rank >= 2 — one class wider than
    // the pull's, because a tertiary street is a real frontage
    // even where no pull toward it was wanted.
    //
    // Turns are planned per face group (one block face's lots,
    // each lot assigned to its winning face): a packed row can
    // only turn together — a lone lot's turned back corner lands
    // in the still-unturned neighbour's footprint, and vice versa,
    // so per-lot sequential turns deadlock. The group's planned
    // turns are applied jointly, then validated in rounds: every
    // turned lot must pass pullClear at its turned frame against
    // the current state of the whole plan (ribbons, sites, tracks,
    // piers, neighbours turned or not), and its front midpoint
    // must sit no further from its own bed's section edge than it
    // did before the turn, so the #185 gains cannot regress. A
    // lot whose state fails advances through its remaining states
    // — footprint variants that shed depth from the back (the
    // front anchored; a diagonal parcel is a shallower wedge than
    // the axis cell it replaces), then the partial turns — and
    // only a lot out of states reverts to the grid angle, counted
    // in lotsFacingHeld; every failure consumes one state, so the
    // rounds settle. A turn pivots the lot about its front edge's
    // midpoint — the wall point the pull just set — optionally
    // slid along the turned face to satisfy the facade-family
    // probe (the hash reads position, exactly as in the pull).
    // Candidates run most-preferred first: the full turn (on a
    // > 45° skew the flank turn first — it sweeps least and still
    // puts a facade parallel to the street), then partials. Lots
    // under the minimum turn, or whose face no bed fronts
    // measurably, stay byte-identical.
    // opts.facingBlocks (a Set of block indices) scopes the pass
    // for POC work; null (the default) applies it tile-wide.
    // opts.facing === false skips the pass (cross-run A/B).
    if (opts.facing !== false) {
    const facingBlocks = opts && opts.facingBlocks ? opts.facingBlocks : null;
    const FACE_MIN_RANK = 1; // Issue #386: lanes count — a face fronting only a rank-1 residential street is a real frontage under the #216 closest-road rule (see the face construction below; the pull's faces stay at rank >= 3 and the rank gate below still prefers higher-rank beds)
    const FACE_BED_MIN_RANK = 1; // Issue #386: the facing pass measures its angle against rank-1 lanes too. frontGapAt (the pull) keeps FRONTAGE_BED_MIN_RANK = 2 — the pull is untouched (the facing test pins its stats identical on/off).
    const FACE_TURN_MIN_RAD = (2.5 * Math.PI) / 180;
    const FACE_KEEP_RAD = (5 * Math.PI) / 180; // "already facing well": the census's first bucket
    const FACE_H_PROBES = [6, 13, 18, 26, 33, 38, 50];
    // The angle of the bed a face sits on: frontGapAt's sampling
    // and gates, but the along-gate relaxed (0.5, not 0.8) — a road
    // running skewed to the face still measures, and that skew is
    // the quantity being corrected. Returns the binding
    // (smallest-gap) sample's { gap, segAng, seg, anchorGap } or
    // null; seg is the winning segment itself, so the post-turn
    // gap can be read against the same bed (see the validation
    // below). anchorGap is the face MIDPOINT's own distance to
    // the winning bed's section edge (the sample-min gap binds at
    // a face end on skewed faces; the post-turn check reads the
    // midpoint, so the pre-turn anchor must read it too).
    const frontAngleAt = (fx, fz, nx, nz, tx, tz, len) => {
      let mid = null, best = null;
      for (const f of [-0.4, 0, 0.4]) {
        const sx = fx + tx * f * len, sz = fz + tz * f * len;
        const bucket = frontGrid.get(cellKey(Math.floor(sx / FRONT_CELL), Math.floor(sz / FRONT_CELL)));
        if (!bucket) continue;
        // Issue #282, second half: among near-tied segments prefer
        // the LONGEST. A short segment's angle is not a road
        // direction — the merged 忠孝西路一段 bed's centreline
        // zigzags where its member carriageways join (a 6.8 m kink
        // at 31.8°, a 12.3 m jog at 178.1°), and the kink sat 1.3 m
        // closer to the corner lot's face than the 17.5 m straight
        // stretch at 13.9°, so the lot turned a 0.4 partial toward
        // the phantom bend (rot 14.6° -> 21.5°). The gap margin is
        // 2 m: the face samples at ±40% already move the gap by
        // metres on a skewed face, so a 2 m difference is noise
        // and the longer segment is the better estimate of the
        // road's direction. Rank still breaks the tie first (the
        // census's rule), then length, then the smallest gap.
        const pickSeg = (list) => {
          if (!list.length) return null;
          let gMin = Infinity;
          for (const c of list) if (c.gap < gMin) gMin = c.gap;
          let rMax = -Infinity;
          for (const c of list) if (c.gap <= gMin + 2 && c.seg.rank > rMax) rMax = c.seg.rank;
          let best = null;
          for (const c of list) {
            if (c.gap > gMin + 2 || c.seg.rank !== rMax) continue;
            if (!best || c.len > best.len + 1 || (Math.abs(c.len - best.len) <= 1 && c.gap < best.gap)) best = c;
          }
          return best;
        };
        const cands = [], candsC = [];
        for (const sg of bucket) {
          if (sg.rank < FACE_BED_MIN_RANK) continue;
          // Issue #282: a face's ANGLE is measured against the
          // carriageway it fronts, never a footway/steps path. The
          // paths are in this grid so the pull can measure its gap
          // to a sidewalk's outer edge — but a path segment's angle
          // is not a road direction: the 忠孝西路天橋 steps run
          // across the road at 154.6° and a 2.3 m footway stub at
          // 72.3°, and the corner lot at (-4608,-1444) was turned
          // 8° toward the stub (rot 14.6° -> 6.6°) because the
          // stub sat 0.4 m closer than the steps the other face
          // paired with. Skipping paths here leaves the pull's gap
          // measurement (frontGapAt) untouched.
          if (sg.path) continue;
          const dx = sg.bx - sg.ax, dz = sg.bz - sg.az, L2 = dx * dx + dz * dz || 1e-9;
          let t = ((sx - sg.ax) * dx + (sz - sg.az) * dz) / L2;
          t = Math.max(0, Math.min(1, t));
          const vx = sg.ax + t * dx - sx, vz = sg.az + t * dz - sz;
          const d = Math.hypot(vx, vz);
          if (d <= sg.half) continue;                 // sample inside the bed — not its frontage
          if (vx * nx + vz * nz < 0.55 * d) continue;  // bed not in front of the face
          const sl = Math.sqrt(L2);
          const along = Math.abs((dx / sl) * tx + (dz / sl) * tz);
          if (along < 0.5) continue; // crosses the face, not along it
          const gap = d - sg.half - sg.band;
          if (gap < -0.5 || gap > 30) continue;       // face past the edge, or beyond measure
          const cand = { gap, segAng: Math.atan2(dz, dx), seg: sg, len: sl };
          cands.push(cand);
          // The segment the census would pair this face point
          // with (its gates: along >= 0.7, gap <= 26) — preferred
          // whenever one exists, so the turn targets the same
          // segment the census scores. Without this, a
          // closer-but-steeper segment wins the relaxed gates and
          // the lot turns away from the road the census (and the
          // eye) scores it against.
          if (along >= 0.7 && gap <= 26) candsC.push(cand);
        }
        const pick = pickSeg(candsC) || pickSeg(cands);
        if (f === 0) mid = pick;
        if (pick && (best === null || pick.gap < best.gap)) best = pick;
      }
      const win = mid || best;
      if (!win) return null;
      const sg = win.seg;
      const dx = sg.bx - sg.ax, dz = sg.bz - sg.az, L2 = dx * dx + dz * dz || 1e-9;
      let t = ((fx - sg.ax) * dx + (fz - sg.az) * dz) / L2;
      t = Math.max(0, Math.min(1, t));
      const anchorGap = Math.hypot(sg.ax + t * dx - fx, sg.az + t * dz - fz) - sg.half - sg.band;
      return { gap: win.gap, segAng: win.segAng, seg: sg, anchorGap };
    };
    // Plan every eligible lot's turn first (see the group note):
    // lot index -> { cands, faGap, faSeg } grouped by winning face.
    // A candidate is one turn size at one lattice position; the
    // footprint variants (below) are derived from it in validation.
    const faceGroups = new Map();
    for (let i = 0; i < lots.length; i++) {
      const rec0 = lotFront[i];
      if (facingBlocks && !facingBlocks.has(rec0.bi)) continue;
      const lot = lots[i];
      // Effective faces: the faces this lot is the outermost
      // surviving lot of (the pull's de-facto-face construction —
      // a direct face lot is always its line's outermost survivor,
      // so this subsumes the direct faces). The pull admits these
      // at rank >= 3; facing admits rank >= 1 (Issue #386:
      // residential streets and lanes are real frontages too — the
      // Beitou foothill streets are the curved type case — and the
      // rank gate below still prefers higher-rank beds).
      const vF = [], uF = [];
      const ou = outerU.get(`${rec0.bi}|${rec0.row}`), ov = outerV.get(`${rec0.bi}|${rec0.col}`);
      if (ou.lo === i && rec0.rUL >= FACE_MIN_RANK) uF.push([-1, rec0.rUL]);
      if (ou.hi === i && rec0.rUH >= FACE_MIN_RANK) uF.push([1, rec0.rUH]);
      if (ov.lo === i && rec0.rVL >= FACE_MIN_RANK) vF.push([-1, rec0.rVL]);
      if (ov.hi === i && rec0.rVH >= FACE_MIN_RANK) vF.push([1, rec0.rVH]);
      if (!vF.length && !uF.length) continue;
      const rot0 = lot.rot || 0;
      const c0 = Math.cos(rot0), s0 = Math.sin(rot0);
      const U = [c0, s0], V = [-s0, c0];
      // Measure every effective face, then arbitrate by the
      // confirmed rule (closest road; a close main road wins).
      const measured = [];
      const measureFace = (axis, dir, rank, frontLen) => {
        const N = axis === 'v' ? [V[0] * dir, V[1] * dir] : [U[0] * dir, U[1] * dir];
        const T = axis === 'v' ? U : V;
        const depth = axis === 'v' ? lot.d : lot.w;
        const mx = lot.x + (N[0] * depth) / 2, mz = lot.z + (N[1] * depth) / 2;
        const fa = frontAngleAt(mx, mz, N[0], N[1], T[0], T[1], frontLen);
        if (fa) {
          let dPhi = fa.segAng - Math.atan2(T[1], T[0]);
          while (dPhi > Math.PI / 2) dPhi -= Math.PI;
          while (dPhi <= -Math.PI / 2) dPhi += Math.PI;
          measured.push({ axis, dir, rank, gap: fa.gap, anchorGap: fa.anchorGap, segAng: fa.segAng, seg: fa.seg, dPhi, N, T, depth, frontLen, mx, mz });
        }
      };
      for (const [dir, rank] of vF) measureFace('v', dir, rank, lot.w);
      for (const [dir, rank] of uF) measureFace('u', dir, rank, lot.d);
      if (!measured.length) { stats.lotsFacingHeld++; stats.lotsFacingHeldNoFace++; continue; }
      const prim = chooseFacingFace(measured);
      const { N, T, depth, mx, mz } = prim;
      const dPhi = prim.dPhi;
      let deltas;
      if (Math.abs(dPhi) <= Math.PI / 4) deltas = [dPhi, dPhi * 0.66, dPhi * 0.4, dPhi * 0.25];
      else {
        const dFlank = dPhi - Math.sign(dPhi) * (Math.PI / 2);
        deltas = [dFlank, dPhi, dFlank * 0.66, dFlank * 0.4, dFlank * 0.25];
      }
      deltas = deltas.filter((d) => Math.abs(d) >= FACE_TURN_MIN_RAD);
      if (!deltas.length) { stats.lotsFacingHeld++; stats.lotsFacingHeldSmallTurn++; continue; }
      // A turn must not wreck a frontage that is already good: any
      // turn size that would push an already-aligned (<= 5°) face
      // past 10° off its road is dropped (smaller partials are
      // still tried). Without this, lots aligned to one street
      // turned toward a closer lane and regressed past 10° on the
      // street they had faced well (44 lots before the guard).
      const fold90 = (a) => { while (a > Math.PI / 2) a -= Math.PI; while (a <= -Math.PI / 2) a += Math.PI; return a; };
      const goodFaces = measured.filter((f) => Math.abs(f.dPhi) <= FACE_KEEP_RAD);
      deltas = deltas.filter((d) => goodFaces.every((f) => Math.abs(fold90(f.dPhi - d)) <= (10 * Math.PI) / 180));
      if (!deltas.length) { stats.lotsFacingHeld++; stats.lotsFacingHeldAlignedMain++; continue; }
      // The facade-family guard, the pull's own: the turned lot
      // must reproduce its post-pull facade family at the new
      // position under every height-band probe. Guard mode
      // (issue #256): judge by the PRE-#256 family, exactly like
      // the pull guard above — otherwise the new types re-roll
      // the probe and the facing pass moves lots the pull guard
      // held still.
      const probeLot = { ...lot };
      const mats0 = FACE_H_PROBES.map((h) => { probeLot.h = h; return facadeMatFor(probeLot, { guard: true }); });
      const visualSame = (nx, nz) => {
        probeLot.x = nx; probeLot.z = nz;
        for (let k = 0; k < FACE_H_PROBES.length; k++) {
          probeLot.h = FACE_H_PROBES[k];
          if (facadeMatFor(probeLot, { guard: true }) !== mats0[k]) return false;
        }
        return true;
      };
      // One candidate per turn size: the pivot outcome, walked
      // over a slide/nudge lattice (slides along the turned face,
      // nudges along its normal — outward to +0.5 m, inward only
      // 0.3, inside the gap-regression budget) ordered by total
      // offset, until the facade probe passes. The pull needs the
      // same lattice scale: the probe passes roughly one position
      // in three for low lots and far fewer for tall ones, so a
      // coarse search starves it (measured: a 33-position search
      // left over half the candidates unplaced on the probe alone).
      const cands = [];
      for (const delta of deltas) {
        const rot1 = rot0 + delta;
        const cd = Math.cos(delta), sd = Math.sin(delta);
        const dx = lot.x - mx, dz = lot.z - mz;
        const rx = dx * cd - dz * sd, rz = dx * sd + dz * cd;
        const c1 = Math.cos(rot1), s1 = Math.sin(rot1);
        const T1 = prim.axis === 'v' ? [c1, s1] : [-s1, c1];
        const N1 = prim.axis === 'v' ? [-s1 * prim.dir, c1 * prim.dir] : [c1 * prim.dir, s1 * prim.dir];
        const offsets = [];
        for (let sl = -3; sl <= 3.001; sl += 0.3) for (let nu = -0.3; nu <= 0.501; nu += 0.1) offsets.push([Math.round(sl * 10) / 10, Math.round(nu * 10) / 10]);
        offsets.sort((a, b) => (Math.abs(a[0]) + 2 * Math.abs(a[1])) - (Math.abs(b[0]) + 2 * Math.abs(b[1])) || Math.abs(a[0]) - Math.abs(b[0]) || a[0] - b[0] || a[1] - b[1]);
        for (const [slide, nudge] of offsets) {
          const nx = Math.round((mx + rx + T1[0] * slide + N1[0] * nudge) * 10) / 10;
          const nz = Math.round((mz + rz + T1[1] * slide + N1[1] * nudge) * 10) / 10;
          if (!visualSame(nx, nz)) continue;
          cands.push({ nx, nz, rot1, delta, n1: N1, depth, depAxis: prim.axis === 'v' ? 'd' : 'w' });
          break;
        }
      }
      if (!cands.length) { stats.lotsFacingHeld++; stats.lotsFacingHeldFacade++; continue; }
      const gk = `${rec0.bi}|${prim.axis}${prim.dir}`;
      let g = faceGroups.get(gk);
      if (!g) faceGroups.set(gk, g = []);
      g.push({ i, cands, anchorGap: prim.anchorGap, faSeg: prim.seg, ci: 0, vi: 0, rot0, dPhi, appliedDelta: 0 });
    }
    // Footprint variants of one candidate, front edge anchored:
    // full size first, then depth shed from the back (the street
    // wall is untouched; a diagonal parcel is a shallower wedge
    // than the axis cell it replaces), then width. A turned lot
    // whose swept back corners meet the row behind can still turn
    // by giving up rear yard — the facing is the point of the
    // issue; the parcel fit is geometry.
    const FACE_VARIANTS = [[1, 1], [1, 0.92], [1, 0.85], [0.94, 0.92], [0.88, 0.8]];
    // Apply each group's turns jointly, then validate in rounds.
    // A member whose state fails advances to its next variant,
    // then its next candidate (the partial turn), before it gives
    // up: most failures are a turned corner meeting a neighbour
    // or a ribbon, and the smaller states sweep less. Only a
    // member out of states reverts to the grid angle, immediately,
    // so later members in the round validate against the freed
    // space. Every failure consumes one state, so rounds settle.
    for (const members of faceGroups.values()) {
      const saved = new Map();
      for (const m of members) {
        const lot = lots[m.i];
        saved.set(m.i, { x: lot.x, z: lot.z, w: lot.w, d: lot.d, rot: lot.rot });
        m.probeLot = { ...lot };
        m.mats0 = FACE_H_PROBES.map((h) => { m.probeLot.h = h; return facadeMatFor(m.probeLot, { guard: true }); });
      }
      // Put member m into its current (ci, vi) state; false when
      // the state is unavailable (below the planner's size floors,
      // or the facade probe rejects the shifted centre).
      const applyState = (m) => {
        const lot = lots[m.i], sv = saved.get(m.i), cd = m.cands[m.ci];
        const [fw, fd] = FACE_VARIANTS[m.vi];
        // fw scales the frontage extent, fd the depth extent;
        // which of w/d is the depth depends on the primary face.
        const depFull = cd.depAxis === 'w' ? sv.w : sv.d;
        const froFull = cd.depAxis === 'w' ? sv.d : sv.w;
        const dep = Math.round(depFull * fd * 10) / 10;
        const fro = Math.round(froFull * fw * 10) / 10;
        // Size floors: the planner never emits a footprint under
        // 7 m on either side (tests/taipei.test.mjs pins w >= 7
        // && d >= 7), and a facing turn must not invent one.
        if (dep < 7 || fro < 7) return false;
        // The candidate's front midpoint (full-size placement),
        // then the centre for this variant's depth, front fixed.
        const fmx = cd.nx + (cd.n1[0] * cd.depth) / 2, fmz = cd.nz + (cd.n1[1] * cd.depth) / 2;
        const nx = Math.round((fmx - (cd.n1[0] * dep) / 2) * 10) / 10;
        const nz = Math.round((fmz - (cd.n1[1] * dep) / 2) * 10) / 10;
        m.probeLot.x = nx; m.probeLot.z = nz;
        for (let k = 0; k < FACE_H_PROBES.length; k++) {
          m.probeLot.h = FACE_H_PROBES[k];
          if (facadeMatFor(m.probeLot, { guard: true }) !== m.mats0[k]) return false;
        }
        // Normalize the frame angle into (0, PI/2): the rot
        // field's contract (tests/orientation.test.mjs) is a
        // frame angle in (0, 90°) with devDeg > 2.9°. A 90°
        // frame rotation with w/d swapped is the identical
        // footprint (same centre, same corner set), so fold
        // rot1 into range and swap the extents to match. A
        // folded angle within 2.9° of an axis is effectively
        // unturned, and the state is rejected (the lot keeps
        // the grid rather than carrying a near-zero rot).
        // Issue #386: the dev check must read the ROUNDED angle —
        // lot.rot is emitted rounded to 4 decimals and the test
        // reconstructs the footprint from the emitted value. An
        // unrounded rotN of 2.9016° passed this gate, then rounded
        // to 0.0506 (2.899°) and failed the orientation test's
        // devDeg > 2.9° bar (one lot, at -2914.4,-286.8). Checking
        // the rounded value closes the 0.003° window.
        let rotN = cd.rot1;
        const k = Math.floor(rotN / (Math.PI / 2));
        rotN -= k * (Math.PI / 2);
        let wN = cd.depAxis === 'w' ? dep : fro;
        let dN = cd.depAxis === 'w' ? fro : dep;
        if (k % 2 !== 0) { const t = wN; wN = dN; dN = t; }
        const rotR = Math.round(rotN * 10000) / 10000;
        const devN = Math.min(rotR, Math.PI / 2 - rotR);
        if (devN <= (2.9 * Math.PI) / 180) return false;
        lot.x = nx;
        lot.z = nz;
        lot.w = wN;
        lot.d = dN;
        lot.rot = rotR;
        // cos/sin of the ROUNDED angle: pullClear's rotated
        // checks then see exactly the corners the tests
        // reconstruct from the emitted plan.
        m.c = Math.cos(lot.rot);
        m.s = Math.sin(lot.rot);
        m.fmx = fmx;
        m.fmz = fmz;
        m.appliedDelta = cd.rot1 - m.rot0;
        return true;
      };
      const revert = (m) => {
        const lot = lots[m.i], sv = saved.get(m.i);
        lot.x = sv.x;
        lot.z = sv.z;
        lot.w = sv.w;
        lot.d = sv.d;
        if (sv.rot === undefined) delete lot.rot; else lot.rot = sv.rot;
      };
      let active = [];
      for (const m of members) {
        // Advance to the first available state (variant 0 of
        // candidate 0 was facade-verified at its full-size centre
        // in planning, but the probe is re-run here on the same
        // numbers for uniformity).
        let placed = false;
        while (m.ci < m.cands.length) {
          if (applyState(m)) { placed = true; break; }
          m.vi++;
          if (m.vi >= FACE_VARIANTS.length) { m.vi = 0; m.ci++; }
        }
        if (placed) active.push(m);
        else { stats.lotsFacingHeld++; stats.lotsFacingHeldFacade++; }
      }
      // Rounds run until a full round passes with no failure:
      // every failure consumes one (candidate, variant) state,
      // so the rounds settle in at most totalStates + 1 rounds.
      // A round cap (the first draft's members.length + 3) can
      // strand a member advanced in the final round without
      // re-validation — that stranded state is how turned
      // corners grazed ribbons and park polygons. If the cap
      // is ever hit (unreachable while states only advance),
      // the whole group reverts: safe, and counted as held.
      const totalStates = members.reduce((n, m) => n + m.cands.length * FACE_VARIANTS.length, 0) + 1;
      for (let round = 0; active.length; round++) {
        if (round > totalStates) {
          for (const m of active) { revert(m); stats.lotsFacingHeld++; stats.lotsFacingHeldClear++; }
          active.length = 0;
          break;
        }
        let anyFailure = false;
        for (const m of active.slice()) {
          const lot = lots[m.i];
          let ok = pullClear(lot, m.i, { c: m.c, s: m.s }, lot.x, lot.z);
          if (ok) {
            // #185 non-regression, read against the same bed the
            // face measured pre-turn: the turned front midpoint
            // must sit no further from that bed's section edge
            // than the face did before the turn.
            const sg = m.faSeg;
            const dx = sg.bx - sg.ax, dz = sg.bz - sg.az, L2 = dx * dx + dz * dz || 1e-9;
            let t = ((m.fmx - sg.ax) * dx + (m.fmz - sg.az) * dz) / L2;
            t = Math.max(0, Math.min(1, t));
            const dd = Math.hypot(sg.ax + t * dx - m.fmx, sg.az + t * dz - m.fmz);
            ok = dd - sg.half - sg.band <= m.anchorGap + 0.35;
          }
          if (!ok) {
            anyFailure = true;
            // Advance: next variant, then next candidate; revert
            // when out of states.
            let placed = false;
            for (;;) {
              m.vi++;
              if (m.vi >= FACE_VARIANTS.length) { m.vi = 0; m.ci++; }
              if (m.ci >= m.cands.length) break;
              if (applyState(m)) { placed = true; break; }
            }
            if (!placed) {
              revert(m);
              stats.lotsFacingHeld++;
              stats.lotsFacingHeldClear++;
              active.splice(active.indexOf(m), 1);
            }
          }
        }
        if (!anyFailure) break;
      }
      for (const m of active) {
        stats.lotsFacingTurned++;
        if (Math.abs(m.appliedDelta) >= 0.9 * Math.abs(m.dPhi)) stats.lotsFacingTurnedFull++;
        else stats.lotsFacingTurnedPartial++;
      }
      // The rot field's contract (tests/orientation.test.mjs) is
      // "rot fields == lotsRotated": recount from the emitted
      // lots — the pass adds rot fields to axis lots it turns.
      stats.lotsRotated = 0;
      for (const lot of lots) if (lot.rot) stats.lotsRotated++;
    }
    }
  }

  // Taipei 101 massing (see header): podium + 8 identical flared
  // trapezoid tiers + a narrower top section + spire at the true
  // 508 m overall height, centred on the northern part of the
  // landmark site so the spawn points stay clear. The eight tiers are
  // identical modules, like the real tower's stacked sections: each
  // steps in at its base (the bamboo joint) and flares back out to
  // the same lip, so the shaft holds a constant width instead of
  // tapering as it rises.
  let tower = null;
  if (t101) {
    const tx = t101.x - 10, tz = t101.z - 45;
    // The podium field is now the tower-zone base block the shaft
    // stands on; the mall massing around it lives in podiumParts
    // (issue #40, see header). Every part stays inside the landmark
    // site and clear of every roadbed (audited in the tests).
    const podium = { w: 62, d: 62, h: 9 };
    const podiumParts = [
      // West mall block: tile x −110..−67, z −170..−51. (The OSM
      // outline reaches x ≈ −115, but a 5 m service lane's ribbon
      // ends at x ≈ −111.5 along z ≈ −112 — the block stops at −110
      // to keep the no-roadbed-overlap rule.)
      { type: 'box', w: 43, d: 119, h: 30, dx: -24.1, dz: 32.7 },
      // East mall block: tile x −35..7, z −170..−51 (the OSM
      // outline's east edge). The 32 m slot between the blocks is
      // the open entrance court on the tower axis (the
      // landmark/spawn point stands in it).
      { type: 'box', w: 42, d: 119, h: 30, dx: 50.4, dz: 32.7 },
      // The curved roof: a half-frustum shell, flat side against the
      // tower's south face, opening south over the court (52 m arc,
      // sized to the bright shell core on satellite and kept west
      // clear of the same service lane). Its top (30 + 8 = 38 m)
      // lands at the published podium main-roof height
      // (124 ft ≈ 37.8 m) the 30 m blocks stay under.
      { type: 'shell', rB: 26, rT: 17, h: 8, y0: 30, dx: -19.6, dz: 25.2 },
    ];
    // Vertical budget: 9 (podium) + 8 × 52 (tiers) + 41 (top section)
    // + 42 (spire) = 508.
    const tierH = 52, tiers = [];
    for (let i = 0; i < 8; i++) {
      tiers.push({
        y0: podium.h + tierH * i,
        h: tierH,
        hwBottom: 22.4, // step in at each bamboo joint
        hwTop: 25.0,    // flare out to the tier's lip
      });
    }
    const top = { y0: podium.h + tierH * 8, h: 41, hwBottom: 14.0, hwTop: 13.0 };
    // Ornaments at the eight tier joints (issue #40): corner discs at
    // every joint (the ruyi positions), face plaques at joints 2–8,
    // and the four big coin discs at joint 1 only — where the real
    // pedestal meets the tower. Offsets sit a hair inside the tier
    // surface at that height (half-width ≈ 24.8 just below the lip)
    // so the pieces read attached, not floating.
    const ornaments = [];
    const r4 = (n) => Math.round(n * 10000) / 10000;
    for (let j = 0; j < 8; j++) {
      const jointY = podium.h + tierH * (j + 1);
      for (const sx of [1, -1]) for (const sz of [1, -1]) {
        ornaments.push({
          kind: 'disc', jointY, x: tx + sx * 25.0, y: jointY - 4.2, z: tz + sz * 25.0,
          rotY: r4(Math.atan2(sx, sz)), r: 3.4, t: 0.8,
        });
      }
      for (const [nx, nz] of [[0, 1], [0, -1], [1, 0], [-1, 0]]) {
        if (j === 0) {
          ornaments.push({
            kind: 'coin', jointY, x: tx + nx * 25.15, y: jointY - 5.7, z: tz + nz * 25.15,
            rotY: r4(Math.atan2(nx, nz)), r: 5.2, t: 0.9,
          });
        } else {
          ornaments.push({
            kind: 'plaque', jointY, x: tx + nx * 25.1, y: jointY - 4.2, z: tz + nz * 25.1,
            rotY: r4(Math.atan2(nx, nz)), w: 6.4, h: 6.4, t: 0.7,
          });
        }
      }
    }
    tower = { x: tx, z: tz, podium, podiumParts, ornaments, tiers, top, spire: { y0: top.y0 + top.h, h: 508 - (top.y0 + top.h), w: 2.4 }, totalHeight: 508 };
  }
  // Issue #217 repair pass: the frontage pull (#185) and the facing
  // pass (#386) move and re-cut lot rects without knowing about
  // shape bands. Re-derive every band's world quad from its lot's
  // FINAL rect and keep it only if it still abuts that rect, still
  // passes the band gauntlet, collides with no other lot rect (the
  // area rule below) and overlaps no other surviving band. Anything
  // else is dropped here — the plan that leaves this function never
  // carries a floating, piercing or colliding band.
  {
    const shrinkQuad = (quad, cx, cz, k) => quad.map(([px, pz]) => [cx + (px - cx) * k, cz + (pz - cz) * k]);
    const grid = new Map();
    const gkey = (gx, gz) => gx * 100003 + gz;
    lots.forEach((lot, li) => {
      const reach = 48; // a band reaches at most one cell past its lot
      const gx0 = Math.floor((lot.x - lot.w / 2 - reach) / GRID_CELL), gx1 = Math.floor((lot.x + lot.w / 2 + reach) / GRID_CELL);
      const gz0 = Math.floor((lot.z - lot.d / 2 - reach) / GRID_CELL), gz1 = Math.floor((lot.z + lot.d / 2 + reach) / GRID_CELL);
      for (let gx = gx0; gx <= gx1; gx++) for (let gz = gz0; gz <= gz1; gz++) {
        const k = gkey(gx, gz);
        let bucket = grid.get(k);
        if (!bucket) grid.set(k, bucket = []);
        bucket.push(li);
      }
    });
    const keptBands = []; // { quad, cx, cz, sw, sd } world geometry of surviving bands
    const bandGrid = new Map(); // grid cell -> keptBands indices, by quad AABB
    const bandCells = (quad) => {
      let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
      for (const [px, pz] of quad) {
        if (px < minX) minX = px;
        if (px > maxX) maxX = px;
        if (pz < minZ) minZ = pz;
        if (pz > maxZ) maxZ = pz;
      }
      const cells = [];
      for (let gx = Math.floor(minX / GRID_CELL); gx <= Math.floor(maxX / GRID_CELL); gx++)
        for (let gz = Math.floor(minZ / GRID_CELL); gz <= Math.floor(maxZ / GRID_CELL); gz++) cells.push(gkey(gx, gz));
      return cells;
    };
    for (let li = 0; li < lots.length; li++) {
      const lot = lots[li];
      if (!Array.isArray(lot.shape) || !lot.shape.length) continue;
      const rot = lot.rot || 0, cR = Math.cos(rot), sR = Math.sin(rot);
      const ownQuad = lotCorners(lot.x, lot.z, lot.w, lot.d, cR, sR);
      const kept = [];
      for (const [u0, v0, u1, v1] of lot.shape) {
        const ou = (u0 + u1) / 2, ov = (v0 + v1) / 2, sw = u1 - u0, sd = v1 - v0;
        const cx = lot.x + ou * cR - ov * sR, cz = lot.z + ou * sR + ov * cR;
        const quad = lotCorners(cx, cz, sw, sd, cR, sR);
        let ok = bandClear(cx, cz, sw, sd, cR, sR, lot.h, null);
        // Abuts its own rect: no interior overlap at 0.06 shrink,
        // but contact at 0.06 grow.
        if (ok && quadsIntersect(shrinkQuad(quad, cx, cz, Math.max(0.1, (Math.min(sw, sd) - 0.12) / Math.min(sw, sd))), ownQuad)) ok = false;
        if (ok && !quadsIntersect(shrinkQuad(quad, cx, cz, (Math.min(sw, sd) + 0.12) / Math.min(sw, sd)), ownQuad)) ok = false;
        if (ok) {
          const seen = new Set();
          let qMinX = Infinity, qMaxX = -Infinity, qMinZ = Infinity, qMaxZ = -Infinity;
          for (const [px, pz] of quad) {
            if (px < qMinX) qMinX = px;
            if (px > qMaxX) qMaxX = px;
            if (pz < qMinZ) qMinZ = pz;
            if (pz > qMaxZ) qMaxZ = pz;
          }
          const gx0 = Math.floor((qMinX - 2) / GRID_CELL), gx1 = Math.floor((qMaxX + 2) / GRID_CELL);
          const gz0 = Math.floor((qMinZ - 2) / GRID_CELL), gz1 = Math.floor((qMaxZ + 2) / GRID_CELL);
          // Lot collision: an AREA rule, not a touch rule. Blocks
          // are planned independently over their inset bboxes, so
          // the shipped plan's own rects already overlap across
          // block boundaries (measured up to ~189 m2 in one Xinyi
          // sandbox district on the pristine plan); a zero-tolerance
          // rule would strip most diagonal-district bands for
          // hairline touches the base fabric exhibits at 100x the
          // scale. Roads keep zero tolerance (the gauntlet above);
          // a band dies to another lot only on a real collision.
          outer: for (let gx = gx0; gx <= gx1; gx++) for (let gz = gz0; gz <= gz1; gz++) {
            const bucket = grid.get(gkey(gx, gz));
            if (!bucket) continue;
            for (const oi of bucket) {
              if (oi === li || seen.has(oi)) continue;
              seen.add(oi);
              const o = lots[oi];
              const oQuad = lotCorners(o.x, o.z, o.w, o.d, Math.cos(o.rot || 0), Math.sin(o.rot || 0));
              if (quadOverlapArea(quad, oQuad) > SHAPE_LOT_OVERLAP_MAX_M2) { ok = false; break outer; }
            }
          }
        }
        if (ok) {
          const seenB = new Set();
          for (const k of bandCells(quad)) {
            const bucket = bandGrid.get(k);
            if (!bucket) continue;
            for (const bi2 of bucket) {
              if (seenB.has(bi2)) continue;
              seenB.add(bi2);
              if (quadsIntersect(shrinkQuad(quad, cx, cz, Math.max(0.1, (Math.min(sw, sd) - 0.04) / Math.min(sw, sd))), keptBands[bi2].quad)) { ok = false; break; }
            }
            if (!ok) break;
          }
        }
        if (ok) {
          kept.push([u0, v0, u1, v1]);
          keptBands.push({ quad, cx, cz, sw, sd });
          const idx = keptBands.length - 1;
          for (const k of bandCells(quad)) {
            let bucket = bandGrid.get(k);
            if (!bucket) bandGrid.set(k, bucket = []);
            bucket.push(idx);
          }
        } else {
          stats.shapeBandsDroppedRepair++;
        }
      }
      if (kept.length) lot.shape = kept;
      else delete lot.shape;
    }
    stats.shapeLots = lots.reduce((n, l) => n + (Array.isArray(l.shape) && l.shape.length ? 1 : 0), 0);
  }
  return { lots, tower, landmarkTowers, siteStructures, stats, schools: schoolPlan.report };
}

// Issue #136: the office cores — the districts where curtain glass
// is the REAL fabric, so facadeMatFor's glass rules keep applying
// there. Two zones, both simple map facts: the Xinyi planning
// district as its real rectangle (Keelung Rd to Songren Rd, Zhongxiao
// E. Rd to Zhuangjing Rd — a 650 m ring around Taipei 101 was tried
// first and bulged south across Zhuangjing Rd into the Wuxing St
// housing apron, which is exactly the Xiangshan-frame monoculture
// the reality audit flagged), and the station-front band, 700 m
// around Taipei Main Station (Shin Kong, Asiaworld, the 館前/忠孝西路
// office stock). Exported so the taipei suite can pin the boundary.
const [STATION_FRONT_X, STATION_FRONT_Z] = latLonToTile(25.0478, 121.5170, [25.0330, 121.5650]);
// The Xinyi planning district rectangle on its own: issue #142
// scopes its white-tower revision to the district alone, NOT to
// the station-front band — officeCoreFor below is the union of
// the two, and the #136 hold survives in the station half.
export function xinyiDistrictFor(lot) {
  return lot.x >= -450 && lot.x <= 1000 && lot.z >= -1000 && lot.z <= 170;
}
export function officeCoreFor(lot) {
  if (xinyiDistrictFor(lot)) return true; // Xinyi planning district
  return Math.hypot(lot.x - STATION_FRONT_X, lot.z - STATION_FRONT_Z) < 700; // station front
}

// Facade material for a planned lot, as an index into upstream
// buildings.js's facade families (0-2 masonry pre-war/brick/brownstone,
// 3-5 curtain-wall glass, 6-9 the Taiwan types — issue #17).
// Deterministic from the lot's position, like everything else in the
// plan: the Xinyi-core towers go glass, boulevard mid-rises mix glass
// and masonry, and the residential fabric below 40 m is mostly the
// Taiwan types — the tile shophouses, arcades, walk-up slabs and
// pebble-dash mid-rises of the real streets. The four Taiwan types
// (6 tile shophouse, 7 arcade shophouse, 8 walk-up slab, 9 pebble-dash
// mid-rise) take a large share of the lots the pre-#17 rules put on
// MASONRY in the 6–40 m bands where Taipei's classic mixed-use blocks
// live — 72% of the masonry pool at 15–22 m, 75% at 22–40 m, and the
// same 72% down through the low-rise bands (issue #17 slice 2: the
// 12–15 m walk-ups and the sub-12 m shophouse rows are the tile
// fabric of the user's Dihua St / walk-up references, not brick) —
// split between the types by height-plausibility weights (see
// taiwanTypeFor). Below 6 m lots stay masonry: a one-storey lot is a
// shed, not a shophouse. The glass rolls in every band are evaluated
// first with the exact pre-#17 formulas, so the glass families'
// counts are untouched; above 40 m nothing changes at all.
// The 2026-11-22 slice of #17 raises that Taiwan share to 90%
// (TAIWAN_POOL_SHARE, below) and brings the sub-6 m lots into the
// same split — the two sentences above are the pre-slice state.
//
// Issue #136 re-draws the two tall bands around the office cores (see
// officeCoreFor): the #128 real-height join put true heights on the
// plan, and facadeMatFor's height rules then made every tall lot glass
// (7,988 of 34,645 lots) — dark glass canyons where real Taipei's tall
// RESIDENTIAL stock is tile/concrete in red/pink/white/beige. Inside
// the cores the rules below are the pre-#136 ones verbatim (Xinyi
// stays a glass district — until issue #142, see below); outside
// them, lots of 40 m or more wear
// the Taiwan tile types (tallTaiwanTypeFor) with only a small glass
// accent, and the 22–40 m glass share drops from a half to a fifth.
// Issue #142 revises the Xinyi half of that core rule afterwards:
// see xinyiGlassOrLight below.
// Issue #256: the newer-apartment spawn rule, measured from the plan
// (see apartments256-evidence/measure256*.mjs): tall lots are the
// fine-grain plan's scarcest stock (2,400 lots at 40 m+ outside the
// office cores, median narrow side 13.3 m), and only 50 of them span
// 24 m both ways — a twin-slab complex needs a whole wide lot, so
// the rule keys on height + a minimum narrow side, not on area:
//   h >= 40, outside every office core (the #136 tall-Taiwan test
//   forbids new Taiwan families inside a core), min(w, d) >= 14 m.
// Of the eligible lots a seeded 30% become the modern slab (10) and
// 25% the neoclassical stone tower (11); the rest keep the existing
// tall-Taiwan pick, and the 12% glass accent roll above is evaluated
// first with the exact pre-#256 formula, so glass counts are
// untouched. Deterministic from the lot's position hash, like every
// other facade rule — the frontage-pull guard probes it at seven
// heights and the choice is height-regime independent.
export const NEWER_APARTMENT_MIN_DIM = 14;
const NEWER_APARTMENT_SHARE_A = 0.30;
const NEWER_APARTMENT_SHARE_B = 0.25;
export function newerApartmentKind(lot, seed) {
  if (Math.min(lot.w, lot.d) < NEWER_APARTMENT_MIN_DIM) return 0;
  const u = hash01(seed ^ 0x2560);
  if (u < NEWER_APARTMENT_SHARE_A) return 10;
  if (u < NEWER_APARTMENT_SHARE_A + NEWER_APARTMENT_SHARE_B) return 11;
  return 0;
}

// Issue #108: the high-rise residential roll — a seeded share of the
// tall-Taiwan remainder (40–75 m, outside the office cores, after the
// 12% glass accent and the #256 newer-apartment roll) becomes family
// 12, the 電梯大樓 tile slab. Capped at 75 m: above that the lots are
// office-scale even outside the cores and keep the tall-Taiwan pick.
// Guard-wrapped at the call site (see facadeMatFor): the pull/facing
// guards judge landings by the pre-#108 family, exactly the #256
// precedent, so the new type moves no lot.
export const HIGH_RISE_TAIWAN_SHARE = 0.40;
export const HIGH_RISE_TAIWAN_MIN_H = 40;
export const HIGH_RISE_TAIWAN_MAX_H = 75;
export function highRiseTaiwanKind(lot, seed) {
  if (lot.h < HIGH_RISE_TAIWAN_MIN_H || lot.h >= HIGH_RISE_TAIWAN_MAX_H) return 0;
  return hash01(seed ^ 0x1081) < HIGH_RISE_TAIWAN_SHARE ? 12 : 0;
}

// Issue #108: the 二丁掛 strip-tile roll — a seeded share of the
// Taiwan-set lots in the 9–30 m mid-rise band becomes family 13.
// Applied after the taiwanTypeFor pick (see taiwanPickWithStrip), so
// it subdivides the Taiwan pool instead of re-rolling the glass or
// masonry shares — glass and masonry counts are untouched.
export const STRIP_TILE_SHARE = 0.12;
export const STRIP_TILE_MIN_H = 9;
export const STRIP_TILE_MAX_H = 30;
export function stripTileKind(lot, seed) {
  if (lot.h < STRIP_TILE_MIN_H || lot.h >= STRIP_TILE_MAX_H) return 0;
  return hash01(seed ^ 0x1080) < STRIP_TILE_SHARE ? 13 : 0;
}

// Issue #108: the Taiwan pick with the strip-tile roll. In guard mode
// the roll is skipped and the pre-#108 family is returned, so the
// pull/facing guard probes (which compare facadeMatFor across heights)
// see exactly the old assignment and no lot re-seats. In normal mode
// the roll applies at the final position, like #256's newer apartments.
function taiwanPickWithStrip(lot, seed, opts) {
  const base = taiwanTypeFor(lot, seed);
  if (!opts?.guard) {
    const strip = stripTileKind(lot, seed);
    if (strip) return strip;
  }
  return base;
}

// Issue #17 (2026-11-22 slice): the Taiwan share of the masonry
// pool. Slices 1-2 (PR #54 / PR #296) planted the Taiwan types at
// 72-75% of the pool, which still left the imported red-brick
// masonry families on 20,295 of 76,253 lots (26.6%) — one building
// in four, in every low/mid band, which reads as a default rather
// than the rare accent the issue asks for. Real Taipei plan-lot
// brick is a few percent: the stock is concrete and small-tile in
// white / cream / beige / weathered grey (see the reference photos
// in taiwanlook17-evidence/refs). The share rises to 90%: brick
// survives at ~10% of the pool, and the sub-6 m lots — 100%
// masonry until now — join the same split wearing the two
// shophouse types (see lowTaiwanPick). Guard mode never consults
// this share: the guard paths keep the pre-slice expressions
// verbatim (the ternary thresholds in the 15-40 m bands, the
// [0,1,2] rolls at and below 15 m), so the pull/facing searches
// behave exactly as before and the plan stays byte-identical.
export const TAIWAN_POOL_SHARE = 0.9;

export function facadeMatFor(lot, opts) {
  const seed = (Math.imul(Math.round(lot.x * 10), 73856093) ^ Math.imul(Math.round(lot.z * 10), 19349663) ^ 0x101) | 0;
  const r = hash01(seed);
  const core = officeCoreFor(lot);
  if (lot.h >= 40) {
    if (core) return xinyiGlassOrLight(lot, seed, [3, 4, 5][Math.floor(r * 3) % 3]);
    if (r < 0.12) { const u = r / 0.12; return [3, 4, 5][Math.floor(u * 3) % 3]; } // glass accent: the curtain-wall 豪宅 minority
    // Issue #256: opts.guard is the frontage-pull guard below — it
    // compares the PRE-#256 family so a pull landing is judged exactly
    // as before and #256 moves no lot: the new types are a post-pull
    // assignment in taipeiCityBlocksOptions, keyed on the final
    // position. Without the guard the pull search would re-roll
    // 800 landings city-wide (measured) for a hash difference that
    // is not a band crossing.
    if (!opts?.guard) {
      const newer = newerApartmentKind(lot, seed);
      if (newer) return newer;
    }
    // Issue #108: the high-rise residential roll — guard-wrapped like
    // the newer roll above, so the pull/facing guards judge landings
    // by the pre-#108 family and the new type moves no lot.
    if (!opts?.guard) {
      const high = highRiseTaiwanKind(lot, seed);
      if (high) return high;
    }
    return tallTaiwanTypeFor(lot, seed);
  }
  if (lot.h >= 22) {
    if (core) {
      if (r < 0.5) return xinyiGlassOrLight(lot, seed, [3, 4, 5][Math.floor(r * 6) % 3]); // glass half (issue #142 may trade tall Xinyi glass for light)
      const u = (r - 0.5) * 2; // masonry half, rescaled to 0..1
      // Guard mode keeps the pre-2026-11-22 share (0.75) verbatim.
      if (u < (opts?.guard ? 0.75 : TAIWAN_POOL_SHARE)) return taiwanPickWithStrip(lot, seed, opts);
      const v = opts?.guard ? (u - 0.75) * 4 : (u - TAIWAN_POOL_SHARE) / (1 - TAIWAN_POOL_SHARE);
      return [0, 1][Math.floor(v * 2) % 2];
    }
    if (r < 0.2) { const u = r / 0.2; return [3, 4, 5][Math.floor(u * 6) % 3]; } // glass fifth: district offices/hotels
    const u = (r - 0.2) / 0.8; // remainder, rescaled to 0..1
    // Guard mode keeps the pre-2026-11-22 share (0.75) verbatim.
    if (u < (opts?.guard ? 0.75 : TAIWAN_POOL_SHARE)) return taiwanPickWithStrip(lot, seed, opts);
    const v = opts?.guard ? (u - 0.75) * 4 : (u - TAIWAN_POOL_SHARE) / (1 - TAIWAN_POOL_SHARE);
    return [0, 1][Math.floor(v * 2) % 2];
  }
  if (lot.h >= 15) {
    if (r < 0.1) return 3; // glass accent, unchanged
    const u = (r - 0.1) / 0.9; // masonry pool, rescaled to 0..1
    // Guard mode keeps the pre-2026-11-22 share (0.72) verbatim.
    if (u < (opts?.guard ? 0.72 : TAIWAN_POOL_SHARE)) return taiwanPickWithStrip(lot, seed, opts);
    const v = opts?.guard ? (u - 0.72) / 0.28 : (u - TAIWAN_POOL_SHARE) / (1 - TAIWAN_POOL_SHARE);
    return [0, 1, 2][Math.floor(v * 3) % 3];
  }
  // Issue #17 slice 2: the low-rise bands join the Taiwan set — the
  // 12–15 m walk-ups keep their 10% glass accent, and the masonry
  // remainder below 15 m takes the Taiwan types at the same 72%
  // share the 15–22 m band uses, leaving brick as the rare accent
  // the issue asks for. Below 12 m there is no glass roll: real
  // low-rise Taipei is not curtain wall.
  // Guard mode: judge landings by the PRE-slice-2 family — the
  // low-band Taiwan roll below would otherwise re-roll the
  // pull/facing guards' candidate search (measured 2,201 lots
  // re-seated, up to ~27 m, when the guards judged by the new
  // rules) for a hash difference that is not a band crossing. The
  // new types are a post-pull assignment in
  // taipeiCityBlocksOptions, keyed on the final position — exactly
  // the #256 guard precedent. Guard mode reproduces the old
  // expressions verbatim, so the plan stays byte-identical.
  if (lot.h >= 12) {
    if (r < 0.1) return 3; // glass accent, unchanged
    if (opts?.guard) return [0, 1, 2][Math.floor(r * 3) % 3];
    const u = (r - 0.1) / 0.9; // masonry pool, rescaled to 0..1
    if (u < TAIWAN_POOL_SHARE) return taiwanPickWithStrip(lot, seed, opts);
    const v = (u - TAIWAN_POOL_SHARE) / (1 - TAIWAN_POOL_SHARE);
    return [0, 1, 2][Math.floor(v * 3) % 3];
  }
  if (lot.h >= 6) {
    if (opts?.guard) return [0, 1, 2][Math.floor(r * 3) % 3];
    if (r < TAIWAN_POOL_SHARE) return taiwanPickWithStrip(lot, seed, opts);
    const v = (r - TAIWAN_POOL_SHARE) / (1 - TAIWAN_POOL_SHARE);
    return [0, 1, 2][Math.floor(v * 3) % 3];
  }
  // Issue #17 (2026-11-22 slice): the sub-6 m lots join the
  // rebalance — guard mode keeps the all-masonry roll verbatim
  // (the searches never probe below 6 m, but the invariant is
  // kept exact); normal mode wears the shophouse pick at the
  // same 90% share, brick as the same 10% accent.
  if (opts?.guard) return [0, 1, 2][Math.floor(r * 3) % 3];
  if (r < TAIWAN_POOL_SHARE) return lowTaiwanPick(lot, seed);
  const v = (r - TAIWAN_POOL_SHARE) / (1 - TAIWAN_POOL_SHARE);
  return [0, 1, 2][Math.floor(v * 3) % 3];
}

// Issue #142: the user, looking at the #136 result, asked for MORE
// WHITE tall buildings in Xinyi — the one district #136 held glass
// exactly. Reality backs a mix there: the planning district pairs
// its dark curtain-glass landmarks (Taipei 101, Nan Shan — registry
// structures, not plan lots, so this rule can never touch them)
// with many light stone/white towers — the residential slabs south
// of Zhuangjing Rd and the pale office slabs along Keelung Rd and
// Songgao Rd. So inside the district rectangle ONLY, a tall glass
// lot (>= 30 m) trades its glass for a white/light Taiwan family on
// a seeded coin flip: XINYI_WHITE_SHARE of them convert. At 0.5 the
// >= 40 m band goes from 100% glass to about half, and the district
// keeps a real dark-glass minority — it still carries far more
// glass than anywhere else in the tile, so it keeps reading as the
// office core, just no longer as a dark monoculture. Deterministic
// from the lot's own seed, like every other facade rule: the same
// lot converts (or not) on every build. The station-front band is
// NOT in scope — its lots fail the xinyiDistrictFor test and keep
// the #136 hold verbatim, as does every lot under 30 m.
const XINYI_WHITE_SHARE = 0.5;
function xinyiGlassOrLight(lot, seed, glassMat) {
  if (lot.h < 30 || !xinyiDistrictFor(lot)) return glassMat;
  if (hash01(seed ^ 0x1420) >= XINYI_WHITE_SHARE) return glassMat;
  return xinyiLightTypeFor(lot, seed);
}

// The light pick for a converted Xinyi tower: the white/cream tile
// shophouse (6 — its palette is four warm whites and creams) and
// the pebble-dash (9 — four pale stone greys, the light-stone slab
// read) split the conversions evenly; the walk-up slab (8) takes a
// minority share — its palette carries the warm white 0xe6dcc9
// beside the beige anchor, and the district's south strip is
// residential slabs in reality. Family 7 stays out: the arcade
// colonnade is a street-wall ground floor, not a tower language.
function xinyiLightTypeFor(lot, seed) {
  const weights = [[6, 3.0], [9, 3.0], [8, 1.5]];
  const total = weights.reduce((s, [, w]) => s + w, 0);
  let pick = hash01(seed ^ 0x1421) * total;
  for (const [mat, w] of weights) {
    if (pick < w) return mat;
    pick -= w;
  }
  return 6;
}

// The tall-residential pick (issue #136): a lot of 40 m or more
// outside the office cores wears a Taiwan tile type — Taipei's real
// residential towers are tile/concrete slabs, not curtain glass. The
// walk-up slab (8) carries the largest share (its dense tile grid,
// balconies and grilles ARE the 電梯大樓 read), the tile shophouse (6)
// and pebble-dash (9) split the rest. The arcade type (7) is not in
// this pick: its colonnade is a street-wall ground floor, not a tower
// language, so it keeps its under-36 m cap in taiwanTypeFor.
function tallTaiwanTypeFor(lot, seed) {
  const weights = [[8, 3.4], [6, 2.2], [9, 2.2]];
  const total = weights.reduce((s, [, w]) => s + w, 0);
  let pick = hash01(seed ^ 0x1360) * total;
  for (const [mat, w] of weights) {
    if (pick < w) return mat;
    pick -= w;
  }
  return 8;
}

// Issue #17 (2026-11-22 slice): the sub-6 m pick. A one-storey
// lot is a small shop or workshop, not a walk-up slab: only the
// two shophouse types apply — the tile shophouse (6) and the
// arcade shophouse (7, which keeps its flat facade when the lot
// is under 11 m in either dimension; see taipeiArcadeParts).
// Same seed hash as taiwanTypeFor, split evenly, so the pick is
// a position property like every other facade rule.
function lowTaiwanPick(lot, seed) {
  return hash01(seed ^ 0x9e3779b9) < 0.5 ? 6 : 7;
}

// Which Taiwan type a Taiwan-set lot becomes, by height plausibility —
// a second hash of the same seed picks within the weights, and a type's
// weight is zero outside its band, which is what caps each type:
//   6 tile shophouse  6–40 m, weight 3 throughout (issue #17 slice 2
//     lowers the floor 15 → 6: the 2–3 storey tile shophouse rows are
//     the Dihua St reference — shopfront band + tile upper floors)
//   7 arcade shophouse 6–36 m, weight 3 (issue #55 raised the cap from
//     28: the 騎樓 colonnade is a ground-floor treatment, and arcade-
//     fronted blocks of 9–10 storeys stand all over Taipei — the type
//     thins out above that, it does not stop at 8 storeys; slice 2
//     lowers the floor 15 → 6 for the same reason — the colonnade is
//     a ground-floor treatment, and 2-storey arcade rows are the old
//     streets. Lots under 11 m in either dimension keep the flat F7
//     facade: taipeiArcadeParts needs room for the inset core)
//   8 walk-up slab     9–36 m, weight 3 (raised from 30, issue #55: the
//     family's dense beige-tile vocabulary runs on the taller 80s slabs
//     too; the pure stairs-only walk-ups are its low end; slice 2
//     lowers the floor 15 → 9 — a 3-storey tile slab is the low end
//     of that stock, and below 9 m only the shophouse types apply)
//   9 pebble-dash      9–40 m, weight 2.2 (洗石子 runs from 5-storey
//     walk-ups to mid-rises, but is the least common of the four;
//     slice 2 lowers the floor 15 → 9, same low end as the slab)
// All caps stay under 40 m on purpose: this pick serves the classic
// mixed-use bands only. Above 40 m facadeMatFor's own rules decide —
// glass inside the office cores, tallTaiwanTypeFor outside them
// (issue #136) — and neither path consults these weights, so the
// counts this function produces in its bands are exactly what they
// were (see the taiwan test).
function taiwanTypeFor(lot, seed) {
  const h = lot.h;
  const weights = [
    [6, h >= 6 && h < 40 ? 3 : 0],
    [7, h >= 6 && h < 36 ? 3 : 0],
    [8, h >= 9 && h < 36 ? 3 : 0],
    [9, h >= 9 && h < 40 ? 2.2 : 0],
  ];
  const total = weights.reduce((s, [, w]) => s + w, 0);
  let pick = hash01(seed ^ 0x9e3779b9) * total;
  for (const [mat, w] of weights) {
    if (pick < w) return mat;
    pick -= w;
  }
  return 6;
}

// Rooftop-gear clamp (issue #17): upstream's commit() sizes bulkhead/HVAC
// units from a Manhattan range (up to ~65% of the roof's width across on
// big boxes, tall on small ones) and can drop a cedar water tower on any
// non-mech roof. On narrow Taipei lots that produced rooftop boxes wider
// than the building and HVAC fan wells stretched into ellipses (the unit
// boxes are scaled non-uniformly per roof, so an over-wide unit means an
// elliptical fan). Taipei policy, applied by js/buildings.js's lot mode
// right after each commit: no cedar water towers (wrong vocabulary for
// Taipei — issue #56: a sparse share of roofs gets a stainless tank
// and/or a 鐵皮屋 addition instead, see taipeiRooftopAdditions), and
// every unit must fit INSIDE the lot rect with margin —
// shrunk toward square (aspect ≤ 1.3, so fan wells stay near-circular),
// capped at 4.2 m across and 3.0 m tall, and dropped when the roof is too
// small to hold a unit honestly (smaller dimension < 3.6 m, or the shrunk
// unit would fall under 1.8 m). Pure data — unit-tested.
// The 2026-11-22 slice of #17 adds the lot-relative cap the flat
// caps miss: a 4.2 m unit is modest on a 20 m roof but half the
// building on an 8 m one (the rendered census over the east
// cluster slice measured units up to 51.8% of their roof's narrow
// dimension). A unit now also spans at most TAIPEI_GEAR_REL_CAP of
// the roof's narrow dimension in either direction; the aspect and
// drop rules then apply as before, so a roof too narrow for an
// honest unit at that share simply carries none.
export const TAIPEI_GEAR_REL_CAP = 0.45;
export function clampTaipeiRooftopGear(gear, lot) {
  const roofW = lot.x1 - lot.x0;
  const roofD = lot.z1 - lot.z0;
  const roofMin = Math.min(roofW, roofD);
  const units = [];
  if (roofMin >= 3.6) {
    for (const u of gear.hvacUnits || []) {
      let w = Math.min(u.w, roofW - 1.0, 4.2, roofMin * TAIPEI_GEAR_REL_CAP);
      let d = Math.min(u.d, roofD - 1.0, 4.2, roofMin * TAIPEI_GEAR_REL_CAP);
      if (w < 1.8 || d < 1.8) continue;
      if (w > d * 1.3) w = d * 1.3;
      if (d > w * 1.3) d = w * 1.3;
      const xLo = lot.x0 + w / 2 + 0.25, xHi = lot.x1 - w / 2 - 0.25;
      const zLo = lot.z0 + d / 2 + 0.25, zHi = lot.z1 - d / 2 - 0.25;
      if (xHi < xLo || zHi < zLo) continue;
      units.push({
        ...u,
        w, d,
        h: Math.min(u.h, 3.0),
        x: Math.min(Math.max(u.x, xLo), xHi),
        z: Math.min(Math.max(u.z, zLo), zHi),
      });
    }
  }
  const adds = taipeiRooftopAdditions(gear, lot, units);
  // Issue #100: a full-roof 鐵皮屋 is built over the roof plane — the
  // roof's clamped HVAC units are displaced, not dodged: they stood
  // where the addition now stands.
  // Issue #241: AC is sparse — keep the roof's units only on a seeded
  // per-lot roll (~1 in 3 roofs). The roll runs AFTER the additions
  // above on purpose: taipeiRooftopAdditions places tanks around the
  // FULL unit list, so rolling here leaves every tank/hut placement
  // exactly where it was, and surviving units keep their exact
  // clamped position/size (no reshuffle). Fresh salt (0xac01), so
  // the draw is independent of the hut/tank draws (seed 0x7a11).
  let hvacUnits = adds.huts.length ? [] : units;
  if (hvacUnits.length) {
    const acSeed = lotPolicySeed(lot, 0xac01);
    if (hash01(acSeed ^ 0xac11) >= TAIPEI_AC_RATE) hvacUnits = [];
  }
  return { waterTowers: adds.tanks, hvacUnits, rooftopAdds: adds.huts };
}

// --- Issue #56 rooftop furniture: stainless tanks & 鐵皮屋 additions ---
// Taipei's roofs (see the user's rooftop photo): most carry a squat
// stainless-steel water tank (不鏽鋼水塔, a ~2 m cylinder), and a
// minority of the low/mid walk-ups carry a 鐵皮屋 — an informal sheet-
// metal room with a single-pitch sheet roof, weathered red or green
// (occasionally grey-blue or rust-brown). Both are SPARSE on purpose
// ("not all of them otherwise it look weird"): a 14% tank roll and a
// 12% hut roll over the eligible lots, deterministic by lot hash, off
// for glass towers (families 3–5) and off for lots whose plan carries
// no mat/h (defensive — the synthetic lots in the unit tests).
// Placement: the tank picks from a 3×3 grid of candidate spots,
// hash-rotated — first spot that fits inside the roof clear of the
// clamped HVAC units wins. The hut is different (issue #100): it spans
// the host's ENTIRE roof, so it neither picks a spot nor dodges the
// furniture — it displaces it (the clamp drops the roof's HVAC units,
// and the tank roll is skipped on hut lots; see below).
// Issue #208: the hut record also carries a seeded detail vocabulary
// (roof form, patched sheet panels, a roof bump) — see the hut block.
export const TAIPEI_TANK_RATE = 0.14;
export const TAIPEI_HUT_RATE = 0.12;
// Issue #241: rooftop AC units are sparse on purpose, like the tanks
// and huts — the commit step gives every fitting roof exactly one
// HVAC box, which read as a grey box on essentially every roof. The
// clamp keeps a roof's units only on a seeded per-lot roll, so about
// one roof in three shows AC. The roll is drawn AFTER the rooftop
// additions (see clampTaipeiRooftopGear) so tank/hut placement —
// which reads the full unit list — never reshuffles.
export const TAIPEI_AC_RATE = 1 / 3;
// Issue #208: the palette grows from four to six — the original
// weathered red / green / grey-blue / rust plus a galvanized
// grey-green and a weathered off-white, the two other staples of
// the real roofscape. (The renderer's hutPalette in js/buildings.js
// mirrors this list; the hut's colorIdx is drawn modulo its length.)
export const TAIPEI_HUT_COLORS = [0x9e3d34, 0x4a6b52, 0x7d8894, 0x8a4a3a, 0x8fa08f, 0xcac2ae];
const TANK_RADIUS = 1.0;
// Issue #100: cap the hut sheet's centre-to-edge rise (half its total
// drop) — over a wide host the raw hash pitch would stand the sheet's
// high edge ~5 m above its centre.
const HUT_MAX_RISE = 2.2;

function lotPolicySeed(lot, salt) {
  return (Math.imul(Math.round(lot.x0 * 10), 73856093)
    ^ Math.imul(Math.round(lot.z0 * 10), 19349663)
    ^ Math.imul(Math.round(lot.x1 * 10), 83492791)
    ^ salt) >>> 0;
}

function roofSpotOrder(lot, seed) {
  const w = lot.x1 - lot.x0, d = lot.z1 - lot.z0;
  const spots = [];
  for (const fx of [0.22, 0.5, 0.78]) for (const fz of [0.22, 0.5, 0.78]) {
    spots.push({ x: lot.x0 + fx * w, z: lot.z0 + fz * d });
  }
  const rot = Math.floor(hash01(seed ^ 0x5eed) * spots.length) % spots.length;
  return spots.slice(rot).concat(spots.slice(0, rot));
}

function gearRectsOverlap(a, b, pad) {
  return a.x0 - pad < b.x1 && a.x1 + pad > b.x0 && a.z0 - pad < b.z1 && a.z1 + pad > b.z0;
}

export function taipeiRooftopAdditions(gear, lot, units) {
  const none = { tanks: [], huts: [] };
  if (!lot || typeof lot.mat !== 'number' || typeof lot.h !== 'number') return none;
  if (lot.mat >= 3 && lot.mat <= 5) return none; // glass towers: no furniture
  const roofY = typeof gear.maxH === 'number' ? gear.maxH : lot.h;
  const w = lot.x1 - lot.x0, d = lot.z1 - lot.z0;
  const seed = lotPolicySeed(lot, 0x7a11);
  const occupied = (units || []).map((u) => ({
    x0: u.x - u.w / 2, x1: u.x + u.w / 2, z0: u.z - u.d / 2, z1: u.z + u.d / 2,
  }));
  const spots = roofSpotOrder(lot, seed);
  const fits = (r, pad) => r.x0 >= lot.x0 + 0.4 && r.x1 <= lot.x1 - 0.4
    && r.z0 >= lot.z0 + 0.4 && r.z1 <= lot.z1 - 0.4
    && !occupied.some((o) => gearRectsOverlap(r, o, pad));
  const huts = [];
  // 鐵皮屋： low/mid lots only (9–27 m — the walk-up and small-slab roofs
  // in the photo), roofs at least 8 m in both dimensions.
  // Issue #100: the addition spans the host's ENTIRE roof — the classic
  // full-roof 鐵皮屋 — centred on the roof and inset 0.4 m (the margin
  // `fits` uses for roof furniture), so it never overhangs the walls.
  // Same eligibility and the same 12% roll as the #56 patch hut, so the
  // SAME lots are selected; only the geometry grows. The sheet keeps
  // its hash pitch, capped so its centre-to-edge rise (half the total
  // drop) stays under HUT_MAX_RISE.
  if (lot.h >= 9 && lot.h <= 27 && Math.min(w, d) >= 8 && hash01(seed ^ 0x1117) < TAIPEI_HUT_RATE) {
    const hw = w - 0.8, hd = d - 0.8;
    const axis = hash01(seed ^ 0x4447) < 0.5 ? 'z' : 'x';
    const along = axis === 'z' ? hd : hw;
    const pitch = Math.min(
      0.16 + hash01(seed ^ 0x3337) * 0.08,
      Math.atan((2 * HUT_MAX_RISE) / along));
    const colorIdx = Math.floor(hash01(seed ^ 0x6667) * TAIPEI_HUT_COLORS.length) % TAIPEI_HUT_COLORS.length;
    const hut = {
      x: lot.x0 + w / 2, y: roofY, z: lot.z0 + d / 2, w: hw, d: hd,
      h: 2.5 + hash01(seed ^ 0x2227) * 0.6,
      pitch,
      axis,
      dir: hash01(seed ^ 0x5557) < 0.5 ? -1 : 1,
      colorIdx,
      // Issue #208 detail vocabulary — all drawn from FRESH salts,
      // so which lots carry a hut, their pitch/axis/dir/height and
      // the tank roll are exactly the pre-#208 selection; only the
      // garnish is new. Form: about a third of huts are gable-roofed
      // （雙斜） instead of the single-pitch lean-to sheet （單斜）.
      form: hash01(seed ^ 0x8887) < 0.35 ? 'gable' : 'single',
      patches: [],
      bump: null,
    };
    // Patched panels: ~58% of huts carry one or two replacement
    // sheets on the roof slope, in a contrasting palette tone
    // (rust / galvanized / off-white — never the hut's own colour).
    const patchRoll = hash01(seed ^ 0x9997);
    const patchCount = patchRoll < 0.28 ? 2 : patchRoll < 0.58 ? 1 : 0;
    for (let i = 0; i < patchCount; i++) {
      const ps = (seed ^ (0xaa07 + i * 0x1f3b)) >>> 0;
      let tone = [3, 4, 5][Math.floor(hash01(ps ^ 0x101) * 3) % 3];
      if (tone === colorIdx) tone = (tone + 1) % TAIPEI_HUT_COLORS.length;
      hut.patches.push({
        u: 0.2 + hash01(ps ^ 0x202) * 0.6,        // along the slope, high edge -> low
        v: (hash01(ps ^ 0x303) * 2 - 1) * 0.3,    // across, fraction of the sheet width
        w: 1.2 + hash01(ps ^ 0x404) * 1.6,        // across, metres
        d: 0.9 + hash01(ps ^ 0x505) * 1.1,        // along the slope, metres
        side: hash01(ps ^ 0x606) < 0.5 ? -1 : 1,  // gable: which slope; single: unused
        colorIdx: tone,
      });
    }
    // Roof bump: ~25% of huts carry a small annex box standing on
    // the sheet near the high side (the 加蓋-on-加蓋 stairwell /
    // storage bump of the real roofscape), with its own flat sheet.
    if (hash01(seed ^ 0xbb17) < 0.25) {
      const bs = (seed ^ 0xcc27) >>> 0;
      hut.bump = {
        wFrac: 0.34 + hash01(bs ^ 0x111) * 0.16,  // across, fraction of the hut's across
        dAlong: 2.2 + hash01(bs ^ 0x222) * 1.0,   // along the slope, metres
        h: 1.1 + hash01(bs ^ 0x333) * 0.6,
        colorIdx: hash01(bs ^ 0x444) < 0.5 ? colorIdx : 4, // own colour, or galvanized
      };
    }
    huts.push(hut);
  }
  const tanks = [];
  // Stainless tanks: nearly any non-glass roof of 8–34 m with 5.5 m of
  // room — in the photo they sit on walk-ups and mid slabs alike.
  // Issue #108: the high-rise residential family (12) carries its
  // roof tanks too — the cap runs to 75 m for mat 12 only, same 14%
  // rate, so the tall tile slabs get the stainless-tank roofscape the
  // issue asks for. Skipped on hut lots (issue #100): every spot is
  // under the addition.
  if (huts.length === 0 && lot.h >= 8 && lot.h <= (lot.mat === 12 ? HIGH_RISE_TAIWAN_MAX_H : 34) && Math.min(w, d) >= 5.5 && (lot.narrowShophouse || hash01(seed ^ 0x7777) < TAIPEI_TANK_RATE)) {
    for (const s of spots) {
      const r = { x0: s.x - TANK_RADIUS, x1: s.x + TANK_RADIUS, z0: s.z - TANK_RADIUS, z1: s.z + TANK_RADIUS };
      if (!fits(r, 0.35)) continue;
      tanks.push({ x: s.x, y: roofY, z: s.z });
      occupied.push(r);
      break;
    }
  }
  return { tanks, huts };
}

// --- Issue #55: the F7 騎樓 (arcade) as real geometry -------------------
// Until now F7's "arcade" was a gradient painted on flat shopfront
// glass. taipeiArcadeParts computes the actual massing for an arcade
// lot — pure data, consumed by js/buildings.js's populatePlannedLot:
//   - core:    the ground storey, inset ARCADE_DEPTH on every side, so
//              the ground floor is genuinely recessed （內縮） and the
//              walkway passes under the upper floors, exactly the
//              cross-section in the 營建署 manual the user supplied;
//   - columns: 0.55 m square columns standing at the lot's front edge,
//              holding the upper block — one at each corner plus one at
//              every bay boundary of the F7 facade's own bay grid
//              (cornerPier 0.85 m, bayWidth 2.7 m — the same numbers the
//              F7 material paints with), so the painted piers above and
//              the real columns below land on the same rhythm.
// Orientation: the planner's lots do NOT know a street side — a lot is
// a free-standing cell in a block interior, every side faces a street
// or lane across the 1.2–3 m gap to its neighbours, and every Taiwan
// family already paints its full front treatment (shopfronts, signage
// band, address plate) on all four sides for the same reason. The
// arcade therefore runs the full perimeter: the full length of every
// frontage, which is also how the real corner shophouses read.
// Lots under 11 m in either dimension get no arcade (the inset core
// would drop under ~3.8 m); they keep the flat F7 facade.
export const TAIPEI_ARCADE_DEPTH = 3.6; // = ARCADE_BAND_W in taipei-streetscape.js
const ARCADE_COLUMN = 0.55;
const ARCADE_BAY_W = 2.7;    // mirrors facades[7].windowWidth in js/buildings.js
const ARCADE_PIER = 0.85;    // mirrors facades[7].cornerPier in js/buildings.js

export function taipeiArcadeParts(lot) {
  const w = lot.x1 - lot.x0, d = lot.z1 - lot.z0;
  if (!(w >= 11 && d >= 11)) return null;
  const D = TAIPEI_ARCADE_DEPTH, C = ARCADE_COLUMN;
  const core = { x0: lot.x0 + D, x1: lot.x1 - D, z0: lot.z0 + D, z1: lot.z1 - D };
  // Bay-boundary offsets along a side of the given length, measured
  // from the side's start corner (the facade bay grid is symmetric, so
  // the same offsets serve both directions of a side).
  const bayOffsets = (len) => {
    const pier = Math.min(ARCADE_PIER, len * 0.2);
    const inner = len - pier * 2;
    const bays = Math.max(1, Math.floor(inner / ARCADE_BAY_W + 0.5));
    const bayW = inner / bays;
    const out = [];
    for (let k = 1; k < bays; k++) out.push(pier + k * bayW);
    return out;
  };
  const columns = [];
  const push = (x0, z0) => columns.push({ x0, x1: x0 + C, z0, z1: z0 + C });
  // Corner columns, centred inside the corner so both outer faces are
  // flush with the lot edges.
  push(lot.x0, lot.z0); push(lot.x1 - C, lot.z0); push(lot.x0, lot.z1 - C); push(lot.x1 - C, lot.z1 - C);
  // Bay-boundary columns along each side, flush with that side's edge.
  for (const off of bayOffsets(w)) {
    push(lot.x0 + off - C / 2, lot.z0);
    push(lot.x0 + off - C / 2, lot.z1 - C);
  }
  for (const off of bayOffsets(d)) {
    push(lot.x0, lot.z0 + off - C / 2);
    push(lot.x1 - C, lot.z0 + off - C / 2);
  }
  return { depth: D, core, columns };
}

// --- Issue #390: 3D ground-floor storefronts + narrow 4-floor shophouses ---
// Pure data, consumed by js/buildings.js's populatePlannedLot like the
// arcade parts above. The 3D storefront is the ground storey as a real
// recessed mass (the shop glass sits back from the facade line and the
// upper floors overhang it, like the arcade core); the shop door is a
// shader bay (see facadeCell's shopDoor in js/tsl-materials.js), so the
// adapter carries no door geometry.
//   - taipeiShopsRoll replicates commit's shops roll exactly: the tone is
//     the first mulberry32 output after the per-lot re-seed in
//     populatePlannedLot (seed from the lot's x0/z0), compared against
//     the same probability table as commit's shops option in
//     js/buildings.js. The fresh instance consumes no shared rand(), so
//     commit's tone is untouched. The test pins the table, the seed
//     formula and the storey heights against buildings.js source.
//   - taipeiStorefrontParts returns the recessed ground-storey rect (the
//     lot rect inset STOREFRONT_RECESS_M on each shop face) or null when
//     the lot gets no 3D storefront: no shop roll, no road-facing shop
//     face, an arcade lot (family 7 — the arcade core already recesses
//     the ground floor 3.6 m), a newer-apartment lot (families 10/11 —
//     the podium massing owns the ground floor), or a pre-war/glass
//     family (0–5 — the flat treatment, a follow-up if wanted).
//   - narrowShophouseFor flags the narrow 4-floor shophouse style:
//     families 6/7, exactly 4 floors, min(w, d) <= 10 m, a shop lot
//     with at least one road-facing shop face. Those lots get an awning
//     over each shopfront face (commit step 4b) and a forced rooftop
//     water tank (the gear clamp); balconies and AC are already
//     shader-painted on the tile shophouse material.
export const STOREFRONT_RECESS_M = 0.4;
export const STOREFRONT_RECESS_MATS = [6, 8, 9, 12, 13];
export const NARROW_SHOPHOUSE_MATS = [6, 7];
export const NARROW_SHOPHOUSE_FLOORS = 4;
export const NARROW_SHOPHOUSE_MAX_NARROW_M = 10;
// Storey heights mirrored from js/buildings.js facades[6]/[7]
// (floorHeight 3.35 / 3.45); pinned by tests/taipei-3d-storefront.test.mjs.
export const NARROW_SHOPHOUSE_STOREYS = { 6: 3.35, 7: 3.45 };
// Shops probabilities mirrored from populatePlannedLot's commit call in
// js/buildings.js: the per-family table for mats 6–13 (index mat - 6)
// and the 0.3 fallback for mats 0–5. Pinned by the same test.
export const SHOPS_PROBABILITY_TABLE = [0.85, 0.9, 0.45, 0.35, 0.35, 0.3, 0.3, 0.35];
export const SHOPS_PROBABILITY_OTHER = 0.3;
// mulberry32, copied verbatim from js/buildings.js (the adapter is
// three-free and standalone) — the per-lot PRNG commit rolls its tone
// from. A fresh instance per lot replicates the roll without touching
// the shared rand().
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function taipeiLotTone(lot) {
  // The lot's tone — the first mulberry32 output after
  // populatePlannedLot's per-lot re-seed (js/buildings.js), the same
  // value commit() stamps onto the building's facade boxes, where
  // facadeCell reads it back as `tone`. taipeiShopsRoll rolls against
  // it; the #423 shop-unit layout rotates by it.
  const seed = (Math.imul(Math.round(lot.x0 * 4), 73856093)
    ^ Math.imul(Math.round(lot.z0 * 4), 19349663) ^ 10019) >>> 0;
  return mulberry32(seed)();
}

export function taipeiShopsRoll(lot) {
  const tone = taipeiLotTone(lot);
  const prob = lot.shops ?? (lot.mat >= 6
    ? SHOPS_PROBABILITY_TABLE[lot.mat - 6]
    : SHOPS_PROBABILITY_OTHER);
  return tone < prob ? 'all' : 'none';
}

export function taipeiStorefrontParts(lot, shopsOn) {
  if (shopsOn !== 'all') return null;
  if (!STOREFRONT_RECESS_MATS.includes(lot.mat)) return null;
  const faces = lot.shopFaces;
  if (!faces || !(faces.w || faces.e || faces.n || faces.s)) return null;
  const R = STOREFRONT_RECESS_M;
  const recess = {
    x0: lot.x0 + (faces.w ? R : 0),
    x1: lot.x1 - (faces.e ? R : 0),
    z0: lot.z0 + (faces.n ? R : 0),
    z1: lot.z1 - (faces.s ? R : 0),
  };
  // A lot too narrow for the inset on both sides keeps the flat front.
  if (recess.x1 - recess.x0 < 1 || recess.z1 - recess.z0 < 1) return null;
  return { recess };
}

// --- Issue #423: shop-unit layout -------------------------------------
// Mirror of the unit math in facadeCell (js/tsl-materials.js): a shop
// face's bays are grouped into units of [2, 3, 1, 4, 2] bays over a
// 12-bay period — unit starts at phases 0, 2, 5, 6, 10 and doors at
// phases 1, 3, 5, 7, 8, 11 (the 4-bay unit gets a double door) —
// rotated by floor(tone * 12) per building. Walls of 1–2 bays are a
// single unit with a centre door. The facade table mirrors
// js/buildings.js's facades entries for families 6–13 (family 6 takes
// createTileShophouseMaterial's default cornerPier, 0.55); the census
// test pins the table and the pattern against the sources. Pure data —
// nothing here feeds the plan, so the plan stays byte-identical.
export const STOREFRONT_UNIT_PATTERN = [2, 3, 1, 4, 2];
export const STOREFRONT_UNIT_STARTS = [0, 2, 5, 6, 10];
export const STOREFRONT_UNIT_DOORS = [[1], [3], [5], [7, 8], [11]];
export const STOREFRONT_UNIT_PERIOD = 12;
export const STOREFRONT_UNIT_FACADES = {
  6: { windowWidth: 2.55, cornerPier: 0.55 },
  7: { windowWidth: 2.7, cornerPier: 0.85 },
  8: { windowWidth: 2.05, cornerPier: 0.4 },
  9: { windowWidth: 3.6, cornerPier: 0.5 },
  10: { windowWidth: 2.4, cornerPier: 0.55 },
  11: { windowWidth: 2.6, cornerPier: 0.7 },
  12: { windowWidth: 2.2, cornerPier: 0.5 },
  13: { windowWidth: 2.4, cornerPier: 0.5 },
};

// facadeCell's bay fit for one wall of the given length (metres):
// whole bays between the corner piers, at least one bay.
export function storefrontBaysFor(faceLen, mat) {
  const f = STOREFRONT_UNIT_FACADES[mat];
  if (!f) return null;
  if (f.cornerPier > 0) {
    const pier = Math.min(f.cornerPier, faceLen * 0.2);
    const inner = faceLen - pier * 2;
    const bays = Math.max(Math.floor(inner / f.windowWidth + 0.5), 1);
    return { bays, bayWidth: inner / bays };
  }
  const bays = Math.max(Math.floor(faceLen / f.windowWidth + 0.5), 1);
  return { bays, bayWidth: faceLen / bays };
}

// The units along one shop face, in bay space: [{ start, size, doors }].
// The first/last units may run past the wall's ends (start < 0 or
// start + size > bays) — they are the partial units at the corners;
// doors lists only the door bays inside the wall.
export function storefrontUnitLayout(faceLen, mat, tone) {
  const fit = storefrontBaysFor(faceLen, mat);
  if (!fit) return null;
  const { bays } = fit;
  if (bays <= 2) return [{ start: 0, size: bays, doors: [Math.floor(bays / 2)] }];
  const rot = Math.floor(tone * STOREFRONT_UNIT_PERIOD);
  const phase0 = ((rot % STOREFRONT_UNIT_PERIOD) + STOREFRONT_UNIT_PERIOD) % STOREFRONT_UNIT_PERIOD;
  let ui = STOREFRONT_UNIT_STARTS.findIndex(
    (s, i) => phase0 >= s && phase0 < s + STOREFRONT_UNIT_PATTERN[i]
  );
  let start = -(phase0 - STOREFRONT_UNIT_STARTS[ui]) + 0; // + 0: no -0
  const units = [];
  while (start < bays) {
    const size = STOREFRONT_UNIT_PATTERN[ui];
    const doors = STOREFRONT_UNIT_DOORS[ui]
      .map((p) => start + (p - STOREFRONT_UNIT_STARTS[ui]))
      .filter((b) => b >= 0 && b < bays);
    units.push({ start, size, doors });
    start += size;
    ui = (ui + 1) % STOREFRONT_UNIT_PATTERN.length;
  }
  return units;
}

export function narrowShophouseFor(lot, shopsOn) {
  if (shopsOn !== 'all') return false;
  if (!NARROW_SHOPHOUSE_MATS.includes(lot.mat)) return false;
  if (Math.round(lot.h / NARROW_SHOPHOUSE_STOREYS[lot.mat]) !== NARROW_SHOPHOUSE_FLOORS) return false;
  const w = lot.x1 - lot.x0, d = lot.z1 - lot.z0;
  if (Math.min(w, d) > NARROW_SHOPHOUSE_MAX_NARROW_M) return false;
  const faces = lot.shopFaces;
  if (!faces || !(faces.w || faces.e || faces.n || faces.s)) return false;
  return true;
}

// --- Issue #430: per-unit awnings over the recessed storefronts --------
// Pure data, consumed by js/buildings.js's commit step 4c like the
// narrow-shophouse awnings (step 4b) — the adapter computes the spans,
// the renderer places the instanced boxes, so the plan stays
// byte-identical and no shared rand() is consumed. One awning per shop
// UNIT (the #423 grouping), not per face: the refs show awnings over
// individual shops in varied colours, and a single long canopy over a
// 24 m frontage would read as one continuous slab. Narrow-shophouse
// lots are excluded — step 4b already shades their whole face.
//   - A unit gets an awning when a deterministic hash of the lot, the
//     face and the unit's start bay falls under STOREFRONT_AWING_RATE.
//     The hash is two mulberry32 draws from a seed of the lot's rounded
//     coords, the face index and the unit start, so the census test and
//     the renderer agree without any shared state.
//   - Spans are in metres from the face's start end — north for w/e
//     faces, west for n/s faces — the same end the shader's bay 0
//     starts at (see facadeCell: `along` runs from the wall's corner,
//     and the census's faceLen is the recess face). The pier inset is
//     the same min(cornerPier, faceLen * 0.2) the shader applies, so
//     awning edges land on unit edges (the trim posts), not mid-glass.
//   - Colour is the second hash draw, weighted toward the refs' red
//     and green: red 0.35 / green 0.30 / orange 0.13 / blue 0.12 /
//     dark 0.10 (indices into js/buildings.js's awningPalette).
export const STOREFRONT_AWING_RATE = 0.35;
export const STOREFRONT_AWING_COLORS = [0, 1, 3, 2, 4];
export const STOREFRONT_AWING_COLOR_CUTS = [0.35, 0.65, 0.78, 0.90, 1.01];
export const STOREFRONT_AWING_MIN_SPAN_M = 1.5;

export function storefrontAwnings(lot, shopsOn) {
  if (shopsOn !== 'all') return [];
  if (!lot.storefront?.recess) return [];
  if (narrowShophouseFor(lot, shopsOn)) return [];
  const rec = lot.storefront.recess;
  const faces = lot.shopFaces;
  if (!faces || !(faces.w || faces.e || faces.n || faces.s)) return [];
  const tone = taipeiLotTone(lot);
  const out = [];
  const sides = ['w', 'e', 'n', 's'];
  for (let si = 0; si < sides.length; si++) {
    const side = sides[si];
    if (!faces[side]) continue;
    const faceLen = (side === 'w' || side === 'e') ? rec.z1 - rec.z0 : rec.x1 - rec.x0;
    const fit = storefrontBaysFor(faceLen, lot.mat);
    if (!fit) continue;
    const layout = storefrontUnitLayout(faceLen, lot.mat, tone);
    if (!layout) continue;
    const pier = Math.min(STOREFRONT_UNIT_FACADES[lot.mat].cornerPier, faceLen * 0.2);
    for (let ui = 0; ui < layout.length; ui++) {
      const u = layout[ui];
      const visStart = Math.max(u.start, 0);
      const visEnd = Math.min(u.start + u.size, fit.bays);
      if (visEnd - visStart < 1) continue;
      const startM = pier + visStart * fit.bayWidth;
      const endM = pier + visEnd * fit.bayWidth;
      const spanM = endM - startM;
      if (spanM < STOREFRONT_AWING_MIN_SPAN_M) continue;
      const seed = (Math.imul(Math.round(lot.x0 * 4), 73856093)
        ^ Math.imul(Math.round(lot.z0 * 4), 19349663)
        ^ Math.imul(si + 1, 2654435761) ^ Math.imul(u.start + 64, 40503)) >>> 0;
      const rnd = mulberry32(seed);
      if (rnd() >= STOREFRONT_AWING_RATE) continue;
      const hc = rnd();
      let colorIdx = STOREFRONT_AWING_COLORS[STOREFRONT_AWING_COLORS.length - 1];
      for (let ci = 0; ci < STOREFRONT_AWING_COLOR_CUTS.length; ci++) {
        if (hc < STOREFRONT_AWING_COLOR_CUTS[ci]) { colorIdx = STOREFRONT_AWING_COLORS[ci]; break; }
      }
      out.push({ side, startM: Math.round(startM * 100) / 100, spanM: Math.round(spanM * 100) / 100, colorIdx });
    }
  }
  return out;
}

// --- Issue #256: newer apartment massing ------------------------------
// Pure data, consumed by js/buildings.js's populatePlannedLot like the
// arcade parts above. The podium is the lot's own rect (massed by the
// caller, storeys 0–2); these are the tower(s) and crowns above it:
//   - towers: the tower rect(s), inset TOWER_INSET on every side so
//     the podium reads as a setback garden deck. A wide lot splits
//     into TWIN slabs along its long axis with a 3 m gap — the
//     勝旺有境 read — when the inset tower's long side still spans
//     two honest slabs (>= 2 * SLAB_MIN + GAP).
//   - crowns: each tower's top two storeys, inset CROWN_INSET further,
//     for the stepped/crowned tops in both user photos.
// The entrance canopy + piers (family 11 only) need a street side,
// which the planner never knows (see the arcade note above), so they
// are built renderer-side in populatePlannedLot from the block's
// street faces; taipeiEntranceCanopy below takes the rect + side and
// returns the explicit-height parts. Returns null when the lot is too
// small for the tower split (defensive: facadeMatFor already gates
// families 10/11 on min(w, d) >= 14).
export const NEWER_TOWER_INSET = 1.5;
export const NEWER_CROWN_INSET = 2;
export const NEWER_TWIN_GAP = 3;
export const NEWER_SLAB_MIN = 9.5;

export function taipeiNewerApartmentParts(lot) {
  const w = lot.x1 - lot.x0, d = lot.z1 - lot.z0;
  if (Math.min(w, d) < NEWER_APARTMENT_MIN_DIM) return null;
  const t = {
    x0: lot.x0 + NEWER_TOWER_INSET, x1: lot.x1 - NEWER_TOWER_INSET,
    z0: lot.z0 + NEWER_TOWER_INSET, z1: lot.z1 - NEWER_TOWER_INSET,
  };
  const tw = t.x1 - t.x0, td = t.z1 - t.z0;
  let towers;
  let twin = false;
  if (tw >= 2 * NEWER_SLAB_MIN + NEWER_TWIN_GAP && tw >= td) {
    const slab = (tw - NEWER_TWIN_GAP) / 2;
    towers = [
      { ...t, x1: t.x0 + slab },
      { ...t, x0: t.x1 - slab },
    ];
    twin = true;
  } else if (td >= 2 * NEWER_SLAB_MIN + NEWER_TWIN_GAP && td > tw) {
    const slab = (td - NEWER_TWIN_GAP) / 2;
    towers = [
      { ...t, z1: t.z0 + slab },
      { ...t, z0: t.z1 - slab },
    ];
    twin = true;
  } else {
    towers = [t];
  }
  const crowns = towers.map((r) => ({
    x0: r.x0 + NEWER_CROWN_INSET, x1: r.x1 - NEWER_CROWN_INSET,
    z0: r.z0 + NEWER_CROWN_INSET, z1: r.z1 - NEWER_CROWN_INSET,
  }));
  return { towers, crowns, twin };
}

// Entrance canopy + flanking piers for one street face of a family-11
// lot, in the lot's local frame. The canopy fascia stands 0.05 m proud
// of the face (no z-fighting, no reach past the sidewalk band); the
// piers stand on the same plane. Explicit heights (not storey-aligned):
// the fascia caps the ground-floor entrance at canopy height, the
// piers run from the ground to its underside. All faces blank stone,
// so the fascia paints the family's gold trim at its coping.
export const NEWER_CANOPY_Y0 = 3.5;
export const NEWER_CANOPY_Y1 = 4.05;
export const NEWER_CANOPY_PROUD = 0.05;
export const NEWER_CANOPY_DEPTH = 0.55;
export const NEWER_PIER = 0.4;

export function taipeiEntranceCanopy(lot, side) {
  const w = lot.x1 - lot.x0, d = lot.z1 - lot.z0;
  const faceLen = side === 'n' || side === 's' ? w : d;
  const cw = Math.min(6, faceLen * 0.6);
  if (cw < 2) return null;
  const c0 = (faceLen - cw) / 2;
  const y0 = NEWER_CANOPY_Y0, y1 = NEWER_CANOPY_Y1;
  const P = NEWER_PIER, proud = NEWER_CANOPY_PROUD, dep = NEWER_CANOPY_DEPTH;
  // Along-face coordinate helper: returns [a0, a1] offsets from the
  // face's start corner, and the cross-face [b0, b1] for the slab.
  if (side === 's') {
    const x0 = lot.x0 + c0, x1 = x0 + cw;
    return {
      canopy: { x0, x1, z0: lot.z1 - dep, z1: lot.z1 + proud, y0, y1 },
      piers: [
        { x0, x1: x0 + P, z0: lot.z1 - dep, z1: lot.z1 + proud, y0: 0, y1: y0 },
        { x0: x1 - P, x1, z0: lot.z1 - dep, z1: lot.z1 + proud, y0: 0, y1: y0 },
      ],
    };
  }
  if (side === 'n') {
    const x0 = lot.x0 + c0, x1 = x0 + cw;
    return {
      canopy: { x0, x1, z0: lot.z0 - proud, z1: lot.z0 + dep, y0, y1 },
      piers: [
        { x0, x1: x0 + P, z0: lot.z0 - proud, z1: lot.z0 + dep, y0: 0, y1: y0 },
        { x0: x1 - P, x1, z0: lot.z0 - proud, z1: lot.z0 + dep, y0: 0, y1: y0 },
      ],
    };
  }
  if (side === 'e') {
    const z0 = lot.z0 + c0, z1 = z0 + cw;
    return {
      canopy: { x0: lot.x1 - dep, x1: lot.x1 + proud, z0, z1, y0, y1 },
      piers: [
        { x0: lot.x1 - dep, x1: lot.x1 + proud, z0, z1: z0 + P, y0: 0, y1: y0 },
        { x0: lot.x1 - dep, x1: lot.x1 + proud, z0: z1 - P, z1, y0: 0, y1: y0 },
      ],
    };
  }
  // side === 'w'
  const z0 = lot.z0 + c0, z1 = z0 + cw;
  return {
    canopy: { x0: lot.x0 - proud, x1: lot.x0 + dep, z0, z1, y0, y1 },
    piers: [
      { x0: lot.x0 - proud, x1: lot.x0 + dep, z0, z1: z0 + P, y0: 0, y1: y0 },
      { x0: lot.x0 - proud, x1: lot.x0 + dep, z0: z1 - P, z1, y0: 0, y1: y0 },
    ],
  };
}

// The entrance for a family-11 lot: the canopy + piers on the lot's
// longest face (ties prefer the south face). Planned lots face a
// street or lane on every side (see the arcade note above), so the
// face is picked by length alone — no street data needed.
export function taipeiNewerEntrance(lot) {
  const w = lot.x1 - lot.x0, d = lot.z1 - lot.z0;
  return taipeiEntranceCanopy(lot, w >= d ? 's' : 'e');
}

// --- Issue #56: vertical signs （直式招牌） ------------------------------
// The street photo's defining layer: thin sign panels mounted
// PERPENDICULAR to the facade, stacked with glyph characters, in reds,
// yellows, greens, blues and white. Policy here returns the panels for
// one lot (pure data); js/buildings.js instances them as real boxes
// with the abstract-glyph sign material, whose panel colours are
// hashed in-shader from the same photo palette (coloured panel +
// glyph marks, no rendered text — the same stylization as the facade
// signage bands). Taiwan types only (families 6–9): ~55% of them
// carry signs, one panel usually, two on a hash share, each on its
// own side; a panel starts above the ground floor (y0 ≈ 4.1–4.6 m)
// and never crosses the roof.
//
// Issue #355: signs are a commercial-frontage treatment, like the
// ground-floor shopfronts below. A lot fronts a commercial /
// mixed-use street only when its BEST frontage — the highest road
// rank over its four faces, per taipeiFrontageLookup, the same
// definition the #153 roof-board policy uses — is rank >= 2
// (tertiary/collector or better). A lot whose best frontage is rank
// 1 (a residential lane / unclassified / living street / service
// drive) or which fronts no road at all is pure residential: it
// carries no vertical sign. Measured on main: 77.8% of all signed
// lots (18,451 of 23,718) and 77.9% of all panels fronted rank 0–1
// — quiet lanes read commercial only because this gate was missing.
// SHOP_FRONTAGE_MIN_RANK is the shared threshold for the sign gate
// here and the shopfront gate in taipeiCityBlocksOptions.
// Issue #354: the policy turns frontage-aware. A real Taipei street
// is dense with blades on its commercial frontages and sparse on
// residential lanes, so lots fronting an arterial (rank >= 3, the
// #106 classification the roof boards already use) sign at 0.85
// with more two-panel lots, while the rest stay at the 0.55 base
// rate. The `front` argument is the adapter's frontage lookup
// result; a call without it returns no sign (the #355 gate above).
// Form variety (the user's "sign does not need to be a plain board"):
// `thick` now varies 0.18–0.55 m per panel (flat plate vs chunky
// lightbox), `y0` 3.9–4.8 m and `h` up to 8.0 m so blades start at
// different heights and span different depths, like the photo's
// stacked signs. `out` stays 0.95–1.40 m: a +0.3 m deepening was
// measured to grow roadbed clipping from 79 blades to 210 (the
// shipped blades already clip 6.07 m²), so depth is NOT bought here.
export const SHOP_FRONTAGE_MIN_RANK = 2;
const SIGN_RATE = 0.55;
const SIGN_RATE_ARTERIAL = 0.85;

export function taipeiVerticalSigns(lot, front = null, clear = null) {
  // Issue #108: family 13 (二丁掛 mid-rise) joins the sign-carrying
  // Taiwan set; family 12 (the lobby tower) stays out with 10/11 —
  // a residential tower carries no vertical shop sign.
  if (!lot || ![6, 7, 8, 9, 13].includes(lot.mat) || lot.h < 10) return [];
  // Issue #355: no sign without a commercial frontage (see above).
  if (!front || front.rank < SHOP_FRONTAGE_MIN_RANK) return [];
  const seed = lotPolicySeed(lot, 0x5167);
  const arterial = Boolean(front && front.rank >= 3);
  if (hash01(seed) >= (arterial ? SIGN_RATE_ARTERIAL : SIGN_RATE)) return [];
  const two = hash01(seed ^ 0x11) >= (arterial ? 0.45 : 0.62);
  const sides = ['n', 's', 'e', 'w'];
  const signs = [];
  const used = new Set();
  for (let i = 0; i < (two ? 2 : 1); i++) {
    let sideIdx = Math.floor(hash01(seed ^ (0x21 + i * 7)) * 4) % 4;
    if (used.has(sides[sideIdx])) sideIdx = (sideIdx + 1) % 4;
    used.add(sides[sideIdx]);
    const signH = Math.min(3.6 + hash01(seed ^ (0x41 + i * 17)) * 4.4, lot.h - 5.2);
    if (signH < 3.2) continue;
    signs.push({
      side: sides[sideIdx],
      along: 0.22 + hash01(seed ^ (0x31 + i * 13)) * 0.56,
      y0: 3.9 + hash01(seed ^ (0x51 + i * 19)) * 0.9,
      h: signH,
      out: 0.95 + hash01(seed ^ (0x61 + i * 23)) * 0.45,
      thick: 0.18 + hash01(seed ^ (0x71 + i * 29)) * 0.37,
      seed: (seed ^ Math.imul(i + 1, 7919)) >>> 0,
    });
  }
  // Issue #354: `clear` (taipeiBladeClearance, from the adapter) pulls
  // each blade in until it clears the roadbeds, or drops it. Without
  // it the policy returns the raw draws (the unit-test path).
  return clear ? clear(lot, signs) : signs;
}

// Blade world footprint (the #354 measurement's bladePoly, on the
// adapter rect): local frame about the lot centre, rotY = lot.rot.
// Side s/n: centre (along*w − w/2, ±(d/2 + out/2)), size thick × out.
// Side e/w: centre (±(w/2 + out/2), along*d − d/2), size out × thick.
function bladeFootprint(rect, sign, out) {
  const w = rect.x1 - rect.x0, d = rect.z1 - rect.z0;
  const cx = (rect.x0 + rect.x1) / 2, cz = (rect.z0 + rect.z1) / 2;
  let lx, lz, pw, pd;
  if (sign.side === 's' || sign.side === 'n') {
    lx = sign.along * w - w / 2;
    lz = (sign.side === 's' ? d / 2 : -d / 2) + (sign.side === 's' ? out / 2 : -out / 2);
    pw = sign.thick; pd = out;
  } else {
    lx = (sign.side === 'e' ? w / 2 : -w / 2) + (sign.side === 'e' ? out / 2 : -out / 2);
    lz = sign.along * d - d / 2;
    pw = out; pd = sign.thick;
  }
  const th = rect.rotY || 0, c = Math.cos(th), s = Math.sin(th);
  return [[-pw / 2, -pd / 2], [pw / 2, -pd / 2], [pw / 2, pd / 2], [-pw / 2, pd / 2]].map(([dx, dz]) => [
    cx + lx + dx * c - dz * s,
    cz + lz + dx * s + dz * c,
  ]);
}

// Exact overlap area of a subject polygon against a convex clip
// polygon (Sutherland–Hodgman), in m² — the same construction the
// #354 measurement uses, so the clamp's "clear" and the measured
// "overlapping blades" agree by definition.
function clipArea(subject, clip) {
  let poly = subject;
  for (let i = 0; i < clip.length; i++) {
    const a = clip[i], b = clip[(i + 1) % clip.length];
    const inside = (p) => (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]) <= 1e-9;
    const inter = (p, q) => {
      const d1 = (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
      const d2 = (b[0] - a[0]) * (q[1] - a[1]) - (b[1] - a[1]) * (q[0] - a[0]);
      const t = d1 / (d1 - d2);
      return [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t];
    };
    const out = [];
    for (let j = 0; j < poly.length; j++) {
      const cur = poly[j], prev = poly[(j + poly.length - 1) % poly.length];
      if (inside(cur)) { if (!inside(prev)) out.push(inter(prev, cur)); out.push(cur); }
      else if (inside(prev)) out.push(inter(prev, cur));
    }
    poly = out;
    if (!poly.length) return 0;
  }
  let a2 = 0;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i], q = poly[(i + 1) % poly.length];
    a2 += p[0] * q[1] - q[0] * p[1];
  }
  return Math.abs(a2) / 2;
}

// Issue #354: roadbed clearance for vertical blades. A blade sticks
// `out` (0.95–1.40 m) past the lot edge; where the carriageway runs
// right up to the lot line the blade clips the roadbed. The shipped
// set already clipped on 79 blades (6.07 m²), and the arterial rate
// boost would have grown it to 137 blades (16.95 m²) — so every blade
// is pulled in until its footprint clears the roadbed ribbons, in
// 0.1 m steps, and a blade that still clips at out = 0.90 m is
// dropped outright. The ribbons are the exact rects the landmark
// overlap test audits (buildRibbonRects), and the 0.05 m² threshold
// is that test's own reporting threshold. Deterministic: the same
// rect + signs give the same clamped signs, so the adapter's signs
// stay reproducible and the node suite can pin the policy through
// it. Build once per adapter call (like the frontage lookup).
export function taipeiBladeClearance(geodata) {
  const carriageways = Array.isArray(geodata.roadbeds) && geodata.roadbeds.length
    ? geodata.roadbeds
    : (geodata.roads || []).filter((r) => !NON_CARRIAGEWAY.has(r.highway));
  const rects = buildRibbonRects(carriageways, 0);
  const { grid, key } = buildRibbonGrid(rects);
  const overlapOf = (poly) => {
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const [x, z] of poly) {
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
    }
    const seen = new Set();
    let total = 0;
    for (let gx = Math.floor(minX / RIBBON_GRID_CELL); gx <= Math.floor(maxX / RIBBON_GRID_CELL); gx++) {
      for (let gz = Math.floor(minZ / RIBBON_GRID_CELL); gz <= Math.floor(maxZ / RIBBON_GRID_CELL); gz++) {
        const bucket = grid.get(key(gx, gz));
        if (!bucket) continue;
        for (const idx of bucket) {
          if (seen.has(idx)) continue;
          seen.add(idx);
          const r = rects[idx];
          if (r.maxX < minX || r.minX > maxX || r.maxZ < minZ || r.minZ > maxZ) continue;
          const c = r.corners;
          total += clipArea(poly, [[c[0], c[1]], [c[2], c[3]], [c[4], c[5]], [c[6], c[7]]]);
        }
      }
    }
    return total;
  };
  return (rect, signs) => {
    const kept = [];
    for (const s of signs) {
      let o = s.out;
      while (o >= 0.9 && overlapOf(bladeFootprint(rect, s, o)) > 0.05) o = Math.round((o - 0.1) * 100) / 100;
      if (o < 0.9) continue; // cannot clear the roadbed even pulled in: drop the blade
      kept.push(o === s.out ? s : { ...s, out: o });
    }
    return kept;
  };
}

// Issue #153: rooftop billboard signs on arterial commercial
// buildings — the big Hitachi air-con board and the SANLUX tower sign
// in the user's station-district photo. The #105 sign system is
// street-level only; this is the roof layer, in the same idiom: the
// planner policy assigns one deterministic descriptor per lot
// (taipeiCityBlocksOptions carries it to the renderer as
// r.roofBoards, like r.signs for the vertical blades) and the
// renderer emits it as an instanced plate sampling the roof/tower
// atlas (js/taipei-signs.js holds the brand pool).
//
// Eligibility reuses the #106 frontage classification: a lot only
// boards when an arterial (rank >= 3, secondary or better) fronts
// it — the great avenues are all rank 3–4 (Zhongxiao primary,
// Fuxing/Nanjing/Chengde secondary), residential lanes are rank 1
// and never board. Taller commercial lots only (h >= 15, Taiwan
// commercial families 6/7/8/9/13 — the same sign-carrying set as the
// vertical blades; the F12 lobby tower and the glass towers carry
// no roof board). Two kinds: a wide horizontal ROOF board standing
// on the roof, broad faces parallel to the frontage road; and, on
// tall lots (h >= 40), a TOWER side sign — a tall narrow plate on
// the front face, top just below the roofline, the SANLUX class.
// A tower-signed lot carries no roof board.
//
// Density from the photo: densest in the station district and along
// the great avenues, sparse-to-none in residential lanes. Rates are
// the policy (measured census in the PR): rank >= 4 fronts board
// ~35%, rank 3 ~15%, +30 points inside the station district, tower
// signs ~12% of tall arterial lots.
export const ROOF_BOARD_MIN_H = 15;
export const ROOF_BOARD_TOWER_H = 40;
export const ROOF_BOARD_RATE_RANK4 = 0.35;
export const ROOF_BOARD_RATE_RANK3 = 0.15;
export const ROOF_BOARD_RATE_STATION = 0.30;
export const ROOF_BOARD_TOWER_RATE = 0.12;
// Plate count, mirrored from TAIPEI_ROOF_SIGNS in js/taipei-signs.js
// (this module stays import-free; the node suite source-pins the
// mirror against the pool).
export const ROOF_BOARD_PLATES = 13;
// The station district: the station pin (-4836,-1626) plus the
// Zhongxiao W. Rd corridor west of it and the Chengde Rd frontage,
// one block north/south of the avenue — the user's photo angle.
export const ROOF_BOARD_STATION_DISTRICT = { minX: -5600, maxX: -4200, minZ: -2100, maxZ: -1100 };

export function taipeiRoofBoards(lot, front) {
  if (!lot || ![6, 7, 8, 9, 13].includes(lot.mat) || lot.h < ROOF_BOARD_MIN_H) return [];
  if (!front || front.rank < 3) return [];
  const seed = lotPolicySeed(lot, 0x1531);
  const cx = (lot.x0 + lot.x1) / 2, cz = (lot.z0 + lot.z1) / 2;
  const w = lot.x1 - lot.x0, d = lot.z1 - lot.z0;
  const roofY = (lot.y || 0) + lot.h;
  const plate = Math.floor(hash01(seed ^ 0x91) * ROOF_BOARD_PLATES);
  // Board yaw: the broad faces run parallel to the frontage road, so
  // the long axis follows the road. front.angle is the road's
  // direction atan2(dz, dx); rotation.y = -angle puts the box's long
  // (local x) axis along it.
  const ry = -front.angle;
  if (lot.h >= ROOF_BOARD_TOWER_H && hash01(seed) < ROOF_BOARD_TOWER_RATE) {
    // Tower side sign: tall narrow plate on the front face, top just
    // below the roofline. The face offset is the lot's half-extent
    // along the road normal (the support function of the turned
    // rect) plus the plate standing proud of the face.
    const signH = Math.min(10 + hash01(seed ^ 0x71) * 6, lot.h - 8);
    const signW = 3 + hash01(seed ^ 0x81) * 1.5;
    const th = lot.rotY || 0;
    const xx = Math.cos(th), xz = -Math.sin(th);
    const zx = Math.sin(th), zz = Math.cos(th);
    const half = (w / 2) * Math.abs(front.nx * xx + front.nz * xz)
      + (d / 2) * Math.abs(front.nx * zx + front.nz * zz);
    return [{
      kind: 'tower',
      plate,
      w: Math.round(signW * 10) / 10,
      h: Math.round(signH * 10) / 10,
      thick: 0.35,
      x: Math.round((cx + front.nx * (half + 0.35)) * 10) / 10,
      y0: Math.round((roofY - 1.5 - signH) * 10) / 10,
      z: Math.round((cz + front.nz * (half + 0.35)) * 10) / 10,
      ry: Math.round(ry * 10000) / 10000,
    }];
  }
  const inStation = cx >= ROOF_BOARD_STATION_DISTRICT.minX && cx <= ROOF_BOARD_STATION_DISTRICT.maxX
    && cz >= ROOF_BOARD_STATION_DISTRICT.minZ && cz <= ROOF_BOARD_STATION_DISTRICT.maxZ;
  const rate = (front.rank >= 4 ? ROOF_BOARD_RATE_RANK4 : ROOF_BOARD_RATE_RANK3)
    + (inStation ? ROOF_BOARD_RATE_STATION : 0);
  if (hash01(seed ^ 0x41) >= rate) return [];
  const boardW = Math.min(w * 0.7, 18);
  if (boardW < 4) return [];
  const boardH = 3.5 + hash01(seed ^ 0x61) * 2;
  return [{
    kind: 'roof',
    plate,
    w: Math.round(boardW * 10) / 10,
    h: Math.round(boardH * 10) / 10,
    thick: 0.4,
    x: Math.round(cx * 10) / 10,
    y0: Math.round((roofY + 0.4) * 10) / 10,
    z: Math.round(cz * 10) / 10,
    ry: Math.round(ry * 10000) / 10000,
  }];
}

// Issue #153: frontage lookup for the adapter — the planner's
// frontageRankAt, plus the winning segment (its direction angle and
// the unit normal from the query point toward it), for the
// roof-board policy. The planner computes frontage per block face
// inside its loop; the adapter recomputes it per rect from the same
// carriageway set, sampling the four face midpoints pushed 7 m
// outward with reach 16 (the planner's edgeRankAt sampling). Built
// once per taipeiCityBlocksOptions call; a geodata without
// carriageways yields no frontage and no boards. Exported for the
// #355 sign/shopfront gate tests, which need the exact production
// lookup (not a re-implementation) against real plan lots.
export function taipeiFrontageLookup(geodata) {
  const carriageways = Array.isArray(geodata.roadbeds) && geodata.roadbeds.length
    ? geodata.roadbeds
    : (geodata.roads || []).filter((r) => !NON_CARRIAGEWAY.has(r.highway));
  const { grid, key } = buildSegmentGrid(carriageways);
  const at = (x, z, reach, fnx, fnz) => {
    const bucket = grid.get(key(Math.floor(x / GRID_CELL), Math.floor(z / GRID_CELL)));
    let best = null;
    if (bucket) {
      for (const s of bucket) {
        const dx = s.bx - s.ax, dz = s.bz - s.az;
        const len2 = dx * dx + dz * dz;
        let t = len2 > 0 ? ((x - s.ax) * dx + (z - s.az) * dz) / len2 : 0;
        t = Math.max(0, Math.min(1, t));
        const qx = s.ax + t * dx, qz = s.az + t * dz;
        const dd = Math.hypot(qx - x, qz - z) - s.half;
        if (dd <= reach && (!best || s.rank > best.rank || (s.rank === best.rank && dd < best.d))) {
          let nx = qx - x, nz = qz - z;
          const nl = Math.hypot(nx, nz);
          if (nl < 0.01) { nx = fnx; nz = fnz; } else { nx /= nl; nz /= nl; }
          best = { rank: s.rank, d: dd, angle: Math.atan2(dz, dx), nx, nz };
        }
      }
    }
    return best;
  };
  return (rect) => {
    const w = rect.x1 - rect.x0, d = rect.z1 - rect.z0;
    const cx = (rect.x0 + rect.x1) / 2, cz = (rect.z0 + rect.z1) / 2;
    const th = rect.rotY || 0, c = Math.cos(th), s = Math.sin(th);
    // Face midpoints pushed 7 m outward, each with its face's outward
    // normal as the degenerate-query fallback.
    const faces = [
      { x: cx + (w / 2 + 7) * c, z: cz - (w / 2 + 7) * s, nx: c, nz: -s },
      { x: cx - (w / 2 + 7) * c, z: cz + (w / 2 + 7) * s, nx: -c, nz: s },
      { x: cx + (d / 2 + 7) * s, z: cz + (d / 2 + 7) * c, nx: s, nz: c },
      { x: cx - (d / 2 + 7) * s, z: cz - (d / 2 + 7) * c, nx: -s, nz: -c },
    ];
    // Issue #379: the per-face ranks, in the same order as the faces
    // array — +x ('e'), -x ('w'), +z ('s'), -z ('n') in the lot's
    // local frame (the same order as facesOf in taipei-cafe-scenes.js
    // and the `faces` attribute order in the renderer). 0 when no road
    // is within reach of that face. Carried on the best frontage so
    // the adapter can pass the road-facing faces to the renderer;
    // `best` itself (rank/d/angle/nx/nz) is unchanged.
    const faceKeys = ['e', 'w', 's', 'n'];
    const faceRanks = { e: 0, w: 0, s: 0, n: 0 };
    let best = null;
    faces.forEach((f, i) => {
      const r = at(f.x, f.z, 16, f.nx, f.nz);
      if (r) {
        faceRanks[faceKeys[i]] = r.rank;
        if (!best || r.rank > best.rank || (r.rank === best.rank && r.d < best.d)) best = r;
      }
    });
    if (best) best.faces = faceRanks;
    return best;
  };
}

// Issue #354: one lot's frontage, for callers that need the same
// classification the adapter uses (the node suite pins the sign
// policy's determinism through it: taipeiVerticalSigns(lot) with no
// front is the base rate, with the adapter's front it is the
// frontage-aware rate). Builds the lookup per call — fine for single
// lots; the adapter builds it once per city.
export function taipeiFrontageAt(geodata, rect) {
  return taipeiFrontageLookup(geodata)(rect);
}

// Adapt a plan into the options upstream's buildCityBlocks (js/
// buildings.js) understands: one pre-planned lot per building, the
// tile frame as the streaming bounds, the tile origin as the first
// stream centre, and no colliders (Taipei buildings stay visual-only,
// as in the first buildings increment — the controllers pass the flat
// tile at y=0). Pure data, like the planner.
export function taipeiCityBlocksOptions(geodata, plan = planTaipeiBuildings(geodata), opts = {}) {
  // Issue #132: opts.groundAt (the drape height field, injected by
  // the boot) seats lots on slopes — see the plinth rule below.
  const groundAt = typeof opts.groundAt === 'function' ? opts.groundAt : null;
  // Issue #153: frontage lookup for the roof-board policy below.
  // Issue #354: the same lookup now feeds the vertical-sign policy
  // too (arterial frontages sign denser) — computed once per lot.
  // The blade-clearance grid (roadbed ribbons) is built once per
  // city for the same reason (issue #354: pull blades in off the
  // carriageway or drop them).
  const frontageFor = taipeiFrontageLookup(geodata);
  const clearSigns = taipeiBladeClearance(geodata);
  return {
    lots: plan.lots.map((lot) => {
      const r = {
        x0: lot.x - lot.w / 2,
        x1: lot.x + lot.w / 2,
        z0: lot.z - lot.d / 2,
        z1: lot.z + lot.d / 2,
        h: lot.h,
        mat: facadeMatFor(lot),
      };
      // Issue #132: the plinth rule. A lot on draped ground seats
      // its base at the LOWEST ground under its footprint (four
      // corners + centre, in the lot's turned frame) and grows
      // taller by the centre-to-base drop, so the roofline stays
      // at the centre height, no corner floats, and the uphill
      // side buries the extra storeys like a hillside podium.
      // Flat lots keep no y field and their authored h, exactly
      // as before.
      if (groundAt) {
        const hw = lot.w / 2, hd = lot.d / 2;
        const c = Math.cos(lot.rot || 0), s = Math.sin(lot.rot || 0);
        let minG = Infinity, maxG = -Infinity;
        for (const [lx, lz] of [[-hw, -hd], [hw, -hd], [hw, hd], [-hw, hd]]) {
          const g = groundAt(lot.x + lx * c + lz * s, lot.z - lx * s + lz * c);
          if (g < minG) minG = g;
          if (g > maxG) maxG = g;
        }
        // Issue #217: band corners join the seating sample, so a
        // shaped lot's plinth seats the whole union footprint (the
        // bands use the planner frame: local (u, -v) per corner).
        if (Array.isArray(lot.shape) && r.mat !== 10 && r.mat !== 11) {
          for (const [u0, v0, u1, v1] of lot.shape) {
            for (const [lx, lz] of [[u0, -v0], [u1, -v0], [u1, -v1], [u0, -v1]]) {
              const g = groundAt(lot.x + lx * c + lz * s, lot.z - lx * s + lz * c);
              if (g < minG) minG = g;
              if (g > maxG) maxG = g;
            }
          }
        }
        const centreG = groundAt(lot.x, lot.z);
        if (centreG < minG) minG = centreG;
        if (centreG > maxG) maxG = centreG;
        if (maxG > 0) {
          r.y = minG;
          r.h = lot.h + (centreG - minG);
        }
      }
      // Issue #62: a turned lot carries its frontage angle — the
      // rect stays the lot's LOCAL frame and buildCityBlocks massed
      // it in that frame, turned into place about the lot centre
      // (the frontage-frame path). Arcade parts and sign policy
      // below are computed from the same local rect, so they turn
      // with the building.
      if (lot.rot) r.rotY = lot.rot;
      // Issue #217: footprint bands, converted from the plan's
      // centre-relative frame offsets to local rects. The renderer's
      // local frame runs v opposite to the planner's frame (the
      // seating sampler above maps local (lx, lz) to world
      // (x + lx*c + lz*s, z - lx*s + lz*c)), so the band's v interval
      // flips: local z0 comes from the band's v1. Newer-apartment
      // lots (mat 10/11) mass their own podium/tower parts and drop
      // the bands — a disclosed scope cut (counted in the evidence).
      if (Array.isArray(lot.shape) && lot.shape.length && r.mat !== 10 && r.mat !== 11) {
        r.shape = lot.shape.map(([u0, v0, u1, v1]) => [
          Math.round((lot.x + u0) * 20) / 20, Math.round((lot.z - v1) * 20) / 20,
          Math.round((lot.x + u1) * 20) / 20, Math.round((lot.z - v0) * 20) / 20,
        ]);
      }
      // Issue #55: F7 arcade lots carry their recessed-ground-floor
      // massing (null on lots too small for the inset core).
      if (r.mat === 7) r.arcade = taipeiArcadeParts(r);
      // Issue #256: newer apartment lots carry their podium/tower/
      // crown parts (null on lots too small for the tower split) and,
      // for the stone tower, the entrance canopy + piers.
      if (r.mat === 10 || r.mat === 11) {
        const newer = taipeiNewerApartmentParts(r);
        if (newer) r.newer = newer;
      }
      if (r.mat === 11) {
        const entrance = taipeiNewerEntrance(r);
        if (entrance) r.entrance = entrance;
      }
      // Issue #355: shops and signs are a commercial-frontage
      // treatment. The frontage query (below) is the lot's best road
      // rank over its four faces; a lot whose best frontage is rank 1
      // (a residential lane) or which fronts no road is pure
      // residential — it carries no vertical sign (the gate inside
      // taipeiVerticalSigns) and no ground-floor shopfront: r.shops
      // = 0 flows through populatePlannedLot's existing probability
      // path (tone < 0 never fires), so the street fronts paint a
      // residential entrance instead, with no storefront glass, no
      // painted band sign and no awning. Lots with a rank >= 2
      // frontage leave r.shops unset and keep the per-family table
      // exactly as before.
      const front = frontageFor(r);
      if (!front || front.rank < SHOP_FRONTAGE_MIN_RANK) r.shops = 0;
      // Issue #379: the faces that front a road (rank >= 2) — the
      // ground-floor storefront goes on those faces only (a corner lot
      // gets both). The renderer reads it via commit's shopFaces;
      // lots with r.shops = 0 never reach the storefront path, and
      // the field is absent when the lot fronts no road at all.
      if (front?.faces) {
        r.shopFaces = {
          w: front.faces.w >= SHOP_FRONTAGE_MIN_RANK,
          e: front.faces.e >= SHOP_FRONTAGE_MIN_RANK,
          n: front.faces.n >= SHOP_FRONTAGE_MIN_RANK,
          s: front.faces.s >= SHOP_FRONTAGE_MIN_RANK,
        };
      }
      // Issue #390: the ground-floor 3D storefront (recess + shop door)
      // and the narrow 4-floor shophouse style — adapter-side only, so
      // the plan is byte-identical: the shops roll is replicated exactly
      // (taipeiShopsRoll) and the fields ride only in memory.
      const shopsOn = taipeiShopsRoll(r);
      r.storefront = taipeiStorefrontParts(r, shopsOn);
      r.narrowShophouse = narrowShophouseFor(r, shopsOn);
      // Issue #430: per-unit awnings over the recessed storefronts
      // (pure data for commit step 4c; rides only in memory).
      r.storefrontAwnings = storefrontAwnings(r, shopsOn);
      // Issue #56: vertical signs on a hashed subset of Taiwan-type lots.
      // Issue #354: the frontage lookup (computed once per lot above)
      // feeds the sign policy, so arterial frontages sign denser; the
      // clearance pass pulls each blade in off the roadbed or drops it.
      const signs = taipeiVerticalSigns(r, front, clearSigns);
      if (signs.length) r.signs = signs;
      // Issue #153: rooftop billboard signs on arterial commercial
      // lots (the frontage query above supplies the #106 rank).
      const roofBoards = taipeiRoofBoards(r, front);
      if (roofBoards.length) r.roofBoards = roofBoards;
      return r;
    }),
    bounds: { ...geodata.frame.bbox },
    initial: [0, 0],
    // Issue #207: colliders collected — Taipei's buildings are
    // solid (the pre-#207 visual-only parity is reversed by the
    // issue). buildCityBlocks emits one base collider per lot
    // plus one per part above its 26 m block top, exactly the
    // set Manhattan collides with.
    colliders: true,
    // Issue #240: lot facade materials fade their procedural detail
    // with distance — far buildings stay visible as faint flat
    // boxes. Specials are exempt because their factories never
    // receive this flag (their materials cannot take the faded path).
    farFade: true,
    // Issue #17: Taipei's rooftop-gear policy (no water towers; HVAC units
    // clamped to the roof) — buildCityBlocks' lot mode applies it to the
    // committed gear of every lot when present.
    rooftopGearClamp: clampTaipeiRooftopGear,
    // Issue #56: the gear pool's water-tower slots render as stainless
    // tanks (the clamp's sparse tanks) instead of cedar towers.
    silverTanks: true,
  };
}

// The Taipei 101 massing as plain meshes (podium + eight identical
// flared tiers + narrower top section + spire, pale sky-blue glass —
// issue #152: the real tower's curtain glass in daylight is a light
// sky blue, not the deep green-teal it used to wear).
// `THREE` is passed in (the boot module owns
// the three import) so the planner above stays three-free and
// unit-testable in plain node. Returns null when the geodata has no
// Taipei 101 landmark.
// Issue #40: the 101 ornaments as ONE merged triangle soup (pure
// data — no THREE — so the tests can count and place every piece).
// Each ornament is built in a local frame (face normal = +z, centre
// at the origin) and rotated/translated into place: discs and coins
// are polygonal prisms (14 / 18 sides), plaques are thin boxes.
// 64 ornaments × ~38 triangles ≈ 2.4 k triangles, one draw call.
export function taipei101OrnamentPositions(ornaments) {
  const localFor = (o) => {
    const list = [];
    if (o.kind === 'plaque') {
      const x = o.w / 2, y = o.h / 2, z = o.t / 2;
      const c = (sx, sy, sz) => [sx * x, sy * y, sz * z];
      pushQuad(list, c(-1, -1, 1), c(1, -1, 1), c(1, 1, 1), c(-1, 1, 1));   // front
      pushQuad(list, c(1, -1, -1), c(-1, -1, -1), c(-1, 1, -1), c(1, 1, -1)); // back
      pushQuad(list, c(1, -1, 1), c(1, -1, -1), c(1, 1, -1), c(1, 1, 1));   // east
      pushQuad(list, c(-1, -1, -1), c(-1, -1, 1), c(-1, 1, 1), c(-1, 1, -1)); // west
      pushQuad(list, c(-1, 1, 1), c(1, 1, 1), c(1, 1, -1), c(-1, 1, -1));   // top
      pushQuad(list, c(-1, -1, -1), c(1, -1, -1), c(1, -1, 1), c(-1, -1, 1)); // bottom
      return list;
    }
    const seg = o.kind === 'coin' ? 18 : 14;
    const hz = o.t / 2;
    const rim = [];
    for (let k = 0; k < seg; k++) {
      const a = (k / seg) * Math.PI * 2;
      rim.push([o.r * Math.cos(a), o.r * Math.sin(a)]);
    }
    for (let k = 0; k < seg; k++) {
      const [x0, y0] = rim[k], [x1, y1] = rim[(k + 1) % seg];
      list.push(0, 0, hz, x0, y0, hz, x1, y1, hz);        // front cap fan
      list.push(0, 0, -hz, x1, y1, -hz, x0, y0, -hz);     // back cap fan
      pushQuad(list, [x0, y0, hz], [x1, y1, hz], [x1, y1, -hz], [x0, y0, -hz]); // side
    }
    return list;
  };
  const cache = new Map();
  const positions = [];
  for (const o of ornaments || []) {
    const key = `${o.kind}:${o.r || 0}:${o.w || 0}:${o.t}`;
    if (!cache.has(key)) cache.set(key, localFor(o));
    const local = cache.get(key);
    const c = Math.cos(o.rotY), s = Math.sin(o.rotY);
    for (let i = 0; i < local.length; i += 3) {
      const x = local[i], y = local[i + 1], z = local[i + 2];
      positions.push(o.x + x * c + z * s, o.y + y, o.z - x * s + z * c);
    }
  }
  return positions;
}

export function createTaipei101(THREE, plan, factories) {
  if (!plan.tower) return null;
  const t = plan.tower;
  const towerGroup = new THREE.Group();
  towerGroup.name = 'Taipei101';
  // Issue #57: the shaft's flat glass colour becomes a real curtain
  // wall — pale sky-blue glazing at the tower's floor rhythm —
  // and the mall blocks a green-grey punched-stone facade, when the
  // boot module injects the TSL factories (this file stays
  // import-free for the node suite; without factories the original
  // flat tones render, as before). The spire keeps the flat tone:
  // a window grid would be noise at its radius. Massing, the
  // ornaments and the curved shell are untouched.
  // Issue #152: the glass was a deep green-teal (glassTint 0x14342a,
  // frame 0x3d5c50, flat 0x2e4f45) that read too dark against the
  // real tower. Daylight photos of the tower (see PR evidence) show
  // pale sky-blue glass, blue-dominant with a green shift — far view
  // samples ~(50, 86, 112), close shaded face ~(48, 66, 72). The
  // shader mixes ~70% glassTint with the dark interior behind the
  // panes plus ~30% sky reflection, so the tint itself must sit
  // lighter than the target face-on reading: glassTint 0x6395bd and
  // frameTint 0x7d9bb4 land the render near (95, 130, 160) face-on.
  // The flat fallback moves to the same family (0x78a0be). The
  // spire keeps its dark flat tone per the issue's scope (massing,
  // crown and spire unchanged).
  const glassMat = factories
    ? factories.createCurtainWallMaterial({ glassTint: 0x6395bd, frameTint: 0x7d9bb4, windowWidth: 2.6, floorHeight: 3.9, litProbability: 0.32, warmth: 0.55, reflectivity: 0.9, seed: 57.101, boxLocal: false })
    : new THREE.MeshStandardNodeMaterial({ color: 0x78a0be, roughness: 0.35, metalness: 0.15 });
  const mallMat = factories
    ? factories.createPreWarBuildingMaterial({ stoneColor: 0x77877c, trimColor: 0x5d6f63, windowGlassColor: 0x1d2b26, windowWidth: 3.4, floorHeight: 3.75, litProbability: 0.3, warmth: 0.7, seed: 57.102, boxLocal: false })
    : new THREE.MeshStandardNodeMaterial({ color: 0x51655a, roughness: 0.8, metalness: 0.05 });
  const spireMat = new THREE.MeshStandardNodeMaterial({ color: 0x2e4f45, roughness: 0.35, metalness: 0.15 });
  const podium = new THREE.Mesh(new THREE.BoxGeometry(t.podium.w, t.podium.h, t.podium.d), factories ? mallMat : glassMat);
  podium.position.set(t.x, t.podium.h / 2, t.z);
  podium.castShadow = true;
  podium.receiveShadow = true;
  towerGroup.add(podium);
  // Issue #40: the mall podium — muted green-grey stone blocks (a
  // step lighter than the tower glass) and the pale curved-roof
  // shell, a half-frustum whose flat side meets the tower's south
  // face and whose arc opens south over the entrance court
  // (cylinder theta from −90° to +90° puts the arc at z ≥ 0 = south
  // in the tile frame; DoubleSide because the theta seam is open and
  // the underside shows over the court).
  const shellMat = new THREE.MeshStandardNodeMaterial({ color: 0xb9beb2, roughness: 0.6, metalness: 0.05, side: THREE.DoubleSide });
  for (const part of t.podiumParts || []) {
    if (part.type === 'box') {
      const m = new THREE.Mesh(new THREE.BoxGeometry(part.w, part.h, part.d), mallMat);
      m.name = 'Taipei101MallBlock';
      m.position.set(t.x + (part.dx || 0), part.h / 2, t.z + (part.dz || 0));
      m.castShadow = true;
      m.receiveShadow = true;
      towerGroup.add(m);
    } else if (part.type === 'shell') {
      const geo = new THREE.CylinderGeometry(part.rT, part.rB, part.h, 28, 1, false, -Math.PI / 2, Math.PI);
      const m = new THREE.Mesh(geo, shellMat);
      m.name = 'Taipei101MallRoof';
      m.position.set(t.x + (part.dx || 0), part.y0 + part.h / 2, t.z + (part.dz || 0));
      m.castShadow = true;
      towerGroup.add(m);
    }
  }
  for (const tier of t.tiers) {
    // A 4-sided cone frustum rotated 45° = a tapered square tier;
    // radius is the half-diagonal of the square section.
    const geo = new THREE.CylinderGeometry(tier.hwTop * Math.SQRT2, tier.hwBottom * Math.SQRT2, tier.h, 4, 1);
    const m = new THREE.Mesh(geo, glassMat);
    m.rotation.y = Math.PI / 4;
    m.position.set(t.x, tier.y0 + tier.h / 2, t.z);
    m.castShadow = true;
    m.receiveShadow = true;
    towerGroup.add(m);
  }
  if (t.top) {
    // The narrower top section under the spire, as one more tapered
    // square frustum (same construction as the tiers).
    const topGeo = new THREE.CylinderGeometry(t.top.hwTop * Math.SQRT2, t.top.hwBottom * Math.SQRT2, t.top.h, 4, 1);
    const topMesh = new THREE.Mesh(topGeo, glassMat);
    topMesh.rotation.y = Math.PI / 4;
    topMesh.position.set(t.x, t.top.y0 + t.top.h / 2, t.z);
    topMesh.castShadow = true;
    topMesh.receiveShadow = true;
    towerGroup.add(topMesh);
  }
  const spire = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 1.4, t.spire.h, 6), spireMat);
  spire.position.set(t.x, t.spire.y0 + t.spire.h / 2, t.z);
  spire.castShadow = true;
  towerGroup.add(spire);
  // Issue #40: all 64 joint ornaments as one merged soup mesh in a
  // pale bronze tone — a single extra draw call for the whole set.
  const ornamentPositions = taipei101OrnamentPositions(t.ornaments);
  if (ornamentPositions.length) {
    const ornamentMat = new THREE.MeshStandardNodeMaterial({ color: 0xd8c491, roughness: 0.38, metalness: 0.35, side: THREE.DoubleSide });
    const ornamentMesh = new THREE.Mesh(soupGeometry(THREE, ornamentPositions), ornamentMat);
    ornamentMesh.name = 'Taipei101Ornaments';
    ornamentMesh.castShadow = true;
    towerGroup.add(ornamentMesh);
  }
  return towerGroup;
}

// ---- Landmark structure rendering (issue #26) ----
// The two custom solids the box/cylinder set cannot express: a
// rectangular frustum (optionally with a diagonal-cut top — the +x
// top edge dropped by topDropX) and a hip/ridge roof. Both are built
// as non-indexed triangle soup in a local frame (base at y=0, centre
// at x/z=0) with flat facets via computeVertexNormals, and rendered
// DoubleSide so a winding slip can never make a face invisible.

function pushQuad(list, a, b, c, d) {
  list.push(...a, ...b, ...c, ...a, ...c, ...d);
}

function soupGeometry(THREE, list) {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(list, 3));
  geo.computeVertexNormals();
  return geo;
}

function frustumGeometry(THREE, part) {
  const drop = part.topDropX || 0;
  const bw = part.wB / 2, bd = part.dB / 2, tw = part.wT / 2, td = part.dT / 2, h = part.h;
  const bSW = [-bw, 0, bd], bSE = [bw, 0, bd], bNE = [bw, 0, -bd], bNW = [-bw, 0, -bd];
  const tSW = [-tw, h, td], tSE = [tw, h - drop, td], tNE = [tw, h - drop, -td], tNW = [-tw, h, -td];
  const list = [];
  pushQuad(list, bSW, bSE, tSE, tSW); // south
  pushQuad(list, bNE, bNW, tNW, tNE); // north
  pushQuad(list, bSE, bNE, tNE, tSE);  // east (dropped edge)
  pushQuad(list, bNW, bSW, tSW, tNW); // west
  pushQuad(list, tSW, tSE, tNE, tNW); // top (slanted when drop > 0)
  return soupGeometry(THREE, list);
}

function ridgeGeometry(THREE, part) {
  const w = part.w / 2, d = part.d / 2, h = part.h, top = part.h + part.ridgeH;
  const rl = w * 0.5; // ridge half-length along x
  const bSW = [-w, 0, d], bSE = [w, 0, d], bNE = [w, 0, -d], bNW = [-w, 0, -d];
  const eSW = [-w, h, d], eSE = [w, h, d], eNE = [w, h, -d], eNW = [-w, h, -d];
  const rW = [-rl, top, 0], rE = [rl, top, 0];
  const list = [];
  if (h > 0) {
    pushQuad(list, bSW, bSE, eSE, eSW);
    pushQuad(list, bNE, bNW, eNW, eNE);
    pushQuad(list, bSE, bNE, eNE, eSE);
    pushQuad(list, bNW, bSW, eSW, eNW);
  }
  pushQuad(list, eSW, eSE, rE, rW);   // south slope
  pushQuad(list, eNE, eNW, rW, rE);   // north slope
  list.push(...eNW, ...eSW, ...rW);  // west gable
  list.push(...eSE, ...eNE, ...rE);  // east gable
  return soupGeometry(THREE, list);
}

// ---- Landmark facade materials + signage (issue #57) ----
// Upstream's landmarks get their detail from shared procedural TSL
// materials (js/landmarks.js + js/tsl-materials.js), not from
// textures or extra geometry — the same factories the F0–F9 families
// use. The registry carries each structure's assignment as pure data
// (`facade`: { kind: 'curtain' | 'prewar', ...factoryOpts }, with
// optional per-part `facade` variants and `flat` colour overrides for
// roofs, pergolas and chimneys). The factories are injected by the
// boot module / gallery because this file must stay import-free for
// the node test suite; without them every part falls back to the
// flat tint it rendered with before this pass. The factories are
// world-space, so boxes, cylinders, domes and the frustum/ridge
// triangle soup all take the same grid with no UV work, and because
// the styles are uniform-driven they cost no extra shader programs
// and no texture memory.
// ---- Issue #244: merge + instance the landmark/site-structure path ----
// The old builder emitted one THREE.Mesh per part: 10,447 meshes /
// 2.27M tris for the 196 school campuses alone (dome canopies at
// 28x14 segments dominate), every one a draw call in every pass, with
// no merging, instancing, streaming or LOD. The restructure below
// keeps the near visuals byte-identical in geometry and materials and
// only changes how they reach the GPU:
//  - box/cylinder/dome parts merge per structure per material object
//    (transforms baked from the same meshes the old path built, so
//    the triangles are the same triangles);
//  - school trees (1 trunk colour, 3 canopy colours, uniform shapes)
//    become per-campus InstancedMeshes over shared unit geometries
//    with the exact current segment counts near;
//  - far away, each campus swaps ONLY its trees for low-poly instanced
//    canopies (trunks dropped: sub-pixel past the switch distance).
//    Slabs, track, fences and gates never change, so there is nothing
//    to pop except a few-pixel canopy silhouette.
// Frustum/ridge/wheel parts (registry-only shapes) keep individual
// meshes: their custom soups don't share the mergeable attribute set.
export const SCHOOL_DOME_WIDTH_SEGMENTS = 28;
export const SCHOOL_DOME_HEIGHT_SEGMENTS = 14;
// Far canopies: 12x6 segments (132 tris vs 756). At the 700 m switch
// a ~5 m canopy spans ~8 px; the facet sagitta is ~0.15 px.
export const SCHOOL_LOD_FAR_DOME_WIDTH_SEGMENTS = 12;
export const SCHOOL_LOD_FAR_DOME_HEIGHT_SEGMENTS = 6;
// Hysteresis band: swap to far beyond 700 m, back to near inside 600 m,
// so a camera hovering at the switch distance never flickers.
export const SCHOOL_LOD_FAR_M = 700;
export const SCHOOL_LOD_NEAR_M = 600;

// Issue #393: the swap distance is adjustable for specials (see
// js/settings.js `specialLodFarM`, default 2,000 m). The near side of
// the band sits one band-width inside the far side, so a custom far
// distance keeps the same 100 m hysteresis as the 700/600 default.
export function lodNearM(farM) {
  return farM - (SCHOOL_LOD_FAR_M - SCHOOL_LOD_NEAR_M);
}

export function domeTriangleCount(widthSegments, heightSegments) {
  return widthSegments * (heightSegments - 1) * 2 + widthSegments;
}

// Concatenate indexed geometries that share the position/normal/uv
// attribute set into one geometry (single material; groups dropped).
// Returns null when the set doesn't match, so the caller can fall back
// to individual meshes instead of corrupting a structure.
function mergePartGeometries(THREE, geometries) {
  let vTotal = 0, iTotal = 0;
  for (const g of geometries) {
    if (!g.index || !g.attributes.position || !g.attributes.normal || !g.attributes.uv) return null;
    if (g.attributes.position.itemSize !== 3 || g.attributes.normal.itemSize !== 3 || g.attributes.uv.itemSize !== 2) return null;
    vTotal += g.attributes.position.count;
    iTotal += g.index.count;
  }
  const position = new Float32Array(vTotal * 3);
  const normal = new Float32Array(vTotal * 3);
  const uv = new Float32Array(vTotal * 2);
  const index = new Uint32Array(iTotal);
  let vOff = 0, iOff = 0;
  for (const g of geometries) {
    position.set(g.attributes.position.array, vOff * 3);
    normal.set(g.attributes.normal.array, vOff * 3);
    uv.set(g.attributes.uv.array, vOff * 2);
    const src = g.index.array;
    for (let i = 0; i < src.length; i++) index[iOff + i] = src[i] + vOff;
    vOff += g.attributes.position.count;
    iOff += src.length;
  }
  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(position, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(normal, 3));
  merged.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  merged.setIndex(new THREE.BufferAttribute(index, 1));
  merged.computeBoundingSphere();
  return merged;
}

// Issue #255: far despawn for fence-like site structures (the
// CKS Memorial Hall perimeter wall runs) and the Xinyi
// skybridges. A 3 m wall run at the despawn distance spans
// ~1–2 px — measured from frames, see
// xinyi255-evidence/MEASUREMENT.md. Hysteresis band, the #244
// pattern: hide past FAR, show again inside NEAR.
// Issue #388: FAR/NEAR were 1500/1300 m; now 700/600 m to match
// SCHOOL_LOD_FAR_M / SCHOOL_LOD_NEAR_M — the codebase's standard
// far distance (far-building fade also starts at 700 m). The
// constants are shared: the same change despawns the 堤防 flood
// walls, the skybridge chains, and the CKS fence runs at 700 m.
export const DESPAWN_FAR_M = 700;
export const DESPAWN_NEAR_M = 600;

// Per-frame far despawn. `entries` carry the toggled object, its
// plan position and its current state — pure visibility flags,
// no geometry work per frame. Shared by the CKS fence runs
// (taipei-buildings.js, stashed on the landmark group) and the
// skybridge chains (taipei-skybridges.js, stashed on the
// skybridge group); the two updaters below are thin wrappers
// over this core so both stay testable with fake objects.
export function updateDespawnEntries(entries, camX, camZ) {
  for (const e of entries) {
    const dx = e.x - camX, dz = e.z - camZ;
    const d2 = dx * dx + dz * dz;
    if (e.shown && d2 > DESPAWN_FAR_M * DESPAWN_FAR_M) {
      e.shown = false;
      e.mesh.visible = false;
    } else if (!e.shown && d2 < DESPAWN_NEAR_M * DESPAWN_NEAR_M) {
      e.shown = true;
      e.mesh.visible = true;
    }
  }
}

export function updateDespawnGroup(group, camX, camZ) {
  const entries = group && group.userData ? group.userData.despawn : null;
  if (entries && entries.length) updateDespawnEntries(entries, camX, camZ);
}

// Per-frame far swap for school campuses. `entries` is the array the
// builder stashes on the group (see createTaipeiLandmarkTowers); each
// entry carries its near/far tree groups, its plan position and its
// current mode. Pure visibility flags — no geometry work per frame.
// Issue #393: the swap distances are parameters (defaulting to the
// 700/600 m constants) so specials can swap farther out than schools.
export function updateSchoolLod(entries, camX, camZ, farM = SCHOOL_LOD_FAR_M, nearM = SCHOOL_LOD_NEAR_M) {
  for (const e of entries) {
    const dx = e.x - camX, dz = e.z - camZ;
    const d2 = dx * dx + dz * dz;
    if (e.mode !== 'far' && d2 > farM * farM) {
      e.mode = 'far';
      e.near.visible = false;
      e.far.visible = true;
    } else if (e.mode !== 'near' && d2 < nearM * nearM) {
      e.mode = 'near';
      e.near.visible = true;
      e.far.visible = false;
    }
  }
}

export function updateSchoolLodGroup(group, camX, camZ, farM, nearM) {
  const entries = group && group.userData ? group.userData.schoolLod : null;
  if (entries && entries.length) updateSchoolLod(entries, camX, camZ, farM, nearM);
}

// Issues #255/#257: the same 700/600 m swap for registry specials with
// farParts — the entry's near subgroup (full detail) hides past
// SCHOOL_LOD_FAR_M and its far subgroup (simplified massing)
// shows; the massing itself never despawns, only simplifies.
// Issue #393: the caller passes the adjustable distance (default
// 2,000 m, see js/settings.js); schools keep the 700/600 m swap.
export function updateSpecialLodGroup(group, camX, camZ, farM, nearM) {
  const entries = group && group.userData ? group.userData.specialLod : null;
  if (entries && entries.length) updateSchoolLod(entries, camX, camZ, farM, nearM);
}

function landmarkFacadeMaterial(THREE, factories, facade, fallbackColor, doubleSide) {
  if (factories && facade && (facade.kind === 'curtain' || facade.kind === 'prewar')) {
    const opts = { ...facade, boxLocal: false };
    delete opts.kind;
    let mat = facade.kind === 'curtain'
      ? factories.createCurtainWallMaterial(opts)
      : factories.createPreWarBuildingMaterial(opts);
    if (doubleSide && mat.side !== THREE.DoubleSide) {
      // The frustum/ridge soup renders DoubleSide (winding safety);
      // clone so the shared factory cache entry keeps its own side.
      mat = mat.clone();
      mat.side = THREE.DoubleSide;
    }
    return mat;
  }
  const mat = new THREE.MeshStandardNodeMaterial({ color: fallbackColor, roughness: 0.5, metalness: 0.1 });
  if (doubleSide) mat.side = THREE.DoubleSide;
  return mat;
}

// A landmark's sign as a canvas-texture plane, in the upstream
// MetLife-sign precedent (js/landmarks.js). Latin wordmarks are the
// ones the real building carries (Breeze, W, eslite); Chinese
// signage stays abstract glyph blocks, per the project stylization
// — character-like blocks with a stroke gap, never real characters.
// EXCEPTION (issue #365): when sign.text itself carries CJK, the
// characters are drawn for real — the 紅樓's gold 建國中學 on its
// stone band is the school's name and the user asked for it readable,
// and a glyph block cannot carry it. The CJK path draws each
// character in a CJK serif, sized to fill the band height and spread
// across the middle half of the band, the way the real band is set.
// Deterministic: glyph widths come from a fixed pattern.
function landmarkSignMesh(THREE, s) {
  const sign = s.sign;
  if (!sign || typeof document === 'undefined') return null;
  const cw = 512;
  const ch = Math.max(16, Math.round((cw * sign.h) / sign.w));
  const canvas = document.createElement('canvas');
  canvas.width = cw;
  canvas.height = ch;
  const g = canvas.getContext('2d');
  if (!g) return null;
  g.fillStyle = sign.bg;
  g.fillRect(0, 0, cw, ch);
  if (sign.accent) {
    // Brand block at the left (the Breeze red square).
    const b = ch * 0.62;
    g.fillStyle = sign.accent;
    g.fillRect(ch * 0.22, (ch - b) / 2, b, b);
    g.fillStyle = sign.bg;
    g.fillRect(ch * 0.22 + b * 0.24, (ch - b) / 2 + b * 0.24, b * 0.52, b * 0.52);
  }
  if (sign.text) {
    g.fillStyle = sign.fg;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    if (/[\u4e00-\u9fff]/.test(sign.text)) {
      // Issue #365: real CJK characters (the 紅樓 gold 建國中學).
      // One fillText at the Latin sizing (0.56 * ch for a whole word)
      // would shrink four square glyphs to a quarter of the band, so
      // each character is drawn on its own, sized to fill the band
      // height and spread across the middle half of the band — the
      // real band's four characters span about half its width.
      const chars = [...sign.text];
      const fontPx = Math.round(ch * 0.85);
      g.font = `700 ${fontPx}px 'Noto Serif CJK TC', 'Noto Serif CJK SC', Georgia, 'Times New Roman', serif`;
      const span = cw * 0.5;
      const step = chars.length > 1 ? span / (chars.length - 1) : 0;
      const x0 = cw / 2 - span / 2;
      chars.forEach((c, i) => g.fillText(c, x0 + i * step, ch / 2 + fontPx * 0.05));
    } else {
      const fontPx = Math.round(ch * (sign.text.length <= 1 ? 0.8 : 0.56));
      g.font = `${sign.text === 'Breeze' ? 'italic ' : ''}700 ${fontPx}px Georgia, 'Times New Roman', serif`;
      g.fillText(sign.text, sign.accent ? cw / 2 + ch * 0.4 : cw / 2, ch / 2 + fontPx * 0.05);
    }
  } else if (sign.glyphs) {
    const widths = [0.92, 0.55, 0.74, 1.0, 0.62, 0.84, 0.7, 0.95];
    const gh = ch * 0.52, gy = (ch - gh) / 2;
    const unit = (cw * 0.8) / sign.glyphs;
    let x = cw * 0.1;
    g.fillStyle = sign.fg;
    for (let i = 0; i < sign.glyphs; i++) {
      const gw = Math.min(unit * (0.2 + 0.68 * widths[i % widths.length]), unit * 0.9);
      const r = gh * 0.12;
      g.beginPath();
      g.moveTo(x + r, gy);
      g.lineTo(x + gw - r, gy);
      g.arcTo(x + gw, gy, x + gw, gy + r, r);
      g.lineTo(x + gw, gy + gh - r);
      g.arcTo(x + gw, gy + gh, x + gw - r, gy + gh, r);
      g.lineTo(x + r, gy + gh);
      g.arcTo(x, gy + gh, x, gy + gh - r, r);
      g.lineTo(x, gy + r);
      g.arcTo(x, gy, x + r, gy, r);
      g.fill();
      // A horizontal stroke gap, so the block reads as a glyph.
      g.fillStyle = sign.bg;
      g.fillRect(x + gw * 0.18, gy + gh * 0.42, gw * 0.64, gh * 0.13);
      g.fillStyle = sign.fg;
      x += unit;
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(sign.w, sign.h),
    new THREE.MeshBasicNodeMaterial({ map: tex })
  );
  mesh.position.set(s.x + (sign.dx || 0), sign.y, s.z + (sign.dz || 0));
  // Issue #98: sign.rotY is the plane's own rotation — the plane
  // faces +z (south) by default, so a band authored on a north
  // face carries rotY π and one on a west face −π/2, turning it
  // to face OUTWARD off its wall instead of into it.
  if (sign.rotY) mesh.rotation.y = sign.rotY;
  mesh.name = 'LandmarkSign';
  return mesh;
}

// The landmark structures around Taipei 101, one subgroup per
// structure (named by id). Massing is the registry's parts exactly
// as before; issue #57 layers the per-structure facade material,
// per-part variants/flat overrides and the sign on top.
// `THREE` (and the TSL `factories`) are passed in for the same
// reason as createTaipei101.
export function createTaipeiLandmarkTowers(THREE, plan, factories) {
  if (!plan.landmarkTowers || !plan.landmarkTowers.length) return null;
  const group = new THREE.Group();
  group.name = 'TaipeiLandmarkTowers';
  // Issue #244: shared unit geometries for instanced school trees.
  const nearTrunkGeo = new THREE.CylinderGeometry(1, 1, 1, 24);
  const nearDomeGeo = new THREE.SphereGeometry(1, SCHOOL_DOME_WIDTH_SEGMENTS, SCHOOL_DOME_HEIGHT_SEGMENTS, 0, Math.PI * 2, 0, Math.PI / 2);
  const farDomeGeo = new THREE.SphereGeometry(1, SCHOOL_LOD_FAR_DOME_WIDTH_SEGMENTS, SCHOOL_LOD_FAR_DOME_HEIGHT_SEGMENTS, 0, Math.PI * 2, 0, Math.PI / 2);
  // Issue #316: the unit royal palm + its vertex-colour material,
  // built once per call when any structure carries palm parts (the
  // boot's park-palm material: vertexColors, roughness 0.9).
  const hasPalms = plan.landmarkTowers.some((s) => s.parts.some((p) => p.type === 'palm'));
  const palmGeo = hasPalms ? palmUnitGeometry(THREE) : null;
  const palmMaterial = hasPalms
    ? new THREE.MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.9, metalness: 0.0 })
    : null;
  const lodEntries = [];
  const specialLodEntries = [];
  const despawnEntries = [];
  for (const s of plan.landmarkTowers) {
    const mat = landmarkFacadeMaterial(THREE, factories, s.facade, s.color, false);
    const soupMat = landmarkFacadeMaterial(THREE, factories, s.facade, s.color, true);
    const flatCache = new Map();
    const flatPartMaterial = (flat, doubleSide) => {
      // `flat` is a colour, or { color, roughness, metalness } where
      // a part needs a specific finish (the arena/dome shells).
      const spec = typeof flat === 'number' ? { color: flat, roughness: 0.85, metalness: 0.02 } : flat;
      const key = `${spec.color}|${spec.roughness}|${spec.metalness}|${doubleSide ? 1 : 0}`;
      if (!flatCache.has(key)) {
        const m = new THREE.MeshStandardNodeMaterial({ color: spec.color, roughness: spec.roughness, metalness: spec.metalness });
        if (doubleSide) m.side = THREE.DoubleSide;
        flatCache.set(key, m);
      }
      return flatCache.get(key);
    };
    const partMaterial = (part, soup) => {
      if (part.flat !== undefined && part.flat !== null) return flatPartMaterial(part.flat, soup);
      if (part.facade) return landmarkFacadeMaterial(THREE, factories, part.facade, s.color, soup);
      return soup ? soupMat : mat;
    };
    const sub = new THREE.Group();
    sub.name = s.id;
    // Issue #132: a structure the plan lifted (s.lift, the draped
    // ground at its centre) rides its lift as a whole group — the
    // plinth, shaft, roof and (for schools) the instanced trees
    // all move together. Unlifted structures sit at grade 0.
    if (s.lift) sub.position.y = s.lift;
    // Issue #255: fence-like parts (despawnFar) leave the merged
    // path — one group per run (parts sharing a centre + rotY),
    // toggled whole by the despawn updater. Their geometry is
    // unchanged (same constructors, same transforms); only the
    // delivery differs, and runs are never merged across runs
    // so each run despawns on its own distance.
    const fenceRuns = new Map();
    // Issue #316: royal palms collect as instance matrices (one per
    // part), delivered as a single InstancedMesh after the part loop
    // — the school-tree precedent below. No mesh, no bucket.
    const palmMatrices = [];
    // Issue #244: bucket mergeable parts per material object, and
    // divert school trees into per-campus instanced meshes. Meshes
    // are still built exactly as before (same constructors, same
    // transforms); only their delivery to the GPU changes.
    const buckets = new Map();
    const treeBuckets = s.school ? new Map() : null;
    const isTreeTrunk = (part) => part.type === 'cylinder' && part.flat === SCHOOL_TRUNK_COLOR;
    const isTreeCanopy = (part) => part.type === 'dome' && typeof part.flat === 'number' &&
      SCHOOL_CANOPY_COLORS.includes(part.flat) && !part.flip;
    for (const part of s.parts) {
      const y0 = part.y0 || 0;
      let mesh = null;
      if (part.type === 'box') {
        mesh = new THREE.Mesh(new THREE.BoxGeometry(part.w, part.h, part.d), partMaterial(part, false));
        mesh.position.set(s.x + (part.dx || 0), y0 + part.h / 2, s.z + (part.dz || 0));
        // rotY is authored in the tile-plane convention the
        // planner (lotCorners), the registry data and the
        // issue-#42 overlap audit all share: local +x maps to
        // (cos, +sin) in (x, z). THREE's rotation.y turns the
        // other way (measured against the local three build:
        // +x maps to (cos, -sin)), so the sign flips here to
        // make the rendered box the audited box. Until issue
        // #86 only Tao Zhu Yin Yuan's twist used rotY; it now
        // renders in the direction its data describes.
        if (part.rotY) mesh.rotation.y = -part.rotY;
      } else if (part.type === 'cylinder') {
        mesh = new THREE.Mesh(new THREE.CylinderGeometry(part.r, part.r, part.h, 24), partMaterial(part, false));
        if (part.rz) mesh.scale.z = part.rz / part.r; // elliptical plan
        mesh.position.set(s.x + (part.dx || 0), y0 + part.h / 2, s.z + (part.dz || 0));
      } else if (part.type === 'dome') {
        // Half-ellipsoid: a unit hemisphere scaled to the part's radii.
        mesh = new THREE.Mesh(new THREE.SphereGeometry(1, SCHOOL_DOME_WIDTH_SEGMENTS, SCHOOL_DOME_HEIGHT_SEGMENTS, 0, Math.PI * 2, 0, Math.PI / 2), partMaterial(part, false));
        mesh.scale.set(part.rx, part.h, part.rz);
        mesh.position.set(s.x + (part.dx || 0), y0, s.z + (part.dz || 0));
        // flip: the same hemisphere hung below its base plane —
        // the bottom half of a full ellipsoid (the TPAC sphere,
        // issue #144) without a second geometry type; the plan
        // disc the issue-#42 audit tests is unchanged.
        if (part.flip) mesh.rotation.x = Math.PI;
      } else if (part.type === 'frustum') {
        mesh = new THREE.Mesh(frustumGeometry(THREE, part), partMaterial(part, true));
        // Issue #299: frustums honour dx/dz like boxes (the #273 ridge
        // precedent) — the Grand Hyatt's octagonal roof feature was
        // authored over the centre bay (dx -1, dz -10) but rendered
        // pin-centred, 10 m north of its seat with 87.5% of its base
        // over thin air. Only that frustum carries dx/dz, so no other
        // landmark moves.
        mesh.position.set(s.x + (part.dx || 0), y0, s.z + (part.dz || 0));
      } else if (part.type === 'ridge') {
        mesh = new THREE.Mesh(ridgeGeometry(THREE, part), partMaterial(part, true));
        mesh.position.set(s.x + (part.dx || 0), y0, s.z + (part.dz || 0));
        // Issue #273: ridges honour dx/dz and rotY like boxes
        // (the Expo Dome's entrance canopy is four offset,
        // N-S folded ridges). All pre-#273 ridges sit at the
        // anchor with rotY 0, so this changes nothing for them.
        if (part.rotY) mesh.rotation.y = -part.rotY;
      } else if (part.type === 'wheel') {
        // Ferris wheel (issue #186, Miramar): authored as y0 = the
        // wheel's bottom elevation and h = its diameter, so the
        // landmark test's part-top formula (y0 + h) reads the apex.
        // The wheel stands in the tile x-y plane (axle along z);
        // its ground contact is the separate pylon boxes in the
        // registry entry, which the issue-#42 audit sees — the
        // wheel part itself is airborne mass (rim, spokes, cabins)
        // and stays out of the audit's part vocabulary on purpose.
        const g = new THREE.Group();
        const R = part.h / 2, cy = y0 + R;
        const rimMat = partMaterial(part, false);
        const cabinMat = part.cabinFlat !== undefined ? flatPartMaterial(part.cabinFlat, false) : rimMat;
        const addMesh = (geo, mat, x, y, z, rz) => {
          const m = new THREE.Mesh(geo, mat);
          m.position.set(x, y, z);
          if (rz) m.rotation.z = rz;
          m.castShadow = true;
          g.add(m);
        };
        addMesh(new THREE.TorusGeometry(R - 1.0, 1.05, 8, 56), rimMat, 0, cy, 0);
        addMesh(new THREE.TorusGeometry(R * 0.86, 0.55, 6, 48), rimMat, 0, cy, 0);
        for (let i = 0; i < 12; i++) {
          const a = (i / 12) * Math.PI * 2;
          addMesh(new THREE.BoxGeometry(0.5, R * 0.86, 0.5), rimMat, Math.cos(a) * R * 0.43, cy + Math.sin(a) * R * 0.43, 0, a - Math.PI / 2);
        }
        addMesh(new THREE.BoxGeometry(5.2, 5.2, 5.6), rimMat, 0, cy, 0);
        for (let i = 0; i < 16; i++) {
          const a = (i / 16) * Math.PI * 2;
          addMesh(new THREE.BoxGeometry(3.6, 3.9, 3.4), cabinMat, Math.cos(a) * (R - 1.0), cy + Math.sin(a) * (R - 1.0) - 1.4, 0);
        }
        g.position.set(s.x + (part.dx || 0), 0, s.z + (part.dz || 0));
        mesh = g;
      } else if (part.type === 'mesh') {
        // Issue #333: baked-vertex mesh (the Qingjiang draped
        // capsule). Verts are in structure space — (dx, dz) from the
        // anchor, y relative to the structure lift — so the mesh sits
        // at the anchor and rides s.lift with the subgroup.
        // DoubleSide: an open surface (strip + fan + skirt), so a
        // winding slip must not hide a face — the #323 one-sided
        // lesson. Winding is still authored CCW-from-above (the
        // schools test pins every top triangle's signed area).
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.Float32BufferAttribute(part.verts, 3));
        geo.setIndex(part.tris);
        geo.computeVertexNormals();
        mesh = new THREE.Mesh(geo, flatPartMaterial(part.flat, true));
        mesh.position.set(s.x, 0, s.z);
      } else if (part.type === 'palm') {
        // Issue #316: a royal palm — one instance of the unit palm
        // geometry, scaled to the part's total height. A mature royal
        // palm is slimmer than the stylised unit (PALM_CROWN_SLIM),
        // so the horizontal scale is 0.7x the vertical. rotY follows
        // the box sign rule (tile-plane convention). The matrix
        // carries the full transform; the InstancedMesh is built
        // from palmMatrices after the part loop.
        const sy = part.h / PALM_UNIT_H;
        const sxz = sy * PALM_CROWN_SLIM;
        const mtx = new THREE.Matrix4().makeRotationY(-(part.rotY || 0));
        mtx.scale(new THREE.Vector3(sxz, sy, sxz));
        mtx.setPosition(s.x + (part.dx || 0), y0, s.z + (part.dz || 0));
        palmMatrices.push(mtx);
      }
      if (!mesh) continue;
      if (part.despawnFar) {
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        const key = `${part.dx || 0}|${part.dz || 0}|${part.rotY || 0}`;
        let run = fenceRuns.get(key);
        if (!run) fenceRuns.set(key, (run = { meshes: [], x: s.x + (part.dx || 0), z: s.z + (part.dz || 0) }));
        run.meshes.push(mesh);
        continue;
      }
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      if (treeBuckets && (isTreeTrunk(part) || isTreeCanopy(part))) {
        // School trees: keep the mesh's matrix, deliver it as an
        // instance of a shared unit geometry instead of a mesh.
        // The trunk mesh bakes (r, h) into its geometry, so the
        // instance matrix re-applies them as a scale on the right.
        mesh.updateMatrix();
        const mtx = mesh.matrix.clone();
        if (isTreeTrunk(part)) mtx.multiply(new THREE.Matrix4().makeScale(part.r, part.h, part.rz || part.r));
        let b = treeBuckets.get(mesh.material);
        if (!b) treeBuckets.set(mesh.material, (b = { trunks: [], canopies: [] }));
        (isTreeTrunk(part) ? b.trunks : b.canopies).push(mtx);
      } else if (part.type === 'box' || part.type === 'cylinder' || part.type === 'dome') {
        let list = buckets.get(mesh.material);
        if (!list) buckets.set(mesh.material, (list = []));
        list.push(mesh);
      } else {
        sub.add(mesh); // frustum / ridge / wheel: individual meshes
      }
    }
    for (const [material, meshes] of buckets) {
      if (meshes.length === 1) { sub.add(meshes[0]); continue; }
      const geos = meshes.map((m) => { m.updateMatrix(); return m.geometry.clone().applyMatrix4(m.matrix); });
      const merged = mergePartGeometries(THREE, geos);
      if (!merged) { for (const m of meshes) sub.add(m); continue; }
      const mergedMesh = new THREE.Mesh(merged, material);
      mergedMesh.castShadow = true;
      mergedMesh.receiveShadow = true;
      sub.add(mergedMesh);
    }
    if (treeBuckets && treeBuckets.size) {
      const nearTrees = new THREE.Group();
      nearTrees.name = `${s.id}-trees-near`;
      const farTrees = new THREE.Group();
      farTrees.name = `${s.id}-trees-far`;
      farTrees.visible = false;
      for (const [material, b] of treeBuckets) {
        if (b.trunks.length) {
          const im = new THREE.InstancedMesh(nearTrunkGeo, material, b.trunks.length);
          b.trunks.forEach((mtx, i) => im.setMatrixAt(i, mtx));
          im.instanceMatrix.needsUpdate = true;
          im.castShadow = true;
          im.receiveShadow = true;
          nearTrees.add(im);
        }
        if (b.canopies.length) {
          const im = new THREE.InstancedMesh(nearDomeGeo, material, b.canopies.length);
          b.canopies.forEach((mtx, i) => im.setMatrixAt(i, mtx));
          im.instanceMatrix.needsUpdate = true;
          im.castShadow = true;
          im.receiveShadow = true;
          nearTrees.add(im);
          const far = new THREE.InstancedMesh(farDomeGeo, material, b.canopies.length);
          b.canopies.forEach((mtx, i) => far.setMatrixAt(i, mtx));
          far.instanceMatrix.needsUpdate = true;
          far.castShadow = true;
          far.receiveShadow = true;
          farTrees.add(far);
        }
      }
      sub.add(nearTrees);
      sub.add(farTrees);
      lodEntries.push({ near: nearTrees, far: farTrees, x: s.x, z: s.z, mode: 'near' });
    }
    if (palmMatrices.length) {
      // Issue #316: one InstancedMesh per structure carrying palms
      // (NTU only) — 124 instances of the unit palm, one draw call.
      // No far LOD: the unit is already low-poly and the row reads
      // as a line of green at any distance.
      const palms = new THREE.InstancedMesh(palmGeo, palmMaterial, palmMatrices.length);
      palms.name = `${s.id}-palms`;
      palmMatrices.forEach((mtx, i) => palms.setMatrixAt(i, mtx));
      palms.instanceMatrix.needsUpdate = true;
      palms.castShadow = true;
      palms.receiveShadow = true;
      sub.add(palms);
    }
    const signMesh = landmarkSignMesh(THREE, s);
    if (signMesh) sub.add(signMesh);
    if (fenceRuns.size) {
      let runIndex = 0;
      for (const run of fenceRuns.values()) {
        const runGroup = new THREE.Group();
        runGroup.name = `${s.id}-fence-${runIndex++}`;
        for (const m of run.meshes) runGroup.add(m);
        group.add(runGroup);
        despawnEntries.push({ mesh: runGroup, x: run.x, z: run.z, shown: true });
      }
    }
    if (s.farParts && s.farParts.length) {
      // Issues #255/#257: simplified far massing — flat materials only,
      // no sign, no thin members. The near subgroup hides past
      // the LOD distance and this one shows; the structure
      // itself stays visible (the #240 rule for specials).
      const farSub = new THREE.Group();
      farSub.name = `${s.id}-far`;
      farSub.visible = false;
      const farFlat = (part) => flatPartMaterial(
        part.flat !== undefined && part.flat !== null ? part.flat : s.color, false);
      const farBuckets = new Map();
      for (const part of s.farParts) {
        const y0 = part.y0 || 0;
        let mesh = null;
        if (part.type === 'box') {
          mesh = new THREE.Mesh(new THREE.BoxGeometry(part.w, part.h, part.d), farFlat(part));
          mesh.position.set(s.x + (part.dx || 0), y0 + part.h / 2, s.z + (part.dz || 0));
          if (part.rotY) mesh.rotation.y = -part.rotY;
        } else if (part.type === 'cylinder') {
          mesh = new THREE.Mesh(new THREE.CylinderGeometry(part.r, part.r, part.h, 24), farFlat(part));
          if (part.rz) mesh.scale.z = part.rz / part.r;
          mesh.position.set(s.x + (part.dx || 0), y0 + part.h / 2, s.z + (part.dz || 0));
        } else if (part.type === 'dome') {
          mesh = new THREE.Mesh(new THREE.SphereGeometry(1, SCHOOL_DOME_WIDTH_SEGMENTS, SCHOOL_DOME_HEIGHT_SEGMENTS, 0, Math.PI * 2, 0, Math.PI / 2), farFlat(part));
          mesh.scale.set(part.rx, part.h, part.rz);
          mesh.position.set(s.x + (part.dx || 0), y0, s.z + (part.dz || 0));
          if (part.flip) mesh.rotation.x = Math.PI;
        } else if (part.type === 'frustum') {
          mesh = new THREE.Mesh(frustumGeometry(THREE, part), flatPartMaterial(
            part.flat !== undefined && part.flat !== null ? part.flat : s.color, true));
          // Issue #299: frustums honour dx/dz like boxes (see the near
          // branch) — the far version must seat the same way.
          mesh.position.set(s.x + (part.dx || 0), y0, s.z + (part.dz || 0));
        }
        if (!mesh) continue;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        if (part.type === 'frustum') { farSub.add(mesh); continue; }
        let list = farBuckets.get(mesh.material);
        if (!list) farBuckets.set(mesh.material, (list = []));
        list.push(mesh);
      }
      for (const [material, meshes] of farBuckets) {
        if (meshes.length === 1) { farSub.add(meshes[0]); continue; }
        const geos = meshes.map((m) => { m.updateMatrix(); return m.geometry.clone().applyMatrix4(m.matrix); });
        const merged = mergePartGeometries(THREE, geos);
        if (!merged) { for (const m of meshes) farSub.add(m); continue; }
        const mergedMesh = new THREE.Mesh(merged, material);
        mergedMesh.castShadow = true;
        mergedMesh.receiveShadow = true;
        farSub.add(mergedMesh);
      }
      group.add(farSub);
      specialLodEntries.push({ near: sub, far: farSub, x: s.x, z: s.z, mode: 'near' });
    }
    group.add(sub);
  }
  group.userData.schoolLod = lodEntries;
  group.userData.specialLod = specialLodEntries;
  group.userData.despawn = despawnEntries;
  return group;
}
