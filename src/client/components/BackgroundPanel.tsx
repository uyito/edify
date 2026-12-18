import { useId } from 'react';
import type { BackgroundMode } from '../../shared/types';
import { ACCEPT_ATTR } from '../lib/image';
import type { BackgroundState } from '../lib/types';
import { Section } from './Section';

interface Props {
  bg: BackgroundState;
  canGenerate: boolean;
  providerLabel: string;
  generating: boolean;
  generateError: string | null;
  segmentNote: string | null;
  onChange: (patch: Partial<BackgroundState>) => void;
  onUpload: (f: File) => void;
  onGenerate: () => void;
}

const MODES: { id: BackgroundMode; label: string }[] = [
  { id: 'none', label: 'Off: keep original background' },
  { id: 'blur', label: 'Blur background' },
  { id: 'color', label: 'Solid colour' },
  { id: 'gradient', label: 'Gradient' },
  { id: 'image', label: 'Upload an image' },
  { id: 'ai', label: 'AI-generated from a prompt' },
];

export function BackgroundPanel(p: Props) {
  const id = useId();
  const { bg } = p;
  return (
    <Section step="4" title="Background" aside={<span className={`pill ${bg.mode === 'none' ? '' : 'pill-on'}`}>{bg.mode === 'none' ? 'Off' : 'On'}</span>}>
      <label className="field-label" htmlFor={`${id}-mode`}>
        Change background
      </label>
      <div className="select-wrap">
        <select
          id={`${id}-mode`}
          data-testid="bg-mode-select"
          value={bg.mode}
          onChange={(e) => p.onChange({ mode: e.target.value as BackgroundMode })}
        >
          {MODES.map((m) => (
            <option key={m.id} value={m.id} disabled={m.id === 'ai' && !p.canGenerate}>
              {m.label}
              {m.id === 'ai' && !p.canGenerate ? ' (needs OpenAI or Gemini)' : ''}
            </option>
          ))}
        </select>
      </div>

      {bg.mode === 'none' ? (
        <p className="hint">Off by default. Turn it on only if you want the background swapped.</p>
      ) : (
        <div className="bg-options">
          <p className="note-safe">
            <span aria-hidden="true">🛡</span> Only the background is replaced — the person&apos;s pixels are kept exactly.
          </p>

          {bg.mode === 'blur' && (
            <>
              <label>
                <input type="checkbox" checked={!!bg.adaptiveBlur}
                  onChange={(e) => p.onChange({ adaptiveBlur: e.target.checked })} />
                Adaptive blur per photo
              </label>
              {bg.adaptiveBlur ? <p className="hint">Uses each photo’s blur setting when a person is detected. Adjust it in Fine Tune.</p> : <>
                <label className="field-label" htmlFor={`${id}-blur`}>
                  Blur amount <span className="val">{bg.blurAmount}</span>
                </label>
                <input
                  id={`${id}-blur`}
                  type="range"
                  min={5}
                  max={100}
                  value={bg.blurAmount}
                  onChange={(e) => p.onChange({ blurAmount: Number(e.target.value) })}
                />
              </>}
            </>
          )}

          {(bg.mode === 'color' || bg.mode === 'gradient') && (
            <div className="row gap-md">
              <label className="color-field">
                <input type="color" value={bg.color} onChange={(e) => p.onChange({ color: e.target.value })} aria-label={bg.mode === 'color' ? 'Background colour' : 'Gradient start colour'} />
                <span>{bg.mode === 'color' ? 'Colour' : 'Top'}</span>
              </label>
              {bg.mode === 'gradient' && (
                <label className="color-field">
                  <input type="color" value={bg.color2} onChange={(e) => p.onChange({ color2: e.target.value })} aria-label="Gradient end colour" />
                  <span>Bottom</span>
                </label>
              )}
              <div
                className="swatch"
                aria-hidden="true"
                style={{ background: bg.mode === 'color' ? bg.color : `linear-gradient(180deg, ${bg.color}, ${bg.color2})` }}
              />
            </div>
          )}

          {bg.mode === 'image' && (
            <>
              <input
                id={`${id}-bgimg`}
                className="visually-hidden"
                type="file"
                accept={ACCEPT_ATTR}
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) p.onUpload(f);
                  e.target.value = '';
                }}
              />
              {bg.uploaded ? (
                <div className="bg-thumb">
                  <img src={bg.uploaded.url} alt="Uploaded background" />
                  <label htmlFor={`${id}-bgimg`} className="link-btn">
                    Replace image
                  </label>
                </div>
              ) : (
                <label htmlFor={`${id}-bgimg`} className="drop-mini">
                  + Choose background image
                </label>
              )}
              <p className="hint">It&apos;s cover-fitted to each photo.</p>
            </>
          )}

          {bg.mode === 'ai' && (
            <>
              <label className="field-label" htmlFor={`${id}-prompt`}>
                Describe the new background
              </label>
              <textarea
                id={`${id}-prompt`}
                rows={2}
                placeholder="e.g. soft sunset beach, out of focus"
                value={bg.prompt}
                onChange={(e) => p.onChange({ prompt: e.target.value })}
              />
              <button type="button" className="btn btn-ghost btn-sm" onClick={p.onGenerate} disabled={!p.canGenerate || p.generating || !bg.prompt.trim()}>
                {p.generating ? 'Generating…' : bg.generated ? 'Regenerate' : 'Generate background'}
              </button>
              {bg.generated && (
                <div className="bg-thumb">
                  <img src={bg.generated.url} alt={`Generated background: ${bg.generated.prompt}`} />
                </div>
              )}
              {p.generateError && (
                <p className="hint hint-warn" role="alert">
                  {p.generateError}
                </p>
              )}
            </>
          )}
          {p.segmentNote && <p className="hint">{p.segmentNote}</p>}
        </div>
      )}
      {!p.canGenerate && bg.mode !== 'none' && (
        <p className="hint muted">AI-generated backgrounds need OpenAI or Gemini; {p.providerLabel} can&apos;t create images.</p>
      )}
    </Section>
  );
}
