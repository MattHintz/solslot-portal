import { ProjectProgressEditorComponent } from '../../../components/project-progress/project-progress-editor.component';
import { JourneyTelemetryService } from '../../../services/journey-telemetry.service';
import { journeyError } from '../../../services/journey-transport';
import { CommonModule } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { Component, OnDestroy, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';

import { AdminWorkspaceNavComponent } from '../../../components/admin-workspace/admin-workspace-nav.component';
import { PropertyDossierComponent } from '../../../components/property-dossier/property-dossier.component';
import { ProjectTeamFormComponent } from '../../../components/project-team/project-team-form.component';
import { ProjectTeamSummaryComponent } from '../../../components/project-team/project-team-summary.component';
import { AdminSessionService } from '../../../services/admin-session.service';
import {
  CollectionApiService,
  CollectionAsset,
  CollectionDeed,
  CollectionDisplayUnitConversion,
  CollectionFeatureStatus,
  CollectionProfiles,
  CollectionWorkspace,
  PresaleSeries,
} from '../../../services/collection-api.service';
import {
  CollectionMintCoordinatorService,
  CollectionMintPreview,
} from '../../../services/collection-mint-coordinator.service';
import { PublishRunResult } from '../../../services/mint-proposal-v2/mint-proposal-v2-publish-runner.service';
import { PropertyAmendmentService } from '../../../services/property-amendment.service';
import {
  PROPERTY_DOSSIER_SCHEMA,
  PropertyDossierDraftV1,
  PropertyDossierV1,
} from '../../../services/property-metadata/property-dossier';
import { formatError } from '../../../utils/format-error';
import { AdminStatusRefresh } from '../../../services/admin-status-refresh.service';
import { AdminRefreshStatusComponent } from '../../../components/admin-workspace/admin-refresh-status.component';
import { GenerationCollectionMintComponent } from '../../../components/admin-workspace/generation-collection-mint.component';

type EditorSection =
  | 'classification'
  | 'overview'
  | 'team'
  | 'property'
  | 'project'
  | 'media'
  | 'economics'
  | 'operations'
  | 'legal'
  | 'risks'
  | 'documents'
  | 'allocation'
  | 'review'
  | 'governance'
  | 'presale'
  | 'sales'
  | 'progress'
  | 'updates';

type SaveState = 'idle' | 'dirty' | 'saving' | 'saved' | 'error' | 'conflict';

@Component({
  selector: 'pp-collection-editor',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    RouterLink,
    AdminWorkspaceNavComponent,
    PropertyDossierComponent,
    ProjectTeamFormComponent,
    ProjectTeamSummaryComponent,
    AdminRefreshStatusComponent,
    GenerationCollectionMintComponent,
    ProjectProgressEditorComponent,
  ],
  providers: [AdminStatusRefresh],
  template: `
    <solslot-admin-workspace-nav />
    <main class="editor-shell">
      @if (loading()) {
        <div class="page-state mono">Loading shared collection workspace…</div>
      } @else if (loadError()) {
        <section class="page-state page-state--error">
          <strong>Collection could not be loaded</strong>
          <span>{{ loadError() }}</span>
          <a routerLink="/admin/collections" class="btn btn--ghost">Back to collections</a>
        </section>
      } @else if (workspace(); as collection) {
        @if (draftModel; as draft) {
          <header class="editor-header">
            <div class="title-block">
              <a routerLink="/admin/collections">Collections</a>
              <div>
                <span class="state" [attr.data-state]="collection.state">{{ collection.state }}</span>
                <h1>{{ draft.title }}</h1>
                <p>Shared workspace · version {{ collection.revision }}</p>
              </div>
            </div>
            <div class="header-actions">
              <span class="save-state" role="status" aria-live="polite" [attr.data-state]="saveState()">{{ saveLabel() }}</span>
              <button type="button" class="btn btn--ghost" data-ux-action="check_status" (click)="reload(true)">Refresh</button>
              @if (canEdit()) {
                <button type="button" class="btn btn--primary" [disabled]="saveState() === 'saving' || saveState() === 'conflict'" data-ux-action="save_draft" (click)="saveNow()">Save</button>
              }
            </div>
          </header>

          <pp-project-team-summary [team]="draft.projectTeam" [compact]="true" />
          <solslot-admin-refresh-status [state]="refresh" />
          @if (generationTreasuryIssue()) {
            <aside class="section-note" role="status">
              <strong>Fee destination needs review</strong>
              <p>{{ generationTreasuryIssue() }}</p>
              @if (verifiedGenerationTreasury() && isOwner() && collection.state !== 'PUBLISHED') {
                <p>The 1% fee, dollar terms, pricing receipt and files stay the same. The corrected revision needs a new preview, independent review and sealing approval. Your earlier seal and signatures remain in history.</p>
                <button type="button" class="btn btn--primary" [disabled]="treasuryBusy() || !feature()?.metadataEnabled" (click)="applyGenerationTreasury()">
                  {{ treasuryBusy() ? 'Checking and saving…' : collection.state === 'SEALED' ? 'Create corrected revision' : 'Apply current fee destination' }}
                </button>
              }
              @if (treasuryError()) { <p class="inline-error">{{ treasuryError() }}</p> }
            </aside>
          }
          @if (feature()?.metadataConfigured && !feature()?.recovery?.healthy) {
            <p class="inline-error" role="status">Recovery check pending. Your fields are retained; saving resumes when recovery is healthy.</p>
          }
          @if (pricingPending()) {
            <aside class="section-note" role="status" aria-live="polite">
              <strong>Pricing pending</strong>
              <span>Your dollar figures can be saved while price conversion is pending. A current signed XCH price is required before sealing or issuing SmartDeeds.</span>
              @if (canEdit()) {
                <button type="button" class="btn btn--ghost" data-ux-action="save_draft" [disabled]="!['idle', 'saved'].includes(saveState())" (click)="refreshPricing()">Apply pricing to draft</button>
              }
            </aside>
          }

          @if (saveState() === 'conflict') {
            <section class="conflict-bar">
              <div><strong>Another browser saved a newer revision.</strong><span>Your unsaved fields are still here.</span></div>
              <button type="button" (click)="resolveConflict('reload')">Load server revision</button>
              <button type="button" (click)="resolveConflict('overwrite')">Apply my edits to latest</button>
            </section>
          }

          <aside class="ux-context"><strong>Work through the property, then open its mint proposals</strong><p>Complete the property information and allocation, resolve the review checks, and seal the record. Open Governance to prepare issuance. Sealing a collection does not mint or sell a SmartDeed.</p></aside>
          <div class="editor-layout">
            <nav class="section-nav" aria-label="Collection workspace sections">
              @for (item of sections; track item.id; let index = $index) {
                @if (showSectionGroup(index)) {
                  <span class="section-group">{{ item.group }}</span>
                }
                <button
                  type="button"
                  [class.is-active]="activeSection() === item.id"
                  [attr.aria-current]="activeSection() === item.id ? 'step' : null"
                  [class.has-issues]="sectionIssueCount(item.id) > 0"
                  (click)="activeSection.set(item.id)"
                >
                  <span>{{ item.label }}</span>
                  @if (sectionIssueCount(item.id)) { <small>{{ sectionIssueCount(item.id) }}</small> }
                </button>
              }
            </nav>

            <section class="editor-main">
              @switch (activeSection()) {
                @case ('team') {
                  <div class="section-head"><span>People behind the project</span><h2>Sponsor & builder</h2></div>
                  <pp-project-team-form [team]="draft.projectTeam!" [disabled]="!canEdit()" (changed)="changed()" />
                }
                @case ('classification') {
                  <div class="section-head"><span>Issuance profile</span><h2>Classification</h2></div>
                  <fieldset [disabled]="!canEdit()">
                    <label class="span-2">Real-estate class
                      <select [(ngModel)]="draft.classification!.assetClass" (ngModelChange)="classificationChanged()">
                        <option value="">Select a class</option>
                        @for (profile of profiles()?.assetClasses || []; track profile.id) {
                          <option [value]="profile.id">{{ profile.code }} · {{ assetClassLabel(profile.id) }}</option>
                        }
                      </select>
                    </label>
                    <label>Detailed property type
                      <select [(ngModel)]="draft.classification!.propertySubtype" (ngModelChange)="classificationChanged()" [disabled]="!draft.classification?.assetClass">
                        <option value="">Select a type</option>
                        @for (subtype of availableSubtypes(); track subtype) { <option [value]="subtype">{{ humanize(subtype) }}</option> }
                      </select>
                    </label>
                    <label>Project stage
                      <select [(ngModel)]="draft.classification!.projectStage" (ngModelChange)="classificationChanged()">
                        <option value="">Select a stage</option>
                        @for (stage of profiles()?.projectStages || []; track stage) { <option [value]="stage">{{ humanize(stage) }}</option> }
                      </select>
                    </label>
                    <div class="span-2 option-group">
                      <span>Program overlays</span>
                      @for (overlay of profiles()?.programOverlays || []; track overlay) {
                        <label class="check-row"><input type="checkbox" [checked]="hasOverlay(overlay)" (change)="toggleOverlay(overlay, $event)" />{{ humanize(overlay) }}</label>
                      }
                    </div>
                  </fieldset>
                  <aside class="section-note"><strong>Investor right</strong><span>Governed share of future sale or refinance proceeds.</span></aside>
                }

                @case ('overview') {
                  <div class="section-head"><span>Collection</span><h2>Overview</h2></div>
                  <fieldset [disabled]="!canEdit()">
                    <label class="full">Property title<input type="text" [(ngModel)]="draft.title" (ngModelChange)="changed()" maxlength="180" /></label>
                    <label class="full">Investor summary<textarea rows="8" [(ngModel)]="draft.summary" (ngModelChange)="changed()" maxlength="4000"></textarea></label>
                  </fieldset>
                  <aside class="section-note"><strong>Owner</strong><span class="mono">{{ collection.ownerSubject }}</span></aside>
                }

                @case ('property') {
                  <div class="section-head"><span>Asset identity</span><h2>Property</h2></div>
                  <fieldset [disabled]="!canEdit()">
                    <label class="span-2">Street address<input type="text" [(ngModel)]="draft.property!.address.line1" (ngModelChange)="changed()" /></label>
                    <label>Unit / suite<input type="text" [(ngModel)]="draft.property!.address.line2" (ngModelChange)="changed()" /></label>
                    <label>City<input type="text" [(ngModel)]="draft.property!.address.city" (ngModelChange)="changed()" /></label>
                    <label>State / region<input type="text" [(ngModel)]="draft.property!.address.region" (ngModelChange)="changed()" /></label>
                    <label>Postal code<input type="text" [(ngModel)]="draft.property!.address.postalCode" (ngModelChange)="changed()" /></label>
                    <label>Country code<input type="text" [(ngModel)]="draft.property!.address.country" (ngModelChange)="changed()" maxlength="2" /></label>
                    <label>Property type<input type="text" [value]="draft.classification?.propertySubtype || 'Choose in Property type'" readonly /><span>Set once in Property type classification.</span></label>
                    <label>Year built<input type="number" [(ngModel)]="draft.property!.yearBuilt" (ngModelChange)="changed()" /></label>
                    <label>Bedrooms<input type="text" [(ngModel)]="draft.property!.bedrooms" (ngModelChange)="changed()" /></label>
                    <label>Bathrooms<input type="text" [(ngModel)]="draft.property!.bathrooms" (ngModelChange)="changed()" /></label>
                    <label>Interior square feet<input type="text" [(ngModel)]="draft.property!.interiorSquareFeet" (ngModelChange)="changed()" /></label>
                    <label>Lot square feet<input type="text" [(ngModel)]="draft.property!.lotSquareFeet" (ngModelChange)="changed()" /></label>
                    <label>Latitude<input type="text" [(ngModel)]="draft.property!.latitude" (ngModelChange)="changed()" /></label>
                    <label>Longitude<input type="text" [(ngModel)]="draft.property!.longitude" (ngModelChange)="changed()" /></label>
                  </fieldset>
                }

                @case ('project') {
                  <div class="section-head"><span>Class and stage requirements</span><h2>Project diligence</h2></div>
                  @if (!draft.classification?.assetClass || !draft.classification?.projectStage) {
                    <section class="locked-state"><strong>Classification required</strong><span>Choose the property class and project stage first.</span></section>
                  } @else {
                    <fieldset class="stacked" [disabled]="!canEdit()">
                      @for (key of requiredDiligenceKeys(); track key) {
                        <article class="repeat-row diligence-row">
                          @if (canonicalDiligenceSection(key); as section) {
                            <strong>{{ humanize(key) }}</strong>
                            <p>Uses the saved {{ section === 'property' ? 'property details' : section === 'operations' ? 'occupancy details' : 'financial details' }}. Values and unresolved details are shown in the preview.</p>
                            <button type="button" class="secondary" (click)="activeSection.set(section)">View source fields</button>
                          } @else {
                          <div class="field-grid">
                            <label class="span-2">{{ humanize(key) }}
                              <textarea rows="3" [ngModel]="diligenceValue(key)" (ngModelChange)="setDiligenceValue(key, $event)"></textarea>
                            </label>
                            <label>As-of date<input type="date" [ngModel]="diligenceDate(key)" (ngModelChange)="setDiligenceDate(key, $event)" /></label>
                            <label>Unit / basis<input type="text" [ngModel]="diligenceUnit(key)" (ngModelChange)="setDiligenceUnit(key, $event)" /></label>
                          </div>
                          }
                        </article>
                      }
                    </fieldset>
                  }
                }

                @case ('media') {
                  <div class="section-head"><span>Verified assets</span><h2>Property media</h2></div>
                  <p class="field-help">{{ uploadLimitLabel() }}</p>
                  @if (canEdit()) {
                    <div class="upload-strip">
                      <label>Role<select [(ngModel)]="mediaRole"><option value="hero">Hero</option><option value="gallery">Gallery</option><option value="site">Site</option><option value="rendering">Rendering</option><option value="plan">Plan</option><option value="floorplan">Floor plan</option><option value="other">Other</option></select></label>
                      <label class="span-2">Alt text<input type="text" [(ngModel)]="mediaAlt" /></label>
                      <label class="file-control">Image<input type="file" accept="image/*" (change)="uploadMedia($event)" [disabled]="mediaUploading() || documentUploading() || privateDocumentUploading()" /></label>
                    </div>
                  }
                  @if (mediaUploading()) { <div class="upload-progress" role="status" aria-live="polite"><span class="upload-spinner" aria-hidden="true"></span><strong>{{ uploadProgress() }}</strong></div> }
                  @if (mediaError()) { <p class="inline-error">{{ mediaError() }}</p> }
                  <div class="asset-table">
                    @for (asset of draft.media; track asset.assetId) {
                      <article>
                        <div><strong>{{ asset.alt }}</strong><span>{{ asset.role }} · {{ asset.mimeType || 'upload pending' }}</span></div>
                        <span class="asset-state" [attr.data-state]="assetStatus(asset.assetId)?.state">{{ assetStatus(asset.assetId)?.state || 'DRAFT' }}</span>
                        @if (canEdit()) { <button type="button" (click)="removeMedia($index)">Remove</button> }
                      </article>
                    } @empty { <p class="empty-row">No media uploaded.</p> }
                  </div>

                }

                @case ('economics') {
                  <div class="section-head"><span>Decision-grade figures</span><h2>Economics</h2></div>
                  <fieldset [disabled]="!canEdit()">
                    <h3>Valuation</h3>
                    <label>As-of date<input type="date" [(ngModel)]="draft.valuation!.asOfDate" (ngModelChange)="changed()" /></label>
                    <label>Market value ($)<input type="text" inputmode="decimal" [(ngModel)]="displayUnits.marketValueUsd" (ngModelChange)="changed()" placeholder="825000.00" /></label>
                    <label>Currency<input type="text" value="USD" readonly /></label>
                    <label>Method<input type="text" [(ngModel)]="draft.valuation!.method" (ngModelChange)="changed()" /></label>
                    <label class="span-2">Source<input type="text" [(ngModel)]="draft.valuation!.source" (ngModelChange)="changed()" /></label>
                    <h3>Offering terms</h3>
                    <label>Target raise ($)<input type="text" inputmode="decimal" [(ngModel)]="displayUnits.targetRaiseUsd" (ngModelChange)="changed()" placeholder="500000.00" /></label>
                    <label>Currency<input type="text" value="USD" readonly /></label>
                    <label>Minimum investment ($)<input type="text" inputmode="decimal" [(ngModel)]="displayUnits.minimumInvestmentUsd" (ngModelChange)="changed()" placeholder="500.00" /></label>
                    @if (draft.purpose === 'TEST_ONLY') {
                      <label>FSRE share of market value (%)<input type="number" min="0.01" max="100" step="0.01" [ngModel]="fsrePercent()" (ngModelChange)="setFsrePercent($event)" /></label>
                      <label>Outside term (months)<input type="number" min="1" max="120" [ngModel]="draft.fsreTerms?.outsideTermMonths" (ngModelChange)="setFsreMonth('outsideTermMonths', $event)" /></label>
                      <label>Projected duration, from (months)<input type="number" min="1" max="120" [ngModel]="draft.fsreTerms?.projectedMonthsMin" (ngModelChange)="setFsreMonth('projectedMonthsMin', $event)" /></label>
                      <label>Projected duration, to (months)<input type="number" min="1" max="120" [ngModel]="draft.fsreTerms?.projectedMonthsMax" (ngModelChange)="setFsreMonth('projectedMonthsMax', $event)" /></label>
                      <p class="span-2 field-help">FSRE participation is relative to market value. It is not an annualized interest rate or a guaranteed cash return.</p>
                      <label>Valuation basis<select [(ngModel)]="draft.valuationBasis" (ngModelChange)="changed()"><option [ngValue]="undefined">Choose basis</option><option value="TO_BE_BUILT">To be built</option><option value="AS_IS">As is</option></select></label>
                      <label>Valuation evidence<select [(ngModel)]="draft.valuationEvidence" (ngModelChange)="changed()"><option [ngValue]="undefined">Choose evidence status</option><option value="USER_CONFIRMED">User confirmed; report unresolved</option><option value="REPORT_REVIEWED">Report reviewed</option></select></label>
                    } @else {
                    <label>Projected return (%)<input type="text" inputmode="decimal" [(ngModel)]="displayUnits.projectedReturnPercent" (ngModelChange)="changed()" placeholder="6.00" /></label>
                    <label>Term, months<input type="text" inputmode="numeric" [(ngModel)]="draft.offering!.termMonths" (ngModelChange)="changed()" /></label>
                    }
                    <label>Asset class<input type="text" [value]="draft.offering!.assetClass || 'Choose in Classification'" readonly /></label>
                    <label>Jurisdiction<input type="text" [(ngModel)]="draft.offering!.jurisdiction" (ngModelChange)="changed()" placeholder="US-TX" /></label>
                    <label class="span-2">Protocol treasury<input class="mono" type="text" [value]="draft.offering!.royaltyPuzhash || 'Signed ceremony treasury unavailable'" readonly /></label>
                    <label>Technology fee (%)<input type="text" inputmode="decimal" [(ngModel)]="displayUnits.technologyFeePercent" (ngModelChange)="changed()" placeholder="2.50" /></label>
                    <label>Governance approval<input type="text" value="Required under the signed protocol rules" readonly /></label>
                    <p class="span-2 field-help">The server derives Chia par values from the current signed XCH oracle quote. Administrators cannot override them.</p>
                    <h3>Capital</h3>
                    <label>Debt balance ($)<input type="text" inputmode="decimal" [(ngModel)]="displayUnits.debtBalanceUsd" (ngModelChange)="changed()" /></label>
                    <label>Debt rate (%)<input type="text" inputmode="decimal" [(ngModel)]="displayUnits.debtRatePercent" (ngModelChange)="changed()" /></label>
                    <label>Debt maturity<input type="date" [(ngModel)]="draft.capital!.debtMaturityDate" (ngModelChange)="changed()" /></label>
                    <label>Debt currency<input type="text" [(ngModel)]="draft.capital!.currency" (ngModelChange)="changed()" maxlength="3" /></label>
                  </fieldset>
                }

                @case ('operations') {
                  <div class="section-head"><span>Property performance</span><h2>Operations</h2></div>
                  <fieldset [disabled]="!canEdit()">
                    <label>Occupancy status<input type="text" [(ngModel)]="draft.operations!.occupancyStatus" (ngModelChange)="changed()" /></label>
                    <label>Manager<input type="text" [(ngModel)]="draft.operations!.manager" (ngModelChange)="changed()" /></label>
                    <label>Monthly gross rent ($)<input type="text" inputmode="decimal" [(ngModel)]="displayUnits.monthlyGrossRentUsd" (ngModelChange)="changed()" /></label>
                    <label>Annual operating expense ($)<input type="text" inputmode="decimal" [(ngModel)]="displayUnits.annualOperatingExpenseUsd" (ngModelChange)="changed()" /></label>
                    <label>Currency<input type="text" value="USD" readonly /></label>
                    <label class="span-2">Lease summary<textarea rows="7" [(ngModel)]="draft.operations!.leaseSummary" (ngModelChange)="changed()"></textarea></label>
                    <h3>Planned uses</h3>
                    @for (use of draft.capital!.plannedUses; track $index) {
                      <label>Use<input type="text" [(ngModel)]="use.label" (ngModelChange)="changed()" /></label>
                      <label>Amount ($)<input type="text" inputmode="decimal" [(ngModel)]="displayUnits.plannedUseUsd[$index]" (ngModelChange)="changed()" /></label>
                      <button class="row-remove" type="button" (click)="removePlannedUse($index)">Remove use</button>
                    }
                    <button class="row-add" type="button" (click)="addPlannedUse()">Add planned use</button>
                  </fieldset>
                }

                @case ('legal') {
                  <div class="section-head"><span>Rights and collateral</span><h2>Legal structure</h2></div>
                  <fieldset [disabled]="!canEdit()">
                    <label class="span-2">Issuer legal name<input type="text" [(ngModel)]="draft.legal!.issuerLegalName" (ngModelChange)="changed()" /></label>
                    <label>Security structure<input type="text" [(ngModel)]="draft.legal!.securityStructure" (ngModelChange)="changed()" /></label>
                    <label>Filing status<input type="text" [(ngModel)]="draft.legal!.filingStatus" (ngModelChange)="changed()" /></label>
                    <label class="span-2">Filing reference<input type="text" [(ngModel)]="draft.legal!.filingReference" (ngModelChange)="changed()" /></label>
                    <label class="span-2">Collateral summary<textarea rows="6" [(ngModel)]="draft.legal!.collateralSummary" (ngModelChange)="changed()"></textarea></label>
                    <label class="span-2">Priority description<textarea rows="4" [(ngModel)]="draft.legal!.priorityDescription" (ngModelChange)="changed()"></textarea></label>
                    <label>Settlement basis<input type="text" [(ngModel)]="draft.legal!.settlementBasis" (ngModelChange)="changed()" /></label>
                    <label class="span-2">Transfer policy<textarea rows="6" [(ngModel)]="draft.legal!.transferPolicy" (ngModelChange)="changed()"></textarea></label>
                  </fieldset>
                }

                @case ('risks') {
                  <div class="section-head"><span>Investor review</span><h2>Risk register</h2></div>
                  <fieldset class="stacked" [disabled]="!canEdit()">
                    @for (risk of draft.risks; track $index) {
                      <article class="repeat-row">
                        <div class="field-grid">
                          <label>Risk ID<input type="text" [(ngModel)]="risk.riskId" (ngModelChange)="changed()" /></label>
                          <label>Severity<select [(ngModel)]="risk.severity" (ngModelChange)="changed()"><option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option></select></label>
                          <label class="span-2">Title<input type="text" [(ngModel)]="risk.title" (ngModelChange)="changed()" /></label>
                          <label class="span-2">Detail<textarea rows="5" [(ngModel)]="risk.detail" (ngModelChange)="changed()"></textarea></label>
                        </div>
                        <button type="button" (click)="removeRisk($index)">Remove risk</button>
                      </article>
                    } @empty { <p class="empty-row">No risks entered.</p> }
                    <button class="row-add" type="button" (click)="addRisk()">Add risk</button>
                  </fieldset>
                }

                @case ('documents') {
                  <div class="section-head"><span>Evidence package</span><h2>Documents and sources</h2></div>
                  <p class="field-help">{{ uploadLimitLabel() }}</p>
                  <div class="section-head section-head--small private-head"><span>Restricted originals</span><h2>Administrator-only documents</h2></div>
                  <p class="field-help">PDFs, images and XLSX budgets stay private. They are scanned and included in encrypted recovery; they are never published to IPFS.</p>
                  @if (canEdit()) {
                    <div class="upload-strip">
                      <label class="span-2">Private document title<input type="text" [(ngModel)]="privateDocumentTitle" /></label>
                      <label>Category<input type="text" [(ngModel)]="privateDocumentCategory" /></label>
                      <label class="file-control">File<input type="file" accept="application/pdf,image/*,.xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" (change)="uploadPrivateDocument($event)" [disabled]="mediaUploading() || documentUploading() || privateDocumentUploading()" /></label>
                    </div>
                  }
                  @if (privateDocumentError()) { <p class="inline-error">{{ privateDocumentError() }}</p> }
                  @if (privateResumeAssetId && !privateDocumentUploading()) { <p role="status">Select the same original file to resume. Its saved declaration is retained.</p><button type="button" (click)="clearPrivateUploadSelection()">Choose a different document</button> }
                  <div class="asset-table">
                    @for (asset of draft.privateDocuments; track asset.assetId) {
                      <article><div><strong>{{ asset.title }}</strong><span>{{ asset.category }} · private original</span></div><span class="asset-state" [attr.data-state]="assetStatus(asset.assetId)?.state">{{ assetStatus(asset.assetId)?.state || 'DRAFT' }}</span><button type="button" (click)="openPrivateDocument(asset.assetId)">Open</button>@if (canEdit()) { <button type="button" (click)="removePrivateDocument($index)">Remove</button> }</article>
                    } @empty { <p class="empty-row">No restricted originals uploaded.</p> }
                  </div>
                  @for (asset of pendingPrivateAssets(); track asset.assetId) {
                    <article class="pending-upload"><strong>{{ asset.title }}</strong><p>Upload unfinished · original declaration retained.</p><button type="button" [disabled]="privateDocumentUploading()" (click)="resumePrivateUpload(asset)">Resume this upload</button></article>
                  }
                  @if (privateDocumentUploading()) { <div class="upload-progress" role="status" aria-live="polite"><span class="upload-spinner" aria-hidden="true"></span><div><strong>{{ uploadProgress() }}</strong><p>Keep this tab open. Your draft is retained if the connection stops.</p></div></div> }
                  <div class="section-head section-head--small"><span>Public diligence</span><h2>Public documents and sources</h2></div>
                  <p class="field-help">Files in this section are published to IPFS after verification. Use Administrator-only documents above for restricted originals.</p>
                  @if (canEdit()) {
                    <div class="upload-strip">
                      <label class="span-2">Document title<input type="text" [(ngModel)]="documentTitle" /></label>
                      <label>Category<input type="text" [(ngModel)]="documentCategory" /></label>
                      <label class="file-control">File<input type="file" accept="application/pdf,image/*" (change)="uploadDocument($event)" [disabled]="mediaUploading() || documentUploading() || privateDocumentUploading()" /></label>
                    </div>
                  }
                  @if (documentUploading()) { <div class="upload-progress" role="status" aria-live="polite"><span class="upload-spinner" aria-hidden="true"></span><strong>{{ uploadProgress() }}</strong></div> }
                  @if (documentError()) { <p class="inline-error">{{ documentError() }}</p> }
                  <div class="asset-table">
                    @for (asset of draft.documents; track asset.assetId) {
                      <article><div><strong>{{ asset.title }}</strong><span>{{ asset.category }} · {{ asset.mimeType || 'upload pending' }}</span></div><span class="asset-state" [attr.data-state]="assetStatus(asset.assetId)?.state">{{ assetStatus(asset.assetId)?.state || 'DRAFT' }}</span>@if (canEdit()) { <button type="button" (click)="removeDocument($index)">Remove</button> }</article>
                    } @empty { <p class="empty-row">No documents uploaded.</p> }
                  </div>
                  <fieldset class="stacked" [disabled]="!canEdit()">
                    <h3>Disclosures</h3>
                    @for (disclosure of draft.disclosures; track $index) {
                      <div class="inline-row"><textarea rows="2" [(ngModel)]="draft.disclosures[$index]" (ngModelChange)="changed()"></textarea><button type="button" (click)="removeDisclosure($index)">Remove</button></div>
                    }
                    <button class="row-add" type="button" (click)="addDisclosure()">Add disclosure</button>
                    <h3>Data sources</h3>
                    @for (source of draft.dataSources; track $index) {
                      <article class="repeat-row"><div class="field-grid"><label>Name<input type="text" [(ngModel)]="source.name" (ngModelChange)="changed()" /></label><label>As-of date<input type="date" [(ngModel)]="source.asOfDate" (ngModelChange)="changed()" /></label><label class="span-2">HTTPS URL<input type="url" [(ngModel)]="source.url" (ngModelChange)="changed()" /></label></div><button type="button" (click)="removeSource($index)">Remove source</button></article>
                    }
                    <button class="row-add" type="button" (click)="addSource()">Add data source</button>
                    <h3>Property history</h3>
                    @for (event of draft.history; track $index) {
                      <article class="repeat-row"><div class="field-grid"><label>Date<input type="date" [(ngModel)]="event.date" (ngModelChange)="changed()" /></label><label>Title<input type="text" [(ngModel)]="event.title" (ngModelChange)="changed()" /></label><label class="span-2">Detail<textarea rows="3" [(ngModel)]="event.detail" (ngModelChange)="changed()"></textarea></label></div><button type="button" (click)="removeHistory($index)">Remove event</button></article>
                    }
                    <button class="row-add" type="button" (click)="addHistory()">Add history event</button>
                  </fieldset>
                }

                @case ('allocation') {
                  <div class="section-head"><span>Immutable after first proposal</span><h2>Deed allocation</h2></div>
                  <div class="allocation-total" [class.is-complete]="allocationTotalPercent() === 100"><strong>{{ allocationTotalPercent() | number:'1.0-4' }}%</strong><span>{{ allocationTotalPercent() === 100 ? 'Complete' : 'Ownership must total 100%' }}</span></div>
                  <fieldset class="stacked" [disabled]="!canEdit() || collection.allocationLocked">
                    @for (deed of draft.deedAllocation; track $index) {
                      <article class="repeat-row allocation-row">
                        <div class="field-grid"><label>Deed ID<input class="mono" type="text" [(ngModel)]="deed.deedId" (ngModelChange)="changed()" /></label><label>Ownership share (%)<input type="text" inputmode="decimal" [(ngModel)]="displayUnits.deedSharesPercent[$index]" (ngModelChange)="changed()" placeholder="4.00" /></label><label class="span-2">System-derived price<input type="text" [value]="draftDeedPrice($index)" readonly /></label></div>
                        <button type="button" (click)="removeDeed($index)">Remove deed</button>
                      </article>
                    } @empty { <p class="empty-row">No SmartDeeds planned.</p> }
                    <button class="row-add" type="button" (click)="addDeed()">Add SmartDeed</button>
                  </fieldset>
                  @if (collection.allocationLocked) { <aside class="section-note"><strong>Allocation locked</strong><span>The first governed proposal fixed this issuance plan.</span></aside> }
                }

                @case ('review') {
                  <div class="section-head"><span>Publication gate</span><h2>Review and seal</h2></div>
                  <div class="readiness" [class.is-ready]="collection.readiness.ready"><strong>{{ collection.readiness.ready ? 'Ready to seal' : collection.readiness.issues.length + ' checks remain' }}</strong><span>{{ collection.readiness.canonicalByteSize || 0 | number }} / {{ feature()?.maxCanonicalBytes || 24576 | number }} canonical bytes</span></div>
                  @if (isOwner() && (collection.state === 'DRAFT' || collection.state === 'REVIEW')) {
                    <p class="section-note">Sealing opens a 24-hour review for the owner and one other administrator. Both signatures and completion are required within that window. The inbox shows the exact deadline.</p>
                  }
                  @if (collection.readiness.issues.length) {
                    <div class="issue-list">@for (issue of collection.readiness.issues; track $index) { <button type="button" (click)="openIssue(issue.path)"><strong>{{ issue.message }}</strong><span class="mono">{{ issue.path }}</span></button> }</div>
                  }
                  <div class="review-actions">
                    @if (isOwner() && canEdit()) { <button class="btn btn--ghost" type="button" data-ux-action="submit_proposal" (click)="submitForReview()">Submit current revision</button> }
                    @if (!isOwner() && collection.state === 'REVIEW') {
                      <button class="btn btn--ghost" type="button" data-ux-action="submit_proposal" (click)="submitReview('CHANGES_REQUESTED')" [disabled]="reviewBusy()">Request changes</button>
                      <button class="btn btn--primary" type="button" data-ux-action="submit_proposal" (click)="submitReview('APPROVED')" [disabled]="reviewBusy()">Approve revision {{ collection.revision }}</button>
                    }
                    @if (isOwner() && (collection.state === 'DRAFT' || collection.state === 'REVIEW')) { <button class="btn btn--primary" type="button" data-ux-action="seal" (click)="seal()" [disabled]="!collection.readiness.ready || pricingPending() || sealing()">{{ sealing() ? 'Sealing…' : 'Seal immutable dossier' }}</button> }
                    @if (sealError()) { <span class="inline-error">{{ sealError() }}</span> }
                  </div>
                  @if (!isOwner() && collection.state === 'REVIEW') {
                    <label class="full">Review note<textarea rows="3" [(ngModel)]="reviewNote"></textarea></label>
                  }
                  @if (collection.reviews.length) {
                    <div class="asset-table review-history">
                      @for (review of collection.reviews; track review.id) {
                        <article><div><strong>{{ review.decision }}</strong><span class="mono">revision {{ review.collectionRevision }} · {{ review.reviewerSubject }}</span><span>{{ review.note || 'No note' }}</span></div></article>
                      }
                    </div>
                  }
                  <section class="comments">
                    <div class="section-head section-head--small"><span>Team review</span><h2>Comments</h2></div>
                    @for (comment of collection.comments; track comment.id) {
                      <article [class.is-resolved]="comment.resolved"><div><strong>{{ comment.blocking ? 'Blocking · ' : 'Advisory · ' }}{{ comment.section }}</strong><span class="mono">{{ comment.actorSubject }}</span></div><p>{{ comment.body }}</p>@if (!comment.resolved) { <button type="button" (click)="resolveComment(comment.id)">Resolve</button> }</article>
                    }
                    <div class="comment-form"><textarea rows="3" [(ngModel)]="commentBody" placeholder="Add a review comment"></textarea><label class="check-row"><input type="checkbox" [(ngModel)]="commentBlocking" />Blocks sealing</label><button type="button" (click)="addComment()" [disabled]="!commentBody.trim()">Comment</button></div>
                  </section>
                  @if (draft.purpose === 'TEST_ONLY') {
                    <aside class="section-note"><strong>Test edition — unresolved details stay visible</strong><span>Mark each missing legal or diligence field explicitly. Filling it later requires a new revision and review.</span></aside>
                    @for (unknown of draft.unknownFields || []; track $index) {
                      <div class="repeat-row"><label>Unresolved detail<select [(ngModel)]="unknown.path" (ngModelChange)="changed()" [disabled]="!canEdit()">@for (choice of unknownChoices(); track choice.path) { <option [value]="choice.path">{{ choice.label }}</option> }</select></label><label>Why unresolved<textarea [(ngModel)]="unknown.reason" (ngModelChange)="changed()" [disabled]="!canEdit()"></textarea></label><button (click)="removeUnknown($index)" [disabled]="!canEdit()">Remove resolved item</button></div>
                    }
                    <button class="btn btn--ghost" (click)="addUnknown()" [disabled]="!canEdit()">Add unresolved field</button>
                  }
                  <div class="preview-band"><pp-property-dossier [workspace]="previewWorkspace()" /></div>
                  @if (draft.purpose === 'TEST_ONLY' && isOwner() && canEdit()) {
                    <button class="btn btn--primary" (click)="acknowledgePreview()" [disabled]="reviewBusy() || !['idle', 'saved'].includes(saveState())">{{ reviewBusy() ? 'Saving preview review…' : 'I reviewed this public preview' }}</button>
                  }
                }

                @case ('presale') {
                  <div class="section-head"><span>Refundable reservation receipts</span><h2>Voucher presale</h2></div>
                  @if (presale(); as campaign) {
                    <div class="review-actions">
                      <button type="button" class="btn btn--ghost" data-ux-action="check_status" (click)="refreshPresale()" [disabled]="presaleBusy()">Refresh chain status</button>
                      @if (isOwner() && campaign.state === 'PRESALE' && campaign.phaseTransition.status === 'NOT_SUBMITTED') {
                        <button type="button" class="btn btn--primary" (click)="launchPresale()" [disabled]="presaleBusy() || !canLaunchPresale(campaign)">Launch governed sales</button>
                      }
                    </div>
                    <dl class="commitment-grid">
                      <div><dt>Campaign</dt><dd>{{ campaign.state }}</dd></div>
                      <div><dt>Series singleton</dt><dd class="mono">{{ campaign.seriesSingletonId }}</dd></div>
                      <div><dt>Terms hash</dt><dd class="mono">{{ campaign.termsHash }}</dd></div>
                      <div><dt>Launch transaction</dt><dd class="mono">{{ campaign.singletonLaunch.spendBundleId || 'Not submitted' }}</dd></div>
                      <div><dt>Phase transaction</dt><dd class="mono">{{ campaign.phaseTransition.spendBundleId || 'Not submitted' }}</dd></div>
                      <div><dt>Phase confirmation</dt><dd>{{ campaign.phaseTransition.status }}@if (campaign.phaseTransition.confirmedHeight) { · height {{ campaign.phaseTransition.confirmedHeight }} }</dd></div>
                      <div><dt>Inventory</dt><dd>{{ campaign.terms.inventoryCap }} vouchers</dd></div>
                      <div><dt>Paid / awaiting issue</dt><dd>{{ voucherCount('PENDING_ISSUANCE') }}</dd></div>
                      <div><dt>Confirming on Chia</dt><dd>{{ voucherCount('ISSUANCE_SUBMITTED') }}</dd></div>
                      <div><dt>Escrowed</dt><dd>{{ voucherCount('ESCROWED') }}</dd></div>
                      <div><dt>Refunding / refunded</dt><dd>{{ voucherCount('REFUNDING') }} / {{ voucherCount('REFUNDED') }}</dd></div>
                      <div><dt>Redeeming / redeemed</dt><dd>{{ voucherCount('REDEEMING') }} / {{ voucherCount('REDEEMED') }}</dd></div>
                      <div><dt>Sale window</dt><dd>{{ campaign.terms.saleOpen * 1000 | date:'medium' }} – {{ campaign.terms.saleClose * 1000 | date:'medium' }}</dd></div>
                      <div><dt>Refund deadline</dt><dd>{{ campaign.terms.refundDeadline * 1000 | date:'medium' }}</dd></div>
                    </dl>
                    <div class="proposal-list">
                      @for (deed of campaign.terms.deeds; track deed.deedId) {
                        <article>
                          <div><strong class="mono">{{ deed.deedId }}</strong><span>{{ formatMoney(deed.basePriceMinor) }} base + {{ formatMoney(deed.technologyFeeMinor) }} fee</span></div>
                          <span>{{ formatMoney(deed.grossPriceMinor) }}</span>
                        </article>
                      }
                    </div>
                    @if (campaign.vouchers.length) {
                      <div class="asset-table">
                        @for (voucher of campaign.vouchers; track voucher.serial) {
                          <article><div><strong>Voucher {{ voucher.serial + 1 }} · {{ voucher.state }}</strong><span class="mono">{{ voucher.commitmentHash }}</span><span>{{ voucher.paymentRail }} · vault {{ voucher.vaultLauncherId }}</span></div></article>
                        }
                      </div>
                    }
                    @if (isOwner() && campaign.state === 'PRESALE' && campaign.phaseTransition.status === 'NOT_SUBMITTED') {
                      <div class="field-grid">
                        <label class="full">Cancellation reason<input type="text" [(ngModel)]="presaleCancelReason" /></label>
                      </div>
                      <div class="review-actions"><button type="button" class="btn btn--danger" (click)="cancelPresale()" [disabled]="presaleBusy() || !presaleStatusLoaded() || presaleCancelReason.trim().length < 8">Cancel governed presale</button></div>
                    }
                  } @else {
                    <dl class="commitment-grid">
                      <div><dt>Campaign</dt><dd>{{ collection.state !== 'PUBLISHED' ? 'Waiting for governed issuance' : presaleStatusLoaded() ? 'Ready to schedule' : presaleBusy() ? 'Checking reservations…' : 'Reservation status unavailable' }}</dd></div>
                      <div><dt>Inventory</dt><dd>{{ collection.deeds.length }} planned vouchers</dd></div>
                      <div><dt>Eligibility</dt><dd>zkPassport-approved vaults only</dd></div>
                      <div><dt>Delivery deadline</dt><dd>48 hours after mint</dd></div>
                    </dl>
                    @if (isOwner() && collection.state === 'PUBLISHED') {
                      <fieldset class="field-grid">
                        <label>Sale opens<input type="datetime-local" [(ngModel)]="presaleForm.saleOpen" /></label>
                        <label>Sale closes<input type="datetime-local" [(ngModel)]="presaleForm.saleClose" /></label>
                        <label>Refund deadline<input type="datetime-local" [(ngModel)]="presaleForm.refundDeadline" /></label>
                        <label>Launch deadline<input type="datetime-local" [(ngModel)]="presaleForm.launchDeadline" /></label>
                      </fieldset>
                      <div class="review-actions"><button type="button" class="btn btn--primary" data-ux-action="create_presale" (click)="createPresale()" [disabled]="presaleBusy() || !presaleStatusLoaded()">{{ presaleBusy() ? 'Checking reservations…' : 'Create governed presale' }}</button></div>
                    }
                  }
                  @if (presaleError()) {
                    <p class="inline-error" role="status">{{ presaleError() }}</p>
                    <button type="button" class="btn btn--ghost" (click)="refreshPresale()" [disabled]="presaleBusy()">Retry reservation status</button>
                  }
                }

                @case ('sales') {
                  <div class="section-head"><span>System-derived primary terms</span><h2>Sales</h2></div>
                  <div class="proposal-list">
                    @for (deed of collection.deeds; track deed.deedId) {
                      <article><div><strong class="mono">{{ deed.deedId }}</strong><span>{{ sharePercent(deed.sharePpm) }}</span></div><span>{{ purchasePrice(deed) }}</span></article>
                    }
                  </div>
                }

                @case ('progress') {
                  <pp-project-progress-editor [collectionId]="collection.id" />
                }

                @case ('updates') {
                  <div class="section-head"><span>Append-only record</span><h2>Updates</h2></div>
                  @for (seal of collection.retainedSeals || []; track seal.revision) {
                    <section class="locked-state"><strong>Retained sealed revision {{ seal.revision }}</strong>
                      <span>Fee destination corrected in revision {{ seal.correction.nextRevision }}. The original metadata, preview and approvals are retained. Fresh review is required for the corrected revision.</span>
                      <span class="mono">{{ seal.metadataRoot }}</span>
                      <details><summary>Fee destination change</summary><p class="mono">Previous: {{ seal.correction.previousTreasury }}</p><p class="mono">Corrected: {{ seal.correction.treasury }}</p></details>
                    </section>
                  }
                  <div class="asset-table">
                    @for (version of collection.metadataVersions; track version.id) {
                      <article><div><strong>{{ version.kind }}</strong><span class="mono">{{ version.metadataRoot }}</span><span>{{ version.effectiveDate || 'Issuance snapshot' }}</span></div></article>
                    } @empty { <p class="empty-row">No sealed metadata versions.</p> }
                  </div>
                }

                @case ('governance') {
                  <div class="section-head"><span>Independent protocol approval</span><h2>Governance status</h2></div>
                  @if (collection.state === 'DRAFT' || collection.state === 'REVIEW') {
                    <section class="locked-state"><strong>Seal the dossier first</strong><span>Proposal hashes cannot be prepared from mutable metadata.</span></section>
                  } @else {
                    @if(collection.dossier.purpose === 'TEST_ONLY'){
                      <solslot-generation-collection-mint [collection]="collection" />
                    }@else{
                    <dl class="commitment-grid"><div><dt>Metadata root</dt><dd class="mono">{{ collection.metadataRoot }}</dd></div><div><dt>Anchor ID</dt><dd class="mono">{{ collection.metadataAnchorId || 'Assigned by first proposal' }}</dd></div><div><dt>Payload</dt><dd>{{ collection.canonicalByteSize | number }} bytes</dd></div><div><dt>Network</dt><dd>{{ feature()?.network || 'testnet11' }}</dd></div></dl>
                    <div class="wallet-binding"><div><strong>Owner signing member</strong><span class="mono">{{ ownerMemberHash() || 'Not derived' }}</span></div><button type="button" (click)="deriveOwnerHash()" [disabled]="ownerHashBusy()">{{ ownerHashBusy() ? 'Deriving…' : 'Derive from wallet' }}</button></div>
                    @if (governanceError()) { <p class="inline-error">{{ governanceError() }}</p> }
                    <div class="proposal-list">
                      @for (deed of collection.deeds; track deed.deedId) {
                        <article>
                          <div><strong class="mono">{{ deed.deedId }}</strong><span>{{ sharePercent(deed.sharePpm) }} ownership · {{ deed.proposalState }}</span></div>
                          @if (deed.proposalId) { <a [routerLink]="['/admin/mint', deed.proposalId]">Open proposal</a> } @else { <button type="button" (click)="prepareProposal(deed)" [disabled]="!ownerMemberHash() || proposalBusy()">Review proposal</button> }
                        </article>
                      }
                    </div>
                    @if (mintPreview(); as preview) {
                      <section class="sign-review">
                        <div class="section-head section-head--small"><span>Wallet signing review</span><h2>{{ preview.deedId }}</h2></div>
                        <dl class="commitment-grid"><div><dt>Purpose</dt><dd>Publish this SmartDeed for protocol voting</dd></div><div><dt>Financial effect</dt><dd>No customer funds move in this step</dd></div><div><dt>Approval</dt><dd>Protocol governance vote required</dd></div><div><dt>Network</dt><dd>{{ preview.network }}</dd></div></dl>
                        <details class="technical-evidence"><summary>Technical evidence</summary><dl class="commitment-grid"><div><dt>Proposal ID</dt><dd class="mono">{{ preview.proposalId }}</dd></div><div><dt>Metadata root</dt><dd class="mono">{{ preview.metadataRoot }}</dd></div><div><dt>Anchor</dt><dd class="mono">{{ preview.metadataAnchorId || 'This deed launcher' }}</dd></div><div><dt>Payload</dt><dd>{{ preview.canonicalByteSize | number }} bytes</dd></div><div><dt>Estimated consensus cost</dt><dd>{{ preview.estimatedConsensusCost | number }} cost units</dd></div><div><dt>Governance threshold</dt><dd>{{ preview.governanceThreshold | number }} SGT mojos</dd></div><div><dt>Wallet</dt><dd class="mono">{{ preview.walletSubject }}</dd></div></dl></details>
                        <button class="btn btn--primary" type="button" (click)="publishProposal()" [disabled]="proposalBusy()">{{ proposalBusy() ? 'Waiting for wallet…' : 'Sign and publish proposal' }}</button>
                      </section>
                    }
                    @if (publishResult(); as result) { <section class="publish-result" [attr.data-kind]="result.kind"><strong>{{ publishResultTitle(result) }}</strong><span>{{ publishResultDetail(result) }}</span></section> }
                    @if (collection.anchorEvidence.length) { <button class="btn btn--ghost" type="button" data-ux-action="check_status" (click)="refreshEvidence()">Refresh chain reconstruction</button> }
                    }
                    @if (collection.state === 'PUBLISHED' && isOwner() && collection.dossier.purpose !== 'TEST_ONLY') {
                      <section class="amendment-panel">
                        <div class="section-head section-head--small"><span>Owner-signed, not SGT-governed</span><h2>Operational update</h2></div>
                        @if (!amendmentOpen()) {
                          <button class="btn btn--ghost" type="button" (click)="openAmendment()">Draft operational update</button>
                        } @else {
                          <div class="field-grid">
                            <label class="span-2">Investor summary<textarea rows="4" [(ngModel)]="amendmentForm.summary"></textarea></label>
                            <label>Valuation as-of date<input type="date" [(ngModel)]="amendmentForm.valuationAsOfDate" /></label>
                            <label>Market value ($)<input type="text" inputmode="decimal" [(ngModel)]="amendmentForm.marketValueUsd" /></label>
                            <label>Valuation method<input type="text" [(ngModel)]="amendmentForm.valuationMethod" /></label>
                            <label>Valuation source<input type="text" [(ngModel)]="amendmentForm.valuationSource" /></label>
                            <label>Occupancy status<input type="text" [(ngModel)]="amendmentForm.occupancyStatus" /></label>
                            <label>Manager<input type="text" [(ngModel)]="amendmentForm.manager" /></label>
                            <label>Monthly gross rent ($)<input type="text" inputmode="decimal" [(ngModel)]="amendmentForm.monthlyGrossRentUsd" /></label>
                            <label>Annual operating expense ($)<input type="text" inputmode="decimal" [(ngModel)]="amendmentForm.annualOperatingExpenseUsd" /></label>
                            <label class="span-2">Lease summary<textarea rows="4" [(ngModel)]="amendmentForm.leaseSummary"></textarea></label>
                            <label>Effective date<input type="date" [(ngModel)]="amendmentForm.effectiveDate" /></label>
                            <label class="span-2">Reason<textarea rows="3" [(ngModel)]="amendmentForm.reason"></textarea></label>
                          </div>
                          @if (amendmentError()) { <p class="inline-error">{{ amendmentError() }}</p> }
                          <div class="review-actions"><button class="btn btn--ghost" type="button" (click)="amendmentOpen.set(false)">Cancel</button><button class="btn btn--primary" type="button" (click)="publishAmendment()" [disabled]="amendmentBusy()">{{ amendmentBusy() ? 'Waiting for owner signature…' : 'Sign and append update' }}</button></div>
                        }
                      </section>
                    }
                  }
                }
              }

              <nav class="section-progress" aria-label="Property workspace progress">
                <button
                  type="button"
                  class="btn btn--ghost"
                  (click)="moveSection(-1)"
                  [disabled]="activeSectionIndex() === 0"
                >
                  Back
                </button>
                <span>Step {{ activeSectionIndex() + 1 }} of {{ sections.length }}</span>
                <button
                  type="button"
                  class="btn btn--primary"
                  (click)="moveSection(1)"
                  [disabled]="activeSectionIndex() === sections.length - 1"
                >
                  Continue
                </button>
              </nav>
            </section>

            <aside class="review-rail">
              <div><span class="rail-label">Readiness</span><strong>{{ collection.readiness.ready ? 'Ready' : collection.readiness.issues.length + ' checks' }}</strong></div>
              <div><span class="rail-label">Allocation</span><strong>{{ allocationTotalPercent() | number:'1.0-4' }}%</strong></div>
              <div><span class="rail-label">Assets</span><strong>{{ pinnedAssetCount() }} / {{ collection.assets.length }} verified</strong></div>
              <div><span class="rail-label">Open comments</span><strong>{{ openCommentCount() }}</strong></div>
              <button type="button" (click)="activeSection.set('review')">Open review</button>
            </aside>
          </div>
        }
      }
    </main>
  `,
  styles: [
    `
    .upload-progress { display: flex; align-items: center; gap: 1rem; padding: 1.1rem; margin: 1rem 0; border: 1px solid #345e48; border-radius: .75rem; background: #112b22; color: #dff8e9; }
    .upload-progress p, .pending-upload p { margin: .35rem 0; font-size: .875rem; }
    .upload-spinner { flex: 0 0 1.25rem; height: 1.25rem; border: 2px solid #345e48; border-top-color: #8be7b1; border-radius: 50%; animation: upload-spin 1s linear infinite; }
    .pending-upload { margin: 1rem 0; padding: 1rem; border: 1px solid #345e48; border-radius: .75rem; }
    @keyframes upload-spin { to { transform: rotate(360deg); } }
    @media (prefers-reduced-motion: reduce) { .upload-spinner { animation: none; } }

      .editor-shell { max-width:1500px; margin:0 auto; padding:1rem var(--pad-x) 5rem; }
      .editor-header { display:flex; align-items:center; justify-content:space-between; gap:1rem; min-height:4.5rem; border-bottom:1px solid var(--border); }
      .title-block,.header-actions,.title-block > div { display:flex; align-items:center; gap:1rem; min-width:0; }
      .title-block > a { color:var(--accent); font-size:.68rem; }
      .title-block h1 { max-width:35rem; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; font:600 1rem var(--font-sans); letter-spacing:0; }
      .title-block p { color:var(--muted); font-size:.58rem; }
      .state { padding:.25rem .4rem; border:1px solid var(--border); border-radius:4px; color:var(--muted); font:600 .54rem var(--font-mono); }
      .state[data-state='SEALED'],.state[data-state='PUBLISHED'] { color:var(--accent); border-color:rgba(124,255,178,.3); }
      .save-state { color:var(--muted); font:.62rem var(--font-mono); }
      .save-state[data-state='error'],.save-state[data-state='conflict'] { color:#ffaaa1; }
      .editor-layout { display:grid; grid-template-columns:12rem minmax(0,1fr) 13rem; gap:1.25rem; padding-top:1.25rem; }
      .section-nav { position:sticky; top:5.75rem; align-self:start; display:grid; }
      .section-group { margin:1rem .65rem .35rem; color:#77a393; font:700 .54rem var(--font-mono); text-transform:uppercase; }
      .section-group:first-child { margin-top:0; }
      .section-nav button { display:flex; align-items:center; justify-content:space-between; gap:.5rem; padding:.6rem .65rem; border:0; border-left:2px solid transparent; background:none; color:var(--muted); text-align:left; font-size:.68rem; cursor:pointer; }
      .section-nav button.is-active { color:var(--text); border-left-color:var(--accent); background:rgba(124,255,178,.05); }
      .section-nav button.has-issues small { color:#ffaaa1; }
      .editor-main { min-width:0; padding:0 1.25rem 3rem; border-inline:1px solid var(--border); }
      .section-progress { display:grid; grid-template-columns:auto 1fr auto; align-items:center; gap:1rem; margin-top:2rem; padding-top:1rem; border-top:1px solid var(--border); }
      .section-progress span { color:var(--muted); font:.65rem var(--font-mono); text-align:center; }
      .section-head { margin-bottom:1.25rem; padding-bottom:.75rem; border-bottom:1px solid var(--border); }
      .section-head span,.rail-label { color:var(--accent); font:600 .57rem var(--font-mono); text-transform:uppercase; letter-spacing:.12em; }
      .section-head h2 { margin-top:.3rem; font:600 1.55rem var(--font-sans); letter-spacing:0; }
      .section-head--small h2 { font-size:1rem; }
      fieldset,.field-grid { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:1rem; margin:0; padding:0; border:0; }
      fieldset h3 { grid-column:1/-1; margin:1rem 0 0; font:600 .82rem var(--font-sans); letter-spacing:0; }
      fieldset.stacked { grid-template-columns:1fr; }
      .field-help { margin:0; color:var(--muted); font-size:.7rem; line-height:1.6; }
      .technical-evidence { margin-top:1rem; border:1px solid var(--border); padding:.75rem; }
      .technical-evidence summary { cursor:pointer; color:var(--muted); font:.65rem var(--font-mono); }
      .technical-evidence .commitment-grid { margin-top:.75rem; }
      label { display:grid; align-content:start; gap:.35rem; color:var(--muted); font-size:.66rem; }
      input,textarea,select { min-width:0; border-radius:5px; font-size:.76rem; }
      input[type='number'],input[type='date'],input[type='url'] { width:100%; border:1px solid rgba(246,241,232,.18); border-radius:5px; background:rgba(0,0,0,.22); color:var(--text); padding:.78rem .85rem; }
      textarea { resize:vertical; }
      .full,.span-2 { grid-column:1/-1; }
      .review-rail { position:sticky; top:5.75rem; align-self:start; display:grid; gap:1px; border:1px solid var(--border); background:var(--border); }
      .review-rail > div { display:flex; flex-direction:column; padding:.75rem; background:var(--bg-2); }
      .review-rail strong { margin-top:.2rem; font-size:.72rem; }
      .review-rail button,.row-add,.row-remove,.repeat-row > button,.inline-row button,.asset-table button,.proposal-list button,.proposal-list a,.wallet-binding button,.comments button,.issue-list button,.conflict-bar button { border:1px solid var(--border); border-radius:4px; background:none; color:var(--text); padding:.55rem .7rem; font:600 .61rem var(--font-mono); cursor:pointer; }
      .review-rail > button { border:0; border-top:1px solid var(--border); border-radius:0; background:var(--bg-2); color:var(--accent); }
      .asset-table,.proposal-list,.issue-list { display:grid; gap:1px; background:var(--border); border:1px solid var(--border); }
      .asset-table article,.proposal-list article { display:grid; grid-template-columns:1fr auto auto; align-items:center; gap:1rem; padding:.85rem; background:var(--bg-2); }
      .asset-table article > div,.proposal-list article > div { display:flex; flex-direction:column; min-width:0; }
      .asset-table span,.proposal-list span { color:var(--muted); font-size:.62rem; }
      .asset-state { color:#ffd071 !important; font:600 .58rem var(--font-mono); }
      .asset-state[data-state='PINNED'] { color:var(--accent) !important; }
      .asset-state[data-state='VERIFIED'] { color:var(--accent) !important; }
      .private-head { margin-top:2rem; }
      .repeat-row { display:grid; grid-template-columns:1fr auto; align-items:end; gap:1rem; padding:1rem; border:1px solid var(--border); border-radius:6px; }
      .inline-row { display:grid; grid-template-columns:1fr auto; align-items:start; gap:.75rem; }
      .allocation-total,.readiness { display:flex; align-items:center; justify-content:space-between; gap:1rem; margin-bottom:1rem; padding:.85rem 1rem; border:1px solid rgba(255,170,161,.35); border-radius:6px; background:rgba(255,170,161,.05); font-size:.7rem; }
      .allocation-total.is-complete,.readiness.is-ready { border-color:rgba(124,255,178,.35); background:rgba(124,255,178,.05); }
      .issue-list button { display:flex; flex-direction:column; align-items:flex-start; border:0; border-radius:0; background:var(--bg-2); text-align:left; }
      .issue-list span { color:var(--muted); }
      .review-actions { display:flex; align-items:center; gap:.75rem; margin:1rem 0 2rem; }
      .comments { padding-top:1rem; border-top:1px solid var(--border); }
      .comments article { display:grid; grid-template-columns:11rem 1fr auto; gap:1rem; padding:.85rem 0; border-bottom:1px solid var(--border); font-size:.7rem; }
      .comments article.is-resolved { opacity:.55; }
      .comments article div { display:flex; flex-direction:column; }
      .comments article span { color:var(--muted); overflow:hidden; text-overflow:ellipsis; }
      .comment-form { display:grid; grid-template-columns:1fr auto; gap:.75rem; margin-top:1rem; }
      .preview-band { margin-top:2rem; padding-top:1rem; border-top:1px solid var(--border); }
      .commitment-grid { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:1px; margin:0 0 1rem; border:1px solid var(--border); background:var(--border); }
      .commitment-grid div { min-width:0; padding:.8rem; background:var(--bg-2); }
      .commitment-grid dt { color:var(--muted); font:.56rem var(--font-mono); text-transform:uppercase; }
      .commitment-grid dd { margin:.3rem 0 0; overflow-wrap:anywhere; font-size:.7rem; }
      .wallet-binding { display:flex; align-items:center; justify-content:space-between; gap:1rem; margin:1rem 0; padding:.85rem; border:1px solid var(--border); }
      .wallet-binding div { display:flex; flex-direction:column; min-width:0; }
      .wallet-binding span { color:var(--muted); overflow:hidden; text-overflow:ellipsis; }
      .sign-review { margin-top:1rem; padding:1rem; border:1px solid rgba(124,255,178,.3); border-radius:6px; background:rgba(124,255,178,.04); }
      .publish-result { display:flex; flex-direction:column; gap:.25rem; margin-top:1rem; padding:.85rem; border-left:2px solid #ffaaa1; background:rgba(255,170,161,.05); font-size:.7rem; }
      .publish-result[data-kind='submitted'] { border-left-color:var(--accent); background:rgba(124,255,178,.05); }
      .publish-result span { color:var(--muted); }
      .amendment-panel { margin-top:2rem; padding-top:1.25rem; border-top:1px solid var(--border); }
      .page-state { display:flex; min-height:65vh; flex-direction:column; align-items:center; justify-content:center; gap:.75rem; color:var(--muted); text-align:center; }
      .page-state--error strong { color:#ffaaa1; }
      @media (max-width:1100px) { .editor-layout { grid-template-columns:10rem minmax(0,1fr); } .review-rail { display:none; } }
      @media (max-width:760px) { .editor-header { position:static; align-items:flex-start; flex-direction:column; padding:.75rem 0; } .title-block { align-items:flex-start; flex-direction:column; width:100%; } .title-block > div { align-items:flex-start; flex-direction:column; gap:.25rem; width:100%; } .title-block h1 { max-width:100%; white-space:normal; overflow-wrap:anywhere; } .editor-layout { grid-template-columns:1fr; } .section-nav { position:static; display:flex; overflow-x:auto; border-bottom:1px solid var(--border); } .section-group { display:none; } .section-nav button { flex:0 0 auto; border-left:0; border-bottom:2px solid transparent; } .section-nav button.is-active { border-bottom-color:var(--accent); } .editor-main { padding-inline:0; border:0; } fieldset,.field-grid,.upload-strip,.commitment-grid { grid-template-columns:1fr; } .span-2,.full { grid-column:auto; } .comments article,.asset-table article,.proposal-list article { grid-template-columns:1fr; } }
    `,
  ],
})
export class CollectionEditorComponent implements OnDestroy {
  private readonly journey = inject(JourneyTelemetryService);
  readonly refresh = inject(AdminStatusRefresh);
  private readonly route = inject(ActivatedRoute);
  private readonly api = inject(CollectionApiService);
  private readonly session = inject(AdminSessionService);
  private readonly mint = inject(CollectionMintCoordinatorService);
  private readonly amendments = inject(PropertyAmendmentService);

