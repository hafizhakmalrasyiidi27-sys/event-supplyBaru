import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';

import {
  mkdtempSync,
  rmSync,
} from 'node:fs';

import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  createReadSnapshot,
} from '../utils/read-snapshot.mjs';

function withDatabase(callback) {
  const db = new DatabaseSync(':memory:');

  try {
    db.exec(`
      CREATE TABLE sample (
        id INTEGER PRIMARY KEY,
        value INTEGER NOT NULL
      );

      INSERT INTO sample (id, value)
      VALUES (1, 100);
    `);

    return callback(db);
  } finally {
    db.close();
  }
}

function readValue(db) {
  return db.prepare(
    'SELECT value FROM sample WHERE id = 1'
  ).get().value;
}

// 01
test('snapshot requires a database dependency', () => {
  for (const value of [
    null,
    undefined,
    {},
  ]) {
    assert.throws(
      () => createReadSnapshot(value),
      TypeError
    );
  }
});

// 02
test('snapshot returns synchronous query result', () => {
  withDatabase(db => {
    const snapshot = createReadSnapshot(db);

    assert.equal(
      snapshot(() => readValue(db)),
      100
    );

    // Connection remains available.
    assert.equal(
      snapshot(() => readValue(db)),
      100
    );
  });
});

// 03
test('callback failure rolls back and preserves original error', () => {
  withDatabase(db => {
    const snapshot = createReadSnapshot(db);

    const failure = new Error(
      'Fixture read failure'
    );

    assert.throws(
      () => snapshot(() => {
        readValue(db);
        throw failure;
      }),
      error => error === failure
    );

    assert.equal(
      snapshot(() => readValue(db)),
      100
    );
  });
});

// 04
test('nested snapshot does not roll back an existing transaction', () => {
  withDatabase(db => {
    const snapshot = createReadSnapshot(db);

    db.exec('BEGIN');

    try {
      assert.equal(readValue(db), 100);

      assert.throws(
        () => snapshot(() => readValue(db))
      );

      assert.equal(readValue(db), 100);

      // Existing transaction must still be active.
      db.exec('COMMIT');
    } catch (error) {
      try {
        db.exec('ROLLBACK');
      } catch {
        // Preserve original test failure.
      }

      throw error;
    }
  });
});

// 05
test('async callback is rejected before execution', () => {
  withDatabase(db => {
    const snapshot = createReadSnapshot(db);

    let executed = false;

    assert.throws(
      () => snapshot(async () => {
        executed = true;
        return readValue(db);
      }),
      TypeError
    );

    assert.equal(executed, false);

    assert.equal(
      snapshot(() => readValue(db)),
      100
    );
  });
});

// 06
test('returned promises and thenables are rejected', () => {
  withDatabase(db => {
    const snapshot = createReadSnapshot(db);

    for (const result of [
      Promise.resolve(100),
      { then() {} },
    ]) {
      assert.throws(
        () => snapshot(() => result),
        TypeError
      );
    }

    assert.equal(
      snapshot(() => readValue(db)),
      100
    );
  });
});

// 07
test('invalid callback is rejected safely', () => {
  withDatabase(db => {
    const snapshot = createReadSnapshot(db);

    for (const callback of [
      null,
      undefined,
      'invalid',
    ]) {
      assert.throws(
        () => snapshot(callback),
        TypeError
      );
    }

    assert.equal(
      snapshot(() => readValue(db)),
      100
    );
  });
});

// 08
test('WAL snapshot stays consistent across two SQLite connections', () => {
  const directory = mkdtempSync(
    join(tmpdir(), 'event-supply-snapshot-')
  );

  const path = join(directory, 'snapshot.db');

  let writer;
  let reader;

  try {
    writer = new DatabaseSync(path);

    writer.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA busy_timeout = 5000;

      CREATE TABLE sample (
        id INTEGER PRIMARY KEY,
        value INTEGER NOT NULL
      );

      INSERT INTO sample (id, value)
      VALUES (1, 100);
    `);

    reader = new DatabaseSync(path);

    reader.exec('PRAGMA busy_timeout = 5000');

    const snapshot = createReadSnapshot(reader);

    const result = snapshot(() => {
      const first = readValue(reader);

      // Simulate another connection changing data.
      writer.exec(`
        UPDATE sample
        SET value = 200
        WHERE id = 1
      `);

      const second = readValue(reader);

      return { first, second };
    });

    assert.deepEqual(result, {
      first: 100,
      second: 100,
    });

    // A new snapshot sees the committed update.
    assert.equal(
      snapshot(() => readValue(reader)),
      200
    );
  } finally {
    try {
      reader?.close();
    } finally {
      try {
        writer?.close();
      } finally {
        rmSync(directory, {
          recursive: true,
          force: true,
        });
      }
    }
  }
});