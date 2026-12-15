import { useEffect, useId, useRef } from 'react';
import type { GradeParams } from '../../shared/types';
import { PRESETS } from '../../shared/presets';
import type { Photo } from '../lib/types';
import { categoryLabel } from '../lib/labels';
import { CompareSlider } from './CompareSlider';
import { FineTune } from './FineTune';

interface Props {
  photo: Photo;
  index: number;
  total: number;
  busy: boolean;
  downloading: boolean;
  onClose: () => void;
  onNavigate: (delta: number) => void;
  onParams: (id: string, p: GradeParams) => void;
  onReset: (id: string) => void;
  onPreset: (id: string, presetId: string) => void;
  onCopyToAll: (id: string) => void;
  onExportLut: (id: string) => void;
  onDownload: (id: string) => void;
}

export function Editor(p: Props) {
  const { photo } = p;
  const uid = useId();
  const closeRef = useRef<HTMLButtonElement>(null);
  const look = photo.look;

  useEffect(() => {
    closeRef.current?.focus();
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      const typing = t && (t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA' || t.getAttribute('role') === 'slider');
      if (e.key === 'Escape') p.onClose();
      else if (!typing && e.key === 'ArrowLeft') p.onNavigate(-1);
      else if (!typing && e.key === 'ArrowRight') p.onNavigate(1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [p]);

  const presetMatch = look
    ? PRESETS.find((pr) => pr.name === look.lookName && JSON.stringify(pr.params) === JSON.stringify(look.params))
    : undefined;

  return (
    <div className="editor-backdrop" role="presentation">
      <div className="editor" role="dialog" aria-modal="true" aria-labelledby={`${uid}-title`} data-testid="editor">
        <header className="editor-top">
          <div className="editor-title">
            <h2 id={`${uid}-title`}>{look?.lookName ?? photo.name}</h2>
            <div className="editor-sub">
              {look && <span className="badge badge-cat inline" data-cat={look.category}>{categoryLabel(look.category)}</span>}
              {look?.edited && <span className="badge badge-edited inline">Edited</span>}
              <span className="muted small" title={photo.name}>
                {photo.name} · {photo.width}×{photo.height}
              </span>
            </div>
          </div>
          <div className="editor-nav">
            <button type="button" className="icon-btn" onClick={() => p.onNavigate(-1)} disabled={p.total < 2} aria-label="Previous photo">
              ‹
            </button>
            <span className="muted small">
              {p.index + 1} / {p.total}
            </span>
            <button type="button" className="icon-btn" onClick={() => p.onNavigate(1)} disabled={p.total < 2} aria-label="Next photo">
              ›
            </button>
            <button type="button" ref={closeRef} className="btn btn-ghost btn-sm" onClick={p.onClose} data-testid="editor-close" aria-label="Close editor">
              Done ✕
            </button>
          </div>
        </header>

        <div className="editor-body">
          <div className="editor-view">
            {look ? (
              <CompareSlider
                before={photo.previewUrl}
                after={photo.gradedUrl ?? photo.previewUrl}
                width={photo.preview.width}
                height={photo.preview.height}
                busy={p.busy}
              />
            ) : (
              <div className="editor-empty">
                <img src={photo.previewUrl} alt={photo.name} />
                <p>Grade this photo first, or pick a preset on the right to start editing.</p>
              </div>
            )}
            {photo.ai?.reasoning && (
              <p className="editor-reason">
                <strong>Why this look:</strong> {photo.ai.reasoning}
              </p>
            )}
          </div>

          <aside className="editor-panel" aria-label="Fine-tune">
            <div className="ft-presets">
              <label className="field-label" htmlFor={`${uid}-preset`}>
                Look preset
              </label>
              <div className="select-wrap">
                <select
                  id={`${uid}-preset`}
                  data-testid="preset-select"
                  value={presetMatch?.id ?? ''}
                  onChange={(e) => e.target.value && p.onPreset(photo.id, e.target.value)}
                >
                  <option value="">{look ? (look.edited ? 'Custom' : `AI: ${look.lookName}`) : 'Choose a preset…'}</option>
                  {PRESETS.map((pr) => (
                    <option key={pr.id} value={pr.id}>
                      {pr.name} · {categoryLabel(pr.category)}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {look && (
              <div className="ft-scroll">
                <FineTune params={look.params} onChange={(params) => p.onParams(photo.id, params)} />
              </div>
            )}

            <footer className="editor-actions">
              <div className="row gap-sm wrap">
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => p.onReset(photo.id)} disabled={!photo.ai || !look?.edited}>
                  Reset to AI look
                </button>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => p.onCopyToAll(photo.id)} disabled={!look || p.total < 2} data-testid="copy-look-all">
                  Copy look to all photos
                </button>
              </div>
              <div className="row gap-sm wrap">
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => p.onExportLut(photo.id)} disabled={!look} data-testid="export-lut">
                  Export LUT (.cube)
                </button>
                <button type="button" className="btn btn-primary btn-sm" onClick={() => p.onDownload(photo.id)} disabled={!look || p.downloading} data-testid="download-photo">
                  {p.downloading ? 'Rendering full-res…' : 'Download full-res'}
                </button>
              </div>
            </footer>
          </aside>
        </div>
      </div>
    </div>
  );
}
