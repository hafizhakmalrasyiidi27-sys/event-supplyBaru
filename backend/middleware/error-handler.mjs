import { AppError } from '../utils/app-error.mjs';
import { sendError } from '../utils/response.mjs';

function getPublicErrorOptions(error) {
  if (error === null || typeof error !== 'object') {
    return undefined;
  }

  if (error instanceof AppError) {
    const { status, publicMessage, publicCode } = error;

    if (
      !Number.isInteger(status) ||
      status < 400 ||
      status > 599 ||
      typeof publicMessage !== 'string' ||
      publicMessage.trim().length === 0 ||
      typeof publicCode !== 'string' ||
      publicCode.trim().length === 0
    ) {
      return undefined;
    }

    return { status, publicMessage, publicCode };
  }

  const { type, status } = error;

  if (type === 'entity.parse.failed' && status === 400) {
    return {
      status: 400,
      publicMessage: 'Invalid JSON request body',
      publicCode: 'INVALID_JSON',
    };
  }

  if (type === 'entity.too.large' && status === 413) {
    return {
      status: 413,
      publicMessage: 'Request body is too large',
      publicCode: 'PAYLOAD_TOO_LARGE',
    };
  }

  return undefined;
}

export function errorHandler(error, req, res, next) {
  if (res.headersSent) {
    const delegatedError = new Error(
      'Request failed after response headers were sent'
    );

    delegatedError.stack = undefined;

    return next(delegatedError);
  }

  let options;

  try {
    options = getPublicErrorOptions(error);
  } catch {
    return sendError(res);
  }

  return sendError(res, options);
}