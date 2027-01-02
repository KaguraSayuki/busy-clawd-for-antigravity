import { paint, r, half, ease, within, PALE, PAPER, CLAY, HAND, INK, GOLD } from '../vendor/busy-clawd/hooks/pixels'
import { him } from '../vendor/busy-clawd/hooks/idles'

export type AgyScene = 'blueprint' | 'review' | 'checklist' | 'artifact' | 'easel' | 'shutter' | 'nuzzle' | 'peek'

const PI = Math.PI
const q = half
const mix = (a: number, b: number, p: number) => a + (b - a) * p
const unit = (v: number) => Math.max(0, Math.min(1, v))
const bump = (t: number, a: number, b: number) => (t <= a || t >= b ? 0 : Math.sin(PI * (t - a) / (b - a)))
const win = (t: number, a: number, b: number, c: number, d: number) => ease(t, a, b) * (1 - ease(t, c, d))

const cream = '#fff8e6', parchment = '#e6dec9', slate = '#435361', darkSlate = '#26313b', lightSlate = '#7c909e'
const cobalt = '#1d4c8c', blueFill = '#2c6cb8', blueLine = '#8fd0ff', blueBright = '#dff3ff'
const mint = '#60db9d', emerald = '#238455', sun = '#ffc75d', glow = '#ffedaa', amber = '#e59a3c'
const oak = '#9c6638', oakDark = '#6e4522', oakLight = '#c48a54'
const plum = '#6e5294', lilac = '#c7a7f2', coral = '#e67356', sky = '#72cfee', ice = '#d9f6ff'
const charcoal = '#171b22', screenBg = '#11161d'

function box(x: number, y: number, w: number, h: number, color: string) {
  let a = q(x), b = q(y), z = q(x + w), last = Math.min(48, q(y + h))
  if (paint.window) {
    a = Math.max(a, paint.window.left)
    b = Math.max(b, paint.window.top)
    z = Math.min(z, paint.window.right)
    last = Math.min(last, paint.window.bottom)
  }
  if (z > a && last > b) paint.parts.push([a, b, z - a, last - b, color])
}

function sparkle(x: number, y: number, v: number, color: string) {
  if (v < 0.16) return
  const n = q(3 * v)
  box(x - n, y - 0.5, n * 2, 1, color)
  box(x - 0.5, y - n, 1, n * 2, color)
  if (v > 0.65) box(x - 1, y - 1, 2, 2, glow)
}

function miniTick(x: number, y: number, progress: number, color = mint) {
  if (progress <= 0) return
  const a = unit(progress * 2.4)
  const b = unit((progress - 0.4) * 1.7)
  for (let i = 0; i < 3 * a; i++) box(x + i, y + 2 + i, 1.5, 1.5, color)
  if (b > 0) {
    for (let i = 0; i < 5 * b; i++) box(x + 2 + i, y + 4 - i, 1.5, 1.5, color)
  }
}

function draftingTable() {
  // Compact studio desk (x = 43..79, floor = 48).
  r(43, 37, 36, 3, oakLight)
  r(43, 39, 36, 2, oak)
  r(45, 41, 3, 7, oakDark)
  r(74, 41, 3, 7, oakDark)
  r(48, 43, 26, 2, oak)
}

function blueprintSheet(unroll: number, revBadge: boolean, stamped: number, reviseLine: number) {
  const fullW = 32
  const w = Math.max(4, q(fullW * unroll))
  const left = 45
  const top = 11
  const h = 25
  // Rolled edge on the right while unrolling/rolling
  within(left, top, left + w, top + h, () => {
    box(left, top, fullW, h, cobalt)
    box(left + 1, top + 1, fullW - 2, h - 2, blueFill)
    // Subtle blueprint grid
    for (let gx = left + 6; gx < left + fullW - 2; gx += 6) box(gx, top + 2, 0.5, h - 4, '#3a7ec9')
    for (let gy = top + 6; gy < top + h - 2; gy += 6) box(left + 2, gy, fullW - 4, 0.5, '#3a7ec9')
    // Three flowchart nodes + connecting paths
    box(left + 4, top + 5, 8, 5, blueBright)
    box(left + 5, top + 6, 6, 3, cobalt)
    box(left + 12, top + 7, 4, 1, blueLine)
    box(left + 16, top + 5, 8, 5, revBadge ? sun : blueBright)
    box(left + 17, top + 6, 6, 3, revBadge ? '#784e12' : cobalt)
    box(left + 20, top + 10, 1, 4, blueLine)
    box(left + 8, top + 14, 16, 6, blueBright)
    box(left + 9, top + 15, 14, 4, cobalt)
    box(left + 10, top + 16.5, 9, 1, blueLine)
    // Optional revision arrow drawn during review
    if (reviseLine > 0) {
      box(left + 5, top + 11, 1, 6 * reviseLine, mint)
      box(left + 5, top + 16, 4 * reviseLine, 1, mint)
    }
    // Approval stamp badge in bottom-right corner
    if (stamped > 0) {
      const s = unit(stamped)
      box(left + 22, top + 15, 8, 8, emerald)
      box(left + 23, top + 16, 6, 6, '#144c33')
      miniTick(left + 23, top + 16.5, s, mint)
    }
  })
  // White blueprint edge / cylinder curl
  const curlX = left + w - 2
  box(curlX, top - 1, 4, h + 2, blueBright)
  box(curlX + 1, top, 2, h, blueLine)
}

