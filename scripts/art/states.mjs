// Render docs/clawd-states.png (1200x344): 执行中 / 思考中 (no halo) / 定时打盹 (gray halo).
import { pathToFileURL } from 'node:url'
import sharp from 'sharp'
import { Engine, idle } from '../../src/engine.ts'
import { compose } from '../../src/stage.ts'
import { haloFrame } from '../../src/halo.ts'
import * as clawd from '../../src/clawd.ts'
import { blit } from './raster.ts'

export async function renderStates() {
  const width = 1200, height = 344
  const bg = '#1a1b1d'
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
    <rect width="${width}" height="${height}" fill="${bg}"/>
    <line x1="400" y1="42" x2="400" y2="306" stroke="#2d2f34" stroke-width="2"/>
    <line x1="800" y1="42" x2="800" y2="306" stroke="#2d2f34" stroke-width="2"/>
    <line x1="48" y1="242" x2="352" y2="242" stroke="#45484f" stroke-width="4" stroke-linecap="round"/>
    <line x1="448" y1="242" x2="752" y2="242" stroke="#45484f" stroke-width="4" stroke-linecap="round"/>
    <line x1="848" y1="242" x2="1152" y2="242" stroke="#45484f" stroke-width="4" stroke-linecap="round"/>
    <g font-family="PingFang SC, Hiragino Sans GB, Helvetica Neue, sans-serif" font-size="24" font-weight="500" fill="#d7dbe5" text-anchor="middle">
      <text x="200" y="294">执行中</text>
      <text x="600" y="294">思考中</text>
      <text x="1000" y="294">定时打盹</text>
    </g>
  </svg>`

  const canvas = await sharp(Buffer.from(svg)).ensureAlpha().raw().toBuffer()

  const panels = [
    {
      label: 'work',
      centerX: 200,
      build: () => {
        const e = new Engine(clawd.NOBODY, { 'silly/*': false, 'idle/*': false }, false, clawd)
        e.update({ ...idle, act: 'command', task: 'command', computer: 1 })
        for (let i = 0; i < 120; i++) e.advance()
        return compose([{ parts: e.draw(undefined, true), room: 0 }], { width: 140, height: 64, gap: 0, zoom: 1 }).parts
      },
    },
    {
      label: 'think',
      centerX: 600,
      build: () => {
        const e = new Engine(clawd.NOBODY, { 'silly/*': false, 'idle/*': false }, false, clawd)
        e.update({ ...idle, act: 'command', task: 'command', computer: 1 })
        for (let i = 0; i < 90; i++) e.advance()
        e.update({ ...idle, act: 'think', task: 'command', computer: 1 })
        for (let i = 0; i < 45; i++) e.advance()
        return compose([{ parts: e.draw(undefined, true), room: 0 }], { width: 140, height: 64, gap: 0, zoom: 1 }).parts
      },
    },
    {
      label: 'sleep',
      centerX: 1000,
      build: () => {
        const e = new Engine(clawd.NOBODY, { 'silly/*': false, 'idle/*': false }, false, clawd)
        e.update({ ...idle, act: 'sleep', persistent: true })
        for (let i = 0; i < 210; i++) { e.advance(); e.draw(undefined, true) }
        return compose(
          [{
            parts: e.draw(undefined, true),
            room: 0,
            sleeping: true,
            resting: 'sleep',
            haloFrame: haloFrame(e.steps, false, true),
          }],
          { width: 140, height: 64, gap: 0, zoom: 1 },
        ).parts
      },
    },
  ]

  const scale = 3
  const floorY = 240
  for (const panel of panels) {
    const parts = panel.build()
    let minX = Infinity, maxX = -Infinity
    for (const [x, , w] of parts) {
      minX = Math.min(minX, x)
      maxX = Math.max(maxX, x + w)
    }
    const dx = panel.centerX - ((minX + maxX) / 2) * scale
    const dy = floorY - 64 * scale
    blit(canvas, width, parts, scale, dx, dy)
  }

  await sharp(canvas, { raw: { width, height, channels: 4 } }).png().toFile('docs/clawd-states.png')
  console.log('Rendered docs/clawd-states.png')
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  await renderStates()
}
