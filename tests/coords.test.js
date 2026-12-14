import { describe, it, expect } from 'vitest';
import {
  sourceToDisplayCorners,
  displayToSourceCorners,
  displaySize,
  displayPointToSource,
  sourcePointToDisplay,
} from '../src/lib/coords.js';

const corners = [
  { x: 0.1, y: 0.15 },
  { x: 0.85, y: 0.2 },
  { x: 0.8, y: 0.8 },
  { x: 0.12, y: 0.75 },
];

describe('coords — display/source conversions', () => {
  it('round-trips for all rotations', () => {
    for (const rot of [0, 90, 180, 270]) {
      const disp = sourceToDisplayCorners(corners, rot);
      const back = displayToSourceCorners(disp, rot);
      for (let i = 0; i < 4; i++) {
        expect(back[i].x).toBeCloseTo(corners[i].x, 10);
        expect(back[i].y).toBeCloseTo(corners[i].y, 10);
      }
    }
  });

  it('keeps the visual TL first after a 90° rotation', () => {
    // rotating the image 90° CW moves the old TL (0.1, 0.15) → (0.85, 0.1)
    const disp = sourceToDisplayCorners(corners, 90);
    // The new visual TL is the old BL point (0.12, 0.75) → (0.25, 0.12)
    expect(disp[0].x).toBeCloseTo(1 - 0.75, 10);
    expect(disp[0].y).toBeCloseTo(0.12, 10);
    // old TL is now the visual TR (index 1)
    expect(disp[1].x).toBeCloseTo(1 - 0.15, 10);
    expect(disp[1].y).toBeCloseTo(0.1, 10);
  });

  it('point helpers are inverses', () => {
    for (const rot of [0, 90, 180, 270]) {
      const p = { x: 0.3, y: 0.7 };
      const d = sourcePointToDisplay(p, rot);
      const s = displayPointToSource(d, rot);
      expect(s.x).toBeCloseTo(p.x, 10);
      expect(s.y).toBeCloseTo(p.y, 10);
    }
  });

  it('displaySize swaps dimensions for 90/270', () => {
    expect(displaySize(1000, 600, 0)).toEqual({ width: 1000, height: 600 });
    expect(displaySize(1000, 600, 90)).toEqual({ width: 600, height: 1000 });
    expect(displaySize(1000, 600, 180)).toEqual({ width: 1000, height: 600 });
    expect(displaySize(1000, 600, 270)).toEqual({ width: 600, height: 1000 });
  });
});
