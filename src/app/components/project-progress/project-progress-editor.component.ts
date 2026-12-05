import { CommonModule } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { Component, Input, OnChanges, OnDestroy, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { CollectionApiService } from '../../services/collection-api.service';
import { ProgressFeed, ProgressPost } from './project-progress.models';

@Component({
  selector:'pp-project-progress-editor', standalone:true, imports:[CommonModule, FormsModule],
  template:`<section class="progress-editor">
    <header><span>Customer updates</span><h2>Project progress</h2><p>Share construction, permits, inspections and other project milestones. Published updates appear on this property's preview and details page.</p></header>
    <p class="identity">Preview connection ID: <code>{{ collectionId }}</code></p>
    <p class="notice" role="status">{{ message }}</p>
    @if (error) { <p class="error" role="alert">{{ error }}</p><button type="button" (click)="load(true)" [disabled]="busy">Reload latest updates (keep this draft)</button> }
    @if (feed) {
      <div class="layout">
        <div><h3>{{ editing.id ? 'Edit draft' : 'New update' }}</h3>
          <fieldset [disabled]="busy || conflict">
            <label>Date<input type="date" [(ngModel)]="editing.date" /></label>
            <label>Status<select [(ngModel)]="editing.status"><option value="completed">Completed</option><option value="in-progress">In progress</option><option value="upcoming">Upcoming</option></select></label>
            <label>Headline<input maxlength="140" [(ngModel)]="editing.title" placeholder="Building permit issued" /></label>
            <label>Update<textarea rows="6" maxlength="4000" [(ngModel)]="editing.detail" placeholder="What changed, what it means, and what happens next."></textarea></label>
            <div class="actions"><button type="button" [disabled]="!valid" (click)="save(false)">Save draft</button><button type="button" class="primary" [disabled]="!valid" (click)="review = true">Review & publish</button><button type="button" (click)="start()">New update</button></div>
          </fieldset>
          @if (review) {
            <article class="review"><span>Public preview · {{ editing.date }} · {{ editing.status }}</span><h3>{{ editing.title }}</h3><p>{{ editing.detail }}</p><p>This update will be visible to visitors on this property's connected pages.</p><div class="actions"><button type="button" class="primary" [disabled]="busy || conflict || !valid" (click)="save(true)">Publish update</button><button type="button" [disabled]="busy" (click)="review = false">Keep editing</button></div></article>
          }
        </div>
        <div><h3>Updates <span>({{ posts.length }})</span></h3>
          @for (post of posts; track post.id) {
            <article><span>{{ post.date }} · {{ post.published ? 'Published' : 'Draft' }} · {{ post.status }}</span><h4>{{ post.title }}</h4><p>{{ post.detail }}</p>
              <div class="actions">@if (post.published) {<button type="button" [disabled]="busy || conflict" (click)="correct(post)">Draft follow-up</button><button type="button" [disabled]="busy || conflict" (click)="withdrawId = post.id">Withdraw</button>} @else {<button type="button" [disabled]="busy || conflict" (click)="edit(post)">Edit draft</button>}</div>
              @if (withdrawId === post.id) { <p>Remove this update from public pages? It will remain as an admin draft.</p><div class="actions"><button type="button" [disabled]="busy || conflict" (click)="withdraw(post)">Withdraw update</button><button type="button" (click)="withdrawId = ''">Cancel</button></div> }
            </article>
          } @empty {<p>No admin updates yet. Existing preview milestones stay visible.</p>}
        </div>
      </div>
    }
  </section>`,
  styles:[`:host{display:block}header p,.identity,.notice{color:var(--muted);font-size:.85rem;line-height:1.6}.identity code{overflow-wrap:anywhere}h2{font-size:1.6rem;margin:.4rem 0}h3{font-size:1rem;margin:0 0 1rem}h4{margin:.4rem 0}.layout{display:grid;grid-template-columns:1fr 1fr;gap:1.5rem;margin-top:1rem}fieldset{border:0;padding:0;min-width:0}label{display:flex;flex-direction:column;gap:.4rem;margin-bottom:1rem;font-size:.8rem}input,select,textarea{font:inherit;background:var(--surface,#151f1a);color:var(--text,#fff);border:1px solid var(--border,#46554b);border-radius:8px;padding:.65rem;width:100%;box-sizing:border-box}textarea{resize:vertical}button{font:inherit;font-size:.75rem;min-height:44px;border:1px solid var(--border,#46554b);border-radius:6px;padding:.6rem;background:transparent;color:inherit;cursor:pointer}button:disabled{opacity:.4;cursor:default}.primary{background:var(--accent,#7cffb2);color:#132a1d}.actions{display:flex;gap:.5rem;flex-wrap:wrap}article{padding:1rem;border:1px solid var(--border,#46554b);border-radius:10px;margin-bottom:1rem}article span{font-size:.7rem;color:var(--muted)}article p{font-size:.85rem;line-height:1.6;white-space:pre-line;overflow-wrap:anywhere;margin:.5rem 0 1rem}.review{margin-top:1.25rem;border-color:var(--accent,#7cffb2)}.error{color:#ffaaa1}@media(max-width:1000px){.layout{grid-template-columns:1fr}}`],
})
export class ProjectProgressEditorComponent implements OnChanges, OnDestroy {
  @Input({required:true}) collectionId = '';
  private readonly api = inject(CollectionApiService);
  private token = 0;
  feed: ProgressFeed | null = null;
  busy = false;
  conflict = false;
  message = '';
  error = '';
  review = false;
  withdrawId = '';
  editing = this.blank();
  get valid(): boolean { return !!this.editing.date && !!this.editing.title.trim() && !!this.editing.detail.trim(); }
  get posts(): ProgressPost[] { return [...this.feed?.entries || []].sort((a,b) => b.date.localeCompare(a.date)); }
  ngOnChanges(): void { ++this.token; this.feed = null; this.start(); void this.load(); }
  ngOnDestroy(): void { ++this.token; }
  private blank(): ProgressPost { return {id:'', date:new Date().toLocaleDateString('en-CA'),title:'',detail:'',status:'completed',published:false}; }
  start(): void { this.editing = this.blank(); this.review = false; }
  edit(post: ProgressPost): void { this.editing = {...post}; this.review = false; }
  correct(post: ProgressPost): void { this.editing = {...post,id:'',published:false}; this.review = false; }
  async load(keepDraft = false): Promise<void> {
    const token = ++this.token, id = this.collectionId;
    this.busy = true; this.error = ''; this.message = 'Loading updates…';
    try {
      const feed = await this.api.progress(id);
      if (token !== this.token) return;
      this.feed = feed; this.conflict = false; this.message = '';
      if (keepDraft) {
        // Keep typed content as a NEW draft so a conflicting author's post is never overwritten.
        this.editing = {...this.editing, id:'', published:false}; this.review = false;
        this.message = 'Latest updates loaded. Your text is preserved as a new draft.';
      }
    } catch { if (token === this.token) { this.error = 'Updates could not be loaded. Try again.'; this.message = ''; } }
    finally { if (token === this.token) this.busy = false; }
  }
  async save(publish: boolean): Promise<void> {
    if (!this.feed || !this.valid || this.busy || this.conflict) return;
    // Keep the generated ID for a retry after an uncertain network result.
    if (!this.editing.id) this.editing.id = crypto.randomUUID();
    const post = {...this.editing,title:this.editing.title.trim(),detail:this.editing.detail.trim(),published:publish};
    const entries = this.feed.entries.filter(item => item.id !== post.id).concat(post);
    if (await this.persist(entries)) { this.start(); this.message = publish ? 'Update published to the property timeline.' : 'Draft saved. It is visible only to admins.'; }
  }
  async withdraw(post: ProgressPost): Promise<void> {
    if (!this.feed || this.busy || this.conflict) return;
    if (await this.persist(this.feed.entries.map(item => item.id === post.id ? {...item,published:false} : item))) {
      this.withdrawId = ''; this.message = 'Update withdrawn from public pages. The draft and audit history are retained.';
    }
  }
  private async persist(entries: ProgressPost[]): Promise<boolean> {
    const token = ++this.token, id = this.collectionId, revision = this.feed!.revision;
    this.busy = true; this.error = ''; this.message = 'Saving…';
    try {
      const result = await this.api.saveProgress(id, revision, entries);
      if (token !== this.token) return false;
      this.feed = result; return true;
    } catch (error) {
      if (token !== this.token) return false;
      this.conflict = error instanceof HttpErrorResponse && error.status === 409;
      this.error = this.conflict ? 'Another admin changed this timeline. Reload before saving; your typed draft will be kept.' : 'The save could not be confirmed. Your draft is still here. Retry or reload to check the latest updates.';
      this.message = ''; return false;
    } finally { if (token === this.token) this.busy = false; }
  }
}