function drawBlueprint(t: number) {
  const open = ease(t, 0.08, 0.78)
  const roll = ease(t, 2.85, 3.55)
  const sheet = open * (1 - roll)
  const stampHit = bump(t, 1.75, 2.2)
  const stamped = ease(t, 1.9, 2.25)
  const happy = t >= 2.2 && t <= 3.6
  const hop = happy ? Math.round(3 * bump(t, 2.25, 2.75)) : 0

  draftingTable()
  if (sheet > 0.06) {
    blueprintSheet(sheet, false, stamped, 0)
  } else if (roll > 0.85) {
    // Tied blueprint tube resting on the desk
    box(49, 31, 24, 6, blueFill)
    box(49, 31, 24, 2, blueBright)
    box(49, 35, 24, 2, cobalt)
    box(59, 30.5, 4, 7, coral)
    box(60, 31.5, 2, 5, sun)
  }

  // Stamp tool pressing down at t = 1.65..2.2
  if (t > 1.55 && t < 2.32) {
    const sy = mix(10, 22, stampHit)
    box(66, sy - 6, 4, 6, oak)
    box(64, sy, 8, 3, emerald)
    box(65, sy - 5, 2, 2, oakLight)
  }

  if (t > 1.95 && t < 2.95) {
    sparkle(75, 13, bump(t, 1.98, 2.65), sun)
    sparkle(46, 10, bump(t, 2.1, 2.8), mint)
    sparkle(73, 29, bump(t, 2.22, 2.92), glow)
  }

  const scan = t > 0.8 && t < 1.75 ? Math.round(Math.sin((t - 0.8) * 6)) : 0
  paint.drop = -hop
  paint.isBlinking = t > 3.65 && t < 3.8
  him({
    look: happy ? 'happy' : 'open',
    ex: happy ? 0 : 2,
    ey: t > 0.8 && t < 1.75 ? -1 : 0,
    lean: Math.round(1.5 * stampHit + 0.5 * scan),
    squash: Math.round(2 * bump(t, 2.05, 2.3)),
    left: happy ? 4 : Math.round(2 * stampHit),
    right: happy ? 5 : Math.round(5 * stampHit + 2 * open * (1 - roll)),
  })
  paint.drop = 0
}

function drawReview(t: number) {
  const open = ease(t, 0.08, 0.65)
  const revise = ease(t, 2.55, 3.25)
  draftingTable()
  blueprintSheet(open, true, 0, revise)

  // Magnifying glass sweeping across the nodes (t = 0.65..2.55)
  if (t > 0.6 && t < 2.75) {
    const sweep = ease(t, 0.7, 2.45)
    const mx = mix(51, 69, 0.5 - 0.5 * Math.cos(sweep * 2 * PI))
    const my = 18 + 4 * Math.sin(sweep * PI)
    // Handle pointing toward Clawd
    for (let i = 0; i < 6; i++) box(mx - 4 - i * 1.1, my + 4 + i * 1.1, 2.2, 2.2, oakDark)
    // Brass ring + sky glass
    box(mx - 5, my - 5, 10, 10, amber)
    box(mx - 4, my - 6, 8, 12, amber)
    box(mx - 6, my - 4, 12, 8, amber)
    box(mx - 4, my - 4, 8, 8, sky)
    box(mx - 3, my - 3, 3, 2, ice)
  }

  // Pencil drawing revision line (t = 2.5..3.45)
  if (t > 2.48 && t < 3.45) {
    const px = 49 + 4 * revise
    const py = 21 + 5 * Math.min(1, revise * 1.4)
    box(px - 2, py - 5, 2.5, 6, sun)
    box(px - 2, py - 6, 2.5, 1.5, coral)
    box(px - 1.5, py + 1, 1.5, 1.5, charcoal)
  }

  if (t > 3.1 && t < 3.85) {
    sparkle(53, 27, bump(t, 3.12, 3.72), mint)
    sparkle(75, 12, bump(t, 3.22, 3.82), sky)
  }

  paint.isBlinking = (t > 1.45 && t < 1.58) || (t > 3.6 && t < 3.74)
  him({
    look: t > 3.25 && t < 3.75 ? 'happy' : 'open',
    ex: 2,
    ey: t > 0.7 && t < 2.5 ? -1 : 0,
    lean: Math.round(1.5 * bump(t, 0.7, 2.5)),
    squash: Math.round(1.5 * bump(t, 2.5, 3.2)),
    left: 1,
    right: Math.round(5 * win(t, 0.6, 0.9, 3.3, 3.6)),
  })
}

