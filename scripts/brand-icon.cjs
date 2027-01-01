// Draw the same five strokes as the LISN rail mark, without an external graphics dependency.
const {deflateSync}=require('node:zlib')
const fs=require('node:fs')
const path=require('node:path')
const dir=path.join(__dirname,'../build')
const write32=v=>{const b=Buffer.alloc(4);b.writeUInt32BE(v>>>0);return b}
function frame(name,data) {
  const block=Buffer.concat([Buffer.from(name),data])
  let check=-1
  for(const byte of block){
    check^=byte
    for(let i=0;i<8;i++)check=check&1 ? 0xedb88320^(check>>>1) : check>>>1
  }
  return Buffer.concat([write32(data.length),block,write32(~check)])
}
function draw(n) {
  const raw=Buffer.alloc((n*4+1)*n)
  for(let y=0;y<n;y++)for(let x=0;x<n;x++){
    const p=(n*4+1)*y+1+4*x, values=[0,0,0]
    let samples=0
    for(let j=0;j<4;j++)for(let i=0;i<4;i++){
      const X=(x+(i+.5)/4)/n*36,Y=(y+(j+.5)/4)/n*36
      const radius=Math.hypot(X-18,Y-18)
      if(radius>17.66)continue
      const black=radius>17.2||[2,6,9,6,2.8].some((h,k)=>Math.hypot(X-9-4.5*k,Math.max(0,Math.abs(Y-18)-h))<=1.32)
      const c=black?[35,26,19]:[255-12*Y/36,208-45*Y/36,143-54*Y/36]
      for(let k=0;k<3;k++)values[k]+=c[k]
      samples++
    }
    if(samples){
      for(let k=0;k<3;k++)raw[p+k]=Math.round(values[k]/samples)
      raw[p+3]=Math.round(255*samples/16)
    }
  }
  return Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),frame('IHDR',Buffer.concat([write32(n),write32(n),Buffer.from([8,6,0,0,0])])),
    frame('IDAT',deflateSync(raw,{level:9})),frame('IEND',Buffer.alloc(0))])
}
const sizes=[16,20,24,32,40,48,64,128,256], header=Buffer.alloc(6+sizes.length*16)
header.writeUInt16LE(1,2);header.writeUInt16LE(sizes.length,4)
let offset=header.length
const layers=sizes.map((n,i)=>{
  const data=draw(n),p=6+i*16
  header[p]=header[p+1]=n&255
  header.writeUInt16LE(1,p+4)
  header.writeUInt16LE(32,p+6)
  header.writeUInt32LE(data.length,p+8)
  header.writeUInt32LE(offset,p+12)
  offset+=data.length
  return data
})
fs.writeFileSync(path.join(dir,'icon.ico'),Buffer.concat([header,...layers]))
fs.writeFileSync(path.join(dir,'icon.png'),layers.at(-1))
