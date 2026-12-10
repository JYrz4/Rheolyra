import { assertBackupJsonDepth, MAX_BACKUP_JSON_BYTES, MAX_CIPHERTEXT_BASE64 } from './validator.ts';
import type { BackupBundle, EncryptedBackupEnvelope } from './types.ts';

export const PBKDF2_ITERATIONS = 600_000; // OWASP 2023+ recommendation for PBKDF2-HMAC-SHA256
export const MIN_PBKDF2_ITERATIONS = 200_000; // Accepts v1.0 backups (210_000) while blocking downgrade attacks
export const MAX_PBKDF2_ITERATIONS = 2_000_000; // Prevents CPU DoS from untrusted backup files
export const MAX_ENCRYPTED_BASE64_LEN = MAX_CIPHERTEXT_BASE64;
export const MAX_PLAINTEXT_DECRYPT_BYTES = MAX_BACKUP_JSON_BYTES;

export interface PassphraseStrength {
  ok: boolean;
  level: 'debil' | 'media' | 'fuerte';
  message: string;
}

/**
 * Evaluates passphrase strength for NEW backup encryption.
 * Requires >= 10 chars and at least 2 character classes (or >= 14 chars).
 */
export function evaluatePassphraseStrength(passphrase: string): PassphraseStrength {
  if (!passphrase || passphrase.length < 10) {
    return {
      ok: false,
      level: 'debil',
      message: 'La contraseña debe tener al menos 10 caracteres (recomendado ≥ 14).',
    };
  }
  const classes = [
    /[a-z]/.test(passphrase),
    /[A-Z]/.test(passphrase),
    /[0-9]/.test(passphrase),
    /[^a-zA-Z0-9]/.test(passphrase),
  ].filter(Boolean).length;

  if (passphrase.length < 14 && classes < 2) {
    return {
      ok: false,
      level: 'debil',
      message: 'Combina al menos 2 tipos de caracteres (mayúsculas, minúsculas, números o símbolos) o usa ≥ 14 caracteres.',
    };
  }

  if (passphrase.length >= 14 && classes >= 3) {
    return { ok: true, level: 'fuerte', message: 'Contraseña fuerte.' };
  }
  return { ok: true, level: 'media', message: 'Contraseña válida (nivel medio).' };
}

function toBase64(bytes: Uint8Array): string {
  const CHUNK = 0x8000;
  let bin = '';
  for (let i = 0; i < bytes.length; i += CHUNK) {
    bin += String.fromCharCode(...bytes.subarray(i, Math.min(i + CHUNK, bytes.length)));
  }
  return btoa(bin);
}

function fromBase64(b64: string, maxLen: number, label: string): Uint8Array {
  if (typeof b64 !== 'string' || b64.length === 0 || b64.length > maxLen) {
    throw new Error(`${label} ausente o excede el tamaño máximo permitido.`);
  }
  const padding = b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0;
  if (b64.length % 4 !== 0 || /[^A-Za-z0-9+/]/.test(b64.slice(0, b64.length - padding))) {
    throw new Error(`${label} no tiene codificación Base64 válida.`);
  }
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

async function deriveAesKey(passphrase: string, salt: Uint8Array, iterations: number): Promise<CryptoKey> {
  const enc = new TextEncoder();
  const baseKey = await crypto.subtle.importKey(
    'raw',
    enc.encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey'],
  );
  return crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: salt as BufferSource,
      iterations,
      hash: 'SHA-256',
    },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

/**
 * Optional backup encryption using Web Crypto PBKDF2-HMAC-SHA256 (600,000 iterations) + AES-GCM-256.
 * Passphrase/key is NEVER stored alongside the ciphertext.
 * NOTE: This encrypts only the exported .json backup file; IndexedDB live storage remains unencrypted.
 */
function authenticatedHeader(envelope: Omit<EncryptedBackupEnvelope, 'ciphertextBase64'>): Uint8Array<ArrayBuffer> {
  return new TextEncoder().encode(JSON.stringify([
    envelope.format, envelope.bundleVersion, envelope.exportedAt, envelope.appVersion,
    envelope.kdf, envelope.iterations, envelope.cipher, envelope.note,
  ]));
}

export async function encryptBackupBundle(
  bundle: BackupBundle,
  passphrase: string,
): Promise<EncryptedBackupEnvelope> {
  const strength = evaluatePassphraseStrength(passphrase);
  if (!strength.ok) {
    throw new Error(strength.message);
  }

  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveAesKey(passphrase, salt, PBKDF2_ITERATIONS);

  const plaintext = new TextEncoder().encode(JSON.stringify(bundle));
  if (plaintext.byteLength > MAX_PLAINTEXT_DECRYPT_BYTES) throw new Error('La copia supera el límite de texto claro.');
  const header: Omit<EncryptedBackupEnvelope, 'ciphertextBase64'> = {
    format: 'ohmnia-backup', bundleVersion: bundle.bundleVersion,
    exportedAt: bundle.exportedAt, appVersion: bundle.appVersion, encrypted: true,
    kdf: 'PBKDF2-SHA256', iterations: PBKDF2_ITERATIONS,
    aadVersion: 1, cipher: 'AES-GCM-256',
    saltBase64: toBase64(salt), ivBase64: toBase64(iv),
    note: 'Copia cifrada con AES-GCM-256 y PBKDF2-SHA256.',
  };
  const cipherBuf = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: authenticatedHeader(header) }, key, plaintext,
  );
  return { ...header, ciphertextBase64: toBase64(new Uint8Array(cipherBuf)) };
}

