
// Setup guide window: topic overview, explained steps, final review.
// Drafts stay in memory. Settings are only written from the final review.
export function setupGuide(panel, adapter) {
  const {t, title, light, key} = adapter;
  const esc = value => String(value ?? "").replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"',"&quot;");
  const slot = panel.shadowRoot.querySelector("[data-setup-guide]");
  if (!slot) return;
  let invited = false;
  try { invited = localStorage.getItem(key) === "seen"; } catch {}
  const button = (cmd,label,primary=false,value="") =>
    `<button type="button" class="${primary?"primary":""}" data-cmd="${cmd}" data-value="${esc(value)}">${esc(label)}</button>`;
  slot.innerHTML = `<div class="card" data-notr><div class="h1">${t("Einrichtungsassistent","Setup guide")}</div>
    <div class="sub">${esc(adapter.teaser)}</div>
    <button type="button" class="btn primary section" style="min-height:44px;white-space:normal;max-width:100%">${t("Assistent öffnen","Open guide")}</button></div>`;
  slot.querySelector("button").onclick = launch;
  if (!invited && adapter.first && !panel._guideOffered) {
    panel._guideOffered=true;
    queueMicrotask(()=>{if(slot.isConnected && !slot.hidden)launch()});
  }
  function launch() {
    if (panel._guideOpen) return;
    panel._guideOpen=true;
    const mount=document.createElement("div");
    document.body.append(mount);
    const shadow=mount.attachShadow({mode:"open"});
    shadow.innerHTML=`<style>
      dialog{color-scheme:dark;--ink:#f7f2e7;--sub:#c0bdba;--bg:#191c22;--line:#494741;--gold:#e6be69;--chip:#262930;--ok:#8fd19e;
        background:var(--bg);color:var(--ink);border:1px solid var(--line);border-radius:22px;box-shadow:0 24px 80px #0006;
        padding:0;width:min(680px,94vw);max-width:94vw;max-height:91dvh;font:15px/1.48 system-ui;overflow:auto;overflow-wrap:anywhere}
      dialog.light{color-scheme:light;--ink:#282116;--sub:#655f56;--bg:#fffcf6;--line:#dfd7c7;--gold:#805600;--chip:#f5efe4;--ok:#22683a}
      dialog::backdrop{background:#090a0db0}*{box-sizing:border-box}
      header,footer{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}
      header,main,footer{padding:16px clamp(14px,4vw,25px)}header{color:var(--gold);font-weight:650;background:linear-gradient(110deg,#c294381c,transparent)}
      footer{border-top:1px solid var(--line);position:sticky;bottom:0;background:var(--bg)}h2{font-size:clamp(20px,4vw,25px);line-height:1.2;margin:10px 0}
      small,p{color:var(--sub);margin:7px 0 15px}progress{width:100%;height:8px;accent-color:var(--gold)}
      .fields{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,220px),1fr));gap:18px 14px;margin:12px 0}
      .field{min-width:0}.field small{display:block;margin:5px 0 0;font-size:13.5px}
      label{display:grid;align-content:start;min-width:0;gap:5px;font-weight:550;font-size:14px}
      .check{display:flex;align-items:center;gap:10px;min-height:44px;cursor:pointer}
      .check+small{margin:0 0 0 31px}
      .wide{grid-column:1/-1}input,select,button{max-width:100%;min-width:0;min-height:44px;background:var(--chip);color:inherit;
        border:1px solid var(--line);border-radius:11px;padding:8px 11px;font:inherit;font-size:16px}
      select,input{width:100%}input[type=checkbox]{width:21px;height:21px;min-height:0;flex:none;accent-color:#bb8b32}
      button{cursor:pointer;font-size:14px;font-weight:600}button:hover{border-color:var(--gold)}
      button.primary{color:#281c07;background:linear-gradient(120deg,#f7db97,#d4a449);border-color:transparent}
      button:disabled{opacity:.55;cursor:default}footer button{flex:1 1 105px}
      .suggest{margin-top:7px;border-style:dashed;text-align:left}
      .hint{border-left:3px solid var(--gold);padding:8px 12px;background:var(--chip);font-size:14px}
      details{border:1px solid var(--line);border-radius:11px;padding:0 12px;margin:14px 0}
      summary{cursor:pointer;padding:11px 0;font-weight:600;font-size:14px}dl{margin:0 0 12px}dt{font-weight:600}dd{margin:0 0 9px;color:var(--sub)}
      .links{display:flex;flex-wrap:wrap;gap:8px;margin:12px 0}
      .topics{display:grid;gap:9px}.topic{display:grid;grid-template-columns:1fr auto;gap:2px 12px;text-align:left;width:100%;padding:11px 14px}
      .topic span{color:var(--sub);font-weight:400}.topic i{font-style:normal;font-size:13px;color:var(--gold);text-align:right}.topic i.ok{color:var(--ok)}.topic i.optional{color:var(--sub)}
      [role=alert]:not(:empty){border:1px solid #d28558;padding:10px;border-radius:10px;margin-top:8px}
      .line{display:flex;flex-wrap:wrap;justify-content:space-between;gap:4px 12px;border-bottom:1px solid var(--line);padding:9px 0}
      .line span{color:var(--sub)}.line b{min-width:0}.line em{font-style:normal;font-size:12.5px;color:var(--gold);margin-left:8px}
      fieldset{border:0;padding:0;margin:0;min-width:0}
      :focus-visible{outline:2px solid var(--gold);outline-offset:2px}
    </style><dialog class="${light?"light":""}" aria-labelledby="heading"></dialog>`;
    const dlg=shadow.querySelector("dialog");

    // index 0 = device choice (only topics with `pick`), 1…n = steps, n+1 = review
    let topic=null, index=0, selected="", flow=null, busy=false, result="", dirty=false, before="";
    const labels = new Map();
    const values=()=>flow.draft;
    const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
    const nextTopic=()=>adapter.topics().find(x=>x.state==="open"&&x.id!==topic?.id);
    const start=(id,device="")=>{
      topic=adapter.topics().find(x=>x.id===id);
      selected=device;result="";dirty=false;labels.clear();
      flow=topic.pick&&!device?null:topic.create(device);
      before=flow?JSON.stringify(flow.draft):"";
      index=flow?1:0;
    };
    const home=()=>{topic=null;flow=null;index=0;selected="";result="";dirty=false;labels.clear()};
    const discard=text=>!dirty||confirm(text||t("Ungespeicherte Eingaben verwerfen?","Discard unsaved changes?"));

    const renderField=([name,label,kind,params,wide,extra={}])=>{
      labels.set(name,[label,kind,params]);
      const value=values()[name],attr=`name="${esc(name)}"`;
      const option=([id,text])=>`<option value="${esc(id)}" ${String(value??"")===String(id)?"selected":""}>${esc(text)}</option>`;
      const help=extra.help?`<small id="help-${esc(name)}">${esc(extra.help)}</small>`:"";
      const described=extra.help?`aria-describedby="help-${esc(name)}"`:"";
      const suggest=extra.suggest&&!same(value,extra.suggest.value)?
        `<button type="button" class="suggest" data-cmd="suggest" data-value="${esc(name)}">${t("Vorschlag übernehmen","Use suggestion")}: ${esc(extra.suggest.label)}</button>`:"";
      if(kind==="bool")return `<div class="field wide"><label class="check"><input type="checkbox" ${attr} ${described} ${value?"checked":""}>${esc(label)}</label>${help}</div>`;
      if(kind==="many")return `<div class="field wide" role="group" aria-label="${esc(label)}" ${described}><b>${esc(label)}</b>${help}${suggest}${params.map(([id,text])=>`<label class="check"><input type="checkbox" ${attr} value="${esc(id)}" ${value.includes(id)?"checked":""}>${esc(text)}</label>`).join("")}</div>`;
      const limits=kind==="number"?`min="${params[0]}" max="${params[1]}" step="${params[2]||1}"`:"";
      return `<div class="field ${wide?"wide":""}"><label>${esc(label)}${kind==="select"?
        `<select ${attr} ${described}>${params.map(option).join("")}</select>`:
        `<input type="${kind}" ${attr} ${described} value="${esc(value)}" ${limits} required maxlength="100">`}</label>${help}${suggest}</div>`;
    };
    function review() {
      const initial=JSON.parse(before);
      return flow.steps().flatMap(step=>step().fields||[]).map(([name,label,kind,params])=>{
        const v=values()[name];
        const pretty=kind==="bool"?(v?t("Ja","Yes"):t("Nein","No")):
          kind==="many"?params.filter(([id])=>v.includes(id)).map(([,s])=>s).join(", "):
          kind==="select"?params.find(([id])=>String(id)===String(v??""))?.[1]:v;
        return `<div class="line"><span>${esc(label)}</span><b>${esc(pretty||pretty===0?pretty:"—")}${same(v,initial[name])?"":`<em>${t("geändert","changed")}</em>`}</b></div>`;
      }).join("");
    }
    const terms=list=>list?.length?`<details><summary>${t("Begriffe einfach erklärt","Terms explained")}</summary><dl>${list.map(([a,b])=>`<dt>${esc(a)}</dt><dd>${esc(b)}</dd>`).join("")}</dl></details>`:"";
    const links=list=>list?.length?`<div class="links">${list.map(([label,target])=>button("go",label,false,target)).join("")}</div>`:"";
    const hint=text=>text?`<p class="hint">${esc(text)}</p>`:"";
    const warn=message=>{const el=dlg.querySelector("[role=alert]");el.textContent=message;el.scrollIntoView({block:"nearest"})};

    function homeView() {
      const topics=adapter.topics(), open=topics.filter(x=>x.state==="open"), needed=topics.filter(x=>x.state!=="optional");
      const states={ok:t("Eingerichtet","Set up"),open:t("Noch offen","To do"),optional:t("Optional","Optional")};
      return {heading:t("Willkommen bei Heating Captain","Welcome to Heating Captain"),
        main:`<p>${esc(adapter.intro)}</p>
          <small>${needed.length-open.length} / ${needed.length} ${t("empfohlene Themen eingerichtet","recommended topics set up")}</small>
          <progress max="${needed.length}" value="${needed.length-open.length}"></progress>
          <div class="topics">${topics.map(x=>`<button type="button" class="topic" data-cmd="topic" data-value="${esc(x.id)}">
            <b>${esc(x.title)}</b><i class="${x.state}">${x.state==="ok"?"✓ ":""}${esc(states[x.state])}</i><span>${esc(x.text)}</span><i class="optional">${esc(x.status||"")}</i></button>`).join("")}</div>
          ${hint(adapter.promise)}`,
        footer:button("close",t("Später","Later"))+(open.length?button("topic",t("Weiter mit: ","Continue with: ")+open[0].title,true,open[0].id):"")};
    }
    function resultView() {
      const next=nextTopic();
      return {heading:t("Geschafft!","All done!"),
        main:`<p>${esc(result)}</p>${hint(flow.after)}${links(flow.links)}`,
        footer:button("home",t("Zur Übersicht","Overview"))+(topic.pick?button("topic",t("Weiteres Gerät","Another device"),false,topic.id):"")+
          (next?button("topic",t("Weiter mit: ","Continue with: ")+next.title,true,next.id):button("close",t("Fertig","Done"),true))};
    }
    function pickView() {
      const list=topic.pick.devices();
      return {heading:topic.pick.heading,
        main:`<p>${esc(topic.pick.body)}</p>${list.length?`<label>${esc(topic.pick.label)}<select name="device"><option value="">${t("Bitte auswählen","Choose one")}</option>${list.map(d=>`<option value="${esc(d.id)}">${esc(d.label)}</option>`).join("")}</select></label>`:hint(topic.pick.empty)}
          ${list.length?hint(topic.pick.hint):""}`,
        footer:button("home",t("Zur Übersicht","Overview"))+(list.length?button("next",t("Weiter","Next"),true):"")};
    }
    function stepView() {
      const last=index===flow.steps().length;
      const step=flow.steps()[index-1]();
      return {heading:step.title,
        main:`<p>${esc(step.body)}</p>${step.fields?.length?`<fieldset class="fields">${step.fields.map(renderField).join("")}</fieldset>`:""}
          ${step.hint?`<p class="hint"><b>${t("Tipp","Tip")}:</b> ${esc(step.hint)}</p>`:""}${terms(step.terms)}${links(step.links)}`,
        footer:button("back",t("Zurück","Back"))+(flow.info&&last?button("home",t("Zur Übersicht","Overview"),true):button("next",t("Weiter","Next"),true))};
    }
    function reviewView() {
      const changed=Object.keys(flow.changes()).length>0;
      return {heading:t("Alles richtig?","Everything correct?"),
        main:`<p>${changed?t("Hier siehst du alles auf einen Blick. Erst mit „Speichern“ werden die Einstellungen übernommen.","Check everything at a glance. Settings are only applied when you save."):
          t("Du hast nichts geändert. Es wird nichts gespeichert.","You changed nothing, so nothing will be saved.")}</p>${review()}${changed?hint(flow.warning?.()):""}`,
        footer:button("back",t("Zurück","Back"))+(changed?button("save",t("Speichern","Save"),true):button("home",t("Zur Übersicht","Overview"),true))};
    }
    function draw(focus=true) {
      const view=!topic?homeView():result?resultView():!flow?pickView():index>flow.steps().length?reviewView():stepView();
      const total=flow?flow.steps().length+(flow.info?0:1):0;
      const scroll=dlg.scrollTop;
      dlg.innerHTML=`<header>${esc(title)} · ${esc(topic?topic.title:t("Einrichtung","Setup"))}${button("close",t("Schließen","Close"))}</header>
        <main>${flow&&!result?`<small>${t("Schritt","Step")} ${index} / ${total}${selected?" · "+esc(topic.pick.devices().find(d=>d.id===selected)?.label||selected):""}</small>
        <progress max="${total}" value="${index}"></progress>`:""}<h2 tabindex="-1" id="heading">${esc(view.heading)}</h2>${view.main}
        <div role="alert"></div></main><footer>${view.footer}</footer>`;
      dlg.scrollTop=focus?0:scroll;
      if(focus)dlg.querySelector("h2").focus({preventScroll:true});
    }
    function close(force=false){
      if(busy || (!force && !discard()))return false;
      try{localStorage.setItem(key,"seen")}catch{}
      dlg.close();mount.remove();panel._guideOpen=false;
      return true;
    }
    dlg.oncancel=e=>{e.preventDefault();close()};
    dlg.oninput=e=>{
      const el=e.target,k=el.name;
      if(!k||k==="device")return;
      dirty=true;
      const kind=labels.get(k)?.[1];
      values()[k]=kind==="many"?Array.from(dlg.querySelectorAll("input:checked")).filter(x=>x.name===k).map(x=>x.value):
        kind==="bool"?el.checked:kind==="number"?(el.value===""?"":el.valueAsNumber):el.value;
    };
    const refresh=name=>{flow.changed?.(name);draw(false);dlg.querySelector('[name="'+name+'"]')?.focus({preventScroll:true})};
    dlg.onchange=e=>{
      if(flow?.dynamic?.includes(e.target.name))refresh(e.target.name);
    };
    dlg.onclick=async e=>{
      const el=e.target.closest("[data-cmd]");
      if(!el||busy)return;
      const cmd=el.dataset.cmd, value=el.dataset.value;
      if(cmd==="close")return close();
      if(cmd==="go"){if(close())adapter.go(value);return}
      if(cmd==="home"){if(discard()){home();draw()}return}
      if(cmd==="topic"){start(value);draw();return}
      if(cmd==="suggest"){
        const field=flow.steps()[index-1]().fields.find(f=>f[0]===value);
        values()[value]=structuredClone(field[5].suggest.value);
        dirty=true;refresh(value);return;
      }
      if(cmd==="back"){
        if(index>1){index--;draw()}
        else if(discard()){if(topic.pick)start(topic.id);else home();draw()}
        return;
      }
      try {
        if(cmd==="next"){
          if(!flow){
            const id=dlg.querySelector("select").value;
            if(!id)return warn(t("Bitte ein Gerät auswählen.","Select a device first."));
            start(topic.id,id);draw();return;
          }
          for(const field of dlg.querySelectorAll("input,select"))if(!field.reportValidity())return;
          const error=flow.steps()[index-1]().validate?.();
          if(error)return warn(error);
          index++;draw();return;
        }
        if(cmd==="save"){
          busy=true;dlg.querySelectorAll("button").forEach(b=>b.disabled=true);
          result=await flow.save();
          dirty=false;draw();
        }
      }catch(err){warn(err.message||String(err))}
      finally{busy=false;dlg.querySelectorAll("button").forEach(b=>b.disabled=false)}
    };
    draw(false);dlg.showModal();
  }
}
