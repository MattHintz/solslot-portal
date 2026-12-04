// Only a separately selected mainnet service may advertise the official enrollment desk.
export const CHAIN = 'ccd5bb71183532bff220ba46c268991a3ff07eb358e8255a65c30a2dce0e5fbb';
export const STATUS = '/genesis-admin/mainnet/status.json';
export function enrollmentState(s) {
  if (s?.schema !== 'solslot.mainnet-genesis-entry.v1' || s.network !== 'mainnet' || s.genesisChallenge !== CHAIN || s.testnetFallback !== false) return 'unavailable';
  if (s.phase === 'pre-genesis' && s.enrollmentEnabled === false) return 'preparing';
  if (s.phase === 'enrollment' && s.enrollmentEnabled === true && s.signingPurpose === 'founder-enrollment-only' && /^0x[0-9a-f]{64}$/.test(s.generationId) && !/^0x0+$/.test(s.generationId) && /^[0-9a-f]{64}$/.test(s.reviewedReleaseHash) && !/^0+$/.test(s.reviewedReleaseHash) && s.deskPath === '/genesis-admin/mainnet/desk/') return 'open';
  return 'unavailable';
}
const copy = {
  preparing:['Administrator sign-up hasn’t opened yet.','The mainnet enrollment service is being prepared. No wallet signature is needed yet.'],
  unavailable:['We couldn’t verify mainnet enrollment.','Try again here before opening your wallet. Your saved progress is unchanged.'],
  open:['Administrator enrollment is open.','Use your private owner link or invitation in the mainnet desk. Enrolling does not issue SGT.']
};
export function start(doc, fetcher) {
  const el=id=>doc.getElementById(id); let busy=false;
  async function refresh(){
    if(busy)return; busy=true;el('again').disabled=true;el('desk').hidden=true;
    let state='unavailable';const controller=new AbortController(), timer=setTimeout(()=>controller.abort(),8000);
    try{
      const r=await fetcher(STATUS,{method:'GET',credentials:'same-origin',referrerPolicy:'no-referrer',cache:'no-store',redirect:'error',signal:controller.signal});
      if(r.ok && r.headers.get('content-type')?.split(';')[0]?.trim()==='application/json')state=enrollmentState(await r.json());
    }catch{}finally{clearTimeout(timer);busy=false;el('again').disabled=false;el('again').hidden=false;}
    [el('state').textContent,el('message').textContent]=copy[state];el('desk').hidden=state!=='open';
  }
  el('again').addEventListener('click',refresh); return refresh();
}
if(typeof document!=='undefined')void start(document,window.fetch.bind(window));
