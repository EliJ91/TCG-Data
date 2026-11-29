import assert from "node:assert/strict";
import test from "node:test";
import {fileURLToPath} from "node:url";
import {build} from "esbuild";

const repo=fileURLToPath(new URL("../",import.meta.url));
const bundle=await build({
  stdin:{contents:`
    export * from "./lib/tournament-demand";
    export { listDemandTournaments, demandSource, compareCachedTournamentDemand, cachedTournamentCoverage } from "./lib/tournament-run";
    export { seedDecks } from "./lib/tournament-cache";
    export { tournamentSource } from "./lib/tournament-source";
    export { parseCSV } from "./lib/csv";
  `,resolveDir:repo,loader:"ts"},bundle:true,format:"esm",write:false,platform:"node",
  plugins:[{name:"worker-env",setup(builder){
    builder.onResolve({filter:/^cloudflare:workers$/},()=>({namespace:"test",path:"env"}));
    builder.onLoad({filter:/.*/,namespace:"test"},()=>({contents:"export const env = {};"}));
    builder.onResolve({filter:/^\.\/lib\/tournament-cache$|^\.\/tournament-cache$/},()=>({namespace:"cache",path:"storage"}));
    builder.onLoad({filter:/.*/,namespace:"cache"},()=>({contents:`
      let saved=[];
      export const seedDecks=events=>{saved=events;};
      export const readTournamentDecks=async()=>saved;
      export const saveTournamentDecks=async()=>{throw new Error("Expected the cache to stay unchanged.");};
    `}));
  }}],
});
const demand=await import("data:text/javascript;base64,"+Buffer.from(bundle.outputFiles[0].text).toString("base64"));
const now=Date.UTC(2026,10,28,18);
const date=days=>new Date(now-days*demand.DAY).toISOString();
const id=index=>index.toString(16).padStart(24,"0");
const info=(set,number,name)=>({set,number,name});
const entry=(count,card)=>({count,...card});
const ultra=info("MEG","131","Ultra Ball");
const reprint=info("BRS","150","Ultra Ball");
const ex=info("SSP","3","Exeggutor");
const otherEx=info("PRE","2","Exeggutor");
const energy=info("SVE","3","Water Energy");
const sets=demand.parseCatalogSets([
  {region:"int",code:"MEG",name:"Mega Evolution"}, {region:"int",code:"BRS",name:"Brilliant Stars"},
  {region:"int",code:"SSP",name:"Surging Sparks"}, {region:"int",code:"PRE",name:"Prismatic Evolutions"},
]);
const printings=demand.parseCatalogCards([[ultra,4486,"trainer"],[reprint,4486,"trainer"],[ex,15249,"pokemon"],[otherEx,15357,"pokemon"],[energy,3,"energy"]]
  .map(([card,data_id,card_type])=>({...card,data_id,card_type,region:"int",language:"en"})));
const snapshot={
  ...demand.prepareDemandCsv([
    "Name,Set,Card Number,Market Price,Quantity",
    "Ultra Ball - 150/172,Brilliant Stars,150/172,$2.50,4",
    "Exeggutor,Surging Sparks,003/191,$1.15,2",
    "Exeggutor,Prismatic Evolutions,2/131,$0.50,3",
  ].join("\n")),
  filename:"sortswift.csv",version:"inventory-one",updatedAt:10,
};
const standings=(length,used)=>Array.from({length},(_,index)=>({
  placing:index+1,
  decklist:index<used ? {pokemon:[entry(1,ex)],trainer:[entry(2,ultra),entry(2,reprint)],energy:[entry(55,energy)]}
    : {energy:[entry(60,energy)]},
}));
const current={id:id(1),name:"Current Standard",players:32,date:date(2),decks:demand.parseStandings(standings(32,16))};
const earlier={id:id(2),name:"Previous Standard",players:32,date:date(9),decks:demand.parseStandings(standings(32,8))};
const standard=new Set(["MEG~131","SSP~3","PRE~2","SVE~3"]);
const analysis=()=>demand.compareDemand(snapshot,demand.demandInventory(snapshot,sets),[current,earlier],printings,standard,now,32,now);

