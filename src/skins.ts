import * as THREE from 'three';

export type BitShape = 'ball' | 'chip' | 'star' | 'flake' | 'sprinkle' | 'disc' | 'heart';
/** Things suspended in the goo (glitter, foam beads, chips, sprinkles, charms...). */
export interface Bits {
  n: number;
  color: number | number[];
  size: [number, number];
  shape?: BitShape;
  /** Unlit and bright (glitter, stars, glow beads). */
  glow?: boolean;
  /** Sparkles on and off. */
  twinkle?: boolean;
  /** 1 = at the centre, 0 = at a node, negative = out on the skin. */
  depth?: [number, number];   // negative: on the skin (-1 = one blob radius out from the node)
  metal?: number;
  rough?: number;
  opacity?: number;
}
export interface Skin {
  id: string;
  name: string;
  /** CSS background for the lobby swatch. */
  css: string;
  color: number;
  /** Overrides for the goo material. */
  mat?: THREE.MeshPhysicalMaterialParameters;
  bits?: Bits | Bits[];
  /** One big centred lump (egg yolk). */
  yolk?: { color: number; size: number };
  /** Second colour marbled through the body. */
  swirl?: { color: number; scale?: number; amount?: number };
  /** Fluffy / grainy surface. */
  bump?: number;
}

/** Opaque, soft, matte goo (butter / cloud / avalanche style). */
const OPAQUE: THREE.MeshPhysicalMaterialParameters = { transmission: 0, roughness: 0.32, clearcoat: 0.55, clearcoatRoughness: 0.18, sheen: 0.8, sheenRoughness: 0.6, iridescence: 0 };
const RAINBOW = [0xff5d8f, 0xffb347, 0xffe156, 0x6be585, 0x5ec8ff, 0xa58bff];

