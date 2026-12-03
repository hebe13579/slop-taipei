import * as THREE from 'three/webgpu';
import {
  Fn,
  float,
  vec2,
  vec3,
  vec4,
  color,
  uniform,
  attribute,
  varying,
  positionGeometry,
  positionLocal,
  positionWorld,
  positionView,
  positionViewDirection,
  normalLocal,
  normalWorld,
  normalWorldGeometry,
  normalGeometry,
  normalView,
  normalViewGeometry,
  modelNormalMatrix,
  frontFacing,
  cameraPosition,
  cameraProjectionMatrix,
  cameraViewMatrix,
  screenSize,
  uv,
  time,
  sin,
  cos,
  abs,
  floor,
  fract,
  mod,
  min,
  max,
  clamp,
  mix,
  step,
  smoothstep,
  dot,
  length,
  normalize,
  reflect,
  pow,
  sign,
  fwidth,
  texture,
  rotateUV,
  mrt,
  If,
  sqrt,
  specularColor,
  specularColorBlended,
  specularF90
} from 'three/tsl';
import {
  CENTRAL_PARK_BOUNDS,
  ISLAND_BOUNDS,
  getIslandBoundsAtZ,
  NJ_SHORELINE_POLYGON,
  LONG_ISLAND_POLYGONS,
  streetZ
} from './city-config.js';

// js/tsl-materials.js
// Photorealistic TSL (Three.js Shading Language) procedural shaders for Three.js r186 WebGPURenderer
// Incorporating techniques from three.js webgpu_generator_city.html:
// - Mikkelsen Surface-Gradient Hardware Derivative Bump Mapping (bumpNormal)
// - Filter-Width Anti-Aliased Procedural Markings & Mortar (lineAA & gridLine via fwidth)
// - True 3D Slab Ray-Marched Room & Retail Storefront Interiors (walls, ceiling lamps, floors, rugs, doors, art, shelves, curtains)
// - Window Air-Conditioner Units with Louver Relief & Grimy Soda-Lime Window Glazing
// - Crown-Sphere Foliage Normal Relief, Radial Interior Canopy AO & Cast-Iron Tree Grate Shading
// - Occlusion-Aware Urban Canyon Global Illumination (aoNode + Warm Terracotta/Limestone Bounce)

// Shared live uniforms controlled by lighting / time-of-day presets
const cityUniforms = {
  uSunColor: uniform(new THREE.Color(0xffca92)),
  uSkyTopColor: uniform(new THREE.Color(0x2c568c)),
  uSkyHorizonColor: uniform(new THREE.Color(0xebd1b5)),
  uSkySunDir: uniform(new THREE.Vector3(-0.66, 0.34, -0.67).normalize()),
  uInteriorGlow: uniform(0.78),
  uRoadWetness: uniform(0.38),
  uCanyonBounce: uniform(0.52)
};

// Issue #240: far-detail fade for procedural LOT facades. One shared
// uniform so the Settings gear toggles it live without rebuilding
// materials: 1 = fade on (default), 0 = full detail at every
// distance. Only facade materials built with their factory's
// `farFade` option reference it — landmark / Taipei 101 / terminal
// materials never do, so specials are exempt by construction and
// keep full detail at any distance. The fade band starts just past
// the 560 m detail-streaming radius and ends where a 2.6 m window
// is sub-pixel; the mix is smoothstep, like the normal nodes'
// detailFade, so there is no pop as the camera moves through it.
// Nothing is culled or made transparent: a fully faded building is
// a flat-coloured box, still drawn, still lit, still casting.
const farFadeUniform = uniform(1);
function setFarFadeEnabled(enabled) {
  farFadeUniform.value = enabled ? 1 : 0;
}
const FAR_FADE_NEAR_M = 700;
const FAR_FADE_FAR_M = 2000;
function farFadeFactorNode() {
  const camDist = length(positionWorld.sub(cameraPosition));
  return smoothstep(FAR_FADE_NEAR_M, FAR_FADE_FAR_M, camDist).mul(farFadeUniform);
}

// Fast deterministic 2D -> 1D hash in TSL
const hash2D = Fn(([p]) => {
  return fract(sin(dot(p, vec2(127.1, 311.7))).mul(43758.5453));
});

// Smooth 2D value noise in TSL
const noise2D = Fn(([p]) => {
  const pv = vec2(p).toVar();
  const i = floor(pv).toVar();
  const f = fract(pv).toVar();
  const u = f.mul(f).mul(float(3.0).sub(f.mul(2.0))).toVar();
  const a = hash2D(i);
  const b = hash2D(i.add(vec2(1.0, 0.0)));
  const c = hash2D(i.add(vec2(0.0, 1.0)));
  const d = hash2D(i.add(vec2(1.0, 1.0)));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
});

/**
 * Mikkelsen's Surface-Gradient Hardware Derivative Bump Mapping (ported from CityGeneratorUtils.js)
 * Wrapped in Fn() so `height` is evaluated once into a scalar parameter before dFdx/dFdy!
 */
const bumpNormal = Fn(([height]) => {
  const h = float(height).toVar();
  const dpdx = positionView.dFdx();
  const dpdy = positionView.dFdy();
  const r1 = dpdy.cross(normalView);
  const r2 = normalView.cross(dpdx);
  const det = dpdx.dot(r1);
  const grad = det.sign().mul(h.dFdx().mul(r1).add(h.dFdy().mul(r2)));
  return det.abs().mul(normalView).sub(grad).normalize();
});

/**
 * Filter-Width Anti-Aliased Filled Band (ported from CityGenerator.js)
 * Wrapped in Fn() so NodeBuilder emits a single WGSL function instead of inlining fwidth trees.
 */
const lineAA = Fn(([coord, halfWidth]) => {
  const c = float(coord).toVar();
  const hw = float(halfWidth).toVar();
  const aa = fwidth(c).max(0.0001).toVar();
  const effHw = max(hw, aa.mul(0.5)).toVar();
  const cov = smoothstep(effHw.add(aa), effHw.sub(aa), abs(c));
  return cov.mul(min(float(1.0), hw.div(effHw)));
});

/**
 * Filter-Width Anti-Aliased Repeating Grid Line (ported from CityGenerator.js & SidewalkGenerator.js)
 */
const gridLine = Fn(([coord, period, halfWidth]) => {
  const p = float(period).toVar();
  const g = float(coord).div(p).toVar();
  const d = float(0.5).sub(abs(fract(g).sub(0.5))).toVar();
  const aa = fwidth(g).max(0.0001).toVar();
  const hw = float(halfWidth).div(p).toVar();
  const effHw = max(hw, aa.mul(0.5)).toVar();
  const cov = smoothstep(effHw.add(aa), effHw.sub(aa), d);
  return cov.mul(min(float(1.0), hw.div(effHw)));
});

/**
 * Box-Filtered Periodic Pulse: fraction of a footprint `w` wide around `x` where fract() lies in [a, b].
 * Exact anti-aliasing that settles to the mean coverage (b - a) once a period shrinks below a pixel, so facade grids
 * don't shimmer or moiré at distance & grazing angles. Pass the in-cell coordinate (fract) for precision.
 */
const filteredPulse = Fn(([x, a, b, w]) => {
  const p = float(x).toVar();
  const lo = float(a).toVar();
  const hi = float(b).toVar();
  const hw = max(float(w), 0.0001).mul(0.5).toVar();
  const integral = (t) => floor(t).mul(hi.sub(lo)).add(clamp(fract(t), lo, hi).sub(lo));
  return integral(p.add(hw)).sub(integral(p.sub(hw))).div(hw.mul(2.0));
});

/**
 * Occlusion-Aware Urban Canyon Sky Visibility (aoNode)
 * Models how Manhattan street canyons occlude overhead sky irradiance near the street floor (y = 0..65m),
 * while opening up in Central Park and on upper tower shafts.
 */
const canyonSkyAONode = Fn(() => {
  const wp = positionWorld;
  // Open sky inside Central Park (city-config.js CENTRAL_PARK_BOUNDS, 5th Ave to Central Park West, 59th to 110th St)
  const cp = CENTRAL_PARK_BOUNDS;
  const inParkX = smoothstep(cp.minX - 10.0, cp.minX + 20.0, wp.x).mul(float(1.0).sub(smoothstep(cp.maxX - 20.0, cp.maxX + 10.0, wp.x)));
  const inParkZ = smoothstep(cp.minZ - 10.0, cp.minZ + 30.0, wp.z).mul(float(1.0).sub(smoothstep(cp.maxZ - 30.0, cp.maxZ + 10.0, wp.z)));
  const inPark = inParkX.mul(inParkZ);

  const heightOpenness = smoothstep(0.0, 68.0, wp.y);
  const streetCrevice = smoothstep(0.0, 7.5, wp.y).mul(0.22).add(0.78);
  const canyonAO = mix(float(0.44), float(1.0), heightOpenness).mul(streetCrevice);
  return mix(canyonAO, float(1.0), inPark);
});

// Material caches to prevent duplicate WebGPU WGSL shader compilation across blocks & landmarks
const _curtainWallCache = new Map();
const _preWarCache = new Map();
const _tileShophouseCache = new Map();

// Camera-independent facade frame: the view/world normal round trip can change the dominant axis on 45-degree
// walls. Resolve near-ties in the vertex shader and keep that choice flat across each face.
const facadeNormalVertex = normalize(modelNormalMatrix.mul(normalLocal));
const facadeWorldNormal = varying(facadeNormalVertex, 'vFacadeWorldNormal').normalize();
const facadeAlongZ = varying(
  step(abs(facadeNormalVertex.z).sub(0.0001), abs(facadeNormalVertex.x)),
  'vFacadeAlongZ'
).setInterpolation(THREE.InterpolationSamplingType.FLAT, THREE.InterpolationSamplingMode.EITHER);

/**
 * Lightweight, Fast-Compiling 3D Parallax Apartment Interior Mapping (Upper Floors Only)
 * Modelled directly after `interior()` in `three/addons/generators/city/SkyscraperGenerator.js`:
 * - Evaluates `origin`, `dir`, `boxMin`, and `boxMax` in true world meters (isotropic 1:1:1 scale)
 *   so 3D room perspective is accurate from all viewing angles.
 * - Each apartment room spans 2.5 window bays wide (~6.8m) × 1 story tall (~3.5m) × ~5.2m deep,
 *   set back behind the facade so neighbouring windows look into the same full-sized room.
 * - Includes left & right fabric drapes hung just inside the window frame (`winUV`) from a 6-swatch
 *   domestic palette that block interior glow (`emit = 0.20`) so drapes silhouette against lit rooms.
 * - Once windows shrink to a pixel or two (`fwNode`: pixel footprint in cells) rooms glow at the mean lit level (with
 *   a lit room's tint), drapes at their mean coverage & lamps fade out, so distant towers don't twinkle in motion.
 * - Returns `vec4(roomColor, litEmit)`.
 */
const evaluateApartmentInterior = Fn(([uCoord, vCoord, winUV, cellId, winWNode, floorHNode, seedNode, warmthNode, litProbNode, fwNode]) => {
  const u = float(uCoord).toVar();
  const v = float(vCoord).toVar();
  const wUV = vec2(winUV).toVar();
  const cid = vec2(cellId).toVar();
  const wW = float(winWNode).toVar();
  const fH = float(floorHNode).toVar();

  // Room module (SkyscraperGenerator.js lines 959-975):
  // Each room spans an INTEGER 2 or 3 window bays wide (~5.4m - 8.1m) and an INTEGER bay phase
  // offset per floor so partition walls ALWAYS land behind masonry piers/mullions, never mid-window!
  const floorIdx = floor(v.div(fH)).toVar();
  const fHash1 = fract(sin(floorIdx.mul(41.3).add(seedNode)).mul(43758.5453));
  const fHash2 = fract(sin(floorIdx.mul(73.7).add(seedNode.mul(1.7))).mul(43758.5453));
  const roomBays = mix(float(2.0), float(3.0), step(0.5, fHash1)).toVar();
  const roomPhase = floor(fHash2.mul(roomBays)).toVar();

  const gridU = u.div(wW);
  const roomU = gridU.add(roomPhase).div(roomBays).toVar();
  const roomIdx = floor(roomU).toVar();
  const roomId = vec2(roomIdx, floorIdx).toVar();

  const roomW = wW.mul(roomBays).toVar();
  const roomH = fH.mul(0.92).toVar();
  const setback = float(0.12);
  const depth = roomH.mul(1.55).toVar();

  // Pixel entry position `origin` in world meters relative to the multi-bay room center:
  // Window sill (wUV.y=0) sits ~0.75m above the room floor; window lintel (wUV.y=1) sits ~0.58m below the ceiling
  const originX = fract(roomU).sub(0.5).mul(roomW).toVar();
  const originY = wUV.y.sub(0.46).mul(roomH.mul(0.62)).toVar();

  // View ray `dir` in world meters in the room's (across, up, depth) frame. `across` runs along the wall's tangent
  // (+x on walls facing ±z, +z on walls facing ±x, turning with walls that follow a non-grid street)
  const rayWorld = normalize(positionWorld.sub(cameraPosition)).toVar();
  const tSign = mix(sign(facadeWorldNormal.z).negate(), sign(facadeWorldNormal.x), facadeAlongZ);
  const dirX = dot(rayWorld, vec3(facadeWorldNormal.z.negate(), 0.0, facadeWorldNormal.x).mul(tSign)).toVar();
  const dirY = rayWorld.y.toVar();
  const dirZ = max(abs(dot(rayWorld, facadeWorldNormal)), 0.05).toVar();

  // Slab intersection with the far planes of the room box:
  // [-halfW .. +halfW] x [-halfH .. +halfH] x [setback .. setback + depth]
  const halfW = roomW.mul(0.5).toVar();
  const halfH = roomH.mul(0.5).toVar();
  const tFarX = halfW.sub(originX.mul(sign(dirX))).div(max(abs(dirX), 0.0001)).toVar();
  const tFarY = halfH.sub(originY.mul(sign(dirY))).div(max(abs(dirY), 0.0001)).toVar();
  const tFarZ = setback.add(depth).div(dirZ).toVar();
  const t = min(min(tFarX, tFarY), tFarZ).toVar();
  const hit = vec3(originX.add(dirX.mul(t)), originY.add(dirY.mul(t)), dirZ.mul(t)).toVar();

  // Normalized 0..1 coordinates inside the room box (SkyscraperGenerator.js line 1150)
  const q = clamp(
    vec3(
      hit.x.div(roomW).add(0.5),
      hit.y.div(roomH).add(0.5),
      hit.z.sub(setback).div(depth)
    ),
    vec3(0.0),
    vec3(1.0)
  ).toVar();

  const onBack = step(tFarZ, tFarX).mul(step(tFarZ, tFarY)).toVar();
  const isYPlane = step(tFarY, tFarX).mul(step(tFarY, tFarZ)).toVar();
  const onCeil = isYPlane.mul(step(0.0, dirY)).toVar();
  const onFloor = isYPlane.mul(float(1.0).sub(step(0.0, dirY))).toVar();

  // Per-room hashes & bulb temperature (SkyscraperGenerator.js lines 1162-1171)
  const seed1 = hash2D(roomId.add(vec2(seedNode, 19.4))).toVar();
  const seed2 = hash2D(roomId.add(vec2(seedNode.mul(1.9), 83.1))).toVar();
  const seed3 = hash2D(roomId.add(vec2(63.2, seedNode.mul(0.7)))).toVar();
  const lod = smoothstep(0.3, 0.8, max(fwNode.x, fwNode.y)).toVar();
  const litRoom = step(float(1.0).sub(litProbNode), seed3).toVar();
  const lit = mix(litRoom, 1.0, lod).toVar();

  const warmLight = mix(color(0xffb845), color(0xffe49c), seed1);
  const coolLight = mix(color(0xdfe8ff), color(0x9fb6ff), seed2);
  const lightCol = mix(coolLight, warmLight, step(float(1.0).sub(warmthNode), seed2)).toVar();

  // Room shell: muted plaster walls with skirting board, wood floorboards + rug, ceiling lamp, back-wall door & art
  const wallBase = mix(mix(color(0x9a8b73), color(0x6f7a82), seed1), color(0xb9ad97), seed2.mul(0.6)).toVar();
  const wallCol = mix(wallBase, wallBase.mul(0.5), smoothstep(0.06, 0.04, q.y)).toVar();

  const seam = step(0.92, fract(q.x.mul(7.0)));
  const boards = mix(color(0x4a3320), color(0x6a4c30), seed1).mul(float(1.0).sub(seam.mul(0.3)));
  const rug = mix(color(0x7a3b32), color(0x3a5760), seed2);
  const inRug = step(abs(q.x.sub(0.5)), 0.28).mul(step(abs(q.z.sub(0.58)), 0.25));
  const floorCol = mix(boards, rug, inRug.mul(0.88)).toVar();

  const lamp = smoothstep(0.18, 0.11, length(vec2(q.x.sub(0.5), q.z.sub(0.5)))).mul(float(1.0).sub(lod));
  const ceilBase = mix(wallBase, color(0xe8e2d5), 0.28);
  const ceilCol = mix(ceilBase, lightCol.mul(mix(float(0.85), float(3.8), lit)), lamp).toVar();

  const doorX = mix(float(0.24), float(0.76), seed1);
  const doorCol = mix(color(0x5a4631), color(0x39383c), step(0.5, seed2));
  const inDoor = step(abs(q.x.sub(doorX)), 0.09).mul(step(abs(q.y.sub(0.34)), 0.34));
  const picX = mix(float(0.72), float(0.28), step(0.5, seed1));
  const inPicFrame = step(abs(q.x.sub(picX)), 0.085).mul(step(abs(q.y.sub(0.56)), 0.095));
  const inPicCanvas = step(abs(q.x.sub(picX)), 0.065).mul(step(abs(q.y.sub(0.56)), 0.075));
  const picCol = mix(color(0x2c3a4a), color(0x7a5a3a), fract(seed1.add(seed2)));
  const backWithDoor = mix(wallCol, doorCol, inDoor);
  const backWithFrame = mix(backWithDoor, color(0x141210), inPicFrame);
  const backCol = mix(backWithFrame, picCol, inPicCanvas).toVar();

  const shellCol = mix(mix(mix(wallCol, floorCol, onFloor), ceilCol, onCeil), backCol, onBack).toVar();

  // Soft 3D corner ambient occlusion & depth falloff (SkyscraperGenerator.js lines 1176 & 1213-1216)
  const aoX = smoothstep(0.0, 0.16, q.x).mul(smoothstep(0.0, 0.16, float(1.0).sub(q.x))).toVar();
  const aoY = smoothstep(0.0, 0.16, q.y).mul(smoothstep(0.0, 0.16, float(1.0).sub(q.y))).toVar();
  const aoZ = smoothstep(0.0, 0.16, q.z).mul(smoothstep(0.0, 0.16, float(1.0).sub(q.z))).toVar();
  const edgeAO = mix(mix(aoY.mul(aoZ), aoX.mul(aoZ), isYPlane), aoX.mul(aoY), onBack);
  const shellAO = mix(float(0.66), float(1.0), edgeAO);
  const falloff = mix(float(1.0), float(0.42), q.z);
  const shadedRoom = shellCol.mul(shellAO).mul(falloff).toVar();

  // Curtains hung just inside the glass of each window opening (SkyscraperGenerator.js lines 1274-1302)
  // Parallax shift onto the curtain plane behind the glass
  const cUVx = clamp(wUV.x.add(dirX.div(dirZ).mul(0.06)), 0.0, 1.0).toVar();
  const wSeed1 = hash2D(cid.add(vec2(seedNode.mul(0.8), 41.2))).toVar();
  const wSeed2 = hash2D(cid.add(vec2(17.9, seedNode.mul(1.3)))).toVar();

  const sL = smoothstep(0.18, 1.0, wSeed1);
  const sR = smoothstep(0.18, 1.0, wSeed2);
  const lw = sL.mul(sL).mul(0.48); // Left drape width (0..48% of window width)
  const rw = sR.mul(sR).mul(0.48); // Right drape width (0..48% of window width)
  // Drape edges widen to the pixel footprint & pleats fade to their mean shade once they'd shrink below a few pixels
  const cFw = fwidth(cUVx).toVar();
  const drapeAA = cFw.add(0.015).toVar();
  const inLeftDrape = smoothstep(lw.add(drapeAA), lw.sub(drapeAA), cUVx).mul(step(0.03, lw));
  const inRightDrape = smoothstep(float(1.0).sub(rw).sub(drapeAA), float(1.0).sub(rw).add(drapeAA), cUVx).mul(step(0.03, rw));
  const inDrape = mix(clamp(max(inLeftDrape, inRightDrape), 0.0, 1.0), 0.29, lod).toVar(); // 0.29: mean drape coverage

  // Domestic curtain fabric palette (cream, taupe, warm grey, dusty blue, sage green, faded terracotta)
  const pick = fract(seed1.mul(5.7)).mul(5.0);
  const sw0 = mix(color(0xcabfa6), color(0xd8cdb8), seed2);
  const sw1 = mix(color(0x8a7a64), color(0x9b8c72), seed2);
  const sw2 = mix(color(0x5f7079), color(0x6f818b), seed2);
  const sw3 = mix(color(0x6c7558), color(0x79835f), seed2);
  const sw4 = mix(color(0x8c5a44), color(0x9a6a52), seed2);
  const fabric = mix(
    mix(mix(mix(sw0, sw1, step(1.0, pick)), sw2, step(2.0, pick)), sw3, step(3.0, pick)),
    sw4,
    step(4.0, pick)
  );
  const pleatWave = sin(cUVx.mul(48.0).add(wSeed1.mul(6.28))).mul(float(1.0).sub(smoothstep(0.6, 1.6, cFw.mul(48.0))));
  const pleat = pleatWave.mul(0.205).add(0.945);
  const drapeCol = fabric.mul(pleat).mul(0.92).toVar();

  // A drape only transmits a little of the room's glow (0.20), never out-glowing the interior!
  const bestCol = mix(shadedRoom, drapeCol, inDrape);
  const bestEmit = mix(float(1.0), float(0.20), inDrape);
  const roomWarmth = mix(vec3(1.0), lightCol, lit.mul(0.85));
  const finalRoomCol = bestCol.mul(roomWarmth).mul(mix(float(0.85), float(1.35), lit));

  return vec4(finalRoomCol, mix(litRoom, litProbNode, lod).mul(bestEmit));
});

/**
 * Treatment of each wall of a box-local facade box (createFacadeBoxes `faces`, read by facadeCell). shop: street front
 * with storefronts on the ground floor; entry: residential street front, windows down to the ground floor and one
 * entrance door; rear: yard, court & air-shaft walls, plain common brick with windows on every floor; lotLine:
 * windowless lot-line (party) wall, common brick or grey parging; blankStone: windowless wall in the facade's stone.
 */
const WALL_KINDS = { shop: 0, entry: 1, rear: 2, lotLine: 3, blankStone: 4 };

/**
 * Facade cell coordinates shared by the curtain-wall & pre-war materials: wall UV (u runs along whichever horizontal
 * axis the wall faces, v is world height), window cell id/UV, bay width, pixel footprint in cells (`fw`, for
 * filtering) and roof/ground-floor masks.
 * World-space by default. With `boxLocal` the mesh must come from createFacadeBoxes: u then starts at each wall's
 * corner and every wall fits a whole number of bays, so no window straddles a corner. `cornerPier` (m, box-local only)
 * keeps a solid band of wall at both ends of every wall (masonry corners): the bays fill the width between the piers
 * and `solid` is 1 inside the piers above the ground floor, where callers suppress windows, sills & AC units.
 * Box-local walls also read their treatment from the per-instance `faces` attribute (see WALL_KINDS / createFacadeBoxes):
 * `isGroundFloor` is 1 only on storefront ground floors, `door` marks the entrance bay of residential fronts, `back`
 * the plain common-brick rear & lot-line walls (tinted by the building's `tone`) and `blank` the windowless ones
 * (folded into `solid`); `wallS`, `wallW`, `wallH`, `fromTop` & `boxSeed` place things on the wall (painted signs).
 * Plain JS (not Fn) so it inlines into each node graph exactly like hand-written code.
 */
function facadeCell(windowWidth, floorHeight, boxLocal, cornerPier = 0) {
  // Box-local walls are told apart by the box's own normals (createFacadeBoxes instances may be turned about +y to
  // follow a non-grid street); world-space walls by the world normal
  const nWall = boxLocal ? normalGeometry : facadeWorldNormal;
  const nW = abs(nWall);
  const isRoof = step(0.75, nW.y);
  const alongZ = boxLocal ? step(nW.z, nW.x) : facadeAlongZ;
  let uCoord = mix(positionWorld.x, positionWorld.z, alongZ);
  let bayWidth = float(windowWidth);
  let gridU = uCoord.div(bayWidth);
  let inPier = float(0.0);
  let kind = float(WALL_KINDS.shop);
  let tone = float(0.5);
  let bayIdx = float(0.0); // bay index along the wall (0 at its corner; -1 / bays inside the corner piers)
  let bays = float(1.0);
  // Box-local wall frame: metres along the wall (from its left end, seen facing it), its width & height, metres
  // below the box's top
  let wallS = float(0.0);
  let wallW = float(1.0);
  let wallH = float(1.0);
  let fromTop = float(0.0);
  let boxSeed = float(0.0);
  // Issue #354: `flip` tells whether the box-local `along` runs
  // right-to-left for someone facing the wall (1 on the -z and +x
  // walls, 0 on the +z and -x walls — see the assignment below).
  // `wallS` is already flip-corrected; `gridU`/`cellUV` are NOT, so
  // the band plate (sampled from cellUV) rendered mirrored on those
  // two walls. Returned so the band call sites can un-mirror it.
  // World-space walls keep 0 (no correction — their u runs world-x/z
  // and the band plates only render on box-local shophouses anyway).
  let flip = float(0.0);

  // Issue #423: shop units — consecutive bays grouped into one
  // shopfront of varied width, so a shop face reads as a mix of
  // narrow / standard / wide shops instead of one identical unit
  // repeated. Computed in the box-local block below (bay space, no
  // floor gate — createTileShophouseMaterial applies the fields on
  // its shop floors via isShopFloor): `unitU` is the 0..1 coordinate
  // across the unit containing this bay, `unitDoor` marks the unit's
  // door bay(s), `unitEdge` its first bay, `unitId` a per-wall unit
  // counter for per-unit hashes, `unitSize` its width in bays.
  let unitU = float(0.0);
  let unitDoor = float(0.0);
  let unitEdge = float(0.0);
  let unitId = float(0.0);
  let unitSize = float(1.0);

  if (boxLocal) {
    const box = attribute('box', 'vec4'); // width, height, depth, seed (+ the building's tone in its fraction)
    const faces = attribute('faces', 'vec4'); // WALL_KINDS of the -x, +x, -z & +z walls
    const wallWidth = mix(box.x, box.z, alongZ);
    // The box-local normal's sign tells which wall this is
    kind = mix(
      mix(faces.z, faces.w, step(0.0, nWall.z)),
      mix(faces.x, faces.y, step(0.0, nWall.x)),
      alongZ
    );
    // The seed's fraction (0.1..0.9, never near an integer so floor() is stable on inexact varyings) is the tone
    tone = fract(box.w).sub(0.1).div(0.8);
    boxSeed = floor(box.w);
    // Whole-bay offset per wall so walls don't repeat each other's windows
    const wallSeed = floor(box.w.add(dot(nWall, vec3(17.0, 0.0, 37.0))));
    const along = mix(positionGeometry.x, positionGeometry.z, alongZ).add(0.5); // 0..1 from the wall's corner
    wallW = wallWidth;
    // Reading left to right for someone facing the wall
    flip = mix(step(nWall.z, 0.0), step(0.0, nWall.x), alongZ);
    wallS = mix(along, float(1.0).sub(along), flip).mul(wallWidth);
    wallH = box.y;
    fromTop = float(0.5).sub(positionGeometry.y).mul(box.y);
    if (cornerPier > 0) {
      const pier = min(float(cornerPier), wallWidth.mul(0.2));
      const inner = wallWidth.sub(pier.mul(2.0));
      bays = max(floor(inner.div(windowWidth).add(0.5)), 1.0);
      const s = along.mul(wallWidth); // metres from the wall's corner
      bayWidth = inner.div(bays);
      bayIdx = floor(s.sub(pier).div(bayWidth));
      gridU = s.sub(pier).div(bayWidth).add(wallSeed);
      inPier = float(1.0).sub(step(pier, s).mul(step(s, wallWidth.sub(pier))));
    } else {
      bays = max(floor(wallWidth.div(windowWidth).add(0.5)), 1.0);
      bayWidth = wallWidth.div(bays);
      bayIdx = floor(along.mul(bays));
      gridU = along.mul(bays).add(wallSeed);
    }
    uCoord = gridU.mul(bayWidth);

    // Issue #423 (see the declarations above): the unit pattern is
    // [2, 3, 1, 4, 2] bays per unit over a 12-bay period — unit starts
    // at phases 0, 2, 5, 6, 10 and doors at phases 1, 3, 5, 7, 8, 11
    // (the 4-bay unit gets the double door 7+8) — rotated per building
    // by the tone so neighbouring buildings run different rhythms.
    // Walls of 1–2 bays are a single unit with a centre door.
    // js/taipei-buildings.js's storefrontUnitLayout mirrors this math
    // for the census test.
    const frac = fract(gridU);
    const inRange = step(0.0, bayIdx).mul(step(bayIdx, bays.sub(1.0)));
    const rot = floor(tone.mul(12.0));
    const phase = mod(bayIdx.add(rot), 12.0);
    const ge2 = step(2.0, phase);
    const ge5 = step(5.0, phase);
    const ge6 = step(6.0, phase);
    const ge10 = step(10.0, phase);
    const startPhase = ge2.mul(2.0).add(ge5.mul(3.0)).add(ge6).add(ge10.mul(4.0));
    const patSize = float(2.0).add(ge2).sub(ge5.mul(2.0)).add(ge6.mul(3.0)).sub(ge10.mul(2.0));
    const patStart = bayIdx.sub(phase.sub(startPhase));
    const doorPhase = step(abs(phase.sub(1.0)), 0.5)
      .add(step(abs(phase.sub(3.0)), 0.5))
      .add(step(abs(phase.sub(5.0)), 0.5))
      .add(step(abs(phase.sub(7.0)), 0.5))
      .add(step(abs(phase.sub(8.0)), 0.5))
      .add(step(abs(phase.sub(11.0)), 0.5));
    const small = step(bays, 2.5);
    const uStart = mix(patStart, float(0.0), small);
    const uSize = mix(patSize, bays, small);
    const uDoor = mix(doorPhase, step(abs(bayIdx.sub(floor(bays.mul(0.5)))), 0.5), small);
    unitU = clamp(bayIdx.sub(uStart).add(frac).div(uSize), 0.0, 1.0);
    unitDoor = uDoor.mul(inRange);
    unitEdge = step(abs(bayIdx.sub(uStart)), 0.5).mul(inRange);
    unitId = wallSeed.add(uStart);
    unitSize = uSize;
  }

  const vCoord = positionWorld.y;
  const gridV = vCoord.div(floorHeight);
  const cellId = vec2(floor(gridU), floor(gridV));
  const cellUV = vec2(fract(gridU), fract(gridV));
  const fw = vec2(fwidth(gridU), fwidth(gridV));

  // Ground floor is strictly floor index 0 (0.0 <= gridV < 1.0) so floor 1 is never sliced in half
  // and below-grade skirt/foundation vertices (gridV < 0) do not render ground-floor storefronts!
  const floor0 = step(0.0, gridV).mul(float(1.0).sub(step(1.0, gridV)));
  const wall = float(1.0).sub(isRoof);
  const isGroundFloor = floor0.mul(float(1.0).sub(step(WALL_KINDS.shop + 0.5, kind)));
  const blank = step(WALL_KINDS.lotLine - 0.5, kind).mul(wall);
  const back = step(WALL_KINDS.rear - 0.5, kind).mul(float(1.0).sub(step(WALL_KINDS.blankStone - 0.5, kind))).mul(wall);
  // One entrance per residential front, in a bay picked by the building's tone
  const isEntry = step(WALL_KINDS.entry - 0.5, kind).mul(float(1.0).sub(step(WALL_KINDS.entry + 0.5, kind)));
  const door = floor0.mul(isEntry).mul(wall).mul(step(abs(bayIdx.sub(min(floor(tone.mul(bays)), bays.sub(1.0)))), 0.5));
  // Issue #390: the shop door bay — the same tone-picked bay as the
  // residential door, on ground-floor shop fronts: one bay per shop
  // face paints as a glass door (see createTileShophouseMaterial).
  // isGroundFloor already carries the shop-kind gate (kind == shop),
  // so the bay paints only where the face is a storefront.
  const shopDoor = floor0.mul(isGroundFloor).mul(wall).mul(step(abs(bayIdx.sub(min(floor(tone.mul(bays)), bays.sub(1.0)))), 0.5));
  // A box that isn't a whole number of storeys (landmark tiers) ends in a solid parapet instead of slicing a row of
  // windows, and starts with one above the roof it stands on; every wall is capped by a coping at its top
  let partial = float(0.0);
  let coping = float(0.0);
  if (boxLocal) {
    const top = vCoord.add(fromTop);
    const floorBase = floor(gridV).mul(floorHeight);
    const whole = step(top.sub(wallH).sub(0.05), floorBase).mul(step(floorBase.add(floorHeight), top.add(0.05)));
    partial = float(1.0).sub(whole).mul(wall);
    coping = float(1.0).sub(step(0.32, fromTop)).mul(wall);
  }
  const solid = max(max(inPier.mul(float(1.0).sub(isGroundFloor)), blank), partial);
  return {
    isRoof, uCoord, vCoord, gridV, cellId, cellUV, fw, bayWidth, isGroundFloor, solid, floor0, back, blank, door, shopDoor, tone,
    wallS, wallW, wallH, fromTop, boxSeed, partial, coping, flip,
    unitU, unitDoor, unitEdge, unitId, unitSize
  };
}

