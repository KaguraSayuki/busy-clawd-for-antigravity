// Render docs/cover.gif (1200x480) and docs/social-card.png (1280x640) using only synthetic activity.
import { chromium } from 'playwright-core'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
import sharp from 'sharp'
import { Engine, idle } from '../../src/engine.ts'
import { compose } from '../../src/stage.ts'
import * as clawd from '../../src/clawd.ts'
import { HELPER_WIDTH, WIDTH } from '../../vendor/busy-clawd/hooks/pixels.ts'

export async function renderBanner() {
  let seed = 51309
  const origRandom = Math.random
  Math.random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296)
  const actor = new Engine(clawd.NOBODY, { 'message/call': false, 'silly/*': false }, false, clawd)
  actor.update({ ...idle, act: 'command', task: 'command', computer: 1, helpers: [0, 1, 2, 3], born: 4 })
  for (let step = 0; step < 180; step++) actor.advance()

  function artwork() {
    const helpers = actor.room * HELPER_WIDTH
    const { parts } = compose(
      [{ parts: actor.draw(undefined, true), room: actor.room }],
      { width: helpers + WIDTH - 8, height: 64, gap: 0, zoom: 1 },
    )
    return parts.map(([x, y, w, h, c]) => {
      const slot = Math.min(actor.room, Math.floor(x / HELPER_WIDTH))
      const local = slot === actor.room ? x - helpers - 46 : x - slot * HELPER_WIDTH - HELPER_WIDTH / 2
      return [slot, local, y - 64, w, h, c]
    })
  }

  const browser = await chromium.launch({ channel: 'chrome', headless: true })
  try {
    const page = await browser.newPage({ viewport: { width: 1200, height: 480 } })
    await page.goto(pathToFileURL(resolve('scripts/art/cover/index.html')).href)
    await page.evaluate(() => {
      const canvas = document.createElement('canvas')
      canvas.id = 'team'
      document.querySelector('.sky').append(canvas)
      window.paintCrew = parts => {
        const social = innerHeight > 600, floor = social ? 594 : 442
        canvas.width = innerWidth
        canvas.height = innerHeight
        const ctx = canvas.getContext('2d')
        const offsets = social ? [-510, -338, 338, 510, 0] : [-462, -288, 288, 462, 0]
        const centre = i => innerWidth / 2 + offsets[i]
        const feet = i => floor - ([0, 3].includes(i) ? 10 : 0)
        for (let i = 0; i < 5; i++) {
          ctx.fillStyle = '#55467f38'
          ctx.beginPath()
          ctx.ellipse(centre(i), feet(i) + 2, i === 4 ? (social ? 256 : 211) : 82, 9, 0, 0, Math.PI * 2)
          ctx.fill()
        }
        for (const [i, x, y, w, h, color] of parts) {
          const s = i === 4 ? (social ? 6 : 5) : 4
          const l = Math.round(x * s), t = Math.round(y * s)
          ctx.fillStyle = color
          ctx.fillRect(centre(i) + l, feet(i) + t, Math.round((x + w) * s) - l, Math.round((y + h) * s) - t)
        }
      }
    })

    const frames = []
    for (let i = 0; i < 40; i++) {
      for (let n = 0; n < 3; n++) actor.advance()
      const parts = artwork()
      await page.evaluate(p => window.paintCrew(p), parts)
      frames.push(await sharp(await page.screenshot()).removeAlpha().raw().toBuffer())
      if (i === 2) {
        await page.setViewportSize({ width: 1280, height: 640 })
        await page.evaluate(p => window.paintCrew(p), parts)
        await page.screenshot({ path: 'docs/social-card.png' })
        await page.setViewportSize({ width: 1200, height: 480 })
      }
    }
    await sharp(Buffer.concat(frames), { raw: { width: 1200, height: 480 * frames.length, channels: 3, pageHeight: 480 } })
      .gif({ delay: frames.map(() => 100), loop: 0, effort: 4, dither: 0 })
      .toFile('docs/cover.gif')
    console.log('Rendered docs/cover.gif and docs/social-card.png')
  } finally {
    Math.random = origRandom
    await browser.close()
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  await renderBanner()
}
