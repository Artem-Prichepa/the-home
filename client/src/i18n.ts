import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import ukUi from './locales/uk/ui.json';
import ukWorld from './locales/uk/world.json';
import ukScenarios from './locales/uk/scenarios.json';
import ukEncounters from './locales/uk/encounters.json';
import ukStandoff from './locales/uk/standoff.json';
import ukRoutes from './locales/uk/routes.json';
import ukDev from './locales/uk/dev.json';
import ukStats from './locales/uk/stats.json';
import ukExplore from './locales/uk/explore.json';
import enUi from './locales/en/ui.json';
import enWorld from './locales/en/world.json';
import enScenarios from './locales/en/scenarios.json';
import enEncounters from './locales/en/encounters.json';
import enStandoff from './locales/en/standoff.json';
import enRoutes from './locales/en/routes.json';
import enDev from './locales/en/dev.json';
import enStats from './locales/en/stats.json';
import enExplore from './locales/en/explore.json';

export const LANGS = ['uk', 'en'] as const;
export type Lang = (typeof LANGS)[number];

type Dict = { [key: string]: string | Dict };

/** Locale files are split by topic; here they are merged into one dictionary per language. */
function merge(...parts: Dict[]): Dict {
  const out: Dict = {};
  for (const part of parts) {
    for (const [key, value] of Object.entries(part)) {
      const cur = out[key];
      out[key] = typeof value === 'object' && typeof cur === 'object' ? merge(cur, value) : value;
    }
  }
  return out;
}

// Texts of the developer tools only in `npm run dev`: in a production build `import.meta.env.DEV` is the constant
// false, so dev.json is left out of the bundle together with the /dev/tools page (see App.tsx).
const devTexts = (dict: Dict): Dict[] => (import.meta.env.DEV ? [dict] : []);

const saved = localStorage.getItem('lang');
const initial: Lang = saved === 'en' || saved === 'uk' ? saved : 'uk';
document.documentElement.lang = initial;

void i18n.use(initReactI18next).init({
  resources: {
    uk: { translation: merge(ukUi, ukWorld, ukScenarios, ukEncounters, ukStandoff, ukRoutes, ...devTexts(ukDev), ukStats, ukExplore) },
    en: { translation: merge(enUi, enWorld, enScenarios, enEncounters, enStandoff, enRoutes, ...devTexts(enDev), enStats, enExplore) },
  },
  lng: initial,
  fallbackLng: 'en',
  interpolation: { escapeValue: false },
  returnNull: false,
});

export function setLang(lang: Lang): void {
  localStorage.setItem('lang', lang);
  document.documentElement.lang = lang;
  void i18n.changeLanguage(lang);
}

export default i18n;
