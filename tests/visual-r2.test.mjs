import test from 'node:test'
import assert from 'node:assert/strict'
import { FRAME_MS } from '../src/art/motion.ts'

test('R2 restoring a retired guest’s host cannot replay a completed handoff', async () => {
  let hearts=0, render
  const context={
    clearRect(){ hearts=0 },
    fillRect(){ if(this.fillStyle==='#fff0f5') hearts++ },
  }
  const node={ setAttribute(){}, hasAttribute:()=>false,
    classList:{toggle(){},contains:()=>true}, getContext:()=>context }
  globalThis.window={ webkit:{messageHandlers:{busy:{postMessage(){}}}},
    busyPrefs:'{"parallel":true,"motion":"still"}' }
  globalThis.document={ documentElement:{}, body:node, getElementById:()=>node, querySelector:()=>node }
  globalThis.matchMedia=()=>({ matches:false, addEventListener(){} })
  const timer=globalThis.setInterval
  try {
    globalThis.setInterval=(f,ms)=>{ if(ms===FRAME_MS) render=f; return 0 }
    await import('../src/web.ts')
  } finally { globalThis.setInterval=timer }
  const state={act:'think',task:'command',computer:1,helpers:[],born:0}
  const a={...state,seat:1}, b={...state,seat:3}
  const guest=(seat,hostSeat)=>({...state,seat,guest:true,hostSeat})
  const send=desks=>window.updateDoing({...state,selectedSeat:3,desks})
  const result=id=>({...a,reactions:[{id,kind:'nuzzle',mini:false,handoff:true}]})
  send([a,guest(2,1),b,guest(4,3)])
  send([result(1),b,guest(4,3)])
  assert.ok(hearts>0)
  for(let i=0;i<120;i++) render()
  assert.equal(hearts,0)
  window.setParallel(false)
  window.setParallel(true)
  assert.equal(hearts,0)
  send([result(2),b,guest(4,3)])
  assert.ok(hearts>0)
})
