import { provideHttpClient, withFetch } from '@angular/common/http';
import { provideRouter } from '@angular/router';
import { bootstrapApplication } from '@angular/platform-browser';
import { FounderDesk } from './founder-desk.component';
import { environment } from './environments/environment';
const valid = (s:string) => /^0x[0-9a-f]{64}$/.test(s) && !/^0x0+$/.test(s);
if (environment.chiaNetwork === 'mainnet' && !environment.protocolWritesEnabled &&
    [1,8453].includes(environment.eip712ChainId) && valid(environment.founderEnrollment.release) &&
    valid(environment.founderEnrollment.ceremony)) {
  bootstrapApplication(FounderDesk, {providers:[provideRouter([]),provideHttpClient(withFetch())]})
    .catch(()=>{document.body.textContent='Mainnet enrollment could not load. No wallet request was sent.';});
}
