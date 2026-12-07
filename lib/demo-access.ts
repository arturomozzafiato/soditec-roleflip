import { resolve } from 'node:path';

// One-click access is only available for the dedicated, loopback demo launcher.
export function isolatedDemo() {
  return process.env.ROLEFLIP_DEMO === '1'
    && !!process.env.ROLEFLIP_DATA_DIR
    && resolve(process.env.ROLEFLIP_DATA_DIR) === resolve('.roleflip-demo-data');
}

