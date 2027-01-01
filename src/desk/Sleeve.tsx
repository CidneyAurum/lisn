import { useId } from 'react'
import { Artwork } from '../components/Artwork'
import type { Song } from '../types'

/** Original generative jacket. Each track keeps the same palette when its artwork is absent. */
export function Sleeve({song,small=false}:{song?:Song|null;small?:boolean}){
  const id='art'+useId().replaceAll(':','')
  const seed=Array.from(song?.key||'').reduce((n,c)=>(n*31+c.charCodeAt(0))>>>0,0)
  const [sky,haze,sun]=[
    ['#883634','#e98748','#fff1b3'],['#28454c','#709a92','#ffeac0'],
    ['#423454','#b27079','#ffe392'],['#454239','#ba8449','#ffe6aa'],
    ['#3b4a6b','#9b9cb3','#ffe3b4']
  ][seed%5]
  const art=small?<span className="mini-sleeve" style={{background:'linear-gradient(156deg,'+sky+','+haze+')'}}><i/></span>:
    <svg viewBox="0 0 500 500" className="sleeve" role="img" aria-label="LISN 暮色唱片封套">
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <stop stopColor={sky}/><stop offset=".57" stopColor={haze}/><stop offset="1" stopColor={sun}/>
        </linearGradient>
        <filter id={id+'g'}><feTurbulence type="fractalNoise" baseFrequency=".63" numOctaves="3" stitchTiles="stitch"/></filter>
        <linearGradient id={id+'s'} x1="0" x2="0" y1="0" y2="1"><stop stopColor={sun}/><stop offset="1" stopColor={haze}/></linearGradient>
      </defs>
      <rect width="500" height="500" fill={'url(#'+id+')'}/>
      <circle cx="315" cy="203" r="112" fill={'url(#'+id+'s)'}/>
      <g fill="none" stroke={sun} opacity=".33">
        {[125,135,145].map(r=><circle key={r} cx="315" cy="203" r={r}/>)}
      </g>
      <path fill={sky} opacity=".47" d="M0 281L29 255 73 265 125 237 146 236 173 209 192 221 231 211 264 246 278 242 321 248 392 216 417 221 475 178 500 185V500H0Z"/>
      <path fill="#261f25" opacity=".62" d="M0 214L32 224 48 216 82 244 91 239 140 258 170 253 200 276 240 274 295 298 385 240 411 245 443 223 467 231 500 209V500H0Z"/>
      <path fill="#15191a" d="M0 298L48 289 88 302 104 296 147 305 203 310 261 334 291 312 382 286 410 270 437 275 500 246V500H0Z"/>
      <path fill="none" stroke={haze} strokeWidth="3" d="M0 362C75 357 190 341 263 336C378 327 409 316 500 293"/>
      <path fill={haze} opacity=".4" d="M0 413Q167 366 267 343L236 356Q123 395 0 475Z"/>
      <g fill="none" stroke="#161919" strokeLinecap="round">
        <path strokeWidth="8" d="M85 333L90 98M55 116H126M68 136H112"/>
        <path strokeWidth="4" d="M174 330L177 210M159 222H195M166 235H188"/>
        <path strokeWidth="3" d="M222 332L223 270M213 277H234"/>
        <path strokeWidth="2" d="M-30 27Q49 107 122 111Q139 192 193 222Q201 265 232 277L262 330M-35 49Q50 118 64 113Q110 211 162 222Q195 272 214 277L260 330"/>
      </g>
      <g stroke="#161919" strokeWidth="2.2" fill="none">
        <path d="M324 148l10 5 12-11m14-17 7 4 10-8m-21 50 9 3 7-8"/>
      </g>
      <rect width="500" height="500" filter={'url(#'+id+'g)'} opacity=".13" style={{mixBlendMode:'overlay'}}/>
      <rect x="18" y="18" width="464" height="464" fill="none" opacity=".36" stroke={sun}/>
      <g fill={sun}>
        <text x="38" y="445" fontSize="42" letterSpacing="7" style={{fontFamily:'Georgia,serif',fontWeight:700}}>LISN</text>
        <text x="461" y="435" textAnchor="end" fontFamily="Consolas,monospace" fontSize="12" letterSpacing="2.2">SIDE A</text>
        {Array.from({length:18},(_,i)=><rect key={i} x={390+i*4} y={441} width={i%3===1?2.8:1.3} height="12"/>)}
      </g>
    </svg>
  return <Artwork song={song} fallback={art} eager={!small} className={small?'thumb':'jacket'}/>
}

export function Mark(){
  return <svg width="35" height="35" viewBox="0 0 36 36" aria-hidden="true">
    <circle cx="18" cy="18" r="17.5" fill="currentColor"/>
    <g stroke="#201d17" strokeWidth="2.6" strokeLinecap="round">
      <path d="M9 16v5m4.5-10v14m4.5-17v20m4.5-17v14M27 15v6"/>
    </g>
  </svg>
}
