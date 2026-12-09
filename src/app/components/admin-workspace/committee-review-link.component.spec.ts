import { ComponentFixture, TestBed } from '@angular/core/testing';
import { CommitteeReviewLinkComponent } from './committee-review-link.component';

describe('Committee review links', () => {
  const id = '0x' + 'ab'.repeat(32);
  let fixture: ComponentFixture<CommitteeReviewLinkComponent>;
  let host: HTMLElement;
  let writeText: jasmine.Spy;

  beforeEach(() => {
    TestBed.configureTestingModule({ imports: [CommitteeReviewLinkComponent] });
    fixture = TestBed.createComponent(CommitteeReviewLinkComponent);
    host = fixture.nativeElement;
    // The mounted application URL can carry stale sign-in parameters.
    spyOnProperty(document, 'baseURI', 'get').and.returnValue(
      'https://solslot.com/genesis-admin/next/?visit=old#other-review',
    );
    writeText = jasmine.createSpy('writeText').and.resolveTo();
    spyOnProperty(navigator, 'clipboard', 'get').and.returnValue({ writeText } as unknown as Clipboard);
    fixture.componentRef.setInput('packageId', id);
  });

  it('keeps the private desk path for Mainnet and copies only its publication and ballot identifiers',async()=>{
    const publication='0x'+'34'.repeat(32);
    spyOnProperty(document,'URL','get').and.returnValue('https://solslot.com/genesis-admin/mainnet/desk/review/?session=secret#invitation');
    fixture.componentRef.setInput('kind','sponsorship');
    fixture.componentRef.setInput('publicationId',publication);fixture.detectChanges();
    host.querySelector('button')!.click();await fixture.whenStable();
    expect(writeText).toHaveBeenCalledWith('https://solslot.com/genesis-admin/mainnet/desk/review/?review='+publication+'&ballot='+id+'#committee');
    fixture.componentRef.setInput('kind','proposal');fixture.detectChanges();expect(host.querySelector('button')).toBeNull();
    fixture.componentRef.setInput('packageId',publication);fixture.detectChanges();host.querySelector('button')!.click();await fixture.whenStable();
    expect(writeText).toHaveBeenCalledWith('https://solslot.com/genesis-admin/mainnet/desk/review/?review='+publication+'#approvals');
  });

  const cases = [
    { kind: 'proposal', section: 'admin-review-' },
    { kind: 'sponsorship', section: 'holder-review-' },
    { kind: 'ballot', section: 'holder-review-' },
  ] as const;

  for (const { kind, section } of cases) {
    it('copies the exact ' + kind + ' for sign-in on another device', async () => {
      fixture.componentRef.setInput('kind', kind);
      fixture.detectChanges();
      const button = host.querySelector('button')!;
      expect(button.textContent?.trim()).toBe('Copy ' + kind + ' link');
      button.click();
      await fixture.whenStable();
      fixture.detectChanges();
      expect(writeText).toHaveBeenCalledOnceWith(
        'https://solslot.com/genesis-admin/next/admin/login?returnTo=%2Fcommittee%23' + section + id,
      );
      expect(host.querySelector('[role="status"]')?.textContent).toContain('Link copied.');
    });
  }

  it('offers a selectable link even while clipboard permission is pending or denied', async () => {
    let deny!: () => void;
    writeText.and.callFake(() => new Promise<void>((_, reject) => { deny = reject; }));
    fixture.componentRef.setInput('kind', 'ballot');
    fixture.detectChanges();
    host.querySelector('button')!.click();
    fixture.detectChanges();
    const field = host.querySelector('input')!;
    expect(field.readOnly).toBeTrue();
    expect(field.value).toBe(writeText.calls.first().args[0]);
    deny();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(host.querySelector('input')).toBe(field);
    expect(host.textContent).not.toContain('Link copied.');
  });

  it('offers no link for a malformed or shortened review ID', () => {
    fixture.componentRef.setInput('kind', 'proposal');
    fixture.componentRef.setInput('packageId', id + '?returnTo=/another-review');
    fixture.detectChanges();
    expect(host.querySelector('button')).toBeNull();
    expect(writeText).not.toHaveBeenCalled();
  });
});
