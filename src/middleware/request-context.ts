import { randomUUID } from "node:crypto";
import type { NextFunction, Request, Response } from "express";

export interface RequestWithId extends Request {
  requestId?: string;
}

const SLOW_REQUEST_MS = 1500;

/**
 * Adds a stable request ID and emits a structured log line for failures or
 * slow requests. Query strings and bodies are deliberately never logged.
 */
export function requestContext(
  req: RequestWithId,
  res: Response,
  next: NextFunction,
) {
  const incoming = req.headers["x-request-id"];
  const requestId =
    typeof incoming === "string" && incoming.trim()
      ? incoming.trim().slice(0, 128)
      : randomUUID();

  req.requestId = requestId;
  res.locals.requestId = requestId;
  res.setHeader("X-Request-Id", requestId);

  const startedAt = process.hrtime.bigint();
  res.on("finish", () => {
    const durationMs = Number(process.hrtime.bigint() - startedAt) / 1_000_000;
    if (res.statusCode < 400 && durationMs < SLOW_REQUEST_MS) return;

    console.log(
      JSON.stringify({
        level:
          res.statusCode >= 500
            ? "error"
            : res.statusCode >= 400
              ? "warn"
              : "info",
        requestId,
        method: req.method,
        path: req.originalUrl.split("?")[0],
        status: res.statusCode,
        durationMs: Math.round(durationMs),
      }),
    );
  });

  next();
}
