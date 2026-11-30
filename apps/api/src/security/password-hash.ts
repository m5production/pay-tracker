import { argon2, randomBytes, timingSafeEqual } from 'node:crypto';

const ARGON2_MEMORY_KIB = 65_536;
const ARGON2_PASSES = 3;
const ARGON2_PARALLELISM = 4;
const ARGON2_TAG_LENGTH = 32;
const ARGON2_NONCE_LENGTH = 16;

function deriveKey(password: string, nonce: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    argon2(
      'argon2id',
      {
        message: password,
        nonce,
        parallelism: ARGON2_PARALLELISM,
        tagLength: ARGON2_TAG_LENGTH,
        memory: ARGON2_MEMORY_KIB,
        passes: ARGON2_PASSES,
      },
      (error, derivedKey) => {
        if (error) {
          reject(error);
        } else {
          resolve(Buffer.from(derivedKey));
        }
      },
    );
  });
}

function encodeBase64(value: Buffer): string {
  return value.toString('base64').replace(/=+$/u, '');
}

export async function hashPassword(password: string): Promise<string> {
  const nonce = randomBytes(ARGON2_NONCE_LENGTH);
  const derivedKey = await deriveKey(password, nonce);
  const parameters = `m=${ARGON2_MEMORY_KIB},t=${ARGON2_PASSES},p=${ARGON2_PARALLELISM}`;

  return `$argon2id$v=19$${parameters}$${encodeBase64(nonce)}$${encodeBase64(derivedKey)}`;
}

export async function verifyPassword(password: string, encodedHash: string): Promise<boolean> {
  const parts = encodedHash.split('$');
  if (parts.length !== 6 || parts[1] !== 'argon2id' || parts[2] !== 'v=19') {
    return false;
  }

  const parameters = parts[3]?.match(/^m=(\d+),t=(\d+),p=(\d+)$/u);
  const nonceValue = parts[4];
  const expectedValue = parts[5];
  if (!parameters || !nonceValue || !expectedValue) {
    return false;
  }

  const memory = Number(parameters[1]);
  const passes = Number(parameters[2]);
  const parallelism = Number(parameters[3]);
  const nonce = Buffer.from(nonceValue, 'base64');
  const expected = Buffer.from(expectedValue, 'base64');
  if (expected.length !== ARGON2_TAG_LENGTH) {
    return false;
  }

  try {
    const actual = await new Promise<Buffer>((resolve, reject) => {
      argon2(
        'argon2id',
        {
          message: password,
          nonce,
          parallelism,
          tagLength: expected.length,
          memory,
          passes,
        },
        (error, derivedKey) => {
          if (error) {
            reject(error);
          } else {
            resolve(Buffer.from(derivedKey));
          }
        },
      );
    });

    return timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}
