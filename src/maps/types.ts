import type { Palette } from '../arena';
import type { Kit } from '../kit';

export interface MapDef {
  id: string;
  name: string;
  emoji: string;
  desc: string;
  /** Background colour around the room. */
  sky: number;
  palette: Palette;
  /** Fill the collision world (arena) and draw props/gimmicks into the kit. */
  build(k: Kit): void;
}
