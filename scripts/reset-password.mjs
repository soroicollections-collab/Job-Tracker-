// Set a new password for a login on this computer's database (data/pg).
// Stop the app first (Ctrl+C on `npm start`): the local database can only be open in one place at a time.
// Usage: npm run reset-password
import crypto from 'node:crypto';
import readline from 'node:readline';
import { getDb } from '../lib/db.js';

// Same format as lib/app.js uses, so the app accepts it.
function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(pw, salt, 64);
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`;
}

// Ask a question; with hidden=true the typing isn't shown on screen.
function ask(question, hidden = false) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    if (hidden) rl._writeToOutput = (s) => { if (s.includes(question)) rl.output.write(s); };
    rl.question(question, (answer) => { rl.close(); if (hidden) process.stdout.write('\n'); resolve(answer); });
  });
}

const db = await getDb();
const users = await db.query(`SELECT id, name, username FROM users ORDER BY id`);
if (!users.length) { console.log('There are no logins yet. Start the app and create one.'); process.exit(0); }
console.log('Logins:', users.map((u) => u.username).join(', '));

const username = users.length === 1 ? users[0].username : (await ask('Username to reset: ')).trim();
const user = users.find((u) => u.username.toLowerCase() === username.toLowerCase());
if (!user) { console.log(`No login called "${username}".`); process.exit(1); }

const pw = await ask(`New password for ${user.username} (at least 8 characters): `, true);
if (pw.length < 8) { console.log('Too short. Nothing changed.'); process.exit(1); }
if (pw !== await ask('Type it again: ', true)) { console.log("They didn't match. Nothing changed."); process.exit(1); }

await db.query(`UPDATE users SET pass_hash=$1 WHERE id=$2`, [hashPassword(pw), user.id]);
await db.query(`DELETE FROM sessions WHERE user_id=$1`, [user.id]);
console.log(`Password changed for ${user.username}. Start the app again with: npm start`);
process.exit(0);