  readonly sections: Array<{ id: EditorSection; label: string; group: string }> = [
    { id: 'classification', label: 'Property type', group: 'Start' },
    { id: 'overview', label: 'Summary', group: 'Start' },
    { id: 'team', label: 'Sponsor & builder', group: 'Start' },
    { id: 'property', label: 'Facts & location', group: 'Property' },
    { id: 'project', label: 'Project diligence', group: 'Property' },
    { id: 'media', label: 'Photos & media', group: 'Property' },
    { id: 'economics', label: 'Financials', group: 'Due diligence' },
    { id: 'operations', label: 'Operations', group: 'Due diligence' },
    { id: 'legal', label: 'Legal structure', group: 'Due diligence' },
    { id: 'risks', label: 'Risks', group: 'Due diligence' },
    { id: 'documents', label: 'Documents', group: 'Due diligence' },
    { id: 'allocation', label: 'SmartDeed plan', group: 'Issuance' },
    { id: 'review', label: 'Review & approval', group: 'Issuance' },
    { id: 'governance', label: 'Governance', group: 'Issuance' },
    { id: 'presale', label: 'Reservations', group: 'Customer operations' },
    { id: 'sales', label: 'Pricing', group: 'Customer operations' },
    { id: 'progress', label: 'Project progress', group: 'Customer operations' },
    { id: 'updates', label: 'Metadata history', group: 'Customer operations' },
  ];
  readonly workspace = signal<CollectionWorkspace | null>(null);
  readonly feature = signal<CollectionFeatureStatus | null>(null);
  readonly profiles = signal<CollectionProfiles | null>(null);
  readonly activeSection = signal<EditorSection>('classification');
  readonly loading = signal(true);
  readonly loadError = signal<string | null>(null);
  readonly saveState = signal<SaveState>('idle');
  readonly saveError = signal<string | null>(null);
  readonly sealing = signal(false);
  readonly treasuryBusy = signal(false);
  readonly treasuryError = signal<string | null>(null);
  readonly sealError = signal<string | null>(null);
  readonly mediaUploading = signal(false);
  readonly mediaError = signal<string | null>(null);
  readonly documentUploading = signal(false);
  readonly uploadProgress = signal('');
  privateResumeAssetId: string | null = null;
  readonly documentError = signal<string | null>(null);
  readonly privateDocumentUploading = signal(false);
  readonly privateDocumentError = signal<string | null>(null);
  readonly ownerMemberHash = signal('');
  readonly ownerHashBusy = signal(false);
  readonly governanceError = signal<string | null>(null);
  readonly proposalBusy = signal(false);
  readonly mintPreview = signal<CollectionMintPreview | null>(null);
  readonly publishResult = signal<PublishRunResult | null>(null);
  readonly conflictServer = signal<CollectionWorkspace | null>(null);
  readonly amendmentOpen = signal(false);
  readonly amendmentBusy = signal(false);
  readonly amendmentError = signal<string | null>(null);
  readonly reviewBusy = signal(false);
  readonly presale = signal<PresaleSeries | null>(null);
  readonly presaleBusy = signal(false);
  readonly presaleStatusLoaded = signal(false);
  readonly presaleError = signal<string | null>(null);

