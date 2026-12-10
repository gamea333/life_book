import nodemailer from 'nodemailer';

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
}

/** Outbound email. Messages carry links only — never diary content (docs/SPEC.md NOTIF-3). */
export interface Mailer {
  send(message: EmailMessage): Promise<void>;
}

/** SMTP transport: Mailpit locally, Resend's SMTP endpoint in production. */
export function createSmtpMailer(smtpUrl: string, from: string): Mailer & { close(): void } {
  const transport = nodemailer.createTransport(smtpUrl);
  return {
    async send({ to, subject, text }) {
      await transport.sendMail({ from, to, subject, text });
    },
    close: () => {
      transport.close();
    },
  };
}
