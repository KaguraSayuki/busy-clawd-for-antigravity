import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createCodexGuestWatcher } from '../src/codex-guest.ts'

const T = +new Date(2027, 0, 1, 23, 59, 59, 500)
const iso = ms => new Date(ms).toISOString()
const wire = r => JSON.stringify(r) + '\n'
const head = (ms, extra = {}) => wire({ timestamp:iso(ms), type:'session_meta',
  payload:{source:'exec', originator:'codex_exec', id:'ID_PRIVATE', cwd:'PATH_PRIVATE', ...extra} })
const evt = (ms, type, extra = {}) => wire({timestamp:iso(ms), type:'event_msg', payload:{type, ...extra}})
const code = (ms=T) => evt(ms, 'patch_apply_begin')
const web = (ms=T) => evt(ms, 'web_search_begin')
const rq = (key='a', startedAt=T) => ({key, startedAt})
function env(t) {
  const root = fs.mkdtempSync(join(tmpdir(),'astra-cli-'))
  const home = join(root,'home')
  const day = (dir=home, ms=T) => {
    const d=new Date(ms)
    const p=join(dir,'sessions',String(d.getFullYear()),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0'))
    fs.mkdirSync(p,{recursive:true})
    return p
  }
  const file = (name='one',dir=home,ms=T) => join(day(dir,ms),name+'.jsonl')
  const put = (data, path=file(), ms=T+500) => {
    fs.writeFileSync(path,data)
    fs.utimesSync(path,new Date(ms),new Date(ms))
    return path
  }
  const links=[]
  const link = (target,p,type='junction') => { fs.symlinkSync(target,p,type); links.push([p,type]) }
  t.after(()=>{
    for (const [p,kind] of links.reverse()) {
      if (process.platform === 'win32' && kind === 'junction') fs.rmdirSync(p)
      else fs.unlinkSync(p)
    }
    fs.rmSync(root,{recursive:true,force:true})
  })
  const w=createCodexGuestWatcher(home)
  const get = (ms=T+500,req=rq()) => w.poll([req],ms).get(req.key)
  return {root,home,day,file,put,link,w,get}
}
function intercept(name, wrap, action) {
  const before=fs[name]
  fs[name]=wrap(before)
  syncBuiltinESMExports()
  try { return action() } finally { fs[name]=before; syncBuiltinESMExports() }
}
test('local midnight, CLI roots, nested/desktop exclusions, no private text',t=>{
  const {file,put,get}=env(t)
  put(head(T,{originator:'Codex Desktop',source:'vscode'})+web(),file('desktop'))
  put(head(T,{source:{subagent:{}}})+web(),file('nested'))
  assert.equal(get().activity.act,'ponder')
  const p=put(head(T,{originator:'codex_cli_rs',source:'cli'})+evt(T,'task_started')+
      evt(T,'patch_apply_begin',{command:'CMD_PRIVATE',output:'OUTPUT_PRIVATE',prompt:'PROMPT_PRIVATE'}))
  const out=get(T+1500)
  assert.equal(out.activity.act,'code')
  assert.doesNotMatch(JSON.stringify(out),/PRIVATE|\.jsonl|codex_cli_rs/)
  const split=web(T+1510)
  fs.appendFileSync(p,split.slice(0,-1))
  assert.equal(get(T+1520).activity.act,'code')
  fs.appendFileSync(p,'\n')
  assert.equal(get(T+1530).activity.act,'web')
})
for (const [source,originator] of [['vscode','codex_exec'],['exec','Codex Desktop'],['subagent','codex_cli_rs']]) {
  test('deny '+source+' / '+originator,t=>{
    const {put,get}=env(t)
    put(head(T,{source,originator})+web())
    assert.equal(get().activity.act,'ponder')
  })
}
test('earlier CLI cannot win over a fresh CLI',t=>{
  const {file,put,get}=env(t)
  put(head(T-10)+web(T-10),file('old'))
  put(head(T+100)+code(T+100))
  assert.equal(get().activity.act,'code')
})
test('far stale root does not bind on fresh mtime',t=>{
  const {put,get}=env(t)
  put(head(T-86_400_000)+web())
  assert.equal(get().activity.act,'ponder')
})
test('reject future metadata and impossible latest',t=>{
  const {put,get}=env(t)
  put(head(T+86_400_000)+web())
  assert.deepEqual([get().activity.act,get().latest],['ponder',T])
})
test('causal order independent of request order',t=>{
  const {put,get,file,w}=env(t)
  put(head(T+99,{id:'one'})+code(T+99))
  put(head(T+250,{id:'two'})+web(T+250),file('two'))
  const res=w.poll([rq('b',T+100),rq()],T+500)
  assert.deepEqual(['a','b'].map(k=>res.get(k).activity.act),['code','web'])
})
test('indistinguishable starts remain neutral',t=>{
  const {put,file,w}=env(t)
  put(head(T,{id:'one'})+code())
  put(head(T,{id:'two'})+web(),file('two'))
  const res=w.poll([rq('b'),rq()],T+500)
  assert.deepEqual(['a','b'].map(k=>res.get(k).activity.act),['ponder','ponder'])
})
test('same key, new invocation cannot inherit old session',t=>{
  const {put,get,file}=env(t)
  put(head(T,{id:'one'})+code())
  assert.equal(get().activity.act,'code')
  put(head(T+2000,{id:'two'})+web(T+2000),file('two'),T+2400)
  assert.equal(get(T+2500,rq('a',T+2000)).activity.act,'web')
})
test('CLI to Desktop rotation must reauthorize',t=>{
  const {put,get}=env(t)
  const p=put(head(T)+code())
  assert.equal(get().activity.act,'code')
  fs.renameSync(p,p+'.old')
  put(head(T,{source:'vscode',originator:'Codex Desktop'})+web(),p,T+1800)
  assert.equal(get(T+2000).activity.act,'ponder')
})
test('truncate then regrow beyond prior offset',t=>{
  const {put,get}=env(t)
  const p=put(head(T)+code())
  assert.equal(get().activity.act,'code')
  put(head(T)+evt(T+550,'web_search_begin',{padding:'___'}),p,T+600)
  assert.equal(get(T+650).activity.act,'web')
})
test('sharing failure while reading appended record retries unchanged bytes',t=>{
  const {put,get}=env(t)
  const p=put(head(T)+code())
  assert.equal(get().activity.act,'code')
  fs.appendFileSync(p,web(T+550))
  let faults=0
  intercept('readSync',orig=>(...args)=>{
    if (!faults++) throw Object.assign(new Error('busy'),{code:'EBUSY'})
    return orig(...args)
  },()=>get(T+600))
  assert.ok(faults>0)
  assert.equal(get(T+650).activity.act,'web')
})
test('oversized complete session_meta within tail budget',t=>{
  const {put,get}=env(t)
  put(head(T,{base_instructions:{text:'x'.repeat(32768)}})+code())
  assert.equal(get().activity.act,'code')
})
test('complete record exactly at tail boundary',t=>{
  const {put,get}=env(t)
  const rec=evt(T,'web_search_begin',{pad:''})
  const body=evt(T,'web_search_begin',{pad:'x'.repeat(512*1024-Buffer.byteLength(rec))})
  put(head(T)+body)
  assert.equal(get().activity.act,'web')
})
test('malformed bytes cannot refresh job',t=>{
  const {put,get}=env(t)
  put(head(T)+code()+'{broken\n')
  assert.equal(get().latest,T)
})
test('bound but stale session does not replay working animation',t=>{
  const {put,get}=env(t)
  put(head(T)+code())
  assert.equal(get().activity.act,'code')
  assert.equal(get(T+601000).activity.act,'ponder')
})
test('never enumerate a day through a junction in its parent',t=>{
  const {put,get,file,home,root,link}=env(t)
  const outside=join(root,'outside')
  put(head(T)+web(),file('linked',outside))
  fs.mkdirSync(join(home,'sessions','2027'),{recursive:true})
  link(join(outside,'sessions','2027','01'),join(home,'sessions','2027','01'))
  let seen=false
  const out=intercept('readdirSync',orig=>(p,...args)=>{
    if(String(p).endsWith(join('2027','01','01'))) seen=true
    return orig(p,...args)
  },()=>get())
  assert.equal(out.activity.act,'ponder')
  assert.equal(seen,false)
})
test('home replaced by junction after binding',t=>{
  const {put,get,file,home,root,link}=env(t)
  put(head(T)+code())
  assert.equal(get().activity.act,'code')
  const outside=join(root,'outside')
  put(head(T)+web(),file('one',outside))
  fs.renameSync(home,home+'.old')
  link(outside,home)
  assert.equal(get(T+600).activity.act,'ponder')
})
test('reject symlink leaf if Windows grants creation privilege',t=>{
  const {put,get,file,root,link}=env(t)
  const target=put(head(T)+web(),join(root,'target.jsonl'))
  try { link(target,file(),'file') } catch(e) { if(e.code==='EPERM') return t.skip(e.code); throw e }
  assert.equal(get().activity.act,'ponder')
})
test('leaf link metadata denies opening even if directory entry changed',t=>{
  const {put,get}=env(t)
  const p=put(head(T)+web())
  let opens=0
  const out=intercept('openSync',orig=>(path,...args)=>{
    if(path===p) opens++
    return orig(path,...args)
  },()=>intercept('lstatSync',orig=>(path,...args)=>{
    if(path===p) return {isFile:()=>false,isSymbolicLink:()=>true}
    return orig(path,...args)
  },()=>get()))
  assert.equal(out.activity.act,'ponder')
  assert.equal(opens,0)
})
test('first open sharing violation, retry unchanged session',t=>{
  const {put,get}=env(t)
  const p=put(head(T)+web())
  let blocked=false
  const first=intercept('openSync',orig=>(path,...args)=>{
    if(path===p && !blocked) {
      blocked=true
      throw Object.assign(new Error('busy'),{code:'EBUSY'})
    }
    return orig(path,...args)
  },()=>get())
  assert.equal(blocked,true)
  assert.equal(first.activity.act,'ponder')
  assert.equal(get(T+1500).activity.act,'web')
})
test('valid short reads are completed',t=>{
  const {put,get}=env(t)
  put(head(T)+web())
  const first=intercept('readSync',orig=>(fd,b,o,n,p)=>orig(fd,b,o,Math.min(31,n),p),()=>get())
  assert.equal(first.activity.act,'web')
})
test('CLI appends never supply prompt, output, path or ID text',t=>{
  const {put,get,w}=env(t)
  const p=put(head(T)+code())
  assert.equal(get().activity.act,'code')
  const rec=(type,extra)=>wire({type:'response_item',timestamp:iso(T+550),payload:{type,...extra}})
  fs.appendFileSync(p,rec('function_call',{name:'read_file',arguments:'PATH_PRIVATE',call_id:'ID_PRIVATE'})+
    rec('function_call_output',{output:'OUTPUT_PRIVATE',prompt:'PROMPT_PRIVATE'})+
    evt(T+600,'error',{codex_error_info:{rate_limit:'ACCOUNT_PRIVATE'}}))
  const r=get(T+650)
  assert.equal(r.activity.act,'spent')
  assert.deepEqual(r.activity.spent,{how:'slump',from:T+600,isAtDesk:true})
  assert.doesNotMatch(JSON.stringify(r),/PRIVATE|\.jsonl|read_file/)
  assert.equal(w.poll([],T+700).size,0)
})
test('no future event can refresh the guest clock',t=>{
  const {put,get}=env(t)
  put(head(T)+code()+web(T+86_400_000))
  const r=get()
  assert.deepEqual([r.activity.act,r.latest],['code',T])
})
test('calendar yesterday after a 23-hour local day',t=>{
  const prior=process.env.TZ
  try {
    process.env.TZ='America/New_York'
    const start=+new Date(2026,2,8,23,59,59)
    const now=start+1000
    if (new Date(now-86_400_000).getDate()!==7) return t.skip('host did not switch time zone')
    const {put,file,get}=env(t)
    put(head(start)+web(start),file('dst',undefined,start),now)
    assert.equal(get(now,rq('a',start)).activity.act,'web')
  } finally {
    if(prior===undefined) delete process.env.TZ
    else process.env.TZ=prior
  }
})

test('an overlapping request cannot inherit a retired CLI',t=>{
  const {put,file,get,w}=env(t)
  put(head(T+200,{id:'one'})+code(T+200))
  assert.equal(get().activity.act,'code')
  const b=rq('b',T+50)
  assert.equal(w.poll([rq(),b],T+1500).get('b').activity.act,'ponder')
  assert.equal(get(T+2500,b).activity.act,'ponder')
  put(head(T+700,{id:'two'})+web(T+700),file('two'),T+3200)
  assert.equal(get(T+3500,b).activity.act,'web')
})

test('clock crossing during poll replays deferred events without an append',t=>{
  const {put,get}=env(t)
  put(head(T)+code()+web(T+501)+code(T+502))
  const at=ms=>{const r=get(T+ms); return [r.activity.act,r.latest]}
  assert.deepEqual(at(500),['code',T])
  assert.deepEqual(at(501),['web',T+501])
  assert.deepEqual(at(502),['code',T+502])
  assert.deepEqual(at(503),['code',T+502])
})
test('a previously unresolved launch cannot loan its log to the survivor',t=>{
  const {put,file,w}=env(t)
  put(head(T+100,{id:'a'})+code(T+100))
  const b=rq('b',T+20)
  const first=w.poll([rq(),b],T+500)
  assert.deepEqual([...first.values()].map(g=>g.activity.act),['ponder','ponder'])
  const survivor=w.poll([b],T+1500).get('b')
  assert.deepEqual([survivor.activity.act,survivor.latest],['ponder',T+20])
  put(head(T+1600,{id:'b'})+web(T+1600),file('two'),T+1700)
  const resolved=w.poll([b],T+2500).get('b')
  assert.deepEqual([resolved.activity.act,resolved.latest],['web',T+1600])
})
