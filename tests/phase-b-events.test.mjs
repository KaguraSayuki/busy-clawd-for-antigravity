import test from 'node:test'
import assert from 'node:assert/strict'
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { watch } from '../src/events.ts'
import { Reactions } from '../src/reactions.ts'
import { Engine, idle } from '../src/engine.ts'
import * as clawd from '../src/clawd.ts'
import { clawdPicture } from '../src/desktop-art.ts'
import { compose } from '../src/stage.ts'

const A='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', B=A.replaceAll('a','b')
const work='codex exec private_sentinel'
const ids = d => d.desks?.filter(x=>x.guest) ?? []
const has = (d,k) => !!d.reactions?.some(x=>x.kind===k)
const pose = d => {
  const r = new Reactions()
  r.update(d,0)
  return r.frame(0,false)?.kind
}
function trial(name,body) {
  test(name,()=>{
    const root=mkdtempSync(join(tmpdir(),'phase-b-'))
    const brain=join(root,'brain'), codexHome=join(root,'cli'), data=join(root,'data')
    for(const d of [brain,codexHome,data,join(root,'annotations')])mkdirSync(d)
    const initial=Date.parse('2026-12-16T03:00:00Z')
    let now=initial, next=0, poll, last, stop
    const clock=Date.now, interval=globalThis.setInterval
    Date.now=()=>now
    const stamp = path=>utimesSync(path,new Date(now),new Date(now))
    const add=(type,fields={},id=A)=>{
      const dir=join(brain,id,'.system_generated','logs')
      mkdirSync(dir,{recursive:true})
      const path=join(dir,'transcript.jsonl')
      appendFileSync(path,JSON.stringify({step_index:next++,type,status:'DONE',created_at:new Date(now).toISOString(),...fields})+'\n')
      stamp(path)
    }
    const user=(id=A)=>add('USER_INPUT',{},id)
    const plan=(calls=[],id=A)=>add('PLANNER_RESPONSE',{tool_calls:calls},id)
    const call=(cmd=work,id=A)=>plan([{name:'run_command',args:{CommandLine:cmd}}],id)
    const bg=(i,cmd=work,id=A)=>{
      call(cmd,id)
      add('GENERIC',{content:'Tool is running as a background task with task id: '+id+'/task-'+i},id)
    }
    const done=(i,c=0,fields={})=>{
      const id=A+'/task-'+i
      add('SYSTEM_MESSAGE',{content:'[Message] sender='+id+' content=Task id "'+id+'" finished with result:\n'+
        (typeof c==='number'?'Command exited with code '+c+'.\n':c),...fields})
    }
    const cli=(file,type,fresh=true)=>{
      const date=new Date(now), timestamp=date.toISOString()
      const dir=join(codexHome,'sessions',String(date.getFullYear()),String(date.getMonth()+1).padStart(2,'0'),String(date.getDate()).padStart(2,'0'))
      mkdirSync(dir,{recursive:true})
      const path=join(dir,file+'.jsonl')
      if(fresh)writeFileSync(path,JSON.stringify({timestamp,type:'session_meta',payload:{source:'exec',originator:'codex_exec',id:file}})+'\n')
      appendFileSync(path,JSON.stringify({timestamp,type:'event_msg',payload:{type,content:'private_sentinel'}})+'\n')
      stamp(path)
    }
    const opts={parallel:true,pinned:false,limit:120000}
    const start=()=>{
      stop?.()
      globalThis.setInterval=f=>{poll=f;return undefined}
      try {
        stop=watch({brains:[brain],codexHome,data,parallel:()=>opts.parallel,pinCurrent:()=>opts.pinned,pendingMs:opts.limit},d=>{last=structuredClone(d)})
      } finally {globalThis.setInterval=interval}
    }
    const tick=(ms=0)=>{now+=ms;poll();return last}
    try {
      writeFileSync(join(data,'parallel-since'),'')
      stamp(join(data,'parallel-since'))
      start()
      writeFileSync(join(root,'annotations',A+'.pbtxt'),'marked_as_unread: true\n')
      user()
      tick(2000)
      assert.equal(last.act,'ponder')
      body({root,start,opts,add,user,plan,call,bg,done,cli,tick,advance:ms=>{now+=ms}})
      assert.doesNotMatch(JSON.stringify(last),/private_sentinel|aaaaaaa|task-\d|\.jsonl/i)
    } finally {
      stop?.();Date.now=clock;globalThis.setInterval=interval
      rmSync(root,{recursive:true,force:true})
    }
  })
}
trial('E1 confirmed plain detached task and receipt precedence',({bg,plan,tick,done})=>{
  bg(1,'npm run build');plan()
  const d=tick(11000)
  assert.deepEqual([d.act,d.shell,!!d.persistent,d.desks.length,!!d.desks[0].unread],['sleep','running',false,1,false])
  done(1)
  assert.deepEqual([tick().act,tick().shell],['think','completed'])
})
trial('E1 user interrupts pose but does not kill detached work',({bg,plan,user,done,tick})=>{
  bg(1);plan();tick();user()
  const d=tick()
  assert.deepEqual([d.act,d.shell,ids(d).length],['ponder','running',1])
  plan()
  assert.equal(tick().act,'sleep')
  done(1);assert.equal(pose(tick()),'nuzzle')
})
trial('E1 schedule and final reply preserve job and timer',({bg,plan,add,done,tick})=>{
  bg(1);plan([{name:'schedule',args:{DurationSeconds:10}}]);add('GENERIC');plan()
  const d=tick()
  assert.deepEqual([d.act,d.persistent,d.shell,ids(d).length],['sleep',true,'running',1])
  const e=tick(10001)
  assert.deepEqual([e.act,!!e.persistent,e.shell,!!e.desks[0].unread],['sleep',false,'running',false])
  done(1);assert.equal(pose(tick()),'nuzzle')
})
trial('E1 task completion also wakes a live scheduled nap',({bg,plan,add,done,tick})=>{
  bg(1);plan([{name:'schedule',args:{DurationSeconds:60}}]);add('GENERIC');plan();tick()
  done(1)
  const d=tick()
  assert.deepEqual([d.act,!!d.persistent,d.shell,pose(d)],['think',false,'completed','nuzzle'])
})
trial('E1 stale timeout must leave nonpersistent sleep',({bg,plan,tick})=>{
  bg(1);plan();tick()
  assert.equal(tick(120000).shell,'running')
  const d=tick(1)
  assert.notEqual(d.act,'sleep');assert.notEqual(d.shell,'running');assert.equal(ids(d).length,0)
})
trial('E1 restart inside production pending window cannot invent unread',({bg,plan,opts,start,advance,tick})=>{
  opts.limit=1800000;bg(1);plan();tick();advance(660000);start()
  const d=tick()
  assert.deepEqual([d.act,d.shell,ids(d).length,!!d.desks[0]?.unread],['sleep','running',1,false])
})
trial('E1 production timeout may retire work but cannot invent unread',({bg,plan,opts,start,tick})=>{
  opts.limit=1800000;start();bg(1);plan();tick()
  const d=tick(1800001)
  assert.equal(d.desks?.some(x=>x.unread),false)
  assert.notEqual(d.shell,'running')
})
for(const value of [undefined,'bad',1,0])trial('E2 foreground exit '+String(value),({call,add,tick})=>{
  call();assert.equal(ids(tick()).length,1)
  add('GENERIC',{exit_code:value})
  const d=tick()
  assert.equal(ids(d).length,0)
  assert.equal(has(d,'nuzzle'),value===0)
  if(value===1)assert.equal(pose(d),'oops')
})
for(const text of ['No result','Command exited with code 0bad','log: Command exited with code 0.\nCommand exited with code 1.\n'])trial('E2 reject uncertain background success '+text.trim(),({bg,plan,tick,done})=>{
  bg(1);plan();tick();done(1,text)
  assert.equal(has(tick(),'nuzzle'),false)
})
trial('E2 sender progress cannot retire job',({bg,plan,tick,add})=>{
  bg(1);plan();tick()
  add('SYSTEM_MESSAGE',{content:'[Message] sender='+A+'/task-1 content=Working…'})
  const d=tick()
  assert.deepEqual([d.shell,ids(d).length,has(d,'nuzzle')],['running',1,false])
})
trial('E2 structured error wins over embedded zero',({bg,plan,tick,done})=>{
  bg(1);plan();tick();done(1,0,{status:'ERROR',exit_code:1})
  assert.equal(pose(tick()),'oops')
})
trial('E2 trailing command cannot certify Codex success',({call,add,tick})=>{
  call(work+'; echo finished');tick();add('GENERIC',{exit_code:0})
  assert.equal(has(tick(),'nuzzle'),false)
})
trial('E2 repeated failure plays shield',({call,add,tick})=>{
  call();add('GENERIC',{exit_code:1});tick()
  call();add('GENERIC',{exit_code:1})
  assert.equal(tick().reactions.at(-1).kind,'shield')
})
for(const code of [0,1])trial('E3 same-poll reply after exit '+code,({bg,plan,tick,done})=>{
  bg(1);plan();tick();done(1,code);plan()
  const d=tick()
  assert.equal(d.act,'done')
  assert.equal(pose(d),code?'oops':'nuzzle')
})
for(const code of [0,1])trial('E3 mixed jobs, Codex exits first '+code,({bg,plan,tick,done})=>{
  bg(1);bg(2,'make');plan();tick()
  done(1,code)
  const d=tick()
  assert.deepEqual([d.shell,ids(d).length,pose(d)],['running',0,code?'oops':'nuzzle'])
  assert.equal(tick(4500).act,'sleep')
  done(2)
  const e=tick()
  assert.equal(e.shell,code?'failed':'completed')
  assert.equal(e.reactions.length,1)
})
trial('E3 ordinary failure survives final successful Codex exit',({bg,plan,tick,done})=>{
  bg(1,'make');bg(2);plan();tick();done(1,1);tick();done(2)
  const d=tick()
  assert.equal(d.shell,'failed');assert.ok(has(d,'oops'));assert.ok(has(d,'nuzzle'))
})
trial('E4 keep original launch time on background transition',({call,cli,advance,add,plan,tick})=>{
  call();cli('one','patch_apply_begin');advance(15000)
  add('GENERIC',{content:'Tool is running as a background task with task id: '+A+'/task-1'});plan()
  assert.equal(ids(tick())[0].act,'code')
})
trial('E4 same host, two simultaneous calls, retire only the finished one',({bg,cli,tick,done,plan})=>{
  bg(1);cli('one','patch_apply_begin');plan()
  const first=ids(tick())[0]
  assert.equal(first.act,'code')
  tick(20000);bg(2);cli('two','web_search_begin');plan();tick();done(1)
  const second=ids(tick(1001))[0]
  assert.equal(second.act,'web');assert.notEqual(second.seat,first.seat)
})
trial('E4 a live session cannot renew another job',({bg,cli,tick,done,plan})=>{
  bg(1);cli('one','patch_apply_begin');plan();tick()
  tick(20000);bg(2);cli('two','web_search_begin');plan();tick()
  tick(90000);cli('one','patch_apply_begin',false);tick()
  tick(31000);done(1)
  assert.equal(tick().shell,'stopped')
  assert.equal(ids(tick()).length,0)
})
trial('E4 last-moment activity precedes timeout',({bg,plan,tick,advance,cli})=>{
  bg(1);cli('one','patch_apply_begin');plan();tick()
  advance(119999);cli('one','web_search_begin',false)
  const d=tick(2)
  assert.deepEqual([d.shell,ids(d)[0]?.act],['running','web'])
  assert.equal(tick(119998).shell,'running')
  assert.notEqual(tick(1).shell,'running')
})
trial('E4 stale foreground cannot keep a guest alive',({call,tick})=>{
  call();tick()
  assert.equal(ids(tick(120001)).length,0)
})
trial('E5 single mode retirement releases seat identities',({opts,bg,plan,done,user,tick})=>{
  opts.parallel=false;bg(1);plan()
  const first=tick();assert.equal(first.desks.length,2)
  done(1);assert.equal(tick().desks,undefined)
  user();bg(2);plan()
  const next=tick()
  assert.notEqual(ids(first)[0].seat,ids(next)[0].seat)
  assert.equal(ids(next)[0].hostSeat,next.desks[0].seat)
})
trial('E5 pin locks host and guest while newer root works',({opts,bg,plan,user,tick})=>{
  bg(1);plan();const d=tick()
  opts.pinned=true;tick(100);user(B)
  assert.deepEqual(tick(2000).desks.map(x=>x.seat),d.desks.map(x=>x.seat))
  opts.pinned=false;assert.equal(tick().desks.length,3)
})
test('R1 nuzzle exact frame boundaries with still pose, hearts and no halo',()=>{
  const vp={width:736,height:96,gap:180,zoom:1.5}
  for(const still of [false,true]){
    const e=new Engine(clawd.NOBODY,{},false,clawd);e.still=still
    const state={...idle,computer:1,act:'think',reactions:[{id:1,kind:'nuzzle',mini:false}]}
    e.update(state)
    let original,hearts=0,sparkles=0
    for(let i=0;i<120;i++){
      if(i===10)e.update({...state,act:'done'})
      const p=clawdPicture(e,false,true)
      assert.equal(p.reaction,true)
      assert.ok(p.parts.every(([x,y,w,h,c])=>w>0&&h>0&&x>=12&&x+w<=94&&y>=0&&y+h<=48&&c!=='#bd97ed'))
      if(p.parts.some(a=>a[4]==='#fff0f5'))hearts++
      if(p.parts.some(a=>a[4]==='#ffc75d'||a[4]==='#ffedaa'))sparkles++
      assert.equal(compose([p],vp).halos,0)
      if(still){original??=p.parts;assert.deepEqual(p.parts,original)}
      e.advance()
    }
    assert.ok(hearts>0&&sparkles>0)
    assert.equal(clawdPicture(e).reaction,undefined)
  }
})
test('R1 interruptions clear and duplicate ids cannot replay',()=>{
  for(const override of [{act:'pause'},{act:'lost'},{act:'sleep'},{act:'done',question:true},{computer:2}]){
    const r=new Reactions(),d={...idle,act:'think',computer:1,reactions:[{id:1,kind:'nuzzle',mini:false}]}
    r.update(d,0);r.update({...d,...override},10)
    assert.equal(r.frame(10,false),undefined)
    r.update(d,11);assert.equal(r.frame(11,false),undefined)
  }
})
test('R1 done must not lose a queued handoff or replay unrelated poses',()=>{
  const r=new Reactions(),d={...idle,act:'think',reactions:[{id:1,kind:'review',mini:false},{id:2,kind:'nuzzle',mini:false}]}
  r.update(d,0);r.update({...d,act:'done'},2)
  assert.equal(r.frame(2,false)?.kind,'nuzzle')
  assert.equal(r.frame(122,false),undefined)
})
test('R1 nonpersistent Zzz and auxiliary terminal share the desk',()=>{
  const e=new Engine(clawd.NOBODY,{},false,clawd)
  e.update({...idle,act:'sleep',shell:'running'})
  for(let i=0;i<200;i++){e.advance();e.draw(undefined,true)}
  assert.equal(e.live.scene,'sleep');assert.equal(e.live.leftOn?.how,'running')
  const p=clawdPicture(e)
  assert.ok(p.parts.some(([x,y,,,c])=>x>=54&&y<24&&c==='#9aa8a0'))
  assert.ok(p.parts.some(([x])=>x>=70))
  assert.equal(compose([p],{width:736,height:96,gap:180,zoom:1.5}).halos,0)
})

