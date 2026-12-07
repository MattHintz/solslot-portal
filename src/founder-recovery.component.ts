import { HttpClient } from '@angular/common/http';
import { Component, DestroyRef, inject, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { firstValueFrom } from 'rxjs';
import { RecoveryDrillChallenge } from './app/services/admin-security.service';
import { AdminRecoveryKitService } from './app/services/admin-recovery-kit.service';
import {
  createAdminRecoveryDrillPackage, createAdminRecoveryDrillResult,
  parseAdminRecoveryDrillPackage, parseAdminRecoveryDrillResult, validateRecoveryDrill,
} from './app/services/admin-recovery-handoff';
import { initializeVerifiedChiaRuntime, verifiedChiaRuntime } from './app/utils/verified-chia-runtime';
import { environment } from './environments/environment';

interface FounderRecoveryStatus {
  complete: boolean;
  completedFounders: number;
}

@Component({
  selector: 'solslot-founder-recovery',
  standalone: true,
  imports: [FormsModule],
  templateUrl: './founder-recovery.html',
  providers: [AdminRecoveryKitService],
  styles: [`
    label {display: block; margin-block: .75rem;}
    textarea, input[type="password"] {display: block; box-sizing: border-box; width: 100%; font: inherit;}
    .recovery-words {padding: .75rem; border: 1px solid currentColor; overflow-wrap: anywhere;}
    button {margin: .35rem .5rem .35rem 0;}
  `],
})
export class FounderRecovery {
  readonly wallet = input('');
  readonly slot = input(0);
  readonly close = output<void>();
  readonly signIn = output<void>();
  readonly loginRequired = signal(false);
  reuseWords = false;
  readonly deadline = signal('');

  private get checkpointKey() {
    return ['founder-recovery', environment.founderEnrollment.ceremony, this.slot(), this.wallet().toLowerCase()].join('.');
  }

  async ngOnInit() {
    if (!this.wallet()) return;
    await this.refresh();
    if (this.status()?.complete || this.loginRequired() || this.disposed) return;
    let saved: string | null = null;
    try { saved = sessionStorage.getItem(this.checkpointKey); } catch {}
    if (saved) this.resumePackage(saved);
  }

  resumePackage(value: string) {
    try {
      const { challenge } = parseAdminRecoveryDrillPackage(value);
      this.useChallenge(challenge);
      this.error.set('');
    } catch (error) {
      this.error.set(error instanceof Error ? error.message : 'Check the recovery test package.');
    }
  }

  private useChallenge(challenge: RecoveryDrillChallenge) {
    this.validateChallenge(challenge);
    if (challenge.evmTypedData.message['dailyWallet'] !== this.wallet().toLowerCase()
        || challenge.evmTypedData.message['slot'] !== this.slot() - 1) {
      throw new Error('This package belongs to another founder. Sign in with the wallet that prepared it.');
    }
    if (challenge.expiresAt <= Date.now() / 1000) {
      this.reuseWords = true;
      throw new Error('This test expired. Use your existing Solslot recovery words to prepare a fresh second-device check.');
    }
    this.challenge = challenge;
    this.deadline.set(new Date(challenge.expiresAt * 1000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }));
    this.packageText.set(JSON.stringify(createAdminRecoveryDrillPackage(challenge)));
    // Only the public challenge can survive a reload. Words and signatures stay out of storage.
    try { sessionStorage.setItem(this.checkpointKey, this.packageText()); } catch {}
  }

  private forgetCheckpoint() {
    try { sessionStorage.removeItem(this.checkpointKey); } catch {}
  }
  private readonly http = inject(HttpClient);
  private readonly kit = inject(AdminRecoveryKitService);
  private readonly base = environment.faucetApi + '/admin/launch/recovery';
  private challenge?: RecoveryDrillChallenge;
  private disposed = false;
  readonly busy = signal(false);
  readonly error = signal('');
  readonly status = signal<FounderRecoveryStatus | null>(null);
  readonly phrase = signal('');
  readonly packageText = signal('');
  readonly proofText = signal('');
  confirmation = '';
  offlineCopy = false;
  secondCopy = '';
  incomingPackage = '';
  incomingProof = '';

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      this.disposed = true;
      this.clearSecrets();
    });
  }

  async refresh() {
    await this.run(async () => {
      this.status.set(await firstValueFrom(this.http.get<FounderRecoveryStatus>(this.base + '/status')));
      if (this.status()?.complete) this.forgetCheckpoint();
    });
  }

  async makeKit() {
    await this.run(async () => {
      const status = await firstValueFrom(this.http.get<FounderRecoveryStatus>(this.base + '/status'));
      this.status.set(status);
      if (status.complete) return;
      await this.loadRuntime();
      const kit = this.kit.create();
      this.phrase.set(kit.mnemonic);
    });
  }

  async makeChallenge() {
    await this.run(async () => {
      if (this.reuseWords) {
        if (!this.offlineCopy) throw new Error('Confirm that you have an offline copy.');
        await this.loadRuntime();
        this.kit.unlock(this.confirmation);
      } else if (!this.phrase() || !this.offlineCopy || normalize(this.confirmation) !== this.phrase()) {
        throw new Error('Copy the recovery words offline, then re-enter them to verify your copy.');
      }
      const recoveryBlsPubkey = this.kit.recoveryBlsPubkey();
      const evmGuardian = this.kit.evmGuardianAddress();
      const challenge = await firstValueFrom(this.http.post<RecoveryDrillChallenge>(this.base + '/drill', {
        evmGuardian, recoveryBlsPubkey,
      }));
      this.validateChallenge(challenge, recoveryBlsPubkey ?? undefined);
      this.useChallenge(challenge);
      this.clearSecrets();
    });
  }

  async verifyOnSecondDevice() {
    await this.run(async () => {
      const { challenge } = parseAdminRecoveryDrillPackage(this.incomingPackage);
      this.validateChallenge(challenge);
      if (challenge.expiresAt <= Date.now() / 1000) {
        this.clearSecrets();
        throw new Error('This test expired. On the founder desk, prepare a new check with the same offline words.');
      }
      await this.loadRuntime();
      try {
        this.kit.unlock(this.secondCopy);
        const result = await this.kit.signDrill(challenge);
        this.proofText.set(JSON.stringify(createAdminRecoveryDrillResult(challenge.challengeId, result)));
      } finally {
        this.clearSecrets();
      }
    });
  }

  async complete() {
    await this.run(async () => {
      if (!this.challenge) throw new Error('Prepare a recovery test before saving its proof.');
      if (this.challenge.expiresAt <= Date.now() / 1000) {
        this.packageText.set('');
        this.challenge = undefined;
        this.incomingProof = '';
        this.reuseWords = true;
        throw new Error('The verification time ended. Prepare a fresh check with the same Solslot recovery words.');
      }
      const proof = parseAdminRecoveryDrillResult(this.incomingProof, this.challenge.challengeId);
      const status = await firstValueFrom(this.http.post<FounderRecoveryStatus>(this.base + '/complete', {
        ...proof, offlineCopyConfirmed: true, secondDeviceConfirmed: true,
        backup: { status: 'NOT_CONFIGURED' },
      }));
      this.status.set(status);
      this.forgetCheckpoint();
      this.incomingProof = '';
      this.packageText.set('');
      this.challenge = undefined;
    });
  }

  async copy(value: string) {
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      this.error.set('Select the text in the field and copy it.');
    }
  }

  private validateChallenge(challenge: RecoveryDrillChallenge, key?: string) {
    validateRecoveryDrill(challenge, key);
    if (challenge.evmTypedData.domain.chainId !== 8453
        || challenge.evmTypedData.message['ceremonyId'] !== environment.founderEnrollment.ceremony) {
      throw new Error('Open a recovery test from this Chia Mainnet founder desk.');
    }
  }

  private async loadRuntime() {
    await initializeVerifiedChiaRuntime();
    const runtime = verifiedChiaRuntime();
    if (!Object.hasOwn(window, 'ChiaSDK')) {
      Object.defineProperty(window, 'ChiaSDK', { value: runtime, writable: false, configurable: false });
    }
    if (Object.getOwnPropertyDescriptor(window, 'ChiaSDK')?.value !== runtime || this.disposed) {
      throw new Error('Reload the official desk to continue recovery.');
    }
  }

  private clearSecrets() {
    this.phrase.set('');
    this.confirmation = '';
    this.secondCopy = '';
    this.kit.clear();
  }

  private async run(action: () => Promise<void>) {
    if (this.busy() || this.disposed) return;
    this.busy.set(true);
    this.error.set('');
    try {
      await action();
    } catch (error) {
      const code = (error as { status?: number })?.status;
      if (code === 401) this.loginRequired.set(true);
      this.error.set(code === 401 ? 'Your login expired. Keep the proof on your second device. Sign back in with the same wallet and open Founder recovery to continue.'
        : code === 403 ? 'This account cannot complete this founder recovery.'
        : code === 409 ? 'This recovery test could not be saved. Check your saved status or prepare a fresh test.'
        : code ? 'The recovery service could not complete this step. Check the saved status and try again.'
        : error instanceof Error ? error.message : 'The recovery step could not be completed.');
    } finally {
      this.busy.set(false);
    }
  }
}

function normalize(words: string) {
  return words.trim().toLowerCase().split(/\s+/).join(' ');
}
