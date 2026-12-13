import {TestBed} from '@angular/core/testing';
import {LaunchReadiness, checkoutObservation} from './launch-readiness.component';
import {ProjectCommunity} from './project-community.component';

describe('Property launch readiness', () => {
  const id = '1212-sunnymeade';
  const now = Date.now();
  function report() {
    return {schema: 1, network: 'mainnet', collection: id, phase: 'post-genesis',
      checkedAt: new Date(now).toISOString(),
      rails: Object.fromEntries(['card','ach','base','ethereum','chia'].map(k =>
        [k, {state: 'closed', reason: 'awaiting_verified_inventory'}]))};
  }
  it('recognizes the five-method production closure and expires at twenty minutes', () => {
    expect(checkoutObservation(report(), now)?.time).toBe(now);
    expect(checkoutObservation(report(), now + 1200000)).toBeNull();
    expect(checkoutObservation(report(), now - 30001)).toBeNull();
  });
  it('rejects unrelated, incomplete, inconsistent and future contracts', () => {
    for (const override of [{schema: 2}, {network: 'testnet11'}, {collection:'other'}, {phase:'pre-genesis'},
        {rails:null}, {checkedAt:'bad'}, {rails:{...report().rails, extra:{}}}]) {
      expect(checkoutObservation({...report(), ...override}, now)).toBeNull();
    }
    for (const key of Object.keys(report().rails)) {
      const bad = report();
      bad.rails[key].state='open';
      expect(checkoutObservation(bad, now)).toBeNull();
      delete bad.rails[key];
      expect(checkoutObservation(bad, now)).toBeNull();
    }
  });
  const response = () => new Response(JSON.stringify(report()), {headers:{'Content-Type':'application/json'}});
  it('uses no admin credentials, clears a previous result on failure and cancels on exit', async () => {
    const get = spyOn(window,'fetch').and.resolveTo(response());
    const c = TestBed.runInInjectionContext(() => new LaunchReadiness());
    await c.refresh();
    expect(c.observation).toBeTruthy();
    expect(get).toHaveBeenCalledWith('/checkout/mainnet/availability.json',jasmine.objectContaining({
      method:'GET', credentials:'omit', cache:'no-store', redirect:'error', mode:'same-origin'
    }));
    get.and.resolveTo(new Response('<html>Login</html>'));
    await c.refresh();
    expect(c.observation).toBeNull();
    get.and.resolveTo(response());
    const pending = c.refresh();
    c.ngOnDestroy();
    await pending;
    expect(c.observation).toBeNull();
    expect(get.calls.mostRecent().args[1]?.signal?.aborted).toBeTrue();
  });
  it('loads only on demand, keeps edits safe and never shares status across listings', async () => {
    const f = TestBed.createComponent(ProjectCommunity);
    const get = spyOn(window,'fetch').and.callFake(async () => response());
    const c = f.componentInstance;
    c.request = async project => project ? {project, revision:1, posts:[], entries:[]} :
      {projects:[{id,name:'Sunnymeade'},{id:'birch',name:'Birch'}]};
    f.detectChanges(); await f.whenStable(); f.detectChanges();
    const button = () => f.nativeElement.querySelector('nav button:last-child') as HTMLButtonElement;
    expect(get).not.toHaveBeenCalled();
    c.entry.title='Draft'; f.detectChanges();
    expect(button().disabled).toBeTrue();
    c.cancel(); f.detectChanges();
    button().click(); f.detectChanges(); await f.whenStable(); f.detectChanges();
    expect(f.nativeElement.textContent).toContain('Purchases closed');
    expect(f.nativeElement.querySelectorAll('solslot-launch-readiness .row').length).toBe(5);
    await c.load(null,'birch'); f.detectChanges();
    expect(c.tab).toBe('updates');
    button().click(); f.detectChanges();
    expect(f.nativeElement.textContent).toContain('No checkout status');
    expect(get).toHaveBeenCalledTimes(1);
    f.destroy();
  });
});