test("strict deck validation excludes missing, malformed, incomplete and unplaced tournaments",()=>{
  const good=standings(1,1)[0];
  assert.deepEqual(demand.parseStandings([{...good,placing:null}]),[]);
  assert.equal(demand.parseStandings([good,{placing:2},{placing:3,decklist:{energy:[entry(59,energy)]}},
    {placing:4,decklist:{energy:[entry(60,{...energy,number:""})]}}]).length,1);
  assert.equal(demand.parseStandings([good,{...good,placing:null}])[1].placing,null);
  assert.throws(()=>demand.parseStandings({error:"bad"}),/invalid/);
});

test("a tournament CSV imports independently and preserves cards without Product IDs",()=>{
  const csv=demand.prepareDemandCsv('Card Name,Set Code,Collector #,Quantity,Market Price,Note\nUltra Ball,MEG,131,"1,200",$2.25," a, b "\nUltra Ball,MEG,131,0,,"duplicate row"');
  const cards=demand.demandInventory({...csv,filename:"tournament.csv",version:"new",updatedAt:now},sets);
  assert.equal(cards.length,2);
  assert.equal(cards[0].productId,"");
  assert.equal(cards[0].print,"MEG~131");
  assert.equal(cards[0].quantity,1200);
  assert.equal(cards[0].price,2.25);
  assert.equal(cards[0].original.at(-1)," a, b ");
  assert.equal(cards[1].quantity,0);
  assert.throws(()=>demand.prepareDemandCsv("Name,Quantity\nUltra Ball,4"),/needs columns/);
  assert.throws(()=>demand.prepareDemandCsv("Name,Set,Card Number\nUltra Ball,MEG,"),/at least one card/);
});

test("tagged CSV rows are viewable in Listed and excluded from comparison",()=>{
  const headings="Name,Set Code,Card Number,Tags,Note";
  const text=[
    headings,
    "Ultra Ball,MEG,131, listed ,skip",
    'Water Energy,SVE,3,"Ready, LISTED; photo | foil",skip',
    "Exeggutor,SSP,3,unlisted,keep",
    "Exeggutor,PRE,2,listed later,keep",
    "Ultra Ball,BRS,150,,listed",
  ].join("\n");
  const csv={...demand.prepareDemandCsv(text),filename:"tournament.csv",version:"new",updatedAt:now};
  assert.deepEqual(csv.headers,headings.split(","));
  assert.deepEqual(csv.listedRows,[0,1]);
  assert.equal(csv.records.length,5);
  assert.deepEqual(demand.demandInventory(csv,sets).map(row=>row.key),["2","3","4"]);
  const workspace=demand.demandWorkspaceRows(csv,[]);
  assert.deepEqual(workspace.listed.map(row=>row.name),["Ultra Ball","Water Energy"]);
  const restored=demand.withDemandRowListed(csv,1,false);
  assert.deepEqual(restored.listedRows,[0]);
  assert.equal(restored.records[1][3],"Ready, photo, foil");
  assert.deepEqual(demand.demandInventory(restored,sets).map(row=>row.key),["1","2","3","4"]);
  const allListed=demand.prepareDemandCsv("Name,Set,Card Number,Tag\nUltra Ball,MEG,131,listed");
  assert.equal(demand.hasUnlistedDemandRows(allListed),false);
});

test("marking a row without a Tags column hides only that row and can restore its saved result",()=>{
  const duplicate={...snapshot,records:[snapshot.records[0],...snapshot.records]};
  const result=demand.compareDemand(duplicate,demand.demandInventory(duplicate,sets),[current,earlier],printings,standard,now);
  const marked=demand.withDemandRowListed(duplicate,0,true);
  assert.deepEqual(marked.headers,duplicate.headers);
  assert.deepEqual(demand.demandInventory(marked,sets).map(row=>row.key),["1","2","3"]);
  const groups=demand.demandWorkspaceRows(marked,result.rows);
  assert.equal(groups.listed[0].key,"0");
  assert.equal(groups.listed[0].copies,96);
  assert.equal(groups.unlisted[0].key,"1");
  const restored=demand.withDemandRowListed(marked,0,false);
  assert.deepEqual(demand.demandWorkspaceRows(restored,result.rows).unlisted,result.rows);
});

