import React,{useEffect,useState} from 'react';
import {Bell} from 'lucide-react';
export default function AdminInbox({api,onOpen,open,onCountChange}) {
  const [items,setItems]=useState([]),[error,setError]=useState('');
  useEffect(()=>{let live=true;const load=()=>api('/admin/inbox').then(rows=>{if(live){setItems(rows);onCountChange?.(rows.length);setError('');}}).catch(e=>live&&setError(e.message));load();const timer=setInterval(load,15000);return()=>{live=false;clearInterval(timer);};},[api,onCountChange]);
  if (!open) return null;
  return <div className="admin-inbox-popover" role="dialog" aria-label="Thông báo nhân viên gửi duyệt"><div className="card-heading"><div><h2><Bell size={18}/> Nhân viên gửi duyệt <span className="count-badge">{items.length}</span></h2><p>Phản hồi đang chờ admin duyệt</p></div></div>{error&&<p role="status">{error}</p>}{!items.length&&!error&&<p className="muted">Chưa có phản hồi đang chờ duyệt.</p>}{items.map(item=><article key={item.id} className="employee-ticket"><b>{item.sender} · {item.brand_name} · Ticket #{item.ticket_id}</b><p>{item.content}</p><small>{new Date(item.sent_at).toLocaleString('vi-VN')}</small><div><button className="button outline" onClick={()=>onOpen(item)}>Mở ticket để duyệt</button></div></article>)}</div>;
}
