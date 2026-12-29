export class MailboxError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'MailboxError';
    this.code = code;
  }
}

export function errorDetail(error) {
  const message = error instanceof Error ? error.message : String(error ?? 'Unknown error');
  return message.replace(/\s+/g, ' ').trim().slice(0, 500);
}