  draftModel: PropertyDossierDraftV1 | null = null;
  displayUnits: CollectionDisplayUnits = emptyCollectionDisplayUnits();
  mediaRole: 'hero' | 'gallery' | 'site' | 'rendering' | 'plan' | 'floorplan' | 'other' = 'hero';
  mediaAlt = '';
  documentTitle = '';
  documentCategory = 'legal';
  privateDocumentTitle = '';
  privateDocumentCategory = 'unredacted-original';
  commentBody = '';
  commentBlocking = true;
  reviewNote = '';
  amendmentForm: OperationalUpdateForm = emptyOperationalUpdate();
  presaleForm: PresaleScheduleForm = defaultPresaleSchedule();
  presaleCancelReason = '';

  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private editGeneration = 0;
  private activeSave: Promise<boolean> | null = null;
  private saveQueued = false;
  private absentPresale: {id: string; until: number} | null = null;
  private contextLoadedAt = 0;

  constructor() {
    this.refresh.start(() => this.reload(), () => {
      if (!this.session.isAuthenticated()) return 'Sign in again to update this property.';
      if (['dirty', 'saving', 'error', 'conflict'].includes(this.saveState())) return 'Updates paused to protect your unsaved fields.';
      if (this.treasuryBusy() || this.mediaUploading() || this.documentUploading() || this.privateDocumentUploading() || this.proposalBusy() || this.sealing() || this.reviewBusy() || this.presaleBusy() || this.amendmentBusy() || this.amendmentOpen() || this.mintPreview()) return 'Updates paused while you review or complete an action.';
      return null;
    }, () => this.workspace()?.deeds.some(deed => !['PLANNED', 'EXECUTED'].includes(deed.proposalState)) ?? false);
  }

