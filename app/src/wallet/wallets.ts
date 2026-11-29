// Two ways to sign on ME Hub testnet.
//
// 1. Meta Earth Wallet (ME's own browser extension, window.meWallet). The
//    request and response shapes below were read from the extension's code,
//    version 3.5.10 (see CLAUDE.md, "how users sign on testnet"):
//    - connect(JSON.stringify({appName})) -> {status:"success", addressList:[...]}
//    - getAccount("{}") -> {status:"success", addressList:[{address, accountName, isActive, avatar, accountIndex, type}]}
//    - requestTransaction(JSON.stringify({transactionType:"ContractExecution", initiatingAddress,
//      contractAddress, msg: <JSON string>, funds: <JSON string of [{denom, amount}]>, memo}))
//      -> {txHash} or {status:"error", code, message}; every field must be a string.
//    The extension signs and submits through ME's own backend for the network the
//    user picked in it (Mainnet or Testnet). It doesn't report which one, so the
//    app checks the result on the testnet chain.
//
// 2. Keplr, as the fallback: the chain is suggested with coin type 118 (plain
//    secp256k1, which me-hub accepts), signed with signDirect and broadcast
//    through the testnet LCD.

import { CHAIN_ID, LCD, RPC, DENOM, DECIMALS, SYMBOL, BECH32_PREFIX, GAS_PRICE_UMEC } from "../config";
import type { Coin } from "./tx";
import type { SignDoc } from "cosmjs-types/cosmos/tx/v1beta1/tx";

export type WalletKind = "mewallet" | "keplr";

export interface Signer {
  kind: WalletKind;
  name: string;
  address: string;
  /** Sends one contract call. Resolves with the tx hash once the wallet has submitted it. */
  execute(contract: string, msg: unknown, funds: Coin[], memo: string, gasLimit: number): Promise<string>;
  onAccountChange?(cb: () => void): () => void;
}

export class WalletError extends Error {
  constructor(
    message: string,
    public readonly code?: string,
  ) {
    super(message);
  }
}

// ---------- Meta Earth Wallet ----------

type MeReply = { status?: string; code?: string; message?: string; txHash?: string; addressList?: unknown[] };
interface MeWallet {
  connect(p: string): Promise<MeReply>;
  disconnect?(p: string): Promise<MeReply>;
  getAccount(p: string): Promise<MeReply>;
  requestTransaction(p: string): Promise<MeReply>;
  on?(e: "accountsChanged", cb: (a: unknown) => void): void;
  off?(e: "accountsChanged", cb: (a: unknown) => void): void;
}
declare global {
  interface Window {
    meWallet?: MeWallet;
    keplr?: KeplrLike;
  }
}

/** The extension's error codes, in the user's words. */
const ME_ERRORS: Record<string, string> = {
  AUTH_USER_REJECTED: "You declined the connection in the wallet.",
  AUTH_POPUP_CLOSED: "The wallet window was closed before you confirmed.",
  AUTH_NO_ADDRESS_SELECTED: "No address was chosen in the wallet.",
  TX_USER_REJECTED: "You cancelled it in the wallet. Nothing was sent.",
  TX_POPUP_CLOSED: "The wallet window was closed before you confirmed. Nothing was sent.",
  TX_SESSION_EXPIRED: "The wallet's connection to this page expired. Connect again.",
  TX_SIGNER_NOT_PERMITTED: "This address isn't connected to this page in the wallet. Connect again and choose it.",
  TX_GAS_ESTIMATE_FAILED:
    "The wallet couldn't estimate the fee. Check that it's set to Testnet: on Mainnet this contract doesn't exist.",
  TX_SUBMIT_FAILED: "The wallet couldn't submit the transaction. Check your connection and try again.",
  BRIDGE_REQUEST_TIMEOUT: "The wallet didn't answer in time. Open it, unlock it, and try again.",
  BRIDGE_TRANSPORT_UNAVAILABLE: "Couldn't reach the wallet extension. Reload the page and try again.",
};
const meError = (r: MeReply, fallback: string) =>
  new WalletError(r.message === "cancelled" ? "You cancelled it in the wallet. Nothing was sent." : (ME_ERRORS[r.code ?? ""] ?? r.message ?? fallback), r.code);

export const hasMeWallet = () => typeof window !== "undefined" && !!window.meWallet;

