import test from 'node:test'
import assert from 'node:assert/strict'
import { arrange, compose, locate } from '../src/stage.ts'
import * as art from '../src/clawd.ts'

const host = { room: 0, resting: 'sleep', parts: art.frame('sleep', 36, 0) }
const mini = hostDesk => ({
  room: 0, parts: art.frame('code', 22, 1), hostDesk, miniScale: 5/8
})
const vp = { width: 752, height: 96, gap: 180, zoom: 1 }

test('V1 — use the split chosen for interleaved pairs', () => {
  const row = [0, 2, 4, 6].flatMap(i => [host, mini(i)])
  const { places, scale } = arrange(row, vp)
  assert.equal(scale, 1)
  assert.deepEqual(places.filter(s => s.side === 'right').map(s => s.desk),
                   [0, 1, 2, 3])
  assert.deepEqual(places.filter(s => s.side === 'left').map(s => s.desk),
                   [4, 5, 6, 7])
})

test('V2 — an idle guest can use empty space for the ball', () => {
  const which = art.IDLE.turns.findIndex(p => p.id === 'ball')
  const parts = art.frame('idle', 1, 0, undefined, undefined, 0, {which, t:1})
  const v = { ...vp, width: 736, zoom: 2 }
  const idleGuest = { ...mini(1), resting: 'idle', parts }
  const scene = compose([host, host, idleGuest], v)
  assert.deepEqual(scene.parts.find(p => p[4] === '#c8323c'),
                   [270.5, 93.5, 3.75, 2.5, '#c8323c'])
  assert.equal(locate(scene.layout, 272, 95)?.desk, 2)
  assert.equal(locate(scene.layout, 279, 95), undefined)
})

test('V3 — the visible mini uses exactly the same top and floor as locate', () => {
  const v = { ...vp, width: 361, zoom: 1.5 }
  const l = arrange([host, mini(0)], v)
  const x = l.places[1].x + 10*l.scale
  const y = v.height - 48*(l.scale*(5/8))
  assert.equal(locate(l, x, y)?.desk, 1)
  assert.equal(locate(l, x, y)?.y, 0)
  assert.equal(locate(l, x, v.height), undefined)
})

test('V4 — switching parallel off retains only the selected family', async () => {
  const node = { setAttribute(){}, hasAttribute:()=>false,
    classList:{toggle(){},contains:()=>true},
    getContext:()=>({clearRect(){},fillRect(){}}) }
  let mains
  const postMessage = m => { if ('mains' in m) mains = m.mains }
  globalThis.window = { webkit:{messageHandlers:{busy:{postMessage}}},
                        busyPrefs:'{"parallel":true}' }
  globalThis.document = { documentElement:{}, body:node,
    getElementById:()=>node, querySelector:()=>node }
  globalThis.matchMedia = () => ({ matches:false, addEventListener(){} })
  const timer = globalThis.setInterval
  try {
    globalThis.setInterval = () => 0
    await import('../src/web.ts')
  } finally { globalThis.setInterval = timer }
  const a = { act:'ponder', task:null, computer:0, helpers:[], born:0 }
  const guest = (seat, hostSeat) => ({...a, seat, guest:true, hostSeat})
  const desks = [{...a,seat:1}, guest(2,1), {...a,seat:3}, guest(4,3),
                 guest(5,3), {...a,seat:6,act:'idle',unread:true}]
  window.updateDoing({...a, desks, selectedSeat:3})
  assert.equal(mains, 6)
  window.setParallel(false)
  assert.equal(mains, 3)
  window.updateDoing({...a, desks, selectedSeat:1})
  assert.equal(mains, 2)
  window.updateDoing({...a, desks:desks.slice(0,2)})
  assert.equal(mains, 2)
  window.updateDoing(a)
  assert.equal(mains, 1)
})
