// The read-only checks every agent's --check mode runs against the live testnet
// LCD before touching a contract. Nothing here needs a key or sends anything.

export async function checkLcd(lcd, log) {
  const id = await lcd.chainId();
  const { t, height } = await lcd.now();
  log.info(`LCD ${lcd.base}: chain ${id}, block ${height} at ${new Date(t * 1000).toISOString()} (chain time is what the agents act on)`);
  // tx search by contract event: the underwriter needs it to find who set a cap
  const hits = await lcd.txs(["message.action='/cosmwasm.wasm.v1.MsgExecuteContract'"], { limit: 1 });
  log.info(`tx search: ${hits.length ? `works (latest contract call at height ${hits[0].height})` : "answered, no contract calls found"}`);
  return { chainId: id, height };
}

/** The contract to check, or null with a plain note when none is set. */
export function contractOrNote(contract, log, what) {
  if (contract) return contract;
  log.info(`no contract set (--contract or RILLO_CONTRACT): pass the demo copy's address (README, \"Live on ME Hub testnet\") to check ${what} too. Everything above was checked.`);
  return null;
}

/** Print an error's message (redacted by the logger) and exit 1, without a stack trace. */
export async function runMain(main, log) {
  try {
    await main();
  } catch (e) {
    log.error(e?.message ?? String(e));
    process.exit(1);
  }
}
