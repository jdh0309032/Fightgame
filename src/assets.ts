import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';

/* CC0 models and textures from Poly Haven (polyhaven.com), compressed with glTF Transform. */
import duck from './assets/models/rubber_duck_toy.glb';
import mirror from './assets/models/ornate_mirror_01.glb';
import plant1 from './assets/models/potted_plant_01.glb';
import plant2 from './assets/models/potted_plant_02.glb';
import brassVase from './assets/models/brass_vase_01.glb';
import ceramicVase from './assets/models/ceramic_vase_01.glb';
import plunger from './assets/models/plunger.glb';
import basket from './assets/models/wicker_basket_02.glb';
import shelf from './assets/models/drawer_cabinet.glb';
import sideboard from './assets/models/modern_wooden_cabinet.glb';
import stoneD from './assets/tex/marble_01_diff.webp';
import stoneN from './assets/tex/marble_01_nor_gl.webp';
import stoneR from './assets/tex/marble_01_rough.webp';
import tileD from './assets/tex/long_white_tiles_diff.webp';
import tileN from './assets/tex/long_white_tiles_nor_gl.webp';
import tileR from './assets/tex/long_white_tiles_rough.webp';
import mosaicD from './assets/tex/rounded_square_tiled_wall_diff.webp';
import mosaicN from './assets/tex/rounded_square_tiled_wall_nor_gl.webp';
import woodD from './assets/tex/rectangular_parquet_diff.webp';
import woodN from './assets/tex/rectangular_parquet_nor_gl.webp';
import terryN from './assets/tex/terry_cloth_nor_gl.webp';

export const MODELS = { duck, mirror, plant1, plant2, brassVase, ceramicVase, plunger, basket, shelf, sideboard };
export type ModelName = keyof typeof MODELS;

export interface TexSet { map?: string; normal?: string; rough?: string }
export const TEXTURES = {
  stone: { map: stoneD, normal: stoneN, rough: stoneR },
  tiles: { map: tileD, normal: tileN, rough: tileR },
  mosaic: { map: mosaicD, normal: mosaicN },
  wood: { map: woodD, normal: woodN },
  terry: { normal: terryN },
} satisfies Record<string, TexSet>;

const texLoader = new THREE.TextureLoader();
export function loadTex(url: string, color: boolean): THREE.Texture {
  const t = texLoader.load(url);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  if (color) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const gltf = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
const cache = new Map<ModelName, Promise<THREE.Object3D>>();

/** A model rebased so its footprint is centred on the origin and it stands on y = 0. */
export function loadModel(name: ModelName): Promise<THREE.Object3D> {
  let p = cache.get(name);
  if (!p) {
    p = gltf.loadAsync(MODELS[name]).then((g) => {
      const root = g.scene;
      const b = new THREE.Box3().setFromObject(root);
      const c = b.getCenter(new THREE.Vector3());
      root.position.set(-c.x, -b.min.y, -c.z);
      root.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { m.castShadow = true; m.receiveShadow = true; } });
      const holder = new THREE.Group();
      holder.add(root);
      return holder;
    });
    cache.set(name, p);
  }
  return p.then((o) => o.clone());
}
