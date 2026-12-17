import {createMockDashboardIntegration} from '../data/mockDashboardIntegration.js';
import {createMockProductRepository} from './mockProductRepository.js';
export function createProductMockFixture(){
 const initialUsers=[['MOCK-ADMIN','ADMIN','ACTIVE'],['MOCK-VENDOR-A','VENDOR','ACTIVE'],['MOCK-VENDOR-B','VENDOR','ACTIVE'],['MOCK-VENDOR-P','VENDOR','ACTIVE'],['MOCK-VENDOR-S','VENDOR','SUSPENDED']].map(([id,role,accountStatus])=>({id,role,accountStatus,name:id,email:`${id.toLowerCase()}@example.invalid`,version:0}));
 const initialVendors=initialUsers.filter(u=>u.role==='VENDOR').map((u,i)=>({id:`MOCK-STORE-${i+1}`,storeName:`Fixture Store ${i+1}`,owner:{id:u.id,name:u.name,email:u.email},verificationStatus:i===2?'PENDING':'VERIFIED',accountStatus:u.accountStatus,address:null,description:null,isMock:true}));
 const integration=createMockDashboardIntegration({initialUsers,initialVendors});
 const repository=createMockProductRepository({integration,categories:[{id:1,name:'Equipment (DEMO)'},{id:2,name:'Decoration (DEMO)'},{id:3,name:'Services (DEMO)'}]});
 return {integration,repository};
}
export const draft=(changes={})=>({name:'Fixture Banner',description:'Synthetic listing',categoryId:1,unit:'unit',transactionType:'PURCHASE',mechanism:'TIERED',minOrder:1,startingPrice:null,stock:20,...changes});
