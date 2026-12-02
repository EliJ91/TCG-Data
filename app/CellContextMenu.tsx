import { useCallback, useEffect, useLayoutEffect, useRef, useState, type MouseEvent } from "react";
import { Copy, Pencil } from "lucide-react";

type CellActions = {value: string; x: number; y: number; cell: HTMLTableCellElement; bounds: DOMRect; edit?: () => void};

function CellContextMenu({actions,onClose}: {actions: CellActions;onClose: ()=>void}) {
  const menu=useRef<HTMLDivElement>(null);
  const [failed,setFailed]=useState<CellActions|null>(null);
  useLayoutEffect(()=>{
    const node=menu.current;
    if (!node) return;
    node.style.left=Math.max(4,Math.min(actions.x,window.innerWidth-node.offsetWidth-4))+"px";
    node.style.top=Math.max(4,Math.min(actions.y,window.innerHeight-node.offsetHeight-4))+"px";
  },[actions,failed]);
  useLayoutEffect(()=>{
    menu.current?.querySelector("button")?.focus({preventScroll:true});
  },[actions]);
  useEffect(()=>{
    const outside=(event: PointerEvent)=>{
      if (event.target instanceof Node && !menu.current?.contains(event.target)) onClose();
    };
    const scrolled=()=>{
      const bounds=actions.cell.getBoundingClientRect();
      if (bounds.left!==actions.bounds.left || bounds.top!==actions.bounds.top) onClose();
    };
    document.addEventListener("pointerdown",outside);
    window.addEventListener("scroll",scrolled,true);
    window.addEventListener("resize",onClose);
    return ()=>{
      document.removeEventListener("pointerdown",outside);
      window.removeEventListener("scroll",scrolled,true);
      window.removeEventListener("resize",onClose);
    };
  },[actions,onClose]);

  const copy=async ()=>{
    try {
      await navigator.clipboard.writeText(actions.value);
      onClose();
    } catch {
      setFailed(actions);
    }
  };

  return <div ref={menu} className="cell-context-menu" role="menu" aria-label="Cell actions"
    onBlur={event=>{if (!event.currentTarget.contains(event.relatedTarget)) onClose();}}
    onKeyDown={event=>{
      if (event.key==="Escape") {
        event.preventDefault();
        onClose();
        return;
      }
      const items=Array.from(event.currentTarget.querySelectorAll("button"));
      const index=items.findIndex(item=>item===document.activeElement);
      const next=event.key==="ArrowDown"?(index+1)%items.length:
        event.key==="ArrowUp"?(index+items.length-1)%items.length:
        event.key==="Home"?0:event.key==="End"?items.length-1:undefined;
      if (next!==undefined) {
        event.preventDefault();
        items[next]?.focus({preventScroll:true});
      }
    }}>
    {actions.edit && <button type="button" role="menuitem" onClick={()=>{onClose();actions.edit?.();}}><Pencil size={15}/> Edit</button>}
    <button type="button" role="menuitem" onClick={()=>void copy()}><Copy size={15}/> Copy</button>
    {failed===actions && <p className="cell-copy-error" role="status">Copy failed</p>}
  </div>;
}

export function useCellContextMenu() {
  const [actions,setActions]=useState<CellActions|null>(null);
  const close=useCallback(()=>setActions(null),[]);
  const showCellMenu=(event: MouseEvent<HTMLElement>,edit?: ()=>void)=>{
    if (!(event.target instanceof Element) || event.defaultPrevented) return;
    const cell=event.target.closest<HTMLTableCellElement>("td,th");
    if (!cell || !event.currentTarget.contains(cell)) return;
    event.preventDefault();
    event.stopPropagation();
    const check=cell.querySelector<HTMLInputElement>('input[type="checkbox"]');
    const value=cell.dataset.copyValue??(check?String(check.checked):cell.innerText.trim());
    const bounds=cell.getBoundingClientRect();
    setActions({value,edit,cell,bounds,x:event.clientX||bounds.left,y:event.clientY||bounds.bottom});
  };
  return {showCellMenu,cellMenu:actions?<CellContextMenu actions={actions} onClose={close}/>:null};
}
