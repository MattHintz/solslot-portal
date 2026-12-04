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

def build():
    p=argparse.ArgumentParser(); p.add_argument('evidence',type=Path); p.add_argument('sha256')
    p.add_argument('--preparation',type=Path);p.add_argument('--preparation-hash');p.add_argument('--anchor',type=Path);p.add_argument('--anchor-hash')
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
    out=ROOT/'.founder-input';out.mkdir(exist_ok=True)
    generated=out/'pins.ts'
    with generated.open('x') as f:f.write('export const pins = '+json.dumps(pins)+';\n')
    try:
        subprocess.run(['npm','run','security:chia-runtime'],cwd=ROOT,check=True)
        subprocess.run(['npm','run','prepare:google-vault-runtime'],cwd=ROOT,check=True)
        subprocess.run(['./node_modules/.bin/ng','build','--configuration','mainnet-founders'],cwd=ROOT,check=True)
    finally:generated.unlink()
if __name__=='__main__':build()
