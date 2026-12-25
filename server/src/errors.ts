/** An error whose message is written for the person using the editor, and is safe to show as it is. */
export class PlainError extends Error {
  constructor(message: string, readonly status = 400, options?: ErrorOptions) {
    super(message, options);
    this.name = 'PlainError';
  }
}

export class NotFoundError extends PlainError {
  constructor(what = 'That video') { super(`${what} is not here any more.`, 404); }
}

/** The words to show for any failure: its own when it was written for people, otherwise the fallback. */
export const plain = (err: unknown, fallback: string): string => (err instanceof PlainError ? err.message : fallback);
