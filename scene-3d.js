import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import {
  SCENE_SLIDES,
  clampSlideCursor,
  computeExplodeOffset,
  dampValue,
  detectSoftwareRendererName,
  getSceneSlide,
  resolveCameraPreset,
  resolveSceneStageLayout,
} from './scene-3d-logic.js';

const TABLE_TOP_Y = 1.16;
const HORIZON_BG = 0x0f1d16;

// Pre-allocated scratch math helpers (zero per-frame GC allocations)
const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _scale = new THREE.Vector3(1, 1, 1);
const _mat4 = new THREE.Matrix4();
const _raycaster = new THREE.Raycaster();
const _pointer = new THREE.Vector2();

export function probeSoftwareWebGL() {
  try {
    const probeCanvas = document.createElement('canvas');
    const gl = probeCanvas.getContext('webgl2') || probeCanvas.getContext('webgl');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) || '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return detectSoftwareRendererName(gpu);
  } catch {
    return true;
  }
}

export function createWoodTextures(maxAniso) {
  const colorCanvas = document.createElement('canvas');
  colorCanvas.width = 512;
  colorCanvas.height = 512;
  const cCtx = colorCanvas.getContext('2d');

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = 512;
  bumpCanvas.height = 512;
  const bCtx = bumpCanvas.getContext('2d');

  cCtx.fillStyle = '#4e331f';
  cCtx.fillRect(0, 0, 512, 512);
  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, 512, 512);

  for (let y = 0; y < 512; y += 2) {
    const wave = Math.sin(y * 0.055) * 14 + Math.cos(y * 0.14) * 6;
    const tone = Math.max(0, Math.min(255, 76 + wave * 1.4));
    cCtx.fillStyle = `rgb(${Math.round(tone * 1.1)}, ${Math.round(tone * 0.7)}, ${Math.round(tone * 0.42)})`;
    cCtx.fillRect(0, y, 512, 2);

    const bumpVal = Math.max(30, Math.min(225, 128 + wave * 2.2));
    bCtx.fillStyle = `rgb(${Math.round(bumpVal)}, ${Math.round(bumpVal)}, ${Math.round(bumpVal)})`;
    bCtx.fillRect(0, y, 512, 2);
  }

  // Subtle plank grain streaks
  for (let i = 0; i < 160; i += 1) {
    const x = (i * 53) % 512;
    const y = (i * 97) % 512;
    const len = 60 + ((i * 29) % 140);
    cCtx.fillStyle = i % 2 === 0 ? 'rgba(30, 17, 9, 0.22)' : 'rgba(130, 90, 52, 0.16)';
    cCtx.fillRect(x, y, len, 2);
    bCtx.fillStyle = i % 2 === 0 ? 'rgba(60,60,60,0.28)' : 'rgba(185,185,185,0.22)';
    bCtx.fillRect(x, y, len, 2);
  }

  const albedo = new THREE.CanvasTexture(colorCanvas);
  albedo.colorSpace = THREE.SRGBColorSpace;
  albedo.wrapS = THREE.RepeatWrapping;
  albedo.wrapT = THREE.RepeatWrapping;
  albedo.anisotropy = maxAniso;

  const bump = new THREE.CanvasTexture(bumpCanvas);
  bump.wrapS = THREE.RepeatWrapping;
  bump.wrapT = THREE.RepeatWrapping;
  bump.anisotropy = maxAniso;

  return { albedo, bump };
}

export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function createTerrazzoTextures(maxAniso) {
  const colorCanvas = document.createElement('canvas');
  colorCanvas.width = 512;
  colorCanvas.height = 512;
  const cCtx = colorCanvas.getContext('2d');

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = 512;
  bumpCanvas.height = 512;
  const bCtx = bumpCanvas.getContext('2d');

  cCtx.fillStyle = '#15251d';
  cCtx.fillRect(0, 0, 512, 512);
  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, 512, 512);

  const rand = mulberry32(25019);
  const chipPalette = ['#1e3228', '#243a2f', '#314539', '#6e6042', '#192a21'];
  for (let i = 0; i < 640; i += 1) {
    const x = rand() * 512;
    const y = rand() * 512;
    const rx = 1.4 + rand() * 3.6;
    const ry = 1.2 + rand() * 3.0;
    const rot = rand() * Math.PI;
    cCtx.fillStyle = chipPalette[Math.floor(rand() * chipPalette.length)];
    cCtx.globalAlpha = 0.45 + rand() * 0.4;
    cCtx.beginPath();
    cCtx.ellipse(x, y, rx, ry, rot, 0, Math.PI * 2);
    cCtx.fill();

    const bv = Math.round(118 + rand() * 26);
    bCtx.fillStyle = `rgb(${bv},${bv},${bv})`;
    bCtx.beginPath();
    bCtx.ellipse(x, y, rx, ry, rot, 0, Math.PI * 2);
    bCtx.fill();
  }
  cCtx.globalAlpha = 1;

  const albedo = new THREE.CanvasTexture(colorCanvas);
  albedo.colorSpace = THREE.SRGBColorSpace;
  albedo.wrapS = THREE.RepeatWrapping;
  albedo.wrapT = THREE.RepeatWrapping;
  albedo.repeat.set(5, 5);
  albedo.anisotropy = maxAniso;

  const bump = new THREE.CanvasTexture(bumpCanvas);
  bump.wrapS = THREE.RepeatWrapping;
  bump.wrapT = THREE.RepeatWrapping;
  bump.repeat.set(5, 5);
  bump.anisotropy = maxAniso;

  return { albedo, bump };
}

function createCremaTexture(maxAniso) {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');

  const grad = ctx.createRadialGradient(128, 128, 12, 128, 128, 128);
  grad.addColorStop(0, '#f4e6cf');
  grad.addColorStop(0.28, '#deb57d');
  grad.addColorStop(0.72, '#8b4e24');
  grad.addColorStop(1, '#3e1e0c');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 256, 256);

  // Subtle latte rosette heart curl
  ctx.strokeStyle = 'rgba(252, 244, 229, 0.85)';
  ctx.lineWidth = 5;
  for (let r = 18; r <= 56; r += 12) {
    ctx.beginPath();
    ctx.arc(128, 134 - r * 0.12, r, Math.PI * 0.15, Math.PI * 0.85);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAniso;
  return tex;
}

export function createContactShadowTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  const grad = ctx.createRadialGradient(128, 128, 8, 128, 128, 128);
  grad.addColorStop(0, 'rgba(6, 12, 9, 0.82)');
  grad.addColorStop(0.55, 'rgba(6, 12, 9, 0.34)');
  grad.addColorStop(1, 'rgba(6, 12, 9, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 256, 256);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createContactShadowDisc(radius, opacity, shadowTex, resources) {
  const geo = new THREE.CircleGeometry(radius, 36);
  geo.rotateX(-Math.PI / 2);
  const mat = new THREE.MeshBasicMaterial({
    map: shadowTex,
    transparent: true,
    opacity,
    depthWrite: false,
  });
  resources.geometries.push(geo);
  resources.materials.push(mat);
  return new THREE.Mesh(geo, mat);
}

function registerPart(mesh, partLabel, explodeWeight, rayTargets, shadowEnabled) {
  mesh.castShadow = shadowEnabled;
  mesh.receiveShadow = shadowEnabled;
  mesh.userData.partLabel = partLabel;
  mesh.userData.explodeWeight = explodeWeight;
  mesh.userData.baseY = mesh.position.y;
  rayTargets.push(mesh);
  return mesh;
}

