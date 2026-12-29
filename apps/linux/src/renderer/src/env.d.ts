import type { DetailedHTMLProps, HTMLAttributes } from 'react';
import type { SageApi } from '../../preload/app.ts';

/** The subset of Electron's <webview> element the canvas uses. */
export interface WebviewElement extends HTMLElement {
  getWebContentsId(): number;
  focus(): void;
}

declare global {
  interface Window { sage: SageApi }
  namespace React.JSX {
    interface IntrinsicElements {
      webview: DetailedHTMLProps<HTMLAttributes<WebviewElement>, WebviewElement> & { src?: string; partition?: string };
    }
  }
}
export {};
