import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { AppProvider, useApp } from './state/AppContext';
import { I18nProvider } from './i18n';
import { ToastHost } from './components/ui';
import { App } from './App';
import './styles.css';
import './storefront/storefront.css';

function I18nBridge({ children }: { children: React.ReactNode }) {
  const { locale } = useApp();
  return <I18nProvider locale={locale}>{children}</I18nProvider>;
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AppProvider>
      <I18nBridge>
        <BrowserRouter>
          <App />
        </BrowserRouter>
        <ToastHost />
      </I18nBridge>
    </AppProvider>
  </StrictMode>,
);
