import {ChangeDetectionStrategy, Component, computed, input, output} from '@angular/core';
import {DecimalPipe} from '@angular/common';
import type {HolderCatalog, HolderRow} from '../../../services/generation-ballot.service';

@Component({selector:'solslot-holder-holdings-picker',standalone:true,imports:[DecimalPipe],
  changeDetection:ChangeDetectionStrategy.OnPush,templateUrl:'./holder-holdings-picker.component.html',
  styleUrl:'./generation-ballots.component.scss',styles:[':host{display:block;margin:0;color:inherit}']})
export class HolderHoldingsPicker{
  readonly holdings=input.required<HolderCatalog['holdings']>();
  readonly eligibleSupply=input.required<number>();
  readonly opening=input.required<boolean>();readonly truncated=input.required<boolean>();
  readonly coinIds=input.required<string[]>();readonly available=input.required<boolean>();
  readonly changed=output<{id:string;checked:boolean}>();
  readonly selectionLimit=32;
  readonly quorum=computed(()=>Math.ceil(this.eligibleSupply()/2));
  readonly selectedWeight=computed(()=>this.holdings().filter(h=>this.coinIds().includes(h.coinId)).reduce((n,h)=>n+h.amount,0));
  canChoose(holding:HolderCatalog['holdings'][number]){
    if(!this.available())return false;
    return this.coinIds().includes(holding.coinId) || this.coinIds().length<this.selectionLimit &&
      !this.holdings().some(h=>h.vaultLauncherId===holding.vaultLauncherId && this.coinIds().includes(h.coinId));
  }
}

@Component({selector:'solslot-holder-authorization-row',standalone:true,imports:[DecimalPipe],
  changeDetection:ChangeDetectionStrategy.OnPush,templateUrl:'./holder-authorization-row.component.html',
  styleUrl:'./generation-ballots.component.scss',styles:[':host{display:block;margin:0;color:inherit}']})
export class HolderAuthorizationRow{
  readonly row=input.required<HolderRow>();readonly assigned=input.required<boolean>();readonly signed=input.required<boolean>();
  readonly expired=input.required<boolean>();readonly confirmed=input.required<boolean>();readonly walletLabel=input.required<string>();
  readonly ticker=input.required<'XCH'|'TXCH'>();
}

@Component({selector:'solslot-holder-vote-tally',standalone:true,imports:[DecimalPipe],changeDetection:ChangeDetectionStrategy.OnPush,
  template:`<h3>{{yesWeight()>=requiredVotes()?'Quorum reached':'Quorum pending'}}</h3>
    <p><strong>{{yesWeight() | number}} SGT yes</strong> · {{requiredVotes() | number}} required</p>
    <ng-content/>
    <progress [value]="yesWeight()" [max]="requiredVotes()" aria-label="Confirmed yes votes"></progress>
    <p>{{eligibleSupply() | number}} SGT eligible at opening.</p>`,
  styles:[':host{display:block}progress{width:100%;height:12px;accent-color:currentColor}']})
export class HolderVoteTally{
  readonly yesWeight=input.required<number>();readonly requiredVotes=input.required<number>();readonly eligibleSupply=input.required<number>();
}
