export function validISODate(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y,m,d]=s.split('-').map(Number);
  if (y<2000 || y>2100) return false;
  const dt=new Date(Date.UTC(y,m-1,d));
  return dt.getUTCFullYear()===y && dt.getUTCMonth()===m-1 && dt.getUTCDate()===d;
}
export function todayBrussels(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Brussels',year:'numeric',month:'2-digit',day:'2-digit'}).format(now);
}
export function diffDays(expiry,today=todayBrussels()) {
  return Math.round((Date.parse(expiry+'T00:00:00Z')-Date.parse(today+'T00:00:00Z'))/86400000);
}
export function parseOCRDates(text, now=new Date()) {
  const found=[]; const seen=new Set();
  const add=(y,m,d,source)=>{
    const iso=`${String(y).padStart(4,'0')}-${String(m).padStart(2,'0')}-${String(d).padStart(2,'0')}`;
    if (validISODate(iso)&&!seen.has(iso)) {seen.add(iso);found.push({date:iso,source});}
  };
  for(const match of text.matchAll(/\b(20\d{2})\s*[-/.]\s*(\d{1,2})\s*[-/.]\s*(\d{1,2})\b/g)) add(+match[1],+match[2],+match[3],match[0]);
  for(const match of text.matchAll(/\b(\d{1,2})\s*[-/. ]\s*(\d{1,2})\s*[-/. ]\s*(20\d{2}|\d{2})\b/g)) {
    const yy=+match[3]; add(yy<100?2000+yy:yy,+match[2],+match[1],match[0]);
  }
  const current=todayBrussels(now);
  return found.sort((a,b)=>Math.abs(diffDays(a.date,current))-Math.abs(diffDays(b.date,current))).slice(0,12);
}
