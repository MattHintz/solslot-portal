import {DestroyRef, inject, NgZone, signal} from '@angular/core';

// Display only. Every action must also check the current wall clock synchronously.
export function voteClock() {
  const zone = inject(NgZone), destroy = inject(DestroyRef);
  const tick = signal(Math.floor(Date.now()/1000));
  const update = () => tick.set(Math.floor(Date.now()/1000));
  zone.runOutsideAngular(() => {
    const timer = window.setInterval(() => { if (!document.hidden) update(); },1000);
    document.addEventListener('visibilitychange',update);
    destroy.onDestroy(() => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange',update);
    });
  });
  return tick.asReadonly();
}

const central = new Intl.DateTimeFormat('en-US',{
  timeZone:'America/Chicago', month:'short', day:'numeric', hour:'numeric',
  minute:'2-digit', second:'2-digit', timeZoneName:'short',
});
export const centralTime=(at:number)=>central.format(at*1000);
export function remaining(seconds:number) {
  if(seconds<=0)return 'Deadline reached';
  if(seconds<60)return seconds+'s left';
  const hours=Math.floor(seconds/3600),minutes=Math.floor(seconds/60)%60;
  return (hours?hours+'h ':'')+minutes+'m left';
}
