#!/usr/bin/env bash
# Builds CosmWasm's cw3-fixed-multisig from cw-plus tag v1.1.2, unmodified, with the same
# optimizer as Rillo (cosmwasm/optimizer:0.16.1, pinned by digest, Rust 1.81), and checks it against the
# chain's VM. Output: artifacts/cw3_fixed_multisig.wasm (+ its line in checksums.txt).
#
#   scripts/build-multisig.sh            (from the repository root; needs git, cargo, docker)
#
# One lockfile change, no source change: the tag's Cargo.lock pins bnum 0.8.0, which
# Rust 1.81 can't compile (const copy_to_nonoverlapping). bnum 0.8.1 is a patch release in
# the same ^0.8 range cosmwasm-std 1.4.0 asks for, and it compiles on 1.81.
set -euo pipefail
TAG=v1.1.2
COMMIT=d33824679d5b91ca0b4615a8dede7e0028947486
ROOT=$(pwd)
WORK=${MULTISIG_WORKDIR:-$ROOT/target/cw-plus-$TAG}
rm -rf "$WORK"
git clone -q --depth 1 --branch "$TAG" https://github.com/CosmWasm/cw-plus.git "$WORK"
test "$(git -C "$WORK" rev-parse HEAD)" = "$COMMIT" || { echo "cw-plus $TAG is not $COMMIT"; exit 1; }
# cargo 1.81 (the optimizer's toolchain) keeps the lockfile format: the diff is bnum's version
# and checksum only
(cd "$WORK" && cargo +1.81.0 update -q -p bnum --precise 0.8.1)
git -C "$WORK" diff -- Cargo.lock
test "$(git -C "$WORK" diff --numstat)" = "2	2	Cargo.lock" || { echo "unexpected lockfile change"; exit 1; }
test -z "$(git -C "$WORK" status --porcelain -- contracts packages)" || { echo "source changed"; exit 1; }
docker run --rm ${DOCKER_EXTRA:-} -v "$WORK":/code \
  --mount type=volume,source=registry_cache,target=/usr/local/cargo/registry \
  cosmwasm/optimizer:0.16.1@sha256:b9c92b2900b7ebaab3499203615c1b8589592bc557355ed3432e48851ffde69e
mkdir -p "$ROOT/artifacts"
cp "$WORK/artifacts/cw3_fixed_multisig.wasm" "$ROOT/artifacts/"
# the build must give the recorded hash (deploy/multisig.mjs MULTISIG_SHA256, DEPLOY.md §1)
WANT=68015cf277f57333eede863a01f757d9a3b1278886a53b23ac2d06f27846b8d7
grep -q "MULTISIG_SHA256 = \"$WANT\"" "$ROOT/deploy/multisig.mjs" || { echo "WANT differs from deploy/multisig.mjs"; exit 1; }
GOT=$(sha256sum "$ROOT/artifacts/cw3_fixed_multisig.wasm" | cut -d' ' -f1)
echo "$GOT  cw3_fixed_multisig.wasm"
test "$GOT" = "$WANT" || { echo "cw3_fixed_multisig.wasm is $GOT, not the recorded $WANT"; exit 1; }
