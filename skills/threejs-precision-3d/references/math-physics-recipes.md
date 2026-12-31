# Three.js High-Precision Math & Physics Geometry Recipes

## 1. Exact Involute Spur Gear (`THREE.Shape` + `ExtrudeGeometry`)

```js
import * as THREE from 'three';

export function createInvoluteGear({
  module = 0.01,        // meters per tooth
  teeth = 24,
  pressureAngleDeg = 20,
  thickness = 0.02,
  boreRadius = 0.035,
  bevel = 0.0012,
  stepsPerFlank = 8,
} = {}) {
  const alpha = THREE.MathUtils.degToRad(pressureAngleDeg);
  const rp = (module * teeth) / 2;           // pitch radius
  const rb = rp * Math.cos(alpha);           // base radius
  const ra = rp + module;                    // addendum (tip) radius
  const rf = Math.max(boreRadius * 1.25, rp - 1.25 * module); // dedendum (root)
  const invAlpha = Math.tan(alpha) - alpha;
  const halfToothPitchAngle = Math.PI / (2 * teeth);
  const halfToothBaseAngle = halfToothPitchAngle + invAlpha;

  const tMax = Math.sqrt(Math.max(0, (ra / rb) ** 2 - 1));
  const tMin = rf > rb ? Math.sqrt((rf / rb) ** 2 - 1) : 0;

  const shape = new THREE.Shape();
  for (let i = 0; i < teeth; i++) {
    const centerAngle = (i * 2 * Math.PI) / teeth;
    const rightPts = [];
    const leftPts = [];
    for (let s = 0; s <= stepsPerFlank; s++) {
      const t = tMin + ((tMax - tMin) * s) / stepsPerFlank;
      const r = rb * Math.sqrt(1 + t * t);
      const phi = t - Math.atan(t);
      const aR = centerAngle - halfToothBaseAngle + phi;
      const aL = centerAngle + halfToothBaseAngle - phi;
      rightPts.push([r * Math.cos(aR), r * Math.sin(aR)]);
      leftPts.push([r * Math.cos(aL), r * Math.sin(aL)]);
    }
    const rootStartAngle = centerAngle - Math.PI / teeth;
    const rx0 = rf * Math.cos(rootStartAngle);
    const ry0 = rf * Math.sin(rootStartAngle);
    if (i === 0) shape.moveTo(rx0, ry0);
    else shape.lineTo(rx0, ry0);

    for (const [x, y] of rightPts) shape.lineTo(x, y);
    for (let k = leftPts.length - 1; k >= 0; k--) shape.lineTo(leftPts[k][0], leftPts[k][1]);
  }
  shape.closePath();

  if (boreRadius > 0) {
    const bore = new THREE.Path();
    bore.absarc(0, 0, boreRadius, 0, Math.PI * 2, true);
    shape.holes.push(bore);
  }

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: thickness,
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 3,
    curveSegments: 24,
  });
  geo.center();
  return geo;
}
```

## 2. Exact NACA 4-Digit Airfoil Loft (`BufferGeometry`)

```js
export function sampleNaca4(code = '2412', chord = 1.0, samples = 48) {
  const m = parseInt(code[0], 10) / 100;
  const p = parseInt(code[1], 10) / 10;
  const t = parseInt(code.slice(2), 10) / 100;
  const upper = [];
  const lower = [];
  for (let i = 0; i <= samples; i++) {
    const beta = (i / samples) * Math.PI;
    const x = 0.5 * (1 - Math.cos(beta)); // cosine spacing for sharp leading edge
    const yt = 5 * t * (0.2969 * Math.sqrt(x) - 0.1260 * x - 0.3516 * x ** 2 + 0.2843 * x ** 3 - 0.1036 * x ** 4);
    let yc = 0, dyc = 0;
    if (m > 0 && p > 0) {
      if (x < p) {
        yc = (m / (p * p)) * (2 * p * x - x * x);
        dyc = ((2 * m) / (p * p)) * (p - x);
      } else {
        yc = (m / ((1 - p) ** 2)) * ((1 - 2 * p) + 2 * p * x - x * x);
        dyc = ((2 * m) / ((1 - p) ** 2)) * (p - x);
      }
    }
    const theta = Math.atan(dyc);
    upper.push([(x - yt * Math.sin(theta)) * chord, (yc + yt * Math.cos(theta)) * chord]);
    lower.push([(x + yt * Math.sin(theta)) * chord, (yc - yt * Math.cos(theta)) * chord]);
  }
  return [...upper.reverse(), ...lower.slice(1)];
}
```

## 3. Physics-Formula Curves: Catenary Cable & Helical Coil Spring

```js
// Exact catenary: y = a * (cosh(x / a) - cosh(halfSpan / a))
export function createCatenaryCurve(span = 4.0, sag = 0.6, segments = 48) {
  const half = span / 2;
  // Newton-Raphson solve for parameter a given sag = a * (cosh(half/a) - 1)
  let a = (span * span) / (8 * Math.max(0.01, sag));
  for (let i = 0; i < 12; i++) {
    const u = half / a;
    const f = a * (Math.cosh(u) - 1) - sag;
    const df = Math.cosh(u) - 1 - u * Math.sinh(u);
    a = Math.max(0.05, a - f / df);
  }
  const y0 = a * Math.cosh(half / a);
  const pts = [];
  for (let i = 0; i <= segments; i++) {
    const x = -half + (span * i) / segments;
    pts.push(new THREE.Vector3(x, a * Math.cosh(x / a) - y0, 0));
  }
  return new THREE.CatmullRomCurve3(pts);
}

// Analytical Helical Coil Spring
export function createHelixSpringGeometry({
  radius = 0.04,
  wireRadius = 0.005,
  coils = 8,
  height = 0.18,
  tubularSegments = 240,
  radialSegments = 16,
} = {}) {
  class HelixCurve extends THREE.Curve {
    getPoint(t) {
      const angle = t * coils * Math.PI * 2;
      return new THREE.Vector3(Math.cos(angle) * radius, (t - 0.5) * height, Math.sin(angle) * radius);
    }
  }
  return new THREE.TubeGeometry(new HelixCurve(), tubularSegments, wireRadius, radialSegments, false);
}
```