function drawChecklist(t: number) {
  const enter = ease(t, 0.06, 0.45)
  const exit = ease(t, 3.45, 3.92)
  const lift = (1 - enter) * 14 + exit * 14
  const check2 = ease(t, 0.95, 1.55)
  const check3 = ease(t, 1.65, 2.15)
  const done = t >= 2.05 && t < 3.5
  const hop = done ? Math.round(3 * bump(t, 2.1, 2.6)) : 0

  const bx = 46, by = 6 + lift, bw = 30, bh = 33
  within(42, 0, 82, 47, () => {
    // Clipboard frame
    box(bx, by, bw, bh, darkSlate)
    box(bx + 1, by + 1, bw - 2, bh - 2, slate)
    box(bx + 2, by + 3, bw - 4, bh - 5, parchment)
    box(bx + 2, by + 3, bw - 5, bh - 6, cream)
    // Metallic top clip
    box(bx + 9, by - 2, 12, 5, lightSlate)
    box(bx + 11, by - 3, 8, 2, PALE)
    box(bx + 13, by - 1, 4, 2, darkSlate)

    // Three checklist rows
    const rows = [
      { y: by + 7, checked: 1, barW: 13 },
      { y: by + 14, checked: check2, barW: 15 },
      { y: by + 21, checked: check3, barW: 11 },
    ]
    for (const row of rows) {
      box(bx + 4, row.y, 5, 5, slate)
      box(bx + 5, row.y + 1, 3, 3, row.checked > 0.5 ? '#1b4735' : cream)
      miniTick(bx + 4, row.y - 0.5, row.checked, mint)
      box(bx + 11, row.y + 1.5, row.barW, 2, row.checked > 0.5 ? emerald : lightSlate)
    }

    // Bottom progress bar
    const progress = (1 + check2 + check3) / 3
    box(bx + 4, by + 28, bw - 8, 2.5, darkSlate)
    box(bx + 4, by + 28, (bw - 8) * progress, 2.5, progress > 0.95 ? mint : sky)
  })

  // Golden pencil stroking rows 2 & 3
  if (t > 0.85 && t < 2.25) {
    const step2 = t < 1.6
    const p = step2 ? check2 : check3
    const px = 49 + 5 * p
    const py = (step2 ? 19 : 26) - 3 * Math.sin(p * PI)
    box(px - 2, py - 5, 2.5, 6, sun)
    box(px - 2, py - 6, 2.5, 1.5, coral)
    box(px - 1.5, py + 1, 1.5, 1.5, charcoal)
  }

  if (t > 1.95 && t < 3.1) {
    sparkle(77, 8, bump(t, 1.98, 2.75), sun)
    sparkle(45, 10, bump(t, 2.15, 2.95), mint)
    sparkle(76, 33, bump(t, 2.25, 3.05), glow)
  }

  paint.drop = -hop
  paint.isBlinking = t > 3.55 && t < 3.7
  him({
    look: done ? 'happy' : 'open',
    ex: done ? 0 : 2,
    ey: -1,
    lean: Math.round(1.5 * win(t, 0.85, 1.05, 2.1, 2.3)),
    squash: Math.round(2 * bump(t, 1.9, 2.15)),
    left: done ? 4 : 1,
    right: done ? 5 : Math.round(6 * win(t, 0.8, 1.0, 2.2, 2.45)),
  })
  paint.drop = 0
}

