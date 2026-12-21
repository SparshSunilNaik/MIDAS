/** Time-ordered, collision-resistant identifiers (ULID-style Crockford base32). */
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

let lastTime = 0;
let lastRandom: number[] = [];

function randomChars(n: number): number[] {
  const bytes = new Uint8Array(n);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b & 31);
}

export function ulid(now = Date.now()): string {
  let rnd: number[];
  if (now === lastTime) {
    // monotonic increment of the random component within the same millisecond
    rnd = lastRandom.slice();
    for (let i = rnd.length - 1; i >= 0; i--) {
      if (rnd[i]! < 31) {
        rnd[i]!++;
        break;
      }
      rnd[i] = 0;
    }
  } else {
    rnd = randomChars(16);
  }
  lastTime = now;
  lastRandom = rnd;
  let t = now;
  let time = '';
  for (let i = 0; i < 10; i++) {
    time = ALPHABET[t % 32] + time;
    t = Math.floor(t / 32);
  }
  return time + rnd.map((r) => ALPHABET[r]).join('');
}

export function newId(prefix: string): string {
  return `${prefix}_${ulid()}`;
}

export function randomToken(bytes = 32): string {
  const b = new Uint8Array(bytes);
  globalThis.crypto.getRandomValues(b);
  return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
}
