"""Build the existing enrollment form only against independently pinned release evidence."""
import argparse
import hashlib
import json
from pathlib import Path
import re
import subprocess

ROOT = Path(__file__).resolve().parents[1]
COMPONENTS = {'protocol','api','evm','adminPortal','customerWeb','omnichain','samuel','keyOfSolomon','legacyBackend'}
def selection(raw, expected_sha256, portal_sha):
    def nonzero(value, size, prefix=''):
        return isinstance(value,str) and re.fullmatch(prefix+'[0-9a-f]{'+str(size)+'}',value) and int(value[len(prefix):],16) != 0
    if len(raw)>2**20 or hashlib.sha256(raw).hexdigest()!=expected_sha256: raise ValueError('Release receipt differs from operator pin')
    e=json.loads(raw); m=e['sourceManifest']; shas=m['sourceShas']
    canonical=json.dumps({k:v for k,v in m.items() if k!='manifestHash'},sort_keys=True,separators=(',',':'),ensure_ascii=True)
    mh='0x'+hashlib.sha256(canonical.encode('ascii')).hexdigest()
    if not (e['completeReleaseManifest'] is True and e['releaseRefsVerified'] is True and
            e['network']==m['network']=='mainnet' and e['testOnly'] is m['testOnly'] is False and
            e['releaseId']==m['releaseId']==e['releaseTag'] and e['releaseTag'] and
            m['kind']=='solslot-release-source-manifest' and e['manifestHash']==m['manifestHash']==mh and
            type(m['evmChainId']) is int and m['evmChainId'] in (1,8453) and nonzero(m['generationId'],64,'0x') and
            isinstance(shas,dict) and set(shas)==COMPONENTS and all(nonzero(s,40) for s in shas.values()) and shas['adminPortal']==portal_sha):
        raise ValueError('Incompatible mainnet source selection')
    return dict(ceremony=m['generationId'],release=mh,chain=m['evmChainId'])
def confirmed_selection(preparation_raw, anchor_raw, prep_sha, anchor_sha, release):
    """No operational wallet calls until a separate, operator-pinned post-genesis build."""
    def digest(v):return isinstance(v,str) and re.fullmatch(r'0x[0-9a-f]{64}',v) and int(v[2:],16)!=0
    if len(preparation_raw)>131072 or len(anchor_raw)>2200000 or not digest(prep_sha) or not digest(anchor_sha):
        raise ValueError('Invalid mainnet confirmed evidence bounds')
    p=json.loads(preparation_raw);a=json.loads(anchor_raw);m=json.loads(release)['sourceManifest']
    norm=json.dumps(p,sort_keys=True,separators=(',',':'),ensure_ascii=True).encode('ascii')
    if not ('0x'+hashlib.sha256(norm).hexdigest()==prep_sha and '0x'+hashlib.sha256(anchor_raw).hexdigest()==anchor_sha and
            p.get('purpose')=='SGT_VAULT_PREPARATION' and p.get('schemaVersion')==1 and
            p.get('network')==m['network']=='mainnet' and p['generationId']==m['generationId'] and p['sourceCommits']==m['sourceShas']
            and a.get('purpose')=='GENERATION_CHAIN_READ_ANCHOR' and a.get('schemaVersion')==1 and a['preparationManifest']==prep_sha):
        raise ValueError('Preparation, read anchor and selected release do not match')
    authority=p['coordinates']['authority']['launcherId']; members=p['administrators'];b=a['administrator']
    ids=[r['identityAuthorityLauncher'] for r in members]; daily=b['dailyPublicKeys']; recovery=b['recoveryPublicKeys'];source=b['sourceManifestHash']
    if not (digest(authority) and digest(source) and [r['slot'] for r in members]==[1,2,3] and all(map(digest,ids))
            and len(set(ids+[authority]))==4 and len(daily)==len(set(daily))==3 and len(recovery)==len(set(recovery))==3 and not set(daily)&set(recovery)
            and all(re.fullmatch(r'0x[0-9a-f]{96}',k) for k in recovery) and all(re.fullmatch(r'0x(?:0[23][0-9a-f]{64}|[0-9a-f]{96})',k) for k in daily)
            and all(r['wallet']=='chia_bls:'+k if len(k)==98 else re.fullmatch(r'0x[0-9a-f]{40}',r['wallet']) for r,k in zip(members,daily))):
        raise ValueError('Invalid confirmed mainnet authority or founder identities')
    return {'generation':p['generationId'],'anchor':anchor_sha,'preparation':prep_sha,'source':source,'authority':authority,'identities':ids,'daily':daily}

