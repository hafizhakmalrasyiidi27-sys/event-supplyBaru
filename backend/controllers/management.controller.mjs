import { rejectAuthentication } from '../middleware/auth.mjs';
import { AppError } from '../utils/app-error.mjs';
import { sendSuccess, sendValidationError } from '../utils/response.mjs';

export function managementHandler(operation, message, { status = 200, allowNoContent = false, serialized = false } = {}) {
  return (req, res, next) => {
    try {
      const data = operation(req);
      if (allowNoContent && data === null) return sendSuccess(res, { status: 204 });
      if (serialized) {
        const { body, etag } = data;
        res.status(status).type('application/json; charset=utf-8');
        if (etag !== undefined) {
          return res.set('Cache-Control', 'no-store, no-transform').set('ETag', etag).send(Buffer.from(body, 'utf8'));
        }
        return res.set('Content-Length', String(Buffer.byteLength(body))).end(body);
      }
      return sendSuccess(res, { status, message, data });
    } catch (error) {
      if (error instanceof AppError && error.status === 401) return rejectAuthentication(res, next);
      if (error instanceof AppError && error.status === 400 &&
          error.publicCode === 'VALIDATION_ERROR' && Array.isArray(error.errors)) {
        return sendValidationError(res, { errors: error.errors });
      }
      return next(error);
    }
  };
}