/**
 * Curtain-Wall Glass Skyscraper TSL Material
 * Features:
 * - Mikkelsen `bumpNormal` 3D Mullion Relief & Per-Pane Thermal Glass Warble
 * - Fast 3D Apartment/Upper-Level Interior Mapping (2D Glazing on Ground-Floor Shops)
 * - Urban Canyon Global Illumination (`aoNode` + warm bounce)
 */
function createCurtainWallMaterial(opts = {}) {
  const {
    glassTint = 0x162c42,
    frameTint = 0x26323e,
    windowWidth = 2.8,
    floorHeight = 3.8,
    mullionThickness = 0.075,
    spandrelRatio = 0.20,
    litProbability = 0.36,
    warmth = 0.62,
    reflectivity = 0.92,
    seed = 1.0,
    boxLocal = false,
    // Issue #240: far-detail fade, opt-in per material. Only the
    // lot pools (js/buildings.js, via opts.farFade) pass true;
    // landmark / Taipei 101 / terminal materials never do, so
    // specials keep full detail at any distance. Part of the cache
    // key so a faded and an unfaded material never share a slot.
    farFade = false
  } = opts;

  const cacheKey = `${glassTint}_${frameTint}_${windowWidth}_${floorHeight}_${litProbability}_${warmth}_${reflectivity}_${seed}_${boxLocal}_${farFade}`;
  if (_curtainWallCache.has(cacheKey)) {
    return _curtainWallCache.get(cacheKey);
  }

  const mat = new THREE.MeshStandardNodeMaterial({
    metalness: 0.72,
    roughness: 0.12
  });

  // The style's parameters are uniforms (not baked-in constants), so every curtain-wall style compiles to one shader
  const cGlass = uniform(new THREE.Color(glassTint));
  const cFrame = uniform(new THREE.Color(frameTint));
  const uWindowWidth = uniform(windowWidth);
  const uFloorHeight = uniform(floorHeight);
  const uLitProbability = uniform(litProbability);
  const uWarmth = uniform(warmth);
  const uReflectivity = uniform(reflectivity);
  const uSeed = uniform(seed);
  const cWarmLight = color(0xffe1a6);
  const cCanyonBounce = color(0xe89c68);

  mat.aoNode = canyonSkyAONode();

  // The facade cell and the apartment behind each pane are built once and shared by every output below, so the
  // shader carries a single copy of them (and evaluates the interior mapping once per pixel)
  const facade = facadeCell(uWindowWidth, uFloorHeight, boxLocal);
  const { isRoof, uCoord, vCoord, gridV, cellId, cellUV, fw, bayWidth, isGroundFloor, blank, tone, partial, coping } = facade;
  // Pane UV inside the mullions & spandrel, the 3D apartment behind it and whether the ground-floor shop is lit
  const winUV = clamp(
    vec2(
      cellUV.x.sub(mullionThickness).div(max(0.01, 1.0 - 2.0 * mullionThickness)),
      cellUV.y.sub(spandrelRatio).div(max(0.01, 1.0 - spandrelRatio - mullionThickness))
    ),
    vec2(0.0),
    vec2(1.0)
  );
  const aptRoom = evaluateApartmentInterior(uCoord, vCoord, winUV, cellId, bayWidth, uFloorHeight, uSeed, uWarmth, uLitProbability.mul(0.65), fw);
  const shopLit = step(0.24, hash2D(cellId.add(vec2(uSeed, 19.4))));
  const floorIdx = floor(gridV);
  const isMechFloor = float(1.0).sub(step(1.0, mod(floorIdx.add(uSeed), 16.0))).mul(step(4.0, floorIdx));

  // Issue #240: the fade factor (0 nearby, 1 past the far band) and
  // the flat colour a fully faded building wears — its frame/glass
  // base with the per-building tone, hazed 25% toward the horizon.
  // Only built when this material opted in (farFade); otherwise the
  // shader below is exactly the pre-#240 one.
  const fadeF = farFade ? farFadeFactorNode() : null;
  const fadeOff = farFade ? float(1.0).sub(fadeF) : null;
  const flatCol = farFade
    ? mix(mix(cFrame, cGlass, 0.35).mul(float(0.9).add(tone.mul(0.2))), cityUniforms.uSkyHorizonColor, 0.25)
    : null;

  mat.colorNode = Fn(() => {
    // No glass in a storey the box cuts short (solid spandrel instead) nor behind the coping
    const isGlassPane = filteredPulse(cellUV.x, mullionThickness * 0.5, 1.0 - mullionThickness * 0.5, fw.x)
      .mul(filteredPulse(cellUV.y, spandrelRatio + 0.015, 1.0 - mullionThickness * 0.5, fw.y))
      .mul(float(1.0).sub(isRoof)).mul(float(1.0).sub(partial)).mul(float(1.0).sub(coping));

    const louverStripes = sin(vCoord.mul(22.0)).mul(0.5).add(0.5);

    // Per-Pane Thermal/Wind Glass Warble & Pillow Distortion
    const paneRandX = hash2D(cellId.add(vec2(uSeed, 3.7))).sub(0.5);
    const paneRandY = hash2D(cellId.add(vec2(11.3, uSeed))).sub(0.5);
    const pillowBowX = cellUV.x.sub(0.5).mul(0.11).add(paneRandX.mul(0.09));
    const pillowBowY = cellUV.y.sub(0.55).mul(0.11).add(paneRandY.mul(0.09));

    const sunDir = normalize(cityUniforms.uSkySunDir);
    const viewDir = normalize(cameraPosition.sub(positionWorld));
    const nPane = normalize(normalWorldGeometry.add(vec3(pillowBowX, pillowBowY, pillowBowX.negate())));
    const reflectDir = reflect(viewDir.negate(), nPane);

    const fresnel = pow(clamp(float(1.0).sub(abs(dot(viewDir, nPane))), 0.0, 1.0), 2.1);
    const reflectElev = clamp(reflectDir.y.mul(0.65).add(0.38), 0.0, 1.0);

    // Reflected neighboring Manhattan skyscrapers silhouette, its edge & window grid filtered by their screen footprint
    const refAzimuth = uCoord.mul(0.045).add(reflectDir.x.mul(3.8)).add(reflectDir.z.mul(3.8));
    const neighborTowerH = hash2D(vec2(floor(refAzimuth.mul(2.4)), uSeed)).mul(0.46).add(0.16);
    const elevAA = fwidth(reflectElev).add(0.004);
    const inReflectedTower = smoothstep(neighborTowerH.add(elevAA), neighborTowerH.sub(elevAA), reflectElev);
    const refCols = refAzimuth.mul(15.0);
    const refRows = reflectElev.mul(30.0);
    const refWinGrid = filteredPulse(fract(refCols), 0.32, 1.0, fwidth(refCols))
      .mul(filteredPulse(fract(refRows), 0.32, 1.0, fwidth(refRows)));
    const reflectedBuildingCol = mix(
      color(0x0c1420),
      color(0xffd494),
      refWinGrid.mul(0.42).mul(cityUniforms.uInteriorGlow)
    );

    const skyReflect = mix(cityUniforms.uSkyHorizonColor, cityUniforms.uSkyTopColor, clamp(reflectElev.mul(1.4), 0.0, 1.0));
    const envReflection = mix(skyReflect, reflectedBuildingCol, inReflectedTower.mul(0.62));
    const sunSpec = pow(max(dot(reflectDir, sunDir), 0.0), 48.0).mul(1.25);

    // Upper levels use 3D apartment interior mapping; ground-floor shops use 2D glass
    const pooledDirt = float(1.0).sub(smoothstep(spandrelRatio, spandrelRatio + 0.22, cellUV.y)).mul(0.32);
    const grime = float(0.56).add(pooledDirt).clamp(0.0, 0.92);
    const shopShelves = float(1.0).sub(step(0.78, fract(winUV.y.mul(3.0))).mul(0.35));
    const shopTransomGlow = step(0.76, winUV.y).mul(0.35).add(0.65);
    const shopInterior = cWarmLight.mul(shopShelves).mul(shopTransomGlow).mul(mix(float(0.28), float(0.88), shopLit));
    const shopBase = mix(cGlass, shopInterior, float(0.56).mul(float(1.0).sub(pooledDirt)));
    const upperGlazed = mix(aptRoom.xyz.mul(color(0xb6c6bf)), cGlass, grime);
    const glazedBase = mix(upperGlazed, shopBase, isGroundFloor);

    const glassColor = mix(glazedBase, envReflection, fresnel.mul(uReflectivity).add(0.18))
      .add(cityUniforms.uSunColor.mul(sunSpec));

    const spandrelDark = cFrame.mul(0.52);
    const frameBase = mix(cFrame, spandrelDark, filteredPulse(cellUV.y, 0.0, spandrelRatio, fw.y));

    const canyonBand = smoothstep(0.0, 14.0, vCoord).mul(float(1.0).sub(smoothstep(22.0, 75.0, vCoord)));
    const canyonGlow = cCanyonBounce.mul(canyonBand.mul(cityUniforms.uCanyonBounce).mul(0.16));

    const roofNoise = noise2D(positionWorld.xz.mul(0.35));
    const roofColor = mix(color(0x202429), color(0x3b4149), roofNoise);

    const facadeCol = mix(frameBase, glassColor, isGlassPane.mul(float(1.0).sub(isMechFloor))).add(canyonGlow);
    const mechCol = mix(cFrame.mul(0.36), cFrame.mul(0.76), louverStripes);
    const finalWall = mix(facadeCol, mechCol, isMechFloor.mul(float(1.0).sub(isRoof)));

    // Windowless lot-line walls: weathered precast concrete panels, a panel per bay & storey
    const panelJoint = max(filteredPulse(cellUV.x, 0.0, 0.025, fw.x), filteredPulse(cellUV.y, 0.0, 0.03, fw.y));
    const panelStain = noise2D(vec2(uCoord.mul(0.9), vCoord.mul(0.04))).mul(float(1.0).sub(smoothstep(0.4, 1.2, fwidth(uCoord))));
    const panelCol = mix(color(0x8a867e), color(0xaaa59b), tone).mul(panelStain.mul(0.16).add(0.9)).mul(float(1.0).sub(panelJoint.mul(0.3)));
    const withBlank = mix(finalWall, panelCol.add(canyonGlow), blank);
    // Brushed-aluminium coping capping every wall
    const withCap = mix(withBlank, mix(cFrame, color(0xc9ced3), 0.45), coping);

    // Issue #240: past the fade band the wall is its flat colour —
    // the box stays drawn, lit and casting, with no window detail.
    const detailed = mix(withCap, roofColor, isRoof);
    return farFade ? mix(detailed, flatCol, fadeF) : detailed;
  })();

  mat.roughnessNode = Fn(() => {
    const isFrame = float(1.0).sub(
      filteredPulse(cellUV.x, mullionThickness, 1.0 - mullionThickness, fw.x).mul(filteredPulse(cellUV.y, spandrelRatio, 1.0, fw.y))
    );
    const sillDirt = float(1.0).sub(smoothstep(spandrelRatio, spandrelRatio + 0.18, cellUV.y)).mul(0.18);
    const glassOrFrame = mix(float(0.05).add(sillDirt), float(0.54), max(max(isFrame, isRoof), partial));
    return mix(mix(glassOrFrame, float(0.36), coping), float(0.88), blank);
  })();

  // Glass & metal, but the concrete lot-line walls aren't
  mat.metalnessNode = mix(float(0.72), float(0.0), blank);

  // Hardware derivative bumpNormal for raised curtain-wall mullions & spandrel channels (ramps >= 2px, see pre-war)
  mat.normalNode = Fn(() => {
    const camDist = length(positionWorld.sub(cameraPosition));
    const detailFade = float(1.0).sub(smoothstep(18.0, 140.0, camDist)).mul(float(1.0).sub(isRoof))
      .mul(float(1.0).sub(smoothstep(0.03, 0.1, max(fw.x, fw.y))));

    const ramp = fw.mul(2.0).max(0.02);
    const inPane = filteredPulse(cellUV.x, mullionThickness + 0.01, 0.99 - mullionThickness, ramp.x)
      .mul(filteredPulse(cellUV.y, spandrelRatio + 0.01, 0.99 - mullionThickness, ramp.y))
      .mul(float(1.0).sub(partial)).mul(float(1.0).sub(coping));
    const mullionRelief = float(1.0).sub(inPane).mul(0.014).mul(float(1.0).sub(blank)).add(coping.mul(0.01));

    return bumpNormal(mullionRelief.mul(detailFade));
  })();

  mat.emissiveNode = Fn(() => {
    const inPane = filteredPulse(cellUV.x, mullionThickness + 0.015, 1.0 - mullionThickness - 0.015, fw.x)
      .mul(filteredPulse(cellUV.y, spandrelRatio + 0.02, 1.0 - mullionThickness * 0.5, fw.y));
    const paneMask = inPane.mul(float(1.0).sub(isRoof)).mul(float(1.0).sub(isMechFloor)).mul(float(1.0).sub(blank))
      .mul(float(1.0).sub(partial)).mul(float(1.0).sub(coping));

    const shopShelves = float(1.0).sub(step(0.78, fract(winUV.y.mul(3.0))).mul(0.32));
    const shopEmit = cWarmLight.mul(shopLit).mul(shopShelves).mul(0.62);
    const emitCol = mix(aptRoom.xyz.mul(aptRoom.w), shopEmit, isGroundFloor);

    const viewDir = normalize(cameraPosition.sub(positionWorld));
    const fresnel = pow(clamp(float(1.0).sub(abs(dot(viewDir, normalWorldGeometry))), 0.0, 1.0), 2.0);
    const transmission = float(1.0).sub(fresnel.mul(0.75));

    // Issue #240: the lit-window glow fades with the same factor,
    // so far buildings go dark-flat at night instead of keeping a
    // window pattern with no wall behind it.
    const emit = emitCol
      .mul(transmission)
      .mul(paneMask)
      .mul(cityUniforms.uInteriorGlow)
      .mul(0.72);
    return farFade ? emit.mul(fadeOff) : emit;
  })();

  _curtainWallCache.set(cacheKey, mat);
  return mat;
}

/**
 * Pre-War Limestone, Terra Cotta, Running-Bond Brick & Brownstone TSL Material
 * Features (ported from SkyscraperGenerator.js):
 * - Anti-Aliased Running-Bond Brickwork with Domed Brick Face Relief (`bumpNormal`)
 * - Fast 3D Apartment Interior Mapping on Upper Floors (2D Glazing on Ground-Floor Shops)
 * - Protruding Window Air-Conditioner Units (`acUnits`) with Louver Relief & Condensate Grime
 * - Grimy Soda-Lime Window Glazing (pooled sill dirt + vertical rain streaks)
 * - Urban Canyon Global Illumination (`aoNode` + warm terracotta bounce)
 */
