import { realpath, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { hashPassword } from './password.mjs';
import { validateRegistration } from '../utils/auth-validation.mjs';

async function provision() {
  const [flag, email, ...extra] = process.argv.slice(2);
  const file = process.env.EVENT_SUPPLY_DB_PATH;
  if (flag !== '--disposable-demo' || extra.length || !file || !isAbsolute(file) ||
      basename(file) !== 'demo.sqlite' || process.stdin.isTTY) {
    throw new Error('INVALID_INVOCATION');
  }

  const temp = await realpath(tmpdir());
  const candidate = resolve(file);
  const directory = dirname(candidate);
  const actualDirectory = await realpath(directory);
  const actualFile = await realpath(candidate);
  if (actualDirectory !== directory || actualFile !== candidate ||
      dirname(actualDirectory) !== temp || !/^event-supply-p4-[a-z0-9-]+$/i.test(basename(actualDirectory))) {
    throw new Error('UNSAFE_DEMO_PATH');
  }
  const details = await stat(actualFile);
  if (!details.isFile() || details.nlink !== 1) throw new Error('UNSAFE_DEMO_PATH');

  let input = '';
  process.stdin.setEncoding('utf8');
  for await (const chunk of process.stdin) {
    input += chunk;
    if (Buffer.byteLength(input) > 258) throw new Error('INVALID_INPUT');
  }
  const password = input.replace(/\r?\n$/, '');
  const validated = validateRegistration({ name: 'Demo Administrator', email, password });
  if (!validated.data || /[\r\n]/.test(password)) throw new Error('INVALID_INPUT');

  const db = new DatabaseSync(actualFile);
  try {
    if (db.prepare('PRAGMA user_version').get().user_version !== 3) throw new Error('INVALID_SCHEMA');
    if (db.prepare('SELECT 1 FROM users WHERE email = ?').get(validated.data.email)) {
      throw new Error('ACCOUNT_EXISTS');
    }
    const hash = await hashPassword(password);
    db.prepare("INSERT INTO users (nama, email, password_hash, role) VALUES (?, ?, ?, 'ADMIN')")
      .run(validated.data.name, validated.data.email, hash);
  } finally {
    db.close();
  }
}

try {
  await provision();
  console.log('Demo administrator created.');
} catch (error) {
  const messages = {
    INVALID_INVOCATION: 'Specify --disposable-demo, a demo email, an explicit demo SQLite path, and a password on stdin.',
    UNSAFE_DEMO_PATH: 'Select the initialized demo.sqlite in a fresh event-supply-p4 directory under the system temp directory.',
    INVALID_INPUT: 'Enter a valid demo email and a password of at least 15 characters and at most 256 UTF-8 bytes.',
    INVALID_SCHEMA: 'Initialize the disposable database at schema version 3 first.',
    ACCOUNT_EXISTS: 'The email is already in use. Existing accounts are preserved.',
  };
  console.error(messages[error.message] ?? 'Demo administrator could not be provisioned.');
  process.exitCode = 1;
}
