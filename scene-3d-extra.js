import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import {
  dampValue,
  resolvePavilionZone,
  resolveRoasteryMood,
  resolveSceneStageLayout,
} from './scene-3d-logic.js';
import {
  createContactShadowDisc,
  createContactShadowTexture,
  createTerrazzoTextures,
  createWoodTextures,
  mulberry32,
  probeSoftwareWebGL,
} from './scene-3d.js';

// Pre-allocated scratch math helpers (zero per-frame GC allocations)
const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _euler = new THREE.Euler();
const _scale = new THREE.Vector3(1, 1, 1);
const _mat4 = new THREE.Matrix4();
const _tint = new THREE.Color();
const _raycaster = new THREE.Raycaster();
const _pointer = new THREE.Vector2();

function createRoastBeanTexture(maxAniso) {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d');
  const grad = ctx.createLinearGradient(0, 0, 256, 256);
  grad.addColorStop(0, '#5a3118');
  grad.addColorStop(0.5, '#3b1e0d');
  grad.addColorStop(1, '#261106');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 256, 256);

  ctx.strokeStyle = '#180a03';
  ctx.lineWidth = 10;
  ctx.beginPath();
  ctx.moveTo(128, 12);
  ctx.bezierCurveTo(108, 92, 148, 164, 128, 244);
  ctx.stroke();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAniso;
  return tex;
}

/* ============================================================================
 * 1. KINETIC ROASTERY ORRERY (ZERO-GRAVITY POUR-OVER & ARABICA SCULPTURE)
 * ========================================================================== */
