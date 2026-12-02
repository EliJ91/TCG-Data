import assert from "node:assert/strict";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root=fileURLToPath(new URL("../",import.meta.url));
const bundle=await build({
  absWorkingDir:root,entryPoints:["lib/http-api.ts"],bundle:true,write:false,format:"esm",platform:"node",
  plugins:[{name:"mock-worker",setup(builder) {
    builder.onResolve({filter:/^cloudflare:workers$/},()=>({path:"env",namespace:"test"}));
    builder.onLoad({filter:/./,namespace:"test"},()=>({contents:"export const env=globalThis.savedCardTestEnv;"}));
  }}],
});
const sql=new DatabaseSync(":memory:");
sql.exec(`CREATE TABLE market (owner TEXT,card_key TEXT,product_id TEXT,data TEXT,detail TEXT,fetched_at INTEGER);
  CREATE TABLE api_cache (id TEXT PRIMARY KEY,owner TEXT,data TEXT,fetched_at INTEGER);`);
globalThis.savedCardTestEnv={DB:{prepare(query) {
  let args=[];
  const stmt=sql.prepare(query);
  return {bind(...values){args=values;return this;},async first(){return stmt.get(...args)??null;}};
}}};
const {handleApi}=await import("data:text/javascript;base64,"+Buffer.from(bundle.outputFiles[0].text).toString("base64"));
const read=(owner,query)=>handleApi(new Request("https://worker.example/api/card/sales?"+query),owner,"card/sales");
const fetchedAt=1234;
const insert=sql.prepare("INSERT INTO market VALUES (?,?,?,?,?,?)");
const row=(owner,key,productId,scope,units)=>{
  insert.run(owner,key,productId,JSON.stringify({scope,available:true,analyzed:true,unitsSold:units,lowerBound:true}),
    JSON.stringify({product:{productId},granularity:"weekly",history:[{date:1764547200000,units,extra:"unused"}]}),fetchedAt);
};

test("View Data reads exact saved SKU history or the product history for the signed-in account",async t=>{
  t.mock.method(globalThis,"fetch",async()=>assert.fail("Viewing saved history called an upstream API"));
  row("1","sku:77","123","Exact SKU",2);
  row("1","product:123|row:0","123","Product · all SKUs",5);
  row("2","product:123|row:0","123","Product · all SKUs",9);
  assert.equal((await read("","productId=123")).status,401);
  const product=await (await read("1","productId=123")).json();
  assert.equal(product.market.unitsSold,5);
  assert.equal(product.market.lowerBound,true);
  assert.deepEqual(product.detail.history,[{date:1764547200000,units:5}]);
  const exact=await (await read("1","productId=123&skuId=77")).json();
  assert.equal(exact.market.scope,"Exact SKU");
  assert.equal(exact.market.unitsSold,2);
  assert.equal((await (await read("1","productId=124&skuId=77")).json()).market,null);
  assert.equal((await (await read("3","productId=123")).json()).market,null);
});

test("View Data can use saved provider history for a card outside the current inventory",async t=>{
  t.mock.method(globalThis,"fetch",async()=>assert.fail("Viewing saved history called an upstream API"));
  const series=[{sku:200,points:[{date:"2026-01-05",quantity_sold:4}]},{sku:201,points:[{date:"2026-01-05",quantity_sold:9}]}];
  const insertCache=sql.prepare("INSERT INTO api_cache VALUES (?,?,?,?)");
  insertCache.run("1|api-sh:/tcgplayer/v1/price-history?id=444&range=annual","1",JSON.stringify({body:{product_id:444,range:"annual",series}}),fetchedAt);
  insertCache.run("1|sku-map:201","1",JSON.stringify({productId:"444"}),fetchedAt);
  assert.equal((await (await read("1","productId=444")).json()).market.unitsSold,13);
  const sku=await (await read("1","skuId=201")).json();
  assert.equal(sku.detail.product.productId,444);
  assert.equal(sku.market.unitsSold,9);
});