function drawArtifact(t: number) {
  const rise = ease(t, 0.1, 0.7)
  const lower = ease(t, 3.35, 3.9)
  const present = rise * (1 - lower)
  const bob = Math.sin(t * 4.5) * 1.2 * win(t, 0.7, 1.0, 3.1, 3.4)
  const fx = 46, fy = mix(36, 9, present) + bob, fw = 30, fh = 29

  within(42, 0, 82, 47, () => {
    // Drop shadow
    if (present > 0.3) box(fx + 2, 45, fw - 4, 2, '#2d3742')
    // Bound folio card with terracotta spine
    box(fx, fy, fw, fh, '#8f472e')
    box(fx, fy, 4, fh, CLAY)
    box(fx + 1, fy + 1, 1.5, fh - 2, '#f09a78')
    box(fx + 4, fy + 1, fw - 5, fh - 2, parchment)
    box(fx + 4, fy + 1, fw - 6, fh - 3, cream)
    // Header ribbon
    box(fx + 6, fy + 3, fw - 10, 5, plum)
    box(fx + 8, fy + 5, 10, 1.5, lilac)
    // Mini chart & structured text preview
    const bars = [
      { dx: 7, h: 5, c: sky },
      { dx: 11, h: 8, c: mint },
      { dx: 15, h: 6, c: sun },
      { dx: 19, h: 9, c: coral },
    ]
    for (const bar of bars) {
      const bh = bar.h * ease(t, 0.55, 1.2)
      box(fx + bar.dx, fy + 19 - bh, 3, bh, bar.c)
    }
    box(fx + 6, fy + 21, 16, 1.5, lightSlate)
    box(fx + 6, fy + 24, 11, 1.5, lightSlate)
    // Golden ribbon seal
    const seal = ease(t, 1.05, 1.45)
    if (seal > 0) {
      box(fx + fw - 8, fy + fh - 8, 5, 5, amber)
      box(fx + fw - 7, fy + fh - 7, 3, 3, sun)
      box(fx + fw - 6, fy + fh - 3, 1.5, 4 * seal, coral)
    }
  })

  if (t > 1.15 && t < 3.1) {
    sparkle(77, 10, bump(t, 1.2, 2.0), sun)
    sparkle(45, 7, bump(t, 1.65, 2.45), lilac)
    sparkle(76, 33, bump(t, 2.15, 2.95), glow)
  }

  const proud = t > 1.05 && t < 3.2
  paint.isBlinking = (t > 1.8 && t < 1.94) || (t > 3.55 && t < 3.7)
  him({
    look: proud ? 'happy' : 'open',
    ex: 2,
    ey: -1,
    lean: Math.round(1.5 * present),
    squash: Math.round(1.5 * bump(t, 0.65, 0.95)),
    left: proud ? 3 : 1,
    right: Math.round(5 * present),
  })
}

