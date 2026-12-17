import {randomBytes,scrypt as derive} from 'node:crypto';
import {promisify} from 'node:util';
const scrypt=promisify(derive);
export function installAdmin(app,db) {
  app.use('/api/admin',(req,res,next)=>req.user?.role==='admin'?next():res.status(403).json({error:'Chỉ admin được sử dụng chức năng này.'}));
  app.get('/api/admin/staff',async(req,res)=>res.json(await db.prepare('SELECT s.id,s.name,s.role,s.active,u.email,u.phone,u.department FROM staff s LEFT JOIN auth_users u ON u.staff_id=s.id ORDER BY s.id').all()));
  const save=async(req,res)=>{
    const {name,email,phone='',department='',password=''}=req.body||{};
    if(typeof name!=='string'||!name.trim()||name.length>100||typeof email!=='string'||email.length>254||! /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||![phone,department].every(x=>typeof x==='string'&&x.length<=100)||typeof password!=='string'||password.length>256||(password&&password.length<8)) return res.status(400).json({error:'Kiểm tra họ tên, email, thông tin tối đa 100 ký tự và mật khẩu từ 8 ký tự.'});
    try {
      await db.transaction(async()=>{
        let person=req.params.id?await db.prepare('SELECT * FROM staff WHERE id=?').get(Number(req.params.id)):null;
        if(req.params.id&&!person) throw Object.assign(Error('Không tìm thấy nhân sự.'),{status:404});
        if(person&&!person.active) throw Object.assign(Error('Hồ sơ nhân viên đã xoá được giữ nguyên để đối chiếu công việc.'),{status:409});
        let account=person&&await db.prepare('SELECT id,role FROM auth_users WHERE staff_id=?').get(person.id);
        if(!account&&!password) throw Object.assign(Error('Nhân sự chưa có tài khoản: vui lòng nhập mật khẩu.'),{status:400});
        if(!person){const result=await db.prepare("INSERT INTO staff(name,role) VALUES(?,'cskh')").run(name.trim());person={id:result.lastInsertRowid,role:'cskh'};}
        await db.prepare('UPDATE staff SET name=? WHERE id=?').run(name.trim(),person.id);
        if(account) await db.prepare('UPDATE auth_users SET name=?,email=?,phone=?,department=? WHERE id=?').run(name.trim(),email.trim().toLowerCase(),phone,department,account.id);
        let hash;
        if(password){const salt=randomBytes(16).toString('hex');hash=`${salt}:${(await scrypt(password,salt,64)).toString('hex')}`;}
        if(!account) await db.prepare('INSERT INTO auth_users(id,name,email,password_hash,role,staff_id,phone,department) VALUES(?,?,?,?,?,?,?,?)').run(randomBytes(16).toString('hex'),name.trim(),email.trim().toLowerCase(),hash,person.role,person.id,phone,department);
        else if(hash){await db.prepare('UPDATE auth_users SET password_hash=? WHERE id=?').run(hash,account.id);await db.prepare('DELETE FROM auth_sessions WHERE user_id=?').run(account.id);}
      });
      res.json({ok:true});
    }catch(e){res.status(e.status||(/unique|duplicate/i.test(e.message)?409:500)).json({error:e.status?e.message:/unique|duplicate/i.test(e.message)?'Email đã được sử dụng.':'Không thể lưu nhân sự.'});}
  };
  app.post('/api/admin/staff',save);app.put('/api/admin/staff/:id',save);
  app.delete('/api/admin/staff/:id',async(req,res)=>{
    try {await db.transaction(async()=>{
      const person=await db.prepare('SELECT * FROM staff WHERE id=?').get(Number(req.params.id));
      if(!person) throw Object.assign(Error('Không tìm thấy nhân sự.'),{status:404});
      const accounts=await db.prepare('SELECT id,role FROM auth_users WHERE staff_id=?').all(person.id);
      if(person.role==='admin'||accounts.some(a=>a.role==='admin')) throw Object.assign(Error('Không ai được phép xoá tài khoản admin.'),{status:403});
      if(String(req.body?.confirm_id)!==String(person.id)) throw Object.assign(Error('Vui lòng xác nhận đúng nhân sự cần xoá.'),{status:400});
      await db.prepare('UPDATE staff SET active=FALSE WHERE id=?').run(person.id);
      for(const account of accounts) await db.prepare('DELETE FROM auth_sessions WHERE user_id=?').run(account.id);
    });res.json({ok:true});}catch(e){res.status(e.status||500).json({error:e.status?e.message:'Không thể xoá nhân sự.'});}
  });
  app.post('/api/admin/tickets/:id/reply',async(req,res)=>{
    const {content,replace=false}=req.body||{};
    if(typeof content!=='string'||!content.trim()||content.length>5000||typeof replace!=='boolean')return res.status(400).json({error:'Nội dung phản hồi phải từ 1 đến 5000 ký tự.'});
    try {await db.transaction(async()=>{
      const ticket=await db.prepare('SELECT * FROM tickets WHERE id=?').get(Number(req.params.id));
      if(!ticket)throw Object.assign(Error('Không tìm thấy ticket.'),{status:404});
      if(['published','closed'].includes(ticket.status))throw Object.assign(Error('Ticket đã phát hành hoặc hoàn tất.'),{status:409});
      const at=new Date().toISOString();
      if(replace){
        await db.prepare("UPDATE ticket_responses SET status='archived_replaced' WHERE ticket_id=? AND status IN ('pending_approval','approved')").run(ticket.id);
        await db.prepare("INSERT INTO ticket_responses(ticket_id,content,status,approved_by,approved_at) VALUES(?,?,'approved',?,?)").run(ticket.id,content.trim(),req.user.name,at);
        await db.prepare("UPDATE tickets SET status='approved' WHERE id=?").run(ticket.id);
      }
      await db.prepare('INSERT INTO ticket_actions(ticket_id,actor,action,detail,created_at) VALUES(?,?,?,?,?)').run(ticket.id,req.user.name,replace?'admin_response_replaced':'admin_reply',content.trim(),at);
    });res.json({ok:true});}catch(e){res.status(e.status||500).json({error:e.status?e.message:'Không thể gửi phản hồi.'});}
  });
}
