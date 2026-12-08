// Node runs .ts directly, but the app sources use extensionless relative imports
// (Next/tsc style). This hook retries those with ".ts" so the lab can import the
// real engine instead of a copy of it.
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

export async function resolve(specifier, context, next) {
  // The lab never touches persistence: only the signal engine matters. Redirecting
  // the settings store keeps the pg/exchange stack out of the backtest process.
  if (specifier === "./db" && context.parentURL?.endsWith("/src/lib/goldEngine.ts")) {
    return { url: new URL("../../scripts/lab-db-stub.ts", context.parentURL).href, shortCircuit: true };
  }
  try {
    return await next(specifier, context);
  } catch (err) {
    if (specifier.startsWith(".") && !/\.[cm]?[jt]s$/.test(specifier) && context.parentURL) {
      const candidate = new URL(specifier + ".ts", context.parentURL);
      if (existsSync(fileURLToPath(candidate))) return next(specifier + ".ts", context);
    }
    throw err;
  }
}