function drawEasel(t: number) {
  // Wooden A-frame easel (x = 45..77, floor = 48)
  r(60, 4, 3, 5, oakDark)
  for (let i = 0; i < 15; i++) {
    box(53 - i * 0.45, 33 + i, 2.5, 1.2, oakDark)
    box(68 + i * 0.45, 33 + i, 2.5, 1.2, oakDark)
  }
  r(60, 34, 3, 12, oak)
  // Canvas frame + ledge
  r(47, 8, 28, 24, oak)
  r(48, 9, 26, 22, cream)
  r(45, 32, 32, 3, oakLight)
  r(45, 34, 32, 1.5, oakDark)

  // Painting materializes progressively over 3 brush sweeps (t = 0.45..2.0)
  const skyP = ease(t, 0.45, 0.95)
  const hillP = ease(t, 0.95, 1.5)
  const motifP = ease(t, 1.5, 2.05)

  within(48, 9, 74, 31, () => {
    if (skyP > 0) {
      box(48, 9, 26 * skyP, 8, '#a6d8ff')
      box(48, 17, 26 * skyP, 5, '#ffd7b5')
    }
    if (hillP > 0) {
      // Rolling pixel hills
      for (let dx = 0; dx < 26 * hillP; dx += 2) {
        const hh = 6 + Math.round(3 * Math.sin(dx * 0.25))
        box(48 + dx, 31 - hh, 2.5, hh, dx < 14 ? emerald : mint)
      }
    }
    if (motifP > 0) {
      // Glowing golden banana / crescent sun motif in the upper canvas
      const w = 8 * motifP
      box(63, 12, w * 0.6, 2, sun)
      box(65, 14, w * 0.7, 3, GOLD)
      box(64, 17, w * 0.8, 2, sun)
      box(62, 18.5, w * 0.5, 1.5, glow)
      // Tiny red flower accent on the hill
      box(53, 25, 2.5 * motifP, 2.5 * motifP, coral)
    }
  })

  // Palette held by Clawd + moving brush
  const painting = t > 0.35 && t < 2.2
  if (painting) {
    box(35, 31, 7, 5, oakLight)
    box(36, 32, 1.5, 1.5, coral)
    box(38.5, 32, 1.5, 1.5, sun)
    box(37, 34, 1.5, 1.5, sky)
    const sweep = (t - 0.35) * 5.2
    const bx = 52 + 16 * (0.5 - 0.5 * Math.cos(sweep))
    const by = 13 + 12 * unit((t - 0.45) / 1.55) + 2 * Math.sin(sweep * 2)
    box(bx - 5, by + 1, 6, 2, oak)
    box(bx, by, 3, 2.5, motifP > 0 ? sun : hillP > 0 ? mint : sky)
  }

  const proud = t >= 2.15 && t < 3.65
  const hop = proud ? Math.round(3 * bump(t, 2.2, 2.75)) : 0
  if (t > 2.05 && t < 3.3) {
    sparkle(75, 9, bump(t, 2.08, 2.85), sun)
    sparkle(47, 7, bump(t, 2.25, 3.05), sky)
    sparkle(74, 29, bump(t, 2.45, 3.22), glow)
  }

  paint.drop = -hop
  paint.isBlinking = t > 3.6 && t < 3.74
  him({
    look: proud ? 'happy' : 'open',
    ex: proud ? 0 : 2,
    ey: painting ? -1 : 0,
    lean: painting ? Math.round(Math.sin(t * 7)) : 0,
    squash: Math.round(2 * bump(t, 2.0, 2.22)),
    left: painting ? 3 : proud ? 4 : 0,
    right: painting ? 5 + Math.round(Math.sin(t * 11)) : proud ? 5 : 0,
  })
  paint.drop = 0
}

function drawShutter(t: number) {
  const bx = 44, by = 8, bw = 34, bh = 27
  const lock = ease(t, 0.55, 1.45)
  const flash = bump(t, 1.58, 1.92)
  const snapOut = ease(t, 1.95, 2.55)
  const verified = ease(t, 2.4, 2.95)

  // Browser window frame + stand
  r(57, 35, 8, 5, slate)
  r(53, 39, 16, 3, darkSlate)
  r(bx, by, bw, bh, darkSlate)
  r(bx + 1, by + 1, bw - 2, 4, slate)
  // Window dots
  r(bx + 3, by + 2, 1.5, 1.5, coral)
  r(bx + 6, by + 2, 1.5, 1.5, sun)
  r(bx + 9, by + 2, 1.5, 1.5, mint)
  r(bx + 1, by + 5, bw - 2, bh - 6, screenBg)

  // Scrolling page wireframe inside browser
  const scroll = Math.floor(ease(t, 0.1, 1.3) * 6)
  within(bx + 2, by + 6, bx + bw - 2, by + bh - 2, () => {
    box(bx + 4, by + 8 - scroll, 16, 3, sky)
    box(bx + 4, by + 13 - scroll, 24, 2, lightSlate)
    box(bx + 4, by + 17 - scroll, 18, 2, '#4a6173')
    box(bx + 4, by + 21 - scroll, 11, 7, plum)
    box(bx + 17, by + 21 - scroll, 11, 7, '#285e54')
  })

  // Viewfinder brackets converging (t = 0.5..1.65)
  if (t > 0.45 && t < 1.72) {
    const pad = mix(5, 1, lock)
    const lx = bx + 2 + pad, rx = bx + bw - 2 - pad
    const ty = by + 6 + pad * 0.7, dy = by + bh - 2 - pad * 0.7
    const arm = 4
    const col = lock > 0.9 ? sun : PAPER
    box(lx, ty, arm, 1.5, col); box(lx, ty, 1.5, arm, col)
    box(rx - arm, ty, arm, 1.5, col); box(rx - 1.5, ty, 1.5, arm, col)
    box(lx, dy - 1.5, arm, 1.5, col); box(lx, dy - arm, 1.5, arm, col)
    box(rx - arm, dy - 1.5, arm, 1.5, col); box(rx - 1.5, dy - arm, 1.5, arm, col)
  }

  // Crisp shutter flash
  if (flash > 0.15) {
    box(bx + 1, by + 5, bw - 2, bh - 6, flash > 0.6 ? '#ffffff' : ice)
  }

  // Polaroid snapshot card sliding out with green verified badge (t = 1.95..3.7)
  if (t > 1.92 && t < 3.85) {
    const hide = ease(t, 3.45, 3.85)
    const cx = 53 + snapOut * 12
    const cy = 22 + hide * 14
    within(42, 6, 82, 47, () => {
      box(cx, cy, 16, 17, darkSlate)
      box(cx + 1, cy + 1, 14, 15, cream)
      box(cx + 2, cy + 2, 12, 9, cobalt)
      box(cx + 3, cy + 3, 6, 2, sky)
      box(cx + 3, cy + 6, 9, 4, mint)
      if (verified > 0) {
        box(cx + 9, cy + 10, 6, 6, emerald)
        miniTick(cx + 9, cy + 10.5, verified, mint)
      }
    })
  }

  if (t > 1.7 && t < 2.7) {
    sparkle(bx + bw - 2, by + 6, bump(t, 1.72, 2.35), ice)
    sparkle(bx + 2, by + bh - 2, bump(t, 1.85, 2.55), sun)
  }

  const happy = t > 2.35 && t < 3.5
  paint.isBlinking = flash > 0.5 || (t > 3.6 && t < 3.74)
  him({
    look: happy ? 'happy' : flash > 0.5 ? 'shut' : 'open',
    ex: 2,
    ey: -1,
    lean: Math.round(1.5 * bump(t, 1.55, 1.95)),
    squash: Math.round(2 * flash),
    left: happy ? 3 : 0,
    right: Math.round(4 * win(t, 0.5, 0.85, 2.0, 2.3) + (happy ? 4 : 0)),
  })
}

