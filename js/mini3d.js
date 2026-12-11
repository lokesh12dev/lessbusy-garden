// Product-panel 3D preview: clones the selected garment from studio.glb into its
// own small renderer, auto-rotates ("Drag to play"), supports drag + arrow keys.
import * as THREE from "three";

export class Mini3D {
  constructor(container) {
    this.container = container;
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    container.appendChild(this.renderer.domElement);
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(38, 1, 0.1, 50);
    this.group = new THREE.Group();
    this.scene.add(this.group);
    const key = new THREE.DirectionalLight(0xffffff, 2.2); key.position.set(2, 3, 4);
    const fill = new THREE.DirectionalLight(0xdfeaf5, 0.8); fill.position.set(-3, 1, -2);
    const amb = new THREE.AmbientLight(0xfff4e0, 0.9);
    this.scene.add(key, fill, amb);
    this.rotationY = -0.5;
    this._dragging = false; this._lastX = 0; this._seen = false;
    this._bind();
    this._resize();
    new ResizeObserver(() => this._resize()).observe(container);
    this.renderer.setAnimationLoop(() => this._tick());
  }
  _resize() {
    const w = this.container.clientWidth || 300, h = this.container.clientHeight || 300;
    this.camera.aspect = w / h; this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  }
  _bind() {
    const el = this.renderer.domElement;
    el.style.touchAction = "none"; el.style.cursor = "grab";
    el.addEventListener("pointerdown", (e) => { this._dragging = true; this._lastX = e.clientX; this._seen = true; try { el.setPointerCapture(e.pointerId); } catch {} el.style.cursor = "grabbing"; });
    el.addEventListener("pointermove", (e) => {
      if (!this._dragging) return;
      this.rotationY += (e.clientX - this._lastX) * 0.012;
      this._lastX = e.clientX;
      this.onSpin?.();
    });
    const end = () => { this._dragging = false; el.style.cursor = "grab"; };
    el.addEventListener("pointerup", end); el.addEventListener("pointercancel", end);
    el.addEventListener("keydown", (e) => {
      if (e.key === "ArrowLeft") { this.rotationY -= 0.25; e.preventDefault(); }
      if (e.key === "ArrowRight") { this.rotationY += 0.25; e.preventDefault(); }
    });
    el.tabIndex = 0;
  }
  setGarment(obj) {
    while (this.group.children.length) this.group.remove(this.group.children[0]);
    if (!obj) return;
    this.group.rotation.y = 0; // centre must be computed unrotated, else garments orbit off-frame
    this.group.add(obj);
    // Two-pass centring: freshly cloned GLB nodes have stale matrixWorld on first pass.
    this.group.updateMatrixWorld(true);
    let box = new THREE.Box3().setFromObject(obj);
    obj.position.sub(box.getCenter(new THREE.Vector3()));
    this.group.updateMatrixWorld(true);
    box = new THREE.Box3().setFromObject(obj);
    obj.position.sub(box.getCenter(new THREE.Vector3()));
    this.group.updateMatrixWorld(true);
    box = new THREE.Box3().setFromObject(obj);
    const size = box.getSize(new THREE.Vector3());
    const frameH = size.y || Math.max(size.x, size.z) || 1;
    this.camera.position.set(0, 0.02, (frameH * 0.78) / Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2)));
    const shadow = new THREE.Mesh(new THREE.CircleGeometry(frameH * 0.42, 24),
      new THREE.MeshBasicMaterial({ color: 0x1b3327, transparent: true, opacity: 0.16, depthWrite: false }));
    shadow.rotation.x = -Math.PI / 2;
    shadow.scale.y = 0.55;
    shadow.position.y = -frameH / 2 + size.y * 0.02;
    shadow.name = "miniShadow";
    this.group.add(shadow);
    this.camera.lookAt(0, 0, 0);
    this.rotationY = -0.5;
  }
  setImage(url) {
    while (this.group.children.length) this.group.remove(this.group.children[0]);
    const tex = new THREE.TextureLoader().load(url, (loaded) => {
      const img = loaded.image;
      if (img && img.width && img.height) plane.scale.x = Math.min(1, img.width / img.height);
    });
    tex.colorSpace = THREE.SRGBColorSpace;
    const mat = new THREE.MeshStandardMaterial({ map: tex, transparent: true, roughness: 0.9, side: THREE.DoubleSide });
    const plane = new THREE.Mesh(new THREE.PlaneGeometry(0.85, 0.85), mat);
    this.group.add(plane);
    this.camera.position.set(0, 0.05, 1.35);
    this.camera.lookAt(0, 0, 0);
    this.rotationY = -0.35;
  }
  spinBy(dt) { if (!this._dragging) this.rotationY += dt * 0.55; }
  _tick() {
    if (this.container.offsetParent === null && !this.container.clientWidth) return;
    this.spinBy(0.016);
    this.group.rotation.y = this.rotationY;
    this.group.position.y = Math.sin(performance.now() * 0.0012) * 0.015;
    this.renderer.render(this.scene, this.camera);
  }
  dispose() { this.renderer.dispose(); this.renderer.setAnimationLoop(null); }
}
