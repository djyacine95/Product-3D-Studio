"use client";
/**
 * THE 3D SCENE
 * ------------
 * Built with react-three-fiber (React + Three.js).
 *  - <PhotoModel>  builds the product's 3D shape from the cut-out photos
 *                  (see src/lib/hull.ts for how the shape is calculated).
 *  - <AiModel>     loads a .glb file made by the AI service.
 * Both read the same `settings` object, so the editor controls work for both.
 */
import { Suspense, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import * as THREE from "three";
import { Canvas, useThree } from "@react-three/fiber";
import { ContactShadows, Environment, Lightformer, OrbitControls, useGLTF } from "@react-three/drei";
import { GLTFExporter } from "three/addons/exporters/GLTFExporter.js";
import { FINISHES, type EditorSettings, type Lighting, type ProductImages, type ViewSlot } from "@/lib/settings";
import { buildHull, type HullMesh, type Silhouette } from "@/lib/hull";
import { removeFloaters } from "@/lib/mesh-cleanup";
import { paintFromPhotos } from "@/lib/photo-paint";

export type SceneHandle = {
  exportGlb: () => Promise<Blob>;
  screenshot: () => string; // PNG as a data URL
};

type Silhouettes = Partial<Record<ViewSlot, Silhouette>>;

export type BuildInfo = { usedBackgroundRemoval: boolean };

type Props = {
  settings: EditorSettings;
  images?: ProductImages; // cut-out photo URLs (photo mode)
  silhouettes?: Silhouettes; // ready-made pixels (used by the home page demo)
  modelUrl?: string | null; // .glb URL (AI mode)
  handleRef?: RefObject<SceneHandle | null>;
  controls?: boolean;
  onBuilt?: (info: BuildInfo) => void; // called when the 3D shape is ready
};

export default function ProductScene({ settings, images, silhouettes, modelUrl, handleRef, controls = true, onBuilt }: Props) {
  return (
    <Canvas
      shadows
      dpr={[1, 2]}
      camera={{ position: [2.1, 1.3, 2.7], fov: 40 }}
      gl={{ preserveDrawingBuffer: true, antialias: true }} // preserveDrawingBuffer = allow screenshots
    >
      <color attach="background" args={[settings.background]} />
      <ambientLight intensity={0.4} />
      <directionalLight position={[3, 5, 4]} intensity={1.2} castShadow />

      <Suspense fallback={null}>
        <StudioLights lighting={settings.lighting} />
        <ModelGroup
          settings={settings}
          images={images}
          silhouettes={silhouettes}
          modelUrl={modelUrl}
          handleRef={handleRef}
          onBuilt={onBuilt}
        />
        <ContactShadows position={[0, -0.85, 0]} opacity={0.35} scale={8} blur={2.4} far={3} />
      </Suspense>

      <OrbitControls
        makeDefault
        enabled={controls}
        enablePan={false}
        autoRotate={settings.autoRotate}
        autoRotateSpeed={1.2}
        minDistance={1.5}
        maxDistance={9}
      />
    </Canvas>
  );
}

/**
 * Reflections and soft light for shiny materials.
 * We build the "environment" from glowing panels (Lightformers) instead of
 * downloading a photo-based HDR file, so it works offline and loads instantly.
 */
const LIGHT_SETUPS: Record<Lighting, { color: string; panels: { pos: [number, number, number]; scale: [number, number, number]; intensity: number; color?: string }[] }> = {
  studio: {
    color: "#ffffff",
    panels: [
      { pos: [0, 5, -2], scale: [10, 2, 1], intensity: 3 },
      { pos: [-5, 1, 0], scale: [4, 6, 1], intensity: 2 },
      { pos: [5, 1, 0], scale: [4, 6, 1], intensity: 2 },
    ],
  },
  city: {
    color: "#dfe7ff",
    panels: [
      { pos: [0, 4, -5], scale: [12, 4, 1], intensity: 2.5, color: "#cfe0ff" },
      { pos: [-6, 0, 2], scale: [2, 8, 1], intensity: 3, color: "#a9c4ff" },
      { pos: [6, 0, 2], scale: [2, 8, 1], intensity: 1.5 },
    ],
  },
  apartment: {
    color: "#fff8f0",
    panels: [
      { pos: [-4, 3, 3], scale: [5, 5, 1], intensity: 3, color: "#fff6e8" },
      { pos: [4, 2, -3], scale: [3, 3, 1], intensity: 1.2 },
    ],
  },
  park: {
    color: "#e8fbf6",
    panels: [
      { pos: [0, 6, 0], scale: [12, 12, 1], intensity: 2.5, color: "#eaf6ff" },
      { pos: [0, -3, 4], scale: [10, 2, 1], intensity: 1, color: "#b8f0d8" },
    ],
  },
};

function StudioLights({ lighting }: { lighting: Lighting }) {
  const setup = LIGHT_SETUPS[lighting] ?? LIGHT_SETUPS.studio;
  return (
    <Environment resolution={256} key={lighting}>
      <color attach="background" args={[setup.color]} />
      {setup.panels.map((p, i) => (
        <Lightformer
          key={i}
          form="rect"
          position={p.pos}
          scale={p.scale}
          intensity={p.intensity}
          color={p.color ?? "#ffffff"}
          onUpdate={(self) => self.lookAt(0, 0, 0)}
        />
      ))}
    </Environment>
  );
}

/** Wraps the model in a group so we can export it, and exposes export/screenshot. */
function ModelGroup({ settings, images, silhouettes, modelUrl, handleRef, onBuilt }: Omit<Props, "controls">) {
  const group = useRef<THREE.Group>(null);
  const { gl, scene, camera } = useThree();

  useEffect(() => {
    if (!handleRef) return;
    handleRef.current = {
      async exportGlb() {
        const exporter = new GLTFExporter();
        const result = await exporter.parseAsync(group.current!, { binary: true });
        return new Blob([result as ArrayBuffer], { type: "model/gltf-binary" });
      },
      screenshot() {
        gl.render(scene, camera);
        return gl.domElement.toDataURL("image/png");
      },
    };
  }, [handleRef, gl, scene, camera]);

  return (
    <group ref={group} name="product">
      {modelUrl ? (
        <AiModel url={modelUrl} settings={settings} images={images} />
      ) : (
        <PhotoModel settings={settings} images={images} silhouettes={silhouettes} onBuilt={onBuilt} />
      )}
    </group>
  );
}

// ------------------------------------------------------------------
// Shared: create one material from the settings
// ------------------------------------------------------------------
function makeMaterial(settings: EditorSettings, map?: THREE.Texture | null, vertexColors = false) {
  const finish = FINISHES[settings.finish];
  return new THREE.MeshPhysicalMaterial({
    color: settings.color, // multiplies the photo colors, like a tint
    map: settings.showPhotos ? map ?? null : null,
    vertexColors: settings.showPhotos && vertexColors,
    roughness: finish.roughness,
    metalness: finish.metalness,
    transmission: finish.transmission ?? 0,
    thickness: finish.transmission ? 0.5 : 0,
    clearcoat: settings.finish === "glossy" ? 1 : 0,
    wireframe: settings.wireframe,
  });
}

// ------------------------------------------------------------------
// Photo mode: build the shape from the cut-out photos
// ------------------------------------------------------------------

/** Loads a photo URL and returns its pixels. */
async function loadPixels(url: string): Promise<Silhouette> {
  const img = new Image();
  img.crossOrigin = "anonymous"; // needed to read pixels of images stored on another domain
  img.src = url;
  await img.decode();
  const canvas = document.createElement("canvas");
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(img, 0, 0);
  return ctx.getImageData(0, 0, canvas.width, canvas.height);
}

/** Loads the photos and runs the shape builder. */
function useHull(images?: ProductImages, silhouettes?: Silhouettes) {
  const [mesh, setMesh] = useState<HullMesh | null>(null);
  const key = JSON.stringify(images ?? {});

  useEffect(() => {
    let cancelled = false;
    (async () => {
      let pixels: Silhouettes = silhouettes ?? {};
      if (!silhouettes && images) {
        const entries = await Promise.all(
          Object.entries(images).map(async ([slot, url]) => [slot, url ? await loadPixels(url) : undefined] as const)
        );
        pixels = Object.fromEntries(entries);
      }
      // Give the browser a moment to show the page before the heavy math starts
      await new Promise((r) => setTimeout(r, 30));
      if (!cancelled) setMesh(buildHull(pixels));
    })().catch((error) => console.error("Could not build the 3D shape", error));
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, silhouettes]);

  return mesh;
}

const BASE_HEIGHT = 1.5; // scene units for a product at 100% size

function PhotoModel({
  settings,
  images,
  silhouettes,
  onBuilt,
}: {
  settings: EditorSettings;
  images?: ProductImages;
  silhouettes?: Silhouettes;
  onBuilt?: (info: BuildInfo) => void;
}) {
  const mesh = useHull(images, silhouettes);

  // Turn the raw numbers into a Three.js geometry
  const geometry = useMemo(() => {
    if (!mesh) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(mesh.positions, 3));
    g.setAttribute("normal", new THREE.BufferAttribute(mesh.normals, 3));
    g.setAttribute("color", new THREE.BufferAttribute(mesh.colors, 3));
    g.setIndex(new THREE.BufferAttribute(mesh.indices, 1));
    g.computeBoundingBox();
    return g;
  }, [mesh]);

  useEffect(() => {
    if (mesh) onBuilt?.({ usedBackgroundRemoval: mesh.usedBackgroundRemoval });
  }, [mesh, onBuilt]);

  const material = useMemo(() => makeMaterial(settings, null, true), [settings]);
  useEffect(() => () => material.dispose(), [material]);
  useEffect(() => () => geometry?.dispose(), [geometry]);

  if (!geometry) return null;

  const sx = BASE_HEIGHT * settings.width, sy = BASE_HEIGHT * settings.height, sz = BASE_HEIGHT * settings.depth;
  // Stand the product on the "floor" (y = -0.85)
  const y = -0.85 - geometry.boundingBox!.min.y * sy;

  return (
    <mesh geometry={geometry} material={material} position={[0, y, 0]} scale={[sx, sy, sz]} castShadow />
  );
}

