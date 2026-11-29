// An MCP client over an in-memory stdio pair, for driving the Rillo server from
// a script (demo/run.mjs) or a test with real protocol messages: initialize,
// then tools/call. A stand-in for an AI client such as Claude: the calls are
// scripted, the protocol is the real one.

import { PassThrough } from "node:stream";
import { StdioServerTransport } from "@modelcontextprotocol/server/stdio";

export async function connectLocal(server, { protocolVersion = "2025-11-25", clientName = "rillo-local" } = {}) {
  const stdin = new PassThrough();
  const stdout = new PassThrough();
  await server.connect(new StdioServerTransport(stdin, stdout));
  let buf = "";
  let id = 0;
  const waiting = new Map();
  stdout.on("data", (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      const msg = JSON.parse(buf.slice(0, i));
      buf = buf.slice(i + 1);
      waiting.get(msg.id)?.(msg);
      waiting.delete(msg.id);
    }
  });
  const rpc = (method, params) =>
    new Promise((resolve) => {
      const n = ++id;
      waiting.set(n, resolve);
      stdin.write(JSON.stringify({ jsonrpc: "2.0", id: n, method, params }) + "\n");
    });
  const init = await rpc("initialize", { protocolVersion, capabilities: {}, clientInfo: { name: clientName, version: "1" } });
  stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n");
  return {
    init: init.result,
    rpc,
    /** tools/call; returns the tool result ({ content, structuredContent, isError }) or throws a protocol error. */
    async call(name, args = {}) {
      const r = await rpc("tools/call", { name, arguments: args });
      if (r.error) throw new Error(`MCP error ${r.error.code}: ${r.error.message}`);
      return r.result;
    },
    close: () => server.close(),
  };
}
