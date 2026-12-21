export const EXTENSION_ID = "onogfjecbejkeccmflpmpdnhapbppfkp";
export const PORTS = [17861, 17862, 17863, 17864, 17865];
export const VERSION = "0.1.0";

// Mutual handshake: the token never travels over the socket. A proof is valid for one port only, or a process on another
// port could get one from the real server and pass it on as its own.
export const serverProof = (port: number, extNonce: string, srvNonce: string) => `server:${port}:${extNonce}:${srvNonce}`;
export const clientProof = (port: number, extNonce: string, srvNonce: string) => `client:${port}:${srvNonce}:${extNonce}`;

export type ToServer =
  | { t: "hello"; nonce: string }
  | { t: "auth"; mac: string; browser: string }
  | { t: "res"; id: number; ok: true; result: unknown }
  | { t: "res"; id: number; ok: false; error: string }
  /** An approval page is waiting for the user. */
  | { t: "asking" }
  /** No approval is waiting any more. back: the user was still on that page, so the app used before can return. */
  | { t: "answered"; back: boolean }
  | { t: "pong" };

export type ToExtension =
  | { t: "challenge"; nonce: string; mac: string; sid: string; label: string }
  | { t: "ready" }
  | { t: "req"; id: number; tool: string; args: Record<string, unknown> }
  | { t: "ping" };
