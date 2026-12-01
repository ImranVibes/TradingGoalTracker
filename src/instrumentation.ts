export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { startGoldBackgroundWorker } = await import("./lib/goldEngineRunner");
    startGoldBackgroundWorker();
  }
}
