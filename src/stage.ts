import { HEIGHT, HELPER_WIDTH, WIDTH, type Part } from './art/pixels'
import { haloLayer } from './halo'

/** All coordinates outside the source artwork are in local panel points. */
export type Viewport = {width:number; height:number; gap:number; zoom:number}
export type Picture = {
  parts:readonly Part[]; room:number; unread?:boolean; reaction?:boolean; drawnHalo?:boolean; haloFrame?:number; sleeping?:boolean; resting?:'idle'|'sleep'|'terminal'
  miniScale?:number; hostDesk?:number
}
type Slot = {desk:number; helper:number; start:number; units:number; factor?:number}
export type Place = Slot & {x:number; side:'left'|'right'}
export type Layout = {places:Place[]; scale:number; y:number; height:number}

// The 96px desk reserves space on both sides for effects and for a monitor
// that isn't there when standing. Only reclaim pixels that are actually blank.
function main(picture:Picture, desk:number):Slot {
  const base = picture.room * HELPER_WIDTH
  const factor = picture.miniScale
  const scaled = (start:number, units:number):Slot =>
    factor !== undefined ? {desk,helper:0,start,units:units*factor,factor} : {desk,helper:0,start,units}
  // Keep the standing and sleeping seats at their normal widths. Coffee,
  // fluttering wings or a rising Z must not push another desk sideways.
  if (picture.resting) return scaled(base+8, picture.resting==='idle' ? 48 : WIDTH-8)
  let first = WIDTH, last = 0
  for (const [x,,w] of picture.parts) {
    if (x+w <= base) continue
    first = Math.min(first,x-base)
    last = Math.max(last,x+w-base)
  }
  const left = first >= 8 ? 8 : 0
  const right = last <= 56 ? 56 : last <= 68 ? 68 : WIDTH
  return scaled(base+left, right-left)
}

const total = (slots:Slot[]) => slots.reduce((n,s)=>n+s.units,0)

// Keep the first main at the right edge. Search reachable desk widths (many
// desks have identical widths), then distribute the equal-size helpers. The
// requested zoom wins over a prettier split, even if just one side is tight.
function split(mains:Slot[], minis:Slot[], lane:number, zoom:number, guestsByHost:Map<number,Slot[]>) {
  const extraWidth = (desk:number) => total(guestsByHost.get(desk) ?? [])
  const firstWidth = mains[0].units + extraWidth(mains[0].desk)
  const widths = new Map<number,number[]>([[firstWidth,[0]]])
  for (let i=1;i<mains.length;i++) {
    const own = mains[i].units + extraWidth(mains[i].desk)
    for (const [width,indices] of [...widths]) {
      const sum = width + own
      if (!widths.has(sum)) widths.set(sum,[...indices,i])
    }
  }
  const full = total(mains) + [...guestsByHost.values()].reduce((n,g)=>n+total(g),0) + total(minis)
  let best = -1, cost = Infinity, right:number[] = [], count = 0
  for (const [width,indices] of widths) {
    for (let n=0;n<=minis.length;n++) {
      const used = width + n * HELPER_WIDTH
      const scale = Math.min(zoom,lane / Math.max(used,full-used))
      const imbalance = Math.abs(minis.length-2*n)*HELPER_WIDTH +
        Math.abs(mains.length-2*indices.length)*WIDTH + Math.abs(full-2*used)/full
      if (scale > best || (scale === best && imbalance < cost)) {
        best = scale
        cost = imbalance
        right = indices
        count = n
      }
    }
  }
  const chosen = new Set(right.map(i => mains[i].desk))
  const withGuests = (group:Slot[]) => group.flatMap(s => [s, ...(guestsByHost.get(s.desk) ?? [])])
  // When possible keep assistants near their own main. The remaining ones
  // fill the opposite side instead of consuming the center control.
  const order = [...minis].sort((a,b)=>Number(chosen.has(b.desk))-Number(chosen.has(a.desk)))
  return {
    right:[...withGuests(mains.filter(s=>chosen.has(s.desk))),...order.slice(0,count)],
    left:[...withGuests(mains.filter(s=>!chosen.has(s.desk))),...order.slice(count)]
  }
}