function readEncryptedEnvelope(raw: unknown) {
  if (!raw || typeof raw !== 'object') {
    throw new Error('Sobre cifrado inválido.');
  }
  const env = raw as Record<string, unknown>;
  if (env.format !== 'ohmnia-backup' || env.encrypted !== true) {
    throw new Error('Cabecera de copia cifrada no reconocida.');
  }
  if (env.kdf !== 'PBKDF2-SHA256' || env.cipher !== 'AES-GCM-256') {
    throw new Error('Algoritmo criptográfico no soportado o manipulado.');
  }
  if (
    typeof env.iterations !== 'number' ||
    !Number.isInteger(env.iterations) ||
    env.iterations < MIN_PBKDF2_ITERATIONS ||
    env.iterations > MAX_PBKDF2_ITERATIONS
  ) {
    throw new Error(
      `Número de iteraciones PBKDF2 fuera de rango seguro (${MIN_PBKDF2_ITERATIONS}–${MAX_PBKDF2_ITERATIONS}).`,
    );
  }
  if (env.aadVersion !== undefined && (env.aadVersion !== 1 ||
      !Number.isSafeInteger(env.bundleVersion) ||
      [env.exportedAt, env.appVersion, env.note].some((field) => typeof field !== 'string' || field.length > 512))) {
    throw new Error('Cabecera autenticada inválida.');
  }
  const salt = fromBase64(env.saltBase64 as string, 64, 'Salt');
  if (salt.byteLength !== 16) {
    throw new Error('Longitud de salt inválida (se esperan 16 bytes).');
  }
  const iv = fromBase64(env.ivBase64 as string, 64, 'IV');
  if (iv.byteLength !== 12) {
    throw new Error('Longitud de IV inválida (se esperan 12 bytes para AES-GCM).');
  }
  const ciphertext = fromBase64(env.ciphertextBase64 as string, MAX_ENCRYPTED_BASE64_LEN, 'Texto cifrado');
  if (ciphertext.byteLength > MAX_PLAINTEXT_DECRYPT_BYTES + 16) throw new Error('El sobre excede el tamaño máximo cifrado.');
  if (ciphertext.byteLength < 16) {
    throw new Error('Texto cifrado truncado (sin etiqueta de autenticación GCM).');
  }
  return { envelope: env as unknown as EncryptedBackupEnvelope, salt, iv, ciphertext };
}

export function validateEncryptedEnvelope(raw: unknown): EncryptedBackupEnvelope {
  return readEncryptedEnvelope(raw).envelope;
}

export async function decryptBackupEnvelope(
  rawEnvelope: unknown,
  passphrase: string,
): Promise<BackupBundle> {
  if (!passphrase) {
    throw new Error('Introduce la contraseña para descifrar la copia de seguridad.');
  }
  const { envelope, salt, iv, ciphertext } = readEncryptedEnvelope(rawEnvelope);

  const key = await deriveAesKey(passphrase, salt, envelope.iterations);
  let plainBuf: ArrayBuffer;
  try {
    plainBuf = await crypto.subtle.decrypt(
      {
        name: 'AES-GCM', iv: iv as BufferSource,
        ...(envelope.aadVersion === 1 ? { additionalData: authenticatedHeader(envelope) } : {}),
      },
      key,
      ciphertext as BufferSource,
    );
  } catch {
    throw new Error('Contraseña incorrecta o archivo cifrado dañado.');
  }

  if (plainBuf.byteLength > MAX_PLAINTEXT_DECRYPT_BYTES) {
    throw new Error('El contenido descifrado excede el tamaño máximo permitido.');
  }
  const decoded = new TextDecoder('utf-8', { fatal: true }).decode(plainBuf);
  assertBackupJsonDepth(decoded);
  // Legacy external metadata is advisory. Consumers use only this authenticated document.
  return JSON.parse(decoded) as BackupBundle;
}
