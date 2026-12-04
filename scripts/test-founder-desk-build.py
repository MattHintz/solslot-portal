import copy,hashlib,json,runpy,unittest
from pathlib import Path
b=runpy.run_path(str(Path(__file__).with_name('build-founder-desk.py')))
def evidence(change=None):
    m=dict(kind='solslot-release-source-manifest',sourceShas={k:'a'*40 for k in b['COMPONENTS']},network='mainnet',testOnly=False,releaseId='synthetic-browser',generationId='0x'+'42'*32,evmChainId=8453)
    e=dict(network='mainnet',testOnly=False,releaseId=m['releaseId'],releaseTag=m['releaseId'],completeReleaseManifest=True,releaseRefsVerified=True,sourceManifest=m)
    if change: change(e,m)
    m['manifestHash']=e['manifestHash']='0x'+hashlib.sha256(json.dumps(m,sort_keys=True,separators=(',',':')).encode()).hexdigest()
    return json.dumps(e).encode()
class Selection(unittest.TestCase):
    def test_selection(self):
        for chain in (8453,1):
            r=evidence(lambda e,m:m.update(evmChainId=chain));self.assertEqual(b['selection'](r,hashlib.sha256(r).hexdigest(),'a'*40)['chain'],chain)
    def test_mismatch(self):
        for change in (lambda e,m:e.update(testOnly=True),lambda e,m:m.update(network='testnet11'),lambda e,m:m.update(evmChainId=84532),lambda e,m:e.update(releaseRefsVerified=False),lambda e,m:m['sourceShas'].pop('adminPortal'),lambda e,m:m.update(generationId='0x'+'00'*32),lambda e,m:m['sourceShas'].update(adminPortal='b'*40)):
            r=evidence(change)
            with self.assertRaises((ValueError,KeyError)):b['selection'](r,hashlib.sha256(r).hexdigest(),'a'*40)
    def test_wrong_pin(self):
        with self.assertRaises(ValueError):b['selection'](evidence(),'0'*64,'a'*40)
if __name__=='__main__':unittest.main()
