import '@fontsource/jetbrains-mono/latin-400.css';
import '@fontsource/jetbrains-mono/cyrillic-400.css';
import '@fontsource/jetbrains-mono/latin-700.css';
import '@fontsource/jetbrains-mono/cyrillic-700.css';
import React, { lazy, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import './i18n';
import './styles.css';
import App from './App';

// The only extra route: a gallery of every icon for visual checks (loaded on demand, not part of the main bundle).
const IconsPage = lazy(() => import('./dev/IconsPage').then((m) => ({ default: m.IconsPage })));
const page =
  window.location.pathname.replace(/\/+$/, '') === '/dev/icons' ? (
    <Suspense fallback={null}>
      <IconsPage />
    </Suspense>
  ) : (
    <App />
  );

createRoot(document.getElementById('root')!).render(<React.StrictMode>{page}</React.StrictMode>);
