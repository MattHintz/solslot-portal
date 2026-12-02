import { ComponentFixture, TestBed, fakeAsync, flushMicrotasks, tick } from '@angular/core/testing';
import { ActivatedRoute, Router, provideRouter } from '@angular/router';
import { AdminLoginComponent } from './admin-login.component';
import { AdminSessionService } from '../../../services/admin-session.service';
import { AdminBackendAuthService } from '../../../services/admin-backend-auth.service';
import { JourneyTelemetryService } from '../../../services/journey-telemetry.service';
import { EvmWalletService } from '../../../services/evm-wallet.service';

describe('Administrator browser wallet selection', () => {
  let fixture: ComponentFixture<AdminLoginComponent>;
  const account = '0x' + '12'.repeat(20);
  const metamask = { request: jasmine.createSpy('MetaMask') };
  const other = { request: jasmine.createSpy('Other') };
  const ethereum = Object.getOwnPropertyDescriptor(window, 'ethereum');
  const announce = (provider: unknown, name: string) => window.dispatchEvent(
    new CustomEvent('eip6963:announceProvider', { detail: { provider, info: {name} } })
  );
  const respond = () => { announce(other, 'Other wallet'); announce(metamask, 'MetaMask'); };
  function button(name: string): HTMLButtonElement {
    return Array.from<HTMLButtonElement>(fixture.nativeElement.querySelectorAll('button'))
      .find(el => el.textContent?.includes(name))!;
  }
  function expectReady() {
    fixture.detectChanges();
    expect(button('Continue securely')).toBeDefined();
    expect(TestBed.inject(EvmWalletService).address()?.toLowerCase()).toBe(account);
  }
  beforeEach(() => {
    other.request.calls.reset();
    metamask.request.calls.reset();
    other.request.and.returnValue(new Promise(() => {}));
    metamask.request.and.resolveTo([account]);
    Object.defineProperty(window, 'ethereum', { configurable: true, get: () => other });
    window.addEventListener('eip6963:requestProvider', respond);
    TestBed.configureTestingModule({ imports: [AdminLoginComponent], providers: [
      provideRouter([]),
      {provide: AdminSessionService, useValue: {isAuthenticated: () => false}},
      {provide: AdminBackendAuthService, useValue: {}},
      {provide: JourneyTelemetryService, useValue: {noteAssetFailure: () => {}}},
    ] });
    fixture = TestBed.createComponent(AdminLoginComponent);
    fixture.detectChanges();
  });
  afterEach(() => {
    fixture.destroy();
    window.removeEventListener('eip6963:requestProvider', respond);
    if (ethereum) Object.defineProperty(window, 'ethereum', ethereum);
    else Reflect.deleteProperty(window, 'ethereum');
  });

  it('returns an already signed-in administrator to the original committee review', () => {
    const route = TestBed.inject(ActivatedRoute);
    const session = TestBed.inject(AdminSessionService);
    const router = TestBed.inject(Router);
    const destination = '/committee#consent-title';
    route.snapshot.queryParams = {returnTo: destination};
    spyOn(session, 'isAuthenticated').and.returnValue(true);
    const navigate = spyOn(router, 'navigateByUrl').and.resolveTo(true);
    const returned = TestBed.createComponent(AdminLoginComponent);
    expect(navigate).toHaveBeenCalledOnceWith(destination);
    returned.destroy();
  });

  for(const prefix of ['admin-review-','holder-review-'])it('returns to the exact '+prefix+' fragment after wallet reconnection', async () => {
    const route=TestBed.inject(ActivatedRoute);
    const fragment=prefix+'0x'+'fb'.repeat(32);
    route.snapshot.queryParams={returnTo:'/committee',reauth:'1'};
    route.snapshot.fragment=fragment;
    const session=TestBed.inject(AdminSessionService) as any;
    spyOn(session,'isAuthenticated').and.returnValue(true);
    session.loginWithWallet=jasmine.createSpy().and.resolveTo();
    const backend=TestBed.inject(AdminBackendAuthService) as any;
    backend.requestChallenge=async()=>({typed_data:{},nonce:'synthetic',expires_at:Math.floor(Date.now()/1000)+120});
    backend.login=async()=>({authority_slot:1,expires_at:1234,jwt:'synthetic'});
    const evm=TestBed.inject(EvmWalletService);
    spyOn(evm,'signTypedData').and.resolveTo('0x11');spyOn(evm,'recoverCompressedPubkey').and.returnValue('0x02');
    const navigate=spyOn(TestBed.inject(Router),'navigateByUrl').and.resolveTo(true);
    const login=TestBed.createComponent(AdminLoginComponent);
    expect(navigate).not.toHaveBeenCalled();
    announce(metamask,'MetaMask');await login.componentInstance.connectInjected(login.componentInstance.browserWallets().find(w=>w.label==='MetaMask')!);
    await login.componentInstance.signIn();
    expect(session.loginWithWallet).toHaveBeenCalled();
    expect(navigate).toHaveBeenCalledOnceWith('/committee#'+fragment);
    login.destroy();
  });
  it('retires an expired request and ignores its wallet reply during the next request',fakeAsync(()=>{
    const ui=fixture.componentInstance;
    void ui.connectInjected(ui.browserWallets().find(w=>w.label==='MetaMask')!);flushMicrotasks();
    const end=Math.floor(Date.now()/1000)+4;
    const api=TestBed.inject(AdminBackendAuthService) as any;
    let counter=0;
    api.requestChallenge=async()=>({typed_data:{},nonce:'review-'+(++counter),expires_at:end+60*(counter-1)});
    api.login=jasmine.createSpy().and.resolveTo({authority_slot:0,expires_at:end+400,jwt:'for-tests'});
    const session=TestBed.inject(AdminSessionService) as any;session.loginWithWallet=jasmine.createSpy().and.resolveTo();
    spyOn(TestBed.inject(Router),'navigateByUrl').and.resolveTo(true);
    const evm=TestBed.inject(EvmWalletService);spyOn(evm,'recoverCompressedPubkey').and.returnValue('0x02');
    const replies:Array<(s:string)=>void>=[];
    spyOn(evm,'signTypedData').and.callFake(()=>new Promise(resolve=>replies.push(resolve)));
    void ui.signIn();flushMicrotasks();fixture.detectChanges();
    expect(ui.challengeExpiresAt()).toBe(end);expect(fixture.nativeElement.querySelector('time')).not.toBeNull();
    tick(4001);fixture.detectChanges();
    expect(ui.error()).toContain('login request expired');expect(ui.busy()).toBeFalse();expect(ui.challengeExpiresAt()).toBeNull();
    void ui.signIn();flushMicrotasks();replies[0]('0x11');flushMicrotasks();
    expect(api.login).not.toHaveBeenCalled();expect(ui.busy()).toBeTrue();
    replies[1]('0x22');flushMicrotasks();
    expect(api.login).toHaveBeenCalledOnceWith(account,'review-2','0x22');expect(session.loginWithWallet).toHaveBeenCalledTimes(1);
  }));
  it('checks wall-clock expiry when a suspended tab receives a late reply before its timer',fakeAsync(()=>{
    const ui=fixture.componentInstance;
    void ui.connectInjected(ui.browserWallets().find(w=>w.label==='MetaMask')!);flushMicrotasks();
    const now=Date.now(),end=Math.floor(now/1000)+10;
    const stamp=spyOn(Date,'now').and.returnValue(now);
    const api=TestBed.inject(AdminBackendAuthService) as any;
    api.requestChallenge=async()=>({expires_at:end,typed_data:{},nonce:'backgrounded'});api.login=jasmine.createSpy();
    let received!:(s:string)=>void;
    spyOn(TestBed.inject(EvmWalletService),'signTypedData').and.callFake(()=>new Promise(resolve=>received=resolve));
    void ui.signIn();flushMicrotasks();stamp.and.returnValue(end*1000);received('0x11');flushMicrotasks();
    expect(api.login).not.toHaveBeenCalled();expect(ui.busy()).toBeFalse();expect(ui.error()).toContain('expired');
  }));
  it('keeps a server-expired challenge out of the wallet',fakeAsync(()=>{
    const ui=fixture.componentInstance;
    void ui.connectInjected(ui.browserWallets().find(w=>w.label==='MetaMask')!);flushMicrotasks();
    (TestBed.inject(AdminBackendAuthService) as any).requestChallenge=async()=>({expires_at:Math.floor(Date.now()/1000)-1,typed_data:{},nonce:'stale'});
    const sign=spyOn(TestBed.inject(EvmWalletService),'signTypedData');
    void ui.signIn();flushMicrotasks();expect(sign).not.toHaveBeenCalled();expect(ui.busy()).toBeFalse();expect(ui.error()).toContain('expired');
  }));
  it('uses the selected extension when another provider owns the read-only default', async () => {
    announce(metamask, 'MetaMask');
    announce({request: () => Promise.resolve([])}, 'Late wallet');
    fixture.detectChanges();
    expect(button('Late wallet')).toBeDefined();
    expect(fixture.componentInstance.browserWallets().length).toBe(3);
    button('MetaMask').click();
    await fixture.whenStable();
    expectReady();
    expect(metamask.request).toHaveBeenCalledOnceWith({method: 'eth_requestAccounts'});
    expect(other.request).not.toHaveBeenCalled();
  });

  it('ignores a late reply after the buyer picks another extension', fakeAsync(() => {
    let reply!: (accounts: string[]) => void;
    other.request.and.returnValue(new Promise(resolve => { reply = resolve; }));
    button('Other wallet').click();
    fixture.detectChanges();
    button('Choose another wallet').click();
    fixture.detectChanges();
    button('MetaMask').click();
    flushMicrotasks();
    reply(['0x' + '34'.repeat(20)]);
    flushMicrotasks();
    expectReady();
  }));

  it('restores the picker after a silent request and clears its waiting message', fakeAsync(() => {
    button('Other wallet').click();
    tick(45_001);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('[role=alert]').textContent).toContain('did not respond');
    expect(fixture.nativeElement.querySelector('[role=status]')).toBeNull();
    expect(button('MetaMask').disabled).toBeFalse();
  }));

  it('identifies a disconnected provider without blaming administrator enrollment', async () => {
    metamask.request.and.rejectWith({code: 4900});
    button('MetaMask').click();
    await fixture.whenStable();
    fixture.detectChanges();
    const alert = fixture.nativeElement.querySelector('[role=alert]').textContent;
    expect(alert).toContain('MetaMask disconnected');
    expect(alert).not.toContain('enrolled');
  });
});