trial('E2 output only mentioning a background launch must not invent a job',({call,add,tick})=>{
  call()
  add('GENERIC',{exit_code:1,content:'example: Tool is running as a background task with task id: '+A+'/task-1'})
  const d=tick()
  assert.deepEqual([ids(d).length,d.shell,pose(d)],[0,'failed','oops'])
})
trial('E2 different sender cannot complete a sibling',({bg,plan,tick,done})=>{
  bg(1);bg(2);plan();tick()
  done(1,0,{content:'[Message] sender='+A+'/task-2 content=Task id "'+A+'/task-1" finished with result:\nCommand exited with code 0.'})
  const d=tick()
  assert.equal(has(d,'nuzzle'),false)
  assert.equal(d.shell,'running')
})
trial('E2 foreground cancellation wins over zero',({call,add,tick})=>{
  call();tick();add('GENERIC',{status:'CANCELED',exit_code:0})
  const d=tick()
  assert.equal(has(d,'nuzzle'),false)
  assert.equal(ids(d).length,0)
})
trial('E3 two Codex jobs, both in one worker update',({bg,plan,tick,done})=>{
  bg(1);bg(2);plan()
  const a=tick()
  assert.equal(ids(a).length,2)
  assert.equal(new Set(ids(a).map(x=>x.seat)).size,2)
  assert.ok(ids(a).every(x=>x.hostSeat===a.desks[0].seat))
  done(1,1);done(2,0);plan()
  const d=tick()
  const player=new Reactions()
  player.update(d,0)
  assert.equal(player.frame(0,false)?.kind,'oops')
  assert.equal(player.frame(120,false)?.kind,'nuzzle')
  assert.equal(tick(4500).desks?.[0]?.act,'done')
  assert.equal(player.frame(240,false),undefined)
})
trial('E3 foreground exit also plays while waiting on another background job',({bg,call,add,plan,tick})=>{
  bg(1,'make');call();tick();add('GENERIC',{exit_code:0});plan()
  assert.equal(pose(tick()),'nuzzle')
  assert.equal(tick(4500).act,'sleep')
})
trial('E4 host activity at the production 30-minute boundary',({bg,cli,opts,start,tick,advance,plan})=>{
  opts.limit=1800000;start();bg(1);cli('one','patch_apply_begin');plan();tick()
  advance(1799999);cli('one','web_search_begin',false)
  const d=tick(2)
  assert.deepEqual([d.act,d.shell,ids(d)[0]?.act,d.desks?.some(x=>x.unread)],['sleep','running','web',false])
})
trial('E4 ordinary jobs stay independent and retain a running shell',({bg,plan,tick,done})=>{
  bg(1,'make');bg(2,'npm test');plan();tick()
  done(1)
  const first=tick()
  assert.deepEqual([first.act,first.shell,first.desks[0].unread],['sleep','running',undefined])
  done(2,1)
  const last=tick()
  assert.deepEqual([last.act,last.shell,pose(last)],['think','failed','oops'])
})
trial('E5 single-mode seat map actually releases retired entries',({start,opts,bg,plan,tick,done})=>{
  opts.parallel=false
  const NativeMap=globalThis.Map
  let registry
  globalThis.Map=class extends NativeMap {
    set(k,v){
      if(v&&typeof v==='object'&&'fromWork' in v&&'seat' in v) registry=this
      return super.set(k,v)
    }
  }
  try {start();bg(1);plan();tick();assert.equal(registry.size,2)
    done(1);tick();assert.equal(registry.size,0)
  } finally {globalThis.Map=NativeMap}
})
test('R1 done filters unrelated queue after a live handoff',()=>{
  const player=new Reactions()
  const d={...idle,act:'think',reactions:[{id:1,kind:'nuzzle',mini:false},{id:2,kind:'review',mini:false}]}
  player.update(d,0);player.update({...d,act:'done'},4)
  assert.equal(player.frame(119,false).kind,'nuzzle')
  assert.equal(player.frame(120,false),undefined)
})
trial('E1 active in-turn chat with running background job stays awake until turn ends',({bg,plan,tick})=>{
  bg(1,'npm run build')
  const mid=tick(5000)
  assert.equal(mid.shell,'running')
  assert.notEqual(mid.act,'sleep','an active in-turn conversation must not nap between tool calls')
  plan()
  const waiting=tick(100)
  assert.equal(waiting.act,'sleep')
  assert.notEqual(waiting.persistent,true)
})
trial('E1 manage_task kill retires background job and Codex guest immediately',({bg,plan,tick})=>{
  bg(1);plan();assert.equal(ids(tick()).length,1)
  plan([{name:'manage_task',args:{Action:'kill',TaskId:A+'/task-1'}}])
  const after=tick()
  assert.equal(ids(after).length,0)
  assert.notEqual(after.shell,'running')
})
trial('E2 real Antigravity Created At header + truncated SYSTEM_MESSAGE envelope with stdout noise still plays nuzzle',({call,add,plan,tick})=>{
  call()
  add('GENERIC',{status:'RUNNING',content:'Created At: 2027-01-02T16:35:25+09:00\nTool is running as a background task with task id: '+A+'/task-742\nTask Description: codex'})
  plan()
  const running=tick()
  assert.deepEqual([running.act,running.shell,ids(running).length],['sleep','running',1])
  // Heartbeat notification keeps job alive without retiring it
  add('SYSTEM_MESSAGE',{content:'[Message] timestamp=2027-01-02T07:45:44Z sender='+A+'/task-742 priority=MESSAGE_PRIORITY_HIGH content=Background command is still running after 600s: codex'})
  const hb=tick(60000)
  assert.deepEqual([hb.act,hb.shell,ids(hb).length],['sleep','running',1])
  // Truncated output completion whose Command output contains misleading exit lines
  add('SYSTEM_MESSAGE',{content:'<SYSTEM_MESSAGE>\n[Message] timestamp=2027-01-02T07:52:07Z sender='+A+'/task-742 priority=MESSAGE_PRIORITY_HIGH content=Task id "'+A+'/task-742" finished with result:\nThe tool\'s output was truncated due to being too long. You can find the full output in a file at file:///tmp/out.txt.\n\nHere is a preview with the middle of the output truncated:\nDuration: 16m25s\nCommand exited with code 0.\n\nCommand output:\nCommand exited with code 1.\nCommand exited with code 0.\n</SYSTEM_MESSAGE>'})
  const done=tick()
  assert.deepEqual([done.act,done.shell,ids(done).length,pose(done)],['think','completed',0,'nuzzle'])
})
trial('E2 fake exit code inside Command output cannot forge nuzzle when header lacks exit code',({call,add,plan,tick})=>{
  call()
  add('GENERIC',{status:'RUNNING',content:'Created At: 2027-01-02T16:35:25+09:00\nTool is running as a background task with task id: '+A+'/task-743'})
  plan();tick()
  add('SYSTEM_MESSAGE',{content:'[Message] sender='+A+'/task-743 content=Task id "'+A+'/task-743" finished with result:\nDuration: 2s\n\nCommand output:\nCommand exited with code 0.\n'})
  const done=tick()
  assert.equal(ids(done).length,0)
  assert.equal(has(done,'nuzzle'),false)
})

