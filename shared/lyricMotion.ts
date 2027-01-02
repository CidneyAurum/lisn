/** Both lyric windows use the media clock. A paused frame is deterministic, even after a seek. */
export function glyphOffset(index:number, positionMs:number, font:number, strength=1, layer=0) {
  const amount = Number.isFinite(strength) ? Math.min(1.65,Math.max(0,strength)) : 1
  if (!amount || !Number.isFinite(positionMs)) return {x:0,y:0}
  // Independent pseudo-random targets for each grapheme. Do not move a whole line as a texture.
  const t=Math.max(0,positionMs)/143
  const n=Math.floor(t)
  const a=t-n, blend=a*a*(3-2*a)
  const seed=(index+7)*0x21f5+layer*0x2ca83
  const component=(beat:number,channel:number)=>{
    let z=Math.imul((seed+beat*349+channel*6971)|0,0x45d9f3b)
    z=Math.imul(z^(z>>>16),0x45d9f3b)
    return ((z^(z>>>16))>>>0)/2147483648-1
  }
  const shift=(axis:number)=>component(n,axis)*(1-blend)+component(n+1,axis)*blend
  const xScale=Math.min(font*.044,3.3)*amount
  const yScale=Math.min(font*.068,4.1)*amount
  return {x:shift(1)*xScale,y:shift(2)*yScale}
}