export function arrange(pictures:Picture[], {width,height,gap,zoom}:Viewport):Layout {
  const all = pictures.map(main)
  const mains = all.filter((_,i)=>pictures[i].miniScale===undefined)
  const guestsByHost = new Map<number,Slot[]>()
  const looseGuests:Slot[] = []
  for (let i=0;i<pictures.length;i++) {
    if (pictures[i].miniScale===undefined) continue
    const host = pictures[i].hostDesk
    if (host !== undefined && mains.some(s=>s.desk===host)) {
      const list = guestsByHost.get(host) ?? []
      list.push(all[i])
      guestsByHost.set(host,list)
    } else {
      looseGuests.push(all[i])
    }
  }
  if (looseGuests.length && mains.length) {
    const list = guestsByHost.get(mains[0].desk) ?? []
    list.push(...looseGuests)
    guestsByHost.set(mains[0].desk,list)
  }
  const primary = mains.length ? mains : looseGuests
  const minis = pictures.flatMap(({room},desk)=>Array.from({length:room},(_,i)=>({
    desk, helper:i+1, start:(room-i-1)*HELPER_WIDTH, units:HELPER_WIDTH
  })))
  const cap = Math.min(zoom,height/HEIGHT)
  const lane = gap ? (width-gap)/2 : width
  const attached = (group:Slot[]) => group.flatMap(s => [s, ...(guestsByHost.get(s.desk) ?? [])])
  const allMains = attached(primary)
  // A small return-to-bottom button needs a clear hit area, not the
  // timer's two-sided arrangement. Keep the same seats as at the bottom
  // whenever the row fits to its right, including all the helpers.
  const splitRow = gap > 0 && (gap > 80 || (total(allMains)+total(minis))*cap > lane)
  const {left,right} = splitRow && primary.length ? split(primary,minis,lane,cap,guestsByHost) : {left:[], right:[...allMains,...minis]}
  const scale = Math.min(cap,lane/Math.max(1,total(left),total(right)))
  const places:Place[] = []
  const inset = Math.min(22,width*0.045)
  let end = width - Math.min(inset,Math.max(0,lane-total(right)*scale))
  let remaining = right.filter(s=>s.helper).length
  for (const s of right) {
    if (splitRow && s.helper) {
      end = width-lane+remaining*HELPER_WIDTH*scale
      remaining--
    }
    end -= s.units*scale
    places.push({...s,x:end,side:'right'})
  }
  // Main desks face in from the outer edges. Helpers flank the control
  // even at smaller zoom levels where there is space between the groups.
  let x = Math.max(0,lane-total(left)*scale)
  if (left[0]?.helper === 0) x = Math.min(inset,x)
  remaining = left.filter(s=>s.helper).length
  for (const s of left) {
    if (s.helper) {
      x = lane-remaining*HELPER_WIDTH*scale
      remaining--
    }
    places.push({...s,x,side:'left'})
    x += s.units*scale
  }
  // Let standing actors reach into unoccupied margins for props. Expand
  // only the clip/hit regions after packing, keeping each foot in place.
  if (pictures.some(p=>p.resting==='idle')) {
    const ordered=[...places].sort((a,b)=>a.x-b.x)
    for (const [i,seat] of ordered.entries()) {
      if (seat.helper || pictures[seat.desk].resting!=='idle') continue
      const prev=ordered[i-1], next=ordered[i+1]
      const minX=prev?.side===seat.side ? prev.x+prev.units*scale : seat.side==='right' ? width-lane : 0
      const maxX=next?.side===seat.side ? next.x : seat.side==='left' ? lane : width
      const factor = seat.factor ?? 1
      const sourceScale = scale * factor
      const extra = Math.max(0, Math.min(8, (seat.x-minX)/sourceScale))
      seat.x -= extra * sourceScale
      seat.start -= extra
      seat.units = Math.min((WIDTH-8+extra)*factor, (maxX-seat.x)/scale)
    }
  }
  return {places,scale,y:height-HEIGHT*scale,height}
}

/** Reuse the original art and its click coordinates. Clip traveling effects
 * at slot boundaries, leaving the progress control entirely transparent. */
export function compose(pictures:Picture[], viewport:Viewport) {
  const layout = arrange(pictures,viewport)
  const {scale} = layout
  const parts:Part[] = []
  const hits:number[][] = []
  let halos=0
  for (const slot of layout.places) {
    const {start,units,x,desk,helper} = slot
    const factor = slot.factor ?? 1
    const slotScale = scale * factor
    const slotY = viewport.height - HEIGHT * slotScale
    const rawUnits = units / factor
    const picture = pictures[desk]
    let l=Infinity, t=Infinity, r=-Infinity, b=-Infinity
    if (!helper && picture.drawnHalo) halos++
    const layer = !helper && picture.haloFrame!==undefined ? haloLayer(picture.parts,start,-slotY/slotScale) : undefined
    const paint = ([left,top,w,h,color]:Part, interactive=true)=>{
      const a = Math.max(start,left), z = Math.min(start+rawUnits,left+w)
      if (z <= a) return
      const px = x+(a-start)*slotScale, py = slotY+top*slotScale
      const pw = (z-a)*slotScale, ph = h*slotScale
      parts.push([px,py,pw,ph,color])
      if (!interactive) return
      l=Math.min(l,px); t=Math.min(t,py); r=Math.max(r,px+pw); b=Math.max(b,py+ph)
    }
    for (const part of picture.parts) {
      const projected=layer?.project(part) ?? part
      // A lifted thought, like its halo, should let clicks reach the text.
      // Sparks, flying symbols and reaction props must not capture clicks in
      // the conversation. Keep a stable target around the crab.
      paint(projected,projected===part && (!picture.reaction || !!helper))
    }
    if (!helper && picture.reaction) {
      const origin=picture.room*HELPER_WIDTH+36
      l=x+(origin-start-16)*slotScale; r=l+32*slotScale
      t=slotY+24*slotScale; b=slotY+HEIGHT*slotScale
    }
    if (!helper && picture.unread) {
      const dot = picture.room*HELPER_WIDTH+(picture.haloFrame===undefined ? 48 : 50)
      paint([dot+1,18,4,6,'#ff4d52'])
      paint([dot,19,6,4,'#ff4d52'])
      paint([dot+1,19,2,1,'#ffaaa1'])
    }
    if (r>l && b>t) hits.push([l,t,r-l,b-t])
    if (layer && picture.haloFrame!==undefined) {
      layer.draw(picture.haloFrame,!!picture.sleeping,p=>paint(p,false))
      halos++
    }
  }
  return {parts,hits,layout,halos}
}

export function locate(layout:Layout, x:number, y:number) {
  const slot = layout.places.find(s=>x>=s.x && x<s.x+s.units*layout.scale)
  if (!slot) return
  const factor = slot.factor ?? 1
  const slotScale = layout.scale * factor
  const slotY = layout.height - HEIGHT * slotScale
  if (y<slotY || y>=layout.height) return
  return {desk:slot.desk, x:slot.start+(x-slot.x)/slotScale, y:(y-slotY)/slotScale}
}
