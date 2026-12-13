import {LaunchReadiness} from './launch-readiness.component';
import {Component, InjectionToken, Input, OnDestroy, OnInit} from '@angular/core';
import {PageDraft, PageProfile, PropertyEditor, SavePage, validSlug} from './property-editor.component';
import {FormsModule} from '@angular/forms';

// Opt in only in a reviewed build with the separately authenticated same-origin service.
export const DESK_COMMUNITY_ENABLED = new InjectionToken<(navigationOnly?: boolean) => boolean>('Desk community', {
  providedIn: 'root', factory: () => () => false,
});

// Re-evaluate the current hash on every access. The holder and founder views share this application.
export function isPropertyDesk(location: Pick<Location, 'origin' | 'pathname' | 'hash'>,
                                valuation?: {proposalId?: string; requestDigest?: string}) {
  const validDigest = (s?: string) => !!s && /^0x[0-9a-f]{64}$/.test(s) && !/^0x0+$/.test(s);
  return location.origin === 'https://solslot.com'
    && /^\/genesis-admin\/mainnet\/desk\/sunnymeade\/(?:index\.html)?$/.test(location.pathname)
    && location.hash === '#properties' && validDigest(valuation?.proposalId) && validDigest(valuation?.requestDigest);
}

type Project = {id: string; name: string; publicUrl?: string};
type Entry = {id?: string; date: string; title: string; detail: string; status: 'completed'|'in-progress'|'upcoming'};
type Post = {
  id: string; author: string; body: string; kind: 'question'|'feedback'|'reply'|'official';
  parentId: string|null; updateId: string|null; reported: boolean; hidden: boolean;
};
type ListingDetails = {
  status: string; summary: string;
  facts: {label: string; value: string}[];
  scope: {title: string; detail: string}[];
};
export type Feed = {
  details?: ListingDetails;
  project?: string; revision: number; entries: Entry[]; posts: Post[];
  page?: {published: boolean; draft: boolean; profile: PageProfile};
};
type Action = {revision: number} & (
  {action: 'editDetails'; details: ListingDetails} | {action: 'publish'; entry: Entry} | {action: 'reply'; postId: string; body: string} |
  {action: 'hide'|'restore'; postId: string}
);
export type CommunityRequest = (
  project: string|null, action: Action|SavePage|null, signal: AbortSignal, media?: string,
) => Promise<unknown>;

export async function communityFetch(
  project: string|null, action: Action|SavePage|null, signal: AbortSignal, headers: Record<string, string>, media?: string,
): Promise<unknown> {
  if (project === null ? (action && (action.action !== 'savePage' || !validSlug(action.slug)))
      : !validSlug(project) || action?.action === 'savePage') throw new Error('Invalid property');
  if (media !== undefined && (!project || action || !/^[0-9a-f]{64}$/.test(media))) throw new Error('Invalid image');
  const path = media ? 'media/' + project + '/' + media + '.webp' : project ?? 'projects';
  const response = await fetch('/genesis-admin/mainnet/desk-community/' + path, {
    method: action ? 'POST' : 'GET', signal, mode: 'same-origin', redirect: 'error',
    referrerPolicy: 'no-referrer', cache: 'no-store', credentials: 'same-origin',
    headers: {Accept: media ? 'image/webp' : 'application/json', ...headers, ...(action ? {'Content-Type': 'application/json'} : {})},
    body: action ? JSON.stringify(action) : undefined,
  });
  if (!response.ok) throw response.status;
  if (!media) return response.json();
  const file = await response.blob();
  if (file.type !== 'image/webp') throw new Error('Invalid image');
  return file;
}

function blank(): Entry {
  const now = new Date();
  const date = new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  return {date, title: '', detail: '', status: 'completed'};
}

@Component({
  standalone: true, selector: 'solslot-project-community', imports: [FormsModule, PropertyEditor, LaunchReadiness],
  templateUrl: './project-community.component.html', styleUrl: './project-community.component.css',
})
export class ProjectCommunity implements OnInit, OnDestroy {
  @Input({required: true}) request!: CommunityRequest;
  projects: Project[] = [];
  editor: PageDraft|null = null;
  get publicUrl() {
    if (this.feed?.page) return this.feed.page.published ? '/properties/' + this.project : '';
    const url = this.projects.find(p => p.id === this.project)?.publicUrl;
    return url === '/beta/' + this.project ? url : '';
  }