  ngOnDestroy(): void {
    if (this.saveTimer) clearTimeout(this.saveTimer);
  }

  async reload(forceContext = false): Promise<void> {
    if (this.draftModel && ['dirty', 'saving', 'error', 'conflict'].includes(this.saveState())) {
      if (!(await this.saveNow(false, true))) return;
    }
    const generation = this.editGeneration;
    const id = this.route.snapshot.paramMap.get('id');
    if (!id) {
      this.loadError.set('Missing collection identifier.');
      this.loading.set(false);
      return;
    }
    this.loading.set(!this.workspace());
    this.loadError.set(null);
    try {
      if (forceContext) this.absentPresale = null;
      const reuseContext = !forceContext && this.contextLoadedAt > Date.now() - 60_000;
      const [feature, profiles, collection] = await Promise.all([
        reuseContext ? Promise.resolve(this.feature()) : this.api.featureStatus(),
        reuseContext ? Promise.resolve(this.profiles()) : this.api.profiles(),
        this.api.get(id),
      ]);
      this.feature.set(feature);
      this.profiles.set(profiles);
      if (!reuseContext) this.contextLoadedAt = Date.now();
      if (generation === this.editGeneration) this.applyWorkspace(collection);
      // Reservations are available only after issuance. Their availability must
      // not prevent loading or editing the independently authenticated property.
      this.loading.set(false);
      if (collection.state === 'PUBLISHED') await this.refreshPresale();
      else {
        this.presale.set(null);
        this.presaleError.set(null);
        this.presaleStatusLoaded.set(false);
      }
    } catch (error) {
      if (!this.workspace()) this.loadError.set(formatError(error));
      throw error;
    } finally {
      this.loading.set(false);
    }
  }

