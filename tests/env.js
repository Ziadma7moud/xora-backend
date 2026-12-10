// Must be imported before any app code. Each test file gets its own database, dropped at the end.
process.env.NODE_ENV = 'test';
process.env.MONGODB_URI = `mongodb://localhost:27017/xora_test_${process.pid}`;
process.env.JWT_SECRET = 'a-secret-for-tests-only-at-least-32-characters';
process.env.VALIDATE_RESPONSES = 'true';
