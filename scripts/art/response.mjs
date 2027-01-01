// Render docs/response.gif (880x230) with synthetic Antigravity composer activity.
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import sharp from 'sharp'
import { Engine, idle, labels } from '../../src/engine.ts'
import * as clawd from '../../src/clawd.ts'
import { blit, gif } from './raster.ts'

export async function renderResponse() {
  let seed = 1024
  const origRandom = Math.random
  Math.random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296)
  try {
    const mark = readFileSync('src/mark.svg', 'utf8')
    const backgrounds = new Map()
    async function base(label) {
      const saved = backgrounds.get(label)
      if (saved) return Buffer.from(saved)
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="880" height="230">
        <rect width="880" height="230" fill="#16171b"/>
        <rect x="20" y="118" width="840" height="94" rx="24" fill="#25262b" stroke="#41434d"/>
        <g font-family="Helvetica, Arial, sans-serif" font-size="18">
          <text x="76" y="94" fill="#e1e6f6">${label}</text>
          <text x="45" y="155" fill="#a4a8b6">Ask Antigravity anything</text>
        </g>
        <path stroke="#bec3d1" stroke-width="2" stroke-linecap="round" d="M46 184h16m-8-8v16"/>
        <circle cx="822" cy="179" r="17" fill="#e1e7fe"/>
        <path stroke="#16171b" fill="none" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" d="M822 186v-14m-6 6 6-6 6 6"/>
        ${mark.replace('<svg ', '<svg x="36" y="70" width="32" height="32" ')}
      </svg>`
      const raw = await sharp(Buffer.from(svg)).ensureAlpha().raw().toBuffer()
      backgrounds.set(label, raw)
      return Buffer.from(raw)
    }

    const movie = []
    const engine = new Engine(undefined, { 'message/call': false }, false, clawd)
    for (const [event, steps] of [
      [{ act: 'ponder' }, 55],
      [{ act: 'command', task: 'command' }, 72],
      [{ act: 'code', task: 'code' }, 66],
      [{ act: 'team', helpers: [1, 2, 3], born: 3 }, 65],
      [{ act: 'team', helpers: [1, 2, 3], born: 3, mail: [{ id: 1, way: 'out', to: 3 }] }, 97],
      [{ act: 'done' }, 87],
    ]) {
      const d = { ...idle, computer: 1, ...event }
      engine.update(d)
      for (let i = 0; i < steps; i++) {
        engine.advance()
        if (i % 3 || (d.act === 'ponder' && i < 12)) continue
        const b = await base(labels[d.act])
        blit(b, 880, engine.draw(), 2, 836 - 2 * engine.width, 22)
        movie.push(b)
      }
    }
    await gif('response', movie, 880, 230, 100)
    console.log('Rendered docs/response.gif')
  } finally {
    Math.random = origRandom
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  await renderResponse()
}
