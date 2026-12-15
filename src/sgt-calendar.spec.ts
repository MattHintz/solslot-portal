import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { ConfirmedAdmin } from './confirmed-admin.component';
import sample from './sunnymeade-test-publication.json';

describe('Signed-in SGT agenda',()=>{
  for(const which of ['Admin','Committee','Guest','Properties']) it('respects '+which+' access and never requests a vote',async()=>{
    await TestBed.configureTestingModule({imports:[ConfirmedAdmin],providers:[provideHttpClient()]}).compileComponents();
    const f=TestBed.createComponent(ConfirmedAdmin), c=f.componentInstance;
    f.componentRef.setInput('holderDesk',which==='Committee');
    f.componentRef.setInput('propertiesDesk',which==='Properties');
    spyOn(c,'config').and.returnValue(sample.pins);
    Object.assign(c,{editionPin:undefined,valuation:{requestDigest:'test-only'}});
    const request=spyOn(window,'fetch').and.rejectWith(new Error('No external request allowed'));
    if(which!=='Guest')c.seat.set(1);
    f.detectChanges();
    const el=f.nativeElement as HTMLElement;
    const box=el.querySelector<HTMLDetailsElement>('details.sgt-agenda');
    if(which==='Admin'||which==='Committee'){
      expect(box).toBeTruthy();
      box!.querySelector('summary')!.click();
      expect(box!.open).toBeTrue();
      expect(box!.querySelectorAll('li').length).toBe(7);
      expect(box!.textContent).toContain('SGT reserve grant');
      expect(box!.textContent).not.toMatch(/0x[a-f0-9]{64}/i);
      expect(box!.querySelector('button,input,form,a')).toBeNull();
      for(const width of [320,390,720,1100]){
        el.style.display='block';el.style.width=width+'px';
        expect(box!.scrollWidth).toBeLessThanOrEqual(box!.clientWidth+1);
      }
    }else expect(box).toBeNull();
    expect(request).not.toHaveBeenCalled();
    f.destroy();
  });
});