test("same playable reprints count as one appearance; same-named Pokémon remain separate",()=>{
  const result=analysis();
  assert.equal(result.matching,2);
  assert.deepEqual(result.counts,{decks:64,top:16,recent:32,prior:32});
  const [first,second,third]=result.rows;
  assert.equal(first.usage,24/64);
  assert.equal(first.average,4);
  assert.equal(first.copies,96);
  assert.equal(first.top,1);
  assert.equal(first.trend,.25);
  assert.equal(first.score,39);
  assert.equal(first.rank,1);
  assert.equal(second.usage,24/64);
  assert.equal(second.average,1);
  assert.equal(second.rank,2);
  assert.equal(third.copies,0);
  assert.equal(third.rank,null);
  assert.equal(third.score,null);
  const rotated=demand.compareDemand(snapshot,demand.demandInventory(snapshot,sets),[current,earlier],printings,new Set(["MEG~131"]),now);
  assert.equal(rotated.rows[1].copies,0);
  const small=demand.compareDemand(snapshot,demand.demandInventory(snapshot,sets),[{...current,decks:current.decks.slice(0,4)}],printings,standard,now);
  assert.equal(small.rows[0].score,null);
  assert.equal(small.rows[0].top,null);
  assert.equal(small.rows[0].trend,null);
});

test("sorting and filters are local; ranked and original exports retain their formats",async()=>{
  const result=analysis(), view=demand.defaultDemandView;
  assert.deepEqual(demand.demandRows(result.rows,view).map(row=>row.key),["0","1"]);
  assert.deepEqual(demand.demandRows(result.rows,{...view,showUnused:true,sort:"price",direction:"asc"}).map(row=>row.key),["2","1","0"]);
  assert.deepEqual(demand.demandRows(result.rows,{...view,type:"trainer",minPrice:"2",minScore:"35",search:"brilliant"}).map(row=>row.key),["0"]);
  const sorted=demand.demandRows(result.rows,{...view,sort:"price",direction:"asc"});
  const original=demand.parseCSV(await demand.demandCsv(result,sorted,"1",true).text());
  assert.deepEqual(original.headers,snapshot.headers);
  assert.deepEqual(original.records,[["Ultra Ball - 150/172","Brilliant Stars","150/172","$2.50","4"]]);
  const ranked=demand.parseCSV(await demand.demandCsv(result,sorted,"all",false).text());
  assert.equal(ranked.headers.at(-1),"Sell Priority Score");
  assert.equal(ranked.records[0][0],"1");
  assert.equal(ranked.records[0].at(-1),"39");
});

test("tournament pagination enforces the date and player cutoffs",async()=>{
  const page=Array.from({length:demand.TOURNAMENT_PAGE_SIZE},(_,index)=>({id:id(index+10),name:"Standard",date:date(1),players:31,format:"STANDARD",game:"PTCG"}));
  page[0].players=32;
  page[1].players=450;
  page[1].date=date(-1);
  const previous={...page[0],id:id(4),date:date(5)};
  const old={...page[0],id:id(5),date:date(31)};
  const calls=[];
  const parsed=await demand.listDemandTournaments(async (_,params)=>{
    calls.push(params.page);
    return params.page==="1" ? page : [previous,previous,old];
  },now,()=>{});
  assert.deepEqual(calls,["1","2"]);
  assert.deepEqual(parsed.map(event=>event.id),[page[0].id,previous.id]);
});