def valuation_selection(raw, expected_sha256, confirmed):
    """Bind the private valuation screen to one independently pinned saved review.

    This selects build inputs only. The browser still reconstructs the complete
    live consent and wallet spend before signing; no receipt is a chain proof.
    """
    def digest(value):
        return isinstance(value,str) and re.fullmatch(r'0x[0-9a-f]{64}',value) and int(value[2:],16)!=0
    def unique(pairs):
        value={}
        for key,item in pairs:
            if key in value:raise ValueError('Duplicate valuation review field')
            value[key]=item
        return value
    def safe_json(value):
        if isinstance(value,dict):return all(safe_json(item) for item in value.values())
        if isinstance(value,list):return all(map(safe_json,value))
        if type(value) is int:return abs(value)<=2**53-1
        return value is None or type(value) in (str,bool)
    if not (isinstance(confirmed,dict) and len(raw)<=2**20 and isinstance(expected_sha256,str) and
            re.fullmatch(r'[0-9a-f]{64}',expected_sha256) and hashlib.sha256(raw).hexdigest()==expected_sha256):
        raise ValueError('Valuation review requires confirmed Mainnet pins and its independent SHA-256')
    review=json.loads(raw,object_pairs_hook=unique)
    if not isinstance(review,dict) or not safe_json(review):raise ValueError('Invalid valuation review JSON')
    request=review.get('request');proposal=review.get('proposal')
    if not isinstance(request,dict) or not isinstance(proposal,dict):raise ValueError('Missing valuation request or proposal')
    statute=request.get('statutes')
    if not isinstance(statute,dict):raise ValueError('Missing collection valuation terms')
    canonical=json.dumps(request,sort_keys=True,separators=(',',':'),ensure_ascii=False,allow_nan=False).encode('utf-8')
    if not (review.get('network')=='mainnet' and review.get('generationId')==request.get('generationId')==confirmed.get('generation') and
            digest(confirmed.get('generation')) and review.get('sourceManifestHash')==confirmed.get('source') and digest(confirmed.get('source')) and
            review.get('authorityLauncherId')==confirmed.get('authority') and digest(confirmed.get('authority')) and
            review.get('identityLauncherIds')==confirmed.get('identities') and len(confirmed.get('identities',[]))==3 and
            all(map(digest,confirmed['identities'])) and review.get('kind')==request.get('kind')=='PUBLICATION_APPROVAL' and
            request.get('proposalKind')==proposal.get('kind')=='STATUTES' and statute.get('recordKind')=='COLLECTION' and
            {key:value for key,value in statute.items() if key!='currentRecords'}==proposal.get('statutes') and
            digest(review.get('proposalId')) and review.get('requestDigest')=='0x'+hashlib.sha256(canonical).hexdigest() and
            type(request.get('coadministratorSlot')) is int and request['coadministratorSlot'] in (1,2) and
            review.get('coadministratorSlot')==request['coadministratorSlot'] and
            type(request.get('feeCapMojos')) is int and 0<=request['feeCapMojos']<=1_000_000_000 and
            review.get('feeCapMojos')==str(request['feeCapMojos']) and
            type(review.get('votingSeconds')) is int and review['votingSeconds']==request.get('votingSeconds',259200)==259200):
        raise ValueError('Valuation review differs from the confirmed Mainnet generation or reviewed request')
    return {'proposalId':review['proposalId'],'requestDigest':review['requestDigest'],
            'request':{'coadministratorSlot':request['coadministratorSlot'],'feeCapMojos':request['feeCapMojos']}}

