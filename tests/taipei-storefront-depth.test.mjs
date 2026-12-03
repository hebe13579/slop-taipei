// tests/taipei-storefront-depth.test.mjs
// Issue #430: the ground-floor storefronts get real depth — recessed
// interiors, open doors, awnings (the flat glass read as a wall).
// Three pieces, all pinned here:
//   1. Adapter: storefrontAwnings(lot, shopsOn) — per-unit awnings over
//      the recessed storefronts, in the #390 architecture (the adapter
//      computes, the renderer places; the plan stays byte-identical).
//   2. Renderer: commit step 4c maps the adapter spans to instanced
//      awning boxes at y 3.8 with noSign, and MAX_AWNINGS holds the
//      new pool total.
//   3. Shader: createTileShophouseMaterial's shopVariety opt — per-unit
//      treatment variety (lit / dim / shuttered / bright) and a readable
//      door on the ground floor of the recess families only.
// The #423 unit census underneath is unchanged (the adapter census in
// census430.mjs re-verifies 28,343 units / 26,810 doors on the branch).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  TAIPEI_GEO,
} from '../js/taipei-geodata.js';
import {
  planTaipeiBuildings,
  taipeiCityBlocksOptions,
  taipeiShopsRoll,
  taipeiLotTone,
  storefrontAwnings,
  storefrontBaysFor,
  storefrontUnitLayout,
  STOREFRONT_UNIT_FACADES,
  STOREFRONT_AWING_RATE,
  STOREFRONT_AWING_COLORS,
  STOREFRONT_AWING_COLOR_CUTS,
  STOREFRONT_AWING_MIN_SPAN_M,
} from '../js/taipei-buildings.js';

assert.equal(STOREFRONT_AWING_RATE, 0.35, '35% of shop units get an awning');
assert.deepEqual(STOREFRONT_AWING_COLORS, [0, 1, 3, 2, 4], 'awning colours: red, green, orange, blue, dark (awningPalette indices)');
assert.deepEqual(STOREFRONT_AWING_COLOR_CUTS, [0.35, 0.65, 0.78, 0.90, 1.01], 'colour cuts: red 35%, green 30%, orange 13%, blue 12%, dark 10%');
assert.equal(STOREFRONT_AWING_MIN_SPAN_M, 1.5, 'an awning span must clear 1.5 m');

// --- The awning helper (synthetic lots) ------------------------------
// A recess lot: 20 m x 16 m, F6, shop faces west + north, tone 0.5.
// The recess is inset 0.4 m on the shop faces only (see the #390 test).
const faces = { w: true, e: false, n: true, s: false };
const lot = (over = {}) => ({
  x0: 0, x1: 20, z0: 0, z1: 16, h: 13.4, mat: 6, shopFaces: faces,
  storefront: { recess: { x0: 0.4, x1: 20, z0: 0.4, z1: 16 } }, ...over,
});
const awns = storefrontAwnings(lot(), 'all');
assert.ok(Array.isArray(awns), 'awnings is an array');
assert.ok(awns.length >= 0 && awns.length <= 8, 'at most one awning per unit on this lot');
for (const a of awns) {
  assert.ok(['w', 'e', 'n', 's'].includes(a.side), `awning side ${a.side}`);
  assert.ok(a.spanM >= 1.5, `awning span ${a.spanM} clears 1.5 m`);
  assert.ok(STOREFRONT_AWING_COLORS.includes(a.colorIdx), `awning colour ${a.colorIdx} is a palette index`);
  assert.ok(a.startM >= 0, 'awning start is inside the face');
  // The span sits on unit edges: start + span lands on a unit boundary
  // (pier + k * bayWidth, the same edges the adapter computes).
  const faceLen = a.side === 'w' || a.side === 'e' ? 15.6 : 19.6;
  const fit = storefrontBaysFor(faceLen, 6);
  const pier = Math.min(STOREFRONT_UNIT_FACADES[6].cornerPier, faceLen * 0.2);
  const edges = [];
  for (let k = 0; k <= fit.bays; k++) edges.push(+(pier + k * fit.bayWidth).toFixed(2));
  assert.ok(edges.some((e) => Math.abs(e - a.startM) < 0.02), `awning start ${a.startM} is a unit edge`);
  assert.ok(edges.some((e) => Math.abs(e - (a.startM + a.spanM)) < 0.02), `awning end ${a.startM + a.spanM} is a unit edge`);
}
// Deterministic: the same lot always yields the same awnings.
assert.deepEqual(storefrontAwnings(lot(), 'all'), awns, 'the awning roll is deterministic');
// No shops means no awnings; no storefront means no awnings.
assert.deepEqual(storefrontAwnings(lot(), 'none'), [], 'a lot that rolls no shops gets no awnings');
assert.deepEqual(storefrontAwnings({ ...lot(), storefront: null }, 'all'), [], 'a lot with no recess gets no awnings');
assert.deepEqual(storefrontAwnings({ ...lot(), storefront: { recess: null } }, 'all'), [], 'a lot with a null recess gets no awnings');
// Narrow shophouses are excluded upstream (step 4b shades their whole face).
// A genuinely narrow lot: F6, 4 floors (h 13.4 / 3.35), 8 m narrow side.
assert.deepEqual(storefrontAwnings(lot({ x1: 8, storefront: { recess: { x0: 0.4, x1: 8, z0: 0.4, z1: 16 } } }), 'all'), [], 'a narrow shophouse gets no per-unit awnings');
// F7 (arcade) lots have no recess, so no per-unit awnings either.
assert.deepEqual(storefrontAwnings(lot({ mat: 7, storefront: null }), 'all'), [], 'an arcade lot gets no per-unit awnings');

