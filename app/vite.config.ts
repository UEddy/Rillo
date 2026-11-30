import { defineConfig, type Plugin } from "vite";

// The ME Pass mini-app build (npm run build:mepass, VITE_RILLO_TARGET=mepass).
// ME's docs don't say how ME Pass serves an uploaded zip: over https, a local server or
// a file URL (MINIAPP.md). A page loaded from a file has an opaque origin, and Chromium
// then blocks module scripts, crossorigin stylesheets and every font (all CORS
// requests; checked with Playwright on this build). So this build ships what loads from
// any scheme: one classic deferred script, plain stylesheet links, and the font inlined.
const MEPASS = process.env.VITE_RILLO_TARGET === "mepass";

function fileSafeHtml(): Plugin {
  return {
    name: "rillo-file-safe-html",
    apply: "build",
    transformIndexHtml: {
      order: "post",
      handler(html) {
        return html
          .replace(/<script type="module" crossorigin src=/g, "<script defer src=")
          .replace(/<script type="module" src=/g, "<script defer src=")
          .replace(/<link rel="modulepreload"[^>]*>\s*/g, "")
          .replace(/<link rel="preload"[^>]*as="font"[^>]*>\s*/g, "")
          .replace(/ crossorigin(="[^"]*")?/g, "");
      },
    },
  };
}

// Preact through esbuild's automatic JSX runtime: no framework plugin needed.
// base "./" keeps every asset path relative, so the build works at any host path
// (GitHub Pages project URL, Cloudflare Pages root, a local file server, a zip).
export default defineConfig({
  base: "./",
  esbuild: { jsx: "automatic", jsxImportSource: "preact" },
  resolve: { alias: { react: "preact/compat", "react-dom": "preact/compat" } },
  plugins: MEPASS ? [fileSafeHtml()] : [],
  build: {
    target: "es2020",
    cssCodeSplit: !MEPASS,
    sourcemap: false,
    reportCompressedSize: true,
    // one inlined bundle in the mini-app: nothing to preload
    modulePreload: MEPASS ? false : { polyfill: false },
    // the mini-app inlines the font (a CORS request a file page can't make)
    assetsInlineLimit: MEPASS ? 200_000 : 4096,
    ...(MEPASS
      ? {
          rolldownOptions: {
            output: { format: "iife", inlineDynamicImports: true },
            // EMPTY_IMPORT_META comes only from the wallet's dynamic import of its tx
            // encoder (src/wallet). The mini-app never reaches that code: Borrow and Lend
            // show the read-only screen. With modulePreload off the helper has no
            // dependencies to resolve, so the emptied import.meta is never read.
            onLog(level: string, log: { code?: string }, next: (level: any, log: any) => void) {
              if (log.code === "EMPTY_IMPORT_META") return;
              next(level, log);
            },
          },
        }
      : {}),
  },
});
