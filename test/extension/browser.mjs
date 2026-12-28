import { existsSync } from 'node:fs'
import { chromium } from 'playwright'

const candidates = [process.env.CRUMBS_TEST_BROWSER, chromium.executablePath(), '/usr/bin/chromium', '/usr/bin/chromium-browser', '/Applications/Chromium.app/Contents/MacOS/Chromium']
export const testBrowser = candidates.find((path) => path && existsSync(path))
