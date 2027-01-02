/** Windows 桌面协议。只接受十进制曲目编号，绝不接受来自渲染层的协议、路径或命令。 */
export function cloudMusicLink(id:unknown):string {
  if(typeof id!=='string' || !/^[1-9]\d{0,18}$/.test(id))throw new Error('无效的网易云曲目编号')
  const request={type:'song',id,cmd:'play',channel:'webset'}
  return 'orpheus://'+Buffer.from(JSON.stringify(request),'utf8').toString('base64')
}
