import {fail,keys,integer,EDIT_FIELDS,normalizeProduct,validateTiers,visible,eligible} from './productRules.js';
const clone=structuredClone;
// Trusted composition root injects existing MOCK integration. No network/persistence.
export function createMockProductRepository({integration,categories}){
 if(integration?.mode!=='MOCK'||!Array.isArray(categories)||!categories.length)fail('CONFIG','Explicit MOCK integration and categories required.');
 const cats=clone(categories);if(cats.some(c=>!integer(c.id,1)||typeof c.name!=='string'||!c.name.trim())||new Set(cats.map(c=>c.id)).size!==cats.length)fail('CONFIG','Invalid categories.');
 const records=new Map(),audit=[],listeners=new Set();let nextId=1,revision=0;
 function notify(){revision++;for(const fn of [...listeners])try{fn()}catch{ /* observers cannot undo mutation */ }}
 function subscribe(fn){listeners.add(fn);const off=integration.subscribe(fn);return()=>{listeners.delete(fn);off()};}
 function project(p,store){return {...clone(p),vendorName:store?.storeName??'Unavailable',publicVisible:visible(p,store),eligible:eligible(store)};}
 function lookup(id){const p=records.get(id);if(!p)fail('NOT_FOUND','Product not found.');return p;}
 function version(p,v){if(p.version!==v)fail('CONFLICT','Product changed. Review current data.');}
 function save(p,actor,action){records.set(p.id,p);audit.push({productId:p.id,actorId:actor.id,action,timestamp:new Date().toISOString(),version:p.version});notify();}
 function openVendor(userId){const session=integration.openVendorSession(userId);
  function store(){session.assertAccess();const s=session.repository.getVendorByOwnerId(userId);if(!s)fail('NO_STORE','Create your store profile first.');return s;}
  function owned(id,s){const p=lookup(id);if(p.vendorId!==s.id)fail('NOT_FOUND','Product not found.');return p;}
  return Object.freeze({mode:'MOCK',role:'VENDOR',subscribe,getRevision:()=>revision+integration.getRevision(),categories:()=>{store();return clone(cats)},
   list:()=>{const s=store();return [...records.values()].filter(p=>p.vendorId===s.id).map(p=>project(p,s))},
   detail:id=>{const s=store();return project(owned(id,s),s)},
   create(input){const s=store();keys(input,[...EDIT_FIELDS,'transactionType']);const normalized=normalizeProduct(input,cats);const p={...normalized,id:`MOCK-P-${nextId++}`,vendorId:s.id,tiers:[],vendorActive:false,adminRestricted:false,version:0};save(p,session.actor,'CREATE');return project(p,s)},
   update(id,expectedVersion,changes){const s=store(),p=owned(id,s);version(p,expectedVersion);keys(changes,EDIT_FIELDS);if(!Object.keys(changes).length)fail('VALIDATION','No changes.');const n=normalizeProduct({...p,...changes},cats);if(p.transactionType==='RENTAL'&&n.stock<p.stock)fail('CAPACITY_UNAVAILABLE','Rental capacity reduction requires authoritative reservation data.');if(n.mechanism!==p.mechanism)fail('VALIDATION','Mechanism changes deferred pending contract.');validateTiers(p.tiers,n.minOrder);const updated={...p,...n,version:p.version+1};save(updated,session.actor,'EDIT');return project(updated,s)},
   replaceTiers(id,expectedVersion,tiers){const s=store(),p=owned(id,s);version(p,expectedVersion);if(p.mechanism!=='TIERED')fail('VALIDATION','RFQ has no tiers.');const normalized=validateTiers(tiers,p.minOrder);if(p.vendorActive&&!normalized.length)fail('VALIDATION','Deactivate before removing all tiers.');const updated={...p,tiers:normalized,version:p.version+1};save(updated,session.actor,'REPLACE_TIERS');return project(updated,s)},
   publication(id,expectedVersion,active){const s=store(),p=owned(id,s);version(p,expectedVersion);if(typeof active!=='boolean'||active===p.vendorActive)fail('VALIDATION','Invalid publication transition.');if(active&&(!eligible(s)||p.adminRestricted||p.mechanism==='TIERED'&&!p.tiers.length))fail('FORBIDDEN','Publication unavailable: eligibility, moderation or pricing.');const updated={...p,vendorActive:active,version:p.version+1};save(updated,session.actor,active?'PUBLISH':'DEACTIVATE');return project(updated,s)}
  });
 }
 function openAdmin(userId){const workspace=integration.openAdminWorkspace(userId);const guard=()=>{integration.openAdminWorkspace(userId);};const store=p=>workspace.vendorRepository.getVendor(p.vendorId);
  return Object.freeze({mode:'MOCK',role:'ADMIN',subscribe,getRevision:()=>revision+integration.getRevision(),categories:()=>{guard();return clone(cats)},list:()=>{guard();return [...records.values()].map(p=>project(p,store(p)))},detail:id=>{guard();const p=lookup(id);return project(p,store(p))},history:id=>{guard();lookup(id);return clone(audit.filter(a=>a.productId===id))},restrict(id,expectedVersion){guard();const p=lookup(id);version(p,expectedVersion);if(p.adminRestricted)fail('CONFLICT','Already restricted.');const updated={...p,adminRestricted:true,vendorActive:false,version:p.version+1};save(updated,workspace.actor,'ADMIN_RESTRICT');return project(updated,store(updated))}});
 }
 return Object.freeze({mode:'MOCK',openVendor,openAdmin});
}
