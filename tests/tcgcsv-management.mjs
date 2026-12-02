import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root=fileURLToPath(new URL("../",import.meta.url));
const bundle=await build({
  absWorkingDir:root,
  stdin:{contents:'export {handleApi} from "./lib/http-api"; export {refreshStorefrontPrices} from "./lib/tcgcsv-management";',resolveDir:root},
  bundle:true,write:false,format:"esm",platform:"node",
  plugins:[{name:"mock-worker",setup(builder) {
    builder.onResolve({filter:/^cloudflare:workers$/},()=>({path:"env",namespace:"test"}));
    builder.onLoad({filter:/./,namespace:"test"},()=>({contents:"export const env=globalThis.tcgCsvTestEnv;"}));
  }}],
});
const sql=new DatabaseSync(":memory:");
sql.exec("CREATE TABLE api_cache (id TEXT PRIMARY KEY,owner TEXT,fetched_at INTEGER,data TEXT)");
globalThis.tcgCsvTestEnv={DB:{prepare(query) {
  let args=[];
  const stmt=sql.prepare(query);
  return {bind(...values){args=values;return this;},async all(){return {results:stmt.all(...args)};},
    async first(){return stmt.get(...args)??null;},async run(){return stmt.run(...args);}};
}}};
const {handleApi,refreshStorefrontPrices}=await import("data:text/javascript;base64,"+Buffer.from(bundle.outputFiles[0].text).toString("base64"));
const path="management/tcgcsv-prices";
const call=(body,owner="1")=>handleApi(new Request("https://worker.example/api/"+path,{
  method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body),
}),owner,path);
const pokemon={categoryId:3,groupId:10,productIds:["101"]};
const japanese={categoryId:85,groupId:20,productIds:["201"]};
const prices=(results)=>Response.json({success:true,errors:[],results});
const row=(productId,marketPrice,subTypeName="Normal")=>({productId,marketPrice,subTypeName});

test("downloads only represented sets and reuses their prices for the same publication",async t=>{
  const requests=[];
  const publishedAt=Date.parse("2026-12-01T20:05:31+0000");
  t.mock.method(globalThis,"fetch",async (url,options)=>{
    assert.equal(options.headers["User-Agent"],"SortSwiftMarket/1.0");
    requests.push(new URL(url).pathname);
    if (url.endsWith("last-updated.txt")) return new Response("2026-12-01T20:05:31+0000");
    return url.includes("/85/")?prices([row(201,2.5)]):prices([row(101,1),row(109,4)]);
  });
  assert.equal((await call([pokemon],"")).status,401);
  assert.equal((await call([{...pokemon,categoryId:1}])).status,400);
  const first=await (await call([pokemon])).json();
  assert.deepEqual(first,{sets:[{categoryId:3,groupId:10,publishedAt,prices:[{productId:"101",printing:"Normal",cents:100}]}],incomplete:false});
  assert.deepEqual(await (await call([pokemon])).json(),first);
  const combined=await (await call([pokemon,japanese])).json();
  assert.equal(combined.sets.length,2);
  assert.equal(combined.sets[1].prices[0].cents,250);
  assert.deepEqual(requests,["/last-updated.txt","/tcgplayer/3/10/prices","/tcgplayer/85/20/prices"]);
});

test("backs off on a new publication's rate limit and preserves cached quotes",async t=>{
  sql.prepare("UPDATE api_cache SET data=json_set(data,'$.checkedAt',0) WHERE id=?").run("1|tcgcsv:manifest");
  const requests=[];
  t.mock.method(globalThis,"fetch",async url=>{
    requests.push(new URL(url).pathname);
    return url.endsWith("last-updated.txt")?new Response("2026-12-02T20:05:31+0000"):
      new Response("Rate limited",{status:429,headers:{"Retry-After":"1200"}});
  });
  const first=await (await call([pokemon,japanese])).json();
  assert.equal(first.incomplete,true);
  assert.equal(first.sets.length,2);
  assert.equal(first.sets[0].prices[0].cents,100);
  assert.deepEqual(await (await call([pokemon,japanese])).json(),first);
  assert.deepEqual(requests,["/last-updated.txt","/tcgplayer/3/10/prices"]);
  const state=JSON.parse(sql.prepare("SELECT data FROM api_cache WHERE id=?").get("1|tcgcsv:manifest").data);
  assert(state.retryAt>Date.now()+1_190_000);
});

test("deduplicates variants, keeps unavailable sets' previous prices and drops products outside inventory",async t=>{
  const previous={publishedAt:10,incomplete:false,prices:{
    "101":[{productId:"101",printing:"Normal",cents:900}],
    "201":[{productId:"201",printing:"Normal",cents:300}],
    "999":[{productId:"999",printing:"Normal",cents:500}],
  }};
  t.mock.method(globalThis,"fetch",async (url,options)=>{
    assert.equal(url,"/api/management/tcgcsv-prices");
    assert.deepEqual(JSON.parse(options.body),[pokemon,japanese]);
    return Response.json({sets:[{categoryId:3,groupId:10,publishedAt:20,
      prices:[{productId:"101",printing:"Normal",cents:200}]}],incomplete:true});
  });
  const card=(set,productId)=>({priceCategory:set.categoryId,priceGroup:set.groupId,productId});
  const actual=await refreshStorefrontPrices({cards:[card(pokemon,"101"),card(pokemon,"101"),card(japanese,"201")]},previous,new AbortController().signal);
  assert.equal(actual.prices["101"][0].cents,200);
  assert.equal(actual.prices["201"][0].cents,300);
  assert.equal(actual.prices["999"],undefined);
  assert.equal(actual.publishedAt,10);
  assert.equal(actual.incomplete,true);
});
