import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Wand2, RotateCw, RotateCcw, Maximize, MousePointer2, Move } from 'lucide-react';
import { getDisplayCanvas, getSourceInfo } from '../lib/renderer.js';
import { sourceToDisplayCorners, displayToSourceCorners, displayPointToSource } from '../lib/coords.js';
import { clampPoint, translateQuad } from '../lib/quad.js';
import { defaultDocCorners, defaultCardCorners } from '../lib/engine.js';
import { ID_CARD } from '../lib/constants.js';
import { cn } from '../lib/utils.js';

const CORNER_LABELS = ['Top-left corner', 'Top-right corner', 'Bottom-right corner', 'Bottom-left corner'];
const LOUPE_SIZE = 168;

/**
 * Interactive 4-corner perspective cropper.
 *
 * Props:
 *  - page: { source, corners (source-space normalised TL,TR,BR,BL), rotation, srcW, srcH }
 *  - onChange({ corners, rotation })  — emitted continuously while editing
 *  - idCard: boolean — ID card framing (hint + no auto-detect)
 *  - onAutoDetect: () => Promise<corners|null> — optional auto corner detection
 *  - maxHeight: CSS number (px) — preferred stage height cap
 */
export default function CropStage({ page, onChange, idCard = false, onAutoDetect = null, maxHeight = null, className = '', fullImageReset = false }) {
  const stageWrapRef = useRef(null);
  const stageRef = useRef(null);
  const loupeCanvasRef = useRef(null);
  const [displayCanvas, setDisplayCanvas] = useState(null);
  const [displayRes, setDisplayRes] = useState(null); // {w,h} native size of display canvas
  const [srcCanvas, setSrcCanvas] = useState(null);
  const [box, setBox] = useState({ w: 0, h: 0 });
  const [dragging, setDragging] = useState(null); // { type:'corner', index } | { type:'quad', ... }
  const [dispCorners, setDispCorners] = useState(null);
  const [hoverIdx, setHoverIdx] = useState(-1);
  const [detecting, setDetecting] = useState(false);
  const [hintVisible, setHintVisible] = useState(true);

  const rotation = (((Math.round((page.rotation || 0) / 90) * 90) % 360) + 360) % 360;
  const srcW = page.srcW || 1;
  const srcH = page.srcH || 1;

  const dragRef = useRef(null);
  const latest = useRef({ dispCorners, rotation, page });
  latest.current = { dispCorners, rotation, page };

  /* ---------- Load rotated display canvas + source canvas ---------- */
  useEffect(() => {
    let cancelled = false;
    setDisplayCanvas(null);
    (async () => {
      try {
        const [disp, srcInfo] = await Promise.all([
          getDisplayCanvas(page.source, rotation, 1600),
          getSourceInfo(page.source),
        ]);
        if (cancelled) return;
        setDisplayCanvas(disp);
        setDisplayRes({ w: disp.width, h: disp.height });
        setSrcCanvas(srcInfo.canvas);
      } catch {
        /* parent shows error */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [page.source, rotation]);

  /* ---------- Sync display corners from props ---------- */
  useEffect(() => {
    if (dragRef.current) return; // don't fight the active drag
    if (!page.corners) return;
    setDispCorners(sourceToDisplayCorners(page.corners, rotation));
  }, [page.corners, rotation]);

  /* ---------- Fit image box inside available width ---------- */
  useLayoutEffect(() => {
    if (!displayRes) return undefined;
    const wrap = stageWrapRef.current;
    if (!wrap) return undefined;
    const compute = () => {
      const availW = wrap.clientWidth || 320;
      const cap = maxHeight || Math.max(260, window.innerHeight * (window.innerWidth < 640 ? 0.5 : 0.56));
      const aspect = displayRes.w / displayRes.h;
      let w = availW;
      let h = w / aspect;
      if (h > cap) {
        h = cap;
        w = h * aspect;
      }
      setBox({ w: Math.round(w), h: Math.round(h) });
    };
    compute();
    const ro = new ResizeObserver(compute);
    ro.observe(wrap);
    window.addEventListener('resize', compute);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', compute);
    };
  }, [displayRes, maxHeight]);

  /* ---------- Emit corners back to source space ---------- */
  const emitCorners = useCallback(
    (displayCorners) => {
      const r = latest.current.rotation;
      onChange({ corners: displayToSourceCorners(displayCorners, r), rotation: r });
    },
    [onChange],
  );

  /* ---------- Pointer interaction ---------- */
  const pointerToNorm = useCallback((clientX, clientY) => {
    const rect = stageRef.current.getBoundingClientRect();
    return {
      x: (clientX - rect.left) / rect.width,
      y: (clientY - rect.top) / rect.height,
    };
  }, []);

  const onPointerDown = useCallback(
    (e) => {
      if (e.button !== undefined && e.button !== 0) return;
      if (!dispCorners || !stageRef.current) return;
      const rect = stageRef.current.getBoundingClientRect();
      const p = pointerToNorm(e.clientX, e.clientY);
      const px = p.x * rect.width;
      const py = p.y * rect.height;
      const hitR = e.pointerType === 'touch' ? 34 : 24;

      let hit = -1;
      let best = hitR;
      dispCorners.forEach((c, i) => {
        const d = Math.hypot(c.x * rect.width - px, c.y * rect.height - py);
        if (d < best) {
          best = d;
          hit = i;
        }
      });

      if (hit >= 0) {
        e.preventDefault();
        dragRef.current = { type: 'corner', index: hit };
        setDragging({ type: 'corner', index: hit });
        setHoverIdx(hit);
        setHintVisible(false);
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          /* ignore */
        }
        return;
      }

      // Inside quad → drag whole selection
      let inside = false;
      for (let i = 0, j = 3; i < 4; j = i++) {
        const xi = dispCorners[i].x;
        const yi = dispCorners[i].y;
        const xj = dispCorners[j].x;
        const yj = dispCorners[j].y;
        if (yi > p.y !== yj > p.y && p.x < ((xj - xi) * (p.y - yi)) / (yj - yi) + xi) inside = !inside;
      }
      if (inside) {
        e.preventDefault();
        dragRef.current = {
          type: 'quad',
          start: p,
          startCorners: dispCorners.map((c) => ({ ...c })),
        };
        setDragging({ type: 'quad' });
        setHintVisible(false);
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          /* ignore */
        }
      }
    },
    [dispCorners, pointerToNorm],
  );

  const onPointerMove = useCallback(
    (e) => {
      const drag = dragRef.current;
      if (!drag || !stageRef.current) return;
      const p = pointerToNorm(e.clientX, e.clientY);
      if (drag.type === 'corner') {
        const cur = latest.current.dispCorners;
        if (!cur) return;
        const next = cur.map((c, i) => (i === drag.index ? { x: clamp01(p.x), y: clamp01(p.y) } : c));
        setDispCorners(next);
        emitCorners(next);
      } else if (drag.type === 'quad') {
        const dx = p.x - drag.start.x;
        const dy = p.y - drag.start.y;
        const next = translateQuad(drag.startCorners, dx, dy);
        setDispCorners(next);
        emitCorners(next);
      }
    },
    [emitCorners, pointerToNorm],
  );

  const endDrag = useCallback((e) => {
    if (!dragRef.current) return;
    dragRef.current = null;
    setDragging(null);
    try {
      e?.currentTarget?.releasePointerCapture?.(e.pointerId);
    } catch {
      /* ignore */
    }
  }, []);

  /* ---------- Loupe (magnifier) ---------- */
  const activeCorner = useMemo(() => {
    if (dragging?.type === 'corner' && dispCorners) return dragging.index;
    if (hoverIdx >= 0 && dispCorners) return hoverIdx;
    return -1;
  }, [dragging, hoverIdx, dispCorners]);

  // Pre-computed loupe scale: magnify on-screen pixels by ZOOM
  const fitScale = useMemo(() => {
    if (!displayRes || !box.w) return 1;
    const fullW = rotation === 90 || rotation === 270 ? srcH : srcW;
    return box.w / fullW;
  }, [displayRes, box.w, rotation, srcW, srcH]);

  useEffect(() => {
    const canvas = loupeCanvasRef.current;
    const corner = activeCorner >= 0 && dispCorners ? dispCorners[activeCorner] : null;
    if (!canvas || !srcCanvas || !corner) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const size = LOUPE_SIZE;
    if (canvas.width !== size * dpr) {
      canvas.width = size * dpr;
      canvas.height = size * dpr;
    }
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, size, size);
    ctx.fillStyle = '#101917';
    ctx.fillRect(0, 0, size, size);

    // The source pixel under this display-space corner
    const sp = displayPointToSource(corner, rotation);
    const sx = sp.x * srcCanvas.width;
    const sy = sp.y * srcCanvas.height;

    const ZOOM = 2.7;
    const s = Math.max(0.05, fitScale * ZOOM * dpr);
    ctx.save();
    ctx.translate((size / 2) * dpr, (size / 2) * dpr);
    ctx.scale(s, s);
    ctx.rotate((rotation * Math.PI) / 180);
    ctx.translate(-sx, -sy);
    ctx.imageSmoothingEnabled = s < 1.2;
    ctx.drawImage(srcCanvas, 0, 0);
    ctx.restore();

    // Crosshair at the exact corner point
    const c = size / 2;
    ctx.strokeStyle = 'rgba(25, 181, 150, 0.95)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(c - 22, c);
    ctx.lineTo(c - 6, c);
    ctx.moveTo(c + 6, c);
    ctx.lineTo(c + 22, c);
    ctx.moveTo(c, c - 22);
    ctx.lineTo(c, c -6);
    ctx.moveTo(c, c + 6);
    ctx.lineTo(c, c + 22);
    ctx.stroke();
    ctx.fillStyle = '#19B596';
    ctx.beginPath();
    ctx.arc(c, c, 3, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }, [activeCorner, dispCorners, srcCanvas, rotation, fitScale]);

  /* ---------- Actions ---------- */
  const rotateBy = (deg) => {
    // Corners remain attached to the source image; only the display rotation changes.
    const nextRotation = (((rotation + deg) % 360) + 360) % 360;
    setHintVisible(false);
    onChange({ corners: page.corners, rotation: nextRotation });
  };

  const handleAutoDetect = async () => {
    if (!onAutoDetect || detecting) return;
    setDetecting(true);
    try {
      const corners = await onAutoDetect();
      if (corners) {
        onChange({ corners, rotation });
        setHintVisible(false);
      }
    } finally {
      setDetecting(false);
    }
  };

  const handleReset = () => {
    const def = defaultCornersFor(page, idCard, rotation);
    onChange({ corners: fullImageReset && !idCard ? defaultDocCorners(0) : def.sourceCorners, rotation });
  };

  const handleNudge = (index, dx, dy) => {
    const cur = latest.current.dispCorners;
    if (!cur) return;
    const next = cur.map((c, i) => (i === index ? clampPoint({ x: c.x + dx, y: c.y + dy }) : c));
    setDispCorners(next);
    emitCorners(next);
  };

  const ready = displayCanvas && dispCorners && box.w > 0;

  return (
    <div className={cn('w-full select-none', className)}>
      <div ref={stageWrapRef} className="w-full">
        <div
          className="relative mx-auto"
          style={{ width: ready ? box.w : '100%', height: ready ? box.h : undefined, aspectRatio: ready ? undefined : `${displayRes?.w || 3} / ${displayRes?.h || 4}` }}
        >
          {/* Stage */}
          <div
            ref={stageRef}
            className="crop-stage relative h-full w-full overflow-visible rounded-2xl"
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={endDrag}
            onPointerCancel={endDrag}
            onPointerLeave={(e) => {
              if (!dragRef.current) setHoverIdx(-1);
            }}
            data-testid="crop-stage"
          >
            {displayCanvas ? (
              <canvas
                ref={(el) => {
                  if (!el) return;
                  if (el.width !== displayCanvas.width || el.height !== displayCanvas.height) {
                    el.width = displayCanvas.width;
                    el.height = displayCanvas.height;
                  }
                  const ctx = el.getContext('2d');
                  ctx.drawImage(displayCanvas, 0, 0);
                }}
                className="drag-none block h-full w-full rounded-2xl bg-ink-900 shadow-card"
                aria-label="Document to crop. Drag the corner handles to select the page edges."
              />
            ) : (
              <div className="h-full min-h-[260px] w-full rounded-2xl bg-ink-100" />
            )}

            {/* Overlay: dim outside + quad outline */}
            {ready && (
              <svg className="pointer-events-none absolute inset-0 h-full w-full overflow-visible" viewBox={`0 0 ${box.w} ${box.h}`} preserveAspectRatio="none" aria-hidden="true">
                <defs>
                  <mask id="crop-hole-mask">
                    <rect x="0" y="0" width={box.w} height={box.h} fill="white" />
                    <polygon
                      points={dispCorners.map((c) => `${c.x * box.w},${c.y * box.h}`).join(' ')}
                      fill="black"
                    />
                  </mask>
                </defs>
                <rect x="0" y="0" width={box.w} height={box.h} fill="rgba(8, 18, 16, 0.55)" mask="url(#crop-hole-mask)" rx="16" />
                {/* Rule-of-thirds guides inside the quad */}
                <g stroke="rgba(255,255,255,0.28)" strokeWidth="1" strokeDasharray="4 5">
                  {[1, 2].map((k) => (
                    <g key={k}>
                      <line
                        x1={(dispCorners[0].x + (dispCorners[1].x - dispCorners[0].x) * (k / 3)) * box.w}
                        y1={(dispCorners[0].y + (dispCorners[1].y - dispCorners[0].y) * (k / 3)) * box.h}
                        x2={(dispCorners[3].x + (dispCorners[2].x - dispCorners[3].x) * (k / 3)) * box.w}
                        y2={(dispCorners[3].y + (dispCorners[2].y - dispCorners[3].y) * (k / 3)) * box.h}
                      />
                      <line
                        x1={(dispCorners[0].x + (dispCorners[3].x - dispCorners[0].x) * (k / 3)) * box.w}
                        y1={(dispCorners[0].y + (dispCorners[3].y - dispCorners[0].y) * (k / 3)) * box.h}
                        x2={(dispCorners[1].x + (dispCorners[2].x - dispCorners[1].x) * (k / 3)) * box.w}
                        y2={(dispCorners[1].y + (dispCorners[2].y - dispCorners[1].y) * (k / 3)) * box.h}
                      />
                    </g>
                  ))}
                </g>
                <polygon
                  points={dispCorners.map((c) => `${c.x * box.w},${c.y * box.h}`).join(' ')}
                  fill="none"
                  stroke="#19B596"
                  strokeWidth="2.5"
                  strokeLinejoin="round"
                />
              </svg>
            )}

            {/* Corner handles */}
            {ready &&
              dispCorners.map((c, i) => {
                const active = activeCorner === i || dragging?.index === i;
                return (
                  <div
                    key={i}
                    role="button"
                    tabIndex={0}
                    aria-label={`${CORNER_LABELS[i]} — drag or use arrow keys to adjust`}
                    data-testid={`corner-${i}`}
                    className="absolute flex h-11 w-11 cursor-grab items-center justify-center rounded-full outline-none focus-visible:ring-4 focus-visible:ring-primary/50 active:cursor-grabbing"
                    style={{ left: c.x * box.w, top: c.y * box.h, transform: 'translate(-50%, -50%)', touchAction: 'none' }}
                    onKeyDown={(e) => {
                      const step = e.shiftKey ? 0.02 : 0.005;
                      let dx = 0;
                      let dy = 0;
                      if (e.key === 'ArrowLeft') dx = -step;
                      else if (e.key === 'ArrowRight') dx = step;
                      else if (e.key === 'ArrowUp') dy = -step;
                      else if (e.key === 'ArrowDown') dy = step;
                      if (dx || dy) {
                        e.preventDefault();
                        handleNudge(i, dx, dy);
                        setHintVisible(false);
                      }
                    }}
                  >
                    <span
                      className={cn(
                        'block rounded-full border-[3px] border-white bg-primary shadow-[0_3px_10px_rgba(8,18,16,0.45)] transition-all duration-100',
                        active ? 'h-6 w-6 scale-110 ring-4 ring-primary/35' : 'h-[22px] w-[22px]',
                      )}
                    />
                  </div>
                );
              })}

            {/* Hint pill — top-centred so it never covers the bottom corner handles */}
            {ready && hintVisible && (
              <div className="pointer-events-none absolute inset-x-0 top-3 flex justify-center px-3">
                <div className="inline-flex items-center gap-1.5 rounded-full bg-ink/75 px-3 py-1.5 text-[11px] font-semibold text-white backdrop-blur-sm">
                  <MousePointer2 size={13} /> Drag corners to match the {idCard ? 'card' : 'page'} edges <span className="hidden sm:inline">· drag inside to move</span>
                </div>
              </div>
            )}

            {/* Loupe */}
            {ready && activeCorner >= 0 && dispCorners && srcCanvas && (
              <LoupeOverlay
                corner={dispCorners[activeCorner]}
                index={activeCorner}
                boxW={box.w}
                boxH={box.h}
                canvasRef={loupeCanvasRef}
              />
            )}
          </div>
        </div>
      </div>

      {/* Toolbar */}
      <div className="mt-3 flex flex-wrap items-center justify-center gap-1.5 sm:gap-2">
        <button type="button" className="btn-white px-3 py-2 text-[12.5px]" onClick={() => rotateBy(-90)} title="Rotate left">
          <RotateCcw size={16} /> <span className={fullImageReset ? 'inline' : 'hidden xs:inline sm:inline'}>{fullImageReset ? 'Left' : 'Rotate left'}</span>
        </button>
        <button type="button" className="btn-white px-3 py-2 text-[12.5px]" onClick={() => rotateBy(90)} title="Rotate right">
          <RotateCw size={16} /> <span className={fullImageReset ? 'inline' : 'hidden xs:inline sm:inline'}>{fullImageReset ? 'Right' : 'Rotate right'}</span>
        </button>
        {onAutoDetect && !idCard && (
          <button type="button" className="btn-soft px-3 py-2 text-[12.5px]" onClick={handleAutoDetect} disabled={detecting}>
            {detecting ? <span className="h-4 w-4 animate-spin rounded-full border-2 border-primary/30 border-t-primary" /> : <Wand2 size={16} />}
            {fullImageReset ? 'Auto Crop' : 'Auto-detect edges'}
          </button>
        )}
        <button type="button" className={cn(fullImageReset ? 'btn-white' : 'btn-ghost', 'px-3 py-2 text-[12.5px]')} onClick={handleReset} title="Reset selection">
          <Maximize size={15} /> {fullImageReset ? 'All' : 'Reset'}
        </button>
        {idCard && (
          <span className="ml-1 hidden items-center gap-1 rounded-full bg-sky-50 px-2.5 py-1 text-[11px] font-semibold text-sky-700 sm:inline-flex">
            <Move size={12} /> Card aspect locked (85.6 × 54 mm)
          </span>
        )}
      </div>
    </div>
  );
}

function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/* ------------------------------------------------------------------ */
/* Loupe overlay                                                        */
/* ------------------------------------------------------------------ */
function LoupeOverlay({ corner, index, boxW, boxH, canvasRef }) {
  const size = LOUPE_SIZE;
  const cx = corner.x * boxW;
  const cy = corner.y * boxH;
  // Prefer placing above the corner; flip below when there's no room.
  const margin = 14;
  let left = cx - size / 2;
  left = Math.max(-8, Math.min(boxW - size + 8, left));
  let top = cy - size - margin - 12;
  if (top < -size * 0.35) top = cy + margin + 12;
  return (
    <div
      className="pointer-events-none absolute z-20 overflow-hidden rounded-full border-[3px] border-white bg-ink-900 shadow-[0_14px_36px_rgba(8,18,16,0.55)]"
      style={{ left, top, width: size, height: size }}
      aria-hidden="true"
      data-testid="loupe"
    >
      <canvas ref={canvasRef} style={{ width: size, height: size, display: 'block' }} />
      <span className="absolute left-1/2 top-1.5 -translate-x-1/2 rounded-full bg-ink/70 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider text-white">
        {CORNER_LABELS[index].split('-').map((s) => s[0]).join('')}
      </span>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Default corners helper (source space)                               */
/* ------------------------------------------------------------------ */
function defaultCornersFor(page, idCard, rotation) {
  const w = page.srcW || 1000;
  const h = page.srcH || 1000;
  if (idCard) {
    return { sourceCorners: defaultCardCorners(w, h, ID_CARD.aspect) };
  }
  // Full frame with a small inset; if the image is rotated 90/270 the framing is
  // the same in source space (inset corners are symmetric).
  return { sourceCorners: defaultDocCorners(0.012) };
}
