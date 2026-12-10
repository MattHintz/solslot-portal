# Building the private Mainnet valuation desk

The `mainnet-founders` application uses `pins.valuation` to select the private
Sunnymeade collection approval and holder committee. The normal founder build
does not select a valuation. To reproduce the valuation build, supply the saved
publication review as an explicit build input alongside the existing release,
preparation and confirmed read-anchor evidence.

Use the complete saved `PUBLICATION_APPROVAL` review for the reviewed Sunnymeade
collection, as returned by the authenticated consent service. Preserve its exact
bytes and independently review its SHA-256 and `requestDigest`; the latter must
match the valuation digest configured on the paired API. This is the publication
review, not the holder ballot or an exported signed SpendBundle.

```bash
python scripts/build-founder-desk.py "$RELEASE_RECEIPT" "$RELEASE_SHA256" \
  --preparation "$PREPARATION_RECEIPT" \
  --preparation-hash "$PREPARATION_HASH" \
  --anchor "$CONFIRMED_READ_ANCHOR" \
  --anchor-hash "$CONFIRMED_READ_ANCHOR_HASH" \
  --valuation-review "$SAVED_PUBLICATION_REVIEW" \
  --valuation-review-sha256 "$SAVED_PUBLICATION_REVIEW_SHA256"
```

The builder requires the same Mainnet generation, source manifest, authority and
three identity launchers as the confirmed evidence. It checks the publication
kind, collection statute, canonical request digest, administrator seat, fee cap
and 72-hour voting window before producing the existing `ValuationConfig` fields.
The generated pins contain the proposal ID, request digest, coadministrator slot
and fee cap. The complete receipt and any recorded signatures are not bundled.

The browser continues to fetch and reconstruct the current consent and wallet
spend before each approval. Build selection does not prove that the vote opened
or change on-chain state. The [API operator handoff](https://github.com/MattHintz/solslot-api/blob/b9b93e853c6a599f5957f1a443ec2a6bd4966a7f/docs/mainnet-valuation-operator.md)
describes opening, anchoring, voting and finalization after the separate holder
authorizations.

Run the build-input regression checks with:

```bash
python scripts/test-founder-desk-build.py
```
