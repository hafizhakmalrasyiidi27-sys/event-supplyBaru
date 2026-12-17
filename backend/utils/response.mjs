/**
 * Mengirim respons sukses. Gunakan data yang bisa diserialisasi ke JSON
 * dan hanya berisi informasi yang boleh diterima klien.
 */
export function sendSuccess(
  res,
  { status = 200, message = 'Request completed successfully', data = {} } = {},
) {
  if (!Number.isInteger(status) || status < 200 || status > 299) {
    throw new RangeError('Success status must be an integer between 200 and 299');
  }

  if (status === 204) {
    return res.status(status).end();
  }

  if (typeof message !== 'string') {
    throw new TypeError('Success message must be a string');
  }

  return res.status(status).json(successEnvelope(message, data));
}

export function serializeSuccess(message, data) {
  return JSON.stringify(successEnvelope(message, data));
}

function successEnvelope(message, data) {
  const serializedData = JSON.stringify(data, (key, value) => {
    if (key === 'password_hash' || key === 'token_hash') {
      return undefined;
    }

    return value;
  });

  return {
    success: true,
    message,
    data: JSON.parse(serializedData ?? '{}'),
  };
}

/**
 * Mengirim respons kesalahan. Untuk 4xx, publicMessage dan publicCode
 * harus dipilih oleh pemanggil dan aman untuk ditampilkan kepada klien.
 */
export function sendError(
  res,
  {
    status = 500,
    publicMessage = 'Request failed',
    publicCode = 'REQUEST_FAILED',
  } = {},
) {
  if (!Number.isInteger(status) || status < 400 || status > 599) {
    throw new RangeError('Error status must be an integer between 400 and 599');
  }

  if (status >= 500) {
    return res.status(status).json({
      success: false,
      message: 'Internal server error',
      code: 'INTERNAL_SERVER_ERROR',
    });
  }

  if (typeof publicMessage !== 'string' || typeof publicCode !== 'string') {
    throw new TypeError('Public error message and code must be strings');
  }

  return res.status(status).json({
    success: false,
    message: publicMessage,
    code: publicCode,
  });
}

/**
 * Mengirim kesalahan validasi. Setiap item harus berisi nama field publik
 * dan pesan yang aman untuk ditampilkan kepada klien.
 */
export function sendValidationError(res, { status = 400, errors = [] } = {}) {
  if (status !== 400 && status !== 422) {
    throw new RangeError('Validation status must be 400 or 422');
  }

  if (!Array.isArray(errors)) {
    throw new TypeError('Validation errors must be an array');
  }

  const publicErrors = Array.from(errors, (error) => {
    if (typeof error?.field !== 'string' || typeof error?.message !== 'string') {
      throw new TypeError('Each validation error must have a string field and message');
    }

    return { field: error.field, message: error.message };
  });

  return res.status(status).json({
    success: false,
    message: 'Validation failed',
    code: 'VALIDATION_ERROR',
    errors: publicErrors,
  });
}
