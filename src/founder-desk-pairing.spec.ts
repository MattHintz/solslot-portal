import {TestBed} from '@angular/core/testing';
import {provideHttpClient} from '@angular/common/http';
import {provideRouter} from '@angular/router';
import {FounderDesk} from './founder-desk.component';
import {AdminLaunchService} from './app/services/admin-launch.service';
import {MainnetBaseWalletConnect} from './app/services/mainnet-base-walletconnect.service';
import {EvmWalletService} from './app/services/evm-wallet.service';

describe('First mainnet founder invitation',()=>{
  const owner='0x'+'12'.repeat(20);
  for(const reason of ['local expiry','server 401','late 401','temporary outage'])it('handles a receiving-vault review with '+reason,async()=>{
    const launch={founderAllocation:jasmine.createSpy()};
    TestBed.configureTestingModule({imports:[FounderDesk],providers:[provideHttpClient(),provideRouter([]),{provide:AdminLaunchService,useValue:launch}]});
    const f=TestBed.createComponent(FounderDesk),c=f.componentInstance;
    spyOn(c,'ready').and.returnValue(true);
    const row={session:{wallet:owner,slot:1,expiresAt:reason==='local expiry'?1:Math.floor(Date.now()/1000)+600}};
    c.workspace.set(row as any);
    launch.founderAllocation.and.callFake(async()=>{
      if(reason==='late 401')c.workspace.set({session:{...row.session,slot:2}} as any);
      throw {status:reason==='temporary outage'?503:401};
    });
    await c.reviewAllocation();
    if(reason==='local expiry')expect(launch.founderAllocation).not.toHaveBeenCalled();
    if(reason==='late 401'){expect(c.workspace()?.session.slot).toBe(2);expect(c.error()).toBeNull();}
    else if(reason==='temporary outage'){expect(c.workspace()).toBe(row as any);expect(c.error()).toContain('Try checking again');}
    else {expect(c.workspace()).toBeNull();expect(c.error()).toContain('Sign in again');}
    expect(c.receipt()).toBeNull();expect(c.allocationBusy()).toBeFalse();f.destroy();
  });
  it('keeps the original link usable after cancelled pairing and connects once before its single claim',async()=>{
    const calls:string[]=[];
    const remote={connect:jasmine.createSpy().and.callFake(async()=>{calls.push('connect');throw new Error('Wrong network');}),reset(){}};
    const launch={claimOwner:async()=>{calls.push('claim');return {ownerEnrollmentToken:'new-invitation'};},
      prepareInvitation:async()=>{calls.push('prepare');throw new Error('stop after verified claim');}};
    TestBed.configureTestingModule({imports:[FounderDesk],providers:[provideHttpClient(),provideRouter([]),{provide:MainnetBaseWalletConnect,useValue:remote},
       {provide:EvmWalletService,useValue:{connectMainnetPairedProvider:async()=>owner}},{provide:AdminLaunchService,useValue:launch}]});
    const open=()=>{const f=TestBed.createComponent(FounderDesk),c=f.componentInstance;
      spyOn(c,'ready').and.returnValue(true);c.ownerToken.set('original-invitation');c.ownerName='Founder';return f;};
    const first=open();await first.componentInstance.useBaseRemote();
    expect(calls).toEqual(['connect']);expect(first.componentInstance.ownerToken()).toBe('original-invitation');first.destroy();
    // A fresh desk opened from the same original link.
    const second=open();remote.connect.and.callFake(async()=>{calls.push('connect');return {} as any;});
    await second.componentInstance.useBaseRemote();
    expect(calls).toEqual(['connect','connect','claim','prepare']);expect(second.componentInstance.ownerToken()).toBeNull();
    expect(second.componentInstance.enrollmentToken()).toBe('new-invitation');second.destroy();
  });
});
