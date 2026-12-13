import {Component, HostListener, OnDestroy, OnInit, NgZone, inject} from '@angular/core';

const methods = {card: 'Card', ach: 'US bank account', chia: 'Chia', base: 'Base', ethereum: 'Ethereum'};
const ttl = 20 * 60_000;
const record = (x: unknown): x is Record<string, unknown> =>
  !!x && typeof x === 'object' && !Array.isArray(x);

// The current status feed attests only to closure. A future sale needs its own reviewed contract.
export function checkoutObservation(raw: unknown, now: number) {
  if (!record(raw) || raw['schema'] !== 1 || raw['network'] !== 'mainnet'
      || raw['collection'] !== '1212-sunnymeade' || raw['phase'] !== 'post-genesis') return null;
  const stamp = raw['checkedAt'];
  const rails = raw['rails'];
  if (typeof stamp !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?(?:Z|\+00:00)$/.test(stamp)
      || !record(rails) || Object.keys(rails).length !== Object.keys(methods).length) return null;
  const time = Date.parse(stamp);
  if (!Number.isFinite(time) || time > now + 30000 || now - time >= ttl
      || new Date(time).toISOString().slice(0,19) !== stamp.slice(0,19)) return null;
  for (const key of Object.keys(methods)) {
    const row = rails[key];
    if (!record(row) || row['state'] !== 'closed' || row['reason'] !== 'awaiting_verified_inventory') return null;
  }
  return {time, stamp, label: new Intl.DateTimeFormat('en-US', {
    month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
    timeZone: 'America/Chicago', timeZoneName: 'short'
  }).format(time)};
}

@Component({
  standalone: true, selector: 'solslot-launch-readiness',
  templateUrl: './launch-readiness.component.html', styleUrl: './launch-readiness.component.css'
})
export class LaunchReadiness implements OnInit, OnDestroy {
  readonly labels = Object.values(methods);
  observation: ReturnType<typeof checkoutObservation> = null;
  busy = false;
  private request?: AbortController;
  private zone = inject(NgZone);
  private timer?: ReturnType<typeof setTimeout>;

  ngOnInit() { void this.refresh(); }
  ngOnDestroy() {
    clearTimeout(this.timer);
    this.request?.abort();
    this.request = undefined;
  }

  @HostListener('document:visibilitychange')
  visible() { if (!document.hidden) void this.refresh(); }

  async refresh() {
    if (this.busy) return;
    clearTimeout(this.timer);
    this.observation = null;
    this.busy = true;
    const controller = this.request = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 6000);
    try {
      const response = await fetch('/checkout/mainnet/availability.json', {
        method: 'GET', credentials: 'omit', mode: 'same-origin', redirect: 'error',
        cache: 'no-store', referrerPolicy: 'no-referrer', signal: controller.signal
      });
      if (!response.ok || response.redirected || response.headers.get('content-type')?.split(';')[0] !== 'application/json') return;
      const data: unknown = await response.json();
      if (!controller.signal.aborted) this.observation = checkoutObservation(data, Date.now());
    } catch {
      this.observation = null;
    } finally {
      clearTimeout(timeout);
      if (this.request === controller) {
        this.busy = false;
        const wait = this.observation ? Math.min(300000, this.observation.time + ttl - Date.now()) : 60000;
        this.timer = this.zone.runOutsideAngular(() => setTimeout(() => this.zone.run(() => {
          this.observation = null;
          if (!document.hidden) void this.refresh();
        }), Math.max(0, wait)));
      }
    }
  }
}
