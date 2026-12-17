import { randomBytes, scryptSync } from 'node:crypto';
import { createPostgresPool } from '../server/postgres.js';
const pool = createPostgresPool(process.env.NEON_DATABASE_URL || process.env.DATABASE_URL);
const client = await pool.connect();
try {
  await client.query('BEGIN');
  await client.query("ALTER TABLE auth_users ADD COLUMN IF NOT EXISTS role VARCHAR(20) NOT NULL DEFAULT 'cskh'");
  await client.query('ALTER TABLE auth_users ADD COLUMN IF NOT EXISTS staff_id BIGINT');
  const staff = (await client.query('SELECT id,name,role FROM staff FOR UPDATE')).rows;
  const admin = staff.find(s => s.role === 'admin');
  const linh = staff.find(s => s.name === 'Linh CSKH');
  if (!admin || !linh) throw Error('Không tìm thấy admin hoặc Linh CSKH');
  for (const person of staff.filter(s => ['An PR Manager','Minh CSKH'].includes(s.name))) {
    await client.query('UPDATE tickets SET assignee_id=$1 WHERE assignee_id=$2',[person.name === 'An PR Manager' ? admin.id : linh.id,person.id]);
    await client.query('DELETE FROM auth_sessions WHERE user_id IN (SELECT id FROM auth_users WHERE staff_id=$1)',[person.id]);
    await client.query("DELETE FROM auth_users WHERE staff_id=$1 AND role<>'admin'",[person.id]);
    await client.query('DELETE FROM staff WHERE id=$1',[person.id]);
  }
  const existing = await client.query("SELECT email FROM auth_users WHERE role='admin'");
  let credentials;
  if (!existing.rowCount) {
    const email = 'admin@brandpulse.local';
    const password = randomBytes(18).toString('base64url');
    const salt = randomBytes(16).toString('hex');
    const hash = `${salt}:${scryptSync(password,salt,64).toString('hex')}`;
    await client.query('INSERT INTO auth_users(id,name,email,password_hash,role,staff_id) VALUES($1,$2,$3,$4,$5,$6)',[randomBytes(16).toString('hex'),admin.name,email,hash,'admin',admin.id]);
    credentials = {email,password};
  }
  await client.query(`CREATE OR REPLACE FUNCTION protect_admin_account() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF TG_OP = 'TRUNCATE' THEN RAISE EXCEPTION 'Không được xoá tài khoản admin'; END IF;
      IF OLD.role = 'admin' THEN
        IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Không được xoá tài khoản admin'; END IF;
        IF NEW.role IS DISTINCT FROM OLD.role OR NEW.id IS DISTINCT FROM OLD.id THEN RAISE EXCEPTION 'Không được thay đổi định danh hoặc hạ quyền admin'; END IF;
        IF TG_TABLE_NAME = 'staff' AND (to_jsonb(NEW)->>'active')::boolean IS NOT TRUE THEN RAISE EXCEPTION 'Không được vô hiệu hoá admin'; END IF;
        IF TG_TABLE_NAME = 'auth_users' AND (to_jsonb(NEW)->>'staff_id') IS DISTINCT FROM (to_jsonb(OLD)->>'staff_id') THEN RAISE EXCEPTION 'Không được thay đổi liên kết admin'; END IF;
      END IF;
      IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
      RETURN NEW;
    END $$`);
  for (const table of ['staff','auth_users']) {
    await client.query(`DROP TRIGGER IF EXISTS protect_admin_row ON ${table}`);
    await client.query(`CREATE TRIGGER protect_admin_row BEFORE DELETE OR UPDATE ON ${table} FOR EACH ROW EXECUTE FUNCTION protect_admin_account()`);
    await client.query(`DROP TRIGGER IF EXISTS protect_admin_truncate ON ${table}`);
    await client.query(`CREATE TRIGGER protect_admin_truncate BEFORE TRUNCATE ON ${table} FOR EACH STATEMENT EXECUTE FUNCTION protect_admin_account()`);
  }
  await client.query('COMMIT');
  console.log(JSON.stringify({staff:(await client.query('SELECT id,name,role FROM staff ORDER BY id')).rows,credentials:credentials || {email:existing.rows[0].email,password:'unchanged'}}));
} catch(error) { await client.query('ROLLBACK'); throw error; }
finally { client.release(); await pool.end(); }
