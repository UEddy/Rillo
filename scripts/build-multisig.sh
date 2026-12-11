#!/usr/bin/env bash
# Builds CosmWasm's cw3-fixed-multisig from cw-plus tag v1.1.2, unmodified, with the same
# optimizer as Rillo (cosmwasm/optimizer:0.16.1, pinned by digest, Rust 1.81), and checks it against the
# chain's VM. Output: artifacts/cw3_fixed_multisig.wasm.
#
#   scripts/build-multisig.sh            (from the repository root; needs git and docker)
#
# One lockfile change, no source change: scripts/cw-plus/v1.1.2.Cargo.lock replaces the tag's
# Cargo.lock. It is the tag's lockfile after `cargo +1.81.0 update -p cosmwasm-std --precise
# 1.5.11` (cw3-fixed-multisig asks for cosmwasm-std "1.4.0", so ^1.4: 1.5.11 is in range).
# Why: the tag locks cosmwasm-std 1.4.0, whose release_buffer records a buffer's capacity as
# its length, so the contract frees memory with the wrong size. Rust >= 1.78's allocator
# (dlmalloc 0.2.6) asserts on that, and the optimizer's Rust 1.81 build aborts on chain:
# "assertion failed: psize <= size + max_overhead" (seen on mechain_400-1, 2026-12-10, and
# reproduced in cosmwasm-vm 1.4.1 by tools/vm-smoke). cosmwasm-std 1.5.4 fixed it ("Correctly
# deallocate vectors that were turned into a Region via release_buffer", CosmWasm #2062).
# 1.5.11 is the version Rillo itself uses. Checked into the repo so the build is reproducible.
set -euo pipefail
TAG=v1.1.2
COMMIT=d33824679d5b91ca0b4615a8dede7e0028947486
TAG_LOCK=a123e78bd81f7bbebe6bb0f582e26d8926a70d1fb28db5bc38adf026316f7086
OUR_LOCK=7eb25562394db22cf6dc2123133e61f0429e368902c585b761b0f5a19df2f617
ROOT=$(pwd)
WORK=${MULTISIG_WORKDIR:-$ROOT/target/cw-plus-$TAG}
rm -rf "$WORK"
git clone -q --depth 1 --branch "$TAG" https://github.com/CosmWasm/cw-plus.git "$WORK"
test "$(git -C "$WORK" rev-parse HEAD)" = "$COMMIT" || { echo "cw-plus $TAG is not $COMMIT"; exit 1; }
test "$(sha256sum < "$WORK/Cargo.lock" | cut -d' ' -f1)" = "$TAG_LOCK" || { echo "the tag's Cargo.lock changed"; exit 1; }
test "$(sha256sum < "$ROOT/scripts/cw-plus/v1.1.2.Cargo.lock" | cut -d' ' -f1)" = "$OUR_LOCK" || { echo "scripts/cw-plus/v1.1.2.Cargo.lock changed"; exit 1; }
cp "$ROOT/scripts/cw-plus/v1.1.2.Cargo.lock" "$WORK/Cargo.lock"
grep -A1 '^name = "cosmwasm-std"$' "$WORK/Cargo.lock" | grep -q 'version = "1.5.11"' || { echo "cosmwasm-std is not 1.5.11"; exit 1; }
test "$(git -C "$WORK" status --porcelain)" = " M Cargo.lock" || { echo "something besides Cargo.lock changed"; exit 1; }
docker run --rm ${DOCKER_EXTRA:-} -v "$WORK":/code \
  --mount type=volume,source=registry_cache,target=/usr/local/cargo/registry \
  cosmwasm/optimizer:0.16.1@sha256:b9c92b2900b7ebaab3499203615c1b8589592bc557355ed3432e48851ffde69e
mkdir -p "$ROOT/artifacts"
cp "$WORK/artifacts/cw3_fixed_multisig.wasm" "$ROOT/artifacts/"
# the build must give the recorded hash (deploy/multisig.mjs MULTISIG_SHA256, DEPLOY.md §1)
WANT=abd1ee3b8fd33e4b733841ce3f084f42d99284f32c60d92dbb5018924b512ec2
grep -q "MULTISIG_SHA256 = \"$WANT\"" "$ROOT/deploy/multisig.mjs" || { echo "WANT differs from deploy/multisig.mjs"; exit 1; }
GOT=$(sha256sum "$ROOT/artifacts/cw3_fixed_multisig.wasm" | cut -d' ' -f1)
echo "$GOT  cw3_fixed_multisig.wasm"
test "$GOT" = "$WANT" || { echo "cw3_fixed_multisig.wasm is $GOT, not the recorded $WANT"; exit 1; }