// --- The adapter, on the real plan ------------------------------------
const plan = planTaipeiBuildings(TAIPEI_GEO);
const opts = taipeiCityBlocksOptions(TAIPEI_GEO, plan);
let recessLots = 0, recessFaces = 0, units = 0, doors = 0;
let awningTotal = 0, awningLots = 0, awningFaces = 0;
const awningByColor = {};
const awningBySide = {};
let narrowWithAwnings = 0;
let spanMin = Infinity, spanMax = 0;
for (const r of opts.lots) {
  if (taipeiShopsRoll(r) !== 'all' || !r.storefront) continue;
  recessLots++;
  const nFaces = ['w', 'e', 'n', 's'].filter((s) => r.shopFaces?.[s]).length;
  recessFaces += nFaces;
  const tone = taipeiLotTone(r);
  for (const side of ['w', 'e', 'n', 's']) {
    if (!r.shopFaces?.[side]) continue;
    const rec = r.storefront.recess;
    const len = side === 'w' || side === 'e' ? rec.z1 - rec.z0 : rec.x1 - rec.x0;
    const layout = storefrontUnitLayout(len, r.mat, tone);
    units += layout.length;
    for (const u of layout) doors += u.doors.length;
  }
  const lotAwnings = r.storefrontAwnings || [];
  if (lotAwnings.length) {
    awningLots++;
    if (r.narrowShophouse) narrowWithAwnings++;
  }
  for (const a of lotAwnings) {
    awningTotal++;
    awningByColor[a.colorIdx] = (awningByColor[a.colorIdx] || 0) + 1;
    awningBySide[a.side] = (awningBySide[a.side] || 0) + 1;
    spanMin = Math.min(spanMin, a.spanM);
    spanMax = Math.max(spanMax, a.spanM);
    // Every awning sits on one shop face of this lot.
    assert.ok(r.shopFaces?.[a.side], `awning on a shop face at (${r.x0},${r.z0})`);
    assert.ok(a.spanM >= 1.5, `awning span clears 1.5 m at (${r.x0},${r.z0})`);
    assert.ok(STOREFRONT_AWING_COLORS.includes(a.colorIdx), `awning colour is a palette index at (${r.x0},${r.z0})`);
  }
  // The awning faces are a subset of the lot's shop faces.
  const awnFaces = new Set(lotAwnings.map((a) => a.side));
  awningFaces += awnFaces.size;
}
// COUNT PINS (measured by census430.mjs on the branch tree, 2026-12-02).
// The #423 census underneath is unchanged: 5,871 recess lots, 10,970
// faces, 28,343 units, 26,810 doors.
assert.equal(recessLots, 5871, 'recess lots (unchanged)');
assert.equal(recessFaces, 10970, 'recess faces (unchanged)');
assert.equal(units, 28343, 'shop units (unchanged)');
assert.equal(doors, 26810, 'unit doors (unchanged)');
assert.equal(awningTotal, 9602, 'per-unit awnings');
assert.equal(awningLots, 4543, 'lots carrying at least one awning');
assert.equal(awningFaces, 6853, 'faces carrying at least one awning');
assert.deepEqual(awningByColor, { 0: 3338, 1: 2920, 2: 1174, 3: 1192, 4: 978 }, 'awnings by colour');
assert.deepEqual(awningBySide, { w: 2556, e: 2524, n: 2240, s: 2282 }, 'awnings by side');
assert.equal(narrowWithAwnings, 0, 'no narrow shophouse carries a per-unit awning');
assert.ok(spanMin >= 1.5, 'every awning span clears 1.5 m');
assert.ok(spanMax <= 15, 'no awning span exceeds one 4-bay unit on a wide-bay face');

