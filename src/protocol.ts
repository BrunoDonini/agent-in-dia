export const EXTENSION_ID = "onogfjecbejkeccmflpmpdnhapbppfkp";
export const PORTS = [17861, 17862, 17863, 17864, 17865];
export const VERSION = "0.1.0";

// Mutual handshake: the token never travels over the socket. A proof is valid for one port only, or a process on another
// port could get one from the real server and pass it on as its own.
export const serverProof = (port: number, extNonce: string, srvNonce: string) => `server:${port}:${extNonce}:${srvNonce}`;
export const clientProof = (port: number, extNonce: string, srvNonce: string) => `client:${port}:${srvNonce}:${extNonce}`;

/** A missing version comes from 0.1.0, which did not send it. */
export function isOlder(a: string | undefined, b: string): boolean {
  const parts = (v: string) => [0, 1, 2].map((i) => Number(v.split(".")[i] ?? 0));
  const [x, y] = [parts(a ?? "0"), parts(b)];
  const i = [0, 1, 2].find((n) => x[n] !== y[n]);
  return i !== undefined && x[i]! < y[i]!;
}

export type ToServer =
  /** unpaired: the extension has no token yet. Nothing is proven at this point, so it only serves the diagnosis. */
  | { t: "hello"; nonce: string; unpaired?: true }
  | { t: "auth"; mac: string; browser: string; version?: string }
  | { t: "res"; id: number; ok: true; result: unknown }
  | { t: "res"; id: number; ok: false; error: string }
  /** An approval page is waiting for the user. */
  | { t: "asking" }
  /** No approval is waiting any more. back: the user was still on that page, so the app used before can return. */
  | { t: "answered"; back: boolean }
  | { t: "pong" };

export type ToExtension =
  /** pair: the user asked to pair, so an extension that refuses this proof shows the page that takes the token. */
  | { t: "challenge"; nonce: string; mac: string; sid: string; label: string; pair?: true }
  /** The same request, to an extension without a token. */
  | { t: "pair" }
  | { t: "ready"; version?: string }
  | { t: "req"; id: number; tool: string; args: Record<string, unknown> }
  | { t: "ping" };
