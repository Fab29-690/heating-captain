export function canManageRooms(panel) {
  return panel._hass.user?.is_admin && panel._role()==="admin";
}

export function roomList(panel) {
  return Object.values(panel._hass.areas || {}).filter(a => a.area_id && a.name)
    .sort((a,b) => a.name.localeCompare(b.name, panel.H.lang(), {numeric:true}));
}

export function choices(panel, id) {
  const h = panel._hass, device = h.devices?.[h.entities?.[id]?.device_id];
  const inherited = h.areas?.[device?.area_id]?.name;
  return [["", (panel.H.lang()==="de" ? "Vom Gerät übernehmen" : "Use device area") +
    (inherited ? " · "+inherited : "")], ...roomList(panel).map(a => [a.area_id,a.name])];
}

export async function assignRoom(panel, id, previous, next) {
  if (!canManageRooms(panel) || !id.startsWith("climate.")) throw Error("Invalid thermostat");
  if (previous === next) return;
  const h = panel._hass;
  const read = () => h.callWS({type:"config/entity_registry/get",entity_id:id});
  const current = await read();
  if (current.entity_id !== id || (current.area_id || "") !== previous || (next && !h.areas?.[next])) {
    throw Error(panel.H.lang()==="de" ? "Zuordnung geändert. Bitte neu laden." : "Assignment changed. Reload first.");
  }
  await h.callWS({type:"config/entity_registry/update",entity_id:id,area_id:next || null});
  if (((await read()).area_id || "") !== next) {
    throw Error(panel.H.lang()==="de" ? "Bitte Raumzuordnung prüfen." : "Check the area assignment.");
  }
}

async function assignDeviceRoom(panel,id,deviceId,previous,next) {
  const h=panel._hass;
  const entry=await h.callWS({type:"config/entity_registry/get",entity_id:id});
  const device=h.devices?.[deviceId];
  if(!canManageRooms(panel) || !id.startsWith("climate.") || entry.entity_id!==id ||
      entry.device_id!==deviceId || entry.area_id || !device ||
      (device.area_id||"")!==previous || (next&&!h.areas?.[next])) {
    throw Error(panel.H.lang()==="de"?"Zuordnung geändert. Bitte neu laden.":"Assignment changed. Reload first.");
  }
  if(previous===next)return;
  const updated=await h.callWS({type:"config/device_registry/update",device_id:deviceId,area_id:next||null});
  if(updated.id!==deviceId || (updated.area_id||"")!==next)
    throw Error(panel.H.lang()==="de"?"Bitte Gerätezuordnung prüfen.":"Check the device area.");
}

export function editRoom(panel, id) {
  if (!canManageRooms(panel)) return;
  const t=(de,en)=>panel.H.lang()==="de"?de:en;
  const dialog=document.createElement("dialog");
  dialog.className="ha-room";
  const title=id?t("Raum zuordnen","Assign room"):t("Raum hinzufügen","Add room");
  const previous=panel._hass.entities?.[id]?.area_id || "";
  dialog.innerHTML=`<form>
    <h2>${title}</h2><p></p><label></label>
    <small></small><div role="alert"></div>
    <footer><button type="button" class="btn">${t("Abbrechen","Cancel")}</button>
    <button type="submit" class="btn primary">${t("In Home Assistant speichern","Save in Home Assistant")}</button></footer>
    </form>`;
  const q=s=>dialog.querySelector(s), form=q("form");
  dialog.setAttribute("aria-label",title);
  q("p").textContent=id?panel._name(id)+" · "+id:t("Erstellt einen neuen Bereich in Home Assistant.","Creates an area in Home Assistant.");
  q("label").textContent=t("Raum","Room");
  const field=document.createElement(id?"select":"input");
  if(id){
    for(const [key,name] of choices(panel,id)) field.add(new Option(name,key,false,key===previous));
    if(field.value!==previous) return panel._toast(t("Raumliste nicht aktuell. Bitte neu laden.","Reload the area list."),true);
  }else{
    field.required=true;
    field.maxLength=100;
    field.placeholder=t("z. B. Arbeitszimmer","e.g. Office");
  }
  q("label").append(field);
  q("small").textContent=id?t("Ändert nur den Raum dieser Thermostat-Entität in Home Assistant. Gerätezuordnung und Zeitprofil bleiben erhalten.","Changes only this thermostat entity’s Home Assistant area. Device area and schedule stay unchanged."):
    t("Danach kannst du einzelne Thermostate zuordnen.","You can assign individual thermostats afterwards.");
  const deviceId=id && panel._hass.entities?.[id]?.device_id;
  const device=deviceId && panel._hass.devices?.[deviceId];
  const originalDeviceArea=device?.area_id||"";
  let scope;
  if(device && !previous){
    const hint=q("small").textContent;
    const label=document.createElement("label");
    label.textContent=t("Zuordnung für","Assign to");
    scope=document.createElement("select");
    scope.add(new Option(t("Nur diese Entität","Only this entity"),"entity"));
    scope.add(new Option(t("Gesamtes Gerät","Entire device"),"device"));
    label.append(scope);
    form.insertBefore(label,q("label"));
    scope.onchange=()=>{
      const whole=scope.value==="device";
      const items=whole?[["",t("Ohne Raum","No room")],...roomList(panel).map(a=>[a.area_id,a.name])]:choices(panel,id);
      field.replaceChildren(...items.map(([key,name])=>new Option(name,key)));
      field.value=whole?originalDeviceArea:previous;
      q("small").textContent=whole?t("Ändert den Raum für das Gerät und alle Entitäten, die seinen Raum übernehmen. Das Zeitprofil bleibt erhalten.","Changes the device area and all entities inheriting it. The schedule stays unchanged."):hint;
      q('[role="alert"]').textContent="";
    };
  }
  if(id){
    const caution=document.createElement("p");
    caution.textContent=t("Ein Raumwechsel kann das aktive Heizprofil ändern. Eine lokale Raumwahl in Heating Captain hat Vorrang.","Changing rooms can change the active heating profile. A local Heating Captain room takes priority.");
    form.insertBefore(caution,q("footer"));
  }
  let busy=false;
  q("button").onclick=()=>dialog.close();
  dialog.oncancel=e=>{if(busy)e.preventDefault()};
  dialog.onclose=()=>{dialog.remove();panel._load()};
  form.onsubmit=async e=>{
    e.preventDefault();
    if(busy)return;
    busy=true;
    const value=field.value.trim();
    for(const el of form.querySelectorAll("input,select,button"))el.disabled=true;
    try {
      if(scope?.value==="device")await assignDeviceRoom(panel,id,deviceId,originalDeviceArea,value);
      else if(id)await assignRoom(panel,id,previous,value);
      else {
        if(!value||roomList(panel).some(a=>a.name.trim().localeCompare(value,panel.H.lang(),{sensitivity:"accent"})===0))
          throw Error(t("Bitte einen neuen Raumnamen eingeben.","Enter a new room name."));
        await panel._hass.callWS({type:"config/area_registry/create",name:value});
      }
      dialog.close();
      panel._toast(t("Raum gespeichert","Room saved"));

    }catch(error){
      q('[role="alert"]').textContent=scope && /cannot have an area of its own/i.test(error.message)
        ?t("Home Assistant benötigt hier die Auswahl „Gesamtes Gerät“.","Home Assistant requires Entire device here.")
        :error.message||t("Speichern fehlgeschlagen.","Save failed.");
    }finally{
      busy=false;
      for(const el of form.querySelectorAll("input,select,button"))el.disabled=false;
    }
  };
  panel.shadowRoot.append(dialog);
  dialog.showModal();
  field.focus();
}
