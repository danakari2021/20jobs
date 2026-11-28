import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { getIndustry } from '../../shared/industries';
import { LOCALE_LABELS, LOCALES, type Locale } from '../../shared/locales';
import type { Permission } from '../../shared/permissions';
import { useI18n } from '../i18n';
import { useApp } from '../state/AppContext';
import { Button } from './ui';

interface NavItem {
  key: string;
  module: string;
  to: string;
  icon: string;
  permission: Permission;
}

const NAV: NavItem[] = [
  { key: 'nav.dashboard', module: 'dashboard', to: '/', icon: '◫', permission: 'dashboard:read' },
  { key: 'nav.pos', module: 'pos', to: '/pos', icon: '🧾', permission: 'sales:create' },
  { key: 'nav.products', module: 'products', to: '/products', icon: '📦', permission: 'products:read' },
  { key: 'nav.inventory', module: 'inventory', to: '/inventory', icon: '🏬', permission: 'inventory:read' },
  { key: 'nav.sales', module: 'sales', to: '/sales', icon: '💰', permission: 'sales:read' },
  { key: 'nav.purchases', module: 'purchases', to: '/purchases', icon: '📥', permission: 'purchases:read' },
  { key: 'nav.cash', module: 'cash', to: '/cash', icon: '💵', permission: 'cash:operate' },
  { key: 'nav.expenses', module: 'expenses', to: '/expenses', icon: '💸', permission: 'expenses:read' },
  { key: 'nav.finance', module: 'finance', to: '/finance', icon: '📒', permission: 'finance:read' },
  { key: 'nav.storefront', module: 'storefront', to: '/storefront', icon: '🛍️', permission: 'storefront:read' },
  { key: 'nav.reports', module: 'reports', to: '/reports', icon: '📈', permission: 'reports:read' },
  { key: 'nav.settings', module: 'settings', to: '/settings', icon: '⚙️', permission: 'settings:read' },
];

export function AppShell() {
  const { tenant, me, role, locale, setLocale, theme, toggleTheme, logout, can, selectTenant, branches } = useApp();
  const { t } = useI18n();
  const location = useLocation();
  const template = getIndustry(tenant?.industryKey);

  const items = NAV.filter(
    (item) => template.modules.includes(item.module as never) && can(item.permission),
  );

  const labelFor = (item: NavItem) =>
    item.module === 'products' ? t(`term.${template.term}` as never) : t(item.key as never);

  const activeBranch = branches.find((branch) => branch.is_default) ?? branches[0];

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark">20</div>
          <div>
            <div className="brand-name">{tenant?.name ?? t('app.name')}</div>
            <div className="brand-sub">
              {template.icon} {template.names[locale]}
            </div>
          </div>
        </div>

        {me && me.memberships.length > 1 ? (
          <select
            className="select"
            value={tenant?.id ?? ''}
            onChange={(event) => void selectTenant(event.target.value)}
            aria-label={t('app.tagline')}
          >
            {me.memberships.map((membership) => (
              <option key={membership.tenantId} value={membership.tenantId}>
                {membership.tenantName}
              </option>
            ))}
          </select>
        ) : null}

        <nav className="nav" aria-label="Main">
          {items.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.to === '/'}
              className="nav-link"
              data-active={location.pathname === item.to || (item.to !== '/' && location.pathname.startsWith(item.to))}
            >
              <span className="nav-icon" aria-hidden>
                {item.icon}
              </span>
              <span>{labelFor(item)}</span>
            </NavLink>
          ))}
        </nav>

        <div className="sidebar-foot">
          <div className="row-between small muted" style={{ paddingInline: 4 }}>
            <span className="truncate">{activeBranch ? activeBranch.name : ''}</span>
            <button className="btn btn-ghost btn-sm" onClick={toggleTheme} aria-label={t('common.theme')}>
              {theme === 'dark' ? '☀️' : '🌙'}
            </button>
          </div>
          <select
            className="select"
            value={locale}
            onChange={(event) => setLocale(event.target.value as Locale)}
            aria-label={t('common.language')}
          >
            {LOCALES.map((code) => (
              <option key={code} value={code}>
                {LOCALE_LABELS[code].native}
              </option>
            ))}
          </select>
          <div className="user-card">
            <div className="avatar">{(me?.user.fullName ?? '?').slice(0, 2).toUpperCase()}</div>
            <div className="grow" style={{ minWidth: 0 }}>
              <div className="small strong truncate">{me?.user.fullName}</div>
              <div className="tiny faint">{role ? t(`role.${role}` as never) : ''}</div>
            </div>
            <Button variant="ghost" size="sm" onClick={() => void logout()} title={t('action.logout')}>
              ⏏
            </Button>
          </div>
        </div>
      </aside>

      <div className="main">
        <header className="topbar">
          <div className="grow row" style={{ gap: 10, minWidth: 0 }}>
            <span className="brand-mark" style={{ width: 30, height: 30, borderRadius: 9, fontSize: 12 }}>
              20
            </span>
            <div style={{ minWidth: 0 }}>
              <div className="small strong truncate">{tenant?.name}</div>
              <div className="tiny faint truncate">
                {template.icon} {template.names[locale]}
              </div>
            </div>
          </div>
          <select
            className="select"
            style={{ maxWidth: 130, minHeight: 36 }}
            value={locale}
            onChange={(event) => setLocale(event.target.value as Locale)}
            aria-label={t('common.language')}
          >
            {LOCALES.map((code) => (
              <option key={code} value={code}>
                {LOCALE_LABELS[code].native}
              </option>
            ))}
          </select>
          <Button variant="ghost" size="icon" onClick={toggleTheme} aria-label={t('common.theme')}>
            {theme === 'dark' ? '☀️' : '🌙'}
          </Button>
        </header>

        <Outlet />
      </div>

      <nav className="bottom-nav" aria-label="Primary">
        {items.slice(0, 5).map((item) => (
          <NavLink
            key={item.to}
            to={item.to}
            end={item.to === '/'}
            className="bottom-link"
            data-active={location.pathname === item.to || (item.to !== '/' && location.pathname.startsWith(item.to))}
          >
            <span aria-hidden>{item.icon}</span>
            <span>{labelFor(item)}</span>
          </NavLink>
        ))}
      </nav>
    </div>
  );
}