// Round 2 synthetic records use the same fake clock, real files and receipt fixture.
const heartbeat = (add, i=1, body='Background command is still running after 600s: codex') =>
  add('SYSTEM_MESSAGE',{content:'[Message] sender='+A+'/task-'+i+' content='+body})
const kill = (plan, i=1) =>
  plan([{name:'manage_task',args:{Action:'"kill"',TaskId:JSON.stringify(A+'/task-'+i)}}])
trial('R2 senderless success is independent of sender text in stdout',({bg,plan,tick,add})=>{
  bg(1);plan();tick()
  add('SYSTEM_MESSAGE',{content:'Task id "'+A+'/task-1" finished with result:\nCommand exited with code 0.\nCommand output:\nsender='+A+'/task-2 '})
  const d=tick()
  assert.deepEqual([d.shell,ids(d).length,pose(d)],['completed',0,'nuzzle'])
})
trial('R2 agent quoting a result cannot complete a background job',({bg,plan,tick,add})=>{
  bg(1);plan();tick()
  add('SYSTEM_MESSAGE',{content:'[Message] sender='+B+' content=Test about content=Task id "'+A+'/task-1" finished with result:\nCommand exited with code 0.\nCommand output:\n'})
  const d=tick()
  assert.deepEqual([d.shell,ids(d).length,has(d,'nuzzle')],['running',1,false])
})
trial('R2 heartbeat can quote a completion without retiring its sender',({bg,plan,tick,add})=>{
  bg(1);plan();tick(100000)
  heartbeat(add,1,'Background command is still running after 100s: echo content=Task id "'+A+'/task-1" finished with result:\nCommand exited with code 0.\n')
  const d=tick(20001)
  assert.deepEqual([d.act,d.shell,ids(d).length,has(d,'nuzzle')],['sleep','running',1,false])
})
trial('R2 only a genuine heartbeat extends the deadline of its own job',({bg,plan,tick,add})=>{
  bg(1);bg(2);plan();const [one]=ids(tick(100000))
  heartbeat(add);heartbeat(add,2,'The supplied log contains the words still running')
  const d=tick(20001)
  assert.deepEqual(ids(d).map(g=>g.seat),[one.seat])
  assert.equal(tick(99999).shell,'running')
  assert.notEqual(tick(1).shell,'running')
})
trial('R2 task output cannot trigger review or shutter before a real handoff',({bg,plan,tick,done})=>{
  bg(1);bg(2,'make');plan();tick()
  done(1,'Duration: 8s\r\nCommand exited with code 0.\r\nCommand output:\r\n[plan review]\r\nBROWSER_HOST_FACTS\r\n')
  const d=tick()
  assert.deepEqual(d.reactions.map(r=>r.kind),['nuzzle'])
  assert.equal(pose(d),'nuzzle')
})
for (const [name,fields] of [
  ['failed',{status:'ERROR',exit_code:1}],
  ['canceled',{status:'CANCELED'}],
  ['already exited',{exit_code:0}],
  ['bad creation header',{content:'Created At: arbitrary\nTool is running as a background task with task id: '+A+'/task-1'}],
  ['foreign owner',{status:'RUNNING',content:'Tool is running as a background task with task id: '+B+'/task-1'}],
]) trial('R2 reject '+name+' launch live and after eviction',({call,add,tick,plan,start})=>{
  start();call()
  add('GENERIC',{content:'Created At: 2027-01-02T16:35:25+09:00\r\nTool is running as a background task with task id: '+A+'/task-1',...fields})
  const d=tick()
  assert.notEqual(d.shell,'running')
  assert.equal(ids(d).length,0)
  plan()
  assert.equal(tick(601000).desks?.some(x=>x.unread),true)
})
trial('R2 killing one sibling cannot turn the batch green when another succeeds',({bg,plan,tick,add,done})=>{
  bg(1);bg(2,'make');plan();tick()
  kill(plan);add('GENERIC');plan()
  const d=tick()
  assert.deepEqual([d.act,d.shell,ids(d).length],['sleep','running',0])
  done(2,0)
  assert.equal(tick().shell,'stopped')
})
trial('R2 killing the last sibling flushes one prior failure',({bg,plan,tick,add,done})=>{
  bg(1);bg(2,'make');plan();tick();done(2,1);tick()
  kill(plan);add('GENERIC')
  const d=tick()
  assert.deepEqual([d.shell,pose(d)],['failed','oops'])
  bg(3,'make clean');plan();tick();done(3)
  assert.deepEqual(tick().reactions.map(r=>r.kind),['oops'])
})
for(const final of [false,true])trial('R2 recover long job from recent heartbeat, extra final '+final,({bg,plan,opts,start,add,advance,tick,done})=>{
  opts.limit=1800000;start();bg(1);plan();tick()
  for(let j=0;j<3;j++){advance(600000);heartbeat(add);tick()}
  if(final) plan()
  assert.equal(tick(1).shell,'running')
  start()
  const d=tick()
  assert.deepEqual([d.act,d.shell,ids(d).length,d.desks?.some(x=>x.unread)],['sleep','running',1,false])
  done(1)
  assert.equal(pose(tick()),'nuzzle')
})
for(const bad of [{status:'RUNNING'},{step_index:0}])trial('R2 ignore invalid kill '+JSON.stringify(bad)+' during receipt replay',({bg,plan,tick,add,start})=>{
  start();bg(1);plan();tick()
  add('PLANNER_RESPONSE',{...bad,tool_calls:[{name:'manage_task',args:{Action:'kill',TaskId:A+'/task-1'}}]})
  plan()
  assert.equal(tick().shell,'running')
  assert.equal(tick(601000).desks?.some(d=>d.unread),false)
})
trial('R2 real kill permits a true final receipt after eviction',({bg,plan,tick,start,add})=>{
  start();bg(1);plan();tick()
  kill(plan);add('GENERIC');plan();tick()
  assert.equal(tick(601000).desks?.some(d=>d.unread),true)
})
trial('R2 long-running guest survives the production boundary, user and sibling',({bg,user,plan,tick,opts,start,advance,add,done})=>{
  opts.limit=1800000;start();bg(1);plan()
  const [guest]=ids(tick())
  for(let j=0;j<3;j++){advance(600000);heartbeat(add);tick()}
  user();assert.equal(tick(1).act,'ponder')
  bg(2,'make');plan();tick();done(2,0)
  const d=tick()
  assert.deepEqual([d.act,d.shell,ids(d)[0]?.seat,d.desks?.some(x=>x.unread)],['sleep','running',guest.seat,false])
  done(1);assert.equal(pose(tick()),'nuzzle')
})
trial('R2 a final reply retires unacknowledged foreground calls without losing the job',({bg,plan,tick,call})=>{
  bg(1);call();tick();plan()
  const d=tick()
  assert.deepEqual([d.act,d.shell,ids(d).length],['sleep','running',1])
})
trial('R2 fully expired open calls cannot permanently occupy all discovery slots',({user,plan,tick})=>{
  for(let i=0;i<48;i++){
    const id=i===0?A:'11111111-1111-4111-8111-'+String(i).padStart(12,'0')
    plan([{name:'read_file',args:{}}],id)
  }
  assert.equal(tick(2000).desks?.length,48)
  tick(601000)
  user(B)
  assert.equal(tick(2000).act,'ponder')
})