function createPreWarBuildingMaterial(opts = {}) {
  const {
    stoneColor = 0xd8ceb8,
    trimColor = 0x9e937f,
    windowGlassColor = 0x162432,
    windowWidth = 2.7,
    floorHeight = 3.8,
    windowRatioX = 0.50,
    windowRatioY = 0.58,
    litProbability = 0.36,
    warmth = 0.82,
    crownGlowHeight = 9999.0,
    crownGlowColor = 0xffe0a3,
    seed = 42.0,
    boxLocal = false,
    cornerPier = 1.2, // solid masonry at both ends of every wall above the shopfronts (box-local mode)
    // Issue #240: far-detail fade, opt-in per material — see
    // createCurtainWallMaterial. Part of the cache key.
    farFade = false
  } = opts;

  const cacheKey = `${stoneColor}_${trimColor}_${windowWidth}_${floorHeight}_${litProbability}_${warmth}_${crownGlowHeight}_${seed}_${boxLocal}_${cornerPier}_${farFade}`;
  if (_preWarCache.has(cacheKey)) {
    return _preWarCache.get(cacheKey);
  }

  const mat = new THREE.MeshStandardNodeMaterial({
    metalness: 0.06,
    roughness: 0.76
  });

  // The style's parameters are uniforms (not baked-in constants), so every masonry style compiles to one shader
  const cStone = uniform(new THREE.Color(stoneColor));
  const cTrim = uniform(new THREE.Color(trimColor));
  const cGlass = uniform(new THREE.Color(windowGlassColor));
  const cCrown = uniform(new THREE.Color(crownGlowColor));
  const uWindowWidth = uniform(windowWidth);
  const uFloorHeight = uniform(floorHeight);
  const uLitProbability = uniform(litProbability);
  const uWarmth = uniform(warmth);
  const uCrownGlowHeight = uniform(crownGlowHeight);
  const uSeed = uniform(seed);
  const cSoot = color(0x4a4236);
  const cWarmWindow = color(0xffcf86);
  const cCoolWindow = color(0xcfe2ff);
  const cCanyonBounce = color(0xe89c68);

  const halfWinX = (1.0 - windowRatioX) * 0.5;
  const halfWinY = (1.0 - windowRatioY) * 0.5;

  mat.aoNode = canyonSkyAONode();

  // The facade cell, the window opening and the apartment behind it are built once and shared by every output below,
  // so the shader carries a single copy of them (and evaluates the interior mapping once per pixel)
  const facade = facadeCell(uWindowWidth, uFloorHeight, boxLocal, cornerPier);
  const { isRoof, uCoord, vCoord, gridV, cellId, cellUV, fw, bayWidth, isGroundFloor, solid, back, blank, door, tone } = facade;
  const { wallS, wallW, wallH, fromTop, boxSeed, coping } = facade;
  const open = float(1.0).sub(solid).mul(float(1.0).sub(door)); // 0 in the corner piers, blank walls & doorways
  const front = float(1.0).sub(back).sub(blank).max(0.0); // street fronts (band courses, sills under the band...)
  const effHalfX = mix(float(halfWinX), float(0.11), isGroundFloor);
  const effHalfY = mix(float(halfWinY), float(0.10), isGroundFloor);
  // Glazing UV inside the window opening, the 3D apartment behind it and the storefront lighting
  const winUV = clamp(
    vec2(
      cellUV.x.sub(effHalfX).div(max(0.01, float(1.0).sub(effHalfX.mul(2.0)))),
      cellUV.y.sub(effHalfY).div(max(0.01, float(1.0).sub(effHalfY.mul(2.0))))
    ),
    vec2(0.0),
    vec2(1.0)
  );
  const aptRoom = evaluateApartmentInterior(uCoord, vCoord, winUV, cellId, bayWidth, uFloorHeight, uSeed, uWarmth, uLitProbability.mul(0.62), fw);
  const shopLit = step(0.24, hash2D(cellId.add(vec2(uSeed, 19.4))));
  const bulbCol = mix(cCoolWindow, cWarmWindow, step(float(1.0).sub(uWarmth), hash2D(cellId.add(vec2(uSeed.mul(1.9), 83.1)))));
  // Window AC units (~12% of upper-floor windows), none in the floor the band course covers
  const beltFloor = step(5.0, mod(floor(gridV), 6.0)).mul(front);
  const acRand = hash2D(cellId.add(vec2(uSeed.mul(1.3).add(7.1), 91.7)));
  const hasAC = step(0.88, acRand).mul(float(1.0).sub(isGroundFloor)).mul(float(1.0).sub(isRoof)).mul(open).mul(float(1.0).sub(beltFloor));

  // Issue #240: fade factor + flat colour (stone base with the
  // per-building tone, hazed 25% toward the horizon). Only built
  // when this material opted in; otherwise the shader below is
  // exactly the pre-#240 one.
  const fadeF = farFade ? farFadeFactorNode() : null;
  const fadeOff = farFade ? float(1.0).sub(fadeF) : null;
  const flatCol = farFade
    ? mix(cStone.mul(float(0.85).add(tone.mul(0.3))), cityUniforms.uSkyHorizonColor, 0.25)
    : null;

  mat.colorNode = Fn(() => {
    const oneMinusEffX = float(1.0).sub(effHalfX);
    const oneMinusEffY = float(1.0).sub(effHalfY);

    const inX = filteredPulse(cellUV.x, effHalfX, oneMinusEffX, fw.x).mul(open);
    const inY = filteredPulse(cellUV.y, effHalfY, oneMinusEffY, fw.y);

    // Horizontal cornice belt every 6 floors (street fronts only) + ground floor storefront fascia at top of floor 0
    const cornicePhase = fract(gridV.div(6.0));
    const isCornice = max(
      filteredPulse(cornicePhase, 0.86, 1.0, fw.y.div(6.0)).mul(front),
      isGroundFloor.mul(filteredPulse(cellUV.y, 0.86, 1.0, fw.y))
    );

    // Double-hung meeting rail on upper floors + storefront transom & mullions on ground floor
    const sashBarY = lineAA(cellUV.y.sub(0.52), 0.012).mul(float(1.0).sub(isGroundFloor));
    const sashBarX = lineAA(cellUV.x.sub(0.50), 0.009).mul(float(1.0).sub(isGroundFloor)).mul(0.55);
    const storeTransom = lineAA(cellUV.y.sub(0.70), 0.015).mul(isGroundFloor);
    const storeMullion = lineAA(fract(cellUV.x.mul(2.0)).sub(0.5), 0.018).mul(isGroundFloor);
    const sashMask = clamp(max(max(sashBarY, sashBarX), max(storeTransom, storeMullion)), 0.0, 1.0);

    // Protruding Window Air-Conditioner Unit, sitting on the sill (see hasAC)
    const acMinX = float(0.31);
    const acMaxX = float(0.69);
    const acMinY = effHalfY;
    const acMaxY = effHalfY.add(0.22);
    const inACBox = filteredPulse(cellUV.x, acMinX, acMaxX, fw.x)
      .mul(filteredPulse(cellUV.y, acMinY, acMaxY, fw.y))
      .mul(hasAC);
    const acUV = clamp(
      vec2(cellUV.x.sub(acMinX).div(0.38), cellUV.y.sub(acMinY).div(0.22)),
      vec2(0.0),
      vec2(1.0)
    );
    const acGrille = smoothstep(0.08, 0.16, acUV.x).mul(float(1.0).sub(smoothstep(0.84, 0.92, acUV.x)))
      .mul(smoothstep(0.14, 0.22, acUV.y)).mul(float(1.0).sub(smoothstep(0.84, 0.92, acUV.y)));
    const acSlats = fract(acUV.y.mul(6.0));
    const acPlastic = mix(color(0xf0eee8), color(0xcac6bc), fract(acRand.mul(7.3)));
    const acColor = acPlastic.mul(mix(float(1.0), mix(float(0.38), float(0.75), acSlats), acGrille));
    const acUnderShadow = filteredPulse(cellUV.x, acMinX.sub(0.02), acMaxX.add(0.02), fw.x)
      .mul(filteredPulse(cellUV.y, effHalfY.sub(0.09), effHalfY, fw.y))
      .mul(hasAC).mul(0.42);

    const isWindowOpening = inX.mul(inY).mul(float(1.0).sub(isRoof)).mul(float(1.0).sub(isCornice));
    const isWindowGlass = isWindowOpening.mul(float(1.0).sub(sashMask)).mul(float(1.0).sub(inACBox));

    // Anti-Aliased Running-Bond Brickwork & Ashlar Stone Coursing
    const brickH = 0.24;
    const brickL = 0.56;
    const rowCoord = vCoord.div(brickH);
    const courseRow = floor(rowCoord);
    const colCoord = uCoord.div(brickL).add(mod(courseRow, 2.0).mul(0.5));
    // Rear, court & lot-line walls are plain common brick (red-brown or buff by building); lot-line walls weather in
    // patches of grey parging (worked out on those walls only), some are parged all over
    const backBrick = mix(
      mix(color(0x6c3d30), color(0x8a503e), fract(tone.mul(7.31))),
      mix(color(0x9a8669), color(0xb09a7a), fract(tone.mul(5.17))),
      step(0.58, tone)
    );
    const parged = float(0.0).toVar();
    If(blank.mul(back).greaterThan(0.5), () => {
      const pargePatch = smoothstep(0.6, 0.76, noise2D(vec2(uCoord.mul(0.11), vCoord.mul(0.07)).add(tone.mul(37.0))));
      parged.assign(max(step(0.74, fract(tone.mul(3.7))), pargePatch.mul(0.85)));
    });
    const backTint = mix(backBrick, color(0x8f8b84), parged);
    const mortarJoint = max(
      gridLine(colCoord.mul(brickL), brickL, 0.016),
      gridLine(vCoord, brickH, 0.016)
    ).mul(float(1.0).sub(isRoof)).mul(float(1.0).sub(parged)).mul(float(1.0).sub(coping));

    // Per-brick tint fades out once bricks shrink to a pixel (and soot streaks once they do), so neither can shimmer
    const uFw = fwidth(uCoord);
    const brickVar = float(1.0).sub(smoothstep(0.5, 1.0, max(uFw.div(brickL), fwidth(rowCoord))));
    const brickCell = vec2(floor(colCoord), courseRow);
    const brickRnd = hash2D(brickCell.add(vec2(uSeed, 5.3))).sub(0.5).mul(brickVar);
    const brickWarmShift = hash2D(brickCell.add(vec2(17.1, uSeed))).sub(0.5).mul(0.12).mul(brickVar);
    const brickShiftVec = vec3(float(1.0).add(brickWarmShift), float(1.0), float(1.0).sub(brickWarmShift));

    const streakNoise = mix(float(0.5), noise2D(vec2(uCoord.mul(1.4), vCoord.mul(0.05))), float(1.0).sub(smoothstep(0.5, 1.0, uFw.mul(1.4))));
    const sootDirt = smoothstep(0.25, 0.78, streakNoise).mul(float(1.0).sub(smoothstep(0.0, 180.0, vCoord))).mul(0.36);

    const lintelShadow = smoothstep(oneMinusEffY.sub(0.14), oneMinusEffY, cellUV.y).mul(0.58);
    const jambShadow = float(1.0).sub(smoothstep(effHalfX, effHalfX.add(0.08), cellUV.x)).mul(0.42);
    // No sills in the floor the band course covers
    const sillSpan = filteredPulse(cellUV.x, effHalfX.sub(0.045), oneMinusEffX.add(0.045), fw.x).mul(open).mul(float(1.0).sub(beltFloor));
    const isSillTop = filteredPulse(cellUV.y, effHalfY.sub(0.032), effHalfY, fw.y).mul(sillSpan);
    const isSillUnderShadow = filteredPulse(cellUV.y, effHalfY.sub(0.075), effHalfY.sub(0.032), fw.y).mul(sillSpan);

    const corniceShadow = smoothstep(0.76, 0.86, cornicePhase).mul(0.32).mul(front);

    const canyonBand = smoothstep(0.0, 14.0, vCoord).mul(float(1.0).sub(smoothstep(22.0, 75.0, vCoord)));
    const canyonGlow = cCanyonBounce.mul(canyonBand.mul(cityUniforms.uCanyonBounce).mul(0.22));

    // Faded painted advertisement ("ghost sign") high on some lot-line walls: a panel with a line of tall block letters
    // over a smaller one, flaking off the brick. The lettering is only worked out inside the panel.
    const signW = min(wallW.sub(3.0), 18.0);
    const signH = min(min(wallH.mul(0.3), signW.mul(0.42)), 6.5);
    const hasSign = blank.mul(back).mul(float(1.0).sub(step(0.74, fract(tone.mul(3.7)))))
      .mul(step(0.8, fract(tone.mul(13.7).add(boxSeed.mul(0.618)))))
      .mul(step(5.0, signW)).mul(step(2.6, signH));
    const su = wallS.sub(wallW.sub(signW).mul(0.5)).div(signW); // 0..1 across the panel
    const sv = fromTop.sub(1.2).div(signH); // 0..1 down the panel
    const signFw = vec2(fwidth(su), fwidth(sv));
    const signPaint = vec4(0.0).toVar();
    If(hasSign.mul(step(0.0, su)).mul(step(su, 1.0)).mul(step(0.0, sv)).mul(step(sv, 1.0)).greaterThan(0.5), () => {
      const pal = fract(tone.mul(29.3));
      const ground = mix(mix(color(0xd3c9ae), color(0x86392b), step(0.5, pal)), color(0x2b3340), step(0.8, pal));
      const ink = mix(mix(color(0x6b2a20), color(0xddd2b6), step(0.5, pal)), color(0xd5c086), step(0.8, pal));
      const border = float(1.0).sub(filteredPulse(su, 0.02, 0.98, signFw.x).mul(filteredPulse(sv, 0.045, 0.955, signFw.y)));
      // Block letters: a vertical at the left (or middle) and maybe the right, bars at the top / middle / bottom
      const lettering = (v0, v1, line) => {
        const glyphW = signH.mul((v1 - v0) * 0.64);
        const n = floor(signW.mul(0.86).div(glyphW));
        const gx = su.mul(signW).sub(signW.sub(n.mul(glyphW)).mul(0.5)).div(glyphW);
        const fy = sv.sub(v0).div(v1 - v0);
        const wx = signFw.x.mul(signW).div(glyphW);
        const wy = signFw.y.div(v1 - v0);
        const fx = fract(gx);
        const h1 = hash2D(vec2(floor(gx).add(line * 31.0), tone.mul(91.0)));
        const h2 = hash2D(vec2(floor(gx).add(line * 31.0 + 7.0), tone.mul(53.0)));
        const verticals = max(
          max(filteredPulse(fx, 0.1, 0.28, wx).mul(step(0.22, h1)), filteredPulse(fx, 0.41, 0.59, wx).mul(step(h1, 0.22))),
          filteredPulse(fx, 0.72, 0.9, wx).mul(step(0.45, h2))
        );
        const bars = max(
          max(filteredPulse(fy, 0.0, 0.17, wy).mul(step(0.35, fract(h1.mul(7.0)))), filteredPulse(fy, 0.42, 0.58, wy).mul(step(0.5, fract(h2.mul(5.0))))),
          filteredPulse(fy, 0.83, 1.0, wy).mul(step(0.4, fract(h1.mul(3.0))))
        ).mul(filteredPulse(fx, 0.1, 0.9, wx));
        const inText = step(0.0, gx).mul(step(gx, n)).mul(step(0.0, fy)).mul(step(fy, 1.0)).mul(step(0.1, fract(h2.mul(11.0))));
        return max(verticals, bars).mul(inText);
      };
      const letters = max(lettering(0.14, 0.56, 0), lettering(0.66, 0.86, 1));
      const flake = smoothstep(0.5, 0.74, noise2D(vec2(wallS.mul(0.7), fromTop.mul(1.1)).add(tone.mul(31.0))));
      const cover = mix(float(0.34), float(0.66), fract(tone.mul(7.7))).mul(float(1.0).sub(flake.mul(0.9)));
      signPaint.assign(vec4(mix(ground, ink, max(letters, border)), cover));
    });

    const wallTint = mix(mix(cStone, backTint, back), signPaint.xyz, signPaint.w);
    // Trim stone on the band courses, the storefront fascia and the coping capping every wall
    const trimMix = max(isCornice.mul(0.62).add(isGroundFloor.mul(0.28)), coping.mul(0.8));
    const masonryTint = mix(wallTint, cTrim, trimMix)
      .mul(brickRnd.mul(0.14).add(1.0))
      .mul(brickShiftVec);
    const masonryWithMortar = mix(masonryTint, masonryTint.mul(0.62), mortarJoint);
    const masonryWeathered = mix(masonryWithMortar, cSoot, sootDirt)
      .mul(float(1.0).sub(corniceShadow))
      .mul(float(1.0).sub(isSillUnderShadow.mul(0.42)))
      .mul(float(1.0).sub(acUnderShadow))
      .add(cityUniforms.uSunColor.mul(isSillTop.mul(0.24)))
      .add(canyonGlow);

    // Upper apartment floors use 3D interior mapping behind grimy soda-lime glazing;
    // ground-floor shops use 2D reflective storefront glass
    const pooledDirt = float(1.0).sub(smoothstep(0.0, 0.32, winUV.y)).mul(0.36);
    // Grimy soda-lime glazing film (SkyscraperGenerator.js line 1688): baseline haze so panes read as glass, not open holes
    const upperGrime = float(0.52).add(sootDirt.mul(0.35)).add(pooledDirt).clamp(0.0, 0.90);

    const viewDir = normalize(cameraPosition.sub(positionWorld));
    const fresnel = pow(clamp(float(1.0).sub(abs(dot(viewDir, normalWorldGeometry))), 0.0, 1.0), 2.0);
    const recessShade = float(1.0).sub(max(lintelShadow, jambShadow));

    const upperGlassBase = mix(aptRoom.xyz.mul(color(0xb6c6bf)), cGlass, upperGrime);
    const shopShelves = float(1.0).sub(step(0.76, fract(winUV.y.mul(3.0))).mul(0.34));
    const shopInterior = bulbCol.mul(smoothstep(0.05, 0.92, winUV.y).mul(0.48).add(0.24)).mul(shopShelves).mul(shopLit);
    const shopGlassBase = mix(cGlass, shopInterior, float(0.62).mul(float(1.0).sub(pooledDirt)));
    const glassBase = mix(upperGlassBase, shopGlassBase, isGroundFloor);
    const glassCol = mix(glassBase, cityUniforms.uSkyHorizonColor, fresnel.mul(0.52).add(0.08)).mul(recessShade);

    const frameCol = masonryTint.mul(0.46).mul(recessShade);
    const roofNoise = noise2D(positionWorld.xz.mul(0.35));
    const roofCol = mix(cTrim.mul(0.42), cTrim.mul(0.62), roofNoise);

    const wallOrRoof = mix(masonryWeathered, roofCol, isRoof);
    const withFrames = mix(wallOrRoof, frameCol, isWindowOpening.mul(sashMask));
    const withGlass = mix(withFrames, glassCol, isWindowGlass);
    const withAC = mix(withGlass, acColor, inACBox);

    // Entrance of a residential front: painted panel door under a glazed transom, in a stone surround (door bay only)
    const finalCol = withAC.toVar();
    If(door.greaterThan(0.5), () => {
      const inDoorway = filteredPulse(cellUV.x, 0.27, 0.73, fw.x).mul(filteredPulse(cellUV.y, 0.065, 0.8, fw.y));
      const surround = filteredPulse(cellUV.x, 0.21, 0.79, fw.x).mul(filteredPulse(cellUV.y, 0.0, 0.86, fw.y));
      const transom = filteredPulse(cellUV.y, 0.67, 0.78, fw.y);
      const doorRnd = fract(tone.mul(11.3));
      const doorPaint = mix(
        mix(color(0x1c1b1a), color(0x4c2018), step(0.35, doorRnd)),
        mix(color(0x203528), color(0x6a4628), step(0.8, doorRnd)),
        step(0.6, doorRnd)
      );
      // Meeting stiles & lock rail (box-filtered with the cell footprint: no derivatives in this branch)
      const doorPanels = max(filteredPulse(cellUV.x, 0.494, 0.506, fw.x), filteredPulse(cellUV.y, 0.39, 0.41, fw.y));
      const doorCol = mix(doorPaint.mul(float(1.0).sub(doorPanels.mul(0.5))), mix(cGlass, cityUniforms.uSkyHorizonColor, 0.18), transom);
      finalCol.assign(mix(mix(withAC, cTrim.mul(0.85), surround), doorCol, inDoorway));
    });
    // Issue #240: past the fade band the wall is its flat colour.
    return farFade ? mix(finalCol, flatCol, fadeF) : finalCol;
  })();

  mat.roughnessNode = Fn(() => {
    const belt = filteredPulse(gridV.div(6.0), 0.86, 1.0, fw.y.div(6.0)).mul(front);
    const inX = filteredPulse(cellUV.x, halfWinX, 1.0 - halfWinX, fw.x).mul(open).mul(float(1.0).sub(belt));
    const inY = filteredPulse(cellUV.y, halfWinY, 1.0 - halfWinY, fw.y);
    const isWindow = inX.mul(inY).mul(float(1.0).sub(isRoof));

    const winY = clamp(cellUV.y.sub(halfWinY).div(max(0.01, 1.0 - 2.0 * halfWinY)), 0.0, 1.0);
    const pooledRough = float(1.0).sub(smoothstep(0.0, 0.32, winY)).mul(0.38);
    const glassRough = float(0.14).add(pooledRough);

    const stoneGrain = noise2D(vec2(uCoord.mul(8.0), vCoord.mul(8.0))).mul(0.12);
    return mix(float(0.78).add(stoneGrain), glassRough, isWindow);
  })();

  // Hardware derivative bumpNormal for domed brickwork, stone courses, recessed windows & AC louvers. Edges ramp over
  // >= 2px and the fine brick & louver relief fades before it shrinks to pixels: sharper height steps turn into
  // derivative sparkles that crawl along every mortar joint & sill as the camera moves
  mat.normalNode = Fn(() => {
    const camDist = length(positionWorld.sub(cameraPosition));
    const detailFade = float(1.0).sub(smoothstep(16.0, 150.0, camDist)).mul(float(1.0).sub(isRoof))
      .mul(float(1.0).sub(smoothstep(0.03, 0.1, max(fw.x, fw.y))));
    const ramp = fw.mul(2.0);
    const footprint = max(fwidth(uCoord), fwidth(vCoord)); // Meters per pixel

    // Stone band course every 6 floors on street fronts: no window recesses, sills or AC units in it
    const belt = filteredPulse(gridV.div(6.0), 0.86, 1.0, ramp.y.div(6.0)).mul(front);
    const inX = filteredPulse(cellUV.x, effHalfX, float(1.0).sub(effHalfX), ramp.x).mul(open).mul(float(1.0).sub(belt));
    const inY = filteredPulse(cellUV.y, effHalfY, float(1.0).sub(effHalfY), ramp.y);
    const isWindow = inX.mul(inY);

    const brickH = 0.24;
    const brickL = 0.56;
    const rowCoord = vCoord.div(brickH);
    const courseRow = floor(rowCoord);
    const colCoord = uCoord.div(brickL).add(mod(courseRow, 2.0).mul(0.5));
    const distU = float(0.5).sub(abs(fract(colCoord).sub(0.5))).mul(brickL);
    const distV = float(0.5).sub(abs(fract(rowCoord).sub(0.5))).mul(brickH);
    const brickDome = smoothstep(0.0, 0.018, distU).mul(smoothstep(0.0, 0.018, distV)).mul(0.0045)
      .mul(float(1.0).sub(smoothstep(0.006, 0.012, footprint)));

    const sillLedge = filteredPulse(cellUV.y, effHalfY.sub(0.032), effHalfY, ramp.y).mul(inX).mul(0.016);
    const corniceLedge = belt.mul(0.022);

    const inACBox = filteredPulse(cellUV.x, 0.31, 0.69, ramp.x)
      .mul(filteredPulse(cellUV.y, effHalfY, effHalfY.add(0.22), ramp.y))
      .mul(hasAC);
    const acLouverHeight = fract(cellUV.y.sub(effHalfY).div(0.22).mul(6.0)).mul(0.012)
      .mul(float(1.0).sub(smoothstep(0.012, 0.025, footprint)));

    const wallHeight = brickDome.mul(float(1.0).sub(coping)).add(sillLedge).add(corniceLedge).add(coping.mul(0.024));
    const totalHeight = mix(wallHeight, acLouverHeight.mul(inACBox), isWindow);

    return bumpNormal(totalHeight.mul(detailFade));
  })();

  mat.emissiveNode = Fn(() => {
    // The glow stays a hair inside the glazing
    const glowHalfX = mix(float(halfWinX + 0.015), float(0.12), isGroundFloor);
    const glowHalfY = mix(float(halfWinY + 0.015), float(0.11), isGroundFloor);

    const inX = filteredPulse(cellUV.x, glowHalfX, float(1.0).sub(glowHalfX), fw.x).mul(open);
    const inY = filteredPulse(cellUV.y, glowHalfY, float(1.0).sub(glowHalfY), fw.y);
    const isCornice = max(
      filteredPulse(fract(gridV.div(6.0)), 0.86, 1.0, fw.y.div(6.0)).mul(front),
      isGroundFloor.mul(filteredPulse(cellUV.y, 0.86, 1.0, fw.y))
    );

    const sashBarY = lineAA(cellUV.y.sub(0.52), 0.014).mul(float(1.0).sub(isGroundFloor));
    const sashBarX = lineAA(cellUV.x.sub(0.50), 0.010).mul(float(1.0).sub(isGroundFloor)).mul(0.55);
    const storeTransom = lineAA(cellUV.y.sub(0.70), 0.016).mul(isGroundFloor);
    const storeMullion = lineAA(fract(cellUV.x.mul(2.0)).sub(0.5), 0.020).mul(isGroundFloor);
    const sashMask = clamp(max(max(sashBarY, sashBarX), max(storeTransom, storeMullion)), 0.0, 1.0);

    const inACBox = filteredPulse(cellUV.x, 0.31, 0.69, fw.x)
      .mul(filteredPulse(cellUV.y, glowHalfY, glowHalfY.add(0.22), fw.y))
      .mul(hasAC);

    const isWindow = inX.mul(inY)
      .mul(float(1.0).sub(isRoof))
      .mul(float(1.0).sub(isCornice))
      .mul(float(1.0).sub(sashMask))
      .mul(float(1.0).sub(inACBox));

    const shopShelves = float(1.0).sub(step(0.76, fract(winUV.y.mul(3.0))).mul(0.32));
    const vertGrad = smoothstep(0.08, 0.92, winUV.y).mul(0.62).add(0.28);
    const shopEmit = bulbCol.mul(shopLit).mul(vertGrad).mul(shopShelves).mul(0.58);

    const viewDir = normalize(cameraPosition.sub(positionWorld));
    const fresnel = pow(clamp(float(1.0).sub(abs(dot(viewDir, normalWorldGeometry))), 0.0, 1.0), 1.8);
    const transmission = float(1.0).sub(fresnel.mul(0.82));

    const winEmit = mix(aptRoom.xyz.mul(aptRoom.w).mul(0.76), shopEmit, isGroundFloor)
      .mul(transmission)
      .mul(isWindow)
      .mul(cityUniforms.uInteriorGlow);

    const crownMask = smoothstep(uCrownGlowHeight, uCrownGlowHeight.add(26.0), vCoord).mul(float(1.0).sub(isRoof.mul(0.5)));
    const crownFlood = cCrown.mul(crownMask).mul(cityUniforms.uInteriorGlow).mul(0.55);

    // Lit hallway behind the entrance transom
    const transomGlow = door.mul(filteredPulse(cellUV.x, 0.27, 0.73, fw.x)).mul(filteredPulse(cellUV.y, 0.67, 0.78, fw.y));
    const doorEmit = cWarmWindow.mul(transomGlow).mul(cityUniforms.uInteriorGlow).mul(0.32);

    // Issue #240: window + door glow fade with the wall; the crown
    // flood (a height glow, not window detail) is left alone.
    return farFade
      ? winEmit.mul(fadeOff).add(crownFlood).add(doorEmit.mul(fadeOff))
      : winEmit.add(crownFlood).add(doorEmit);
  })();

  _preWarCache.set(cacheKey, mat);
  return mat;
}

// Issue #105: real-text sign atlases, injected by the Taipei boot
// (js/taipei-signs.js paints them; taipei-boot.js builds the canvas
// textures). This module is on the Pages preload list and may not
// import the signs module, so the textures arrive through this setter
// instead — the same injection pattern as the landmark factories.
// Null (NYC, gallery, any boot that never sets them) keeps the
// procedural-glyph treatment everywhere.
let _taipeiSignAtlases = { band: null, blade: null };
export function setTaipeiSignAtlases(band, blade, roof = null, tower = null) {
  _taipeiSignAtlases = { band: band || null, blade: blade || null, roof: roof || null, tower: tower || null };
}
export function getTaipeiSignAtlases() {
  return _taipeiSignAtlases;
}
// 1×1 white placeholder so the sign shader graph is valid even when
// no atlas is injected (the uSignText mix factor is 0 then and the
// placeholder is never visible).
let _signFallbackTex = null;
function signFallbackTexture() {
  if (!_signFallbackTex) {
    _signFallbackTex = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
    _signFallbackTex.needsUpdate = true;
  }
  return _signFallbackTex;
}
// Band atlas grid, mirrored from js/taipei-signs.js (BAND_ATLAS /
// TAIPEI_BAND_SIGNS): 8 cols × 15 rows of plates, 113 plates, plate row
// counted from the texture's bottom. The node suite source-pins these
// literals against the signs module — change them together.
// Issue #376: the band pool grows 96 → 113 (17 new real-brand plates,
// appended at the end); the grid grows 8×12 → 8×15 (120 cells hold
// 113 plates with 7 spare — 113 is prime, so no rectangle fills
// exactly).
const SIGN_BAND_COLS = 8.0;
const SIGN_BAND_ROWS = 15.0;
const SIGN_BAND_PLATES = 113.0;
// Sample one band plate for a shop bay: the plate is chosen by a
// seed/bay hash (deterministic — the same bay shows the same shop on
// every load), and the plate UV spans exactly the panel zone the
// glyph bars used to occupy (cellUV x 0.035–0.965, y 0.775–0.995),
// inset a touch inside the atlas cell against mip bleeding.
// Issue #423: the tile material's ground-floor call sites pass the
// shop unit's width in bays as unitSize — the art then keeps its
// natural 1-bay width, centred in the unit's panel zone, instead of
// stretching across the unit (see the remap inside).
// Issue #378: the lot's brand (aBandPlate, set by createFacadeBoxes
// from the lot's sign plates — see js/buildings.js pickLotSignPlates)
// wins over the per-bay hash pick when present (≥ 0), so a shop's
// surface band shows the same brand as its blade. -1 (no plate —
// Manhattan, the gallery, any box without one) keeps the hash pick.
// Issue #380: upper-floor shop floors for the tile shophouse material.
// A facade box may carry upper shop floors (aUpperShops: 0, 1 or 2,
// set by createFacadeBoxes from the lot's upper-shop pick — see
// js/buildings.js upperShopPick) with one band plate per floor
// (aBandPlate2 for floor 1, the second floor; aBandPlate3 for floor
// 2, the third). gridV is the floor index, so floor 1 is gridV in
// [1,2) and floor 2 gridV in [2,3). Returns the shop-floor mask (the
// ground floor OR an upper shop floor — the storefront glass, the
// shop interior and the sign band paint on those cells) and the
// effective band-plate attribute for this fragment's floor. Boxes
// without the attributes (Manhattan, the gallery — createFacadeBoxes
// fills -1/0) keep the old ground-floor-only behaviour.
function upperShopFloor(cell) {
  const upperShops = attribute('aUpperShops', 'float');
  const floor1 = step(1.0, cell.gridV).mul(float(1.0).sub(step(2.0, cell.gridV)));
  const floor2 = step(2.0, cell.gridV).mul(float(1.0).sub(step(3.0, cell.gridV)));
  const isUpper = floor1.mul(step(0.5, upperShops)).add(floor2.mul(step(1.5, upperShops)));
  const isShopFloor = clamp(cell.isGroundFloor.add(isUpper), 0.0, 1.0);
  const upperPlate = mix(attribute('aBandPlate2', 'float'), attribute('aBandPlate3', 'float'), floor2);
  const plateAttr = mix(attribute('aBandPlate', 'float'), upperPlate, isUpper);
  return { isShopFloor, plateAttr };
}
const bandPlateColor = (cellUV, cellId, boxSeed, atlasTex, bandPlateAttr = attribute('aBandPlate', 'float'), unitSize = float(1.0)) => {
  const hp = hash2D(vec2(cellId.x.mul(5.13), boxSeed.mul(9.31)));
  let plate = floor(hp.mul(SIGN_BAND_PLATES));
  plate = mix(plate, bandPlateAttr, step(0.0, bandPlateAttr));
  const colI = mod(plate, SIGN_BAND_COLS);
  const rowB = floor(plate.div(SIGN_BAND_COLS));
  const inset = float(0.03);
  // Issue #423 rework: a multi-bay shop unit passes its width in
  // bays as unitSize (> 1) with cellUV.x spanning the whole unit —
  // sampling the plate across that full span stretched the art
  // sideways (a logo plate smeared ~4x on a 4-bay unit). The art
  // keeps the width it has on a 1-bay unit — 1/unitSize of the
  // unit's panel zone — centred in the zone; past that span bu
  // clamps to the plate's edge, so the plate's own background (its
  // edge texels) fills the rest of the band. unitSize 1 (the
  // default) leaves the sampling exactly as it was.
  const buSpan = clamp(cellUV.x.sub(0.035).div(0.93), 0.0, 1.0);
  const bu = clamp(buSpan.sub(0.5).mul(unitSize).add(0.5), 0.0, 1.0);
  const bv = clamp(cellUV.y.sub(0.775).div(0.22), 0.0, 1.0);
  const auv = vec2(
    colI.add(inset).add(bu.mul(float(1.0).sub(inset.mul(2.0)))).div(SIGN_BAND_COLS),
    rowB.add(inset).add(bv.mul(float(1.0).sub(inset.mul(2.0)))).div(SIGN_BAND_ROWS)
  );
  return texture(atlasTex, auv).rgb;
};

/**
 * Taiwan shophouse material set (issue #17, family indices 6–9 in
 * js/buildings.js — selected only by the Taipei planner; Manhattan never
 * assigns them). ONE parameterized factory renders the four iconic Taiwan
 * types the user picked, differing by opts (palette, tile module, window
 * density, balcony motif, ground-floor treatment):
 *   6 tile shophouse — the user's Street View reference: small square
 *     ceramic tiles (off-white / cream / beige / pale grey by per-building
 *     tone), beige accent bay columns, aluminium window grid with a dense
 *     speckle of external AC boxes, PAINTED semi-circular balcony parapets
 *     stacked in hash-chosen bay columns.
 *   7 arcade shophouse （騎樓） — red-brown brick-tone tiles, wider piers
 *     and a deeper ground-floor recess so the frontage reads as an arcade.
 *   8 walk-up slab — beige/brown 70s–80s tile, denser window grid, window
 *     security-grille speckle, straight rail balconies.
 *   9 pebble-dash mid-rise （洗石子） — speckled washed-stone concrete,
 *     plain ribbon windows, no balconies, muted signage.
 * Balconies are PAINTED in every type (the facade-box system has no 3D
 * relief): arc/rail shading, rim highlight, underside shadow. Ground
 * floors are shops: glazed storefronts under a signage band of coloured
 * panels carrying abstract glyph bars — procedural blocks, never rendered
 * text (the same stylization as the prewar ghost signs). Rear / lot-line
 * walls fall back to plain plaster, as on the real blocks.
 *
 * Issue #105: when the Taipei boot injects the real-text sign atlases
 * (setTaipeiSignAtlases below — canvas textures painted by
 * js/taipei-signs.js), the band panels sample the atlas instead: one
 * real shop name per bay, picked by the same seed/bay hashes, so a
 * shop keeps its name on every load. The glyph bars remain the
 * fallback wherever no atlas is injected (NYC, the gallery).
 */
