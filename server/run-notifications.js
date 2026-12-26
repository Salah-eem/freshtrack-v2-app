import 'dotenv/config';
import { pool } from './storage.js';
import { sendDailyNotifications } from './notifications.js';
const belgiumHour = new Intl.DateTimeFormat('en-GB', {timeZone:'Europe/Brussels',hour:'2-digit',hourCycle:'h23'}).format(new Date());
try { if (belgiumHour === '08') await sendDailyNotifications(); else console.log('En dehors de 08:00 à Bruxelles : aucun envoi.'); }
finally { await pool.end(); }
