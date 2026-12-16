import { committeeDecision } from './committee-agenda';
import { GovernedBill } from './generation-governed-bill';

describe('Selected Mainnet committee decisions',()=>{
  const gen='0x98b865c8e1a28b7f1fa1225826c3efb9e62a33b2282a7998b77eea2ded757b63';
  const routes:GovernedBill[]=[
  {
    "kind": "STATUTES",
    "billHash": "0x82528e3feefdf43e7dbcbe427eca440b2e3f0db96095057a42c198fe50c644f8",
    "statutes": {
      "componentId": "0xd4edf59c9e1f845753e9212a54e7d2e0c27c820b0f91ba611bc4ebdc4e38286c",
      "launcherId": "0x8fd1818da983137bc71116494819983287f336d1e3b8f5f3a706a23d9da9e159",
      "revision": 1,
      "recordKind": "ROUTE",
      "key": "0xc687f157f9844654ff7e12022da3c9c68dbba7bf1c68b621e5e971251dcaa77a",
      "record": [
        "0xc687f157f9844654ff7e12022da3c9c68dbba7bf1c68b621e5e971251dcaa77a",
        "0x98b865c8e1a28b7f1fa1225826c3efb9e62a33b2282a7998b77eea2ded757b63",
        "0x98b865c8e1a28b7f1fa1225826c3efb9e62a33b2282a7998b77eea2ded757b63",
        "0xfa4a180ac326e67ea289b869e3448256f6af05721f7cf934cb9901baa6b7a99d",
        "0xfa4a180ac326e67ea289b869e3448256f6af05721f7cf934cb9901baa6b7a99d",
        3,
        1
      ],
      "previousRoot": "0x4bf5122f344554c53bde2ebb8cd2b7e3d1600ad631c385a5d7cce23c7785459a",
      "nextRoot": "0xf6c92ac9bf58b62eec2765727d10c279c29a6013221a3d4143b61239afd82d74"
    }
  },
  {
    "kind": "STATUTES",
    "billHash": "0x9755aec56c26a7a5428fa5d8cf8a612aa4d062c37ffabeb5dc731925ef2044c8",
    "statutes": {
      "componentId": "0xd4edf59c9e1f845753e9212a54e7d2e0c27c820b0f91ba611bc4ebdc4e38286c",
      "launcherId": "0x8fd1818da983137bc71116494819983287f336d1e3b8f5f3a706a23d9da9e159",
      "revision": 3,
      "recordKind": "ROUTE",
      "key": "0xc687f157f9844654ff7e12022da3c9c68dbba7bf1c68b621e5e971251dcaa77a",
      "record": [
        "0xc687f157f9844654ff7e12022da3c9c68dbba7bf1c68b621e5e971251dcaa77a",
        "0x98b865c8e1a28b7f1fa1225826c3efb9e62a33b2282a7998b77eea2ded757b63",
        "0x98b865c8e1a28b7f1fa1225826c3efb9e62a33b2282a7998b77eea2ded757b63",
        "0xfa4a180ac326e67ea289b869e3448256f6af05721f7cf934cb9901baa6b7a99d",
        "0xfa4a180ac326e67ea289b869e3448256f6af05721f7cf934cb9901baa6b7a99d",
        3,
        1
      ],
      "previousRoot": "0x4bf5122f344554c53bde2ebb8cd2b7e3d1600ad631c385a5d7cce23c7785459a",
      "nextRoot": "0xf6c92ac9bf58b62eec2765727d10c279c29a6013221a3d4143b61239afd82d74"
    }
  },
  {
    "kind": "STATUTES",
    "billHash": "0xd469cc9aa77e7f5bca4959854fb56d006e032a0ab329776acbd75845a0a26aad",
    "statutes": {
      "componentId": "0xd4edf59c9e1f845753e9212a54e7d2e0c27c820b0f91ba611bc4ebdc4e38286c",
      "launcherId": "0x8fd1818da983137bc71116494819983287f336d1e3b8f5f3a706a23d9da9e159",
      "revision": 2,
      "recordKind": "ROUTE",
      "key": "0xe5edf2ab2393b78adf9785eb1bfdeb5c1b4aafab62c08ab763b10bb6eefbef86",
      "record": [
        "0xe5edf2ab2393b78adf9785eb1bfdeb5c1b4aafab62c08ab763b10bb6eefbef86",
        "0x98b865c8e1a28b7f1fa1225826c3efb9e62a33b2282a7998b77eea2ded757b63",
        "0x98b865c8e1a28b7f1fa1225826c3efb9e62a33b2282a7998b77eea2ded757b63",
        "0xbbb51b246fbec1da1305be31dcf17151ccd0b8231a1ec306d7ce9f5b8c742b9e",
        "0xbbb51b246fbec1da1305be31dcf17151ccd0b8231a1ec306d7ce9f5b8c742b9e",
        3,
        1
      ],
      "previousRoot": "0xf6c92ac9bf58b62eec2765727d10c279c29a6013221a3d4143b61239afd82d74",
      "nextRoot": "0x8906a8aef2236abfb8671caf008407fc4110f982ea896d6edfcd100b41262dd7"
    }
  },
  {
    "kind": "STATUTES",
    "billHash": "0x2cec1835dbe294de480c7417e007327153bbe0178dbaec532bf88ebe2229290a",
    "statutes": {
      "componentId": "0xd4edf59c9e1f845753e9212a54e7d2e0c27c820b0f91ba611bc4ebdc4e38286c",
      "launcherId": "0x8fd1818da983137bc71116494819983287f336d1e3b8f5f3a706a23d9da9e159",
      "revision": 4,
      "recordKind": "ROUTE",
      "key": "0xe5edf2ab2393b78adf9785eb1bfdeb5c1b4aafab62c08ab763b10bb6eefbef86",
      "record": [
        "0xe5edf2ab2393b78adf9785eb1bfdeb5c1b4aafab62c08ab763b10bb6eefbef86",
        "0x98b865c8e1a28b7f1fa1225826c3efb9e62a33b2282a7998b77eea2ded757b63",
        "0x98b865c8e1a28b7f1fa1225826c3efb9e62a33b2282a7998b77eea2ded757b63",
        "0xbbb51b246fbec1da1305be31dcf17151ccd0b8231a1ec306d7ce9f5b8c742b9e",
        "0xbbb51b246fbec1da1305be31dcf17151ccd0b8231a1ec306d7ce9f5b8c742b9e",
        3,
        1
      ],
      "previousRoot": "0xf6c92ac9bf58b62eec2765727d10c279c29a6013221a3d4143b61239afd82d74",
      "nextRoot": "0x8906a8aef2236abfb8671caf008407fc4110f982ea896d6edfcd100b41262dd7"
    }
  },
  {
    "kind": "STATUTES",
    "billHash": "0xd3b70f019b6cb87efd4dd69b8e690575346494db0d61c9e62a3f60aab7a2bb3b",
    "statutes": {
      "componentId": "0xd4edf59c9e1f845753e9212a54e7d2e0c27c820b0f91ba611bc4ebdc4e38286c",
      "launcherId": "0x8fd1818da983137bc71116494819983287f336d1e3b8f5f3a706a23d9da9e159",
      "revision": 3,
      "recordKind": "ROUTE",
      "key": "0x0afafb70a71d9698da11f81ade6835ff3728736cfddece7d4cec1eeeda7b66e3",
      "record": [
        "0x0afafb70a71d9698da11f81ade6835ff3728736cfddece7d4cec1eeeda7b66e3",
        "0x98b865c8e1a28b7f1fa1225826c3efb9e62a33b2282a7998b77eea2ded757b63",
        "0x98b865c8e1a28b7f1fa1225826c3efb9e62a33b2282a7998b77eea2ded757b63",
        "0x634f9f0de1a6c39a2189948b8e61b6852fbf774f73b0e36e143e841c49a0798c",
        "0x634f9f0de1a6c39a2189948b8e61b6852fbf774f73b0e36e143e841c49a0798c",
        3,
        1
      ],
      "previousRoot": "0x8906a8aef2236abfb8671caf008407fc4110f982ea896d6edfcd100b41262dd7",
      "nextRoot": "0x046af3840f054a856c9d3db88f4648a2b9b5596a9a6feb7ef995a04f8bf64421"
    }
  },
  {
    "kind": "STATUTES",
    "billHash": "0xeb05a194205ae30c0a0869b3e7c59b5c5deb1cb6758d5c49eae1f86e5b2d583b",
    "statutes": {
      "componentId": "0xd4edf59c9e1f845753e9212a54e7d2e0c27c820b0f91ba611bc4ebdc4e38286c",
      "launcherId": "0x8fd1818da983137bc71116494819983287f336d1e3b8f5f3a706a23d9da9e159",
      "revision": 5,
      "recordKind": "ROUTE",
      "key": "0x0afafb70a71d9698da11f81ade6835ff3728736cfddece7d4cec1eeeda7b66e3",
      "record": [
        "0x0afafb70a71d9698da11f81ade6835ff3728736cfddece7d4cec1eeeda7b66e3",
        "0x98b865c8e1a28b7f1fa1225826c3efb9e62a33b2282a7998b77eea2ded757b63",
        "0x98b865c8e1a28b7f1fa1225826c3efb9e62a33b2282a7998b77eea2ded757b63",
        "0x634f9f0de1a6c39a2189948b8e61b6852fbf774f73b0e36e143e841c49a0798c",
        "0x634f9f0de1a6c39a2189948b8e61b6852fbf774f73b0e36e143e841c49a0798c",
        3,
        1
      ],
      "previousRoot": "0x8906a8aef2236abfb8671caf008407fc4110f982ea896d6edfcd100b41262dd7",
      "nextRoot": "0x046af3840f054a856c9d3db88f4648a2b9b5596a9a6feb7ef995a04f8bf64421"
    }
  }
];
  for(const p of routes)it('checks network, asset and revision '+p.statutes!.revision+' '+p.billHash.slice(0,8),()=>{
    const s=p.statutes!;
    expect(committeeDecision(p,gen)?.title).toContain('payment route');
    expect(committeeDecision(p,gen.replace('98','99'))).toBeNull();
    for(const change of [{revision:s.revision+1},{record:[...s.record.slice(0,6),0]},{nextRoot:s.previousRoot}]){
      expect(committeeDecision({...p,statutes:{...s,...change}},gen)).toBeNull();
    }
  });
  it('refuses unrelated or substituted reserve outputs',()=>{
    const p:GovernedBill={kind:'GRANT',billHash:'0xd71ead9c54878a1d65e56379e2999a7781c51ec44c53729934167b3d42160467',
      grant:{reserveCoinId:gen,outputs:[{kind:4,amount:10000,ownerPuzzleHash:gen,lockId:null},
        {kind:3,amount:960000,ownerPuzzleHash:'0x448f11f691ee5b1c97c3ae7ac87bcd8ab66222811de435d39bb829b826f3543f',lockId:null}]}};
    expect(committeeDecision(p,gen)).toBeNull();
  });
});
