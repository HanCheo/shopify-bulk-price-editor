/// <reference types="vite/client" />

import type { DetailedHTMLProps, HTMLAttributes } from 'react';

declare global {
  interface Window {
    shopify?: {
      idToken?: () => Promise<string>;
      config?: {
        locale?: string;
        shop?: string;
      };
    };
  }

  namespace JSX {
    interface IntrinsicElements {
      's-app-nav': DetailedHTMLProps<HTMLAttributes<HTMLElement>, HTMLElement>;
    }
  }
}

export {};
