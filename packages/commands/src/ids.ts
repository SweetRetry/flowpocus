const ALPHABET = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz"

const UNBIASED_BYTES = 256 - (256 % ALPHABET.length)

function createBase62Id(length: number): string {
  let id = ""
  while (id.length < length) {
    for (const byte of crypto.getRandomValues(new Uint8Array(length))) {
      if (byte < UNBIASED_BYTES && id.length < length) id += ALPHABET[byte % ALPHABET.length]
    }
  }
  return id
}

export function createCanvasId(): string {
  return createBase62Id(12)
}

export function createElementId(): string {
  return createBase62Id(8)
}
