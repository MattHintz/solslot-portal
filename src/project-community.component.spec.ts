import {provideHttpClient} from '@angular/common/http';
import {Location} from '@angular/common';
import {provideLocationMocks} from '@angular/common/testing';
import {provideRouter, Router} from '@angular/router';
import {founderDeskRoutes} from './founder-desk.routes';
import {By} from '@angular/platform-browser';
import {PageProfile, PropertyEditor, SavePage} from './property-editor.component';
import {TestBed} from '@angular/core/testing';
import {EvmWalletService} from './app/services/evm-wallet.service';
import {ConfirmedAdmin} from './confirmed-admin.component';
import {CommunityRequest, communityFetch, DESK_COMMUNITY_ENABLED, isPropertyDesk, ProjectCommunity} from './project-community.component';

describe('Property updates and discussion', () => {
  const projects = [{id: 'one', name: 'First'}, {id: 'two', name: 'Second'}];
  const entry = {id: 'a', date: '2026-12-01', title: 'Site visit', detail: 'Work started.', status: 'in-progress' as const};
  const post = {id: 'q', author: 'Member', body: '<b>When?</b>', kind: 'question' as const, parentId: null, updateId: 'a', reported: true, hidden: false};
  const state = {project: 'one', revision: 2, entries: [entry], posts: [
    post, {...post, id: 'r', kind: 'reply', parentId: 'q', reported: false},
    {...post, id: 'h', kind: 'feedback', hidden: true},
  ]};
  const opening: CommunityRequest = async (project, action) => project === null ? {projects} :
    {...state, project, revision: action ? (action.revision ?? 0) + 1 : 2};

  async function open(request: CommunityRequest = opening) {
    const fixture = TestBed.createComponent(ProjectCommunity);
    fixture.componentRef.setInput('request', request);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    return fixture;
  }

  it('previews and publishes only the selected listing text with a revision', async () => {
    const details={status:'Planning', summary:'Plan', facts:[{label:'Beds',value:'3'}], scope:[]};
    const request=jasmine.createSpy<CommunityRequest>('request').and.callFake(async (project,action)=>
      !project ? {projects} : {...state, revision:action ? 3 : 2,
        details:action?.action==='editDetails' ? action.details : details});
    const f=await open(request);
    const c=f.componentInstance;
    c.openEditor(true);
    expect(c.readyToPublish).toBeFalsy();
    c.details!.status='Framing';
    c.details!.facts[0].value='4';
    expect(details.facts[0].value).toBe('3');
    c.previewDetails();
    f.detectChanges();
    expect(f.nativeElement.textContent).toContain('Publish changes');
    expect(request.calls.count()).toBe(2);
    await c.confirm();
    expect(request.calls.mostRecent().args.slice(0,2)).toEqual(['one', {
      revision:2, action:'editDetails', details:{...details,status:'Framing',facts:[{label:'Beds',value:'4'}]}
    }]);
    expect(c.details).toBeNull();
    expect(c.feed?.details?.status).toBe('Framing');
    expect(c.notice).toBe('Property details published.');
  });

  it('retains local text but prevents clobbering another edit after a conflict', async () => {
    const f=await open();
    const c=f.componentInstance;
    c.feed!.details={status:'A',summary:'Original',facts:[],scope:[]};
    c.openEditor(true);
    c.details!.status='B';
    c.feed!.details.status='C';
    expect(c.conflict).toBeTrue();
    c.previewDetails();
    expect(c.review).toBeNull();
    expect(c.details!.status).toBe('B');
    c.cancel();
    c.openEditor(true);
    expect(c.details!.status).toBe('C');
  });

  it('reviews the property and new public text before one confirmed write, without an update ID', async () => {
    const request = jasmine.createSpy<CommunityRequest>('request').and.callFake(opening);
    const f = await open(request);
    const c = f.componentInstance;
    expect(c.projectName).toBe('First');
    c.entry = {title: '  Roof ', detail: '  Installed. ', date: '2026-12-02', status: 'completed'};
    c.previewUpdate();
    f.detectChanges();
    expect(f.nativeElement.querySelector('.review').textContent).toContain('Public preview · First');
    await c.load(null, 'two');
    expect(c.project).toBe('one');
    expect(request.calls.count()).toBe(2);
    await Promise.all([c.confirm(), c.confirm()]);
    expect(request.calls.count()).toBe(3);
    expect(request.calls.mostRecent().args.slice(0, 2)).toEqual(['one', {
      action: 'publish', revision: 2,
      entry: {title: 'Roof', detail: 'Installed.', date: '2026-12-02', status: 'completed'},
    }]);
    expect(c.notice).toBe('Update published.');
    expect(c.dirty).toBeFalse();
    await c.load(null, 'two');
    expect(c.projectName).toBe('Second');
  });

  it('keeps a conflicted edit for re-review under the latest revision', async () => {
    let revision = 2;
    const f = await open(async project => !project ? {projects} : {...state, revision});
    const c = f.componentInstance;
    c.edit(c.feed!.entries[0]);
    c.entry.title = 'Edited';
    expect(c.feed!.entries[0].title).toBe('Site visit');
    c.previewUpdate();
    c.request = async (_project, action) => {
      if (action) throw 409;
      return {...state, revision};
    };
    await c.confirm();
    expect(c.stale).toBeTrue();
    c.previewUpdate();
    expect(c.review).toBeNull();
    revision = 3;
    await c.load();
    expect(c.review).toBeNull();
    c.previewUpdate();
    expect(c.review).toEqual({action: 'publish', revision: 3, entry: {...entry, title: 'Edited'}});
  });

  it('requires a real date for an upcoming update and checks public text limits', async () => {
    const c = (await open()).componentInstance;
    c.edit({...entry, date: 'Next', status: 'upcoming'});
    expect(c.validEntry).toBeFalse();
    c.entry.date = '2026-02-30';
    expect(c.validEntry).toBeFalse();
    c.entry.date = '2026-12-11';
    c.entry.detail = 'x'.repeat(1501);
    expect(c.validEntry).toBeFalse();
    c.entry.detail = 'Work planned.';
    c.entry.title = 'x'.repeat(101);
    expect(c.validEntry).toBeFalse();
    c.entry.title = 'Site work';
    expect(c.validEntry).toBeTrue();
  });

  it('escapes member content and replies only to visible roots', async () => {
    const f = await open();
    const c = f.componentInstance;
    c.tab = 'discussion';
    f.detectChanges();
    expect(f.nativeElement.querySelector('article .copy').textContent).toBe('<b>When?</b>');
    expect(f.nativeElement.querySelector('article .copy b')).toBeNull();
    expect(f.nativeElement.textContent.match(/Reply officially/g)?.length).toBe(1);
    c.reply = ' Tomorrow. ';
    for (const p of c.posts.slice(1)) {
      c.replyTo = p.id;
      c.previewPost(p, 'reply');
      expect(c.review).toBeNull();
    }
    c.replyTo = 'q';
    c.previewPost(c.posts[0], 'reply');
    expect(c.review).toEqual({action: 'reply', postId: 'q', body: 'Tomorrow.', revision: 2});
    await c.confirm();
    expect(c.notice).toBe('Official reply published.');
    expect(c.replyTo).toBe('');
  });

  it('filters unresolved reports and reviews hide and restore separately', async () => {
    const c = (await open()).componentInstance;
    c.reportedOnly = true;
    expect(c.reported).toBe(1);
    expect(c.posts.map(p => p.id)).toEqual(['q']);
    c.previewPost(c.posts[0], 'hide');
    expect(c.review).toEqual({action: 'hide', postId: 'q', revision: 2});
    await c.confirm();
    c.reportedOnly = false;
    c.previewPost(c.posts[2], 'restore');
    expect(c.review).toEqual({action: 'restore', postId: 'h', revision: 3});
  });

  it('does not display an unrelated property or reuse its revision', async () => {
    const c = (await open(async project => project ? {...state, project: 'two'} : {projects})).componentInstance;
    expect(c.feed).toBeNull();
    expect(c.stale).toBeTrue();
  });

  it('aborts outstanding reads on teardown', () => {
    let active: AbortSignal|undefined;
    const request: CommunityRequest = (_project, _action, signal) => new Promise((_resolve, reject) => {
      active = signal;
      signal.addEventListener('abort', () => reject(401));
    });
    const f = TestBed.createComponent(ProjectCommunity);
    f.componentRef.setInput('request', request);
    f.detectChanges();
    f.destroy();
    expect(active?.aborted).toBeTrue();
  });
});

