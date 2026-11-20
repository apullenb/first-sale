// Errors raised while opening a connection, safe to retry since no query was sent yet
const CONNECTION_CODES = new Set(["ECONNRESET", "ETIMEDOUT", "ECONNREFUSED", "EPIPE", "ENOTFOUND", "EAI_AGAIN", "57P01", "08000", "08001", "08003", "08004", "08006"]);
const CONNECTION_MESSAGES = [
  /connection terminated/i,
  /timeout exceeded when trying to connect/i,
  /authentication timed out/i,
  /server conn crashed/i,
  /connection timeout/i,
];

export function isConnectionError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const { code, message } = err as { code?: unknown; message?: unknown };
  if (typeof code === "string" && CONNECTION_CODES.has(code)) return true;
  return typeof message === "string" && CONNECTION_MESSAGES.some((re) => re.test(message));
}

// Runs connect, retrying once on a connection error
export async function connectWithRetry<T>(connect: () => Promise<T>, onRetry?: (err: unknown) => void): Promise<T> {
  try {
    return await connect();
  } catch (err) {
    if (!isConnectionError(err)) throw err;
    onRetry?.(err);
    return connect();
  }
}

type ConnectCallback<C> = (err: Error | undefined, client?: C, release?: (err?: unknown) => void) => void;
type ConnectablePool = { connect: (...args: never[]) => unknown };

// Wraps pool.connect (used by pool.query and transactions) so only acquiring a client is retried
export function retryPoolConnect<C extends { release: (err?: Error | boolean) => void }>(
  pool: ConnectablePool,
  onRetry?: (err: unknown) => void,
): void {
  const original = pool.connect.bind(pool) as unknown as () => Promise<C>;
  const wrapped = (cb?: ConnectCallback<C>) => {
    const result = connectWithRetry(() => original(), onRetry);
    if (!cb) return result;
    result.then(
      (client) => cb(undefined, client, (e?: unknown) => client.release(e as Error | boolean | undefined)),
      (err: Error) => cb(err),
    );
  };
  (pool as { connect: unknown }).connect = wrapped;
}
