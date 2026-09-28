import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { sidebarAriaCurrent } from '../../components/shared/row-a11y';

type SidebarNavLinkProps = {
  active: boolean;
  /**
   * The row's section is open because a row beneath it is the current page:
   * half the selected tint and no `aria-current`, which stays with that row.
   */
  activeParent?: boolean;
  /** Work that needs attention behind this row, and how to announce it. */
  badge?: { count: number; label?: string; testId?: string };
  /**
   * A plain tally rather than an alert — how many things the row opens. Shown
   * only above zero, right-aligned in the quiet text colour.
   */
  count?: { value: number; label: string };
  /** A row nested under a section row, indented one step. */
  child?: boolean;
  /** The leading glyph; a nested row may carry a provider mark or nothing. */
  icon?: ReactNode;
  label: string;
  to: string;
};

/**
 * One row of a page list in the secondary sidebar — Admin's groups, the Your
 * settings list and the Clients menu draw the same row, so a page reads the
 * same whichever list holds it.
 */
export const SidebarNavLink = ({
  active, activeParent = false, badge, child = false, count, icon, label, to,
}: SidebarNavLinkProps) => (
  <Link
    aria-current={sidebarAriaCurrent(active)}
    className={[
      'admin-sb-item',
      child ? 'sidebar-child' : '',
      active ? 'active' : activeParent ? 'active-parent' : '',
    ].filter(Boolean).join(' ')}
    to={to}
  >
    {icon}
    <span className="min-w-0 flex-1 truncate">{label}</span>
    {count && count.value > 0 ? (
      <span className="shrink-0 text-xs tabular-nums text-[color:var(--tx3)]" title={count.label}>
        <span aria-hidden="true">{count.value}</span>
        <span className="sr-only">{count.label}</span>
      </span>
    ) : null}
    {badge && badge.count > 0 ? (
      <span
        className="rounded-full bg-[color:var(--danger-soft)] px-1.5 py-0.5 text-[10px] font-semibold text-[color:var(--danger-text)]"
        data-testid={badge.testId}
        title={badge.label}
      >
        <span aria-hidden={Boolean(badge.label)}>{badge.count}</span>
        {badge.label ? <span className="sr-only">{badge.label}</span> : null}
      </span>
    ) : null}
  </Link>
);
