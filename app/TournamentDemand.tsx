"use client";

import {useEffect,useMemo,useRef,useState} from "react";
import {Columns3,Download,Layers3,RefreshCw,Upload} from "lucide-react";
import {appHome,inventoryCacheScope} from "../lib/client-api";
import {runImportWorker} from "../lib/import-client";
import {readDemandCsv,readDemandWorkspace,saveDemandAnalysis,saveDemandCsv,saveDemandView,setDemandRowListed} from "../lib/tournament-cache";
import {
  defaultDemandView,demandColumnChoices,demandCsv,demandRows,demandWorkspaceRows,hasUnlistedDemandRows,MIN_DECKS,MIN_TOP_DECKS,MIN_TREND_DECKS,
  type DemandAnalysis,type DemandColumn,type DemandCsv,type DemandRow,type DemandSort,type DemandView,type ParsedDemandCsv,
} from "../lib/tournament-demand";
import {cachedTournamentCoverage,compareCachedTournamentDemand,demandSource,runTournamentDemand,type DemandProgress} from "../lib/tournament-run";
import ColumnDialog from "./ColumnDialog";
import { useCellContextMenu } from "./CellContextMenu";
import { useSavedCardData } from "./CardSalesDialog";
import { tcgPlayerCardUrl } from "../lib/tcgplayer-card-link";
import WorkspaceNav from "./WorkspaceNav";

type ActiveRun = {controller: AbortController; finished?: Promise<void>};
type CachedCoverage = Awaited<ReturnType<typeof cachedTournamentCoverage>>;
const PAGE_SIZE=50;
const money=new Intl.NumberFormat(undefined,{style:"currency",currency:"USD"});
const percent=new Intl.NumberFormat(undefined,{style:"percent",maximumFractionDigits:1});
const number=new Intl.NumberFormat(undefined,{maximumFractionDigits:2});
const compact=(value: number)=>value.toLocaleString();
const message=(error: unknown)=>error instanceof Error ? error.message : String(error);

function valueOf(row: DemandRow,key: DemandSort) {
  const value=row[key];
  if (value===null || (row.unscored && key==="copies")) return "—";
  if (typeof value==="string") return value||"—";
  if (key==="price") return money.format(value);
  if (key==="usage" || key==="top") return percent.format(value);
  if (key==="trend") return (value>0?"+":"")+number.format(value*100)+" pp";
  return number.format(value);
}

function Score({score,copies}: {score: number|null;copies: number}) {
  if (score===null) return <span className="demand-score no-score">{copies ? "Insufficient data" : "No usage"}</span>;
  const color=score>=80?"high":score>=60?"medium":score>=40?"low":"minimal";
  return <span className={"demand-score "+color}>{score}</span>;
}

function RunProgress({progress,coverage,children}: {progress: DemandProgress;coverage?: CachedCoverage|null;children?: React.ReactNode}) {
  return <div className="demand-progress" role="status">
    <p>{progress.text} {progress.total!==undefined && <span>{compact(progress.complete??0)} / {compact(progress.total)}</span>}
      {progress.resumesAt && <span> Resuming around {new Date(progress.resumesAt).toLocaleTimeString([], {hour:"numeric",minute:"2-digit"})}.</span>}</p>
    {progress.total!==undefined && <progress value={progress.complete} max={progress.total}/>}
    {coverage && <p><strong>{compact(coverage.tournaments)}</strong> cached tournaments · <strong>{compact(coverage.decks)}</strong> decklists available
      {coverage.latest && <> · Latest tournament {new Date(coverage.latest).toLocaleDateString()}</>}</p>}
    {children}
  </div>;
}

