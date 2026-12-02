import { AppError, database } from "./data";
import { maxSortSwiftCsvPayload, type SortSwiftCsvVersion } from "./sortswift-csv";

const chunkSize=512*1024;
const bodyLimit=maxSortSwiftCsvPayload+8192;
const headers={"Cache-Control":"no-store"};
const files={
  sortswift:{table:"sortswift_csv_parts",label:"SortSwift CSV"},
  storefront:{table:"tcg_marketplace_parts",label:"TCGplayer inventory"},
} as const;
type ManagementFile=keyof typeof files;

export async function readManagementFile(owner: string, kind: ManagementFile, revision: string | null) {
  const {table}=files[kind];
  const db=database();
  if (revision) {
    const head=await db.prepare(`SELECT data FROM ${table} WHERE owner=? AND part=0`).bind(owner).first<string>("data");
    if (!head) return new Response(null,{status:204,headers});
    if ((JSON.parse(head) as SortSwiftCsvVersion).revision===revision) return new Response(null,{status:304,headers});
  }

  // The full read includes its own metadata so it stays consistent during a replacement.
  const {results:[metadata,...chunks]}=await db.prepare(`SELECT data FROM ${table} WHERE owner=? ORDER BY part`)
    .bind(owner).all<{data: string}>();
  if (!metadata) return new Response(null,{status:204,headers});
  return Response.json({...JSON.parse(metadata.data),payload:chunks.map(chunk=>chunk.data).join("")},{headers});
}

async function readUpload(request: Request, label: string) {
  if (Number(request.headers.get("Content-Length"))>bodyLimit)
    throw new AppError("The compressed "+label+" is too large to sync.",413);
  if (!request.body) throw new AppError("An upload is required.");
  const reader=request.body.getReader();
  const decoder=new TextDecoder();
  let size=0, body="";
  try {
    for (;;) {
      const {value,done}=await reader.read();
      if (done) break;
      size+=value.byteLength;
      if (size>bodyLimit) {
        await reader.cancel();
        throw new AppError("The compressed "+label+" is too large to sync.",413);
      }
      body+=decoder.decode(value,{stream:true});
    }
  } finally { reader.releaseLock(); }
  try { return JSON.parse(body+decoder.decode()) as Record<string, unknown> | null; }
  catch { throw new AppError("The "+label+" upload is invalid."); }
}

export async function saveManagementFile(owner: string, kind: ManagementFile, request: Request) {
  const {table,label}=files[kind];
  const upload=await readUpload(request,label);
  const {filename,complete,payload,revision}=upload??{};
  if (typeof filename!=="string" || !filename.trim() || filename.length>255 ||
      typeof complete!=="boolean" || typeof payload!=="string" || !payload.startsWith("H4sI") ||
      payload.length%4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(payload) ||
      (revision!==null && (typeof revision!=="string" || !/^[\da-f-]{36}$/.test(revision)))) {
    throw new AppError("The "+label+" upload is invalid.");
  }
  if (payload.length>maxSortSwiftCsvPayload) throw new AppError("The compressed "+label+" is too large to sync.",413);

  const metadata: SortSwiftCsvVersion={revision:crypto.randomUUID(),filename,importedAt:Date.now(),complete};
  const head=JSON.stringify(metadata);
  const db=database();
  const update=revision===null
    ?db.prepare(`INSERT OR IGNORE INTO ${table} (owner,part,data) VALUES (?,0,?)`).bind(owner,head)
    :db.prepare(`UPDATE ${table} SET data=? WHERE owner=? AND part=0 AND json_extract(data,'$.revision')=?`)
      .bind(head,owner,revision);
  const updatedHead=`EXISTS (SELECT 1 FROM ${table} WHERE owner=? AND part=0 AND data=?)`;
  const remove=db.prepare(`DELETE FROM ${table} WHERE owner=? AND part>0 AND `+updatedHead).bind(owner,owner,head);
  const insert=`INSERT INTO ${table} (owner,part,data) SELECT ?,?,? WHERE `+updatedHead;
  const chunks=[];
  for (let offset=0;offset<payload.length;offset+=chunkSize) {
    chunks.push(db.prepare(insert).bind(owner,offset/chunkSize+1,payload.slice(offset,offset+chunkSize),owner,head));
  }
  const [saved]=await db.batch([update,remove,...chunks]);
  if (!saved.meta.changes) throw new AppError("The saved "+label+" changed on another device. Reopen TCG Management before replacing it.",409);
  return Response.json(metadata,{headers});
}
