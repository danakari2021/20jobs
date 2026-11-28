import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { apiGet, apiPatch, apiPost, ApiError, getActiveTenantId, setActiveTenantId } from '../api/client';
import type { Branch, MeResponse, Tenant } from '../types';
import { isRtl, type Locale } from '../../shared/locales';
import { getIndustry } from '../../shared/industries';
import { can, type Permission, type Role } from '../../shared/permissions';

type Status = 'loading' | 'anon' | 'no-tenant' | 'ready';
type Theme = 'dark' | 'light';

export interface Toast {
  id: number;
  kind: 'success' | 'error' | 'info';
  message: string;
}

interface AppValue {
  status: Status;
  me: MeResponse | null;
  tenant: Tenant | null;
  role: Role | null;
  branches: Branch[];
  locale: Locale;
  theme: Theme;
  toasts: Toast[];
  setLocale: (locale: Locale) => void;
  setTheme: (theme: Theme) => void;
  toggleTheme: () => void;
  refresh: () => Promise<void>;
  selectTenant: (tenantId: string) => Promise<void>;
  login: (email: string, password: string) => Promise<void>;
  register: (input: { email: string; password: string; fullName: string; locale: Locale }) => Promise<void>;
  logout: () => Promise<void>;
  can: (permission: Permission) => boolean;
  toast: (kind: Toast['kind'], message: string) => void;
  dismissToast: (id: number) => void;
}

const AppContext = createContext<AppValue | null>(null);

function readLocale(): Locale {
  try {
    const stored = localStorage.getItem('erp.locale');
    if (stored === 'en' || stored === 'fa' || stored === 'ckb' || stored === 'ar') return stored;
  } catch {
    /* ignore */
  }
  return 'en';
}

function readTheme(): Theme {
  try {
    const stored = localStorage.getItem('erp.theme');
    if (stored === 'dark' || stored === 'light') return stored;
  } catch {
    /* ignore */
  }
  return 'dark';
}

