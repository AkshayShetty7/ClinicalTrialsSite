import { createApp } from "./app.js";
import { config } from "./config.js";
import { errInfo, logger } from "./utils/logger.js";

// Use Node's built-in fetch in outbound clients. No direct Undici dependency
// or global proxy dispatcher is configured here.
const app = createApp();

app.listen(config.port, () => {
  logger.info(
    { port: config.port, nodeEnv: config.nodeEnv },
    `Backend listening on http://localhost:${config.port}`,
  );
});


process.on("unhandledRejection", (reason) => {
  logger.error(errInfo(reason), "unhandled promise rejection");
});
process.on("uncaughtException", (err) => {
  logger.fatal(errInfo(err), "uncaught exception — exiting");
  process.exit(1);
});
