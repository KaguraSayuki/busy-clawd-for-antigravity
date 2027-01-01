// Render docs/wardrobe.png (1320x1080) by capturing the built native settings UI in Chrome.
import { chromium } from 'playwright-core'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'

export async function renderWardrobe() {
  const browser = await chromium.launch({ channel: 'chrome', headless: true })
  try {
    const context = await browser.newContext({
      viewport: { width: 660, height: 540 },
      deviceScaleFactor: 2,
      colorScheme: 'dark',
    })
    const page = await context.newPage()
    await page.addInitScript(() => {
      window.webkit = { messageHandlers: { busy: { postMessage() {} } } }
      window.busyPrefs = '{"character":"clawd","motion":"still"}'
    })
    const url = pathToFileURL(resolve('dist/index.html')).href + '?native=1'
    await page.goto(url)
    await page.evaluate(() => {
      window.showSettings(true)
      const doing = { act: 'command', task: 'command', computer: 1, helpers: [1, 2], born: 2 }
      window.resizeCrew({ width: 620, height: 128, gap: 0, zoom: 2 })
      for (let i = 0; i < 90; i++) window.updateDoing(doing, true)
      window.updateDoing(doing, false)
    })
    await page.waitForTimeout(3000)
    await page.screenshot({ path: 'docs/wardrobe.png' })
    console.log('Rendered docs/wardrobe.png')
  } finally {
    await browser.close()
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  await renderWardrobe()
}
