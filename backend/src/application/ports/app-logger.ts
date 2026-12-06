/** Minimal structured logger the application layer may use (satisfied by pino). */
export interface AppLogger {
  info(details: object, message: string): void;
  warn(details: object, message: string): void;
  error(details: object, message: string): void;
}