def publication_selection(raw, expected_sha256, release_raw, pins):
    """Select four hashes only after the original build verified all three prior inputs.

    A separate pin inside the independently pinned release receipt is mandatory.
    Supplying a worksheet, review or digest on the command line cannot opt it in.
    """
    def unique(pairs):
        result={}
        for key,value in pairs:
            if key in result:raise ValueError('Duplicate publication or release field')
            result[key]=value
        return result
    def digest(value):
        return type(value) is str and re.fullmatch(r'0x[0-9a-f]{64}',value) and int(value[2:],16)!=0
    if not (0<len(raw)<=4096 and isinstance(expected_sha256,str) and
            hashlib.sha256(raw).hexdigest()==expected_sha256 and
            json.loads(release_raw,object_pairs_hook=unique).get('sunnymeadePublicationSha256')==expected_sha256 and
            pins.get('chain')==8453 and 'confirmed' in pins and 'valuation' in pins):
        raise ValueError('Sunnymeade requires a release-bound independent pin and confirmed valuation')
    c=pins['confirmed'];v=pins['valuation']
    scope={'schema':'solslot.sunnymeade.publication-pins.v1','network':'mainnet',
           'releaseManifestHash':pins['release'],'generationId':c['generation'],'anchorHash':c['anchor'],
           'preparationManifestHash':c['preparation'],'sourceManifestHash':c['source'],
           'authorityLauncherId':c['authority'],'identityLauncherIds':c['identities'],
           'valuationRequestDigest':v['requestDigest'],'valuationProposalId':v['proposalId']}
    publication=json.loads(raw,object_pairs_hook=unique)
    keys=('sourceSha256','editionHash','billHash','termsDigest')
    if not (type(publication) is dict and set(publication)==set(scope).union(keys) and
            all(publication[k]==value for k,value in scope.items()) and
            pins['ceremony']==c['generation'] and v['request']['coadministratorSlot']==1 and
            all(digest(publication[k]) for k in keys) and len({publication[k] for k in keys})==4):
        raise ValueError('Sunnymeade publication differs from confirmed build scope')
    return {k:publication[k] for k in keys}

def build():
    p=argparse.ArgumentParser(); p.add_argument('evidence',type=Path); p.add_argument('sha256')
    p.add_argument('--preparation',type=Path);p.add_argument('--preparation-hash');p.add_argument('--anchor',type=Path);p.add_argument('--anchor-hash')
    p.add_argument('--valuation-review',type=Path,help='Saved Mainnet collection publication review, independently reviewed for this private desk')
    p.add_argument('--valuation-review-sha256',help='Independent SHA-256 pin for the exact saved review bytes')
    p.add_argument('--sunnymeade-publication',type=Path,help='Private issuance pin receipt, not an edition worksheet')
    p.add_argument('--sunnymeade-publication-sha256',help='SHA-256 also pinned by the independently selected release receipt')
    args=p.parse_args()
    git=lambda *v:subprocess.check_output(['git',*v],cwd=ROOT,text=True).strip()
    if git('status','--porcelain','--untracked-files=normal'):raise ValueError('Build a clean reviewed revision')
    with args.evidence.open('rb') as f: raw=f.read(2**20+1)
    pins=selection(raw,args.sha256,git('rev-parse','HEAD'))
    optional=[args.preparation,args.preparation_hash,args.anchor,args.anchor_hash]
    if any(optional):
        if not all(optional) or pins['chain']!=8453:raise ValueError('Both confirmed files and exact hashes on Base mainnet are required')
        with args.preparation.open('rb') as f, args.anchor.open('rb') as g:
            pins['confirmed']=confirmed_selection(f.read(131073),g.read(2200001),args.preparation_hash,args.anchor_hash,raw)
    if args.valuation_review or args.valuation_review_sha256:
        if not args.valuation_review or not args.valuation_review_sha256 or 'confirmed' not in pins:
            raise ValueError('Valuation build requires its saved review, exact SHA-256 and confirmed Mainnet evidence')
        with args.valuation_review.open('rb') as f:
            pins['valuation']=valuation_selection(f.read(2**20+1),args.valuation_review_sha256,pins['confirmed'])
    if args.sunnymeade_publication is not None or args.sunnymeade_publication_sha256 is not None:
        if not args.sunnymeade_publication or not args.sunnymeade_publication_sha256 or 'valuation' not in pins:
            raise ValueError('Sunnymeade requires both publication inputs and a confirmed valuation')
        with args.sunnymeade_publication.open('rb') as f:
            pins['sunnymeadePublication']=publication_selection(f.read(4097),args.sunnymeade_publication_sha256,raw,pins)
    out=ROOT/'.founder-input';out.mkdir(exist_ok=True)
    generated=out/'pins.ts'
    with generated.open('x') as f:f.write('export const pins = '+json.dumps(pins)+';\n')
    try:
        subprocess.run(['npm','run','security:chia-runtime'],cwd=ROOT,check=True)
        subprocess.run(['npm','run','prepare:google-vault-runtime'],cwd=ROOT,check=True)
        subprocess.run(['./node_modules/.bin/ng','build','--configuration','mainnet-founders'],cwd=ROOT,check=True)
    finally:generated.unlink()
if __name__=='__main__':build()

