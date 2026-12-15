import copy,hashlib,json,runpy,sys,tempfile,unittest
from pathlib import Path
from unittest.mock import patch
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

class ValuationBuild(unittest.TestCase):
    @staticmethod
    def reviewed_scope():
        digest=lambda n:'0x'+bytes([n]).hex()*32
        confirmed={'generation':digest(1),'source':digest(2),'authority':digest(3),
            'identities':[digest(n) for n in (4,5,6)]}
        statute={'recordKind':'COLLECTION','key':digest(24),
            'record':[digest(24),87000000000,87000000000,1,1797433200,1797519600,1]}
        request={'kind':'PUBLICATION_APPROVAL','generationId':confirmed['generation'],'coadministratorSlot':1,
            'feeCapMojos':1000,'proposalKind':'STATUTES','requestKey':'synthetic-sunnymeade','statutes':statute}
        canonical=json.dumps(request,sort_keys=True,separators=(',',':')).encode()
        review={'network':'mainnet','kind':'PUBLICATION_APPROVAL','generationId':confirmed['generation'],
            'sourceManifestHash':confirmed['source'],'authorityLauncherId':confirmed['authority'],
            'identityLauncherIds':confirmed['identities'],'request':request,'requestDigest':'0x'+hashlib.sha256(canonical).hexdigest(),
            'proposalId':digest(25),'proposal':{'kind':'STATUTES','statutes':copy.deepcopy(statute)},
            'coadministratorSlot':1,'feeCapMojos':'1000','votingSeconds':259200}
        return review,confirmed

    def test_valuation_rejects_wrong_pins_scope_and_changed_terms(self):
        mutations=[
            lambda r:r.update(network='testnet11'),
            lambda r:r.update(generationId='0x'+'aa'*32),
            lambda r:r.update(sourceManifestHash='0x'+'aa'*32),
            lambda r:r.update(authorityLauncherId='0x'+'aa'*32),
            lambda r:r['identityLauncherIds'].reverse(),
            lambda r:r.update(kind='PAUSE_NEW_OPERATIONS'),
            lambda r:r['proposal'].update(kind='MINT_TEST_ONLY'),
            lambda r:r['proposal']['statutes'].update(recordKind='ROUTE'),
            lambda r:r['request']['statutes']['record'].__setitem__(1,1),
            lambda r:r.update(requestDigest='0x'+'aa'*32),
            lambda r:r.update(proposalId='0x'+'00'*32),
            lambda r:r['request'].update(coadministratorSlot=True),
            lambda r:r['request'].update(feeCapMojos=1_000_000_001),
            lambda r:r['request'].update(feeCapMojos=1.5),
            lambda r:r['request'].update(feeCapMojos=2**53),
            lambda r:r.update(votingSeconds=300),
            lambda r:r['request'].update(votingSeconds=300),
        ]
        for index,mutate in enumerate(mutations):
            with self.subTest(mutation=index):
                review,confirmed=self.reviewed_scope()
                # Keep independent configured pins distinct from the exported response.
                confirmed=copy.deepcopy(confirmed);mutate(review)
                if index!=9:
                    canonical=json.dumps(review['request'],sort_keys=True,separators=(',',':')).encode()
                    review['requestDigest']='0x'+hashlib.sha256(canonical).hexdigest()
                raw=json.dumps(review).encode()
                with self.assertRaises(ValueError):
                    b['valuation_selection'](raw,hashlib.sha256(raw).hexdigest(),confirmed)
        review,confirmed=self.reviewed_scope();raw=json.dumps(review).encode();pin=hashlib.sha256(raw).hexdigest()
        for badpin,pins in [('0'*64,confirmed),(pin,None)]:
            with self.assertRaises(ValueError):b['valuation_selection'](raw,badpin,pins)
        for badraw in [raw+b' ' , b'{"network":"mainnet","network":"testnet11"}',b'x'*(2**20+1)]:
            with self.assertRaises(ValueError):
                b['valuation_selection'](badraw,pin if badraw==raw+b' ' else hashlib.sha256(badraw).hexdigest(),confirmed)

    def test_valuation_exports_only_the_review_binding(self):
        review,confirmed=self.reviewed_scope()
        review['signatures']=[{'slot':0,'signedAt':123}]
        raw=json.dumps(review).encode()
        selected=b['valuation_selection'](raw,hashlib.sha256(raw).hexdigest(),confirmed)
        self.assertEqual(selected,{'proposalId':review['proposalId'],'requestDigest':review['requestDigest'],
            'request':{'coadministratorSlot':1,'feeCapMojos':1000}})
        self.assertNotIn('signatures',selected)

    def test_saved_mainnet_valuation_survives_the_supported_build(self):
        release=evidence();m=json.loads(release)['sourceManifest']
        digest=lambda n:'0x'+bytes([n]).hex()*32
        key=lambda n:'0x'+bytes([n]).hex()*48
        encode=lambda value:json.dumps(value,sort_keys=True,separators=(',',':')).encode()
        sha=lambda raw:hashlib.sha256(raw).hexdigest()
        daily=[key(n) for n in (10,11,12)]
        preparation={'schemaVersion':1,'purpose':'SGT_VAULT_PREPARATION','generationId':m['generationId'],'network':'mainnet',
            'sourceCommits':m['sourceShas'],'coordinates':{'authority':{'launcherId':digest(5)}},
            'administrators':[{'slot':i+1,'wallet':'chia_bls:'+k,'identityAuthorityLauncher':digest(i+1)} for i,k in enumerate(daily)]}
        preparation_raw=encode(preparation)
        anchor={'schemaVersion':1,'purpose':'GENERATION_CHAIN_READ_ANCHOR','preparationManifest':'0x'+sha(preparation_raw),
            'administrator':{'dailyPublicKeys':daily,'recoveryPublicKeys':[key(n) for n in (21,22,23)],'sourceManifestHash':digest(17)}}
        anchor_raw=encode(anchor)
        request={'kind':'PUBLICATION_APPROVAL','generationId':m['generationId'],'coadministratorSlot':1,
            'feeCapMojos':1000,'proposalKind':'STATUTES','requestKey':'synthetic-sunnymeade',
            'statutes':{'recordKind':'COLLECTION','key':digest(24),'record':[digest(24),87000000000,87000000000,1,1797433200,1797519600,1]}}
        review={'kind':'PUBLICATION_APPROVAL','network':'mainnet','generationId':m['generationId'],
            'sourceManifestHash':digest(17),'authorityLauncherId':digest(5),'identityLauncherIds':[digest(n) for n in (1,2,3)],
            'proposalId':digest(25),'requestDigest':'0x'+sha(encode(request)),'coadministratorSlot':1,'feeCapMojos':'1000',
            'request':request,'proposal':{'kind':'STATUTES','statutes':request['statutes']},'votingSeconds':259200}
        review_raw=encode(review)
        with tempfile.TemporaryDirectory() as directory:
            root=Path(directory)
            for name,raw in [('release.json',release),('preparation.json',preparation_raw),('anchor.json',anchor_raw),('valuation.json',review_raw)]:
                (root/name).write_bytes(raw)
            argv=['build-founder-desk.py',str(root/'release.json'),sha(release),
                '--preparation',str(root/'preparation.json'),'--preparation-hash','0x'+sha(preparation_raw),
                '--anchor',str(root/'anchor.json'),'--anchor-hash','0x'+sha(anchor_raw),
                '--valuation-review',str(root/'valuation.json'),'--valuation-review-sha256',sha(review_raw)]
            observed=[]
            def command(args,**kwargs):
                if args[0]=='./node_modules/.bin/ng':
                    source=(root/'.founder-input/pins.ts').read_text()
                    observed.append(json.loads(source.removeprefix('export const pins = ').removesuffix(';\n')))
            def git(args,**kwargs):
                return '' if args[1]=='status' else 'a'*40
            with patch.dict(b['build'].__globals__,ROOT=root),patch.object(sys,'argv',argv[:-4]),\
                    patch('subprocess.check_output',side_effect=git),patch('subprocess.run',side_effect=command):
                b['build']()
            self.assertNotIn('valuation',observed[0])
            with patch.dict(b['build'].__globals__,ROOT=root),patch.object(sys,'argv',argv),\
                    patch('subprocess.check_output',side_effect=git),patch('subprocess.run',side_effect=command):
                b['build']()
            self.assertEqual(len(observed),2)
            self.assertEqual(observed[1]['valuation'],{
                'proposalId':review['proposalId'],'requestDigest':review['requestDigest'],
                'request':{'coadministratorSlot':1,'feeCapMojos':1000}})
            self.assertFalse((root/'.founder-input/pins.ts').exists())
            # No opt-in, no new generated fields. Existing valuation remains independently required.
            self.assertEqual(observed[1],dict(observed[0],valuation=observed[1]['valuation']))
            fields=dict(sourceSha256=digest(40),editionHash=digest(41),billHash=digest(42),termsDigest=digest(43))
            receipt=dict(schema='solslot.sunnymeade.publication-pins.v1',network='mainnet',
                releaseManifestHash=m['manifestHash'],generationId=m['generationId'],anchorHash='0x'+sha(anchor_raw),
                preparationManifestHash='0x'+sha(preparation_raw),sourceManifestHash=digest(17),
                authorityLauncherId=digest(5),identityLauncherIds=review['identityLauncherIds'],
                valuationRequestDigest=review['requestDigest'],valuationProposalId=review['proposalId'],**fields)
            raw=encode(receipt)
            def attempt(data=raw,*,bind=True,flags=4,valuation=True,expected=None):
                pin=sha(data) if expected is None else expected
                selected=encode(dict(json.loads(release),sunnymeadePublicationSha256=pin)) if bind else release
                (root/'release.json').write_bytes(selected)
                path=root/'issuance.json';path.write_bytes(data)
                options=['--sunnymeade-publication',str(path),'--sunnymeade-publication-sha256',pin]
                args=argv[:2]+[sha(selected)]+(argv[3:] if valuation else argv[3:-4])+options[:flags]
                with patch.dict(b['build'].__globals__,ROOT=root),patch.object(sys,'argv',args),\
                        patch('subprocess.check_output',side_effect=git),patch('subprocess.run',side_effect=command):
                    b['build']()
            for invalid in [dict(bind=False),dict(flags=2),dict(valuation=False),dict(expected='0'*64),
                            dict(data=raw+b' ',expected=sha(raw)),dict(data=raw+b' '*4096),
                            dict(data=raw[:-1]+b',"network":"mainnet"}')]:
                with self.subTest(case=list(invalid)),self.assertRaises(ValueError):attempt(**invalid)
            for key in receipt:
                bad=digest(50) if key not in fields else '0x'+'00'*32
                with self.subTest(field=key),self.assertRaises(ValueError):attempt(encode(dict(receipt,**{key:bad})))
            for change in [dict(browser=True),dict(billHash=fields['sourceSha256']),dict(termsDigest=None)]:
                with self.assertRaises(ValueError):attempt(encode(dict(receipt,**change)))
            self.assertEqual(len(observed),2)
            attempt()
            self.assertEqual(observed[2],dict(observed[1],sunnymeadePublication=fields))
            self.assertFalse((root/'.founder-input/pins.ts').exists())

if __name__=='__main__':unittest.main()

