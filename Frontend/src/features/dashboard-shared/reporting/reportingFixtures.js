import {createMockDashboardIntegration} from '../data/mockDashboardIntegration.js';
import {createMockReportingRepository} from './mockReportingRepository.js';
export const DEFAULT_PERIOD={startDate:'2026-10-01',endDate:'2026-12-31'};
export function createReportingFixtures(){
 const users=[['ADMIN','ADMIN','ACTIVE'],['A','VENDOR','ACTIVE'],['B','VENDOR','ACTIVE'],['P','VENDOR','ACTIVE'],['S','VENDOR','SUSPENDED'],['N','VENDOR','ACTIVE'],['STUDENT','STUDENT','ACTIVE']].map(([id,role,accountStatus])=>({id:'REPORT-'+id,role,accountStatus,name:'Demo '+id,email:id.toLowerCase()+'@example.invalid',version:0}));
 const vendors=users.filter(u=>u.role==='VENDOR'&&u.id!=='REPORT-N').map((u,i)=>({id:'STORE-'+i,storeName:'Demo Store '+u.id.slice(7),owner:{id:u.id,name:u.name,email:u.email},verificationStatus:i===2?'PENDING':'VERIFIED',accountStatus:u.accountStatus,isMock:true}));
 const integration=createMockDashboardIntegration({initialUsers:users,initialVendors:vendors});
 const products=[{id:'P1',vendorId:'STORE-0',publicVisible:true},{id:'P2',vendorId:'STORE-0',publicVisible:false},{id:'P3',vendorId:'STORE-1',publicVisible:true},{id:'P4',vendorId:'STORE-2',publicVisible:false}];
 const order=(id,vendorId,status,total,createdAt,completion=null,extra={})=>({id,code:id,vendorId,status,total,createdAt,deletedAt:null,items:[],history:completion?[{status:'COMPLETED',timestamp:completion}]:[],...extra});
 const orders=[order('O1','STORE-0','COMPLETED',200000,'2026-09-30T16:00:00Z','2026-10-01T00:00:00Z'),order('O2','STORE-0','COMPLETED',400000,'2026-11-01T00:00:00Z','2026-11-03T00:00:00Z'),order('O3','STORE-0','PENDING',100000,'2026-12-01T00:00:00Z'),order('O4','STORE-0','WAITING_QUOTE',null,'2026-12-02T00:00:00Z',null,{items:[{mechanism:'RFQ',quotations:[]}]}),order('O5','STORE-1','COMPLETED',900000,'2026-12-01T00:00:00Z','2026-12-03T00:00:00Z'),order('O6','STORE-1','CANCELLED',50000,'2026-12-02T00:00:00Z'),order('O7','STORE-0','COMPLETED',999999,'2026-12-01T00:00:00Z','2026-12-03T00:00:00Z',{deletedAt:'2026-12-04T00:00:00Z'})];
 const reviews=[{id:'R1',vendorId:'STORE-0',orderId:'O1',rating:5,comment:'Demo: pelayanan baik',createdAt:'2026-10-02T00:00:00Z',published:true},{id:'R2',vendorId:'STORE-0',orderId:'O2',rating:3,comment:'Demo: cukup baik',createdAt:'2026-11-04T00:00:00Z',published:true},{id:'R3',vendorId:'STORE-1',orderId:'O5',rating:4,comment:'Demo: tepat waktu',createdAt:'2026-12-04T00:00:00Z',published:true}];
 const audit=[{id:'E1',source:'ORDER',targetId:'O1',actorId:'REPORT-A',actorRole:'VENDOR',action:'COMPLETE_ORDER',result:'SUCCESS',timestamp:'2026-10-01T00:00:00Z'},{id:'E2',source:'PRODUCT',targetId:'P4',actorId:'REPORT-P',actorRole:'VENDOR',action:'PUBLISH_PRODUCT',result:'DENIED',timestamp:'2026-12-01T00:00:00Z'}];
 const repository=createMockReportingRepository({integration,readProducts:()=>products,readOrders:()=>orders,readReviews:()=>reviews,readAudit:()=>audit});
 return {repository,integration,products,orders,reviews,audit};
}
