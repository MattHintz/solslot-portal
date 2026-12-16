// Protected builds can pin a previously verified Mainnet receipt while the read-only
// Desk API is in use. No wallet identity, signature or authentication data belongs here.
export type CommitteeInstallation={
  mode:'service'|'file';
  receipt?:{ownerBinding:string;proposalId:string;generationId:string;publicationDigest:string;
    packageId:string;requestDigest:string;block:number;openedAt:number;votingClosesAt:number;
    weight:number;requiredVotes:number;eligibleSupply:number;observedYes:number};
};
export const installation:CommitteeInstallation={mode:'service'};
