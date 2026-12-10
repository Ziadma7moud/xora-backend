// Runs the tasks of one key one after the other. Works inside one server process only.
const queues = new Map();

export function withLock(key, task) {
  const id = String(key);
  const result = (queues.get(id) ?? Promise.resolve()).then(task);
  const tail = result
    .catch(() => {})
    .then(() => {
      if (queues.get(id) === tail) queues.delete(id);
    });
  queues.set(id, tail);
  return result;
}