  details: ListingDetails|null = null;
  private original = '';
  get conflict() {
    return !!this.details && this.original !== JSON.stringify(this.feed?.details);
  }
  get readyToPublish() {
    const d = this.details;
    return d && !this.conflict && JSON.stringify(d) !== this.original && d.status.trim() && d.summary.trim()
      && d.facts.every(f => f.value.trim()) && d.scope.every(s => s.detail.trim());
  }
  previewDetails() {
    if (!this.feed || !this.details || !this.readyToPublish || this.stale || this.busy) return;
    this.review = {action: 'editDetails', revision: this.feed.revision, details: structuredClone(this.details)};
  }

  openEditor(edit: boolean) {
    if (edit && !this.busy && !this.stale && !this.dirty && this.feed?.details) {
      this.error = this.notice = '';
      this.details = structuredClone(this.feed.details);
      this.original = JSON.stringify(this.details);
      return;
    }
    if (this.busy || this.stale || this.dirty || (edit && !this.feed?.page)) return;
    this.error = this.notice = '';
    this.editor = edit && this.feed?.page
      ? {slug: this.project, revision: this.feed.revision, profile: structuredClone(this.feed.page.profile),
         published: this.feed.page.published}
      : {slug: '', revision: null, published: false,
         profile: {name: '', type: '', status: '', location: '', summary: '', gallery: [], facts: [], risks: []}};
  }

  pageSaved(feed: Feed) {
    if (!feed.project || !feed.page) return;
    this.project = feed.project;
    this.feed = feed;
    const project = {id: feed.project, name: feed.page.profile.name};
    const i = this.projects.findIndex(p => p.id === project.id);
    if (i === -1) this.projects.push(project);
    else this.projects[i] = project;
    this.editor = null;
    this.tab = 'updates';
    this.reportedOnly = false;
    this.notice = feed.page.draft ? 'Draft saved.' : 'Property published.';
  }
  project = '';
  feed: Feed|null = null;
  tab: 'updates'|'discussion'|'launch' = 'updates';
  entry = blank();
  replyTo = '';
  reply = '';
  reportedOnly = false;
  review: Action|null = null;
  busy = false;
  stale = false;
  error = '';
  notice = '';
  private running?: AbortController;

  ngOnInit() { void this.load(); }
  ngOnDestroy() { this.running?.abort(); this.running = undefined; }

  get projectName() { return this.projects.find(p => p.id === this.project)?.name; }
  get reported() { return this.feed?.posts.filter(p => p.reported && !p.hidden).length ?? 0; }
  get posts() { return this.feed?.posts.filter(p => !this.reportedOnly || (p.reported && !p.hidden)) ?? []; }
  get dirty() { return !!(this.editor || this.details || this.entry.id || this.entry.title || this.entry.detail || this.replyTo || this.review); }
  get validEntry() {
    const e = this.entry;
    return /^\d{4}-\d{2}-\d{2}$/.test(e.date) && Number.isFinite(Date.parse(e.date))
      && new Date(e.date).toISOString().slice(0, 10) === e.date
      && !!e.title.trim() && e.title.length <= 100 && !!e.detail.trim() && e.detail.length <= 1500;
  }

  context(post: Post) {
    if (post.parentId) {
      const parent = this.feed?.posts.find(p => p.id === post.parentId);
      return parent ? 'Reply to ' + parent.author : 'Reply';
    }
    return this.feed?.entries.find(e => e.id === post.updateId)?.title ?? '';
  }

  cancel() {
    this.details = null;
    this.entry = blank();
    this.replyTo = this.reply = this.notice = '';
    this.review = null;
  }

  edit(item: Entry) {
    if (!item.id || this.busy || this.stale || this.dirty) return;
    this.entry = {...item, date: item.date === 'Next' ? '' : item.date};
    this.notice = '';
  }

