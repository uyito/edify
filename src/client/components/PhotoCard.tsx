import { memo, type CSSProperties } from 'react';
import { useDialKit } from 'dialkit';
import type { Photo } from '../lib/types';
import { categoryLabel } from '../lib/labels';

interface Props {
  photo: Photo;
  index: number;
  onOpen: (id: string) => void;
  onRetry: (id: string) => void;
  onRemove: (id: string) => void;
  onDownload: (id: string) => void;
  downloading: boolean;
}

export const PhotoCard = memo(function PhotoCard({ photo, index, onOpen, onRetry, onRemove, onDownload, downloading }: Props) {
  const graded = photo.status === 'graded' && photo.look;
  const src = graded && photo.gradedUrl ? photo.gradedUrl : photo.previewUrl;
  const pending = graded && !photo.gradedUrl;
  // Live tuning controls (DialKit). Defaults match styles.css; the panel only shows in development.
  const dial = useDialKit('Photo card', {
    radius: [12, 0, 32, 1],
    image: {
      aspect: { type: 'select', options: ['4 / 3', '3 / 2', '1 / 1', '16 / 9'], default: '4 / 3' },
      hoverZoom: [1.02, 1, 1.15, 0.01],
      zoomSeconds: [0.4, 0, 1.2, 0.05],
    },
  }, { id: 'photo-card' });
  const dialStyle = {
    '--card-radius': `${dial.radius}px`,
    '--card-media-aspect': dial.image.aspect,
    '--card-hover-zoom': dial.image.hoverZoom,
    '--card-zoom-duration': `${dial.image.zoomSeconds}s`,
  } as CSSProperties;
  return (
    <article
      className={`card status-${photo.status}`}
      style={dialStyle}
      data-testid="photo-card"
      data-status={photo.status}
      data-photo-id={photo.id}
      aria-label={`Photo ${index + 1}: ${photo.name}`}
    >
      <button
        type="button"
        className="card-media"
        onClick={() => onOpen(photo.id)}
        aria-label={`Open ${photo.name} in the editor`}
      >
        <img src={src} alt={photo.name} loading="lazy" draggable={false} />
        {photo.status === 'analyzing' && (
          <div className="card-overlay">
            <span className="spinner" aria-hidden="true" />
            <span>Analyzing…</span>
          </div>
        )}
        {pending && <div className="card-overlay subtle"><span className="spinner" aria-hidden="true" /></div>}
        {graded && <span className="badge badge-cat" data-cat={photo.look!.category}>{categoryLabel(photo.look!.category)}</span>}
        {photo.look?.edited && <span className="badge badge-edited">Edited</span>}
        <span className="card-index">{index + 1}</span>
      </button>

      <div className="card-body">
        {graded ? (
          <>
            <h3 className="look-name" data-testid="look-name" title={photo.look!.lookName}>
              {photo.look!.lookName}
            </h3>
            {photo.ai?.reasoning && <p className="reasoning">{photo.ai.reasoning}</p>}
          </>
        ) : (
          <h3 className="file-name" title={photo.name}>
            {photo.name}
          </h3>
        )}
        {photo.status === 'ready' && <p className="muted small">Ready to grade · {photo.width}×{photo.height}</p>}
        {photo.status === 'error' && (
          <div className="photo-error" data-testid="photo-error" role="alert">
            <span>{photo.error || 'Something went wrong'}</span>
            <button type="button" className="btn btn-sm btn-ghost" onClick={() => onRetry(photo.id)}>
              Retry
            </button>
          </div>
        )}
        {photo.maskError && <p className="hint hint-warn small">Background unchanged: {photo.maskError}</p>}
      </div>

      <div className="card-actions">
        {graded && (
          <button type="button" className="mini-btn" onClick={() => onOpen(photo.id)}>
            Edit
          </button>
        )}
        {graded && (
          <button type="button" className="mini-btn" onClick={() => onDownload(photo.id)} disabled={downloading}>
            {downloading ? 'Saving…' : 'Download'}
          </button>
        )}
        <button type="button" className="mini-btn subtle" onClick={() => onRemove(photo.id)} aria-label={`Remove ${photo.name}`} disabled={photo.status === 'analyzing'}>
          Remove
        </button>
      </div>
    </article>
  );
});
