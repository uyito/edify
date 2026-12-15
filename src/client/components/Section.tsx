import type { ReactNode } from 'react';

export function Section({ step, title, aside, children }: { step?: string; title: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <section className="section" aria-label={title}>
      <header className="section-head">
        <h2>
          {step && <span className="step">{step}</span>}
          {title}
        </h2>
        {aside}
      </header>
      {children}
    </section>
  );
}
