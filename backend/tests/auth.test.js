import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { DatabaseSync } from 'node:sqlite';
import { installAuth } from '../server/auth.js';

test('authentication requires a valid session and rejects wrong passwords', async () => {
  const db = new DatabaseSync(':memory:');
  const app = express();
  app.use(express.json());
  await installAuth(app,db);
  db.exec("CREATE TABLE staff(id INTEGER PRIMARY KEY,active BOOLEAN); INSERT INTO staff VALUES(1,TRUE)");
  app.get('/api/dashboard', (req,res) => res.json({ok:true}));
  const server = app.listen(0,'127.0.0.1');
  await new Promise(resolve => server.once('listening',resolve));
  const url = `http://127.0.0.1:${server.address().port}`;
  const post = (path, body, cookie='') => fetch(url+path,{method:'POST',headers:{'Content-Type':'application/json',cookie},body:JSON.stringify(body)});
  try {
    assert.equal((await fetch(url+'/api/dashboard')).status,401);
    assert.equal((await post('/api/auth/register',{name:'Test',email:'test@example.com',password:'test-password'})).status,201);
    db.prepare('UPDATE auth_users SET staff_id=1 WHERE email=?').run('test@example.com');
    assert.equal((await post('/api/auth/login',{email:'test@example.com',password:'wrong'})).status,401);
    const login = await post('/api/auth/login',{email:'test@example.com',password:'test-password'});
    assert.equal(login.status,200);
    const cookie = login.headers.get('set-cookie').split(';')[0];
    assert.match(login.headers.get('set-cookie'),/HttpOnly/);
    assert.equal((await fetch(url+'/api/dashboard',{headers:{cookie}})).status,200);
    assert.equal((await fetch(url+'/api/auth/me',{headers:{cookie}})).status,200);
    db.exec('UPDATE staff SET active=FALSE WHERE id=1');
    assert.equal((await post('/api/auth/login',{email:'test@example.com',password:'test-password'})).status,403);
    assert.equal((await fetch(url+'/api/dashboard',{headers:{cookie}})).status,401);
    await post('/api/auth/logout',{},cookie);
    assert.equal((await fetch(url+'/api/dashboard',{headers:{cookie}})).status,401);
  } finally { await new Promise(resolve => server.close(resolve)); db.close(); }
});
