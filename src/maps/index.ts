import type * as THREE from 'three';
import { clearWorld, buildBlockMeshes } from '../arena';
import { Kit } from '../kit';
import type { MapDef } from './types';
import { bathroom } from './bathroom';
import { kitchen } from './kitchen';
import { pool } from './pool';

export type { MapDef };
export const MAPS: MapDef[] = [bathroom, kitchen, pool];
export const mapById = (id: string | null) => MAPS.find((m) => m.id === id) ?? MAPS[0];

/** Replace the current world with `def`: collision, meshes and gimmicks. */
export function loadMap(def: MapDef, scene: THREE.Scene, old: Kit | null): Kit {
  old?.dispose(scene);
  clearWorld();
  const k = new Kit(scene);
  def.build(k);
  buildBlockMeshes(k.group, def.palette);
  return k;
}
