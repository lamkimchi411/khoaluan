import express from 'express';
import { installAuth } from './auth.js';
import { installEmployee } from './employee.js';
import { installAdmin } from './admin.js';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { crisis, validatePost, viralSpike, riskScore, severityForRisk } from './logic.js';
import { createCrawlerJobs } from './crawler-jobs.js';
import { createMysqlDatabase } from './mysql.js';
import { createSqliteDatabase } from './sqlite.js';
import { createPostgresDatabase } from './postgres.js';
import { createCrawlData } from './crawl-data.js';
import { createFacebookCollector, validateFacebookPageId } from './facebook-collector.js';
import { loadEnvFile } from 'node:process';
import { fileURLToPath } from 'node:url';
// Explicit process settings (test, Docker, deployment) must take precedence
// over local backend/.env values.
const explicitEnvironment = { ...process.env };
try { loadEnvFile(fileURLToPath(new URL('../.env', import.meta.url))); }
catch (error) { if (error.code !== 'ENOENT') throw error; }
Object.assign(process.env, explicitEnvironment);
const driver = process.env.DB_DRIVER || 'mysql';
if (!['mysql', 'sqlite', 'postgres'].includes(driver)) throw Error('DB_DRIVER phải là mysql, postgres hoặc sqlite');
const db = driver === 'postgres' ? await createPostgresDatabase({ schema: process.env.PG_SCHEMA || 'public' }) : driver === 'mysql' ? await createMysqlDatabase() : createSqliteDatabase();
for (const sql of [
  "ALTER TABLE brands ADD COLUMN slug TEXT", "ALTER TABLE brands ADD COLUMN facebook_page_id TEXT", "ALTER TABLE posts ADD COLUMN platform TEXT NOT NULL DEFAULT 'tiktok'",
  "ALTER TABLE comments ADD COLUMN topic VARCHAR(50) NOT NULL DEFAULT 'other'", "ALTER TABLE comments ADD COLUMN toxicity_score DOUBLE PRECISION NOT NULL DEFAULT 0",
  "ALTER TABLE comments ADD COLUMN analysis_evidence TEXT", "ALTER TABLE comments ADD COLUMN confidence DOUBLE PRECISION NOT NULL DEFAULT 0"
]) {
  try { await db.exec(sql); } catch (error) { if (!/duplicate column|already exists/i.test(error.message)) throw error; }
}
const slugify = value => String(value).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/đ/g, 'd').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 110) || 'brand';
async function uniqueBrandSlug(name, currentId = null) {
  const base = slugify(name); let slug = base; let suffix = 2;
  while (await db.prepare('SELECT id FROM brands WHERE slug=? AND id<>?').get(slug, currentId || 0)) slug = `${base}-${suffix++}`;
  return slug;
}
for (const b of await db.prepare('SELECT id,name,slug FROM brands').all()) {
  if (!b.slug) await db.prepare('UPDATE brands SET slug=? WHERE id=?').run(await uniqueBrandSlug(b.name, b.id), b.id);
}
if (!(await db.prepare('SELECT id FROM brands LIMIT 1').get())) {
  for (const [name, keywords] of [['VinFast', 'VinFast, VF 3, VF 8'], ['Shopee', 'Shopee, ShopeeFood'], ['Fahasa', 'Fahasa, Nhà sách Fahasa']]) await db.prepare('INSERT INTO brands(name,slug,keywords) VALUES(?,?,?)').run(name, await uniqueBrandSlug(name), keywords);
}
if (!(await db.prepare('SELECT id FROM staff LIMIT 1').get())) {
  for (const [name, role] of [['Linh CSKH', 'cskh'], ['Quản trị viên', 'admin']])
    await db.prepare('INSERT INTO staff(name,role) VALUES(?,?)').run(name, role);
}
const app = express();
const execFileAsync = promisify(execFile);
app.use((req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', process.env.CORS_ORIGIN || '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PATCH,PUT,DELETE,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Actor-ID');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});
app.use(express.json({
  limit: '2mb'
}));
const all = async (sql, ...args) => await db.prepare(sql).all(...args);
await installAuth(app, db);
installAdmin(app, db);
await installEmployee(app, db);
const brand = async idOrSlug => {
  const value = String(idOrSlug);
  return /^\d+$/.test(value) ? await db.prepare("SELECT * FROM brands WHERE id=?").get(Number(value)) : await db.prepare("SELECT * FROM brands WHERE slug=?").get(value);
};
await db.exec(`CREATE TABLE IF NOT EXISTS brand_scan_windows (
  brand_id INTEGER REFERENCES brands(id) ON DELETE CASCADE,
  platform VARCHAR(12) NOT NULL, days INTEGER NOT NULL,
  PRIMARY KEY(brand_id,platform)
)`);
async function scanWindow(brandId,platform) {
  const row = await db.prepare('SELECT days FROM brand_scan_windows WHERE brand_id=? AND platform=?').get(brandId,platform);
  return row?.days ?? 7;
}
app.put('/api/admin/brands/:id/scan-window', async (req,res) => {
  const {platform,days} = req.body;
  if (!['facebook','tiktok'].includes(platform) || ![1,7,30].includes(days)) return res.sendStatus(400);
  const b = await brand(req.params.id);
  if (!b) return res.sendStatus(404);
  await db.prepare(`INSERT INTO brand_scan_windows(brand_id,platform,days) VALUES(?,?,?)
    ON CONFLICT(brand_id,platform) DO UPDATE SET days=excluded.days`).run(b.id,platform,days);
  res.json({days});
});
const crawlData = await createCrawlData(db);
const crawlerJobs = await createCrawlerJobs(db, { onJobCreated: crawlData.register, withDataLock: crawlData.exclusive });
const facebookCollector = createFacebookCollector(db, { registerRun: crawlData.register });
app.get('/api/brands/:id/jobs', async (req, res) => {
  const brandId = (await brand(req.params.id))?.id, before = Number(req.query.before || Number.MAX_SAFE_INTEGER);
  if (!Number.isSafeInteger(brandId) || !Number.isSafeInteger(before)) return res.status(400).json({ error: 'ID không hợp lệ' });
  const rows = await all('SELECT j.*,r.job_id AS tracked_job_id,r.deleted_at FROM jobs j LEFT JOIN crawl_data_runs r ON r.job_id=j.id WHERE j.brand_id=? AND j.id<? ORDER BY j.id DESC LIMIT 21', brandId, before);
  res.json({ jobs: rows.slice(0, 20), has_more: rows.length > 20 });
});
app.delete('/api/jobs/history', async (req, res) => {
  const ids = req.body?.job_ids, confirmed = req.body?.confirm_job_ids;
  if (!Array.isArray(ids) || !ids.length || ids.length > 20 || !ids.every(id => Number.isSafeInteger(id) && id > 0) || new Set(ids).size !== ids.length || JSON.stringify(ids) !== JSON.stringify(confirmed)) return res.status(400).json({ error: 'Vui lòng xác nhận đúng các lịch sử tác vụ cần xoá' });
  try { res.json(await crawlData.removeHistories(ids)); } catch (e) { res.status(e.status || 500).json({ error: e.message }); }
});
app.get('/api/brands/:id/schedule', async (req, res) => {
  const b = await brand(req.params.id);
  if (!b) return res.sendStatus(404);
  res.json({...await crawlerJobs.get(b.id), scan_days:await scanWindow(b.id,req.query.platform || "tiktok")});
});
app.put('/api/brands/:id/schedule', async (req, res) => {
  const b = await brand(req.params.id);
  if (!b) return res.sendStatus(404);
  try {
    res.json(await crawlerJobs.save(b.id, req.body));
  } catch (e) {
    res.status(400).json({
      error: e.message
    });
  }
});
async function analyze(texts) {
  const r = await fetch(`${process.env.NLP_URL || "http://127.0.0.1:8001"}/analyze`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      texts
    }),
    signal: AbortSignal.timeout(15000)
  });
  if (!r.ok) throw new Error("Dịch vụ NLP không sẵn sàng");
  return (await r.json()).results;
}
async function raiseAlert(id, reason, { force = false } = {}) {
  const since = new Date(Date.now() - 3600000).toISOString();
  if (!force && await db.prepare("SELECT id FROM alerts WHERE brand_id=? AND created_at>=?").get(id, since)) return;
  const result = await db.prepare("INSERT INTO alerts(brand_id,reason,level,created_at) VALUES(?,?,?,?)").run(id, reason, "high", new Date().toISOString());
  const b = await brand(id);
  if (!b.email && !b.telegram) return;
  const child = spawn(process.env.PYTHON_BIN || "python", ["python/notify.py"], {
    env: {
      ...process.env,
      PYTHONIOENCODING: "utf-8"
    },
    stdio: ["pipe", "pipe", "ignore"]
  });
  let output = "";
  child.stdout.on("data", x => output = (output + x).slice(-1000));
  child.stdin.on("error", () => { });
  child.on("error", async () => await db.prepare("UPDATE alerts SET delivery=? WHERE id=?").run("Không khởi động được dịch vụ thông báo", result.lastInsertRowid));
  child.on("close", async () => await db.prepare("UPDATE alerts SET delivery=? WHERE id=?").run(output.trim() || "Gửi thông báo thất bại", result.lastInsertRowid));
  child.stdin.end(JSON.stringify({
    email: b.email,
    telegram: b.telegram,
    message: `${b.name}: ${reason}`
  }));
}
async function evaluate(id) {
  const since = new Date(Date.now() - 3600000).toISOString();
  const rows = await all("SELECT c.sentiment FROM comments c JOIN posts p ON c.post_id=p.id WHERE p.brand_id=? AND p.source=? AND c.created_at>=?", id, "live", since);
  const r = crisis(rows, (await brand(id)).threshold);
  if (r.triggered) await raiseAlert(id, `${r.ratio.toFixed(1)}% bình luận tiêu cực trong 1 giờ (${r.negative}/${r.total})`);
}
const now = () => new Date().toISOString();
const staffById = async value => {
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? await db.prepare('SELECT * FROM staff WHERE id=? AND active=TRUE').get(id) : null;
};
async function actorFor(req) {
  const actor = await staffById(req.user?.staff_id);
  if (actor) return actor;
  const error = Error('Cần phiên nhân sự hợp lệ'); error.status = 401; throw error;
}
function requireRole(actor, roles) {
  if (!actor || !roles.includes(actor.role)) { const error = Error('Vai trò hiện tại không có quyền thực hiện thao tác này'); error.status = 403; throw error; }
}
async function audit(ticketId, action, detail = '', actor = 'Hệ thống') {
  await db.prepare('INSERT INTO ticket_actions(ticket_id,actor,action,detail,created_at) VALUES(?,?,?,?,?)').run(ticketId, actor, action, detail, now());
}
async function leastBusyAssignee(queue) {
  return await db.prepare(`SELECT s.* FROM staff s
    LEFT JOIN tickets t ON t.assignee_id=s.id AND t.status IN ('open','review_edit','approved','published')
    WHERE s.role=? AND s.active=TRUE GROUP BY s.id ORDER BY COUNT(t.id),s.id LIMIT 1`).get(queue);
}
async function createTicket({ brandId, postId, commentId, score, commentText, reengaged = false }) {
  const severity = severityForRisk(score);
  if (severity.level === 'low') return null;
  const existing = await db.prepare('SELECT * FROM tickets WHERE post_id=? AND comment_id=? ORDER BY id DESC LIMIT 1').get(postId, String(commentId));
  if (existing) {
    if (reengaged && existing.status === 'closed') {
      const dueAt = new Date(Date.now() + severity.sla_minutes * 60000).toISOString();
      await db.transaction(async () => {
        // Preserve content and publication evidence, but retire approvals from
        // the previous cycle so they cannot authorize another closure.
        await db.prepare("UPDATE ticket_responses SET status=CASE WHEN status='published' THEN 'archived_published' ELSE 'archived_approved' END WHERE ticket_id=? AND status IN ('approved','published')").run(existing.id);
        await db.prepare("UPDATE tickets SET status='open',risk_score=?,severity=?,queue=?,due_at=?,accepted_at=NULL,resolved_at=NULL,escalated_at=NULL WHERE id=?").run(score, severity.level, severity.queue, dueAt, existing.id);
        await audit(existing.id, 'reopened', `Tái bùng phát tương tác; điểm rủi ro mới ${score}/100`);
      });
      await raiseAlert(brandId, `TÁI BÙNG PHÁT · Ticket #${existing.id} được mở lại, rủi ro ${score}/100`, { force: true });
    }
    return existing;
  }
  const assignee = await leastBusyAssignee(severity.queue);
  const createdAt = now(), dueAt = new Date(Date.now() + severity.sla_minutes * 60000).toISOString();
  const result = await db.prepare('INSERT INTO tickets(brand_id,post_id,comment_id,risk_score,severity,queue,status,assignee_id,created_at,due_at,resolution_note) VALUES(?,?,?,?,?,?,?,?,?,?,?)')
    .run(brandId, postId, String(commentId), score, severity.level, severity.queue, 'open', assignee?.id || null, createdAt, dueAt, '');
  await audit(result.lastInsertRowid, 'created', `Điểm rủi ro ${score}/100. ${commentText.slice(0, 300)}`);
  if (assignee) await audit(result.lastInsertRowid, 'assigned', `Tự động phân công cho ${assignee.name}`);
  await raiseAlert(brandId, `Ticket ${severity.level === 'critical' ? 'khủng hoảng PR' : 'CSKH'} #${result.lastInsertRowid}: rủi ro ${score}/100${assignee ? `, giao ${assignee.name}` : ', chưa có người nhận'}`);
  return { id: result.lastInsertRowid };
}
function defaultDrafts(brandName, subject) {
  return [
    `Chào bạn, ${brandName} rất tiếc vì trải nghiệm chưa như mong đợi liên quan đến “${subject.slice(0, 110)}”. Chúng mình muốn hỗ trợ bạn sớm nhất có thể—bạn vui lòng gửi thêm thông tin qua inbox để đội ngũ kiểm tra và đưa ra phương án xử lý phù hợp nhé.`,
    `Cảm ơn bạn đã chia sẻ thẳng thắn. ${brandName} hiểu sự bất tiện này và xin lỗi bạn. Để bảo vệ thông tin cá nhân, mời bạn nhắn tin riêng kèm chi tiết để chúng mình ưu tiên hỗ trợ.`,
    `Chào bạn, ${brandName} đã ghi nhận phản ánh và đang xác minh với bộ phận liên quan. Chúng mình sẽ phản hồi lại ngay khi có thông tin chính xác. Cảm ơn bạn đã kiên nhẫn.`
  ];
}
async function aiDrafts(ticket) {
  const subject = [ticket.alert_reason, ticket.comment_text || ticket.caption, ticket.resolution_note].filter(Boolean).join('\n') || 'phản ánh của khách hàng';
  const fallback = defaultDrafts(ticket.name, subject);
  if (!process.env.OPENAI_API_KEY) return { drafts: fallback, provider: 'template' };
  const prompt = `Bạn là trợ lý chăm sóc khủng hoảng thương hiệu. Hãy tạo CHÍNH XÁC JSON array gồm 3 câu trả lời tiếng Việt ngắn, không bịa thông tin: A lịch sự có giải pháp, B thấu hiểu mời inbox riêng, C thông báo đang xác minh. Tone: chân thành, lịch sự, xin lỗi trước. Thương hiệu: ${ticket.name}. Nội dung phản ánh: ${subject.slice(0, 2000)}.`;
  try {
    const response = await fetch('https://api.openai.com/v1/responses', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${process.env.OPENAI_API_KEY}` }, body: JSON.stringify({ model: process.env.OPENAI_MODEL || 'gpt-5-mini', input: prompt, max_output_tokens: 900 }), signal: AbortSignal.timeout(20000) });
    if (!response.ok) throw new Error(`OpenAI ${response.status}`);
    const body = await response.json();
    const text = body.output_text || body.output?.flatMap(item => item.content || []).find(item => item.type === 'output_text')?.text;
    const drafts = JSON.parse(String(text).replace(/^```json\s*|\s*```$/g, ''));
    if (!Array.isArray(drafts) || drafts.length !== 3 || drafts.some(x => typeof x !== 'string' || x.length > 2000)) throw new Error('Đầu ra AI không đúng định dạng');
    return { drafts, provider: 'openai' };
  } catch (error) {
    console.error('AI draft fallback:', error.message);
    return { drafts: fallback, provider: 'template_fallback' };
  }
}
async function escalateOverdueTickets() {
  const rows = await all("SELECT t.*,b.name AS brand_name FROM tickets t JOIN brands b ON b.id=t.brand_id WHERE t.status IN ('open','review_edit','approved','published') AND t.escalated_at IS NULL AND t.due_at<?", now());
  for (const ticket of rows) {
    if (ticket.assignee_id && !(await db.prepare('SELECT active FROM staff WHERE id=?').get(ticket.assignee_id))?.active) continue;
    const nextRole = 'admin';
    const manager = await leastBusyAssignee(nextRole);
    await db.prepare('UPDATE tickets SET escalated_at=?,assignee_id=?,queue=? WHERE id=?').run(now(), manager?.id || ticket.assignee_id, nextRole, ticket.id);
    await audit(ticket.id, 'escalated', `Quá SLA; chuyển cấp tới ${manager?.name || 'quản trị viên'}`);
    await raiseAlert(ticket.brand_id, `SLA QUÁ HẠN · Ticket #${ticket.id} (${ticket.brand_name}) chưa được xử lý trước ${ticket.due_at}`, { force: true });
  }
}
app.get('/api/tickets', async (req, res) => {
  const brandId = Number(req.query.brand || 1);
  if (!(await brand(brandId))) return res.sendStatus(404);
  await escalateOverdueTickets();
  const rows = await all(`SELECT t.*,s.name AS assignee_name,p.caption,p.video_url,c.text AS comment_text,c.author AS comment_author,c.like_count
    FROM tickets t LEFT JOIN staff s ON s.id=t.assignee_id LEFT JOIN posts p ON p.id=t.post_id
    LEFT JOIN comments c ON c.post_id=t.post_id AND c.id=t.comment_id WHERE t.brand_id=? ORDER BY CASE WHEN t.escalated_at IS NOT NULL THEN 0 ELSE 1 END,t.created_at DESC`, brandId);
  for (const ticket of rows) ticket.caption = ticket.caption || ticket.resolution_note;
  res.json(req.user.role === 'admin' ? rows : rows.filter(t => req.user.staff_id && String(t.assignee_id) === String(req.user.staff_id)));
});
app.get('/api/tickets/:id', async (req, res) => {
  const ticket = await db.prepare(`SELECT t.*,s.name AS assignee_name,p.caption,p.video_url,c.text AS comment_text,c.author AS comment_author,c.like_count
    FROM tickets t LEFT JOIN staff s ON s.id=t.assignee_id LEFT JOIN posts p ON p.id=t.post_id LEFT JOIN comments c ON c.post_id=t.post_id AND c.id=t.comment_id WHERE t.id=?`).get(Number(req.params.id));
  if (!ticket) return res.sendStatus(404);
  ticket.caption = ticket.caption || ticket.resolution_note;
  if (ticket.alert_id) ticket.alert_reason = (await db.prepare('SELECT reason FROM alerts WHERE id=?').get(ticket.alert_id))?.reason;
  ticket.actions = await all('SELECT * FROM ticket_actions WHERE ticket_id=? ORDER BY created_at', ticket.id);
  ticket.responses = await all('SELECT * FROM ticket_responses WHERE ticket_id=? ORDER BY id DESC', ticket.id);
  res.json(ticket);
});
app.post('/api/tickets/:id/view', async (req, res) => {
  const ticket = await db.prepare('SELECT id FROM tickets WHERE id=?').get(Number(req.params.id));
  if (!ticket) return res.sendStatus(404);
  await audit(ticket.id, 'viewed', 'Nhân viên mở chi tiết ticket', typeof req.body?.actor === 'string' ? req.body.actor.slice(0, 100) : 'Nhân viên');
  res.json({ ok: true });
});
app.post('/api/tickets/:id/ai-drafts', async (req, res) => {
  const ticket = await db.prepare(`SELECT t.*,b.name,p.caption,c.text AS comment_text FROM tickets t JOIN brands b ON b.id=t.brand_id LEFT JOIN posts p ON p.id=t.post_id LEFT JOIN comments c ON c.post_id=t.post_id AND c.id=t.comment_id WHERE t.id=?`).get(Number(req.params.id));
  if (!ticket) return res.sendStatus(404);
  if (ticket.alert_id) ticket.alert_reason = (await db.prepare('SELECT reason FROM alerts WHERE id=?').get(ticket.alert_id))?.reason;
  const result = await aiDrafts(ticket);
  await audit(ticket.id, 'ai_drafts_generated', `Đã tạo 3 phương án phản hồi (${result.provider}); cần nhân sự duyệt trước khi gửi`);
  res.json({ ...result, disclaimer: 'Bản nháp do trợ lý tạo; cần được nhân sự kiểm tra và duyệt trước khi phản hồi.' });
});
app.get('/api/staff', async (req, res) => res.json(await all('SELECT id,name,role,active FROM staff WHERE active=TRUE ORDER BY role,name')));
app.post('/api/tickets/:id/responses', async (req, res) => {
  const ticket = await db.prepare('SELECT * FROM tickets WHERE id=?').get(Number(req.params.id));
  const { content } = req.body;
  if (!ticket) return res.sendStatus(404);
  try {
    const actor = await actorFor(req);
    requireRole(actor, ['cskh', 'admin']);
    if (actor.role === 'cskh' && (!req.body.reviewed || content !== ticket.employee_draft || !ticket.draft_reviewed)) return res.status(400).json({ error: 'Hãy lưu và duyệt bản nháp trước khi gửi admin.' });
    if (ticket.status === 'review_edit') return res.status(409).json({ error: 'Ticket đã gửi và đang chờ admin duyệt.' });
    if (ticket.status === 'closed') return res.status(409).json({ error: 'Ticket đã hoàn tất, không thể gửi thêm phản hồi.' });
    if (ticket.assignee_id && ticket.assignee_id !== actor.id && actor.role !== 'admin') throw Object.assign(Error('Chỉ người được phân công mới có thể soạn phản hồi'), { status: 403 });
    if (typeof content !== 'string' || !content.trim() || content.length > 5000) return res.status(400).json({ error: 'Nội dung phản hồi không hợp lệ' });
    const result = await db.prepare('INSERT INTO ticket_responses(ticket_id,content,status,approved_by,approved_at) VALUES(?,?,?,?,?)').run(ticket.id, content.trim(), 'pending_approval', actor.name, now());
    await db.prepare("UPDATE tickets SET status='review_edit',accepted_at=? WHERE id=?").run(ticket.accepted_at || now(), ticket.id);
    await audit(ticket.id, 'response_submitted', 'Đã gửi phản hồi chờ Admin duyệt', actor.name);
    res.status(201).json({ id: result.lastInsertRowid, status: 'pending_approval' });
  } catch (e) { res.status(e.status || 403).json({ error: e.message }); }
});
app.patch('/api/tickets/:id/responses/:responseId/approve', async (req, res) => {
  const response = await db.prepare('SELECT * FROM ticket_responses WHERE id=? AND ticket_id=?').get(Number(req.params.responseId), Number(req.params.id));
  if (!response) return res.sendStatus(404);
  try {
    const actor = await actorFor(req); requireRole(actor, ['cskh', 'admin']);
    if (response.status !== 'pending_approval') return res.status(409).json({ error: 'Phản hồi không ở trạng thái chờ duyệt' });
    await db.prepare("UPDATE ticket_responses SET status='approved',approved_by=?,approved_at=? WHERE id=?").run(actor.name, now(), response.id);
    await db.prepare("UPDATE tickets SET status='approved' WHERE id=?").run(Number(req.params.id));
    await audit(Number(req.params.id), 'response_approved', 'Admin đã duyệt nội dung phản hồi', actor.name); res.json({ ok: true });
  } catch (e) { res.status(e.status || 403).json({ error: e.message }); }
});
app.post('/api/tickets/:id/responses/:responseId/publish', async (req, res) => {
  const ticket = await db.prepare('SELECT * FROM tickets WHERE id=?').get(Number(req.params.id));
  const response = await db.prepare('SELECT * FROM ticket_responses WHERE id=? AND ticket_id=?').get(Number(req.params.responseId), Number(req.params.id));
  const { mode = 'manual', published_url = '' } = req.body;
  if (!ticket || !response) return res.sendStatus(404);
  if (!['approved', 'published'].includes(response.status)) return res.status(409).json({ error: 'Phản hồi thuộc vòng xử lý cũ. Hãy duyệt phản hồi mới trước khi phát hành.' });
  if (!['manual', 'api'].includes(mode) || typeof published_url !== 'string' || published_url.length > 1000) return res.status(400).json({ error: 'Dữ liệu phát hành không hợp lệ' });
    let actor; try { actor = await actorFor(req); requireRole(actor, ['cskh', 'admin']); } catch (e) { return res.status(e.status || 403).json({ error: e.message }); }
  if (mode === 'manual' && published_url && !/^https:\/\//.test(published_url)) return res.status(400).json({ error: 'Link minh chứng phải dùng HTTPS' });
  if (mode === 'api') {
    if (!process.env.PUBLISH_WEBHOOK_URL) return res.status(409).json({ error: 'Chưa cấu hình PUBLISH_WEBHOOK_URL cho chế độ API' });
    const outgoing = await fetch(process.env.PUBLISH_WEBHOOK_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ticket_id: ticket.id, post_url: published_url || null, content: response.content }), signal: AbortSignal.timeout(15000) });
    if (!outgoing.ok) return res.status(502).json({ error: 'Kênh phát hành không phản hồi thành công' });
  }
  await db.prepare('UPDATE ticket_responses SET status=?,published_at=?,publish_mode=?,published_url=? WHERE id=?').run('published', now(), mode, published_url || null, response.id);
  await db.prepare("UPDATE tickets SET status='published',resolved_at=NULL WHERE id=?").run(ticket.id);
  await audit(ticket.id, 'response_published', mode === 'api' ? 'Đã gửi phản hồi qua API' : `Đã ghi nhận phát hành thủ công${published_url ? `: ${published_url}` : ''}`, actor.name);
  res.json({ ok: true });
});
app.patch('/api/tickets/:id', async (req, res) => {
  const ticket = await db.prepare('SELECT * FROM tickets WHERE id=?').get(Number(req.params.id));
  if (!ticket) return res.sendStatus(404);
  const { status, note = '' } = req.body;
  if (!['open', 'review_edit', 'approved', 'published', 'closed'].includes(status) || typeof note !== 'string' || note.length > 5000) return res.status(400).json({ error: 'Dữ liệu cập nhật ticket không hợp lệ' });
  let actor; try { actor = await actorFor(req); } catch (e) { return res.status(e.status || 401).json({ error: e.message }); }
  const transitions = { open: ['review_edit'], review_edit: ['approved'], approved: ['published'], published: ['closed'], closed: [] };
  if (!(transitions[ticket.status] || []).includes(status)) return res.status(409).json({ error: `Không thể chuyển từ ${ticket.status} sang ${status}` });
  if (status === 'closed') requireRole(actor, ['cskh', 'admin']);
  else if (ticket.assignee_id && ticket.assignee_id !== actor.id && actor.role !== 'admin') return res.status(403).json({ error: 'Chỉ người được phân công hoặc quản lý được cập nhật ticket' });
  if (status === 'closed' && !(await db.prepare("SELECT id FROM ticket_responses WHERE ticket_id=? AND status='published'").get(ticket.id))) return res.status(409).json({ error: 'Cần phát hành phản hồi trước khi đóng ticket' });
  const acceptedAt = ticket.accepted_at || now();
  const resolvedAt = status === 'closed' ? now() : null;
  await db.prepare('UPDATE tickets SET status=?,accepted_at=?,resolved_at=?,resolution_note=? WHERE id=?').run(status, acceptedAt, resolvedAt, note, ticket.id);
  await audit(ticket.id, status, note || `Chuyển trạng thái ${status}`, actor.name);
  res.json({ ok: true });
});
app.get('/api/analytics/sla', async (req, res) => {
  const brandId = Number(req.query.brand || 1);
  const tickets = await all('SELECT * FROM tickets WHERE brand_id=?', brandId);
  const resolved = tickets.filter(t => t.resolved_at);
  const onTime = resolved.filter(t => Date.parse(t.resolved_at) <= Date.parse(t.due_at)).length;
  const averageResolutionMinutes = resolved.length ? Math.round(resolved.reduce((sum, ticket) => sum + (Date.parse(ticket.resolved_at) - Date.parse(ticket.created_at)) / 60000, 0) / resolved.length * 10) / 10 : null;
  const open = tickets.filter(ticket => !ticket.resolved_at).length;
  const overdue = tickets.filter(ticket => !ticket.resolved_at && Date.parse(ticket.due_at) < Date.now()).length;
  const escalated = tickets.filter(ticket => ticket.escalated_at).length;
  const staffRows = await all(`SELECT s.id,s.name,s.role,COUNT(t.id) AS handled,SUM(CASE WHEN t.resolved_at IS NOT NULL AND t.resolved_at<=t.due_at THEN 1 ELSE 0 END) AS on_time FROM staff s LEFT JOIN tickets t ON t.assignee_id=s.id AND t.brand_id=? GROUP BY s.id ORDER BY handled DESC`, brandId);
  const staff = staffRows.map(row => ({ ...row, handled: Number.isFinite(Number(row.handled)) ? Number(row.handled) : 0, on_time: Number.isFinite(Number(row.on_time)) ? Number(row.on_time) : 0 }));
  const heatmapMap = new Map();
  for (const ticket of tickets) { const d = new Date(ticket.created_at), key = `${d.getDay()}-${d.getHours()}`; heatmapMap.set(key, (heatmapMap.get(key) || 0) + 1); }
  const heatmap = [...heatmapMap].map(([key, total]) => { const [weekday, hour] = key.split('-').map(Number); return { weekday, hour, total }; });
  res.json({ total: tickets.length, resolved: resolved.length, open, overdue, escalated, average_resolution_minutes: averageResolutionMinutes, on_time_rate: resolved.length ? Math.round(onTime / resolved.length * 100) : 0, staff, heatmap });
});
app.get('/api/analytics/nlp', async (req, res) => {
  try {
    const { stdout } = await execFileAsync(process.env.PYTHON_BIN || 'python', ['python/evaluate_nlp.py'], { cwd: process.cwd(), timeout: 10000, maxBuffer: 200000 });
    res.json(JSON.parse(stdout));
  } catch (error) { res.status(500).json({ error: 'Không thể chạy đánh giá NLP: ' + error.message }); }
});
app.patch("/api/brands/:id/channels", async (req, res) => {
  const {
    email = "",
    telegram = ""
  } = req.body;
  if (!(await brand(req.params.id))) return res.sendStatus(404);
  if (typeof email !== "string" || email.length > 254 || email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || typeof telegram !== "string" || telegram && !/^-?\d{1,30}$/.test(telegram)) return res.status(400).json({
    error: "Email hoặc Telegram Chat ID không hợp lệ"
  });
  const current = await brand(req.params.id);
  if (!current) return res.sendStatus(404);
  await db.prepare("UPDATE brands SET email=?,telegram=? WHERE id=?").run(email, telegram, current.id);
  res.json({
    ok: true
  });
});
app.get("/api/health", async (req, res) => {
  let nlp = false;
  try {
    nlp = (await fetch(`${process.env.NLP_URL || "http://127.0.0.1:8001"}/health`, {
      signal: AbortSignal.timeout(1500)
    })).ok;
  } catch { }
  await db.prepare('SELECT 1').get();
  res.json({
    api: true,
    nlp,
    database: db.kind
  });
});
app.get("/api/brands", async (req, res) => res.json(await all(`SELECT b.*, f.days AS facebook_days,t.days AS tiktok_days FROM brands b LEFT JOIN brand_scan_windows f ON f.brand_id=b.id AND f.platform='facebook' LEFT JOIN brand_scan_windows t ON t.brand_id=b.id AND t.platform='tiktok'`)));
app.post("/api/brands", async (req, res) => {
  const {
    name,
    keywords,
    threshold = 40
  } = req.body;
  if (typeof name !== "string" || !name.trim() || name.length > 100 || typeof keywords !== "string" || !keywords.trim() || keywords.length > 500 || !Number.isFinite(threshold) || threshold < 1 || threshold > 100) return res.status(400).json({
    error: "Vui lòng kiểm tra tên, từ khóa và ngưỡng 1–100%"
  });
  const r = await db.prepare("INSERT INTO brands(name,slug,keywords,threshold) VALUES(?,?,?,?)").run(name.trim(), await uniqueBrandSlug(name.trim()), keywords.trim(), threshold);
  res.status(201).json(await brand(r.lastInsertRowid));
});
app.patch("/api/brands/:id", async (req, res) => {
  const {
    threshold,
    keywords,
    facebook_page_id = ''
  } = req.body;
  const current = await brand(req.params.id);
  if (!current) return res.sendStatus(404);
  if (!Number.isFinite(threshold) || threshold < 1 || threshold > 100 || typeof keywords !== "string" || !keywords.trim() || keywords.length > 500 || !validateFacebookPageId(facebook_page_id)) return res.status(400).json({
    error: "Cấu hình không hợp lệ"
  });
  await db.prepare("UPDATE brands SET threshold=?,keywords=?,facebook_page_id=? WHERE id=?").run(threshold, keywords, facebook_page_id, current.id);
  res.json({
    ok: true
  });
});
app.get('/api/reports/daily', async (req, res) => {
  if (req.user?.role !== 'admin') return res.status(403).json({ error: 'Chỉ quản trị viên được xuất báo cáo.' });
  const { date, source } = req.query;
  const start = new Date(date + 'T00:00:00+07:00');
  if (!Number.isFinite(start.getTime()) || start.toLocaleDateString('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' }) !== date ||
      !['live', 'facebook', 'demo'].includes(source)) {
    return res.status(400).json({ error: 'Ngày hoặc nguồn báo cáo không hợp lệ.' });
  }
  const selected = await brand(Number(req.query.brand));
  if (!selected) return res.status(404).json({ error: 'Không tìm thấy thương hiệu.' });
  const end = new Date(start.getTime() + 86400000);
  const params = [selected.id, start.toISOString(), end.toISOString(), source === 'demo' ? 'demo' : 'live'];
  let sql = 'SELECT created_at, caption, author, views, sentiment, video_url FROM posts WHERE brand_id=? AND created_at>=? AND created_at<? AND source=?';
  if (source !== 'demo') {
    sql += " AND COALESCE(platform,'tiktok')=?";
    params.push(source === 'facebook' ? 'facebook' : 'tiktok');
  }
  const posts = await all(sql + ' ORDER BY created_at, id', ...params);
  res.json({ brand: selected.name, posts });
});
app.get("/api/dashboard", async (req, res) => {
  const id = Number(req.query.brand || 1);
  if (!(await brand(id))) return res.status(404).json({
    error: "Không tìm thấy thương hiệu"
  });
  const days = [1, 7, 30].includes(Number(req.query.days)) ? Number(req.query.days) : 7;
  const since = new Date(Date.now() - days * 86400000).toISOString();
  const source = req.query.source === 'demo' ? 'demo' : 'live';
  const platform = ['facebook', 'tiktok'].includes(req.query.platform) ? req.query.platform : null;
  const platformClause = source === 'demo' || !platform ? '' : " AND COALESCE(platform,'tiktok')=?";
  if (req.query.scan === 'latest' && platform && source === 'live') {
    const [scan] = await all(`SELECT j.* FROM jobs j LEFT JOIN crawl_data_runs r ON r.job_id=j.id
      WHERE j.brand_id=? AND j.finished_at IS NOT NULL AND j.status<>'failed' AND r.deleted_at IS NULL
      AND (CASE WHEN CAST(j.report AS TEXT) LIKE '%facebook_page%' THEN 'facebook' ELSE 'tiktok' END)=?
      ORDER BY j.finished_at DESC,j.id DESC LIMIT 1`, id, platform);
    const posts = scan ? await all(`SELECT p.* FROM posts p JOIN crawl_post_sources s ON s.post_id=p.id
      WHERE s.job_id=? AND p.brand_id=? AND p.source='live' AND COALESCE(p.platform,'tiktok')=? ORDER BY p.created_at DESC`, scan.id,id,platform) : [];
    const alerts = scan ? await all('SELECT * FROM alerts WHERE brand_id=? AND created_at>=? AND created_at<=? ORDER BY created_at DESC', id,scan.created_at,scan.finished_at) : [];
    const active = await all("SELECT * FROM jobs WHERE brand_id=? AND status IN ('queued','running') ORDER BY id DESC", id);
    return res.json({source,platform,posts,alerts,comments:[],jobs:scan ? [...active,scan] : active});
  }
  res.json({
    source,
    platform,
    posts: await all(`SELECT * FROM posts WHERE brand_id=? AND created_at>=? AND source=?${platformClause} ORDER BY created_at DESC`, id, since, source, ...(platform ? [platform] : [])),
    comments: await all(`SELECT c.* FROM comments c JOIN posts p ON p.id=c.post_id WHERE p.brand_id=? AND p.created_at>=? AND p.source=?${platformClause}`, id, since, source, ...(platform ? [platform] : [])),
    alerts: await all("SELECT * FROM alerts WHERE brand_id=? ORDER BY created_at DESC", id),
    jobs: await all("SELECT * FROM jobs WHERE brand_id=? ORDER BY id DESC LIMIT 8", id)
  });
});
app.patch("/api/alerts/:id", async (req, res) => {
  await db.prepare("UPDATE alerts SET status='resolved' WHERE id=?").run(Number(req.params.id));
  res.json({
    ok: true
  });
});
app.post("/api/ingest", async (req, res) => {
  try {
    await crawlData.exclusive(async () => {
      if (process.env.INGEST_TOKEN && req.headers.authorization !== `Bearer ${process.env.INGEST_TOKEN}`) return res.sendStatus(401);
      const {
        brand_id,
        posts
      } = req.body;
      if (!(await brand(brand_id)) || !Array.isArray(posts) || posts.length > 30) throw new Error("Thương hiệu hoặc danh sách bài không hợp lệ");
      posts.forEach(validatePost);
      const jobId = await crawlData.validateIngest(req.body.job_id, brand_id);
      let saved = 0;
      for (const p of posts) {
        const previous = await db.prepare("SELECT * FROM posts WHERE brand_id=? AND video_id=?").get(brand_id, p.video_id);
        const comments = p.comments || [];
        const results = await analyze([p.caption, ...comments.map(c => c.text)]);
        let savedPostId;
        await db.transaction(async () => {
          const r = await db.prepare("INSERT INTO posts(video_id,brand_id,caption,author,views,likes,comment_count,video_url,sentiment,score,created_at,source,platform) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(video_id,brand_id) DO UPDATE SET views=COALESCE(excluded.views,posts.views),likes=COALESCE(excluded.likes,posts.likes),comment_count=COALESCE(excluded.comment_count,posts.comment_count),caption=excluded.caption,sentiment=excluded.sentiment,score=excluded.score,platform=excluded.platform RETURNING id").get(p.video_id, brand_id, p.caption, p.author || "", p.views ?? null, p.likes ?? null, p.comment_count ?? null, p.video_url, results[0].sentiment, results[0].score, new Date().toISOString(), "live", p.platform || 'tiktok');
          savedPostId = r.id;
          await crawlData.recordPost(jobId, r.id, Boolean(previous));
          const oldComments = await db.prepare('SELECT id,like_count FROM comments WHERE post_id=?').all(r.id);
          const existingComments = new Set(oldComments.map(c => String(c.id)));
          p._previousCommentLikes = Object.fromEntries(oldComments.map(c => [String(c.id), Number(c.like_count) || 0]));
          for (let i = 0; i < comments.length; i++) {
            const c = comments[i],
              a = results[i + 1];
            await db.prepare("INSERT INTO comments(id,post_id,text,author,sentiment,score,topic,toxicity_score,confidence,analysis_evidence,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id,post_id) DO UPDATE SET text=excluded.text,sentiment=excluded.sentiment,score=excluded.score,topic=excluded.topic,toxicity_score=excluded.toxicity_score,confidence=excluded.confidence,analysis_evidence=excluded.analysis_evidence").run(String(c.id), r.id, c.text, c.author || "", a.sentiment, a.score, a.topic || 'other', a.toxicity_score || 0, a.confidence || 0, JSON.stringify(a.evidence || {}), new Date().toISOString());
            await db.prepare('UPDATE comments SET author_nickname=?,parent_id=?,like_count=?,published_at=? WHERE id=? AND post_id=?').run(c.author_nickname || null, c.parent_id || null, c.like_count ?? null, c.published_at || null, String(c.id), r.id);
            await crawlData.recordComment(jobId, r.id, String(c.id), existingComments.has(String(c.id)));
            existingComments.add(String(c.id));
          }
          await db.prepare("UPDATE posts SET observed_at=? WHERE id=?").run(new Date().toISOString(), r.id);
          await db.prepare('UPDATE posts SET published_at=COALESCE(?,published_at),collection_method=COALESCE(?,collection_method),evidence_sha256=COALESCE(?,evidence_sha256) WHERE id=?').run(p.published_at || null, p.collection_method || null, p.evidence_sha256 || null, r.id);
          await db.prepare('UPDATE posts SET author_nickname=?,hashtags=?,shares=COALESCE(?,shares),saves=COALESCE(?,saves),comment_status=?,discovery_keyword=? WHERE id=?').run(p.author_nickname || null, JSON.stringify(p.hashtags || []), p.shares ?? null, p.saves ?? null, p.comment_status || null, p.discovery_keyword || null, r.id);
        });
        for (let i = 0; i < comments.length; i++) {
          const analysis = results[i + 1];
          const before = p._previousCommentLikes?.[String(comments[i].id)] || 0;
          const after = Number(comments[i].like_count) || 0;
          const elapsed = previous?.observed_at ? Date.now() - Date.parse(previous.observed_at) : Infinity;
          const velocity_score = elapsed > 0 && elapsed <= 3600000 ? Math.min(1, Math.max(0, after - before) / 50) : 0;
          const score = riskScore({ sentiment: analysis.sentiment, score: analysis.score, like_count: after, toxicity_score: analysis.toxicity_score, velocity_score, topic: analysis.topic });
          const reengaged = after >= Math.max(50, before * 2) && after - before >= 20;
          await createTicket({ brandId: brand_id, postId: savedPostId, commentId: comments[i].id, score, commentText: comments[i].text, reengaged });
        }
        saved++;
        if (viralSpike(previous, {
          ...p,
          sentiment: results[0].sentiment
        })) await raiseAlert(brand_id, `Bài ${p.video_id} tiêu cực: tương tác tăng ít nhất gấp đôi (+100 trở lên) giữa hai lần thu thập trong 1 giờ`);
      }
      await evaluate(brand_id);
      res.json({
        saved
      });
    });
  } catch (e) {
    res.status(400).json({
      error: e.message
    });
  }
});
app.post("/api/crawl", async (req, res) => {
  const b = await brand(req.body.brand_id);
  if (!b) return res.status(400).json({
    error: "Thương hiệu không hợp lệ"
  });
  const urls = req.body.urls || [];
  if (!Array.isArray(urls) || urls.length > 10 || urls.some(u => typeof u !== 'string' || !/^https:\/\/(www\.)?tiktok\.com\/@[A-Za-z0-9_.]+\/video\/\d{5,30}\/?(?:\?[^\s]*)?$/.test(u))) return res.status(400).json({
    error: 'Tối đa 10 link TikTok đầy đủ dạng https://www.tiktok.com/@tacgia/video/ID'
  });
  try {
    res.status(202).json({
      id: await crawlerJobs.start(b, urls)
    });
  } catch (e) {
    res.status(409).json({
      error: e.message
    });
  }
});
app.post('/api/facebook/crawl', async (req, res) => {
  const b = await brand(req.body.brand_id);
  if (!b) return res.status(400).json({ error: 'Thương hiệu không hợp lệ' });
  const days = await scanWindow(b.id,'facebook');
  try { res.status(202).json(await facebookCollector.collect(b, days)); }
  catch (error) { res.status(409).json({ error: error.message }); }
});
await db.prepare("UPDATE jobs SET status='failed',message='Tiến trình bị gián đoạn; vui lòng chạy lại' WHERE status='running'").run();
app.post("/api/demo", async (req, res) => {
  const b = await brand(req.body.brand_id);
  if (!b) return res.sendStatus(400);
  if (await db.prepare("SELECT id FROM posts WHERE brand_id=? AND source='demo'").get(b.id)) return res.json({
    ok: true
  });
  const captions = [`Trải nghiệm ${b.name} sau một tháng: có đáng để thử?`, `Thất vọng với dịch vụ của ${b.name}, cần một câu trả lời!`, `${b.name} lần này làm quá tốt, rất hài lòng ❤️`, `Mọi người đánh giá thế nào về ${b.name}?`, `Một góc nhìn khác về chất lượng ${b.name}`, `Mình đã thử ${b.name} và đây là kết quả`, `Chờ hỗ trợ từ ${b.name} quá lâu, thật bực mình`, `Điểm cộng cho đội ngũ ${b.name}, hỗ trợ nhiệt tình`];
  for (let i = 0; i < 42; i++) {
    const sentiment = [1, 6].includes(i % 8) ? "negative" : [2, 7].includes(i % 8) ? "positive" : "neutral";
    const time = new Date(Date.now() - i * 3.7 * 3600000).toISOString();
    const r = await db.prepare("INSERT INTO posts(video_id,brand_id,caption,author,views,likes,comment_count,video_url,sentiment,score,created_at,source) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)").run(`900000${b.id}${i.toString().padStart(4, "0")}`, b.id, captions[i % 8], ["minh.anh", "reviewcunglinh", "nguyenkhoa", "daily.chuyen"][i % 4], 12500 + i * 7919 % 180000, 450 + i * 337 % 12000, 8, "", sentiment, sentiment === "negative" ? 0.87 : 0.15, time, "demo");
    for (let j = 0; j < 8; j++) await db.prepare("INSERT INTO comments(id,post_id,text,author,sentiment,score,created_at) VALUES(?,?,?,?,?,?,?)").run(`demo-${i}-${j}`, r.lastInsertRowid, ["Rất hài lòng, chất lượng tốt", "Dịch vụ quá tệ, thất vọng", "Mình cũng đang tìm hiểu"][j % 3], "demo.user", j % 3 === 1 ? "negative" : j % 3 === 0 ? "positive" : "neutral", j % 3 === 1 ? 0.9 : 0.1, time);
  }
  res.json({
    ok: true
  });
});
app.use(express.static(fileURLToPath(new URL('../../frontend/dist/', import.meta.url))));
const frontendIndex = fileURLToPath(new URL('../../frontend/dist/index.html', import.meta.url));
app.get('/', (req, res) => res.sendFile(frontendIndex, (error) => {
  if (!error) return;
  res.type('html').send(`<!doctype html>
<html lang="vi"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Nhịp đập thương hiệu | Dịch vụ giám sát thương hiệu</title>
<meta name="description" content="Dịch vụ BrandPulse thu thập phản hồi công khai, phân tích cảm xúc tiếng Việt và điều phối xử lý cảnh báo thương hiệu.">
</head><body><main><h1>Nhịp đập thương hiệu</h1>
<p>BrandPulse hỗ trợ doanh nghiệp theo dõi phản hồi công khai trên TikTok và Facebook, phát hiện cảnh báo và phân công xử lý phản hồi.</p>
<a href="/api/health">Kiểm tra trạng thái dịch vụ BrandPulse</a>
</main></body></html>`);
}));
app.use((err, req, res, next) => res.status(500).json({
  error: "Không xử lý được yêu cầu"
}));
const httpServer = app.listen(Number(process.env.PORT || 3001), "0.0.0.0", () => console.log("BrandPulse API http://localhost:3001"));
const slaTimer = setInterval(() => { escalateOverdueTickets().catch(error => console.error('SLA escalation error:', error.message)); }, 60_000);
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => {
  crawlerJobs.stop();
  clearInterval(slaTimer);
  httpServer.close(async () => { await db.close(); process.exit(0); });
});
