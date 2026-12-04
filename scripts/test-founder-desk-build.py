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
    def test_post_genesis_pins_match_exact_release_and_receiving_identity(self):
        r=evidence();m=json.loads(r)['sourceManifest'];d=lambda n:'0x'+bytes([n]).hex()*32
        pk=lambda n:'0x'+bytes([n]).hex()*48
        daily=[pk(i) for i in [10,11,12]]
        p={'schemaVersion':1,'purpose':'SGT_VAULT_PREPARATION','generationId':m['generationId'],'network':'mainnet',
           'sourceCommits':m['sourceShas'],'coordinates':{'authority':{'launcherId':d(5)}},
           'administrators':[{'slot':i+1,'wallet':'chia_bls:'+k,'identityAuthorityLauncher':d(i+1)} for i,k in enumerate(daily)]}
        norm=lambda x:json.dumps(x,sort_keys=True,separators=(',',':')).encode()
        hash_=lambda x:'0x'+hashlib.sha256(x).hexdigest()
        a={'schemaVersion':1,'purpose':'GENERATION_CHAIN_READ_ANCHOR','preparationManifest':hash_(norm(p)),
           'administrator':{'dailyPublicKeys':daily,'recoveryPublicKeys':[pk(i) for i in [21,22,23]],'sourceManifestHash':d(17)}}
        def use(p,a,r=r):return b['confirmed_selection'](norm(p),norm(a),hash_(norm(p)),hash_(norm(a)),r)
        self.assertEqual(use(p,a)['identities'],[d(1),d(2),d(3)])
        badp=copy.deepcopy(p);badp['administrators'][1]['wallet']='chia_bls:'+daily[0]
        for pp,aa in [(badp,{**a,'preparationManifest':hash_(norm(badp))}),(p,{**a,'preparationManifest':d(9)}),
                (p,{**a,'administrator':{**a['administrator'],'dailyPublicKeys':[daily[0]]*3}})]:
            with self.assertRaises(ValueError):use(pp,aa)
        for i in [2,3]:
            args=[norm(p),norm(a),hash_(norm(p)),hash_(norm(a)),r];args[i]=d(9)
            with self.assertRaises(ValueError):b['confirmed_selection'](*args)
        with self.assertRaises(ValueError):use(p,a,evidence(lambda e,m:m.update(network='testnet11')))

if __name__=='__main__':unittest.main()
