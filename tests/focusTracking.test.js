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

describe('camera interpolation and fallback motion', () => {
  it('converges smoothly to a moving target without leaving the frame', async () => {
    const { springQuad } = await import('../src/lib/focusTracking.js');
    let state = springQuad(null, square(.1), null, 1/60);
    for (let i = 0; i < 120; i++) state = springQuad(state.corners, square(.5), state.velocities, 1/60);
    expect(state.corners[0].x).toBeCloseTo(.5, 2);
    expect(state.corners.every(p => p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1)).toBe(true);
    expect(springQuad(state.corners, null, state.velocities, 1/60).corners).toBeNull();
  });
  it('measures pixel motion without reporting the first sample', async () => {
    const { opticalMotion } = await import('../src/lib/focusTracking.js');
    expect(opticalMotion(null, new Uint8Array([1, 2]))).toBeNull();
    expect(opticalMotion(new Uint8Array([1, 2]), new Uint8Array([11, 12]))).toBe(10);
  });
  it('marks dense partial content as content, not as a full page', () => {
    const w=160, h=120, data=new Uint8ClampedArray(w*h*4).fill(240);
    for (let y=25; y<95; y++) for (let x=30; x<130; x++) {
      const i=(y*w+x)*4; const ink=(y%12<3 && x%9<5); data[i]=data[i+1]=data[i+2]=ink?20:240; data[i+3]=255;
    }
    const result=detectDocumentCorners(data,w,h,{detailed:true});
    expect(result?.kind).toBe('content');
    expect(result.corners[0].x).toBeLessThan(.3);
    expect(detectDocumentCorners(data,w,h)).toBeNull();
  });
});

describe('automatic capture re-arming', () => {
  it('does not re-arm on jitter, then re-arms after page removal or a large shift', async () => {
    const { updateCaptureGate, disarmCaptureGate } = await import('../src/lib/focusTracking.js');
    let gate = updateCaptureGate(null, square(.2), 400, 300);
    for (let i=0;i<7;i++) gate=updateCaptureGate(gate,square(.2),400,300);
    expect(gate.stableFrames).toBe(8);
    gate=disarmCaptureGate(gate,square(.2));
    for (let i=0;i<10;i++) gate=updateCaptureGate(gate,square(.201),400,300);
    expect(gate.armed).toBe(false);
    gate=updateCaptureGate(gate,square(.4),400,300); expect(gate.armed).toBe(true);
    gate=disarmCaptureGate(gate,square(.4));
    for (let i=0;i<4;i++) gate=updateCaptureGate(gate,null,400,300);
    expect(gate.armed).toBe(false);
    gate=updateCaptureGate(gate,null,400,300); expect(gate.armed).toBe(true);
  });
});

describe('SmartScan auto-crop dimensions', () => {
  it('uses the longer opposite edges after trimming while leaving manual crop sizing unchanged', async () => {
    const { computeWarpSize, trimQuad } = await import('../src/lib/engine.js');
    const q = [{x:.1,y:.1},{x:.8,y:.2},{x:.9,y:.8},{x:.1,y:.9}];
    const trimmed = trimQuad(q);
    const auto = computeWarpSize(200, 100, trimmed, { smartEdges:true, maxEdge:1000 });
    const edge = (a,b) => Math.hypot((a.x-b.x)*200,(a.y-b.y)*100);
    expect(auto.width).toBe(Math.round(Math.max(edge(trimmed[0],trimmed[1]),edge(trimmed[3],trimmed[2]))));
    expect(auto.height).toBe(Math.round(Math.max(edge(trimmed[0],trimmed[3]),edge(trimmed[1],trimmed[2]))));
    const manual = computeWarpSize(200,100,q,{ maxEdge:1000 });
    expect(manual.width).toBeLessThan(auto.width);
  });
});

describe('camera object-cover mapping', () => {
  it('maps a wide camera into portrait and reverses visible tap coordinates', async () => {
    const { coverGeometry } = await import('../src/lib/focusTracking.js');
    const width=375,height=812,vw=1920,vh=1080;
    const {scale,offsetX,offsetY}=coverGeometry(width,height,vw,vh);
    expect(scale).toBeCloseTo(height/vh);
    expect(offsetX).toBeLessThan(0);
    expect(offsetY).toBeCloseTo(0);
    const point={x:.55,y:.6};
    const x=point.x*vw*scale+offsetX, y=point.y*vh*scale+offsetY;
    const mapped=videoPoint(x,y,{left:0,top:0,width,height},vw,vh,'cover');
    expect(mapped.x).toBeCloseTo(point.x); expect(mapped.y).toBeCloseTo(point.y);
  });
  it('maps a portrait video into a wide viewport with vertical crop', async () => {
    const { coverGeometry } = await import('../src/lib/focusTracking.js');
    const g=coverGeometry(812,375,1080,1920);
    expect(g.scale).toBeCloseTo(812/1080);expect(g.offsetY).toBeLessThan(0);expect(g.offsetX).toBeCloseTo(0);
    expect(videoPoint(406,187.5,{left:0,top:0,width:812,height:375},1080,1920,'cover')).toEqual({x:.5,y:.5});
    expect(coverGeometry(0,375,1080,1920)).toBeNull();
  });
});
