import '@fontsource/jetbrains-mono/400.css';
import '@fontsource/jetbrains-mono/700.css';
import React from 'react';
import { createRoot } from 'react-dom/client';
import './i18n';
import './styles.css';
import App from './App';
import { IconsPage } from './dev/IconsPage';

// The only extra route: a gallery of every icon for visual checks.
const page = window.location.pathname.replace(/\/+$/, '') === '/dev/icons' ? <IconsPage /> : <App />;

createRoot(document.getElementById('root')!).render(<React.StrictMode>{page}</React.StrictMode>);
