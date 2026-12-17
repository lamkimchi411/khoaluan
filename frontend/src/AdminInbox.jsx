import React,{useEffect,useState} from 'react';
import {Bell} from 'lucide-react';
export default function AdminInbox({api,onOpen}) {
  const [items,setItems]=useState([]),[error,setError]=useState('');
  useEffect(()=>{let live=true;const load=()=>api('/admin/inbox').then(rows=>{if(live){setItems(rows);setError('');}}).catch(e=>live&&setError(e.message));load();const timer=setInterval(load,15000);return()=>{live=false;clearInterval(timer);};},[]);
  return <section className="card padded" aria-label="Thông báo riêng cho admin"><div className="card-heading"><div><h2><Bell size={20}/> Nhân viên gửi duyệt <span className="count-badge">{items.length}</span></h2><p>Tự đồng bộ mỗi 15 giây. Chỉ admin được xem hộp thông báo này.</p></div></div>{error&&<p role="status">{error}</p>}{!items.length&&!error&&<p className="muted">Chưa có phản hồi đang chờ duyệt.</p>}{items.map(item=><article key={item.id} className="employee-ticket"><b>{item.sender} · {item.brand_name} · Ticket #{item.ticket_id}</b><p>Cảnh báo #{item.alert_id||'—'}: {item.alert_reason||'Ticket từ hệ thống'}</p><p>{item.content}</p><small>{new Date(item.sent_at).toLocaleString('vi-VN')}</small><div><button className="button outline" onClick={()=>onOpen(item)}>Mở thương hiệu để duyệt ticket #{item.ticket_id}</button></div></article>)}</section>;
}
