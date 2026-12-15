import { useId } from 'react';
import { VIBES, type BatchMode, type VibeId } from '../../shared/types';
import { Section } from './Section';

interface Props {
  vibe: VibeId;
  notes: string;
  mode: BatchMode;
  onVibe: (v: VibeId) => void;
  onNotes: (n: string) => void;
  onMode: (m: BatchMode) => void;
}

export function StylePanel({ vibe, notes, mode, onVibe, onNotes, onMode }: Props) {
  const id = useId();
  return (
    <Section step="2" title="The vibe">
      <div className="chips" role="group" aria-label="Vibe">
        {VIBES.map((v) => (
          <button
            key={v.id}
            type="button"
            className={`chip ${vibe === v.id ? 'active' : ''} ${v.id === 'auto' ? 'chip-auto' : ''}`}
            aria-pressed={vibe === v.id}
            data-testid={`vibe-${v.id}`}
            onClick={() => onVibe(v.id)}
          >
            {v.id === 'auto' && <span aria-hidden="true">✦ </span>}
            {v.label}
          </button>
        ))}
      </div>

      <label className="field-label" htmlFor={`${id}-notes`}>
        Notes for the AI <span className="muted">(optional)</span>
      </label>
      <textarea
        id={`${id}-notes`}
        rows={3}
        maxLength={600}
        placeholder="e.g. golden hour feel, keep skin natural, not too saturated"
        value={notes}
        onChange={(e) => onNotes(e.target.value)}
      />

      <span className="field-label" id={`${id}-mode`}>
        Looks
      </span>
      <div className="segmented" role="radiogroup" aria-labelledby={`${id}-mode`}>
        <button
          type="button"
          role="radio"
          aria-checked={mode === 'per-photo'}
          className={mode === 'per-photo' ? 'active' : ''}
          data-testid="mode-per-photo"
          onClick={() => onMode('per-photo')}
        >
          Per-photo looks
        </button>
        <button
          type="button"
          role="radio"
          aria-checked={mode === 'unified'}
          className={mode === 'unified' ? 'active' : ''}
          data-testid="mode-unified"
          onClick={() => onMode('unified')}
        >
          One consistent look
        </button>
      </div>
      <p className="hint">
        {mode === 'per-photo'
          ? 'The AI picks the best grade for each photo individually.'
          : 'One consistent look for the whole set, great for weddings and events.'}
      </p>
    </Section>
  );
}
