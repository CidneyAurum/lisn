// Keep the user-selected original. This command verifies the files instead of regenerating them.
const fs=require('node:fs')
const path=require('node:path')
const {createHash}=require('node:crypto')
const known={ico:'3a988e42aaad7d1d2e26113822a946403f8423540549e9d88440f8401df04530',png:'7e41906f0579963da777b7bc7dcbe803bb65874cd4b432658a30b80fabf97c0a'}
for(const [ext,digest] of Object.entries(known)){
  const file=path.join(__dirname,'..','build','icon.'+ext)
  const sha=createHash('sha256').update(fs.readFileSync(file)).digest('hex')
  if(sha!==digest)throw Error('图标不一致，请检查 v0.1.12 的 build/icon.'+ext)
  console.log('PASS 原版图标 '+ext.toUpperCase()+' '+sha)
}
