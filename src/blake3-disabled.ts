throw new Error("BLAKE3 acceleration is disabled; Siglum uses its built-in hash fallback.");

export function hash() {
  throw new Error("BLAKE3 acceleration is disabled.");
}
