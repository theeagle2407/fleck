import { Gateway, uuid } from './gateway.mjs';
import { verifyPurchaseReceipt } from './receipt.mjs';

const gateway=new Gateway(null);
const session={address:null,available:false,reviewOnly:true,offers:[],boxes:[],purchases:[],
  stats:{purchases:0,gifts:0,opened:0},basketRecipes:[],giftPlans:[]};

export default {
  async fetch(request) {
    if(request.method!=='GET')return Response.json({error:'The public demo accepts read requests.'},
      {status:405,headers:{Allow:'GET'}});
    const url=new URL(request.url);
    const [,,path,id]=url.pathname.split('/');
    const resource=url.searchParams.get('view')??path;
    try {
      if(resource==='session')return Response.json(session,{headers:{'Cache-Control':'no-store'}});
      if(resource==='community')return Response.json({
        totals:{boxes:0,opened:0,collectors:0},board:[],today:new Date().toISOString().slice(0,10),
        points:{checkin:5,trade:20,open:10},profile:null
      });
      const headers={'Cache-Control':'public, max-age=15, s-maxage=30, stale-while-revalidate=60'};
      if(resource==='catalog')return Response.json(await gateway.catalog(),{headers});
      if(resource==='receipt')return Response.json(await verifyPurchaseReceipt());
      const asset=url.searchParams.get('asset')??id;
      if(resource==='price' && uuid.test(asset || ''))return Response.json(await gateway.price(asset),{headers});
      return Response.json({error:'This route is unavailable in the public demo.'},{status:404});
    } catch(error) {
      const status=error.status>=400 && error.status<600?error.status:502;
      return Response.json({error:error.status?error.message:'The data source is temporarily unavailable.'},{status});
    }
  }
};