function createTileShophouseMaterial(opts = {}) {
  const {
    windowGlassColor = 0x1b2833,
    windowWidth = 2.55,
    floorHeight = 3.35,
    windowRatioX = 0.54,
    windowRatioY = 0.56,
    litProbability = 0.52,
    warmth = 0.84,
    seed = 137.7,
    boxLocal = true,
    cornerPier = 0.55,
    // Style parameters (defaults = family 6, the tile shophouse):
    tilePalette = [0xe9e2d0, 0xe3d6ba, 0xdbc7a6, 0xd2ccc0],
    accentColor = 0xc9a582,
    accentEvery = 3, // accent band every Nth bay column; 0 disables
    // Issue #256: newer-apartment treatments (families 10/11 only).
    // floorBandColor paints a dark horizontal spandrel band under
    // every upper window (the modern slab's dark window bands); 0
    // disables. latticeColor draws a decorative grille panel above
    // the window on latticeEvery-th bay columns (the neoclassical
    // tower's lattice inserts); 0 disables. pilaster strengthens
    // the accent columns into full-height stone fins (same columns
    // accentEvery picks) with a shadow edge.
    floorBandColor = 0,
    floorBandTop = 0.22,
    latticeColor = 0,
    latticeEvery = 0,
    latticeProb = 0.8,
    pilaster = 0,
    pilasterColor = 0xd8d2c4,
    trimColor = 0xb0a184,
    tileModule = 0.3, // ceramic tile size in metres
    // Issue #108: vertical tile module in metres — defaults to the
    // square module above. The 二丁掛 strip tile (family 13) sets a
    // shorter vertical module, so the grid draws long horizontal strips
    // (0.45 x 0.12 m — the real 6 x 22.7 cm module at this factory's
    // stylization, the same ~2x exaggeration as the 0.30 m square).
    tileModuleY = tileModule,
    pebble = 0, // 0..1 washed-stone speckle replacing the tile grid
    acThreshold = 0.70, // AC box when the per-window hash exceeds this
    grilleProb = 0.06, // share of upper windows with a security grille
    balconyStyle = 0, // 0 semi-circular parapet, 1 straight rail, 2 none
    balconyThreshold = 0.52, // balcony column when the column hash exceeds this
    balconyPalette = [0xd8cfba, 0xcabfa8],
    signRate = 1.0, // share of shop bays carrying a coloured sign panel
    recess = 0.38, // ground-floor recess shadow depth (arcade depth)
    // Issue #430: per-unit storefront treatment variety on the ground
    // floor (lit / dim / shuttered / bright + readable doors) — opt-in
    // per family via the facades table (the five recess families
    // 6/8/9/12/13 only; F7 arcade and the 10/11 lobbies keep the old
    // flat treatment). The cache key is JSON.stringify(opts), so the
    // flag splits cache slots automatically.
    shopVariety = 0,
    wallRoughness = 0.60,
    // Issue #240: far-detail fade, opt-in per material — see
    // createCurtainWallMaterial. The cache key is JSON.stringify(opts),
    // so the flag splits cache slots automatically.
    farFade = false
  } = opts;

  // Issue #105: the real-text band is part of the material, so the
  // atlas-injected and glyph variants must not share a cache slot.
  const bandAtlasTex = _taipeiSignAtlases.band || signFallbackTexture();
  const uSignText = uniform(_taipeiSignAtlases.band ? 1 : 0);

  const cacheKey = JSON.stringify(opts) + '|signtext:' + (_taipeiSignAtlases.band ? '1' : '0');
  if (_tileShophouseCache.has(cacheKey)) {
    return _tileShophouseCache.get(cacheKey);
  }

  const uWindowWidth = uniform(windowWidth);
  const uFloorHeight = uniform(floorHeight);
  const uRatioX = uniform(windowRatioX);
  const uRatioY = uniform(windowRatioY);
  const uLitProb = uniform(litProbability);
  const uWarmth = uniform(warmth);
  const uBoxSeed = uniform(seed);

  // Issue #240: fade factor (0 nearby, 1 past the far band), shared
  // by the colour + emissive nodes. Only built when opted in.
  const fadeF = farFade ? farFadeFactorNode() : null;
  const fadeOff = farFade ? float(1.0).sub(fadeF) : null;

  const mat = new THREE.MeshStandardNodeMaterial({
    vertexColors: false
  });
  mat.metalnessNode = float(0.0);

  // Sign palette shared by the colour and emissive nodes: one panel colour
  // per shop bay, picked by hashing the bay column + building seed.
  const signColorsFor = (cellId, boxSeed) => {
    const h = hash2D(vec2(cellId.x.mul(1.37), boxSeed.mul(3.71)));
    let bg = color(0xa8232a); // crimson
    bg = mix(bg, color(0x14605a), step(0.18, h)); // deep teal
    bg = mix(bg, color(0x22406e), step(0.36, h)); // navy
    bg = mix(bg, color(0xc25e1e), step(0.52, h)); // orange
    bg = mix(bg, color(0xe9e1cd), step(0.66, h)); // warm white
    bg = mix(bg, color(0x1e7a46), step(0.80, h)); // pharmacy green
    bg = mix(bg, color(0x2b2b30), step(0.90, h)); // charcoal
    // Ink is cream everywhere except on the warm-white panel, where it flips
    // to a dark red-brown so the glyph bars stay readable.
    const ink = mix(color(0xf4ead2), color(0x8c2b23), step(0.66, h).mul(step(h, 0.80)));
    return { bg, ink, h };
  };
  // Abstract glyph bars for one sign panel: 4 glyph slots across the panel,
  // each a hash-chosen combination of vertical / horizontal bars. Purely
  // procedural blocks — no character shapes are ever drawn.
  const signGlyphMask = (cellUV, cellId, boxSeed, fw) => {
    const gx = cellUV.x.sub(0.07).div(0.86);
    const slot = floor(gx.mul(4.0));
    const gl = vec2(fract(gx.mul(4.0)), cellUV.y.sub(0.815).div(0.155));
    const base = slot.add(cellId.x.mul(7.0)).add(boxSeed.mul(11.3));
    const h1 = hash2D(vec2(base, 1.0));
    const h2 = hash2D(vec2(base, 2.0));
    const h3 = hash2D(vec2(base, 3.0));
    const h4 = hash2D(vec2(base, 4.0));
    const h5 = hash2D(vec2(base, 5.0));
    const h6 = hash2D(vec2(base, 6.0));
    const w = float(0.05);
    const vBars = max(
      filteredPulse(gl.x, 0.08, 0.26, w).mul(step(0.35, h1)),
      max(
        filteredPulse(gl.x, 0.40, 0.60, w).mul(step(0.50, h2)),
        filteredPulse(gl.x, 0.74, 0.92, w).mul(step(0.40, h3))
      )
    );
    const hBars = max(
      filteredPulse(gl.y, 0.10, 0.26, w).mul(step(0.45, h4)),
      max(
        filteredPulse(gl.y, 0.44, 0.60, w).mul(step(0.50, h5)),
        filteredPulse(gl.y, 0.76, 0.92, w).mul(step(0.40, h6))
      )
    );
    const inZone = step(0.07, cellUV.x).mul(step(cellUV.x, 0.93))
      .mul(step(0.815, cellUV.y)).mul(step(cellUV.y, 0.97));
    return max(vBars, hBars).mul(inZone);
  };

  mat.colorNode = Fn(() => {
    const cell = facadeCell(uWindowWidth, uFloorHeight, boxLocal, cornerPier);
    const uCoord = cell.uCoord;
    const vCoord = cell.vCoord;
    const cellUV = cell.cellUV;
    const cellId = cell.cellId;
    const fw = cell.fw;
    const tone = cell.tone;
    const boxSeed = cell.boxSeed;
    // Issue #380: a shop floor is the ground floor OR an upper shop
    // floor (see upperShopFloor) — the storefront glass, the shop
    // interior and the sign band paint on those cells, with the
    // floor's own band plate.
    const { isShopFloor, plateAttr: bandPlateAttr } = upperShopFloor(cell);
    const back = cell.back;

    const cTileA = color(tilePalette[0]);
    const cTileB = color(tilePalette[1]);
    const cTileC = color(tilePalette[2]);
    const cTileD = color(tilePalette[3]);
    const cAccent = color(accentColor);
    const cFloorBand = color(floorBandColor);
    const cLattice = color(latticeColor);
    const cPilaster = color(pilasterColor);
    const cPlasterA = color(0xcfc9bc);
    const cPlasterB = color(0xbdb5a6);
    const cTrim = color(trimColor);
    const cRoof = color(0xa9a294);
    const cGlass = color(windowGlassColor);
    const cWarmWindow = color(0xffca7a);
    const cSoot = color(0x17140f);

    // --- Tile cladding (fronts): tile module (square by default, long
    // horizontal strips when tileModuleY < tileModule — issue #108), per-
    // tile tint variation and grout lines, both faded out with pixel
    // footprint so distant blocks read as calm cladding instead of
    // shimmer. The pebble-dash type cross-fades the grid into fine
    // washed-stone speckle (two-tone aggregate grain at ~8 cm).
    const tileFade = float(1.0).sub(smoothstep(0.05, 0.55, fwidth(uCoord).add(fwidth(vCoord))));
    const tileCellId = vec2(floor(uCoord.div(tileModule)), floor(vCoord.div(tileModuleY)));
    const tileVar = hash2D(tileCellId.add(boxSeed.mul(13.7))).sub(0.5).mul(0.10).mul(tileFade);
    const grout = max(gridLine(uCoord, tileModule, 0.012), gridLine(vCoord, tileModuleY, 0.012)).mul(tileFade).mul(float(1.0 - pebble));
    let tileCol = mix(cTileA, cTileB, step(0.30, tone));
    tileCol = mix(tileCol, cTileC, step(0.58, tone));
    tileCol = mix(tileCol, cTileD, step(0.82, tone));
    tileCol = tileCol.mul(tileVar.add(1.0));
    const pebbleCell = vec2(floor(uCoord.mul(12.0)), floor(vCoord.mul(12.0)));
    const pebbleGrain = hash2D(pebbleCell.add(boxSeed.mul(3.1)));
    const pebbleCol = mix(cTileA, cTileD, pebbleGrain).mul(float(0.94).add(pebbleGrain.mul(0.10)));
    tileCol = mix(tileCol, pebbleCol, float(pebble));
    // Accent band: every Nth bay column on street fronts (style opt).
    const accentCol = accentEvery > 0
      ? step(mod(cellId.x, float(accentEvery)), 0.5).mul(back.oneMinus())
      : float(0.0);
    tileCol = mix(tileCol, cAccent, accentCol.mul(0.38));
    tileCol = mix(tileCol, tileCol.mul(0.80), grout.mul(0.85));
    // Issue #256: pilaster fins — the accent columns painted near-full
    // pilaster stone with a shadow edge, so the strip reads as a
    // projecting vertical fin rather than a flat tint.
    if (pilaster) {
      tileCol = mix(tileCol, cPilaster, accentCol.mul(0.72));
      const pilEdge = max(lineAA(cellUV.x, 0.035), lineAA(float(1.0).sub(cellUV.x), 0.035));
      tileCol = mix(tileCol, tileCol.mul(0.68), pilEdge.mul(accentCol));
    }

    // --- Plain plaster (rear / lot-line walls): large weather blotches.
    const blotch = smoothstep(0.52, 0.88, noise2D(vec2(uCoord.mul(0.21), vCoord.mul(0.21)).add(tone.mul(9.0))));
    let plaster = mix(cPlasterA, cPlasterB, step(0.5, tone));
    plaster = mix(plaster, color(0x8f887a), blotch.mul(0.20));

    let col = mix(tileCol, plaster, back);

    // Weathering: rain streaks under the tile + a splash zone at street level.
    const streakNoise = noise2D(vec2(uCoord.mul(0.55), vCoord.mul(0.05)));
    const streakMask = smoothstep(0.62, 0.92, streakNoise).mul(0.16);
    col = mix(col, cSoot, streakMask.mul(back.oneMinus()));
    col = col.mul(float(1.0).sub(float(1.0).sub(smoothstep(0.0, 1.4, vCoord)).mul(0.10)));

    // Parapet coping: a slightly darker trim band.
    col = mix(col, cTrim, cell.coping);

    // Issue #256: dark horizontal spandrel band under every upper
    // window — the modern slab's banded read. Painted on the wall
    // before the window mix, so glass and balconies overlay it.
    if (floorBandColor) {
      const bandMask = filteredPulse(cellUV.y, 0.0, float(floorBandTop), fw.y)
        .mul(isShopFloor.oneMinus()).mul(back.oneMinus()).mul(cell.solid.oneMinus());
      col = mix(col, cFloorBand, bandMask.mul(0.85));
    }

    // --- Windows: aluminium grid. Ground-floor shopfronts span nearly the
    // whole bay, exactly like the prewar family's wide shop glass.
    const effHalfX = mix(float(0.5).sub(uRatioX.mul(0.5)), float(0.11), isShopFloor);
    const effHalfY = mix(float(0.5).sub(uRatioY.mul(0.5)), float(0.10), isShopFloor);
    const inX = filteredPulse(cellUV.x, effHalfX, float(1.0).sub(effHalfX), fw.x);
    const inY = filteredPulse(cellUV.y, float(0.5).sub(effHalfY), float(0.5).add(effHalfY), fw.y);
    const inWindow = inX.mul(inY).mul(cell.solid.oneMinus());

    const sillH = float(0.5).sub(effHalfY);
    const winTop = float(0.5).add(effHalfY);
    const winUV = vec2(
      cellUV.x.sub(effHalfX).div(float(1.0).sub(effHalfX.mul(2.0))),
      cellUV.y.sub(sillH).div(winTop.sub(sillH))
    );

    const aptRoom = evaluateApartmentInterior(uCoord, vCoord, winUV, cellId, cell.bayWidth, uFloorHeight, uBoxSeed, uWarmth, uLitProb, fw);
    const winShade = hash2D(cellId.add(vec2(9.7, 4.1)).add(boxSeed));
    const glassRand = hash2D(cellId.add(vec2(3.1, 8.7)).add(boxSeed.mul(3.0)));
    // Grime climbs from the sill, as on the prewar family.
    const winLocalY = clamp(cellUV.y.sub(sillH).div(max(winTop.sub(sillH), float(0.001))), 0.0, 1.0);
    const grimeProfile = mix(float(0.88), float(0.16), pow(winLocalY, float(0.62)));
    const grimeSpeckle = noise2D(cellUV.mul(vec2(13.0, 19.0)).add(cellId.mul(7.0)));
    const grime = clamp(grimeProfile.mul(float(0.42).add(grimeSpeckle.mul(0.58))).mul(float(0.45).add(winShade.mul(0.75))), 0.0, 1.0);
    const glassTint = mix(vec3(0.62, 0.74, 0.84), vec3(0.88, 0.92, 0.96), glassRand);
    let glassCol = mix(aptRoom.rgb.mul(glassTint), cGlass, grime.mul(0.72).add(0.10));

    // Aluminium frame + sliding-sash meeting rails (centre vertical, mid
    // horizontal), a much lighter assembly than the prewar masonry frame.
    const cAlu = mix(color(0xb9bdc0), color(0x878d90), step(0.5, fract(tone.mul(5.13))));
    const sashInX = filteredPulse(cellUV.x, effHalfX.add(0.035), float(1.0).sub(effHalfX).sub(0.035), fw.x);
    const sashInY = filteredPulse(cellUV.y, sillH.add(0.035), winTop.sub(0.035), fw.y);
    const sashMask = sashInX.mul(sashInY).mul(cell.solid.oneMinus());
    glassCol = mix(cAlu, glassCol, sashMask);
    const railH = lineAA(abs(cellUV.y.sub(0.5)), 0.011);
    const railV = lineAA(abs(cellUV.x.sub(0.5)), 0.009);
    glassCol = mix(glassCol, cAlu, max(railH, railV).mul(inWindow).mul(isShopFloor.oneMinus()));

    // Window security grilles （鐵窗）: dark metal bars across the glass —
    // a speckle on the tile shophouse, a signature texture on the walk-up
    // slab (grilleProb per style). Painted inside the sash, under the AC.
    const grilleRand = hash2D(cellId.add(vec2(47.9, 3.3)).add(boxSeed));
    const hasGrille = step(grilleRand, float(grilleProb)).mul(isShopFloor.oneMinus());
    const grilleBars = max(
      step(0.80, fract(winUV.x.mul(6.0))),
      step(0.86, fract(winUV.y.mul(3.0)))
    );
    glassCol = mix(glassCol, color(0x43484a), grilleBars.mul(0.55).mul(hasGrille).mul(sashMask));

    // External AC boxes on upper windows (rate per style — the tile
    // shophouse runs ~30%, Taipei density; the prewar family uses ~12%):
    // box + fan grille + shadow on the glass.
    const acRand = hash2D(cellId.add(vec2(31.7, 17.3)).add(boxSeed));
    const hasAC = step(acThreshold, acRand).mul(isShopFloor.oneMinus());
    const inACBox = filteredPulse(cellUV.x, 0.31, 0.69, fw.x)
      .mul(filteredPulse(cellUV.y, float(0.5).sub(effHalfY), float(0.5).sub(effHalfY).add(0.22), fw.y))
      .mul(hasAC).mul(cell.solid.oneMinus());
    const acShadow = filteredPulse(cellUV.x, 0.29, 0.71, fw.x)
      .mul(filteredPulse(cellUV.y, float(0.5).sub(effHalfY).sub(0.035), float(0.5).sub(effHalfY), fw.y))
      .mul(hasAC).mul(cell.solid.oneMinus());
    glassCol = mix(glassCol, glassCol.mul(0.55), acShadow);
    glassCol = mix(glassCol, color(0xced2cc), inACBox);

    // Shop interior behind the ground-floor glass (same read as prewar:
    // warm bulb gradient + shelf silhouettes), with a recess shadow line
    // under the signage band so the storefront sits back like an arcade.
    const shopInteriorRaw = float(0.55).add(cellUV.y.mul(0.45))
      .mul(float(0.8).add(noise2D(cellUV.mul(vec2(6.0, 3.0)).add(cellId.mul(11.0))).mul(0.4)));
    const bulbCol = mix(color(0xff9a3c), color(0xffe8b0), hash2D(cellId.add(boxSeed.mul(5.0))));
    const shopInterior = bulbCol.mul(shopInteriorRaw)
      .mul(float(1.0).sub(smoothstep(0.66, 0.775, cellUV.y).mul(float(recess))));
    glassCol = mix(glassCol, shopInterior, isShopFloor);

    // Issue #430: per-unit storefront treatment variety on the ground
    // floor (shopVariety families only — the JS-level gate means the
    // other families build no new nodes at all). One hash per shop unit
    // (cell.unitId + boxSeed) picks the treatment, so every bay of a
    // unit reads as one shop and neighbouring units read differently —
    // the flat identical glass of current-ours.png came from every unit
    // sharing one treatment. Ground floor only: the masks below carry
    // cell.isGroundFloor, so upper shop floors (#380) keep the old
    // path above byte-identical.
    if (shopVariety) {
      const treatHash = hash2D(vec2(cell.unitId.mul(1.71), boxSeed.mul(3.31)));
      const isLit = step(treatHash, 0.42);
      const isDim = step(0.42, treatHash).mul(step(treatHash, 0.62));
      const isShut = step(0.62, treatHash).mul(step(treatHash, 0.82));
      const isBright = step(0.82, treatHash);
      // Shelf silhouettes in window-local coords: two shelf boards
      // with goods ticks between them.
      const shelfBoard = max(lineAA(winUV.y.sub(0.36), 0.018), lineAA(winUV.y.sub(0.63), 0.018));
      const goodsCell = hash2D(vec2(floor(winUV.x.mul(9.0)), floor(winUV.y.mul(3.0))).add(boxSeed));
      const goods = step(0.30, winUV.y).mul(step(winUV.y, 0.66)).mul(step(0.62, goodsCell));
      const shelfShade = clamp(shelfBoard.mul(0.6).add(goods.mul(0.35)), 0.0, 0.85);
      const litCol = bulbCol.mul(shopInteriorRaw).mul(1.15).mul(float(1.0).sub(shelfShade));
      const dimCol = mix(bulbCol.mul(shopInteriorRaw), color(0x232a30), 0.55).mul(0.5)
        .mul(float(1.0).sub(shelfShade.mul(0.5)));
      // Roller shutter: alternating slats with shadow lines + a bottom bar.
      const slat = step(0.5, fract(winUV.y.mul(11.0)));
      const slatLine = lineAA(fract(winUV.y.mul(11.0)).sub(0.5), 0.05);
      const shutCol = mix(color(0x8a8578), color(0x6b675e), slat)
        .mul(float(1.0).sub(slatLine.mul(0.35)));
      const shutBar = step(winUV.y, 0.07);
      const shutColBar = mix(shutCol, color(0x4a463e), shutBar.mul(0.8));
      // Bright display: brightest warm interior + shelves + a poster
      // block (the 7-Eleven window posters), with a red top strip.
      const poster = filteredPulse(winUV.x, 0.60, 0.93, fw.x)
        .mul(filteredPulse(winUV.y, 0.42, 0.78, fw.y));
      const posterStripe = filteredPulse(winUV.y, 0.70, 0.78, fw.y)
        .mul(filteredPulse(winUV.x, 0.60, 0.93, fw.x));
      let brightCol = bulbCol.mul(shopInteriorRaw).mul(1.35).mul(float(1.0).sub(shelfShade));
      brightCol = mix(brightCol, color(0xe9e2cf), poster.mul(0.85));
      brightCol = mix(brightCol, color(0xc23a2e), posterStripe.mul(0.8));
      let treatCol = litCol.mul(isLit).add(dimCol.mul(isDim))
        .add(shutColBar.mul(isShut)).add(brightCol.mul(isBright));
      // The recess shadow line under the sign band, as on the old
      // interior — but not on the shutter, which hangs at the facade
      // plane, not behind the glass.
      treatCol = treatCol.mul(float(1.0).sub(
        smoothstep(0.66, 0.775, cellUV.y).mul(float(recess)).mul(float(1.0).sub(isShut))));
      glassCol = mix(glassCol, treatCol, cell.isGroundFloor);
    }

    // Issue #390: the 3D storefront's glass — mullions + transom frame
    // the shop glass into 落地窗 panels (the tile material used to paint
    // the shop interior with no frame at all), and the shop door bay
    // paints as a glass door: darker glass with a handle, its
    // mullion skipped so it reads as one door panel. The transom stays
    // on the door bay (the door's top light).
    // Issue #423: the door bay is now the unit's door (cell.unitDoor —
    // one per shop unit, a double door on the wide 4-bay units)
    // instead of the single tone-picked bay per face.
    const storeTransom = lineAA(cellUV.y.sub(0.70), 0.015).mul(isShopFloor);
    const storeMullion = lineAA(fract(cellUV.x.mul(2.0)).sub(0.5), 0.018)
      .mul(isShopFloor).mul(float(1.0).sub(cell.unitDoor));
    glassCol = mix(glassCol, cAlu, max(storeTransom, storeMullion).mul(inWindow));
    const shopDoorGlass = mix(cGlass.mul(0.45), color(0x1e2428), 0.5);
    const doorHandle = filteredPulse(cellUV.x, 0.80, 0.86, fw.x)
      .mul(filteredPulse(cellUV.y, 0.40, 0.60, fw.y));
    glassCol = mix(glassCol, shopDoorGlass, cell.unitDoor.mul(isShopFloor));
    glassCol = mix(glassCol, color(0xd8d2c4), doorHandle.mul(cell.unitDoor).mul(isShopFloor));

    // Issue #430: the shop door reads as a door — a dark entry recess
    // with an ajar leaf and a stone step, instead of the darker-glass
    // panel (disclosed weak in #390). Same door bays (cell.unitDoor),
    // so the door census is untouched; ground floor only, so upper
    // floors keep the darker-glass door above. The transom line from
    // the #390 block is covered inside the opening — an open doorway
    // has no top light. ~25% of doors show steps rising inside the
    // opening (the staircase in the shophouse-row reference).
    if (shopVariety) {
      const inDoorWin = inWindow.mul(cell.unitDoor).mul(cell.isGroundFloor);
      const doorDark = color(0x0e0c0a);
      const leaf = filteredPulse(cellUV.x, 0.10, 0.54, fw.x)
        .mul(filteredPulse(cellUV.y, 0.16, 0.86, fw.y));
      const leafEdge = lineAA(cellUV.x.sub(0.54), 0.012)
        .mul(filteredPulse(cellUV.y, 0.16, 0.86, fw.y));
      const stepStrip = filteredPulse(cellUV.y, 0.10, 0.17, fw.y)
        .mul(filteredPulse(cellUV.x, 0.05, 0.95, fw.x));
      const stairHash = hash2D(vec2(cell.unitId.mul(2.3), boxSeed.mul(5.7)));
      const hasStair = float(1.0).sub(step(0.25, stairHash));
      const stairSteps = max(
        max(
          filteredPulse(cellUV.y, 0.30, 0.34, fw.y).mul(filteredPulse(cellUV.x, 0.58, 0.86, fw.x)),
          filteredPulse(cellUV.y, 0.48, 0.52, fw.y).mul(filteredPulse(cellUV.x, 0.58, 0.78, fw.x))
        ),
        filteredPulse(cellUV.y, 0.66, 0.70, fw.y).mul(filteredPulse(cellUV.x, 0.58, 0.70, fw.x))
      );
      let doorCol = mix(doorDark, color(0x2b2320), leaf);
      doorCol = mix(doorCol, color(0xd8cdb4), leafEdge.mul(0.9));
      doorCol = mix(doorCol, color(0x9a917e), stepStrip.mul(0.85));
      doorCol = mix(doorCol, color(0x8a8072), stairSteps.mul(hasStair).mul(0.8));
      glassCol = mix(glassCol, doorCol, inDoorWin);
    }

    col = mix(col, glassCol, inWindow);

    // Issue #256: decorative lattice panel in the frieze above the
    // window (neoclassical tower) — a diagonal crosshatch in bronze,
    // on hash-chosen columns of the lattice rhythm, fronts only.
    if (latticeColor) {
      const latColMask = latticeEvery > 0
        ? step(mod(cellId.x, float(latticeEvery)), 0.5)
        : float(1.0);
      const latHash = hash2D(cellId.add(vec2(13.7, 5.9)).add(boxSeed));
      const latOn = step(latHash, float(latticeProb)).mul(latColMask)
        .mul(isShopFloor.oneMinus()).mul(back.oneMinus());
      const diag = max(
        step(0.72, fract(cellUV.x.mul(5.0).add(cellUV.y.mul(5.0)))),
        step(0.72, fract(cellUV.x.mul(5.0).sub(cellUV.y.mul(5.0))))
      );
      const latZone = filteredPulse(cellUV.y, winTop.add(0.02), 0.97, fw.y);
      const latMask = diag.mul(latZone).mul(latOn).mul(inWindow.oneMinus());
      col = mix(col, cLattice, latMask.mul(0.8));
    }

    // --- Painted balconies, stacked in hash-chosen bay columns in front of
    // the window's lower half (style opt): 0 = semi-circular parapet (an
    // ellipse clipped by its top rail; shading darkens toward the arc
    // bottom), 1 = straight rail balcony (slab edge, baluster striping,
    // solid top rail), 2 = none. Both motifs get a rim highlight and a
    // soft shadow on the wall underneath.
    const balcHash = hash2D(vec2(floor(cellId.x), boxSeed.mul(7.31)));
    const hasBalc = step(balconyThreshold, balcHash).mul(back.oneMinus()).mul(isShopFloor.oneMinus());
    const cBalc = mix(color(balconyPalette[0]), color(balconyPalette[1]), step(0.5, fract(tone.mul(3.7))));
    if (balconyStyle === 0) {
      const bEx = cellUV.x.sub(0.5).div(0.38);
      const bEy = cellUV.y.sub(0.30).div(0.135);
      const bDist = length(vec2(bEx, bEy));
      const balcBody = smoothstep(1.0, 0.93, bDist).mul(step(cellUV.y, 0.435)).mul(hasBalc).mul(cell.solid.oneMinus());
      const balcShadow = filteredPulse(cellUV.x, 0.13, 0.87, fw.x)
        .mul(filteredPulse(cellUV.y, 0.115, 0.175, fw.y)).mul(hasBalc).mul(cell.solid.oneMinus());
      col = mix(col, col.mul(0.60), balcShadow.mul(0.55));
      let balcCol = cBalc.mul(mix(0.76, 1.0, smoothstep(0.17, 0.43, cellUV.y)));
      balcCol = balcCol.mul(float(1.0).sub(step(0.86, fract(cellUV.x.mul(14.0))).mul(0.13))); // baluster grooves
      const rim = filteredPulse(cellUV.y, 0.408, 0.435, fw.y);
      balcCol = mix(balcCol, cBalc.mul(1.14), rim);
      col = mix(col, balcCol, balcBody.mul(clamp(inWindow.mul(1.6), 0.0, 1.0)));
    } else if (balconyStyle === 1) {
      const railBody = filteredPulse(cellUV.x, 0.10, 0.90, fw.x)
        .mul(filteredPulse(cellUV.y, 0.13, 0.44, fw.y)).mul(hasBalc).mul(cell.solid.oneMinus());
      const railShadow = filteredPulse(cellUV.x, 0.10, 0.90, fw.x)
        .mul(filteredPulse(cellUV.y, 0.075, 0.125, fw.y)).mul(hasBalc).mul(cell.solid.oneMinus());
      col = mix(col, col.mul(0.60), railShadow.mul(0.55));
      let railCol = cBalc.mul(0.94);
      railCol = railCol.mul(float(1.0).sub(step(0.72, fract(cellUV.x.mul(18.0))).mul(0.30))); // balusters
      const slab = filteredPulse(cellUV.y, 0.13, 0.185, fw.y);
      railCol = mix(railCol, cBalc.mul(0.78), slab);
      const topRail = filteredPulse(cellUV.y, 0.405, 0.44, fw.y);
      railCol = mix(railCol, cBalc.mul(1.13), topRail);
      col = mix(col, railCol, railBody.mul(clamp(inWindow.mul(1.6), 0.0, 1.0)));
    }

    // --- Ground floor signage band: one coloured panel per shop unit
    // with abstract glyph bars, painted over the top of the storefront.
    // Units past the style's signRate keep a plain fascia board instead
    // (the plainer types sign only some of their shops).
    // Issue #423: the panel spans the shop unit (cell.unitU), one panel
    // per unit — the colours, the on/off hash and the plate are all
    // keyed by the unit (cell.unitId), so a wide unit carries one broad
    // sign and a narrow unit one small one. The plate still comes from
    // the lot's bandPlateAttr, so band ↔ blade keep the same brand per
    // lot (#378); the panel spans the unit, but the plate art keeps
    // its natural 1-bay width, centred in the band — the plate's
    // background fills the rest of the span (see bandPlateColor).
    const unitCellId = vec2(cell.unitId, cellId.y);
    const unitFw = fwidth(cell.unitU);
    const sign = signColorsFor(unitCellId, boxSeed);
    const signBayHash = hash2D(vec2(cell.unitId.mul(3.1), boxSeed.mul(7.7)));
    const panelOn = step(signBayHash, float(signRate));
    const bandMask = filteredPulse(cell.unitU, 0.035, 0.965, unitFw)
      .mul(filteredPulse(cellUV.y, 0.775, 0.995, fw.y))
      .mul(isShopFloor).mul(back.oneMinus());
    const panelMask = bandMask.mul(panelOn);
    col = mix(col, cTrim.mul(0.92), bandMask.mul(panelOn.oneMinus()));
    const glyph = signGlyphMask(vec2(cell.unitU, cellUV.y), unitCellId, boxSeed, vec2(unitFw, fw.y));
    const glyphCol = mix(sign.bg, sign.ink, glyph.mul(panelMask));
    // Issue #105: with the atlas injected, the panel is one real shop
    // sign — canvas-painted name plate instead of glyph bars.
    // Issue #354 (mirrored signs): the plate's u must run
    // left-to-right for someone facing the wall. cellUV.x follows the
    // box-local `along`, which runs backwards on the -z and +x walls,
    // so sample the plate through the wall-corrected coordinate
    // (cell.flip, from facadeCell) — the same shop, un-mirrored.
    // Issue #423: the plate's u is the unit coordinate, so the sign
    // spans its unit on every wall; the unit's width in bays goes
    // along so the art stays at its natural width (see
    // bandPlateColor).
    const bandUV = vec2(mix(cell.unitU, float(1.0).sub(cell.unitU), cell.flip), cellUV.y);
    const plateCol = bandPlateColor(bandUV, unitCellId, boxSeed, bandAtlasTex, bandPlateAttr, cell.unitSize);
    const signCol = mix(glyphCol, plateCol, uSignText);
    col = mix(col, signCol, panelMask);
    // Thin darker outline under the panel so it reads as a mounted board.
    const signUnder = filteredPulse(cell.unitU, 0.035, 0.965, unitFw)
      .mul(filteredPulse(cellUV.y, 0.755, 0.775, fw.y))
      .mul(isShopFloor).mul(back.oneMinus());
    col = mix(col, col.mul(0.55), signUnder.mul(0.6));

    // Issue #423: a trim post at each unit's left edge, full shop-floor
    // height, so the unit boundary reads at street level — the band
    // above spans the unit, the post closes its frame at the ground.
    const unitPost = cell.unitEdge
      .mul(filteredPulse(cellUV.x, 0.0, 0.14, fw.x))
      .mul(isShopFloor).mul(back.oneMinus());
    col = mix(col, cTrim.mul(0.82), unitPost.mul(0.9));

    // --- Entrance doors (entry walls): dark painted metal + stone step.
    const doorFrame = cell.door.mul(filteredPulse(cellUV.x, 0.335, 0.665, fw.x)).mul(filteredPulse(cellUV.y, 0.0, 0.83, fw.y));
    const doorMask = cell.door.mul(filteredPulse(cellUV.x, 0.36, 0.64, fw.x)).mul(filteredPulse(cellUV.y, 0.02, 0.80, fw.y));
    const cDoor = mix(
      mix(color(0x24382f), color(0x333a40), step(0.4, fract(boxSeed.mul(1.71)))),
      color(0x4c2018),
      step(0.75, fract(boxSeed.mul(2.93)))
    );
    col = mix(col, cTrim.mul(0.72), doorFrame);
    col = mix(col, cDoor, doorMask);
    const doorGlass = doorMask.mul(filteredPulse(cellUV.y, 0.52, 0.76, fw.y)).mul(filteredPulse(cellUV.x, 0.40, 0.60, fw.x));
    col = mix(col, cGlass.mul(1.25).add(cWarmWindow.mul(0.05)), doorGlass);

    // --- Flat roof: pale waterproofing concrete with patch stains.
    const roofNoise = noise2D(vec2(uCoord.mul(0.4), vCoord.mul(0.4)));
    const roofCol = cRoof.mul(float(0.92).add(roofNoise.mul(0.14)));
    col = mix(col, roofCol, cell.isRoof);

    // Issue #240: past the fade band the wall is its flat cladding
    // colour (tile/plaster, no windows, signs or doors) — the box
    // stays drawn, lit and casting, hazed toward the horizon.
    const flatCol = farFade ? mix(mix(tileCol, plaster, back), cityUniforms.uSkyHorizonColor, 0.25) : null;
    return farFade ? mix(col, flatCol, fadeF).mul(canyonSkyAONode()) : col.mul(canyonSkyAONode());
  })();

  mat.roughnessNode = Fn(() => {
    const cell = facadeCell(uWindowWidth, uFloorHeight, boxLocal, cornerPier);
    const { isShopFloor } = upperShopFloor(cell); // Issue #380
    const cellUV = cell.cellUV;
    const effHalfX = mix(float(0.5).sub(uRatioX.mul(0.5)), float(0.11), isShopFloor);
    const effHalfY = mix(float(0.5).sub(uRatioY.mul(0.5)), float(0.10), isShopFloor);
    const inWindow = filteredPulse(cellUV.x, effHalfX, float(1.0).sub(effHalfX), cell.fw.x)
      .mul(filteredPulse(cellUV.y, float(0.5).sub(effHalfY), float(0.5).add(effHalfY), cell.fw.y))
      .mul(cell.solid.oneMinus());
    // Issue #423: the roughness panel follows the colour node's
    // per-unit band (see there) — same unit hash, same unit span.
    const signBayHashR = hash2D(vec2(cell.unitId.mul(3.1), cell.boxSeed.mul(7.7)));
    const panelMask = filteredPulse(cell.unitU, 0.035, 0.965, fwidth(cell.unitU))
      .mul(filteredPulse(cellUV.y, 0.775, 0.995, cell.fw.y))
      .mul(isShopFloor).mul(cell.back.oneMinus())
      .mul(step(signBayHashR, float(signRate)));
    let rough = mix(float(wallRoughness), float(0.82), cell.back); // cladding vs plaster
    rough = mix(rough, float(0.92), cell.isRoof);
    rough = mix(rough, float(0.16), inWindow);
    rough = mix(rough, float(0.45), panelMask);
    return rough;
  })();

  mat.normalNode = Fn(() => {
    const cell = facadeCell(uWindowWidth, uFloorHeight, boxLocal, cornerPier);
    const { isShopFloor } = upperShopFloor(cell); // Issue #380
    const uCoord = cell.uCoord;
    const vCoord = cell.vCoord;
    const cellUV = cell.cellUV;
    const cellId = cell.cellId;
    const fw = cell.fw;
    const fwSum = fw.x.add(fw.y);
    const detailFade = float(1.0).sub(smoothstep(1.2, 3.6, fwSum));

    const tileFade = float(1.0).sub(smoothstep(0.05, 0.55, fwidth(uCoord).add(fwidth(vCoord))));
    const groutH = max(gridLine(uCoord, tileModule, 0.012), gridLine(vCoord, tileModuleY, 0.012)).mul(tileFade).mul(cell.back.oneMinus()).mul(float(1.0 - pebble));

    const effHalfX = mix(float(0.5).sub(uRatioX.mul(0.5)), float(0.11), isShopFloor);
    const effHalfY = mix(float(0.5).sub(uRatioY.mul(0.5)), float(0.10), isShopFloor);
    const winBottom = float(0.5).sub(effHalfY);
    const winTop = float(0.5).add(effHalfY);
    const sashInX = filteredPulse(cellUV.x, effHalfX.add(0.035), float(1.0).sub(effHalfX).sub(0.035), fw.x);
    const sashInY = filteredPulse(cellUV.y, winBottom.add(0.035), winTop.sub(0.035), fw.y);
    const sashMask = sashInX.mul(sashInY).mul(cell.solid.oneMinus());
    const sillLine = lineAA(abs(cellUV.y.sub(winBottom)), 0.012).mul(cell.solid.oneMinus());

    const acRand = hash2D(cellId.add(vec2(31.7, 17.3)).add(cell.boxSeed));
    const hasAC = step(acThreshold, acRand).mul(isShopFloor.oneMinus());
    const inACBox = filteredPulse(cellUV.x, 0.31, 0.69, fw.x)
      .mul(filteredPulse(cellUV.y, winBottom, winBottom.add(0.22), fw.y))
      .mul(hasAC).mul(cell.solid.oneMinus());
    const louverStripe = sin(cellUV.y.mul(220.0)).mul(0.5).add(0.5);

    // Balcony rim catches a small relief step so the painted balcony reads
    // in raking light (arc edge for style 0, rail + slab lines for style 1).
    const balcHash = hash2D(vec2(floor(cellId.x), cell.boxSeed.mul(7.31)));
    const hasBalc = step(balconyThreshold, balcHash).mul(cell.back.oneMinus()).mul(isShopFloor.oneMinus());
    let balcRim = float(0.0);
    if (balconyStyle === 0) {
      const bDist = length(vec2(cellUV.x.sub(0.5).div(0.38), cellUV.y.sub(0.30).div(0.135)));
      balcRim = lineAA(abs(bDist.sub(1.0)), 0.10).mul(step(cellUV.y, 0.435)).mul(hasBalc).mul(cell.solid.oneMinus());
    } else if (balconyStyle === 1) {
      const railLines = max(lineAA(abs(cellUV.y.sub(0.44)), 0.012), lineAA(abs(cellUV.y.sub(0.13)), 0.012));
      balcRim = railLines.mul(filteredPulse(cellUV.x, 0.10, 0.90, fw.x)).mul(hasBalc).mul(cell.solid.oneMinus());
    }

    let hgt = groutH.mul(-0.0022);
    hgt = hgt.add(sillLine.mul(0.006));
    hgt = hgt.add(louverStripe.mul(0.004).mul(inACBox));
    hgt = hgt.add(balcRim.mul(0.008));
    hgt = hgt.add(cell.coping.mul(-0.004));
    hgt = hgt.mul(sashMask.add(inACBox).add(balcRim).add(groutH).add(cell.coping).clamp(0.0, 1.0).max(detailFade.mul(0.35)));
    return bumpNormal(hgt);
  })();

  mat.emissiveNode = Fn(() => {
    const cell = facadeCell(uWindowWidth, uFloorHeight, boxLocal, cornerPier);
    const uCoord = cell.uCoord;
    const vCoord = cell.vCoord;
    const cellUV = cell.cellUV;
    const cellId = cell.cellId;
    const fw = cell.fw;
    const boxSeed = cell.boxSeed;
    // Issue #380: see the color node — the shop glow and the band
    // paint on shop floors (ground or upper), with the floor's plate.
    const { isShopFloor, plateAttr: bandPlateAttr } = upperShopFloor(cell);

    const effHalfX = mix(float(0.5).sub(uRatioX.mul(0.5)), float(0.11), isShopFloor);
    const effHalfY = mix(float(0.5).sub(uRatioY.mul(0.5)), float(0.10), isShopFloor);
    const inX = filteredPulse(cellUV.x, effHalfX, float(1.0).sub(effHalfX), fw.x);
    const inY = filteredPulse(cellUV.y, float(0.5).sub(effHalfY), float(0.5).add(effHalfY), fw.y);
    const inWindow = inX.mul(inY).mul(cell.solid.oneMinus());
    const sillH = float(0.5).sub(effHalfY);
    const winTop = float(0.5).add(effHalfY);
    const winUV = vec2(
      cellUV.x.sub(effHalfX).div(float(1.0).sub(effHalfX.mul(2.0))),
      cellUV.y.sub(sillH).div(winTop.sub(sillH))
    );
    const aptRoom = evaluateApartmentInterior(uCoord, vCoord, winUV, cellId, cell.bayWidth, uFloorHeight, uBoxSeed, uWarmth, uLitProb, fw);
    const winEmit = aptRoom.rgb.mul(aptRoom.a).mul(inWindow).mul(cityUniforms.uInteriorGlow).mul(isShopFloor.oneMinus());

    const bulbCol = mix(color(0xff9a3c), color(0xffe8b0), hash2D(cellId.add(boxSeed.mul(5.0))));
    // Issue #430: a shuttered shop does not glow at night, and a dim
    // shop glows less — same per-unit hash as the colour node, ground
    // floor only, and only on shopVariety families (the multiplier is
    // 1 elsewhere, so the old glow is identical there).
    const treatHashE = hash2D(vec2(cell.unitId.mul(1.71), boxSeed.mul(3.31)));
    const shutE = step(0.62, treatHashE).mul(step(treatHashE, 0.82));
    const dimE = step(0.42, treatHashE).mul(step(treatHashE, 0.62));
    const shopGlowGate = float(1.0).sub(
      cell.isGroundFloor.mul(float(shopVariety)).mul(shutE.mul(0.92).add(dimE.mul(0.55))));
    const shopGlow = bulbCol.mul(inWindow).mul(isShopFloor).mul(cityUniforms.uInteriorGlow).mul(0.55).mul(shopGlowGate);

    // Sign panels glow softly at night; glyph bars stay darker than the
    // panel, like unlit lettering on a lit board.
    // Issue #423: per-unit band, as in the colour node — the unit's
    // panel glows as one board.
    const unitCellId = vec2(cell.unitId, cellId.y);
    const unitFw = fwidth(cell.unitU);
    const sign = signColorsFor(unitCellId, boxSeed);
    const signBayHashE = hash2D(vec2(cell.unitId.mul(3.1), boxSeed.mul(7.7)));
    const panelMask = filteredPulse(cell.unitU, 0.035, 0.965, unitFw)
      .mul(filteredPulse(cellUV.y, 0.775, 0.995, fw.y))
      .mul(isShopFloor).mul(cell.back.oneMinus())
      .mul(step(signBayHashE, float(signRate)));
    const glyph = signGlyphMask(vec2(cell.unitU, cellUV.y), unitCellId, boxSeed, vec2(unitFw, fw.y));
    const glyphEmit = sign.bg.mul(panelMask).mul(cityUniforms.uInteriorGlow)
      .mul(float(0.42).sub(glyph.mul(0.22)));
    // Issue #105: a real-text plate glows like the lightbox sign it
    // is — the whole plate, lettering included. Issue #354: sample
    // through the wall-corrected coordinate (see the colour node) so
    // the glowing plate reads un-mirrored on every wall. Issue #423:
    // the plate's u is the unit coordinate, spanning its unit, with
    // the art at its natural width as in the colour node.
    const bandUV = vec2(mix(cell.unitU, float(1.0).sub(cell.unitU), cell.flip), cellUV.y);
    const plateEmit = bandPlateColor(bandUV, unitCellId, boxSeed, bandAtlasTex, bandPlateAttr, cell.unitSize)
      .mul(panelMask).mul(cityUniforms.uInteriorGlow).mul(0.38);
    const signEmit = mix(glyphEmit, plateEmit, uSignText);

    // Issue #240: window, shop and sign glow fade with the wall.
    return farFade
      ? winEmit.mul(fadeOff).add(shopGlow.mul(fadeOff)).add(signEmit.mul(fadeOff))
      : winEmit.add(shopGlow).add(signEmit);
  })();

  _tileShophouseCache.set(cacheKey, mat);
  return mat;
}

