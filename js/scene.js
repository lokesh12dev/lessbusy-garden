// Three.js scene: garden + glasshouse studio (studio.glb), garments per colour,
// Moos character (moos.glb), birds, clouds, sale sign, drop board, lookbook, coffee.
// Camera presets are derived from garment bounds at runtime; hotspots raycast to actions.
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { KTX2Loader } from "three/addons/loaders/KTX2Loader.js";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import { CONFIG } from "./config.js";

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const lerp = (a, b, t) => a + (b - a) * t;
const easeInOut = (t) => t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;

export class WoozScene {
  constructor(container, opts = {}) {
    this.container = container;
    this.opts = opts;
    this.onProgress = opts.onProgress || (() => {});
    this.onReady = opts.onReady || (() => {});
    this.onHotspot = opts.onHotspot || (() => {});
    this.onError = opts.onError || (() => {});
    this.onFirstInteract = opts.onFirstInteract || (() => {});
    this.ready = false;
    this.timeOfDay = 18.0;
    this.mode = "exterior"; // exterior | interior | cinematic | book
    // Walk mode (interior only): circular joystick + drag-look, bounded inside the glasshouse.
    this._explore = false; this._joy = { x: 0, y: 0 }; this._keys = new Set(); this._turnVel = 0; this._sph = null;
    this._obstacles = [
      { minX: 1.8, maxX: 3.5, minZ: -0.6, maxZ: 1.0, pad: 0.3 },      // table (rack boxes appended after garment indexing)
    ];
    this._walkBounds = { minX: -1.7, maxX: 4.45, minZ: -1.8, maxZ: 1.8 };
    this._vel = new THREE.Vector3(); this._look = null;
    this._eyeY = null; this._bobPhase = 0; this._bobAmt = 0;
    this._stepAcc = 0; this._walkDist = 0; this._moosWaveAt = 0;
    this._moosCircle = { x: 1.05, z: 1.0, r: 0.55 };
    this.garments = new Map(); // handle -> Map(colourName -> Object3D)
    this.hotspots = []; // {id, labelKey?, labelText?, pos:Vector3, radius}
    this._tweens = [];
    this._drag = null;
    this._cinematic = null;
    this._bookOpen = false;
    this._disposed = false;
  }

  async init() {
    const wrap = this.container;
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(wrap.clientWidth, wrap.clientHeight);
    const isMobile = window.matchMedia("(max-width: 768px)").matches || (navigator.deviceMemory && navigator.deviceMemory <= 4);
    this._isMobile = isMobile;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    wrap.appendChild(this.renderer.domElement);
    window.__renderer = this.renderer;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x87b4e6);
    this.scene.fog = new THREE.Fog(0xbcd3ec, 30, 115);
    // Gradient sky dome (deep blue zenith -> pale horizon)
    this.skyUniforms = {
      topColor: { value: new THREE.Color(0x6ea3e0) },
      midColor: { value: new THREE.Color(0xa8c8ec) },
      botColor: { value: new THREE.Color(0xe9f2f8) },
    };
    const skyMat = new THREE.ShaderMaterial({
      uniforms: this.skyUniforms, side: THREE.BackSide, depthWrite: false, fog: false,
      vertexShader: 'varying vec3 vP; void main(){ vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
      fragmentShader: 'uniform vec3 topColor; uniform vec3 midColor; uniform vec3 botColor; varying vec3 vP; void main(){ float h = normalize(vP).y; vec3 c = h > 0.12 ? mix(midColor, topColor, smoothstep(0.12, 0.65, h)) : mix(botColor, midColor, smoothstep(-0.08, 0.12, h)); gl_FragColor = vec4(c, 1.0); }',
    });
    const skyDome = new THREE.Mesh(new THREE.SphereGeometry(90, 24, 16), skyMat);
    skyDome.name = "skyDome";
    this.scene.add(skyDome);
    this.camera = new THREE.PerspectiveCamera(55, wrap.clientWidth / Math.max(1, wrap.clientHeight), 0.05, 200);

    // Lights
    this.sun = new THREE.DirectionalLight(0xffe3b8, 2.4);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(isMobile ? 1024 : 2048, isMobile ? 1024 : 2048);
    this.sun.shadow.camera.left = -14; this.sun.shadow.camera.right = 14;
    this.sun.shadow.camera.top = 14; this.sun.shadow.camera.bottom = -14;
    this.sun.shadow.bias = -0.0004; this.sun.shadow.normalBias = 0.03;
    this.scene.add(this.sun, this.sun.target);
    this.hemi = new THREE.HemisphereLight(0xcfe0f2, 0xd8c8b4, 0.9);
    this.scene.add(this.hemi);
    this.ambient = new THREE.AmbientLight(0xfff2df, 0.35);
    this.scene.add(this.ambient);
    // Interior lamps (warm at night)
    this.lamps = [];
    [[-1.2, 2.2, -1.2], [1.2, 2.2, -1.2], [0, 1.6, 1.6]].forEach(([x, y, z]) => {
      const p = new THREE.PointLight(0xffc98a, 0, 9, 1.6);
      p.position.set(x, y, z); this.scene.add(p); this.lamps.push(p);
    });
    // Warm glow sprites at lamp positions (shades are merged into the GLB, so glow is faked at the lights)
    this._lampGlowMat = new THREE.SpriteMaterial({
      map: (() => { const cv = document.createElement("canvas"); cv.width = cv.height = 128; const c = cv.getContext("2d");
        const g = c.createRadialGradient(64, 64, 2, 64, 64, 62);
        g.addColorStop(0, "rgba(255,214,150,0.9)"); g.addColorStop(0.4, "rgba(255,196,120,0.35)"); g.addColorStop(1, "rgba(255,196,120,0)");
        c.fillStyle = g; c.fillRect(0, 0, 128, 128); return new THREE.CanvasTexture(cv); })(),
      transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending,
    });
    this.lamps.forEach((l) => { const sp = new THREE.Sprite(this._lampGlowMat); sp.position.copy(l.position); sp.scale.setScalar(1.15); this.scene.add(sp); });

    const ktx2 = new KTX2Loader();
    ktx2.setTranscoderPath("basis/");
    await ktx2.detectSupport(this.renderer);
    const manager = new THREE.LoadingManager();
    manager.onProgress = (_url, loaded, total) => {
      if (total) this.onProgress(0.15 + 0.6 * (loaded / total), "assets");
    };
    const loader = new GLTFLoader(manager);
    loader.setKTX2Loader(ktx2);
    loader.setMeshoptDecoder(MeshoptDecoder);
    this.loader = loader;

    const studioUrl = isMobile ? "assets/models/v2/studio-mobile.glb" : "assets/models/v2/studio.glb";
    const parseGlb = (buf) => new Promise((res, rej) => loader.parse(buf, "", res, rej));
    const studioP = loader.loadAsync(studioUrl);
    const moosP = loader.loadAsync("assets/models/v2/moos.glb").then((moosGltf) => {
      this.moos = moosGltf.scene;
      this.moosMixer = new THREE.AnimationMixer(this.moos);
      this.moosClips = {};
      moosGltf.animations.forEach((c) => { this.moosClips[c.name] = c; });
      this.moos.traverse((o) => { if (o.isMesh) { o.castShadow = true; } });
      this.moos.position.set(1.05, 0, 1.0);
      this.moos.rotation.y = Math.PI * 0.78;
      this.scene.add(this.moos);
      this.setMood("idle");
    }).catch((e) => { console.warn("[wooz-clone] moos failed", e); });
    const birdsP = (async () => {
      try {
        const res = await fetch("assets/models/bird.glb");
        if (!res.ok) throw new Error("bird fetch " + res.status);
        const buf = await res.arrayBuffer();
        const parsed = await Promise.all([0, 1, 2].map((i) => parseGlb(buf.slice(0))));
        this.birds = parsed.map((bird, i) => {
          const wrap = new THREE.Group();
          wrap.scale.setScalar(0.38);
          wrap.add(bird.scene);
          wrap.updateMatrixWorld(true);
          bird.scene.traverse((o) => { if (o.isSkinnedMesh && o.skeleton) o.bind(o.skeleton, o.matrixWorld); });
          const mixer = new THREE.AnimationMixer(bird.scene);
          bird.animations.forEach((c) => mixer.clipAction(c).play());
          this.scene.add(wrap);
          return { obj: wrap, mixer, root: bird.scene.getObjectByName("Bird_Root_05") || bird.scene, phase: i * 2.1, radius: 12 + i * 3, speed: 0.028 + i * 0.005, height: 11 + i * 1.5 };
        });
      } catch (e) { console.warn("[wooz-clone] bird failed", e); this.birds = this.birds || []; }
    })();
    let gltf;
    try {
      gltf = await studioP;
    } catch (e) {
      console.error("[wooz-clone] studio failed", e);
      return this.onError("error");
    }
    this.studio = gltf.scene;
    this.scene.add(this.studio);
    this._indexGarments();
    this._buildStudioDressing();
    this._buildDust();
    await moosP;
    await birdsP;

