---
name: threejs-precision-3d
description: High-precision Three.js 3D modeling, procedural CAD/parametric geometry, physics-formula driven 3D surfaces/simulations, interactive WebGL LookDev showcases, and 1-click GLB export. Ideal for low-spec / integrated-GPU machines, engineering parts, architecture, sci-fi hard-surface props, math/physics visualizations, and interactive 3D web viewers.
---

# Three.js High-Precision Procedural & Physics-Formula 3D Workflow

Build studio-grade, mathematically exact, interactive 3D models and physics simulations directly in **Three.js (WebGL2)** — running smoothly at 60 FPS even on laptops with integrated GPUs, with **zero local AI VRAM required** and **1-click `.glb` export** into Blender / Unity / Unreal.

For ready-to-use mathematical & physics geometry generators and the studio viewer boilerplate, always consult [math-physics-recipes.md](references/math-physics-recipes.md).

## 1. When to Use This Workflow vs Cloud 3D API / Blender

| Asset / Goal | Recommended Pipeline |
|---|---|
| **Precision mechanical parts, gears, airfoils, lenses, springs, CAD housings, architecture, sci-fi dioramas, data/physics simulations, interactive 3D web showcases** | **Use `threejs-precision-3d` directly** (analytical math + `Shape/Extrude/Lathe/Loft` + PBR `MeshPhysicalMaterial` + Vision QA). |
| **Ornate organic characters, creatures, or dragon-relief mechs from 3-view concept art** | Do **NOT** hand-code organic anatomy in raw Three.js. Generate the base `.glb` via Cloud 3D API (`Tripo` / `Meshy` / `Hunyuan3D` — zero local GPU needed) and load it into Three.js via `GLTFLoader` for interactive LookDev, lighting, and web presentation. |
| **Offline path-traced Cycles cinema renders or sculpting** | Use `blender-ai-studio` (or export `.glb` from Three.js via `GLTFExporter` into Blender). |

## 2. Precision Modeling Iron Rules (Zero Primitive Toy Stacking)

1. **Metric Dimension Table First**: Before writing any geometry code, define `1 unit = 1 meter` (`Y-up`, right-handed) and declare a `PARAMS` object with real engineering dimensions (e.g. `module`, `teeth`, `wallThickness`, `filletRadius`, `clearance`).
2. **Never Stack Raw Unbeveled Boxes/Cylinders**:
   - Use **`THREE.Shape` + `ExtrudeGeometry`** with `bevelEnabled: true`, `bevelThickness`, `bevelSize`, `bevelSegments: 4–6` for plates, ribs, housings, and chamfers.
   - Use **`THREE.LatheGeometry` (64–128 radial segments)** with smooth `SplineCurve` / `CubicBezierCurve` profiles for shafts, nozzles, optics, vessels, and turbine hubs.
   - Use **Analytical Indexed `BufferGeometry`** (exact parametric equations $P(u,v)$ + analytical or `computeVertexNormals()`) for involute gears, NACA airfoils, lofted fuselages, superquadrics, and wave surfaces.
   - Use **`THREE.InstancedMesh`** for repeated fasteners (hex bolts, rivets, cooling fins, louvers) to keep draw calls minimal on weak GPUs.
3. **Physics-Formula Driven Fidelity**:
   - **Mechanics & Structures**: Catenary sag $y = a\cosh(x/a)$, helical springs (`TubeGeometry` on parametric helix), involute gear pitch/base circles $r_b = r_p \cos\alpha$, damped harmonic oscillators, RK4 orbital/ballistic trajectories.
   - **Fluid & Wave Surfaces**: Sum of Gerstner trochoidal waves with exact partial-derivative normals.
   - **Optics & Materials**: `THREE.MeshPhysicalMaterial` with physically accurate `ior` (glass `1.52`, water `1.333`, sapphire `1.77`), `metalness`, `roughness`, `clearcoat`, `iridescence`, `transmission`, `thickness`, and procedural `CanvasTexture` roughness/normal maps (brushed metal, knurling, carbon fiber) — **never** flat uniform plastic!

## 3. Studio LookDev & Interactive Delivery Standards

Every generated Three.js HTML deliverable must be **100% self-contained** (single `.html` file using ES module `importmap` with `three@0.170.0` + `three/addons/`, no build step required) and include:
1. **Color & Lighting**:
   - `renderer.toneMapping = THREE.ACESFilmicToneMapping`, `renderer.toneMappingExposure = 1.05`, `renderer.outputColorSpace = THREE.SRGBColorSpace`.
   - `PMREMGenerator` + `RoomEnvironment` for realistic metallic/glass reflections without external HDRI failures.
   - 3-point studio light rig (warm key `DirectionalLight` with `PCFSoftShadowMap`, cool fill, crisp rim light) + subtle contact-shadow studio floor.
2. **Interactive Controls & Parametric Panel**:
   - `OrbitControls` with smooth damping (`enableDamping = true`) and auto-framed camera based on `Box3` bounding sphere.
   - Compact glassmorphic control panel allowing real-time tuning of key `PARAMS` (rebuilding geometry cleanly with `.dispose()` to prevent GPU memory leaks), camera angle presets (`Hero 3/4`, `Front`, `Side`, `Top`, `Close-Up`), wireframe/explode inspection toggle, and **1-Click Export `.glb`** (`GLTFExporter`).

## 4. Mandatory Vision QA Loop (Visual Self-Inspection)

Never deliver a Three.js scene blindly without visually inspecting the rendered result:
1. Open the generated `.html` in the browser (or capture screenshots of `Hero 3/4`, `Front`, `Side`, and `Close-Up`).
2. Inspect every angle with Vision for:
   - Floating / misaligned sub-parts or unintended interpenetration / Z-fighting.
   - Faceted curves (too few segments) or harsh unbeveled razor edges.
   - Flat plastic shading (missing roughness variation, metallic contrast, or IBL reflections).
   - Silhouette clarity (70% primary mass / 20% secondary structure / 10% micro-detail).
3. Fix all visual defects in code and re-verify until the render reaches studio quality.
