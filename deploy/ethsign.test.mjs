import { test } from "node:test";
import assert from "node:assert/strict";
import { Secp256k1, Keccak256, Random } from "@cosmjs/crypto";
import { fromBase64 } from "@cosmjs/encoding";
import { ethAddress, ethSign, subAccountPubkeyJson, MsgCreateSubAccount } from "./ethsign.mjs";

// me-hub x/kyc/keeper/keeper_test.go TestPubKeyFromString: this ethsecp256k1 pubkey's address
test("eth addresses match me-hub's own test vector", () => {
  const compressed = fromBase64("A83z2Fnur8jc+tGvkCJjkZTBeJDLSObk8nVKOpY9P679");
  assert.equal(ethAddress(Secp256k1.uncompressPubkey(compressed)), "me13w3mxrd9tvq3r6gzheqjuzf8pnaruvug5787yu");
});

test("the sub-account pubkey is the Any-JSON me-hub parses", () => {
  const compressed = fromBase64("A83z2Fnur8jc+tGvkCJjkZTBeJDLSObk8nVKOpY9P679");
  assert.deepEqual(JSON.parse(subAccountPubkeyJson(compressed)), {
    "@type": "/ethermint.crypto.v1.ethsecp256k1.PubKey",
    key: "A83z2Fnur8jc+tGvkCJjkZTBeJDLSObk8nVKOpY9P679",
  });
});

test("signatures are 64-byte r||s over keccak256 of the sign bytes", async () => {
  const kp = await Secp256k1.makeKeypair(Random.getBytes(32));
  const bytes = new TextEncoder().encode("sign doc bytes");
  const sig = await ethSign(bytes, kp.privkey);
  assert.equal(sig.length, 64);
  const { Secp256k1Signature } = await import("@cosmjs/crypto");
  const s = Secp256k1Signature.fromFixedLength(sig);
  assert.ok(await Secp256k1.verifySignature(s, new Keccak256(bytes).digest(), kp.pubkey));
});

test("MsgCreateSubAccount encodes fields 1-3 as strings", () => {
  const b = MsgCreateSubAccount.encode({ creator: "me1a", subAccount: "me1b", subAccountPubkey: "{}" }).finish();
  assert.deepEqual([...b], [10, 4, ...Buffer.from("me1a"), 18, 4, ...Buffer.from("me1b"), 26, 2, ...Buffer.from("{}")]);
});