function buildCourtyardPedestalStage(scene, materials, shadowTex, resources, shadowEnabled) {
  const stageGroup = new THREE.Group();

  // Wide terrazzo courtyard floor grounded at y = 0
  const floorGeo = new THREE.CircleGeometry(24, 64);
  floorGeo.rotateX(-Math.PI / 2);
  const floorMesh = new THREE.Mesh(floorGeo, materials.terrazzo);
  floorMesh.position.y = 0;
  floorMesh.receiveShadow = shadowEnabled;
  stageGroup.add(floorMesh);
  resources.geometries.push(floorGeo);

  // Soft radial contact shadow under pedestal at y = 0.016
  const pedestalShadow = createContactShadowDisc(1.75, 0.5, shadowTex, resources);
  pedestalShadow.position.y = 0.016;
  stageGroup.add(pedestalShadow);

  // Instanced sandstone paver ring framing the courtyard dining plinth (>24 items)
  const paverCount = 32;
  const paverGeo = new THREE.CylinderGeometry(0.32, 0.35, 0.036, 8);
  const paverInstanced = new THREE.InstancedMesh(paverGeo, materials.sandstone, paverCount);
  paverInstanced.receiveShadow = shadowEnabled;
  const dummy = new THREE.Object3D();
  const tintColor = new THREE.Color();
  for (let i = 0; i < paverCount; i += 1) {
    const ring = i < 16 ? 0 : 1;
    const countInRing = 16;
    const angle = ((i % countInRing) / countInRing) * Math.PI * 2 + ring * 0.2;
    const radius = ring === 0 ? 2.25 : 3.35;
    const scaleJitter = 0.88 + ((i * 19) % 24) / 100;
    dummy.position.set(Math.cos(angle) * radius, 0.018, Math.sin(angle) * radius);
    dummy.rotation.set(0, angle * 1.3, 0);
    dummy.scale.set(scaleJitter, 1, scaleJitter);
    dummy.updateMatrix();
    paverInstanced.setMatrixAt(i, dummy.matrix);
    tintColor.setHSL(0.11, 0.22, 0.28 + ((i * 7) % 10) * 0.015);
    paverInstanced.setColorAt(i, tintColor);
  }
  paverInstanced.instanceMatrix.needsUpdate = true;
  if (paverInstanced.instanceColor) paverInstanced.instanceColor.needsUpdate = true;
  paverInstanced.computeBoundingSphere();
  stageGroup.add(paverInstanced);
  resources.geometries.push(paverGeo);

  // Sculpted Café Pedestal Table (5 composite parts, bottom-center grounded at y = 0)
  const plinthPoints = [
    new THREE.Vector2(0.0, 0.0),
    new THREE.Vector2(0.68, 0.0),
    new THREE.Vector2(0.66, 0.06),
    new THREE.Vector2(0.56, 0.09),
    new THREE.Vector2(0.42, 0.14),
    new THREE.Vector2(0.24, 0.17),
    new THREE.Vector2(0.0, 0.17),
  ];
  const plinthGeo = new THREE.LatheGeometry(plinthPoints, 40);
  const plinthMesh = new THREE.Mesh(plinthGeo, materials.stoneDark);
  plinthMesh.castShadow = shadowEnabled;
  plinthMesh.receiveShadow = shadowEnabled;
  stageGroup.add(plinthMesh);

  const collarPoints = [
    new THREE.Vector2(0.24, 0.165),
    new THREE.Vector2(0.26, 0.18),
    new THREE.Vector2(0.21, 0.22),
    new THREE.Vector2(0.17, 0.24),
  ];
  const collarGeo = new THREE.LatheGeometry(collarPoints, 36);
  const collarMesh = new THREE.Mesh(collarGeo, materials.brass);
  collarMesh.castShadow = shadowEnabled;
  stageGroup.add(collarMesh);

  const colPoints = [
    new THREE.Vector2(0.17, 0.235),
    new THREE.Vector2(0.145, 0.42),
    new THREE.Vector2(0.12, 0.68),
    new THREE.Vector2(0.155, 0.94),
    new THREE.Vector2(0.29, 1.07),
    new THREE.Vector2(0.0, 1.07),
  ];
  const colGeo = new THREE.LatheGeometry(colPoints, 36);
  const colMesh = new THREE.Mesh(colGeo, materials.teak);
  colMesh.castShadow = shadowEnabled;
  colMesh.receiveShadow = shadowEnabled;
  stageGroup.add(colMesh);

  const topPoints = [
    new THREE.Vector2(0.0, 1.06),
    new THREE.Vector2(1.42, 1.06),
    new THREE.Vector2(1.48, 1.09),
    new THREE.Vector2(1.49, 1.135),
    new THREE.Vector2(1.45, TABLE_TOP_Y),
    new THREE.Vector2(0.0, TABLE_TOP_Y),
  ];
  const topGeo = new THREE.LatheGeometry(topPoints, 64);
  const topMesh = new THREE.Mesh(topGeo, materials.teak);
  topMesh.castShadow = shadowEnabled;
  topMesh.receiveShadow = shadowEnabled;
  stageGroup.add(topMesh);

  const brassRimGeo = new THREE.TorusGeometry(1.46, 0.016, 16, 72);
  brassRimGeo.rotateX(Math.PI / 2);
  const brassRimMat = materials.brass.clone();
  brassRimMat.polygonOffset = true;
  brassRimMat.polygonOffsetFactor = -1;
  brassRimMat.polygonOffsetUnits = -1;
  const brassRimMesh = new THREE.Mesh(brassRimGeo, brassRimMat);
  brassRimMesh.position.y = TABLE_TOP_Y - 0.008;
  brassRimMesh.castShadow = shadowEnabled;
  stageGroup.add(brassRimMesh);

  resources.geometries.push(plinthGeo, collarGeo, colGeo, topGeo, brassRimGeo);
  resources.materials.push(brassRimMat);

  scene.add(stageGroup);
  return stageGroup;
}

function buildSlideEspressoCroissant(materials, shadowTex, resources, shadowEnabled) {
  const group = new THREE.Group();
  const rayTargets = [];

  // Tabletop contact shadows
  const cupShadow = createContactShadowDisc(0.46, 0.34, shadowTex, resources);
  cupShadow.position.set(-0.4, 0.008, 0.1);
  group.add(cupShadow);

  const plateShadow = createContactShadowDisc(0.56, 0.34, shadowTex, resources);
  plateShadow.position.set(0.42, 0.008, -0.08);
  group.add(plateShadow);

  // 1. Stoneware Espresso Saucer (LatheGeometry, grounded at y=0)
  const saucerPts = [
    new THREE.Vector2(0.0, 0.0),
    new THREE.Vector2(0.24, 0.0),
    new THREE.Vector2(0.39, 0.045),
    new THREE.Vector2(0.41, 0.068),
    new THREE.Vector2(0.38, 0.072),
    new THREE.Vector2(0.21, 0.032),
    new THREE.Vector2(0.0, 0.03),
  ];
  const saucerGeo = new THREE.LatheGeometry(saucerPts, 44);
  const saucer = new THREE.Mesh(saucerGeo, materials.stonewareCream);
  saucer.position.set(-0.4, 0.0, 0.1);
  group.add(registerPart(saucer, 'Porcelain Espresso Saucer', 0.08, rayTargets, shadowEnabled));

  // 2. Fluted Ceramic Espresso Cup (LatheGeometry)
  const cupPts = [
    new THREE.Vector2(0.0, 0.03),
    new THREE.Vector2(0.14, 0.03),
    new THREE.Vector2(0.185, 0.09),
    new THREE.Vector2(0.235, 0.24),
    new THREE.Vector2(0.25, 0.31),
    new THREE.Vector2(0.228, 0.315),
    new THREE.Vector2(0.205, 0.23),
    new THREE.Vector2(0.155, 0.085),
    new THREE.Vector2(0.0, 0.075),
  ];
  const cupGeo = new THREE.LatheGeometry(cupPts, 44);
  const cup = new THREE.Mesh(cupGeo, materials.porcelain);
  cup.position.set(-0.4, 0.0, 0.1);
  group.add(registerPart(cup, 'Artisan Ceramic Cup', 0.36, rayTargets, shadowEnabled));

  // 3. Curved Espresso Cup Handle (TubeGeometry)
  const handleCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.18, 0.25, 0.1),
    new THREE.Vector3(-0.07, 0.26, 0.1),
    new THREE.Vector3(-0.04, 0.17, 0.1),
    new THREE.Vector3(-0.1, 0.1, 0.1),
    new THREE.Vector3(-0.22, 0.1, 0.1),
  ]);
  const handleGeo = new THREE.TubeGeometry(handleCurve, 28, 0.021, 14, false);
  const cupHandle = new THREE.Mesh(handleGeo, materials.porcelain);
  group.add(registerPart(cupHandle, 'Hand-Pulled Cup Handle', 0.36, rayTargets, shadowEnabled));

  // 4. Single-Origin Espresso Crema Disc
  const cremaGeo = new THREE.CylinderGeometry(0.208, 0.195, 0.022, 40);
  const crema = new THREE.Mesh(cremaGeo, materials.crema);
  crema.position.set(-0.4, 0.255, 0.1);
  group.add(registerPart(crema, 'Malabar Espresso & Micro-Foam Crema', 0.65, rayTargets, shadowEnabled));

  // 5. Brushed Brass Demitasse Spoon (Bowl + Stem)
  const spoonGroup = new THREE.Group();
  const bowlGeo = new THREE.SphereGeometry(0.052, 20, 14, 0, Math.PI * 2, Math.PI * 0.58, Math.PI * 0.42);
  bowlGeo.scale(0.85, 0.45, 1.3);
  const spoonBowl = new THREE.Mesh(bowlGeo, materials.brass);
  spoonBowl.position.set(0, 0.052, -0.05);
  const stemCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0.042, 0.01),
    new THREE.Vector3(0, 0.054, 0.13),
    new THREE.Vector3(0, 0.068, 0.25),
  ]);
  const stemGeo = new THREE.TubeGeometry(stemCurve, 18, 0.009, 10, false);
  const spoonStem = new THREE.Mesh(stemGeo, materials.brass);
  spoonGroup.add(spoonBowl, spoonStem);
  spoonGroup.position.set(-0.45, 0.02, 0.33);
  spoonGroup.rotation.y = 0.62;
  group.add(registerPart(spoonGroup, 'Brushed Brass Demitasse Spoon', 0.48, rayTargets, shadowEnabled));

  // 6. Beveled Oval Viennoiserie Dish (ExtrudeGeometry)
  const plateShape = new THREE.Shape();
  plateShape.absellipse(0, 0, 0.5, 0.35, 0, Math.PI * 2, false, 0);
  const plateGeo = new THREE.ExtrudeGeometry(plateShape, {
    depth: 0.024,
    bevelEnabled: true,
    bevelThickness: 0.018,
    bevelSize: 0.032,
    bevelSegments: 4,
  });
  plateGeo.rotateX(Math.PI / 2);
  const plate = new THREE.Mesh(plateGeo, materials.stonewareCharcoal);
  plate.position.set(0.42, 0.04, -0.08);
  group.add(registerPart(plate, 'Speckled Stoneware Pastry Plate', 0.12, rayTargets, shadowEnabled));

  // 7. 27-Layer Cultured-Butter Croissant (Curved body + overlapping laminated ridges)
  const croissantGroup = new THREE.Group();
  const bodyCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.27, 0.04, 0.12),
    new THREE.Vector3(-0.15, 0.11, -0.05),
    new THREE.Vector3(0.0, 0.14, -0.1),
    new THREE.Vector3(0.15, 0.11, -0.05),
    new THREE.Vector3(0.27, 0.04, 0.12),
  ]);
  const croissantCoreGeo = new THREE.TubeGeometry(bodyCurve, 36, 0.088, 18, false);
  const croissantCore = new THREE.Mesh(croissantCoreGeo, materials.pastry);
  croissantGroup.add(croissantCore);

  const ridgeRadii = [0.068, 0.095, 0.112, 0.095, 0.068];
  const ridgeGeos = [];
  ridgeRadii.forEach((r, idx) => {
    const t = (idx + 1) / (ridgeRadii.length + 1);
    const pt = bodyCurve.getPoint(t);
    const tangent = bodyCurve.getTangent(t);
    const ringGeo = new THREE.TorusGeometry(r, 0.028, 14, 26);
    const ring = new THREE.Mesh(ringGeo, idx % 2 === 0 ? materials.pastry : materials.pastryGlaze);
    ring.position.copy(pt);
    ring.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), tangent);
    ring.castShadow = shadowEnabled;
    ring.receiveShadow = shadowEnabled;
    croissantGroup.add(ring);
    ridgeGeos.push(ringGeo);
  });

  croissantGroup.position.set(0.42, 0.045, -0.08);
  croissantGroup.rotation.y = -0.28;
  group.add(registerPart(croissantGroup, '27-Layer Cultured-Butter Croissant', 0.85, rayTargets, shadowEnabled));

  // 8. Rising Aromatic Steam Wisps (animated in tick loop)
  const steamGroup = new THREE.Group();
  const steamCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(0.03, 0.14, 0.02),
    new THREE.Vector3(-0.025, 0.28, -0.02),
    new THREE.Vector3(0.02, 0.42, 0.01),
  ]);
  const steamGeo = new THREE.TubeGeometry(steamCurve, 20, 0.011, 8, false);
  for (let i = 0; i < 3; i += 1) {
    const wisp = new THREE.Mesh(steamGeo, materials.steam);
    wisp.position.set(-0.4 + (i - 1) * 0.075, 0.29, 0.1 + (i === 1 ? -0.05 : 0.03));
    wisp.rotation.y = i * 2.1;
    wisp.userData.steamPhase = i * 2.1;
    steamGroup.add(wisp);
  }
  group.add(steamGroup);

  resources.geometries.push(saucerGeo, cupGeo, handleGeo, cremaGeo, bowlGeo, stemGeo, plateGeo, croissantCoreGeo, steamGeo, ...ridgeGeos);
  return { group, rayTargets, animatedSteam: steamGroup.children };
}

