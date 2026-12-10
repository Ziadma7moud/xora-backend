// The only place that talks to the AI service. Contract: docs/api/ai-service.yaml.
import { env } from '../config/env.js';
import { AI_TIMEOUT_MS } from '../constants/rules.js';

// Its message is saved on the analysis and shown to staff.
export class AiError extends Error {}

const isPercent = (value) => Number.isFinite(value) && value >= 0 && value <= 100;

// images: [{ buffer, mimeType, fileName, view }]
export async function predict(images) {
  const form = new FormData();
  for (const { buffer, mimeType, fileName, view } of images) {
    form.append('images', new Blob([buffer], { type: mimeType }), fileName);
    form.append('views', view);
  }

  let res;
  let text;
  try {
    res = await fetch(`${env.aiServiceUrl.replace(/\/$/, '')}/predict`, {
      method: 'POST',
      body: form,
      signal: AbortSignal.timeout(AI_TIMEOUT_MS),
    });
    text = await res.text();
  } catch (err) {
    throw new AiError(
      err.name === 'TimeoutError'
        ? `The AI service did not answer within ${AI_TIMEOUT_MS / 1000} seconds`
        : 'The AI service could not be reached',
      { cause: err },
    );
  }

  let body = null;
  try {
    body = JSON.parse(text);
  } catch {
    // Not JSON: handled below.
  }

  if (!res.ok) {
    throw new AiError(
      typeof body?.detail === 'string' ? body.detail : `The AI service answered with status ${res.status}`,
    );
  }
  if (!isPercent(body?.suspicion) || !Array.isArray(body.results)) {
    throw new AiError('The AI service sent an answer that could not be read');
  }
  return body;
}
