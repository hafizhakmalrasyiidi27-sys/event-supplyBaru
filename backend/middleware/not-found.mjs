import { AppError } from '../utils/app-error.mjs';

export function notFoundHandler(req, res, next) {
  if (res.headersSent) {
    return next();
  }

  return next(new AppError({
    status: 404,
    publicMessage: 'Route not found',
    publicCode: 'ROUTE_NOT_FOUND',
  }));
}