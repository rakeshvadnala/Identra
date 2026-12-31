import { pino, type DestinationStream, type Logger } from "pino";

// pino wildcards match exactly one level, so each name is listed at the top level and one level down.
const SECRET_FIELDS = ["password", "secret", "clientSecret", "client_secret", "token", "accessToken", "refreshToken"];

const SECRET_QUERY_PARAMS = /([?&](?:access_token|token|password|client_secret|secret)=)[^&]*/gi;

/** Masks credential-like query parameters so they never reach the logs. */
export function redactUrl(url: string): string {
  return url.replace(SECRET_QUERY_PARAMS, "$1[redacted]");
}

export function createLogger(level: string, destination?: DestinationStream): Logger {
  return pino(
    {
      level,
      base: { service: "identra" },
      redact: {
        paths: [
          "req.headers.authorization",
          "req.headers.cookie",
          'res.headers["set-cookie"]',
          ...SECRET_FIELDS,
          ...SECRET_FIELDS.map((f) => `*.${f}`),
        ],
        censor: "[redacted]",
      },
    },
    destination,
  );
}
