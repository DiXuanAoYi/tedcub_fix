import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  ENCRYPTED_BACKUP_SCHEMA,
  decryptSettingsVault,
  encryptSettingsVault,
  isEncryptedSettingsVault,
} from "./backup-crypto.js";

describe("backup-crypto", () => {
  it("encrypts and decrypts payload roundtrip with fresh salt/iv", () => {
    const payload = {
      schema: "tedcub-settings-backup-v2",
      includesSecrets: true,
      standaloneProviders: [{ id: "sp-1", apiKey: "sk-secret-test-value" }],
      clientPreferences: { theme: "dark" },
    };
    const env1 = encryptSettingsVault(payload, "correct horse battery", { includesSecrets: true });
    const env2 = encryptSettingsVault(payload, "correct horse battery", { includesSecrets: true });

    assert.equal(env1.schema, ENCRYPTED_BACKUP_SCHEMA);
    assert.equal(env1.includesSecrets, true);
    assert.equal(isEncryptedSettingsVault(env1), true);
    assert.notEqual(env1.kdf.salt, env2.kdf.salt);
    assert.notEqual(env1.cipher.iv, env2.cipher.iv);
    assert.equal(JSON.stringify(env1).includes("sk-secret-test-value"), false);

    const decrypted = decryptSettingsVault(env1, "correct horse battery");
    assert.deepEqual(decrypted, payload);
  });

  it("rejects short passphrases", () => {
    assert.throws(() => encryptSettingsVault({ ok: true }, "12345"), /至少需要 6 位/);
  });

  it("rejects wrong passphrase without leaking secret data", () => {
    const env = encryptSettingsVault({ secret: "top-secret-xyz" }, "right-pass-99");
    assert.throws(
      () => decryptSettingsVault(env, "wrong-pass-99"),
      (err: Error) => {
        assert.match(err.message, /口令错误|篡改/);
        assert.equal(err.message.includes("top-secret-xyz"), false);
        assert.equal(err.message.includes("wrong-pass-99"), false);
        return true;
      },
    );
  });

  it("detects tampered ciphertext and auth tag", () => {
    const env = encryptSettingsVault({ ok: true }, "secure-pass-1");
    const tampered = {
      ...env,
      ciphertext: Buffer.from("tampered-bytes").toString("base64"),
    };
    assert.throws(() => decryptSettingsVault(tampered, "secure-pass-1"), /口令错误|篡改/);
  });

  it("rejects invalid envelope schemas", () => {
    assert.equal(isEncryptedSettingsVault(null), false);
    assert.equal(isEncryptedSettingsVault({ schema: "wrong" }), false);
    assert.throws(() => decryptSettingsVault({ schema: "wrong" }, "secure-pass-1"), /无效的加密备份格式/);
  });
});
