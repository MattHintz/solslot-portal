import {TestBed} from '@angular/core/testing';
import {provideHttpClient} from '@angular/common/http';
import {provideRouter} from '@angular/router';
import {FounderDesk} from './founder-desk.component';
import {AdminLaunchService} from './app/services/admin-launch.service';
import {MainnetBaseWalletConnect} from './app/services/mainnet-base-walletconnect.service';
import {EvmWalletService} from './app/services/evm-wallet.service';

describe('First mainnet founder invitation',()=>{
  const owner='0x'+'12'.repeat(20);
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