for(const error of ['failure','RESOURCE_EXHAUSTED: quota','timeout'])trial('R2 historical receipt mirrors live error branch '+error,({start,bg,plan,user,add,tick})=>{
  start();bg(1);plan();tick()
  add('ERROR_MESSAGE',{error});tick();user();plan()
  const expected=error!=='timeout'
  assert.equal(tick().desks?.some(d=>!!d.unread),expected)
  assert.equal(tick(601000).desks?.some(d=>!!d.unread),expected)
})
trial('R2 an unfinished notification cannot certify success',({bg,plan,tick,done})=>{
  bg(1);plan();tick();done(1,0,{status:'RUNNING'})
  const d=tick()
  assert.deepEqual([d.shell,ids(d).length,has(d,'nuzzle')],['running',1,false])
})
trial('R2 conflicting structured exits override an explicit zero',({bg,plan,tick,done})=>{
  bg(1);plan();tick()
  done(1,'Command exited with code 0.\nCommand exited with code 1.\nCommand output:\n',{exit_code:0})
  const d=tick()
  assert.deepEqual([d.shell,has(d,'nuzzle')],['failed',false])
})

for (const code of [0, 1]) trial('R2 a review cannot consume a waiting handoff, exit '+code,({bg,plan,tick,add,done})=>{
  bg(1);bg(2,'make');plan()
  const player=new Reactions()
  player.update(tick(),0)
  plan([{name:'enter_plan_mode',args:{}}]);add('GENERIC');done(1,code);plan()
  const d=tick()
  assert.equal(d.act,'think')
  assert.equal(d.shell,'running')
  player.update(d,0)
  for(let i=0;i<120;i++) assert.equal(player.frame(i,false)?.kind,code?'oops':'nuzzle')
  const sleeping=tick(4000)
  assert.equal(sleeping.act,'sleep')
  player.update(sleeping,120)
  assert.equal(player.frame(120,false),undefined)
})
for (const count of [4,5]) trial('R2 each simultaneous handoff plays once, count '+count,({bg,plan,tick,done})=>{
  for(let i=1;i<=count;i++) bg(i)
  plan()
  const player=new Reactions()
  player.update(tick(),0)
  for(let i=1;i<=count;i++) done(i,i===2?1:0)
  const d=tick()
  const kinds=Array.from({length:count},(_,i)=>i===1?'oops':'nuzzle')
  assert.deepEqual(d.reactions.map(e=>e.kind),kinds)
  player.update(d,0)
  player.update(d,1)
  assert.deepEqual(kinds.map((_,i)=>player.frame(i*120,false)?.kind),kinds)
  assert.equal(player.frame(count*120,false),undefined)
})

