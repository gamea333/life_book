import type { EmailMessage, Mailer } from '../src/lib/mailer';

export class MemoryMailer implements Mailer {
  readonly sent: EmailMessage[] = [];

  send(message: EmailMessage): Promise<void> {
    this.sent.push(message);
    return Promise.resolve();
  }

  to(address: string): EmailMessage[] {
    return this.sent.filter((m) => m.to === address.toLowerCase());
  }

  /** Extracts `?token=...` from the newest email to `address` whose subject matches. */
  tokenFor(address: string, subject: RegExp): string {
    const message = this.to(address)
      .filter((m) => subject.test(m.subject))
      .at(-1);
    const token = message ? /token=([\w-]+)/.exec(message.text)?.[1] : undefined;
    if (!token) throw new Error(`no email matching ${String(subject)} sent to ${address}`);
    return token;
  }
}