export async function connectMeWallet(): Promise<Signer> {
  const w = window.meWallet;
  if (!w) throw new WalletError("Meta Earth Wallet isn't installed in this browser.");
  const c = await w.connect(JSON.stringify({ appName: "Rillo" }));
  if (c.status !== "success") throw meError(c, "The wallet didn't connect.");
  const acc = await w.getAccount("{}");
  if (acc.status !== "success" || !Array.isArray(acc.addressList) || !acc.addressList.length)
    throw meError(acc, "The wallet didn't share an address.");
  const list = acc.addressList as { address: string; isActive?: boolean }[];
  const address = (list.find((x) => x.isActive) ?? list[0]).address;
  if (!address?.startsWith(`${BECH32_PREFIX}1`)) throw new WalletError("The wallet returned an address that isn't an ME address.");
  return {
    kind: "mewallet",
    name: "Meta Earth Wallet",
    address,
    async execute(contract, msg, funds, memo) {
      const r = await w.requestTransaction(
        JSON.stringify({
          transactionType: "ContractExecution",
          initiatingAddress: address,
          contractAddress: contract,
          msg: JSON.stringify(msg),
          ...(funds.length ? { funds: JSON.stringify(funds) } : {}),
          memo,
        }),
      );
      if (typeof r.txHash === "string" && r.txHash) return r.txHash;
      throw meError(r, "The wallet didn't send the transaction.");
    },
    onAccountChange(cb) {
      const h = () => cb();
      w.on?.("accountsChanged", h);
      return () => w.off?.("accountsChanged", h);
    },
  };
}

// ---------- Keplr (fallback) ----------

interface KeplrLike {
  experimentalSuggestChain(info: unknown): Promise<void>;
  enable(chainId: string): Promise<void>;
  getKey(chainId: string): Promise<{ bech32Address: string; pubKey: Uint8Array; algo: string; name: string }>;
  signDirect(
    chainId: string,
    signer: string,
    doc: { bodyBytes: Uint8Array; authInfoBytes: Uint8Array; chainId: string; accountNumber: bigint },
  ): Promise<{ signed: SignDoc; signature: { signature: string } }>;
}

export const hasKeplr = () => typeof window !== "undefined" && !!window.keplr;

const MEC = { coinDenom: SYMBOL, coinMinimalDenom: DENOM, coinDecimals: DECIMALS };
export const KEPLR_CHAIN = {
  chainId: CHAIN_ID,
  chainName: "ME Hub testnet",
  rpc: RPC,
  rest: LCD,
  bip44: { coinType: 118 },
  bech32Config: {
    bech32PrefixAccAddr: BECH32_PREFIX,
    bech32PrefixAccPub: `${BECH32_PREFIX}pub`,
    bech32PrefixValAddr: `${BECH32_PREFIX}valoper`,
    bech32PrefixValPub: `${BECH32_PREFIX}valoperpub`,
    bech32PrefixConsAddr: `${BECH32_PREFIX}valcons`,
    bech32PrefixConsPub: `${BECH32_PREFIX}valconspub`,
  },
  currencies: [MEC],
  feeCurrencies: [{ ...MEC, gasPriceStep: { low: GAS_PRICE_UMEC, average: GAS_PRICE_UMEC, high: GAS_PRICE_UMEC * 2 } }],
  stakeCurrency: MEC,
  features: [],
};

export async function connectKeplr(): Promise<Signer> {
  const k = window.keplr;
  if (!k) throw new WalletError("Keplr isn't installed in this browser.");
  try {
    await k.experimentalSuggestChain(KEPLR_CHAIN);
    await k.enable(CHAIN_ID);
  } catch (e) {
    throw new WalletError(`Keplr didn't add ME Hub testnet: ${(e as Error).message}`);
  }
  const key = await k.getKey(CHAIN_ID);
  return {
    kind: "keplr",
    name: "Keplr",
    address: key.bech32Address,
    async execute(contract, msg, funds, memo, gasLimit) {
      const { signAndBroadcastDirect } = await import("./tx");
      return signAndBroadcastDirect(key.bech32Address, key.pubKey, contract, msg, funds, memo, gasLimit, async (doc) => {
        const r = await k.signDirect(CHAIN_ID, key.bech32Address, {
          bodyBytes: doc.bodyBytes,
          authInfoBytes: doc.authInfoBytes,
          chainId: doc.chainId,
          accountNumber: doc.accountNumber,
        });
        const sig = Uint8Array.from(atob(r.signature.signature), (c) => c.charCodeAt(0));
        return { signed: r.signed, signature: sig };
      }).catch((e: Error) => {
        if (/reject|denied|cancel/i.test(e.message)) throw new WalletError("You cancelled it in Keplr. Nothing was sent.");
        throw e;
      });
    },
  };
}
