import { type ReactNode } from 'react';

export function Section({ id, title, intro, children }: { id: string; title: string; intro: ReactNode; children: ReactNode }) {
  return (
    <section className="settings-section" id={id} aria-labelledby={`${id}-title`}>
      <div className="settings-intro">
        <h2 id={`${id}-title`}>{title}</h2>
        <p className="muted">{intro}</p>
      </div>
      <div className="settings-body">{children}</div>
    </section>
  );
}

// ---------------------------------------------------------------- machines
