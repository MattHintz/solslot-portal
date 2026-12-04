import { Component, DestroyRef, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { provideHttpClient, withFetch } from '@angular/common/http';
import { provideRouter } from '@angular/router';
import { bootstrapApplication } from '@angular/platform-browser';
import { GenesisComponent } from './app/pages/admin/genesis/genesis.component';
import { BrowserWallet, watchBrowserWallets } from './app/services/browser-wallets';
import { AdminStatusRefresh } from './app/services/admin-status-refresh.service';
import { environment } from './environments/environment';

@Component({
  selector: 'solslot-founders', standalone: true, imports: [FormsModule], providers: [AdminStatusRefresh],
  templateUrl: './founders.html', styleUrl: './app/pages/admin/genesis/genesis.component.scss'
})
class FounderDesk extends GenesisComponent {
  readonly wallets = signal<BrowserWallet[]>([]);
  private selected?: BrowserWallet;
  constructor() {
    super();
    inject(DestroyRef).onDestroy(watchBrowserWallets(values=>this.wallets.set(values)));
  }
  ready() { return this.publicStatus()?.enabled && this.publicStatus()?.network === 'mainnet'; }
  async useWallet(w:BrowserWallet) {
    if (!this.ready() || this.pending() || !this.wallets().includes(w)) return;
    this.selected = w;
    try {
      if (this.ownerToken()) await this.claimOwner('injected');
      else if(this.enrollmentToken()) await this.acceptInvite('injected');
      else await this.signIn('injected');
    } finally {this.selected=undefined;}
  }
  protected override async connect(): Promise<string> {
    if (!this.ready() || !this.selected) throw new Error('Choose your administrator wallet.');
    return this.wallet.connectInjected(this.selected.provider);
  }
}
const valid = (s:string) => /^0x[0-9a-f]{64}$/.test(s) && !/^0x0+$/.test(s);
if (environment.chiaNetwork === 'mainnet' && !environment.protocolWritesEnabled &&
    [1,8453].includes(environment.eip712ChainId) && valid(environment.founderEnrollment.release) &&
    valid(environment.founderEnrollment.ceremony)) {
  bootstrapApplication(FounderDesk, {providers:[provideRouter([]),provideHttpClient(withFetch())]})
    .catch(()=>{document.body.textContent='Mainnet enrollment could not load. No wallet request was sent.';});
}