trial('R2 a completed invocation between polls cannot loan its CLI log to another job',({bg,call,add,advance,cli,tick,plan})=>{
  bg(1);plan();tick()
  advance(100)
  call();cli('already-done','patch_apply_begin')
  advance(10);add('GENERIC',{exit_code:0});plan()
  const d=tick(1000)
  assert.equal(ids(d)[0]?.act,'ponder')
  advance(1);cli('remaining','web_search_begin')
  assert.equal(ids(tick(1000))[0]?.act,'web')
})
trial('R2 receipt control after a confirmed final uses the fixed clock',({plan,tick})=>{
  plan()
  assert.equal(tick().desks?.some(d=>d.unread),true)
})
trial('R2 failed direct job on truncated Windows wire format stays failed despite stdout',({call,add,plan,tick,done})=>{
  call()
  add('GENERIC',{status:'RUNNING',content:'Created At: 2027-01-02T16:35:25+09:00\r\nTool is running as a background task with task id: '+A+'/task-9\r\nTask Description: codex'})
  plan();tick()
  done(9,"The tool's output was truncated due to being too long. File is local.\r\n\r\nHere is a preview with the middle of the output truncated:\r\nDuration: 2s\r\nCommand exited with code -1.\r\n\r\nCommand output:\r\nCommand exited with code 0.\r\n")
  const d=tick()
  assert.deepEqual([d.shell,ids(d).length,pose(d),has(d,'nuzzle')],['failed',0,'oops',false])
})

