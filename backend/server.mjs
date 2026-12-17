
import dotenv from 'dotenv';
import { once } from 'node:events';

import { createApplicationRuntime } from './runtime/application-runtime.mjs';

// Explicit database paths support isolated startup without reading a local .env.
if (!process.env.EVENT_SUPPLY_DB_PATH) dotenv.config();

const { default: db } = await import('./database.mjs');

const PORT = process.env.PORT || 3000;
const HOST = process.env.HOST || '127.0.0.1';

try {
  const names = new Set([
    'marketplace',
    'procurement',
    'orderWorkflow',
    'reviews',
    'orderReporting',
    'completionHistory',
    'vendorVerification',
    'productPersistence',
    'productPublication',
    'productModeration',
    'inventory',
    'orderConfirmation'
  ]);

  const requested = (process.env.EVENT_SUPPLY_APPROVALS ?? '')
    .split(',')
    .map(name => name.trim())
    .filter(Boolean);

  if (requested.some(name => !names.has(name))) {
    throw new Error('Unknown capability approval');
  }

  const approvals = Object.fromEntries(
    requested.map(name => [name, true])
  );

  const app = await createApplicationRuntime({ db, approvals });

  const server = app.listen(PORT, HOST);

  await once(server, 'listening');

  console.log(
    `Event Supply API running at http://${HOST}:${server.address().port}`
  );

  console.log('Authentication runtime initialized.');
  console.log('Management runtime initialized.');

} catch {
  console.error('Failed to initialize Event Supply API.');

  try {
    db.close();
  } catch {
    console.error('Failed to close database connection.');
  }

  process.exitCode = 1;
}