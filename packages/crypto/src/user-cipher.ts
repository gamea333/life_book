import { decryptFieldText, encryptField } from './field';
import { keyedFingerprint } from './fingerprint';
import type { KeyService } from './key-service';
import type { KeyPurpose, UserDataKeys } from './keys';

/** An encrypted column and the subkey that protects it (docs/SPEC.md Section 14.2). */
export interface EncryptedField {
  table: string;
  column: string;
  purpose: Exclude<KeyPurpose, 'media'>;
}

/**
 * Field encryption bound to one user. Every ciphertext's AAD names its table, column, row and
 * user, so it cannot be copied into another row or account.
 */
export class UserCipher {
  constructor(
    private readonly userId: string,
    private readonly keys: UserDataKeys,
  ) {}

  /** DEK version to store in the row's `key_version`. */
  get keyVersion(): number {
    return this.keys.dekVersion;
  }

  encrypt(field: EncryptedField, rowId: string, plaintext: string): Buffer {
    return encryptField(this.keys[field.purpose], plaintext, this.#context(field, rowId));
  }

  encryptNullable(field: EncryptedField, rowId: string, plaintext: string | null): Buffer | null {
    return plaintext === null ? null : this.encrypt(field, rowId, plaintext);
  }

  decrypt(field: EncryptedField, rowId: string, ciphertext: Buffer, keyVersion: number): string {
    // DEK rotation is not implemented yet (docs/SPEC.md Section 14.8): every row uses version 1.
    if (keyVersion !== this.keys.dekVersion) {
      throw new Error(`no key loaded for DEK version ${String(keyVersion)}`);
    }
    return decryptFieldText(this.keys[field.purpose], ciphertext, this.#context(field, rowId));
  }

  decryptNullable(
    field: EncryptedField,
    rowId: string,
    ciphertext: Buffer | null,
    keyVersion: number,
  ): string | null {
    return ciphertext === null ? null : this.decrypt(field, rowId, ciphertext, keyVersion);
  }

  /** Keyed content fingerprint for change detection (never a plain hash of diary text). */
  fingerprint(data: string): string {
    return keyedFingerprint(this.keys.content, data);
  }

  #context(field: EncryptedField, rowId: string) {
    return { table: field.table, column: field.column, rowId, userId: this.userId };
  }
}

export async function userCipher(keyService: KeyService, userId: string): Promise<UserCipher> {
  return new UserCipher(userId, await keyService.getUserKeys(userId));
}