trial('R2 keep a complete launch exactly at the Antigravity tail boundary',({call,add,plan,start,tick})=>{
  call('make')
  const content='Tool is running as a background task with task id: '+A+'/task-1'
  const row=(step_index,type,fields)=>JSON.stringify({step_index,type,status:'DONE',created_at:new Date(Date.now()).toISOString(),...fields})+'\n'
  const fixed=row(2,'GENERIC',{content,pad:''})+row(3,'PLANNER_RESPONSE',{tool_calls:[]})
  add('GENERIC',{content,pad:'x'.repeat(512*1024-Buffer.byteLength(fixed))})
  plan()
  start()
  const d=tick()
  assert.deepEqual([d.act,d.shell,d.desks?.some(x=>x.unread)],['sleep','running',false])
})
trial('R2 help returning zero does not open a companion or react',({call,add,tick})=>{
  call('codex exec help review')
  const guests=ids(tick()).length
  add('GENERIC',{exit_code:0})
  assert.deepEqual([guests,has(tick(),'nuzzle')],[0,false])
})
trial('R2 a valid heartbeat extends the original limit by exactly its elapsed time',({bg,plan,add,tick})=>{
  bg(1);plan();tick(119999)
  heartbeat(add)
  const late=tick(2)
  assert.deepEqual([late.shell,ids(late).length,late.act],['running',1,'sleep'])
  assert.equal(tick(119998).shell,'running')
  assert.notEqual(tick(1).shell,'running')
})
trial('R3 schedule timer GENERIC RUNNING never pollutes t.jobs and conversation exits cleanly after wakeup',({plan,add,tick})=>{
  plan([{name:'schedule',args:{DurationSeconds:25,Prompt:'Check proof'}}])
  add('GENERIC',{status:'RUNNING',content:'Created At: 2027-01-02T17:06:49+09:00\nTool is running as a background task with task id: '+A+'/task-9057\nTask Description: Timer: 25s, Prompt: Check proof'})
  plan()
  const waiting=tick()
  assert.deepEqual([waiting.act,waiting.persistent,waiting.shell],['sleep',true,undefined])
  add('SYSTEM_MESSAGE',{content:'[Message] timestamp=2027-01-02T08:07:18Z sender='+A+'/task-9057 priority=MESSAGE_PRIORITY_HIGH content=Check proof'})
  plan()
  const finished=tick()
  assert.deepEqual([finished.act,finished.shell,!!finished.persistent],['done',undefined,false])
  const after=tick(5000)
  assert.equal(after.act,'idle')
  assert.notEqual(after.shell,'running')
})
trial('R3 manage_task status/list emits peek only for active jobs and returns to Zzz after 4s',({bg,plan,tick})=>{
  plan([{name:'manage_task',args:{Action:'status',TaskId:A+'/task-999'}}])
  assert.equal(has(tick(),'peek'),false)
  bg(1);plan();assert.equal(tick().act,'sleep')
  plan([{name:'manage_task',args:{Action:'status',TaskId:A+'/task-1'}}])
  plan()
  const peeking=tick()
  assert.equal(peeking.act,'think')
  assert.equal(pose(peeking),'peek')
  assert.equal(tick(4500).act,'sleep')
  const beforeCount=tick().reactions?.filter(r=>r.kind==='peek').length ?? 0
  plan([{name:'manage_task',args:{Action:'status',TaskId:A+'/task-404'}}])
  assert.equal(tick().reactions?.filter(r=>r.kind==='peek').length ?? 0, beforeCount)
})
test('R3 peek stays inside bounds with still pose and zero halo bleed across all 120 frames',()=>{
  const vp={width:736,height:96,gap:180,zoom:1.5}
  for(const still of [false,true]){
    const e=new Engine(clawd.NOBODY,{},false,clawd);e.still=still
    const state={...idle,computer:1,act:'think',reactions:[{id:1,kind:'peek',mini:false}]}
    e.update(state)
    let original
    for(let i=0;i<120;i++){
      const p=clawdPicture(e,false,true)
      assert.equal(p.reaction,true)
      assert.ok(p.parts.every(([x,y,w,h,c])=>w>0&&h>0&&x>=12&&x+w<=94&&y>=0&&y+h<=48&&c!=='#bd97ed'))
      assert.equal(compose([p],vp).halos,0)
      if(still){original??=p.parts;assert.deepEqual(p.parts,original)}
      e.advance()
    }
    assert.equal(clawdPicture(e).reaction,undefined)
  }
})
trial('R3 real Antigravity SYSTEM_MESSAGE preamble works for task heartbeat, completion nuzzle, cancellation, and subagent linking',({call,add,plan,tick})=>{
  const preamble='The following is a <SYSTEM_MESSAGE> not actually sent by the user. It is provided by the system as important information to pay attention to.\n\n<SYSTEM_MESSAGE>\n'
  call()
  add('GENERIC',{status:'RUNNING',content:'Created At: 2027-01-02T17:02:52+09:00\nTool is running as a background task with task id: '+A+'/task-821\nTask Description: codex'})
  plan();tick(119000)
  add('SYSTEM_MESSAGE',{content:preamble+'[Message] timestamp=2027-01-02T08:13:15Z sender='+A+'/task-821 priority=MESSAGE_PRIORITY_HIGH content=Background command is still running after 600s: codex\n</SYSTEM_MESSAGE>'})
  assert.deepEqual([tick(2000).shell,ids(tick()).length],['running',1])
  add('SYSTEM_MESSAGE',{content:preamble+'[Message] timestamp=2027-01-02T08:19:34Z sender='+A+'/task-821 priority=MESSAGE_PRIORITY_HIGH content=Task id "'+A+'/task-821" finished with result:\nThe tool\'s output was truncated due to being too long. File local.\n\nHere is a preview with the middle of the output truncated:\nDuration: 16m22s\nCommand exited with code 0.\n\nCommand output:\nCommand exited with code 1.\n</SYSTEM_MESSAGE>'})
  const finished=tick()
  assert.deepEqual([finished.act,finished.shell,ids(finished).length,pose(finished)],['think','completed',0,'nuzzle'])
  // Subagent step 0 with the same real preamble links cleanly to host A
  add('SYSTEM_MESSAGE',{step_index:0,content:preamble+'[Message] timestamp=2027-01-02T08:20:00Z sender='+A+' priority=MESSAGE_PRIORITY_HIGH content=Investigate\n</SYSTEM_MESSAGE>'},B)
  const team=tick(2000)
  assert.equal(team.helpers.length,1)
  // Canceled background task ("was canceled with result:") retires job as stopped without nuzzle
  call()
  add('GENERIC',{status:'RUNNING',content:'Created At: 2027-01-02T17:20:00+09:00\nTool is running as a background task with task id: '+A+'/task-867\nTask Description: codex'})
  plan();assert.equal(ids(tick()).length,1)
  const nuzzlesBefore=tick().reactions?.filter(r=>r.kind==='nuzzle').length ?? 0
  add('SYSTEM_MESSAGE',{content:preamble+'[Message] timestamp=2027-01-02T08:23:32Z sender='+A+'/task-867 priority=MESSAGE_PRIORITY_LOW content=Task id "'+A+'/task-867" was canceled with result:\nTool execution was canceled\n</SYSTEM_MESSAGE>'})
  const stopped=tick()
  assert.deepEqual([stopped.shell,ids(stopped).length,stopped.reactions?.filter(r=>r.kind==='nuzzle').length ?? 0],['stopped',0,nuzzlesBefore])
})