const HEART_SM = ['.#.#.', '#####', '#####', '.###.', '..#..'] as const
const HEART_LG = ['.##.##.', '#######', '#######', '.#####.', '..###..', '...#...'] as const

function pixelHeart(cx: number, cy: number, big: boolean, color: string, shine: string) {
  const rows = big ? HEART_LG : HEART_SM
  const x0 = q(cx - rows[0].length / 2)
  const y0 = q(cy - rows.length / 2)
  for (let j = 0; j < rows.length; j++) {
    const row = rows[j]
    for (let i = 0; i < row.length; i++) {
      if (row[i] === '#') box(x0 + i, y0 + j, 1, 1, color)
    }
  }
  box(x0 + 1, y0 + 1, 1, 1, shine)
}

function miniAllyClawd(x: number, y: number, lean: number, happy: boolean, blush: boolean, armLift: number) {
  const bx = q(x + lean)
  const by = q(y)
  // 4 mini feet grounded at y + 13
  box(bx + 1.5, by + 10, 1.5, 3, CLAY)
  box(bx + 4, by + 10, 1.5, 3, CLAY)
  box(bx + 9.5, by + 10, 1.5, 3, CLAY)
  box(bx + 12, by + 10, 1.5, 3, CLAY)
  // Stub arms
  box(bx - 2, by + 4.5 - armLift, 2.5, 2, HAND)
  box(bx + 14.5, by + 4.5 - armLift, 2.5, 2, HAND)
  // Body (15x10, 5/8 scale of main 24x16)
  box(bx, by, 15, 10, CLAY)
  // Eyes facing left toward main Clawd
  if (happy) {
    // Happy ^ ^ arcs
    box(bx + 2.5, by + 3.5, 1, 1, INK); box(bx + 3.5, by + 2.5, 1.5, 1, INK); box(bx + 5, by + 3.5, 1, 1, INK)
    box(bx + 8.5, by + 3.5, 1, 1, INK); box(bx + 9.5, by + 2.5, 1.5, 1, INK); box(bx + 11, by + 3.5, 1, 1, INK)
  } else {
    box(bx + 3, by + 3, 2, 2.5, INK)
    box(bx + 9, by + 3, 2, 2.5, INK)
  }
  if (blush) {
    box(bx + 1, by + 5.5, 2, 1.5, '#ff8fab')
    box(bx + 11.5, by + 5.5, 2, 1.5, '#ff8fab')
  }
}

