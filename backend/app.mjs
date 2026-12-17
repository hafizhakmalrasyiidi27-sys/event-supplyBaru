
import express from 'express';
import cors from 'cors';

import { errorHandler } from './middleware/error-handler.mjs';
import { notFoundHandler } from './middleware/not-found.mjs';
import { sendValidationError } from './utils/response.mjs';

const MANAGEMENT_PREFIXES = ['/api/admin', '/api/vendor'];

export function createApp({
  db,
  authRouter,
  marketplaceRouter,
  procurementRouter,
  managementRouter,
}) {
  const app = express();

  app.set('trust proxy', false);

  if (managementRouter !== undefined) {
    app.use(MANAGEMENT_PREFIXES, (_req, res, next) => {
      res.set('Cache-Control', 'no-store');
      return next();
    });
  }

  app.use(cors({
    origin: 'http://localhost:5173',
    exposedHeaders: ['Retry-After', 'ETag'],
  }));

  if (authRouter !== undefined) {
    app.use('/api/auth', (req, res, next) => {
      res.set('Cache-Control', 'no-store');
      return next();
    });
  }

  if (managementRouter !== undefined) {
    app.use(MANAGEMENT_PREFIXES, (req, res, next) => {
      try {
        decodeURIComponent(req.url);
      } catch {
        return sendValidationError(res, {
          errors: [
            { field: 'url', message: 'Invalid URL encoding' },
          ],
        });
      }
      return next();
    });
  }

  app.use(express.json());

  app.get('/', (req, res) => {
    return res.json({
      message: 'Welcome to Event Supply API',
      version: '0.1.0',
    });
  });

  app.get('/api/health', (req, res) => {
    try {
      db.prepare('SELECT 1').get();

      return res.json({
        status: 'success',
        application: 'Event Supply',
        server: 'running',
        database: 'connected',
        version: '0.1.0',
      });
    } catch {
      return res.status(500).json({
        status: 'error',
        database: 'disconnected',
      });
    }
  });

  if (authRouter !== undefined) {
    app.use('/api/auth', authRouter);
  }

  if (marketplaceRouter !== undefined) {
    app.use('/api', marketplaceRouter);
  }

  if (managementRouter !== undefined) {
    app.use('/api', managementRouter);
  }

  if (procurementRouter !== undefined) app.use('/api', procurementRouter);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