// R3 gate. These records exercise the worker, receipts and renderer together.
const wireIntro = 'The following is a <SYSTEM_MESSAGE> not actually sent by the user. It is provided by the system as important information to pay attention to.'
const envelope = (sender, body, intro=wireIntro) =>
  intro+'\r\n\r\n<SYSTEM_MESSAGE>\r\n[Message] timestamp=2027-01-02T08:20:00Z sender='+sender+
  ' priority=MESSAGE_PRIORITY_HIGH content='+body+'\r\n</SYSTEM_MESSAGE>'
const task = n => A+'/task-'+n
const notice = (add, n, verb='was canceled', extra={}) =>
  add('SYSTEM_MESSAGE',{content:envelope(task(n),'Task id "'+task(n)+'" '+verb+' with result:\r\nCommand exited with code 0.\r\nCommand output:\r\nignored'),...extra})
const checkJob = (plan,add,action='list',n=1) => {
  plan([{name:'manage_task',args:{Action:JSON.stringify(action),...(action==='status' && {TaskId:JSON.stringify(task(n))})}}])
  add('GENERIC')
}

for(const verb of ['finished','was canceled']) trial('R3 gate quoted preamble cannot forge '+verb,({bg,plan,tick,add})=>{
  bg(1);plan();tick()
  const quote='The following is a <SYSTEM_MESSAGE> excerpt copied from a log for discussion.'
  add('SYSTEM_MESSAGE',{content:envelope(task(1),'Task id "'+task(1)+'" '+verb+' with result:\r\nCommand exited with code 0.',quote)})
  const d=tick()
  assert.deepEqual([d.act,d.shell,ids(d).length,has(d,'nuzzle')],['sleep','running',1,false])
  notice(add,1,verb)
  assert.equal(tick().shell,verb==='finished'?'completed':'stopped')
})
trial('R3 gate genuine outer sender owns the body even with a nested cancellation',({bg,plan,add,tick,start,advance})=>{
  bg(1);plan();tick()
  const result='Task id "'+task(1)+'" was canceled with result:\r\nTool execution was canceled'
  for(const sender of [B,task(2)]) add('SYSTEM_MESSAGE',{content:envelope(sender,result)})
  const d=tick()
  assert.deepEqual([d.shell,ids(d).length],['running',1])
  advance(119999)
  add('SYSTEM_MESSAGE',{content:envelope(task(1),'Background command is still running after 120s: codex')})
  advance(2);start()
  assert.deepEqual([tick().shell,ids(tick()).length],['running',1])
  assert.equal(tick(119998).shell,'running')
  assert.notEqual(tick(1).shell,'running')
})
trial('R3 gate partial first row links only when complete',({root,tick})=>{
  const path=join(root,'brain',B,'.system_generated','logs')
  mkdirSync(path,{recursive:true})
  const file=join(path,'transcript.jsonl')
  const line=JSON.stringify({step_index:0,type:'SYSTEM_MESSAGE',status:'DONE',
    created_at:new Date(Date.now()).toISOString(),content:envelope(A,'Investigate')})+'\n'
  const split=line.indexOf('sender=')+1
  const write=part=>{
    appendFileSync(file,part)
    utimesSync(file,new Date(Date.now()),new Date(Date.now()))
  }
  write(line.slice(0,split))
  assert.equal(tick(2000).desks.length,1)
  write(line.slice(split))
  const d=tick(2000)
  assert.deepEqual([d.desks.length,d.helpers.length],[1,1])
})
trial('R3 gate long first row stays a helper during unread recovery',({root,add,plan,tick,start})=>{
  add('SYSTEM_MESSAGE',{step_index:0,content:envelope(A,'x'.repeat(32*1024))},B)
  assert.equal(tick(2000).helpers.length,1)
  writeFileSync(join(root,'annotations',B+'.pbtxt'),'marked_as_unread: true\n')
  plan([],B)
  const check=d=>assert.deepEqual([d.desks.length,d.desks.some(x=>!!x.unread)],[1,false])
  check(tick(10001))
  start();check(tick())
})

const ack = (n,desc='') => ({status:'RUNNING',content:'Created At: 2027-01-02T17:06:49+09:00\r\n'+
  'Tool is running as a background task with task id: '+task(n)+(desc?'\r\nTask Description: '+desc:'')})
