// Lets the tests import the app's typed mock (app/src/contract/mock.ts) unchanged.
// Node strips the TypeScript types itself (--experimental-strip-types, Node 22.6+);
// this hook only adds the ".ts" the app's extensionless imports leave out.
import { register } from "node:module";

register(
  "data:text/javascript," +
    encodeURIComponent(`
export async function resolve(specifier, context, next) {
  try {
    return await next(specifier, context);
  } catch (e) {
    if (e.code === "ERR_MODULE_NOT_FOUND" && /^\\.\\.?\\//.test(specifier) && !/\\.[a-z]+$/.test(specifier)) {
      return next(specifier + ".ts", context);
    }
    throw e;
  }
}`),
  import.meta.url,
);
