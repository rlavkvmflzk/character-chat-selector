import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
let playwright;
try {
    playwright = require('playwright');
} catch (error) {
    if (error.code !== 'MODULE_NOT_FOUND') throw error;
}
export const chromium = playwright?.chromium;
export const firefox = playwright?.firefox;
export const firefoxPath = [process.env.FIREFOX_PATH, firefox?.executablePath()].find(file => file && existsSync(file));
export const executablePath = [process.env.CHROME_PATH, chromium?.executablePath(),
    'C:/Program Files/Google/Chrome/Application/chrome.exe'].find(file => file && existsSync(file));
export const skip = chromium && executablePath ? false : '로컬 Playwright 및 Chromium 필요';