function drawNuzzle(t: number) {
  // 0.0..0.85: mini ally hops in from right; 0.85..2.65: cheek-to-cheek nuzzle with floating hearts;
  // 2.65..3.65: happy bounce and mini ally hops away; 3.65..4.0: main Clawd settles.
  const arrive = ease(t, 0.06, 0.82)
  const depart = ease(t, 2.82, 3.68)
  const cuddled = win(t, 0.78, 1.0, 2.55, 2.82)
  const sway = cuddled * Math.sin((t - 0.85) * 9)
  const hopIn = t < 0.85 ? Math.max(0, Math.sin(arrive * Math.PI * 2)) * 5 : 0
  const hopTogether = bump(t, 2.55, 2.9) * 3.5
  const hopOut = t > 2.82 && t < 3.7 ? Math.max(0, Math.sin(depart * Math.PI * 2)) * 5.5 : 0

  const mainLean = Math.round(cuddled * (2 + 0.6 * sway))
  const happy = t >= 0.75 && t <= 3.55
  const mainHop = Math.round(hopTogether)

  paint.drop = -mainHop
  paint.isBlinking = t > 3.65 && t < 3.8
  him({
    look: happy ? 'happy' : 'open',
    ex: 2,
    ey: cuddled > 0.2 ? 0 : -1,
    lean: mainLean,
    squash: Math.round(1.5 * bump(t, 0.78, 1.05)),
    left: hopTogether > 0.4 ? 4 : cuddled > 0.4 ? 1 : 0,
    right: hopTogether > 0.4 ? 5 : cuddled > 0.4 ? 2 : 0,
  })
  // Rosy cheek blush on main Clawd during nuzzle
  if (cuddled > 0.35) {
    box(15 + mainLean, 36.5 - mainHop, 2.5, 1.5, '#ff8fab')
    box(31 + mainLean, 36.5 - mainHop, 2.5, 1.5, '#ff8fab')
  }
  paint.drop = 0

  // Mini ally Clawd (clips cleanly inside [0, 82] so it never overflows desk width)
  if (t < 3.72) {
    const miniX = t < 2.82 ? mix(66, 39.5, arrive) : mix(39.5, 76, depart)
    const miniY = 35 - hopIn - hopTogether - hopOut
    const miniLean = -cuddled * (2.2 - 0.6 * sway)
    const armLift = hopTogether > 0.4 ? 2.5 : cuddled > 0.4 ? 1 : 0
    within(0, 0, 82, 48, () => {
      miniAllyClawd(miniX, miniY, miniLean, happy, cuddled > 0.35, armLift)
    })
  }

  // Rising pixel hearts & warm sparkles above the nuzzle point
  const hearts: readonly [start: number, span: number, cx: number, big: boolean, col: string][] = [
    [0.95, 1.35, 39, false, '#ff5c8a'],
    [1.35, 1.45, 33, true, '#ff4d7d'],
    [1.78, 1.35, 45, false, '#ff8fab'],
    [2.45, 1.15, 38, true, '#ff5c8a'],
  ]
  for (const [start, span, hx, big, col] of hearts) {
    const p = (t - start) / span
    if (p <= 0 || p >= 1) continue
    const y = mix(24, 6, ease(p, 0, 1))
    const drift = Math.sin(p * Math.PI * 2) * 2
    within(6, 2, 80, 46, () => {
      pixelHeart(hx + drift, y, big, col, '#fff0f5')
    })
  }

  if (t > 1.0 && t < 3.3) {
    sparkle(27, 15, bump(t, 1.05, 1.85), sun)
    sparkle(51, 13, bump(t, 1.5, 2.3), glow)
    sparkle(42, 9, bump(t, 2.35, 3.15), sun)
  }
}

