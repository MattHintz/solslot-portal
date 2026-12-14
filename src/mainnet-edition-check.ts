import {getBytes,sha256,toUtf8Bytes} from 'ethers';
import {atom,list,uint64,uintAtom} from './app/utils/strict-clvm';
import {canonicalConsent} from './app/utils/generation-consent-review';

// V1 inputs shared with the reviewed Python issuance preflight. No wallet or write paths.
export const generation='0x98b865c8e1a28b7f1fa1225826c3efb9e62a33b2282a7998b77eea2ded757b63';
export const collection='0xe05f47b45c4cab9220e839ae07befe34e076cd8a21949f8414a0cd31530aef39';
const issuer='0x12637c965c50e9f2d668087c84e955d30af373e48171366d04f629eb8ef4d51e';
const treasury='0x4e2d44046837387d48c2b1b1883e4f928605ddc06eb4989722da4c7330a89a1b';
export const valuationBill='0xd2140bb5bde8ac01be5ba803f7bdc96eee45b52d6f78a6dee185abafb6d1558c';
export const expiresAt=1797606000;
const terms=[collection,87000000000,87000000000,1,1797519600,expiresAt,1];
const labels=['metadataRoot','previewHash','propertyId','pricingRound','approvedTermsDigest'];
const hash=(s:string)=>sha256(toUtf8Bytes(s));
const reserved=new Set([...labels,...Array.from({length:100},(_,i)=>String(i+1))].map(k=>hash('R1 SIMULATION ONLY/'+k)));
export const digest=(x:unknown):x is string=>typeof x==='string' && /^0x[0-9a-f]{64}$/.test(x) && !/^0x0+$/.test(x);
const bytes=(s:string)=>atom(getBytes(s));
const txt=(s:string)=>atom(toUtf8Bytes(s));
const num=(n:number|bigint)=>atom(uintAtom(BigInt(n)));
export const maxReviewBytes=48000;

export function check(ok:unknown):asserts ok{
  if(!ok)throw new Error('Review does not match the pinned Sunnymeade edition.');
}
function fields(row:unknown,names:string[]):asserts row is Record<string,unknown>{
  check(row && typeof row==='object' && !Array.isArray(row) && Object.keys(row).length===names.length &&
    names.every(name=>Object.hasOwn(row,name)));
}
export function blankSource(){
  return {network:'mainnet',generation,collection,issuer,treasury,valuationBill,technologyFeeBps:100,
    jurisdiction:'US-TN',assetClass:1,metadataRoot:null,previewHash:null,propertyId:null,pricingRound:null,
    xchPriceMinor:null,approvedTermsDigest:null,funding:Array.from({length:100},(_,i)=>({
      ordinal:i+1,sharePpm:10000,baseUsdMinor:75000,sealedParMojos:null,launcherParent:null,
    }))};
}

// Use the same ceiling and tie order for inspection and preparation. Numeric row order differs.
function allocation(xchPriceMinor:unknown){
  const rate=uint64(xchPriceMinor);
  check(rate>0n);
  const total=(7500000n*1000000000000n+rate-1n)/rate;
  check(total>=100n);
  const order=Array.from({length:100},(_,i)=>'deed.'+i).sort();
  const amounts=Array.from({length:100},(_,i)=>
    String(total/100n+(order.indexOf('deed.'+i)<Number(total%100n)?1n:0n)));
  return {total:String(total),amounts};
}

