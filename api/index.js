// Vercel entry point: every /api/* request is sent here (see vercel.json).
import { handle } from '../lib/app.js';

export default function handler(req, res) {
  return handle(req, res);
}
