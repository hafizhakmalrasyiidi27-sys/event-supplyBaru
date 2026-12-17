/**
 * Kesalahan aplikasi yang kompatibel dengan sendError().
 * Untuk status 4xx, gunakan pesan dan kode publik yang ditetapkan aplikasi.
 */
export class AppError extends Error {
  constructor(options = {}) {
    if (options === null || typeof options !== 'object' || Array.isArray(options)) {
      throw new TypeError('AppError options must be an object');
    }

    const {
      status = 500,
      publicMessage = 'Request failed',
      publicCode = 'REQUEST_FAILED',
    } = options;

    if (!Number.isInteger(status) || status < 400 || status > 599) {
      throw new RangeError('AppError status must be an integer between 400 and 599');
    }

    if (typeof publicMessage !== 'string' || publicMessage.trim().length === 0) {
      throw new TypeError('AppError publicMessage must be a non-empty string');
    }

    if (typeof publicCode !== 'string' || publicCode.trim().length === 0) {
      throw new TypeError('AppError publicCode must be a non-empty string');
    }

    const isServerError = status >= 500;
    const message = isServerError ? 'Internal server error' : publicMessage;
    const code = isServerError ? 'INTERNAL_SERVER_ERROR' : publicCode;

    super(message);

    this.name = 'AppError';
    this.status = status;
    this.publicMessage = message;
    this.publicCode = code;
  }
}