import { accessSync, constants } from 'node:fs';

import { env } from './env.js';

/**
 * Chrome discovery.
 *
 * Puppeteer only looks in its own cache for one pinned build, so a machine with
 * Chrome installed — or with a differently-versioned cached build — still fails
 * with "Could not find Chrome". We probe the usual install locations first and
 * fall back to Puppeteer's own resolution.
 */
const CANDIDATE_PATHS: Record<string, string[]> = {
  darwin: [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  ],
  linux: [
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
  ],
  win32: [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  ],
};

function isExecutable(path: string): boolean {
  try {
    accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/**
 * Returns the browser to launch, or `undefined` to let Puppeteer resolve its
 * own cached download.
 */
export function resolveChromePath(): string | undefined {
  if (env.CHROME_EXECUTABLE_PATH) {
    if (!isExecutable(env.CHROME_EXECUTABLE_PATH)) {
      throw new Error(
        `CHROME_EXECUTABLE_PATH is set to "${env.CHROME_EXECUTABLE_PATH}" but that is not an executable file.`,
      );
    }
    return env.CHROME_EXECUTABLE_PATH;
  }

  return (CANDIDATE_PATHS[process.platform] ?? []).find(isExecutable);
}

/** Guidance printed when no browser can be found at all. */
export const CHROME_NOT_FOUND_HINT =
  'No Chrome/Chromium found. Either set CHROME_EXECUTABLE_PATH in .env to an installed browser, ' +
  'or run `npx puppeteer browsers install chrome` to download one.';
