// Internal MOCK model, not an HTTP DTO. No production schema changes.
export class ProductError extends Error { constructor(code,message){super(message);this.code=code;} }
export const fail=(code,message)=>{throw new ProductError(code,message)};
export const TYPES=Object.freeze(['PURCHASE','RENTAL','SERVICE']);
export const MECHANISMS=Object.freeze(['TIERED','RFQ']);
export const integer=(v,min=0)=>Number.isSafeInteger(v)&&v>=min;
export function keys(value,allowed){if(!value||Object.getPrototypeOf(value)!==Object.prototype||Object.keys(value).some(k=>!allowed.includes(k)))fail('VALIDATION','Unknown or invalid fields.');}
function text(v,label,max,optional=false){if(optional&&(v===null||v===''))return null;if(typeof v!=='string'||!v.trim()||v.trim().length>max||/\u0000/.test(v))fail('VALIDATION',`Invalid ${label}.`);return v.trim();}
export const EDIT_FIELDS=Object.freeze(['name','description','categoryId','unit','mechanism','minOrder','startingPrice','stock']);
export function normalizeProduct(p,categories){
 const name=text(p.name,'name',120),description=text(p.description,'description',2000,true),unit=text(p.unit,'unit',40);
 if(!TYPES.includes(p.transactionType)||!MECHANISMS.includes(p.mechanism)||!categories.some(c=>c.id===p.categoryId)||!integer(p.minOrder,1))fail('VALIDATION','Invalid type, mechanism, category or MOQ.');
 if(p.transactionType==='SERVICE'?p.stock!==null:!integer(p.stock))fail('VALIDATION','Stock/capacity must match transaction type.');
 if(p.startingPrice!==null&&!integer(p.startingPrice))fail('VALIDATION','Price must be nonnegative integer IDR or null.');
 return {name,description,categoryId:p.categoryId,unit,transactionType:p.transactionType,mechanism:p.mechanism,minOrder:p.minOrder,startingPrice:p.startingPrice,stock:p.stock,rentalPriceUnit:p.transactionType==='RENTAL'?'DAY':null};
}
export function validateTiers(tiers,moq){
 if(!Array.isArray(tiers)||!integer(moq,1))fail('VALIDATION','Invalid tiers or MOQ.');
 const sorted=tiers.map(t=>{keys(t,['minQty','maxQty','unitPrice']);if(!integer(t.minQty,1)||t.minQty<moq||!(t.maxQty===null||integer(t.maxQty,t.minQty))||!integer(t.unitPrice))fail('VALIDATION','Invalid tier bounds or IDR price.');return {...t};}).sort((a,b)=>a.minQty-b.minQty);
 for(let i=1;i<sorted.length;i++)if(sorted[i-1].maxQty===null||sorted[i-1].maxQty>=sorted[i].minQty)fail('VALIDATION','Pricing tiers overlap.');
 return sorted;
}
export function estimate(p,qty,days=1){
 if(!integer(qty,1)||qty<p.minOrder)fail('VALIDATION','Quantity below MOQ or invalid.');
 if(p.transactionType==='RENTAL'&&!integer(days,1))fail('VALIDATION','Rental days must be positive integer.');
 if(p.mechanism==='RFQ')return null;
 const matches=validateTiers(p.tiers,p.minOrder).filter(t=>t.minQty<=qty&&(t.maxQty===null||qty<=t.maxQty));
 if(matches.length!==1)return null;
 const total=qty*matches[0].unitPrice*(p.transactionType==='RENTAL'?days:1);
 if(!integer(total))fail('VALIDATION','Estimate exceeds safe integer range.');return total;
}
export function eligible(store){return store?.accountStatus==='ACTIVE'&&store?.verificationStatus==='VERIFIED';}
export function visible(p,store){return !!(p.vendorActive&&!p.adminRestricted&&TYPES.includes(p.transactionType)&&eligible(store));}
