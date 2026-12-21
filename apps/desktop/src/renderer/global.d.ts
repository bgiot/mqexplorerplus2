import type { MqxApi } from '../shared/api.ts';

declare global {
  interface Window {
    readonly mqx: MqxApi;
  }
}
