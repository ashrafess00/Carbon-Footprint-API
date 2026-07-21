/** API error with an HTTP status and a machine-readable code. */
class ApiError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }

  toJSON() {
    return {
      error: {
        code: this.code,
        message: this.message,
        ...(this.details ? { details: this.details } : {}),
      },
    };
  }
}

const badRequest = (code, message, details) =>
  new ApiError(400, code, message, details);

module.exports = { ApiError, badRequest };