/**
 * Instanced unit boxes for the facade materials' `boxLocal` mode, one per { x, y, z, w, h, d, faces?, tone?, ry? }
 * (y = centre; ry: turn about +y, for blocks laid out along a non-grid street), with the per-instance `box` attribute
 * (size + a spread seed carrying the building's tone in its fraction) that lays each wall out in whole window bays,
 * and `faces`: the WALL_KINDS of the box's -x, +x, -z & +z walls (storefront fronts all round when omitted).
 */
function createFacadeBoxes(material, boxes) {
  const geometry = new THREE.BoxGeometry(1, 1, 1);
  const box = new THREE.InstancedBufferAttribute(new Float32Array(boxes.length * 4), 4);
  const faces = new THREE.InstancedBufferAttribute(new Float32Array(boxes.length * 4), 4);
  geometry.setAttribute('box', box);
  geometry.setAttribute('faces', faces);
  // Issue #378: the lot's band plate, one brand per shop lot (see
  // js/buildings.js pickLotSignPlates) — read by the shophouse
  // material's bandPlateColor. -1 keeps the per-bay hash pick for
  // boxes without a plate.
  const bandPlate = new THREE.InstancedBufferAttribute(new Float32Array(boxes.length), 1);
  geometry.setAttribute('aBandPlate', bandPlate);
  // Issue #380: upper-floor shops — how many upper shop floors the
  // box carries (0/1/2) and one band plate per upper floor
  // (aBandPlate2 = floor 1, the second floor; aBandPlate3 = floor 2,
  // the third). Read by the shophouse material's upperShopFloor.
  // Defaults (0 / -1 / -1) keep the old ground-floor-only behaviour.
  const upperShops = new THREE.InstancedBufferAttribute(new Float32Array(boxes.length), 1);
  geometry.setAttribute('aUpperShops', upperShops);
  const bandPlate2 = new THREE.InstancedBufferAttribute(new Float32Array(boxes.length).fill(-1), 1);
  geometry.setAttribute('aBandPlate2', bandPlate2);
  const bandPlate3 = new THREE.InstancedBufferAttribute(new Float32Array(boxes.length).fill(-1), 1);
  geometry.setAttribute('aBandPlate3', bandPlate3);

  const mesh = new THREE.InstancedMesh(geometry, material, boxes.length);
  const matrix = new THREE.Matrix4();
  const pos = new THREE.Vector3();
  const quat = new THREE.Quaternion();
  const scale = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  boxes.forEach((b, i) => {
    if (b.ry) mesh.setMatrixAt(i, matrix.compose(pos.set(b.x, b.y, b.z), quat.setFromAxisAngle(up, b.ry), scale.set(b.w, b.h, b.d)));
    else mesh.setMatrixAt(i, matrix.makeScale(b.w, b.h, b.d).setPosition(b.x, b.y, b.z));
    box.setXYZW(i, b.w, b.h, b.d, ((i * 29) % 1000) + 0.1 + 0.8 * (b.tone ?? 0.5));
    if (b.faces) faces.setXYZW(i, b.faces[0], b.faces[1], b.faces[2], b.faces[3]);
    bandPlate.setX(i, b.bandPlate ?? -1);
    upperShops.setX(i, b.upperShops ?? 0);
    bandPlate2.setX(i, b.bandPlate2 ?? -1);
    bandPlate3.setX(i, b.bandPlate3 ?? -1);
  });
  return mesh;
}

/**
 * Chrysler Building & Architectural Stainless-Steel Crown TSL Material
 */
let _chryslerCrownMat = null;
const _carPaintCache = new Map();

function createChryslerCrownMaterial() {
  if (_chryslerCrownMat) return _chryslerCrownMat;
  const mat = new THREE.MeshStandardNodeMaterial({
    metalness: 0.86,
    roughness: 0.11
  });

  const cSteel = color(0xe4edf5);
  const cSeam = color(0x8e9ba8);
  const cWindowFrame = color(0x28323c);
  const cWindowGlass = color(0x162432);
  const cGoldGlow = color(0xffe094);

  // Evaluates the 7 radiating Art Deco triangular sunburst dormer windows per crown tier face
  const evaluateSunburstArch = Fn(() => {
    const p = uv();
    const isVertFace = float(1.0).sub(step(0.70, abs(normalWorldGeometry.y)));

    // 7 radial bays across each tier face, following a parabolic Art Deco arch curve
    const bayCoord = p.x.mul(7.0);
    const bayIdx = floor(bayCoord);
    const bayUVx = fract(bayCoord);
    const bayCenterNorm = bayIdx.add(0.5).div(7.0).sub(0.5).mul(2.0); // -1..1 across face
    const inInnerBays = step(abs(bayCenterNorm), 0.78); // 5 central bays per face

    const archProfile = float(1.0).sub(bayCenterNorm.mul(bayCenterNorm).mul(0.72));
    const vBase = float(0.14).add(archProfile.mul(0.10));
    const vApex = vBase.add(archProfile.mul(0.56));
    const tY = clamp(p.y.sub(vBase).div(max(0.04, vApex.sub(vBase))), 0.0, 1.0);

    // Triangular window tapering to a sharp apex at tY = 1.0
    const halfTriOuter = float(0.36).mul(float(1.0).sub(tY));
    const halfTriInner = float(0.28).mul(float(1.0).sub(tY.mul(1.06)));
    const distFromCenter = abs(bayUVx.sub(0.5));

    const inYOuter = step(vBase, p.y).mul(step(p.y, vApex));
    const inYInner = step(vBase.add(0.035), p.y).mul(step(p.y, vApex.sub(0.035)));

    const outerTri = step(distFromCenter, halfTriOuter).mul(inYOuter).mul(inInnerBays).mul(isVertFace);
    const innerGlass = step(distFromCenter, max(0.0, halfTriInner)).mul(inYInner).mul(inInnerBays).mul(isVertFace);

    // Radiating stainless-steel standing seams across the arch
    const radialSeam = lineAA(fract(p.x.mul(14.0)).sub(0.5), 0.045).mul(isVertFace);
    return vec3(outerTri, innerGlass, radialSeam);
  });

  mat.colorNode = Fn(() => {
    const mask = evaluateSunburstArch();
    const outerTri = mask.x;
    const innerGlass = mask.y;
    const radialSeam = mask.z;

    const viewDir = normalize(cameraPosition.sub(positionWorld));
    const fresnel = pow(clamp(float(1.0).sub(abs(dot(viewDir, normalWorld))), 0.0, 1.0), 1.6);
    const skyReflect = mix(cityUniforms.uSkyHorizonColor, color(0xffffff), 0.60);
    const steelSurface = mix(mix(cSteel, cSeam, radialSeam.mul(0.55)), skyReflect, fresnel.mul(0.68));

    const glowAmt = clamp(cityUniforms.uInteriorGlow.mul(0.85).add(0.28), 0.28, 1.0);
    const glassCol = mix(cWindowGlass, cGoldGlow, glowAmt.mul(0.78));
    const withFrame = mix(steelSurface, cWindowFrame, outerTri);
    return mix(withFrame, glassCol, innerGlass);
  })();

  mat.roughnessNode = Fn(() => {
    const mask = evaluateSunburstArch();
    return mix(float(0.10).add(mask.z.mul(0.18)), float(0.05), mask.y);
  })();

  mat.metalnessNode = Fn(() => {
    const mask = evaluateSunburstArch();
    return mix(float(0.88), float(0.15), mask.x);
  })();

  mat.emissiveNode = Fn(() => {
    const mask = evaluateSunburstArch();
    const innerGlass = mask.y;
    const outerTri = mask.x;
    const glowFactor = max(float(0.42), cityUniforms.uInteriorGlow);
    return cGoldGlow.mul(innerGlass.mul(1.85).add(outerTri.mul(0.18)).add(0.08)).mul(glowFactor);
  })();

  _chryslerCrownMat = mat;
  return mat;
}

/**
 * GTA 6-Style Metallic Clearcoat Vehicle Paint TSL Material
 */
function createCarPaintMaterial(baseHex = 0xffc218) {
  if (_carPaintCache.has(baseHex)) return _carPaintCache.get(baseHex);
  const mat = new THREE.MeshStandardNodeMaterial({
    metalness: 0.56,
    roughness: 0.11
  });

  const cBase = color(baseHex);

  mat.colorNode = Fn(() => {
    const viewDir = normalize(cameraPosition.sub(positionWorld));
    const sunDir = normalize(cityUniforms.uSkySunDir);
    const reflectDir = reflect(viewDir.negate(), normalWorld);
    const fresnel = pow(clamp(float(1.0).sub(abs(dot(viewDir, normalWorld))), 0.0, 1.0), 2.2);
    const envCol = mix(cityUniforms.uSkyHorizonColor, color(0xffffff), clamp(reflectDir.y.mul(0.55).add(0.5), 0.0, 1.0));
    const clearcoatSpec = pow(max(dot(reflectDir, sunDir), 0.0), 36.0).mul(0.55);
    return mix(cBase, envCol, fresnel.mul(0.48)).add(cityUniforms.uSunColor.mul(clearcoatSpec));
  })();

  _carPaintCache.set(baseHex, mat);
  return mat;
}

// Sunlight shining through leaves (Barré-Brisebois & Bouchard's fast translucency approximation): looking against
// the light, a leaf glows with the light it lets through. It takes the direct light's colour, so shadows (the crown's
// own included) dim it like the sunlit side. Materials set `translucencyNode` (vec3, 0 where nothing shines through).
class FoliageLightingModel extends THREE.PhysicalLightingModel {
  direct(lightData, builder) {
    const { lightDirection, lightColor, reflectedLight } = lightData;
    const translucency = builder.material.translucencyNode;
    if (translucency) {
      const scatter = normalize(lightDirection.add(normalView.mul(0.3)));
      const through = pow(clamp(dot(positionViewDirection, scatter.negate()), 0.0, 1.0), 3.0);
      reflectedLight.directDiffuse.addAssign(lightColor.mul(translucency).mul(through));
    }
    super.direct(lightData, builder);
  }
}

class TreeNodeMaterial extends THREE.MeshStandardNodeMaterial {
  static get type() {
    return 'TreeNodeMaterial';
  }

  constructor(parameters) {
    super(parameters);
    this.translucencyNode = null;
  }

  setupLightingModel() {
    return new FoliageLightingModel();
  }
}

// Prevailing wind (xz, blowing from the west-north-west across Manhattan)
const TREE_WIND = vec2(0.86, 0.51);

/**
 * Instanced street & park tree material (js/trees.js): bark tubes and alpha-tested leaf cards in ONE draw per mesh.
 * Geometry attributes:
 * - uv: leaf-atlas coordinates on the cards; on the bark (metres round the stem, metres along it)
 * - normal: on the cards, crown-shell normals (out from the crown centre, blended with the card face), so a crown
 *   shades as one leafy volume and both sides of a card light alike (the back faces keep them unflipped)
 * - aTree (vec4): x = 1 on leaf cards / 0 on bark, y = crown occlusion (0 deep inside .. 1 on the outer shell),
 *   z = sway weight (0 on the trunk .. 1 at the twig tips & cards), w = per-card random (leaf flutter phase)
 * - aTreeData (instanced vec4): rgb = per-tree linear foliage tint, w = species index + per-tree random fraction
 *   (species 0 London plane: flaking camouflage bark, 1 honey locust & 2 elm: dark furrowed bark)
 * Leaf atlas texels: r = leaf brightness, g = per-leaf hue jitter, b = twig / stalk mask, a = coverage (its mipmaps
 * keep the coverage, so distant crowns stay full).
 * Shading: per-tree tint with sun-yellowed & cooler leaves, deep leaves darker and occluded from the sky, sunlight
 * shining through the leaves toward the camera (FoliageLightingModel), alpha-to-coverage leaf edges on the MSAA scene
 * pass (alpha-tested in the shadow maps: dappled shadows). Wind: gusts rolling across the city sway the crowns
 * (shadows follow), branches bob and leaves flutter.
 */
function createTreeMaterial(leafAtlas) {
  // The alpha test is given as nodes (alphaTestNode on the scene pass, maskShadowNode in the shadow maps) rather than
  // `alphaTest`: the shadow passes copy each caster's `alphaTest` onto one shared shadow material, and every switch
  // between 0 and > 0 bumps its version, which made three.js re-hash the node graphs of all the casters' shadow render
  // objects every frame (~10 ms of CPU). The trees were the only alpha-tested casters.
  const mat = new TreeNodeMaterial({
    side: THREE.DoubleSide,
    alphaToCoverage: true,
    metalness: 0.0,
    roughness: 0.8
  });

  const aTree = attribute('aTree', 'vec4');
  const aData = attribute('aTreeData', 'vec4');
  const isLeaf = aTree.x;
  const crownAO = aTree.y;
  const rnd = fract(aData.w);
  const species = floor(aData.w);
  const leaf = texture(leafAtlas, uv());

  // Wind. positionLocal is already instanced (world space); positionGeometry is the tree's own frame (metres)
  mat.positionNode = Fn(() => {
    const p = positionLocal;
    const g = positionGeometry;
    const phase = rnd.mul(6.2832);
    // gusts rolling downwind across the city
    const gust = sin(time.mul(0.5).sub(dot(p.xz, TREE_WIND).mul(0.045))).mul(0.5).add(0.5);
    const strength = gust.mul(gust).mul(0.7).add(0.3);
    // the whole tree bends with height, leaning downwind and rocking across it
    const h = g.y.div(11.0);
    const bend = h.mul(h);
    const lean = sin(time.mul(0.85).add(phase)).mul(0.45).add(0.55).mul(strength).mul(0.2);
    const rock = sin(time.mul(0.67).add(phase.mul(1.7))).mul(0.06).mul(strength);
    const sway = vec3(TREE_WIND.x.mul(lean).sub(TREE_WIND.y.mul(rock)), 0.0, TREE_WIND.y.mul(lean).add(TREE_WIND.x.mul(rock))).mul(bend);
    // branches bob, the phase flowing smoothly through the crown so joints stay together
    const bob = sin(time.mul(2.1).add(g.x.mul(0.9)).add(g.z.mul(0.7)).add(phase)).mul(0.05).mul(aTree.z).mul(strength);
    // leaves flutter, every card on its own
    const flutter = sin(time.mul(8.0).add(aTree.w.mul(37.0)).add(g.y.mul(2.0))).mul(0.03).mul(isLeaf).mul(aTree.z).mul(strength.add(0.25));
    return p.add(sway).add(vec3(0.0, bob, 0.0)).add(normalLocal.mul(flutter));
  })();

  // Coverage: leaf cards from the atlas; bark is opaque from outside (its back faces are dropped)
  const alpha = mix(float(frontFacing), leaf.a, isLeaf);
  mat.alphaTestNode = float(0.5);
  mat.maskShadowNode = alpha.greaterThan(0.5);

  mat.colorNode = Fn(() => {
    // Leaves: per-tree tint x atlas brightness, a share of sun-yellowed and of cooler leaves, brown twigs & stalks,
    // darker deep in the crown
    const tint = aData.xyz;
    const base = tint.mul(leaf.r.mul(1.4));
    const warm = smoothstep(0.62, 1.0, leaf.g).mul(0.55);
    const cool = smoothstep(0.38, 0.0, leaf.g).mul(0.45);
    const leafCol = mix(mix(base, base.mul(vec3(1.25, 1.08, 0.5)), warm), base.mul(vec3(0.8, 0.92, 1.05)), cool);
    const foliage = mix(leafCol, color(0x4a3b2c), leaf.b).mul(crownAO.mul(0.45).add(0.55));

    // Bark (uv in metres): furrowed grey-brown ridges, or the London plane's olive bark flaking to cream & tan
    const bu = uv();
    const n1 = noise2D(vec2(bu.x.mul(5.0), bu.y.mul(1.1)).add(rnd.mul(17.0)));
    const n2 = noise2D(bu.mul(vec2(3.2, 1.9)).add(rnd.mul(31.0)));
    const ridge = float(1.0).sub(abs(n1.sub(0.5).mul(2.0)));
    const furrowed = mix(color(0x2e261f), color(0x5c5043), smoothstep(0.35, 0.9, ridge));
    const planeBark = mix(mix(color(0x645e4b), color(0x948c73), smoothstep(0.56, 0.66, n2)), color(0x4a3f31), smoothstep(0.3, 0.22, n2));
    const bark = mix(furrowed, planeBark, step(species, 0.5)).mul(crownAO.mul(0.4).add(0.6));

    return vec4(mix(bark, foliage, isLeaf), alpha);
  })();

  mat.roughnessNode = mix(float(0.93), float(0.72).sub(leaf.r.mul(0.1)), isLeaf);

  // Card normals are crown-shell normals on both faces: no back-face flip
  mat.normalNode = normalViewGeometry;

  // Sky light: street-canyon occlusion, deep inside the crown far less
  mat.aoNode = canyonSkyAONode().mul(crownAO.mul(0.75).add(0.25));

  // Light through the leaves: yellow-green, strongest out on the thin shell
  mat.translucencyNode = aData.xyz.mul(vec3(1.0, 1.2, 0.45)).mul(leaf.r.mul(1.5)).mul(crownAO.mul(0.8).add(0.2)).mul(isLeaf);

  return mat;
}