function drawPeek(t: number) {
  // 0.0..0.75: main Clawd sneaks/leans forward toward mini ally's glowing screen;
  // 0.75..2.55: peers curiously over the ally's shoulder; at 1.95 ally glances back with `!`;
  // 2.55..3.6: main Clawd hops back upright, looks away whistling innocently with a note; 3.6..4.0: settle.
  const leanIn = win(t, 0.08, 0.72, 2.5, 2.88)
  const noticed = win(t, 1.92, 2.08, 2.55, 2.82)
  const caughtHop = bump(t, 2.45, 2.78) * 3.5
  const innocent = win(t, 2.75, 2.95, 3.55, 3.85)
  const scan = leanIn > 0.5 ? Math.sin((t - 0.7) * 6) : 0

  // Compact glowing mini workstation on the right (x = 59..80, floor = 48)
  r(66, 40, 6, 4, slate)
  r(63, 44, 12, 4, darkSlate)
  r(59, 23, 21, 17, darkSlate)
  r(60, 24, 19, 15, screenBg)
  const scroll = Math.floor(t * 4) % 4
  within(61, 25, 78, 38, () => {
    box(62, 26 + scroll * 0.5, 9, 1.5, mint)
    box(62, 29.5 - scroll * 0.5, 13, 1.5, sky)
    box(62, 33 + (scroll % 2) * 0.5, 10, 1.5, lightSlate)
    if (Math.floor(t * 6) % 2 === 0) box(73, 33, 2, 2, sun)
  })

  // Mini ally Clawd busy at its mini screen (x = 44..59, floor = 48), briefly glancing left when noticing
  const typingBob = noticed > 0.3 ? 0 : (Math.floor(t * 10) % 2)
  const allyX = 44
  const allyY = 35
  const allyLean = noticed > 0.3 ? -1 : 1
  within(0, 0, 82, 48, () => {
    const bx = q(allyX + allyLean)
    const by = q(allyY)
    box(bx + 1.5, by + 10, 1.5, 3, CLAY)
    box(bx + 4, by + 10, 1.5, 3, CLAY)
    box(bx + 9.5, by + 10, 1.5, 3, CLAY)
    box(bx + 12, by + 10, 1.5, 3, CLAY)
    box(bx - 2, by + 4.5, 2.5, 2, HAND)
    box(bx + 14.5, by + 4.5 - typingBob, 2.5, 2, HAND)
    box(bx, by, 15, 10, CLAY)
    // Eyes: look right at monitor normally, dart left toward main Clawd when noticing
    const eyeShift = noticed > 0.3 ? -1 : 1.5
    box(bx + 3 + eyeShift, by + 3, 2, 2.5, INK)
    box(bx + 9 + eyeShift, by + 3, 2, 2.5, INK)
  })

  // Curiosity `?` while peeking cleanly, then `!` alert above mini ally when caught
  if (leanIn > 0.55 && noticed < 0.25) {
    const qy = 14 + Math.round(Math.sin(t * 6))
    within(6, 4, 80, 44, () => {
      box(40, qy, 4, 1.5, sun)
      box(43, qy + 1.5, 1.5, 2, sun)
      box(41.5, qy + 3.5, 2, 1.5, sun)
      box(41.5, qy + 6, 1.5, 1.5, glow)
    })
  }
  if (noticed > 0.25) {
    const ey = 21 - Math.round(noticed * 2)
    within(6, 4, 80, 44, () => {
      box(51, ey, 2, 5, coral)
      box(51, ey + 6.5, 2, 2, sun)
    })
  }

  // Innocent floating musical note while pretending nothing happened
  if (innocent > 0.2) {
    const ny = mix(22, 12, ease(t, 2.75, 3.6))
    within(6, 4, 80, 44, () => {
      box(10, ny + 4, 3, 2, sky)
      box(12, ny, 1.5, 5, sky)
      box(13.5, ny, 3, 1.5, glow)
    })
  }

  const mainLean = Math.round(leanIn * 4)
  paint.drop = -Math.round(caughtHop)
  paint.isBlinking = t > 3.68 && t < 3.82
  him({
    look: innocent > 0.3 ? 'happy' : 'open',
    ex: innocent > 0.2 ? -2 : 2,
    ey: leanIn > 0.4 ? Math.round(scan * 0.8) : 0,
    lean: mainLean,
    squash: Math.round(1.5 * bump(t, 2.38, 2.58)),
    left: caughtHop > 0.5 ? 3 : 0,
    right: caughtHop > 0.5 ? 4 : leanIn > 0.4 ? 2 : 0,
  })
  paint.drop = 0
}

export function drawAgyReaction(t: number, scene: AgyScene) {
  switch (scene) {
    case 'blueprint': drawBlueprint(t); break
    case 'review': drawReview(t); break
    case 'checklist': drawChecklist(t); break
    case 'artifact': drawArtifact(t); break
    case 'easel': drawEasel(t); break
    case 'shutter': drawShutter(t); break
    case 'nuzzle': drawNuzzle(t); break
    case 'peek': drawPeek(t); break
  }
}
