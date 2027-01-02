import {useId} from 'react'
import {Artwork} from '../components/Artwork'
import type {Song} from '../types'
const palettes=[
  ['#6857a5','#bdabed','#ffe3fa'],['#6c5f8b','#e09aaa','#ffd9b7'],
  ['#3d7a96','#81c3c7','#f8d7e8'],['#62428f','#b38ab9','#f7b787'],['#595a95','#91a8d9','#f6e4a3']
]
export function Sleeve({song,small=false}:{song?:Song|null;small?:boolean}){
  const id='s'+useId().replaceAll(':','')
  const seed=Array.from(song?.key??'').reduce((a,c)=>(a*31+c.charCodeAt(0))>>>0,0)
  const [a,b,c]=palettes[seed%palettes.length]
  const fallback=<svg viewBox="0 0 320 320" role="img" aria-label="唱片封套" className="sleeve">
    <defs>
      <linearGradient id={id} x1="0" y1="0" x2="1" y2="1"><stop stopColor={c}/><stop offset=".52" stopColor={b}/><stop offset="1" stopColor={a}/></linearGradient>
      <radialGradient id={id+'h'} fx=".32" fy=".23"><stop stopColor="#fff" stopOpacity=".8"/><stop offset="1" stopColor={b} stopOpacity="0"/></radialGradient>
    </defs>
    <rect width="320" height="320" fill={'url(#'+id+')'}/>
    <circle cx="138" cy="105" r="180" fill={'url(#'+id+'h)'}/>
    <g transform={'rotate('+(-25+seed%43)+' 160 160)'}>
      <circle cx="160" cy="160" r="126" fill={a} opacity=".33" stroke="white" strokeWidth="2"/>
      {!small&&Array.from({length:18},(_,i)=><circle key={i} cx="160" cy="160" r={120-i*3.8} fill="none" stroke={i%3===0?c:'#fff'} opacity=".24" strokeWidth=".75"/>)}
      <path d="M160 160L260 84Q290 120 285 172Z M160 160L60 236Q30 200 35 148Z" fill="#fff" opacity=".32"/>
      <circle cx="160" cy="160" r="49" fill={c}/>
      <circle cx="160" cy="160" r="43" fill="none" stroke={a} opacity=".45"/>
      <circle cx="160" cy="160" r="9" fill={a}/>
    </g>
    {!small&&<><path d="M254 46l4 21 21 4-21 4-4 21-4-21-21-4 21-4ZM64 216l3 14 14 3-14 3-3 14-3-14-14-3 14-3Z" fill="white"/>
      <text x="160" y="302" textAnchor="middle" fontFamily="Georgia,serif" letterSpacing="5" fontWeight="bold" fontSize="11" fill="#fff">LISN</text></>}
  </svg>
  return <Artwork song={song} fallback={fallback} eager={!small} className={small?'thumb':'jacket'}/>
}