export function mountRoasteryOrrery3D({
  mountEl,
  statusEl,
  captionEl,
  onMoodChange,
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
  renderer.toneMappingExposure = 1.15;
  renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
  renderer.shadowMap.enabled = !isSoftwareGl;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.domElement.style.width = '100%';
  renderer.domElement.style.height = '100%';
  renderer.domElement.style.display = 'block';
  renderer.domElement.setAttribute('aria-label', 'Interactive 3D Kinetic Roastery & Pour-Over Sculpture');

  let isDisposed = false;
  let frameHandle = 0;
  let timerHandle = 0;
  let renderBusy = false;
  let renderDirty = false;
  let isSectionVisible = false;
  let isUpdatingControls = false;
  let lastViewportW = 0;
  let lastViewportH = 0;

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

  renderer.domElement.addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
    cancelPendingFrame();
  });

  mountEl.innerHTML = '';
  mountEl.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  const initialMood = resolveRoasteryMood('morning');
  scene.background = new THREE.Color(initialMood.bgHex);
  scene.fog = new THREE.FogExp2(initialMood.bgHex, 0.056);

  const pmrem = new THREE.PMREMGenerator(renderer);
  const envRT = pmrem.fromScene(new RoomEnvironment(), 0.04);
  scene.environment = envRT.texture;
  pmrem.dispose();

  const rect = mountEl.getBoundingClientRect();
  const layout = resolveSceneStageLayout(rect.width || 1280, rect.height || 680);
  const camera = new THREE.PerspectiveCamera(layout.fov, layout.aspect, 0.1, 70);
  camera.position.set(3.45, 2.35, 3.85);

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = !isSoftwareGl;
  controls.dampingFactor = 0.06;
  controls.enablePan = false;
  controls.minDistance = 2.4;
  controls.maxDistance = 7.4;
  controls.minPolarAngle = 0.28;
  controls.maxPolarAngle = Math.PI * 0.46;
  controls.target.set(0, 1.32, 0);
  controls.update();

  const hemiLight = new THREE.HemisphereLight(initialMood.hemiSky, initialMood.hemiGround, initialMood.hemiIntensity);
  scene.add(hemiLight);

  const keyLight = new THREE.DirectionalLight(initialMood.keyColor, initialMood.keyIntensity);
  keyLight.position.set(4.6, 6.4, 3.8);
  keyLight.castShadow = !isSoftwareGl;
  keyLight.shadow.mapSize.width = 1024;
  keyLight.shadow.mapSize.height = 1024;
  keyLight.shadow.camera.near = 0.5;
  keyLight.shadow.camera.far = 16;
  keyLight.shadow.camera.left = -3.2;
  keyLight.shadow.camera.right = 3.2;
  keyLight.shadow.camera.top = 3.2;
  keyLight.shadow.camera.bottom = -3.2;
  keyLight.shadow.bias = -0.0005;
  keyLight.shadow.normalBias = 0.02;
  scene.add(keyLight);

  const rimLight = new THREE.DirectionalLight(initialMood.rimColor, initialMood.rimIntensity);
  rimLight.position.set(-4.2, 3.4, -4.0);
  scene.add(rimLight);

  const pourGlowLight = new THREE.PointLight(0xffb454, 1.4, 5.5, 2.0);
  pourGlowLight.position.set(0.35, 2.2, 0.15);
  scene.add(pourGlowLight);

  const maxAniso = Math.min(8, renderer.capabilities.getMaxAnisotropy() || 1);
  const woodTex = createWoodTextures(maxAniso);
  const beanTex = createRoastBeanTexture(maxAniso);
  const shadowTex = createContactShadowTexture();

  const resources = {
    geometries: [],
    materials: [],
    textures: [woodTex.albedo, woodTex.bump, beanTex, shadowTex, envRT.texture],
  };

  const materials = {
    obsidian: new THREE.MeshStandardMaterial({
      color: 0x161c19,
      roughness: 0.72,
      metalness: 0.14,
    }),
    basaltFloor: new THREE.MeshStandardMaterial({
      color: 0x101c16,
      roughness: 0.88,
      metalness: 0.06,
    }),
    brass: new THREE.MeshStandardMaterial({
      color: 0xd9b15e,
      roughness: 0.2,
      metalness: 0.94,
    }),
    copper: new THREE.MeshStandardMaterial({
      color: 0xc97b49,
      roughness: 0.22,
      metalness: 0.9,
    }),
    walnut: new THREE.MeshStandardMaterial({
      color: 0xa67850,
      map: woodTex.albedo,
      bumpMap: woodTex.bump,
      bumpScale: 0.018,
      roughness: 0.76,
      metalness: 0.05,
    }),
    glass: new THREE.MeshPhysicalMaterial({
      color: 0xe3f4ee,
      metalness: 0.02,
      roughness: 0.05,
      transmission: isSoftwareGl ? 0 : 0.88,
      transparent: true,
      opacity: isSoftwareGl ? 0.52 : 1.0,
      ior: 1.5,
      thickness: 0.35,
      clearcoat: 1.0,
      depthWrite: false,
    }),
    brewStream: new THREE.MeshStandardMaterial({
      color: 0x5c2b10,
      emissive: 0x994a16,
      emissiveIntensity: 0.45,
      roughness: 0.12,
      metalness: 0.08,
      transparent: true,
      opacity: 0.88,
    }),
    coffeeBean: new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: beanTex,
      roughness: 0.42,
      metalness: 0.04,
    }),
    goldOrb: new THREE.MeshStandardMaterial({
      color: 0xe2bc6b,
      roughness: 0.24,
      metalness: 0.92,
    }),
  };
  Object.values(materials).forEach((m) => resources.materials.push(m));

  const shadowEnabled = !isSoftwareGl;
  const rayTargets = [];
  function reg(obj, label) {
    obj.traverse((child) => {
      if (child.isMesh) {
        child.castShadow = shadowEnabled && child.material !== materials.glass;
        child.receiveShadow = shadowEnabled;
      }
    });
    obj.userData.partLabel = label;
    rayTargets.push(obj);
    return obj;
  }

  // Horizon floor + soft radial grounding shadow under the obsidian reflecting basin
  const floorGeo = new THREE.CircleGeometry(24, 64);
  floorGeo.rotateX(-Math.PI / 2);
  const floorMesh = new THREE.Mesh(floorGeo, materials.basaltFloor);
  floorMesh.receiveShadow = shadowEnabled;
  scene.add(floorMesh);
  resources.geometries.push(floorGeo);

  const basinShadow = createContactShadowDisc(1.9, 0.52, shadowTex, resources);
  basinShadow.position.y = 0.015;
  scene.add(basinShadow);

  // 1. Stepped Obsidian & Brass Reflecting Basin (LatheGeometry grounded at y = 0)
  const basinPts = [
    new THREE.Vector2(0.0, 0.0),
    new THREE.Vector2(1.42, 0.0),
    new THREE.Vector2(1.46, 0.08),
    new THREE.Vector2(1.36, 0.14),
    new THREE.Vector2(1.24, 0.14),
    new THREE.Vector2(1.18, 0.07),
    new THREE.Vector2(0.0, 0.07),
  ];
  const basinGeo = new THREE.LatheGeometry(basinPts, 60);
  const basinMesh = new THREE.Mesh(basinGeo, materials.obsidian);
  scene.add(reg(basinMesh, 'Honed Obsidian Reflecting Plinth'));

  // Brass inlay ring with polygonOffset
  const ringMat = materials.brass.clone();
  ringMat.polygonOffset = true;
  ringMat.polygonOffsetFactor = -1;
  ringMat.polygonOffsetUnits = -1;
  resources.materials.push(ringMat);
  const basinRingGeo = new THREE.TorusGeometry(1.31, 0.016, 14, 72);
  basinRingGeo.rotateX(Math.PI / 2);
  const basinRing = new THREE.Mesh(basinRingGeo, ringMat);
  basinRing.position.y = 0.135;
  scene.add(basinRing);

  // Shallow reflecting brew pool inside the basin
  const poolGeo = new THREE.CircleGeometry(1.17, 48);
  poolGeo.rotateX(-Math.PI / 2);
  const poolMesh = new THREE.Mesh(poolGeo, materials.brewStream);
  poolMesh.position.y = 0.082;
  scene.add(poolMesh);

  // 2. Sculptural Brass Pour-Over Arch Stand (3-part composite)
  const archGroup = new THREE.Group();
  const baseDiscGeo = new THREE.CylinderGeometry(0.46, 0.5, 0.045, 36);
  const baseDisc = new THREE.Mesh(baseDiscGeo, materials.walnut);
  baseDisc.position.set(0, 0.105, 0);
  const standCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.32, 0.12, 0),
    new THREE.Vector3(-0.34, 0.58, 0),
    new THREE.Vector3(-0.28, 0.88, 0),
    new THREE.Vector3(0.0, 0.92, 0),
  ]);
  const standTubeGeo = new THREE.TubeGeometry(standCurve, 28, 0.024, 12, false);
  const standTube = new THREE.Mesh(standTubeGeo, materials.brass);
  const dripperRingGeo = new THREE.TorusGeometry(0.18, 0.016, 12, 36);
  dripperRingGeo.rotateX(Math.PI / 2);
  const dripperRing = new THREE.Mesh(dripperRingGeo, materials.brass);
  dripperRing.position.set(0, 0.92, 0);
  archGroup.add(baseDisc, standTube, dripperRing);
  scene.add(reg(archGroup, 'Brushed Brass Pour-Over Archway'));

  // 3. Glass Tasting Decanter & Brew Core underneath dripper
  const decanterPts = [
    new THREE.Vector2(0.0, 0.13),
    new THREE.Vector2(0.24, 0.13),
    new THREE.Vector2(0.28, 0.25),
    new THREE.Vector2(0.22, 0.48),
    new THREE.Vector2(0.13, 0.62),
    new THREE.Vector2(0.15, 0.69),
    new THREE.Vector2(0.135, 0.695),
    new THREE.Vector2(0.115, 0.62),
    new THREE.Vector2(0.2, 0.48),
    new THREE.Vector2(0.26, 0.25),
    new THREE.Vector2(0.22, 0.15),
    new THREE.Vector2(0.0, 0.15),
  ];
  const decanterGeo = new THREE.LatheGeometry(decanterPts, 40);
  const decanter = new THREE.Mesh(decanterGeo, materials.glass);
  decanter.renderOrder = 2;
  scene.add(reg(decanter, 'Fluted Borosilicate Range Server'));

  const brewCoreGeo = new THREE.CylinderGeometry(0.18, 0.24, 0.22, 32);
  const brewCore = new THREE.Mesh(brewCoreGeo, materials.brewStream);
  brewCore.position.y = 0.26;
  scene.add(brewCore);

  // 4. V60 Fluted Glass Dripper + Coffee Bed
  const v60Pts = [
    new THREE.Vector2(0.05, 0.9),
    new THREE.Vector2(0.16, 1.04),
    new THREE.Vector2(0.28, 1.32),
    new THREE.Vector2(0.265, 1.33),
    new THREE.Vector2(0.145, 1.04),
    new THREE.Vector2(0.04, 0.9),
  ];
  const v60Geo = new THREE.LatheGeometry(v60Pts, 40);
  const v60 = new THREE.Mesh(v60Geo, materials.glass);
  v60.renderOrder = 2;
  scene.add(reg(v60, 'Ribbed Crystal Pour-Over Cone'));

  const bedGeo = new THREE.CylinderGeometry(0.19, 0.08, 0.11, 28);
  const coffeeBed = new THREE.Mesh(bedGeo, materials.coffeeBean);
  coffeeBed.position.y = 1.12;
  scene.add(coffeeBed);

  // 5. Suspended Copper Gooseneck Pouring Kettle (5-part composite)
  const kettleGroup = new THREE.Group();
  const kettleBodyPts = [
    new THREE.Vector2(0.0, 0.0),
    new THREE.Vector2(0.25, 0.0),
    new THREE.Vector2(0.26, 0.08),
    new THREE.Vector2(0.18, 0.36),
    new THREE.Vector2(0.14, 0.42),
    new THREE.Vector2(0.0, 0.42),
  ];
  const kettleBodyGeo = new THREE.LatheGeometry(kettleBodyPts, 36);
  const kettleBody = new THREE.Mesh(kettleBodyGeo, materials.copper);

  const lidFinialGeo = new THREE.SphereGeometry(0.04, 16, 12);
  const lidFinial = new THREE.Mesh(lidFinialGeo, materials.walnut);
  lidFinial.position.y = 0.45;

  const kHandleCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0.16, 0.36, 0),
    new THREE.Vector3(0.32, 0.38, 0),
    new THREE.Vector3(0.34, 0.18, 0),
    new THREE.Vector3(0.22, 0.08, 0),
  ]);
  const kHandleGeo = new THREE.TubeGeometry(kHandleCurve, 20, 0.02, 10, false);
  const kHandle = new THREE.Mesh(kHandleGeo, materials.walnut);

  const spoutCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.21, 0.08, 0),
    new THREE.Vector3(-0.38, 0.16, 0),
    new THREE.Vector3(-0.46, 0.4, 0),
    new THREE.Vector3(-0.56, 0.44, 0),
  ]);
  const spoutGeo = new THREE.TubeGeometry(spoutCurve, 24, 0.017, 10, false);
  const spout = new THREE.Mesh(spoutGeo, materials.copper);

  kettleGroup.add(kettleBody, lidFinial, kHandle, spout);
  kettleGroup.position.set(0.74, 1.88, 0.0);
  kettleGroup.rotation.z = initialMood.pourTilt;
  scene.add(reg(kettleGroup, 'Hand-Hammered Copper Gooseneck Kettle'));

  // Flowing Pour Stream Arc from Kettle Spout into V60 Cone
  const streamCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0.17, 2.02, 0),
    new THREE.Vector3(0.06, 1.72, 0.02),
    new THREE.Vector3(0.02, 1.44, 0),
    new THREE.Vector3(0.0, 1.15, 0),
  ]);
  const streamGeo = new THREE.TubeGeometry(streamCurve, 24, 0.014, 10, false);
  const streamMesh = new THREE.Mesh(streamGeo, materials.brewStream);
  scene.add(reg(streamMesh, '93°C Blooming Pour Stream'));

  // 6. Dual Harmonic InstancedMesh Orbiting Coffee Beans (34 beans + 24 brass stars)
  const beanCount = 34;
  const beanGeo = new THREE.SphereGeometry(0.048, 12, 10);
  beanGeo.scale(1.42, 0.72, 1.0);
  const beanInst = new THREE.InstancedMesh(beanGeo, materials.coffeeBean, beanCount);
  beanInst.frustumCulled = false;

  const spiceCount = 24;
  const spiceGeo = new THREE.OctahedronGeometry(0.036, 0);
  const spiceInst = new THREE.InstancedMesh(spiceGeo, materials.goldOrb, spiceCount);
  spiceInst.frustumCulled = false;

  const rand = mulberry32(91125);
  const beanOrbits = [];
  for (let i = 0; i < beanCount; i += 1) {
    beanOrbits.push({
      angle: (i / beanCount) * Math.PI * 2,
      radius: 1.08 + rand() * 0.62,
      baseY: 0.78 + rand() * 1.15,
      tilt: (rand() - 0.5) * 0.45,
      scale: 0.85 + rand() * 0.3,
      spinRate: 0.7 + rand() * 0.8,
    });
    _tint.setHSL(0.07, 0.55, 0.3 + rand() * 0.25);
    beanInst.setColorAt(i, _tint);
  }
  if (beanInst.instanceColor) beanInst.instanceColor.needsUpdate = true;

  const spiceOrbits = [];
  for (let i = 0; i < spiceCount; i += 1) {
    spiceOrbits.push({
      angle: (i / spiceCount) * Math.PI * 2,
      radius: 1.35 + rand() * 0.5,
      baseY: 0.92 + rand() * 0.95,
      scale: 0.85 + rand() * 0.3,
    });
  }

  scene.add(beanInst, spiceInst);

  resources.geometries.push(
    basinGeo,
    basinRingGeo,
    poolGeo,
    baseDiscGeo,
    standTubeGeo,
    dripperRingGeo,
    decanterGeo,
    brewCoreGeo,
    v60Geo,
    bedGeo,
    kettleBodyGeo,
    lidFinialGeo,
    kHandleGeo,
    spoutGeo,
    streamGeo,
    beanGeo,
    spiceGeo,
  );

  if (!isSoftwareGl) {
    renderer.compile(scene, camera);
  }

  let activeMoodId = 'morning';
  let pourActive = true;
  let autoOrbit = true;
  let orbitPhase = 0;
  let lastTime = performance.now();
  let selectedMesh = null;
  let highlightRestoreHex = 0x000000;
  let highlightUntil = 0;
  let lastMoveRaycast = 0;

  function applyMoodImmediate(mood) {
    scene.background.setHex(mood.bgHex);
    scene.fog.color.setHex(mood.bgHex);
    keyLight.color.setHex(mood.keyColor);
    keyLight.intensity = mood.keyIntensity;
    rimLight.color.setHex(mood.rimColor);
    rimLight.intensity = mood.rimIntensity;
    hemiLight.color.setHex(mood.hemiSky);
    hemiLight.groundColor.setHex(mood.hemiGround);
    hemiLight.intensity = mood.hemiIntensity;
  }

  function clearHighlight() {
    if (selectedMesh && selectedMesh.material && selectedMesh.material.emissive) {
      selectedMesh.material.emissive.setHex(highlightRestoreHex);
    }
    selectedMesh = null;
  }

  function stepAnimation(now) {
    const rawDt = (now - lastTime) / 1000;
    lastTime = now;
    const dt = Math.min(Math.max(rawDt, 0.001), 0.1);
    const mood = resolveRoasteryMood(activeMoodId);

    if (autoOrbit) {
      orbitPhase += dt * mood.orbitSpeed;
    }

    // Gentle kettle pour bob & stream pulse
    const targetTilt = pourActive ? mood.pourTilt + Math.sin(orbitPhase * 2.2) * 0.035 : 0.05;
    kettleGroup.rotation.z = dampValue(kettleGroup.rotation.z, targetTilt, 6, dt);
    kettleGroup.position.y = 1.88 + Math.sin(orbitPhase * 1.4) * 0.035;
    streamMesh.visible = pourActive;

    // Update orbital beans & spice instances
    for (let i = 0; i < beanCount; i += 1) {
      const b = beanOrbits[i];
      const ang = b.angle + orbitPhase * 0.65;
      const y = b.baseY + Math.sin(ang * 2 + i) * 0.12;
      _v1.set(Math.cos(ang) * b.radius, y, Math.sin(ang) * b.radius);
      _euler.set(ang * b.spinRate, ang, b.tilt);
      _quat.setFromEuler(_euler);
      _scale.setScalar(b.scale);
      _mat4.compose(_v1, _quat, _scale);
      beanInst.setMatrixAt(i, _mat4);
    }
    beanInst.instanceMatrix.needsUpdate = true;

    for (let i = 0; i < spiceCount; i += 1) {
      const s = spiceOrbits[i];
      const ang = s.angle - orbitPhase * 0.45;
      const y = s.baseY + Math.cos(ang * 2 + i) * 0.1;
      _v1.set(Math.cos(ang) * s.radius, y, Math.sin(ang) * s.radius);
      _euler.set(ang * 0.5, ang * 1.2, ang * 0.4);
      _quat.setFromEuler(_euler);
      _scale.setScalar(s.scale);
      _mat4.compose(_v1, _quat, _scale);
      spiceInst.setMatrixAt(i, _mat4);
    }
    spiceInst.instanceMatrix.needsUpdate = true;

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

  function markRendered() {
    if (statusEl) {
      statusEl.dataset.renderedMood = activeMoodId;
    }
  }

  function requestRender() {
    if (isDisposed || !isSectionVisible) return;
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
      markRendered();
      const done = () => {
        renderBusy = false;
        if (renderDirty && !isDisposed && isSectionVisible) requestRender();
      };
      if (isSoftwareGl) afterDraw(done, 14);
      else done();
    });
  }

  function tick(now) {
    frameHandle = 0;
    if (isDisposed || !isSectionVisible) return;
    stepAnimation(now || performance.now());
    renderer.render(scene, camera);
    markRendered();

    if (!autoOrbit && !pourActive) return;
    if (isSoftwareGl) {
      afterDraw(() => tick(performance.now()), 90);
    } else {
      frameHandle = window.requestAnimationFrame(tick);
    }
  }

  function startLoopOrRender() {
    if (isDisposed || !isSectionVisible) return;
    cancelPendingFrame();
    lastTime = performance.now();
    if (isSoftwareGl) {
      requestRender();
    } else {
      frameHandle = window.requestAnimationFrame(tick);
    }
  }

  controls.addEventListener('change', () => {
    if (isUpdatingControls) return;
    if (isSoftwareGl || (!autoOrbit && !pourActive)) {
      requestRender();
    }
  });

  function setMood(nextMoodId) {
    const mood = resolveRoasteryMood(nextMoodId);
    activeMoodId = mood.id;
    applyMoodImmediate(mood);
    if (statusEl) {
      statusEl.dataset.activeMood = mood.id;
    }
    if (typeof onMoodChange === 'function') {
      onMoodChange(mood);
    }
    requestRender();
  }

  function setPourActive(enabled) {
    pourActive = Boolean(enabled);
    if (statusEl) statusEl.dataset.pourActive = String(pourActive);
    requestRender();
  }

  function setAutoOrbit(enabled) {
    autoOrbit = Boolean(enabled);
    if (autoOrbit && isSectionVisible) {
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
    if (w === lastViewportW && h === lastViewportH) return;
    lastViewportW = w;
    lastViewportH = h;
    const l = resolveSceneStageLayout(w, h);
    camera.fov = l.fov;
    camera.aspect = l.aspect;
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
    const hits = _raycaster.intersectObjects(rayTargets, true);
    if (hits.length > 0) {
      let node = hits[0].object;
      while (node && !node.userData?.partLabel && node.parent) {
        node = node.parent;
      }
      const label = node?.userData?.partLabel;
      if (label) {
        clearHighlight();
        const mesh = hits[0].object;
        if (mesh.material && mesh.material.emissive) {
          highlightRestoreHex = mesh.material.emissive.getHex();
          mesh.material.emissive.setHex(0x3a2a0f);
          selectedMesh = mesh;
          highlightUntil = performance.now() + 900;
        }
        if (captionEl) captionEl.textContent = `Inspected: ${label}`;
        if (typeof onPartInspect === 'function') onPartInspect(label);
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
    const hits = _raycaster.intersectObjects(rayTargets, true);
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
                handleResize();
                startLoopOrRender();
              } else {
                cancelPendingFrame();
              }
            }
          },
          { threshold: 0.04 },
        )
      : null;
  visObserver?.observe(mountEl);

  handleResize();
  setMood('morning');

  return {
    isSoftwareGl,
    setMood,
    setPourActive,
    setAutoOrbit,
    forceVisibleRender() {
      isSectionVisible = true;
      handleResize();
      requestRender();
    },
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

/* ============================================================================
 * 2. COURTYARD 3D ARCHITECTURAL SEATING PAVILION
 * ========================================================================== */
function buildPavilionTableEnsemble({
  zoneId,
  x,
  z,
  tableRadius,
  chairCount,
  materials,
  shadowTex,
  resources,
  shadowEnabled,
  rayTargets,
}) {
  const group = new THREE.Group();
  group.position.set(x, 0, z);

  // Soft floor grounding shadow
  const tableShadow = createContactShadowDisc(tableRadius * 1.45, 0.44, shadowTex, resources);
  tableShadow.position.y = 0.015;
  group.add(tableShadow);

  // Selection brass halo ring on floor (polygonOffset)
  const haloMat = materials.brassHalo.clone();
  resources.materials.push(haloMat);
  const haloGeo = new THREE.RingGeometry(tableRadius * 1.1, tableRadius * 1.24, 48);
  haloGeo.rotateX(-Math.PI / 2);
  const haloMesh = new THREE.Mesh(haloGeo, haloMat);
  haloMesh.position.y = 0.022;
  group.add(haloMesh);

  // Sculpted stone pedestal + teak tabletop + brass edge trim (LatheGeometry grounded at y = 0)
  const plinthGeo = new THREE.CylinderGeometry(0.24, 0.34, 0.09, 24);
  const plinth = new THREE.Mesh(plinthGeo, materials.stoneDark);
  plinth.position.y = 0.045;

  const colGeo = new THREE.CylinderGeometry(0.085, 0.11, 0.64, 20);
  const col = new THREE.Mesh(colGeo, materials.brass);
  col.position.y = 0.4;

  const topGeo = new THREE.CylinderGeometry(tableRadius, tableRadius * 0.96, 0.055, 36);
  const top = new THREE.Mesh(topGeo, materials.teak);
  top.position.y = 0.74;

  const rimGeo = new THREE.TorusGeometry(tableRadius, 0.014, 10, 48);
  rimGeo.rotateX(Math.PI / 2);
  const rim = new THREE.Mesh(rimGeo, materials.brass);
  rim.position.y = 0.745;

  // Centerpiece lantern on the table
  const lBaseGeo = new THREE.CylinderGeometry(0.08, 0.095, 0.03, 18);
  const lBase = new THREE.Mesh(lBaseGeo, materials.brass);
  lBase.position.y = 0.785;
  const lGlowGeo = new THREE.CylinderGeometry(0.052, 0.052, 0.14, 16);
  const lGlow = new THREE.Mesh(lGlowGeo, materials.lanternGlow);
  lGlow.position.y = 0.87;
  const lCapGeo = new THREE.ConeGeometry(0.095, 0.075, 18);
  const lCap = new THREE.Mesh(lCapGeo, materials.brass);
  lCap.position.y = 0.975;

  group.add(plinth, col, top, rim, lBase, lGlow, lCap);

  // Surrounding dining chairs (6-part silhouette each, grounded at y = 0)
  const seatGeo = new THREE.CylinderGeometry(0.2, 0.19, 0.04, 20);
  const legGeo = new THREE.CylinderGeometry(0.016, 0.012, 0.44, 8);
  const spindleGeo = new THREE.CylinderGeometry(0.012, 0.012, 0.24, 8);
  const backGeo = new THREE.TorusGeometry(0.19, 0.02, 8, 20, Math.PI * 0.85);

  const chairDist = tableRadius + 0.34;
  for (let i = 0; i < chairCount; i += 1) {
    const ang = (i / chairCount) * Math.PI * 2 + 0.35;
    const chair = new THREE.Group();
    chair.position.set(Math.cos(ang) * chairDist, 0, Math.sin(ang) * chairDist);
    chair.rotation.y = -ang + Math.PI / 2;

    const seat = new THREE.Mesh(seatGeo, materials.stonewareCream);
    seat.position.y = 0.44;
    chair.add(seat);

    for (const [lx, lz] of [[-0.12, -0.12], [0.12, -0.12], [-0.12, 0.12], [0.12, 0.12]]) {
      const leg = new THREE.Mesh(legGeo, materials.stoneDark);
      leg.position.set(lx, 0.22, lz);
      chair.add(leg);
    }

    for (const sx of [-0.17, 0.17]) {
      const spindle = new THREE.Mesh(spindleGeo, materials.brass);
      spindle.position.set(sx, 0.56, -0.15);
      chair.add(spindle);
    }

    const back = new THREE.Mesh(backGeo, materials.walnut);
    back.position.set(0, 0.66, -0.15);
    back.rotation.x = 0.1;
    back.rotation.z = Math.PI * 0.075;
    chair.add(back);

    group.add(chair);
  }

  group.traverse((child) => {
    if (child.isMesh && child !== tableShadow && child !== haloMesh) {
      child.castShadow = shadowEnabled;
      child.receiveShadow = shadowEnabled;
    }
  });
  group.userData.zoneId = zoneId;
  rayTargets.push(group);

  resources.geometries.push(
    haloGeo,
    plinthGeo,
    colGeo,
    topGeo,
    rimGeo,
    lBaseGeo,
    lGlowGeo,
    lCapGeo,
    seatGeo,
    legGeo,
    spindleGeo,
    backGeo,
  );

  return { group, haloMat };
}

export function mountCourtyardPavilion3D({
  mountEl,
  statusEl,
  captionEl,
  onZoneChange,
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
  renderer.domElement.setAttribute('aria-label', 'Interactive 3D Pier 25 Heritage Courtyard Seating Preview');

  let isDisposed = false;
  let frameHandle = 0;
  let timerHandle = 0;
  let renderBusy = false;
  let renderDirty = false;
  let isSectionVisible = false;
  let isUpdatingControls = false;
  let lastViewportW = 0;
  let lastViewportH = 0;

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

  renderer.domElement.addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
    cancelPendingFrame();
  });

  mountEl.innerHTML = '';
  mountEl.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  const twilightBg = 0x101d17;
  scene.background = new THREE.Color(twilightBg);
  scene.fog = new THREE.FogExp2(twilightBg, 0.042);

  const pmrem = new THREE.PMREMGenerator(renderer);
  const envRT = pmrem.fromScene(new RoomEnvironment(), 0.04);
  scene.environment = envRT.texture;
  pmrem.dispose();

  const rect = mountEl.getBoundingClientRect();
  const layout = resolveSceneStageLayout(rect.width || 1280, rect.height || 680);
  const camera = new THREE.PerspectiveCamera(layout.fov, layout.aspect, 0.1, 80);
  const initialZone = resolvePavilionZone('courtyard');
  camera.position.set(...initialZone.cameraPos);

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = !isSoftwareGl;
  controls.dampingFactor = 0.06;
  controls.enablePan = false;
  controls.minDistance = 2.6;
  controls.maxDistance = 9.5;
  controls.minPolarAngle = 0.28;
  controls.maxPolarAngle = Math.PI * 0.46;
  controls.target.set(...initialZone.cameraTarget);
  controls.update();

  const hemiLight = new THREE.HemisphereLight(0x88b8ac, 0x261d14, 0.85);
  scene.add(hemiLight);

  const keyLight = new THREE.DirectionalLight(0xffdfb0, 2.15);
  keyLight.position.set(5.5, 8.2, 5.0);
  keyLight.castShadow = !isSoftwareGl;
  keyLight.shadow.mapSize.width = 1024;
  keyLight.shadow.mapSize.height = 1024;
  keyLight.shadow.camera.near = 1;
  keyLight.shadow.camera.far = 22;
  keyLight.shadow.camera.left = -5.5;
  keyLight.shadow.camera.right = 5.5;
  keyLight.shadow.camera.top = 5.5;
  keyLight.shadow.camera.bottom = -5.5;
  keyLight.shadow.bias = -0.0005;
  keyLight.shadow.normalBias = 0.02;
  scene.add(keyLight);

  const rimLight = new THREE.DirectionalLight(0xe0ad5b, 0.9);
  rimLight.position.set(-5.0, 4.0, -5.5);
  scene.add(rimLight);

  const focusPointLight = new THREE.PointLight(0xffb85c, 2.2, 6.5, 2.0);
  focusPointLight.position.set(-1.85, 1.8, 0.35);
  scene.add(focusPointLight);

  const maxAniso = Math.min(8, renderer.capabilities.getMaxAnisotropy() || 1);
  const woodTex = createWoodTextures(maxAniso);
  const terrazzoTex = createTerrazzoTextures(maxAniso);
  const shadowTex = createContactShadowTexture();

  const resources = {
    geometries: [],
    materials: [],
    textures: [woodTex.albedo, woodTex.bump, terrazzoTex.albedo, terrazzoTex.bump, shadowTex, envRT.texture],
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
    sandstoneArch: new THREE.MeshStandardMaterial({
      color: 0xa49276,
      roughness: 0.84,
      metalness: 0.04,
    }),
    terracotta: new THREE.MeshStandardMaterial({
      color: 0x9b5438,
      roughness: 0.78,
      metalness: 0.04,
    }),
    oliveLeaf: new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.88,
      metalness: 0.0,
      envMapIntensity: 0.32,
    }),
    teak: new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: woodTex.albedo,
      bumpMap: woodTex.bump,
      bumpScale: 0.016,
      roughness: 0.68,
      metalness: 0.06,
    }),
    walnut: new THREE.MeshStandardMaterial({
      color: 0x7d5738,
      roughness: 0.74,
      metalness: 0.06,
    }),
    stoneDark: new THREE.MeshStandardMaterial({
      color: 0x242824,
      roughness: 0.8,
      metalness: 0.1,
    }),
    stonewareCream: new THREE.MeshStandardMaterial({
      color: 0xeae0cf,
      roughness: 0.72,
      metalness: 0.03,
    }),
    brass: new THREE.MeshStandardMaterial({
      color: 0xd9b15e,
      roughness: 0.22,
      metalness: 0.92,
    }),
    brassHalo: new THREE.MeshBasicMaterial({
      color: 0xe6be6a,
      transparent: true,
      opacity: 0.16,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
      depthWrite: false,
    }),
    lanternGlow: new THREE.MeshStandardMaterial({
      color: 0xffe6b8,
      emissive: 0xffa83c,
      emissiveIntensity: 1.9,
      roughness: 0.22,
    }),
    cable: new THREE.MeshBasicMaterial({ color: 0x242824 }),
  };
  Object.values(materials).forEach((m) => resources.materials.push(m));

  const shadowEnabled = !isSoftwareGl;

  // Extended Courtyard Terrace Ground
  const groundGeo = new THREE.CircleGeometry(24, 64);
  groundGeo.rotateX(-Math.PI / 2);
  const groundMesh = new THREE.Mesh(groundGeo, materials.terrazzo);
  groundMesh.receiveShadow = shadowEnabled;
  scene.add(groundMesh);
  resources.geometries.push(groundGeo);

  // Heritage Sandstone Arcade (4 columns + 3 semicircular arches at back z = -2.2)
  const colPlinthGeo = new THREE.BoxGeometry(0.46, 0.24, 0.46);
  const colShaftGeo = new THREE.CylinderGeometry(0.14, 0.165, 1.62, 20);
  const colCapGeo = new THREE.BoxGeometry(0.42, 0.14, 0.42);
  const archRingGeo = new THREE.TorusGeometry(0.95, 0.12, 12, 28, Math.PI);
  const corniceGeo = new THREE.BoxGeometry(6.3, 0.2, 0.36);

  const arcadeGroup = new THREE.Group();
  for (let i = 0; i < 4; i += 1) {
    const cx = -2.85 + i * 1.9;
    const plinth = new THREE.Mesh(colPlinthGeo, materials.sandstoneArch);
    plinth.position.set(cx, 0.12, -2.2);
    const shaft = new THREE.Mesh(colShaftGeo, materials.sandstoneArch);
    shaft.position.set(cx, 1.05, -2.2);
    const cap = new THREE.Mesh(colCapGeo, materials.sandstoneArch);
    cap.position.set(cx, 1.93, -2.2);
    arcadeGroup.add(plinth, shaft, cap);

    if (i < 3) {
      const arch = new THREE.Mesh(archRingGeo, materials.sandstoneArch);
      arch.position.set(cx + 0.95, 1.95, -2.2);
      arcadeGroup.add(arch);
    }
  }
  const cornice = new THREE.Mesh(corniceGeo, materials.sandstoneArch);
  cornice.position.set(0, 2.98, -2.2);
  arcadeGroup.add(cornice);
  arcadeGroup.traverse((c) => {
    if (c.isMesh) {
      c.castShadow = shadowEnabled;
      c.receiveShadow = shadowEnabled;
    }
  });
  scene.add(arcadeGroup);
  resources.geometries.push(colPlinthGeo, colShaftGeo, colCapGeo, archRingGeo, corniceGeo);

  // Courtyard Olive Planters (4 sculpted terracotta urns + InstancedMesh 64 foliage tufts)
  const planterPotGeo = new THREE.LatheGeometry(
    [
      new THREE.Vector2(0.0, 0.0),
      new THREE.Vector2(0.22, 0.0),
      new THREE.Vector2(0.32, 0.34),
      new THREE.Vector2(0.29, 0.56),
      new THREE.Vector2(0.33, 0.62),
      new THREE.Vector2(0.25, 0.62),
    ],
    24,
  );
  const trunkGeo = new THREE.CylinderGeometry(0.045, 0.065, 1.0, 10);
  const planterCoords = [
    [-3.55, -1.75],
    [3.55, -1.75],
    [-4.15, 1.85],
    [4.15, 1.85],
  ];
  for (const [px, pz] of planterCoords) {
    const pot = new THREE.Mesh(planterPotGeo, materials.terracotta);
    pot.position.set(px, 0, pz);
    pot.castShadow = shadowEnabled;
    pot.receiveShadow = shadowEnabled;
    const trunk = new THREE.Mesh(trunkGeo, materials.walnut);
    trunk.position.set(px, 1.0, pz);
    trunk.castShadow = shadowEnabled;
    scene.add(pot, trunk);
  }

  const leafCount = 64;
  const leafGeo = new THREE.IcosahedronGeometry(0.23, 1);
  const leafInst = new THREE.InstancedMesh(leafGeo, materials.oliveLeaf, leafCount);
  const rand = mulberry32(8421);
  let leafIdx = 0;
  for (const [px, pz] of planterCoords) {
    for (let j = 0; j < 16; j += 1) {
      const ang = (j / 16) * Math.PI * 2 + rand() * 0.4;
      const rad = 0.1 + rand() * 0.38;
      const ly = 1.44 + rand() * 0.58;
      _v1.set(px + Math.cos(ang) * rad, ly, pz + Math.sin(ang) * rad);
      _euler.set(rand() * 2, rand() * 2, rand() * 2);
      _quat.setFromEuler(_euler);
      _scale.setScalar(0.84 + rand() * 0.28);
      _mat4.compose(_v1, _quat, _scale);
      leafInst.setMatrixAt(leafIdx, _mat4);
      _tint.setHSL(0.27 + rand() * 0.05, 0.42, 0.14 + rand() * 0.07);
      leafInst.setColorAt(leafIdx, _tint);
      leafIdx += 1;
    }
  }
  leafInst.instanceMatrix.needsUpdate = true;
  if (leafInst.instanceColor) leafInst.instanceColor.needsUpdate = true;
  leafInst.computeBoundingSphere();
  leafInst.castShadow = shadowEnabled;
  scene.add(leafInst);
  resources.geometries.push(planterPotGeo, trunkGeo, leafGeo);

  // Overhead Festoon String Lights (catenary cable + 24 instanced warm glowing globes)
  const stringCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-3.3, 2.48, -1.5),
    new THREE.Vector3(-1.4, 2.02, 0.2),
    new THREE.Vector3(0.0, 2.24, -0.35),
    new THREE.Vector3(1.6, 2.0, 0.25),
    new THREE.Vector3(3.3, 2.48, -1.5),
  ]);
  const stringGeo = new THREE.TubeGeometry(stringCurve, 44, 0.01, 6, false);
  const stringMesh = new THREE.Mesh(stringGeo, materials.cable);
  scene.add(stringMesh);

  const bulbCount = 24;
  const bulbGeo = new THREE.SphereGeometry(0.048, 12, 10);
  const bulbInst = new THREE.InstancedMesh(bulbGeo, materials.lanternGlow, bulbCount);
  for (let i = 0; i < bulbCount; i += 1) {
    const t = (i + 0.5) / bulbCount;
    const pt = stringCurve.getPoint(t);
    _v1.set(pt.x, pt.y - 0.06, pt.z);
    _quat.identity();
    _scale.setScalar(1);
    _mat4.compose(_v1, _quat, _scale);
    bulbInst.setMatrixAt(i, _mat4);
  }
  bulbInst.instanceMatrix.needsUpdate = true;
  bulbInst.computeBoundingSphere();
  scene.add(bulbInst);
  resources.geometries.push(stringGeo, bulbGeo);

  // 3 Interactive Seating Ensembles
  const rayTargets = [];
  const zones = {
    courtyard: buildPavilionTableEnsemble({
      zoneId: 'courtyard',
      x: -1.85,
      z: 0.35,
      tableRadius: 0.48,
      chairCount: 2,
      materials,
      shadowTex,
      resources,
      shadowEnabled,
      rayTargets,
    }),
    booth: buildPavilionTableEnsemble({
      zoneId: 'booth',
      x: 0.0,
      z: -0.35,
      tableRadius: 0.62,
      chairCount: 4,
      materials,
      shadowTex,
      resources,
      shadowEnabled,
      rayTargets,
    }),
    family: buildPavilionTableEnsemble({
      zoneId: 'family',
      x: 1.85,
      z: 0.25,
      tableRadius: 0.78,
      chairCount: 6,
      materials,
      shadowTex,
      resources,
      shadowEnabled,
      rayTargets,
    }),
  };
  Object.values(zones).forEach((z) => scene.add(z.group));

  if (!isSoftwareGl) {
    renderer.compile(scene, camera);
  }

  let activeZoneId = 'courtyard';
  let atmosphereId = 'twilight';
  let cameraTransitionActive = false;
  const camTargetPos = new THREE.Vector3(...initialZone.cameraPos);
  const camTargetLook = new THREE.Vector3(...initialZone.cameraTarget);
  let lastTime = performance.now();
  let lastMoveRaycast = 0;

  function syncHaloHighlights() {
    Object.entries(zones).forEach(([id, entry]) => {
      entry.haloMat.opacity = id === activeZoneId ? 0.85 : 0.14;
    });
  }

  function applyAtmosphere(modeId) {
    atmosphereId = modeId === 'candlelight' ? 'candlelight' : 'twilight';
    if (atmosphereId === 'candlelight') {
      scene.background.setHex(0x16120e);
      scene.fog.color.setHex(0x16120e);
      keyLight.color.setHex(0xffb569);
      keyLight.intensity = 1.65;
      hemiLight.color.setHex(0x7c8ea0);
      hemiLight.groundColor.setHex(0x2a180d);
      hemiLight.intensity = 0.68;
      focusPointLight.intensity = 2.85;
    } else {
      scene.background.setHex(twilightBg);
      scene.fog.color.setHex(twilightBg);
      keyLight.color.setHex(0xffdfb0);
      keyLight.intensity = 2.15;
      hemiLight.color.setHex(0x88b8ac);
      hemiLight.groundColor.setHex(0x261d14);
      hemiLight.intensity = 0.85;
      focusPointLight.intensity = 2.0;
    }
    if (statusEl) statusEl.dataset.atmosphere = atmosphereId;
  }

  function stepAnimation(now) {
    const rawDt = (now - lastTime) / 1000;
    lastTime = now;
    const dt = Math.min(Math.max(rawDt, 0.001), 0.1);

    if (cameraTransitionActive) {
      camera.position.x = dampValue(camera.position.x, camTargetPos.x, 6.2, dt);
      camera.position.y = dampValue(camera.position.y, camTargetPos.y, 6.2, dt);
      camera.position.z = dampValue(camera.position.z, camTargetPos.z, 6.2, dt);
      controls.target.x = dampValue(controls.target.x, camTargetLook.x, 6.2, dt);
      controls.target.y = dampValue(controls.target.y, camTargetLook.y, 6.2, dt);
      controls.target.z = dampValue(controls.target.z, camTargetLook.z, 6.2, dt);

      if (
        camera.position.distanceTo(camTargetPos) < 0.025 &&
        controls.target.distanceTo(camTargetLook) < 0.025
      ) {
        cameraTransitionActive = false;
      }
    }

    isUpdatingControls = true;
    controls.update();
    isUpdatingControls = false;
  }

  function afterDraw(cb, delayMs = 18) {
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

  function markRendered() {
    if (statusEl) {
      statusEl.dataset.renderedZone = activeZoneId;
    }
  }

  function requestRender() {
    if (isDisposed || !isSectionVisible) return;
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
      markRendered();
      const done = () => {
        renderBusy = false;
        if ((renderDirty || cameraTransitionActive) && !isDisposed && isSectionVisible) {
          requestRender();
        }
      };
      if (isSoftwareGl) afterDraw(done, 16);
      else done();
    });
  }

  controls.addEventListener('start', () => {
    cameraTransitionActive = false;
  });

  controls.addEventListener('change', () => {
    if (isUpdatingControls) return;
    requestRender();
  });

  function setZone(zoneId) {
    const zone = resolvePavilionZone(zoneId);
    activeZoneId = zone.id;
    syncHaloHighlights();
    focusPointLight.position.set(zone.cameraTarget[0], 1.8, zone.cameraTarget[2]);
    camTargetPos.set(...zone.cameraPos);
    camTargetLook.set(...zone.cameraTarget);

    if (isSoftwareGl) {
      camera.position.copy(camTargetPos);
      controls.target.copy(camTargetLook);
      cameraTransitionActive = false;
      isUpdatingControls = true;
      controls.update();
      isUpdatingControls = false;
    } else {
      cameraTransitionActive = true;
    }

    if (statusEl) statusEl.dataset.activeZone = zone.id;
    if (captionEl) captionEl.textContent = zone.note;
    if (typeof onZoneChange === 'function') onZoneChange(zone);
    requestRender();
  }

  function setAtmosphere(modeId) {
    applyAtmosphere(modeId);
    requestRender();
  }

  function handleResize() {
    if (isDisposed) return;
    const r = mountEl.getBoundingClientRect();
    const w = Math.max(300, Math.round(r.width));
    const h = Math.max(300, Math.round(r.height));
    if (w === lastViewportW && h === lastViewportH) return;
    lastViewportW = w;
    lastViewportH = h;
    const l = resolveSceneStageLayout(w, h);
    camera.fov = l.fov;
    camera.aspect = l.aspect;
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
    const hits = _raycaster.intersectObjects(rayTargets, true);
    if (hits.length > 0) {
      let node = hits[0].object;
      while (node && !node.userData?.zoneId && node.parent) {
        node = node.parent;
      }
      if (node?.userData?.zoneId) {
        setZone(node.userData.zoneId);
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
    const hits = _raycaster.intersectObjects(rayTargets, true);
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
                handleResize();
                requestRender();
              } else {
                cancelPendingFrame();
              }
            }
          },
          { threshold: 0.04 },
        )
      : null;
  visObserver?.observe(mountEl);

  applyAtmosphere('twilight');
  syncHaloHighlights();
  handleResize();

  return {
    isSoftwareGl,
    setZone,
    setAtmosphere,
    getActiveZone: () => resolvePavilionZone(activeZoneId),
    forceVisibleRender() {
      isSectionVisible = true;
      handleResize();
      requestRender();
    },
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