function buildSlidePaneerSizzler(materials, shadowTex, resources, shadowEnabled) {
  const group = new THREE.Group();
  const rayTargets = [];

  const sizzlerShadow = createContactShadowDisc(0.95, 0.42, shadowTex, resources);
  sizzlerShadow.position.set(0, 0.008, 0);
  group.add(sizzlerShadow);

  // 1. Seasoned Rounded Walnut Trivet Base (ExtrudeGeometry with bevel)
  const trivetW = 1.24;
  const trivetD = 0.84;
  const r = 0.14;
  const shape = new THREE.Shape();
  shape.moveTo(-trivetW / 2 + r, -trivetD / 2);
  shape.lineTo(trivetW / 2 - r, -trivetD / 2);
  shape.quadraticCurveTo(trivetW / 2, -trivetD / 2, trivetW / 2, -trivetD / 2 + r);
  shape.lineTo(trivetW / 2, trivetD / 2 - r);
  shape.quadraticCurveTo(trivetW / 2, trivetD / 2, trivetW / 2 - r, trivetD / 2);
  shape.lineTo(-trivetW / 2 + r, trivetD / 2);
  shape.quadraticCurveTo(-trivetW / 2, trivetD / 2, -trivetW / 2, trivetD / 2 - r);
  shape.lineTo(-trivetW / 2, -trivetD / 2 + r);
  shape.quadraticCurveTo(-trivetW / 2, -trivetD / 2, -trivetW / 2 + r, -trivetD / 2);

  const trivetGeo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.06,
    bevelEnabled: true,
    bevelThickness: 0.016,
    bevelSize: 0.02,
    bevelSegments: 4,
  });
  trivetGeo.rotateX(Math.PI / 2);
  const trivet = new THREE.Mesh(trivetGeo, materials.walnut);
  trivet.position.set(0, 0.076, 0);
  group.add(registerPart(trivet, 'Beveled Walnut Serving Trivet', 0.08, rayTargets, shadowEnabled));

  // 2. Brushed Brass Side Rails & Corner Rivets
  const brassHardware = new THREE.Group();
  const railGeo = new THREE.BoxGeometry(0.92, 0.016, 0.024);
  const railFront = new THREE.Mesh(railGeo, materials.brass);
  railFront.position.set(0, 0.085, 0.37);
  const railBack = new THREE.Mesh(railGeo, materials.brass);
  railBack.position.set(0, 0.085, -0.37);
  const rivetGeo = new THREE.CylinderGeometry(0.018, 0.018, 0.018, 16);
  for (const [rx, rz] of [[-0.5, -0.34], [0.5, -0.34], [-0.5, 0.34], [0.5, 0.34]]) {
    const rivet = new THREE.Mesh(rivetGeo, materials.brass);
    rivet.position.set(rx, 0.088, rz);
    brassHardware.add(rivet);
  }
  brassHardware.add(railFront, railBack);
  group.add(registerPart(brassHardware, 'Brushed Brass Trivet Trim & Rivets', 0.22, rayTargets, shadowEnabled));

  // 3. Flared Cast-Iron Skillet Dish (LatheGeometry scaled subtly oval)
  const panPts = [
    new THREE.Vector2(0.0, 0.095),
    new THREE.Vector2(0.44, 0.095),
    new THREE.Vector2(0.51, 0.14),
    new THREE.Vector2(0.55, 0.2),
    new THREE.Vector2(0.525, 0.205),
    new THREE.Vector2(0.47, 0.135),
    new THREE.Vector2(0.41, 0.118),
    new THREE.Vector2(0.0, 0.118),
  ];
  const panGeo = new THREE.LatheGeometry(panPts, 48);
  panGeo.scale(1.12, 1, 0.78);
  const skillet = new THREE.Mesh(panGeo, materials.castIron);
  group.add(registerPart(skillet, 'Wood-Fired Cast-Iron Skillet', 0.34, rayTargets, shadowEnabled));

  // 4. Twin Forged Iron Side Loop Handles (TubeGeometry)
  const loopHandles = new THREE.Group();
  const leftHandleCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.58, 0.18, -0.09),
    new THREE.Vector3(-0.7, 0.2, 0),
    new THREE.Vector3(-0.58, 0.18, 0.09),
  ]);
  const handleGeoL = new THREE.TubeGeometry(leftHandleCurve, 20, 0.022, 12, false);
  const handleL = new THREE.Mesh(handleGeoL, materials.castIron);
  const handleR = new THREE.Mesh(handleGeoL, materials.castIron);
  handleR.rotation.y = Math.PI;
  loopHandles.add(handleL, handleR);
  group.add(registerPart(loopHandles, 'Forged Skillet Side Handles', 0.34, rayTargets, shadowEnabled));

  // 5. Charred Malai Paneer Medallions (5 beveled glazed paneer steaks)
  const paneerGroup = new THREE.Group();
  const pShape = new THREE.Shape();
  pShape.moveTo(-0.08, -0.06);
  pShape.lineTo(0.08, -0.06);
  pShape.lineTo(0.08, 0.06);
  pShape.lineTo(-0.08, 0.06);
  pShape.closePath();
  const paneerGeo = new THREE.ExtrudeGeometry(pShape, {
    depth: 0.055,
    bevelEnabled: true,
    bevelThickness: 0.015,
    bevelSize: 0.015,
    bevelSegments: 3,
  });
  paneerGeo.rotateX(Math.PI / 2);

  const offsets = [
    [-0.24, 0.19, -0.06, 0.22],
    [-0.04, 0.205, 0.07, -0.14],
    [0.16, 0.195, -0.05, 0.35],
    [-0.14, 0.185, 0.15, -0.4],
    [0.27, 0.19, 0.1, 0.1],
  ];
  for (const [px, py, pz, rotY] of offsets) {
    const slab = new THREE.Mesh(paneerGeo, materials.paneerCharred);
    slab.position.set(px, py, pz);
    slab.rotation.y = rotY;
    paneerGroup.add(slab);
  }
  group.add(registerPart(paneerGroup, 'Smoky Tellicherry Glazed Paneer', 0.72, rayTargets, shadowEnabled));

  // 6. Roasted Bell-Pepper Rings & Herb Sprigs (TubeGeometry)
  const veggieGroup = new THREE.Group();
  const pepperGeo = new THREE.TorusGeometry(0.075, 0.016, 12, 24);
  pepperGeo.rotateX(Math.PI / 2);
  const pepper1 = new THREE.Mesh(pepperGeo, materials.pepperRed);
  pepper1.position.set(-0.28, 0.21, 0.12);
  pepper1.rotation.x = 0.22;
  const pepper2 = new THREE.Mesh(pepperGeo, materials.pepperGold);
  pepper2.position.set(0.08, 0.22, -0.15);
  pepper2.rotation.z = -0.18;
  const herbGeo = new THREE.ConeGeometry(0.036, 0.09, 7);
  const herb1 = new THREE.Mesh(herbGeo, materials.herb);
  herb1.position.set(0.0, 0.23, 0.0);
  herb1.rotation.z = 0.5;
  veggieGroup.add(pepper1, pepper2, herb1);
  group.add(registerPart(veggieGroup, 'Charred Bell-Pepper Rings & Fresh Herbs', 1.0, rayTargets, shadowEnabled));

  // 7. Sizzle Steam Wisps
  const steamGroup = new THREE.Group();
  const sCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(-0.04, 0.18, 0.03),
    new THREE.Vector3(0.03, 0.36, -0.02),
    new THREE.Vector3(-0.02, 0.52, 0.01),
  ]);
  const sGeo = new THREE.TubeGeometry(sCurve, 20, 0.014, 8, false);
  for (let i = 0; i < 4; i += 1) {
    const wisp = new THREE.Mesh(sGeo, materials.steam);
    wisp.position.set(-0.3 + i * 0.2, 0.24, (i % 2 === 0 ? 1 : -1) * 0.08);
    wisp.rotation.y = i * 1.4;
    wisp.userData.steamPhase = i * 1.7;
    steamGroup.add(wisp);
  }
  group.add(steamGroup);

  resources.geometries.push(trivetGeo, railGeo, rivetGeo, panGeo, handleGeoL, paneerGeo, pepperGeo, herbGeo, sGeo);
  return { group, rayTargets, animatedSteam: steamGroup.children };
}