// Pointy-top hexagon cell of p (in hex units): x = distance to the cell edge (0 at the joint .. 0.5 at the centre),
// yz = cell id
const hexCell = Fn(([p]) => {
  const pv = vec2(p).toVar();
  const r = vec2(1.0, 1.7320508);
  const h = vec2(0.5, 0.8660254);
  const a = mod(pv, r).sub(h).toVar();
  const b = mod(pv.sub(h), r).sub(h).toVar();
  const gv = mix(b, a, step(dot(a, a), dot(b, b))).toVar();
  const q = abs(gv);
  const edge = float(0.5).sub(max(dot(q, vec2(0.5, 0.8660254)), q.x));
  return vec3(edge, pv.sub(gv));
});

// Joint mask (1 in the joints) of the park / plaza paving style at world xz
const pavingJoints = Fn(([style, wx, wz]) => {
  const hex = hexCell(vec2(wx, wz).div(0.21));
  const hexAA = fwidth(hex.x).max(0.0001);
  const hexJoint = smoothstep(hexAA.add(0.035), float(0.035).sub(hexAA), hex.x);
  const offG = mod(floor(wz.div(0.45)), 2.0).mul(0.45);
  const granJoint = max(gridLine(wx.add(offG), 0.9, 0.01), gridLine(wz, 0.45, 0.01));
  const blueJoint = max(gridLine(wx, 0.6, 0.012), gridLine(wz, 0.6, 0.012));
  const isGranite = step(0.5, style).mul(float(1.0).sub(step(1.5, style)));
  return mix(mix(hexJoint, granJoint, isGranite), blueJoint, step(1.5, style));
});

/**
 * NYC Parks Paths & Pedestrian Plaza Paving TSL Material: one shared material (one batched draw call) whose
 * paving style is picked per mesh through its uv.x:
 * - 0: NYC Parks hexagonal asphalt paver blocks (charcoal 8-inch hexes with sanded joints)
 * - 1: Light-grey granite plaza pavers in running bond with scattered dark pavers (Times Sq, Herald Sq, Flatiron)
 * - 2: Bluestone & granite square slabs (fountain & monument plazas)
 */
function createParkPavingMaterial() {
  const mat = new THREE.MeshStandardNodeMaterial({
    metalness: 0.0,
    roughness: 0.86
  });

  mat.aoNode = canyonSkyAONode();

  mat.colorNode = Fn(() => {
    const wx = positionWorld.x;
    const wz = positionWorld.z;
    const style = uv().x;
    const camDist = length(positionWorld.sub(cameraPosition));
    const detail = smoothstep(170.0, 12.0, camDist);
    const grime = noise2D(vec2(wx.mul(0.35), wz.mul(0.35)));
    const grit = noise2D(vec2(wx.mul(13.0), wz.mul(13.0))).sub(0.5).mul(0.06).mul(detail);
    const joints = pavingJoints(style, wx, wz).mul(detail);

    // 0: charcoal hex asphalt pavers with per-block tone
    const hexTone = hash2D(hexCell(vec2(wx, wz).div(0.21)).yz);
    const hexCol = mix(color(0x41413e), color(0x5c5b57), hexTone);

    // 1: granite running bond, 15% darker pavers
    const rowG = floor(wz.div(0.45));
    const idG = vec2(floor(wx.add(mod(rowG, 2.0).mul(0.45)).div(0.9)), rowG);
    const granCol = mix(
      mix(color(0x9d9c95), color(0xbab9b1), hash2D(idG)),
      color(0x6a6964),
      step(0.85, hash2D(idG.add(vec2(17.3, 5.1))))
    );

    // 2: bluestone squares
    const blueCol = mix(color(0x62686d), color(0x878b8c), hash2D(floor(vec2(wx, wz).div(0.6))));

    const isGranite = step(0.5, style).mul(float(1.0).sub(step(1.5, style)));
    const base = mix(mix(hexCol, granCol, isGranite), blueCol, step(1.5, style));
    return base.mul(grime.mul(0.18).add(0.91)).add(grit).mul(float(1.0).sub(joints.mul(0.42)));
  })();

  mat.roughnessNode = Fn(() => {
    const style = uv().x;
    return mix(mix(float(0.9), float(0.72), step(0.5, style)), float(0.78), step(1.5, style));
  })();

  mat.normalNode = Fn(() => {
    const wx = positionWorld.x;
    const wz = positionWorld.z;
    const camDist = length(positionWorld.sub(cameraPosition));
    const detail = smoothstep(110.0, 10.0, camDist);
    const grain = noise2D(vec2(wx.mul(5.0), wz.mul(5.0))).sub(0.5).mul(0.0025);
    return bumpNormal(grain.sub(pavingJoints(uv().x, wx, wz).mul(0.006)).mul(detail));
  })();

  return mat;
}

/**
 * Central Park Perimeter Wall TSL Material: coursed grey schist & gneiss ashlar with recessed mortar joints on
 * the vertical faces and a smoother pale bluestone coping on top (axis-aligned walls, world-space courses).
 */
function createParkWallMaterial() {
  const mat = new THREE.MeshStandardNodeMaterial({
    metalness: 0.0,
    roughness: 0.9
  });

  mat.aoNode = canyonSkyAONode();

  const wallField = (wp, n) => {
    const u = wp.x.mul(abs(n.z)).add(wp.z.mul(abs(n.x)));
    const row = floor(wp.y.div(0.31));
    const off = hash2D(vec2(row, 3.7)).mul(1.3);
    const blockL = hash2D(vec2(row, 9.1)).mul(0.35).add(0.62);
    const id = hash2D(vec2(floor(u.add(off).div(blockL)), row));
    const mortar = max(gridLine(wp.y, 0.31, 0.016), gridLine(u.add(off), blockL, 0.018));
    return vec3(id, mortar, u);
  };

  mat.colorNode = Fn(() => {
    const wp = positionWorld;
    const n = normalWorldGeometry;
    const f = wallField(wp, n);
    const camDist = length(wp.sub(cameraPosition));
    const detail = smoothstep(160.0, 12.0, camDist);
    const rough = noise2D(vec2(f.z, wp.y).mul(5.0));
    const stone = mix(color(0x55524d), color(0x8a8378), f.x).mul(rough.mul(0.24).add(0.86));
    const wall = mix(stone, color(0x3a3833), f.y.mul(detail).mul(0.75));
    const coping = mix(color(0x8f8e88), color(0x75746d), noise2D(wp.xz.mul(0.7)));
    return mix(wall, coping, smoothstep(0.6, 0.9, n.y));
  })();

  mat.normalNode = Fn(() => {
    const wp = positionWorld;
    const n = normalWorldGeometry;
    const f = wallField(wp, n);
    const camDist = length(wp.sub(cameraPosition));
    const detail = smoothstep(90.0, 8.0, camDist).mul(float(1.0).sub(smoothstep(0.6, 0.9, n.y)));
    const relief = noise2D(vec2(f.z, wp.y).mul(3.0)).mul(0.012).sub(f.y.mul(0.012));
    return bumpNormal(relief.mul(detail));
  })();

  return mat;
}

/**
 * Black Cast-Iron Park Fence TSL Material for flat fence strips (alpha-tested pickets, posts & rails).
 * uv.x = metres along the fence, uv.y = 0 (ground) .. 1 (top). Sub-pixel pickets fade out with distance.
 */
function createIronFenceMaterial() {
  const mat = new THREE.MeshStandardNodeMaterial({
    metalness: 0.55,
    roughness: 0.5,
    side: THREE.DoubleSide
  });
  mat.alphaTest = 0.5;

  mat.colorNode = Fn(() => {
    const u = uv().x;
    const v = uv().y;
    const picket = lineAA(fract(u.div(0.13)).sub(0.5), 0.1).mul(step(v, 0.985));
    const post = lineAA(fract(u.div(2.6).add(0.5)).sub(0.5), 0.017);
    const rails = max(lineAA(v.sub(0.9), 0.028), lineAA(v.sub(0.12), 0.022));
    const alpha = clamp(max(max(picket, post), rails), 0.0, 1.0);
    return vec4(color(0x171a17), alpha);
  })();

  return mat;
}

/**
 * NYC Parks Lamppost Glass Globe: milky white by day, warm glow (bloom) at dusk & night.
 */
function createParkLampGlobeMaterial() {
  const mat = new THREE.MeshStandardNodeMaterial({
    color: 0xece8dc,
    roughness: 0.35,
    metalness: 0.0
  });
  mat.emissiveNode = Fn(() => {
    const night = smoothstep(0.35, 1.3, cityUniforms.uInteriorGlow);
    return color(0xffd6a0).mul(night.mul(2.6).add(0.05));
  })();
  return mat;
}

/**
 * Warm pool of lamplight on the paving under a park lamppost: additive, depth-tested flat decal (uv radial falloff),
 * fading in with the dusk/night interior-glow uniform and fully off by day.
 */
function createParkLampPoolMaterial() {
  const mat = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
  mat.colorNode = Fn(() => {
    const night = smoothstep(0.35, 1.3, cityUniforms.uInteriorGlow);
    const r = length(uv().sub(0.5)).mul(2.0);
    const falloff = pow(clamp(float(1.0).sub(r), 0.0, 1.0), 2.2);
    return color(0xffc890).mul(falloff.mul(night).mul(0.32));
  })();
  mat.opacityNode = float(1.0);
  mat.mrtNode = _transparentEffectMRT; // SSR keeps seeing the walks & lawns underneath
  return mat;
}

/**
 * Darkness inside a tunnel mouth: a black, depth-tested layer laid over the tunnel's road, walls and ceiling whose
 * opacity rises with uv.x (0 at the mouth -> 1 at the far end of the layer), standing in for the missing sky
 * occlusion so the bore fades from daylit concrete at the portal to black within a few metres.
 */
function createTunnelShadeMaterial() {
  const mat = new THREE.MeshBasicNodeMaterial({ color: 0x000000, transparent: true, depthWrite: false });
  mat.opacityNode = Fn(() => float(0.22).add(smoothstep(0.0, 1.0, uv().x).mul(0.76)))();
  mat.mrtNode = _transparentEffectMRT; // SSR keeps seeing the road underneath
  return mat;
}

/**
 * Duffy Square TKTS red glass bleacher steps: glossy ruby glass treads with bright LED-lit riser nosings and a
 * gentle inner glow by day that becomes a strong red beacon at dusk & night. Risers are `riserH` tall from `baseY`.
 */
function createTktsStepMaterial(baseY = 0.24, riserH = 0.18) {
  const mat = new THREE.MeshStandardNodeMaterial({
    color: 0xb3122a,
    roughness: 0.14,
    metalness: 0.08
  });
  const stepFract = () => fract(positionWorld.y.sub(baseY).div(riserH));
  mat.colorNode = Fn(() => {
    const n = normalWorldGeometry;
    const riser = abs(n.z).mul(float(1.0).sub(abs(n.y)));
    const scuff = noise2D(positionWorld.xz.mul(1.7)).mul(0.12);
    return mix(color(0xa30f24), color(0xd4182e), riser.mul(0.6)).mul(float(0.94).sub(scuff));
  })();
  mat.emissiveNode = Fn(() => {
    const n = normalWorldGeometry;
    const night = smoothstep(0.35, 1.3, cityUniforms.uInteriorGlow);
    const riser = abs(n.z).mul(float(1.0).sub(abs(n.y)));
    const nosing = smoothstep(0.82, 0.97, stepFract()).mul(riser);
    const glow = mix(float(0.16), float(1.35), night);
    return color(0xff1430).mul(glow.mul(riser.mul(0.55).add(0.45))).add(color(0xff5a66).mul(nosing.mul(mix(0.3, 2.2, night))));
  })();
  return mat;
}

/**
 * Weathered Tuckahoe Marble Ashlar TSL Material for park monuments (Washington Square Arch): coursed blocks with
 * fine joints on the vertical faces, faint veining & per-block tone, rain streaks and ground-splash grime.
 */
function createMarbleAshlarMaterial() {
  const mat = new THREE.MeshStandardNodeMaterial({ metalness: 0.0, roughness: 0.6 });
  mat.aoNode = canyonSkyAONode();
  mat.colorNode = Fn(() => {
    const wp = positionWorld;
    const n = normalWorldGeometry;
    const vertical = float(1.0).sub(abs(n.y));
    const u = wp.x.mul(abs(n.z)).add(wp.z.mul(abs(n.x)));
    const row = floor(wp.y.div(0.62));
    const off = hash2D(vec2(row, 5.3)).mul(1.4);
    const detail = smoothstep(240.0, 15.0, length(wp.sub(cameraPosition)));
    const joints = max(gridLine(wp.y, 0.62, 0.012), gridLine(u.add(off), 1.45, 0.012)).mul(vertical).mul(detail);
    const blockTone = hash2D(vec2(floor(u.add(off).div(1.45)), row));
    const vein = noise2D(vec2(u.mul(1.3).add(wp.y.mul(0.7)), wp.y.mul(2.1)));
    const base = mix(color(0xa9a293), color(0xc4bdae), blockTone.mul(0.55).add(vein.mul(0.45)));
    const streaks = smoothstep(0.55, 0.9, noise2D(vec2(u.mul(2.7), wp.y.mul(0.08)))).mul(0.14).mul(vertical);
    const grime = smoothstep(3.6, 0.2, wp.y).mul(0.24);
    return base.mul(float(1.0).sub(streaks).sub(grime)).mul(float(1.0).sub(joints.mul(0.4)));
  })();
  return mat;
}

/**
 * Concentric Cast-Iron Sidewalk Tree Pit Grate TSL Material (ported from StreetTreeGenerator.js)
 */
function createTreeGrateMaterial() {
  const mat = new THREE.MeshStandardNodeMaterial({
    metalness: 0.45,
    roughness: 0.68
  });

  mat.aoNode = canyonSkyAONode();

  mat.colorNode = Fn(() => {
    const r = length(positionLocal.xz);
    const concentricSlots = smoothstep(0.35, 0.52, fract(r.mul(11.0)));
    const radialRibs = smoothstep(0.25, 0.45, abs(sin(positionLocal.x.mul(14.0)).mul(cos(positionLocal.z.mul(14.0)))));
    return mix(color(0x141312), color(0x3b3936), max(concentricSlots, radialRibs));
  })();

  return mat;
}

// Post-rain puddle field (organic standing rainwater pools) shared by every road surface channel
function roadPuddleField(wx, wz) {
  const nMacro = noise2D(vec2(wx.mul(0.095), wz.mul(0.075)));
  const nMid = noise2D(vec2(wx.mul(0.25).add(19.4), wz.mul(0.22).add(11.8)));
  const nDetail = noise2D(vec2(wx.mul(0.68).sub(7.3), wz.mul(0.68).add(29.1)));
  const spawnPool = smoothstep(4.2, 1.4, length(vec2(wx.sub(1.6), wz.sub(122.8)))).mul(0.10);
  return nMacro.mul(0.52).add(nMid.mul(0.34)).add(nDetail.mul(0.14)).add(spawnPool);
}

/**
 * Wetness masks over a puddle field, driven by cityUniforms.uRoadWetness (0 = bone dry … 1 = right after a downpour):
 * x = damp stains (darker, satin), y = standing water (mirror-smooth; none on a dry day), z = wet film over everything.
 * Water collects in the field's highest (lowest-lying) spots first, so pools appear, grow & merge as wetness rises;
 * `drainage` raises the water line for better-drained surfaces such as the crowned sidewalk flags.
 */
function roadWetMasks(field, drainage = 0.0) {
  const w = cityUniforms.uRoadWetness;
  const level = mix(float(0.86), float(0.56), clamp(w.sub(0.1).div(0.55), 0.0, 1.0)).add(drainage);
  const damp = smoothstep(level.sub(0.09), level.sub(0.015), field);
  const puddle = smoothstep(level, level.add(0.022), field).mul(smoothstep(0.1, 0.22, w));
  const film = smoothstep(0.2, 0.8, w);
  return vec3(damp, puddle, film);
}

/**
 * Unified Manhattan Roadway Asphalt, Footprint-Filtered Aggregate `bumpNormal`, Scattered Manholes
 * & Post-Rain Wetness (upgraded with techniques from CityGenerator.js `createRoadMaterial`).
 * cityUniforms.uRoadWetness drives damp stains, a glossy wet film & standing puddles (roadWetMasks): bone dry at
 * midday, a few small pools at golden hour, slick & mirroring the lights at night. Water's Fresnel rides on metalness
 * (as for the rivers), so puddles reflect the street through SSR at grazing angles yet only darken seen from above.
 * Lane markings are separate geometry built from the road network (js/road-paint.js).
 */
function createRoadSurfaceMaterial() {
  const mat = new THREE.MeshStandardNodeMaterial({
    metalness: 0.24,
    roughness: 0.48
  });

  const cAsphaltDark = color(0x2b2e33);
  const cAsphaltLight = color(0x464a51);
  const cManhole = color(0x4a433c);

  // Puddle field & wetness masks shared by every channel below (each node is generated once per fragment)
  const puddleField = roadPuddleField(positionWorld.x, positionWorld.z);
  const wet = roadWetMasks(puddleField);
  const damp = wet.x;
  const puddle = wet.y;
  const film = wet.z;
  // World size of a pixel: fine texture settles to its mean before it can alias at grazing angles or from the air
  const pixelSize = length(fwidth(positionWorld.xz));
  const viewDir = normalize(cameraPosition.sub(positionWorld));
  const waterFresnel = pow(float(1.0).sub(clamp(viewDir.y, 0.0, 1.0)), 5.0).mul(0.98).add(0.02);

  mat.aoNode = canyonSkyAONode();

  mat.colorNode = Fn(() => {
    const wx = positionWorld.x;
    const wz = positionWorld.z;
    const camDist = length(positionWorld.sub(cameraPosition));
    const detail = smoothstep(240.0, 22.0, camDist);

    // Two-scale aggregate grit, patchwork pours, oily wear stains & tar crack seams
    const microAggregate = mix(float(0.5), noise2D(vec2(wx.mul(16.0), wz.mul(16.0))), smoothstep(0.06, 0.02, pixelSize));
    const fineGrain = mix(float(0.5), noise2D(vec2(wx.mul(3.2), wz.mul(3.2))), smoothstep(0.4, 0.12, pixelSize));
    const patchNoise = noise2D(vec2(wx.mul(0.18), wz.mul(0.18)));
    const oilyStain = smoothstep(0.52, 0.84, noise2D(vec2(wx.mul(0.42), wz.mul(0.42)))).mul(detail);
    const tarSeam = float(1.0).sub(smoothstep(0.0, 0.04, abs(patchNoise.sub(0.52)))).mul(0.42).mul(detail);

    const baseAsphalt = mix(
      cAsphaltDark,
      cAsphaltLight,
      fineGrain.mul(0.36).add(microAggregate.mul(0.22)).add(patchNoise.mul(0.26))
    )
      .mul(float(1.0).sub(oilyStain.mul(0.32)))
      .mul(float(1.0).sub(tarSeam));

    // Circular cast-iron ConEd / NYC Sewer manhole covers scattered over the roadway (one 14 m cell in three)
    const mhCell = floor(vec2(wx, wz).div(14.0));
    const mhCentre = mhCell.add(vec2(hash2D(mhCell.add(13.7)), hash2D(mhCell.add(29.1))).mul(0.6).add(0.2)).mul(14.0);
    const mhDist = length(vec2(wx, wz).sub(mhCentre));
    const isManhole = float(1.0).sub(smoothstep(0.52, 0.60, mhDist)).mul(step(0.66, hash2D(mhCell))).mul(detail);
    const mhRings = sin(mhDist.mul(36.0)).mul(0.15).add(0.85);

    // Water filling the pores darkens the surface: damp stains & pools most, the overall wet film a little
    const wetDarkening = mix(mix(float(1.0), float(0.72), damp), float(0.6), puddle).mul(mix(float(1.0), float(0.8), film));
    return mix(baseAsphalt, cManhole.mul(mhRings), isManhole).mul(wetDarkening);
  })();

  mat.roughnessNode = Fn(() => {
    const microRough = mix(float(0.04), noise2D(positionWorld.xz.mul(12.0)).mul(0.08), smoothstep(0.08, 0.03, pixelSize));
    const wetRough = mix(float(0.90).add(microRough), float(0.38), max(film.mul(0.9), damp.mul(0.8)));
    return mix(wetRough, float(0.1), puddle);
  })();

  // Water's Fresnel (F0 = 0.02): weights SSR & trades diffuse for reflection in pools (fully) and the wet film (partly)
  mat.metalnessNode = clamp(waterFresnel.mul(1.6), 0.0, 0.85).mul(max(puddle, film.mul(0.6)));

  // Footprint-gated 3mm + 1.6mm asphalt aggregate relief via bumpNormal (from CityGenerator.js)
  // Flattens to mirror-smooth 0.0 inside standing rainwater puddles so SSR reflections stay crisp!
  mat.normalNode = Fn(() => {
    const wx = positionWorld.x;
    const wz = positionWorld.z;
    const coarseFade = smoothstep(0.08, 0.025, pixelSize);
    const fineFade = smoothstep(0.02, 0.006, pixelSize).mul(float(1.0).sub(film.mul(0.6)));

    const coarseGrit = noise2D(vec2(wx.mul(8.5), wz.mul(8.5))).sub(0.5).mul(0.0032).mul(coarseFade);
    const fineGrit = noise2D(vec2(wx.mul(36.0), wz.mul(36.0))).sub(0.5).mul(0.0016).mul(fineFade);
    return bumpNormal(coarseGrit.add(fineGrit).mul(float(1.0).sub(puddle)));
  })();

  mat.emissiveNode = Fn(() => {
    const wx = positionWorld.x;
    const wz = positionWorld.z;

    const roadFresnel = pow(clamp(float(1.0).sub(abs(viewDir.y)), 0.0, 1.0), 2.3);

    const skyMirror = mix(cityUniforms.uSkyHorizonColor, cityUniforms.uSkyTopColor, 0.40).mul(0.10);

    const tsDist = clamp(float(1.0).sub(length(vec2(wx.add(212.0), wz.add(45.0))).div(145.0)), 0.0, 1.0);
    const neonPatch = noise2D(vec2(wx.mul(0.15), wz.mul(0.15)));
    const neonCol = mix(color(0xff2a85), color(0x2ad4ff), neonPatch).mul(0.32);
    const reflectCol = mix(skyMirror, neonCol, tsDist.mul(0.65));

    return reflectCol.mul(max(puddle, film.mul(0.35))).mul(roadFresnel).mul(cityUniforms.uInteriorGlow).mul(0.07);
  })();

  return mat;
}

/**
 * Road markings built from the road network (js/road-paint.js): vertex-coloured strips whose `paint` attribute
 * holds (metres along the strip, pattern period, duty cycle) and `side` the offset from the strip's centre line.
 * Strips thinner than ~1.5 px are widened on screen and faded to match (phone-wire AA) and dashes are box-filtered,
 * so distant markings fade out smoothly instead of breaking up and flickering. Worn, and dark & glossy in puddles.
 */
function createRoadPaintMaterial() {
  const mat = new THREE.MeshStandardNodeMaterial({
    vertexColors: true,
    transparent: true,
    depthWrite: false,
    metalness: 0.0
  });
  mat.mrtNode = _transparentEffectMRT; // SSR keeps seeing the asphalt (and its puddles) underneath

  const paint = attribute('paint', 'vec3');
  const side = attribute('side', 'vec2');
  const sideOffset = vec3(side.x, 0.0, side.y);

  // How much to widen the strip so it is at least 1.5 px wide on screen (1 when it already is)
  const widen = Fn(() => {
    const viewProjection = cameraProjectionMatrix.mul(cameraViewMatrix);
    const edge = viewProjection.mul(vec4(positionGeometry, 1.0));
    const centre = viewProjection.mul(vec4(positionGeometry.sub(sideOffset), 1.0));
    const halfWidthPx = length(edge.xy.div(edge.w).sub(centre.xy.div(centre.w)).mul(screenSize).mul(0.5));
    const inFront = step(0.05, min(edge.w, centre.w));
    return clamp(float(0.75).div(max(halfWidthPx, 0.001)), 1.0, 16.0).mul(inFront).max(1.0);
  })();
  mat.positionNode = positionGeometry.add(sideOffset.mul(widen.sub(1.0)));

  // Exact box filter of the dashes (on for `duty` of each period) over the pixel footprint
  const t = paint.x.div(paint.y);
  const footprint = max(fwidth(t), 0.0001);
  const duty = paint.z;
  const onSoFar = (x) => floor(x).mul(duty).add(clamp(fract(x).sub(float(1.0).sub(duty).mul(0.5)), 0.0, duty));
  const dashes = onSoFar(t.add(footprint.mul(0.5))).sub(onSoFar(t.sub(footprint.mul(0.5)))).div(footprint);

  const xz = positionWorld.xz;
  const detail = smoothstep(70.0, 15.0, length(positionWorld.sub(cameraPosition)));
  const wear = mix(float(0.5), noise2D(xz.mul(0.8)).mul(0.6).add(noise2D(xz.mul(2.3)).mul(0.4)), detail);
  mat.opacityNode = dashes.mul(varying(float(1.0).div(widen))).mul(smoothstep(0.1, 0.6, wear).mul(0.4).add(0.55));

  const wet = roadWetMasks(roadPuddleField(positionWorld.x, positionWorld.z)); // same pools & film as the asphalt
  mat.colorNode = vec3(mix(float(1.0), float(0.72), wet.y).mul(mix(float(1.0), float(0.86), wet.z)));
  mat.roughnessNode = mix(mix(float(0.62), float(0.42), wet.z), float(0.2), wet.y);
  mat.aoNode = canyonSkyAONode();

  return mat;
}

/**
 * Taipei road markings (issue #90): lane-divider strips and crosswalk
 * bands whose `paint` vertex attribute holds (metres along the pattern
 * axis, period, duty cycle) — the same attribute convention as
 * createRoadPaintMaterial above. The pattern is evaluated here, in the
 * fragment shader: paint is on while fract(along / period) < duty, and
 * alphaTest discards the gaps, so a dash or a zebra stripe costs no
 * geometry and its phase is continuous wherever the planner's `along`
 * is (dash phase = the bed's centreline arc, zebra phase = distance
 * from the band's own low edge — see js/taipei-markings.js). Deliberately
 * plainer than the NYC paint: no wear, wetness or screen-width widening —
 * Taipei markings were flat opaque white quads (0xf2f2f2, roughness 0.9)
 * and keep that exact look; only the pattern moved into the shader.
 */
function createTaipeiMarkingMaterial() {
  const mat = new THREE.MeshStandardNodeMaterial({ color: 0xf2f2f2, roughness: 0.9, metalness: 0.0 });
  mat.alphaTest = 0.5;
  const paint = attribute('paint', 'vec3');
  const phase = fract(paint.x.div(paint.y));
  mat.opacityNode = step(phase, paint.z);
  return mat;
}

/**
 * NYC Concrete Sidewalk Flagstones with Filter-Width Anti-Aliased 1.5m Scored Expansion Joints,
 * -12mm `bumpNormal` Groove Relief, Per-Flag Tone Variation & Post-Rain Damp Patches
 * that follow cityUniforms.uRoadWetness like the roadway (better drained: fewer, smaller pools)
 * (Ported from SidewalkGenerator.js)
 */
