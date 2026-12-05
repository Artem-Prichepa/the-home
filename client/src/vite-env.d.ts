/// <reference types="vite/client" />

/** Variables the client reads at build time (Vite exposes only the ones prefixed with VITE_). */
interface ImportMetaEnv {
  /** Production builds only: address of the API when it is not `/api` on the same origin (ignored by `npm run dev`). */
  readonly VITE_API_URL?: string;
  /** 'true': `npm run dev` adds the /dev/tools page (tools of the local test user) and /dev/editor (battle maps). */
  readonly VITE_ENABLE_DEV_TOOLS?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
