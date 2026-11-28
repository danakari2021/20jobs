import { Navigate, Outlet, Route, Routes } from 'react-router-dom';
import { AppShell } from './components/AppShell';
import { useApp } from './state/AppContext';
import { Spinner } from './components/ui';
import { AuthPage } from './pages/AuthPage';
import { OnboardingPage } from './pages/OnboardingPage';
import { DashboardPage } from './pages/DashboardPage';
import { PosPage } from './pages/PosPage';
import { ProductsPage } from './pages/ProductsPage';
import { InventoryPage } from './pages/InventoryPage';
import { SalesPage } from './pages/SalesPage';
import { ReportsPage } from './pages/ReportsPage';
import { SettingsPage } from './pages/SettingsPage';
import { CashPage } from './pages/CashPage';
import { ExpensesPage } from './pages/ExpensesPage';
import { FinancePage } from './pages/FinancePage';
import { PurchasesPage } from './pages/PurchasesPage';
import { StorefrontAdminPage } from './storefront/AdminStorefront';
import {
  StoreCartPage,
  StoreCheckoutPage,
  StoreHomePage,
  StoreOrderPage,
  StoreProductPage,
} from './storefront/PublicStore';
import {
  CustomerAddressesPage,
  CustomerApp,
  CustomerDashboard,
  CustomerFavoritesPage,
  CustomerNotificationsPage,
  CustomerOrderPage,
  CustomerOrdersPage,
  CustomerSettingsPage,
  CustomerSupportPage,
} from './storefront/CustomerApp';

function Splash() {
  return (
    <div style={{ minHeight: '100vh', display: 'grid', placeItems: 'center' }}>
      <Spinner />
    </div>
  );
}

/** Requires a signed-in user; otherwise the login screen. */
function RequireAuth() {
  const { status } = useApp();
  if (status === 'loading') return <Splash />;
  if (status === 'anon') return <Navigate to="/login" replace />;
  return <Outlet />;
}

/** Requires an active business; otherwise onboarding. */
function RequireTenant() {
  const { status } = useApp();
  if (status === 'loading') return <Splash />;
  if (status === 'anon') return <Navigate to="/login" replace />;
  if (status === 'no-tenant') return <Navigate to="/onboarding" replace />;
  return <Outlet />;
}

export function App() {
  return (
    <Routes>
      <Route path="/login" element={<AuthPage />} />

      {/* Public storefront: no session required, whitelisted public data only. */}
      <Route path="/store/:slug" element={<StoreHomePage />} />
      <Route path="/store/:slug/p/:productId" element={<StoreProductPage />} />
      <Route path="/store/:slug/cart" element={<StoreCartPage />} />
      <Route path="/store/:slug/checkout" element={<StoreCheckoutPage />} />
      <Route path="/store/:slug/order/:token" element={<StoreOrderPage />} />

      {/* Customer web app: signed-in identity, tenant-scoped customer records. */}
      <Route path="/customer" element={<CustomerApp />}>
        <Route index element={<CustomerDashboard />} />
        <Route path="orders" element={<CustomerOrdersPage />} />
        <Route path="orders/:id" element={<CustomerOrderPage />} />
        <Route path="favorites" element={<CustomerFavoritesPage />} />
        <Route path="addresses" element={<CustomerAddressesPage />} />
        <Route path="notifications" element={<CustomerNotificationsPage />} />
        <Route path="support" element={<CustomerSupportPage />} />
        <Route path="settings" element={<CustomerSettingsPage />} />
      </Route>
      <Route element={<RequireAuth />}>
        <Route path="/onboarding" element={<OnboardingPage />} />
        <Route element={<RequireTenant />}>
          <Route element={<AppShell />}>
            <Route index element={<DashboardPage />} />
            <Route path="/pos" element={<PosPage />} />
            <Route path="/products" element={<ProductsPage />} />
            <Route path="/inventory" element={<InventoryPage />} />
            <Route path="/sales" element={<SalesPage />} />
            <Route path="/purchases" element={<PurchasesPage />} />
            <Route path="/cash" element={<CashPage />} />
            <Route path="/expenses" element={<ExpensesPage />} />
            <Route path="/finance" element={<FinancePage />} />
            <Route path="/reports" element={<ReportsPage />} />
            <Route path="/storefront" element={<StorefrontAdminPage />} />
            <Route path="/settings" element={<SettingsPage />} />
          </Route>
        </Route>
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