function createSidewalkMaterial() {
  const mat = new THREE.MeshStandardNodeMaterial({
    metalness: 0.0,
    roughness: 0.88
  });

  const cConcreteA = color(0x8e8d85);
  const cConcreteB = color(0x73726b);

  // Damp patches & pools on the flags, shared by every channel below (own field; drains better than the roadway)
  const swField = noise2D(vec2(positionWorld.x.mul(0.14).add(7.4), positionWorld.z.mul(0.14).sub(13.1))).mul(0.65)
    .add(noise2D(vec2(positionWorld.x.mul(0.38), positionWorld.z.mul(0.38))).mul(0.35));
  const swWet = roadWetMasks(swField, 0.06);
  const swPuddle = swWet.y.mul(smoothstep(0.5, 0.9, normalWorldGeometry.y));
  const swFresnel = pow(float(1.0).sub(clamp(normalize(cameraPosition.sub(positionWorld)).y, 0.0, 1.0)), 5.0).mul(0.98).add(0.02);
  const pixelSize = length(fwidth(positionWorld.xz));

  mat.aoNode = canyonSkyAONode();

  mat.colorNode = Fn(() => {
    const wx = positionWorld.x;
    const wz = positionWorld.z;
    const camDist = length(positionWorld.sub(cameraPosition));
    const detail = smoothstep(190.0, 16.0, camDist);

    const panel = 1.5; // 5 ft NYC concrete sidewalk flags
    const panelHash = hash2D(floor(vec2(wx.div(panel), wz.div(panel))));
    const tone = noise2D(vec2(wx.mul(0.48), wz.mul(0.48)));
    const grit = noise2D(vec2(wx.mul(14.0), wz.mul(14.0))).sub(0.5).mul(0.08).mul(detail).mul(smoothstep(0.07, 0.02, pixelSize));

    // Filter-width anti-aliased 1.5m scored joints
    const joints = max(gridLine(wx, panel, 0.042), gridLine(wz, panel, 0.042)).mul(detail);

    // Post-rain damp patches, pools & the overall wet film darken the flags
    const baseConcrete = mix(cConcreteB, cConcreteA, tone)
      .mul(panelHash.sub(0.5).mul(0.16).add(1.0))
      .add(grit)
      .mul(mix(float(1.0), float(0.72), max(swWet.x, swPuddle)))
      .mul(mix(float(1.0), float(0.8), swWet.z));

    return baseConcrete.mul(float(1.0).sub(joints.mul(0.45)));
  })();

  mat.roughnessNode = Fn(() => {
    const panelHash = hash2D(floor(vec2(positionWorld.x.div(1.5), positionWorld.z.div(1.5))));
    const wetRough = mix(float(0.90).sub(panelHash.mul(0.06)), float(0.55), max(swWet.z, swWet.x.mul(0.7)));
    return mix(wetRough, float(0.2), swPuddle);
  })();

  // Water's Fresnel (F0 = 0.02) on pools & the wet film, as for the roadway
  mat.metalnessNode = clamp(swFresnel.mul(1.6), 0.0, 0.85).mul(max(swPuddle, swWet.z.mul(0.3)));

  // Physical -12mm scored expansion joints + +3mm concrete aggregate grain via bumpNormal
  mat.normalNode = Fn(() => {
    const wx = positionWorld.x;
    const wz = positionWorld.z;
    const camDist = length(positionWorld.sub(cameraPosition));
    const detail = smoothstep(140.0, 14.0, camDist);

    const joints = max(gridLine(wx, 1.5, 0.042), gridLine(wz, 1.5, 0.042));
    const grain = noise2D(vec2(wx.mul(4.5), wz.mul(4.5))).sub(0.5).mul(0.003);
    const height = grain.sub(joints.mul(0.012)).mul(detail).mul(float(1.0).sub(swPuddle));
    return bumpNormal(height);
  })();

  return mat;
}

/**
 * NYC Dressed Granite Curbstone TSL Material (ported from SidewalkGenerator.js `createCurbMaterial`)
 * Dense cool grey flamed granite with 1.5m segment joints, grimier road-facing vertical face,
 * and `bumpNormal` granite grain.
 */
function createCurbMaterial() {
  const mat = new THREE.MeshStandardNodeMaterial({
    metalness: 0.06,
    roughness: 0.72
  });

  mat.aoNode = canyonSkyAONode();

  mat.colorNode = Fn(() => {
    const wx = positionWorld.x;
    const wz = positionWorld.z;
    const camDist = length(positionWorld.sub(cameraPosition));
    const detail = smoothstep(180.0, 16.0, camDist);

    const tone = noise2D(vec2(wx.mul(0.6), wz.mul(0.6)));
    const speckle = noise2D(vec2(wx.mul(18.0), wz.mul(18.0))).sub(0.5).mul(0.06).mul(detail);
    const stone = mix(color(0x4c4c45), color(0x63635a), tone).add(speckle);

    const joints = max(gridLine(wx, 1.5, 0.038), gridLine(wz, 1.5, 0.038)).mul(detail);
    const topFace = smoothstep(0.5, 0.85, normalWorldGeometry.y);
    const wetFilm = smoothstep(0.2, 0.8, cityUniforms.uRoadWetness); // rain-darkened granite, like the roadway's film
    return mix(stone.mul(0.68), stone, topFace).mul(float(1.0).sub(joints.mul(0.42))).mul(mix(float(1.0), float(0.78), wetFilm));
  })();

  mat.roughnessNode = mix(float(0.72), float(0.5), smoothstep(0.2, 0.8, cityUniforms.uRoadWetness));

  mat.normalNode = Fn(() => {
    const wx = positionWorld.x;
    const wz = positionWorld.z;
    const camDist = length(positionWorld.sub(cameraPosition));
    const detail = smoothstep(120.0, 12.0, camDist);
    const grain = noise2D(vec2(wx.mul(5.5), wz.mul(5.5))).sub(0.5).mul(0.0022);
    return bumpNormal(grain.mul(detail));
  })();

  return mat;
}

/**
 * High-Definition Times Square / Broadway LED Video Wall TSL Material
 * Features 6 crisp, non-pixelated HDR shader themes with fine sub-pixel LED scanlines.
 */
const _billboardCache = new Map();

function createBillboardCanvasTexture(themeKey) {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 256;
  const ctx = c.getContext('2d');

  if (themeKey === 0) {
    // Theme 0: Broadway Musical Marquee ("PHANTOM OF MANHATTAN · MAJESTIC THEATRE")
    const grad = ctx.createLinearGradient(0, 0, 512, 256);
    grad.addColorStop(0, '#2a0412');
    grad.addColorStop(0.5, '#580a22');
    grad.addColorStop(1, '#1c030c');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 512, 256);

    // Golden Art Deco border & chaser bulb frame
    ctx.strokeStyle = '#ffcf58';
    ctx.lineWidth = 6;
    ctx.strokeRect(10, 10, 492, 236);
    ctx.strokeStyle = '#ff9824';
    ctx.lineWidth = 2;
    ctx.strokeRect(18, 18, 476, 220);

    // Stage spotlight halo
    const rad = ctx.createRadialGradient(256, 118, 12, 256, 118, 185);
    rad.addColorStop(0, 'rgba(255, 214, 102, 0.55)');
    rad.addColorStop(1, 'rgba(40, 4, 18, 0.0)');
    ctx.fillStyle = rad;
    ctx.fillRect(18, 18, 476, 220);

    ctx.fillStyle = '#ffdf78';
    ctx.font = '800 18px Inter, Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('★  BROADWAY MUSICAL SPECTACULAR  ★', 256, 46);

    ctx.fillStyle = '#ffffff';
    ctx.font = '900 44px Inter, Arial, sans-serif';
    ctx.fillText('METROPOLIS', 256, 102);

    ctx.fillStyle = '#ffc845';
    ctx.font = '900 26px Inter, Arial, sans-serif';
    ctx.fillText('LIVE ON BROADWAY', 256, 138);

    ctx.fillStyle = '#18040a';
    ctx.fillRect(36, 158, 440, 42);
    ctx.strokeStyle = '#ffcf58';
    ctx.lineWidth = 2;
    ctx.strokeRect(36, 158, 440, 42);

    ctx.fillStyle = '#fff3c4';
    ctx.font = '800 20px Inter, Arial, sans-serif';
    ctx.fillText('★★★★★  "UNFORGETTABLE!" — NY TIMES', 256, 185);

    ctx.fillStyle = '#ffae42';
    ctx.font = '700 16px JetBrains Mono, monospace';
    ctx.fillText('MAJESTIC THEATRE · 44TH ST WEST · TONIGHT 8 PM', 256, 226);
  } else if (themeKey === 1) {
    // Theme 1: NASDAQ / Wall St MarketSite Financial Display
    const grad = ctx.createLinearGradient(0, 0, 0, 256);
    grad.addColorStop(0, '#04122c');
    grad.addColorStop(1, '#08264e');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 512, 256);

    // Financial terminal grid lines
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.18)';
    ctx.lineWidth = 1;
    for (let x = 32; x < 512; x += 32) {
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, 256); ctx.stroke();
    }
    for (let y = 32; y < 256; y += 32) {
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(512, y); ctx.stroke();
    }

    // Header bar
    ctx.fillStyle = '#0052cc';
    ctx.fillRect(0, 0, 512, 46);
    ctx.fillStyle = '#ffffff';
    ctx.font = '900 24px Inter, Arial, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText('NASDAQ · TIMES SQ MARKETSITE', 18, 31);
    ctx.fillStyle = '#00f5a0';
    ctx.textAlign = 'right';
    ctx.font = '800 20px JetBrains Mono, monospace';
    ctx.fillText('LIVE ▲ +2.84%', 494, 31);

    // Bullish emerald chart area & line
    const pts = [
      [24, 182], [75, 168], [125, 174], [175, 142], [225, 148],
      [280, 116], [335, 124], [390, 92], [445, 78], [492, 64]
    ];
    ctx.beginPath();
    ctx.moveTo(pts[0][0], 200);
    for (const [px, py] of pts) ctx.lineTo(px, py);
    ctx.lineTo(pts[pts.length - 1][0], 200);
    ctx.closePath();
    const areaGrad = ctx.createLinearGradient(0, 60, 0, 200);
    areaGrad.addColorStop(0, 'rgba(0, 245, 160, 0.50)');
    areaGrad.addColorStop(1, 'rgba(0, 245, 160, 0.02)');
    ctx.fillStyle = areaGrad;
    ctx.fill();

    ctx.beginPath();
    for (let i = 0; i < pts.length; i++) {
      if (i === 0) ctx.moveTo(pts[i][0], pts[i][1]);
      else ctx.lineTo(pts[i][0], pts[i][1]);
    }
    ctx.strokeStyle = '#00f5a0';
    ctx.lineWidth = 5;
    ctx.stroke();

    // Bottom stock ticker ribbon
    ctx.fillStyle = '#030b1a';
    ctx.fillRect(0, 206, 512, 50);
    ctx.fillStyle = '#38d8ff';
    ctx.font = '800 20px JetBrains Mono, monospace';
    ctx.textAlign = 'center';
    ctx.fillText('NDX 21,490 ▲   SPX 6,145 ▲   DOW 44,880 ▲   NYC 100 ▲', 256, 238);
  } else if (themeKey === 2) {
    // Theme 2: Gotham Cola / Iconic Red & White Wave Billboard
    const grad = ctx.createLinearGradient(0, 0, 512, 256);
    grad.addColorStop(0, '#b8061e');
    grad.addColorStop(0.5, '#e6122e');
    grad.addColorStop(1, '#9e0418');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 512, 256);

    // Classic dynamic white wave ribbon
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.moveTo(0, 170);
    ctx.bezierCurveTo(160, 110, 340, 225, 512, 148);
    ctx.lineTo(512, 192);
    ctx.bezierCurveTo(340, 260, 160, 150, 0, 210);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = '#ffe082';
    ctx.font = '800 18px Inter, Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('ICE COLD · EST. 1898 · NEW YORK', 256, 48);

    ctx.fillStyle = '#ffffff';
    ctx.font = 'italic 900 54px Georgia, serif';
    ctx.fillText('Gotham Cola', 256, 108);

    ctx.fillStyle = '#fff5cc';
    ctx.font = '800 22px Inter, Arial, sans-serif';
    ctx.fillText('TASTE THE MANHATTAN SKYLINE', 256, 148);

    ctx.fillStyle = '#ffffff';
    ctx.font = '700 17px JetBrains Mono, monospace';
    ctx.fillText('REFRESHING TIMES SQUARE 24 HOURS A DAY', 256, 236);
  } else if (themeKey === 3) {
    // Theme 3: Fifth Avenue Luxury Watch & Couture ("CHRONO GENÈVE")
    const grad = ctx.createRadialGradient(256, 128, 16, 256, 128, 260);
    grad.addColorStop(0, '#2c2218');
    grad.addColorStop(1, '#0c0908');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 512, 256);

    ctx.strokeStyle = '#d4af37';
    ctx.lineWidth = 4;
    ctx.strokeRect(12, 12, 488, 232);

    // Watch dial on left
    const cx = 118;
    const cy = 128;
    ctx.beginPath();
    ctx.arc(cx, cy, 74, 0, Math.PI * 2);
    ctx.fillStyle = '#14110e';
    ctx.fill();
    ctx.lineWidth = 6;
    ctx.strokeStyle = '#e5c158';
    ctx.stroke();

    // Hour tick marks & hands
    for (let h = 0; h < 12; h++) {
      const a = (h * Math.PI) / 6;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * 58, cy + Math.sin(a) * 58);
      ctx.lineTo(cx + Math.cos(a) * 67, cy + Math.sin(a) * 67);
      ctx.strokeStyle = '#f5d97e';
      ctx.lineWidth = h % 3 === 0 ? 4 : 2;
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx - 26, cy - 34);
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + 44, cy - 22);
    ctx.strokeStyle = '#ffe89e';
    ctx.lineWidth = 4;
    ctx.stroke();

    // Luxury typography on right
    ctx.fillStyle = '#f5d97e';
    ctx.textAlign = 'center';
    ctx.font = '800 16px Inter, Arial, sans-serif';
    ctx.fillText('SWISS MANUFACTURE · SINCE 1884', 345, 66);

    ctx.fillStyle = '#ffffff';
    ctx.font = '900 38px Georgia, serif';
    ctx.fillText('CHRONO GENÈVE', 345, 114);

    ctx.fillStyle = '#e5c158';
    ctx.font = '700 22px Inter, Arial, sans-serif';
    ctx.fillText('FIFTH AVENUE FLAGSHIP', 345, 154);

    ctx.fillStyle = '#c8b89a';
    ctx.font = '600 16px JetBrains Mono, monospace';
    ctx.fillText('5TH AVE AT 57TH ST · NEW YORK', 345, 202);
  } else if (themeKey === 4) {
    // Theme 4: NY1 Live Skyline News & Weather Broadcast
    const grad = ctx.createLinearGradient(0, 0, 512, 200);
    grad.addColorStop(0, '#0a2246');
    grad.addColorStop(1, '#1c569e');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 512, 256);

    // Top live header
    ctx.fillStyle = '#07162e';
    ctx.fillRect(0, 0, 512, 48);
    ctx.fillStyle = '#38b6ff';
    ctx.font = '900 26px Inter, Arial, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText('NY1 NEWS · LIVE MANHATTAN', 18, 33);

    ctx.fillStyle = '#ffd15c';
    ctx.textAlign = 'right';
    ctx.font = '800 22px JetBrains Mono, monospace';
    ctx.fillText('NYC 72°F ☀', 492, 33);

    // Center headline graphic
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.font = '900 36px Inter, Arial, sans-serif';
    ctx.fillText('MIDTOWN SKYLINE REPORT', 256, 104);
    ctx.fillStyle = '#a8dcff';
    ctx.font = '700 20px Inter, Arial, sans-serif';
    ctx.fillText('CLEAR SKIES FROM HARLEM TO BATTERY PARK', 256, 138);

    // Red BREAKING NEWS badge
    ctx.fillStyle = '#e6192e';
    ctx.fillRect(20, 154, 178, 34);
    ctx.fillStyle = '#ffffff';
    ctx.font = '900 19px Inter, Arial, sans-serif';
    ctx.fillText('BREAKING NEWS', 109, 177);

    // White Broadcast Lower-Third Chyron
    ctx.fillStyle = '#f4f7fb';
    ctx.fillRect(0, 188, 512, 68);
    ctx.fillStyle = '#0a192f';
    ctx.font = '900 24px Inter, Arial, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText('EXPRESS: 5TH AVE & BROADWAY CLEAR', 20, 220);
    ctx.fillStyle = '#c8102e';
    ctx.font = '800 16px JetBrains Mono, monospace';
    ctx.fillText('LIVE HD · EMPIRE STATE · CHRYSLER · ONE WTC · CENTRAL PARK', 20, 244);
  } else {
    // Theme 5: Times Square Neon Nights & TKTS Booth
    const grad = ctx.createLinearGradient(0, 0, 512, 256);
    grad.addColorStop(0, '#1e0638');
    grad.addColorStop(0.5, '#6a0dad');
    grad.addColorStop(1, '#d81b60');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 512, 256);

    // Glowing neon sun disc
    ctx.beginPath();
    ctx.arc(256, 118, 72, 0, Math.PI * 2);
    const sunGrad = ctx.createLinearGradient(256, 46, 256, 190);
    sunGrad.addColorStop(0, '#fff176');
    sunGrad.addColorStop(1, '#ff6f00');
    ctx.fillStyle = sunGrad;
    ctx.fill();

    // Stylized dark skyline silhouette across the neon sun
    ctx.fillStyle = '#160428';
    const bars = [
      [30, 60], [65, 85], [95, 55], [130, 110], [168, 75], [202, 138],
      [242, 156], [282, 125], [320, 88], [358, 118], [398, 70], [435, 95], [470, 65]
    ];
    for (const [bx, bh] of bars) {
      ctx.fillRect(bx, 198 - bh, 28, bh);
    }

    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.font = '900 42px Inter, Arial, sans-serif';
    ctx.fillText('TIMES SQUARE NYC', 256, 62);

    ctx.fillStyle = '#ffea70';
    ctx.font = '800 22px Inter, Arial, sans-serif';
    ctx.fillText('THE CROSSROADS OF THE WORLD', 256, 94);

    ctx.fillStyle = '#120322';
    ctx.fillRect(0, 198, 512, 58);
    ctx.fillStyle = '#ff4081';
    ctx.font = '900 24px JetBrains Mono, monospace';
    ctx.fillText('TKTS · 50% OFF BROADWAY SHOWS TONIGHT', 256, 234);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createBillboardMaterial(themeIndex = 0) {
  const key = ((themeIndex % 6) + 6) % 6;
  if (_billboardCache.has(key)) return _billboardCache.get(key);

  const mat = new THREE.MeshBasicNodeMaterial();
  const canvasTex = createBillboardCanvasTexture(key);

  mat.colorNode = Fn(() => {
    const p = uv();
    const t = time;

    const basePoster = texture(canvasTex, p).xyz;

    // Fine RGB LED matrix pitch & cabinet bezel border
    const ledScanX = sin(p.x.mul(360.0)).mul(0.035).add(0.965);
    const ledScanY = sin(p.y.mul(200.0)).mul(0.045).add(0.955);
    const borderMask = smoothstep(0.0, 0.018, p.x)
      .mul(smoothstep(0.0, 0.018, p.y))
      .mul(float(1.0).sub(smoothstep(0.982, 1.0, p.x)))
      .mul(float(1.0).sub(smoothstep(0.982, 1.0, p.y)));

    // Animated stage spotlight sweep & scrolling LED ticker pulse
    const sweepPos = sin(t.mul(1.15 + key * 0.18)).mul(0.38).add(0.5);
    const spotlightSweep = pow(clamp(float(1.0).sub(abs(p.x.sub(sweepPos)).mul(2.4)), 0.0, 1.0), 3.0).mul(0.28);
    const tickerBand = float(1.0).sub(step(0.20, p.y));
    const tickerPulse = smoothstep(0.2, 0.8, sin(p.x.mul(42.0).add(t.mul(5.2)))).mul(tickerBand).mul(0.22);

    const animatedCol = basePoster
      .mul(float(1.18).add(spotlightSweep))
      .add(basePoster.mul(tickerPulse));

    return animatedCol.mul(ledScanX).mul(ledScanY).mul(borderMask);
  })();

  _billboardCache.set(key, mat);
  return mat;
}

/**
 * Tileable wind-wave texture shared by every water surface, synthesised once on the CPU: a random-phase directional
 * wind-sea spectrum (k^-4 saturation range above a spectral peak, cos² spreading) inverse-FFT'd to height & slopes.
 * RGBA half-float: R,G = slope (dh/du, dh/dv in tile units, unit RMS), B = squared slope, A = height (unit RMS).
 * The box-filtered mip chain is averaged in float, so trilinear / anisotropic sampling returns the mean slope AND the
 * mean squared slope over each pixel footprint: their difference is the slope variance of waves too small to resolve,
 * which createWaterMaterial turns into GGX roughness (LEAN mapping) instead of letting them shimmer.
 */
let _waterWaveTexture = null;

// In-place 2D inverse FFT (unnormalised, n = power of two) on separate real / imaginary arrays
function fft2DInverse(re, im, n) {
  const ar = new Float64Array(n);
  const ai = new Float64Array(n);
  const fft1D = () => {
    for (let i = 1, j = 0; i < n; i++) {
      let bit = n >> 1;
      for (; j & bit; bit >>= 1) j ^= bit;
      j ^= bit;
      if (i < j) {
        let t = ar[i]; ar[i] = ar[j]; ar[j] = t;
        t = ai[i]; ai[i] = ai[j]; ai[j] = t;
      }
    }
    for (let len = 2; len <= n; len <<= 1) {
      const half = len >> 1;
      const wr = Math.cos((2 * Math.PI) / len);
      const wi = Math.sin((2 * Math.PI) / len);
      for (let i = 0; i < n; i += len) {
        let cr = 1;
        let ci = 0;
        for (let k = 0; k < half; k++) {
          const a = i + k;
          const b = a + half;
          const tr = ar[b] * cr - ai[b] * ci;
          const ti = ar[b] * ci + ai[b] * cr;
          ar[b] = ar[a] - tr; ai[b] = ai[a] - ti;
          ar[a] += tr; ai[a] += ti;
          const nr = cr * wr - ci * wi;
          ci = cr * wi + ci * wr;
          cr = nr;
        }
      }
    }
  };
  for (let pass = 0; pass < 2; pass++) { // rows, then columns
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) { const idx = pass === 0 ? r * n + c : c * n + r; ar[c] = re[idx]; ai[c] = im[idx]; }
      fft1D();
      for (let c = 0; c < n; c++) { const idx = pass === 0 ? r * n + c : c * n + r; re[idx] = ar[c]; im[idx] = ai[c]; }
    }
  }
}

function getWaterWaveTexture() {
  if (_waterWaveTexture) return _waterWaveTexture;
  const N = 256;
  const size = N * N;
  let seed = 0x2f6b9d1;
  const rand = () => { // mulberry32
    seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const gRe = new Float64Array(size);
  const gIm = new Float64Array(size);
  for (let i = 0; i < size; i++) { // complex Gaussian white noise (Box-Muller)
    const r = Math.sqrt(-2 * Math.log(Math.max(rand(), 1e-9)));
    const a = 2 * Math.PI * rand();
    gRe[i] = r * Math.cos(a);
    gIm[i] = r * Math.sin(a);
  }

  const sRe = new Float64Array(size); // slope field packed as dh/du + i dh/dv
  const sIm = new Float64Array(size);
  const hRe = new Float64Array(size); // height field
  const hIm = new Float64Array(size);
  const kPeak = 5.0; // spectral peak (cycles per tile)
  const kCut = 56.0; // soft high cut, well inside Nyquist so slopes stay resolved at mip 0
  const windU = Math.cos(0.3);
  const windV = Math.sin(0.3);
  for (let y = 0; y < N; y++) {
    const ky = y < N / 2 ? y : y - N;
    for (let x = 0; x < N; x++) {
      const kx = x < N / 2 ? x : x - N;
      const k = Math.hypot(kx, ky);
      if (k < 1 || k > N / 2 - 2) continue;
      const c = (kx * windU + ky * windV) / k;
      const spread = 0.22 + c * c; // mostly along the wind axis, with some cross-sea
      const amp = Math.sqrt(spread * Math.exp(-1.25 * (kPeak / k) ** 2 - (k / kCut) ** 2)) / (k * k);
      const i = y * N + x;
      const m = ((N - y) % N) * N + ((N - x) % N); // index of -k: H(-k) = conj(H(k)) keeps both fields real
      const aRe = (gRe[i] + gRe[m]) * amp;
      const aIm = (gIm[i] - gIm[m]) * amp;
      hRe[i] = aRe;
      hIm[i] = aIm;
      sRe[i] = -kx * aIm - ky * aRe; // FFT⁻¹(i·kx·H − ky·H) = dh/du + i·dh/dv (up to 2π, normalised below)
      sIm[i] = kx * aRe - ky * aIm;
    }
  }
  fft2DInverse(sRe, sIm, N);
  fft2DInverse(hRe, hIm, N);

  let s2 = 0;
  let h2 = 0;
  for (let i = 0; i < size; i++) {
    s2 += sRe[i] * sRe[i] + sIm[i] * sIm[i];
    h2 += hRe[i] * hRe[i];
  }
  const sNorm = 1 / Math.sqrt(s2 / size);
  const hNorm = 1 / Math.sqrt(h2 / size);

  let w = N;
  let level = new Float32Array(size * 4);
  for (let i = 0; i < size; i++) {
    const sx = sRe[i] * sNorm;
    const sy = sIm[i] * sNorm;
    level[i * 4] = sx;
    level[i * 4 + 1] = sy;
    level[i * 4 + 2] = sx * sx + sy * sy;
    level[i * 4 + 3] = hRe[i] * hNorm;
  }
  const toHalf = THREE.DataUtils.toHalfFloat;
  const mipmaps = [];
  for (;;) {
    const data = new Uint16Array(level.length);
    for (let i = 0; i < level.length; i++) data[i] = toHalf(level[i]);
    mipmaps.push({ data, width: w, height: w });
    if (w === 1) break;
    const h = w >> 1;
    const next = new Float32Array(h * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < h; x++) {
        for (let c = 0; c < 4; c++) {
          const a = (2 * y * w + 2 * x) * 4 + c;
          next[(y * h + x) * 4 + c] = 0.25 * (level[a] + level[a + 4] + level[a + w * 4] + level[a + w * 4 + 4]);
        }
      }
    }
    level = next;
    w = h;
  }

  const tex = new THREE.DataTexture(mipmaps[0].data, N, N, THREE.RGBAFormat, THREE.HalfFloatType);
  tex.mipmaps = mipmaps;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = false;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  _waterWaveTexture = tex;
  return tex;
}

// Share of the window [x - s, x + s] covered by the interval [a, b]: an exact box filter for bands & points of light
const waterBoxCover = Fn(([x, a, b, s]) => {
  const xv = float(x).toVar();
  const sv = max(float(s), 0.001).toVar();
  return clamp(min(xv.add(sv), b).sub(max(xv.sub(sv), a)).div(sv.mul(2.0)), 0.0, 1.0);
});

/**
 * Hudson River, East River, Upper Bay & Central Park Lakes: Physically Based Estuary Water TSL Material
 * - Wave normals (normalNode) from 4 rotated, scaled & drifting samples of the LEAN wave texture whose energy follows
 *   slowly drifting wind patches; the slope variance below each pixel footprint (plus always-unresolved capillary
 *   ripples) becomes GGX roughness, so crisp chop near the piers turns into a soft glitter path towards the horizon
 *   and from the air, without shimmer or visible tiling.
 * - Murky, sediment-laden green-grey body colour lit as a diffuse volume. Metalness carries the water's Fresnel
 *   (F0 = 0.02): it hands the transmitted share to the body colour and weights the pipeline's SSR, so reflections come
 *   only from the sky IBL, the sun's GGX specular and SSR (no painted-in glint).
 * - Night: the lit skyline & far shores sit beyond SSR's reach, so an analytic city (lots, lit windows, storefronts &
 *   riverside lamps on Manhattan's shoreline, the NJ / Queens / Brooklyn waterfronts & Central Park's rim) is reflected
 *   through the same wave normals & Fresnel, blurred by the unresolved slopes into the familiar vertical light streaks.
 * - Park lakes, the Reservoir & fountains (well above the harbour) get finer, calmer ripples and a greener, duller body.
 */
