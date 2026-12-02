import { lazy, Suspense, useEffect, useState, type ReactNode } from "react";
import { LoaderCircle } from "lucide-react";
import { apiFetch } from "../lib/client-api";
import { formatValue, marketColumns } from "../lib/domain";
import CardNameLink from "./CardNameLink";
import Modal from "./Modal";

const HistoryChart=lazy(()=>import("./HistoryChart"));
const dateLabel=(value: number|null|undefined)=>value
  ? new Date(value).toLocaleString(undefined,{month:"short",day:"numeric",year:"numeric",hour:"numeric",minute:"2-digit"})
  : "N/A";
type CardIdentity = {name?: string;set?: string;number?: string;condition?: string;printing?: string;language?: string;
  skuId?: unknown;productId?: unknown};
type SalesData = {market?: Record<string,unknown>|null;fetchedAt?: number|null;
  detail?: {product?: {productId?: unknown;imageUrl?: string};history?: {date:number;units:number|null}[];
    granularity?: string;notes?: string[]}|null};

export function CardSalesDialog({card,sales,originals,loading,error,onClose,children,values,dateFrom,dateTo,averagePrompt}: {
  card: CardIdentity;sales?: SalesData;originals?: Record<string,unknown>[];loading?: boolean;error?: string;
  onClose: ()=>void;children?: ReactNode;values?: Record<string,unknown>;dateFrom?: string;dateTo?: string;averagePrompt?: string;
}) {
  const {detail,market}=sales??{};
  const productId=detail?.product?.productId||card.productId;
  const available=Boolean(market?.analyzed||market?.available);
  return <Modal wide error={error} title={<CardNameLink productId={productId}>{card.name||"Card details"}</CardNameLink>} onClose={onClose}>
    <div className="modal-body card-detail">
      {loading ? <div className="detail-loading"><LoaderCircle size={22} className="spin"/> Loading card details…</div> : <>
        <div className="detail-header">
          {detail?.product?.imageUrl && <img src={detail.product.imageUrl} alt={card.name||"Card"} referrerPolicy="no-referrer"/>}
          <div>
            <p>{[card.set,card.number].filter(Boolean).join(" · ")}</p>
            <p className="muted">{card.condition||"Condition not provided"} · {card.printing||"Printing not provided"} · {card.language||"Language not provided"}</p>
            <p className="small muted">TCGplayer SKU {String(card.skuId||"N/A")} · Product {String(productId||"N/A")}</p>
            <p className="small muted">Sales history updated {dateLabel(sales?.fetchedAt)}</p>
          </div>
        </div>
        {children}
        {detail && <>
          <h3>Units sold</h3>
          <Suspense fallback={<p className="muted">Loading chart…</p>}>
            <HistoryChart history={(detail.history??[]).filter(point=>
              (!dateFrom||point.date>=Date.parse(dateFrom))&&(!dateTo||point.date<Date.parse(dateTo)+86_400_000))}/>
          </Suspense>
          <p className="small muted">{detail.granularity==="daily"?"Daily totals are selected by their reported date.":
            "Weekly totals are selected by their reported date. Exact daily counts are not available."}</p>
        </>}
        {!detail && !available && <p className="small muted">No saved sales history for this card.</p>}
        <div className="detail-metrics">
          {marketColumns.filter(column=>column.key!=="avgDailySold" || averagePrompt!==undefined).map(column=>{
            const value=values?values[column.key]:market?.[column.key];
            return <div key={column.key}>
              <span title={column.note}>{column.label}</span>
              <strong>
                {(column.key==="unitsSold"||column.key==="avgDailySold") && market?.lowerBound && value!=null ? "≥" : ""}
                {column.key==="avgDailySold" && averagePrompt ? averagePrompt : available?formatValue(value,column.kind):"No Data"}
              </strong>
            </div>;
          })}
        </div>
        {detail?.notes?.map((note,index)=><p className="source-note" key={index}>{note}</p>)}
        {originals?.length ? <details>
          <summary>Original CSV values</summary>
          <p className="small muted">Showing up to 20 original rows for this card. Exports preserve every row.</p>
          {originals.map((row,index)=><dl key={index} className="original-values">
            {Object.entries(row).map(([label,value])=><div key={label}><dt>{label}</dt><dd>{String(value)}</dd></div>)}
          </dl>)}
        </details>:null}
      </>}
    </div>
  </Modal>;
}

export function useSavedCardData() {
  const [card,setCard]=useState<CardIdentity|null>(null);
  return {openCardData:setCard,cardDataDialog:card?<SavedCardData key={JSON.stringify(card)} card={card} onClose={()=>setCard(null)}/>:null};
}

function SavedCardData({card,onClose}: {card: CardIdentity;onClose: ()=>void}) {
  const [sales,setSales]=useState<SalesData>();
  const [error,setError]=useState("");
  const product=String(card.productId??""), sku=String(card.skuId??"");
  const hasId=/^\d+$/.test(product)||/^\d+$/.test(sku);
  useEffect(()=>{
    if (!hasId) return;
    const controller=new AbortController();
    const query=new URLSearchParams({productId:product,skuId:sku});
    void apiFetch("/api/card/sales?"+query,{signal:controller.signal}).then(async response=>{
      if (!response.ok) {
        const body=await response.json().catch(()=>null) as {error?: string}|null;
        throw Error(body?.error||"Could not load saved sales history.");
      }
      const result=await response.json() as SalesData;
      if (!controller.signal.aborted) setSales(result);
    }).catch(problem=>{
      if (!controller.signal.aborted) setError(problem instanceof Error?problem.message:"Could not load saved sales history.");
    });
    return ()=>controller.abort();
  },[hasId,product,sku]);
  return <CardSalesDialog card={card} sales={sales} error={error} loading={hasId && !sales && !error} onClose={onClose}/>;
}
