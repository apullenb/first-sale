import { describe, expect, it, vi } from "vitest";
import { connectWithRetry, isConnectionError, retryPoolConnect } from "./connect-retry";

const timeout = new Error("Connection terminated due to connection timeout");

describe("isConnectionError", () => {
  it("spots connection failures", () => {
    expect(isConnectionError(timeout)).toBe(true);
    expect(isConnectionError(new Error("timeout exceeded when trying to connect"))).toBe(true);
    expect(isConnectionError(Object.assign(new Error("x"), { code: "ECONNRESET" }))).toBe(true);
  });
  it("ignores other errors", () => {
    expect(isConnectionError(Object.assign(new Error("duplicate key"), { code: "23505" }))).toBe(false);
    expect(isConnectionError(undefined)).toBe(false);
  });
});

describe("connectWithRetry", () => {
  it("retries once after a connection error", async () => {
    const connect = vi.fn().mockRejectedValueOnce(timeout).mockResolvedValueOnce("client");
    await expect(connectWithRetry(connect)).resolves.toBe("client");
    expect(connect).toHaveBeenCalledTimes(2);
  });
  it("gives up after the second failure", async () => {
    const connect = vi.fn().mockRejectedValue(timeout);
    await expect(connectWithRetry(connect)).rejects.toBe(timeout);
    expect(connect).toHaveBeenCalledTimes(2);
  });
  it("does not retry other errors", async () => {
    const err = new Error("password authentication failed");
    const connect = vi.fn().mockRejectedValue(err);
    await expect(connectWithRetry(connect)).rejects.toBe(err);
    expect(connect).toHaveBeenCalledTimes(1);
  });
});

describe("retryPoolConnect", () => {
  function fakePool(queryError?: Error) {
    let attempts = 0;
    const query = vi.fn(async () => {
      if (queryError) throw queryError;
      return "rows";
    });
    const client = { query, release: vi.fn() };
    const pool = {
      connect: vi.fn(async () => {
        attempts++;
        if (attempts === 1) throw timeout;
        return client;
      }),
    };
    // Mirrors pg-pool: query = connect(cb) then client.query
    const poolQuery = () =>
      new Promise((resolve, reject) => {
        (pool.connect as unknown as (cb: (e?: Error, c?: typeof client) => void) => void)((err, c) => {
          if (err) return reject(err);
          c!.query().then(resolve, reject).finally(() => c!.release());
        });
      });
    return { pool, client, query, poolQuery };
  }

  it("retries a failed connect in both promise and callback forms", async () => {
    const a = fakePool();
    retryPoolConnect(a.pool as never);
    await expect(a.pool.connect()).resolves.toBe(a.client);

    const b = fakePool();
    retryPoolConnect(b.pool as never);
    await expect(b.poolQuery()).resolves.toBe("rows");
    expect(b.query).toHaveBeenCalledTimes(1);
  });

  it("does not re-run a query that failed after connecting", async () => {
    const err = Object.assign(new Error("Connection terminated unexpectedly"), {});
    const p = fakePool(err);
    retryPoolConnect(p.pool as never);
    await expect(p.poolQuery()).rejects.toBe(err);
    expect(p.query).toHaveBeenCalledTimes(1);
  });
});
