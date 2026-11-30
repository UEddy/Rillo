// ME Pass's JSBridge, for the mini-app build only.
//
// Everything here follows ME's "Unified JSBridge Integration Guide" (Open Platform
// docs, article_2, updated 2026-05-10) and "Mini App Host Integration Guide"
// (article_4's content, updated 2026-06-05), both at mepassportal-open.mec.me/en-US/docs/:
// - one entry point, invokeAppFunction(method, params, errorFn?) (article_2 §1, §9);
// - the channels, in the documented order: Flutter WebView first, then WKWebView on
//   iOS, then Android's injected objects jsToApp, JSBright, MyKotlinObject (§2.1, §2.2);
// - the payload is a JSON string {method, params: {...params, method, methodId}} (§1);
// - the host answers through window.MeConnect(message); params.method must match and
//   methodId comes back unchanged, and H5 checks it (§1, §4.1);
// - outside the host, errorFn runs and the page is never blocked (§2.3);
// - every call has a timeout, 3 to 5 s for general capabilities (article_4 §9.1);
// - tokens and signature data are never logged (article_2 §9; article_4 §11).
//
// Rillo uses two methods, both in the guide's list of "standard JSBridge capabilities
// available to every mini app" (article_2 §3): getUserInfo and openLink. It never calls
// sendAuthSign: signing is a capability ME may have to enable per project (article_4
// §3.3), and nothing shows ME Pass signs for the testnet the demo contract is on.
//
// Personal data (CLAUDE.md rule 3): getUserInfo also returns a session token, the
// country, the verification region, an invitation code and a level (article_2 §5.1).
// pickUser() keeps only the address and the verification status, in memory, and drops
// the rest at once. Nothing is logged, nothing is written to storage.

// A 20-byte ME account: "me1" + 38 bech32 characters (the same rule as lib/format's
// isMeAddress, kept here so the bridge has no imports and runs under Node's tests).
const ACCOUNT_RE = /^me1[02-9ac-hj-np-z]{38}$/;

type Win = Record<string, any>;

export type Channel = "flutter" | "webkit" | "android:jsToApp" | "android:JSBright" | "android:MyKotlinObject";

/** The host channel ME Pass injected, in the guide's order; null outside ME Pass. */
export function hostChannel(w: Win = window as unknown as Win): Channel | null {
  if (typeof w.flutter_inappwebview?.callHandler === "function") return "flutter";
  if (typeof w.webkit?.messageHandlers?.jsToApp?.postMessage === "function") return "webkit";
  if (typeof w.jsToApp?.postMessage === "function") return "android:jsToApp";
  if (typeof w.JSBright?.postMessage === "function") return "android:JSBright";
  if (typeof w.MyKotlinObject?.postMessage === "function") return "android:MyKotlinObject";
  return null;
}

/** Sends one call to the host. Outside the host it runs errorFn and returns false. */
export function invokeAppFunction(method: string, params: Record<string, unknown>, errorFn?: () => void, w: Win = window as unknown as Win): boolean {
  const ch = hostChannel(w);
  if (!ch) {
    errorFn?.();
    return false;
  }
  const payload = JSON.stringify({ method, params: { ...params, method } });
  if (ch === "flutter") w.flutter_inappwebview.callHandler("jsToApp", payload);
  else if (ch === "webkit") w.webkit.messageHandlers.jsToApp.postMessage(payload);
  else w[ch.slice("android:".length)].postMessage(payload);
  return true;
}

export class BridgeError extends Error {
  readonly kind: "not-host" | "timeout" | "host-error" | "bad-answer";
  readonly code?: string;
  constructor(kind: BridgeError["kind"], message: string, code?: string) {
    super(message);
    this.kind = kind;
    this.code = code;
  }
}

interface Pending {
  method: string;
  resolve: (p: Record<string, any>) => void;
  reject: (e: BridgeError) => void;
  timer: ReturnType<typeof setTimeout>;
}

const pending = new Map<string, Pending>();
let seq = 0;