  canEdit(): boolean {
    const state = this.workspace()?.state;
    return state === 'DRAFT' || state === 'REVIEW';
  }

  pricingPending(): boolean {
    const offering = this.draftModel?.offering;
    return Boolean(offering?.targetRaiseMinor && offering.targetRaiseMinor !== '0' &&
      (!offering.parValueMojos || (this.draftModel?.purpose === 'TEST_ONLY' &&
        (!this.draftModel.pricingRoundHash || this.workspace()?.readiness.issues.some(i => i.code === 'PRICING_RECEIPT_REQUIRED')))));
  }

  async refreshPricing(): Promise<void> {
    if (!this.canEdit() || !['idle', 'saved'].includes(this.saveState())) return;
    if (this.draftModel?.purpose === 'TEST_ONLY') {
      if (!this.isOwner() || !this.workspace()) return;
      this.saveState.set('saving');
      this.saveError.set(null);
      try {
        this.applyWorkspace(await this.api.applyTestPricing(this.workspace()!));
      } catch (error) {
        this.saveError.set(formatError(error));
        this.saveState.set(error instanceof HttpErrorResponse && error.status === 409 ? 'conflict' : 'error');
      }
      return;
    }
    this.editGeneration += 1;
    this.saveState.set('dirty');
    await this.saveNow();
  }

  assetClassLabel(assetClass: string): string {
    const labels: Record<string, string> = {
      'RWA-RE-RES': 'Residential',
      'RWA-RE-MFR': 'Multifamily',
      'RWA-RE-COM': 'Commercial',
      'RWA-RE-IND': 'Industrial',
      'RWA-RE-HOS': 'Hospitality',
      'RWA-RE-LAND': 'Land',
      'RWA-RE-MIX': 'Mixed-use',
    };
    return labels[assetClass] || assetClass;
  }

  humanize(value: string): string {
    return value.split('-').map((part) => part ? part[0].toUpperCase() + part.slice(1) : part).join(' ');
  }

  activeSectionIndex(): number {
    const index = this.sections.findIndex((section) => section.id === this.activeSection());
    return index < 0 ? 0 : index;
  }

  showSectionGroup(index: number): boolean {
    return index === 0 || this.sections[index - 1]?.group !== this.sections[index]?.group;
  }

