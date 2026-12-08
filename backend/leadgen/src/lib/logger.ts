import pino from "pino";
import type { Logger } from "pino";
import type { Config } from "./config.js";

/**
 * Structured JSON logs everywhere; pretty output only for local development.
 * pino-pretty is a devDependency, so it is never referenced in production.
 */
export function createLogger(config: Pick<Config, "LOG_LEVEL" | "NODE_ENV">): Logger {
  if (config.NODE_ENV === "development") {
    return pino({
      level: config.LOG_LEVEL,
      transport: {
        target: "pino-pretty",
        options: { colorize: true, translateTime: "SYS:standard" },
      },
    });
  }
  return pino({ level: config.LOG_LEVEL });
}

export type { Logger };
