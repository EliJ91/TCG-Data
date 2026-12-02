import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { gunzipSync, gzipSync } from "node:zlib";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root=fileURLToPath(new URL("../",import.meta.url));
const bundle=await build({
  absWorkingDir:root,entryPoints:["lib/http-api.ts"],bundle:true,write:false,format:"esm",platform:"node",
  plugins:[{name:"mock-workers",setup(builder) {
    builder.onResolve({filter:/^cloudflare:workers$/},()=>({path:"worker-env",namespace:"test"}));
    builder.onLoad({filter:/./,namespace:"test"},()=>({contents:"export const env=globalThis.sortSwiftStorageTestEnv;"}));
  }}],
});
const sql=new DatabaseSync(":memory:");
sql.exec(readFileSync(new URL("../drizzle/0007_sortswift_csv.sql",import.meta.url),"utf8"));
sql.exec(readFileSync(new URL("../drizzle/0008_tcg_marketplace_storage.sql",import.meta.url),"utf8"));
let reads=0, failWrite=false;
globalThis.sortSwiftStorageTestEnv={DB:{
  prepare(query) {
    let args=[];
    const stmt=sql.prepare(query);
    return {bind(...values){args=values;return this;},
      async first(column){reads++;return stmt.get(...args)?.[column]??null;},
      async all(){reads++;return {results:stmt.all(...args)};},
      execute() {
        if (failWrite && query.startsWith("INSERT INTO")) throw Error("Cloudflare quota");
        return {meta:{changes:Number(stmt.run(...args).changes)}};
      },
    };
  },
  async batch(statements) {
    sql.exec("BEGIN");
    try { const results=statements.map(statement=>statement.execute());sql.exec("COMMIT");return results; }
    catch (problem) {sql.exec("ROLLBACK");throw problem;}
  },
}};
const {handleApi}=await import("data:text/javascript;base64,"+Buffer.from(bundle.outputFiles[0].text).toString("base64"));
const base="https://backend.example/api/management/sortswift";
const origin="https://owner.example";
const owner="123", other="456";
const get=(revision="",id=owner)=>handleApi(new Request(base+(revision?"?revision="+revision:"")),id,"management/sortswift",origin);
const save=(body,id=owner,from=origin)=>handleApi(new Request(base,{
  method:"POST",headers:{"Content-Type":"application/json",Origin:from},body:JSON.stringify(body),
}),id,"management/sortswift",origin);
const original='\uFEFFSKU ID,Name,Quantity,Note\r\n771,"日本語, Pokémon",7,"original ""CSV"""\r\n';
const payload=csv=>gzipSync(csv,{level:0}).toString("base64");

test("preserves original CSV bytes, checks cached revisions with one read, and scopes files to the account",async()=>{
  assert.equal((await get("",other)).status,204);
  assert.equal((await get("","")).status,401);
  const input={filename:"SortSwift.csv",complete:true,payload:payload(original),revision:null};
  assert.equal((await save(input,"")).status,401);
  assert.equal((await save(input,owner,"https://untrusted.example")).status,403);
  const stored=await save(input);
  assert.equal(stored.status,200);
  const revision=(await stored.json()).revision;
  const file=await (await get()).json();
  assert.deepEqual(gunzipSync(Buffer.from(file.payload,"base64")),Buffer.from(original));
  assert.equal(file.filename,input.filename);
  assert.equal(file.complete,true);
  assert.equal(file.revision,revision);
  reads=0;
  assert.equal((await get(revision)).status,304);
  assert.equal(reads,1);
  assert.equal((await get("",other)).status,204);
});

test("replaces chunked files atomically and preserves the last shared copy during conflicts or quota failures",async()=>{
  const version=(await (await get()).json()).revision;
  const large=original+Array.from({length:16_000},(_,i)=>`${i},Card,4,${"note".repeat(9)}\r\n`).join("");
  const next={filename:"Updated.csv",complete:false,payload:payload(large),revision:version};
  assert.equal((await save({...next,revision:null})).status,409);
  const replacement=await save(next);
  assert.equal(replacement.status,200);
  const shared=await replacement.json();
  assert.equal((await save(next)).status,409);
  assert(sql.prepare("SELECT count(*) AS count FROM sortswift_csv_parts WHERE owner=?").get(owner).count>2);
  const small={...next,payload:payload(original),revision:shared.revision};
  failWrite=true;
  try { assert.equal((await save(small)).status,503); } finally { failWrite=false; }
  const preserved=await (await get(version)).json();
  assert.equal(preserved.revision,shared.revision);
  assert.equal(preserved.complete,false);
  assert.equal(gunzipSync(Buffer.from(preserved.payload,"base64")).toString(),large);
  assert.equal((await save(small)).status,200);
  assert.equal(sql.prepare("SELECT count(*) AS count FROM sortswift_csv_parts WHERE owner=?").get(owner).count,2);
});

test("rejects invalid and oversized payloads before saving them",async()=>{
  assert.equal((await save({filename:"bad.csv",complete:false,revision:null,payload:"invalid"})).status,400);
  assert.equal((await save({filename:"large.csv",complete:false,revision:null,payload:"H4sI"+"A".repeat(4*1024*1024)})).status,413);
});

test("stores the newest TCGplayer snapshot separately from the CSV and rejects a stale replacement",async()=>{
  const path="management/storefront";
  const read=(id=owner)=>handleApi(new Request("https://backend.example/api/"+path),id,path,origin);
  const put=(body,id=owner)=>handleApi(new Request("https://backend.example/api/"+path,{
    method:"POST",headers:{Origin:origin,"Content-Type":"application/json"},body:JSON.stringify(body),
  }),id,path,origin);
  const first={filename:"Storefront",complete:true,payload:payload('{"cards":[{"quantity":2}],"importedAt":10}'),revision:null};
  assert.equal((await read()).status,204);
  assert.equal((await put(first,"")).status,401);
  const saved=await put(first);
  assert.equal(saved.status,200);
  const revision=(await saved.json()).revision;
  assert.equal((await read(other)).status,204);
  reads=0;
  assert.equal((await (await read()).json()).payload,first.payload);
  assert.equal(reads,1);
  const second={...first,payload:payload('{"cards":[],"importedAt":20}'),revision};
  assert.equal((await put(second)).status,200);
  assert.equal((await put(first)).status,409);
  assert.equal((await put(second)).status,409);
  assert.equal((await (await read()).json()).payload,second.payload);
  assert.equal((await (await get()).json()).payload,payload(original));
});
