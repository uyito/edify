import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';

interface Props {
  before: string;
  after: string;
  width: number;
  height: number;
  busy?: boolean;
}

/** Before/after viewer with a draggable divider. Before on the left, after on the right. */
export function CompareSlider({ before, after, width, height, busy }: Props) {
  const outer = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState(50);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const dragging = useRef(false);

  // Fit the image's aspect ratio inside the available area.
  useEffect(() => {
    const el = outer.current;
    if (!el) return;
    const fit = () => {
      const r = el.getBoundingClientRect();
      const scale = Math.min(r.width / width, r.height / height);
      setSize({ w: Math.floor(width * scale), h: Math.floor(height * scale) });
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [width, height]);

  const moveTo = useCallback((clientX: number) => {
    const r = frame.current?.getBoundingClientRect();
    if (!r || r.width === 0) return;
    setPos(Math.max(0, Math.min(100, ((clientX - r.left) / r.width) * 100)));
  }, []);

  const onDown = (e: PointerEvent<HTMLDivElement>) => {
    dragging.current = true;
    e.currentTarget.setPointerCapture(e.pointerId);
    moveTo(e.clientX);
  };
  const onMove = (e: PointerEvent<HTMLDivElement>) => {
    if (dragging.current) moveTo(e.clientX);
  };
  const onUp = () => {
    dragging.current = false;
  };
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 10 : 2;
    if (e.key === 'ArrowLeft') setPos((p) => Math.max(0, p - step));
    else if (e.key === 'ArrowRight') setPos((p) => Math.min(100, p + step));
    else if (e.key === 'Home') setPos(0);
    else if (e.key === 'End') setPos(100);
    else return;
    e.preventDefault();
  };

  return (
    <div className="compare-outer" ref={outer}>
      {size && (
        <div
          className="compare"
          ref={frame}
          style={{ width: size.w, height: size.h }}
          onPointerDown={onDown}
          onPointerMove={onMove}
          onPointerUp={onUp}
          onPointerCancel={onUp}
          data-testid="compare-slider"
        >
          <img className="compare-img" src={before} alt="Before" draggable={false} />
          <img
            className="compare-img after"
            src={after}
            alt="After"
            draggable={false}
            style={{ clipPath: `inset(0 0 0 ${pos}%)` }}
          />
          <span className="compare-tag left" style={{ opacity: pos > 12 ? 1 : 0 }}>
            Before
          </span>
          <span className="compare-tag right" style={{ opacity: pos < 88 ? 1 : 0 }}>
            After
          </span>
          <div
            className="compare-divider"
            style={{ left: `${pos}%` }}
            role="slider"
            tabIndex={0}
            aria-label="Before/after divider"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(pos)}
            onKeyDown={onKey}
          >
            <span className="compare-handle" aria-hidden="true">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M9 6l-6 6 6 6M15 6l6 6-6 6" />
              </svg>
            </span>
          </div>
          {busy && <span className="compare-busy spinner" aria-label="Rendering" />}
        </div>
      )}
    </div>
  );
}
