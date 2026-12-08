import { marketplaceAuthorizedSellerKey, marketplaceMaxPages, marketplacePageSize, marketplaceProductIdSort, marketplaceProductLines } from "./tcg-marketplace-page";

const upstreamUrl="https://mp-search-api.tcgplayer.com/v1/search/request?q=&isList=true&mpfev=1953";
const maxBodyBytes=512;
const json=(error: string,status: number,extra?: {upstreamStatus: number},headers?: Headers)=>
  Response.json({error,...extra},{status,headers});

async function readPage(request: Request) {
  if (!request.body || Number(request.headers.get("Content-Length"))>maxBodyBytes) return null;
  const reader=request.body.getReader(),decoder=new TextDecoder();
  let bytes=0, text="";
  try {
    for (;;) {
      const {value,done}=await reader.read();
      if (done) break;
      bytes+=value.byteLength;
      if (bytes>maxBodyBytes) {await reader.cancel();return null;}
      text+=decoder.decode(value,{stream:true});
    }
    const parsed=JSON.parse(text+decoder.decode()) as {sellerKey?: unknown;productLine?: unknown;from?: unknown;sort?: unknown} | null;
    if (!parsed) return null;
    const {sellerKey,productLine,from,sort}=parsed;
    if (Object.keys(parsed).length!==(sort===undefined?3:4) ||
        (sort!==undefined && sort!==marketplaceProductIdSort)) return null;
    if (typeof sellerKey!=="string" || !/^[a-z0-9_-]{1,80}$/.test(sellerKey) ||
        !marketplaceProductLines.some(line=>line===productLine) ||
        typeof from!=="number" || !Number.isInteger(from) || from<0 ||
        from%marketplacePageSize || from>=marketplacePageSize*marketplaceMaxPages) return null;
    return {sellerKey,productLine,from,sort};
  } catch {return null;}
  finally {reader.releaseLock();}
}

export async function relayMarketplacePage(request: Request, permitted: boolean) {
  if (request.method!=="POST") return json("Use POST to request an inventory page.",405);
  if (!permitted) return json("Live inventory refresh requires TCGplayer’s permission.",503);
  if (new URL(request.url).search) return json("Invalid storefront page request.",400);
  const page=await readPage(request);
  if (!page) return json("Invalid storefront page request.",400);
  if (page.sellerKey!==marketplaceAuthorizedSellerKey) return json("Live refresh is authorized only for Jerni TCG.",403);
  const {sellerKey,productLine,from,sort}=page;
  let upstream: Response;
  try {
    upstream=await fetch(upstreamUrl,{
      method:"POST",headers:{"Content-Type":"application/json"},redirect:"manual",
      signal:AbortSignal.any([request.signal,AbortSignal.timeout(10_000)]),
      body:JSON.stringify({
        algorithm:"revenue_synonym_v2",from,size:marketplacePageSize,
        filters:{term:{productLineName:[productLine]},range:{},match:{}},
        listingSearch:{filters:{term:{sellerStatus:"Live",sellerKey:[sellerKey],channelId:0},
          range:{quantity:{gte:1}},exclude:{channelExclusion:0}}},
        context:{shippingCountry:"US"},settings:{useFuzzySearch:true},
        // Keep the ordering for an older tab that already requested its first page.
        sort:{field:sort??"product-sorting-name",order:"asc"},
      }),
    });
  } catch {
    return json("The Worker could not connect to the TCGplayer marketplace.",502);
  }
  const headers=new Headers({"Cache-Control":"no-store"});
  const retryAfter=upstream.headers.get("Retry-After");
  if (retryAfter) headers.set("Retry-After",retryAfter);
  if (!upstream.ok || upstream.status!==200 ||
      !/^application\/json(?:\s*;|$)/i.test(upstream.headers.get("Content-Type")??"")) {
    if (upstream.body) await upstream.body.cancel().catch(()=>{});
    // An upstream 401 must never expire the app's own signed-in session.
    const status=upstream.status>=400 && upstream.status<=599 && upstream.status!==401?upstream.status:502;
    return json("TCGplayer returned HTTP "+upstream.status+" for the inventory request.",status,
      {upstreamStatus:upstream.status},headers);
  }
  headers.set("Content-Type","application/json");
  return new Response(upstream.body,{headers});
}
