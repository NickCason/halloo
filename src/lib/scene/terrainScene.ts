/**
 * The listening scene: the ground drawn like a relief map (light from the north-west, shadows in
 * blue-violet, contour lines), and the call drawn on it as a moving contour of equal travel time.
 * Ground that answers is inked red once the sound has reached it, and flares when its answer
 * reaches you. Renders only while something moves.
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { PlaceData, ResultData } from '../worker/protocol';

export interface Palette {
  paper: string;
  valley: string;
  shadow: string;
  light: string;
  water: string;
  ink: string;
  blue: string;
  red: string;
  sky: string;
}

export interface ScreenPoint {
  x: number;
  y: number;
  /** In front of the camera and inside the canvas. */
  onScreen: boolean;
}

const VERT = /* glsl */ `
  varying vec3 vPos;
  varying vec3 vNormal;
  varying vec2 vUv;
  void main() {
    vPos = position;
    vNormal = normal;
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const FRAG = /* glsl */ `
  uniform vec3 uLight;
  uniform float uTime;
  uniform float uC;
  uniform vec3 uListener;
  uniform sampler2D uGlow;
  uniform sampler2D uVis;
  uniform float uHasResult;
  uniform vec3 cPaper;
  uniform vec3 cValley;
  uniform vec3 cShadow;
  uniform vec3 cInk;
  uniform vec3 cBlue;
  uniform vec3 cRed;
  uniform vec3 cSky;
  uniform vec3 cLight;
  uniform float uContour;
  uniform float uMinH;
  uniform float uMaxH;
  uniform float uHole;
  uniform float uFogNear;
  uniform float uFogFar;
  uniform float uDark;
  uniform float uGroundZ;
  uniform sampler2D uWater;
  uniform vec3 cWater;
  varying vec3 vPos;
  varying vec3 vNormal;
  varying vec2 vUv;

  float lineAA(float x, float width) {
    float w = fwidth(x) * width;
    return 1.0 - smoothstep(0.0, max(w, 1e-5), abs(fract(x - 0.5) - 0.5));
  }

  void main() {
    if (uHole > 0.0 && max(abs(vPos.x), abs(vPos.z)) < uHole) discard;
    vec3 n = normalize(vNormal);
    float lit = dot(n, uLight);
    float h = clamp((vPos.y - uMinH) / max(1.0, uMaxH - uMinH), 0.0, 1.0);
    float steep = 1.0 - n.y;
    // hypsometric tint: sage lowlands, grey-green slopes, pale heights; steep faces read as rock
    vec3 base = mix(cValley, cPaper, smoothstep(0.05, 0.9, h));
    base = mix(base, mix(cPaper, cShadow, 0.18), smoothstep(0.35, 0.75, steep) * 0.45);
    // Imhof relief: lights warm, shadows cool blue-violet, flat ground calm
    float shade = clamp(0.6 + 0.85 * (lit - 0.55), 0.0, 1.0);
    vec3 warmLight = mix(base, cLight, 0.45);
    vec3 coolShadow = mix(base, cShadow, 0.7);
    vec3 col = mix(coolShadow, warmLight, smoothstep(0.0, 1.0, shade));
    // water, as on the map
    float wet = texture2D(uWater, vUv).r;
    col = mix(col, mix(cWater, cLight, 0.25 * smoothstep(0.0, 1.0, shade)), wet * 0.85);
    // contours on true elevation (offset so flat water at a round height is never on a line),
    // with every fifth one stronger
    float hc = (vPos.y + uGroundZ + 0.5) / uContour;
    float c1 = lineAA(hc, 0.9);
    float c5 = lineAA(hc / 5.0, 1.2);
    col = mix(col, cInk, (c1 * 0.09 + c5 * 0.2) * (1.0 - wet));
    // ground your call cannot reach is drawn paler
    float vis = texture2D(uVis, vUv).r;
    col = mix(col, cPaper, (1.0 - vis) * 0.2 * uHasResult);

    float d = distance(vPos, uListener);
    if (uTime >= 0.0) {
      float front = uC * uTime;
      // the wavefront: one crisp line of equal travel time, with a short blue wake behind it
      float wd = max(fwidth(d) * 1.6, 1.5);
      float line = 1.0 - smoothstep(0.0, wd, abs(d - front));
      float behind = front - d;
      float wake = step(0.0, behind) * exp(-behind / (uC * 0.6)) * 0.22;
      col = mix(col, cBlue, clamp(line * 0.95 + wake, 0.0, 1.0));
      // answering ground: inked once reached, flaring as its answer reaches you
      float g = texture2D(uGlow, vUv).r;
      g = smoothstep(0.35, 0.92, g);
      float reached = step(d, front);
      float since = uTime - 2.0 * d / uC;
      float heard = smoothstep(-0.05, 0.1, since) * (1.0 - smoothstep(0.1, 1.5, since));
      col = mix(col, cRed, clamp(g * (reached * 0.5 + heard * 0.5), 0.0, 0.92));
    } else if (uHasResult > 0.5) {
      // at rest, show where the answers come from, quietly
      float g = smoothstep(0.62, 0.98, texture2D(uGlow, vUv).r);
      col = mix(col, cRed, g * 0.3);
    }
    // aerial perspective: far ground fades toward the sky
    float fog = smoothstep(uFogNear, uFogFar, distance(vPos, cameraPosition));
    col = mix(col, cSky, fog * 0.75);
    gl_FragColor = vec4(col, 1.0);
  }
