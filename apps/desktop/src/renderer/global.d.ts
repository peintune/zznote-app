import type { ZzBridge } from '@zznote/shared';

declare global {
  interface Window {
    zz: ZzBridge;
  }
}

export {};