function createWaterMaterial() {
  const mat = new THREE.MeshStandardNodeMaterial({
    metalness: 0.0,
    roughness: 0.25
  });

  const waveTex = getWaterWaveTexture();
  const harbourY = ISLAND_BOUNDS ? ISLAND_BOUNDS.waterLevel : -2.2;
  const pond = smoothstep(harbourY + 1.0, harbourY + 2.0, positionWorld.y);

  // [tile size (m), rotation (rad), RMS slope]: incommensurate scales & angles so no pattern repeats
  const LAYERS = [
    [61.0, 0.0, 0.052],
    [23.3, 1.93, 0.06],
    [8.7, 4.07, 0.064],
    [3.3, 2.71, 0.064]
  ];

  // vec4(mean slope x, mean slope z, unresolved slope variance, crest height)
  const waves = Fn(() => {
    const p = positionWorld.xz;
    const t = time;
    const q = p.mul(mix(float(1.0), float(2.6), pond)); // sheltered ponds: finer ripples

    // Wind patches drifting with the breeze: large-scale wave energy that reads from the air and hides tiling
    const gustA = noise2D(p.mul(0.0047).add(vec2(t.mul(0.011), t.mul(-0.007))));
    const gustB = noise2D(p.mul(0.0135).add(vec2(t.mul(-0.009), t.mul(0.013))).add(31.7));
    const gust = smoothstep(0.18, 0.82, gustA.mul(0.62).add(gustB.mul(0.38)));
    const energy = mix(float(0.45), float(1.3), gust).mul(mix(float(1.0), float(0.42), pond)).toVar();

    const slope = vec2(0.0, 0.0).toVar();
    const variance = energy.mul(energy).mul(0.0022).toVar(); // capillary ripples, always below a pixel
    const crest = float(0.0).toVar();
    for (const [L, rot, sigma] of LAYERS) {
      const c = Math.cos(rot);
      const s = Math.sin(rot);
      const speed = (0.8 * Math.sqrt(L / 9)) / L; // ~phase speed of the tile's dominant waves, in tiles per second
      const uv = vec2(q.x.mul(c).sub(q.y.mul(s)), q.x.mul(s).add(q.y.mul(c))).div(L)
        .add(vec2(Math.cos(0.3) * speed, Math.sin(0.3) * speed).mul(t));
      const smp = texture(waveTex, uv);
      const amp = energy.mul(sigma);
      slope.addAssign(vec2(smp.x.mul(c).add(smp.y.mul(s)), smp.y.mul(c).sub(smp.x.mul(s))).mul(amp));
      variance.addAssign(max(smp.z.sub(dot(smp.xy, smp.xy)), 0.0).mul(amp.mul(amp)));
      crest.addAssign(smp.w.mul(sigma));
    }
    return vec4(slope, variance, crest.mul(4.0));
  })();

  const slope = waves.xy;
  const variance = waves.z;
  // Fountain rims & other non-horizontal faces keep their own normal
  const flatTop = smoothstep(0.5, 0.9, normalWorldGeometry.y);
  const waterNormal = normalize(mix(normalWorldGeometry, vec3(slope.x.negate(), 1.0, slope.y.negate()), flatTop));
  mat.normalNode = cameraViewMatrix.transformDirection(waterNormal);

  // GGX alpha ≈ RMS slope of the unresolved waves (Beckmann m), roughness = sqrt(alpha); murkier ponds a touch duller
  mat.roughnessNode = clamp(pow(variance, 0.25).add(pond.mul(0.05)), 0.08, 0.65);

  const viewDir = normalize(cameraPosition.sub(positionWorld));
  const fresnel = pow(float(1.0).sub(clamp(dot(waterNormal, viewDir), 0.0, 1.0)), 5.0).mul(0.98).add(0.02);
  mat.metalnessNode = clamp(fresnel.mul(1.6), 0.0, 0.9);

  // Sediment-laden estuary: deep blue-green grey ↔ silty olive grey; thin sunlit crests transmit a greener tint
  mat.colorNode = Fn(() => {
    const silt = noise2D(positionWorld.xz.mul(0.0031).add(7.3));
    const body = mix(color(0x162d2c), color(0x2e3f36), smoothstep(0.25, 0.85, silt));
    const lake = mix(color(0x24321f), color(0x33402a), silt);
    const crestTint = smoothstep(0.6, 2.4, waves.w).mul(0.35).add(1.0);
    return mix(body, lake, pond).mul(crestTint);
  })();

  // Night: the lit city seen along the reflected ray. Manhattan is a stack of boxes roughly inscribed in its shoreline;
  // across the rivers stand the NJ & Queens / Brooklyn waterfronts, and around the park lakes Central Park's rim.
  // Each is a row of lots with varied heights, lit windows, storefronts & riverside lamps, box-filtered by the unresolved
  // wave slopes (vertically) & the foreshortened lateral slopes (horizontally), so distant lights smear into streaks.
  // The boxes & shorelines come from the real geography (city-config.js): [minX, minZ, maxX, maxZ] slabs inscribed in
  // the island ~1.1 km apart, the NJ shore west of it & the Brooklyn / Queens shore east of it every 900 m of z

  const IB = ISLAND_BOUNDS;
  const MANHATTAN_BOXES = [];
  for (let z0 = IB.minZ; z0 < IB.maxZ - 1; z0 += 1140) {
    const z1 = Math.min(IB.maxZ, z0 + 1140);
    let x0 = -Infinity, x1 = Infinity;
    for (let z = z0; z <= z1 + 0.1; z += (z1 - z0) / 8) {
      const s = getIslandBoundsAtZ(z);
      x0 = Math.max(x0, s.westX + 40);
      x1 = Math.min(x1, s.eastX - 40);
    }
    if (x1 - x0 > 100) MANHATTAN_BOXES.push([Math.round(x0), Math.round(z0), Math.round(x1), Math.round(z1)]);
  }
  const crossings = (polys, z) => {
    const xs = [];
    for (const poly of polys) {
      for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
        const a = poly[i], b = poly[j];
        if ((a.z > z) !== (b.z > z)) xs.push(a.x + ((z - a.z) * (b.x - a.x)) / (b.z - a.z));
      }
    }
    return xs;
  };
  const westShore = [], eastShore = [];
  for (let z = IB.minZ - 900; z <= IB.maxZ + 900; z += 900) {
    const s = getIslandBoundsAtZ(Math.max(IB.minZ, Math.min(IB.maxZ, z)));
    const w = crossings([NJ_SHORELINE_POLYGON], z).filter((x) => x < s.westX - 150);
    const e = crossings(LONG_ISLAND_POLYGONS || [], z).filter((x) => x > s.eastX + 100);
    westShore.push([z, w.length ? Math.max(...w) : s.westX - 1300]);
    eastShore.push([z, e.length ? Math.min(...e) : s.eastX + 900]);
  }
  // A shoreline x(z) through its control points, linear from one to the next. Built as a balanced sum of independent
  // per-segment terms: a 17-deep chain of nested mix() nodes takes TSL's node build exponentially long (getNodeType
  // recurses unmemoized into every path) and stalls the page
  const shoreAt = (pts, z) => {
    let terms = [];
    for (let i = 1; i < pts.length; i++) {
      const [za, xa] = pts[i - 1];
      const [zb, xb] = pts[i];
      const t = clamp(z.sub(za).div(zb - za), 0.0, 1.0);
      const before = float(1.0).sub(step(zb, z));
      const inSeg = i === 1 ? before : i === pts.length - 1 ? step(za, z) : step(za, z).mul(before);
      terms.push(inSeg.mul(mix(float(xa), float(xb), t)));
    }
    while (terms.length > 1) {
      const next = [];
      for (let i = 0; i < terms.length; i += 2) next.push(i + 1 < terms.length ? terms[i].add(terms[i + 1]) : terms[i]);
      terms = next;
    }
    return terms[0];
  };
  const CPB = CENTRAL_PARK_BOUNDS;
  const zSt = (n) => streetZ(n);
  mat.emissiveNode = Fn(() => {
    const night = smoothstep(0.55, 1.35, cityUniforms.uInteriorGlow);
    const P = positionWorld.xz;
    const R = reflect(viewDir.negate(), waterNormal);
    const horiz = max(length(R.xz), 0.001);
    const dir = R.xz.div(horiz);
    const tanEl = R.y.div(horiz);
    const sgn = vec2(mix(float(-1.0), float(1.0), step(0.0, dir.x)), mix(float(-1.0), float(1.0), step(0.0, dir.y)));
    const inv = sgn.div(max(abs(dir), vec2(0.0001))).toVar();

    // Nearest Manhattan face entered from outside
    const tIsland = float(1e5).toVar();
    for (const [x0, z0, x1, z1] of MANHATTAN_BOXES) {
      const ta = vec2(x0, z0).sub(P).mul(inv);
      const tb = vec2(x1, z1).sub(P).mul(inv);
      const tn = max(min(ta.x, tb.x), min(ta.y, tb.y));
      const tf = min(max(ta.x, tb.x), max(ta.y, tb.y));
      tIsland.assign(min(tIsland, mix(float(1e5), tn, step(0.0, tn).mul(step(tn, tf)))));
    }
    // Across the rivers: the New Jersey waterfront to the west, Queens & Brooklyn to the east
    const xWest = shoreAt(westShore, P.y).toVar();
    const xEast = shoreAt(eastShore, P.y).toVar();
    const tShoreRaw = mix(xWest, xEast, step(0.0, dir.x)).sub(P.x).mul(inv.x).toVar();
    const tShore = mix(float(8000.0), clamp(tShoreRaw, 60.0, 8000.0), step(0.0, tShoreRaw)).toVar();
    const onIsland = step(tIsland, tShore);
    // Park lakes: the walls of buildings around Central Park's rectangle, seen from inside it
    const ca = vec2(CPB.minX, CPB.minZ).sub(P).mul(inv);
    const cb = vec2(CPB.maxX, CPB.maxZ).sub(P).mul(inv);
    const tPark = clamp(min(max(ca.x, cb.x), max(ca.y, cb.y)), 60.0, 4200.0);
    const lake = step(0.5, pond);

    const tHit = mix(min(tIsland, tShore), tPark, lake).toVar();
    const hit = P.add(dir.mul(tHit)).toVar();
    const hRefl = tHit.mul(tanEl); // height up the facades that this reflection sees
    const u = hit.x.add(hit.y); // runs along whichever face was hit

    // Skyline heights: Midtown (60th to 28th St) & the Financial District (south of Chambers St) stand tallest
    const midtown = smoothstep(zSt(80), zSt(60), hit.y).mul(float(1.0).sub(smoothstep(zSt(28), zSt(14), hit.y)));
    const manhattanS = mix(float(70.0), float(215.0), max(midtown, smoothstep(4400.0, 4950.0, hit.y)));
    // Across the rivers: the Jersey City towers (Newport to Exchange Place) & Long Island City (opposite 60th-26th St)
    const jerseyCity = smoothstep(3300.0, 3900.0, hit.y).mul(float(1.0).sub(smoothstep(6100.0, 6500.0, hit.y))).mul(step(hit.x, 0.0));
    const lic = smoothstep(zSt(62), zSt(57), hit.y).mul(float(1.0).sub(smoothstep(zSt(30), zSt(25), hit.y))).mul(step(0.0, hit.x));
    const S = mix(mix(mix(float(30.0), float(120.0), max(jerseyCity, lic)), manhattanS, onIsland), float(120.0), lake);
    const brightness = mix(mix(float(0.6), float(1.0), onIsland), float(0.8), lake);

    // Footprint on the facades (m): unresolved slopes tilt the reflection ±2σ, laterally foreshortened at grazing views
    const sigma2 = sqrt(variance).mul(2.0);
    const sV = tHit.mul(sigma2).add(fwidth(hRefl)).add(0.5);
    const sU = tHit.mul(sigma2).mul(max(viewDir.y, 0.05)).add(fwidth(u)).add(0.3);

    // Lots 24 m wide with heights 0.3–1.3× the district skyline (averaged once a footprint spans several lots)
    const lot = floor(u.div(24.0));
    const r1 = hash2D(vec2(lot, 5.1));
    const r2 = hash2D(vec2(lot, 9.7));
    const r3 = hash2D(vec2(lot, 13.3));
    const lotMix = smoothstep(5.0, 20.0, sU);
    const upper = mix(waterBoxCover(hRefl, 4.5, S.mul(r1.mul(r1).add(0.3)), sV), waterBoxCover(hRefl, 4.5, S.mul(0.63), sV), lotMix);
    const ground = waterBoxCover(hRefl, 0.0, 4.5, sV);

    // Lit windows (3.2 m bays × 3.6 m floors), resolving to each lot's mean occupancy, then the street's
    const dens = mix(float(0.2), float(0.6), r2);
    const bayF = u.div(3.2);
    const floorF = hRefl.div(3.6);
    const litWin = step(hash2D(floor(vec2(bayF, floorF)).add(lot.mul(0.731))), dens);
    const pane = filteredPulse(fract(bayF), 0.16, 0.84, sU.div(3.2)).mul(filteredPulse(fract(floorF), 0.3, 0.88, sV.div(3.6)));
    const winDetail = float(1.0).sub(smoothstep(0.7, 1.8, max(sU.div(3.2), sV.div(3.6))));
    const windows = mix(mix(dens.mul(0.394), litWin.mul(pane), winDetail), float(0.4 * 0.394), lotMix);
    const tint = mix(mix(color(0xffc58a), color(0xdde6ff), step(0.62, r3)), color(0xf6d3aa), lotMix);
    const shopLit = mix(mix(float(0.1), float(1.0), step(0.35, r3)), float(0.7), lotMix);

    // Riverside promenade / highway lamps every 30 m, heads at ~8.5 m
    const lampDist = abs(fract(u.div(30.0)).sub(0.5)).mul(30.0);
    const lampU = mix(waterBoxCover(lampDist, -0.45, 0.45, sU), float(0.9 / 30.0), smoothstep(5.0, 14.0, sU));
    const lamps = lampU.mul(waterBoxCover(hRefl, 8.2, 8.8, sV)).mul(70.0);

    const city = tint.mul(windows.mul(upper).mul(0.95))
      .add(color(0xffcf9a).mul(ground.mul(shopLit).mul(0.4)))
      .add(color(0xffd9b0).mul(lamps));
    const treeline = mix(float(1.0), smoothstep(0.2, 0.42, tanEl), lake); // lake shores: only towers above the trees
    // The analytic skyline only models the rivers along the detailed island: fade it out up the Hudson & Harlem River
    // and down the Upper Bay, where its shorelines no longer match the boroughs
    const region = smoothstep(IB.minZ - 400.0, IB.minZ - 100.0, P.y).mul(float(1.0).sub(smoothstep(IB.maxZ + 200.0, IB.maxZ + 600.0, P.y)));
    return city.mul(brightness).mul(treeline).mul(fresnel).mul(night).mul(region);
  })();

  return mat;
}

/**
 * Central Park & Manhattan Park Lush Multi-Octave Turf, Clover & Mowing Stripes TSL Material
 */
function createParkLawnMaterial(isMeadow = false) {
  const mat = new THREE.MeshStandardNodeMaterial({
    metalness: 0.0,
    roughness: 0.86
  });

  const cGrassDeep = color(isMeadow ? 0x2c5c28 : 0x224c20);
  const cGrassMid = color(isMeadow ? 0x457d36 : 0x36682c);
  const cGrassSun = color(0x6b9c3e);

  mat.colorNode = Fn(() => {
    const wp = positionWorld.xz;
    const macroPatch = noise2D(wp.mul(0.06));
    const midClover = noise2D(wp.mul(0.35));
    const microBlade = noise2D(wp.mul(3.8));
    const mowStripe = sin(wp.x.mul(0.55).add(wp.y.mul(0.25))).mul(0.5).add(0.5);

    const baseLawn = mix(
      cGrassDeep,
      cGrassMid,
      macroPatch.mul(0.45).add(midClover.mul(0.35)).add(mowStripe.mul(0.20))
    );
    return mix(baseLawn, cGrassSun, microBlade.mul(0.38));
  })();

  mat.normalNode = Fn(() => {
    const wp = positionWorld.xz;
    const camDist = length(positionWorld.sub(cameraPosition));
    const detail = smoothstep(85.0, 10.0, camDist);
    const turf = noise2D(wp.mul(7.5)).sub(0.5).mul(0.008);
    return bumpNormal(turf.mul(detail));
  })();

  // Grass is a canopy of blades that shadow each other, not a flat dielectric: at grazing angles a plain F0 = 0.04 /
  // F90 = 1 Fresnel mirrors the sky and turns lawns teal, so weaken the specular and cap its grazing rise
  mat.setupSpecular = function () {
    specularColor.assign(vec3(0.025));
    specularColorBlended.assign(vec3(0.025));
    specularF90.assign(0.3);
  };

  return mat;
}

/**
 * Synthesizes a 256x256 procedural domain-warped multi-octave turbulent smoke/steam cloud texture
 * for camera-facing SpriteNodeMaterial particles (following webgpu_particles.html):
 * - R: local 3D cloud billow illumination (top-left warm sun catch)
 * - G: vertical hemisphere self-shadowing gradient (1 at top rim, 0 at shadowed belly)
 * - B: inner core vapor density
 * - A: soft, wispy, multi-lobe cloud silhouette that feathers to 0.0 well inside the quad edges
 */
let _smokeCloudTexture = null;
function getSmokeCloudTexture() {
  if (_smokeCloudTexture) return _smokeCloudTexture;

  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const imgData = ctx.createImageData(size, size);
  const data = imgData.data;

  // Adjacent texels and fBm samples reuse the same lattice points. Keep full-precision hashes for this bake only.
  const hashRows = [];
  const hash = (ix, iy) => {
    const row = hashRows[iy] || (hashRows[iy] = []);
    if (row[ix] !== undefined) return row[ix];
    const s = Math.sin(ix * 127.1 + iy * 311.7 + 19.19) * 43758.5453;
    return row[ix] = s - Math.floor(s);
  };
  const vnoise = (x, y) => {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const fx = x - ix;
    const fy = y - iy;
    const ux = fx * fx * (3.0 - 2.0 * fx);
    const uy = fy * fy * (3.0 - 2.0 * fy);
    const a = hash(ix, iy);
    const b = hash(ix + 1, iy);
    const c = hash(ix, iy + 1);
    const d = hash(ix + 1, iy + 1);
    return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
  };
  const fbm = (x, y) => {
    let v = 0.0;
    let amp = 0.52;
    let freq = 1.0;
    for (let o = 0; o < 5; o++) {
      v += vnoise(x * freq, y * freq) * amp;
      freq *= 2.05;
      amp *= 0.5;
    }
    return v;
  };

  for (let py = 0; py < size; py++) {
    const ny = (py / (size - 1)) * 2.0 - 1.0; // -1 (top) to +1 (bottom)
    for (let px = 0; px < size; px++) {
      const nx = (px / (size - 1)) * 2.0 - 1.0;
      const r = Math.hypot(nx, ny);
      const idx = (py * size + px) * 4;

      if (r >= 0.98) {
        data[idx] = 255;
        data[idx + 1] = 255;
        data[idx + 2] = 255;
        data[idx + 3] = 0;
        continue;
      }

      // Domain-warped coordinates for swirling turbulent vapor tendrils
      const u = nx * 2.3 + 4.1;
      const v = ny * 2.3 + 7.3;
      const wx = fbm(u, v) - 0.5;
      const wy = fbm(u + 5.2, v + 1.3) - 0.5;
      const cloud = fbm(u + wx * 2.2, v + wy * 2.2);
      const fineWisp = fbm((u + wx) * 2.4 + 11.7, (v + wy) * 2.4 + 3.9);

      // Multi-lobe billowy outer boundary so the puff silhouette is organic, never circular or boxy
      const angle = Math.atan2(ny, nx);
      const lobeRadius =
        0.78 +
        0.11 * Math.sin(angle * 3.0 + wx * 4.0) +
        0.07 * Math.cos(angle * 5.0 - wy * 4.0);
      const normR = r / Math.max(0.25, lobeRadius);
      const radialFalloff = Math.pow(Math.max(0.0, 1.0 - normR * normR), 1.95);

      const density = radialFalloff * Math.max(0.0, Math.min(1.0, (cloud * 0.72 + fineWisp * 0.38 - 0.14) * 1.45));

      // Finite-difference cloud height gradient for 3D puff self-shadowing
      const cloudUp = fbm(u + wx * 2.2, v - 0.18 + wy * 2.2);
      const cloudLeft = fbm(u - 0.18 + wx * 2.2, v + wy * 2.2);
      const dUp = (cloud - cloudUp) * 1.8 - ny * 0.45;
      const dLeft = (cloud - cloudLeft) * 1.8 - nx * 0.35;
      const sunLobe = Math.max(0.0, Math.min(1.0, 0.58 + dUp * 0.42 + dLeft * 0.28));
      const hemiGrad = Math.max(0.0, Math.min(1.0, (1.0 - ny) * 0.5 * 0.75 + cloud * 0.25));

      data[idx] = Math.round(sunLobe * 255);
      data[idx + 1] = Math.round(hemiGrad * 255);
      data[idx + 2] = Math.round(radialFalloff * 255);
      data[idx + 3] = Math.round(Math.min(1.0, density) * 255);
    }
  }

  ctx.putImageData(imgData, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  _smokeCloudTexture = tex;
  return tex;
}

/**
 * ConEd Iconic Street Steam Stack Volumetric Billowing SpriteNodeMaterial
 * Modelled after `three.js/examples/webgpu_particles.html`:
 * - Uses `THREE.SpriteNodeMaterial` on an instanced `PlaneGeometry(1, 1)` so every puff is a
 *   camera-facing billboard sprite with zero polygonal facets.
 * - Continuously rises from the orange-and-white ConEd stack nozzle (`life = fract(phase + time * speed)`),
 *   expands (`scaleNode`), curls downwind (`positionNode`), and rotates (`rotateUV`) with soft
 *   sunlit top rims and cool urban-canyon self-shadowing.
 */
// Transparent decal/effect planes & sprites preserve the underlying road/scene G-buffer in MRT (zero RGB & zero alpha on normal & metalRough)
const _transparentEffectMRT = mrt({
  normal: vec4(0.0, 0.0, 0.0, 0.0),
  metalRough: vec4(0.0, 0.0, 0.0, 0.0)
});

function createSteamMaterial() {
  const smokeMap = getSmokeCloudTexture();

  const mat = new THREE.SpriteNodeMaterial({
    transparent: true,
    depthWrite: false
  });
  mat.mrtNode = _transparentEffectMRT;

  const aOrigin = attribute('aSmokeOrigin', 'vec3');
  const aWind = attribute('aSmokeWind', 'vec3');
  const aParams = attribute('aSmokeParams', 'vec4'); // x: phaseOffset, y: spinSpeed, z: curlSeed, w: scaleMul

  const life = fract(aParams.x.add(time.mul(0.16)));

  // World position of each rising, wind-drifted, turbulent steam sprite
  mat.positionNode = Fn(() => {
    const l = life.toVar();
    const lift = pow(l, 0.78).mul(aWind.y);
    const drift = pow(l, 1.68).mul(4.6);
    const curlAng = l.mul(5.4).add(aParams.z).add(time.mul(0.85));
    const curlAmp = pow(l, 1.15).mul(0.68);

    const px = aOrigin.x.add(aWind.x.mul(drift)).sub(aWind.z.mul(sin(curlAng)).mul(curlAmp));
    const py = aOrigin.y.add(lift).add(cos(curlAng.mul(1.3)).mul(l).mul(0.25));
    const pz = aOrigin.z.add(aWind.z.mul(drift)).add(aWind.x.mul(cos(curlAng)).mul(curlAmp));
    return vec3(px, py, pz);
  })();

  // Billboard sprite scale: tight jet at stack mouth (~0.88m), billowing wide (~4.3m) as it rises
  mat.scaleNode = Fn(() => {
    const l = life.toVar();
    const s = mix(float(0.88), float(4.35), pow(l, 0.72)).mul(aParams.w);
    return vec2(s, s);
  })();

  const rotAngle = aParams.z.add(time.mul(aParams.y));
  const texNode = texture(smokeMap, rotateUV(uv(), rotAngle));

  mat.colorNode = Fn(() => {
    const l = life.toVar();
    const tSample = texNode;
    const billowLight = tSample.r;
    const hemiLight = tSample.g;

    const cShadowVapor = mix(color(0x8e9baa), cityUniforms.uSkyTopColor, 0.22);
    const cMidVapor = mix(color(0xdbe2ea), cityUniforms.uSkyHorizonColor, 0.18);
    const cLitVapor = mix(color(0xffffff), cityUniforms.uSunColor, 0.22);

    // Pressurized wet steam near the stack mouth is bright white; upper plume picks up warm sun & sky shadow
    const nozzleWhiteness = smoothstep(0.32, 0.0, l).mul(0.32);
    const shadeFactor = clamp(
      hemiLight.mul(0.52).add(billowLight.mul(0.48)).add(nozzleWhiteness),
      0.0,
      1.0
    );
    const baseVapor = mix(cShadowVapor, cMidVapor, smoothstep(0.0, 0.55, shadeFactor));
    return mix(baseVapor, cLitVapor, smoothstep(0.42, 0.96, shadeFactor));
  })();

  mat.opacityNode = Fn(() => {
    const l = life.toVar();
    const alphaTex = texNode.a;
    // Smooth fade-in emerging from the stack nozzle and soft dissipation fade-out at top of plume
    const fadeIn = smoothstep(0.0, 0.08, l);
    const fadeOut = pow(clamp(float(1.0).sub(l), 0.0, 1.0), 1.45);
    const nozzleCore = smoothstep(0.30, 0.02, l).mul(0.22).add(1.0);
    return clamp(alphaTex.mul(fadeIn).mul(fadeOut).mul(nozzleCore).mul(0.44), 0.0, 0.72);
  })();

  return mat;
}

/**
 * Volumetric Canyon Sun Shafts (God Rays) Streaming Through Midtown Cross-Streets
 */
function createGodRayMaterial() {
  const mat = new THREE.MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    fog: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending
  });
  mat.mrtNode = _transparentEffectMRT;

  mat.colorNode = Fn(() => {
    return mix(cityUniforms.uSunColor, cityUniforms.uSkyHorizonColor, 0.35);
  })();

  mat.opacityNode = Fn(() => {
    const p = uv();
    const radialDist = length(p.sub(vec2(0.5, 0.5)).mul(2.0));
    const radialMask = smoothstep(0.96, 0.18, radialDist);
    const rays = noise2D(vec2(p.x.mul(7.5).add(time.mul(0.06)), p.y.mul(1.8))).mul(0.45).add(0.55);
    const viewDir = normalize(cameraPosition.sub(positionWorld));
    const angleFade = smoothstep(0.15, 0.65, abs(dot(viewDir, normalWorld)));
    const sunActive = clamp(float(1.45).sub(cityUniforms.uInteriorGlow.mul(0.95)), 0.08, 1.0);
    return radialMask.mul(rays).mul(angleFade).mul(sunActive).mul(0.065);
  })();

  return mat;
}

/**
 * Soft Rounded-Rectangle Under-Vehicle Contact Shadow (Ambient Occlusion) TSL Material
 */
function createContactShadowMaterial() {
  const mat = new THREE.MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    fog: false
  });

  const shadowOpacity = Fn(() => {
    const uvCentered = uv().sub(vec2(0.5, 0.5)).mul(2.0);
    const p = abs(uvCentered);
    // Rounded-box SDF in normalized [-1, 1]^2 quad coords with smooth falloff to 0 before quad edges
    const q = p.sub(vec2(0.64, 0.70));
    const d = length(max(q, vec2(0.0, 0.0))).add(min(max(q.x, q.y), 0.0));
    const chassisAO = smoothstep(0.30, -0.14, d);
    const coreAO = smoothstep(0.76, 0.12, p.x).mul(smoothstep(0.82, 0.16, p.y));
    // Extra contact darkening directly under the 4 tires
    const wheelPatch = smoothstep(0.22, 0.0, length(p.sub(vec2(0.68, 0.56)).mul(vec2(1.4, 1.0))));
    return clamp(chassisAO.mul(0.72).add(coreAO.mul(0.18)).add(wheelPatch.mul(0.18)), 0.0, 0.88);
  })();

  mat.colorNode = Fn(() => color(0x020305))();
  mat.opacityNode = shadowOpacity;
  // Smoothly occlude wet-road SSR under the vehicle footprint proportional to shadow opacity (0 at quad edges)
  mat.mrtNode = mrt({
    normal: vec4(0.0, 0.0, 0.0, 0.0),
    metalRough: vec4(0.0, 1.0, 0.0, shadowOpacity.mul(0.88))
  });

  return mat;
}

/**
 * Car lamp flares for distant traffic (instanced sprites on a unit quad): a soft round glow with a hot core per lamp,
 * placed and sized per instance (`flarePos` = x, y, z, world size) and tinted (`flareCol` = rgb (+ an unused w, so
 * the attribute needs no padding on upload), already including the lamp's visibility from the camera), lit only at
 * dusk & night. Additive, so no fog (it would add fog colour).
 */
function createCarFlareMaterial() {
  const mat = new THREE.SpriteNodeMaterial({
    transparent: true,
    depthWrite: false,
    fog: false,
    blending: THREE.AdditiveBlending
  });
  mat.mrtNode = _transparentEffectMRT;
  const p = attribute('flarePos', 'vec4');
  mat.positionNode = p.xyz;
  mat.scaleNode = vec2(p.w, p.w);
  mat.colorNode = Fn(() => {
    const night = smoothstep(0.35, 1.3, cityUniforms.uInteriorGlow);
    const r = length(uv().sub(0.5)).mul(2.0);
    const halo = pow(smoothstep(1.0, 0.0, r), 1.5);
    const core = smoothstep(0.5, 0.0, r);
    return attribute('flareCol', 'vec4').rgb.mul(halo.add(core.mul(2.0))).mul(night);
  })();
  mat.opacityNode = float(1.0);
  return mat;
}

export {
  cityUniforms,
  WALL_KINDS,
  createCurtainWallMaterial,
  createPreWarBuildingMaterial,
  createTileShophouseMaterial,
  createFacadeBoxes,
  setFarFadeEnabled,
  FAR_FADE_NEAR_M,
  FAR_FADE_FAR_M,
  createChryslerCrownMaterial,
  createCarPaintMaterial,
  createTreeMaterial,
  createParkPavingMaterial,
  createParkWallMaterial,
  createIronFenceMaterial,
  createParkLampGlobeMaterial,
  createParkLampPoolMaterial,
  createTunnelShadeMaterial,
  createTktsStepMaterial,
  createMarbleAshlarMaterial,
  createTreeGrateMaterial,
  createRoadSurfaceMaterial,
  createRoadPaintMaterial,
  createTaipeiMarkingMaterial,
  createSidewalkMaterial,
  createCurbMaterial,
  createBillboardMaterial,
  createWaterMaterial,
  createParkLawnMaterial,
  createSteamMaterial,
  createGodRayMaterial,
  createContactShadowMaterial,
  createCarFlareMaterial
};
