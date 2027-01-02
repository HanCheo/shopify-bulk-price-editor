/// <reference types="vite/client" />
/// <reference types="@shopify/polaris-types" />

import type { DetailedHTMLProps, HTMLAttributes } from 'react';

declare global {
  interface Window {
    shopify?: {
      idToken?: () => Promise<string>;
      config?: {
        locale?: string;
        shop?: string;
      };
      toast?: {
        show: (message: string, options?: { duration?: number; isError?: boolean }) => void;
      };
    };
  }

  namespace JSX {
    interface IntrinsicElements {
      'ui-nav-menu': DetailedHTMLProps<HTMLAttributes<HTMLElement>, HTMLElement>;
    }
  }
}

export {};