export function inspectEdition(data:unknown){
  const wrapped=!!data && typeof data==='object' && Object.hasOwn(data,'schema');
  let source=data;
  let simulation=false;
  if(wrapped){
    fields(data,['schema','mode','bill','source','sourceSha256','valuation']);
    check(data['schema']==='solslot.sunnymeade.mint-review.v1' &&
      (data['mode']==='SIMULATION'||data['mode']==='UNSIGNED_REVIEW'));
    source=data['source'];
    simulation=data['mode']==='SIMULATION';
  }
  fields(source,Object.keys(blankSource()));
  check(source['network']==='mainnet' && source['generation']===generation && source['collection']===collection &&
    source['issuer']===issuer && source['treasury']===treasury && source['valuationBill']===valuationBill &&
    source['technologyFeeBps']===100 && source['jurisdiction']==='US-TN' && source['assetClass']===1 &&
    Array.isArray(source['funding']) && source['funding'].length===100);
  const s=source;
  const commitments=labels.map(k=>s[k]).filter(x=>x!==null);
  check(commitments.every(digest) && new Set(commitments).size===commitments.length &&
    (simulation || commitments.every(x=>!reserved.has(x))));
  const missing=[...labels,'xchPriceMinor'].filter(k=>s[k]===null);
  const amounts=s['xchPriceMinor']===null?null:allocation(s['xchPriceMinor']).amounts;
  const parents=new Set<string>();
  const rows=source['funding'].map((r:unknown,i:number)=>{
    fields(r,['ordinal','launcherParent','sharePpm','baseUsdMinor','sealedParMojos']);
    const parent=r['launcherParent'], par=r['sealedParMojos'];
    check(r['ordinal']===i+1 && r['sharePpm']===10000 && r['baseUsdMinor']===75000);
    if(parent!==null){
      check(digest(parent) && !parents.has(parent) && (simulation || !reserved.has(parent)));
      parents.add(parent);
    }
    if(par!==null){
      check(uint64(par)>0n);
      if(amounts)check(par===amounts[i]);
    }
    const gaps=[parent===null?'launcherParent':'',par===null?'sealedParMojos':'',
      par!==null && !amounts?'xchPriceMinor to check par':''].filter(Boolean);
    const entry=parent!==null && par!==null ? list([bytes(parent),num(10000),num(75000),num(uint64(par))]):null;
    return {ordinal:i+1,gaps,entry};
  });
  const groups=Array.from({length:10},(_,i)=>{
    const part=rows.slice(i*10,i*10+10);
    return {start:i*10+1,end:i*10+10,complete:part.filter(r=>!r.gaps.length).length,
      rows:part.map(({ordinal,gaps})=>({ordinal,gaps}))};
  });
  const ready=groups.reduce((n,g)=>n+g.complete,0);
  const summary={groups,ready,missing,simulation,wrapped};
  if(missing.length || ready!==100){
    check(!wrapped);
    return {...summary,hashes:null};
  }
  const valuation=list([bytes(collection),...terms.slice(1).map(n=>num(Number(n)))]);
  const body=list([txt('MAINNET'),bytes(generation),bytes(collection),...commitments.slice(0,4).map(bytes),
    num(100),num(1),txt('US-TN'),list(rows.map(r=>r.entry!)),valuation]);
  const editionHash=list([txt('SOLSLOT_MAINNET_EDITION_V1'),body]).hash;
  const billHash=list([txt('MINT_MAINNET_EDITION'),bytes(collection),bytes(editionHash),num(100)]).hash;
  const sourceSha256=hash(canonicalConsent(source));
  const bill={kind:'MINT_MAINNET_EDITION',billHash,mainnetMint:{purpose:'MAINNET',collectionId:collection,editionHash,deedCount:100}};
  if(wrapped)check(canonicalConsent(data)===canonicalConsent({schema:'solslot.sunnymeade.mint-review.v1',
    mode:simulation?'SIMULATION':'UNSIGNED_REVIEW',source,sourceSha256,bill,valuation:terms}));
  return {...summary,hashes:{sourceSha256,editionHash,billHash,termsDigest:commitments[4]}};
}

function parseFile(text:string){
  check(text.length<=maxReviewBytes);
  const data:unknown=JSON.parse(text);
  // Reject duplicate keys, lossy numbers and extra documents. Ignore only JSON whitespace outside strings.
  const compact=text.replace(/"(?:[^"\\]|\\.)*"|[\t\r\n ]+/g,part=>part[0]==='"'?part:'');
  check(JSON.stringify(data)===compact);
  return data;
}

export function inspectFile(text:string){
  return inspectEdition(parseFile(text));
}

// Only the raw V1 template can be completed. Never derive a draft from a server or simulation wrapper.
export function prepareParCopy(text:string,pricingRound:string,xchPriceMinor:string){
  const source=parseFile(text);
  fields(source,Object.keys(blankSource()));
  inspectEdition(source);
  check(digest(pricingRound) && (source['pricingRound']===null || source['pricingRound']===pricingRound));
  check(source['xchPriceMinor']===null || source['xchPriceMinor']===xchPriceMinor);
  const {amounts,total}=allocation(xchPriceMinor);
  const rows=source['funding'];
  check(Array.isArray(rows));
  let filled=0;
  const funding=rows.map((row,i)=>{
    if(row.sealedParMojos!==null){
      check(row.sealedParMojos===amounts[i]);
      return row;
    }
    filled++;
    return {...row,sealedParMojos:amounts[i]};
  });
  const copy={...source,pricingRound,xchPriceMinor,funding};
  const json=JSON.stringify(copy,null,2)+'\n';
  const report=inspectFile(json);
  check(!report.wrapped && !report.simulation);
  return {json,total,filled,pricingRound,xchPriceMinor,missingParents:100-report.ready,
    missing:report.missing,sourceSha256:hash(canonicalConsent(copy))};
}
