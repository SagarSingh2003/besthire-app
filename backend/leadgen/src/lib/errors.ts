/** Error type the API layer knows how to turn into a JSON response. */
export class ApiError extends Error {
  constructor(
    readonly statusCode: number,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export const badRequest = (message: string, details?: unknown) => new ApiError(400, message, details);
export const unauthorized = (message = "Authentication required") => new ApiError(401, message);
export const notFound = (message = "Resource not found") => new ApiError(404, message);
export const tooManyRequests = (message: string, details?: unknown) =>
  new ApiError(429, message, details);
export const unavailable = (message: string) => new ApiError(503, message);
