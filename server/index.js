import 'dotenv/config';
import express from 'express';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import rateLimit from 'express-rate-limit';
import multer from 'multer';
import { createWorker } from 'tesseract.js';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { pool } from './storage.js';
import { parseOCRDates, validISODate } from './dates.js';
import { startNotificationScheduler } from './notifications.js';

const app=express();
const PORT=Number(process.env.PORT||3000);
const production=process.env.NODE_ENV==='production';
const secret=process.env.JWT_SECRET;
if(!secret || secret.length<32) throw new Error('JWT_SECRET doit contenir au moins 32 caractères.');
if(!process.env.DATABASE_URL) throw new Error('DATABASE_URL manquant.');
if(production && (!process.env.APP_ORIGIN?.startsWith('https://'))) throw new Error('APP_ORIGIN doit être HTTPS en production.');
if(production) app.set('trust proxy',1);
app.disable('x-powered-by');
app.use(helmet({contentSecurityPolicy:{directives:{defaultSrc:["'self'"],scriptSrc:["'self'"],styleSrc:["'self'"],imgSrc:["'self'",'data:','blob:'],connectSrc:["'self'"],mediaSrc:["'self'"],objectSrc:["'none'"],baseUri:["'none'"],frameAncestors:["'none'"]}}}));
app.use(express.json({limit:'80kb'}));
app.use(cookieParser());
app.use('/api',rateLimit({windowMs:15*60*1000,limit:250,standardHeaders:'draft-7',legacyHeaders:false}));
const authLimiter=rateLimit({windowMs:15*60*1000,limit:12,standardHeaders:'draft-7',legacyHeaders:false});
const origin=process.env.APP_ORIGIN||`http://localhost:${PORT}`;
app.use('/api',(req,res,next)=>{
 if(['GET','HEAD','OPTIONS'].includes(req.method)) return next();
 if(req.get('origin')!==origin) return res.status(403).json({error:'Origine non autorisée.'});
 next();
});
const fail=(res,msg,code=400)=>res.status(code).json({error:msg});
const string=(v,max=120)=>typeof v==='string'?v.trim().slice(0,max):'';
const id=(v)=>/^\d+$/.test(String(v||''))?String(v):null;
const email=(v)=>string(v,254).toLowerCase();
const validEmail=v=>/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
function tokenPayload(user){return {sub:String(user.id),csrf:randomBytes(24).toString('hex')};}
function setSession(res,user){
 const payload=tokenPayload(user);
 const token=jwt.sign(payload,secret,{expiresIn:'7d',issuer:'freshtrack',audience:'freshtrack-web'});
 res.cookie('freshtrack_session',token,{httpOnly:true,secure:production,sameSite:'lax',path:'/',maxAge:7*86400000});
 return payload.csrf;
}
function authenticate(req,res,next){
 try{
  const t=req.cookies.freshtrack_session;
  if(!t) return fail(res,'Connexion requise.',401);
  req.auth=jwt.verify(t,secret,{issuer:'freshtrack',audience:'freshtrack-web',algorithms:['HS256']});
  if(!['GET','HEAD','OPTIONS'].includes(req.method) && req.get('x-csrf-token')!==req.auth.csrf) return fail(res,'Jeton CSRF invalide.',403);
  next();
 } catch {return fail(res,'Session expirée : reconnectez-vous.',401);}
}
async function allowedShop(userId,shopId,role=null){
 if(!shopId)return false;
 const {rowCount}=await pool.query('SELECT 1 FROM shop_members WHERE shop_id=$1 AND user_id=$2 AND ($3::text IS NULL OR role=$3)',[shopId,userId,role]);
 return rowCount>0;
}
function asyncRoute(fn){return (req,res,next)=>Promise.resolve(fn(req,res,next)).catch(next);}
app.get('/api/health',asyncRoute(async(req,res)=>{await pool.query('SELECT 1');res.json({ok:true});}));
app.post('/api/auth/register',authLimiter,asyncRoute(async(req,res)=>{
 const mail=email(req.body.email),password=req.body.password,display=string(req.body.displayName),shop=string(req.body.shopName);
 if(!validEmail(mail)||!display||!shop||typeof password!=='string'||password.length<12||Buffer.byteLength(password)>72) return fail(res,'Nom, magasin, email valide et mot de passe de 12 à 72 caractères requis.');
 const hash=await bcrypt.hash(password,12);
 const db=await pool.connect();
 try{
  await db.query('BEGIN');
  const user=await db.query('INSERT INTO users(email,password_hash,display_name) VALUES($1,$2,$3) RETURNING id,email,display_name',[mail,hash,display]);
  const store=await db.query('INSERT INTO shops(name) VALUES($1) RETURNING id,name',[shop]);
  await db.query("INSERT INTO shop_members(shop_id,user_id,role) VALUES($1,$2,'owner')",[store.rows[0].id,user.rows[0].id]);
  await db.query('COMMIT');
  const csrf=setSession(res,user.rows[0]);
  res.status(201).json({user:user.rows[0],shops:[store.rows[0]],csrf});
 }catch(err){await db.query('ROLLBACK');if(err.code==='23505')return fail(res,'Cet email est déjà utilisé.',409);throw err;}finally{db.release();}
}));
app.post('/api/auth/login',authLimiter,asyncRoute(async(req,res)=>{
 const mail=email(req.body.email),pw=req.body.password;
 if(!validEmail(mail)||typeof pw!=='string')return fail(res,'Identifiants invalides.',401);
 const {rows}=await pool.query('SELECT id,email,display_name,password_hash FROM users WHERE email=$1',[mail]);
 const sample='$2a$12$RR0mCXq7JXorXRM8rMU9XewvJUTnh0np0P1oIm3bbfA4KJtg6DwiS';
 const matches=await bcrypt.compare(pw,rows[0]?.password_hash||sample);
 if(!rows.length||!matches)return fail(res,'Identifiants invalides.',401);
 const user={id:rows[0].id,email:rows[0].email,display_name:rows[0].display_name};
 const csrf=setSession(res,user);
 res.json({user,csrf});
}));
app.post('/api/auth/logout',authenticate,(req,res)=>{res.clearCookie('freshtrack_session',{httpOnly:true,secure:production,sameSite:'lax',path:'/'});res.json({ok:true});});
app.get('/api/auth/me',authenticate,asyncRoute(async(req,res)=>{
 const {rows}=await pool.query('SELECT id,email,display_name FROM users WHERE id=$1',[req.auth.sub]);
 if(!rows.length)return fail(res,'Utilisateur introuvable.',401);
 res.json({user:rows[0],csrf:req.auth.csrf});
}));
app.get('/api/shops',authenticate,asyncRoute(async(req,res)=>{
 const {rows}=await pool.query(`SELECT s.id,s.name,s.address,s.alert_days,sm.role,COALESCE(p.email_enabled,true) AS email_enabled
 FROM shops s JOIN shop_members sm ON sm.shop_id=s.id
 LEFT JOIN notification_preferences p ON p.shop_id=s.id AND p.user_id=sm.user_id
 WHERE sm.user_id=$1 ORDER BY s.name`,[req.auth.sub]);
 res.json({shops:rows});
}));
app.post('/api/shops',authenticate,asyncRoute(async(req,res)=>{
 const name=string(req.body.name),address=string(req.body.address,240);
 if(!name)return fail(res,'Nom de magasin requis.');
 const client=await pool.connect();
 try{await client.query('BEGIN');const {rows}=await client.query('INSERT INTO shops(name,address) VALUES($1,$2) RETURNING id,name,address,alert_days',[name,address]);await client.query("INSERT INTO shop_members(shop_id,user_id,role) VALUES($1,$2,'owner')",[rows[0].id,req.auth.sub]);await client.query('COMMIT');res.status(201).json({shop:rows[0]});}
 catch(e){await client.query('ROLLBACK');throw e;}finally{client.release();}
}));
app.patch('/api/shops/:shopId',authenticate,asyncRoute(async(req,res)=>{
 const shop=id(req.params.shopId);
 if(!await allowedShop(req.auth.sub,shop,'owner'))return fail(res,'Accès interdit.',403);
 const name=string(req.body.name),address=string(req.body.address,240),days=Number(req.body.alertDays);
 if(!name||!Number.isInteger(days)||days<1||days>90)return fail(res,'Nom et délai d’alerte (1 à 90 jours) requis.');
 const {rows}=await pool.query('UPDATE shops SET name=$1,address=$2,alert_days=$3 WHERE id=$4 RETURNING id,name,address,alert_days',[name,address,days,shop]);res.json({shop:rows[0]});
}));
app.patch('/api/shops/:shopId/preferences',authenticate,asyncRoute(async(req,res)=>{
 const shop=id(req.params.shopId);
 if(!await allowedShop(req.auth.sub,shop))return fail(res,'Accès interdit.',403);
 if(typeof req.body.emailEnabled!=='boolean')return fail(res,'Préférence invalide.');
 await pool.query(`INSERT INTO notification_preferences(user_id,shop_id,email_enabled) VALUES($1,$2,$3)
 ON CONFLICT(user_id,shop_id) DO UPDATE SET email_enabled=excluded.email_enabled`,[req.auth.sub,shop,req.body.emailEnabled]);
 res.json({ok:true});
}));
const selectLots=`SELECT id,shop_id,name,barcode,batch_no,category,quantity,to_char(expires_on,'YYYY-MM-DD') AS expiry FROM lots`;
app.get('/api/shops/:shopId/lots',authenticate,asyncRoute(async(req,res)=>{
 const shop=id(req.params.shopId);
 if(!await allowedShop(req.auth.sub,shop))return fail(res,'Accès interdit.',403);
 const {rows}=await pool.query(`${selectLots} WHERE shop_id=$1 ORDER BY expires_on,name LIMIT 5000`,[shop]);
 res.json({lots:rows});
}));
function parseLot(body){
 const name=string(body.name),barcode=string(body.barcode,80),batch=string(body.batchNo,80),category=string(body.category,80)||'Autres';
 const qty=Number(body.quantity),expiry=body.expiry;
 if(!name||!Number.isInteger(qty)||qty<0||qty>1000000||!validISODate(expiry))return null;
 return {name,barcode,batch,category,qty,expiry};
}
app.post('/api/shops/:shopId/lots',authenticate,asyncRoute(async(req,res)=>{
 const shop=id(req.params.shopId);
 if(!await allowedShop(req.auth.sub,shop))return fail(res,'Accès interdit.',403);
 const p=parseLot(req.body);if(!p)return fail(res,'Champs invalides : nom, quantité et date réelle (AAAA-MM-JJ) requis.');
 const {rows}=await pool.query(`INSERT INTO lots(shop_id,name,barcode,batch_no,category,quantity,expires_on)
 VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id`,[shop,p.name,p.barcode,p.batch,p.category,p.qty,p.expiry]);res.status(201).json({id:rows[0].id});
}));
app.put('/api/shops/:shopId/lots/:lotId',authenticate,asyncRoute(async(req,res)=>{
 const shop=id(req.params.shopId),lot=id(req.params.lotId);
 if(!await allowedShop(req.auth.sub,shop))return fail(res,'Accès interdit.',403);
 const p=parseLot(req.body);if(!p)return fail(res,'Champs invalides.');
 const {rowCount}=await pool.query(`UPDATE lots SET name=$1,barcode=$2,batch_no=$3,category=$4,quantity=$5,expires_on=$6,updated_at=now()
 WHERE id=$7 AND shop_id=$8`,[p.name,p.barcode,p.batch,p.category,p.qty,p.expiry,lot,shop]);
 if(!rowCount)return fail(res,'Lot introuvable.',404);res.json({ok:true});
}));
app.delete('/api/shops/:shopId/lots/:lotId',authenticate,asyncRoute(async(req,res)=>{
 const shop=id(req.params.shopId),lot=id(req.params.lotId);
 if(!await allowedShop(req.auth.sub,shop))return fail(res,'Accès interdit.',403);
 const {rowCount}=await pool.query('DELETE FROM lots WHERE id=$1 AND shop_id=$2',[lot,shop]);
 if(!rowCount)return fail(res,'Lot introuvable.',404);res.json({ok:true});
}));
const upload=multer({storage:multer.memoryStorage(),limits:{fileSize:5*1024*1024,files:1},fileFilter(req,file,cb){cb(null,['image/jpeg','image/png','image/webp'].includes(file.mimetype));}});
const ocrLimiter=rateLimit({windowMs:15*60*1000,limit:10,standardHeaders:'draft-7',legacyHeaders:false});
let ocrBusy=false;
app.post('/api/ocr',authenticate,ocrLimiter,upload.single('image'),asyncRoute(async(req,res)=>{
 if(!req.file)return fail(res,'Image JPG, PNG ou WEBP requise (5 Mo maximum).');
 if(ocrBusy)return fail(res,'Scanner occupé, réessayez.',429);
 const header=req.file.buffer.subarray(0,12);
 const jpg=header[0]===0xff&&header[1]===0xd8;
 const png=header.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex'));
 const webp=header.toString('ascii',0,4)==='RIFF'&&header.toString('ascii',8,12)==='WEBP';
 if(!jpg&&!png&&!webp)return fail(res,'Fichier image invalide.');
 ocrBusy=true;let worker;
 try {
  worker=await createWorker('eng');
  const result=await worker.recognize(req.file.buffer);
  const text=result.data.text.slice(0,4000);
  res.json({candidates:parseOCRDates(text),text:text.slice(0,700),warning:'Date proposée par OCR : contrôlez-la sur l’emballage avant de sauvegarder.'});
 } finally {if(worker)await worker.terminate();ocrBusy=false;}
}));
const publicDir=fileURLToPath(new URL('../public/',import.meta.url));
app.use(express.static(publicDir,{index:'index.html',maxAge:production?'1h':0}));
app.use((err,req,res,next)=>{
 if(err instanceof multer.MulterError)return fail(res,'Image trop grande ou téléchargement invalide.',400);
 console.error(err);
 if(!res.headersSent)res.status(500).json({error:'Erreur serveur. Réessayez.'});
});
app.listen(PORT,()=>{console.log(`FreshTrack disponible sur http://localhost:${PORT}`);if(process.env.ENABLE_CRON!=='false')startNotificationScheduler();});