// ------------------------------------------------------------------
// AI mode
// ------------------------------------------------------------------
function AiModel({ url, settings, images }: { url: string; settings: EditorSettings; images?: ProductImages }) {
  const gltf = useGLTF(url);
  const [painted, setPainted] = useState(false);

  // Copy the model so our changes don't affect the cached original,
  // and scale it so its biggest side is BASE_HEIGHT units.
  const { model, baseScale, offset } = useMemo(() => {
    const model = gltf.scene.clone(true);
    // Remove small loose fragments the AI sometimes leaves next to the object
    model.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh) return;
      mesh.geometry = removeFloaters(mesh.geometry);
      // Some AI files have no "normals" (surface directions): compute smooth ones
      if (!mesh.geometry.getAttribute("normal")) mesh.geometry.computeVertexNormals();
    });
    const box = new THREE.Box3().setFromObject(model);
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    const baseScale = BASE_HEIGHT / Math.max(size.x, size.y, size.z);
    const offset = new THREE.Vector3(-center.x, -box.min.y, -center.z).multiplyScalar(baseScale);
    model.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const mesh = obj as THREE.Mesh;
        mesh.castShadow = true;
        mesh.userData.originalMaterial = mesh.material; // remember original look
      }
    });
    return { model, baseScale, offset };
  }, [gltf.scene]);

  // Shapes without colors (from the multi-photo AI): paint them with the
  // product photos, so they look like the real product (see lib/photo-paint.ts).
  useEffect(() => {
    let hasTexture = false;
    model.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      // Already colored (an image texture or colors per point): keep its own colors
      if (mesh.isMesh && ((mesh.material as THREE.MeshStandardMaterial).map || mesh.geometry.getAttribute("color"))) hasTexture = true;
    });
    if (hasTexture || !images?.front) return;

    let cancelled = false;
    (async () => {
      const slots = (["front", "back", "left", "right"] as const).filter((slot) => images[slot]);
      const pixels = Object.fromEntries(await Promise.all(slots.map(async (slot) => [slot, await loadPixels(images[slot]!)])));

      // Gather every vertex of the model (in the model's own coordinates)
      model.updateMatrixWorld(true);
      const meshes: THREE.Mesh[] = [];
      model.traverse((obj) => (obj as THREE.Mesh).isMesh && meshes.push(obj as THREE.Mesh));
      const total = meshes.reduce((n, m) => n + m.geometry.getAttribute("position").count, 0);
      const positions = new Float32Array(total * 3), normals = new Float32Array(total * 3);
      const p = new THREE.Vector3(), n = new THREE.Vector3(), normalMatrix = new THREE.Matrix3();
      let offset = 0;
      for (const mesh of meshes) {
        const pos = mesh.geometry.getAttribute("position"), nor = mesh.geometry.getAttribute("normal");
        normalMatrix.getNormalMatrix(mesh.matrixWorld);
        for (let i = 0; i < pos.count; i++, offset++) {
          p.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld);
          n.fromBufferAttribute(nor, i).applyMatrix3(normalMatrix).normalize();
          positions.set([p.x, p.y, p.z], offset * 3);
          normals.set([n.x, n.y, n.z], offset * 3);
        }
      }

      await new Promise((r) => setTimeout(r, 30)); // let the page draw first
      const result = paintFromPhotos(positions, normals, pixels);
      if (!result || cancelled) return;

      offset = 0;
      for (const mesh of meshes) {
        const count = mesh.geometry.getAttribute("position").count;
        mesh.geometry.setAttribute("color", new THREE.BufferAttribute(result.colors.slice(offset * 3, (offset + count) * 3), 3));
        mesh.userData.painted = true;
        offset += count;
      }
      setPainted(true);
    })().catch((error) => console.error("Could not paint the model with the photos", error));
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [model, JSON.stringify(images ?? {})]);

  // Re-style every mesh when the settings change
  useEffect(() => {
    model.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh) return;
      const original = mesh.userData.originalMaterial as THREE.MeshStandardMaterial;
      const hasVertexColors = Boolean(mesh.geometry.getAttribute("color"));
      const material = makeMaterial(settings, original.map, hasVertexColors);
      if (settings.showPhotos) {
        // Keep the model's own base color, tinted by the chosen color
        // (painted models get their colors from the photos instead)
        if (original.color && !mesh.userData.painted) material.color.copy(original.color).multiply(new THREE.Color(settings.color));
        material.normalMap = original.normalMap ?? null;
        material.roughnessMap = original.roughnessMap ?? null;
        material.metalnessMap = original.metalnessMap ?? null;
      }
      if (mesh.material !== original) (mesh.material as THREE.Material).dispose();
      mesh.material = material;
    });
  }, [model, settings, painted]);

  return (
    <group position={[offset.x * settings.width, -0.85 + offset.y * settings.height, offset.z * settings.depth]}>
      <primitive
        object={model}
        scale={[baseScale * settings.width, baseScale * settings.height, baseScale * settings.depth]}
      />
    </group>
  );
}
