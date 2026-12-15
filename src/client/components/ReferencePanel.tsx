import { useId, useRef } from 'react';
import { ACCEPT_ATTR } from '../lib/image';
import type { ReferenceState } from '../lib/types';
import { Section } from './Section';

interface Props {
  reference: ReferenceState | null;
  loading: boolean;
  error: string | null;
  onFile: (f: File) => void;
  onStrength: (n: number) => void;
  onClear: () => void;
}

export function ReferencePanel({ reference, loading, error, onFile, onStrength, onClear }: Props) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  return (
    <Section step="3" title="Match a reference" aside={<span className="muted small">optional</span>}>
      <p className="hint">Upload a photo whose colours you love. Edify transfers its palette onto every photo.</p>
      <input
        ref={input}
        id={`${id}-ref`}
        className="visually-hidden"
        type="file"
        accept={ACCEPT_ATTR}
        data-testid="reference-input"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) onFile(f);
          e.target.value = '';
        }}
      />
      {reference ? (
        <div className="ref-card">
          <img src={reference.url} alt={`Reference: ${reference.name}`} />
          <div className="ref-body">
            <div className="ref-name" title={reference.name}>
              {reference.name}
            </div>
            <label className="field-label" htmlFor={`${id}-strength`}>
              Strength <span className="val">{reference.strength}</span>
            </label>
            <input
              id={`${id}-strength`}
              type="range"
              min={0}
              max={100}
              value={reference.strength}
              onChange={(e) => onStrength(Number(e.target.value))}
            />
            <div className="row gap-sm">
              <button type="button" className="link-btn" onClick={() => input.current?.click()}>
                Replace
              </button>
              <button type="button" className="link-btn danger" onClick={onClear}>
                Remove
              </button>
            </div>
          </div>
        </div>
      ) : (
        <label htmlFor={`${id}-ref`} className="drop-mini" aria-busy={loading}>
          {loading ? 'Reading…' : '+ Choose reference photo'}
        </label>
      )}
      {error && (
        <p className="hint hint-warn" role="alert">
          {error}
        </p>
      )}
    </Section>
  );
}