  moveSection(direction: -1 | 1): void {
    const next = this.sections[this.activeSectionIndex() + direction];
    if (!next) return;
    this.activeSection.set(next.id);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  availableSubtypes(): string[] {
    const selected = this.draftModel?.classification?.assetClass;
    return this.profiles()?.assetClasses.find((item) => item.id === selected)?.subtypes || [];
  }

  classificationChanged(): void {
    const draft = this.draftModel;
    const classification = draft?.classification;
    if (!draft || !classification) return;
    const subtypes = this.availableSubtypes();
    if (classification.propertySubtype && !subtypes.includes(classification.propertySubtype)) {
      classification.propertySubtype = undefined;
    }
    draft.offering ||= {};
    draft.offering.assetClass = classification.assetClass;
    if (classification.propertySubtype) {
      draft.property ||= { address: {} };
      draft.property.propertyType = classification.propertySubtype;
    }
    this.syncTrustedTreasury();
    this.addCanonicalDiligenceReferences();
    this.changed();
  }

  hasOverlay(overlay: string): boolean {
    return this.draftModel?.classification?.programOverlays.includes(
      overlay as 'affordable-housing' | 'senior-housing',
    ) || false;
  }

  toggleOverlay(overlay: string, event: Event): void {
    const selected = (event.target as HTMLInputElement).checked;
    const overlays = this.draftModel?.classification?.programOverlays;
    if (!overlays) return;
    const typed = overlay as 'affordable-housing' | 'senior-housing';
    if (selected && !overlays.includes(typed)) overlays.push(typed);
    if (!selected) this.draftModel!.classification!.programOverlays = overlays.filter((item) => item !== typed);
    this.addCanonicalDiligenceReferences();
    this.changed();
  }

  requiredDiligenceKeys(): string[] {
    const profile = this.profiles();
    const classification = this.draftModel?.classification;
    if (!profile || !classification?.assetClass || !classification.projectStage) return [];
    const keys = new Set(profile.diligence.common);
    for (const key of profile.diligence.byAssetClass[classification.assetClass] || []) keys.add(key);
    for (const key of profile.diligence.byProjectStage[classification.projectStage] || []) keys.add(key);
    for (const overlay of classification.programOverlays) {
      for (const key of profile.diligence.byProgramOverlay[overlay] || []) keys.add(key);
    }
    return [...keys].sort();
  }

  diligenceValue(key: string): string { return this.diligenceItem(key).value || ''; }
  canonicalDiligenceSection(key: string): EditorSection | null {
    if (this.draftModel?.purpose !== 'TEST_ONLY') return null;
    return ({valuation: 'economics', 'as-completed-valuation': 'economics', debt: 'economics',
      occupancy: 'operations', 'building-details': 'property'} as Record<string, EditorSection>)[key] || null;
  }
  diligenceDate(key: string): string { return this.diligenceItem(key).asOfDate || ''; }
  diligenceUnit(key: string): string { return this.diligenceItem(key).unit || ''; }

  private addCanonicalDiligenceReferences(): void {
    if (this.draftModel?.purpose !== 'TEST_ONLY') return;
    const references: Record<string, string[]> = {
      valuation: ['/valuation', '/valuationBasis', '/valuationEvidence'],
      'as-completed-valuation': ['/valuation', '/valuationBasis', '/valuationEvidence'],
      debt: ['/capital'], occupancy: ['/operations/occupancyStatus'], 'building-details': ['/property'],
    };
    // Only explicit classification edits call this. Rendering and background
    // refresh cannot change metadata or invalidate a review. Existing entries,
    // including conflicting copied values, remain visible to server validation.
    for (const key of this.requiredDiligenceKeys()) {
      if (references[key] && !this.draftModel.diligence.some(item => item.key === key)) {
        this.draftModel.diligence.push({key, references: [...references[key]], evidenceAssetIds: []});
      }
    }
  }

  setDiligenceValue(key: string, value: string): void { this.diligenceItem(key, true).value = value; this.changed(); }
  setDiligenceDate(key: string, value: string): void { this.diligenceItem(key, true).asOfDate = value || undefined; this.changed(); }
  setDiligenceUnit(key: string, value: string): void { this.diligenceItem(key, true).unit = value || undefined; this.changed(); }

  private diligenceItem(key: string, create = false): PropertyDossierDraftV1['diligence'][number] {
    const draft = this.draftModel;
    if (!draft) return { key, evidenceAssetIds: [] };
    let item = draft.diligence.find((candidate) => candidate.key === key);
    if (!item) {
      item = { key, evidenceAssetIds: [] };
      if (create) draft.diligence.push(item);
    }
    return item;
  }

  private syncTrustedTreasury(): void {
    if (this.workspace()?.generationId || this.draftModel?.purpose === 'TEST_ONLY' || !this.canEdit()) return;
    const treasury = this.mint.trustedProtocolTreasuryPuzzleHash();
    if (treasury && this.draftModel?.offering) this.draftModel.offering.royaltyPuzhash = treasury;
  }

  verifiedGenerationTreasury(): string | null {
    const workspace = this.workspace(), authority = this.feature()?.mintAuthority;
    return workspace?.generationId && this.feature()?.network === 'testnet11' &&
      authority?.network === 'testnet11' && authority.generationId === workspace.generationId &&
      /^0x[0-9a-f]{64}$/.test(authority.treasuryPuzzleHash) ? authority.treasuryPuzzleHash : null;
  }

  generationTreasuryIssue(): string | null {
    if (!this.workspace()?.generationId || this.draftModel?.purpose !== 'TEST_ONLY') return null;
    const treasury = this.verifiedGenerationTreasury();
    if (!treasury) return 'The current generation fee destination is unavailable. Refresh before reviewing or sealing.';
    return this.draftModel.offering?.royaltyPuzhash !== treasury ?
      'This record uses a fee destination from a different protocol generation. It cannot be minted until a corrected revision is reviewed.' : null;
  }

  async applyGenerationTreasury(): Promise<void> {
    const collection=this.workspace(),treasury=this.verifiedGenerationTreasury();
    if (!collection || !treasury || !this.isOwner() || this.treasuryBusy() || !this.feature()?.metadataEnabled || !this.generationTreasuryIssue()) return;
    this.treasuryBusy.set(true);this.treasuryError.set(null);
    try {
      if (collection.state==='SEALED') {
        this.applyWorkspace(await this.api.correctTestTreasury(collection,treasury));
      } else if (this.canEdit() && this.draftModel?.offering) {
        this.draftModel.offering.royaltyPuzhash=treasury;this.changed();await this.saveNow();
      }
    } catch (error) {this.treasuryError.set(formatError(error));}
    finally {this.treasuryBusy.set(false);}
  }

  isOwner(): boolean {
    const owner = this.workspace()?.ownerSubject.toLowerCase();
    const subject = this.session.subject()?.toLowerCase();
    return Boolean(owner && subject && owner === subject);
  }

  changed(): void {
    if (!this.canEdit()) return;
    this.editGeneration += 1;
    this.saveQueued = Boolean(this.activeSave);
    this.saveState.set('dirty');
    this.scheduleSave();
  }

  async saveNow(submitForReview = false, force = false): Promise<boolean> {
    if (!this.canEdit() || !this.draftModel || !this.workspace()) return true;
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    if (this.activeSave) {
      if (!(await this.activeSave)) return false;
      return submitForReview || this.saveState() === 'dirty'
        ? this.saveNow(submitForReview, false)
        : this.saveState() !== 'error' && this.saveState() !== 'conflict';
    }
    // A clean forced save must retain the reviewed values and revision. In
    // particular, sealing must not request a new oracle conversion or PUT.
    const clean = ['idle', 'saved'].includes(this.saveState());
    if (clean && (!submitForReview || this.workspace()!.state === 'REVIEW')) return true;
    const task = this.performSave(submitForReview);
    this.activeSave = task;
    try {
      return await task;
    } finally {
      this.activeSave = null;
      if (this.saveQueued && this.saveState() !== 'conflict') {
        this.saveQueued = false;
        this.scheduleSave(120);
      }
    }
  }

  async resolveConflict(choice: 'reload' | 'overwrite'): Promise<void> {
    const latest = this.conflictServer();
    if (!latest || !this.draftModel) return;
    if (choice === 'reload') {
      this.applyWorkspace(latest);
      return;
    }
    this.draftModel.revision = latest.revision;
    this.workspace.set({ ...latest, dossier: this.draftModel });
    this.conflictServer.set(null);
    this.saveState.set('dirty');
    await this.saveNow(false, true);
  }

  async submitForReview(): Promise<void> {
    await this.saveNow(true, true);
  }

  async seal(): Promise<void> {
    this.sealError.set(null);
    this.sealing.set(true);
    try {
      if (!(await this.saveNow())) return;
      const collection = this.workspace();
      if (!collection) return;
      if (this.generationTreasuryIssue()) {
        this.sealError.set(this.generationTreasuryIssue());return;
      }
      if (this.pricingPending()) {
        this.sealError.set('Your dollar figures are saved. Refresh pricing after the signed XCH price feed is available, then review the updated revision before sealing.');
        this.activeSection.set('economics');
        return;
      }
      if (!collection.readiness.ready) {
        this.sealError.set('Resolve the current review checks before sealing. Any changed fields need approval of the saved revision.');
        this.activeSection.set('review');
        return;
      }
      this.applyWorkspace(await this.api.seal(collection.id, collection.revision));
      this.activeSection.set('governance');
    } catch (error) {
      this.sealError.set(formatError(error));
    } finally {
      this.sealing.set(false);
    }
  }

  async uploadMedia(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    const collection = this.workspace();
    if (!file || !collection || !this.draftModel) return;
    if (!this.mediaAlt.trim()) {
      this.mediaError.set('Alt text is required.');
      input.value = '';
      return;
    }
    const mediaRole = this.mediaRole;
    this.mediaUploading.set(true);
    this.mediaError.set(null);
    try {
      const assetId = uniqueAssetId(file.name, 'media');
      const asset = await this.api.uploadAsset(collection.id, file, {
        assetId,
        kind: 'MEDIA',
        role: mediaRole,
        alt: this.mediaAlt.trim(),
      }, collection.assets, label => this.uploadProgress.set(label));
      if (!this.draftModel.media.some(item => item.assetId === asset.assetId)) this.draftModel.media.push({
        assetId: asset.assetId,
        role: mediaRole,
        alt: asset.alt || this.mediaAlt.trim(),
        uris: verifiedUris(asset),
        sha256: asset.actualSha256 || undefined,
        cid: asset.ipfsCid || undefined,
        mimeType: asset.actualMimeType || undefined,
        byteSize: asset.actualByteSize || undefined,
      });
      this.mediaAlt = '';
      this.changed();
      await this.saveNow(false, true);
    } catch (error) {
      this.mediaError.set(uploadError(error));
    } finally {
      this.mediaUploading.set(false);
      input.value = '';
    }
  }

  async uploadDocument(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    const collection = this.workspace();
    if (!file || !collection || !this.draftModel) return;
    if (!this.documentTitle.trim() || !this.documentCategory.trim()) {
      this.documentError.set('Document title and category are required.');
      input.value = '';
      return;
    }
    this.documentUploading.set(true);
    this.documentError.set(null);
    try {
      const assetId = uniqueAssetId(file.name, 'document');
      const asset = await this.api.uploadAsset(collection.id, file, {
        assetId,
        kind: 'DOCUMENT',
        title: this.documentTitle.trim(),
        category: this.documentCategory.trim(),
      }, collection.assets, label => this.uploadProgress.set(label));
      if (!this.draftModel.documents.some(item => item.assetId === asset.assetId)) this.draftModel.documents.push({
        assetId: asset.assetId,
        title: asset.title || this.documentTitle.trim(),
        category: asset.category || this.documentCategory.trim(),
        uris: verifiedUris(asset),
        sha256: asset.actualSha256 || undefined,
        cid: asset.ipfsCid || undefined,
        mimeType: asset.actualMimeType || undefined,
        byteSize: asset.actualByteSize || undefined,
      });
      this.documentTitle = '';
      this.changed();
      await this.saveNow(false, true);
    } catch (error) {
      this.documentError.set(uploadError(error));
    } finally {
      this.documentUploading.set(false);
      input.value = '';
    }
  }

  async uploadPrivateDocument(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    const collection = this.workspace();
    if (!file || !collection || !this.draftModel) return;
    if (!this.privateDocumentTitle.trim() || !this.privateDocumentCategory.trim()) {
      this.privateDocumentError.set('Private document title and category are required.');
      input.value = '';
      return;
    }
    this.privateDocumentUploading.set(true);
    this.privateDocumentError.set(null);
    try {
      const assetId = this.privateResumeAssetId || uniqueAssetId(file.name, 'private-document');
      this.privateResumeAssetId = assetId;
      const asset = await this.api.uploadAsset(collection.id, file, {
        assetId,
        kind: 'DOCUMENT',
        title: this.privateDocumentTitle.trim(),
        category: this.privateDocumentCategory.trim(),
        visibility: 'PRIVATE',
      }, collection.assets, label => this.uploadProgress.set(label));
      if (!this.draftModel.privateDocuments.some(item => item.assetId === asset.assetId)) this.draftModel.privateDocuments.push({
        assetId: asset.assetId,
        title: asset.title || this.privateDocumentTitle.trim(),
        category: asset.category || this.privateDocumentCategory.trim(),
        sha256: asset.actualSha256 || undefined,
        mimeType: asset.actualMimeType || undefined,
        byteSize: asset.actualByteSize || undefined,
      });
      this.privateDocumentTitle = '';
      this.privateResumeAssetId = null;
      this.changed();
      await this.saveNow(false, true);
    } catch (error) {
      this.privateDocumentError.set(uploadError(error));
    } finally {
      this.privateDocumentUploading.set(false);
      input.value = '';
    }
  }

  pendingPrivateAssets(): CollectionAsset[] {
    return (this.workspace()?.assets || []).filter(asset => asset.visibility === 'PRIVATE'
      && asset.state !== 'VERIFIED' && !this.draftModel?.privateDocuments.some(item => item.assetId === asset.assetId));
  }

  resumePrivateUpload(asset: CollectionAsset): void {
    this.privateResumeAssetId = asset.assetId;
    this.privateDocumentTitle = asset.title || '';
    this.privateDocumentCategory = asset.category || '';
    this.privateDocumentError.set(null);
  }

  clearPrivateUploadSelection(): void {
    this.privateResumeAssetId = null;
    this.privateDocumentTitle = '';
    this.privateDocumentCategory = 'unredacted-original';
    this.privateDocumentError.set(null);
  }

  async openPrivateDocument(assetId: string): Promise<void> {
    const collection = this.workspace();
    if (!collection) return;
    this.privateDocumentError.set(null);
    try {
      const access = await this.api.privateDownload(collection.id, assetId);
      window.open(access.downloadUrl, '_blank', 'noopener,noreferrer');
    } catch (error) {
      this.privateDocumentError.set(formatError(error));
    }
  }

  removeMedia(index: number): void { this.draftModel?.media.splice(index, 1); this.changed(); }
  removeDocument(index: number): void { this.draftModel?.documents.splice(index, 1); this.changed(); }
  removePrivateDocument(index: number): void { this.draftModel?.privateDocuments.splice(index, 1); this.changed(); }
  addRisk(): void { this.draftModel?.risks.push({ severity: 'medium' }); this.changed(); }
  removeRisk(index: number): void { this.draftModel?.risks.splice(index, 1); this.changed(); }
  addPlannedUse(): void {
    this.draftModel?.capital?.plannedUses.push({});
    this.displayUnits.plannedUseUsd.push('');
    this.changed();
  }
  removePlannedUse(index: number): void {
    this.draftModel?.capital?.plannedUses.splice(index, 1);
    this.displayUnits.plannedUseUsd.splice(index, 1);
    this.changed();
  }
  addDisclosure(): void { this.draftModel?.disclosures.push(''); this.changed(); }
  removeDisclosure(index: number): void { this.draftModel?.disclosures.splice(index, 1); this.changed(); }
  addSource(): void { this.draftModel?.dataSources.push({}); this.changed(); }
  removeSource(index: number): void { this.draftModel?.dataSources.splice(index, 1); this.changed(); }
  addHistory(): void { this.draftModel?.history.push({}); this.changed(); }
  removeHistory(index: number): void { this.draftModel?.history.splice(index, 1); this.changed(); }
  addDeed(): void {
    this.draftModel?.deedAllocation.push({});
    this.displayUnits.deedSharesPercent.push('');
    this.changed();
  }
  removeDeed(index: number): void {
    this.draftModel?.deedAllocation.splice(index, 1);
    this.displayUnits.deedSharesPercent.splice(index, 1);
    this.changed();
  }

  allocationTotalPercent(): number {
    return this.displayUnits.deedSharesPercent.reduce((total, value) => {
      const parsed = Number(value);
      return Number.isFinite(parsed) ? total + parsed : total;
    }, 0);
  }

  assetStatus(assetId: string): CollectionAsset | null {
    return this.workspace()?.assets.find((asset) => asset.assetId === assetId) || null;
  }

  pinnedAssetCount(): number {
    return this.workspace()?.assets.filter((asset) => asset.state === 'PINNED' || (asset.visibility === 'PRIVATE' && asset.state === 'VERIFIED')).length || 0;
  }

  openCommentCount(): number {
    return this.workspace()?.comments.filter((comment) => !comment.resolved).length || 0;
  }

  sectionIssueCount(section: EditorSection): number {
    const prefix = issuePrefix(section);
    return this.workspace()?.readiness.issues.filter((issue) => issue.path.startsWith(prefix)).length || 0;
  }

  openIssue(path: string): void {
    this.activeSection.set(sectionForPath(path));
  }

  async addComment(): Promise<void> {
    const collection = this.workspace();
    if (!collection || !this.commentBody.trim()) return;
    try {
      await this.api.addComment(
        collection.id,
        this.activeSection(),
        this.commentBody.trim(),
        this.commentBlocking,
      );
      this.commentBody = '';
      this.applyWorkspace(await this.api.get(collection.id));
    } catch (error) {
      this.saveError.set(formatError(error));
    }
  }

  async submitReview(decision: 'APPROVED' | 'CHANGES_REQUESTED'): Promise<void> {
    const collection = this.workspace();
    if (!collection || this.isOwner()) return;
    this.reviewBusy.set(true);
    this.sealError.set(null);
    try {
      this.applyWorkspace(await this.api.review(collection.id, decision, this.reviewNote));
      this.reviewNote = '';
    } catch (error) {
      this.sealError.set(formatError(error));
    } finally {
      this.reviewBusy.set(false);
    }
  }

  purchasePrice(deed: CollectionDeed): string {
    const target = this.draftModel?.offering?.targetRaiseMinor;
    const fee = this.draftModel?.offering?.royaltyBps;
    if (!target || !/^\d+$/.test(target) || !fee || !/^\d+$/.test(fee)) return 'Price incomplete';
    const numerator = BigInt(target) * BigInt(deed.sharePpm);
    if (numerator % 1_000_000n) return 'Allocation does not resolve to minor units';
    const base = numerator / 1_000_000n;
    const feeMinor = (base * BigInt(fee) + 9_999n) / 10_000n;
    return `${formatUsdMinor(base)} base + ${formatUsdMinor(feeMinor)} fee = ${formatUsdMinor(base + feeMinor)}`;
  }

  draftDeedPrice(index: number): string {
    const target = Number(this.displayUnits.targetRaiseUsd);
    const share = Number(this.displayUnits.deedSharesPercent[index]);
    const feePercent = Number(this.displayUnits.technologyFeePercent);
    if (![target, share, feePercent].every(Number.isFinite) || target <= 0 || share <= 0 || feePercent < 0) {
      return 'Complete target raise, ownership, and fee';
    }
    const base = target * share / 100;
    const fee = Math.ceil(base * feePercent) / 100;
    return `${formatUsd(base)} base + ${formatUsd(fee)} fee = ${formatUsd(base + fee)}`;
  }

  formatMoney(value: number | string): string {
    return formatUsdMinor(BigInt(value));
  }

  sharePercent(value: number): string {
    return `${trimDecimal(value / 10_000, 4)}%`;
  }

  async createPresale(): Promise<void> {
    const collection = this.workspace();
    if (!collection || collection.state !== 'PUBLISHED' || !this.isOwner() || this.presale()
      || this.presaleBusy() || !this.presaleStatusLoaded()) return;
    this.presaleBusy.set(true);
    this.presaleError.set(null);
    try {
      const schedule = {
        saleOpen: localDateTimeToEpoch(this.presaleForm.saleOpen),
        saleClose: localDateTimeToEpoch(this.presaleForm.saleClose),
        refundDeadline: localDateTimeToEpoch(this.presaleForm.refundDeadline),
        launchDeadline: localDateTimeToEpoch(this.presaleForm.launchDeadline),
      };
      if (!(schedule.saleOpen < schedule.saleClose
        && schedule.saleClose <= schedule.refundDeadline
        && schedule.refundDeadline <= schedule.launchDeadline)) {
        throw new Error('Schedule must satisfy open < close <= refund deadline <= launch deadline.');
      }
      await this.api.createPresale(collection, schedule);
      this.absentPresale = null;
    } catch (error) {
      this.presaleError.set(formatError(error));
    } finally {
      this.presaleBusy.set(false);
    }
  }

  async refreshPresale(): Promise<void> {
    const collection = this.workspace();
    if (!collection || collection.state !== 'PUBLISHED' || this.presaleBusy()) return;
    this.presaleBusy.set(true);
    this.presaleStatusLoaded.set(false);
    this.presaleError.set(null);
    try {
      this.presale.set(await this.loadPresale(collection.id));
      this.presaleStatusLoaded.set(true);
    } catch (error) {
      this.presaleError.set('Reservation status is unavailable. You can still view this property. Reservation actions will resume after a successful check. ' + formatError(error));
    } finally {
      this.presaleBusy.set(false);
    }
  }

  canLaunchPresale(campaign: PresaleSeries): boolean {
    const collection = this.workspace();
    const now = Math.floor(Date.now() / 1000);
    return !!collection && this.presaleStatusLoaded()
      && now >= campaign.terms.saleClose
      && now <= campaign.terms.launchDeadline
      && collection.deeds.length > 0
      && collection.deeds.every((deed) => deed.proposalState === 'EXECUTED');
  }

  async launchPresale(): Promise<void> {
    const collection = this.workspace();
    const campaign = this.presale();
    if (!collection || !campaign || !this.isOwner() || !this.canLaunchPresale(campaign)) return;
    this.presaleBusy.set(true);
    this.presaleError.set(null);
    try {
      await this.api.launchPresale(collection, campaign);
    } catch (error) {
      this.presaleError.set(formatError(error));
    } finally {
      this.presaleBusy.set(false);
    }
  }

  async cancelPresale(): Promise<void> {
    const collection = this.workspace();
    const campaign = this.presale();
    const reason = this.presaleCancelReason.trim();
    if (!collection || !campaign || !this.isOwner() || reason.length < 8
      || this.presaleBusy() || !this.presaleStatusLoaded()) return;
    this.presaleBusy.set(true);
    this.presaleError.set(null);
    try {
      await this.api.cancelPresale(collection, campaign, reason);
    } catch (error) {
      this.presaleError.set(formatError(error));
    } finally {
      this.presaleBusy.set(false);
    }
  }

  voucherCount(state: PresaleSeries['vouchers'][number]['state']): number {
    return this.presale()?.vouchers.filter((voucher) => voucher.state === state).length || 0;
  }

  async resolveComment(commentId: string): Promise<void> {
    const collection = this.workspace();
    if (!collection) return;
    try {
      await this.api.resolveComment(collection.id, commentId);
      this.applyWorkspace(await this.api.get(collection.id));
    } catch (error) {
      this.saveError.set(formatError(error));
    }
  }

  fsrePercent(): number | undefined { const value = this.draftModel?.fsreTerms?.participationBps; return value === undefined ? undefined : value / 100; }
  setFsrePercent(value: number | null): void {
    if (!this.draftModel || !this.canEdit()) return;
    this.draftModel.fsreTerms ||= {structure: 'FSRE', returnBasis: 'MARKET_VALUE'};
    this.draftModel.fsreTerms.participationBps = value === null ? undefined : Math.round(value * 100);
    this.changed();
  }
  setFsreMonth(field: 'outsideTermMonths' | 'projectedMonthsMin' | 'projectedMonthsMax', value: number | null): void {
    if (!this.draftModel || !this.canEdit()) return;
    this.draftModel.fsreTerms ||= {structure: 'FSRE', returnBasis: 'MARKET_VALUE'};
    this.draftModel.fsreTerms[field] = value ?? undefined;
    this.changed();
  }
  unknownChoices(): Array<{path: string; label: string}> {
    const fields = [
      ['valuation/asOfDate', 'Appraisal date'], ['valuation/source', 'Appraiser or report source'],
      ['valuation/method', 'Appraisal method'], ['valuation/currency', 'Valuation currency'],
      ['capital/debtBalanceMinor', 'Current debt / payoff'], ['capital/debtRateBps', 'Current debt rate'],
      ['capital/currency', 'Debt currency'],
      ['operations/occupancyStatus', 'Occupancy'], ['operations/monthlyGrossRentMinor', 'Monthly gross rent'],
      ['operations/annualOperatingExpenseMinor', 'Annual operating expense'],
      ['operations/currency', 'Operating currency'],
      ['legal/issuerLegalName', 'Issuer legal name'], ['legal/securityStructure', 'Legal structure'],
      ['legal/collateralSummary', 'Collateral'], ['legal/filingStatus', 'Filing status'], ['legal/transferPolicy', 'Transfer policy'],
    ];
    return [...fields.map(([path, label]) => ({path: '/' + path, label})),
      ...this.requiredDiligenceKeys().map(key => ({path: '/diligence/' + key, label: 'Diligence: ' + key.replaceAll('-', ' ')}))];
  }
  addUnknown(): void {
    if (!this.draftModel || !this.canEdit()) return;
    this.draftModel.unknownFields ||= [];
    this.draftModel.unknownFields.push({path: '/legal/issuerLegalName', status: 'UNKNOWN', reason: ''});
    this.changed();
  }
  removeUnknown(index: number): void { if (!this.canEdit()) return; this.draftModel?.unknownFields?.splice(index, 1); this.changed(); }
  async acknowledgePreview(): Promise<void> {
    const collection = this.workspace();
    if (!collection || !this.isOwner() || !['idle', 'saved'].includes(this.saveState())) return;
    this.reviewBusy.set(true);
    try { this.applyWorkspace(await this.api.acknowledgePreview(collection)); }
    catch (error) { this.saveError.set(formatError(error)); }
    finally { this.reviewBusy.set(false); }
  }

  previewWorkspace(): CollectionWorkspace {
    const collection = this.workspace();
    if (!collection || !this.draftModel) throw new Error('Collection preview is unavailable.');
    return { ...collection, dossier: this.draftModel };
  }

  async deriveOwnerHash(): Promise<void> {
    this.ownerHashBusy.set(true);
    this.governanceError.set(null);
    try {
      const result = await this.mint.deriveOwnerMemberHash();
      this.ownerMemberHash.set(result.hash);
    } catch (error) {
      this.governanceError.set(formatError(error));
    } finally {
      this.ownerHashBusy.set(false);
    }
  }

  async prepareProposal(deed: CollectionDeed): Promise<void> {
    const collection = this.workspace();
    if (!collection) return;
    this.proposalBusy.set(true);
    this.governanceError.set(null);
    this.publishResult.set(null);
    try {
      this.mintPreview.set(await this.mint.prepare(collection, deed, this.ownerMemberHash()));
    } catch (error) {
      this.governanceError.set(formatError(error));
    } finally {
      this.proposalBusy.set(false);
    }
  }

  async publishProposal(): Promise<void> {
    const preview = this.mintPreview();
    const collection = this.workspace();
    if (!preview || !collection) return;
    this.proposalBusy.set(true);
    this.governanceError.set(null);
    try {
      const result = await this.mint.publish(preview);
      this.publishResult.set(result);
      if (result.kind === 'submitted' && result.apiResponse.pushed) {
        this.applyWorkspace(await this.api.get(collection.id));
        this.mintPreview.set(null);
      }
    } catch (error) {
      this.governanceError.set(formatError(error));
    } finally {
      this.proposalBusy.set(false);
    }
  }

  async refreshEvidence(): Promise<void> {
    const collection = this.workspace();
    if (!collection) return;
    try {
      this.applyWorkspace(await this.api.refreshChainEvidence(collection.id));
    } catch (error) {
      this.governanceError.set(formatError(error));
    }
  }

  openAmendment(): void {
    const collection = this.workspace();
    if (!collection) return;
    const dossier = collection.dossier as PropertyDossierV1;
    this.amendmentForm = {
      summary: dossier.summary,
      valuationAsOfDate: dossier.valuation.asOfDate,
      marketValueUsd: minorToDisplayDollars(dossier.valuation.marketValueMinor),
      valuationMethod: dossier.valuation.method,
      valuationSource: dossier.valuation.source,
      occupancyStatus: dossier.operations.occupancyStatus,
      monthlyGrossRentUsd: minorToDisplayDollars(dossier.operations.monthlyGrossRentMinor),
      annualOperatingExpenseUsd: minorToDisplayDollars(dossier.operations.annualOperatingExpenseMinor),
      manager: dossier.operations.manager || '',
      leaseSummary: dossier.operations.leaseSummary || '',
      effectiveDate: new Date().toISOString().slice(0, 10),
      reason: '',
    };
    this.amendmentError.set(null);
    this.amendmentOpen.set(true);
  }

  async publishAmendment(): Promise<void> {
    const collection = this.workspace();
    if (!collection) return;
    this.amendmentBusy.set(true);
    this.amendmentError.set(null);
    try {
      const dossier = structuredClone(collection.dossier) as PropertyDossierV1;
      const changedFields: string[] = [];
      const conversion = await this.api.convertDisplayUnits({
        money: compactDisplayValues({
          amendmentMarketValue: this.amendmentForm.marketValueUsd,
          amendmentMonthlyRent: this.amendmentForm.monthlyGrossRentUsd,
          amendmentAnnualExpense: this.amendmentForm.annualOperatingExpenseUsd,
        }),
        percentages: {},
        ownershipShares: {},
        deriveXchPar: false,
      });
      assignChanged(dossier, 'summary', this.amendmentForm.summary, '/summary', changedFields);
      assignChanged(dossier.valuation, 'asOfDate', this.amendmentForm.valuationAsOfDate, '/valuation/asOfDate', changedFields);
      assignChanged(dossier.valuation, 'marketValueMinor', conversion.moneyMinor['amendmentMarketValue'], '/valuation/marketValueMinor', changedFields);
      assignChanged(dossier.valuation, 'method', this.amendmentForm.valuationMethod, '/valuation/method', changedFields);
      assignChanged(dossier.valuation, 'source', this.amendmentForm.valuationSource, '/valuation/source', changedFields);
      assignChanged(dossier.operations, 'occupancyStatus', this.amendmentForm.occupancyStatus, '/operations/occupancyStatus', changedFields);
      assignChanged(dossier.operations, 'monthlyGrossRentMinor', conversion.moneyMinor['amendmentMonthlyRent'], '/operations/monthlyGrossRentMinor', changedFields);
      assignChanged(dossier.operations, 'annualOperatingExpenseMinor', conversion.moneyMinor['amendmentAnnualExpense'], '/operations/annualOperatingExpenseMinor', changedFields);
      assignChanged(dossier.operations, 'manager', this.amendmentForm.manager || undefined, '/operations/manager', changedFields);
      assignChanged(dossier.operations, 'leaseSummary', this.amendmentForm.leaseSummary || undefined, '/operations/leaseSummary', changedFields);
      const signed = await this.amendments.sign(
        collection,
        dossier,
        this.amendmentForm.reason,
        this.amendmentForm.effectiveDate,
        changedFields,
      );
      this.applyWorkspace(
        await this.api.appendAmendment(
          collection.id,
          collection.revision,
          signed.dossier,
          signed.amendment,
        ),
      );
      this.amendmentOpen.set(false);
    } catch (error) {
      this.amendmentError.set(formatError(error));
    } finally {
      this.amendmentBusy.set(false);
    }
  }

  publishResultTitle(result: PublishRunResult): string {
    if (result.kind === 'submitted') return result.apiResponse.pushed ? 'Proposal submitted' : 'Network rejected proposal';
    return `Proposal stopped at ${result.kind}`;
  }

  publishResultDetail(result: PublishRunResult): string {
    if (result.kind === 'submitted') return result.apiResponse.status;
    if ('error' in result) return result.error;
    if ('reason' in result) return result.reason;
    return 'Review wallet, governance, and chain readiness before retrying.';
  }

  saveLabel(): string {
    const labels: Record<SaveState, string> = {
      idle: 'No unsaved changes', dirty: 'Unsaved changes', saving: 'Saving…', saved: 'Saved',
      error: this.saveError() || 'Save failed', conflict: 'Revision conflict',
    };
    return labels[this.saveState()];
  }

  uploadLimitLabel(): string {
    const max = this.feature()?.maxAssetBytes;
    const quota = this.feature()?.storageQuotaBytes;
    return `Uploads are checked before use.${max ? ' Up to ' + Math.floor(max / 1048576) + ' MiB per file.' : ''}${quota ? ' This shared test workspace has a ' + Math.floor(quota / 1048576) + ' MiB storage cap, including retained upload copies.' : ''}`;
  }

  private scheduleSave(delay = 800): void {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => void this.saveNow(), delay);
  }