export const SKINS: Skin[] = [
  { id: 'jelly', name: '클리어 젤리', color: 0x3fd7ff, css: 'radial-gradient(circle at 32% 28%, #fff 0 7%, #c8f4ff 14%, #4fd0ff 55%, #1a9fd8 90%)' },
  { id: 'glitter', name: '글리터', color: 0xc9b8ff,
    css: 'radial-gradient(circle at 30% 30%, #fff 0 3%, transparent 4%), radial-gradient(circle at 62% 42%, #ffe9a0 0 3%, transparent 4%), radial-gradient(circle at 45% 70%, #fff 0 2.5%, transparent 3.5%), radial-gradient(circle at 70% 70%, #ffd6f6 0 3%, transparent 4%), radial-gradient(circle at 50% 45%, #efe8ff, #b7a2ff 70%, #8c74e8)',
    mat: { transmission: 0.9, attenuationDistance: 1.4, roughness: 0.03 },
    bits: [{ n: 46, color: [0xffe28a, 0xffffff, 0xffb8ec, 0xb8f1ff], size: [0.035, 0.06], shape: 'flake', glow: true, twinkle: true, depth: [0.1, 0.95] }] },
  { id: 'butter', name: '버터', color: 0xffe28a, css: 'radial-gradient(circle at 35% 30%, #fffbe8 0 12%, #ffeaa0 35%, #f5cf5c 85%)',
    mat: { ...OPAQUE, color: 0xffe9a6 }, bump: 0.15 },
  { id: 'cloud', name: '클라우드', color: 0xf7f2ff, css: 'radial-gradient(circle at 30% 35%, #fff 0 22%, transparent 23%), radial-gradient(circle at 62% 42%, #fff 0 20%, transparent 21%), radial-gradient(circle at 48% 62%, #fff 0 24%, transparent 25%), linear-gradient(#e9e3ff, #ffd9ec)',
    mat: { ...OPAQUE, roughness: 0.8, clearcoat: 0, sheen: 1, sheenColor: new THREE.Color(0xffd9f0), color: 0xfbf8ff }, bump: 0.75, swirl: { color: 0xffd4ea, scale: 1.1, amount: 0.6 } },
  { id: 'avalanche', name: '아발란체', color: 0x5bc0ff, css: 'conic-gradient(from 30deg at 50% 50%, #fff 0 18%, #4cb6ff 18% 42%, #fff 42% 58%, #2c8fe8 58% 80%, #fff 80%)',
    mat: { ...OPAQUE, roughness: 0.12, clearcoat: 1, sheen: 0.3, color: 0x58b9ff }, swirl: { color: 0xffffff, scale: 1.9 } },
  { id: 'holo', name: '홀로그램', color: 0xd9d4ff, css: 'linear-gradient(135deg, #ffd1f2, #c6f0ff 30%, #e5ffd1 55%, #ffe8c4 75%, #e2d1ff)',
    mat: { transmission: 0.2, metalness: 0.55, roughness: 0.12, iridescence: 1, iridescenceIOR: 1.8, iridescenceThicknessRange: [200, 900], color: 0xf2f0ff, clearcoat: 1, sheen: 0 } },
  { id: 'floam', name: '플로암', color: 0xff9ecb, css: 'radial-gradient(circle, #fff 0 9%, transparent 10%) 0 0/9px 9px, radial-gradient(circle, #ffe0f0 0 9%, transparent 10%) 4px 4px/9px 9px, #ff9ccb',
    mat: { ...OPAQUE, color: 0xffa6cf, roughness: 0.4 },
    bits: [{ n: 70, color: [0xffffff, 0xfff0a8, 0xbfeaff], size: [0.07, 0.1], depth: [-0.85, -0.7], rough: 0.5 }] },
  { id: 'fishbowl', name: '피시볼', color: 0xbff4ff, css: 'radial-gradient(circle at 30% 35%, #ff8fb0 0 11%, transparent 12%), radial-gradient(circle at 65% 45%, #ffe066 0 10%, transparent 11%), radial-gradient(circle at 45% 70%, #7ce0a0 0 11%, transparent 12%), radial-gradient(circle at 50% 50%, #effcff, #9fe6ff 80%)',
    mat: { transmission: 1, attenuationDistance: 4, roughness: 0.02, color: 0xffffff },
    bits: [{ n: 14, color: RAINBOW, size: [0.09, 0.12], depth: [0.2, 0.75], rough: 0.05, opacity: 0.85 }] },
  { id: 'sprinkle', name: '스프링클', color: 0xffc2dc, css: 'linear-gradient(30deg, transparent 45%, #ff5d8f 45% 55%, transparent 55%) 0 0/14px 14px, linear-gradient(120deg, transparent 45%, #5ec8ff 45% 55%, transparent 55%) 7px 3px/14px 14px, linear-gradient(75deg, transparent 45%, #ffe156 45% 55%, transparent 55%) 3px 8px/13px 13px, #ffd3e6',
    mat: { ...OPAQUE, color: 0xffd0e4, roughness: 0.2, clearcoat: 1 },
    bits: [{ n: 40, color: RAINBOW, size: [0.045, 0.06], shape: 'sprinkle', depth: [-0.85, -0.72], rough: 0.3 }, { n: 2, color: 0xff6f9e, size: [0.13, 0.15], shape: 'heart', depth: [-0.85, -0.75], rough: 0.25 }] },
  { id: 'egg', name: '계란', color: 0xfffbf0, css: 'radial-gradient(circle at 50% 55%, #ffc21a 0 26%, #ffe38a 30%, #fffdf6 36%, #f1ece0 75%)',
    mat: { transmission: 0.85, attenuationColor: new THREE.Color(0xfff6dc), attenuationDistance: 2.5, color: 0xffffff }, yolk: { color: 0xffb514, size: 0.46 } },
  { id: 'mintchoco', name: '민트초코', color: 0x7fe0c8, css: 'radial-gradient(circle at 30% 30%, #3b2416 0 6%, transparent 7%), radial-gradient(circle at 65% 60%, #3b2416 0 7%, transparent 8%), radial-gradient(circle at 40% 70%, #3b2416 0 5%, transparent 6%), #8fe6cf',
    mat: { ...OPAQUE, color: 0x9ae8d2, roughness: 0.3 }, bits: { n: 16, color: 0x3b2416, size: [0.06, 0.09], shape: 'chip', depth: [-0.82, -0.6] } },
  { id: 'bubbletea', name: '버블티', color: 0xd9b08c, css: 'radial-gradient(circle at 30% 65%, #2a1a12 0 9%, transparent 10%), radial-gradient(circle at 62% 70%, #2a1a12 0 9%, transparent 10%), linear-gradient(#f0dcc4, #c89a6e)',
    mat: { transmission: 0.45, roughness: 0.15 }, bits: { n: 10, color: 0x23140c, size: [0.08, 0.1], depth: [0.3, 0.6], rough: 0.08 } },
  { id: 'honey', name: '꿀', color: 0xffa51f, css: 'radial-gradient(circle at 35% 30%, #fff6c8 0 8%, #ffc94a 25%, #d97a00 80%)',
    mat: { transmission: 0.9, attenuationDistance: 0.35, roughness: 0.03, iridescence: 0 }, bits: { n: 6, color: 0xffffff, size: [0.03, 0.05], glow: true } },
  { id: 'galaxy', name: '우주', color: 0x5b3fd9, css: 'radial-gradient(circle at 30% 35%, #fff 0 2%, transparent 3%), radial-gradient(circle at 65% 55%, #fff 0 2%, transparent 3%), radial-gradient(circle at 45% 70%, #ffe 0 1.5%, transparent 2.5%), radial-gradient(circle at 50% 50%, #7a4dff, #e04dc8 45%, #1b0f4a 80%)',
    mat: { transmission: 0.2, roughness: 0.08, color: 0x6a4dff, clearcoat: 1 }, swirl: { color: 0xe14dc5, scale: 1.4, amount: 0.8 },
    bits: { n: 26, color: [0xffffff, 0xfff3b0, 0xb8e6ff], size: [0.025, 0.045], shape: 'star', glow: true, twinkle: true, depth: [0.05, 0.9] } },
  { id: 'lava', name: '용암', color: 0xff5a1a, css: 'radial-gradient(circle at 50% 50%, #ffe14a 0 12%, #ff7a1a 35%, #8a1d08 80%)',
    mat: { transmission: 0.05, emissive: new THREE.Color(0xff3c00), emissiveIntensity: 0.7, roughness: 0.4, clearcoat: 0.2, color: 0x3a0d04 }, swirl: { color: 0xffb020, scale: 2.2 } },
  { id: 'glow', name: '야광', color: 0x7dff3a, css: 'radial-gradient(circle at 35% 30%, #f4ffb0 0 8%, #a6ff4a 25%, #2fa80e 80%)',
    mat: { emissive: new THREE.Color(0x3cff00), emissiveIntensity: 0.35 }, bits: { n: 12, color: 0xd8ff9a, size: [0.04, 0.08], glow: true } },
  { id: 'gold', name: '황금', color: 0xffc83d, css: 'radial-gradient(circle at 35% 30%, #fff8d0 0 10%, #ffd34d 30%, #b8860b 85%)',
    mat: { transmission: 0, metalness: 1, roughness: 0.18, color: 0xffcf4a, clearcoat: 0.6, iridescence: 0, sheen: 0 },
    bits: { n: 18, color: 0xffffff, size: [0.03, 0.05], shape: 'flake', glow: true, twinkle: true, depth: [-0.88, -0.78] } },
];
export const skinById = (id: string | null | undefined) => SKINS.find((s) => s.id === id) ?? SKINS[0];
