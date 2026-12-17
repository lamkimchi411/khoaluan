export async function installEmployee(app, db) {
  for (const sql of ['ALTER TABLE tickets ADD COLUMN alert_id BIGINT', "ALTER TABLE tickets ADD COLUMN employee_draft TEXT NOT NULL DEFAULT ''", 'ALTER TABLE tickets ADD COLUMN draft_reviewed BOOLEAN NOT NULL DEFAULT FALSE']) {
    try {await db.exec(sql);} catch(e) {if(!/duplicate column|already exists/i.test(e.message)) throw e;}
  }
  app.get('/api/admin/inbox', async(req,res)=>{
    if(req.user.role!=='admin') return res.status(403).json({error:'Chỉ admin được xem thông báo này.'});
    res.json(await db.prepare("SELECT r.id,r.ticket_id,r.content,r.approved_by AS sender,r.approved_at AS sent_at,t.alert_id,t.brand_id,b.name AS brand_name,a.reason AS alert_reason FROM ticket_responses r JOIN tickets t ON t.id=r.ticket_id JOIN brands b ON b.id=t.brand_id LEFT JOIN alerts a ON a.id=t.alert_id WHERE r.status='pending_approval' ORDER BY r.id DESC").all());
  });
  app.put('/api/employee/tickets/:id/draft',async(req,res)=>{
    const t=await db.prepare('SELECT * FROM tickets WHERE id=?').get(Number(req.params.id));
    if(!t||!req.user.staff_id||String(t.assignee_id)!==String(req.user.staff_id)) return res.status(403).json({error:'Bạn chỉ được sửa ticket của mình.'});
    if(['review_edit','approved','published','closed'].includes(t.status)) return res.status(409).json({error:'Ticket đã gửi hoặc hoàn tất, không thể sửa bản nháp.'});
    const {content,reviewed}=req.body||{};
    if(typeof content!=='string'||content.length>5000||typeof reviewed!=='boolean') return res.status(400).json({error:'Bản nháp không hợp lệ.'});
    await db.prepare('UPDATE tickets SET employee_draft=?,draft_reviewed=? WHERE id=?').run(content,db.kind==='postgres'?reviewed:Number(reviewed),t.id);
    res.json({ok:true});
  });
  for (const column of ['phone','department']) {
    try { await db.exec(`ALTER TABLE auth_users ADD COLUMN ${column} VARCHAR(100) NOT NULL DEFAULT ''`); }
    catch(e) { if (!/duplicate column|already exists/i.test(e.message)) throw e; }
  }
  app.get('/api/profile', async (req,res) => res.json(await db.prepare('SELECT name,email,role,phone,department FROM auth_users WHERE id=?').get(req.user.id)));
  app.put('/api/profile', async (req,res) => {
    const {name,phone='',department=''} = req.body || {};
    if (![name,phone,department].every(v => typeof v === 'string' && v.length <= 100) || !name.trim()) return res.status(400).json({error:'Họ tên bắt buộc; mỗi trường tối đa 100 ký tự.'});
    await db.prepare('UPDATE auth_users SET name=?,phone=?,department=? WHERE id=?').run(name.trim(),phone.trim(),department.trim(),req.user.id);
    if (req.user.staff_id) await db.prepare('UPDATE staff SET name=? WHERE id=?').run(name.trim(),req.user.staff_id);
    res.json({ok:true});
  });
  app.post('/api/employee/tickets', async (req,res) => {
    const {brand_id,content,alert_id} = req.body || {};
    if (!req.user.staff_id) return res.status(403).json({error:'Tài khoản chưa được admin liên kết với nhân sự.'});
    if (typeof content !== 'string' || !content.trim() || content.length > 5000 || !await db.prepare('SELECT id FROM brands WHERE id=?').get(Number(brand_id))) return res.status(400).json({error:'Thương hiệu hoặc nội dung ticket không hợp lệ.'});
    const created = new Date().toISOString();
    const alert=await db.prepare('SELECT id FROM alerts WHERE id=? AND brand_id=?').get(Number(alert_id),Number(brand_id));
    if(!alert) return res.status(400).json({error:'Vui lòng chọn cảnh báo thuộc thương hiệu này.'});
    const result = await db.prepare("INSERT INTO tickets(brand_id,risk_score,severity,queue,status,assignee_id,created_at,due_at,resolution_note,alert_id) VALUES(?,0,'medium','cskh','open',?,?,?,?,?)").run(Number(brand_id),req.user.staff_id,created,new Date(Date.now()+86400000).toISOString(),content.trim(),alert.id);
    res.status(201).json({id:result.lastInsertRowid});
  });
  // Employees can inspect configuration and submit scans, but cannot alter admin settings.
  app.use('/api', async (req,res,next) => {
    if (req.user?.role === 'admin' || !req.user) return next();
    const ticketPath = req.path.match(/^\/tickets\/(\d+)(?:\/|$)/);
    if (ticketPath) {
      const ticket = await db.prepare('SELECT assignee_id FROM tickets WHERE id=?').get(Number(ticketPath[1]));
      if (!ticket || !req.user.staff_id || String(ticket.assignee_id) !== String(req.user.staff_id)) return res.status(403).json({error:'Bạn chỉ được thao tác ticket của mình.'});
    }
    if (req.method === 'GET') return next();
    if ((req.method === 'POST' || req.method === 'PATCH') && (['/crawl','/facebook/crawl'].includes(req.path) || /^\/tickets\/\d+$/.test(req.path) || /^\/tickets\/\d+\/(view|ai-drafts|responses|responses\/\d+\/publish)$/.test(req.path) || /^\/tickets\/\d+\/responses\/\d+\/approve$/.test(req.path))) return next();
    res.status(403).json({error:'Chức năng này dành cho admin.'});
  });
}
