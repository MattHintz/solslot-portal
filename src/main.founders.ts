import { provideHttpClient, withFetch } from '@angular/common/http';
import { provideRouter } from '@angular/router';
import { bootstrapApplication } from '@angular/platform-browser';
import { FounderDesk } from './founder-desk.component';
import { founderDeskRoutes } from './founder-desk.routes';
import { operationalPins } from './confirmed-admin.component';
import { pins } from './environments/founder-build-pins';
import { DESK_COMMUNITY_ENABLED, isPropertyDesk } from './project-community.component';
import { environment } from './environments/environment';
const valid = (s:string) => /^0x[0-9a-f]{64}$/.test(s) && !/^0x0+$/.test(s);
if (environment.chiaNetwork === 'mainnet' && !environment.protocolWritesEnabled &&
    [1,8453].includes(environment.eip712ChainId) && valid(environment.founderEnrollment.release) &&
    valid(environment.founderEnrollment.ceremony)) {
  const valuation = (pins as {valuation?: {proposalId?: string; requestDigest?: string}}).valuation;
  bootstrapApplication(FounderDesk, {providers:[
    provideRouter(founderDeskRoutes), provideHttpClient(withFetch()),
    {provide: DESK_COMMUNITY_ENABLED, useValue: (navigationOnly = false) => environment.faucetApi === '/genesis-admin/mainnet/api'
      && !!operationalPins() && isPropertyDesk(navigationOnly
        ? {origin: location.origin, pathname: location.pathname, hash: '#properties'} : location, valuation)},
  ]})
    .catch(()=>{document.body.textContent='Mainnet enrollment could not load. No wallet request was sent.';});
}
