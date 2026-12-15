import type { LookCategory } from '../../shared/types';

const LABELS: Record<LookCategory, string> = {
  natural: 'Natural',
  'bright-airy': 'Bright & Airy',
  'warm-film': 'Warm Film',
  cinematic: 'Cinematic',
  moody: 'Moody',
  'black-white': 'B&W',
  retro: 'Retro',
  vibrant: 'Vibrant',
  'neon-night': 'Neon Night',
  pastel: 'Pastel',
  matte: 'Matte',
};

export function categoryLabel(c: LookCategory | string): string {
  return (LABELS as Record<string, string>)[c] ?? c;
}
