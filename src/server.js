import { createApp } from './app.js';
import { connectDb, disconnectDb } from './config/db.js';
import { env } from './config/env.js';
import { OVERDUE_CHECK_MS } from './constants/rules.js';
import { flagOverdueImaging } from './modules/imaging/alerts.service.js';
import { resumeAnalyses } from './modules/imaging/analysis.service.js';
import { flagOverdueVisits } from './modules/queue/queue.service.js';
import { releaseExpiredLocks } from './services/lockout.js';

try {
  await connectDb();
} catch (err) {
  console.error(`Could not connect to MongoDB at ${env.mongoUri}. Is the MongoDB service running?`);
  console.error(err.message);
  process.exit(1);
}

// Analyses that were running when the server last stopped.
await resumeAnalyses();

const checkOverdue = () =>
  Promise.all([flagOverdueVisits(), flagOverdueImaging(), releaseExpiredLocks()]).catch((err) => console.error('Overdue check failed', err));
checkOverdue();
setInterval(checkOverdue, OVERDUE_CHECK_MS).unref();

const server = createApp().listen(env.port, (err) => {
  if (err) {
    console.error(`Could not start on port ${env.port}: ${err.message}`);
    process.exit(1);
  }
  console.log(`Xora API: http://localhost:${env.port}/api`);
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => {
    server.close(async () => {
      await disconnectDb();
      process.exit(0);
    });
    server.closeIdleConnections();
  });
}
