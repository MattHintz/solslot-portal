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
def build():
    p=argparse.ArgumentParser(); p.add_argument('evidence',type=Path); p.add_argument('sha256')
    args=p.parse_args()
    git=lambda *v:subprocess.check_output(['git',*v],cwd=ROOT,text=True).strip()
    if git('status','--porcelain','--untracked-files=normal'):raise ValueError('Build a clean reviewed revision')
    with args.evidence.open('rb') as f: pins=selection(f.read(2**20+1),args.sha256,git('rev-parse','HEAD'))
    out=ROOT/'.founder-input';out.mkdir(exist_ok=True)
    generated=out/'pins.ts'
    with generated.open('x') as f:f.write('export const pins = '+json.dumps(pins)+';\n')
    try:
        subprocess.run(['npm','run','security:chia-runtime'],cwd=ROOT,check=True)
        subprocess.run(['npm','run','prepare:google-vault-runtime'],cwd=ROOT,check=True)
        subprocess.run(['./node_modules/.bin/ng','build','--configuration','mainnet-founders'],cwd=ROOT,check=True)
    finally:generated.unlink()
if __name__=='__main__':build()
