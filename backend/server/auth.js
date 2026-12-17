import { randomBytes, scrypt as derive, timingSafeEqual, createHash } from 'node:crypto';
import { promisify } from 'node:util';
const scrypt = promisify(derive);
const digest = token => createHash('sha256').update(token).digest('hex');
export async function installAuth(app, db) {
  await db.exec('CREATE TABLE IF NOT EXISTS auth_users (id VARCHAR(64) PRIMARY KEY, name VARCHAR(100) NOT NULL, email VARCHAR(254) NOT NULL UNIQUE, password_hash VARCHAR(256) NOT NULL)');
  await db.exec('CREATE TABLE IF NOT EXISTS auth_sessions (id VARCHAR(64) PRIMARY KEY, user_id VARCHAR(64) NOT NULL, expires_at DOUBLE PRECISION NOT NULL)');
  for (const sql of ["ALTER TABLE auth_users ADD COLUMN role VARCHAR(20) NOT NULL DEFAULT 'cskh'", 'ALTER TABLE auth_users ADD COLUMN staff_id BIGINT']) {
    try { await db.exec(sql); } catch (error) { if (!/duplicate column|already exists/i.test(error.message)) throw error; }
  }
  const cookie = req => (req.headers.cookie || '').split(';').map(x => x.trim()).find(x => x.startsWith('brandpulse_session='))?.slice('brandpulse_session='.length);
  const secure = process.env.NODE_ENV === 'production';
  const options = { httpOnly:true, secure, sameSite:'lax', path:'/' };
  const attempts = new Map();
  app.use('/api/auth', (req,res,next) => {
    if (req.method !== 'POST') return next();
    const now = Date.now();
    for (const [key,value] of attempts) if (value.until < now) attempts.delete(key);
    const entry = attempts.get(req.ip) || { count:0, until:now + 600000 };
    attempts.set(req.ip, entry);
    if (++entry.count > 30) return res.status(429).json({error:'Bạn đã thử quá nhiều lần. Vui lòng thử lại sau 10 phút.'});
    next();
  });
  app.post('/api/auth/register', async (req,res) => {
    const { name, email, password } = req.body || {};
    if (typeof name !== 'string' || !name.trim() || name.trim().length > 100 || typeof email !== 'string' || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || typeof password !== 'string' || password.length < 8 || password.length > 256) return res.status(400).json({error:'Vui lòng nhập tên, email hợp lệ và mật khẩu từ 8 đến 256 ký tự.'});
    const salt = randomBytes(16).toString('hex');
    const hash = (await scrypt(password,salt,64)).toString('hex');
    try { await db.prepare('INSERT INTO auth_users(id,name,email,password_hash) VALUES(?,?,?,?)').run(randomBytes(16).toString('hex'),name.trim(),email.trim().toLowerCase(),`${salt}:${hash}`); }
    catch(e) { if (/unique|duplicate/i.test(e.message)) return res.status(409).json({error:'Email này đã được sử dụng.'}); throw e; }
    res.status(201).json({ok:true});
  });
  app.post('/api/auth/login', async (req,res) => {
    const { email, password } = req.body || {};
    if (typeof email !== 'string' || typeof password !== 'string' || password.length > 256) return res.status(400).json({error:'Thông tin đăng nhập không hợp lệ.'});
    const user = await db.prepare('SELECT * FROM auth_users WHERE email=?').get(email.trim().toLowerCase());
    const [salt,hash] = user ? user.password_hash.split(':') : ['invalid', '00'.repeat(64)];
    const actual = await scrypt(password,salt,64);
    if (!user || !timingSafeEqual(actual,Buffer.from(hash,'hex'))) return res.status(401).json({error:'Email hoặc mật khẩu không chính xác.'});
    if(user.staff_id && !await db.prepare('SELECT id FROM staff WHERE id=? AND active=TRUE').get(user.staff_id)) return res.status(403).json({error:'Tài khoản nhân viên đã ngừng hoạt động.'});
    const token = randomBytes(32).toString('hex');
    await db.prepare('DELETE FROM auth_sessions WHERE expires_at<?').run(Date.now());
    await db.prepare('INSERT INTO auth_sessions(id,user_id,expires_at) VALUES(?,?,?)').run(digest(token),user.id,Date.now()+86400000);
    res.cookie('brandpulse_session',token,{...options,maxAge:86400000});
    res.json({user:{id:user.id,name:user.name,email:user.email,role:user.role,staff_id:user.staff_id}});
  });
  app.post('/api/auth/logout', async (req,res) => {
    const token = cookie(req);
    if(token) await db.prepare('DELETE FROM auth_sessions WHERE id=?').run(digest(token));
    res.clearCookie('brandpulse_session',options).json({ok:true});
  });
  app.use('/api', async (req,res,next) => {
    if (req.path === '/health' || req.path === '/ingest') return next();
    const token = cookie(req);
    const user = token && await db.prepare('SELECT u.id,u.name,u.email,u.role,u.staff_id FROM auth_sessions s JOIN auth_users u ON u.id=s.user_id WHERE s.id=? AND s.expires_at>?').get(digest(token),Date.now());
    if (!user) return res.status(401).json({error:'Vui lòng đăng nhập để tiếp tục.'});
    if(user.staff_id && !await db.prepare('SELECT id FROM staff WHERE id=? AND active=TRUE').get(user.staff_id)) return res.status(401).json({error:'Tài khoản nhân viên đã ngừng hoạt động.'});
    req.user = user;
    next();
  });
  app.get('/api/auth/me',(req,res) => res.json({user:req.user}));
}
