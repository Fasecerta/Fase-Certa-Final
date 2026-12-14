import type { IncomingMessage, ServerResponse } from 'node:http';
import { getOrCreateExpressApp } from '../server/createApp.ts';

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  const { app } = await getOrCreateExpressApp();
  return app(req as Parameters<typeof app>[0], res as Parameters<typeof app>[1]);
}
