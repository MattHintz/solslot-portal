import { GovernedBill, reconstructGovernedBill } from './generation-governed-bill';

// Exact old receipts and the sequence following the two valuation decisions.
// Hashes commit to the authority, revision, route, ordering and both roots.
const generation='0x98b865c8e1a28b7f1fa1225826c3efb9e62a33b2282a7998b77eea2ded757b63';
const reserve='0x448f11f691ee5b1c97c3ae7ac87bcd8ab66222811de435d39bb829b826f3543f';
const grant='0xd71ead9c54878a1d65e56379e2999a7781c51ec44c53729934167b3d42160467';
const routes:Readonly<Record<string,string>>=Object.freeze({
  '0x82528e3feefdf43e7dbcbe427eca440b2e3f0db96095057a42c198fe50c644f8': 'USDC on Base',
  '0x9755aec56c26a7a5428fa5d8cf8a612aa4d062c37ffabeb5dc731925ef2044c8': 'USDC on Base',
  '0xd469cc9aa77e7f5bca4959854fb56d006e032a0ab329776acbd75845a0a26aad': 'USDC on Ethereum',
  '0x2cec1835dbe294de480c7417e007327153bbe0178dbaec532bf88ebe2229290a': 'USDC on Ethereum',
  '0xd3b70f019b6cb87efd4dd69b8e690575346494db0d61c9e62a3f60aab7a2bb3b': 'USDT on Ethereum',
  '0xeb05a194205ae30c0a0869b3e7c59b5c5deb1cb6758d5c49eae1f86e5b2d583b': 'USDT on Ethereum',
});

export function committeeDecision(p:GovernedBill|null|undefined,gen:string) {
  if(!p || gen!==generation)return null;
  try{
    if(p.kind==='GRANT' && p.billHash===grant){
      reconstructGovernedBill(p,reserve);
      const g=p.grant!, [escrow,change]=g.outputs;
      if(Object.keys(g).length!==2 || g.outputs.length!==2 || g.outputs.some(o=>Object.keys(o).length!==4) ||
        escrow.kind!==4 || escrow.amount!==10000 || change.kind!==3 || change.amount!==960000)return null;
      return {title:'SGT reserve grant', detail:'Allocate 10,000 SGT to delivery escrow and return 960,000 SGT to the reserve. The recipient gains voting weight only at a new snapshot after delivery.'};
    }
    if(p.kind==='STATUTES' && p.statutes?.recordKind==='ROUTE' && Object.hasOwn(routes,p.billHash)){
      reconstructGovernedBill(p);
      if(Object.keys(p.statutes).length!==8)return null;
      return {title:routes[p.billHash]+' payment route', detail:'Record this asset and network in the protocol. Checkout stays closed until separately approved.'};
    }
  }catch{return null;}
  return null;
}

export function selectedCommitteeBill(p:GovernedBill|null|undefined,gen:string) {
  return (p?.kind==='STATUTES' && p.statutes?.recordKind==='COLLECTION') || !!committeeDecision(p,gen);
}
