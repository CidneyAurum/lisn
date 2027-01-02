// Keep license texts with bundled dependencies, including tree-shaken ESM packages.
const fs = require('node:fs')
const path = require('node:path')
module.exports = function notices() {
  return {
    name:'lisn-bundled-notices',
    generateBundle(_options, bundle) {
      const modules=new Set()
      for(const item of Object.values(bundle))if(item.type==='chunk'){
        for(const id of Object.keys(item.modules))modules.add(id)
      }
      const owners=new Map()
      for(const id of modules){
        if(id.startsWith('\0')||!id.includes('node_modules'))continue
        let current=path.dirname(id.split('?')[0])
        while(current.includes('node_modules')){
          const file=path.join(current,'package.json')
          if(fs.existsSync(file)) {
            const data=JSON.parse(fs.readFileSync(file,'utf8'))
            if(data.name&&data.version){
              const ref=data.name+' '+data.version
              if(!owners.has(ref)){
                const docs=fs.readdirSync(current).filter(n=>/^(?:LICEN[CS]E|NOTICE|COPYING)(?:\..*)?$/i.test(n))
                  .filter(n=>fs.statSync(path.join(current,n)).isFile())
                const content=docs.map(n=>fs.readFileSync(path.join(current,n),'utf8')).join('\n')
                owners.set(ref,ref+'  '+String(data.license||'')+'\n'+content)
              }
              break
            }
          }
          const parent=path.dirname(current)
          if(parent===current)break
          current=parent
        }
      }
      if(owners.size)this.emitFile({type:'asset',fileName:'THIRD-PARTY-NOTICES.txt',
        source:Array.from(owners.keys()).sort().map(key=>owners.get(key)).join('\n\n')})
    }
  }
}
