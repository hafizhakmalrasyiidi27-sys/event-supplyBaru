import './analytics62.css';
import './vendor61.css';
import React,{useEffect,useState} from 'react';
import AdminDashboardPage from '../../admin/pages/AdminDashboardPage.jsx';
import RefinedDialog from '../components/RefinedDialog.jsx';
import OrderStatusChart from '../../admin/components/OrderStatusChart.jsx';
import VendorVerificationChart from '../../admin/components/VendorVerificationChart.jsx';
import {ManagementPageHeader,ManagementSummaryCard,ManagementState} from '../components/ManagementComponents.jsx';
import {requireReportingAdapter} from './mockReportingRepository.js';
import {money,dateLabel,inPeriod,period} from './reportingRules.js';
import {DEFAULT_PERIOD} from './reportingFixtures.js';
import './reporting.css';
function useData(adapter,role,method,args){const [rev,setRev]=useState(0),[apiRev,setApiRev]=useState(0),[apiState,setApiState]=useState({loading:true}),argsKey=JSON.stringify(args);useEffect(()=>{if(adapter?.mode!=='API')return undefined;let active=true;if(adapter.role!==role||!['overview','analytics'].includes(method)||typeof adapter.overview!=='function'){setApiState({error:'API_NOT_AVAILABLE'});return()=>{active=false;};}setApiState({loading:true});const input=JSON.parse(argsKey)[0],query=input&&(input.startDate||input.endDate)?{fromDate:input.startDate,toDate:input.endDate}:{};Promise.resolve().then(()=>adapter.overview(query)).then(data=>{if(active)setApiState({data});}).catch(error=>{if(active)setApiState({error:error?.message??'Request failed'});});return()=>{active=false;};},[adapter,role,method,argsKey,apiRev]);useEffect(()=>{if(adapter?.mode!=='MOCK')return undefined;try{return requireReportingAdapter(adapter,role).subscribe(()=>setRev(v=>v+1));}catch{return undefined;}},[adapter,role]);if(adapter?.mode==='API'){if(!['overview','analytics'].includes(method))return {error:'API_NOT_AVAILABLE',retry:()=>setApiRev(v=>v+1)};return {...apiState,retry:()=>setApiRev(v=>v+1)};}try{return {data:requireReportingAdapter(adapter,role)[method](...args),retry:()=>setRev(rev+1)};}catch(e){return {error:e.message,retry:()=>setRev(rev+1)};}}
function Header({title,description,icon='analytics'}){return <ManagementPageHeader title={title} eyebrow="EVENT SUPPLY · REPORTING" description={description} icon={icon} isMock/>;}
function Cards({items}){return <div className="so04-cards">{items.map(([title,value,description])=><ManagementSummaryCard key={title} title={title} value={value} description={description}/>)}</div>;}
function ErrorState({result}){return <ManagementState status="error" title="Data tidak tersedia" description={result.error} onRetry={result.retry}/>;}
function Period({value,onChange}){return <div className="so04-controls"><label>Mulai <input type="date" value={value.startDate} onChange={e=>onChange({...value,startDate:e.target.value})}/></label><label>Sampai <input type="date" value={value.endDate} onChange={e=>onChange({...value,endDate:e.target.value})}/></label><span>WIB · inklusif</span></div>;}
function Links({onNavigate,items}){return <div className="so04-controls">{items.map(([label,path])=><button key={path} disabled={!onNavigate} onClick={()=>onNavigate?.(path)}>{label}</button>)}{!onNavigate&&<small>Routing menunggu integrasi FR-01.</small>}</div>;}
function Table({headers,rows}){return rows.length?<div className="so04-table"><table><thead><tr>{headers.map(h=><th key={h}>{h}</th>)}</tr></thead><tbody>{rows.map(([id,...cells])=><tr key={id}>{cells.map((c,i)=><td key={i}>{c}</td>)}</tr>)}</tbody></table></div>:<ManagementState title="Tidak ada data" description="Tidak ada data yang cocok."/>;}
function distributionRows(distribution){return distribution?Object.entries(distribution).map(([status,count])=>({status,count})):null;}
function adminB05Dashboard(dto){return {dataMode:'API',isMock:false,summary:{totalUsers:dto.accounts.total,totalVendors:dto.stores.total,activeListings:dto.products.marketplaceVisible,totalOrders:dto.orders?.total??null},transactionTrend:null,reportingPeriod:{startDate:dto.period.fromDate,endDate:dto.period.toDate},vendorVerification:distributionRows(dto.stores.byVerificationStatus),orderStatus:distributionRows(dto.orders?.byStatus),recentActivities:dto.recentActivity.map(activity=>({id:String(activity.id),title:activity.action,description:activity.result,timestamp:activity.createdAt}))};}
function vendorB05Overview(dto){const store=dto.store?{id:dto.store.id,status:dto.store.verificationStatus}:null;return {dataMode:'API',store,eligible:store?.status==='VERIFIED'&&dto.store.accountStatus==='ACTIVE',activeProducts:dto.products.marketplaceVisible,pendingOrders:dto.orders?.byStatus.PENDING??null,rfqRequiringAction:dto.rfqRequiringAction,recentOrders:dto.recentOrders?.map(order=>({id:order.id,status:order.status,createdAt:order.createdAt}))??null};}
function b05Analytics(dto,role){return {value:dto.completed?.gmvIdr??null,aov:dto.completed?.aovIdr??null,completed:dto.completed?.count??null,intake:dto.orders?.total??null,unpriced:null,status:distributionRows(dto.orders?.byStatus),verification:role==='ADMIN'?distributionRows(dto.stores.byVerificationStatus):null};}