export function AppProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<Status>('loading');
  const [me, setMe] = useState<MeResponse | null>(null);
  const [tenant, setTenant] = useState<Tenant | null>(null);
  const [role, setRole] = useState<Role | null>(null);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [locale, setLocaleState] = useState<Locale>(readLocale);
  const [theme, setThemeState] = useState<Theme>(readTheme);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const toastId = useRef(1);

  const toast = useCallback((kind: Toast['kind'], message: string) => {
    const id = toastId.current++;
    setToasts((current) => [...current, { id, kind, message }]);
    window.setTimeout(() => {
      setToasts((current) => current.filter((item) => item.id !== id));
    }, 4500);
  }, []);

  const dismissToast = useCallback((id: number) => {
    setToasts((current) => current.filter((item) => item.id !== id));
  }, []);

  const refresh = useCallback(async () => {
    try {
      const data = await apiGet<MeResponse>('/auth/me', { tenantId: null });
      setMe(data);
      const saved = getActiveTenantId();
      const membership =
        data.memberships.find((m) => m.tenantId === saved) ?? data.memberships[0] ?? null;
      if (!membership) {
        setActiveTenantId(null);
        setTenant(null);
        setRole(null);
        setBranches([]);
        setStatus('no-tenant');
        return;
      }
      setActiveTenantId(membership.tenantId);
      const current = await apiGet<{ tenant: Tenant; role: Role }>('/tenants/current', {
        tenantId: membership.tenantId,
      });
      setTenant(current.tenant);
      setRole(current.role);
      const branchList = await apiGet<{ items: Branch[] }>('/tenants/current/branches', {
        tenantId: membership.tenantId,
      });
      setBranches(branchList.items);
      setStatus('ready');
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        setMe(null);
        setTenant(null);
        setRole(null);
        setStatus('anon');
        return;
      }
      setStatus('anon');
      toast('error', error instanceof Error ? error.message : 'Could not load your workspace');
    }
  }, [toast]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    const onUnauthorized = () => {
      setMe(null);
      setTenant(null);
      setRole(null);
      setStatus('anon');
    };
    window.addEventListener('erp:unauthorized', onUnauthorized);
    return () => window.removeEventListener('erp:unauthorized', onUnauthorized);
  }, []);

  // Locale drives document direction and the Intl locale used for formatting.
  useEffect(() => {
    document.documentElement.lang = locale;
    document.documentElement.dir = isRtl(locale) ? 'rtl' : 'ltr';
    try {
      localStorage.setItem('erp.locale', locale);
    } catch {
      /* ignore */
    }
  }, [locale]);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      localStorage.setItem('erp.theme', theme);
    } catch {
      /* ignore */
    }
  }, [theme]);

  // The industry template drives the accent palette across every component.
  useEffect(() => {
    const template = getIndustry(tenant?.industryKey);
    const root = document.documentElement;
    root.style.setProperty('--accent', template.accent);
    root.style.setProperty('--accent-2', template.accent2);
    root.style.setProperty('--accent-soft', `color-mix(in srgb, ${template.accent} 18%, transparent)`);
  }, [tenant?.industryKey]);

  // First visit: adopt the business locale when the visitor has no preference.
  useEffect(() => {
    if (!tenant) return;
    let stored: string | null = null;
    try {
      stored = localStorage.getItem('erp.locale');
    } catch {
      /* ignore */
    }
    if (!stored && (tenant.locale === 'fa' || tenant.locale === 'ckb' || tenant.locale === 'ar')) {
      setLocaleState(tenant.locale as Locale);
    }
  }, [tenant]);

  const setLocale = useCallback(
    (next: Locale) => {
      setLocaleState(next);
      if (me) {
        void apiPatch('/auth/me', { locale: next }, { tenantId: null }).catch(() => undefined);
      }
    },
    [me],
  );

  const setTheme = useCallback((next: Theme) => setThemeState(next), []);
  const toggleTheme = useCallback(
    () => setThemeState((current) => (current === 'dark' ? 'light' : 'dark')),
    [],
  );

  const selectTenant = useCallback(
    async (tenantId: string) => {
      setActiveTenantId(tenantId);
      await refresh();
    },
    [refresh],
  );

  const login = useCallback(
    async (email: string, password: string) => {
      const data = await apiPost<MeResponse>('/auth/login', { email, password }, { tenantId: null });
      setMe(data);
      await refresh();
    },
    [refresh],
  );

  const register = useCallback(
    async (input: { email: string; password: string; fullName: string; locale: Locale }) => {
      const data = await apiPost<MeResponse>('/auth/register', input, { tenantId: null });
      setMe(data);
      setActiveTenantId(null);
      setStatus('no-tenant');
    },
    [],
  );

  const logout = useCallback(async () => {
    try {
      await apiPost('/auth/logout', undefined, { tenantId: null });
    } catch {
      /* the session may already be gone */
    }
    setActiveTenantId(null);
    setMe(null);
    setTenant(null);
    setRole(null);
    setBranches([]);
    setStatus('anon');
  }, []);

  const value = useMemo<AppValue>(
    () => ({
      status,
      me,
      tenant,
      role,
      branches,
      locale,
      theme,
      toasts,
      setLocale,
      setTheme,
      toggleTheme,
      refresh,
      selectTenant,
      login,
      register,
      logout,
      can: (permission: Permission) => can(role, permission),
      toast,
      dismissToast,
    }),
    [
      status,
      me,
      tenant,
      role,
      branches,
      locale,
      theme,
      toasts,
      setLocale,
      setTheme,
      toggleTheme,
      refresh,
      selectTenant,
      login,
      register,
      logout,
      toast,
      dismissToast,
    ],
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp(): AppValue {
  const value = useContext(AppContext);
  if (!value) throw new Error('useApp must be used inside AppProvider');
  return value;
}
