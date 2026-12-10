/** Raised for any authentication failure. Deliberately carries no detail about why. */
export class DecryptionError extends Error {
  override readonly name = 'DecryptionError';

  constructor() {
    super('Decryption failed');
  }
}

/** The user's DEK row is gone (account deleted / crypto-shredded) or was never created. */
export class UserKeyNotFoundError extends Error {
  override readonly name = 'UserKeyNotFoundError';

  constructor() {
    super('User data key not found');
  }
}
