import { types } from 'node:util';

export function createReadSnapshot(db) {
  if (typeof db?.exec !== 'function') {
    throw new TypeError('SQLite database dependency is required');
  }

  return function withReadSnapshot(callback) {
    if (
      typeof callback !== 'function' ||
      types.isAsyncFunction(callback)
    ) {
      throw new TypeError(
        'Read snapshot requires a synchronous callback'
      );
    }

    db.exec('BEGIN DEFERRED TRANSACTION');

    try {
      const result = callback();

      if (
        result !== null &&
        result !== undefined &&
        typeof result.then === 'function'
      ) {
        if (types.isPromise(result)) {
          Promise.prototype.catch.call(result, () => {});
        }

        throw new TypeError(
          'Read snapshot callback must not return a Promise or thenable'
        );
      }

      db.exec('COMMIT');

      return result;
    } catch (error) {
      try {
        db.exec('ROLLBACK');
      } catch (rollbackError) {
        throw new AggregateError(
          [error, rollbackError],
          'Read snapshot rollback failed'
        );
      }

      throw error;
    }
  };
}