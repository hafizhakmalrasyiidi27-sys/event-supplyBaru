
import {
  validateLogin,
  validateRegistration,
} from '../utils/auth-validation.mjs';

import {
  sendSuccess,
  sendValidationError,
} from '../utils/response.mjs';

export function createAuthController({ authService }) {
  async function register(req, res) {
    const { data, errors } = validateRegistration(req.body);

    if (errors.length) {
      authService.recordFailedAttempt('REGISTER');

      return sendValidationError(res, { errors });
    }

    const user = await authService.register(data);

    return sendSuccess(res, {
      status: 201,
      message: 'Registration successful',
      data: user,
    });
  }

  async function login(req, res) {
    const { data, errors } = validateLogin(req.body);

    if (errors.length) {
      authService.recordFailedAttempt('LOGIN');

      return sendValidationError(res, { errors });
    }

    const result = await authService.login(data);

    res.set('Cache-Control', 'no-store');

    return sendSuccess(res, {
      message: 'Login successful',
      data: result,
    });
  }

  async function me(req, res) {
    const user = await authService.getCurrentUser(
      req.auth.userId
    );

    return sendSuccess(res, {
      data: user,
    });
  }

  async function logout(req, res) {
    const { sessionId, userId } = req.auth;

    const data = await authService.logout({
      sessionId,
      userId,
    });

    return sendSuccess(res, {
      message: 'Logout successful',
      data,
    });
  }

  return {
    register,
    login,
    me,
    logout,
  };
}