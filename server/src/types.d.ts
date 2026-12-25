declare module 'wawoff2' {
  /** Unpacks a WOFF2 web font into the plain TrueType file inside it. */
  export function decompress(woff2: Uint8Array): Promise<Uint8Array>;
}
