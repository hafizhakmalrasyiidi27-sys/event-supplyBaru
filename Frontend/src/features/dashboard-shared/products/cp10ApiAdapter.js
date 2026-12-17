import {integer,productWrite,productQuery,mapProduct,mapProductList,validateApiTiers} from './cp10Contract.js';
function apiNotAvailable(){return Object.assign(new Error('API_NOT_AVAILABLE'),{code:'API_NOT_AVAILABLE'});}
function requireGate(ready){if(ready!==true)throw apiNotAvailable();}
export function createProductApiAdapter(options={}){
 const {role,transport,runtimeReady,productPersistenceReady,inventoryMutationReady,marketplaceVisibilityReady,productPublicationReady,productModerationReady}=options;
 if(options.mode!=='API'||runtimeReady!==true||!['ADMIN','VENDOR'].includes(role)||typeof transport!=='function')throw apiNotAvailable();
 const contract=createProductContractTestAdapter({...options,mode:'CONTRACT_TEST'});
 return Object.freeze({...contract,mode:'API',gates:Object.freeze({productPersistenceReady:productPersistenceReady===true,inventoryMutationReady:inventoryMutationReady===true,marketplaceVisibilityReady:marketplaceVisibilityReady===true,productPublicationReady:productPublicationReady===true,productModerationReady:productModerationReady===true}),
    create:async body=>{requireGate(productPersistenceReady);if(Object.hasOwn(body??{},'stock'))requireGate(inventoryMutationReady);return contract.create(body);},
    update:async (snapshot,body)=>{requireGate(productPersistenceReady);if(Object.hasOwn(body??{},'stock')||Object.hasOwn(body??{},'expectedCapacity'))requireGate(inventoryMutationReady);return contract.update(snapshot,body);},
    adjustStock: async (snapshot, stock) => {
      requireGate(productPersistenceReady);
      requireGate(inventoryMutationReady);
      if (!integer(stock) || !integer(snapshot.stock)) throw new TypeError('Invalid stock or capacity');
      return snapshot.transactionType === 'RENTAL'
        ? contract.update(snapshot, { expectedCapacity: snapshot.stock, stock })
        : contract.adjustPurchaseStock(snapshot, stock);
    },
    replaceTiers:async (snapshot,tiers)=>{requireGate(productPersistenceReady);return contract.replaceTiers(snapshot,tiers);},
    publication:async (id,isPublished)=>{requireGate(productPersistenceReady);requireGate(marketplaceVisibilityReady);requireGate(productPublicationReady);return contract.publication(id,isPublished);},
    moderation:async (id,locked)=>{requireGate(productPersistenceReady);requireGate(marketplaceVisibilityReady);requireGate(productModerationReady);return contract.moderation(id,locked);}
 });
}
export function createProductContractTestAdapter({role,transport,mode}={}){
 if(mode!=='CONTRACT_TEST'||!['ADMIN','VENDOR'].includes(role)||typeof transport!=='function')throw Error('API_NOT_AVAILABLE');
 const base=role==='ADMIN'?'/admin/products':'/vendor/products';
 const path=id=>{if(!integer(id,1))throw TypeError('Numeric ID required');return `${base}/${id}`;};
 const vendor=()=>{if(role!=='VENDOR')throw Error('FORBIDDEN');};
 async function send(endpoint,method='GET',body,allow204=false,map=x=>x){const r=await transport(endpoint,{method,requiresAuth:true,...(body===undefined?{}:{body})});if(r?.status===204&&allow204&&r.data===undefined)return {kind:'COMMITTED_NO_CONTENT',reloadRequired:true,repairMayBeRequired:true};if(r?.status!==(method==='POST'?201:200))throw Error('Unexpected response status');return map(r.data);}
 return Object.freeze({mode,role,list:q=>send(base+productQuery(q,role),'GET',undefined,false,mapProductList),detail:id=>send(path(id),'GET',undefined,false,x=>mapProduct(x,{detail:true,id})),create:body=>{vendor();return send(base,'POST',productWrite(body,{create:true}),false,x=>mapProduct(x,{detail:true}));},update:(snapshot,body)=>{vendor();return send(path(snapshot.id),'PATCH',productWrite(body,{snapshot}),false,x=>mapProduct(x,{detail:true,id:snapshot.id}));},adjustPurchaseStock:(snapshot,stock)=>{vendor();if(snapshot.transactionType!=='PURCHASE')throw new TypeError('Purchase product required');return send(path(snapshot.id)+'/inventory','PATCH',{expectedStock:snapshot.stock,stock},false,x=>mapProduct(x,{detail:true,id:snapshot.id}));},replaceTiers:(snapshot,tiers)=>{vendor();if(snapshot.mechanism!=='TIERED')throw Error('PRODUCT_NOT_TIERED');return send(path(snapshot.id)+'/price-tiers','PUT',{priceTiers:validateApiTiers(tiers,snapshot.minOrder,{published:snapshot.isPublished})},false,x=>mapProduct(x,{detail:true,id:snapshot.id}));},publication:(id,isPublished)=>{vendor();if(typeof isPublished!=='boolean')throw TypeError('Boolean required');return send(path(id)+'/publication','PATCH',{isPublished},!isPublished,x=>mapProduct(x,{detail:true,id}));},moderation:(id,locked)=>{if(role!=='ADMIN')throw Error('FORBIDDEN');if(typeof locked!=='boolean')throw TypeError('Boolean required');return send(path(id)+'/moderation','PATCH',{locked},true,x=>mapProduct(x,{detail:true,id}));}});
}