`;

const BLOCK_FRAG = /* glsl */ `
  uniform vec3 uLight;
  uniform float uTime;
  uniform float uC;
  uniform vec3 uListener;
  uniform sampler2D uGlow;
  uniform vec4 uGrid; // ci, cj, cell, nx
  uniform float uNy;
  uniform vec3 cPaper;
  uniform vec3 cShadow;
  uniform vec3 cInk;
  uniform vec3 cBlue;
  uniform vec3 cRed;
  uniform vec3 cSky;
  uniform vec3 cLight;
  uniform float uFogNear;
  uniform float uFogFar;
  varying vec3 vPos;
  varying vec3 vNormal;
  varying vec2 vUv;
  void main() {
    vec3 n = normalize(vNormal);
    float lit = dot(n, uLight);
    float roof = step(0.5, n.y);
    vec3 base = mix(mix(cPaper, cShadow, 0.12), cPaper, roof);
    float shade = clamp(0.62 + 0.8 * (lit - 0.4), 0.0, 1.0);
    vec3 col = mix(mix(base, cShadow, 0.55), mix(base, cLight, 0.4), shade);
    // storeys: faint lines every 3.5 m on walls
    float st = vPos.y / 3.5;
    float sl = 1.0 - smoothstep(0.0, fwidth(st) * 1.2, abs(fract(st - 0.5) - 0.5));
    col = mix(col, cInk, sl * 0.08 * (1.0 - roof));
    // the answer map of the fine grid, read at this wall's foot
    vec2 g = vec2(uGrid.x + vPos.x / uGrid.z, uGrid.y + vPos.z / uGrid.z);
    vec2 uv = vec2((g.x + 0.5) / uGrid.w, (g.y + 0.5) / uNy);
    float d = distance(vPos, uListener);
    if (uTime >= 0.0) {
      float front = uC * uTime;
      float wd = max(fwidth(d) * 1.6, 0.8);
      float line = 1.0 - smoothstep(0.0, wd, abs(d - front));
      float behind = front - d;
      float wake = step(0.0, behind) * exp(-behind / (uC * 0.6)) * 0.22;
      col = mix(col, cBlue, clamp(line * 0.95 + wake, 0.0, 1.0));
      float gl = smoothstep(0.35, 0.92, texture2D(uGlow, uv).r) * (1.0 - roof);
      float reached = step(d, front);
      float since = uTime - 2.0 * d / uC;
      float heard = smoothstep(-0.05, 0.1, since) * (1.0 - smoothstep(0.1, 1.5, since));
      col = mix(col, cRed, clamp(gl * (reached * 0.5 + heard * 0.5), 0.0, 0.92));
    } else {
      float gl = smoothstep(0.45, 0.95, texture2D(uGlow, uv).r) * (1.0 - roof);
      col = mix(col, cRed, gl * 0.4);
    }
    float fog = smoothstep(uFogNear, uFogFar, distance(vPos, cameraPosition));
    col = mix(col, cSky, fog * 0.75);
    gl_FragColor = vec4(col, 1.0);
  }