function buildSlideCourtyardCarafe(materials, shadowTex, resources, shadowEnabled, isSoftwareGl) {
  const group = new THREE.Group();
  const rayTargets = [];

  const carafeShadow = createContactShadowDisc(0.42, 0.35, shadowTex, resources);
  carafeShadow.position.set(-0.34, 0.008, 0.08);
  group.add(carafeShadow);

  const lanternShadow = createContactShadowDisc(0.45, 0.38, shadowTex, resources);
  lanternShadow.position.set(0.42, 0.008, -0.1);
  group.add(lanternShadow);

  // 1. Beveled Terrazzo Coaster Disc (LatheGeometry, y=0)
  const coasterPts = [
    new THREE.Vector2(0.0, 0.0),
    new THREE.Vector2(0.28, 0.0),
    new THREE.Vector2(0.3, 0.015),
    new THREE.Vector2(0.29, 0.036),
    new THREE.Vector2(0.26, 0.036),
    new THREE.Vector2(0.24, 0.026),
    new THREE.Vector2(0.0, 0.026),
  ];
  const coasterGeo = new THREE.LatheGeometry(coasterPts, 40);
  const coaster = new THREE.Mesh(coasterGeo, materials.stonewareCream);
  coaster.position.set(-0.34, 0.0, 0.08);
  group.add(registerPart(coaster, 'Turned Terrazzo Coaster', 0.08, rayTargets, shadowEnabled));

  // 2. Kyoto-Drip Iced Cold-Brew Core + Ice Cubes inside Carafe
  const coffeeCorePts = [
    new THREE.Vector2(0.0, 0.042),
    new THREE.Vector2(0.195, 0.042),
    new THREE.Vector2(0.205, 0.16),
    new THREE.Vector2(0.155, 0.32),
    new THREE.Vector2(0.0, 0.32),
  ];
  const coffeeCoreGeo = new THREE.LatheGeometry(coffeeCorePts, 36);
  const coffeeCore = new THREE.Mesh(coffeeCoreGeo, materials.coldBrew);
  coffeeCore.position.set(-0.34, 0.0, 0.08);
  group.add(registerPart(coffeeCore, '18-Hour Kyoto-Drip Cold Brew', 0.42, rayTargets, shadowEnabled));

  // 3. Fluted Glass Carafe Vessel (MeshPhysicalMaterial) + Ice Cubes
  const iceGeo = new THREE.BoxGeometry(0.068, 0.068, 0.068);
  const iceMat = new THREE.MeshPhysicalMaterial({
    color: 0xecf7f5,
    roughness: 0.14,
    metalness: 0.0,
    transparent: true,
    opacity: 0.72,
    clearcoat: 1.0,
  });
  const ice1 = new THREE.Mesh(iceGeo, iceMat);
  ice1.position.set(-0.37, 0.27, 0.05);
  ice1.rotation.set(0.38, 0.5, 0.22);
  const ice2 = new THREE.Mesh(iceGeo, iceMat);
  ice2.position.set(-0.3, 0.29, 0.11);
  ice2.rotation.set(-0.25, 0.9, 0.44);
  group.add(ice1, ice2);
  resources.geometries.push(iceGeo);
  resources.materials.push(iceMat);

  const carafePts = [
    new THREE.Vector2(0.0, 0.028),
    new THREE.Vector2(0.215, 0.028),
    new THREE.Vector2(0.23, 0.18),
    new THREE.Vector2(0.13, 0.4),
    new THREE.Vector2(0.148, 0.56),
    new THREE.Vector2(0.17, 0.62),
    new THREE.Vector2(0.155, 0.625),
    new THREE.Vector2(0.132, 0.56),
    new THREE.Vector2(0.114, 0.4),
    new THREE.Vector2(0.212, 0.18),
    new THREE.Vector2(0.198, 0.042),
    new THREE.Vector2(0.0, 0.042),
  ];
  const carafeGeo = new THREE.LatheGeometry(carafePts, 44);
  const glassMat = new THREE.MeshPhysicalMaterial({
    color: 0xdff2ec,
    metalness: 0.02,
    roughness: 0.06,
    transmission: isSoftwareGl ? 0 : 0.85,
    transparent: true,
    opacity: isSoftwareGl ? 0.54 : 1.0,
    ior: 1.52,
    thickness: 0.45,
    clearcoat: 1.0,
    clearcoatRoughness: 0.06,
    depthWrite: false,
  });
  resources.materials.push(glassMat);
  const carafe = new THREE.Mesh(carafeGeo, glassMat);
  carafe.renderOrder = 2;
  carafe.position.set(-0.34, 0.0, 0.08);
  group.add(registerPart(carafe, 'Hand-Blown Fluted Glass Carafe', 0.58, rayTargets, false));

  // 4. Brushed Brass Carafe Thermal Collar & Pour Handle
  const brassCollarGroup = new THREE.Group();
  const collarRingGeo = new THREE.CylinderGeometry(0.145, 0.142, 0.09, 36, 1, true);
  const collarRing = new THREE.Mesh(collarRingGeo, materials.brass);
  collarRing.position.set(-0.34, 0.41, 0.08);
  const pourHandleCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.21, 0.44, 0.08),
    new THREE.Vector3(-0.08, 0.45, 0.08),
    new THREE.Vector3(-0.05, 0.25, 0.08),
    new THREE.Vector3(-0.14, 0.16, 0.08),
  ]);
  const pourHandleGeo = new THREE.TubeGeometry(pourHandleCurve, 22, 0.016, 12, false);
  const pourHandle = new THREE.Mesh(pourHandleGeo, materials.brass);
  brassCollarGroup.add(collarRing, pourHandle);
  group.add(registerPart(brassCollarGroup, 'Brushed Brass Collar & Handle', 0.78, rayTargets, shadowEnabled));

  // 5. Curved Glass Tasting Straw
  const strawCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.35, 0.08, 0.08),
    new THREE.Vector3(-0.33, 0.56, 0.08),
    new THREE.Vector3(-0.27, 0.72, 0.1),
  ]);
  const strawGeo = new THREE.TubeGeometry(strawCurve, 20, 0.011, 10, false);
  const straw = new THREE.Mesh(strawGeo, materials.brass);
  group.add(registerPart(straw, 'Re-usable Brass Sipping Straw', 1.05, rayTargets, shadowEnabled));

  // 6. Architectural Navrangpura Brass Table Lantern (6-part composite: base, candle core, 4 ribs, pierced cap)
  const lanternGroup = new THREE.Group();
  const lBasePts = [
    new THREE.Vector2(0.0, 0.0),
    new THREE.Vector2(0.24, 0.0),
    new THREE.Vector2(0.25, 0.045),
    new THREE.Vector2(0.2, 0.075),
    new THREE.Vector2(0.0, 0.075),
  ];
  const lBaseGeo = new THREE.LatheGeometry(lBasePts, 36);
  const lBase = new THREE.Mesh(lBaseGeo, materials.brass);
  lanternGroup.add(lBase);

  const glowCoreGeo = new THREE.CylinderGeometry(0.11, 0.11, 0.34, 24);
  const glowCore = new THREE.Mesh(glowCoreGeo, materials.lanternGlow);
  glowCore.position.y = 0.25;
  lanternGroup.add(glowCore);

  const ribGeos = [];
  for (let i = 0; i < 4; i += 1) {
    const ang = (i / 4) * Math.PI * 2 + Math.PI / 4;
    const rx = Math.cos(ang);
    const rz = Math.sin(ang);
    const ribCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(rx * 0.21, 0.06, rz * 0.21),
      new THREE.Vector3(rx * 0.25, 0.26, rz * 0.25),
      new THREE.Vector3(rx * 0.19, 0.48, rz * 0.19),
    ]);
    const rGeo = new THREE.TubeGeometry(ribCurve, 16, 0.012, 8, false);
    const rib = new THREE.Mesh(rGeo, materials.brass);
    rib.castShadow = shadowEnabled;
    lanternGroup.add(rib);
    ribGeos.push(rGeo);
  }

  const capPts = [
    new THREE.Vector2(0.23, 0.47),
    new THREE.Vector2(0.18, 0.56),
    new THREE.Vector2(0.06, 0.62),
    new THREE.Vector2(0.035, 0.67),
    new THREE.Vector2(0.0, 0.7),
  ];
  const capGeo = new THREE.LatheGeometry(capPts, 36);
  const lCap = new THREE.Mesh(capGeo, materials.brass);
  lanternGroup.add(lCap);

  lanternGroup.position.set(0.42, 0.0, -0.1);
  group.add(registerPart(lanternGroup, 'Navrangpura Courtyard Brass Lantern', 0.88, rayTargets, shadowEnabled));

  resources.geometries.push(coasterGeo, coffeeCoreGeo, carafeGeo, collarRingGeo, pourHandleGeo, strawGeo, lBaseGeo, glowCoreGeo, capGeo, ...ribGeos);
  return { group, rayTargets, animatedSteam: [] };
}

