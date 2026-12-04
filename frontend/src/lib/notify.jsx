import React, { useEffect, useState } from 'react';
import Icon from '../components/Icon.jsx';

// In-app toasts + desktop notifications (when permitted and the tab is in the background).
let toasts = []; const subs = new Set(); let seq = 0;
const emit = () => subs.forEach((f) => f([...toasts]));
export function toast(title, body = '', kind = 'info', { onClick } = {}) {
  const t = { id: ++seq, title, body, kind, onClick };
  toasts = [...toasts, t].slice(-5); emit();
  setTimeout(() => { toasts = toasts.filter((x) => x.id !== t.id); emit(); }, kind === 'error' ? 9000 : 5000);
}
export function notify(title, body, kind, opts) {
  toast(title, body, kind, opts);
  try {
    if (localStorage.getItem('sf.notify') === '1' && 'Notification' in window && Notification.permission === 'granted' && document.hidden) {
      const n = new Notification(`SceneClaw — ${title}`, { body, tag: title });
      n.onclick = () => { window.focus(); opts?.onClick?.(); n.close(); };
    }
  } catch { /* notifications unavailable */ }
}
export function Toasts() {
  const [list, setList] = useState(toasts);
  useEffect(() => { subs.add(setList); return () => subs.delete(setList); }, []);
  return (<div className="toasts">{list.map((t) => (
    <div key={t.id} className={`toast ${t.kind}`} onClick={() => { t.onClick?.(); toasts = toasts.filter((x) => x.id !== t.id); emit(); }}>
      <b>{t.title}</b>{t.body && <div className="small">{t.body}</div>}
    </div>))}</div>);
}
export function NotifyToggle() {
  const [on, setOn] = useState(() => localStorage.getItem('sf.notify') === '1' && 'Notification' in window && Notification.permission === 'granted');
  if (!('Notification' in window)) return null;
  const toggle = async () => {
    if (on) { localStorage.setItem('sf.notify', '0'); setOn(false); return; }
    const p = await Notification.requestPermission();
    if (p === 'granted') { localStorage.setItem('sf.notify', '1'); setOn(true); toast('Desktop notifications on', 'You will be notified when long jobs finish.'); }
    else toast('Notifications blocked', 'Allow them in your browser site settings.', 'error');
  };
  return <button className={`ghost ${on ? 'on' : ''}`} title={on ? 'Desktop notifications on' : 'Enable desktop notifications'} onClick={toggle}><Icon name={on ? 'bell' : 'bell-off'} /></button>;
}
