import React,{useState,useEffect} from 'react';
import RefinedDialog from '../components/RefinedDialog.jsx';
import {ManagementPageHeader,ManagementState} from '../components/ManagementComponents.jsx';
import {TYPES,MECHANISMS,estimate} from './productRules.js';
import './productManagement.css';
import { getCategories } from '../../marketplace/api/marketplaceApi.js';
import { useResource, Resource } from '../components/Workspace.jsx';
const money=n=>n===null?'Belum final':new Intl.NumberFormat('id-ID',{style:'currency',currency:'IDR',maximumFractionDigits:0}).format(n);
const blank=()=>({name:'',description:'',categoryId:'',unit:'',transactionType:'PURCHASE',mechanism:'TIERED',minOrder:'1',stock:'0',startingPrice:''});
const number=v=>v===''?null:Number(v);
function ProductForm({product,categories,onSave,onCancel}){
 const [f,setF]=useState(()=>product?Object.fromEntries(Object.keys(blank()).map(k=>[k,product[k]??''])):{...blank(),categoryId:String(categories[0]?.id??'')});
 const change=(k,v)=>setF(x=>({...x,[k]:v}));
 const input=(k,label,type='text')=><label>{label}<input type={type} value={f[k]} onChange={e=>change(k,e.target.value)} required={!['startingPrice','description'].includes(k)} min={type==='number'?0:undefined} step={type==='number'?1:undefined}/></label>;
 return <form className="es-product-form" onSubmit={e=>{e.preventDefault();const {transactionType,...rest}=f;onSave({...rest,categoryId:number(f.categoryId),minOrder:number(f.minOrder),startingPrice:number(f.startingPrice),stock:transactionType==='SERVICE'?null:number(f.stock),...(product?{}:{transactionType})});}}>
 <h2>{product?'Edit product':'Add product (draft)'}</h2>{input('name','Name')}{input('description','Specifications')}
 <label>Category<select value={f.categoryId} onChange={e=>change('categoryId',e.target.value)}>{categories.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></label>{input('unit','Unit')}
 <label>Transaction type<select disabled={!!product} value={f.transactionType} onChange={e=>change('transactionType',e.target.value)}>{TYPES.map(t=><option key={t}>{t}</option>)}</select></label>
 <label>Mechanism<select disabled={!!product} value={f.mechanism} onChange={e=>change('mechanism',e.target.value)}>{MECHANISMS.map(t=><option key={t}>{t}</option>)}</select></label>
 {input('minOrder','MOQ','number')}{f.transactionType!=='SERVICE'&&input('stock',f.transactionType==='RENTAL'?'Capacity (units)':'Stock','number')}{f.transactionType==='RENTAL'&&<p>Rental price unit: DAY. Capacity reductions unavailable.</p>}{input('startingPrice','Indicative starting price (IDR, optional)','number')}
 <div className="es-product-actions"><button>Save draft / changes</button><button type="button" onClick={onCancel}>Cancel</button></div></form>;
}
function TierEditor({product,onSave,live=false}){
 const [tiers,setTiers]=useState(()=>product.tiers.map(t=>({...t,maxQty:t.maxQty??''})));const [qty,setQty]=useState(String(product.minOrder)),[days,setDays]=useState('1');
 const parsed=()=>tiers.map(t=>({minQty:number(t.minQty),maxQty:number(t.maxQty),unitPrice:number(t.unitPrice)}));
 let preview;try{preview=money(estimate({...product,tiers:parsed()},number(qty),number(days)));}catch(e){preview=e.message;}
 return <form className="es-product-form" onSubmit={e=>{e.preventDefault();onSave(parsed())}}><h3>V04 — Pricing tiers</h3><p>Empty maximum = unlimited.</p>{tiers.map((t,i)=><fieldset key={i}><legend>Tier {i+1}</legend>{['minQty','maxQty','unitPrice'].map(k=><label key={k}>{{
    minQty:'Minimum quantity',
    maxQty:'Maximum quantity',
    unitPrice:'Unit price (IDR)'
  }[k]}<input type="number" min="0" step="1" required={k!=='maxQty'} value={t[k]} onChange={e=>setTiers(old=>old.map((x,j)=>j===i?{...x,[k]:e.target.value}:x))}/></label>)}<button type="button" onClick={()=>setTiers(old=>old.filter((_,j)=>j!==i))}>Remove</button></fieldset>)}<button type="button" onClick={()=>setTiers(t=>[...t,{minQty:product.minOrder,maxQty:'',unitPrice:0}])}>Add tier</button>{!live&&<><label>Preview quantity<input type="number" value={qty} onChange={e=>setQty(e.target.value)}/></label>{product.transactionType==='RENTAL'&&<label>Rental days<input type="number" value={days} onChange={e=>setDays(e.target.value)}/></label>}<p>Estimated total: <strong>{preview}</strong></p></>}<button>Save tiers</button></form>;
}
function ApiProductForm({product,gates,onSave,onCancel,pending}){
 const [form,setForm]=useState(()=>product?{name:product.name,description:product.description??'',categoryId:String(product.category.id),unit:product.unit,transactionType:product.transactionType,mechanism:product.mechanism,minOrder:String(product.minOrder),stock:String(product.stock??''),startingPrice:product.startingPrice===null?'':String(product.startingPrice)}:{name:'',description:'',categoryId:'',unit:'unit',transactionType:gates.inventoryMutationReady?'PURCHASE':'SERVICE',mechanism:'RFQ',minOrder:'1',stock:'',startingPrice:''});
 const set=(key,value)=>setForm(current=>({...current,[key]:value}));
 const categories = useResource(getCategories);
 const service=form.transactionType==='SERVICE';
 const stockAllowed=gates.inventoryMutationReady===true;
 const submit=event=>{event.preventDefault();if(product){const body={};for(const key of ['name','description'])if(form[key]!==String(product[key]??''))body[key]=form[key];const categoryId=Number(form.categoryId),minOrder=Number(form.minOrder);if(categoryId!==product.category.id)body.categoryId=categoryId;if(minOrder!==product.minOrder)body.minOrder=minOrder;onSave(body);return;}const body={name:form.name,unit:form.unit,categoryId:Number(form.categoryId),transactionType:form.transactionType,mechanism:form.mechanism,minOrder:Number(form.minOrder)};if(form.description)body.description=form.description;if(form.startingPrice!=='')body.rfqStartingPrice=Number(form.startingPrice);if(!service)body.stock=Number(form.stock);onSave(body);};
 return <form className="es-product-form" onSubmit={submit}><h2>{product?'Edit product':'Add product draft'}</h2><label>Name<input required disabled={pending} value={form.name} onChange={event=>set('name',event.target.value)}/></label><label>Description<textarea disabled={pending} value={form.description} onChange={event=>set('description',event.target.value)}/></label><Resource result={categories}>{items => <label>Category<select required disabled={pending} value={form.categoryId}
  onChange={event=>set('categoryId',event.target.value)}><option value="">Choose category</option>
  {items.map(item=><option key={item.id} value={item.id}>{item.name} (#{item.id})</option>)}
  </select></label>}</Resource>{!product&&<><label>Unit<input required disabled={pending} value={form.unit} onChange={event=>set('unit',event.target.value)}/></label><label>Transaction type<select disabled={pending||!!product} value={form.transactionType} onChange={event=>set('transactionType',event.target.value)}><option value="PURCHASE">PURCHASE</option><option value="RENTAL" disabled={!stockAllowed}>RENTAL</option><option value="SERVICE">SERVICE</option></select></label><label>Mechanism<select disabled={pending} value={form.mechanism} onChange={event=>set('mechanism',event.target.value)}><option value="TIERED">TIERED</option><option value="RFQ">RFQ</option></select></label></>}<label>Minimum order<input type="number" min="1" step="1" required disabled={pending} value={form.minOrder} onChange={event=>set('minOrder',event.target.value)}/></label>{!service&&!product&&<label>Stock / capacity<input type="number" min="0" step="1" required disabled={pending||!stockAllowed} value={form.stock} onChange={event=>set('stock',event.target.value)}/></label>}{!stockAllowed&&!service&&!product&&<p role="status">Creation requiring stock/capacity is gated until inventory approval.</p>}<div className="es-product-actions"><button disabled={pending||!form.categoryId||!form.name.trim()||(!product&&!gates.productPersistenceReady)||(!product&&!service&&!stockAllowed)}>Save</button><button type="button" disabled={pending} onClick={onCancel}>Cancel</button></div></form>;
}
function ApiProductManagement({adapter,admin}){
 const [search,setSearch]=useState(''),[type,setType]=useState('ALL'),[mechanism,setMechanism]=useState('ALL'),[status,setStatus]=useState('ALL'),[category,setCategory]=useState(''),[vendor,setVendor]=useState(''),[page,setPage]=useState(1),[limit,setLimit]=useState(20),[revision,setRevision]=useState(0),[list,setList]=useState({loading:true}),[selected,setSelected]=useState(null),[detail,setDetail]=useState({}),[editor,setEditor]=useState(null),[pending,setPending]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
 const gates=adapter.gates??{};
 const query={page,limit,...(search.trim()?{search:search.trim()}:{}),...(type!=='ALL'?{transactionType:type}:{}),...(mechanism!=='ALL'?{mechanism}:{}),...(status!=='ALL'?{moderationStatus:status}:{}),...(category?{categoryId:Number(category)}:{}),...(admin&&vendor?{vendorId:Number(vendor)}:{})};
 const queryKey=JSON.stringify(query);
 useEffect(()=>{let active=true;setList({loading:true});adapter.list(JSON.parse(queryKey)).then(result=>{if(active)setList({data:result});}).catch(reason=>{if(active)setList({error:reason?.message??'Request failed'});});return()=>{active=false;};},[adapter,queryKey,revision]);
 useEffect(()=>{if(selected===null){setDetail({});return undefined;}let active=true;setDetail({loading:true});adapter.detail(selected).then(result=>{if(active)setDetail({data:result});}).catch(reason=>{if(active)setDetail({error:reason?.message??'Request failed'});});return()=>{active=false;};},[adapter,selected,revision]);
 const run=async(action,message)=>{setPending(true);setError('');setNotice('');try{await action();setNotice(message);setEditor(null);setRevision(value=>value+1);}catch(reason){setError(reason?.message??'Request failed');if(reason?.status===409){setEditor(null);setRevision(value=>value+1);}}finally{setPending(false);}};
 const items=list.data?.items??[],pagination=list.data?.pagination;
 const productState=item=>item.isPubliclyVisible?'PUBLIC':item.isPublished?'HIDDEN':item.moderationStatus==='LOCKED'?'RESTRICTED':'DRAFT';
 return <main className="es-product"><ManagementPageHeader eyebrow={admin?'ADMIN CENTER / A04':'VENDOR CENTER / V03 & V04'} title={admin?'Product Moderation':'My Products'} description="API data - mutations follow server feature gates" icon="products"/><section className="es-product-filters"><label>Search<input value={search} onChange={event=>{setSearch(event.target.value);setPage(1);}}/></label><label>Type<select value={type} onChange={event=>{setType(event.target.value);setPage(1);}}><option>ALL</option>{TYPES.map(value=><option key={value}>{value}</option>)}</select></label><label>Mechanism<select value={mechanism} onChange={event=>{setMechanism(event.target.value);setPage(1);}}><option>ALL</option>{MECHANISMS.map(value=><option key={value}>{value}</option>)}</select></label><label>Moderation<select value={status} onChange={event=>{setStatus(event.target.value);setPage(1);}}><option>ALL</option>{['UNLOCKED','LOCKED','REVIEW_REQUIRED'].map(value=><option key={value}>{value}</option>)}</select></label><label>Category ID<input type="number" min="1" value={category} onChange={event=>{setCategory(event.target.value);setPage(1);}}/></label>{admin&&<label>Vendor ID<input type="number" min="1" value={vendor} onChange={event=>{setVendor(event.target.value);setPage(1);}}/></label>}{!admin&&<button type="button" disabled={!gates.productPersistenceReady||pending} onClick={()=>{setError('');setSelected(null);setEditor({kind:'create'});}}>Add product</button>}</section>{error&&<p className="es-product-error" role="alert">{error}</p>}{notice&&<p className="r06-success" role="status">{notice}</p>}{list.loading?<ManagementState status="loading"/>:list.error?<ManagementState status="error" title="Products unavailable" description={list.error} onRetry={()=>setRevision(value=>value+1)}/>:<><div className="es-product-summary"><span>Total {pagination.totalItems}</span><span>Page {pagination.page} of {pagination.totalPages||1}</span></div><div className="es-product-table"><table><thead><tr>{['Product','Vendor','Category','Type','Mechanism','MOQ','Stock / capacity','Status','Action'].map(value=><th key={value}>{value}</th>)}</tr></thead><tbody>{items.map(item=><tr key={item.id}><td>{item.name}<small>{item.id}</small></td><td>{item.vendor.name}</td><td>{item.category.name}</td><td>{item.transactionType??'Unavailable'}</td><td>{item.mechanism}</td><td>{item.minOrder}</td><td>{item.stock??'N/A'}</td><td>{productState(item)}</td><td><button type="button" onClick={()=>{setError('');setSelected(item.id);}}>Detail</button></td></tr>)}</tbody></table></div>{items.length===0&&<ManagementState status="empty" title="No products match this query"/>}<div className="es-product-actions"><button type="button" disabled={page<=1||list.loading} onClick={()=>setPage(value=>value-1)}>Previous</button><button type="button" disabled={!pagination||page>=pagination.totalPages||list.loading} onClick={()=>setPage(value=>value+1)}>Next</button><label>Rows<select value={limit} onChange={event=>{setLimit(Number(event.target.value));setPage(1);}}><option value={20}>20</option><option value={50}>50</option><option value={100}>100</option></select></label></div></>}{(selected!==null||editor?.kind==='create')&&<RefinedDialog title={editor?.kind==='create'?'Add product':'Product #'+selected} busy={pending} wide onClose={()=>{setSelected(null);setEditor(null);}}><div className="r06-modal-content">{error&&<p className="es-product-error" role="alert">{error}</p>}{detail.loading?<ManagementState status="loading"/>:detail.error?<ManagementState status="error" title="Product detail unavailable" description={detail.error} onRetry={()=>setRevision(value=>value+1)}/>:detail.data&&<section className="es-product-detail"><h2>{detail.data.name}</h2><p>{detail.data.description??'No specifications'} - {detail.data.category.name} - {detail.data.mechanism}</p><p>Indicative price: {money(detail.data.startingPrice)} - {detail.data.rentalPriceUnit??'Per unit'} - Moderation: {detail.data.moderationStatus}</p><p>Publication: {detail.data.isPubliclyVisible?'Visible':detail.data.isPublished?'Published':'Draft'}</p><div className="es-product-actions">{!admin&&<><button type="button" disabled={!gates.productPersistenceReady||pending} onClick={()=>setEditor({kind:'edit',product:detail.data})}>Edit</button>{gates.inventoryMutationReady&&['PURCHASE','RENTAL'].includes(detail.data.transactionType)&&Number.isSafeInteger(detail.data.stock)&&
<button type="button" disabled={pending} onClick={()=>setEditor({kind:'inventory',product:detail.data})}>Adjust stock / capacity</button>}
{detail.data.mechanism==='TIERED'&&<button type="button" disabled={!gates.productPersistenceReady||pending} onClick={()=>setEditor({kind:'tiers',product:detail.data})}>Edit pricing tiers</button>}<button type="button" disabled={!gates.productPersistenceReady||!gates.marketplaceVisibilityReady||!gates.productPublicationReady||pending} onClick={()=>run(()=>adapter.publication(selected,!detail.data.isPublished),'Publication request completed; reloading from server.')}>{detail.data.isPublished?'Unpublish':'Publish'}</button></>}{admin&&<button type="button" disabled={!gates.productPersistenceReady||!gates.marketplaceVisibilityReady||!gates.productModerationReady||pending} onClick={()=>run(()=>adapter.moderation(selected,detail.data.moderationStatus!=='LOCKED'),'Moderation request completed; reloading from server.')}>{detail.data.moderationStatus==='LOCKED'?'Unlock':'Restrict'}</button>}</div>{detail.data.mechanism==='TIERED'&&<section className="r06-tier-summary"><h3>Pricing tiers</h3>{detail.data.priceTiers.length?<div className="r06-table-scroll"><table className="r06-tier-table"><thead><tr><th>Minimum</th><th>Maximum</th><th>Unit price</th></tr></thead><tbody>{detail.data.priceTiers.map((tier,index)=><tr key={index}><td>{tier.minQty}</td><td>{tier.maxQty??'Unlimited'}</td><td>{money(tier.unitPrice)}</td></tr>)}</tbody></table></div>:<p>No pricing tiers.</p>}</section>}</section>}{editor?.kind==='create'&&<ApiProductForm gates={gates} pending={pending} onCancel={()=>setEditor(null)} onSave={body=>run(()=>adapter.create(body),'Draft created; reloading from server.')}/ >}{editor?.kind==='edit'&&<ApiProductForm product={editor.product} gates={gates} pending={pending} onCancel={()=>setEditor(null)} onSave={body=>run(()=>adapter.update(editor.product,body),'Product updated; reloading from server.')}/ >}{editor?.kind==='inventory'&&<form className="es-product-form" key={editor.product.stock} onSubmit={event=>{
  event.preventDefault();
  const stock=Number(new FormData(event.currentTarget).get('stock'));
  run(()=>adapter.adjustStock(editor.product,stock),'Inventory updated.');
}}>
  <label>Stock / capacity<input name="stock" type="number" min="0" step="1" required defaultValue={editor.product.stock} disabled={pending}/></label>
  <button disabled={pending}>Save</button>
</form>}
{editor?.kind==='tiers'&&<><TierEditor live product={{...editor.product,tiers:editor.product.priceTiers}} onSave={tiers=>run(()=>adapter.replaceTiers(editor.product,tiers),'Pricing tiers updated; reloading from server.')}/><button type="button" onClick={()=>setEditor(null)}>Cancel tier editing</button></>}</div></RefinedDialog>}</main>;
}
function MockProductManagement({adapter,admin=false}){
 const [rev,setRev]=useState(0),[query,setQuery]=useState(''),[type,setType]=useState('ALL'),[mechanism,setMechanism]=useState('ALL'),[status,setStatus]=useState('ALL'),[category,setCategory]=useState('ALL'),[selected,setSelected]=useState(null),[editor,setEditor]=useState(null),[error,setError]=useState(''),[notice,setNotice]=useState('');
 useEffect(()=>adapter?.subscribe?.(()=>setRev(v=>v+1)),[adapter]);
 let rows=[],cats=[],detail=null,loadError='';try{if(adapter?.mode!=='MOCK'||adapter.role!==(admin?'ADMIN':'VENDOR'))throw Error('Explicit authorized MOCK adapter required.');rows=adapter.list();cats=adapter.categories();if(selected!==null)detail=adapter.detail(selected);}catch(e){loadError=e.message;}
 const run=(action,msg)=>{setError('');setNotice('');try{action();setRev(v=>v+1);setNotice(msg);}catch(e){setError(e.message);}};
 const state=p=>p.adminRestricted?'ADMIN_RESTRICTED':p.publicVisible?'PUBLIC':p.vendorActive?'HIDDEN':'INACTIVE';
 const filtered=rows.filter(p=>`${p.name} ${p.vendorName} ${p.id}`.toLowerCase().includes(query.toLowerCase())&&(type==='ALL'||p.transactionType===type)&&(mechanism==='ALL'||p.mechanism===mechanism)&&(status==='ALL'||state(p)===status)&&(category==='ALL'||String(p.categoryId)===category));
 return <main className="es-product"><ManagementPageHeader eyebrow={admin?'ADMIN CENTER / A04':'VENDOR CENTER / V03 & V04'} title={admin?'Product Moderation':'My Products'} description="Explicit MOCK • memory-only • no backend requests" icon="products" isMock/>
 {loadError?<ManagementState status="error" description={loadError}/>:<><div className="es-product-summary"><span>Total {rows.length}</span><span>Public {rows.filter(p=>p.publicVisible).length}</span><span>Restricted {rows.filter(p=>p.adminRestricted).length}</span></div><div className="es-product-filters"><label>Search<input value={query} onChange={e=>setQuery(e.target.value)}/></label>{[['Type',type,setType,TYPES],['Mechanism',mechanism,setMechanism,MECHANISMS],['Status',status,setStatus,['PUBLIC','INACTIVE','HIDDEN','ADMIN_RESTRICTED']]].map(([label,value,set,options])=><label key={label}>{label}<select value={value} onChange={e=>set(e.target.value)}><option>ALL</option>{options.map(o=><option key={o}>{o}</option>)}</select></label>)}<label>Category<select value={category} onChange={e=>setCategory(e.target.value)}><option>ALL</option>{cats.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></label>{!admin&&<button onClick={()=>{setEditor({kind:'create'});setSelected(null);setError('')}}>Add product</button>}</div>
 {!detail&&editor?.kind!=='create'&&error&&
    <p className="es-product-error" role="alert">{error}</p>}
   {!detail&&editor?.kind!=='create'&&notice&&
    <p className="r06-success" role="status">{notice}</p>}
 <div className="es-product-table"><table><thead><tr>{['Product','Vendor','Category','Type','Mechanism','MOQ','Stock / capacity','Status','Action'].map(x=><th key={x}>{x}</th>)}</tr></thead><tbody>{filtered.map(p=><tr key={p.id}><td>{p.name}<small>{p.id}</small></td><td>{p.vendorName}</td><td>{cats.find(c=>c.id===p.categoryId)?.name}</td><td>{p.transactionType}</td><td>{p.mechanism}</td><td>{p.minOrder}</td><td>{p.stock??'N/A'}</td><td>{state(p)}</td><td><button onClick={()=>{setSelected(p.id);setEditor(null);setError('')}}>Detail</button></td></tr>)}</tbody></table></div>{!filtered.length&&<ManagementState status="empty" title="No matching products"/>}
 {(detail||editor?.kind==='create')&&
    <RefinedDialog
      title={editor?.kind==='create'
        ? 'Add Product'
        : editor?.kind==='edit'
          ? 'Edit Product'
          : editor?.kind==='tiers'
            ? 'Pricing Tiers'
            : 'Product Details'}
      wide
      onClose={()=>{
        setSelected(null);
        setEditor(null);
        setError('');
      }}>
      <div className="r06-modal-content">
        {error&&<p className="es-product-error" role="alert">{error}</p>}
        {notice&&<p className="r06-success" role="status">{notice}</p>}
        {detail&&<section className="es-product-detail"><h2>{detail.name}</h2><p>{detail.description||'No specifications'} · {detail.unit} · {state(detail)}</p><p>Indicative price: {money(detail.startingPrice)} · {detail.rentalPriceUnit??'Per unit'} · Eligible: {String(detail.eligible)}</p><p>Publication intent: {String(detail.vendorActive)} · Admin restricted: {String(detail.adminRestricted)}</p><div className="es-product-actions"><button onClick={()=>{setSelected(null);setEditor(null)}}>Close</button>{admin?<button disabled={detail.adminRestricted} onClick={()=>{if(window.confirm('Restrict this MOCK listing? Vendor cannot bypass.'))run(()=>adapter.restrict(detail.id,detail.version),'MOCK restriction applied.')}}>Restrict product</button>:<><button onClick={()=>setEditor({kind:'edit',snapshot:detail})}>Edit</button><button disabled={!detail.vendorActive&&(!detail.eligible||detail.adminRestricted||detail.mechanism==='TIERED'&&!detail.tiers.length)} onClick={()=>{if(window.confirm('Change MOCK publication?'))run(()=>adapter.publication(detail.id,detail.version,!detail.vendorActive),'Publication updated.')}}>{detail.vendorActive?'Deactivate':'Publish'}</button>{detail.mechanism==='TIERED'&&<button onClick={()=>setEditor({kind:'tiers',snapshot:detail})}>Edit pricing tiers</button>}</>}</div>
{detail.mechanism==='TIERED'&&
  <section className="r06-tier-summary">
    <h3>Pricing Tiers</h3>
    {detail.tiers.length?
      <div className="r06-table-scroll">
        <table className="r06-tier-table">
          <thead><tr>
            <th>Minimum qty</th>
            <th>Maximum qty</th>
            <th>Unit price</th>
          </tr></thead>
          <tbody>
            {detail.tiers.map((t,i)=>
              <tr key={i}>
                <td>{t.minQty}</td>
                <td>{t.maxQty??'Unlimited'}</td>
                <td>{money(t.unitPrice)}</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      :<p>No pricing tiers configured.</p>}
  </section>
}{admin&&<p>MOCK audit: {adapter.history(detail.id).map(a=>`${a.action} (${a.timestamp})`).join(' · ')}</p>}</section>}
 {editor?.kind==='create'&&<ProductForm key="create" categories={cats} onCancel={()=>setEditor(null)} onSave={input=>run(()=>{const p=adapter.create(input);setSelected(p.id);setEditor(null)},'Draft created.')}/>}{editor?.kind==='edit'&&<ProductForm key={`edit-${editor.snapshot.id}`} product={editor.snapshot} categories={cats} onCancel={()=>setEditor(null)} onSave={input=>run(()=>{adapter.update(editor.snapshot.id,editor.snapshot.version,input);setEditor(null)},'Product saved.')}/>}{editor?.kind==='tiers'&&<><TierEditor key={`tiers-${editor.snapshot.id}`} product={editor.snapshot} onSave={tiers=>run(()=>{adapter.replaceTiers(editor.snapshot.id,editor.snapshot.version,tiers);setEditor(null)},'Tiers saved.')}/><button onClick={()=>setEditor(null)}>Cancel tier editing</button></>}
      </div>
    </RefinedDialog>}
 </>}</main>;
}

export default function ProductManagement({adapter,admin=false}){
 return adapter?.mode==='API'
  ? <ApiProductManagement adapter={adapter} admin={admin}/>
  : <MockProductManagement adapter={adapter} admin={admin}/>;
}
