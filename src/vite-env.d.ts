/// <reference types="vite/client" />

declare module 'occt-import-js' {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const init: (opts?: { locateFile?: (name: string) => string }) => Promise<any>;
  export default init;
}

interface ImportMetaEnv {
  readonly VITE_GOOGLE_CLIENT_ID?: string;
}

declare module 'rhino3dm/rhino3dm.module.js' {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const init: (opts?: { locateFile?: (name: string) => string }) => Promise<any>;
  export default init;
}