  private async performSave(submitForReview: boolean): Promise<boolean> {
    const collection = this.workspace();
    if (!collection || !this.draftModel) return false;
    const generation = this.editGeneration;
    const cleanSubmission = submitForReview && ['idle', 'saved'].includes(this.saveState());
    this.saveState.set('saving');
    this.saveError.set(null);
    try {
      const payload = cleanSubmission
        ? structuredClone(collection.dossier)
        : cleanDraft(this.draftModel, collection.revision);
      if (!cleanSubmission) {
        const request = displayUnitRequest(this.displayUnits);
        // Test editions bind a saved signed receipt through an explicit pricing
        // action. Typing a note or background status refresh cannot reprice it.
        if (payload.purpose === 'TEST_ONLY') request.deriveXchPar = false;
        validateDisplayRequest(request);
        let conversion: CollectionDisplayUnitConversion;
        try {
          conversion = await this.api.convertDisplayUnits(request);
        } catch (error) {
          if (!request.deriveXchPar || !isUnavailableCollectionPrice(error)) throw error;
          // Draft dollar values do not require a protocol price. Use the same
          // authenticated server conversion without par derivation, clearing
          // prior collection and deed par values below. Never reuse stale par.
          conversion = await this.api.convertDisplayUnits({ ...request, deriveXchPar: false });
          this.journey.record({action:'api_request',stage:'preparing_request',phase:'waiting',error_code:'unavailable',http_status:422});
        }
        applyDisplayUnitConversion(payload, conversion);
        if (payload.classification?.propertySubtype) {
          payload.property ||= { address: {} };
          payload.property.propertyType = payload.classification.propertySubtype;
        }
      }
      const saved = await this.api.update(collection.id, payload, collection.revision, submitForReview);
      if (generation === this.editGeneration) {
        this.applyWorkspace(saved);
      } else {
        this.draftModel.revision = saved.revision;
        this.workspace.set({ ...saved, dossier: this.draftModel });
        this.saveQueued = true;
      }
      this.saveState.set(this.saveQueued ? 'dirty' : 'saved');
      this.journey.record({action:'save_draft',phase:'completed'});
      return true;
    } catch (error) {
      this.journey.record({action:'save_draft',phase:'failed',error_code: error instanceof DisplayUnitValidationError ? 'validation' : error instanceof HttpErrorResponse ? journeyError(error.status) : 'unknown'});
      if (error instanceof HttpErrorResponse && error.status === 409) {
        try {
          const latest = await this.api.get(collection.id);
          this.conflictServer.set(latest);
        } catch {}
        this.saveState.set('conflict');
      } else {
        this.saveError.set(formatError(error));
        this.saveState.set('error');
      }
      return false;
    }
  }

  private applyWorkspace(collection: CollectionWorkspace): void {
    this.workspace.set(collection);
    this.draftModel = normalizeDraft(collection.dossier);
    this.displayUnits = displayUnitsFromDraft(this.draftModel);
    this.syncTrustedTreasury();
    this.conflictServer.set(null);
    this.saveQueued = false;
    this.saveState.set('saved');
  }

  private async loadPresale(collectionId: string): Promise<PresaleSeries | null> {
    if (this.absentPresale?.id === collectionId && this.absentPresale.until > Date.now()) return null;
    try {
      const result = await this.api.getPresale(collectionId);
      this.absentPresale = null;
      this.presaleError.set(null);
      return result;
    } catch (error) {
      if (error instanceof HttpErrorResponse && error.status === 404) {
        this.absentPresale = {id: collectionId, until: Date.now() + 300_000};
        return null;
      }
      if (error instanceof HttpErrorResponse && error.status === 503) {
        this.presaleError.set('Reservations are currently paused. You can still prepare and review this property.');
        throw error;
      }
      throw error;
    }
  }
}

