import { GOOGLE_SIGN_IN_ENABLED } from './google-sign-in';

/** Whether this deployment takes new accounts with an email address; must match the API's SIGN_UP. */
export const SIGN_UP_ENABLED = process.env.NEXT_PUBLIC_SIGN_UP !== 'false';

/** Whether anyone but guests can sign in here: Google accounts work even without email sign-up. */
export const ACCOUNTS_ENABLED = SIGN_UP_ENABLED || GOOGLE_SIGN_IN_ENABLED;
