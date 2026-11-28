import { apiFetch } from "./client-api";
import type { InventorySnapshot } from "./local-inventory";
import {
  CATALOG_BATCH_SIZE, DAY, STANDARD_PAGE_SIZE, TOURNAMENT_PAGE_SIZE, compareDemand, demandInventory, parseCatalogCards,
  parseCatalogSets, parseStandings, parseTournamentPage, printKey, unverifiedReprints, validPrintKey,
  type CatalogCard, type Tournament, type TournamentDecks,
} from "./tournament-demand";
import { readTournamentDecks, saveTournamentDecks } from "./tournament-cache";

type Progress = {text: string; complete?: number; total?: number; resumesAt?: number};
type Source = (path: string, params?: Record<string,string>)=>Promise<unknown>;

function wait(delay: number, signal: AbortSignal) {
  signal.throwIfAborted();
  return new Promise<void>((resolve,reject)=>{
    const stop=()=>{
      clearTimeout(timer);
      reject(signal.reason);
    };
    const timer=setTimeout(()=>{
      signal.removeEventListener("abort",stop);
      resolve();
    },delay);
    signal.addEventListener("abort",stop,{once:true});
  });
}

export function demandSource(signal: AbortSignal, progress: (progress: Progress)=>void): Source {
  const readyAt={tournaments:0,catalog:0};
  return async (path,params={})=>{
    const bucket=path==="list" || path==="standings" ? "tournaments" : "catalog";
    for (let attempt=0;;attempt++) {
      const remaining=readyAt[bucket]-Date.now();
      if (remaining>0) {
        progress({text:"Waiting for Limitless’s rate limit to reset.",resumesAt:readyAt[bucket]});
        await wait(remaining,signal);
      }
      let response: Response;
      try {
        response=await apiFetch("/api/tournament-source/"+path+"?"+new URLSearchParams(params),{signal});
      } catch (error) {
        if (signal.aborted || attempt>=2) throw error;
        await wait(1500*(attempt+1),signal);
        continue;
      }
      if (response.ok && path==="standings") {
        const delay=Number(response.headers.get("X-Tournament-Delay"));
        if (Number.isFinite(delay) && delay>0) readyAt[bucket]=Date.now()+delay;
        return await response.json();
      }
      const body=(await response.json().catch(()=>null)??{}) as {data?:unknown;total?:number;delay?:number;error?:string};
      const delay=typeof body.delay==="number" && Number.isFinite(body.delay) ? body.delay : 0;
      if (response.ok) {
        if (delay>0) readyAt[bucket]=Date.now()+delay;
        return path==="standard" ? {prints:body.data,total:body.total} : body.data;
      }
      if (response.status===429 && delay>0 && attempt<3) {
        readyAt[bucket]=Date.now()+delay;
        continue;
      }
      if ([502,503,504].includes(response.status) && attempt<2) {
        await wait(1500*(attempt+1),signal);
        continue;
      }
      throw new Error(body.error??"Could not load Limitless tournament data.");
    }
  };
}

export async function listDemandTournaments(source: Source, asOf: number, progress: (value: Progress)=>void, minimumPlayers=32) {
  const found=new Map<string,Tournament>();
  const seen=new Set<string>();
  const cutoff=asOf-30*DAY;
  for (let page=1;;page++) {
    progress({text:"Finding completed Standard tournaments…"});
    const chunk=parseTournamentPage(await source("list",{page:String(page)}));
    let newEvents=0;
    for (const event of chunk) {
      if (seen.has(event.id)) continue;
      seen.add(event.id);
      newEvents++;
      const date=Date.parse(event.date);
      if (event.players>=minimumPlayers && date>=cutoff && date<=asOf) found.set(event.id,event);
    }
    if (chunk.length<TOURNAMENT_PAGE_SIZE || Date.parse(chunk.at(-1)!.date)<cutoff) break;
    if (!newEvents) throw new Error("Limitless repeated a tournament page. Try again later.");
  }
  return [...found.values()];
}

export async function runTournamentDemand(snapshot: InventorySnapshot, source: Source,
  progress: (value: Progress)=>void, signal: AbortSignal, minimumPlayers: number, asOf=Date.now()) {
  const tournaments=await listDemandTournaments(source,asOf,progress,minimumPlayers);
  if (!tournaments.length) throw new Error("No Standard tournaments with at least "+minimumPlayers+" players were found in the last 30 days.");
  const cached=new Map((await readTournamentDecks()).map(event=>[event.id,event]));
  const events: TournamentDecks[]=[];
  for (const event of tournaments) {
    signal.throwIfAborted();
    progress({text:"Retrieving tournament decklists…",complete:events.length,total:tournaments.length});
    const saved=cached.get(event.id);
    const canReuse=saved && saved.players===event.players && saved.date===event.date &&
      (asOf-saved.savedAt<DAY || asOf-Date.parse(event.date)>3*DAY);
    const decks=canReuse ? saved.decks : parseStandings(await source("standings",{id:event.id}));
    if (!canReuse && decks.length) await saveTournamentDecks({...event,decks,savedAt:Date.now()});
    events.push({...event,decks});
  }
  if (events.every(event=>!event.decks.length)) throw new Error("No valid completed decklists were available for these tournaments.");
  progress({text:"Checking card printings and reprints…"});
  const inventory=demandInventory(snapshot,parseCatalogSets(await source("sets")));
  const prints=new Set(inventory.flatMap(card=>card.print ? [card.print] : []));
  for (const event of events) for (const deck of event.decks) for (const card of deck.cards)
    prints.add(printKey(card.set,card.number));
  const ordered=[...prints];
  const catalog: CatalogCard[]=[];
  for (let offset=0; offset<ordered.length; offset+=CATALOG_BATCH_SIZE) {
    signal.throwIfAborted();
    progress({text:"Checking card printings and reprints…",complete:offset,total:ordered.length});
    catalog.push(...parseCatalogCards(await source("catalog",{prints:ordered.slice(offset,offset+CATALOG_BATCH_SIZE).join(",")})));
  }
  progress({text:"Checking current Standard legality…"});
  const standard=new Set<string>();
  let total=1;
  for (let page=1; (page-1)*STANDARD_PAGE_SIZE<total;page++) {
    const result=await source("standard",{page:String(page)}) as {prints?:unknown;total?:number}|null;
    if (!result || typeof result.total!=="number" || !Number.isSafeInteger(result.total) ||
        result.total<1 || !Array.isArray(result.prints) ||
        !result.prints.every(key=>typeof key==="string" && validPrintKey(key)))
      throw new Error("Limitless did not return a valid current Standard card catalog.");
    total=result.total;
    for (const key of result.prints) standard.add(key);
  }
  if (standard.size!==total) throw new Error("Limitless's Standard card catalog changed or was incomplete. Try again.");
  for (const print of unverifiedReprints(inventory,events,catalog,standard)) {
    if (await source("legality",{print})===true) standard.add(print);
  }
  progress({text:"Comparing tournament demand with your inventory…"});
  signal.throwIfAborted();
  return compareDemand(snapshot,inventory,events,catalog,standard,asOf,minimumPlayers);
}
