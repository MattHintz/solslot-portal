import {Component, EventEmitter, Input, OnDestroy, OnInit, Output} from '@angular/core';
import {FormsModule} from '@angular/forms';
import type {CommunityRequest, Feed} from './project-community.component';

type Photo = {src: string; title: string; alt: string; kind: 'Site photo'|'Design rendering'};
export type PageProfile = {
  name: string; location: string; type: string; status: string; summary: string;
  gallery: Photo[]; facts: {label: string; value: string}[]; risks: {title: string; detail: string}[];
};
export type PageDraft = {slug: string; revision: number|null; profile: PageProfile; published: boolean};
export type SavePage = Omit<PageDraft, 'published'> & {action: 'savePage'; publish: boolean};

const reserved = new Set(['projects', 'media', 'pages', 'events', 'new', 'admin']);
export const validSlug = (s: string) => typeof s === 'string' && s.length <= 64 && !reserved.has(s)
  && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(s);
const text = (s: string, max: number) => s.trim().length > 0 && s.length <= max;
const maxBody = 10 * 1024 * 1024;

function readImage(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

@Component({
  standalone: true, selector: 'solslot-property-editor', imports: [FormsModule],
  templateUrl: './property-editor.component.html',
  styleUrls: ['./project-community.component.css', './property-editor.component.css'],
})
export class PropertyEditor implements OnInit, OnDestroy {
  @Input({required: true}) draft!: PageDraft;
  @Input({required: true}) request!: CommunityRequest;
  @Output() saved = new EventEmitter<Feed>();
  @Output() closeEditor = new EventEmitter<void>();
  private session = new AbortController();
  private manualSlug = false;
  private images = new Map<Photo, string>();
  loading = false;
  busy = false;
  conflict = false;
  error = '';
  reviewing = false;
  get profile() { return this.draft.profile; }
  get slugOk() { return validSlug(this.draft.slug); }
  get ready() {
    const p = this.profile;
    return this.slugOk && text(p.name, 100) && text(p.location, 140) && text(p.type, 80)
      && text(p.status, 80) && text(p.summary, 1600)
      && p.gallery.length <= 12 && p.gallery.every(i => text(i.title, 100) && text(i.alt, 240) && this.images.has(i))
      && p.facts.length <= 12 && p.facts.every(f => text(f.label, 60) && text(f.value, 140))
      && p.risks.length <= 8 && p.risks.every(r => text(r.title, 100) && text(r.detail, 600));
  }

  ngOnInit() {
    if (this.profile.gallery.length) void this.restoreImages();
  }
  ngOnDestroy() { this.session.abort(); this.images.clear(); }

  rename(name: string) {
    this.profile.name = name;
    if (!this.manualSlug && this.draft.revision === null) {
      this.draft.slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 64).replace(/^-|-$/g, '');
    }
  }
  setSlug(slug: string) {
    if (this.draft.revision !== null) return;
    this.manualSlug = true;
    this.draft.slug = slug;
  }
  image(item: Photo) { return this.images.get(item); }
  remove(item: Photo) {
    this.images.delete(item);
    this.profile.gallery = this.profile.gallery.filter(photo => photo !== item);
  }
  cover(item: Photo) {
    this.profile.gallery = [item, ...this.profile.gallery.filter(photo => photo !== item)];
  }

  private async restoreImages() {
    this.loading = true;
    const {slug} = this.draft;
    const signal = this.session.signal;
    const timer = setTimeout(() => this.session.abort(), 30000);
    try {
      await Promise.all(this.profile.gallery.map(async item => {
        const digest = /^\/property-community\/media\/([a-z0-9-]+)\/([0-9a-f]{64})\.webp$/.exec(item.src);
        if (!digest && item.src.startsWith('assets/properties/' + slug + '/')
            && !item.src.includes('..') && /^[A-Za-z0-9 _.()/-]+\.(jpe?g|png|webp)$/i.test(item.src)) {
          this.images.set(item, '/' + item.src);
          return;
        }
        if (!digest || digest[1] !== slug) throw new Error();
        const blob = await this.request(slug, null, signal, digest[2]);
        if (!(blob instanceof Blob) || blob.type !== 'image/webp') throw new Error();
        const src = await readImage(blob);
        if (!signal.aborted) this.images.set(item, src);
      }));
    } catch {
      this.error = 'An image could not be loaded. Reopen the property to retry.';
    } finally {
      clearTimeout(timer);
      this.loading = false;
    }
  }

  async add(input: HTMLInputElement) {
    const files = Array.from(input.files ?? []);
    input.value = '';
    if (!files.length || this.loading || this.busy || this.reviewing) return;
    this.error = '';
    if (files.length + this.profile.gallery.length > 12) {
      this.error = 'Choose up to 12 images in total.';
      return;
    }
    if (files.some(f => !f.size || !['image/jpeg', 'image/png', 'image/webp'].includes(f.type))) {
      this.error = 'Choose a JPEG, PNG or WebP image.';
      return;
    }
    const existing = this.profile.gallery.reduce((size, i) => size + i.src.length, 0);
    if (existing + files.reduce((size, file) => size + Math.ceil(file.size / 3) * 4, 0) > maxBody) {
      this.error = 'Add smaller images or save a draft first to upload in batches.';
      return;
    }
    this.loading = true;
    try {
      const photos = await Promise.all(files.map(async file => ({
        src: await readImage(file), kind: 'Site photo' as const, title: '', alt: '',
      })));
      if (this.session.signal.aborted) return;
      photos.forEach(item => this.images.set(item, item.src));
      this.profile.gallery.push(...photos);
    } catch {
      this.error = 'Image upload failed. Choose these files again.';
    } finally {
      this.loading = false;
    }
  }

  preview() {
    if (!this.ready || this.busy || this.loading || this.conflict) return;
    this.error = '';
    this.reviewing = true;
  }

  async save(publish: boolean) {
    if (this.busy || this.loading || this.conflict || !this.ready || (publish && !this.reviewing)) return;
    const {slug, profile, revision} = this.draft;
    const command: SavePage = {action: 'savePage', slug, profile, revision, publish};
    if (new TextEncoder().encode(JSON.stringify(command)).length > maxBody) {
      this.error = 'Images and text exceed 10 MiB. Add smaller files or save a draft in batches.';
      return;
    }
    this.busy = true;
    this.error = '';
    const timer = setTimeout(() => this.session.abort(), 60000);
    try {
      const feed = await this.request(null, command, this.session.signal) as Feed;
      if (feed?.project !== slug || !Number.isSafeInteger(feed.revision) || feed.revision <= (revision ?? -1)
          || !Array.isArray(feed.posts) || !Array.isArray(feed.entries)
          || !feed.page?.profile?.name || feed.page.draft !== !publish || feed.page.published !== (publish || this.draft.published)) throw new Error();
      if (!this.session.signal.aborted) this.saved.emit(feed);
    } catch (e) {
      this.conflict = e === 409 && revision !== null;
      this.error = this.conflict ? 'This property changed. Close the editor and refresh before editing again.'
        : e === 409 ? 'This address is in use. Choose a different URL.'
        : e === 401 || e === 403 ? 'Access expired or unavailable. Check your administrator seat.'
        : e === 413 ? 'These files are too large. Choose smaller photos.'
        : e === 422 ? 'Check the property address, text and image formats before retrying.'
        : 'Save could not be confirmed. Close the editor and refresh before retrying.';
      this.reviewing = false;
    } finally {
      clearTimeout(timer);
      this.busy = false;
    }
  }
}
