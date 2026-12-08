import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root=fileURLToPath(new URL("../",import.meta.url));
const bundle=await build({
  absWorkingDir:root,
  stdin:{contents:'export {default as worker} from "./cloudflare/worker"; export {sign} from "./cloudflare/auth";',resolveDir:root},
  bundle:true,write:false,format:"esm",platform:"node",
  plugins:[{name:"mock-worker-bindings",setup(builder) {
    builder.onResolve({filter:/^cloudflare:workers$/},()=>({path:"worker-env",namespace:"test"}));
    builder.onLoad({filter:/./,namespace:"test"},()=>({contents:"export const env=globalThis.marketplaceTestEnv;"}));
  }}],
});
const origin="https://owner.example", secret="local-test-signing-secret-not-for-production";
const env={FREE_ONLY:"true",FRONTEND_URL:origin+"/app/",OWNER_GITHUB_ID:"1",SESSION_SECRET:secret};
globalThis.marketplaceTestEnv=env;
const {worker,sign}=await import("data:text/javascript;base64,"+Buffer.from(bundle.outputFiles[0].text).toString("base64"));
const token=await sign({kind:"session",owner:"1",exp:Date.now()+60_000},secret);
const url="https://worker.example/api/management/marketplace-page";
const page={sellerKey:"b588dfe3",productLine:"pokemon-japan",from:50};
function request({method="POST",body=page,from=origin,auth=token,query=""}={}) {
  return worker.fetch(new Request(url+query,{
    method,headers:{...(from?{Origin:from}:{}),...(auth?{Authorization:"Bearer "+auth}:{}),
      "Content-Type":"application/json",Cookie:"test-app-cookie"},
    body:method==="POST"?JSON.stringify(body):undefined,
  }));
}

test("requires the owner's session, hosted origin, and production permission without reading D1",async t=>{
  const upstream=t.mock.method(globalThis,"fetch",async()=>assert.fail("Unexpected upstream fetch"));
  const preflight=await request({method:"OPTIONS",auth:null});
  assert.equal(preflight.status,204);
  assert.equal(preflight.headers.get("Access-Control-Allow-Origin"),origin);
  const otherOrigin=await request({method:"OPTIONS",from:"https://other.example",auth:null});
  assert.equal(otherOrigin.status,403);
  assert.equal(otherOrigin.headers.get("Access-Control-Allow-Origin"),null);
  assert.equal((await request({from:null})).status,403);
  assert.equal((await request({auth:null})).status,401);
  assert.equal((await request({auth:await sign({kind:"session",owner:"2",exp:Date.now()+60_000},secret)})).status,401);
  assert.equal((await request()).status,503);
  assert.equal(upstream.mock.callCount(),0);
});

test("forwards only a validated 50-product page to the fixed upstream URL",async t=>{
  env.TCGPLAYER_MARKETPLACE_PERMITTED="true";
  t.after(()=>{delete env.TCGPLAYER_MARKETPLACE_PERMITTED;});
  let expectedSort="product-sorting-name";
  const upstream=t.mock.method(globalThis,"fetch",async (destination,options)=>{
    assert.equal(destination,"https://mp-search-api.tcgplayer.com/v1/search/request?q=&isList=true&mpfev=1953");
    assert.equal(options.method,"POST");
    assert.equal(options.redirect,"manual");
    assert.deepEqual(options.headers,{"Content-Type":"application/json"});
    assert.deepEqual(JSON.parse(options.body),{
      algorithm:"revenue_synonym_v2",from:50,size:50,
      filters:{term:{productLineName:["pokemon-japan"]},range:{},match:{}},
      listingSearch:{filters:{term:{sellerStatus:"Live",sellerKey:["b588dfe3"],channelId:0},
        range:{quantity:{gte:1}},exclude:{channelExclusion:0}}},
      context:{shippingCountry:"US"},settings:{useFuzzySearch:true},
      sort:{field:expectedSort,order:"asc"},
    });
    return Response.json({results:[{results:[],totalResults:51}]});
  });
  for (const body of [{...page,url:"https://other.example"},{...page,from:5000},{...page,from:3},
    {...page,productLine:"magic"},{...page,sellerKey:"x".repeat(600)},{...page,sort:"unrecognized"}]) {
    assert.equal((await request({body})).status,400);
  }
  assert.equal((await request({query:"?url=https://other.example"})).status,400);
  assert.equal((await request({body:{...page,sellerKey:"another-store"}})).status,403);
  assert.equal(upstream.mock.callCount(),0);
  assert.equal((await request({method:"GET"})).status,405);
  const response=await request();
  assert.equal(response.status,200);
  assert.equal(response.headers.get("Cache-Control"),"no-store");
  assert.deepEqual(await response.json(),{results:[{results:[],totalResults:51}]});
  expectedSort="product-id";
  assert.equal((await request({body:{...page,sort:"product-id"}})).status,200);
  assert.equal(upstream.mock.callCount(),2);
});

test("preserves upstream status and backoff without retrying or following redirects",async t=>{
  env.TCGPLAYER_MARKETPLACE_PERMITTED="true";
  t.after(()=>{delete env.TCGPLAYER_MARKETPLACE_PERMITTED;});
  let status=403;
  const upstream=t.mock.method(globalThis,"fetch",async()=>new Response("Upstream response",{
    status,headers:{"Retry-After":"120",Location:"https://other.example"},
  }));
  for (const [upstreamStatus,expected] of [[403,403],[429,429],[401,502],[302,502]]) {
    status=upstreamStatus;
    const result=await request();
    assert.equal(result.status,expected);
    assert.equal((await result.json()).upstreamStatus,upstreamStatus);
    assert.equal(result.headers.get("Retry-After"),"120");
    assert.match(result.headers.get("Access-Control-Expose-Headers"),/Retry-After/);
    assert.equal(result.headers.get("Location"),null);
  }
  assert.equal(upstream.mock.callCount(),4);
});
