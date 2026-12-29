import { setupGuide } from "./captain-guide.js?v=guide2";

// Starting points per kind of room. The 16 °C floor at night helps to avoid mould.
const ROOM_KINDS = {
  living: { match: /wohn|ess|living|lounge|dining|salon|séjour/i, day: 20, night: 18, morning: "06:30", evening: "22:00", satMorning: "08:00", satEvening: "23:00" },
  bath: { match: /bad|dusche|bath|shower|wc|toilet/i, day: 22, night: 18, morning: "06:00", evening: "21:00", satMorning: "07:30", satEvening: "22:00" },
  bed: { match: /schlaf|bed|chambre/i, day: 17, night: 16, morning: "07:00", evening: "21:00", satMorning: "08:00", satEvening: "22:00" },
  child: { match: /kind|baby|spiel|child|kid|nursery|enfant/i, day: 20, night: 18, morning: "06:30", evening: "19:30", satMorning: "07:30", satEvening: "20:00" },
  kitchen: { match: /küche|kueche|kuche|kitchen|cuisine/i, day: 18, night: 16, morning: "06:00", evening: "21:00", satMorning: "07:30", satEvening: "22:00" },
  office: { match: /büro|buero|arbeit|office|study|bureau/i, day: 20, night: 17, morning: "07:30", evening: "18:00", satMorning: "09:00", satEvening: "18:00" },
};
const PLAN_KEYS = ["day","night","morning","evening","satMorning","satEvening"];
const DAYS = ["mon","tue","wed","thu","fri","sat","sun"];
const CONTACTS = ["door","window","opening","garage_door"];
const PARTNERS = { shutter_captain: "Shutter Captain", light_captain: "Light Captain", captain_3d: "3D Captain", fab3d: "3D Captain" };

export function heatingSetup(panel) {
  setupGuide(panel, guideAdapter(panel));
}

