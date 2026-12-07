import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { FounderRecovery } from './founder-recovery.component';
import { environment } from './environments/environment';
import { createAdminRecoveryDrillPackage } from './app/services/admin-recovery-handoff';
import { NATIVE_RECOVERY_DRILL } from './app/services/recovery-drill-native.fixture';

describe('Founder recovery after sign-in', () => {
  const challenge = NATIVE_RECOVERY_DRILL.challenge;
  const packet = JSON.stringify(createAdminRecoveryDrillPackage(challenge));
  const ceremony = environment.founderEnrollment.ceremony;
  const wallet = String(challenge.evmTypedData.message['dailyWallet']);
  const key = ['founder-recovery', challenge.evmTypedData.message['ceremonyId'], 1, wallet].join('.');
  beforeEach(() => {
    environment.founderEnrollment.ceremony = String(challenge.evmTypedData.message['ceremonyId']);
    TestBed.configureTestingModule({imports: [FounderRecovery], providers: [provideHttpClient(), provideHttpClientTesting()]});
  });
  afterEach(() => {
    environment.founderEnrollment.ceremony = ceremony;
    sessionStorage.removeItem(key);
    TestBed.inject(HttpTestingController).verify();
  });
  function open(slot = 1) {
    const f = TestBed.createComponent(FounderRecovery);
    f.componentRef.setInput('wallet', wallet);
    f.componentRef.setInput('slot', slot);
    return f;
  }
  it('restores the prepared package after a new login and clears it when the server confirms completion', async () => {
    const first = open();
    first.componentInstance.resumePackage(packet);
    expect(sessionStorage.getItem(key)).toBe(packet);
    first.destroy();
    const c = open().componentInstance;
    const http = TestBed.inject(HttpTestingController);
    const init = c.ngOnInit();
    http.expectOne(r => r.url.endsWith('/status')).flush({complete:false, completedFounders:0});
    await init;
    expect(c.packageText()).toBe(packet);
    const check = c.refresh();
    http.expectOne(r => r.url.endsWith('/status')).flush({complete:true, completedFounders:1});
    await check;
    expect(sessionStorage.getItem(key)).toBeNull();
  });
  it('rejects another seat’s package', () => {
    const c = open(2).componentInstance;
    c.resumePackage(packet);
    expect(c.packageText()).toBe('');
    expect(c.error()).toContain('another founder');
  });
  it('offers the same offline words after expiry', () => {
    spyOn(Date, 'now').and.returnValue(challenge.expiresAt * 1000);
    const c = open().componentInstance;
    c.resumePackage(packet);
    expect(c.reuseWords).toBeTrue();
    expect(c.packageText()).toBe('');
  });
  it('offers sign-in after an expired login', async () => {
    const c = open().componentInstance;
    const init = c.ngOnInit();
    TestBed.inject(HttpTestingController).expectOne(r => r.url.endsWith('/status')).flush({}, {status:401,statusText:'Unauthorized'});
    await init;
    expect(c.loginRequired()).toBeTrue();
  });
});