function buildSlideBriocheBurger(materials, shadowTex, resources, shadowEnabled) {
  const group = new THREE.Group();
  const rayTargets = [];

  const boardShadow = createContactShadowDisc(0.86, 0.4, shadowTex, resources);
  boardShadow.position.set(0, 0.008, 0);
  group.add(boardShadow);

  // 1. Beveled Charcoal Stoneware Slate Board
  const sW = 1.18;
  const sD = 0.86;
  const sR = 0.1;
  const slateShape = new THREE.Shape();
  slateShape.moveTo(-sW / 2 + sR, -sD / 2);
  slateShape.lineTo(sW / 2 - sR, -sD / 2);
  slateShape.quadraticCurveTo(sW / 2, -sD / 2, sW / 2, -sD / 2 + sR);
  slateShape.lineTo(sW / 2, sD / 2 - sR);
  slateShape.quadraticCurveTo(sW / 2, sD / 2, sW / 2 - sR, sD / 2);
  slateShape.lineTo(-sW / 2 + sR, sD / 2);
  slateShape.quadraticCurveTo(-sW / 2, sD / 2, -sW / 2, sD / 2 - sR);
  slateShape.lineTo(-sW / 2, -sD / 2 + sR);
  slateShape.quadraticCurveTo(-sW / 2, -sD / 2, -sW / 2 + sR, -sD / 2);
  const slateGeo = new THREE.ExtrudeGeometry(slateShape, {
    depth: 0.036,
    bevelEnabled: true,
    bevelThickness: 0.012,
    bevelSize: 0.018,
    bevelSegments: 3,
  });
  slateGeo.rotateX(Math.PI / 2);
  const slate = new THREE.Mesh(slateGeo, materials.stonewareCharcoal);
  slate.position.set(0, 0.048, 0);
  group.add(registerPart(slate, 'Beveled Stoneware Slate Board', 0.06, rayTargets, shadowEnabled));

  // 2. Roasted Crispy Fries Side Stack (7 batons on right side of slate)
  const friesGroup = new THREE.Group();
  const fryGeo = new THREE.BoxGeometry(0.036, 0.036, 0.34);
  const fryCoords = [
    [0.36, 0.068, -0.08, 0.14, 0.06],
    [0.42, 0.068, 0.02, -0.18, 0.04],
    [0.39, 0.102, -0.02, 0.32, 0.1],
    [0.46, 0.068, -0.12, 0.42, -0.05],
    [0.44, 0.102, 0.06, -0.25, 0.14],
    [0.34, 0.068, 0.12, -0.45, 0.02],
  ];
  for (const [fx, fy, fz, ry, rx] of fryCoords) {
    const fry = new THREE.Mesh(fryGeo, materials.pastryGlaze);
    fry.position.set(fx, fy, fz);
    fry.rotation.set(rx, ry, 0);
    friesGroup.add(fry);
  }
  group.add(registerPart(friesGroup, 'Herb-Sea-Salted Shoestring Fries', 0.18, rayTargets, shadowEnabled));

  // 3. Toasted Brioche Heel Bun (LatheGeometry)
  const bx = -0.14;
  const bz = 0.02;
  const heelPts = [
    new THREE.Vector2(0.0, 0.05),
    new THREE.Vector2(0.25, 0.05),
    new THREE.Vector2(0.29, 0.075),
    new THREE.Vector2(0.285, 0.125),
    new THREE.Vector2(0.26, 0.145),
    new THREE.Vector2(0.0, 0.145),
  ];
  const heelGeo = new THREE.LatheGeometry(heelPts, 40);
  const heel = new THREE.Mesh(heelGeo, materials.pastry);
  heel.position.set(bx, 0.0, bz);
  group.add(registerPart(heel, 'Toasted Brioche Heel Bun', 0.24, rayTargets, shadowEnabled));

  // 4. Crisp Garden Greens & Ruby Tomato Slice
  const saladGroup = new THREE.Group();
  const greensGeo = new THREE.TorusGeometry(0.23, 0.045, 10, 28);
  greensGeo.rotateX(Math.PI / 2);
  greensGeo.scale(1.05, 0.55, 1.05);
  const greens = new THREE.Mesh(greensGeo, materials.herb);
  greens.position.set(bx, 0.16, bz);
  const tomatoGeo = new THREE.CylinderGeometry(0.22, 0.22, 0.032, 32);
  const tomato = new THREE.Mesh(tomatoGeo, materials.pepperRed);
  tomato.position.set(bx, 0.185, bz);
  saladGroup.add(greens, tomato);
  group.add(registerPart(saladGroup, 'Crisp Oakleaf Greens & Heirloom Tomato', 0.44, rayTargets, shadowEnabled));

  // 5. Thick Seared Herb-Crusted Patty (LatheGeometry)
  const pattyPts = [
    new THREE.Vector2(0.0, 0.2),
    new THREE.Vector2(0.26, 0.2),
    new THREE.Vector2(0.285, 0.235),
    new THREE.Vector2(0.282, 0.285),
    new THREE.Vector2(0.255, 0.308),
    new THREE.Vector2(0.0, 0.308),
  ];
  const pattyGeo = new THREE.LatheGeometry(pattyPts, 40);
  const patty = new THREE.Mesh(pattyGeo, materials.coldBrew);
  patty.position.set(bx, 0.0, bz);
  group.add(registerPart(patty, 'Seared Herb-Crusted Artisanal Patty', 0.64, rayTargets, shadowEnabled));

  // 6. Molten Aged Cheddar Skirt & Crispy Onion Rings
  const cheeseOnionGroup = new THREE.Group();
  const cheddarGeo = new THREE.BoxGeometry(0.46, 0.024, 0.46);
  const cheddar = new THREE.Mesh(cheddarGeo, materials.cheddar);
  cheddar.position.set(bx, 0.315, bz);
  cheddar.rotation.y = Math.PI / 4;

  const onionGeo = new THREE.TorusGeometry(0.145, 0.022, 12, 26);
  onionGeo.rotateX(Math.PI / 2);
  const onion1 = new THREE.Mesh(onionGeo, materials.pastryGlaze);
  onion1.position.set(bx - 0.03, 0.345, bz + 0.02);
  onion1.rotation.z = 0.08;
  const onion2 = new THREE.Mesh(onionGeo, materials.pastryGlaze);
  onion2.scale.set(0.84, 0.84, 0.84);
  onion2.position.set(bx + 0.04, 0.37, bz - 0.03);
  onion2.rotation.x = -0.1;
  cheeseOnionGroup.add(cheddar, onion1, onion2);
  group.add(registerPart(cheeseOnionGroup, 'Molten Cheddar & Crispy Onion Rings', 0.82, rayTargets, shadowEnabled));

  // 7. Domed Brioche Crown with Instanced Sesame Seeds + Brass Skewer Pick
  const crownGroup = new THREE.Group();
  const crownPts = [
    new THREE.Vector2(0.0, 0.38),
    new THREE.Vector2(0.275, 0.38),
    new THREE.Vector2(0.29, 0.43),
    new THREE.Vector2(0.245, 0.5),
    new THREE.Vector2(0.14, 0.555),
    new THREE.Vector2(0.0, 0.57),
  ];
  const crownGeo = new THREE.LatheGeometry(crownPts, 44);
  const crownMesh = new THREE.Mesh(crownGeo, materials.pastryGlaze);
  crownGroup.add(crownMesh);

  const seedCount = 28;
  const seedGeo = new THREE.SphereGeometry(0.011, 8, 6);
  seedGeo.scale(1.5, 0.55, 0.9);
  const seedInst = new THREE.InstancedMesh(seedGeo, materials.stonewareCream, seedCount);
  const rand = mulberry32(4207);
  for (let i = 0; i < seedCount; i += 1) {
    const phi = 0.25 + rand() * 0.72;
    const theta = (i / seedCount) * Math.PI * 2 + rand() * 0.3;
    const rRing = Math.sin(phi) * 0.24;
    const sy = 0.395 + Math.cos(phi) * 0.175;
    _v1.set(Math.cos(theta) * rRing, sy, Math.sin(theta) * rRing);
    _quat.setFromAxisAngle(_v2.set(0, 1, 0), theta);
    _scale.setScalar(0.85 + rand() * 0.3);
    _mat4.compose(_v1, _quat, _scale);
    seedInst.setMatrixAt(i, _mat4);
  }
  seedInst.instanceMatrix.needsUpdate = true;
  seedInst.computeBoundingSphere();
  crownGroup.add(seedInst);

  const skewerGeo = new THREE.CylinderGeometry(0.008, 0.006, 0.24, 12);
  const skewer = new THREE.Mesh(skewerGeo, materials.brass);
  skewer.position.set(0.02, 0.64, -0.01);
  skewer.rotation.z = -0.14;
  const oliveGeo = new THREE.SphereGeometry(0.036, 16, 12);
  const olive = new THREE.Mesh(oliveGeo, materials.herb);
  olive.position.set(0.034, 0.7, -0.01);
  crownGroup.add(skewer, olive);

  crownGroup.position.set(bx, 0.0, bz);
  group.add(registerPart(crownGroup, 'Sesame Brioche Crown & Brass Pick', 1.08, rayTargets, shadowEnabled));

  resources.geometries.push(
    slateGeo,
    fryGeo,
    heelGeo,
    greensGeo,
    tomatoGeo,
    pattyGeo,
    cheddarGeo,
    onionGeo,
    crownGeo,
    seedGeo,
    skewerGeo,
    oliveGeo,
  );
  return { group, rayTargets, animatedSteam: [] };
}

