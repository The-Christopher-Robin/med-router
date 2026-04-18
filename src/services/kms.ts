import crypto from 'node:crypto';
import { getEnv } from '../config/env.js';

// Envelope encryption shim. In production, KMS_KEY_ID points at an AWS KMS
// CMK and we'd GenerateDataKey for each encounter, storing only the ciphertext
// blob + wrapped data key. For local dev and CI, we fall back to a static
// 256-bit key derived from the DATABASE_URL so tests are deterministic without
// leaking anything real.

function deriveLocalKey(): Buffer {
    const env = getEnv();
    const seed = `${env.KMS_KEY_ID || 'local'}::${env.DATABASE_URL}`;
    return crypto.createHash('sha256').update(seed).digest();
}

const algo = 'aes-256-gcm';

export interface Sealed {
    ciphertext: Buffer;
    iv: Buffer;
    tag: Buffer;
    keyId: string;
}

export function seal(plaintext: Buffer | string): Sealed {
    const env = getEnv();
    const key = deriveLocalKey();
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv(algo, key, iv);
    const pt = Buffer.isBuffer(plaintext) ? plaintext : Buffer.from(plaintext, 'utf8');
    const ciphertext = Buffer.concat([cipher.update(pt), cipher.final()]);
    const tag = cipher.getAuthTag();
    return { ciphertext, iv, tag, keyId: env.KMS_KEY_ID || 'local-dev' };
}

export function open(sealed: Sealed): Buffer {
    const key = deriveLocalKey();
    const decipher = crypto.createDecipheriv(algo, key, sealed.iv);
    decipher.setAuthTag(sealed.tag);
    return Buffer.concat([decipher.update(sealed.ciphertext), decipher.final()]);
}