// --- The wiring, pinned by source -------------------------------------
const buildingsSource = readFileSync(new URL('../js/buildings.js', import.meta.url), 'utf8');
const taipeiSource = readFileSync(new URL('../js/taipei-buildings.js', import.meta.url), 'utf8');
const tslSource = readFileSync(new URL('../js/tsl-materials.js', import.meta.url), 'utf8');
// The adapter attaches the awnings next to the narrow flag.
assert.ok(taipeiSource.includes('r.storefrontAwnings = storefrontAwnings(r, shopsOn)'), 'the adapter attaches storefrontAwnings');
// commit step 4c maps the adapter spans to the awning pool: y 3.8
// (the #381 anchor height), protruding 1.2 m, noSign, at the facade line.
// The spans ride through the commit options (like narrowShophouse):
// b.lot is only the lot rect, not the adapter lot.
assert.ok(buildingsSource.includes('if (o.storefrontAwnings?.length && o.storefrontRecess'), 'commit has the step-4c awning step');
assert.ok(buildingsSource.includes('storefrontAwnings: lot.storefrontAwnings, storefrontRecess: lot.storefront ? lot.storefront.recess : null'), 'populatePlannedLot passes the awning spans and the recess to commit');
assert.ok(buildingsSource.includes('noSign: true'), 'the per-unit awning carries noSign');
assert.ok(buildingsSource.includes('y: baseY + 3.8, z: rec.z0 + mid'), 'the west awning sits at y 3.8 on the recess face');
// The cap holds the new pool total: 9,602 per-unit + 939 narrow (#390)
// + headroom for the few landmark awnings.
const capMatch = buildingsSource.match(/const MAX_AWNINGS = (\d+);/);
assert.ok(capMatch, 'MAX_AWNINGS is defined');
assert.equal(Number(capMatch[1]), 11000, 'MAX_AWNINGS holds 9,602 + 939 + headroom');
// The shader: shopVariety is an opt on the tile material (default off),
// the treatment hash picks one of four classes per unit, the door
// paints as a dark entry with an ajar leaf and a step, and the night
// glow is gated for shuttered/dim units.
assert.ok(tslSource.includes('shopVariety = 0,'), 'shopVariety defaults to 0');
assert.ok(tslSource.includes('const treatHash = hash2D(vec2(cell.unitId.mul(1.71), boxSeed.mul(3.31)));'), 'the treatment hash is per unit');
assert.ok(tslSource.includes('const isLit = step(treatHash, 0.42);'), 'lit-open is 42% of units');
assert.ok(tslSource.includes('const isShut = step(0.62, treatHash).mul(step(treatHash, 0.82));'), 'shuttered is 20% of units');
assert.ok(tslSource.includes('const isBright = step(0.82, treatHash);'), 'bright display is 18% of units');
assert.ok(tslSource.includes('const shelfBoard = max(lineAA(winUV.y.sub(0.36), 0.018), lineAA(winUV.y.sub(0.63), 0.018));'), 'shelf silhouettes sit behind the glass');
assert.ok(tslSource.includes('const doorDark = color(0x0e0c0a);'), 'the door is a dark entry recess');
assert.ok(tslSource.includes('const leafEdge = lineAA(cellUV.x.sub(0.54), 0.012)'), 'the ajar leaf has a bright edge');
assert.ok(tslSource.includes('const stepStrip = filteredPulse(cellUV.y, 0.10, 0.17, fw.y)'), 'the door has a stone step');
assert.ok(tslSource.includes('const hasStair = float(1.0).sub(step(0.25, stairHash));'), 'a quarter of doors show interior steps');
assert.ok(tslSource.includes('const shopGlowGate = float(1.0).sub('), 'the night glow is gated for shuttered/dim units');
// shopVariety is on in exactly the five recess families (6/8/9/12/13)
// and off/absent everywhere else: the F7 arcade and the 10/11 lobbies
// keep the old treatment, and the prewar/curtain families never had one.
const varietyOn = (buildingsSource.match(/shopVariety: 1/g) || []).length;
assert.equal(varietyOn, 5, 'shopVariety is on for exactly five facades entries');
// Each of the five recess families carries the flag directly under its
// own seed line (the comment is the #430 marker written with the opt).
for (const seed of ['137.7', '322.9', '433.1', '719.1', '823.7']) {
  assert.ok(buildingsSource.includes(`seed: ${seed},\n      // Issue #430:`),
    `shopVariety is on for seed ${seed}`);
}
// The five seeds are F6/F8/F9/F12/F13 (the recess families); the F7
// arcade seed and the 10/11 lobby seeds carry no shopVariety line.
// The #378 pin is untouched: the band plate line is exactly as before.
assert.ok(tslSource.includes('plate = mix(plate, bandPlateAttr, step(0.0, bandPlateAttr));'),
  'the #378 bandPlateAttr line is untouched');
// The #423 pins are untouched: the unit pattern and the door-phase list
// are exactly as before.
assert.ok(tslSource.includes("const phase = mod(bayIdx.add(rot), 12.0);"), 'the #423 unit phase is untouched');
