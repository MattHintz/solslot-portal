import { DOCUMENT } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';

@Component({
  selector: 'solslot-committee-review-link',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (url(); as link) {
      <button type="button" (click)="copy(link)">Copy {{ kind() }} link</button>
      <span role="status" aria-live="polite">
        @if (result()?.link === link && result()?.copied) { Link copied. }
      </span>
      @if (result()?.link === link && !result()?.copied) {
        <label>Link to copy
          <input #field type="url" readonly [value]="link" (focus)="field.select()" (click)="field.select()">
        </label>
      }
    }
  `,
  styles: [`
    :host { display: block; margin-block: .25rem; }
    button { min-height: 44px; padding: .25rem 0; font: inherit; color: var(--accent, #9bd9b3);
      text-decoration: underline; text-underline-offset: .2em; background: transparent; border: 0; cursor: pointer; }
    button:focus-visible, input:focus-visible { outline: 2px solid currentColor; outline-offset: 3px; }
    span { margin-inline-start: .6rem; font-size: .9em; }
    label { display: grid; gap: .35rem; font-size: .9em; }
    input { box-sizing: border-box; width: 100%; min-width: 0; min-height: 44px; padding-inline: .6rem;
      color: inherit; background: transparent; border: 1px solid currentColor; border-radius: .35rem; }
  `],
})
export class CommitteeReviewLinkComponent {
  readonly kind = input.required<'proposal' | 'sponsorship' | 'ballot'>();
  readonly packageId = input.required<string>();
  readonly publicationId = input<string|null>(null);
  private readonly document = inject(DOCUMENT);
  readonly url = computed(() => {
    const id = this.packageId();
    if (!/^0x[0-9a-f]{64}$/.test(id)) return null;
    const publication = this.publicationId();
    if (publication !== null) {
      if (!/^0x[0-9a-f]{64}$/.test(publication)) return null;
      // A private valuation build can share the founder base href while being
      // served at its own path. Return to the page the operator actually selected.
      const link = new URL(this.document.URL);
      link.search = '';
      link.hash = '';
      link.searchParams.set('review', publication);
      if (this.kind() === 'proposal') {
        if (id !== publication) return null;
        link.hash = 'approvals';
      } else {
        link.searchParams.set('ballot', id);
        link.hash = 'committee';
      }
      return link.href;
    }
    const link = new URL('admin/login', this.document.baseURI);
    // The access gateway receives the return path even when the recipient needs to sign in.
    const section = this.kind() === 'proposal' ? 'admin-review-' : 'holder-review-';
    link.searchParams.set('returnTo', '/committee#' + section + id);
    return link.href;
  });
  readonly result = signal<{ link: string; copied: boolean } | null>(null);

  async copy(link: string): Promise<void> {
    // Also works when the browser waits indefinitely for clipboard permission.
    this.result.set({ link, copied: false });
    try {
      const clipboard = this.document.defaultView?.navigator.clipboard;
      if (!clipboard) return;
      await clipboard.writeText(link);
      if (this.url() === link) this.result.set({ link, copied: true });
    } catch {
      // The selectable link is already visible.
    }
  }
}