test("cached comparison uses only eligible stored decklists and never requests tournaments or standings",async()=>{
  demand.seedDecks([
    {...earlier,savedAt:now-9*demand.DAY},{...current,savedAt:now-2*demand.DAY},
    {...current,id:id(3),date:date(31)},{...current,id:id(4),date:date(-1)},
    {...current,id:id(5),players:31},{...current,id:id(6),decks:[]},
  ]);
  assert.deepEqual(await demand.cachedTournamentCoverage(32,now),{tournaments:2,decks:64,latest:current.date});
  const calls=[];
  const result=await demand.compareCachedTournamentDemand(snapshot,async path=>{
    calls.push(path);
    if (path==="sets") return sets.map(set=>({...set,region:"int"}));
    if (path==="catalog") return printings.map(card=>({...card,data_id:card.dataId,card_type:card.type,region:"int",language:"en"}));
    if (path==="standard") return {prints:[...standard],total:standard.size};
    throw new Error("Unexpected request: "+path);
  },()=>{},new AbortController().signal,32,now);
  assert.deepEqual(calls,["sets","catalog","standard"]);
  assert.equal(result.cachedOnly,true);
  assert.equal(result.counts.decks,64);
  assert.equal(result.rows[0].copies,96);
  assert.deepEqual(result.tournaments.map(event=>event.id),[current.id,earlier.id]);
  await assert.rejects(demand.compareCachedTournamentDemand(snapshot,async()=>{
    assert.fail("An empty cache must not trigger any requests.");
  },()=>{},new AbortController().signal,33,now),/No cached decklists/);
});

test("a tournament cooldown exposes the wait and holds refresh requests until a preview finishes",async t=>{
  t.mock.timers.enable({apis:["setTimeout","Date"],now});
  let requests=0;
  t.mock.method(globalThis,"fetch",async ()=>{
    requests++;
    return requests===1 ? Response.json({data:[],delay:5000}) : Response.json([]);
  });
  const progress=[];
  let finishPreview;
  const preview=new Promise(resolve=>{finishPreview=resolve;});
  const source=demand.demandSource(new AbortController().signal,value=>progress.push(value),()=>preview);
  await source("list");
  const standings=source("standings",{id:current.id});
  assert.equal(progress.at(-1).waitingOn,"tournaments");
  assert.equal(progress.at(-1).resumesAt,now+5000);
  t.mock.timers.tick(5000);
  await Promise.resolve();
  assert.equal(requests,1);
  finishPreview();
  await standings;
  assert.equal(requests,2);
  assert.equal(progress.at(-1).waitingOn,undefined);
});

test("the Limitless proxy streams standings, carries rate limits, and reports errors",async()=>{
  const params=new URLSearchParams({id:id(1)});
  const rate='"50-in-5min"; r=0; t=19';
  const success=await demand.tournamentSource("standings",params,async url=>{
    assert.equal(url,"https://play.limitlesstcg.com/api/tournaments/"+id(1)+"/standings");
    return Response.json([{placing:1,decklist:{},name:"Name",player:"account"}],{headers:{RateLimit:rate}});
  });
  assert.equal(success.headers.get("X-Tournament-Delay"),"20000");
  assert.deepEqual(await success.json(),[{placing:1,decklist:{},name:"Name",player:"account"}]);
  const limited=await demand.tournamentSource("standings",params,async()=>new Response(null,{status:429,headers:{"Retry-After":"12"}}));
  assert.equal(limited.status,429);
  assert.equal((await limited.json()).delay,13_000);
  const absent=await demand.tournamentSource("standings",params,async()=>new Response(null,{status:404}));
  assert.deepEqual(await absent.json(),[]);
  const legal=await demand.tournamentSource("standard",new URLSearchParams({page:"2"}),async url=>{
    assert.match(url,/page=2/);
    return new Response('<p>2,000 cards found where</p><a href="/cards/MEG/131">Ultra Ball</a>');
  });
  assert.deepEqual(await legal.json(),{data:["MEG~131"],total:2000,delay:0});
  await assert.rejects(demand.tournamentSource("list",new URLSearchParams(),async()=>Response.json({error:"bad"})),{status:502});
  await assert.rejects(demand.tournamentSource("standings",new URLSearchParams({id:"https://other.example"})),{status:400});
});
