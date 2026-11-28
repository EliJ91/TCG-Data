import { AppError } from "./data";
import { CATALOG_BATCH_SIZE, TOURNAMENT_PAGE_SIZE, printKey, validPrintKey } from "./tournament-demand";

const tournamentApi="https://play.limitlesstcg.com/api";
const cardDatabase="https://limitlesstcg.com";

export async function tournamentSource(path: string, params: URLSearchParams, fetcher=fetch) {
  let url: string;
  if (path==="list") {
    const page=Number(params.get("page")??"1");
    if (!Number.isSafeInteger(page) || page<1) throw new AppError("Invalid tournament page.");
    url=tournamentApi+"/tournaments?game=PTCG&format=STANDARD&limit="+TOURNAMENT_PAGE_SIZE+"&page="+page;
  } else if (path==="standings") {
    const id=params.get("id")??"";
    if (!/^[a-f\d]{24}$/i.test(id)) throw new AppError("Invalid tournament ID.");
    url=tournamentApi+"/tournaments/"+id+"/standings";
  } else if (path==="sets") {
    url=cardDatabase+"/api/cards/sets";
  } else if (path==="standard") {
    const page=Number(params.get("page")??"1");
    if (!Number.isSafeInteger(page) || page<1) throw new AppError("Invalid Standard catalog page.");
    url=cardDatabase+"/cards?"+new URLSearchParams({q:"f:standard d:si show:all",page:String(page)});
  } else if (path==="legality") {
    const print=params.get("print")??"";
    if (!validPrintKey(print)) throw new AppError("Invalid card printing.");
    url=cardDatabase+"/cards/"+print.split("~").map(encodeURIComponent).join("/");
  } else if (path==="catalog") {
    const prints=(params.get("prints")??"").split(",");
    if (prints.length>CATALOG_BATCH_SIZE || !prints.every(validPrintKey)) throw new AppError("Invalid card catalog batch.");
    url=cardDatabase+"/api/dm/cards?"+new URLSearchParams({q:prints.map(key=>"int:"+key).join(","),lang:"en"});
  } else {
    throw new AppError("Tournament source not found.",404);
  }

  let response: Response;
  try {
    response=await fetcher(url,{headers:{Accept:path==="standard" || path==="legality" ? "text/html" : "application/json"},signal:AbortSignal.timeout(25_000)});
  } catch {
    throw new AppError("Limitless did not respond. Try again to continue.",502);
  }
  const rate=response.headers.get("RateLimit")??"";
  const seconds=(key: string)=>Number(rate.match(new RegExp("(?:^|;)\\s*"+key+"=(\\d+)"))?.[1]??NaN);
  const retry=response.headers.get("Retry-After");
  const retryMs=retry && /^\d+$/.test(retry) ? Number(retry)*1000 : retry ? Date.parse(retry)-Date.now() : NaN;
  const delay=Math.max(1000,Number.isFinite(retryMs) ? retryMs+1000 : (Number.isFinite(seconds("t")) ? seconds("t")+1 : 301)*1000);
  if (response.status===429)
    return Response.json({error:"Limitless rate limit reached.",delay},{status:429});
  if (path==="standings" && response.status===404) return Response.json([]);
  if (path==="legality" && response.status===404) return Response.json({data:false,delay:0});
  if (!response.ok) throw new AppError("Limitless is temporarily unavailable (HTTP "+response.status+").",502);
  // Stream large standings so the Worker does not spend CPU parsing every deck.
  // The browser validates decklists and discards player identifiers before saving.
  if (path==="standings") return new Response(response.body,{headers:{
    "Content-Type":"application/json","X-Tournament-Delay":String(seconds("r")===0 ? delay : 0),
  }});
  if (path==="legality") {
    const html=await response.text();
    const status=html.match(/<a href="\/cards\?q=format:standard">Standard<\/a>\s*<\/div>\s*<div class="(legal|not-legal|banned)">/i);
    if (!status) throw new AppError("Limitless returned an unexpected card legality response.",502);
    return Response.json({data:status[1]==="legal",delay:seconds("r")===0 ? delay : 0});
  }
  if (path==="standard") {
    const html=await response.text();
    const count=html.match(/([\d,]+) cards found where/i);
    if (!count) throw new AppError("Limitless returned an unexpected Standard card catalog.",502);
    const prints=[...html.matchAll(/<a\s+href="\/cards\/([A-Z0-9]+)\/([A-Z0-9!?%]+)"/g)]
      .map(([,set,number])=>printKey(set,decodeURIComponent(number))).filter(validPrintKey);
    return Response.json({data:[...new Set(prints)],total:Number(count[1].replaceAll(",","")),delay:seconds("r")===0 ? delay : 0});
  }
  const data=await response.json().catch(()=>null);
  if (!Array.isArray(data)) throw new AppError("Limitless returned an unexpected response.",502);
  return Response.json({data,delay:seconds("r")===0 ? delay : 0});
}