    // Warm sunlight pools on the studio floor (fake window light, strongest at golden hour)
    const poolTex = (() => {
      const cv = document.createElement("canvas"); cv.width = cv.height = 256;
      const c = cv.getContext("2d");
      const g = c.createRadialGradient(128, 128, 10, 128, 128, 126);
      g.addColorStop(0, "rgba(255,214,150,0.9)"); g.addColorStop(0.55, "rgba(255,196,120,0.4)"); g.addColorStop(1, "rgba(255,196,120,0)");
      c.fillStyle = g; c.fillRect(0, 0, 256, 256);
      c.globalCompositeOperation = "destination-out";
      [70, 128, 186].forEach((x) => { const lg = c.createLinearGradient(x - 9, 0, x + 9, 0); lg.addColorStop(0, "rgba(0,0,0,0)"); lg.addColorStop(0.5, "rgba(0,0,0,0.55)"); lg.addColorStop(1, "rgba(0,0,0,0)"); c.fillStyle = lg; c.fillRect(x - 9, 0, 18, 256); });
      c.globalCompositeOperation = "source-over";
      const tx = new THREE.CanvasTexture(cv); return tx;
    })();
    this.sunPools = [];
    [[-0.6, 0.2, 3.2, 1.9, 0.5], [1.4, -0.9, 2.4, 1.5, 0.85], [-1.5, -0.7, 2.2, 1.4, 1.15]].forEach(([x, z, w, d, rot]) => {
      const pool = new THREE.Mesh(new THREE.PlaneGeometry(w, d),
        new THREE.MeshBasicMaterial({ map: poolTex, transparent: true, opacity: 0.28, depthWrite: false, blending: THREE.AdditiveBlending }));
      pool.rotation.x = -Math.PI / 2; pool.rotation.z = rot;
      pool.position.set(x, 0.16, z);
      pool.renderOrder = 3;
      this.scene.add(pool);
      this.sunPools.push(pool);
    });
    this._buildClouds();
    this._buildGardenDetails();
    await this._loadBookTextures(manager);
    this._buildHotspots();
    this._bindPointer();
    this._bindResize();
    this.applyTimeOfDay(this.timeOfDay);