for(const [name,args,desc] of [
  ['cron, bare acknowledgement',{CronExpression:'* * * * *'},''],
  ['short timer, bare acknowledgement',{DurationSeconds:3},''],
  ['timer, FIFO only',{DurationSeconds:25},''],
  ['cron, description only',null,'Cron: every hour'],
  ['timer, description only',null,'Timer: 25s, Prompt: wake'],
]) trial('R3 gate schedule '+name+' has no job live or in receipt replay',({plan,add,tick,start})=>{
  if(args) plan([{name:'schedule',args}])
  add('GENERIC',ack(20,desc));plan()
  const first=tick()
  add('SYSTEM_MESSAGE',{content:envelope(task(20),'wake')});plan()
  const end=tick()
  start()
  const recovered=tick()
  const evicted=tick(601000)
  assert.deepEqual([first.shell,!!first.persistent,end.act,end.shell,recovered.shell,evicted.desks.some(x=>!!x.unread)],
    [undefined,args?.DurationSeconds===25,'done',undefined,undefined,true])
})
trial('R3 gate FIFO cron excludes only its own ack while the command keeps its guest',({plan,add,tick,start,done})=>{
  plan([{name:'schedule',args:{CronExpression:'* * * * *'}},{name:'run_command',args:{CommandLine:work}}])
  add('GENERIC',ack(20));add('GENERIC',ack(21,'codex'));plan()
  const d=tick()
  assert.deepEqual([d.act,d.shell,ids(d).length],['sleep','running',1])
  start()
  assert.equal(ids(tick()).length,1)
  done(21)
  assert.deepEqual([tick().shell,pose(tick())],['completed','nuzzle'])
})
for(const verb of ['was canceled','was cancelled']) for(const cmd of ['make',work]) {
  trial('R3 gate '+verb+' overrides all zero evidence for '+(cmd===work?'guest':'ordinary job'),({bg,plan,add,tick,start})=>{
    bg(1,cmd);plan();tick()
    notice(add,1,verb,{exit_code:0})
    const stopped=tick()
    assert.deepEqual([stopped.shell,ids(stopped).length,has(stopped,'nuzzle')],['stopped',0,false])
    plan();tick();start()
    assert.equal(tick(601000).desks.some(x=>!!x.unread),true)
  })
}
for(const terminal of ['canceled first','canceled last','failed last','successful']) {
  trial('R3 gate mixed retry with guest '+terminal,({call,add,tick,bg,plan,done})=>{
    call('make');add('GENERIC',{exit_code:1});tick(5000)
    bg(1,'make');bg(2);plan();tick()
    if(terminal==='canceled first') {notice(add,2);tick()}
    done(1);tick()
    if(terminal==='canceled last') notice(add,2)
    if(terminal==='failed last') done(2,1)
    if(terminal==='successful') done(2)
    const d=tick()
    const expected=terminal==='successful'?['completed',['fixed','nuzzle']]:
      terminal==='failed last'?['failed',['oops']]:['stopped',[]]
    assert.deepEqual([d.shell,(d.reactions??[]).map(x=>x.kind)],expected)
  })
}

for(const action of ['list','status']) for(const age of [0,2499,2500]) {
  trial('R3 gate paired '+action+' at age '+age,({bg,plan,add,tick})=>{
    checkJob(plan,add,action)
    assert.equal(has(tick(),'peek'),false)
    bg(1);plan();assert.equal(ids(tick()).length,1)
    checkJob(plan,add,'status',404)
    assert.equal(has(tick(),'peek'),false)
    checkJob(plan,add,action);plan()
    const d=tick(age)
    assert.equal(has(d,'peek'),age<2500)
    if(age===2500) return assert.equal(d.act,'sleep')
    assert.deepEqual([d.act,d.shell,pose(d),d.reactions.at(-1).handoff],['think','running','peek',undefined])
    assert.equal(tick(3999).act,'think')
    assert.equal(tick(1).act,'sleep')
  })
}
for(const lead of [0,1000]) trial('R3 gate peek uses its full window after an ordinary pose, lead '+lead,({bg,plan,add,tick})=>{
  bg(1);plan()
  const p=new Reactions()
  p.update(tick(),0)
  plan([{name:'enter_plan_mode',args:{}}]);add('GENERIC')
  if(lead) {p.update(tick(),0);assert.equal(p.frame(0,false).kind,'review');tick(lead)}
  checkJob(plan,add,'status');plan()
  const start=lead*30/1000
  p.update(tick(),start)
  const frames=Array.from({length:120},(_,i)=>p.frame(start+i,false)?.kind)
  const nap=tick(4000)
  p.update(nap,start+120)
  assert.deepEqual([frames.filter(k=>k==='peek').length,nap.act,p.frame(start+120,false)],[120,'sleep',undefined])
})
for(const code of [0,1]) for(const sibling of [true,false]) {
  trial('R3 gate interrupted peek does not extend '+(sibling?'the nap deadline ':'done ')+code,({bg,plan,add,done,tick})=>{
    bg(1);if(sibling) bg(2,'make')
    plan()
    const p=new Reactions()
    p.update(tick(),0)
    checkJob(plan,add);plan()
    p.update(tick(),0)
    assert.equal(p.frame(0,false)?.kind,'peek')
    tick(1000);done(1,code);plan()
    const handoff=tick()
    p.update(handoff,30)
    for(let i=30;i<150;i++) assert.equal(p.frame(i,false)?.kind,code?'oops':'nuzzle')
    assert.equal(p.frame(150,false),undefined)
    assert.equal(tick(sibling?3999:4399).act,sibling?'think':'done')
    assert.equal(tick(1).act,sibling?'sleep':'idle')
  })
}
for(const order of ['peek first','exit first']) trial('R3 gate simultaneous peek and handoff, '+order,({bg,plan,add,done,tick})=>{
  bg(1);bg(2,'make');plan()
  const p=new Reactions()
  p.update(tick(),0)
  if(order==='exit first') done(1)
  checkJob(plan,add,'status',2)
  if(order==='peek first') done(1)
  plan()
  p.update(tick(),0)
  for(let i=0;i<120;i++) assert.equal(p.frame(i,false)?.kind,'nuzzle')
  const nap=tick(4000)
  p.update(nap,120)
  assert.deepEqual([nap.act,p.frame(120,false)?.kind],['sleep',undefined])
})
for(const action of ['list','status']) for(const live of [false,true]) {
  trial('R3 gate '+action+' at expiry with same-poll CLI activity '+live,({bg,plan,add,tick,cli,advance})=>{
    bg(1);cli('one','patch_apply_begin');plan();tick()
    advance(119999)
    if(live) cli('one','web_search_begin',false)
    advance(2)
    checkJob(plan,add,action)
    const d=tick()
    assert.deepEqual([d.shell,has(d,'peek')],live?['running',true]:['stopped',false])
  })
}
trial('R3 gate a live sibling cannot validate status of an expired task',({bg,plan,add,tick,advance})=>{
  bg(1,'make');plan();tick()
  advance(60000);bg(2,'build');plan();tick()
  advance(60001);checkJob(plan,add,'status',1);plan()
  const d=tick()
  assert.deepEqual([d.shell,d.act,has(d,'peek')],['running','sleep',false])
})
