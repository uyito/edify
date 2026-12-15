import { MAX_BATCH } from '../../shared/types';

export function EmptyState({ onPick, queued }: { onPick: () => void; queued: number }) {
  return (
    <div className="empty">
      <div className="empty-drop">
        <div className="empty-icon" aria-hidden="true">
          <svg width="44" height="44" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
            <rect x="3" y="3" width="18" height="18" rx="3" />
            <circle cx="8.5" cy="8.5" r="1.8" />
            <path d="M21 15l-5-5L5 21" />
          </svg>
        </div>
        <h2>Drop your photos here</h2>
        <p className="muted">
          JPG, PNG or WebP · up to {MAX_BATCH} per batch{queued > 0 ? ` · ${queued} waiting in the queue` : ''}
        </p>
        <button type="button" className="btn btn-primary" onClick={onPick}>
          Choose photos
        </button>
      </div>
      <ol className="steps">
        <li>
          <span className="step-num">1</span>
          <div>
            <h3>Add photos</h3>
            <p>Drop in up to {MAX_BATCH} photos. Originals stay full-res on your device.</p>
          </div>
        </li>
        <li>
          <span className="step-num">2</span>
          <div>
            <h3>Pick a vibe</h3>
            <p>Wedding, rave, retro, B&amp;W… or let your AI decide. Add notes if you like.</p>
          </div>
        </li>
        <li>
          <span className="step-num">3</span>
          <div>
            <h3>Grade &amp; export</h3>
            <p>The AI picks the grade, you fine-tune, then download everything as a ZIP.</p>
          </div>
        </li>
      </ol>
      <p className="empty-foot muted small">
        Your AI only chooses grading numbers. Edify applies them itself, so people in your photos are never redrawn.
      </p>
    </div>
  );
}
