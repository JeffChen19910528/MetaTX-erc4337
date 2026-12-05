const { startBundler } = require("./lib/startBundler");

startBundler().catch((err) => {
  console.error("❌ 無法啟動 Bundler:", err.message);
  process.exit(1);
});
