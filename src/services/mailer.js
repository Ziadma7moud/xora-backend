// No email or SMS provider is connected yet. In development the message is printed in the
// server terminal. Only this file changes when the team picks a provider.
import { env } from '../config/env.js';

function deliver(channel, to, text) {
  if (env.isProduction) {
    console.error(`[${channel}] No provider connected: a message was not sent.`);
    return;
  }
  console.log(`[${channel}] To ${to}: ${text}`);
}

export async function sendEmail(to, text) {
  deliver('email', to, text);
}

export async function sendSms(to, text) {
  deliver('sms', to, text);
}
