import { useId, useLayoutEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Icon as NavigationIcon } from '../../components/primitives/icons';
import { useMainNavigation } from '../../navigation/useMainNavigation';
import { usePhoneNavigation } from '../../navigation/PhoneNavigationContext';
import { preloadRouteScreenCode } from '../../navigation/screen-code';
import { useCloseTransientMenus, useTransientMenu } from './TransientMenuContext';
import { TabNavigationMenu } from './TabNavigationMenu';
import { NavigationItemIcon } from '../../components/shared/NavigationItemIcon';

// Bottom tab bar for mobile web (browser). The native app provides its own
// native glass tab bar instead, so this is only mounted when NOT in the native
// shell. Mirrors the compact top-level sections from the shared nav registry.
// Taps route through the shared phone navigation ledger: reselecting the
// active tab returns to its root without stacking a duplicate entry, and
// switching tabs follows the same pop/replace/push decisions the native tab
// bar and the Back doorway make.
export const MobileTabBar = () => {
  const items = useMainNavigation();
  const { pathname } = useLocation();
  const navigation = usePhoneNavigation();
  const closeTransientMenus = useCloseTransientMenus();
  const { t } = useTranslation('shell');
  const barRef = useRef<HTMLElement>(null);
  const measureRef = useRef<HTMLDivElement>(null);
  const moreRef = useRef<HTMLButtonElement>(null);
  const menuId = useId();
  const { close, isOpen, toggle } = useTransientMenu();
  const [collapsed, setCollapsed] = useState(false);
  const labels = items.map((item) => item.destination.title).join('\0');

  useLayoutEffect(() => {
    const bar = barRef.current;
    const probe = measureRef.current;
    if (!bar || !probe) return;
    const measure = () => {
      if (bar.clientWidth <= 0) return;
      // Equal-width tabs need room for the widest translated label. The probe
      // stays intrinsic in both shapes, so collapse cannot change its own input.
      const widest = Math.max(...Array.from(probe.children, (item) => item.getBoundingClientRect().width));
      setCollapsed(widest * items.length > bar.clientWidth + 1);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(bar);
    observer.observe(probe);
    return () => observer.disconnect();
  }, [labels, items.length]);
  useLayoutEffect(() => { close(); }, [close, collapsed]);

  const tabItems = collapsed ? items.slice(0, 4) : items;
  const moreActive = items.slice(4).some((item) => item.isActive(pathname));

  return (
    <nav aria-label={t('navigation.main')} className="mobile-tabbar" ref={barRef}>
      <div aria-hidden="true" className="mobile-tabbar-measure" ref={measureRef}>
        {items.map((item) => <div className="mobile-tabbar-item" key={item.id}>
          <span className="mobile-tabbar-icon" />
          <span className="mobile-tabbar-label">{item.destination.title}</span>
        </div>)}
      </div>
      {tabItems.map((item) => {
        const active = item.isActive(pathname);
        const preload = () => { if (!active) preloadRouteScreenCode(item.destination.path, 'single'); };
        return (
          <button
            aria-current={active ? 'page' : undefined}
            aria-label={item.destination.title}
            className={`mobile-tabbar-item${active ? ' active' : ''}`}
            key={item.id}
            onClick={() => {
              closeTransientMenus();
              navigation?.selectTab(item.destination.path);
            }}
            onFocus={preload}
            onPointerDown={preload}
            onTouchStart={preload}
            type="button"
          >
            <span className="mobile-tabbar-icon">
              <NavigationItemIcon item={item} size={22} />
            </span>
            <span className="mobile-tabbar-label">{item.destination.title}</span>
          </button>
        );
      })}
      {collapsed ? <button aria-controls={menuId} aria-current={moreActive ? 'page' : undefined}
        aria-expanded={isOpen} aria-haspopup="menu"
        className={`mobile-tabbar-item${moreActive ? ' active' : ''}`}
        onClick={toggle} ref={moreRef} type="button">
        <span className="mobile-tabbar-icon"><NavigationIcon className="h-[22px] w-[22px]" name="ellipsis" /></span>
        <span className="mobile-tabbar-label">{t('navigation.more')}</span>
      </button> : null}
      <TabNavigationMenu anchorRef={moreRef} id={menuId} onClose={close} open={collapsed && isOpen} />
    </nav>
  );
};
