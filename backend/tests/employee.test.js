import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import {DatabaseSync} from 'node:sqlite';
import {installEmployee} from '../server/employee.js';

test('employee permissions protect configuration, other tickets and profile identity',async()=>{
  const db=new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE auth_users(id TEXT PRIMARY KEY,name TEXT,email TEXT,role TEXT); INSERT INTO auth_users VALUES('employee','Linh','linh@example.com','cskh');
    CREATE TABLE staff(id INTEGER PRIMARY KEY,name TEXT); INSERT INTO staff VALUES(1,'Linh');
    CREATE TABLE tickets(id INTEGER PRIMARY KEY,assignee_id INTEGER,status TEXT DEFAULT 'open'); INSERT INTO tickets(id,assignee_id) VALUES(1,1),(2,4);`);
  const app=express();app.use(express.json());app.use((req,res,next)=>{req.user={id:'employee',staff_id:1,role:'cskh'};next();});await installEmployee(app,db);
  app.use((req,res)=>res.json({ok:true}));
  const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));
  const request=(path,method='GET',body)=>fetch(`http://127.0.0.1:${server.address().port}/api${path}`,{method,headers:{'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});
  try {
    assert.equal((await request('/tickets/1')).status,200);
    assert.equal((await request('/admin/inbox')).status,403);
    assert.equal((await request('/employee/tickets/2/draft','PUT',{content:'Wrong ticket',reviewed:true})).status,403);
    assert.equal((await request('/employee/tickets/1/draft','PUT',{content:'Đã chọn và sửa theo cảnh báo',reviewed:true})).status,200);
    assert.equal(db.prepare('SELECT employee_draft FROM tickets WHERE id=1').get().employee_draft,'Đã chọn và sửa theo cảnh báo');
  db.prepare("UPDATE tickets SET status='review_edit' WHERE id=1").run();
    assert.equal((await request('/employee/tickets/1/draft','PUT',{content:'Cannot overwrite submitted draft',reviewed:false})).status,409);
    assert.equal((await request('/tickets/2')).status,403);
    assert.equal((await request('/tickets/2/responses','POST',{content:'test'})).status,403);
  assert.equal((await request('/tickets/1/responses/1/approve','PATCH',{})).status,200);
    assert.equal((await request('/brands/1/schedule','PUT',{})).status,403);
    assert.equal((await request('/crawl','POST',{brand_id:1})).status,200);
    assert.equal((await request('/profile','PUT',{name:'Linh mới',phone:'0123',department:'CSKH',role:'admin',id:'other'})).status,200);
    const profile=await (await request('/profile')).json();assert.equal(profile.name,'Linh mới');assert.equal(profile.role,'cskh');
    assert.equal(db.prepare('SELECT name FROM staff WHERE id=1').get().name,'Linh mới');
    assert.equal((await request('/profile','PUT',{name:'  '})).status,400);
  } finally {await new Promise(resolve=>server.close(resolve));db.close();}
});
