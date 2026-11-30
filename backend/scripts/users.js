// Manages login accounts.
//   npm run users -- list
//   npm run users -- add <username> <password> landlord
//   npm run users -- add <username> <password> tenant <room>      e.g. add mia pass1234 tenant A
//   npm run users -- passwd <username> <new password>
//   npm run users -- remove <username>
//   npm run users -- demo        makes landlord, tenant-a, tenant-b, tenant-c with RANDOM passwords
const crypto = require('crypto');
const db = require('../src/db');
const { hashPassword } = require('../src/auth');

const [cmd, ...rest] = process.argv.slice(2);
const fail = (msg) => { console.error(msg); process.exit(1); };
const findRoom = db.prepare('SELECT id FROM rooms WHERE code = ?');

function addUser(username, password, role, roomCode) {
  if (!username || !password) fail('Need a username and a password.');
  if (password.length < 8) fail('Use a password with at least 8 characters.');
  if (!['landlord', 'tenant'].includes(role)) fail('Role must be landlord or tenant.');
  let roomId = null;
  if (role === 'tenant') {
    const room = roomCode && findRoom.get(roomCode.toUpperCase());
    if (!room) fail('A tenant needs a room that exists, e.g. A, B or C.');
    roomId = room.id;
  }
  try {
    db.prepare('INSERT INTO accounts (username, password_hash, role, room_id) VALUES (?, ?, ?, ?)')
      .run(username, hashPassword(password), role, roomId);
  } catch (e) {
    fail(String(e.message).includes('UNIQUE') ? `The username "${username}" already exists.` : e.message);
  }
}

if (cmd === 'list') {
  const rows = db.prepare(
    'SELECT u.username, u.role, r.code AS room FROM accounts u LEFT JOIN rooms r ON r.id = u.room_id ORDER BY u.role, u.username'
  ).all();
  if (!rows.length) console.log('No accounts yet. Try: npm run users -- demo');
  for (const r of rows) console.log(`${r.username.padEnd(16)} ${r.role}${r.room ? ' (room ' + r.room + ')' : ''}`);
} else if (cmd === 'add') {
  addUser(rest[0], rest[1], rest[2], rest[3]);
  console.log(`Added ${rest[0]}.`);
} else if (cmd === 'passwd') {
  if (!rest[1] || rest[1].length < 8) fail('Usage: passwd <username> <new password of 8+ characters>');
  const info = db.prepare('UPDATE accounts SET password_hash = ? WHERE username = ?').run(hashPassword(rest[1]), rest[0]);
  console.log(info.changes ? 'Password changed.' : 'No such user.');
} else if (cmd === 'remove') {
  const info = db.prepare('DELETE FROM accounts WHERE username = ?').run(rest[0]);
  console.log(info.changes ? 'Removed.' : 'No such user.');
} else if (cmd === 'demo') {
  const pass = () => crypto.randomBytes(6).toString('base64url');
  const accounts = [['landlord', 'landlord', null], ['tenant-a', 'tenant', 'A'], ['tenant-b', 'tenant', 'B'], ['tenant-c', 'tenant', 'C']];
  console.log('Write these down. They are shown only once.\n');
  for (const [u, role, room] of accounts) {
    if (db.prepare('SELECT 1 FROM accounts WHERE username = ?').get(u)) { console.log(`${u}: already exists, skipped`); continue; }
    const p = pass();
    addUser(u, p, role, room);
    console.log(`${u.padEnd(10)} password: ${p}`);
  }
} else {
  console.log('Commands: list | add | passwd | remove | demo   (see the top of scripts/users.js)');
}
