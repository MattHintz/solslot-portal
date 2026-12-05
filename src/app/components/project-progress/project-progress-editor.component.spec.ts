import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { CollectionApiService } from '../../services/collection-api.service';
import { ProjectProgressEditorComponent } from './project-progress-editor.component';

describe('Admin project progress publishing',()=>{
 const feed={collectionId:'A',slug:'a',revision:0,entries:[]};
 let api:any,c:ProjectProgressEditorComponent;
 beforeEach(()=>{
  api={progress:jasmine.createSpy().and.callFake(async()=>({...feed,entries:[]})),saveProgress:jasmine.createSpy().and.callFake(async(id:string,revision:number,entries:any[])=>({...feed,collectionId:id,revision:revision+1,entries}))};
  TestBed.configureTestingModule({providers:[{provide:CollectionApiService,useValue:api}]});
  c=TestBed.runInInjectionContext(()=>new ProjectProgressEditorComponent());c.collectionId='A';
 });
 afterEach(()=>c.ngOnDestroy());
 it('saves private drafts and publishes only on the explicit publish action',async()=>{
  await c.load();c.editing={id:'post',date:'2026-12-04',title:'Permit issued',detail:'Approved residential addition',status:'completed',published:false};
  await c.save(false);expect(api.saveProgress.calls.mostRecent().args[2][0].published).toBeFalse();
  c.edit(c.feed!.entries[0]);await c.save(true);expect(api.saveProgress.calls.mostRecent().args[2][0].published).toBeTrue();expect(c.message).toContain('published');
 });
 it('preserves typed content on conflicts and reloads it as a new draft',async()=>{
  await c.load();c.editing={id:'post',date:'2026-12-04',title:'My edit',detail:'Preserve me',status:'completed',published:false};
  api.saveProgress.and.callFake(async()=>{throw new HttpErrorResponse({status:409})});await c.save(false);
  expect(c.conflict).toBeTrue();expect(c.editing.detail).toBe('Preserve me');
  await c.load(true);expect(c.conflict).toBeFalse();expect(c.editing.id).toBe('');expect(c.editing.detail).toBe('Preserve me');
 });
 it('withdraws a published post while retaining it in the admin feed',async()=>{
  await c.load();const post={id:'post',date:'2026-12-04',title:'Permit',detail:'Public',status:'completed' as const,published:true};c.feed!.entries=[post];
  await c.withdraw(post);expect(c.feed!.entries.length).toBe(1);expect(c.feed!.entries[0].published).toBeFalse();
 });
 it('ignores a save result that arrives after the property changes',async()=>{
  await c.load();c.editing={id:'post',date:'2026-12-04',title:'A post',detail:'A detail',status:'completed',published:false};let finish!:(value:any)=>void;
  api.saveProgress.and.callFake(()=>new Promise(resolve=>finish=resolve));const saving=c.save(true);
  c.collectionId='B';c.ngOnChanges();await Promise.resolve();finish({...feed,revision:1,entries:[]});await saving;
  expect(c.collectionId).toBe('B');expect(c.message).not.toContain('published');
 });
});
