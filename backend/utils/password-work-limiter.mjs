
export class PasswordWorkBusyError extends Error {
  constructor(reason) {
    super("Authentication temporarily busy");
    this.name = "PasswordWorkBusyError";
    this.code = "AUTH_BUSY";
    this.reason = reason;
  }
}

export function createPasswordWorkLimiter({
  maxConcurrent = 2,
  maxQueue = 4,
  queueTimeoutMs = 2000,
} = {}) {
  if (
    !Number.isSafeInteger(maxConcurrent) ||
    maxConcurrent < 1 ||
    !Number.isSafeInteger(maxQueue) ||
    maxQueue < 0 ||
    !Number.isSafeInteger(queueTimeoutMs) ||
    queueTimeoutMs < 1 ||
    queueTimeoutMs > 2147483647
  ) {
    throw new TypeError(
      "Invalid password work limiter configuration"
    );
  }

  let active = 0;
  const queue = [];

  function start(item) {
    active += 1;

    void (async () => {
      try {
        item.resolve(
          await Promise.resolve().then(item.task)
        );
      } catch (error) {
        item.reject(error);
      } finally {
        active -= 1;
        drain();
      }
    })();
  }

  function drain() {
    while (
      active < maxConcurrent &&
      queue.length > 0
    ) {
      const item = queue.shift();

      clearTimeout(item.timer);

      if (performance.now() >= item.deadline) {
        item.reject(
          new PasswordWorkBusyError("QUEUE_TIMEOUT")
        );
      } else {
        start(item);
      }
    }
  }

  function run(task) {
    if (typeof task !== "function") {
      return Promise.reject(
        new TypeError("Password work must be a function")
      );
    }

    return new Promise((resolve, reject) => {
      const item = { task, resolve, reject };

      if (
        active < maxConcurrent &&
        queue.length === 0
      ) {
        start(item);
        return;
      }

      if (queue.length >= maxQueue) {
        reject(
          new PasswordWorkBusyError("QUEUE_FULL")
        );
        return;
      }

      item.deadline =
        performance.now() + queueTimeoutMs;

      item.timer = setTimeout(() => {
        const index = queue.indexOf(item);

        if (index !== -1) {
          queue.splice(index, 1);

          reject(
            new PasswordWorkBusyError("QUEUE_TIMEOUT")
          );
        }
      }, queueTimeoutMs);

      queue.push(item);
    });
  }

  function getStats() {
    return {
      active,
      queued: queue.length,
    };
  }

  return { run, getStats };
}