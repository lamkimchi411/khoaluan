import React, { useState } from 'react';
import { ArrowLeft, ArrowRight, Activity, Radio, Sparkles, ShieldCheck, Eye, EyeOff, Mail, LockKeyhole, UserRound } from 'lucide-react';
import './auth.css';

export default function AuthPage({ register, logo, onLogin }) {
  const [busy, setBusy] = useState(false);
  const [visible, setVisible] = useState(false);
  const [message, setMessage] = useState('');
  const submit = async event => {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    if (register && !String(values.get('name')).trim()) {
      setMessage('Vui lòng nhập họ và tên của bạn.'); return;
    }
    if (register && values.get('password') !== values.get('confirm')) {
      setMessage('Mật khẩu xác nhận chưa khớp. Vui lòng kiểm tra lại.'); return;
    }
    setBusy(true);
    try {
      const response = await fetch(`${(import.meta.env.VITE_API_URL || '').replace(/\/$/, '')}/api/auth/${register ? 'register' : 'login'}`, {method:'POST',credentials:'include',headers:{'Content-Type':'application/json'},body:JSON.stringify(Object.fromEntries(values))});
      const result = await response.json();
      if (!response.ok) throw Error(result.error || 'Không thể xác thực tài khoản.');
      if (register) { setMessage('Tạo tài khoản thành công. Bạn có thể đăng nhập ngay.'); event.target.reset(); }
      else onLogin(result.user);
    } catch(error) { setMessage(error.message); }
    finally { setBusy(false); }
  };
  return <div className="auth-page">
    <header className="auth-header"><a href="#" aria-label="Nhịp Đập Thương Hiệu — Trang chủ">{logo}</a><a className="auth-back" href="#"><ArrowLeft size={16}/> Về trang chủ</a></header>
    <main className="auth-layout">
      <section className="auth-story">
        <span className="auth-eyebrow"><span/> LẮNG NGHE ĐỂ THẤU HIỂU</span>
        <h1>Mỗi cuộc trò chuyện.<br/>Một <em>nhịp đập</em><br/>thương hiệu.</h1>
        <p>Kết nối với những điều khách hàng đang nói. Biến tín hiệu thành sự thấu hiểu và hành động đúng lúc.</p>
        <div className="auth-pulse" aria-hidden="true"><div className="auth-pulse-orbit"/><div className="auth-pulse-core"><Activity size={52}/></div><svg viewBox="0 0 500 100"><path d="M0 55H100L125 35L150 72L180 15L210 85L240 45L265 55H500"/></svg><span className="auth-float auth-float-one"><Radio size={18}/> Lắng nghe</span><span className="auth-float auth-float-two"><Sparkles size={18}/> Thấu hiểu</span></div>
        <div className="auth-story-footer"><ShieldCheck size={20}/><span>Theo dõi dữ liệu công khai<br/><strong>Chủ động trước mọi tín hiệu thương hiệu.</strong></span></div>
      </section>
      <section className="auth-form-panel" aria-labelledby="auth-title">
        <div className="auth-form-heading"><span className="auth-step">KHÔNG GIAN THƯƠNG HIỆU CỦA BẠN</span><h2 id="auth-title">{register ? 'Bắt đầu hành trình mới' : 'Chào mừng trở lại'}</h2><p>{register ? 'Tạo tài khoản để cùng lắng nghe và thấu hiểu khách hàng.' : 'Đăng nhập để tiếp tục theo dõi nhịp đập thương hiệu.'}</p></div>
        <form onSubmit={submit} onChange={() => setMessage('')}>
          {register && <label htmlFor="auth-name">Họ và tên<div className="auth-input"><UserRound size={18}/><input id="auth-name" name="name" autoComplete="name" placeholder="Nguyễn Minh Anh" required maxLength={100}/></div></label>}
          <label htmlFor="auth-email">Email<div className="auth-input"><Mail size={18}/><input id="auth-email" name="email" type="email" autoComplete="email" placeholder="ban@congty.com" required maxLength={254}/></div></label>
          <label htmlFor="auth-password">Mật khẩu<div className="auth-input"><LockKeyhole size={18}/><input id="auth-password" name="password" type={visible ? 'text' : 'password'} autoComplete={register ? 'new-password' : 'current-password'} placeholder={register ? 'Tối thiểu 8 ký tự' : 'Nhập mật khẩu của bạn'} minLength={register ? 8 : undefined} required aria-describedby={register ? 'password-hint' : undefined}/><button type="button" onClick={() => setVisible(!visible)} aria-label={visible ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'} aria-pressed={visible}>{visible ? <EyeOff size={18}/> : <Eye size={18}/>}</button></div></label>
          {register && <><small id="password-hint" className="auth-hint">Sử dụng ít nhất 8 ký tự cho mật khẩu của bạn.</small><label htmlFor="auth-confirm">Xác nhận mật khẩu<div className="auth-input"><LockKeyhole size={18}/><input id="auth-confirm" name="confirm" type={visible ? 'text' : 'password'} autoComplete="new-password" placeholder="Nhập lại mật khẩu" required/></div></label></>}
          {message && <div className="auth-message" role="status">{message}</div>}
          <button className="auth-submit" type="submit" disabled={busy}>{busy ? 'Đang xử lý…' : register ? 'Tạo tài khoản' : 'Đăng nhập'}<ArrowRight size={18}/></button>
        </form>
        <p className="auth-switch">{register ? 'Bạn đã có tài khoản?' : 'Bạn chưa có tài khoản?'} <a href={register ? '#/login' : '#/register'}>{register ? 'Đăng nhập' : 'Đăng ký ngay'} <ArrowRight size={14}/></a></p>
        <div className="auth-form-note"><Activity size={16}/><span>Lắng nghe. Thấu hiểu. Dẫn đầu.</span></div>
      </section>
    </main>
    <footer className="auth-footer">Nhịp Đập Thương Hiệu <span>Nền tảng lắng nghe mạng xã hội</span></footer>
  </div>;
}
