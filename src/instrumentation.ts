export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { startGoldBackgroundWorker } = await import("./lib/goldEngineRunner");
    startGoldBackgroundWorker();
    const { startBinaryBackgroundWorker } = await import("./lib/binaryEngineRunner");
    startBinaryBackgroundWorker();
    const { startBackupScheduler } = await import("./lib/backup");
    startBackupScheduler();
    const { ensurePocketOptionBridge } = await import("./lib/pocketOptionBridge");
    void ensurePocketOptionBridge().catch(() => {});
  }
}
