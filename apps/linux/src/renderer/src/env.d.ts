import type { SageApi } from '../../preload/app.ts';

declare global {
  interface Window { sage: SageApi }
}
export {};
