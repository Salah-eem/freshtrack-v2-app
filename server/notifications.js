import cron from 'node-cron';
import nodemailer from 'nodemailer';
import { pool } from './storage.js';
import { todayBrussels } from './dates.js';

let running=false;
export async function sendDailyNotifications() {
  if(running) return;
  if(!process.env.SMTP_HOST || !process.env.SMTP_FROM) { console.log('SMTP non configuré : emails désactivés.'); return; }
  running=true;
  const transport=nodemailer.createTransport({
    host:process.env.SMTP_HOST, port:Number(process.env.SMTP_PORT||587),
    secure:process.env.SMTP_SECURE==='true',
    auth:process.env.SMTP_USER?{user:process.env.SMTP_USER,pass:process.env.SMTP_PASS}:undefined
  });
  try {
    const date=todayBrussels();
    const {rows:recipients}=await pool.query(`
      SELECT u.id AS user_id, u.email, s.id AS shop_id,s.name AS shop_name,s.alert_days
      FROM users u JOIN shop_members sm ON sm.user_id=u.id
      JOIN shops s ON s.id=sm.shop_id
      LEFT JOIN notification_preferences p ON p.user_id=u.id AND p.shop_id=s.id
      WHERE COALESCE(p.email_enabled,true)=true`);
    for (const r of recipients) {
      const {rows:lots}=await pool.query(`
        SELECT name,batch_no,quantity,to_char(expires_on,'YYYY-MM-DD') AS expiry
        FROM lots WHERE shop_id=$1 AND quantity>0 AND expires_on <= ($2::date + $3::int)
        ORDER BY expires_on LIMIT 100`,[r.shop_id,date,r.alert_days]);
      if(!lots.length) continue;
      const claim=await pool.query(`INSERT INTO notification_log(user_id,shop_id,notification_date,status)
        VALUES($1,$2,$3,'pending') ON CONFLICT (user_id,shop_id,notification_date)
        DO UPDATE SET status='pending',error=NULL WHERE notification_log.status='failed'
        RETURNING id`,[r.user_id,r.shop_id,date]);
      if(!claim.rowCount) continue;
      const lines=lots.map(x=>`${x.name} (lot ${x.batch_no||'—'}) : ${x.quantity} unités, date ${x.expiry}`);
      try {
        await transport.sendMail({
          from:process.env.SMTP_FROM,to:r.email,
          subject:`FreshTrack · ${lots.length} lot(s) à vérifier — ${r.shop_name}`,
          text:`Magasin : ${r.shop_name}\nDate : ${date}\n\nProduits périmés ou proches de péremption :\n${lines.join('\n')}\n\nVérifiez les dates sur les emballages avant toute décision.`
        });
        await pool.query(`UPDATE notification_log SET status='sent',sent_at=now() WHERE id=$1`,[claim.rows[0].id]);
      } catch(err) {
        await pool.query(`UPDATE notification_log SET status='failed',error=$2 WHERE id=$1`,[claim.rows[0].id,String(err.message).slice(0,500)]);
        console.error('Notification email échouée',err.message);
      }
    }
  } finally { running=false; }
}
export function startNotificationScheduler(){
  cron.schedule('0 8 * * *',()=>sendDailyNotifications().catch(console.error),{timezone:'Europe/Brussels',noOverlap:true});
  console.log('Alertes emails programmées quotidiennement à 08:00 (Europe/Brussels).');
}