    this.onProgress(0.93, "compile");
    // Warm-up frames ("calibrate"/"settle" phases of the original loader)
    await this._warmup();
    this.ready = true;
    this.onProgress(1, "settle");
    this.onReady();
    this._clock = new THREE.Clock();
    this.renderer.setAnimationLoop(() => this._tick());
    return this;
  }

  async _warmup() {
    for (let i = 0; i < 6; i++) {
      this.renderer.render(this.scene, this.camera);
      await new Promise((r) => requestAnimationFrame(r));
    }
    this.onProgress(0.97, "calibrate");
  }

  _indexGarments() {
    this.garments.clear();
    this.studio.traverse((o) => {
      if (!o.isMesh && !o.isGroup) return;
      const name = o.name || "";
      for (const g of CONFIG.garmentMap) {
        if (name.startsWith(g.prefix)) {
          const rest = name.slice(g.prefix.length).replace(/_High.*$/, "").replace(/^\d+$/, "");
          const colourKey = Object.keys(g.colours).find((k) => rest.startsWith(k));
          if (!colourKey) break;
          const colourName = g.colours[colourKey];
          if (!this.garments.has(g.handle)) this.garments.set(g.handle, new Map());
          this.garments.get(g.handle).set(colourName, o);
          o.castShadow = true; o.receiveShadow = true;
          break;
        }
      }
    });
    // Default: ALL colour variants hang on the racks (as on the original site)
    for (const [, byColour] of this.garments) {
      for (const [, obj] of byColour) obj.visible = true;
    }
    this._buildWalkObstacles();
  }

  // Collision boxes measured from the actual garment bounds (per handle), extended to the
  // nearest wall so the camera can never slip behind a rack; plus soft contact shadows.
  _buildWalkObstacles() {
    this._obstacles = [{ minX: 1.95, maxX: 3.45, minZ: -0.55, maxZ: 0.8, pad: 0.25 }]; // table
    const shadowTex = (() => { const cv = document.createElement("canvas"); cv.width = cv.height = 128; const c = cv.getContext("2d");
      const g = c.createRadialGradient(64, 64, 4, 64, 64, 62);
      g.addColorStop(0, "rgba(18,32,22,0.85)"); g.addColorStop(0.65, "rgba(18,32,22,0.4)"); g.addColorStop(1, "rgba(18,32,22,0)");
      c.fillStyle = g; c.fillRect(0, 0, 128, 128); return new THREE.CanvasTexture(cv); })();
    const mkShadow = (cx, cz, w, d, op, rot) => {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d),
        new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, opacity: op, depthWrite: false }));
      m.rotation.x = -Math.PI / 2; m.rotation.z = rot; m.position.set(cx, 0.02, cz); m.renderOrder = 1; this.scene.add(m);
    };
    let hi = 0;
    this.garments.forEach((byColour, handle) => {
      const box = new THREE.Box3();
      byColour.forEach((o) => box.expandByObject(o));
      const c = box.getCenter(new THREE.Vector3());
      const ob = { minX: box.min.x, maxX: box.max.x, minZ: box.min.z, maxZ: box.max.z, pad: 0.3 };
      if (c.z > 1.0) ob.maxZ = 2.05;          // splatter rack against south glass
      if (c.z < -1.0) ob.minZ = -2.05;        // polo/longsleeve against north glass
      if (c.x < -1.2) ob.minX = -2.0;         // hoodie rack against west wall
      this._obstacles.push(ob);
      const sx = box.max.x - box.min.x, sz = box.max.z - box.min.z;
      mkShadow(c.x, c.z, sx * 1.7 + 0.5, sz * 1.7 + 0.5, 0.2, hi * 0.7);
      hi++;
    });
    mkShadow(2.65, 0.2, 2.5, 1.7, 0.22, 0.3); // table
  }

  _buildDust() {
    const N = 220, pos = new Float32Array(N * 3);
    for (let i = 0; i < N; i++) {
      pos[i * 3] = -1.8 + Math.random() * 5.6;
      pos[i * 3 + 1] = 0.25 + Math.random() * 2.1;
      pos[i * 3 + 2] = -1.8 + Math.random() * 3.6;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    this.dust = new THREE.Points(geo, new THREE.PointsMaterial({
      color: 0xfff3d0, size: 0.02, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending, sizeAttenuation: true,
    }));
    this.scene.add(this.dust);
  }

  garmentCentre(handle) {
    const byColour = this.garments.get(handle);
    if (!byColour?.size) return new THREE.Vector3(0, 1, 0);
    const box = new THREE.Box3();
    byColour.forEach((o) => box.expandByObject(o));
    return box.getCenter(new THREE.Vector3());
  }

  setGarmentColour(handle, colourName) {
    // All colour variants always stay hanging on the rack — selection only
    // changes the product panel + mini preview, never hides rack clothes.
    const byColour = this.garments.get(handle);
    if (!byColour) return;
    byColour.forEach((obj) => { obj.visible = true; });
  }

  // Clone a garment mesh for the product-panel 3D preview.
  cloneGarment(handle, colourName) {
    const src = this.garments.get(handle)?.get(colourName) || this.garments.get(handle)?.values().next().value;
    if (!src) return null;
    const clone = src.clone(true);
    clone.traverse((o) => {
      if (o.isMesh) {
        o.visible = true; o.castShadow = false; o.receiveShadow = false;
        o.material = (Array.isArray(o.material) ? o.material : [o.material]).map((m) => { const c = m.clone(); return c; });
        if (Array.isArray(o.material) && o.material.length === 1) o.material = o.material[0];
      }
    });
    return clone;
  }

  _canvasTexture(w, h, draw) {
    const cv = document.createElement("canvas"); cv.width = w; cv.height = h;
    draw(cv.getContext("2d"), w, h);
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8;
    return { tex, canvas: cv, ctx: cv.getContext("2d") };
  }

  // LessBusy wall mark: covers the baked-in old wall logo on the west wall
  // (letters measured at x -2.03..-2.02, y 1.44..2.20, z -0.90..0.84).
  _buildWallBrand() {
    const { tex } = this._canvasTexture(1024, 490, (c, w, h) => {
      c.clearRect(0, 0, w, h);
      // Feathered wall-coloured patch: fully covers the old baked-in wall logo beneath
      const wg = c.createLinearGradient(0, 0, 0, h);
      wg.addColorStop(0, "#f5eedd"); wg.addColorStop(1, "#ecdfc6");
      c.fillStyle = wg; c.shadowColor = "#f0e5cc"; c.shadowBlur = 34;
      c.beginPath();
      if (c.roundRect) c.roundRect(24, 24, w - 48, h - 48, 30); else c.rect(24, 24, w - 48, h - 48);
      c.fill(); c.fill(); c.fill();
      c.shadowBlur = 0; c.fill();
      c.textAlign = "center"; c.textBaseline = "middle"; c.lineJoin = "round";
      let size = 190;
      c.font = `900 ${size}px "Arial Rounded MT Bold", Arial, sans-serif`;
      const tw = c.measureText("LessBusy").width;
      if (tw > w * 0.96) { size = Math.floor(size * (w * 0.96) / tw); c.font = `900 ${size}px "Arial Rounded MT Bold", Arial, sans-serif`; }
      const ty = h * 0.32;
      c.strokeStyle = "#2c7a47"; c.fillStyle = "#2c7a47"; c.lineWidth = 16;
      c.strokeText("LessBusy", w / 2, ty + 5); c.fillText("LessBusy", w / 2, ty + 5);
      c.strokeStyle = "#41a85e"; c.fillStyle = "#41a85e";
      c.strokeText("LessBusy", w / 2, ty); c.fillText("LessBusy", w / 2, ty);
      c.lineCap = "round";
      c.strokeStyle = "#2c7a47"; c.lineWidth = 32;
      c.beginPath(); c.ellipse(w / 2, h * 0.68, w * 0.21, 88, 0, Math.PI * 0.15, Math.PI * 0.85); c.stroke();
      c.strokeStyle = "#41a85e"; c.lineWidth = 24;
      c.beginPath(); c.ellipse(w / 2, h * 0.68 - 4, w * 0.21, 88, 0, Math.PI * 0.15, Math.PI * 0.85); c.stroke();
    });
    tex.anisotropy = 8;
    const mat = new THREE.MeshStandardMaterial({ map: tex, transparent: true, roughness: 0.6, metalness: 0, polygonOffset: true, polygonOffsetFactor: -2 });
    const m = new THREE.Mesh(new THREE.PlaneGeometry(2.3, 1.1), mat);
    m.rotation.y = Math.PI / 2;
    m.position.set(-2.0, 2.25, -0.03);
    m.receiveShadow = true;
    this.scene.add(m);
  }

  _buildStudioDressing() {
    this._buildWallBrand();
    // Hanging rack signs (canvas textures, Lobster/serif like original)
    const signDefs = [
      ["splatter", "Splatter", -0.45, 1.62, 1.55],
      ["hoodie", "Hoodies", -1.62, 1.62, 0.1],
      ["polo", "Polos", -0.65, 1.62, -1.55],
      ["longsleeve", "Longsleeves", 1.18, 1.62, -1.55],
    ];
    for (const [handle, label, x, y, z] of signDefs) {
      this._rackSign(handle, label, x, y, z);
    }
    // Big red Sale arrow sign at the garden path (left of entrance)
    this._saleSign();
    // Drop board near the path
    this._dropBoard();
  }

  _rackSign(handle, label, x, y, z) {
    const { tex } = this._canvasTexture(512, 128, (c, w, h) => {
      c.fillStyle = "#f6efe0"; roundRect(c, 4, 4, w - 8, h - 8, 18); c.fill();
      c.strokeStyle = "#8a7a5f"; c.lineWidth = 4; c.stroke();
      c.fillStyle = "#2b2a26"; c.font = "600 58px Fraunces, Georgia, serif";
      c.textAlign = "center"; c.textBaseline = "middle";
      c.fillText(label, w / 2, h / 2 + 2);
      // red -50% corner tag
      c.save(); c.translate(w - 58, 26); c.rotate(Math.PI / 5);
      c.fillStyle = "#d9412f"; c.fillRect(-42, -13, 84, 26);
      c.fillStyle = "#fff6e8"; c.font = "700 17px 'Instrument Sans', sans-serif";
      c.fillText("-50%", 0, 1); c.restore();
    });
    const mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.85 });
    const sign = new THREE.Mesh(new THREE.BoxGeometry(0.72, 0.18, 0.015), mat);
    sign.position.set(x, y, z);
    sign.rotation.y = handle === "hoodie" ? Math.PI / 2 : handle === "splatter" ? 0.25 : 0;
    sign.castShadow = true;
    this.scene.add(sign);
    // hanging wires
    const wireMat = new THREE.MeshBasicMaterial({ color: 0x9a9ea3 });
    [-0.26, 0.26].forEach((dx) => {
      const wire = new THREE.Mesh(new THREE.CylinderGeometry(0.004, 0.004, 0.55, 5), wireMat);
      const local = new THREE.Vector3(dx, 0.36, 0).applyEuler(sign.rotation);
      wire.position.set(x + local.x, y + local.y, z + local.z);
      this.scene.add(wire);
    });
  }

  _saleSign() {
    const { tex } = this._canvasTexture(1024, 512, (c, w, h) => {
      c.fillStyle = "#a52e28"; c.fillRect(0, 0, w, h);
      // arrow shape panel
      c.beginPath();
      c.moveTo(30, 90); c.lineTo(700, 90); c.lineTo(950, 256); c.lineTo(700, 422); c.lineTo(30, 422); c.closePath();
      const grad = c.createLinearGradient(0, 90, 0, 422);
      grad.addColorStop(0, "#cf4a3a"); grad.addColorStop(0.55, "#b8352f"); grad.addColorStop(1, "#9a2c29");
      c.fillStyle = grad; c.fill();
      c.strokeStyle = "#5e1b1a"; c.lineWidth = 10; c.stroke();
      // bulbs
      c.fillStyle = "#ffd9a0";
      const bulb = (x, y) => { c.beginPath(); c.arc(x, y, 11, 0, 7); c.fill(); };
      for (let x = 70; x < 690; x += 62) { bulb(x, 122); bulb(x, 390); }
      for (let i = 0; i <= 4; i++) { const t = i / 4; bulb(700 + t * 205, 118 + t * 118); bulb(700 + t * 205, 394 - t * 118); }
      bulb(945, 256);
      c.fillStyle = "#f3e7cf"; c.font = "italic 700 210px Lobster, 'Brush Script MT', cursive";
      c.textAlign = "center"; c.textBaseline = "middle";
      c.strokeStyle = "#7e211d"; c.lineWidth = 6; c.strokeText("Sale", 420, 268);
      c.fillText("Sale", 420, 262);
    });
    const group = new THREE.Group();
    const panel = new THREE.Mesh(new THREE.BoxGeometry(3.4, 1.7, 0.12),
      new THREE.MeshStandardMaterial({ map: tex, roughness: 0.6, emissive: 0x38100d }));
    panel.position.y = 1.85; panel.castShadow = true;
    group.add(panel);
    const postMat = new THREE.MeshStandardMaterial({ color: 0x2b2a2e, roughness: 0.7 });
    [-1.1, 1.1].forEach((x) => {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.06, 1.9, 10), postMat);
      post.position.set(x, 0.95, 0); post.castShadow = true; group.add(post);
    });
    group.position.set(8.4, 0, 3.55);
    group.rotation.y = Math.PI / 2 - 0.32;
    group.scale.setScalar(0.54);
    this.scene.add(group);
    this.saleSign = group;
  }

  _dropBoard() {
    const group = new THREE.Group();
    const postMat = new THREE.MeshStandardMaterial({ color: 0x6e5638, roughness: 0.9 });
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.12, 1.5, 0.12), postMat);
    post.position.set(0, 0.75, -0.09); post.castShadow = true; group.add(post);
    this._board = this._canvasTexture(640, 420, () => {});
    const face = new THREE.Mesh(new THREE.BoxGeometry(1.35, 0.88, 0.05),
      new THREE.MeshStandardMaterial({ map: this._board.tex, roughness: 0.85 }));
    face.position.y = 1.45; face.castShadow = true;
    face.name = "dropBoardFace";
    group.add(face);
    group.position.set(6.1, 0, -2.1);
    group.rotation.y = Math.PI / 2 - 0.3;
    group.scale.setScalar(0.85);
    this.scene.add(group);
    this.dropBoardGroup = group;
    this.drawBoard({ open: true, days: 0, hours: 0, min: 0, sec: 0, labels: { calendar: "Add to calendar", remind: "Remind me" } });
  }

  drawBoard(state) {
    if (!this._board) return;
    const { ctx: c, tex, canvas } = this._board;
    const w = canvas.width, h = canvas.height;
    c.fillStyle = "#f3ead9"; c.fillRect(0, 0, w, h);
    c.strokeStyle = "#8a6f47"; c.lineWidth = 14; c.strokeRect(7, 7, w - 14, h - 14);
    c.fillStyle = "#b8352f"; c.font = "600 54px Fraunces, Georgia, serif";
    c.textAlign = "center"; c.textBaseline = "middle";
    if (state.open) {
      c.fillText(state.labels?.flaps || "NOW OPEN", w / 2, h * 0.36);
      c.font = "600 30px 'Instrument Sans', sans-serif"; c.fillStyle = "#5c4a33";
      c.fillText("LessBusy — sale up to −50%", w / 2, h * 0.58);
    } else {
      c.font = "600 34px 'Instrument Sans', sans-serif"; c.fillStyle = "#5c4a33";
      c.fillText("SALE DROP OPENS IN", w / 2, 52);
      const cells = [
        [String(state.days), "DAYS"], [String(state.hours).padStart(2, "0"), "HRS"],
        [String(state.min).padStart(2, "0"), "MIN"], [String(state.sec).padStart(2, "0"), "SEC"],
      ];
      cells.forEach(([val, lab], i) => {
        const x = 70 + i * 135;
        c.fillStyle = "#2b2a26"; roundRect(c, x, 110, 110, 130, 12); c.fill();
        c.fillStyle = "#f7ead0"; c.font = "600 62px Fraunces, Georgia, serif";
        c.fillText(val, x + 55, 168);
        c.fillStyle = "#5c4a33"; c.font = "600 22px 'Instrument Sans', sans-serif";
        c.fillText(lab, x + 55, 275);
      });
    }
    // two buttons
    const btn = (x, label, dark) => {
      c.fillStyle = dark ? "#1b3327" : "#e2d5bd"; roundRect(c, x, h - 92, 250, 58, 29); c.fill();
      c.fillStyle = dark ? "#faf9f6" : "#2b2a26"; c.font = "600 26px 'Instrument Sans', sans-serif";
      c.fillText(label, x + 125, h - 62);
    };
    btn(45, state.labels?.calendar || "Add to calendar", true);
    btn(w - 295, state.labels?.remind || "Remind me", false);
    tex.needsUpdate = true;
  }

  _buildClouds() {
    this.clouds = [];
    const { tex } = this._canvasTexture(512, 256, (c, w, h) => {
      c.clearRect(0, 0, w, h);
      const puffs = [[170, 150, 90], [260, 120, 110], [350, 150, 85], [230, 165, 95], [310, 170, 80]];
      for (const [x, y, r] of puffs) {
        const g = c.createRadialGradient(x, y, 0, x, y, r);
        g.addColorStop(0, "rgba(255,255,255,.95)"); g.addColorStop(0.6, "rgba(255,255,255,.55)"); g.addColorStop(1, "rgba(255,255,255,0)");
        c.fillStyle = g; c.beginPath(); c.arc(x, y, r, 0, 7); c.fill();
      }
    });
    for (let i = 0; i < 7; i++) {
      const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, opacity: 0.92, depthWrite: false, fog: false });
      const s = new THREE.Sprite(mat);
      const sc = 4 + Math.random() * 4;
      s.scale.set(sc, sc * 0.42, 1);
      s.position.set(-24 + i * 8 + Math.random() * 3, 9 + Math.random() * 4, -16 - Math.random() * 14);
      this.scene.add(s);
      this.clouds.push({ sprite: s, speed: 0.06 + Math.random() * 0.08 });
    }
  }

  _buildGardenDetails() {
    // Horizon ground (baked patch ends at the diorama edge) + distant hills
    const groundTex = (() => {
      const cv = document.createElement("canvas"); cv.width = cv.height = 512;
      const c = cv.getContext("2d");
      c.fillStyle = "#6d9a52"; c.fillRect(0, 0, 512, 512);
      for (let i = 0; i < 260; i++) {
        c.fillStyle = ["#7fae5f", "#5d8a45", "#86a86a", "#74985a", "#8fae62"][(Math.random() * 5) | 0];
        c.globalAlpha = 0.35;
        c.beginPath(); c.ellipse(Math.random() * 512, Math.random() * 512, 12 + Math.random() * 42, 8 + Math.random() * 26, Math.random() * 3, 0, 7); c.fill();
      }
      c.globalAlpha = 1;
      for (let i = 0; i < 14000; i++) {
        c.fillStyle = ["#5d8a45", "#7fae5f", "#86b46c", "#74985a"][(Math.random() * 4) | 0];
        c.fillRect(Math.random() * 512, Math.random() * 512, 1.6, 1.6);
      }
      const tx = new THREE.CanvasTexture(cv);
      tx.wrapS = tx.wrapT = THREE.RepeatWrapping; tx.repeat.set(34, 34);
      tx.colorSpace = THREE.SRGBColorSpace;
      return tx;
    })();
    const ground = new THREE.Mesh(new THREE.CircleGeometry(95, 48),
      new THREE.MeshStandardMaterial({ map: groundTex, roughness: 1 }));
    ground.rotation.x = -Math.PI / 2; ground.position.set(1.4, -0.03, 0);
    ground.receiveShadow = true;
    this.scene.add(ground);
    const hillTex = groundTex.clone(); hillTex.repeat.set(10, 4); hillTex.needsUpdate = true;
    const hillMat = new THREE.MeshBasicMaterial({ map: hillTex, color: 0xe6eed9, fog: true });
    [[-58, -28, 36, 7], [-20, -64, 42, 8], [16, -66, 40, 7], [-64, 16, 34, 6], [38, -56, 36, 6]].forEach(([x, z, r, h]) => {
      const hill = new THREE.Mesh(new THREE.SphereGeometry(r, 20, 12), hillMat);
      hill.scale.y = h / r; hill.position.set(x, -4.4, z);
      this.scene.add(hill);
    });
    // Dirt path from the door (east) toward the viewer, under the stepping stones
    const pathTex = (() => {
      const cv = document.createElement("canvas"); cv.width = 256; cv.height = 64;
      const c = cv.getContext("2d");
      const grad = c.createLinearGradient(0, 0, 0, 64);
      grad.addColorStop(0, "rgba(203,178,138,0)"); grad.addColorStop(0.25, "rgba(203,178,138,1)");
      grad.addColorStop(0.75, "rgba(203,178,138,1)"); grad.addColorStop(1, "rgba(203,178,138,0)");
      c.fillStyle = grad; c.fillRect(0, 0, 256, 64);
      for (let i = 0; i < 700; i++) { c.fillStyle = ["#b89a6e", "#d8c49c", "#a98c62"][(Math.random() * 3) | 0]; c.globalAlpha = 0.5; c.fillRect(Math.random() * 256, Math.random() * 64, 2, 2); }
      const tx = new THREE.CanvasTexture(cv); tx.wrapS = THREE.RepeatWrapping; tx.repeat.set(3, 1); tx.colorSpace = THREE.SRGBColorSpace; return tx;
    })();
    const path = new THREE.Mesh(new THREE.PlaneGeometry(12, 1.7),
      new THREE.MeshStandardMaterial({ map: pathTex, transparent: true, roughness: 1, polygonOffset: true, polygonOffsetFactor: -1 }));
    path.rotation.x = -Math.PI / 2; path.rotation.z = -0.03;
    path.position.set(10.2, 0.012, 0.25);
    path.receiveShadow = true;
    this.scene.add(path);
    // White picket fence along the north side of the path + rail
    const fenceMat = new THREE.MeshStandardMaterial({ color: 0xe8dfca, roughness: 0.95 });
    const picketGeo = new THREE.BoxGeometry(0.09, 0.62, 0.03);
    picketGeo.translate(0, 0.31, 0);
    const pickets = new THREE.InstancedMesh(picketGeo, fenceMat, 90);
    const fm4 = new THREE.Matrix4();
    let pi = 0;
    for (let x = 3.2; x < 9.6 && pi < 90; x += 0.24) { fm4.compose(new THREE.Vector3(x, 0, -5.1), new THREE.Quaternion(), new THREE.Vector3(1, 0.66, 1)); pickets.setMatrixAt(pi++, fm4); }
    pickets.count = pi; pickets.castShadow = true;
    this.scene.add(pickets);
    [0.22, 0.48].forEach((y) => {
      const railN = new THREE.Mesh(new THREE.BoxGeometry(6.4, 0.05, 0.03), fenceMat);
      railN.position.set(6.4, y * 0.66, -5.14); this.scene.add(railN);
    });
    // Wooden bench right of the path (north side, facing the glasshouse)
    const bench = new THREE.Group();
    const woodMat = new THREE.MeshStandardMaterial({ color: 0xa97c50, roughness: 0.9 });
    for (let i = 0; i < 3; i++) {
      const seat = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.05, 0.13), woodMat);
      seat.position.set(0, 0.45, -0.16 + i * 0.16); seat.castShadow = true; bench.add(seat);
      const back = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.12, 0.04), woodMat);
      back.position.set(0, 0.72 + i * 0.17, -0.3 - i * 0.03); back.rotation.x = -0.18; back.castShadow = true; bench.add(back);
    }
    [-0.75, 0.75].forEach((x) => {
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.45, 0.4), woodMat);
      leg.position.set(x, 0.22, 0); bench.add(leg);
    });
    bench.position.set(9.4, 0, -3.05); bench.rotation.y = Math.PI * 0.05; bench.scale.setScalar(0.62);
    this.scene.add(bench);
    // Bushes hugging the glasshouse walls
    const bushTex = (() => { const cv = document.createElement("canvas"); cv.width = cv.height = 256; const c = cv.getContext("2d");
      c.fillStyle = "#648c54"; c.fillRect(0, 0, 256, 256);
      for (let i = 0; i < 2200; i++) { c.fillStyle = ["#6f9a5e", "#7fae68", "#8fae62", "#74985a"][(Math.random() * 4) | 0]; c.beginPath(); c.arc(Math.random() * 256, Math.random() * 256, 2 + Math.random() * 5, 0, 7); c.fill(); }
      const tx = new THREE.CanvasTexture(cv); tx.wrapS = tx.wrapT = THREE.RepeatWrapping; tx.repeat.set(3, 2); tx.colorSpace = THREE.SRGBColorSpace; return tx; })();
    const bushMat = new THREE.MeshStandardMaterial({ map: bushTex, roughness: 1, emissive: 0x1e2e16 });
    [[-3.1, -3.2], [-3.2, 3.1], [-1.6, -3.4], [5.2, -4.5]].forEach(([x, z], i) => {
      const bush = new THREE.Mesh(new THREE.SphereGeometry(0.38 + (i % 3) * 0.09, 10, 8), bushMat);
      bush.scale.y = 0.58;
      bush.position.set(x, 0.32, z);
      bush.castShadow = true; bush.receiveShadow = true;
      this.scene.add(bush);
    });
    // Lavender / flower clusters along path edges and outside the windows
    const lavGeo = new THREE.ConeGeometry(0.02, 0.24, 6); lavGeo.translate(0, 0.12, 0);
    const lavMats = [new THREE.MeshStandardMaterial({ color: 0xb49bc0, roughness: 1 }), new THREE.MeshStandardMaterial({ color: 0xc2a0b4, roughness: 1 }), new THREE.MeshStandardMaterial({ color: 0xdcc08e, roughness: 1 })];
    lavMats.forEach((mat, mi) => {
      const inst = new THREE.InstancedMesh(lavGeo, mat, 45);
      let li = 0, lg = 0;
      while (li < 45 && lg++ < 900) {
        let x, z;
        const band = Math.random();
        if (band < 0.45) { x = 5.0 + Math.random() * 3.0; z = (Math.random() < 0.5 ? -1 : 1) * (1.15 + Math.random() * 0.4) + 0.25; }
        else if (band < 0.72) { x = -1.6 + Math.random() * 6.0; z = 2.6 + Math.random() * 0.6; }
        else { x = -1.6 + Math.random() * 6.0; z = -2.6 - Math.random() * 0.6; }
        const sc = 0.35 + Math.random() * 0.35;
        fm4.compose(new THREE.Vector3(x, 0, z), new THREE.Quaternion().setFromEuler(new THREE.Euler((Math.random() - 0.5) * 0.3, 0, (Math.random() - 0.5) * 0.3)), new THREE.Vector3(sc, sc, sc));
        inst.setMatrixAt(li++, fm4);
      }
      inst.count = li; inst.castShadow = true;
      this.scene.add(inst);
    });
    // Instanced grass blades + flowers (outside the baked patch)
    const tuftGeo = new THREE.ConeGeometry(0.016, 0.26, 4);
    tuftGeo.translate(0, 0.13, 0);
    const tuftMat = new THREE.MeshStandardMaterial({ color: 0x5f8a45, roughness: 1 });
    const tufts = new THREE.InstancedMesh(tuftGeo, tuftMat, 260);
    const flowerGeo = new THREE.SphereGeometry(0.022, 6, 5);
    const flowerMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.8 });
    const flowers = new THREE.InstancedMesh(flowerGeo, flowerMat, 320);
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler();
    const colTuft = new THREE.Color(), colFl = new THREE.Color();
    const flowerCols = [0xf2b6cf, 0xf2c84a, 0xfbf6f4, 0x86a6ec, 0xe793b8];
    let ti = 0, fi = 0, guard = 0;
    while ((ti < 260 || fi < 320) && guard++ < 6000) {
      const x = -9 + Math.random() * 24, z = -8 + Math.random() * 16;
      // keep out of baked garden patch + building + east path
      if (x > -2.3 && x < 5.1 && Math.abs(z) < 2.3) continue;
      if (x > 4.6 && Math.abs(z - 0.2) < 0.9) continue;
      if (x > 9.5) continue;
      const s = 0.3 + Math.random() * 0.3;
      e.set((Math.random() - 0.5) * 0.35, Math.random() * Math.PI, (Math.random() - 0.5) * 0.35);
      q.setFromEuler(e);
      m4.compose(new THREE.Vector3(x, 0, z), q, new THREE.Vector3(s, s, s));
      if (ti < 260) { tufts.setMatrixAt(ti, m4); tufts.setColorAt(ti, colTuft.setHSL(0.26 + Math.random() * 0.05, 0.45, 0.38 + Math.random() * 0.18)); ti++; }
      if (fi < 320 && Math.random() < 0.4) {
        m4.compose(new THREE.Vector3(x, 0.16 * s, z), q, new THREE.Vector3(s, s, s));
        flowers.setMatrixAt(fi, m4); flowers.setColorAt(fi, colFl.setHex(flowerCols[fi % flowerCols.length])); fi++;
      }
    }
    tufts.count = ti; flowers.count = fi;
    this.scene.add(tufts, flowers);

    // Trees dotted around the garden (depth through the glasshouse windows)
    const trunkMat = new THREE.MeshStandardMaterial({ color: 0x6e5638, roughness: 1 });
    const canTex = (() => { const cv = document.createElement("canvas"); cv.width = cv.height = 256; const c = cv.getContext("2d");
      c.fillStyle = "#6f9a58"; c.fillRect(0, 0, 256, 256);
      for (let i = 0; i < 2600; i++) { c.fillStyle = ["#6f9a5e", "#7fae68", "#8fae62", "#74985a"][(Math.random() * 4) | 0]; c.beginPath(); c.arc(Math.random() * 256, Math.random() * 256, 2 + Math.random() * 5, 0, 7); c.fill(); }
      const tx = new THREE.CanvasTexture(cv); tx.wrapS = tx.wrapT = THREE.RepeatWrapping; tx.repeat.set(6, 4); tx.colorSpace = THREE.SRGBColorSpace; return tx; })();
    const canMat = new THREE.MeshStandardMaterial({ map: canTex, roughness: 1, emissive: 0x3a4d2a });
    const canMat2 = new THREE.MeshStandardMaterial({ map: canTex, color: 0xd8e8c8, roughness: 1, emissive: 0x46582f });
    const treeSpots = [[-9.5, -8, 1.35], [-8, 6.5, 1.0], [-1, -11.5, 1.2], [10, -11, 1.3], [-11, -1.5, 1.15], [-3, 8.5, 1.0]];
    treeSpots.forEach(([x, z, ts], i) => {
      const g = new THREE.Group();
      const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.15, 0.95, 7), trunkMat);
      trunk.position.y = 0.48; trunk.castShadow = true; g.add(trunk);
      const c1 = new THREE.Mesh(new THREE.SphereGeometry(0.95, 12, 9), i % 2 ? canMat : canMat2);
      c1.position.y = 1.42; c1.scale.y = 0.85; c1.castShadow = true; g.add(c1);
      const c2 = new THREE.Mesh(new THREE.SphereGeometry(0.55, 9, 7), i % 2 ? canMat2 : canMat);
      c2.position.set(0.5, 1.15, 0.25); c2.castShadow = true; g.add(c2);
      const c3 = new THREE.Mesh(new THREE.SphereGeometry(0.62, 9, 7), i % 2 ? canMat : canMat2);
      c3.position.set(-0.45, 1.3, -0.2); c3.castShadow = true; g.add(c3);
      [-0.35, 0.3].forEach((bx) => {
        const branch = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.05, 0.8, 6), trunkMat);
        branch.position.set(bx * 0.6, 1.15, 0); branch.rotation.z = bx > 0 ? -0.6 : 0.6; g.add(branch);
      });
      g.position.set(x, 0, z);
      g.scale.setScalar((ts || 1) * (0.85 + (i % 2) * 0.2));
      this.scene.add(g);
    });
    // Stepping-stone path from glasshouse door toward the viewer (east)
    const stoneMat = new THREE.MeshStandardMaterial({ color: 0xd8cdb4, roughness: 1 });
    for (let i = 0; i < 9; i++) {
      const stone = new THREE.Mesh(new THREE.CylinderGeometry(0.26 - (i % 3) * 0.02, 0.3 - (i % 3) * 0.02, 0.035, 14), stoneMat);
      stone.scale.z = 0.72;
      stone.position.set(5.3 + i * 0.95, 0.015, 0.15 + Math.sin(i * 1.7) * 0.12);
      stone.rotation.y = i * 0.7;
      stone.receiveShadow = true;
      this.scene.add(stone);
    }
    // Butterflies / critters
    this.critters = [];
    const wingMat = new THREE.MeshBasicMaterial({ color: 0xf2c84a, side: THREE.DoubleSide });
    for (let i = 0; i < 3; i++) {
      const g = new THREE.Group();
      const w1 = new THREE.Mesh(new THREE.PlaneGeometry(0.045, 0.038), wingMat.clone());
      const w2 = w1.clone();
      w1.position.x = -0.028; w2.position.x = 0.028;
      const p1 = new THREE.Group(), p2 = new THREE.Group();
      p1.add(w1); p2.add(w2); g.add(p1, p2);
      g.children[0].children[0].material.color.setHex([0xf2c84a, 0xf2b6cf, 0x86a6ec, 0xfbf6f4][i % 4]);
      g.children[1].children[0].material = g.children[0].children[0].material;
      this.scene.add(g);
      this.critters.push({ g, p1, p2, phase: Math.random() * 20, cx: 6.5 + Math.random() * 4.5, cz: -3 + Math.random() * 6 });
    }
  }

  async _loadBookTextures(manager) {
    this._bookPageDefs = ["wz04", "wz05", "wz06", "wz07", "wz08", "wz10", "wz11", "wz12", "wz13", "wz14", "wz15", "wz16"];
    this._bookTextures = new Map();
    const tl = new THREE.TextureLoader(manager);
    const maxAniso = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
    await Promise.all(this._bookPageDefs.map(async (name) => {
      try {
        const tex = await tl.loadAsync(`assets/lookbook/${name}.2k.jpg`);
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.anisotropy = maxAniso;
        this._bookTextures.set(name, tex);
      } catch (e) { console.warn("[wooz-clone] book page failed", name, e); }
    }));
  }

  _buildBookAndCoffee() {
    // Book on the table (chunk hotspot approx [3,.76,0])
    const book = new THREE.Group();
    const pageDefs = this._bookPageDefs || ["wz04", "wz05", "wz06", "wz07", "wz08", "wz10", "wz11", "wz12", "wz13", "wz14", "wz15", "wz16"];
    this.bookPages = [];
    const coverMat = new THREE.MeshStandardMaterial({ color: 0x3d5a40, roughness: 0.7 });
    const cover = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.03, 0.44), coverMat);
    book.add(cover);
    pageDefs.forEach((name, i) => {
      const tex = this._bookTextures?.get(name) || new THREE.TextureLoader().load(`assets/lookbook/${name}.2k.jpg`);
      tex.colorSpace = THREE.SRGBColorSpace;
      const pivot = new THREE.Group();
      pivot.position.set(-0.29, 0.02 + (pageDefs.length - i) * 0.0012, 0);
      const page = new THREE.Mesh(new THREE.PlaneGeometry(0.58, 0.4),
        new THREE.MeshStandardMaterial({ map: tex, roughness: 0.9, side: THREE.DoubleSide }));
      page.rotation.x = -Math.PI / 2;
      page.position.x = 0.29;
      pivot.add(page);
      book.add(pivot);
      this.bookPages.push(pivot);
    });
    book.position.set(3.0, 0.8, 0.12);
    book.rotation.y = Math.PI * 0.11;
    book.visible = false;
    this.scene.add(book);
    this.book = book;

    // Coffee cup + steam sprite
    const coffee = new THREE.Group();
    const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.038, 0.07, 20),
      new THREE.MeshStandardMaterial({ color: 0xf6efe0, roughness: 0.5 }));
    const surface = new THREE.Mesh(new THREE.CircleGeometry(0.04, 20),
      new THREE.MeshStandardMaterial({ color: 0x3a2415, roughness: 0.35 }));
    surface.rotation.x = -Math.PI / 2; surface.position.y = 0.036;
    coffee.add(cup, surface);
    coffee.position.set(2.9, 0.8, 0.52);
    this.scene.add(coffee);
    this.coffee = coffee;
    const { tex } = this._canvasTexture(128, 256, (c, w, h) => {
      c.clearRect(0, 0, w, h);
      for (let i = 0; i < 14; i++) {
        const x = 30 + Math.random() * (w - 60), y = 20 + Math.random() * (h - 40), r = 12 + Math.random() * 20;
        const g = c.createRadialGradient(x, y, 0, x, y, r);
        g.addColorStop(0, "rgba(255,255,255,.35)"); g.addColorStop(1, "rgba(255,255,255,0)");
        c.fillStyle = g; c.beginPath(); c.arc(x, y, r, 0, 7); c.fill();
      }
    });
    const steam = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, opacity: 0.75, depthWrite: false }));
    steam.scale.set(0.16, 0.34, 1);
    steam.position.set(2.9, 1.0, 0.52);
    this.scene.add(steam);
    this.steam = steam;
  }

  _buildHotspots() {
    this._buildBookAndCoffee();
    this.hotspots = [];
    const add = (h) => this.hotspots.push(h);
    for (const handle of ["splatter", "hoodie", "polo", "longsleeve"]) {
      const c = this.garmentCentre(handle);
      add({ id: handle, pos: c.clone().add(new THREE.Vector3(0, 0.15, 0)), radius: 0.55 });
    }
    add({ id: "totebag", pos: new THREE.Vector3(3.15, 1.0, -0.4), radius: 0.35 });
    add({ id: "coffee", pos: new THREE.Vector3(2.9, 0.95, 0.52), radius: 0.22 });
    add({ id: "lookbook", pos: new THREE.Vector3(3.0, 0.95, 0.12), radius: 0.4 });
    add({ id: "board", pos: new THREE.Vector3(6.1, 1.45, -2.1), radius: 0.85 });
    if (this.moos) add({ id: "moos", pos: new THREE.Vector3(1.05, 1.3, 1.0), radius: 0.6 });
    // Invisible hit spheres (raycast targets)
    this._hitMeshes = this.hotspots.map((h) => {
      const mesh = new THREE.Mesh(new THREE.SphereGeometry(h.radius, 10, 8),
        new THREE.MeshBasicMaterial({ visible: false }));
      mesh.position.copy(h.pos);
      mesh.userData.hotspotId = h.id;
      this.scene.add(mesh);
      return mesh;
    });
    // Glowing rings/billboards hint
    this._glowSprites = this.hotspots.filter((h) => h.id !== "board").map((h) => {
      const { tex } = this._canvasTexture(128, 128, (c) => {
        const g = c.createRadialGradient(64, 64, 2, 64, 64, 62);
        g.addColorStop(0, "rgba(255,240,200,.95)"); g.addColorStop(0.35, "rgba(255,220,150,.45)"); g.addColorStop(1, "rgba(255,220,150,0)");
        c.fillStyle = g; c.beginPath(); c.arc(64, 64, 62, 0, 7); c.fill();
      });
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, opacity: 0.9 }));
      s.scale.setScalar(h.id === "coffee" ? 0.3 : 0.55);
      s.position.copy(h.pos);
      this.scene.add(s);
      return s;
    });
  }

  setMood(name) {
    const clip = this.moosClips?.[name] || this.moosClips?.idle;
    if (!clip || !this.moosMixer) return;
    const action = this.moosMixer.clipAction(clip);
    this.moosMixer.stopAllAction();
    action.reset().setEffectiveWeight(1).fadeIn(0.25).play();
    this._currentMood = name;
  }

  // ------- cameras -------
  views() {
    const roomC = new THREE.Vector3(1.3, 1.0, 0);
    const rackView = (handle, dist = 1.9) => {
      const c = this.garmentCentre(handle);
      const dir = roomC.clone().sub(c); dir.y = 0; dir.normalize();
      return { pos: c.clone().addScaledVector(dir, dist).add(new THREE.Vector3(0, 0.55, 0)), target: c.clone() };
    };
    return {
      exterior: { pos: new THREE.Vector3(14.8, 1.78, 0.5), target: new THREE.Vector3(2.0, 1.5, 0) },
      interior: { pos: new THREE.Vector3(4.45, 1.58, 0.55), target: new THREE.Vector3(-0.9, 1.02, -0.25) },
      splatter: rackView("splatter", 1.8),
      hoodie: rackView("hoodie", 2.1),
      polo: rackView("polo", 1.9),
      longsleeve: rackView("longsleeve", 2.0),
      totebag: { pos: new THREE.Vector3(4.15, 1.5, 0.9), target: new THREE.Vector3(3.4, 0.82, -0.55) },
      table: { pos: new THREE.Vector3(4.05, 1.55, 1.75), target: new THREE.Vector3(2.95, 0.78, 0.05) },
      book: { pos: new THREE.Vector3(3.62, 1.48, 1.08), target: new THREE.Vector3(2.95, 0.8, 0.1) },
      moos: { pos: new THREE.Vector3(3.17, 1.38, 1.41), target: new THREE.Vector3(1.05, 0.98, 1.0) },
      room: roomC,
    };
  }

  setView(name, instant = false) {
    const v = this.views()[name] || this.views().interior;
    this.mode = name === "exterior" ? "exterior" : name === "book" ? "book" : "interior";
    if (name !== "interior") this.setMoveEnabled(false);
    if (this.moos) {
      this.moos.rotation.y = name === "moos"
        ? Math.atan2(v.pos.x - this.moos.position.x, v.pos.z - this.moos.position.z)
        : Math.PI * 0.78;
    }
    this._yaw = 0; this._pitch = 0;
    if (instant) {
      this.camera.position.copy(v.pos);
      this.camera.lookAt(v.target);
      this._baseTarget = v.target.clone();
      return;
    }
    this.tweenCamera(v.pos, v.target, 1700);
  }

  tweenCamera(toPos, toTarget, duration = 1600, ease = easeInOut, onDone) {
    const myTween = (this._camTweenId = (this._camTweenId || 0) + 1);
    this._camAnimating = true;
    const fromPos = this.camera.position.clone();
    const fromTarget = (this._baseTarget || new THREE.Vector3()).clone();
    this._baseTarget = toTarget.clone();
    this._yaw = 0; this._pitch = 0;
    const start = performance.now();
    const step = () => {
      if (this._camTweenId !== myTween || this._disposed) return;
      const t = clamp((performance.now() - start) / duration, 0, 1);
      const k = ease(t);
      this.camera.position.lerpVectors(fromPos, toPos, k);
      const target = fromTarget.lerp(toTarget, k);
      this.camera.lookAt(target);
      this._baseTarget.copy(target);
      if (t < 1) requestAnimationFrame(step);
      else { this._camAnimating = false; onDone && onDone(); }
    };
    requestAnimationFrame(step);
  }

  startCinematic() {
    this.mode = "cinematic";
    const pts = [
      new THREE.Vector3(14.8, 1.78, 0.5), new THREE.Vector3(11, 1.7, 0.8), new THREE.Vector3(7.5, 1.6, 1.0), new THREE.Vector3(4.45, 1.58, 0.55),
      new THREE.Vector3(3.1, 1.55, 3.4), new THREE.Vector3(1.6, 1.5, 1.8),
      new THREE.Vector3(-0.6, 1.4, 0.6), new THREE.Vector3(0.6, 1.6, -1.2),
      new THREE.Vector3(2.2, 1.5, 0.8), new THREE.Vector3(3.0, 1.5, 2.6),
    ];
    const curve = new THREE.CatmullRomCurve3(pts);
    const lookCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(1.2, 1.35, 0.4), new THREE.Vector3(0.8, 1.2, -0.4),
      new THREE.Vector3(-0.9, 1.05, -0.7), new THREE.Vector3(-1.2, 1.0, -1.2),
      new THREE.Vector3(-0.4, 1.0, 0.8), new THREE.Vector3(1.0, 1.0, -1.4),
      new THREE.Vector3(2.9, 0.85, 0.4), new THREE.Vector3(0.5, 1.1, -0.2),
    ]);
    this._cinematic = { start: performance.now(), duration: 26000, curve, lookCurve };
  }

  stopCinematic() { this._cinematic = null; if (this.mode === "cinematic") this.mode = "interior"; }

  openBook() {
    this._bookOpen = true;
    if (this.book) this.book.visible = true;
    this.setView("book");
    this._flipIndex = 0;
    this.bookPages?.forEach((p) => { p.rotation.set(0, 0, 0); });
  }
  flipPage() {
    if (!this.bookPages?.length) return;
    const i = this._flipIndex ?? 0;
    if (i < this.bookPages.length) { this._tweenPage(i, Math.PI); this._flipIndex = i + 1; this.opts.onPageFlip?.(); }
    else { this._flipIndex = 0; this.bookPages.forEach((p, j) => this._tweenPage(j, 0)); }
  }
  _tweenPage(i, to) {
    const page = this.bookPages[i]; if (!page) return;
    const from = page.rotation.z; const start = performance.now();
    const step = () => {
      const t = clamp((performance.now() - start) / 650, 0, 1);
      page.rotation.z = lerp(from, to, easeInOut(t));
      this.opts.onPageFlipMid?.(t);
      if (t < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }
  closeBook() { this._bookOpen = false; if (this.book) this.book.visible = false; }

  applyTimeOfDay(hours) {
    this.timeOfDay = hours;
    const frac = clamp((hours - 5.5) / 15.5, 0, 1); // 05:30 -> 21:00 daylight arc
    const elevation = Math.sin(frac * Math.PI);
    const ang = frac * Math.PI;
    const R = 20;
    this.sun.position.set(Math.cos(ang) * R * 0.9, Math.max(1.2, elevation * R * 0.72), 8 + Math.sin(ang) * 4);
    this.sun.target.position.set(0.5, 0, 0);
    const night = clamp(1 - elevation * 2.2, 0, 1);
    const golden = clamp(1 - Math.abs(hours - 18.6) / 2.4, 0, 1);
    this.sun.intensity = lerp(0.05, 3.6, Math.pow(Math.max(elevation, 0.001), 0.55));
    this.sun.color.setHSL(lerp(0.075, 0.125, elevation), lerp(0.8, 0.42, elevation), lerp(0.6, 0.8, elevation));
    if (golden > 0.2) this.sun.color.lerp(new THREE.Color(0xffb46e), golden * 0.55);
    this.hemi.intensity = lerp(0.12, 0.38, clamp(elevation * 1.4, 0, 1));
    this.ambient.intensity = lerp(0.1, 0.24, 1 - night);
    const skyDay = new THREE.Color(0x87b4e6), skyNight = new THREE.Color(0x16233f), skyGold = new THREE.Color(0xf6bd8d);
    const sky = skyNight.clone().lerp(skyDay, clamp(elevation * 2.0, 0, 1)).lerp(skyGold, golden * 0.18);
    if (this.scene.background?.isColor) this.scene.background.copy(sky);
    if (this.scene.fog) this.scene.fog.color.copy(sky).lerp(new THREE.Color(0xffffff), 0.12);
    this.renderer.toneMappingExposure = lerp(0.75, 1.1, clamp(elevation * 1.7, 0, 1));
    if (this.skyUniforms) {
      const dayF = clamp(elevation * 2.6, 0, 1);
      this.skyUniforms.topColor.value.setHex(0x2a3c66).lerp(new THREE.Color(0x74a9e6), dayF).convertLinearToSRGB();
      this.skyUniforms.midColor.value.setHex(0x33477a).lerp(new THREE.Color(0xa8c8ec), dayF).convertLinearToSRGB();
      this.skyUniforms.botColor.value.setHex(0x8a7a8e).lerp(new THREE.Color(0xe9f2f8), dayF).lerp(new THREE.Color(0xffc98a), golden * 0.25).convertLinearToSRGB();
    }
    this.sunPools?.forEach((p) => { p.material.opacity = clamp(elevation * 2.6, 0, 1) * 0.5; });
    this.lamps.forEach((l) => { l.intensity = night * 9; });
    if (this._lampGlowMat) this._lampGlowMat.opacity = night * 0.5;
    if (this.dust) this.dust.material.opacity = clamp(elevation * 1.6, 0, 1) * 0.3;
    if (this.steam) this.steam.material.opacity = 0.45 + night * 0.35;
  }

  setMoveEnabled(on) {
    on = !!on;
    if (on === this._explore) return;
    this._explore = on;
    if (on) { this._recaptureSph(); if (!this._camAnimating) this._eyeY = this.camera.position.y; }
    else { this._joy = { x: 0, y: 0 }; this._keys.clear(); this._turnVel = 0; this._vel.set(0, 0, 0); this._bobAmt = 0; }
  }
  _recaptureSph() {
    if (!this._baseTarget) return;
    const d = this._baseTarget.clone().sub(this.camera.position);
    if (d.lengthSq() > 1e-6) {
      this._sph = new THREE.Spherical().setFromVector3(d);
      this._look = { theta: this._sph.theta, phi: this._sph.phi };
      if (!this._camAnimating) this._eyeY = this.camera.position.y;
    }
  }
  resetExploreView() {
    this.setMoveEnabled(false);
    this.setView("interior");
  }
  // Circular joystick vector: x = strafe (-1..1), y = forward (-1..1, up positive).
  setJoyVec(x, y) {
    if (!this._explore) { this._joy = { x: 0, y: 0 }; return; }
    let vx = clamp(+x || 0, -1, 1), vy = clamp(+y || 0, -1, 1);
    const m = Math.hypot(vx, vy);
    if (m > 1) { vx /= m; vy /= m; }
    this._joy = { x: vx, y: vy };
  }
  _snapLook() {
    if (!this._sph || !this._baseTarget) return;
    const dir = new THREE.Vector3().setFromSphericalCoords(1, this._sph.phi, this._sph.theta)
      .multiplyScalar(this._sph.radius || 1.6);
    this._baseTarget.copy(this.camera.position).add(dir);
    this.camera.lookAt(this._baseTarget);
  }
  _applyMove(f, r, dist) {
    const fw = new THREE.Vector3(Math.sin(this._sph.theta), 0, Math.cos(this._sph.theta));
    const rt = new THREE.Vector3(-fw.z, 0, fw.x);
    const mv = new THREE.Vector3().addScaledVector(fw, f).addScaledVector(rt, r);
    if (!mv.lengthSq()) return;
    mv.normalize().multiplyScalar(dist);
    this._applyMoveVec(mv);
  }
  _applyMoveVec(mv, slid = false) {
    const pos = this.camera.position.clone().add(mv);
    pos.x = clamp(pos.x, this._walkBounds.minX, this._walkBounds.maxX);
    pos.z = clamp(pos.z, this._walkBounds.minZ, this._walkBounds.maxZ);
    let blocked = null;
    for (const o of this._obstacles) {
      const minX = o.minX - o.pad, maxX = o.maxX + o.pad, minZ = o.minZ - o.pad, maxZ = o.maxZ + o.pad;
      if (pos.x > minX && pos.x < maxX && pos.z > minZ && pos.z < maxZ) {
        const dl = pos.x - minX, dr = maxX - pos.x, dn = pos.z - minZ, ds = maxZ - pos.z;
        const m = Math.min(dl, dr, dn, ds);
        if (m === dl) { pos.x = minX; blocked = { axis: "x", ob: o }; }
        else if (m === dr) { pos.x = maxX; blocked = { axis: "x", ob: o }; }
        else if (m === dn) { pos.z = minZ; blocked = { axis: "z", ob: o }; }
        else { pos.z = maxZ; blocked = { axis: "z", ob: o }; }
      }
    }
    const mc = this._moosCircle, dx = pos.x - mc.x, dz = pos.z - mc.z, rr = mc.r + 0.25, d2 = dx * dx + dz * dz;
    if (d2 < rr * rr && d2 > 1e-6) { const d = Math.sqrt(d2); pos.x = mc.x + dx / d * rr; pos.z = mc.z + dz / d * rr; }
    const applied = pos.clone().sub(this.camera.position); applied.y = 0;
    this.camera.position.set(pos.x, this.camera.position.y, pos.z);
    this._baseTarget.add(applied);
    const moved = applied.length();
    if (moved > 1e-5) {
      this._stepAcc += moved; this._walkDist += moved;
      if (this._walkDist > 1.0 && !this._walkHintDone) { this._walkHintDone = true; this.opts.onFirstWalk?.(); }
      if (this._stepAcc > 1.5) { this._stepAcc = 0; this.opts.onFootstep?.(); }
    }
    // Wall-slide assist: pushing head-on into furniture slides along its face
    // toward a reachable exit (aligned with input when there is one), so
    // holding forward always keeps exploring instead of dead-stopping.
    if (!slid && blocked && mv.lengthSq() > 1e-10 && moved < mv.length() * 0.55) {
      const o = blocked.ob, B = this._walkBounds;
      const pickExit = (val, lo, hi, bLo, bHi, tang) => {
        const loOk = lo - 0.04 >= bLo, hiOk = hi + 0.04 <= bHi;
        if (loOk && hiOk) {
          if (Math.abs(tang) > mv.length() * 0.1) return tang < 0 ? lo - 0.04 : hi + 0.04;
          return val < (lo + hi) / 2 ? lo - 0.04 : hi + 0.04;
        }
        if (loOk) return lo - 0.04;
        if (hiOk) return hi + 0.04;
        return val;
      };
      const slide = new THREE.Vector3();
      const mag = mv.length() * 0.92;
      if (blocked.axis === "x") {
        const target = pickExit(pos.z, o.minZ - o.pad, o.maxZ + o.pad, B.minZ, B.maxZ, mv.z);
        slide.z = clamp(target - pos.z, -mag, mag);
      } else {
        const target = pickExit(pos.x, o.minX - o.pad, o.maxX + o.pad, B.minX, B.maxX, mv.x);
        slide.x = clamp(target - pos.x, -mag, mag);
      }
      if (slide.lengthSq() > 1e-10) this._applyMoveVec(slide, true);
    }
  }
  _moosProximity(dt) {
    if (!this.moos || this.mode !== "interior") return;
    const dx = this.camera.position.x - this.moos.position.x, dz = this.camera.position.z - this.moos.position.z;
    const dist = Math.hypot(dx, dz);
    if (dist > 2.3) return;
    const targetYaw = Math.atan2(dx, dz);
    let d = targetYaw - this.moos.rotation.y;
    d = Math.atan2(Math.sin(d), Math.cos(d));
    this.moos.rotation.y += d * (1 - Math.exp(-dt * 3));
    const now = performance.now();
    if (dist < 1.6 && now - this._moosWaveAt > 20000) {
      this._moosWaveAt = now;
      this.setMood("wave");
      setTimeout(() => { if (this._explore) this.setMood("idle"); }, 2800);
    }
  }
  _exploreTick(dt) {
    if (!this._sph) this._recaptureSph();
    if (!this._sph) return;
    if (!this._look) this._look = { theta: this._sph.theta, phi: this._sph.phi };
    // Q/E turn (smoothed) feeds the look target alongside swipe-look
    const turnIn = (this._keys.has("KeyQ") ? 1 : 0) + (this._keys.has("KeyE") ? -1 : 0);
    this._turnVel += (turnIn * 1.9 - this._turnVel) * (1 - Math.exp(-dt * 10));
    if (Math.abs(this._turnVel) > 0.001) this._look.theta += this._turnVel * dt;
    // Smooth the actual view toward the look target (drag feeds _look)
    let dth = this._look.theta - this._sph.theta;
    dth = Math.atan2(Math.sin(dth), Math.cos(dth));
    const kLook = 1 - Math.exp(-dt * 14);
    this._sph.theta += dth * kLook;
    this._sph.phi += (this._look.phi - this._sph.phi) * kLook;
    // Unified move vector: analog joystick (dead-zone + radial rescale) + WASD/arrows,
    // combined then clamped to the unit circle, relative to current view.
    let jf = this._joy.y, jr = this._joy.x;
    const jm = Math.hypot(jf, jr);
    if (jm < 0.12) { jf = 0; jr = 0; }
    else if (jm > 0) { const sc = ((jm - 0.12) / 0.88) / jm; jf *= sc; jr *= sc; }
    const kf = ((this._keys.has("KeyW") || this._keys.has("ArrowUp")) ? 1 : 0) - ((this._keys.has("KeyS") || this._keys.has("ArrowDown")) ? 1 : 0);
    const kr = ((this._keys.has("KeyD") || this._keys.has("ArrowRight")) ? 1 : 0) - ((this._keys.has("KeyA") || this._keys.has("ArrowLeft")) ? 1 : 0);
    let f = jf + kf, r = jr + kr;
    const cm = Math.hypot(f, r);
    if (cm > 1) { f /= cm; r /= cm; }
    const fw = new THREE.Vector3(Math.sin(this._sph.theta), 0, Math.cos(this._sph.theta));
    const rt = new THREE.Vector3(-fw.z, 0, fw.x);
    const desired = new THREE.Vector3().addScaledVector(fw, f).addScaledVector(rt, r);
    if (desired.lengthSq() > 1) desired.normalize();
    desired.multiplyScalar(1.7);
    this._vel.lerp(desired, 1 - Math.exp(-dt * 8));
    if (this._vel.lengthSq() > 1e-6) this._applyMoveVec(this._vel.clone().multiplyScalar(dt));
    // Settle eye height to the framed view height whenever idle (corrects capture mid-tween)
    if (!f && !r && this._vel.lengthSq() < 0.0025 && this._bobAmt < 0.05) this._eyeY = this.camera.position.y;
    // Head bob while walking
    const speed = this._vel.length();
    if (speed > 0.25) { this._bobPhase += dt * speed * 3.4; this._bobAmt += (1 - this._bobAmt) * (1 - Math.exp(-dt * 6)); }
    else this._bobAmt += (0 - this._bobAmt) * (1 - Math.exp(-dt * 6));
    if (this._eyeY != null) this.camera.position.y = this._eyeY + Math.sin(this._bobPhase * 2) * 0.016 * this._bobAmt;
    this._moosProximity(dt);
    this._snapLook();
  }

  _bindPointer() {
    const canvas = this.renderer.domElement;
    canvas.style.touchAction = "none";
    const ray = new THREE.Raycaster();
    let dragId = null, downPos = null, moved = false, last = null;
    canvas.addEventListener("pointerdown", (ev) => {
      if (dragId !== null) return; // second finger belongs to joystick/other controls
      dragId = ev.pointerId;
      downPos = [ev.clientX, ev.clientY]; moved = false; last = [ev.clientX, ev.clientY];
      try { canvas.setPointerCapture(ev.pointerId); } catch {}
      this.onFirstInteract();
    });
    canvas.addEventListener("pointermove", (ev) => {
      if (dragId === null || ev.pointerId !== dragId || !last) return;
      if (downPos && Math.hypot(ev.clientX - downPos[0], ev.clientY - downPos[1]) > 7) moved = true;
      // Swipe-look (right thumb / mouse drag) exists only in walk mode; elsewhere the camera stays locked.
      if (moved && this._explore && !this._camAnimating && this._sph) {
        const dx = ev.clientX - last[0], dy = ev.clientY - last[1];
        if (!this._look) this._look = { theta: this._sph.theta, phi: this._sph.phi };
        this._look.theta -= dx * 0.0042;
        this._look.phi = clamp(this._look.phi + dy * 0.0042, 0.72, 2.3);
      }
      last = [ev.clientX, ev.clientY];
    });
    const endDrag = (ev, tap) => {
      if (dragId === null || (ev && ev.pointerId !== dragId)) return;
      const wasDrag = moved; dragId = null; last = null; downPos = null; moved = false;
      if (!tap || wasDrag) return;
      if (this.mode === "cinematic" || this._bookOpen) { this.opts.onTapReturn?.(); return; }
      const rect = canvas.getBoundingClientRect();
      const ndc = new THREE.Vector2(((ev.clientX - rect.left) / rect.width) * 2 - 1, -((ev.clientY - rect.top) / rect.height) * 2 + 1);
      ray.setFromCamera(ndc, this.camera);
      const hits = ray.intersectObjects(this._hitMeshes || [], false);
      if (hits.length) this.onHotspot(hits[0].object.userData.hotspotId, hits[0].point);
    };
    canvas.addEventListener("pointerup", (ev) => endDrag(ev, true));
    canvas.addEventListener("pointercancel", (ev) => endDrag(ev, false));
    // WASD / arrows / Q+E walk keys (interior walk mode only; ignored while typing in inputs)
    const MOVE_CODES = ["KeyW", "KeyA", "KeyS", "KeyD", "KeyQ", "KeyE", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"];
    window.addEventListener("keydown", (e) => {
      if (!this._explore || !MOVE_CODES.includes(e.code)) return;
      const t = e.target;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
      this._keys.add(e.code);
      if (e.code.startsWith("Arrow")) e.preventDefault();
    });
    window.addEventListener("keyup", (e) => { this._keys.delete(e.code); });
    window.addEventListener("blur", () => { this._joy = { x: 0, y: 0 }; this._keys.clear(); this._turnVel = 0; });
    canvas.addEventListener("wheel", (ev) => {
      // Locked camera: scrolling is swallowed, the view stays exactly where it is.
      ev.preventDefault();
      this.onFirstInteract();
    }, { passive: false });
  }

  _bindResize() {
    const ro = new ResizeObserver(() => {
      const w = this.container.clientWidth, h = this.container.clientHeight;
      if (!w || !h) return;
      this.camera.aspect = w / h; this.camera.updateProjectionMatrix();
      this.renderer.setSize(w, h);
    });
    ro.observe(this.container);
    this._ro = ro;
  }

  projectHotspots() {
    const w = this.container.clientWidth, h = this.container.clientHeight;
    const v = new THREE.Vector3();
    return this.hotspots.map((hs) => {
      v.copy(hs.pos).project(this.camera);
      const behind = v.z > 1;
      return { id: hs.id, x: (v.x * 0.5 + 0.5) * w, y: (-v.y * 0.5 + 0.5) * h, visible: !behind && v.x > -1.05 && v.x < 1.05 && v.y > -1.05 && v.y < 1.05 };
    });
  }

  _tick() {
    if (this._disposed) return;
    const dt = Math.min(this._clock?.getDelta() || 0.016, 0.05);
    const t = this._clock?.elapsedTime || 0;
    // cinematic camera
    if (this._cinematic) {
      const p = clamp((performance.now() - this._cinematic.start) / this._cinematic.duration, 0, 1);
      const pos = this._cinematic.curve.getPoint(easeInOut(p * 0.999));
      const look = this._cinematic.lookCurve.getPoint(easeInOut(p * 0.999));
      this.camera.position.copy(pos);
      this.camera.lookAt(look);
      this._baseTarget = look;
      if (p >= 1) this._cinematic = null;
    } else if (this._baseTarget) {
      if (this._camAnimating) { if (this._explore) this._recaptureSph(); }
      else if (this._explore) this._exploreTick(dt);
      else this.camera.lookAt(this._baseTarget); // locked: hold framed view (only programmatic tweens move it)
    }
    this.moosMixer?.update(dt);
    this.birds?.forEach((b) => {
      b.mixer.update(dt);
      if (b.root && b.root !== b.obj) b.root.position.set(0, 0, 0); // clip root translation would drag bird into the studio
      const a = t * b.speed * 6 + b.phase;
      b.obj.position.set(Math.cos(a) * b.radius - 3, b.height + Math.sin(t * 0.7 + b.phase) * 0.5, Math.sin(a) * b.radius - 3);
      b.obj.rotation.y = -a;
    });
    if (this.dust) { this.dust.position.y = Math.sin(t * 0.13) * 0.03; }
    this.clouds?.forEach((c) => {
      c.sprite.position.x += c.speed * dt;
      if (c.sprite.position.x > 30) c.sprite.position.x = -30;
    });
    this.critters?.forEach((cr) => {
      const a = t * 0.35 + cr.phase;
      cr.g.position.set(cr.cx + Math.sin(a) * 1.4, 0.55 + Math.sin(t * 1.7 + cr.phase) * 0.22, cr.cz + Math.cos(a * 0.8) * 1.1);
      cr.g.rotation.y = -a;
      const flap = Math.sin(t * 14 + cr.phase) * 0.9;
      cr.p1.rotation.z = flap; cr.p2.rotation.z = -flap;
    });
    if (this.steam) {
      const s = 1 + Math.sin(t * 1.6) * 0.12;
      this.steam.scale.set(0.16 * s, 0.34 * s, 1);
      this.steam.position.y = 1.0 + Math.sin(t * 0.9) * 0.015;
    }
    this._glowSprites?.forEach((s, i) => {
      const k = 1 + Math.sin(t * 2.2 + i * 1.3) * 0.12;
      s.material.opacity = 0.55 + Math.sin(t * 2.2 + i) * 0.3;
      s.scale.setScalar((this.hotspots[i]?.id === "coffee" ? 0.3 : 0.55) * k);
    });
    this.renderer.render(this.scene, this.camera);
    this.opts.onFrame?.();
  }

  dispose() {
    this._disposed = true;
    this.renderer?.setAnimationLoop(null);
    this._ro?.disconnect();
    this.renderer?.dispose();
  }
}

function roundRect(c, x, y, w, h, r) {
  c.beginPath();
  c.moveTo(x + r, y);
  c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r);
  c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r);
  c.closePath();
}
