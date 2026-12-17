// Provisional MOCK reporting definitions; never a financial settlement or HTTP DTO.
export const ORDER_STATES=['WAITING_QUOTE','PENDING','CONFIRMED','PROCESSING','COMPLETED','REJECTED','CANCELLED'];
export const VERIFICATION_STATES=['PENDING','VERIFIED','REJECTED','SUSPENDED'];
export function fail(code,message){throw Object.assign(new Error(message),{code});}
export const amount=v=>Number.isSafeInteger(v)&&v>=0;
export function day(v){return typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v;}
export function utc(v){return typeof v==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(v)&&day(v.slice(0,10))&&Number.isFinite(Date.parse(v))&&+v.slice(11,13)<24&&+v.slice(14,16)<60&&+v.slice(17,19)<60;}
export function wibDay(v){if(!utc(v))fail('INVALID_DATE','Timestamp UTC tidak valid.');return new Date(Date.parse(v)+7*3600000).toISOString().slice(0,10);}
export function period(startDate,endDate){if(!day(startDate)||!day(endDate)||startDate>endDate||(Date.parse(endDate)-Date.parse(startDate))/86400000>366)fail('INVALID_PERIOD','Pilih rentang tanggal valid maksimal 367 hari.');return {startDate,endDate,timezone:'Asia/Jakarta'};}
export function inPeriod(timestamp,p){const d=wibDay(timestamp);return d>=p.startDate&&d<=p.endDate;}
export function countStates(records,states,key){return states.map(status=>({status,count:records.filter(r=>r[key]===status).length}));}
export function activeOrders(rows){return rows.filter(o=>!o.deletedAt);}
export function completedTimestamp(o){const events=(o.history??[]).filter(h=>h.status==='COMPLETED');if(events.length!==1||!utc(events[0].timestamp))fail('REPAIR_REQUIRED','Completion history unavailable.');return events[0].timestamp;}
export function metrics(rows,p){p=period(p.startDate,p.endDate);const orders=activeOrders(rows);const intake=orders.filter(o=>inPeriod(o.createdAt,p));const completed=orders.filter(o=>o.status==='COMPLETED'&&inPeriod(completedTimestamp(o),p));let value=0;for(const o of completed){if(!amount(o.total)||!amount(value+o.total))fail('REPAIR_REQUIRED','Completed amount unavailable or invalid.');value+=o.total;}return {intake:intake.length,completed:completed.length,value,aov:completed.length?value/completed.length:null,status:countStates(intake,ORDER_STATES,'status'),unpriced:intake.filter(o=>o.total===null).length};}
export function monthTrend(rows,p){p=period(p.startDate,p.endDate);const result=[];let d=new Date(p.startDate.slice(0,7)+'-01T00:00:00Z');const end=p.endDate.slice(0,7);while(d.toISOString().slice(0,7)<=end){const key=d.toISOString().slice(0,7);result.push({month:['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][d.getUTCMonth()],total:activeOrders(rows).filter(o=>inPeriod(o.createdAt,p)&&wibDay(o.createdAt).startsWith(key)).length});d.setUTCMonth(d.getUTCMonth()+1);}return result;}
export function ratingSummary(reviews){if(reviews.some(r=>!Number.isInteger(r.rating)||r.rating<1||r.rating>5))fail('INVALID_REVIEW','Rating invalid.');return {count:reviews.length,average:reviews.length?reviews.reduce((s,r)=>s+r.rating,0)/reviews.length:null};}
export function rfqCount(orders){return orders.filter(o=>o.status==='WAITING_QUOTE').flatMap(o=>o.items??[]).filter(i=>i.mechanism==='RFQ'&&!(i.quotations??[]).some(q=>['ACCEPTED','OFFERED'].includes(q.status))).length;}
export const money=n=>n===null?'—':new Intl.NumberFormat('id-ID',{style:'currency',currency:'IDR',maximumFractionDigits:0}).format(n);
export const dateLabel=s=>utc(s)?new Intl.DateTimeFormat('id-ID',{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Jakarta'}).format(new Date(s))+' WIB':'—';
