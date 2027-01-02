// Render smooth 320x196 GIFs for reactions (press-compact, command reactions,
// nap-timer with flat gray halo, and all 8 Antigravity-exclusive scenes).
import { mkdirSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { Engine, idle } from '../../src/engine.ts'
import { clawdPicture } from '../../src/desktop-art.ts'
import { compose } from '../../src/stage.ts'
import * as clawd from '../../src/clawd.ts'
import { blit, gif } from './raster.ts'

const WIDTH = 320
const HEIGHT = 196
const SCALE = 3
const BG = [0x16, 0x1a, 0x22, 0xff]
const FLOOR = [0x2a, 0x31, 0x3e, 0xff]
const VIEW = { width: 106, height: 64, gap: 0, zoom: 1 }

function makeBg() {
  const buf = Buffer.alloc(WIDTH * HEIGHT * 4)
  for (let i = 0; i < buf.length; i += 4) {
    buf[i] = BG[0]
    buf[i + 1] = BG[1]
    buf[i + 2] = BG[2]
    buf[i + 3] = BG[3]
  }
  const y = 194
  for (let x = 24; x < WIDTH - 24; x++) {
    const idx = (y * WIDTH + x) * 4
    buf[idx] = FLOOR[0]
    buf[idx + 1] = FLOOR[1]
    buf[idx + 2] = FLOOR[2]
    buf[idx + 3] = FLOOR[3]
  }
  return buf
}

function renderSequence(partFrames) {
  let minX = Infinity
  let maxX = -Infinity
  for (const parts of partFrames) {
    for (const [x, , w] of parts) {
      if (x < minX) minX = x
      if (x + w > maxX) maxX = x + w
    }
  }
  const rawDx = Math.round(WIDTH / 2 - ((minX + maxX) / 2) * SCALE)
  const minDx = Math.ceil(4 - minX * SCALE)
  const maxDx = Math.floor(WIDTH - 4 - maxX * SCALE)
  const dx = minDx <= maxDx ? Math.max(minDx, Math.min(maxDx, rawDx)) : rawDx
  const dy = 194 - VIEW.height * SCALE
  return partFrames.map(parts => {
    const frame = makeBg()
    blit(frame, WIDTH, parts, SCALE, dx, dy)
    return frame
  })
}

function makeEngine() {
  return new Engine(clawd.NOBODY, { 'silly/*': false, 'idle/*': false }, false, clawd)
}

function captureReaction(kind, baseDoing, leadSteps = 12, tailSteps = 16) {
  const e = makeEngine()
  e.update(baseDoing)
  for (let i = 0; i < 60; i++) e.advance()
  const seq = []
  for (let i = 0; i < leadSteps; i++) {
    if (i % 2 === 0) seq.push(compose([clawdPicture(e, false, false)], VIEW).parts)
    e.advance()
  }
  const triggered = { ...baseDoing, reactions: [{ id: 1, kind, mini: false }] }
  e.update(triggered)
  for (let i = 0; i < 120; i++) {
    e.update(triggered)
    if (i % 2 === 0) seq.push(compose([clawdPicture(e, false, false)], VIEW).parts)
    e.advance()
  }
  e.update(baseDoing)
  for (let i = 0; i < tailSteps; i++) {
    if (i % 2 === 0) seq.push(compose([clawdPicture(e, false, false)], VIEW).parts)
    e.advance()
  }
  return renderSequence(seq)
}

function capturePureReaction(kind, baseDoing, endPauseFrames = 0) {
  const e = makeEngine()
  e.update(baseDoing)
  for (let i = 0; i < 60; i++) e.advance()
  const seq = []
  const triggered = { ...baseDoing, reactions: [{ id: 1, kind, mini: false }] }
  e.update(triggered)
  for (let i = 0; i < 120; i++) {
    e.update(triggered)
    if (i % 2 === 0) seq.push(compose([clawdPicture(e, false, false)], VIEW).parts)
    e.advance()
  }
  for (let k = 0; k < endPauseFrames; k++) seq.push(seq[seq.length - 1])
  return renderSequence(seq)
}

function capturePressCompact() {
  const e = makeEngine()
  const folding = { ...idle, act: 'compact', task: 'command', computer: 1, isCompacted: false }
  e.update(folding)
  const seq = []
  // One folding cycle (~66 steps = 2.2s)
  for (let i = 0; i < 66; i++) {
    e.update(folding)
    if (i % 2 === 0) seq.push(compose([clawdPicture(e, false, false)], VIEW).parts)
    e.advance()
  }
  // Stamp summary booklet (120 steps = 4.0s)
  const done = { ...folding, isCompacted: true, reactions: [{ id: 1, kind: 'summary', mini: false }] }
  e.update(done)
  for (let i = 0; i < 120; i++) {
    e.update(done)
    if (i % 2 === 0) seq.push(compose([clawdPicture(e, false, false)], VIEW).parts)
    e.advance()
  }
  // Hold finished booklet briefly
  for (let i = 0; i < 20; i++) {
    if (i % 2 === 0) seq.push(compose([clawdPicture(e, false, false)], VIEW).parts)
    e.advance()
  }
  return renderSequence(seq)
}

function captureNapTimer() {
  const e = makeEngine()
  e.update({ ...idle, act: 'sleep', persistent: true })
  for (let i = 0; i < 210; i++) {
    e.advance()
    e.draw(undefined, true)
  }
  const seq = []
  // Full 180-step sleeping halo loop sampled every 3rd step -> 60 frames @ 100ms
  for (let i = 0; i < 180; i++) {
    if (i % 3 === 0) seq.push(compose([clawdPicture(e, false, true)], VIEW).parts)
    e.advance()
  }
  return renderSequence(seq)
}

export async function renderActions() {
  mkdirSync('docs/actions', { recursive: true })
  const cmdBase = { ...idle, act: 'command', task: 'command', computer: 1 }
  const thinkBase = { ...idle, act: 'think', task: 'code', computer: 1 }

  await gif('press-compact', capturePressCompact(), WIDTH, HEIGHT, 60)
  console.log('Rendered docs/press-compact.gif')

  await gif('actions/nap-timer', captureNapTimer(), WIDTH, HEIGHT, 100)
  console.log('Rendered docs/actions/nap-timer.gif')

  const commandJobs = [
    ['actions/oops', 'oops'],
    ['actions/shield', 'shield'],
    ['actions/fixed', 'fixed'],
  ]
  for (const [name, kind] of commandJobs) {
    await gif(name, captureReaction(kind, cmdBase, 8, 12), WIDTH, HEIGHT, 60)
    console.log(`Rendered docs/${name}.gif`)
  }

  const agyJobs = [
    ['actions/blueprint', 'blueprint', thinkBase],
    ['actions/review', 'review', thinkBase],
    ['actions/checklist', 'checklist', thinkBase],
    ['actions/artifact', 'artifact', { ...idle, act: 'code', task: 'code', computer: 1 }],
    ['actions/easel', 'easel', thinkBase],
    ['actions/shutter', 'shutter', { ...idle, act: 'web', task: 'web', computer: 1 }],
  ]
  for (const [name, kind, base] of agyJobs) {
    await gif(name, captureReaction(kind, base, 6, 10), WIDTH, HEIGHT, 60)
    console.log(`Rendered docs/${name}.gif`)
  }

  await gif('actions/peek', capturePureReaction('peek', { ...idle, act: 'think', task: 'command', computer: 1, shell: 'running' }), WIDTH, HEIGHT, 60)
  console.log('Rendered docs/actions/peek.gif')

  await gif('actions/nuzzle', capturePureReaction('nuzzle', thinkBase, 4), WIDTH, HEIGHT, 60)
  console.log('Rendered docs/actions/nuzzle.gif')
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  await renderActions()
}