describe('Operator access to community records', () => {
  it('preserves the property editor gate on a direct Desk link and keeps the holder view separate', async () => {
    TestBed.configureTestingModule({providers: [provideRouter(founderDeskRoutes), provideLocationMocks()]});
    const router = TestBed.inject(Router);
    const location = TestBed.inject(Location);
    const pins = {proposalId: '0x' + 'a'.repeat(64), requestDigest: '0x' + 'b'.repeat(64)};
    const base = 'https://solslot.com/genesis-admin/mainnet/desk/sunnymeade';
    for (const path of ['/index.html#properties', '/index.html#approvals', '/index.html?review=example#approvals', '/index.html#committee']) {
      expect(await router.navigateByUrl(path)).toBeTrue();
      expect(location.path(true)).toBe(path);
      expect(isPropertyDesk(new URL(base + location.path(true)), pins)).toBe(path.endsWith('#properties'));
    }
  });

  function desk(enabled: boolean) {
    TestBed.configureTestingModule({imports: [ConfirmedAdmin], providers: [
      provideHttpClient(), {provide: EvmWalletService, useValue: {}},
      ...(enabled ? [{provide: DESK_COMMUNITY_ENABLED, useValue: () => true}] : []),
    ]});
    const f = TestBed.createComponent(ConfirmedAdmin);
    const c = f.componentInstance;
    spyOn(c, 'config').and.returnValue({} as NonNullable<ReturnType<typeof c.config>>);
    c.seat.set(1);
    Object.assign(c, {session: {slot: 0, token: 'local-test-only', expires: Date.now() / 1000 + 60}});
    f.detectChanges();
    return f;
  }

  it('requires both valuation commitments on the production Properties view', () => {
    const approval = {origin: 'https://solslot.com', pathname: '/genesis-admin/mainnet/desk/sunnymeade/', hash: '#properties'};
    const pin = {proposalId: '0x' + 'a'.repeat(64), requestDigest: '0x' + 'b'.repeat(64)};
    expect(isPropertyDesk(approval, pin)).toBeTrue();
    expect(isPropertyDesk(approval)).toBeFalse();
    expect(isPropertyDesk(approval, {proposalId: pin.proposalId})).toBeFalse();
    expect(isPropertyDesk(approval, {...pin, requestDigest: '0x' + '0'.repeat(64)})).toBeFalse();
    for (const changed of [{hash: '#approvals'}, {hash: ''}, {hash: '#committee'}, {origin: 'http://127.0.0.1'},
        {pathname: '/genesis-admin/mainnet/desk/'}, {pathname: '/local-desk/'}, {pathname: '/beta/1212-sunnymeade'}]) {
      expect(isPropertyDesk({...approval, ...changed}, pin)).toBeFalse();
    }
  });

  it('defaults off, even with a seat', async () => {
    const f = desk(false);
    const fetcher = spyOn(window, 'fetch');
    expect(f.nativeElement.querySelector('solslot-project-community')).toBeNull();
    f.componentRef.setInput('propertiesDesk', true);
    await expectAsync(f.componentInstance.communityRequest(null, null, new AbortController().signal)).toBeRejected();
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('opens Properties directly with the existing session and never looks up proposals', async () => {
    const f = desk(true);
    const c = f.componentInstance;
    const approvals = spyOn(c, 'refresh');
    const fetcher = spyOn(window, 'fetch').and.callFake(async () => new Response('{"projects":[]}'));
    f.componentRef.setInput('propertiesDesk', true);
    f.detectChanges();
    await f.whenStable();
    expect(f.nativeElement.querySelector('h1').textContent).toBe('Properties');
    expect(f.nativeElement.textContent).toContain('New property');
    expect(f.nativeElement.textContent).not.toContain('Check saved approvals');
    expect(approvals).not.toHaveBeenCalled();
    expect(fetcher.calls.count()).toBe(1);
    f.componentRef.setInput('propertiesDesk', false);
    f.detectChanges();
    expect(c.seat()).toBe(1);
    expect(approvals).toHaveBeenCalledTimes(1);
    expect(f.nativeElement.querySelector('solslot-project-community')).toBeNull();
  });

  it('blocks holder, mismatched and expired sessions before network access', async () => {
    const f = desk(true);
    const c = f.componentInstance;
    const fetcher = spyOn(window, 'fetch');
    const read = () => c.communityRequest(null, null, new AbortController().signal);
    await expectAsync(read()).toBeRejected();
    f.componentRef.setInput('holderDesk', true);
    f.componentRef.setInput('propertiesDesk', true);
    f.detectChanges();
    expect(f.nativeElement.querySelector('solslot-project-community')).toBeNull();
    await expectAsync(read()).toBeRejected();
    f.componentRef.setInput('holderDesk', false);
    c.seat.set(2);
    await expectAsync(read()).toBeRejected();
    c.seat.set(1);
    const later = Date.now() + 120000;
    spyOn(Date, 'now').and.returnValue(later);
    await expectAsync(read()).toBeRejected();
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('uses the selected session only for the same-origin service and rejects stale responses', async () => {
    const f = desk(true);
    const c = f.componentInstance;
    const signal = new AbortController().signal;
    const fetcher = spyOn(window, 'fetch').and.callFake(async () => new Response('{}'));
    f.componentRef.setInput('propertiesDesk', true);
    await c.communityRequest(null, null, signal);
    expect(fetcher).toHaveBeenCalledWith('/genesis-admin/mainnet/desk-community/projects', jasmine.objectContaining({
      method: 'GET', credentials: 'same-origin', cache: 'no-store', redirect: 'error', mode: 'same-origin',
      headers: jasmine.objectContaining({Authorization: 'Bearer local-test-only'}),
    }));
    await expectAsync(communityFetch('../two', null, signal, {})).toBeRejected();
    expect(fetcher.calls.count()).toBe(1);
    const pending = c.communityRequest('one', null, signal);
    c.logout();
    await expectAsync(pending).toBeRejected();
    expect(c.seat()).toBeNull();
  });
});

describe('Property creation in Desk', () => {
  const profile: PageProfile = {
    name: 'Birch Place', location: 'Nashville', type: 'House', status: 'Planning',
    summary: 'A two-storey house.', gallery: [], facts: [], risks: [],
  };

  async function editor(request: CommunityRequest) {
    const f = TestBed.createComponent(ProjectCommunity);
    f.componentRef.setInput('request', request);
    f.detectChanges();
    await f.whenStable();
    f.componentInstance.openEditor(false);
    f.detectChanges();
    const form = f.debugElement.query(By.directive(PropertyEditor)).componentInstance as PropertyEditor;
    Object.assign(form.profile, structuredClone(profile));
    form.rename(profile.name);
    return {f, form, host: f.componentInstance};
  }

  it('saves a private page with no photos, previews an edit and opens only the confirmed publication', async () => {
    const writes: SavePage[] = [];
    const {f, host, form} = await editor(async (_project, action) => {
      if (!action || action.action !== 'savePage') return {projects: []};
      writes.push(action);
      return {project: action.slug, revision: writes.length, posts: [], entries: [],
        page: {profile: action.profile, published: action.publish, draft: !action.publish}};
    });
    expect(form.draft.slug).toBe('birch-place');
    await form.save(true);
    expect(writes.length).toBe(0);
    await form.save(false);
    f.detectChanges();
    expect(writes).toEqual([{action: 'savePage', slug: 'birch-place', revision: null, publish: false, profile}]);
    expect(host.project).toBe('birch-place');
    expect(host.publicUrl).toBe('');
    expect(f.nativeElement.textContent).toContain('Draft · Private');
    expect(f.nativeElement.textContent).not.toContain('Open property');
    host.openEditor(true);
    f.detectChanges();
    const edit = f.debugElement.query(By.directive(PropertyEditor)).componentInstance as PropertyEditor;
    edit.rename('New name');
    edit.setSlug('different');
    expect(edit.draft.slug).toBe('birch-place');
    expect(host.feed!.page!.profile.name).toBe('Birch Place');
    edit.preview();
    f.detectChanges();
    expect(f.nativeElement.textContent).toContain('Publication preview');
    expect(writes.length).toBe(1);
    await Promise.all([edit.save(true), edit.save(true)]);
    f.detectChanges();
    expect(writes[1]).toEqual({action: 'savePage', slug: 'birch-place', revision: 1,
      publish: true, profile: {...profile, name: 'New name'}});
    expect(writes.length).toBe(2);
    expect(f.nativeElement.querySelector('a').getAttribute('href')).toBe('/properties/birch-place');
    expect(host.projects.length).toBe(1);
  });

  it('protects reserved paths, custom slugs, incomplete rows and occupied URLs', async () => {
    const {form, host} = await editor(async (_project, action) => {
      if (!action) return {projects: []};
      throw 409;
    });
    for (const slug of ['projects', 'media', '../other', 'double--dash', 'a'.repeat(65)]) {
      form.setSlug(slug);
      expect(form.ready).toBeFalse();
    }
    form.setSlug('custom');
    form.rename('Different');
    expect(form.draft.slug).toBe('custom');
    form.profile.facts.push({label: 'Bedrooms', value: ''});
    expect(form.ready).toBeFalse();
    form.profile.facts[0].value = '3';
    expect(form.ready).toBeTrue();
    await form.save(false);
    expect(form.error).toContain('in use');
    expect(host.projects).toEqual([]);
    expect(form.profile.name).toBe('Different');
  });

  it('supports gallery cover selection, alt text and rendering labels without submitting original file names', async () => {
    const {form} = await editor(async () => ({projects: []}));
    const input = document.createElement('input');
    input.type = 'file';
    const files = new DataTransfer();
    files.items.add(new File(['first'], 'first.jpg', {type: 'image/jpeg'}));
    files.items.add(new File(['second'], 'second.png', {type: 'image/png'}));
    input.files = files.files;
    await form.add(input);
    expect(form.ready).toBeFalse();
    const [first, second] = form.profile.gallery;
    Object.assign(first, {title: 'Existing site', alt: 'Exterior'});
    Object.assign(second, {title: 'Proposal', alt: 'Rendering', kind: 'Design rendering'});
    form.cover(second);
    expect(form.ready).toBeTrue();
    expect(form.profile.gallery[0].kind).toBe('Design rendering');
    expect(first.src).toMatch(/^data:image\/jpeg;base64,/);
    expect(JSON.stringify(form.profile)).not.toContain('first.jpg');
    form.remove(second);
    expect(form.image(second)).toBeUndefined();
  });

  it('rejects stale edits and keeps the last published page available', async () => {
    const {f, host, form} = await editor(async (_project, action) => {
      if (!action) return {projects: []};
      throw 409;
    });
    form.closeEditor.emit();
    host.pageSaved({project: 'birch-place', revision: 3, posts: [], entries: [],
      page: {profile, draft: true, published: true}});
    f.detectChanges();
    expect(host.publicUrl).toBe('/properties/birch-place');
    host.openEditor(true);
    f.detectChanges();
    const edit = f.debugElement.query(By.directive(PropertyEditor)).componentInstance as PropertyEditor;
    edit.preview();
    await edit.save(true);
    expect(edit.conflict).toBeTrue();
    expect(host.feed!.revision).toBe(3);
    expect(host.editor).not.toBeNull();
  });

  it('restricts authenticated uploads and draft images to their assigned endpoints', async () => {
    const signal = new AbortController().signal;
    const id = 'b'.repeat(64);
    const call = spyOn(window, 'fetch').and.callFake(async () => new Response('{}'));
    const action: SavePage = {action: 'savePage', slug: 'birch-place', revision: null, publish: false, profile};
    await communityFetch(null, action, signal, {});
    expect(call).toHaveBeenCalledWith('/genesis-admin/mainnet/desk-community/projects', jasmine.objectContaining({
      method: 'POST', body: JSON.stringify(action), mode: 'same-origin', credentials: 'same-origin', redirect: 'error',
    }));
    await expectAsync(communityFetch('birch-place', action, signal, {})).toBeRejected();
    await expectAsync(communityFetch('birch-place', null, signal, {}, '../other')).toBeRejected();
    expect(call.calls.count()).toBe(1);
    call.and.callFake(async () => new Response(new Blob(['image'], {type: 'image/webp'})));
    const blob = await communityFetch('birch-place', null, signal, {}, id);
    expect(blob instanceof Blob).toBeTrue();
    expect(call).toHaveBeenCalledWith('/genesis-admin/mainnet/desk-community/media/birch-place/' + id + '.webp',
      jasmine.objectContaining({method: 'GET', mode: 'same-origin', credentials: 'same-origin', redirect: 'error'}));
  });
});
