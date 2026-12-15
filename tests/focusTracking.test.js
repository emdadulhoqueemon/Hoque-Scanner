import { describe, it, expect } from 'vitest';
import { trackQuad, videoPoint } from '../src/lib/focusTracking.js';
import { detectDocumentCorners } from '../src/lib/engine.js';
const square = x => [{x,y:.2},{x:x+.3,y:.2},{x:x+.3,y:.7},{x,y:.7}];
describe('live camera focus', () => {
  it('smooths jitter, locks after one second, and resets on lost detection', () => {
    let t = trackQuad(null, square(.2), 0);
    t = trackQuad(t, square(.21), 600); expect(t.corners[0].x).toBeCloseTo(.2035); expect(t.ready).toBe(false);
    t = trackQuad(t, square(.21), 1100); expect(t.ready).toBe(true);
    expect(trackQuad(t, null, 1200).ready).toBe(false);
  });
  it('maps tap through video letterboxing', () => {
    const rect = { left: 10, top: 20, width: 400, height: 400 };
    expect(videoPoint(210, 220, rect, 1600, 900)).toEqual({ x: .5, y: .5 });
    expect(videoPoint(210, 30, rect, 1600, 900)).toBeNull();
  });
  it('prioritizes the document at the center over a peripheral sheet', () => {
    const w = 200, h = 200, data = new Uint8ClampedArray(w*h*4);
    for (let y=0; y<h; y++) for (let x=0; x<w; x++) {
      const bright = (x>=60 && x<145 && y>=55 && y<150) || (x<40 && y>=5 && y<195);
      const i=(y*w+x)*4; data[i]=data[i+1]=data[i+2]=bright?240:20; data[i+3]=255;
    }
    const quad = detectDocumentCorners(data,w,h,{centerWeighted:true});
    expect(quad).not.toBeNull(); expect(quad[0].x).toBeGreaterThan(.2);
  });
});
