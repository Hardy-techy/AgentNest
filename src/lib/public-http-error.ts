// Only use for messages reviewed for display to the requesting user.
export class PublicHttpError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}