/** Topics, texts and save logic of the guide, separate from its window. */
export function guideAdapter(panel) {
  const t=(de,en)=>panel.H.lang()==="de"?de:en;
  const states=()=>panel._hass.states;
  const rpc=(action,args={})=>panel._hass.callWS({type:"heating_captain/"+action,...args});
  const canonical=v=>Array.isArray(v)?v.map(canonical):v&&typeof v==="object"?Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])])):v??null;
  const same=(a,b)=>JSON.stringify(canonical(a))===JSON.stringify(canonical(b));
  const conflict=()=>Error(t("Die Einstellungen wurden inzwischen an anderer Stelle geändert. Bitte starte dieses Thema neu.","Settings changed elsewhere. Please restart this topic."));
  const mismatch=()=>Error(t("Die gespeicherten Werte weichen ab. Bitte prüfe sie unter Einstellungen.","Saved values differ. Please check them in Settings."));

  const friendly=st=>st.attributes?.friendly_name||st.entity_id;
  /** Pick list: matching entities by name; a selected entity always stays in the list. */
  const entities=(filter,selected=[])=>{
    const list=Object.values(states()).filter(filter).sort((a,b)=>friendly(a).localeCompare(friendly(b))).map(st=>[st.entity_id,friendly(st)+" · "+st.entity_id]);
    for(const id of [selected].flat().filter(Boolean))if(!list.some(x=>x[0]===id))list.push([id,panel._name(id)+" · "+id]);
    return list;
  };
  const none=()=>["",t("– noch nichts ausgewählt –","– nothing selected –")];
  const suggest=(options,test)=>{const hits=options.filter(([id,label])=>id&&test.test(label));return hits.length===1?{value:hits[0][0],label:hits[0][1]}:undefined};
  const entityArea=id=>{const e=panel._hass.entities?.[id];return e?.area_id||panel._hass.devices?.[e?.device_id]?.area_id||null};
  const isType=(st,...types)=>types.includes(st.attributes?.device_class);

  // ------------------------------------------------------------------ rooms

  const active=(snapshot,area)=>snapshot.rooms[area||"_none"]?.profile||snapshot.active_profile;
  const profile=(snapshot,id)=>snapshot.profiles.find(p=>p.id===id)?.name||id;
  const assigned=row=>"area_override" in row?row.area_override:row.area_id;

  function roomFlow(id){
    const original=panel._snap,old=original.thermostats.find(x=>x.entity_id===id);
    const s=original.settings, range=[s.min_temp,s.max_temp,s.step];
    const d={area_id:assigned(old)||"",offset:old.offset||0,enabled:!!old.enabled,windows:[...(old.windows||[])],
      valve_entity:old.valve_entity||"",cooling:!!old.cooling,newPlan:false,kind:"living"};
    const areaId=()=>d.area_id||old.ha_area_id;
    const areaName=a=>original.areas.find(x=>x.area_id===a)?.name||"";
    const fit=v=>Math.max(s.min_temp,Math.min(Math.round(v/s.step)*s.step,s.max_temp));
    const useKind=()=>{for(const k of PLAN_KEYS)d[k]=typeof ROOM_KINDS[d.kind][k]==="number"?Number(fit(ROOM_KINDS[d.kind][k]).toFixed(1)):ROOM_KINDS[d.kind][k]};
    const guessKind=()=>{d.kind=Object.keys(ROOM_KINDS).find(k=>k!=="living"&&ROOM_KINDS[k].match.test(areaName(areaId())||panel._name(id)))||"living";useKind()};
    guessKind();
    const pid=()=>active(original,areaId());
    const kindNames={living:t("Wohn- oder Esszimmer","Living or dining room"),bath:t("Badezimmer","Bathroom"),bed:t("Schlafzimmer","Bedroom"),
      child:t("Kinderzimmer","Child's room"),kitchen:t("Küche","Kitchen"),office:t("Arbeitszimmer","Home office")};
    const windows=entities(st=>st.entity_id.startsWith("binary_sensor.")&&isType(st,...CONTACTS),d.windows);
    const nearby=()=>windows.map(x=>x[0]).filter(x=>areaId()&&entityArea(x)===areaId());
    const device=panel._hass.entities?.[id]?.device_id;
    const valves=entities(st=>/^(sensor|number|valve)\./.test(st.entity_id)&&/valve|ventil|stellung/i.test(st.entity_id+" "+friendly(st)),d.valve_entity);
    const ownValves=valves.filter(([x])=>device&&panel._hass.entities?.[x]?.device_id===device);
    const manual=()=>original.global_mode==="manual"||original.rooms[areaId()||"_none"]?.mode==="manual";

    const steps=()=>[
      ()=>({title:t("Raum & Regelung","Room & control"),
        body:t("Sag Heating Captain, in welchem Raum dieses Thermostat hängt und ob es die Temperatur dort regeln darf.","Tell Heating Captain which room this thermostat is in and whether it may control the temperature there."),
        fields:[
          ["area_id",t("Raum","Room"),"select",[["",t("Wie in Home Assistant","As in Home Assistant")+" · "+(areaName(old.ha_area_id)||t("kein Raum","no room"))],...original.areas.map(a=>[a.area_id,a.name])],true,
            {help:t("Mehrere Thermostate im selben Raum ordnest du demselben Raum zu. Fehlt ein Raum, legst du ihn in Home Assistant unter Einstellungen → Bereiche an.","Assign several thermostats in one room to the same room. Create missing rooms in Home Assistant under Settings → Areas.")}],
          ["enabled",t("Heating Captain darf dieses Thermostat steuern","Heating Captain may control this thermostat"),"bool",null,true,
            {help:t("Ein: Der Wochenplan stellt die Temperatur automatisch. Aus: Das Thermostat wird nur angezeigt, es wird nichts verstellt.","On: the weekly schedule sets the temperature. Off: the thermostat is only shown and never changed.")}]],
        hint:t("Es sollte immer nur einer regeln. Schalte Zeitpläne in der App des Herstellers und eigene Automationen für dieses Thermostat aus, bevor du die Steuerung einschaltest.","Only one system should be in charge. Turn off schedules in the manufacturer's app and your own automations for this thermostat first."),
        terms:[[t("Thermostat","Thermostat"),t("Das Gerät am Heizkörper oder an der Wand, an dem du die gewünschte Temperatur einstellst.","The device on the radiator or wall where you set the temperature.")],
          [t("Bereich in Home Assistant","Area in Home Assistant"),t("So nennt Home Assistant einen Raum, zum Beispiel „Wohnzimmer“.","Home Assistant's name for a room, such as “Living room”.")]]}),
      ()=>({title:t("Wunschtemperaturen","Temperatures"),
        body:d.newPlan?t("Wähle, was für ein Raum es ist. Die Werte darunter sind ein guter Startpunkt und lassen sich frei ändern.","Choose the kind of room. The values below are a good starting point and can be changed."):
          t("Dieses Thermostat hat bereits einen Wochenplan. Du kannst ihn behalten oder hier einen neuen, einfachen Plan erstellen.","This thermostat already has a weekly schedule. Keep it or create a new, simple one here."),
        fields:[["newPlan",t("Neuen Wochenplan erstellen","Create a new weekly schedule"),"bool",null,true,
            {help:t("Aus: Dein bisheriger Plan bleibt unverändert. Ein: Er wird im Profil „{p}“ ersetzt, andere Profile bleiben, wie sie sind.","Off: your current schedule stays unchanged. On: it is replaced in the profile “{p}”; other profiles are kept.").replace("{p}",profile(original,pid()))}],
          ...(d.newPlan?[["kind",t("Art des Raums","Kind of room"),"select",Object.entries(kindNames),true,{help:t("Beim Wechsel werden Temperaturen und Uhrzeiten auf die Vorschläge für diesen Raum gesetzt.","Changing this resets temperatures and times to the suggestions for that room.")}],
            ["day",t("Tagsüber (°C)","During the day (°C)"),"number",range,false,{help:t("Wenn der Raum genutzt wird. Üblich sind 20 °C im Wohnzimmer, 18 °C in der Küche und 17 °C im Schlafzimmer.","While the room is in use. Common values are 20 °C in the living room, 18 °C in the kitchen and 17 °C in the bedroom.")}],
            ["night",t("Nachts (°C)","At night (°C)"),"number",range,false,{help:t("Wenn alle schlafen. Nicht unter 16 °C, sonst steigt die Gefahr von Schimmel.","While everyone sleeps. Do not go below 16 °C, otherwise the risk of mould rises.")}]]:[])],
        validate:()=>d.newPlan&&[d.day,d.night].some(v=>Math.abs(v/s.step-Math.round(v/s.step))>1e-6)?t("Bitte Temperaturen in Schritten von {s} °C eingeben.","Please enter temperatures in steps of {s} °C.").replace("{s}",s.step):"",
        hint:d.newPlan?t("Bei Fußbodenheizung oder Wärmepumpe lohnt sich eine starke Absenkung kaum, weil das Aufheizen lange dauert. Wähle dort nachts nur 1 bis 2 °C weniger.","With underfloor heating or a heat pump, a large setback hardly pays off because reheating takes long. Only go 1 to 2 °C lower at night."):
          t("Wenn du dir unsicher bist, behalte den Plan. Du kannst den Assistenten jederzeit erneut starten.","If unsure, keep the schedule. You can run this guide again at any time."),
        terms:[[t("Profil","Profile"),t("Ein Satz Wochenpläne für eine Lebenslage, zum Beispiel Komfort, Homeoffice oder Urlaub. Es gilt immer genau ein Profil je Raum.","A set of schedules for a situation, such as Comfort, Home office or Holiday. One profile applies per room.")]]}),
      ...(d.newPlan?[()=>({title:t("Wochenplan","Weekly schedule"),
        body:t("Ab wann soll es warm sein, und ab wann darf es kühler werden?","When should it be warm, and when may it cool down?"),
        fields:[["morning",t("Mo–Fr · warm ab","Mon–Fri · warm from"),"time"],["evening",t("Mo–Fr · kühler ab","Mon–Fri · cooler from"),"time"],
          ["satMorning",t("Sa–So · warm ab","Sat–Sun · warm from"),"time"],["satEvening",t("Sa–So · kühler ab","Sat–Sun · cooler from"),"time"]],
        validate:()=>d.morning>=d.evening||d.satMorning>=d.satEvening?t("„Warm ab“ muss vor „kühler ab“ liegen.","“Warm from” must be earlier than “cooler from”."):"",
        hint:t("Räume brauchen Zeit zum Aufwärmen. Stelle „warm ab“ etwa 30 bis 60 Minuten vor dem Aufstehen ein, bei Fußbodenheizung noch früher. Einzelne Tage passt du später unter „Zeitprogramme“ an.","Rooms take time to warm up. Set “warm from” about 30 to 60 minutes before you get up, earlier with underfloor heating. Fine-tune single days later in Schedules.")})]:[]),
      ()=>({title:t("Fenster & Türen","Windows & doors"),
        body:windows.length?t("Welche Fenster und Türen gehören zu diesem Thermostat? Sind sie offen, heizt Heating Captain nicht unnötig nach draußen.","Which windows and doors belong to this thermostat? When they are open, Heating Captain avoids heating the outdoors."):
          t("Es wurden keine Fenster- oder Türkontakte gefunden. Du kannst diesen Schritt überspringen.","No window or door contacts were found. You can skip this step."),
        fields:windows.length?[["windows",t("Kontakte in diesem Raum","Contacts in this room"),"many",windows,true,
          {help:t("Mehrere sind möglich. Wähle nur Kontakte, die wirklich in diesem Raum sind.","You can choose several. Only pick contacts that are really in this room."),
            suggest:nearby().length?{value:[...new Set([...d.windows,...nearby()])],label:nearby().map(x=>panel._name(x)).join(", ")}:undefined}]]:[],
        hint:windows.length?t("Was bei offenem Fenster passiert, stellst du im Thema „Fenster & Lüften“ ein. Es gilt für alle Räume.","Choose what happens when a window is open in the topic “Windows & airing”. It applies to all rooms."):
          t("Ohne Kontakte kann Heating Captain das Lüften an einem schnellen Temperaturabfall erkennen. Das schaltest du im Thema „Fenster & Lüften“ ein.","Without contacts, Heating Captain can detect airing from a fast temperature drop. Turn it on in “Windows & airing”.")}),
      ()=>({title:t("Feinheiten","Fine-tuning"),
        body:t("Diese Angaben sind freiwillig. Wenn du unsicher bist, lass alles, wie es ist.","These settings are optional. If unsure, leave everything as it is."),
        fields:[["offset",t("Temperaturkorrektur (°C)","Temperature correction (°C)"),"number",[-5,5,0.1],false,
            {help:t("Bleibt es im Raum immer kühler als gewünscht, trag zum Beispiel 0,5 ein. Dieser Wert wird zum Zeitplan addiert. 0 bedeutet keine Korrektur.","If the room always stays cooler than wanted, enter 0.5 for example. It is added to the schedule. 0 means no correction.")}],
          ["valve_entity",t("Ventilstellung","Valve position"),"select",[["",t("– wird geschätzt –","– estimated –")],...valves],true,
            {help:t("Zeigt, wie weit das Heizungsventil offen ist. Damit werden Heizkreise, Raumanalyse und Captain Connect genauer. Nicht jedes Thermostat liefert diesen Wert.","Shows how far the heating valve is open. Makes heating circuits, room analysis and Captain Connect more accurate. Not every thermostat provides it."),
              suggest:ownValves.length===1?{value:ownValves[0][0],label:ownValves[0][1]}:undefined}],
          ...(s.operation==="heat_cool"?[["cooling",t("Dieses Thermostat darf auch kühlen","This thermostat may also cool"),"bool",null,true,
            {help:t("Nur einschalten, wenn deine Anlage diesen Raum wirklich kühlen kann.","Only turn on if your system can really cool this room.")}]]:[])],
        hint:t("Beobachte den Raum zuerst ein paar Tage, bevor du die Temperaturkorrektur nutzt.","Watch the room for a few days before using the temperature correction.")})
    ];
    const changes=()=>{
      const out={};
      for(const k of ["area_id","enabled","offset","windows","valve_entity","cooling"]){
        const value=k==="area_id"?d[k]||null:d[k];
        const was=k==="area_id"?assigned(old):k==="valve_entity"?old[k]||"":k==="cooling"?!!old[k]:old[k];
        if(!same(was,value))out[k]=value;
      }
      if(d.newPlan)out.schedules={[pid()]:Object.fromEntries(DAYS.map((day,i)=>
        [day,[{time:i<5?d.morning:d.satMorning,temp:d.day},{time:i<5?d.evening:d.satEvening,temp:d.night}]]))};
      return out;
    };
    return {draft:d,steps,dynamic:["newPlan","kind","area_id"],changes,
      changed:name=>{if(name==="kind")useKind();if(name==="area_id"&&!d.newPlan)guessKind()},
      warning:()=>[d.enabled?t("Die Temperatur am Thermostat kann sich sofort nach dem Speichern ändern.","The thermostat's temperature may change right after saving."):
          t("Die Steuerung ist aus. Heating Captain zeigt dieses Thermostat nur an.","Control is off. Heating Captain only displays this thermostat."),
        d.enabled&&manual()?t("Dieser Raum steht auf „Manuell“. Der Zeitplan greift erst, wenn du auf „Automatik“ stellst.","This room is set to Manual. The schedule only applies once you switch to Automatic."):"",
        d.newPlan?t("Der bisherige Wochenplan im Profil „{p}“ wird ersetzt.","The current schedule in the profile “{p}” is replaced.").replace("{p}",profile(original,pid())):""].filter(Boolean).join(" "),
      after:t("Du kannst die Temperatur jederzeit am Thermostat oder mit + und − ändern. Beim nächsten Wechsel im Zeitplan übernimmt Heating Captain wieder.","You can change the temperature on the thermostat or with + and − at any time. Heating Captain takes over at the next schedule change."),
      links:[[t("Räume ansehen","View rooms"),"rooms"],[t("Zeitprogramme öffnen","Open schedules"),"schedules"]],
      save:async()=>{
        const update=changes(),plan=pid(),latest=await rpc("get"),find=snap=>snap.thermostats.find(x=>x.entity_id===id);
        const before=find(latest);
        if(!before||active(latest,d.area_id||before.ha_area_id)!==plan||
          ["area_id","area_override","ha_area_id","enabled","offset","windows","valve_entity","cooling"].some(k=>!same(before[k],old[k]))||
          (update.schedules&&!same(before.schedules[plan],old.schedules[plan])))throw conflict();
        const snap=await rpc("save_thermostat",{entity_id:id,...update});
        panel._setSnap(snap);
        const row=find(snap);
        if(!row||Object.keys(update).some(k=>k==="schedules"?!same(row.schedules[plan],update.schedules[plan]):!same(k==="area_id"?assigned(row):row[k],update[k])))throw mismatch();
        return t("Gespeichert und geprüft: ","Saved and verified: ")+panel._name(id);
      }};
  }

  // --------------------------------------------------------------- settings

  /** A topic that edits central settings. Only changed keys are sent. */
  function settingsFlow(build){
    const original=panel._snap.settings;
    const def=build(original);
    const d=def.draft;
    const value=k=>def.value?.[k]?def.value[k](d):d[k];
    const keys=Object.keys(def.value||{}).concat(Object.keys(d).filter(k=>k in original&&!def.value?.[k]));
    const changes=()=>Object.fromEntries(keys.filter(k=>!same(value(k),original[k])).map(k=>[k,value(k)]));
    return {...def,changes,save:async()=>{
      const update=changes(),latest=await rpc("get");
      if(Object.keys(update).some(k=>!same(latest.settings[k],original[k])))throw conflict();
      const snap=await rpc("save_settings",{settings:update});
      panel._setSnap(snap);
      const ok=def.verify||((settings,k)=>same(settings[k],update[k]));
      if(Object.keys(update).some(k=>!ok(snap.settings,k)))throw mismatch();
      return t("Gespeichert und geprüft.","Saved and verified.");
    }};
  }

  const basics=()=>settingsFlow(s=>{
    const d={outdoor_entity:s.outdoor_entity,force_heat_mode:s.force_heat_mode,min_temp:s.min_temp,max_temp:s.max_temp};
    const outdoor=panel.H.outdoorCandidates(panel._hass).map(c=>[c.entity_id,c.name+" · "+c.entity_id]);
    if(d.outdoor_entity&&!outdoor.some(x=>x[0]===d.outdoor_entity))outdoor.push([d.outdoor_entity,d.outdoor_entity]);
    const weather=outdoor.find(x=>x[0].startsWith("weather."));
    return {draft:d,steps:()=>[
      ()=>({title:t("So arbeitet Heating Captain","How Heating Captain works"),
        body:t("Heating Captain stellt deine Thermostate nach einem Wochenplan. Du legst fest, wann es in welchem Raum wie warm sein soll. Offene Fenster und leere Wohnungen kann es dabei berücksichtigen.","Heating Captain sets your thermostats by a weekly schedule. You decide when each room should be how warm. It can take open windows and an empty home into account."),
        hint:t("Fang klein an: Richte zuerst einen Raum ein und schau ein paar Tage zu. Danach folgen die anderen.","Start small: set up one room and watch it for a few days before adding the others."),
        terms:[[t("Solltemperatur","Target temperature"),t("Die Temperatur, die der Raum erreichen soll.","The temperature the room should reach.")],
          [t("Automatik und Manuell","Automatic and Manual"),t("In Automatik stellt Heating Captain die Temperatur nach Plan. Bei Manuell lässt es die Finger davon und du stellst selbst.","In Automatic, Heating Captain follows the schedule. In Manual it leaves the thermostat to you.")],
          [t("Schaltpunkt","Switch point"),t("Eine Uhrzeit im Wochenplan, ab der eine neue Temperatur gilt.","A time in the schedule when a new temperature applies.")],
          [t("Entität","Entity"),t("So nennt Home Assistant einen einzelnen Wert oder Schalter, zum Beispiel einen Temperatursensor.","Home Assistant's name for a single value or switch, such as a temperature sensor.")]]}),
      ()=>({title:t("Außentemperatur","Outdoor temperature"),
        body:t("Woher soll Heating Captain wissen, wie kalt es draußen ist?","Where should Heating Captain read the outdoor temperature?"),
        fields:[["outdoor_entity",t("Quelle für die Außentemperatur","Outdoor temperature source"),"select",[none(),...outdoor],true,
          {help:t("Ein Wetterdienst genügt. Er zeigt zusätzlich das Wetter an. Ein eigener Außensensor ist genauer, sollte aber im Schatten hängen.","A weather service is enough and also shows the weather. Your own sensor is more accurate but should be in the shade."),
            suggest:!d.outdoor_entity&&weather?{value:weather[0],label:weather[1]}:undefined}]],
        hint:t("Die Außentemperatur erscheint auf der Übersicht und hilft später beim Auswerten des Verbrauchs.","It appears on the dashboard and helps you understand your consumption later.")}),
      ()=>({title:t("Sicherheit und Grenzen","Safety and limits"),
        body:t("Diese Grenzen gelten für alle Räume, auch wenn sich jemand beim Einstellen vertippt.","These limits apply to all rooms, even if someone enters a wrong value."),
        fields:[["min_temp",t("Nie kälter einstellen als (°C)","Never set below (°C)"),"number",[5,18,0.5],false,{help:t("Vorschlag: 5 °C als Frostschutz.","Suggestion: 5 °C as frost protection.")}],
          ["max_temp",t("Nie wärmer einstellen als (°C)","Never set above (°C)"),"number",[19,35,0.5],false,{help:t("Vorschlag: 25 bis 30 °C.","Suggestion: 25 to 30 °C.")}],
          ["force_heat_mode",t("Zeitplan im Thermostat ausschalten","Turn off the thermostat's own schedule"),"bool",null,true,
            {help:t("Empfohlen. Das Thermostat wird auf „Heizen“ gestellt, damit sein eigener Zeitplan nicht gegen Heating Captain arbeitet, zum Beispiel bei Homematic IP.","Recommended. Sets the thermostat to “Heat” so its own schedule does not work against Heating Captain, for example with Homematic IP.")}]],
        validate:()=>d.min_temp>=d.max_temp?t("Die untere Grenze muss kleiner als die obere sein.","The lower limit must be below the upper limit."):""})
    ],warning:()=>["force_heat_mode","min_temp","max_temp"].some(k=>d[k]!==s[k])?t("Diese Änderungen können gesteuerte Thermostate sofort verstellen.","These changes may adjust controlled thermostats immediately."):"",
    after:t("Weitere Räume richtest du jederzeit im Thema „Räume & Thermostate“ ein.","Set up more rooms at any time in “Rooms & thermostats”.")};
  });

  const windowsTopic=()=>settingsFlow(s=>{
    const d={window_action:s.window_action,window_temp:s.window_temp,window_delay:s.window_delay,detect_airing:s.detect_airing};
    return {draft:d,dynamic:["window_action"],steps:()=>[
      ()=>({title:t("Wenn ein Fenster offen ist","When a window is open"),
        body:t("Beim Lüften soll die Heizung nicht dagegen anheizen. Was soll Heating Captain dann tun?","The heating should not work against an open window. What should Heating Captain do?"),
        fields:[["window_action",t("Bei offenem Fenster","When a window is open"),"select",[["lower",t("Temperatur absenken (empfohlen)","Lower the temperature (recommended)")],["off",t("Thermostat ausschalten","Turn the thermostat off")],
            ["pause",t("Nichts mehr senden, bis das Fenster zu ist","Send nothing until the window is closed")],["none",t("Nur anzeigen, normal weiterheizen","Only show it, keep heating")]],true,
            {help:t("Absenken passt für die meisten. Beim Ausschalten hängt der Frostschutz vom Thermostat ab.","Lowering suits most homes. When turned off, frost protection depends on the thermostat.")}],
          ...(d.window_action==="lower"?[["window_temp",t("Absenken auf (°C)","Lower to (°C)"),"number",[5,25,0.5],false,{help:t("Vorschlag: 12 °C. Das Ventil schließt, der Raum friert aber nicht ein.","Suggestion: 12 °C. The valve closes but the room stays safe from frost.")}]]:[]),
          ["window_delay",t("Erst reagieren nach (Sekunden)","React after (seconds)"),"number",[0,3600,1],false,{help:t("Vorschlag: 60. So löst kurzes Öffnen der Tür nichts aus.","Suggestion: 60. Briefly opening a door then has no effect.")}]],
        hint:t("Lüfte lieber 5 bis 10 Minuten mit weit offenem Fenster als lange gekippt. Das tauscht die Luft schneller und kostet weniger Wärme.","Air for 5 to 10 minutes with windows wide open rather than tilted for hours. It is faster and loses less heat.")}),
      ()=>({title:t("Lüften ohne Fensterkontakt","Airing without a contact"),
        body:t("Hast du nicht an jedem Fenster einen Sensor? Heating Captain kann das Lüften auch an der Temperatur erkennen.","No sensor on every window? Heating Captain can also detect airing from the temperature."),
        fields:[["detect_airing",t("Lüften automatisch erkennen","Detect airing automatically"),"bool",null,true,
          {help:t("Gilt für Thermostate ohne Fensterkontakt: Fällt die Temperatur in fünf Minuten um 1,5 °C, reagiert Heating Captain zehn Minuten lang wie bei offenem Fenster.","For thermostats without a contact: if the temperature drops 1.5 °C within five minutes, Heating Captain reacts for ten minutes as if a window were open.")}]],
        hint:t("Ein Fensterkontakt ist zuverlässiger. Die Erkennung ist ein guter Ersatz für Räume ohne Sensor.","A window contact is more reliable. Detection is a good fallback for rooms without one.")})
    ],warning:()=>d.window_action==="none"?t("Bei offenem Fenster wird weiter geheizt.","Heating continues while a window is open."):t("Ist gerade ein Fenster offen, kann sich die Temperatur sofort ändern.","If a window is open right now, the temperature may change immediately."),
    after:t("Die Kontakte ordnest du je Thermostat im Thema „Räume & Thermostate“ zu. Einen Kontakt für mehrere Räume findest du unter Einstellungen → Fenster & Türen.","Assign contacts per thermostat in “Rooms & thermostats”. For one contact covering several rooms, see Settings → Windows & doors."),
    links:[[t("Fenster-Einstellungen öffnen","Open window settings"),"settings/windows"]]};
  });

  const presenceTopic=()=>settingsFlow(s=>{
    const d={presence_enabled:s.presence_enabled,presence_persons:[...s.presence_persons],presence_temp:s.presence_temp,presence_delay:s.presence_delay,presence_return_km:s.presence_return_km};
    const people=entities(st=>st.entity_id.startsWith("person."),d.presence_persons);
    const all=people.map(x=>x[0]).filter(x=>x.startsWith("person."));
    return {draft:d,dynamic:["presence_enabled"],steps:()=>[
      ()=>({title:t("Weniger heizen, wenn niemand da ist","Heat less when nobody is home"),
        body:t("Sind alle ausgewählten Personen unterwegs, senkt Heating Captain die Räume ab. Kommt jemand zurück, gilt wieder der Zeitplan.","When everyone selected is away, Heating Captain lowers the rooms. When someone returns, the schedule applies again."),
        fields:[["presence_enabled",t("Bei Abwesenheit absenken","Lower when away"),"bool",null,true,{help:t("Sinnvoll, wenn eure Wohnung regelmäßig mehrere Stunden leer ist.","Useful if your home is regularly empty for several hours.")}],
          ...(d.presence_enabled&&people.length?[["presence_persons",t("Wer wohnt hier?","Who lives here?"),"many",people,true,
            {help:t("Wähle alle, die zu Hause sein können. Fehlt jemand, wird abgesenkt, obwohl diese Person noch da ist.","Choose everyone who may be home. If someone is missing, rooms are lowered even though they are still there."),
              suggest:all.some(x=>!d.presence_persons.includes(x))?{value:[...new Set([...d.presence_persons,...all])],label:t("alle Personen","everyone")}:undefined}]]:[])],
        validate:()=>d.presence_enabled&&!d.presence_persons.length?t("Bitte mindestens eine Person auswählen. Sonst hat die Absenkung keine Wirkung.","Please choose at least one person, otherwise this has no effect."):"",
        hint:people.length?t("Home Assistant erkennt Personen am besten über die Companion-App auf dem Handy. Gäste ohne App werden nicht erkannt. Stelle dann den Raum auf „Manuell“.","Home Assistant detects people best through the Companion app. Guests without it are not detected, so set the room to Manual."):
          t("In Home Assistant ist noch keine Person angelegt. Das geht dort unter Einstellungen → Personen. Danach findest du sie hier.","No person exists in Home Assistant yet. Add one under Settings → People, then return here.")}),
      ...(d.presence_enabled?[()=>({title:t("Wie stark und wann?","How much and when?"),
        body:t("Lege fest, wie kühl es werden darf und wie lange Heating Captain vorher wartet.","Decide how cool it may get and how long Heating Captain waits first."),
        fields:[["presence_temp",t("Absenken auf (°C)","Lower to (°C)"),"number",[5,30,0.5],false,{help:t("Vorschlag: 17 °C. Bei Fußbodenheizung eher 18 °C, weil sie nur langsam wieder warm wird.","Suggestion: 17 °C, or 18 °C with underfloor heating because it reheats slowly.")}],
          ["presence_delay",t("Warten (Minuten)","Wait (minutes)"),"number",[0,1440,1],false,{help:t("Vorschlag: 15. So ändert sich nichts, wenn du nur kurz einkaufen gehst.","Suggestion: 15, so nothing changes on a quick errand.")}],
          ["presence_return_km",t("Vorheizen auf dem Heimweg ab (km)","Reheat on the way home from (km)"),"number",[0,100,0.5],false,{help:t("Bei 5 beginnt die Heizung wieder, sobald jemand näher als 5 km ist. Dafür braucht das Handy den Standort. 0 heißt: erst zu Hause.","With 5, heating resumes once someone is within 5 km. The phone must share its location. 0 means only at home.")}]]})]:[])
    ],warning:()=>d.presence_enabled?t("Ist gerade niemand zu Hause, wird nach der Wartezeit abgesenkt.","If nobody is home right now, rooms are lowered after the waiting time."):t("Die Räume folgen immer dem Zeitplan, auch wenn niemand zu Hause ist.","Rooms always follow the schedule, even when nobody is home."),
    after:t("Ein Raum soll nie absenken, zum Beispiel wegen eines Haustiers? Das stellst du unter Einstellungen → Anwesenheit je Bereich ein.","Should a room never be lowered, for example for a pet? Set this per area under Settings → Presence."),
    links:[[t("Anwesenheit öffnen","Open presence"),"settings/presence"]]};
  });

  const plantTopic=()=>settingsFlow(s=>{
    const d=Object.fromEntries(["flow_heating_type","flow_supply_entity","flow_return_entity","flow_energy_type","flow_energy_entity","energy_price","energy_price_entity"].map(k=>[k,s[k]]));
    const temps=k=>[none(),...entities(st=>st.entity_id.startsWith("sensor.")&&isType(st,"temperature"),d[k])];
    const meters=[none(),...entities(st=>st.entity_id.startsWith("sensor.")&&isType(st,"energy","gas","volume"),d.flow_energy_entity)];
    const prices=[["",t("– fester Preis –","– fixed price –")],...entities(st=>/^(sensor|input_number|number)\./.test(st.entity_id)&&/\/\s?kwh/i.test(st.attributes?.unit_of_measurement||""),d.energy_price_entity)];
    const supply=temps("flow_supply_entity"),back=temps("flow_return_entity");
    return {draft:d,steps:()=>[
      ()=>({title:t("Womit heizt du?","How do you heat?"),
        body:t("Danach richtet sich, welche Werte Heating Captain auf der Seite „Heizungsanlage“ zeigt. An deiner Heizung wird dadurch nichts verstellt.","This decides which values the Heating system page shows. It does not change anything on your heating."),
        fields:[["flow_heating_type",t("Art der Heizung","Type of heating"),"select",panel.H.HEATING_TYPES.map(x=>[x.id,panel.H.t(x.name)]),true,{help:t("Du weißt es nicht? In Mietwohnungen steht die Heizungsart oft in der Nebenkostenabrechnung oder im Energieausweis.","Not sure? Your utility bill or energy certificate usually states it.")}]],
        hint:t("Wenn deine Heizung keine Daten an Home Assistant liefert, zum Beispiel in einer Mietwohnung, lässt du die nächsten Felder einfach leer. Die Räume werden trotzdem geregelt.","If your heating sends no data to Home Assistant, as in many rented flats, leave the next fields empty. Your rooms are still controlled.")}),
      ()=>({title:t("Vorlauf und Rücklauf","Supply and return"),
        body:t("Diese zwei Temperaturen zeigen, wie gut deine Heizung arbeitet.","These two temperatures show how well your heating works."),
        fields:[["flow_supply_entity",t("Vorlauftemperatur","Supply temperature"),"select",supply,true,{help:t("So warm ist das Wasser auf dem Weg zu den Heizkörpern.","How warm the water is on its way to the radiators."),suggest:d.flow_supply_entity?undefined:suggest(supply,/vorlauf|supply|flow.?temp/i)}],
          ["flow_return_entity",t("Rücklauftemperatur","Return temperature"),"select",back,true,{help:t("So warm kommt das Wasser zurück.","How warm the water is when it comes back."),suggest:d.flow_return_entity?undefined:suggest(back,/rücklauf|ruecklauf|return/i)}]],
        hint:t("Je niedriger der Vorlauf, desto sparsamer arbeitet eine Wärmepumpe. Weitere Werte wie Warmwasser oder Druck ergänzt du unter Einstellungen → Heizungsanlage.","The lower the supply temperature, the more efficient a heat pump. Add more values such as hot water or pressure in Settings → Heating system.")}),
      ()=>({title:t("Verbrauch und Kosten","Consumption and cost"),
        body:t("Mit einem Zähler und deinem Preis zeigt Heating Captain, was das Heizen ungefähr kostet.","With a meter and your price, Heating Captain shows roughly what heating costs."),
        fields:[["flow_energy_type",t("Was wird gezählt?","What is metered?"),"select",[["power",t("Strom","Electricity")],["gas","Gas"],["oil",t("Öl","Oil")]],false,{help:t("Bei einer Wärmepumpe ist es Strom.","For a heat pump, this is electricity.")}],
          ["energy_price",t("Preis je kWh (","Price per kWh (")+(s.energy_currency||"€")+")","number",[0,10,0.0001],false,{help:t("Steht als „Arbeitspreis“ auf deiner Rechnung. 32 Cent gibst du als 0,32 ein.","Shown on your bill as the unit price. Enter 32 cents as 0.32.")}],
          ["flow_energy_entity",t("Verbrauchszähler der Heizung","Heating consumption meter"),"select",meters,true,{help:t("Wähle den Zähler, der nur die Heizung misst, nicht den Zähler für das ganze Haus.","Choose the meter for the heating only, not for the whole house.")}],
          ...(prices.length>1?[["energy_price_entity",t("Wechselnder Strompreis","Dynamic price"),"select",prices,true,{help:t("Nur bei einem dynamischen Tarif nötig. Der Sensor hat dann Vorrang vor dem festen Preis.","Only needed for a dynamic tariff. The sensor takes precedence over the fixed price.")}]]:[])],
        hint:t("Kein Zähler vorhanden? Dann bleibt „Energie & Statistik“ ohne Verbrauchswerte, alles andere funktioniert.","No meter? “Energy & statistics” then shows no consumption; everything else works.")})
    ],warning:()=>t("Diese Angaben dienen nur der Anzeige und Auswertung.","These settings are only used for display and statistics."),
    links:[[t("Heizungsanlage ansehen","View heating system"),"flow"],[t("Energie ansehen","View energy"),"energy"]]};
  });

  const circuitsTopic=()=>settingsFlow(s=>{
    const known=new Set(s.circuits.map(c=>c.thermostat));
    const free=panel._snap.thermostats.filter(x=>!known.has(x.entity_id));
    const label=x=>x.area_id?panel._areaName(x.area_id)+" · "+panel._name(x.entity_id):panel._name(x.entity_id);
    const d={add:[],kind:"radiator"};
    const all=free.filter(x=>x.enabled).map(x=>x.entity_id);
    return {draft:d,
      value:{circuits:()=>[...s.circuits,...free.filter(x=>d.add.includes(x.entity_id)).map(x=>({name:label(x).slice(0,60),area_id:x.area_id,type:d.kind,thermostat:x.entity_id,valve:x.valve_entity||""}))]},
      verify:settings=>settings.circuits.length===s.circuits.length+d.add.length&&d.add.every(id=>settings.circuits.some(c=>c.thermostat===id&&c.type===d.kind)),
      steps:()=>[()=>({title:t("Heizkreise anlegen","Create heating circuits"),
        body:free.length?t("Ein Heizkreis ist ein eigener Weg des warmen Wassers, zum Beispiel zu einem Raum. Hier übernimmst du deine Thermostate als Heizkreise.","A heating circuit is one path of warm water, for example to one room. Add your thermostats as circuits here."):
          t("Alle Thermostate sind bereits einem Heizkreis zugeordnet. Hier ist nichts mehr zu tun.","All thermostats already belong to a circuit. Nothing to do here."),
        fields:free.length?[["add",t("Welche Thermostate übernehmen?","Which thermostats?"),"many",free.map(x=>[x.entity_id,label(x)]),true,
            {help:s.circuits.length?t("Vorhandene Heizkreise bleiben unverändert.","Existing circuits stay unchanged."):t("Bisher zeigt Heating Captain jedes aktive Thermostat automatisch als Heizkreis. Sobald du eigene anlegst, erscheinen nur noch diese. Übernimm deshalb am besten alle.","So far every active thermostat is shown automatically. Once you create your own circuits, only those appear, so it is best to add all."),
              suggest:all.length?{value:all,label:t("alle aktiven Thermostate","all active thermostats")}:undefined}],
          ["kind",t("Womit wird dort geheizt?","What heats these rooms?"),"select",[["radiator",t("Heizkörper","Radiators")],["floor",t("Fußbodenheizung","Underfloor heating")]],true,
            {help:t("Hast du beides, übernimm zuerst die einen Räume und starte das Thema danach noch einmal für die anderen.","If you have both, add one group first and run this topic again for the other.")}]]:[],
        hint:t("Dieses Thema ist nur zur Übersicht und zum Auswerten. Deine Räume werden auch ohne Heizkreise geregelt.","This topic is for overview and analysis. Your rooms are controlled without circuits too."),
        links:[[t("Heizkreise öffnen","Open heating circuits"),"circuits"]]})],
      warning:()=>t("Durchfluss, Vorlauf und Rücklauf ergänzt du später auf der Seite „Heizkreise“.","Add flow, supply and return later on the Heating circuits page."),
      links:[[t("Heizkreise ansehen","View heating circuits"),"circuits"]]};
  });

  const comfortTopic=()=>settingsFlow(s=>{
    const d={adaptive_preheat:s.adaptive_preheat,boost_temp:s.boost_temp,boost_minutes:s.boost_minutes};
    return {draft:d,steps:()=>[
      ()=>({title:t("Pünktlich warm","Warm on time"),
        body:t("Heating Captain kann lernen, wie lange ein Raum zum Aufwärmen braucht, und rechtzeitig vorher starten.","Heating Captain can learn how long a room takes to warm up and start early."),
        fields:[["adaptive_preheat",t("Lernendes Vorheizen","Adaptive preheating"),"bool",null,true,
          {help:t("Nach drei gemessenen Heizphasen startet die Heizung bis zu 90 Minuten früher. Dafür muss das Thermostat melden, dass es gerade heizt.","After three measured heating periods, heating starts up to 90 minutes earlier. The thermostat must report when it is heating.")}]],
        hint:t("Ob schon genug gelernt wurde, siehst du unter „Raumanalyse“ bei „Heizintervalle“. Mit Vorheizen stellst du im Wochenplan die Uhrzeit ein, zu der es warm sein soll.","Check “Room analysis” to see whether enough has been learned. With preheating, schedule the time when it should be warm.")}),
      ()=>({title:t("Boost: schnell mal warm","Boost: quick warmth"),
        body:t("Mit Boost heizt du einen Raum für kurze Zeit stärker, zum Beispiel das Bad vor dem Duschen. Danach gilt automatisch wieder der Zeitplan.","Boost heats a room more for a short time, for example the bathroom before a shower. The schedule then resumes."),
        fields:[["boost_temp",t("Temperatur (°C)","Temperature (°C)"),"number",[5,30,0.5],false,{help:t("Vorschlag: 23 bis 24 °C.","Suggestion: 23 to 24 °C.")}],
          ["boost_minutes",t("Dauer (Minuten)","Duration (minutes)"),"number",[5,1440,1],false,{help:t("Vorschlag: 60 Minuten.","Suggestion: 60 minutes.")}]],
        hint:t("Den Boost startest du auf der Seite des Raums. Eine höhere Temperatur macht den Raum nicht schneller warm, nur länger.","Start a boost on the room's page. A higher temperature does not heat faster, only longer.")})
    ],warning:()=>d.adaptive_preheat?t("Vorheizen kann die Heizung vor der Uhrzeit im Zeitplan starten.","Preheating may start before the scheduled time."):"",
    links:[[t("Raumanalyse ansehen","View room analysis"),"analysis"]]};
  });

  // ------------------------------------------------------- mould and valves

  const roomNames=()=>[...new Set(panel._snap.thermostats.filter(x=>x.enabled&&x.area_id).map(x=>x.area_id))].map(id=>[id,panel._areaName(id)]);
  const mouldTopic=()=>settingsFlow(s=>{
    const d={mould_warning:s.mould_warning,mould_rooms:[...s.mould_rooms],mould_building:s.mould_building};
    const rooms=roomNames();
    for(const id of d.mould_rooms)if(!rooms.some(x=>x[0]===id))rooms.push([id,panel._areaName(id)]);
    return {draft:d,dynamic:["mould_warning"],steps:()=>[
      ()=>({title:t("Vor Schimmel warnen","Warn about mould"),
        body:t("Schimmel wächst dort, wo warme, feuchte Luft auf eine kalte Wand trifft, oft in Ecken und hinter Möbeln. Heating Captain kann das früh erkennen und dir sagen, wann Lüften hilft.","Mould grows where warm, humid air meets a cold wall, often in corners and behind furniture. Heating Captain can spot this early and tell you when airing helps."),
        fields:[["mould_warning",t("Schimmelwarnung einschalten","Turn on the mould warning"),"bool",null,true,
            {help:t("Empfohlen. Es wird nur geprüft und nichts verstellt. Du kannst die Warnung jederzeit wieder ausschalten.","Recommended. It only checks and never changes anything. You can turn it off again at any time.")}],
          ...(d.mould_warning?[["mould_building",t("Wie gut ist dein Haus gedämmt?","How well is your home insulated?"),"select",[["old",t("Älteres Haus, kaum gedämmt","Older house, hardly insulated")],["normal",t("Normal oder ich weiß es nicht","Average or I don't know")],["new",t("Neubau oder gut gedämmt","New or well insulated")]],true,
              {help:t("Je schlechter die Dämmung, desto kälter die Wand und desto früher kommt die Warnung.","The poorer the insulation, the colder the wall and the earlier the warning.")}],
            ...(rooms.length?[["mould_rooms",t("Nur diese Räume prüfen","Only check these rooms"),"many",rooms,true,
              {help:t("Ohne Auswahl werden alle Räume geprüft. Das passt für die meisten.","Without a selection all rooms are checked. That suits most homes.")}]]:[])]:[])],
        hint:t("Gut sind 40 bis 60 % Luftfeuchte. Lüfte zwei- bis dreimal am Tag 5 bis 10 Minuten mit weit offenem Fenster, vor allem nach dem Duschen, Kochen und Schlafen.","40 to 60 % humidity is good. Air two to three times a day for 5 to 10 minutes with windows wide open, especially after showering, cooking and sleeping."),
        terms:[[t("Luftfeuchte","Humidity"),t("Wie viel Wasser in der Luft ist. Kalte Luft kann weniger Wasser halten, darum wird es an einer kalten Wand zuerst feucht.","How much water is in the air. Cold air holds less water, so a cold wall gets damp first.")]]})
    ],warning:()=>d.mould_warning?t("Die Warnung ist eine Schätzung. Das erste Ergebnis gibt es nach etwa sechs Stunden.","The warning is an estimate. The first result appears after about six hours."):"",
    after:t("Misst ein Thermostat keine Luftfeuchte, wählst du unter Einstellungen → Schutz & Sicherung einen eigenen Sensor für den Raum. Eine Nachricht aufs Handy bekommst du über das Thema „Benachrichtigungen“.","If a thermostat does not measure humidity, choose a sensor for the room in Settings → Protection & backup. For a message on your phone, see the topic “Notifications”."),
    links:[[t("Schutz & Sicherung öffnen","Open Protection & backup"),"settings/care"]]};
  });

  const valveTopic=()=>settingsFlow(s=>{
    const d={valve_protect:s.valve_protect,valve_protect_thermostats:[...s.valve_protect_thermostats],valve_protect_day:s.valve_protect_day,valve_protect_time:s.valve_protect_time};
    const list=panel._snap.thermostats.filter(x=>x.enabled||d.valve_protect_thermostats.includes(x.entity_id));
    const own=list.filter(x=>x.valve_care?.own);
    const days=[["mon",t("Montag","Monday")],["tue",t("Dienstag","Tuesday")],["wed",t("Mittwoch","Wednesday")],["thu",t("Donnerstag","Thursday")],["fri",t("Freitag","Friday")],["sat",t("Samstag","Saturday")],["sun",t("Sonntag","Sunday")]];
    return {draft:d,dynamic:["valve_protect"],steps:()=>[
      ()=>({title:t("Ventile beweglich halten","Keep valves moving"),
        body:t("Wird im Sommer monatelang nicht geheizt, kann ein Heizungsventil festsitzen. Dann bleibt der Heizkörper im Herbst kalt. Heating Captain kann ausgewählte Ventile einmal pro Woche kurz öffnen.","If the heating is off for months in summer, a valve can get stuck and the radiator stays cold in autumn. Heating Captain can open chosen valves briefly once a week."),
        fields:[["valve_protect",t("Ventilschutz einschalten","Turn on valve protection"),"bool",null,true,
            {help:t("Du kannst ihn jederzeit wieder ausschalten. Danach wird kein Ventil mehr bewegt.","You can turn it off again at any time. No valve is moved after that.")}],
          ...(d.valve_protect?[...(list.length?[["valve_protect_thermostats",t("Diese Ventile bewegen","Move these valves"),"many",list.map(x=>[x.entity_id,panel._name(x.entity_id)]),true,
              {help:t("Wähle nur Thermostate, die ihr Ventil nicht selbst bewegen. Ohne Auswahl passiert nichts.","Only choose thermostats that do not move their valve themselves. Nothing happens without a selection.")}]]:[]),
            ["valve_protect_day",t("Wochentag","Weekday"),"select",days,false,{help:t("Vorschlag: Samstag.","Suggestion: Saturday.")}],
            ["valve_protect_time",t("Uhrzeit","Time"),"time",null,false,{help:t("Vorschlag: 11:00. So stört das leise Summen der Motoren nicht beim Schlafen.","Suggestion: 11:00, so the quiet hum of the motors does not disturb your sleep.")}]]:[])],
        validate:()=>d.valve_protect&&!d.valve_protect_thermostats.length?t("Bitte wähle mindestens ein Ventil aus oder schalte den Ventilschutz aus.","Please choose at least one valve or turn valve protection off."):"",
        hint:own.length?t("Das brauchst du vermutlich nicht für: {n}. Laut Hersteller bewegen Heizkörperthermostate dieser Marke ihr Ventil selbst einmal pro Woche.","You probably do not need this for: {n}. According to the maker, radiator thermostats of this brand move their valve themselves once a week.").replace("{n}",()=>own.map(x=>panel._name(x.entity_id)).join(", ")):
          t("Viele Heizkörperthermostate haben einen eigenen Ventilschutz. In der Anleitung steht er oft als „Entkalkungsfahrt“ oder „Ventilschutz“. Dann lässt du ihn hier aus.","Many radiator thermostats have their own valve protection. The manual often calls it “descaling” or “valve protection”. Then leave it off here."),
        terms:[[t("Heizungsventil","Heating valve"),t("Es lässt warmes Wasser in den Heizkörper oder in die Fußbodenheizung. Das Thermostat öffnet und schließt es.","It lets warm water into the radiator or underfloor heating. The thermostat opens and closes it.")]]})
    ],warning:()=>d.valve_protect?t("Die gewählten Ventile öffnen von Mai bis September einmal pro Woche für ein paar Minuten. Läuft die Heizung dann noch, wird es kurz warm.","The chosen valves open for a few minutes once a week from May to September. If the heating still runs, it gets warm briefly."):"",
    after:t("Monate und Dauer änderst du unter Einstellungen → Schutz & Sicherung. Dort kannst du ein Ventil auch sofort testen.","Change the months and duration in Settings → Protection & backup. You can also test a valve there right away."),
    links:[[t("Schutz & Sicherung öffnen","Open Protection & backup"),"settings/care"]]};
  });

  const backupTopic=()=>({draft:{},info:true,changes:()=>({}),steps:()=>[
    ()=>({title:t("Einstellungen sichern","Back up your settings"),
      body:t("Wenn alles eingerichtet ist, speichere deine Einstellungen in einer Datei. Geht etwas schief oder ziehst du auf ein neues Home Assistant um, liest du die Datei wieder ein und musst nicht von vorn beginnen.","Once everything is set up, save your settings to a file. If something goes wrong or you move to a new Home Assistant, load the file and you do not have to start over."),
      hint:t("Speichere eine neue Sicherung, bevor du viel umstellst. Am einfachsten geht das am Computer. Vor dem Einlesen zeigt Heating Captain, was in der Datei steht, und du kannst das Einlesen einmal rückgängig machen.","Save a new backup before you change a lot. It is easiest on a computer. Before loading, Heating Captain shows what the file contains, and you can undo loading once."),
      terms:[[t("Was ist enthalten?","What is included?"),t("Zeitpläne, Profile, Räume, Bereiche, Automatisierungen und alle Einstellungen. Bilder, Benutzerrollen und gelernte Werte nicht.","Schedules, profiles, rooms, zones, automations and all settings. Not pictures, user roles or learned values.")],
        [t("Ersetzt das die Sicherung von Home Assistant?","Does this replace the Home Assistant backup?"),t("Nein. Sie sichert nur Heating Captain. Mache zusätzlich regelmäßig eine Sicherung in Home Assistant unter Einstellungen → System → Backups.","No. It only covers Heating Captain. Also make regular backups in Home Assistant under Settings → System → Backups.")]],
      links:[[t("Schutz & Sicherung öffnen","Open Protection & backup"),"settings/care"]]})]});

  const notifyTopic=()=>settingsFlow(s=>{
    const d={notify_service:s.notify_service,notify_persistent:s.notify_persistent};
    const names=Object.keys(panel._hass.services?.notify||{}).map(x=>"notify."+x).sort();
    if(d.notify_service&&!names.includes(d.notify_service))names.unshift(d.notify_service);
    const phones=names.filter(x=>x.startsWith("notify.mobile_app_"));
    const label=x=>x.startsWith("notify.mobile_app_")?t("Handy","Phone")+" · "+x.slice(18).replaceAll("_"," "):x;
    return {draft:d,steps:()=>[()=>({title:t("Benachrichtigungen","Notifications"),
      body:t("Heating Captain kann dir Bescheid geben, wenn etwas nicht stimmt, zum Beispiel wenn ein Thermostat nicht mehr erreichbar ist.","Heating Captain can tell you when something is wrong, for example when a thermostat cannot be reached."),
      fields:[["notify_service",t("Wohin sollen Meldungen gehen?","Where should messages go?"),"select",[["",t("– keine Benachrichtigung –","– no notification –")],...names.map(x=>[x,label(x)])],true,
          {help:t("Dein Handy erscheint hier, sobald die Companion-App von Home Assistant darauf eingerichtet ist.","Your phone appears here once the Home Assistant Companion app is set up on it."),
            suggest:!d.notify_service&&phones.length===1?{value:phones[0],label:label(phones[0])}:undefined}],
        ["notify_persistent",t("Zusätzlich in Home Assistant anzeigen","Also show in Home Assistant"),"bool",null,true,{help:t("Die Meldung erscheint dann auch bei der Glocke in der Seitenleiste.","The message then also appears under the bell in the sidebar.")}]],
      hint:t("Welche Meldungen verschickt werden, etwa nur Fehler, stellst du unter Einstellungen → Benutzer & Benachrichtigungen ein.","Choose which messages are sent, for example only errors, in Settings → Users & notifications.")})],
      warning:()=>"",links:[[t("Benachrichtigungen öffnen","Open notifications"),"settings/users"]]};
  });

  // --------------------------------------------------------- Captain Connect

  const partners=()=>(panel._snap.connect_network||[]).filter(r=>r.plugin_id in PARTNERS&&r.status!=="not_installed");
  const connectTopic=()=>settingsFlow(s=>{
    const keys=["captain_connect","connect_v3","connect_thermal","connect_modes","connect_vacation","connect_holiday_week","connect_geometry","connect_light","connect_eco"];
    const d=Object.fromEntries(keys.map(k=>[k,s[k]]));
    const found=partners(), has=(...ids)=>found.some(r=>ids.includes(r.plugin_id));
    const names=[...new Set(found.map(r=>PARTNERS[r.plugin_id]))].join(", ");
    const shared=()=>d.captain_connect&&d.connect_v3&&d.connect_thermal;
    const option=(key,label,help)=>[key,label,"bool",null,true,{help}];
    const extras=()=>[
      ...(shared()?[option("connect_modes",t("Anwesenheit und Profile teilen","Share presence and profiles"),t("Heizung und Rollläden wissen dann beide, ob jemand da ist oder Urlaub gilt. Namen werden nicht übertragen.","Heating and shutters then both know whether someone is home or on holiday. No names are shared."))]:[]),
      ...(d.captain_connect&&has("shutter_captain")?[option("connect_vacation",t("Absenken, wenn du verreist bist","Lower the heating while you are travelling"),t("Du schaltest „Verreist“ nur einmal in Shutter Captain ein, die Heizung senkt dann mit ab.","Turn on Travelling once in Shutter Captain and the heating lowers too.")),
        option("connect_eco",t("Rollläden helfen beim Energiesparen","Shutters help to save energy"),t("Weicht die Raumtemperatur um 0,5 °C ab, wird früher beschattet oder die Sonnenwärme genutzt.","If the room is 0.5 °C off target, shade earlier or use solar warmth."))]:[]),
      ...(d.captain_connect&&has("shutter_captain","captain_3d","fab3d")?[option("connect_holiday_week",t("Bei „Urlaub zu Hause“ wie am Wochenende heizen","Heat like on a weekend during a holiday at home"),t("Tipp, wenn dein Plan an Arbeitstagen tagsüber absenkt: Hast du frei und bist da, gilt von Montag bis Freitag der Plan vom Samstag. Den Schalter „Urlaub zu Hause“ findest du in Shutter Captain oder im Hausmodus von 3D Captain.","A tip if your plan lowers the heating during workdays: when you are off and at home, Monday to Friday use the plan of Saturday. You find Holiday at home in Shutter Captain or in the house mode of 3D Captain."))]:[]),
      ...(shared()&&has("captain_3d","fab3d")?[option("connect_geometry",t("Raumgrößen aus 3D Captain nutzen","Use room sizes from 3D Captain"),t("Mit Fläche und Fenstern schätzt Heating Captain den Wärmebedarf genauer.","With areas and windows, Heating Captain estimates heat demand better."))]:[]),
      ...(shared()&&has("light_captain")?[option("connect_light",t("Daten aus Light Captain nutzen","Use data from Light Captain"),t("Belegte Räume und gemessener Lichtverbrauch fließen in die Auswertung ein.","Occupied rooms and measured lighting energy are included in the analysis."))]:[])];
    const stops=()=>["captain_connect","connect_v3","connect_thermal"].some(k=>s[k]&&!d[k]);
    return {draft:d,dynamic:["captain_connect","connect_v3","connect_thermal"],steps:()=>[
      ()=>({title:t("Was ist Captain Connect?","What is Captain Connect?"),
        body:t("Captain Connect verbindet Heating Captain mit Shutter Captain, Light Captain und 3D Captain. So können zum Beispiel Rollläden die Sonnenwärme hereinlassen, wenn ein Raum zu kühl ist. ","Captain Connect links Heating Captain with Shutter Captain, Light Captain and 3D Captain. Shutters can, for example, let in the sun when a room is too cool. ")+
          (names?t("Gefunden: ","Found: ")+names+".":t("Zurzeit ist kein anderes Captain-Plugin gefunden. Du kannst dieses Thema überspringen.","No other Captain plugin was found. You can skip this topic.")),
        hint:t("Alle Daten bleiben in deinem Home Assistant. Nichts wird ins Internet geschickt.","All data stays in your Home Assistant. Nothing is sent to the internet."),
        terms:[[t("Freigabe","Sharing"),t("Deine Erlaubnis, dass ein anderes Plugin diese Werte lesen darf. Ohne Freigabe wird nichts ausgetauscht.","Your permission for another plugin to read these values. Nothing is exchanged without it.")],
          [t("Zuordnung","Pairing"),t("Sie legt fest, welcher Rollladen zu welchem Thermostat gehört. Das stellst du in Shutter Captain ein.","Defines which shutter belongs to which thermostat. You set it in Shutter Captain.")]]}),
      ()=>({title:t("Daten freigeben","Share data"),
        body:t("Schalte die Stufen von oben nach unten ein. Jede baut auf der vorherigen auf.","Turn on the levels from top to bottom. Each builds on the previous one."),
        fields:[option("captain_connect",t("Captain Connect einschalten","Turn on Captain Connect"),names?t("Empfohlen, weil weitere Captain-Plugins installiert sind.","Recommended because other Captain plugins are installed."):t("Erst sinnvoll, wenn ein weiteres Captain-Plugin installiert ist.","Only useful once another Captain plugin is installed.")),
          ...(d.captain_connect?[option("connect_v3",t("Raumwerte teilen","Share room values"),t("Die anderen Plugins sehen Raumtemperatur, Wunschtemperatur und ob geheizt wird.","Other plugins see room temperature, target and whether heating is active."))]:[]),
          ...(d.captain_connect&&d.connect_v3?[option("connect_thermal",t("Ausführliche Heizdaten teilen","Share detailed heating data"),t("Zusätzlich Zeitplan, Profil, Fenster, Raumklima und Heizkreise. Nötig für die Zusammenarbeit mit 3D Captain und Light Captain.","Adds schedule, profile, windows, room climate and circuits. Required to work with 3D Captain and Light Captain."))]:[])],
        hint:t("Schalte die Freigabe auch in den anderen Captain-Plugins ein. Nur dann fließen Daten in beide Richtungen.","Turn on sharing in the other Captain plugins too. Only then does data flow both ways.")}),
      ...(extras().length?[()=>({title:t("Gemeinsam mehr erreichen","Do more together"),
        body:t("Diese Funktionen sind freiwillig. Schalte am besten eine nach der anderen ein und beobachte, was sie bewirkt.","These functions are optional. Turn them on one at a time and see what they do."),
        fields:extras(),
        hint:t("Solarprognose, Lernen und Testmodus findest du unter Einstellungen → Captain Connect. Sie sind eher für Fortgeschrittene.","Solar forecast, learning and test mode are under Settings → Captain Connect. They are more advanced.")})]:[])
    ],warning:()=>[stops()?t("Achtung: Du schaltest eine Freigabe aus. Andere Captain-Plugins bekommen diese Daten dann nicht mehr.","Note: you are turning off sharing. Other Captain plugins will no longer receive this data."):"",
        s.connect_test?t("Der Testmodus ist an. Gemeinsame Eingriffe pausieren, bis du ihn unter Captain Connect ausschaltest.","Test mode is on. Joint actions pause until you turn it off under Captain Connect."):""].filter(Boolean).join(" "),
    after:t("Unter Captain Connect siehst du, welche Partner verbunden sind. Meldet die Seite eine Abweichung, ist ein Raum oder Gerät in zwei Plugins verschieden eingetragen.","Captain Connect shows which partners are connected. A difference means a room or device is entered differently in two plugins."),
    links:[[t("Captain Connect öffnen","Open Captain Connect"),"connect"]]};
  });

  // ------------------------------------------------------------------- tour

  const tour=()=>({draft:{},info:true,changes:()=>({}),steps:()=>[
    ()=>({title:t("Im Alltag","Everyday use"),
      body:t("Diese Seiten brauchst du am häufigsten. Ein Tippen auf einen Knopf bringt dich direkt hin.","These are the pages you will use most. Tap a button to go there."),
      terms:[[t("Dashboard","Dashboard"),t("Alles Wichtige auf einen Blick. Ein Klick auf einen Raum öffnet ihn.","Everything important at a glance. Click a room to open it.")],
        [t("Räume & Thermostate","Rooms & thermostats"),t("Temperatur ändern, Boost starten und zwischen Automatik und Manuell wechseln.","Change temperatures, start a boost and switch between Automatic and Manual.")],
        [t("Zeitprogramme","Schedules"),t("Wochenpläne genauer einstellen und Profile wie Homeoffice oder Urlaub wählen.","Fine-tune schedules and choose profiles such as Home office or Holiday.")],
        [t("Raumanalyse","Room analysis"),t("Zeigt den Temperaturverlauf, die Luftfeuchte und mögliche Probleme je Raum.","Shows temperature history, humidity and possible problems per room.")],
        [t("Meldungen","Messages"),t("Hier steht, wenn etwas nicht funktioniert, etwa bei leerer Batterie.","Tells you when something is wrong, such as a low battery.")]],
      links:[[t("Dashboard","Dashboard"),"overview"],[t("Räume","Rooms"),"rooms"],[t("Zeitprogramme","Schedules"),"schedules"],[t("Raumanalyse","Room analysis"),"analysis"]]}),
    ()=>({title:t("An dich anpassen","Make it yours"),
      body:t("Wenn alles läuft, kannst du Heating Captain nach deinem Geschmack gestalten.","Once everything works, you can tailor Heating Captain to your taste."),
      hint:t("Das Menü lässt sich oben links verkleinern oder ganz ausblenden. Über den Menü-Knopf neben dem Seitentitel kommt es zurück.","Shrink or hide the menu at the top left. The menu button next to the page title brings it back."),
      terms:[[t("Startseite gestalten","Design the start page"),t("Unter Einstellungen → Dashboard → „Editor öffnen“ ziehst du die Kacheln mit der Maus an ihren Platz.","In Settings → Dashboard → “Open editor”, drag the tiles into place with the mouse.")],
        [t("Automatisierungen","Automations"),t("Eigene Regeln nach dem Muster „Wenn das passiert, dann tu das“, ganz ohne Programmieren.","Your own “if this, then that” rules without programming.")],
        [t("Bereiche & Etagen","Areas & floors"),t("Fasst Räume zusammen, etwa alle Schlafzimmer, um sie gemeinsam zu stellen.","Groups rooms, such as all bedrooms, so you can set them together.")]],
      links:[[t("Dashboard gestalten","Design dashboard"),"settings/dashboard"],[t("Automatisierungen","Automations"),"automations"],[t("Bereiche & Etagen","Areas & floors"),"settings/structure"]]})
  ]});

  // --------------------------------------------------------------- overview

  const topics=()=>{
    const snap=panel._snap,s=snap.settings,list=snap.thermostats;
    const on=list.filter(x=>x.enabled),ready=on.filter(x=>x.area_id),contacts=list.filter(x=>(x.contacts||x.windows||[]).length);
    const count=(n,of)=>n+" / "+of;
    const state=(done,optional)=>done?"ok":optional?"optional":"open";
    return [
      {id:"basics",title:t("Grundlagen","Basics"),text:t("Wie Heating Captain arbeitet, Außentemperatur und Grenzen","How it works, outdoor temperature and limits"),state:state(s.outdoor_entity),create:basics},
      {id:"rooms",title:t("Räume & Thermostate","Rooms & thermostats"),text:t("Raum, Wunschtemperaturen, Wochenplan und Fenster","Room, temperatures, schedule and windows"),
        status:list.length?count(ready.length,list.length)+" "+t("aktiv","active"):"",state:state(ready.length&&ready.length===on.length),create:roomFlow,
        pick:{heading:t("Welches Thermostat?","Which thermostat?"),label:t("Thermostat","Thermostat"),
          body:t("Du richtest ein Thermostat nach dem anderen ein. Das dauert jeweils nur ein paar Minuten.","Set up one thermostat at a time. Each takes only a few minutes."),
          hint:t("Beginne mit dem Raum, den du am meisten nutzt, meist dem Wohnzimmer.","Start with the room you use most, usually the living room."),
          empty:t("Home Assistant kennt noch kein Thermostat. Füge es dort unter Einstellungen → Geräte & Dienste hinzu und öffne den Assistenten danach erneut.","Home Assistant has no thermostat yet. Add one under Settings → Devices & services, then open this guide again."),
          devices:()=>panel._snap.thermostats.map(x=>({id:x.entity_id,label:(x.area_id?panel._areaName(x.area_id):t("Ohne Raum","No room"))+" · "+panel._name(x.entity_id)+(x.enabled?" ✓":"")}))}},
      {id:"windows",title:t("Fenster & Lüften","Windows & airing"),text:t("Was passiert, wenn ein Fenster offen ist","What happens when a window is open"),
        status:contacts.length?count(contacts.length,list.length)+" "+t("mit Kontakt","with contact"):"",state:state(contacts.length||s.detect_airing),create:windowsTopic},
      {id:"presence",title:t("Anwesenheit","Presence"),text:t("Weniger heizen, wenn niemand zu Hause ist","Heat less when nobody is home"),state:state(s.presence_enabled,true),create:presenceTopic},
      {id:"comfort",title:t("Vorheizen & Boost","Preheating & boost"),text:t("Pünktlich warm und schnell mal wärmer","Warm on time and quick extra warmth"),state:state(s.adaptive_preheat,true),create:comfortTopic},
      {id:"plant",title:t("Heizungsanlage & Kosten","Heating system & cost"),text:t("Heizungsart, Vorlauf, Zähler und Preis","Type, supply temperature, meter and price"),state:state(s.flow_supply_entity||s.flow_energy_entity,true),create:plantTopic},
      {id:"circuits",title:t("Heizkreise","Heating circuits"),text:t("Heizkörper und Fußbodenheizung im Überblick","Radiators and underfloor heating at a glance"),status:s.circuits.length?String(s.circuits.length):"",state:state(s.circuits.length,true),create:circuitsTopic},
      {id:"notify",title:t("Benachrichtigungen","Notifications"),text:t("Bescheid bekommen, wenn etwas nicht stimmt","Be told when something is wrong"),state:state(s.notify_service||s.notify_persistent,true),create:notifyTopic},
      {id:"mould",title:t("Schimmelwarnung","Mould warning"),text:t("Rechtzeitig wissen, wann Lüften nötig ist","Know in time when airing is needed"),state:state(s.mould_warning,true),create:mouldTopic},
      {id:"valves",title:t("Ventilschutz im Sommer","Valve protection in summer"),text:t("Damit im Herbst kein Ventil festsitzt","So that no valve is stuck in autumn"),state:state(s.valve_protect,true),create:valveTopic},
      {id:"backup",title:t("Einstellungen sichern","Back up settings"),text:t("Alles in einer Datei speichern und wieder einlesen","Save everything to a file and load it again"),state:"optional",create:backupTopic},
      {id:"connect",title:"Captain Connect",text:t("Zusammenarbeit mit Rollläden, Licht und 3D-Ansicht","Work together with shutters, lights and the 3D view"),
        status:partners().length?partners().length+" "+t("Partner gefunden","partners found"):"",state:state(s.captain_connect&&s.connect_v3,!partners().length||!list.length),create:connectTopic},
      {id:"tour",title:t("Rundgang","Quick tour"),text:t("Wo finde ich was?","Where do I find what?"),state:"optional",create:tour}
    ];
  };

  return {t,title:"Heating Captain",topics,light:panel.getAttribute("data-hc-theme")==="light",
    key:"hc.setup."+panel._hass.user?.id,first:!panel._snap.thermostats.length||panel._snap.thermostats.every(x=>!x.area_id),
    teaser:t("Neu hier? Der Assistent erklärt dir Schritt für Schritt, was Heating Captain kann, und macht passende Vorschläge.","New here? The guide explains step by step what Heating Captain can do and makes suitable suggestions."),
    intro:t("Der Assistent führt dich durch die Einrichtung. Du brauchst kein Vorwissen: Jede Einstellung wird erklärt. Du kannst jederzeit aufhören und später weitermachen.","This guide walks you through the setup. No prior knowledge needed: every setting is explained. Stop at any time and continue later."),
    promise:t("Nichts geht kaputt: Gespeichert wird erst, wenn du am Ende eines Themas auf „Speichern“ tippst.","Nothing can go wrong: settings are only saved when you tap “Save” at the end of a topic."),
    go:target=>{const [tab,sub]=target.split("/");panel._tab=tab;if(sub)panel._stab=sub;panel._formDirty=false;panel._render()}};
}