`;

function color(hex: string) {
  return new THREE.Color(hex);
}

interface Built {
  mesh: THREE.Mesh;
  glow: THREE.DataTexture;
  vis: THREE.DataTexture;
  water: THREE.DataTexture;
  uniforms: Record<string, THREE.IUniform>;
  reach: number;
}

export class TerrainScene {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  readonly controls: OrbitControls;
  private parts: Built[] = [];
  private blocks: THREE.Mesh | null = null;
  private place: PlaceData | null = null;
  private listenerY = 1.7;
  private marker: THREE.Group;
  private echoLines: THREE.Group;
  private time = -1;
  private raf = 0;
  private needs = true;
  private animating = false;
  private disposed = false;
  private resizeObs: ResizeObserver;
  private palette: Palette;
  onFrame: (() => void) | null = null;
  onTap: ((east: number, north: number) => void) | null = null;
  private down: { x: number; y: number; t: number } | null = null;

  constructor(private canvas: HTMLCanvasElement, palette: Palette) {
    this.palette = palette;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.camera = new THREE.PerspectiveCamera(46, 1, 5, 60000);
    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.maxPolarAngle = Math.PI * 0.47;
    this.controls.minDistance = 40;
    this.controls.maxDistance = 16000;
    this.controls.zoomToCursor = true;
    this.controls.addEventListener('change', () => this.invalidate());
    this.scene.background = color(palette.sky);
    this.marker = this.makeMarker();
    this.marker.visible = false;
    this.scene.add(this.marker);
    this.echoLines = new THREE.Group();
    this.scene.add(this.echoLines);
    this.resizeObs = new ResizeObserver(() => this.resize());
    this.resizeObs.observe(canvas);
    canvas.addEventListener('pointerdown', this.onDown);
    canvas.addEventListener('pointerup', this.onUp);
    this.resize();
    this.loop();
  }

  private onDown = (e: PointerEvent) => {
    this.down = { x: e.clientX, y: e.clientY, t: performance.now() };
  };

  private onUp = (e: PointerEvent) => {
    const d = this.down;
    this.down = null;
    if (!d || !this.onTap) return;
    if (Math.hypot(e.clientX - d.x, e.clientY - d.y) > 6 || performance.now() - d.t > 450) return;
    const hit = this.pick(e.clientX, e.clientY);
    if (hit) this.onTap(hit.east, hit.north);
  };

  setPalette(p: Palette) {
    this.palette = p;
    this.scene.background = color(p.sky);
    for (const b of this.parts) this.applyPalette(b.uniforms);
    ((this.marker.children[0] as THREE.Mesh).material as THREE.MeshBasicMaterial).color = color(p.ink);
    ((this.marker.children[1] as THREE.Mesh).material as THREE.MeshBasicMaterial).color = color(p.red);
    ((this.marker.children[2] as THREE.Mesh).material as THREE.MeshBasicMaterial).color = color(p.ink);
    this.invalidate();
  }

  private applyPalette(u: Record<string, THREE.IUniform>) {
    const p = this.palette;
    u.uDark.value = new THREE.Color(p.paper).getHSL({ h: 0, s: 0, l: 0 }).l < 0.4 ? 1 : 0;
    u.cPaper.value = color(p.paper);
    u.cValley.value = color(p.valley);
    u.cShadow.value = color(p.shadow);
    u.cInk.value = color(p.ink);
    u.cBlue.value = color(p.blue);
    u.cRed.value = color(p.red);
    u.cSky.value = color(p.sky);
    u.cLight.value = color(p.light);
    if (u.cWater) u.cWater.value = color(p.water);
  }

  private makeMarker(): THREE.Group {
    // a surveyor's staff with a red pennant, like the stake on the map
    const g = new THREE.Group();
    const staff = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.35, 1, 8), new THREE.MeshBasicMaterial({ color: color(this.palette.ink) }));
    staff.position.y = 0.5;
    g.add(staff);
    const flag = new THREE.Mesh(
      new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, 1, 0), new THREE.Vector3(4.2, 0.9, 0), new THREE.Vector3(0, 0.8, 0)]),
      new THREE.MeshBasicMaterial({ color: color(this.palette.red), side: THREE.DoubleSide }),
    );
    g.add(flag);
    const foot = new THREE.Mesh(new THREE.RingGeometry(2.2, 3, 40), new THREE.MeshBasicMaterial({ color: color(this.palette.ink), transparent: true, opacity: 0.55, side: THREE.DoubleSide }));
    foot.rotation.x = -Math.PI / 2;
    foot.position.y = 0.02;
    g.add(foot);
    // like a pin on a map, you stay visible even behind a building or a ridge
    g.traverse((o) => {
      const m = (o as THREE.Mesh).material as THREE.Material | undefined;
      if (m) {
        m.depthTest = false;
        m.transparent = true;
      }
      o.renderOrder = 10;
    });
    return g;
  }

  setPlace(place: PlaceData) {
    this.place = place;
    for (const p of this.parts) {
      this.scene.remove(p.mesh);
      p.mesh.geometry.dispose();
      (p.mesh.material as THREE.Material).dispose();
      p.glow.dispose();
      p.vis.dispose();
      p.water.dispose();
    }
    this.parts = [];
    let minH = Infinity;
    let maxH = -Infinity;
    for (const l of place.levels) {
      for (let i = 0; i < l.grid.z.length; i += 7) {
        const v = l.grid.z[i] - place.groundZ;
        if (v < minH) minH = v;
        if (v > maxH) maxH = v;
      }
    }
    const relief = maxH - minH;
    const contour = relief > 1500 ? 100 : relief > 600 ? 50 : relief > 200 ? 20 : relief > 60 ? 10 : 5;
    const near = place.levels[0];
    const nearReach = Math.min(near.grid.ci, near.grid.nx - 1 - near.grid.ci, near.grid.cj, near.grid.ny - 1 - near.grid.cj) * near.grid.cell;
    place.levels.forEach((lv, idx) => {
      const isFar = idx === place.levels.length - 1 && place.levels.length > 1;
      const maxSide = isFar ? 520 : 640;
      // in cities the ground is drawn bare and the buildings as blocks on top
      const grid = idx === 0 && place.groundOnly ? { ...lv.grid, z: place.groundOnly } : lv.grid;
      const b = this.buildMesh(grid, place.groundZ, maxSide, isFar ? nearReach - 2 * near.grid.cell : 0, { minH, maxH, contour });
      if (isFar) {
        (b.mesh.material as THREE.ShaderMaterial).polygonOffset = true;
        (b.mesh.material as THREE.ShaderMaterial).polygonOffsetFactor = 2;
        (b.mesh.material as THREE.ShaderMaterial).polygonOffsetUnits = 2;
      }
      this.parts.push(b);
      this.scene.add(b.mesh);
    });
    if (this.blocks) {
      this.scene.remove(this.blocks);
      this.blocks.geometry.dispose();
      (this.blocks.material as THREE.Material).dispose();
      this.blocks = null;
    }
    if (place.blocks.length) this.blocks = this.buildBlocks(place);
    if (this.blocks) this.scene.add(this.blocks);
    this.listenerY = 1.7;
    this.marker.position.set(0, 0, 0);
    this.marker.scale.set(1, 1, 1);
    this.marker.visible = true;
    this.clearEchoes();
    this.invalidate();
  }

  private buildBlocks(place: PlaceData): THREE.Mesh | null {
    const pos: number[] = [];
    const nor: number[] = [];
    const gz = place.groundZ;
    for (const b of place.blocks) {
      const r = b.ring;
      const n = r.length / 2;
      if (n < 3) continue;
      // orientation: walls face outward
      let area = 0;
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        area += r[i * 2] * r[j * 2 + 1] - r[j * 2] * r[i * 2 + 1];
      }
      const ccw = area > 0; // in east/north coordinates
      const y0 = b.base - gz - 1.5;
      const y1 = b.top - gz;
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        const ax = r[i * 2];
        const az = -r[i * 2 + 1];
        const bx = r[j * 2];
        const bz = -r[j * 2 + 1];
        let nx = bz - az;
        let nz = -(bx - ax);
        const len = Math.hypot(nx, nz) || 1;
        nx /= len;
        nz /= len;
        if (!ccw) {
          nx = -nx;
          nz = -nz;
        }
        const quad = [ax, y0, az, bx, y0, bz, bx, y1, bz, ax, y0, az, bx, y1, bz, ax, y1, az];
        pos.push(...quad);
        for (let k = 0; k < 6; k++) nor.push(nx, 0, nz);
      }
      // roof
      const contour = [];
      for (let i = 0; i < n; i++) contour.push(new THREE.Vector2(r[i * 2], r[i * 2 + 1]));
      const tris = THREE.ShapeUtils.triangulateShape(contour, []);
      for (const t of tris) {
        for (const k of t) {
          pos.push(contour[k].x, y1, -contour[k].y);
          nor.push(0, 1, 0);
        }
      }
    }
    if (!pos.length) return null;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array((pos.length / 3) * 2), 2));
    const near = this.parts[0];
    const g = place.levels[0].grid;
    const uniforms: Record<string, THREE.IUniform> = {
      uLight: near.uniforms.uLight,
      uTime: near.uniforms.uTime,
      uC: near.uniforms.uC,
      uListener: near.uniforms.uListener,
      uGlow: { value: near.glow },
      uGrid: { value: new THREE.Vector4(g.ci, g.cj, g.cell, g.nx) },
      uNy: { value: g.ny },
      cPaper: near.uniforms.cPaper,
      cShadow: near.uniforms.cShadow,
      cInk: near.uniforms.cInk,
      cBlue: near.uniforms.cBlue,
      cRed: near.uniforms.cRed,
      cSky: near.uniforms.cSky,
      cLight: near.uniforms.cLight,
      uFogNear: near.uniforms.uFogNear,
      uFogFar: near.uniforms.uFogFar,
    };
    const mat = new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: BLOCK_FRAG, uniforms, side: THREE.DoubleSide });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.frustumCulled = false;
    return mesh;
  }

  private buildMesh(grid: PlaceData['levels'][0]['grid'], groundZ: number, maxSide: number, hole: number, h: { minH: number; maxH: number; contour: number }): Built {
    const step = Math.max(1, Math.ceil(Math.max(grid.nx, grid.ny) / maxSide));
    const nx = Math.floor((grid.nx - 1) / step) + 1;
    const ny = Math.floor((grid.ny - 1) / step) + 1;
    const pos = new Float32Array(nx * ny * 3);
    const nor = new Float32Array(nx * ny * 3);
    const uv = new Float32Array(nx * ny * 2);
    const Z = (i: number, j: number) => grid.z[Math.min(grid.ny - 1, Math.max(0, j)) * grid.nx + Math.min(grid.nx - 1, Math.max(0, i))];
    for (let jj = 0; jj < ny; jj++) {
      const j = jj * step;
      for (let ii = 0; ii < nx; ii++) {
        const i = ii * step;
        const k = jj * nx + ii;
        pos[k * 3] = (i - grid.ci) * grid.cell;
        pos[k * 3 + 1] = Z(i, j) - groundZ;
        pos[k * 3 + 2] = (j - grid.cj) * grid.cell;
        const dx = (Z(i + step, j) - Z(i - step, j)) / (2 * step * grid.cell);
        const dz = (Z(i, j + step) - Z(i, j - step)) / (2 * step * grid.cell);
        const len = Math.hypot(dx, 1, dz);
        nor[k * 3] = -dx / len;
        nor[k * 3 + 1] = 1 / len;
        nor[k * 3 + 2] = -dz / len;
        uv[k * 2] = (i + 0.5) / grid.nx;
        uv[k * 2 + 1] = (j + 0.5) / grid.ny;
      }
    }
    const idx = new Uint32Array((nx - 1) * (ny - 1) * 6);
    let o = 0;
    for (let jj = 0; jj < ny - 1; jj++) {
      for (let ii = 0; ii < nx - 1; ii++) {
        const a = jj * nx + ii;
        idx[o++] = a;
        idx[o++] = a + nx;
        idx[o++] = a + 1;
        idx[o++] = a + 1;
        idx[o++] = a + nx;
        idx[o++] = a + nx + 1;
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geo.setIndex(new THREE.BufferAttribute(idx, 1));
    geo.computeBoundingSphere();
    const empty = new Uint8Array(grid.nx * grid.ny);
    const glow = new THREE.DataTexture(empty, grid.nx, grid.ny, THREE.RedFormat, THREE.UnsignedByteType);
    glow.magFilter = THREE.LinearFilter;
    glow.minFilter = THREE.LinearFilter;
    glow.needsUpdate = true;
    const vis = new THREE.DataTexture(new Uint8Array(grid.nx * grid.ny).fill(255), grid.nx, grid.ny, THREE.RedFormat, THREE.UnsignedByteType);
    vis.magFilter = THREE.LinearFilter;
    vis.minFilter = THREE.LinearFilter;
    vis.needsUpdate = true;
    const wet = new Uint8Array(grid.nx * grid.ny);
    for (let k = 0; k < wet.length; k++) wet[k] = grid.mat[k] === 5 ? 255 : 0; // 5 = water
    const water = new THREE.DataTexture(wet, grid.nx, grid.ny, THREE.RedFormat, THREE.UnsignedByteType);
    water.magFilter = THREE.LinearFilter;
    water.minFilter = THREE.LinearFilter;
    water.needsUpdate = true;
    const light = new THREE.Vector3(-0.542, 0.643, -0.542).normalize();
    const uniforms: Record<string, THREE.IUniform> = {
      uLight: { value: light },
      uTime: { value: -1 },
      uC: { value: 343 },
      uListener: { value: new THREE.Vector3(0, 1.7, 0) },
      uGlow: { value: glow },
      uVis: { value: vis },
      uHasResult: { value: 0 },
      cPaper: { value: new THREE.Color() },
      cValley: { value: new THREE.Color() },
      cShadow: { value: new THREE.Color() },
      cInk: { value: new THREE.Color() },
      cBlue: { value: new THREE.Color() },
      cRed: { value: new THREE.Color() },
      cSky: { value: new THREE.Color() },
      cLight: { value: new THREE.Color() },
      uContour: { value: h.contour },
      uMinH: { value: h.minH },
      uMaxH: { value: h.maxH },
      uHole: { value: hole },
      uFogNear: { value: 2500 },
      uFogFar: { value: 14000 },
      uDark: { value: 0 },
      uGroundZ: { value: groundZ },
      uWater: { value: water },
      cWater: { value: new THREE.Color() },
    };
    this.applyPalette(uniforms);
    const mat = new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: FRAG, uniforms });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.frustumCulled = false;
    const reach = Math.min(grid.ci, grid.nx - 1 - grid.ci, grid.cj, grid.ny - 1 - grid.cj) * grid.cell;
    return { mesh, glow, vis, water, uniforms, reach };
  }

  setResult(r: ResultData | null, listenerY: number) {
    this.listenerY = listenerY;
    this.parts.forEach((p, i) => {
      if (r && r.glow[i]) {
        p.glow.image.data = r.glow[i];
        p.glow.needsUpdate = true;
        const v = new Uint8Array(r.visible[i].length);
        for (let k = 0; k < v.length; k++) v[k] = r.visible[i][k] ? 255 : 0;
        p.vis.image.data = v;
        p.vis.needsUpdate = true;
        p.uniforms.uC.value = r.c;
        p.uniforms.uHasResult.value = 1;
      } else {
        p.uniforms.uHasResult.value = 0;
      }
      (p.uniforms.uListener.value as THREE.Vector3).set(0, listenerY, 0);
    });
    this.marker.position.set(0, 0, 0);
    this.invalidate();
  }

  /** Seconds since the call began, or -1 for rest. */
  setTime(t: number) {
    this.time = t;
    for (const p of this.parts) p.uniforms.uTime.value = t;
    this.updateEchoLines();
    this.invalidate();
  }

  setAnimating(on: boolean) {
    this.animating = on;
    if (on) this.invalidate();
  }

  private echoes: { t: number; east: number; north: number; up: number }[] = [];
  showEchoes(evs: { t: number; east: number; north: number; up: number }[]) {
    this.echoes = evs;
    this.clearEchoes();
    const groundZ = this.place?.groundZ ?? 0;
    for (const e of evs) {
      const geo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, this.listenerY, 0), new THREE.Vector3(e.east, e.up - groundZ, -e.north)]);
      const line = new THREE.Line(geo, new THREE.LineBasicMaterial({ color: color(this.palette.red), transparent: true, opacity: 0 }));
      this.echoLines.add(line);
    }
    this.updateEchoLines();
  }

  private clearEchoes() {
    for (const c of [...this.echoLines.children]) {
      this.echoLines.remove(c);
      (c as THREE.Line).geometry.dispose();
    }
  }

  private updateEchoLines() {
    this.echoLines.children.forEach((c, i) => {
      const e = this.echoes[i];
      const m = (c as THREE.Line).material as THREE.LineBasicMaterial;
      if (!e || this.time < 0) {
        m.opacity = 0;
        return;
      }
      const since = this.time - e.t;
      m.opacity = since < 0 ? 0 : Math.max(0.15, 0.9 - since * 0.5);
    });
  }

  /** Where a ground point (local metres) lands on screen. */
  project(east: number, north: number, up: number): ScreenPoint {
    const groundZ = this.place?.groundZ ?? 0;
    const v = new THREE.Vector3(east, up - groundZ, -north).project(this.camera);
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    const x = ((v.x + 1) / 2) * w;
    const y = ((1 - v.y) / 2) * h;
    return { x, y, onScreen: v.z < 1 && v.z > -1 && x >= 0 && x <= w && y >= 0 && y <= h };
  }

  private insetTop = 0;
  private insetBottom = 0;
  /** Keep the spot centred in the part of the canvas not covered by the bars. */
  setInsets(top: number, bottom: number) {
    if (Math.abs(top - this.insetTop) < 1 && Math.abs(bottom - this.insetBottom) < 1) return;
    this.insetTop = top;
    this.insetBottom = bottom;
    this.applyInsets();
  }
  private applyInsets() {
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    if (!w || !h) return;
    const shift = (this.insetBottom - this.insetTop) / 2;
    this.camera.setViewOffset(w, h, 0, shift, w, h);
    this.camera.updateProjectionMatrix();
    this.invalidate();
  }

  /** Frame the spot, looking toward a compass bearing (degrees), from a distance in metres. */
  frame(bearingDeg: number, distance: number, instant = false, pitchDeg = 21) {
    const b = (bearingDeg * Math.PI) / 180;
    // orbit around you: camera behind and above, looking over your shoulder
    const target = new THREE.Vector3(0, this.listenerY, 0);
    const back = new THREE.Vector3(-Math.sin(b), 0, Math.cos(b));
    const pitch = (pitchDeg * Math.PI) / 180;
    const pos = target.clone().add(back.multiplyScalar(distance * Math.cos(pitch))).add(new THREE.Vector3(0, distance * Math.sin(pitch), 0));
    // never inside a hill: rise until the camera clears the ground under it and between it and you
    const under = this.groundAt(pos.x, -pos.z);
    if (under !== null && pos.y < under + 80) pos.y = under + 80;
    for (let k = 0; k < 12; k++) {
      const hi = this.highestBetween(pos, target);
      const mid = (pos.y + target.y) / 2;
      if (hi < mid - 10) break;
      pos.y += Math.max(60, distance * 0.08);
    }
    if (instant) {
      this.camera.position.copy(pos);
      this.controls.target.copy(target);
      this.controls.update();
      this.invalidate();
      return;
    }
    const p0 = this.camera.position.clone();
    const t0 = this.controls.target.clone();
    const start = performance.now();
    const dur = 1400;
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const tick = () => {
      if (this.disposed) return;
      const k = reduce ? 1 : Math.min(1, (performance.now() - start) / dur);
      const e = k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
      this.camera.position.lerpVectors(p0, pos, e);
      this.controls.target.lerpVectors(t0, target, e);
      this.controls.update();
      this.invalidate();
      if (k < 1) requestAnimationFrame(tick);
    };
    tick();
  }

  /** Ground height (relative to your ground) under a local point, or null outside the map. */
  groundAt(east: number, north: number): number | null {
    if (!this.place) return null;
    for (const l of this.place.levels) {
      const g = l.grid;
      const fi = g.ci + east / g.cell;
      const fj = g.cj - north / g.cell;
      if (fi < 0 || fj < 0 || fi > g.nx - 2 || fj > g.ny - 2) continue;
      const i0 = Math.floor(fi);
      const j0 = Math.floor(fj);
      const tx = fi - i0;
      const ty = fj - j0;
      const k = j0 * g.nx + i0;
      const a = g.z[k];
      const b = g.z[k + 1];
      const c = g.z[k + g.nx];
      const d = g.z[k + g.nx + 1];
      return a + (b - a) * tx + (c - a) * ty + (a - b - c + d) * tx * ty - this.place.groundZ;
    }
    return null;
  }

  /** Highest ground along the way from a to b (sampled), relative to your ground. */
  private highestBetween(a: THREE.Vector3, b: THREE.Vector3): number {
    let hi = -Infinity;
    for (let k = 0; k <= 24; k++) {
      const p = a.clone().lerp(b, k / 24);
      const h = this.groundAt(p.x, -p.z);
      if (h !== null && h > hi) hi = h;
    }
    return hi;
  }

  /** Compass bearing the camera looks along (degrees). */
  get viewBearing(): number {
    const d = new THREE.Vector3();
    this.camera.getWorldDirection(d);
    return ((Math.atan2(d.x, -d.z) * 180) / Math.PI + 360) % 360;
  }

  /** Intersect a screen point with the ground (ray march on the height grids). */
  pick(clientX: number, clientY: number): { east: number; north: number } | null {
    if (!this.place) return null;
    const rect = this.canvas.getBoundingClientRect();
    const ndc = new THREE.Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    const ray = new THREE.Raycaster();
    ray.setFromCamera(ndc, this.camera);
    const o = ray.ray.origin;
    const dir = ray.ray.direction;
    const groundZ = this.place.groundZ;
    const height = (east: number, north: number): number | null => {
      for (const l of this.place!.levels) {
        const g = l.grid;
        const fi = g.ci + east / g.cell;
        const fj = g.cj - north / g.cell;
        if (fi < 1 || fj < 1 || fi > g.nx - 2 || fj > g.ny - 2) continue;
        const i0 = Math.floor(fi);
        const j0 = Math.floor(fj);
        const tx = fi - i0;
        const ty = fj - j0;
        const k = j0 * g.nx + i0;
        const a = g.z[k];
        const b = g.z[k + 1];
        const c = g.z[k + g.nx];
        const d = g.z[k + g.nx + 1];
        return a + (b - a) * tx + (c - a) * ty + (a - b - c + d) * tx * ty - groundZ;
      }
      return null;
    };
    let t = 0;
    let prev = Infinity;
    for (let i = 0; i < 4000; i++) {
      const p = o.clone().addScaledVector(dir, t);
      const h = height(p.x, -p.z);
      if (h === null) {
        if (t > 2000) return null;
      } else {
        const above = p.y - h;
        if (above <= 0) {
          // refine between the last two steps
          const back = Math.max(0, t - prev);
          let lo = t - back;
          let hi = t;
          for (let k = 0; k < 20; k++) {
            const mid = (lo + hi) / 2;
            const q = o.clone().addScaledVector(dir, mid);
            const hq = height(q.x, -q.z);
            if (hq !== null && q.y - hq <= 0) hi = mid;
            else lo = mid;
          }
          const q = o.clone().addScaledVector(dir, hi);
          return { east: q.x, north: -q.z };
        }
      }
      const stepLen = Math.max(2, Math.min(60, t * 0.01));
      prev = stepLen;
      t += stepLen;
    }
    return null;
  }

  private resize() {
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.applyInsets();
    this.invalidate();
  }

  invalidate() {
    this.needs = true;
  }

  private loop = () => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.loop);
    const moving = this.controls.update();
    const under = this.groundAt(this.camera.position.x, -this.camera.position.z);
    if (under !== null && this.camera.position.y < under + 12) {
      this.camera.position.y = under + 12;
      this.needs = true;
    }
    if (this.needs || this.animating || moving) {
      this.needs = false;
      // the marker keeps a readable size at any distance
      const dist = this.camera.position.distanceTo(this.marker.position);
      const s = Math.max(1, dist / 260);
      this.marker.scale.set(s, Math.max(this.listenerY * 1.2, s * 16), s);
      this.renderer.render(this.scene, this.camera);
      this.onFrame?.();
    }
  };

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.resizeObs.disconnect();
    this.canvas.removeEventListener('pointerdown', this.onDown);
    this.canvas.removeEventListener('pointerup', this.onUp);
    this.controls.dispose();
    for (const p of this.parts) {
      p.mesh.geometry.dispose();
      (p.mesh.material as THREE.Material).dispose();
      p.glow.dispose();
      p.vis.dispose();
      p.water.dispose();
    }
    if (this.blocks) {
      this.blocks.geometry.dispose();
      (this.blocks.material as THREE.Material).dispose();
    }
    this.clearEchoes();
    this.renderer.dispose();
  }
}
