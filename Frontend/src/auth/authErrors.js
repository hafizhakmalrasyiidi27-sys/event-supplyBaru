export function isUnauthorizedError(error) {
  return error?.status === 401 || error?.code === 'UNAUTHORIZED';
}