function stamp(d = new Date()): string {
  const p = (n: number, l = 2) => String(n).padStart(l, "0");
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}${p(d.getMilliseconds(), 3)}`;
}

/** routePath + YYYYMMDDHHmmssSSS, as the guide shows (§4.1), plus a counter so two calls in one millisecond differ. */
export function newMethodId(route = "/rillo"): string {
  seq = (seq + 1) % 1000;
  return `${route}${stamp()}${String(seq).padStart(3, "0")}`;
}

/** The host's answer. Matched on method + methodId (article_2 §12). Installed once, keeping any earlier handler. */
export function installMeConnect(w: Win = window as unknown as Win): void {
  if (w.__rilloMeConnect) return;
  const before = typeof w.MeConnect === "function" ? w.MeConnect : null;
  const handler = (raw: unknown) => {
    let m: any = raw;
    if (typeof raw === "string") {
      try {
        m = JSON.parse(raw);
      } catch {
        m = null;
      }
    }
    const method = m && typeof m.method === "string" ? m.method : null;
    const params = m && m.params && typeof m.params === "object" ? m.params : null;
    if (method && params) {
      let id: string | undefined = typeof params.methodId === "string" ? params.methodId : undefined;
      if (id === undefined) {
        // a legacy host without methodId (article_2 §10): accept only when exactly one call of that method waits
        const same = [...pending.entries()].filter(([, p]) => p.method === method);
        if (same.length === 1) id = same[0][0];
      }
      const p = id !== undefined ? pending.get(id) : undefined;
      if (p && p.method === method) {
        pending.delete(id!);
        clearTimeout(p.timer);
        if (params.result === false) p.reject(new BridgeError("host-error", typeof params.message === "string" ? params.message : "ME Pass returned an error", params.code !== undefined ? String(params.code) : undefined));
        else p.resolve(params);
      }
    }
    if (before) before(raw);
  };
  w.MeConnect = handler;
  w.__rilloMeConnect = true;
}

/** One bridge call as a Promise, with a timeout. Never retried here: the caller decides. */
export function call(method: string, params: Record<string, unknown> = {}, timeoutMs = 5000, w: Win = window as unknown as Win): Promise<Record<string, any>> {
  installMeConnect(w);
  return new Promise((resolve, reject) => {
    const methodId = newMethodId();
    const timer = setTimeout(() => {
      pending.delete(methodId);
      reject(new BridgeError("timeout", `ME Pass didn't answer ${method} within ${timeoutMs / 1000} s`));
    }, timeoutMs);
    pending.set(methodId, { method, resolve, reject, timer });
    const sent = invokeAppFunction(method, { ...params, methodId }, undefined, w);
    if (!sent) {
      clearTimeout(timer);
      pending.delete(methodId);
      reject(new BridgeError("not-host", "Not running inside ME Pass"));
    }
  });
}

/** What Rillo keeps from ME Pass: the address and its verification status. Nothing else. */
export interface MePassUser {
  address: string;
  authStatus: AuthStatus;
}

/** ME's three statuses, as listed in the Open Platform portal's own code (NO_AUTH, NORMAL_AUTH, ADVANCED_AUTH). */
export type AuthStatus = "NO_AUTH" | "NORMAL_AUTH" | "ADVANCED_AUTH" | "UNKNOWN";

export const AUTH_WORDS: Record<AuthStatus, string> = {
  NO_AUTH: "Not verified",
  NORMAL_AUTH: "Real-person verification",
  ADVANCED_AUTH: "Advanced verification",
  UNKNOWN: "Not reported",
};

/**
 * Picks the address and status out of a getUserInfo answer and drops everything else.
 * The guide shows fields both on params (§8.1) and under params.data (§4.2), so both are read.
 */
export function pickUser(params: Record<string, any>): MePassUser {
  const src = params && typeof params.data === "object" && params.data ? { ...params, ...params.data } : params ?? {};
  const address = typeof src.address === "string" ? src.address.trim() : "";
  if (!ACCOUNT_RE.test(address)) throw new BridgeError("bad-answer", "ME Pass didn't return an ME account address");
  const s = typeof src.authStatus === "string" ? src.authStatus : "";
  const authStatus: AuthStatus = s === "NO_AUTH" || s === "NORMAL_AUTH" || s === "ADVANCED_AUTH" ? s : "UNKNOWN";
  return { address, authStatus };
}

/** getUserInfo, reduced to what Rillo keeps. */
export async function getUser(w: Win = window as unknown as Win, timeoutMs = 5000): Promise<MePassUser> {
  return pickUser(await call("getUserInfo", {}, timeoutMs, w));
}

/** Opens a URL in the phone's browser (openLink type "external", §5.7); outside ME Pass, a new tab. */
export function openExternal(url: string, w: Win = window as unknown as Win): void {
  if (!/^https:\/\//.test(url)) return;
  const sent = invokeAppFunction("openLink", { type: "external", url, methodId: newMethodId() }, undefined, w);
  if (!sent) w.open?.(url, "_blank", "noopener");
}
