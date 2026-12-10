// Must be imported before any app code. Each test file gets its own database and upload folder,
// both removed at the end.
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.NODE_ENV = 'test';
process.env.MONGODB_URI = `mongodb://localhost:27017/xora_test_${process.pid}`;
process.env.JWT_SECRET = 'a-secret-for-tests-only-at-least-32-characters';
process.env.VALIDATE_RESPONSES = 'true';
process.env.PUBLIC_BASE_URL = 'http://files.xora.test';
process.env.STORAGE_DRIVER = 'local';
process.env.UPLOAD_DIR = join(tmpdir(), `xora_test_uploads_${process.pid}`);
