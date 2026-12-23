type VercelRequest = { method?: string; query?: Record<string,string|string[]|undefined>; headers: Record<string,string|string[]|undefined> };
type VercelResponse = { status(code:number):VercelResponse; setHeader(name:string,value:string):VercelResponse; end(body?:string):void };
export default async function handler(req:VercelRequest,res:VercelResponse) {
  if(req.method!=="GET"&&req.method!=="HEAD"){res.setHeader("Allow","GET, HEAD");return res.status(405).end("Method Not Allowed");}
  const raw=req.query?.slug;
  const slug=Array.isArray(raw)?raw[0]:raw;
  if(!slug){res.setHeader("Cache-Control","no-store");return res.status(400).end(JSON.stringify({error:"invalid_slug"}));}
  const base=process.env.SUPABASE_PUBLIC_ARTICLE_URL||"https://fqqdpngmftoddffvdukn.supabase.co/functions/v1/public-article";
  const target=new URL(base);target.searchParams.set("slug",slug);
  try{
    const upstream=await fetch(target,{method:req.method,signal:AbortSignal.timeout(10_000)});
    for(const name of ["cache-control","content-type","etag"]){const value=upstream.headers.get(name);if(value)res.setHeader(name,value);}
    res.setHeader("X-Content-Type-Options","nosniff");
    return res.status(upstream.status).end(req.method==="HEAD"?"":await upstream.text());
  }catch(error){
    console.error("[vercel-public-article] upstream unavailable",error instanceof Error?error.message:"unknown");
    res.setHeader("Cache-Control","no-store");res.setHeader("Content-Type","application/json; charset=utf-8");
    return res.status(503).end(JSON.stringify({error:"public_article_temporarily_unavailable"}));
  }
}