export function AdminOverview({adapter,onNavigate}){
  const [p,setP]=useState(adapter?.mode==='API'?{startDate:'',endDate:''}:DEFAULT_PERIOD);
  const r=useData(adapter,'ADMIN','overview',[p]);
  const apiMode=adapter?.mode==='API';

  const controls=<details className="r05-period-picker">
    <summary>Custom date range</summary>
    <div className="r05-period-content">
      <Period value={p} onChange={setP}/>
      <small>Order intake follows the selected period (WIB).
      Other overview metrics are current snapshots.</small>
      <button type="button" onClick={()=>setP(apiMode?{startDate:'',endDate:''}:DEFAULT_PERIOD)}>
        Reset period
      </button>
    </div>
  </details>;

  if(r.loading)return <ManagementState status="loading"/>;
  const data=apiMode&&r.data?adminB05Dashboard(r.data):r.data;
  return <section className="es-restored-admin-overview">
    {r.error
      ? <div className="r05-recovery">
          {controls}<ErrorState result={r}/>
        </div>
        : <AdminDashboardPage
          data={data}
          onNavigate={onNavigate}
          periodControls={controls}
          orderStatusScopeLabel={apiMode?'Orders in selected date range':undefined}
          onManageVendors={onNavigate
            ? ()=>onNavigate('/admin/vendors')
            : undefined}
        />}
  </section>;
}
export function VendorOverview({adapter,onNavigate}){
 const r=useData(adapter,'VENDOR','overview',[])
 const apiMode=adapter?.mode==='API'
 if(r.loading)return <ManagementState status="loading"/>
 if(r.error)return <ErrorState result={r}/>

 const d=apiMode?vendorB05Overview(r.data):r.data
 const nav=typeof onNavigate==='function'

 const go=p=>({
   type:'button',
   disabled:!nav,
   onClick:()=>onNavigate('/vendor/'+p)
 })

 const label=s=>s?.replaceAll('_',' ')
   .toLowerCase()
   .replace(/^./,c=>c.toUpperCase())||'Belum tersedia'

 const cards=[
   ['products','Produk di katalog',d.activeProducts,
    'M3 7l9-5 9 5v10l-9 5-9-5z M3 7l9 5 9-5 M12 12v10'],

   ['orders','Pesanan pending',d.pendingOrders,
    'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0 M12 6v6l4 2'],

   ['rfq','RFQ perlu tindakan',d.rfqRequiringAction,
    'M3 4h18v13H9l-6 4z M7 9h10 M7 13h6']
 ]

 return <section className="so04 v61">

   <div className="v61hero">
     <div>
         <small>VENDOR OVERVIEW &nbsp; / &nbsp; {apiMode?'API DATA':'DEMO DATA'}</small>

       <h2>
         {d.store?.name??(d.store?'Toko saya':'Belum memiliki toko')}
       </h2>

       {d.store?
         <>
           <b>{label(d.store.status)}</b>
           {' '}
           {d.eligible
             ?'Memenuhi syarat publikasi dan konfirmasi baru'
             :'Belum memenuhi syarat publikasi atau konfirmasi baru'}
         </>
         :'Lengkapi profil untuk memulai verifikasi.'
       }
     </div>

     <button className="v61btn" {...go('profile')}>
       {d.store?'Profil toko':'Buat profil'} &rarr;
     </button>
   </div>

   <div className="v61k">
     {cards.map(([page,title,count,path])=>
       <button className="v61btn" key={page} {...go(page)}>

         <svg
           width="24"
           height="24"
           viewBox="0 0 24 24"
           fill="none"
           stroke="currentColor"
           strokeWidth="1.7"
           aria-hidden="true"
         >
           <path d={path}/>
         </svg>

         <span>
           {title}
           <strong>{count??'Belum tersedia'}</strong>
         </span>

         {nav&&<i>&rarr;</i>}
       </button>
     )}
   </div>

   <div className="v61orders">
     <h3>Pesanan terbaru</h3>

     {d.recentOrders==null
       ?'Belum tersedia'
       :<Table
          headers={['Pesanan','Status','Total','Dibuat (WIB)']}
          rows={d.recentOrders.map(o=>[
            o.id,
            o.code??o.id,
            <span className="v61badge" data-state={o.status}>
              {label(o.status)}
            </span>,
            o.total===undefined
              ?'Belum tersedia'
              :o.total===null?'Belum final':money(o.total),
            dateLabel(o.createdAt)
          ])}
        />
     }
   </div>

 </section>
}
export function Analytics({adapter,role,onNavigate}){
 const [p,setP]=useState(adapter?.mode==='API'?{startDate:'',endDate:''}:DEFAULT_PERIOD)
 const apiMode=adapter?.mode==='API'
 const r=useData(adapter,role,apiMode?'overview':'analytics',[p])
 if(r.loading)return <section className="so04 a62"><Period value={p} onChange={setP}/><ManagementState status="loading"/></section>
 const d=apiMode&&r.data?b05Analytics(r.data,role):r.data
 const admin=role==='ADMIN'

 return <section className="so04 a62">

   <div className="a62top">

     <div>
      <b>{apiMode?'API':'DEMO'} / {admin?'ADMIN':'VENDOR'}</b>

       <h2>
         {admin?'Analitik pesanan':'Analitik penjualan'}
       </h2>
     </div>

     <Period value={p} onChange={setP}/>

   </div>

   {r.error
     ?<ErrorState result={r}/>
     :<>

       <div className="a62stats">

         {[
           [admin?'GMV selesai':'Nilai pesanan selesai',
             money(d.value)],

           ['Rata-rata (AOV)',money(d.aov)],

           ['Selesai',d.completed??'Belum tersedia'],

           [apiMode?'Pesanan pada periode':'Masuk',d.intake??'Belum tersedia'],

           ['Belum final',d.unpriced??'Belum tersedia']

         ].map(([key,value])=>

           <div key={key}>
             {key}
             <strong>{value}</strong>
           </div>

         )}

       </div>

       <div className="a62note">
         GMV dan AOV mengikuti tanggal penyelesaian.
         Nilai pesanan belum final tidak masuk penjualan.
         Nilai selesai bukan laba atau kas diterima.
       </div>

       {!apiMode&&!d.intake&&!d.completed&&
         <p role="status">
           Tidak ada pesanan pada periode ini.
         </p>
       }
       {apiMode&&d.intake===null&&d.completed===null&&<p role="status">Metrik order/completion belum tersedia untuk periode ini.</p>}

       <div className={admin?'a62grid':'a62single'}>

         <div>

           <div className="a62note">
             Status terkini pesanan yang masuk pada periode ini
           </div>

           <OrderStatusChart data={d.status} scopeLabel={apiMode?'Orders in selected date range':undefined}/>

         </div>

         {admin&&

           <div>

             <div className="a62note">
               Semua vendor saat ini, tanpa filter tanggal
             </div>

             <VendorVerificationChart
               data={d.verification}
               onManage={
                 typeof onNavigate==='function'
                 ?()=>onNavigate('/admin/vendors')
                 :undefined
               }
             />

           </div>

         }

       </div>

     </>
   }

 </section>
}
export function AuditLogs({adapter}){const r=useData(adapter,'ADMIN','audit',[]);const [q,setQ]=useState(''),[action,setAction]=useState('ALL'),[result,setResult]=useState('ALL'),[p,setP]=useState(DEFAULT_PERIOD),[selected,setSelected]=useState(null);let rows=[],error;try{period(p.startDate,p.endDate);rows=(r.data??[]).filter(e=>inPeriod(e.timestamp,p)&&(action==='ALL'||e.action===action)&&(result==='ALL'||e.result===result)&&[e.actorId,e.targetId,e.action].some(x=>x.toLowerCase().includes(q.toLowerCase())));}catch(e){error=e.message;}const detail=rows.find(e=>e.id===selected);return <section className="so04"><Header title="Activity & Audit Logs" description="Metadata audit read-only; tidak menampilkan payload, credential, atau alasan bebas." icon="audit"/><Period value={p} onChange={setP}/><div className="so04-controls"><label>Search <input value={q} onChange={e=>setQ(e.target.value)}/></label><label>Action <select value={action} onChange={e=>setAction(e.target.value)}><option>ALL</option>{[...new Set((r.data??[]).map(e=>e.action))].map(a=><option key={a}>{a}</option>)}</select></label><label>Result <select value={result} onChange={e=>setResult(e.target.value)}>{['ALL','SUCCESS','FAILURE','FAILED','DENIED'].map(x=><option key={x}>{x}</option>)}</select></label></div>{r.error||error?<ErrorState result={{...r,error:r.error??error}}/>:<><Table headers={['Actor','Target','Action','Result','Time','Detail']} rows={rows.map(e=>[e.id,e.actorId,e.targetId,e.action,e.result,dateLabel(e.timestamp),<button onClick={()=>setSelected(e.id)}>Detail</button>])}/>{detail&&<RefinedDialog title="Audit detail" onClose={()=>setSelected(null)}><div className="so04-panel r05-detail-panel"><p>{detail.source} · {detail.actorRole} · {detail.actorId}</p><p>{detail.targetId} · {detail.action} · {detail.result}</p><p>{detail.previousStatus??'—'} → {detail.nextStatus??'—'}</p><p>{dateLabel(detail.timestamp)}</p><button onClick={()=>setSelected(null)}>Close</button></div></RefinedDialog>}</>}</section>;}
export function Reviews({adapter}){const r=useData(adapter,'VENDOR','reviews',[]);const [rating,setRating]=useState('ALL'),[q,setQ]=useState(''),[selected,setSelected]=useState(null);const rows=(r.data?.items??[]).filter(x=>(rating==='ALL'||x.rating===Number(rating))&&[x.orderId,x.comment].some(t=>t.toLowerCase().includes(q.toLowerCase())));const detail=rows.find(x=>x.id===selected);return <section className="so04"><Header title="Customer Reviews" description="Ulasan published dari pesanan completed milik toko sendiri."/>{r.error?<ErrorState result={r}/>:<><Cards items={ [['Average rating',r.data.average===null?'—':r.data.average.toFixed(1)+' / 5'],['Review count',r.data.count]]}/><div className="so04-controls"><label>Rating <select value={rating} onChange={e=>setRating(e.target.value)}>{['ALL','5','4','3','2','1'].map(x=><option key={x}>{x}</option>)}</select></label><label>Search <input value={q} onChange={e=>setQ(e.target.value)}/></label></div><Table headers={['Order','Rating','Date','Detail']} rows={rows.map(x=>[x.id,x.orderId,x.rating,dateLabel(x.createdAt),<button onClick={()=>setSelected(x.id)}>Detail</button>])}/>{detail&&<RefinedDialog title="Customer review" onClose={()=>setSelected(null)}><div className="so04-panel r05-detail-panel"><h2>{detail.orderId} · {detail.rating}/5</h2><p>{detail.comment}</p><button onClick={()=>setSelected(null)}>Close</button></div></RefinedDialog>}</>}</section>;}
export function PasswordReset({adapter}){const r=useData(adapter,'ADMIN','resetStatus',[]);return <section className="so04"><Header title="Controlled Password Reset" description="A08 · Contract blocked" icon="users"/>{r.error?<ErrorState result={r}/>:<div className="so04-panel" role="status"><h2>Unavailable</h2><p>{r.data.reason}</p><p>Tidak ada token, password, pengiriman email, atau perubahan akun yang disimulasikan.</p><button disabled>Initiate reset</button></div>}</section>;}
