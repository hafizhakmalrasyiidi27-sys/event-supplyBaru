
import React,{useEffect,useRef,useId} from "react";

export default function RefinedDialog({
  title,children,onClose,busy=false,wide=false
}){
  const ref=useRef(null);
  const closeRef=useRef(null);
  const titleId=useId();

  useEffect(()=>{
    const dialog=ref.current;
    const previous=document.activeElement;

    if(dialog && !dialog.open) dialog.showModal();
    closeRef.current?.focus();

    return ()=>{
      if(dialog?.open) dialog.close();
      if(previous instanceof HTMLElement && previous.isConnected){
        previous.focus();
      }
    };
  },[]);

  function close(){
    if(!busy) onClose?.();
  }

  return <dialog ref={ref}
    className={"r05-dialog"+(wide?" r05-dialog--wide":"")}
    aria-labelledby={titleId}
    aria-busy={busy}
    onCancel={e=>{e.preventDefault();close();}}>
    <header className="r05-dialog-header">
      <div>
        <span>EVENT SUPPLY / DETAILS</span>
        <h2 id={titleId}>{title}</h2>
      </div>
      <button ref={closeRef} type="button"
        className="r05-dialog-close"
        aria-label="Close details"
        disabled={busy}
        onClick={close}>&times;</button>
    </header>
    <div className="r05-dialog-body">{children}</div>
  </dialog>;
}
