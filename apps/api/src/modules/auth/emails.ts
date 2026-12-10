import type { EmailMessage } from '../../lib/mailer';

/** Plain-text transactional emails. Links only; never diary content. */

export function verificationEmail(to: string, appUrl: string, token: string): EmailMessage {
  return {
    to,
    subject: 'Verify your Lifebook email',
    text: [
      'Welcome to Lifebook.',
      '',
      'Confirm your email address to start recording voice and video entries:',
      `${appUrl}/verify-email?token=${token}`,
      '',
      'This link expires in 24 hours. If you did not sign up, ignore this email.',
    ].join('\n'),
  };
}

export function passwordResetEmail(to: string, appUrl: string, token: string): EmailMessage {
  return {
    to,
    subject: 'Reset your Lifebook password',
    text: [
      'Someone asked to reset the password for this Lifebook account.',
      '',
      `${appUrl}/reset-password?token=${token}`,
      '',
      'This link expires in 30 minutes and can be used once. Resetting signs you out on every device.',
      'If this was not you, ignore this email; your password stays the same.',
    ].join('\n'),
  };
}

/** Sent instead of a second account when someone registers with an existing email (scenario A1). */
export function registrationAttemptEmail(to: string, appUrl: string): EmailMessage {
  return {
    to,
    subject: 'Someone tried to create a Lifebook account with your email',
    text: [
      'Someone tried to sign up for Lifebook with this email address, which already has an account.',
      '',
      `If it was you, sign in instead: ${appUrl}/login`,
      `Forgot your password? ${appUrl}/forgot-password`,
      '',
      'If it was not you, no action is needed.',
    ].join('\n'),
  };
}
