"use client";

import { useRef, useState } from "react";
import { GripVertical } from "lucide-react";
import Modal from "./Modal";

type Choice<Key extends string> = {key: Key; label: string};
type Props<Key extends string> = {
  columns: Choice<Key>[];
  visibleColumns: Key[];
  onChange: (keys: Key[]) => void;
  onReset: () => void;
  onClose: () => void;
  onDone: () => void;
  canHideColumn?: (key: Key) => boolean;
  saving?: boolean;
  error?: string;
};

export default function ColumnDialog<Key extends string>({
  columns, visibleColumns, onChange, onReset, onClose, onDone, canHideColumn, saving, error,
}: Props<Key>) {
  const [dragColumn,setDragColumn]=useState<Key|null>(null);
  const [dropColumn,setDropColumn]=useState<Key|null>(null);
  const touchDrag=useRef<Key|null>(null);
  const byKey=new Map(columns.map(column=>[column.key,column]));
  const visible=visibleColumns.filter(key=>byKey.has(key));
  const visibleKeys=new Set(visible);
  const ordered=[...visible.map(key=>byKey.get(key)!),...columns.filter(column=>!visibleKeys.has(column.key))];

  const moveColumn=(from: Key,to: Key)=>{
    if (from===to || !visibleKeys.has(from) || !visibleKeys.has(to)) return;
    const next=[...visibleColumns];
    const target=next.indexOf(to);
    next.splice(next.indexOf(from),1);
    next.splice(target,0,from);
    onChange(next);
  };
  const finishDrag=()=>{
    touchDrag.current=null;
    setDragColumn(null);
    setDropColumn(null);
  };
  const columnAt=(x: number,y: number)=>{
    const key=document.elementFromPoint(x,y)?.closest<HTMLElement>("[data-column-key]")?.dataset.columnKey;
    return byKey.get(key as Key)?.key;
  };

  return <Modal error={error} title="Table columns" onClose={onClose}>
    <div className="modal-body">
      <p className="muted small">
        Drag the grip to move a column into its new position. The top column appears farthest left in the table. Your choices save automatically for your next visit and CSV upload.
      </p>
      <div className="column-list">
        {ordered.map(({key,label})=>{
          const shown=visibleKeys.has(key);
          const insertEdge=dragColumn && dragColumn!==key && dropColumn===key
            ? visible.indexOf(dragColumn)>visible.indexOf(key) ? " insert-before" : " insert-after"
            : "";
          return <div key={key} data-column-key={key}
            className={"column-option"+(shown?" visible":"")+(dragColumn===key?" dragging":"")+insertEdge}>
            <button type="button" className="column-grip" aria-label={"Drag to reorder "+label}
              title="Drag to reorder columns. Use the up and down arrow keys to move a column with the keyboard."
              disabled={!shown}
              onPointerDown={event=>{
                if (!shown) return;
                event.preventDefault();
                event.currentTarget.setPointerCapture(event.pointerId);
                touchDrag.current=key;
                setDragColumn(key);
                setDropColumn(key);
              }}
              onPointerMove={event=>{
                if (touchDrag.current===null) return;
                const target=columnAt(event.clientX,event.clientY);
                setDropColumn(target!==undefined && visibleKeys.has(target) ? target : null);
                const list=event.currentTarget.closest(".column-list");
                const bounds=list?.getBoundingClientRect();
                if (bounds) list?.scrollBy(0,event.clientY<bounds.top+32 ? -12 : event.clientY>bounds.bottom-32 ? 12 : 0);
              }}
              onPointerUp={event=>{
                if (touchDrag.current===null) return;
                const target=columnAt(event.clientX,event.clientY);
                if (target!==undefined) moveColumn(touchDrag.current,target);
                finishDrag();
                if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
              }}
              onPointerCancel={finishDrag}
              onKeyDown={event=>{
                if (event.key!=="ArrowUp" && event.key!=="ArrowDown") return;
                event.preventDefault();
                const target=visible[visible.indexOf(key)+(event.key==="ArrowUp" ? -1 : 1)];
                if (target!==undefined) moveColumn(key,target);
              }}><GripVertical size={17}/></button>
            <label>
              <input type="checkbox" checked={shown}
                disabled={shown && (visible.length===1 || canHideColumn?.(key)===false)}
                onChange={event=>onChange(event.target.checked
                  ? [...visibleColumns,key]
                  : visibleColumns.filter(item=>item!==key))}/>
              <span>{label}</span>
            </label>
          </div>;
        })}
      </div>
    </div>
    <div className="modal-footer">
      <button type="button" className="button" onClick={onReset}>Reset columns</button>
      <button type="button" className="button primary" disabled={saving || !visibleColumns.length} onClick={onDone}>Done</button>
    </div>
  </Modal>;
}
