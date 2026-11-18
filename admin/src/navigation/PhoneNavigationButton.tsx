import { useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { usePhoneLayout } from './mobile-shell';
import { useLocalBackSnapshot } from './LocalBackContext';
import { useMobileNav } from '../providers/ShellStateContext';
import { PhoneBackButton } from './PhoneBackButton';
import { usePhoneNavigation } from './PhoneNavigationContext';

// The phone's single leading doorway. What it does is decided by the one
// Back resolver (navigation/back.ts): the topmost registered owner (an open
// overlay, the deepest nested stage) > the route's parent > the section menu
// at tab roots. This component only renders that decision; it never
// re-derives it. Desktop and tablet keep their pinned sidebar and
// per-column controls.
export const PhoneNavigationButton = () => {
  const { t } = useTranslation('shell');
  const phoneLayout = usePhoneLayout();
  const location = useLocation();
  const nav = useMobileNav();
  const navigation = usePhoneNavigation();
  // Subscribing to the registry snapshot re-renders this doorway when an
  // owner registers or leaves; the resolver reads the same snapshot.
  useLocalBackSnapshot();
  const action = navigation?.resolveBackAction(location.pathname) ?? null;

  if (!phoneLayout) {
    return null;
  }

  if (action) {
    return (
      <PhoneBackButton
        label={action.label}
        onBack={() => navigation?.performBack()}
      />
    );
  }

  // The section menu exists only where a shell has a drawer to open: the
  // family frame has its tab bar instead, and keeps only the Back above.
  if (!nav) {
    return null;
  }

  return (
    <button
      aria-label={t('navigation.open')}
      className={[
        '-ml-1 mr-1 flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-lg',
        'text-[color:var(--tx2)] transition-colors hover:bg-[color:var(--overlay-weak)]',
      ].join(' ')}
      onClick={nav.openDrawer}
      type="button"
    >
      <svg
        aria-hidden="true"
        className="h-5 w-5"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        viewBox="0 0 24 24"
      >
        <path d="M4 6h16M4 12h16M4 18h16" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </button>
  );
};
