import * as THREE from 'three';

/** Bits suspended in the goo (seeds, chips, pearls, stars...). */
export interface Bits { n: number; color: number; size: [number, number]; shape?: 'ball' | 'chip' | 'star'; emissive?: number; depth?: [number, number] }
export interface Skin {
  id: string;
  name: string;
  /** CSS background for the lobby swatch. */
  css: string;
  color: number;
  /** Overrides for the goo material. */
  mat?: THREE.MeshPhysicalMaterialParameters;
  bits?: Bits;
  /** One big centred lump (egg yolk). */
  yolk?: { color: number; size: number };
}

export const SKINS: Skin[] = [
  { id: 'jelly', name: '젤리', color: 0x3fd7ff, css: 'radial-gradient(circle at 35% 30%, #fff 0 8%, #9eeaff 18%, #2bb8f0 70%)' },
  { id: 'egg', name: '계란', color: 0xfffbf0, css: 'radial-gradient(circle at 50% 55%, #ffc21a 0 26%, #ffe38a 30%, #fffdf6 36%, #f1ece0 75%)',
    mat: { transmission: 0.85, attenuationColor: new THREE.Color(0xfff6dc), attenuationDistance: 2.5, color: 0xffffff }, yolk: { color: 0xffb514, size: 0.46 } },
  { id: 'strawberry', name: '딸기우유', color: 0xff8fb8, css: 'radial-gradient(circle at 35% 30%, #fff 0 8%, #ffc3d8 20%, #ff7aa8 75%)',
    mat: { transmission: 0.55, roughness: 0.18 }, bits: { n: 9, color: 0xffef9a, size: [0.03, 0.05] } },
  { id: 'mintchoco', name: '민트초코', color: 0x7fe0c8, css: 'radial-gradient(circle at 30% 30%, #3b2416 0 6%, transparent 7%), radial-gradient(circle at 65% 60%, #3b2416 0 7%, transparent 8%), radial-gradient(circle at 40% 70%, #3b2416 0 5%, transparent 6%), #8fe6cf',
    mat: { transmission: 0.15, roughness: 0.35, clearcoat: 0.4 }, bits: { n: 10, color: 0x3b2416, size: [0.06, 0.09], shape: 'chip', depth: [0.55, 0.85] } },
  { id: 'bubbletea', name: '버블티', color: 0xd9b08c, css: 'radial-gradient(circle at 30% 65%, #2a1a12 0 9%, transparent 10%), radial-gradient(circle at 62% 70%, #2a1a12 0 9%, transparent 10%), linear-gradient(#f0dcc4, #c89a6e)',
    mat: { transmission: 0.45, roughness: 0.15 }, bits: { n: 8, color: 0x23140c, size: [0.08, 0.1], depth: [0.3, 0.6] } },
  { id: 'honey', name: '꿀', color: 0xffa51f, css: 'radial-gradient(circle at 35% 30%, #fff6c8 0 8%, #ffc94a 25%, #d97a00 80%)',
    mat: { transmission: 0.9, attenuationDistance: 0.35, roughness: 0.03, iridescence: 0 } },
  { id: 'lava', name: '용암', color: 0xff5a1a, css: 'radial-gradient(circle at 50% 50%, #ffe14a 0 12%, #ff7a1a 35%, #8a1d08 80%)',
    mat: { transmission: 0.1, emissive: new THREE.Color(0xff3c00), emissiveIntensity: 0.9, roughness: 0.4, clearcoat: 0.2 }, bits: { n: 8, color: 0x2a0d06, size: [0.06, 0.1], shape: 'chip', depth: [0.75, 0.95] } },
  { id: 'galaxy', name: '우주', color: 0x5b3fd9, css: 'radial-gradient(circle at 30% 35%, #fff 0 2%, transparent 3%), radial-gradient(circle at 65% 55%, #fff 0 2%, transparent 3%), radial-gradient(circle at 45% 70%, #ffe 0 1.5%, transparent 2.5%), radial-gradient(circle at 50% 50%, #7a4dff, #1b0f4a)',
    mat: { transmission: 0.35, roughness: 0.1, attenuationColor: new THREE.Color(0x2a1470), attenuationDistance: 0.4, color: 0x8a6dff }, bits: { n: 12, color: 0xffffff, size: [0.025, 0.045], shape: 'star', emissive: 0xffffff } },
  { id: 'toxic', name: '독', color: 0x7dff3a, css: 'radial-gradient(circle at 35% 30%, #f4ffb0 0 8%, #a6ff4a 25%, #2fa80e 80%)',
    mat: { emissive: new THREE.Color(0x3cff00), emissiveIntensity: 0.25 }, bits: { n: 9, color: 0xe8ffd0, size: [0.04, 0.08], emissive: 0x88ff44 } },
  { id: 'gold', name: '황금', color: 0xffc83d, css: 'radial-gradient(circle at 35% 30%, #fff8d0 0 10%, #ffd34d 30%, #b8860b 85%)',
    mat: { transmission: 0, metalness: 1, roughness: 0.18, color: 0xffcf4a, clearcoat: 0.6, iridescence: 0, sheen: 0 } },
  { id: 'water', name: '물방울', color: 0xcfefff, css: 'radial-gradient(circle at 35% 30%, #fff 0 10%, #e6f8ff 30%, #9fd8f5 85%)',
    mat: { transmission: 1, attenuationDistance: 4, roughness: 0.02, color: 0xffffff }, bits: { n: 6, color: 0xffffff, size: [0.03, 0.06] } },
];
export const skinById = (id: string | null | undefined) => SKINS.find((s) => s.id === id) ?? SKINS[0];
