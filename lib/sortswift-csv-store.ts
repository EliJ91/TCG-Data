import { AppError, database } from "./data";
import { maxSortSwiftCsvPayload, type SortSwiftCsvVersion } from "./sortswift-csv";

const chunkSize=512*1024;
const bodyLimit=maxSortSwiftCsvPayload+8192;
const headQuery="SELECT data FROM sortswift_csv_parts WHERE owner=? AND part=0";
const partsQuery="SELECT data FROM sortswift_csv_parts WHERE owner=? ORDER BY part";
const headers={"Cache-Control":"no-store"};

export async function readSortSwiftCsv(owner: string, revision: string | null) {
  const db=database();
  const head=await db.prepare(headQuery).bind(owner).first<string>("data");
  if (!head) return new Response(null,{status:204,headers});
  if (revision && (JSON.parse(head) as SortSwiftCsvVersion).revision===revision)
    return new Response(null,{status:304,headers});

  // The full read includes its own metadata so it stays consistent during a replacement.
  const {results:[metadata,...chunks]}=await db.prepare(partsQuery).bind(owner).all<{data: string}>();
  return Response.json({...JSON.parse(metadata.data),payload:chunks.map(chunk=>chunk.data).join("")},{headers});
}

async function readUpload(request: Request) {
  if (Number(request.headers.get("Content-Length"))>bodyLimit)
    throw new AppError("The compressed SortSwift CSV is too large to sync.",413);
  if (!request.body) throw new AppError("A SortSwift CSV is required.");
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
        throw new AppError("The compressed SortSwift CSV is too large to sync.",413);
      }
      body+=decoder.decode(value,{stream:true});
    }
  } finally { reader.releaseLock(); }
  try { return JSON.parse(body+decoder.decode()) as Record<string, unknown> | null; }
  catch { throw new AppError("The SortSwift CSV upload is invalid."); }
}

export async function saveSortSwiftCsv(owner: string, request: Request) {
  const upload=await readUpload(request);
  const {filename,complete,payload,revision}=upload??{};
  if (typeof filename!=="string" || !filename.trim() || filename.length>255 ||
      typeof complete!=="boolean" || typeof payload!=="string" || !payload.startsWith("H4sI") ||
      payload.length%4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(payload) ||
      (revision!==null && (typeof revision!=="string" || !/^[\da-f-]{36}$/.test(revision)))) {
    throw new AppError("The SortSwift CSV upload is invalid.");
  }
  if (payload.length>maxSortSwiftCsvPayload) throw new AppError("The compressed SortSwift CSV is too large to sync.",413);

  const metadata: SortSwiftCsvVersion={revision:crypto.randomUUID(),filename,importedAt:Date.now(),complete};
  const head=JSON.stringify(metadata);
  const db=database();
  const update=revision===null
    ?db.prepare("INSERT OR IGNORE INTO sortswift_csv_parts (owner,part,data) VALUES (?,0,?)").bind(owner,head)
    :db.prepare("UPDATE sortswift_csv_parts SET data=? WHERE owner=? AND part=0 AND json_extract(data,'$.revision')=?")
      .bind(head,owner,revision);
  const updatedHead="EXISTS (SELECT 1 FROM sortswift_csv_parts WHERE owner=? AND part=0 AND data=?)";
  const remove=db.prepare("DELETE FROM sortswift_csv_parts WHERE owner=? AND part>0 AND "+updatedHead).bind(owner,owner,head);
  const insert="INSERT INTO sortswift_csv_parts (owner,part,data) SELECT ?,?,? WHERE "+updatedHead;
  const chunks=[];
  for (let offset=0;offset<payload.length;offset+=chunkSize) {
    chunks.push(db.prepare(insert).bind(owner,offset/chunkSize+1,payload.slice(offset,offset+chunkSize),owner,head));
  }
  const [saved]=await db.batch([update,remove,...chunks]);
  if (!saved.meta.changes) throw new AppError("The saved SortSwift CSV changed on another device. Reopen TCG Management before replacing it.",409);
  return Response.json(metadata,{headers});
}
