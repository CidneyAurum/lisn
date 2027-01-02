/** Some compositors throttle RAF to 1 Hz on covered or transparent windows.
 * Only one callback can win. Time still comes from the real audio element. */
export function visualClock(){
  let frame=0, timer=0, pending=false
  function cancel(){
    if(frame)cancelAnimationFrame(frame)
    if(timer)window.clearTimeout(timer)
    frame=timer=0;pending=false
  }
  function next(draw:()=>void){
    if(pending)return
    pending=true
    const deliver=()=>{
      if(!pending)return
      cancel()
      draw()
    }
    frame=window.requestAnimationFrame(deliver)
    timer=window.setTimeout(deliver,48)
  }
  return {next,cancel}
}