export default function TournamentDemand({onSignOut,legacyScope}: {onSignOut?:()=>void;legacyScope?:string}) {
  const {showCellMenu,showRowMenu,showHeaderMenu,cellMenu}=useCellContextMenu();
  const {openCardData,cardDataDialog}=useSavedCardData();
  const [analysis,setAnalysis]=useState<DemandAnalysis|null>(null);
  const [csv,setCsv]=useState<DemandCsv|null>(null);
  const [uploading,setUploading]=useState(false);
  const [showListed,setShowListed]=useState(false);
  const [showColumns,setShowColumns]=useState(false);
  const [savingListing,setSavingListing]=useState(false);
  const listingWrite=useRef(false);
  const [view,setView]=useState<DemandView>(defaultDemandView);
  const [page,setPage]=useState(1);
  const [loaded,setLoaded]=useState(false);
  const [error,setError]=useState("");
  const [warning,setWarning]=useState("");
  const [refreshProgress,setRefreshProgress]=useState<DemandProgress|null>(null);
  const [cachedProgress,setCachedProgress]=useState<DemandProgress|null>(null);
  const [cachedCoverage,setCachedCoverage]=useState<CachedCoverage|null>(null);
  const refreshRun=useRef<ActiveRun|null>(null);
  const cachedRun=useRef<ActiveRun|null>(null);
  const previewWindow=useRef(false);
  const fileInput=useRef<HTMLInputElement>(null);
  const viewWrite=useRef<Promise<unknown>>(Promise.resolve());
  const scope=()=>legacyScope??inventoryCacheScope();

  useEffect(()=>{
    const cacheKey=scope();
    const controller=new AbortController();
    if (cacheKey) void readDemandWorkspace(cacheKey).then(saved=>{
      if (controller.signal.aborted) return;
      setCsv(saved.csv??null);
      setAnalysis(saved.analysis??null);
      if (saved.view) {
        const restored={...defaultDemandView,...saved.view};
        if (saved.view.columnOrderVersion!==1)
          restored.visibleColumns=defaultDemandView.visibleColumns.filter(key=>restored.visibleColumns.includes(key));
        setView(restored);
      }
    }).catch(()=>{if (!controller.signal.aborted) setWarning("Tournament analysis storage is unavailable in this browser.");})
      .finally(()=>{if (!controller.signal.aborted) setLoaded(true);});
    else setLoaded(true);
    return ()=>{
      controller.abort();
      refreshRun.current?.controller.abort();
      cachedRun.current?.controller.abort();
    };
  },[legacyScope]);

  const cooldown=refreshProgress?.resumesAt;
  useEffect(()=>{
    setCachedCoverage(null);
    if (!cooldown) return;
    let active=true;
    void cachedTournamentCoverage(Number(view.minimumPlayers))
      .then(coverage=>{if (active) setCachedCoverage(coverage);})
      .catch(()=>{});
    return ()=>{active=false;};
  },[cooldown,view.minimumPlayers]);

  const changeView=(patch: Partial<DemandView>,resetPage=true)=>{
    const next={...view,...patch};
    setView(next);
    if (resetPage) setPage(1);
    const cacheKey=scope();
    if (!cacheKey) return;
    viewWrite.current=viewWrite.current.catch(()=>{}).then(()=>saveDemandView(cacheKey,next)).catch(()=>{
      setWarning("Tournament view settings could not be saved in this browser.");
    });
  };

  const uploadCsv=async (file: File)=>{
    if (!loaded || uploading || listingWrite.current || refreshRun.current || cachedRun.current) return;
    const cacheKey=scope();
    if (!cacheKey) {setError("Sign in to upload a tournament CSV.");return;}
    setUploading(true);
    setError("");
    setWarning("");
    try {
      const parsed=await runImportWorker<ParsedDemandCsv>(await file.text(),"tournament");
      const next={...parsed,filename:file.name,version:crypto.randomUUID(),updatedAt:Date.now()};
      await saveDemandCsv(cacheKey,next);
      setCsv(next);
      setAnalysis(null);
      setShowListed(false);
      setPage(1);
    } catch (problem) {
      setError(message(problem));
    } finally {
      setUploading(false);
    }
  };

  const changeListed=async (row: DemandRow,listed: boolean)=>{
    const cacheKey=scope();
    if (!cacheKey || !csv || uploading || listingWrite.current || refreshRun.current || cachedRun.current) return;
    listingWrite.current=true;
    setSavingListing(true);
    setError("");
    try {
      const updated=await setDemandRowListed(cacheKey,csv.version,Number(row.key),listed);
      if (!updated) throw new Error("The tournament CSV changed in another tab. Reopen Tournament Demand to use the current upload.");
      setCsv(updated);
    } catch (problem) {
      setError(message(problem));
    } finally {
      listingWrite.current=false;
      setSavingListing(false);
    }
  };

  const run=(mode: "cached"|"refresh")=>{
    const cached=mode==="cached";
    const preview=cached && Boolean(refreshRun.current) && previewWindow.current;
    if (cachedRun.current || (refreshRun.current && !preview) || !loaded || uploading || listingWrite.current || !csv || !hasUnlistedDemandRows(csv)) return;
    const minimumPlayers=Number(view.minimumPlayers);
    if (!Number.isSafeInteger(minimumPlayers) || minimumPlayers<1) {
      setError("Enter a positive whole number for minimum participants.");
      return;
    }
    const cacheKey=scope();
    if (!cacheKey) {setError("Sign in to run Tournament Demand.");return;}
    const controller=new AbortController();
    const active=cached ? cachedRun : refreshRun;
    const job: ActiveRun={controller};
    active.current=job;
    const updateProgress=cached ? setCachedProgress : (value: DemandProgress|null)=>{
      previewWindow.current=value?.waitingOn==="tournaments";
      setRefreshProgress(value);
    };
    const beforeResume=async ()=>{
      previewWindow.current=false;
      if (cachedRun.current) {
        setRefreshProgress({text:"Finishing the cached comparison before resuming the refresh…"});
        await cachedRun.current.finished;
      }
    };
    setError("");
    setWarning("");
    updateProgress({text:"Loading your tournament CSV…"});
    const perform=async ()=>{
      const source=await readDemandCsv(cacheKey);
      controller.signal.throwIfAborted();
      if (!source) throw new Error("Upload a tournament CSV before running analysis.");
      setCsv(source);
      if (!hasUnlistedDemandRows(source)) throw new Error("Uncheck a card in Listed before comparing.");
      const compare=cached ? compareCachedTournamentDemand : runTournamentDemand;
      const request=demandSource(controller.signal,updateProgress,cached ? undefined : beforeResume);
      const next=await compare(source,request,updateProgress,controller.signal,minimumPlayers);
      controller.signal.throwIfAborted();
      const saved=await saveDemandAnalysis(cacheKey,next);
      const current=await readDemandCsv(cacheKey).catch(()=>null);
      controller.signal.throwIfAborted();
      if (current) setCsv(current);
      if (!saved) throw new Error("The tournament CSV was replaced in another tab. Compare the new upload.");
      setAnalysis(next);
      setPage(1);
    };
    const performWithPreview=async ()=>{
      try {
        await perform();
      } finally {
        if (!cached) {
          previewWindow.current=false;
          await cachedRun.current?.finished;
        }
      }
    };
    job.finished=(async ()=>{
      try {
        // A preview runs inside this tab's refresh lock. The refresh waits for it before resuming.
        if (navigator.locks && !preview) await navigator.locks.request("tournament-demand:"+cacheKey,{ifAvailable:true},async lock=>{
          if (!lock) throw new Error("Tournament analysis is already running in another tab.");
          await performWithPreview();
        });
        else await performWithPreview();
      } catch (problem) {
        if (!controller.signal.aborted) setError(message(problem));
      } finally {
        active.current=null;
        updateProgress(null);
      }
    })();
  };

  const busy=!!refreshProgress || !!cachedProgress;
  const canPreview=refreshProgress?.waitingOn==="tournaments" && (cachedCoverage?.decks??0)>0;
  const activeAnalysis=analysis?.inventory.version===csv?.version ? analysis : null;
  const cards=useMemo(()=>csv ? demandWorkspaceRows(csv,activeAnalysis?.rows??[]) : {listed:[],unlisted:[]},[csv,activeAnalysis]);
  const rows=useMemo(()=>showListed
    ? demandRows(cards.listed,{...defaultDemandView,search:view.search,sort:view.sort,direction:view.direction,showUnused:true})
    : demandRows(cards.unlisted,view),[cards,view,showListed]);
  const visibleColumns=view.visibleColumns.flatMap(key=>{
    const column=demandColumnChoices.find(choice=>choice.key===key);
    return column ? [column] : [];
  });
  const changeColumns=(visibleColumns: DemandColumn[])=>changeView({visibleColumns},false);
  const pageCount=Math.max(1,Math.ceil(rows.length/PAGE_SIZE));
  const currentPage=Math.min(page,pageCount);
  const visible=rows.slice((currentPage-1)*PAGE_SIZE,currentPage*PAGE_SIZE);
  const hasUnlisted=!!csv && hasUnlistedDemandRows(csv);
  const toggleListedView=(listed: boolean)=>{
    setShowListed(listed);
    setPage(1);
  };
  const download=()=>{
    if (!activeAnalysis || showListed) return;
    const data=demandCsv(activeAnalysis,rows,view.exportLimit,view.originalCsv);
    const url=URL.createObjectURL(data);
    const anchor=document.createElement("a");
    anchor.href=url;
    anchor.download=view.originalCsv ? "tournament-demand-sortswift.csv" : "tournament-demand-ranked.csv";
    anchor.click();
    setTimeout(()=>URL.revokeObjectURL(url),60_000);
  };

  return <div className="app-shell">
    <header className="topbar">
      <a className="brand" href={appHome()}><span className="brand-icon"><Layers3 size={22}/></span>
        <span className="wordmark">SortSwift <span>Market</span></span></a>
      {onSignOut && <button className="button subtle" onClick={onSignOut}>Sign out</button>}
    </header>
    <main className="demand-page">
      <WorkspaceNav current="demand"/>
      <div className="page-heading">
        <div><h1>Tournament Demand</h1><p>Compare your tournament CSV with the last 30 days of Pokémon TCG Standard play.</p></div>
        <div className="actions">
          <input ref={fileInput} type="file" accept=".csv,text/csv" aria-label="Tournament CSV" hidden
            onChange={event=>{
              const file=event.currentTarget.files?.[0];
              event.currentTarget.value="";
              if (file) void uploadCsv(file);
            }}/>
          <label className="demand-minimum">Minimum participants<input type="number" min="1" step="1"
            value={view.minimumPlayers} disabled={busy || !loaded} onChange={event=>changeView({minimumPlayers:event.target.value})}/></label>
          <button className="button" disabled={!loaded || uploading || busy || savingListing} onClick={()=>fileInput.current?.click()}>
            <Upload size={16}/> {uploading ? "Reading CSV…" : csv ? "Replace Tournament CSV" : "Upload Tournament CSV"}
          </button>
          {refreshProgress && <button className="button" onClick={()=>refreshRun.current?.controller.abort()}>Cancel Refresh</button>}
          {cachedProgress && <button className="button" onClick={()=>cachedRun.current?.controller.abort()}>Cancel Cached Comparison</button>}
          <button className="button" disabled={!loaded || !!cachedProgress || (!!refreshProgress && !canPreview) || uploading || savingListing || !hasUnlisted} onClick={()=>run("cached")}>
            Compare Using Cached Decklists
          </button>
          <button className="button primary" disabled={!loaded || busy || uploading || savingListing || !hasUnlisted} onClick={()=>run("refresh")}>
            <RefreshCw size={16}/> Refresh Decklists and Analyze
          </button>
        </div>
      </div>
      <dl className="demand-summary">
        <div><dt>Tournament CSV</dt><dd>{csv?.filename??"No CSV uploaded"}
          {!!csv?.listedRowsSkipped && <span className="muted small"> · Re-upload to recover {compact(csv.listedRowsSkipped)} previously skipped listed rows</span>}
        </dd></div>
        <div><dt>Last analysis</dt><dd>{activeAnalysis ? new Date(activeAnalysis.timestamp).toLocaleString() : "—"}</dd></div>
        <div><dt>Tournaments analyzed</dt><dd>{activeAnalysis ? compact(activeAnalysis.tournaments.length) : "—"}{activeAnalysis?.cachedOnly && <span className="muted small"> (cached)</span>}</dd></div>
        <div><dt>Decks analyzed</dt><dd>{activeAnalysis ? compact(activeAnalysis.counts.decks) : "—"}</dd></div>
        <div><dt>Matching inventory cards</dt><dd>{activeAnalysis ? compact(cards.unlisted.filter(row=>row.rank!==null).length) : "—"}</dd></div>
      </dl>
      {warning && <p className="banner notice" role="status">{warning}</p>}
      {error && <p className="banner error" role="alert">{error}{activeAnalysis ? " Your previous results are still available." : ""}</p>}
      {refreshProgress && <RunProgress progress={refreshProgress} coverage={cooldown ? cachedCoverage : null}>
        {canPreview && !cachedProgress &&
          <p>Use Compare Using Cached Decklists to compare your CSV with the decklists already downloaded.</p>}
      </RunProgress>}
      {cachedProgress && <RunProgress progress={cachedProgress}/>}
      {csv && <>
        <section className="inventory-panel" aria-label="Tournament CSV rows">
          <div className="demand-list-views">
            <div className="demand-list-tabs" role="group" aria-label="Listing status">
              <button className={"button"+(!showListed?" primary":"")} aria-pressed={!showListed} onClick={()=>toggleListedView(false)}>Unlisted</button>
              <button className={"button"+(showListed?" primary":"")} aria-pressed={showListed} onClick={()=>toggleListedView(true)}>
                Listed ({compact(cards.listed.length)})
              </button>
            </div>
            <button type="button" className="button" aria-label="Table columns" aria-haspopup="dialog" onClick={()=>setShowColumns(true)}>
              <Columns3 size={16}/> <span className="optional-label">Columns</span>
            </button>
          </div>
          <div className="demand-controls">
            <label>Search<input type="search" value={view.search} onChange={event=>changeView({search:event.target.value})}/></label>
            {!showListed && <>
              <label>Card type<select value={view.type} onChange={event=>changeView({type:event.target.value})}>
                <option value="">All types</option><option value="pokemon">Pokémon</option><option value="trainer">Trainer</option>
                <option value="energy">Energy</option><option value="unknown">Unknown</option>
              </select></label>
              <fieldset><legend>Market price</legend>
                <input type="number" min="0" step="0.01" aria-label="Minimum market price" placeholder="Min" value={view.minPrice} onChange={event=>changeView({minPrice:event.target.value})}/>
                <input type="number" min="0" step="0.01" aria-label="Maximum market price" placeholder="Max" value={view.maxPrice} onChange={event=>changeView({maxPrice:event.target.value})}/>
              </fieldset>
              <fieldset><legend>Sell priority</legend>
                <input type="number" min="0" max="100" aria-label="Minimum sell priority" placeholder="Min" value={view.minScore} onChange={event=>changeView({minScore:event.target.value})}/>
                <input type="number" min="0" max="100" aria-label="Maximum sell priority" placeholder="Max" value={view.maxScore} onChange={event=>changeView({maxScore:event.target.value})}/>
              </fieldset>
              <label className="check-label"><input type="checkbox" checked={view.showUnused} onChange={event=>changeView({showUnused:event.target.checked})}/> Show cards with no tournament usage</label>
            </>}
          </div>
          <div className="table-scroll demand-table"><table onContextMenu={showHeaderMenu}>
            <thead><tr>{visibleColumns.map(({key,label})=>key==="listed"
              ? <th scope="col" key={key} className="demand-list-check">{label}</th>
              : <th scope="col" key={key} aria-sort={view.sort===key ? view.direction==="asc"?"ascending":"descending" : "none"}>
                <button type="button" onClick={()=>changeView({sort:key,direction:view.sort===key
                  ? view.direction==="asc"?"desc":"asc" : ["rank","name","set","number"].includes(key)?"asc":"desc"})}>{label}</button>
              </th>)}</tr></thead>
            <tbody>{visible.map(row=><tr key={row.key} onContextMenu={event=>showRowMenu(event,()=>openCardData(row))}>
              {visibleColumns.map(({key})=>key==="listed"
                ? <td key={key} className="demand-list-check"
                    onClick={event=>{if (!(event.target instanceof HTMLInputElement)) showCellMenu(event);}}><input type="checkbox" checked={showListed} disabled={busy || uploading || savingListing}
                  aria-label={showListed ? "Mark "+row.name+" as unlisted" : "Mark "+row.name+" as listed"}
                  onChange={event=>void changeListed(row,event.target.checked)}/></td>
                : <td key={key} onClick={event=>showCellMenu(event,{
                  tcgPlayer:key==="name"?tcgPlayerCardUrl(row.productId,row.name):undefined,
                })}>{key==="name"?<button type="button" className="cell-card-name" aria-haspopup="menu">{valueOf(row,key)}</button>:
                  key==="score" && !row.unscored ? <Score score={row.score} copies={row.copies}/> : valueOf(row,key)}</td>)}
            </tr>)}</tbody>
          </table>{!visible.length && <p className="demand-empty muted">
            {showListed && !cards.listed.length ? "No listed cards." : !showListed && !hasUnlisted
              ? "All cards are listed. Open Listed and uncheck a card to compare it." : "No cards match these filters."}
          </p>}</div>
          <div className="table-footer">
            <div><strong>{compact(rows.length)}</strong> rows</div>
            <div className="pagination">
              <span>{currentPage} / {pageCount}</span>
              <button className="button small-button" disabled={currentPage<=1} onClick={()=>setPage(currentPage-1)}>Previous</button>
              <button className="button small-button" disabled={currentPage>=pageCount} onClick={()=>setPage(currentPage+1)}>Next</button>
            </div>
          </div>
        </section>
      </>}
      {activeAnalysis && !showListed && <>
        <div className="demand-export">
          <label>Export <select value={view.exportLimit} onChange={event=>changeView({exportLimit:event.target.value})}>
            <option value="25">Top 25</option><option value="50">Top 50</option><option value="100">Top 100</option>
            <option value="all">All matching cards</option>
          </select></label>
          <label className="check-label"><input type="checkbox" checked={view.originalCsv} onChange={event=>changeView({originalCsv:event.target.checked})}/> Original SortSwift CSV columns</label>
          <button className="button" disabled={!rows.some(row=>row.rank!==null)} onClick={download}><Download size={15}/> Export CSV</button>
        </div>
        <details className="demand-method muted small">
          <summary>How demand is calculated</summary>
          <p>Sell priority measures competitive use on a whole-number scale from 0 to 100. It does not predict TCGplayer sales or sale speed. The score weights copies per deck (60%), deck usage (25%), positive usage change (10%), and Top 8 usage (5%). Copies per deck are normalized at four copies. Missing trend or Top 8 data leaves the other weights proportional.</p>
          <p>This analysis used a {activeAnalysis.minimumPlayers}-participant minimum. Trend compares the most recent seven days with the seven days before them. A score needs {MIN_DECKS} valid decks, trend needs {MIN_TREND_DECKS} decks in each period, and Top 8 usage needs {MIN_TOP_DECKS} valid top-eight decks. {activeAnalysis.skipped ? compact(activeAnalysis.skipped)+" tournaments had no valid completed decklists. " : ""}Exports use sell-priority rank and the current filters.</p>
          <a href="https://docs.limitlesstcg.com/developer/tournaments" target="_blank" rel="noreferrer">Limitless tournament data</a>
        </details>
      </>}
      {loaded && !busy && !activeAnalysis && !showListed && (!csv || hasUnlisted) && <p className="demand-empty muted">
        {csv ? "Compare with cached decklists or refresh tournament data to calculate demand." : "Upload a CSV with card names, sets, and collector numbers to get started."}
      </p>}
    </main>
    {cellMenu}
    {cardDataDialog}
    {showColumns && <ColumnDialog columns={demandColumnChoices} visibleColumns={view.visibleColumns}
      canHideColumn={key=>key==="listed" || visibleColumns.some(column=>column.key!=="listed" && column.key!==key)}
      onChange={changeColumns}
      onReset={()=>changeColumns(defaultDemandView.visibleColumns)}
      onClose={()=>setShowColumns(false)}
      onDone={()=>{void viewWrite.current.then(()=>setShowColumns(false));}}
    />}
  </div>;
}
