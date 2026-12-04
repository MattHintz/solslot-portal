import type {FounderAllocation,PreparedFounderAllocation} from '../services/admin-launch.service';
import {mainnetDigest} from '../services/native-founder-wallet.service';
import type {Eip712TypedData} from '../services/solslot-api.service';

export function generationAllocationMatches(a:FounderAllocation,p:PreparedFounderAllocation) {
  const fail=()=>{throw new Error('The receiving vault, allocation or confirmation changed. Reopen your review.');};
  if (!p || a.status!=='proposed_destination'||!mainnetDigest(a.preparationHash) || p.preparationManifest!==a.preparationHash ||
      p.genesisAuthorized!==false || a.network!=='mainnet' || p.administratorSlot!==a.administratorSlot || ![1,2,3].includes(a.administratorSlot) ||
      !mainnetDigest(a.proposedReceivingVault)||!mainnetDigest(a.proposedRecipientPuzzle) || p.receivingVault!==a.proposedReceivingVault ||
      p.recipientPuzzle!==a.proposedRecipientPuzzle || p.amountSGT!==10000 || a.plannedAllocationSGT!==p.amountSGT ||
      !p.allocation || p.allocation.totalSGT!==1000000 || p.allocation.reserve?.amountSGT!==970000 || p.allocation.totalSGT!==a.totalPlannedSGT || p.allocation.reserve?.amountSGT!==a.plannedReserveSGT ||
      !mainnetDigest(p.allocation.reserve?.recipientPuzzle) || p.allocation.totalSGT!==30000+p.allocation.reserve.amountSGT ||
      !Array.isArray(p.allocation.recipients) || p.allocation.recipients.length!==3 ||
      !p.allocation.recipients.every((r,i)=>r.slot===i+1&&r.amountSGT===10000&&mainnetDigest(r.receivingVault)&&mainnetDigest(r.recipientPuzzle)) ||
      new Set(p.allocation.recipients.map(r=>r.receivingVault)).size!==3 || new Set([...p.allocation.recipients.map(r=>r.recipientPuzzle),p.allocation.reserve.recipientPuzzle]).size!==4 ||
      p.allocation.recipients[a.administratorSlot-1].receivingVault!==p.receivingVault || p.allocation.recipients[a.administratorSlot-1].recipientPuzzle!==p.recipientPuzzle ||
      !Number.isSafeInteger(p.confirmedHeight) || !p.confirmedHeight || p.confirmedHeight<0) fail();
}
export function expectedBaseRecipient(a:FounderAllocation,p:PreparedFounderAllocation,identity:unknown):Eip712TypedData {
  generationAllocationMatches(a,p);
  if(!mainnetDigest(identity)||identity===p.receivingVault)throw new Error('Invalid founder identity authority.');
  return {types:{EIP712Domain:[{name:'name',type:'string'},{name:'version',type:'string'},{name:'salt',type:'bytes32'}],
    SolslotSGTRecipient:[{name:'preparationManifest',type:'bytes32'},{name:'network',type:'string'},
      {name:'administratorSlot',type:'uint8'},{name:'identityAuthority',type:'bytes32'},{name:'recipientVault',type:'bytes32'},
      {name:'recipientPuzzle',type:'bytes32'},{name:'amount',type:'uint64'}]},primaryType:'SolslotSGTRecipient',
    domain:{name:'Solslot SGT recipient',version:'1',salt:a.generationId},message:{network:'mainnet',preparationManifest:p.preparationManifest,
      administratorSlot:p.administratorSlot,identityAuthority:identity,recipientVault:p.receivingVault,recipientPuzzle:p.recipientPuzzle,amount:p.amountSGT}};
}
