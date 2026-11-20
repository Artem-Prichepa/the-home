/// <reference types="vite/client" />

/** Variables the client reads at build time (Vite exposes only the ones prefixed with VITE_). */
interface ImportMetaEnv {
  /** Address of the API when it is not `/api` on the same origin, e.g. https://the-home-api.onrender.com/api */
  readonly VITE_API_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