function isUnavailableCollectionPrice(error: unknown): boolean {
  if (!(error instanceof HttpErrorResponse) || error.status !== 422) return false;
  const detail = error.error?.detail;
  return typeof detail === 'string' && [
    'SOLSLOT_PAYMENT_ORACLE_ROUNDS_PATH is not configured',
    'payment oracle snapshot is unavailable',
    'payment oracle snapshot cannot be read',
    'no live, quorum-authorized oracle round exists for this asset',
  ].includes(detail);
}

function normalizeDraft(value: PropertyDossierDraftV1): PropertyDossierDraftV1 {
  const draft = structuredClone(value);
  draft.schemaVersion ||= PROPERTY_DOSSIER_SCHEMA;
  draft.media ||= [];
  draft.documents ||= [];
  draft.risks ||= [];
  draft.history ||= [];
  draft.disclosures ||= [];
  draft.dataSources ||= [];
  draft.deedAllocation ||= [];
  draft.privateDocuments ||= [];
  draft.diligence ||= [];
  draft.classification ||= { programOverlays: [] };
  draft.classification.programOverlays ||= [];
  draft.property ||= { address: {} };
  draft.property.address ||= {};
  draft.valuation ||= {};
  draft.offering ||= {};
  draft.operations ||= {};
  draft.capital ||= { plannedUses: [] };
  draft.capital.plannedUses ||= [];
  draft.legal ||= {};
  draft.projectTeam ||= { sponsor: {}, builderIsSponsor: false };
  draft.valuation.currency ||= 'USD';
  draft.offering.currency ||= 'USD';
  draft.operations.currency ||= 'USD';
  draft.capital.currency ||= 'USD';
  return draft;
}

interface CollectionDisplayUnits {
  marketValueUsd: string;
  targetRaiseUsd: string;
  minimumInvestmentUsd: string;
  projectedReturnPercent: string;
  technologyFeePercent: string;
  debtBalanceUsd: string;
  debtRatePercent: string;
  monthlyGrossRentUsd: string;
  annualOperatingExpenseUsd: string;
  plannedUseUsd: string[];
  deedSharesPercent: string[];
}

function emptyCollectionDisplayUnits(): CollectionDisplayUnits {
  return {
    marketValueUsd: '',
    targetRaiseUsd: '',
    minimumInvestmentUsd: '',
    projectedReturnPercent: '',
    technologyFeePercent: '',
    debtBalanceUsd: '',
    debtRatePercent: '',
    monthlyGrossRentUsd: '',
    annualOperatingExpenseUsd: '',
    plannedUseUsd: [],
    deedSharesPercent: [],
  };
}

function displayUnitsFromDraft(draft: PropertyDossierDraftV1): CollectionDisplayUnits {
  return {
    marketValueUsd: minorToDisplayDollars(draft.valuation?.marketValueMinor),
    targetRaiseUsd: minorToDisplayDollars(draft.offering?.targetRaiseMinor),
    minimumInvestmentUsd: minorToDisplayDollars(draft.offering?.minimumInvestmentMinor),
    projectedReturnPercent: scaledIntegerToDisplay(draft.offering?.projectedReturnBps, 2),
    technologyFeePercent: scaledIntegerToDisplay(draft.offering?.royaltyBps, 2),
    debtBalanceUsd: minorToDisplayDollars(draft.capital?.debtBalanceMinor),
    debtRatePercent: scaledIntegerToDisplay(draft.capital?.debtRateBps, 2),
    monthlyGrossRentUsd: minorToDisplayDollars(draft.operations?.monthlyGrossRentMinor),
    annualOperatingExpenseUsd: minorToDisplayDollars(draft.operations?.annualOperatingExpenseMinor),
    plannedUseUsd: (draft.capital?.plannedUses || []).map((item) => minorToDisplayDollars(item.amountMinor)),
    deedSharesPercent: draft.deedAllocation.map((deed) => scaledIntegerToDisplay(deed.sharePpm, 4)),
  };
}

function displayUnitRequest(display: CollectionDisplayUnits) {
  return {
    money: compactDisplayValues({
      marketValue: display.marketValueUsd,
      targetRaise: display.targetRaiseUsd,
      minimumInvestment: display.minimumInvestmentUsd,
      debtBalance: display.debtBalanceUsd,
      monthlyGrossRent: display.monthlyGrossRentUsd,
      annualOperatingExpense: display.annualOperatingExpenseUsd,
      ...Object.fromEntries(display.plannedUseUsd.map((value, index) => [`plannedUse.${index}`, value])),
    }),
    percentages: compactDisplayValues({
      projectedReturn: display.projectedReturnPercent,
      technologyFee: display.technologyFeePercent,
      debtRate: display.debtRatePercent,
    }),
    ownershipShares: compactDisplayValues(
      Object.fromEntries(display.deedSharesPercent.map((value, index) => [`deed.${index}`, value])),
    ),
    deriveXchPar: Boolean(display.targetRaiseUsd.trim()),
  };
}

function applyDisplayUnitConversion(
  draft: PropertyDossierDraftV1,
  conversion: CollectionDisplayUnitConversion,
): void {
  const savedPricing = draft.purpose === 'TEST_ONLY' ? {
    target: draft.offering?.targetRaiseMinor, par: draft.offering?.parValueMojos,
    shares: draft.deedAllocation.map(d => d.sharePpm), pars: draft.deedAllocation.map(d => d.parValueMojos),
  } : null;
  draft.valuation ||= {};
  draft.offering ||= {};
  draft.operations ||= {};
  draft.capital ||= { plannedUses: [] };
  draft.valuation.currency = 'USD';
  draft.offering.currency = 'USD';
  draft.operations.currency = 'USD';
  draft.capital.currency = 'USD';
  draft.valuation.marketValueMinor = conversion.moneyMinor['marketValue'];
  draft.offering.targetRaiseMinor = conversion.moneyMinor['targetRaise'];
  draft.offering.minimumInvestmentMinor = conversion.moneyMinor['minimumInvestment'];
  draft.offering.projectedReturnBps = draft.purpose === 'TEST_ONLY' ? undefined : conversion.percentageBps['projectedReturn'];
  draft.offering.royaltyBps = conversion.percentageBps['technologyFee'];
  draft.offering.governanceQuorum = draft.purpose === 'TEST_ONLY' ? undefined : conversion.governanceQuorum ?? undefined;
  draft.capital.debtBalanceMinor = conversion.moneyMinor['debtBalance'];
  draft.capital.debtRateBps = conversion.percentageBps['debtRate'];
  draft.operations.monthlyGrossRentMinor = conversion.moneyMinor['monthlyGrossRent'];
  draft.operations.annualOperatingExpenseMinor = conversion.moneyMinor['annualOperatingExpense'];
  draft.capital.plannedUses.forEach((item, index) => {
    item.amountMinor = conversion.moneyMinor[`plannedUse.${index}`];
  });
  draft.deedAllocation.forEach((deed, index) => {
    deed.sharePpm = conversion.ownershipPpm[`deed.${index}`];
    deed.parValueMojos = conversion.xchParMojos?.deeds[`deed.${index}`];
  });
  draft.offering.parValueMojos = conversion.xchParMojos?.collection;
  if (savedPricing) {
    const sameEconomics = savedPricing.target === draft.offering.targetRaiseMinor &&
      savedPricing.shares.length === draft.deedAllocation.length &&
      draft.deedAllocation.every((deed, i) => deed.sharePpm === savedPricing.shares[i]);
    if (sameEconomics) {
      draft.offering.parValueMojos = savedPricing.par;
      draft.deedAllocation.forEach((deed, i) => deed.parValueMojos = savedPricing.pars[i]);
    } else {
      draft.pricingRoundHash = undefined;
    }
  }
}

function cleanDraft(value: PropertyDossierDraftV1, revision: number): PropertyDossierDraftV1 {
  const cleaned = stripEmpty(structuredClone(value)) as PropertyDossierDraftV1;
  cleaned.schemaVersion ||= PROPERTY_DOSSIER_SCHEMA;
  cleaned.revision = revision;
  cleaned.media ||= [];
  cleaned.documents ||= [];
  cleaned.risks ||= [];
  cleaned.history ||= [];
  cleaned.disclosures ||= [];
  cleaned.dataSources ||= [];
  cleaned.deedAllocation ||= [];
  cleaned.privateDocuments ||= [];
  cleaned.diligence ||= [];
  return cleaned;
}

function stripEmpty(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripEmpty);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value)
        .filter(([, child]) => child !== undefined && child !== null && child !== '')
        .map(([key, child]) => [key, stripEmpty(child)]),
    );
  }
  return value;
}

function uniqueAssetId(filename: string, prefix: string): string {
  const stem = filename.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 70);
  return `${prefix}-${stem || 'asset'}-${Date.now().toString(36)}`;
}

function verifiedUris(asset: CollectionAsset): string[] {
  if (!asset.verifiedHttpsUrl || !asset.ipfsCid) return [];
  return [asset.verifiedHttpsUrl, `ipfs://${asset.ipfsCid}`];
}

function issuePrefix(section: EditorSection): string {
  const map: Partial<Record<EditorSection, string>> = {
    classification: '/classification', overview: '/summary', team: '/projectTeam', property: '/property', project: '/diligence', media: '/media', economics: '/valuation',
    operations: '/operations', legal: '/legal', risks: '/risks', documents: '/documents',
    allocation: '/deedAllocation',
  };
  return map[section] || '/';
}

function sectionForPath(path: string): EditorSection {
  if (path.startsWith('/projectTeam')) return 'team';
  if (path.startsWith('/classification')) return 'classification';
  if (path.startsWith('/diligence')) return 'project';
  if (path.startsWith('/property')) return 'property';
  if (path.startsWith('/media') || path.startsWith('/assets')) return 'media';
  if (path.startsWith('/valuation') || path.startsWith('/offering') || path.startsWith('/capital')) return 'economics';
  if (path.startsWith('/operations')) return 'operations';
  if (path.startsWith('/legal')) return 'legal';
  if (path.startsWith('/risks')) return 'risks';
  if (path.startsWith('/documents') || path.startsWith('/dataSources') || path.startsWith('/disclosures')) return 'documents';
  if (path.startsWith('/deedAllocation')) return 'allocation';
  return 'overview';
}

interface OperationalUpdateForm {
  summary: string;
  valuationAsOfDate: string;
  marketValueUsd: string;
  valuationMethod: string;
  valuationSource: string;
  occupancyStatus: string;
  monthlyGrossRentUsd: string;
  annualOperatingExpenseUsd: string;
  manager: string;
  leaseSummary: string;
  effectiveDate: string;
  reason: string;
}

function emptyOperationalUpdate(): OperationalUpdateForm {
  return {
    summary: '', valuationAsOfDate: '', marketValueUsd: '', valuationMethod: '',
    valuationSource: '', occupancyStatus: '', monthlyGrossRentUsd: '',
    annualOperatingExpenseUsd: '', manager: '', leaseSummary: '', effectiveDate: '', reason: '',
  };
}

function compactDisplayValues(values: Record<string, string>): Record<string, string> {
  return Object.fromEntries(
    Object.entries(values)
      .map(([key, value]) => [key, value.trim()])
      .filter(([, value]) => Boolean(value)),
  );
}

function minorToDisplayDollars(value: string | number | undefined): string {
  return scaledIntegerToDisplay(value, 2);
}

function scaledIntegerToDisplay(
  value: string | number | undefined,
  decimalPlaces: number,
): string {
  if (value === undefined || value === null || value === '') return '';
  const text = String(value);
  if (!/^\d+$/.test(text)) return '';
  const padded = text.padStart(decimalPlaces + 1, '0');
  const whole = padded.slice(0, -decimalPlaces);
  const fraction = padded.slice(-decimalPlaces).replace(/0+$/, '');
  return fraction ? `${whole}.${fraction}` : whole;
}

function formatUsdMinor(value: bigint): string {
  return formatUsd(Number(value) / 100);
}

function formatUsd(value: number): string {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(value);
}

function trimDecimal(value: number, maximumFractionDigits: number): string {
  return new Intl.NumberFormat('en-US', {
    useGrouping: false,
    maximumFractionDigits,
  }).format(value);
}

interface PresaleScheduleForm {
  saleOpen: string;
  saleClose: string;
  refundDeadline: string;
  launchDeadline: string;
}

function defaultPresaleSchedule(): PresaleScheduleForm {
  const now = new Date();
  now.setMinutes(now.getMinutes() + 30, 0, 0);
  const close = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
  const refund = new Date(close.getTime() + 2 * 24 * 60 * 60 * 1000);
  const launch = new Date(refund.getTime() + 5 * 24 * 60 * 60 * 1000);
  return {
    saleOpen: localDateTimeValue(now),
    saleClose: localDateTimeValue(close),
    refundDeadline: localDateTimeValue(refund),
    launchDeadline: localDateTimeValue(launch),
  };
}

function localDateTimeValue(value: Date): string {
  const offset = value.getTimezoneOffset() * 60_000;
  return new Date(value.getTime() - offset).toISOString().slice(0, 16);
}

function localDateTimeToEpoch(value: string): number {
  const parsed = new Date(value);
  const seconds = Math.floor(parsed.getTime() / 1000);
  if (!value || !Number.isSafeInteger(seconds) || seconds <= 0) {
    throw new Error('Every presale schedule field is required.');
  }
  return seconds;
}

function assignChanged<T extends object, K extends keyof T>(
  target: T,
  key: K,
  value: T[K],
  path: string,
  changedFields: string[],
): void {
  if (target[key] === value) return;
  target[key] = value;
  changedFields.push(path);
}

function uploadError(error: unknown): string {
  if (error instanceof Error && error.name === 'TimeoutError') return 'The upload check timed out. Your saved draft and upload declaration are retained. Select the same original to resume.';
  return formatError(error);
}

class DisplayUnitValidationError extends Error {}

/** Presentation feedback only; canonical amounts and oracle pricing remain server-owned. */
function validateDisplayRequest(request: ReturnType<typeof displayUnitRequest>): void {
  const labels: Record<string,string> = { marketValue:'Market value',targetRaise:'Target raise',minimumInvestment:'Minimum investment',debtBalance:'Debt balance',monthlyGrossRent:'Monthly gross rent',annualOperatingExpense:'Annual operating expense',projectedReturn:'Projected fixed return',technologyFee:'Technology fee',debtRate:'Debt rate' };
  for (const [group, values, places] of [['money',request.money,2],['percentages',request.percentages,2],['ownershipShares',request.ownershipShares,4]] as const) {
    for (const [name,value] of Object.entries(values)) {
      const label = labels[name] || (name.startsWith('deed.') ? `Deed ${Number(name.slice(5))+1} ownership` : name.startsWith('plannedUse.') ? `Planned use ${Number(name.slice(11))+1}` : 'Amount');
      if (value.length > 40 || !/^(?:0|[1-9][0-9]*)(?:\.[0-9]+)?$/.test(value)) throw new DisplayUnitValidationError(`${label}: use a non-negative number without commas, currency symbols or exponent notation. Your fields are retained.`);
      if ((value.split('.')[1] || '').length > places) throw new DisplayUnitValidationError(`${label}: use at most ${places} decimal places. Your fields are retained.`);
      if (group !== 'money' && Number(value) > (name === 'technologyFee' ? 10 : 100)) throw new DisplayUnitValidationError(`${label}: the maximum is ${name === 'technologyFee' ? 10 : 100}%. Your fields are retained.`);
    }
  }
}