export function mountPier25Scene3D({
  mountEl,
  statusEl,
  partCaptionEl,
  onSlideChange,
  onPartInspect,
}) {
  if (!mountEl) return null;

  const isSoftwareGl = probeSoftwareWebGL();
  const renderer = new THREE.WebGLRenderer({
    antialias: !isSoftwareGl,
    powerPreference: 'high-performance',
    alpha: false,
  });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.12;
  renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
  renderer.shadowMap.enabled = !isSoftwareGl;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.domElement.style.width = '100%';
  renderer.domElement.style.height = '100%';
  renderer.domElement.style.display = 'block';
  renderer.domElement.setAttribute('aria-label', 'Interactive 3D Pier 25 dining showcase');
  renderer.domElement.addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
    cancelPendingFrame();
  });

  mountEl.innerHTML = '';
  mountEl.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(HORIZON_BG);
  scene.fog = new THREE.FogExp2(HORIZON_BG, 0.062);

  const pmrem = new THREE.PMREMGenerator(renderer);
  const envRT = pmrem.fromScene(new RoomEnvironment(), 0.04);
  scene.environment = envRT.texture;
  pmrem.dispose();

  const rect = mountEl.getBoundingClientRect();
  const initialLayout = resolveSceneStageLayout(rect.width || 1280, rect.height || 720);
  const camera = new THREE.PerspectiveCamera(initialLayout.fov, initialLayout.aspect, 0.1, 80);
  const heroPreset = resolveCameraPreset('hero');
  camera.position.set(...heroPreset.position);

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = !isSoftwareGl;
  controls.dampingFactor = 0.06;
  controls.enablePan = false;
  controls.minDistance = 2.0;
  controls.maxDistance = 7.2;
  controls.minPolarAngle = 0.2;
  controls.maxPolarAngle = Math.PI * 0.47;
  controls.target.set(...heroPreset.target);
  controls.update();

  // Warm key light vs Cool Hemisphere fill + Warm rim light
  const hemiLight = new THREE.HemisphereLight(0xa3c9bd, 0x2a2016, 0.9);
  scene.add(hemiLight);

  const keyLight = new THREE.DirectionalLight(0xffe6bf, 2.45);
  keyLight.position.set(4.2, 6.8, 3.6);
  keyLight.castShadow = !isSoftwareGl;
  keyLight.shadow.mapSize.width = 1024;
  keyLight.shadow.mapSize.height = 1024;
  keyLight.shadow.camera.near = 0.5;
  keyLight.shadow.camera.far = 16;
  keyLight.shadow.camera.left = -3.4;
  keyLight.shadow.camera.right = 3.4;
  keyLight.shadow.camera.top = 3.4;
  keyLight.shadow.camera.bottom = -3.4;
  keyLight.shadow.bias = -0.0005;
  keyLight.shadow.normalBias = 0.02;
  scene.add(keyLight);

  const rimLight = new THREE.DirectionalLight(0xe5b96b, 0.95);
  rimLight.position.set(-4.0, 3.2, -4.4);
  scene.add(rimLight);

  const lanternPointLight = new THREE.PointLight(0xffb454, 0.0, 6.0, 2.0);
  lanternPointLight.position.set(0.42, TABLE_TOP_Y + 0.35, -0.1);
  scene.add(lanternPointLight);

  const maxAniso = Math.min(8, renderer.capabilities.getMaxAnisotropy() || 1);
  const woodTex = createWoodTextures(maxAniso);
  const terrazzoTex = createTerrazzoTextures(maxAniso);
  const cremaTex = createCremaTexture(maxAniso);
  const shadowTex = createContactShadowTexture();

  const resources = {
    geometries: [],
    materials: [],
    textures: [woodTex.albedo, woodTex.bump, terrazzoTex.albedo, terrazzoTex.bump, cremaTex, shadowTex, envRT.texture],
  };

  const materials = {
    terrazzo: new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: terrazzoTex.albedo,
      bumpMap: terrazzoTex.bump,
      bumpScale: 0.008,
      roughness: 0.88,
      metalness: 0.04,
    }),
    sandstone: new THREE.MeshStandardMaterial({
      color: 0x7d715c,
      roughness: 0.88,
      metalness: 0.04,
    }),
    stoneDark: new THREE.MeshStandardMaterial({
      color: 0x262926,
      roughness: 0.82,
      metalness: 0.08,
    }),
    teak: new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: woodTex.albedo,
      bumpMap: woodTex.bump,
      bumpScale: 0.018,
      roughness: 0.68,
      metalness: 0.06,
    }),
    walnut: new THREE.MeshStandardMaterial({
      color: 0x996d49,
      map: woodTex.albedo,
      bumpMap: woodTex.bump,
      bumpScale: 0.02,
      roughness: 0.78,
      metalness: 0.05,
    }),
    brass: new THREE.MeshStandardMaterial({
      color: 0xdab464,
      metalness: 0.92,
      roughness: 0.22,
    }),
    stonewareCream: new THREE.MeshStandardMaterial({
      color: 0xf1e8d9,
      roughness: 0.72,
      metalness: 0.03,
    }),
    stonewareCharcoal: new THREE.MeshStandardMaterial({
      color: 0x252d29,
      roughness: 0.76,
      metalness: 0.06,
    }),
    porcelain: new THREE.MeshStandardMaterial({
      color: 0xfbf8f1,
      roughness: 0.18,
      metalness: 0.02,
    }),
    crema: new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: cremaTex,
      roughness: 0.14,
      metalness: 0.02,
    }),
    pastry: new THREE.MeshStandardMaterial({
      color: 0xc97b32,
      bumpMap: woodTex.bump,
      bumpScale: 0.014,
      roughness: 0.42,
      metalness: 0.02,
    }),
    pastryGlaze: new THREE.MeshStandardMaterial({
      color: 0xe29a42,
      roughness: 0.24,
      metalness: 0.04,
    }),
    castIron: new THREE.MeshStandardMaterial({
      color: 0x1e2120,
      bumpMap: terrazzoTex.bump,
      bumpScale: 0.012,
      roughness: 0.58,
      metalness: 0.45,
    }),
    paneerCharred: new THREE.MeshStandardMaterial({
      color: 0xe68d3a,
      roughness: 0.28,
      metalness: 0.03,
    }),
    pepperRed: new THREE.MeshStandardMaterial({
      color: 0xb93824,
      roughness: 0.2,
      metalness: 0.04,
    }),
    pepperGold: new THREE.MeshStandardMaterial({
      color: 0xdfa22a,
      roughness: 0.2,
      metalness: 0.04,
    }),
    herb: new THREE.MeshStandardMaterial({
      color: 0x2d6938,
      roughness: 0.65,
      metalness: 0.02,
    }),
    coldBrew: new THREE.MeshStandardMaterial({
      color: 0x2e170a,
      roughness: 0.1,
      metalness: 0.05,
    }),
    lanternGlow: new THREE.MeshStandardMaterial({
      color: 0xffe4b3,
      emissive: 0xffa638,
      emissiveIntensity: 1.8,
      roughness: 0.25,
    }),
    cheddar: new THREE.MeshStandardMaterial({
      color: 0xf4a922,
      roughness: 0.24,
      metalness: 0.04,
    }),
    steam: new THREE.MeshBasicMaterial({
      color: 0xf7f1e3,
      transparent: true,
      opacity: 0.16,
      depthWrite: false,
    }),
  };
  Object.values(materials).forEach((m) => resources.materials.push(m));

  const shadowEnabled = !isSoftwareGl;
  buildCourtyardPedestalStage(scene, materials, shadowTex, resources, shadowEnabled);

  // Instanced ambient warm terrace dust/ember motes (32 instances)
  const moteCount = 32;
  const moteGeo = new THREE.SphereGeometry(0.018, 8, 8);
  const moteMat = new THREE.MeshBasicMaterial({
    color: 0xeac97d,
    transparent: true,
    opacity: 0.52,
    depthWrite: false,
  });
  const moteMesh = new THREE.InstancedMesh(moteGeo, moteMat, moteCount);
  moteMesh.frustumCulled = false;
  const moteMeta = [];
  for (let i = 0; i < moteCount; i += 1) {
    const angle = (i / moteCount) * Math.PI * 2;
    const radius = 1.85 + (i % 5) * 0.42;
    const baseY = 0.6 + ((i * 17) % 10) * 0.19;
    moteMeta.push({ angle, radius, baseY, speed: 0.25 + (i % 4) * 0.08 });
    _v1.set(Math.cos(angle) * radius, baseY, Math.sin(angle) * radius);
    _mat4.compose(_v1, _quat, _scale);
    moteMesh.setMatrixAt(i, _mat4);
  }
  moteMesh.instanceMatrix.needsUpdate = true;
  moteMesh.computeBoundingSphere();
  scene.add(moteMesh);
  resources.geometries.push(moteGeo);
  resources.materials.push(moteMat);

  // Build the 4 Culinary Scene Slides
  const slideStageRoot = new THREE.Group();
  slideStageRoot.position.y = TABLE_TOP_Y;
  scene.add(slideStageRoot);

  const builtSlides = [
    buildSlideEspressoCroissant(materials, shadowTex, resources, shadowEnabled),
    buildSlidePaneerSizzler(materials, shadowTex, resources, shadowEnabled),
    buildSlideCourtyardCarafe(materials, shadowTex, resources, shadowEnabled, isSoftwareGl),
    buildSlideBriocheBurger(materials, shadowTex, resources, shadowEnabled),
  ];

  builtSlides.forEach((slideObj, idx) => {
    slideObj.group.visible = idx === 0;
    slideObj.group.position.set(0, 0, 0);
    slideStageRoot.add(slideObj.group);
  });

  if (!isSoftwareGl) {
    renderer.compile(scene, camera);
  }

  // Interactive runtime state
  let activeSlideIdx = 0;
  let explodeTarget = 0;
  let explodeCurrent = 0;
  let autoRotate = true;
  let turntableAngle = 0;
  let cameraTransitionActive = false;
  const camTargetPos = new THREE.Vector3(...heroPreset.position);
  const camTargetLook = new THREE.Vector3(...heroPreset.target);
  let selectedMesh = null;
  let highlightRestoreHex = 0x000000;
  let highlightUntil = 0;
  let isSectionVisible = true;
  let isDisposed = false;
  let frameHandle = 0;
  let timerHandle = 0;
  let lastTime = performance.now();
  let renderBusy = false;
  let renderDirty = false;
  let lastMoveRaycast = 0;
  let isUpdatingControls = false;
  let lastViewportWidth = 0;
  let lastViewportHeight = 0;

  function cancelPendingFrame() {
    if (frameHandle) {
      window.cancelAnimationFrame(frameHandle);
      frameHandle = 0;
    }
    if (timerHandle) {
      window.clearTimeout(timerHandle);
      timerHandle = 0;
    }
    renderBusy = false;
    renderDirty = false;
  }

  function clearHighlight() {
    if (selectedMesh && selectedMesh.material && selectedMesh.material.emissive) {
      selectedMesh.material.emissive.setHex(highlightRestoreHex);
    }
    selectedMesh = null;
  }

  function updatePartExplosions() {
    const activeGroup = builtSlides[activeSlideIdx].group;
    activeGroup.children.forEach((child) => {
      if (child.userData && typeof child.userData.baseY === 'number') {
        child.position.y = computeExplodeOffset(
          child.userData.baseY,
          child.userData.explodeWeight || 0,
          explodeCurrent,
        );
      }
    });
  }

  function stepAnimation(now) {
    const rawDt = (now - lastTime) / 1000;
    lastTime = now;
    const dt = Math.min(Math.max(rawDt, 0.001), 0.1);
    const elapsed = now * 0.001;

    // 1. Explode layer damping
    if (Math.abs(explodeCurrent - explodeTarget) > 0.001) {
      explodeCurrent = dampValue(explodeCurrent, explodeTarget, 8.5, dt);
    } else {
      explodeCurrent = explodeTarget;
    }
    updatePartExplosions();

    // 2. Smooth camera preset transition
    if (cameraTransitionActive) {
      camera.position.x = dampValue(camera.position.x, camTargetPos.x, 6.5, dt);
      camera.position.y = dampValue(camera.position.y, camTargetPos.y, 6.5, dt);
      camera.position.z = dampValue(camera.position.z, camTargetPos.z, 6.5, dt);

      controls.target.x = dampValue(controls.target.x, camTargetLook.x, 6.5, dt);
      controls.target.y = dampValue(controls.target.y, camTargetLook.y, 6.5, dt);
      controls.target.z = dampValue(controls.target.z, camTargetLook.z, 6.5, dt);

      if (
        camera.position.distanceTo(camTargetPos) < 0.02 &&
        controls.target.distanceTo(camTargetLook) < 0.02
      ) {
        cameraTransitionActive = false;
      }
    }

    // 3. Gentle turntable rotation + steam/ember animation
    if (autoRotate && !isSoftwareGl) {
      turntableAngle += dt * 0.24;
    } else if (autoRotate && isSoftwareGl) {
      turntableAngle += dt * 0.18;
    }
    slideStageRoot.rotation.y = turntableAngle;

    const steamList = builtSlides[activeSlideIdx].animatedSteam || [];
    for (let i = 0; i < steamList.length; i += 1) {
      const wisp = steamList[i];
      const phase = (elapsed * 0.7 + (wisp.userData.steamPhase || 0)) % (Math.PI * 2);
      wisp.position.y = 0.27 + Math.sin(phase) * 0.04;
      wisp.rotation.y += dt * 0.8;
    }

    for (let i = 0; i < moteCount; i += 1) {
      const m = moteMeta[i];
      const a = m.angle + elapsed * m.speed * 0.14;
      const y = m.baseY + Math.sin(elapsed * 1.1 + i) * 0.12;
      _v1.set(Math.cos(a) * m.radius, y, Math.sin(a) * m.radius);
      _mat4.compose(_v1, _quat, _scale);
      moteMesh.setMatrixAt(i, _mat4);
    }
    moteMesh.instanceMatrix.needsUpdate = true;

    // 4. Lantern glow intensity smooth transition on Slide 2
    const targetLanternIntensity = activeSlideIdx === 2 ? 2.1 : 0.0;
    lanternPointLight.intensity = dampValue(lanternPointLight.intensity, targetLanternIntensity, 7, dt);

    // 5. Clear temporary inspection highlight after timeout
    if (selectedMesh && now > highlightUntil) {
      clearHighlight();
    }

    isUpdatingControls = true;
    controls.update();
    isUpdatingControls = false;
  }

  function afterDraw(cb, delayMs = 80) {
    const gl = renderer.getContext();
    if (gl && typeof gl.fenceSync === 'function') {
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        if (isDisposed) return;
        const state = sync ? gl.getSyncParameter(sync, gl.SYNC_STATUS) : gl.SIGNALED;
        if (state === gl.UNSIGNALED) {
          timerHandle = window.setTimeout(poll, 4);
        } else {
          if (sync) gl.deleteSync(sync);
          timerHandle = window.setTimeout(cb, delayMs);
        }
      };
      timerHandle = window.setTimeout(poll, 4);
    } else {
      timerHandle = window.setTimeout(cb, delayMs);
    }
  }

  function markFrameRendered() {
    if (statusEl) {
      statusEl.dataset.renderedSlide = getSceneSlide(activeSlideIdx).id;
    }
  }

  function requestRender() {
    if (isDisposed) return;
    if (renderBusy) {
      renderDirty = true;
      return;
    }
    renderBusy = true;
    frameHandle = window.requestAnimationFrame((now) => {
      frameHandle = 0;
      if (isDisposed) {
        renderBusy = false;
        return;
      }
      renderDirty = false;
      stepAnimation(now);
      renderer.render(scene, camera);
      markFrameRendered();
      const done = () => {
        renderBusy = false;
        if (renderDirty && !isDisposed) requestRender();
      };
      if (isSoftwareGl) afterDraw(done, 12);
      else done();
    });
  }

  function tick(now) {
    frameHandle = 0;
    if (isDisposed || !isSectionVisible) return;
    stepAnimation(now || performance.now());
    renderer.render(scene, camera);
    markFrameRendered();

    const needsContinuousLoop =
      autoRotate ||
      cameraTransitionActive ||
      Math.abs(explodeCurrent - explodeTarget) > 0.002 ||
      (builtSlides[activeSlideIdx].animatedSteam?.length || 0) > 0;

    if (!needsContinuousLoop) {
      return;
    }
    if (isSoftwareGl) {
      afterDraw(() => tick(performance.now()), 80);
    } else {
      frameHandle = window.requestAnimationFrame(tick);
    }
  }

  function startLoopOrRender() {
    if (isDisposed) return;
    cancelPendingFrame();
    lastTime = performance.now();
    if (isSectionVisible) {
      if (isSoftwareGl) {
        requestRender();
      } else {
        frameHandle = window.requestAnimationFrame(tick);
      }
    }
  }

  // Stop preset transition if user drags OrbitControls
  controls.addEventListener('start', () => {
    cameraTransitionActive = false;
  });

  controls.addEventListener('change', () => {
    if (isUpdatingControls) return;
    if (isSoftwareGl || !autoRotate) {
      requestRender();
    }
  });

  function setSlide(nextIdx) {
    const safeIdx = clampSlideCursor(nextIdx, SCENE_SLIDES.length);
    activeSlideIdx = safeIdx;
    clearHighlight();
    builtSlides.forEach((slideObj, idx) => {
      slideObj.group.visible = idx === safeIdx;
    });
    if (isSoftwareGl) {
      explodeCurrent = explodeTarget;
      lanternPointLight.intensity = safeIdx === 2 ? 2.1 : 0.0;
    }
    updatePartExplosions();
    const meta = getSceneSlide(safeIdx);
    if (statusEl) {
      statusEl.dataset.activeSlide = meta.id;
      statusEl.dataset.activeIndex = String(safeIdx);
    }
    if (partCaptionEl) {
      partCaptionEl.textContent = meta.partsSummary;
    }
    if (typeof onSlideChange === 'function') {
      onSlideChange(meta);
    }
    requestRender();
  }

  function setCameraPreset(presetId) {
    const preset = resolveCameraPreset(presetId);
    camTargetPos.set(...preset.position);
    camTargetLook.set(...preset.target);
    cameraTransitionActive = true;
    if (isSoftwareGl) {
      camera.position.copy(camTargetPos);
      controls.target.copy(camTargetLook);
      cameraTransitionActive = false;
      isUpdatingControls = true;
      controls.update();
      isUpdatingControls = false;
      requestRender();
    } else {
      startLoopOrRender();
    }
  }

  function setExplode(normalizedValue) {
    explodeTarget = Math.max(0, Math.min(1, Number(normalizedValue) || 0));
    if (statusEl) {
      statusEl.dataset.exploded = explodeTarget > 0.02 ? 'true' : 'false';
    }
    if (isSoftwareGl) {
      explodeCurrent = explodeTarget;
      updatePartExplosions();
      requestRender();
    } else {
      startLoopOrRender();
    }
  }

  function setAutoRotate(enabled) {
    autoRotate = Boolean(enabled);
    if (autoRotate) {
      startLoopOrRender();
    } else {
      requestRender();
    }
  }

  function handleResize() {
    if (isDisposed) return;
    const r = mountEl.getBoundingClientRect();
    const w = Math.max(300, Math.round(r.width));
    const h = Math.max(300, Math.round(r.height));
    if (w === lastViewportWidth && h === lastViewportHeight) return;
    lastViewportWidth = w;
    lastViewportHeight = h;
    const layout = resolveSceneStageLayout(w, h);
    camera.fov = layout.fov;
    camera.aspect = layout.aspect;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h, false);
    requestRender();
  }

  function handlePointerDown(event) {
    const r = renderer.domElement.getBoundingClientRect();
    if (!r.width || !r.height) return;
    _pointer.x = ((event.clientX - r.left) / r.width) * 2 - 1;
    _pointer.y = -((event.clientY - r.top) / r.height) * 2 + 1;
    _raycaster.setFromCamera(_pointer, camera);

    const targets = builtSlides[activeSlideIdx].rayTargets;
    const hits = _raycaster.intersectObjects(targets, true);
    if (hits.length > 0) {
      let node = hits[0].object;
      while (node && !node.userData?.partLabel && node.parent) {
        node = node.parent;
      }
      const label = node?.userData?.partLabel;
      if (label) {
        clearHighlight();
        const mesh = hits[0].object;
        if (mesh.material && mesh.material.emissive && mesh.material !== materials.lanternGlow) {
          highlightRestoreHex = mesh.material.emissive.getHex();
          mesh.material.emissive.setHex(0x3b2c10);
          selectedMesh = mesh;
          highlightUntil = performance.now() + 900;
        }
        if (partCaptionEl) {
          partCaptionEl.textContent = `Inspected: ${label}`;
        }
        if (typeof onPartInspect === 'function') {
          onPartInspect(label);
        }
        requestRender();
      }
    }
  }

  function handlePointerMove(event) {
    const now = performance.now();
    if (now - lastMoveRaycast < 65) return;
    lastMoveRaycast = now;
    const r = renderer.domElement.getBoundingClientRect();
    if (!r.width || !r.height) return;
    _pointer.x = ((event.clientX - r.left) / r.width) * 2 - 1;
    _pointer.y = -((event.clientY - r.top) / r.height) * 2 + 1;
    _raycaster.setFromCamera(_pointer, camera);
    const hits = _raycaster.intersectObjects(builtSlides[activeSlideIdx].rayTargets, true);
    renderer.domElement.style.cursor = hits.length > 0 ? 'pointer' : 'grab';
  }

  const resizeObserver = typeof ResizeObserver === 'function' ? new ResizeObserver(handleResize) : null;
  resizeObserver?.observe(mountEl);
  window.addEventListener('resize', handleResize);
  renderer.domElement.addEventListener('pointerdown', handlePointerDown);
  renderer.domElement.addEventListener('pointermove', handlePointerMove);

  const visObserver =
    typeof IntersectionObserver === 'function'
      ? new IntersectionObserver(
          (entries) => {
            for (const entry of entries) {
              isSectionVisible = entry.isIntersecting;
              if (isSectionVisible) {
                startLoopOrRender();
              }
            }
          },
          { threshold: 0.05 },
        )
      : null;
  visObserver?.observe(mountEl);

  handleResize();
  setSlide(0);
  startLoopOrRender();

  return {
    isSoftwareGl,
    setSlide,
    getActiveSlideIndex: () => activeSlideIdx,
    setCameraPreset,
    setExplode,
    setAutoRotate,
    requestRender,
    dispose() {
      isDisposed = true;
      cancelPendingFrame();
      resizeObserver?.disconnect();
      visObserver?.disconnect();
      window.removeEventListener('resize', handleResize);
      renderer.domElement.removeEventListener('pointerdown', handlePointerDown);
      renderer.domElement.removeEventListener('pointermove', handlePointerMove);
      controls.dispose();
      resources.geometries.forEach((g) => g.dispose());
      resources.materials.forEach((m) => m.dispose());
      resources.textures.forEach((t) => t.dispose());
      renderer.dispose();
    },
  };
}
