import crypto from "node:crypto";

export const ENCRYPTED_BACKUP_SCHEMA = "tedcub-settings-backup-encrypted-v1" as const;
export const MIN_BACKUP_PASSPHRASE_LENGTH = 6;

const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const KEY_LEN = 32;
const SALT_LEN = 16;
const IV_LEN = 12;

export interface EncryptedSettingsVaultEnvelope {
  schema: typeof ENCRYPTED_BACKUP_SCHEMA;
  exportedAt: string;
  includesSecrets: boolean;
  kdf: {
    name: "scrypt";
    N: number;
    r: number;
    p: number;
    salt: string;
  };
  cipher: {
    name: "aes-256-gcm";
    iv: string;
    tag: string;
  };
  ciphertext: string;
}

export function isEncryptedSettingsVault(value: unknown): value is EncryptedSettingsVaultEnvelope {
  if (!value || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  return (
    v.schema === ENCRYPTED_BACKUP_SCHEMA &&
    Boolean(v.kdf && typeof v.kdf === "object") &&
    Boolean(v.cipher && typeof v.cipher === "object") &&
    typeof v.ciphertext === "string" &&
    v.ciphertext.length > 0
  );
}

function validatePassphrase(passphrase: unknown): string {
  const clean = typeof passphrase === "string" ? passphrase : "";
  if (clean.length < MIN_BACKUP_PASSPHRASE_LENGTH) {
    throw new Error(`加密口令长度至少需要 ${MIN_BACKUP_PASSPHRASE_LENGTH} 位字符`);
  }
  if (clean.length > 512) {
    throw new Error("加密口令长度不能超过 512 位字符");
  }
  return clean;
}

function deriveKey(passphrase: string, salt: Buffer, N = SCRYPT_N, r = SCRYPT_R, p = SCRYPT_P): Buffer {
  return crypto.scryptSync(passphrase, salt, KEY_LEN, {
    N,
    r,
    p,
    maxmem: 64 * 1024 * 1024,
  });
}

/**
 * Encrypts a JSON-serializable backup payload using AES-256-GCM + scrypt key derivation.
 * Uses a fresh random 16-byte salt and 12-byte IV per export.
 */
export function encryptSettingsVault(
  payload: Record<string, unknown>,
  passphrase: string,
  options: { includesSecrets?: boolean } = {},
): EncryptedSettingsVaultEnvelope {
  const cleanPass = validatePassphrase(passphrase);
  const salt = crypto.randomBytes(SALT_LEN);
  const iv = crypto.randomBytes(IV_LEN);
  const key = deriveKey(cleanPass, salt);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const plaintext = Buffer.from(JSON.stringify(payload), "utf8");
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();

  return {
    schema: ENCRYPTED_BACKUP_SCHEMA,
    exportedAt: new Date().toISOString(),
    includesSecrets: Boolean(options.includesSecrets),
    kdf: {
      name: "scrypt",
      N: SCRYPT_N,
      r: SCRYPT_R,
      p: SCRYPT_P,
      salt: salt.toString("base64"),
    },
    cipher: {
      name: "aes-256-gcm",
      iv: iv.toString("base64"),
      tag: tag.toString("base64"),
    },
    ciphertext: encrypted.toString("base64"),
  };
}

/**
 * Decrypts and parses an encrypted settings vault envelope.
 * Never echoes decrypted content or passphrases in thrown errors.
 */
export function decryptSettingsVault(
  envelope: unknown,
  passphrase: string,
): Record<string, unknown> {
  if (!isEncryptedSettingsVault(envelope)) {
    throw new Error("无效的加密备份格式（需要 tedcub-settings-backup-encrypted-v1）");
  }
  const cleanPass = validatePassphrase(passphrase);
  const kdf = envelope.kdf;
  const cipherMeta = envelope.cipher;

  if (kdf.name !== "scrypt" || cipherMeta.name !== "aes-256-gcm") {
    throw new Error("不支持的加密算法参数");
  }
  const N = Number(kdf.N);
  const r = Number(kdf.r);
  const p = Number(kdf.p);
  if (!Number.isInteger(N) || N < 1024 || N > 1 << 20 || !Number.isInteger(r) || r < 1 || r > 32 || !Number.isInteger(p) || p < 1 || p > 16) {
    throw new Error("加密备份 KDF 参数超出安全范围");
  }

  let salt: Buffer;
  let iv: Buffer;
  let tag: Buffer;
  let ciphertext: Buffer;
  try {
    salt = Buffer.from(kdf.salt, "base64");
    iv = Buffer.from(cipherMeta.iv, "base64");
    tag = Buffer.from(cipherMeta.tag, "base64");
    ciphertext = Buffer.from(envelope.ciphertext, "base64");
  } catch {
    throw new Error("加密备份编码损坏");
  }
  if (salt.length !== SALT_LEN || iv.length !== IV_LEN || tag.length !== 16) {
    throw new Error("加密备份字段长度无效");
  }

  const key = deriveKey(cleanPass, salt, N, r, p);
  let decrypted: Buffer;
  try {
    const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAuthTag(tag);
    decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  } catch {
    throw new Error("口令错误或备份文件已被篡改");
  }

  try {
    const parsed = JSON.parse(decrypted.toString("utf8")) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("invalid root");
    }
    return parsed as Record<string, unknown>;
  } catch {
    throw new Error("解密后的备份内容不是有效 JSON 对象");
  }
}