  previewUpdate() {
    if (!this.feed || !this.validEntry || this.stale || this.busy) return;
    const e = this.entry;
    this.review = {action: 'publish', revision: this.feed.revision, entry: {
      ...(e.id ? {id: e.id} : {}), date: e.date, title: e.title.trim(), detail: e.detail.trim(), status: e.status,
    }};
    this.notice = '';
  }

  previewPost(post: Post, action: 'reply'|'hide'|'restore') {
    if (!this.feed || this.stale || this.busy) return;
    const target = {postId: post.id, revision: this.feed.revision};
    if (action === 'reply') {
      if (post.hidden || post.parentId || !['question','feedback'].includes(post.kind)
          || this.replyTo !== post.id || !this.reply.trim() || this.reply.length > 800) return;
      this.review = {...target, action, body: this.reply.trim()};
    } else {
      if (post.hidden !== (action === 'restore')) return;
      this.review = {...target, action};
    }
    this.notice = '';
  }

  async confirm() {
    const command = this.review;
    if (!command || this.busy || this.stale || command.revision !== this.feed?.revision) return;
    await this.load(command);
  }

  async load(command: Action|null = null, project = this.project) {
    if (this.busy || (command && command !== this.review)) return;
    if (project !== this.project) {
      if (this.dirty || !this.projects.some(p => p.id === project)) return;
      this.tab = 'updates';
      this.project = project;
      this.feed = null;
      this.cancel();
      this.reportedOnly = false;
    }
    this.busy = true;
    this.error = this.notice = '';
    const controller = this.running = new AbortController();
    const deadline = setTimeout(() => controller.abort(), 20000);
    try {
      if (!this.projects.length) {
        const result = await this.request(null, null, controller.signal) as {projects: Project[]};
        if (this.running !== controller) return;
        if (!Array.isArray(result?.projects) || !result.projects.every(p => validSlug(p.id) && typeof p.name === 'string')
            || new Set(result.projects.map(p => p.id)).size !== result.projects.length) throw new Error();
        this.projects = result.projects;
        if (!this.projects.length) { this.stale = false; this.notice = 'No properties yet. Create your first property.'; return; }
        this.project = this.projects[0].id;
      }
      const feed = await this.request(this.project, command, controller.signal) as Feed;
      if (this.running !== controller) return;
      if (!Number.isSafeInteger(feed?.revision) || feed.revision < 0 || (feed.project !== undefined && feed.project !== this.project)
          || !Array.isArray(feed.entries) || !Array.isArray(feed.posts)
          || (command && feed.revision <= command.revision)) throw new Error();
      this.feed = feed;
      this.stale = false;
      if (this.replyTo && !feed.posts.some(post => post.id === this.replyTo && !post.hidden && !post.parentId && (!this.reportedOnly || post.reported))) {
        this.replyTo = this.reply = '';
        this.notice = 'The discussion changed. Check the latest posts before replying.';
      }
      if (this.entry.id && !feed.entries.some(entry => entry.id === this.entry.id)) {
        this.entry = {...this.entry, id: undefined};
      }
      if (command) {
        this.cancel();
        this.notice = {editDetails: 'Property details published.', publish: feed.page && !feed.page.published ? 'Update saved to draft.' : 'Update published.', reply: 'Official reply published.', hide: 'Post hidden.', restore: 'Post restored.'}[command.action];
      } else if (this.dirty) {
        this.notice = 'Latest version loaded. Compare your draft with the current record before publishing.';
      }
    } catch (e) {
      if (this.running !== controller) return;
      this.stale = true;
      this.error = e === 422 || e === 413 ? 'Check the length and content of your changes. Refresh before trying again.'
        : e === 409 ? 'Another administrator changed this property. Refresh, then review your draft again.'
        : e === 401 || e === 403 ? 'Access has expired or is unavailable for this seat. Sign in again.'
        : command ? 'The result could not be confirmed. Refresh to check the record before retrying.'
        : 'Could not load the property record. Refresh to try again.';
    } finally {
      clearTimeout(deadline);
      if (this.running === controller) {
        this.review = null;
        this.running = undefined;
        this.busy = false;
      }
    }
  }
}
