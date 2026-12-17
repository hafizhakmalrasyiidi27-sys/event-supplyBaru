
import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  createAuthController,
} from '../controllers/auth.controller.mjs';

import { AppError } from '../utils/app-error.mjs';

const user = {
  id: 17,
  name: 'Demo Student',
  email: 'demo@example.invalid',
  role: 'STUDENT',
};

const password = 'fictional-example-input';

const credentials = {
  email: user.email,
  password,
};

function fixture(overrides = {}) {
  const calls = [];

  const res = {
    status(code) {
      calls.push(['status', code]);

      return this;
    },

    json(data) {
      calls.push(['json', data]);

      return this;
    },

    set(name, value) {
      calls.push(['header', name, value]);

      return this;
    },
  };

  const controller = createAuthController({
    authService: {
      async register(data) {
        calls.push(['register', data]);

        return user;
      },

      async login(data) {
        calls.push(['login', data]);

        return {
          token: 'fixture-token',
          user,
        };
      },

      async getCurrentUser(id) {
        calls.push(['me', id]);

        return user;
      },

      async logout(data) {
        calls.push(['logout', data]);

        return {};
      },

      recordFailedAttempt(action) {
        calls.push(['audit', action]);
      },

      ...overrides,
    },
  });

  return {
    controller,
    res,
    calls,
  };
}

test('register forwards only validated data and sends 201', async () => {
  const { controller, res, calls } = fixture();

  const result = await controller.register(
    {
      body: {
        ...credentials,
        name: ' Demo Student ',
      },
    },
    res
  );

  assert.equal(result, res);

  assert.deepEqual(calls, [
    [
      'register',
      {
        ...credentials,
        name: user.name,
        phone: null,
        role: 'STUDENT',
      },
    ],
    ['status', 201],
    [
      'json',
      {
        success: true,
        message: 'Registration successful',
        data: user,
      },
    ],
  ]);
});

test('login sends token and public user with no-store', async () => {
  const { controller, res, calls } = fixture();

  await controller.login(
    { body: credentials },
    res
  );

  assert.deepEqual(calls, [
    ['login', credentials],
    ['header', 'Cache-Control', 'no-store'],
    ['status', 200],
    [
      'json',
      {
        success: true,
        message: 'Login successful',
        data: {
          token: 'fixture-token',
          user,
        },
      },
    ],
  ]);
});

test('invalid register and login requests are audited and return 400', async () => {
  for (const [method, action] of [
    ['register', 'REGISTER'],
    ['login', 'LOGIN'],
  ]) {
    const { controller, res, calls } = fixture();

    await controller[method](
      { body: null },
      res
    );

    assert.deepEqual(calls, [
      ['audit', action],
      ['status', 400],
      [
        'json',
        {
          success: false,
          message: 'Validation failed',
          code: 'VALIDATION_ERROR',
          errors: [
            {
              field: 'body',
              message: 'Request body must be a JSON object',
            },
          ],
        },
      ],
    ]);
  }
});

test('me takes the user ID from req.auth', async () => {
  const { controller, res, calls } = fixture();

  await controller.me(
    {
      auth: { userId: 17 },
      body: { userId: 99 },
    },
    res
  );

  assert.deepEqual(calls, [
    ['me', 17],
    ['status', 200],
    [
      'json',
      {
        success: true,
        message: 'Request completed successfully',
        data: user,
      },
    ],
  ]);
});

test('logout takes both IDs from req.auth', async () => {
  const { controller, res, calls } = fixture();

  await controller.logout(
    {
      auth: {
        userId: 17,
        sessionId: 23,
      },
      body: {
        userId: 99,
        sessionId: 100,
      },
    },
    res
  );

  assert.deepEqual(calls, [
    [
      'logout',
      {
        sessionId: 23,
        userId: 17,
      },
    ],
    ['status', 200],
    [
      'json',
      {
        success: true,
        message: 'Logout successful',
        data: {},
      },
    ],
  ]);
});

test('controller rejection is available to Express without a response write', async () => {
  const original = new AppError();

  const { controller, res, calls } = fixture({
    async login() {
      throw original;
    },
  });

  await assert.rejects(
    controller.login(
      { body: credentials },
      res
    ),
    error => error === original
  );

  assert.deepEqual(calls, []);
});