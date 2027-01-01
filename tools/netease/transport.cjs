const { AsyncLocalStorage } = require('node:async_hooks')
const scope = new AsyncLocalStorage()

// This adapter handles only the API's JSON traffic. Media downloads use separate
// permissions and never receive the account cookie.
async function axios(settings) {
  const request = scope.getStore()
  const u = new URL(settings.url)
  if (!['https://music.163.com','https://interface.music.163.com'].includes(u.origin) ||
      u.username || u.password || settings.method !== 'POST') throw Error('Invalid service endpoint')
  const signal = request.signal ? AbortSignal.any([request.signal, AbortSignal.timeout(10000)]) : AbortSignal.timeout(10000)
  const headers = { ...settings.headers, 'Content-Type':'application/x-www-form-urlencoded' }
  // For a user-authorized website connection, use only the existing site
  // partition. The application never reads the browser's cookie jar.
  if (request.website) {
    if (!request.webFetch) throw Error('No web transport')
    for (const key of Object.keys(headers)) {
      if (/^(cookie|cookie2|authorization|user-agent|referer)$/i.test(key)) delete headers[key]
    }
  }
  const send=request.website ? request.webFetch : globalThis.fetch
  const response=await send(u.href,{method:'POST',headers,body:settings.data,signal,redirect:'error',
    credentials:request.website?'include':'omit',cache:'no-store'})
  if (response.status!==200) return {status:response.status, data:{code:response.status}, headers:{}}
  if (!response.body || Number(response.headers.get('content-length')||0)>8*1024*1024) throw Error('Invalid API response')
  const input = response.body.getReader()
  const buffers=[]
  let size=0
  try {
    for(;;) {
      const frame=await input.read()
      if(frame.done)break
      size+=frame.value.byteLength
      if(size>8*1024*1024)throw Error('Response too large')
      buffers.push(frame.value)
    }
  } finally { await input.cancel().catch(()=>{}) }
  const bytes=Buffer.concat(buffers)
  const data=settings.responseType==='arraybuffer' ? bytes : JSON.parse(bytes.toString('utf8'))
  return {status:response.status, data, headers:{'set-cookie':request.website ? [] : response.headers.getSetCookie()}}
}
module.exports={axios,scope}
