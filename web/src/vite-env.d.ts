/// <reference types="vite/client" />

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
}

export {};
