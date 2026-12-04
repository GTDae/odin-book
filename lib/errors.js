// Thrown when something is missing. The error handler shows a 404 page.
export class NotFoundError extends Error {
  constructor(message = "That does not exist.") {
    super(message);
    this.name = "NotFoundError";
    this.statusCode = 404;
  }
}

export class ForbiddenError extends Error {
  constructor(message = "You may not do that.") {
    super(message);
    this.name = "ForbiddenError";
    this.statusCode = 403;
  }
}

// "12" is an id. "12abc", "1.5" and "-1" are not.
export function toId(value) {
  const id = /^\d{1,9}$/.test(String(value)) ? Number(value) : NaN;
  if (!Number.isSafeInteger(id) || id < 1) throw new NotFoundError();
  return id;
}

// Where to go after a like or a follow: back to the page the button was on.
// Only a path on this site is accepted, so the form cannot be used to send
// someone to another site.
export function safeReturn(value, fallback = "/") {
  return typeof value === "string" && /^\/(?!\/)[\w\-./?=&#%]*$/.test(value) ? value : fallback;
}
