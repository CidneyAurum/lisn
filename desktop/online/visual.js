'use strict'
// Both layers use the audio clock. A seek redraws the current lyric and a pause freezes every glyph.
function makeStage(canvas,overlay=false){
 const ctx=canvas.getContext('2d')
 let options={},lines=[],clock=0,stamp=0,playing=false,title='',artist=''
 let oldFrame=null,cacheKey='',paragraph=null,last=-1,handle
 const font=size=>'800 '+size+'px "Microsoft YaHei UI", "Microsoft YaHei", system-ui, sans-serif'
 const measure=(s,size)=>{ctx.font=font(size);return ctx.measureText(s).width}
 const size=()=>{
   const scale=Math.min(2.5,window.devicePixelRatio||1)
   const w=Math.round(canvas.clientWidth*scale),h=Math.round(canvas.clientHeight*scale)
   if(!w||!h)return false
   if(canvas.width!==w||canvas.height!==h){
     canvas.width=w;canvas.height=h;ctx.setTransform(scale,0,0,scale,0,0);cacheKey='';last=-1
   }
   return true
 }
 function paint(line,index,now,width,height,opacity,dy,slide){
   const stage=options.look!=='plain'
   const preferred=Math.min(options.size||47,overlay?height*.36:Math.min(width/11,44))
   const key=[line.text,line.translation,width,height,preferred].join('\0')
   let block
   if(slide&&oldFrame?.key===key)block=oldFrame.block
   else if(!slide&&key===cacheKey)block=paragraph
   else block=Timeline.lyricBlock(line,width-42,height-30,preferred,measure)
   if(!slide){paragraph=block;cacheKey=key}else oldFrame={key,block}
   ctx.save()
   ctx.translate((width-block.width)*.5,(height-block.height)*.5+dy)
   const elapsed=now-line.timeMs
   const duration=lines[index+1]?.timeMs-line.timeMs
   const draw=(glyphs,sz,layer)=>{
     const n=!stage||slide||index<0?glyphs.length:Timeline.visibleGlyphs(glyphs.length,elapsed,duration)
     ctx.font=font(sz);ctx.lineJoin='round'
     for(let i=0;i<n;i++){
       const g=glyphs[i]
       if(!g.char.trim())continue
       const shift=Timeline.glyphOffset(i,now,sz,stage?options.strength:0,layer)
       const x=g.x+shift.x,y=(layer?g.baseline:g.y+sz*1.08)+shift.y
       ctx.globalAlpha=opacity
       ctx.lineWidth=Math.max(2,sz*.13)
       ctx.strokeStyle='rgba(17,13,26,.95)'
       ctx.shadowColor='rgba(16,11,23,.7)';ctx.shadowBlur=5
       ctx.strokeText(g.char,x,y)
       if(stage){
         ctx.shadowBlur=sz*.23;ctx.shadowColor=options.accent||'#e6ab55'
         ctx.lineWidth=Math.max(.9,sz*.037)
         ctx.strokeStyle=options.accent||'#e6ab55'
         ctx.strokeText(g.char,x,y)
       }
       ctx.shadowBlur=0;ctx.fillStyle=options.color||'#fffbea'
       ctx.fillText(g.char,x,y)
     }
   }
   draw(block.glyphs,block.size,0)
   draw(block.second,block.translationSize,1)
   ctx.restore()
 }
 function tick(){
   if(!size()||(!overlay&&!canvas.getClientRects().length))return
   const base=clock+(playing?Math.min(530,performance.now()-stamp):0)
   const now=Math.max(0,base+(options.offset||0))
   if(last===now)return
   last=now
   const w=canvas.clientWidth,h=canvas.clientHeight
   ctx.clearRect(0,0,w,h)
   const i=Timeline.currentIndex(lines,now/1000-.3)
   const line=i>=0?lines[i]:{timeMs:0,text:title,translation:artist}
   if(!line?.text)return
   const dt=i>=0?now-line.timeMs:1000
   if(i>0&&dt>=0&&dt<235&&options.look!=='plain'&&lines[i-1].text)
     paint(lines[i-1],i-1,now,w,h,.42*(1-dt/235),-dt*.26,true)
   paint(line,i,now,w,h,1,0,false)
 }
 function schedule(){
   if(overlay||document.hidden)return setTimeout(loop,33)
   return requestAnimationFrame(loop)
 }
 function loop(){
   handle=0;tick()
   if(playing&&performance.now()-stamp<550)handle=schedule()
 }
 const resize=new ResizeObserver(()=>{last=-1;tick()})
 resize.observe(canvas)
 return {set(data){
   if(data.options)options=data.options
   if(data.lines){
     title=data.title||'';artist=data.artist||''
     lines=Timeline.displayLyrics(data.lines,options.language||'both')
     cacheKey='';oldFrame=null
   }
   if(Number.isFinite(data.seconds)){clock=data.seconds*1000;stamp=performance.now()}
   playing=!!data.playing
   last=-1;tick()
   if(!handle&&playing)handle=schedule()
 },destroy(){resize.disconnect();clearTimeout(handle);cancelAnimationFrame(handle)}}
}