## 4. Procedural PBR Micro-Surface `CanvasTexture` (Zero External Assets)

```js
export function createBrushedMetalMaps(size = 512) {
  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = roughCanvas.height = size;
  const ctx = roughCanvas.getContext('2d');
  ctx.fillStyle = '#555555';
  ctx.fillRect(0, 0, size, size);
  for (let y = 0; y < size; y++) {
    const v = 65 + Math.floor(Math.random() * 55);
    ctx.fillStyle = `rgb(${v},${v},${v})`;
    ctx.fillRect(0, y, size, 1);
  }
  const roughnessMap = new THREE.CanvasTexture(roughCanvas);
  roughnessMap.wrapS = roughnessMap.wrapT = THREE.RepeatWrapping;
  roughnessMap.repeat.set(2, 2);
  return { roughnessMap };
}
```

## 5. Self-Contained Studio HTML Boilerplate (with IBL, Camera Presets & 1-Click GLB Export)

```html
<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>Three.js Precision 3D Studio</title>
  <style>
    html, body { margin: 0; height: 100%; overflow: hidden; background: #0b0e14; font-family: system-ui, sans-serif; color: #e2e8f0; }
    #hud { position: fixed; top: 14px; right: 14px; width: 250px; background: rgba(15,23,42,0.78); backdrop-filter: blur(12px);
      border: 1px solid rgba(148,163,184,0.22); border-radius: 12px; padding: 12px; font-size: 12px; }
    #hud button { background: #1e293b; color: #f8fafc; border: 1px solid #334155; border-radius: 6px; padding: 5px 8px; cursor: pointer; font-size: 11px; }
    #hud button:hover { background: #334155; }
    .row { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; }
  </style>
  <script type="importmap">
    {
      "imports": {
        "three": "https://unpkg.com/three@0.170.0/build/three.module.js",
        "three/addons/": "https://unpkg.com/three@0.170.0/examples/jsm/"
      }
    }
  </script>
</head>
<body>
  <div id="hud">
    <div style="font-weight:600;margin-bottom:6px">Precision 3D Inspector</div>
    <div class="row">
      <button onclick="setView('hero')">Hero 3/4</button>
      <button onclick="setView('front')">Front</button>
      <button onclick="setView('side')">Side</button>
      <button onclick="setView('top')">Top</button>
    </div>
    <div class="row">
      <button id="btnExport">Export .GLB</button>
    </div>
  </div>
  <script type="module">
    import * as THREE from 'three';
    import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
    import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
    import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';

    const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(window.innerWidth, window.innerHeight);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    document.body.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#0f141e');
    const pmrem = new THREE.PMREMGenerator(renderer);
    scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;

    const camera = new THREE.PerspectiveCamera(40, window.innerWidth / window.innerHeight, 0.01, 100);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;

    const key = new THREE.DirectionalLight(0xfff5e8, 2.2);
    key.position.set(3, 5, 4);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    scene.add(key);

    const rim = new THREE.DirectionalLight(0x7dd3fc, 1.1);
    rim.position.set(-4, 2.5, -3);
    scene.add(rim);

    const modelRoot = new THREE.Group();
    scene.add(modelRoot);

    // --- Build precision parametric geometry inside modelRoot here ---

    function frameModel(dir = [1.4, 0.9, 1.6]) {
      const box = new THREE.Box3().setFromObject(modelRoot);
      const center = box.getCenter(new THREE.Vector3());
      const size = box.getSize(new THREE.Vector3()).length() || 1;
      const v = new THREE.Vector3(...dir).normalize().multiplyScalar(size * 1.45);
      camera.position.copy(center).add(v);
      controls.target.copy(center);
      controls.update();
    }
    window.setView = (mode) => {
      const map = { hero: [1.4, 0.9, 1.6], front: [0, 0.15, 2], side: [2, 0.15, 0], top: [0, 2.2, 0.01] };
      frameModel(map[mode] || map.hero);
    };
    frameModel();

    document.getElementById('btnExport').onclick = () => {
      new GLTFExporter().parse(modelRoot, (bin) => {
        const a = document.createElement('a');
        a.href = URL.createObjectURL(new Blob([bin], { type: 'model/gltf-binary' }));
        a.download = 'precision-model.glb';
        a.click();
      }, console.error, { binary: true });
    };

    window.addEventListener('resize', () => {
      camera.aspect = window.innerWidth / window.innerHeight;
      camera.updateProjectionMatrix();
      renderer.setSize(window.innerWidth, window.innerHeight);
    });
    renderer.setAnimationLoop(() => { controls.update(); renderer.render(scene, camera); });
  </script>
</body>
</html>
```
