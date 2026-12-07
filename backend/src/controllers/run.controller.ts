import type { Request, Response } from "express";
import { runPipeline } from "../pipeline/runPipeline.js";
import type { PipelineInput } from "../types.js";
import { createLogger } from "../utils/logger.js";

const log = createLogger("run");

class ClientGoneError extends Error {
  constructor() {
    super("client disconnected");
    this.name = "ClientGoneError";
  }
}

// O-54: stop the analysis when the browser closes the tab or cancels.
export async function postRun(req: Request, res: Response): Promise<void> {
  const controller = new AbortController();
  // Listen on res, not req: req can emit "close" once its body is read, before the stream ends.
  res.on("close", () => {
    if (!res.writableEnded) {
      controller.abort();
      log.info("client disconnected; analysis cancelled");
    }
  });

  res.writeHead(200, {
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache",
    Connection: "keep-alive",
  });

  const send = (event: string, data: unknown) => {
    // Each progress event is a checkpoint: once the client is gone, stop the pipeline.
    if (controller.signal.aborted) throw new ClientGoneError();
    res.write(`event: ${event}\n`);
    res.write(`data: ${JSON.stringify(data)}\n\n`);
  };

  try {
    await runPipeline((req.body || {}) as PipelineInput, send);
    send("done", {});
  } catch (err) {
    if (err instanceof ClientGoneError || controller.signal.aborted) return;
    send("error", { message: (err as Error).message });
  }
  res.end();
}