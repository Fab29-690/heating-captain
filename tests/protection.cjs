// Settings page "Schutz & Sicherung" in the real panel. NODE_PATH has to contain Playwright.
const {chromium}=require('playwright')
const assert=require('node:assert/strict')
const {join}=require('node:path')
const root=join(__dirname,'../custom_components/heating_captain/frontend')
;(async()=>{
  const b=await chromium.launch({executablePath:process.env.CHROME_PATH})
  try{
    const page=await b.newPage({viewport:{width:1100,height:900},acceptDownloads:true}),errors=[]
    page.setDefaultTimeout(4000);page.on('pageerror',e=>errors.push(e.message))
    await page.route('http://**/*',r=>{const file=/\/f\/([a-z-]+\.js)/.exec(r.request().url())?.[1]
      return file?r.fulfill({contentType:'text/javascript',path:join(root,file)}):r.fulfill({contentType:'text/html',body:'<!doctype html><style>body{margin:0}</style>'})})
    await page.goto('http://panel.test/')
    await page.evaluate(async()=>{
      await import('/f/heating-captain-panel.js?v=test')
      window.calls=[];window.lang='de';window.fail=null
      const therm=(id,area,care)=>({entity_id:id,area_id:area,enabled:true,mode:'auto',windows:[],contacts:[],schedules:{},offset:0,valve_care:{until:null,last:null,blocked:null,own:false,floor:false,...care}})
      const snap=window.snap={version:'test',global_mode:'auto',active_profile:'komfort',profiles:[{id:'komfort',name:'Komfort'}],
        connections:[],connect_report:{},connect_network:[],connect_deviations:[],connect_analysis:[],areas:[{area_id:'bad',name:'Bad <b>'},{area_id:'wohnen',name:'Wohnzimmer'},{area_id:'flur',name:'Flur'}],
        settings:{captain_connect:false,presets:{},circuits:[],mould_warning:false,mould_rooms:[],mould_building:'normal',valve_protect:false,valve_protect_thermostats:[],valve_protect_day:'sat',valve_protect_time:'11:00',valve_protect_minutes:5,valve_protect_from:5,valve_protect_to:9},
        rooms:{bad:{mode:'auto',humidity_entity:'',mould:null},wohnen:{mode:'auto',humidity_entity:'',mould:null},flur:{mode:'auto',humidity_entity:'',mould:null},_none:{mode:'auto'}},
        thermostats:[therm('climate.bad','bad',{own:true,last:'2026-07-04T09:05:00+00:00'}),therm('climate.wohnen','wohnen',{floor:true}),therm('climate.flur','flur',{blocked:'manual'})],
        zones:[],floors:[],season:'heat',outdoor_temperature:null,presence:{},override:null,rules:[],events:[],images:{},backup_undo:false,role:'admin',users:[],now:new Date().toISOString()}
      const p=window.panel=document.createElement('heating-captain-panel')
      document.body.append(p)
      const st=(id,name,attributes={},state='heat')=>({entity_id:id,state,attributes:{friendly_name:name,...attributes}})
      const states=Object.fromEntries([st('climate.bad','Bad'),st('climate.wohnen','Wohnzimmer'),st('climate.flur','Flur'),st('sensor.bad_feuchte','Bad Feuchte',{device_class:'humidity'},'70')].map(x=>[x.entity_id,x]))
      window.hass=()=>({language:window.lang,locale:{language:window.lang},user:{id:'u',is_admin:true},states,areas:{},entities:{},devices:{},floors:{},themes:{},config:{},services:{},connection:{subscribeMessage:async()=>()=>{}},
        callWS:async msg=>{window.calls.push(structuredClone(msg));if(window.fail)throw {message:window.fail}
          if(msg.type.endsWith('/save_settings'))Object.assign(snap.settings,msg.settings)
          if(msg.type.endsWith('/export_backup'))return {format:'heating_captain_backup',created:'2026-12-25T21:00:00+01:00',data:{}}
          if(msg.type.endsWith('/check_backup'))return {created:'2026-12-25T21:00:00+01:00',profiles:['Komfort','<i>Urlaub'],thermostats:['Bad'],zones:3,rules:2,missing:['<i>Alt'],missing_rooms:[]}
          if(msg.type.endsWith('/import_backup'))snap.backup_undo=true
          return structuredClone(snap)}})
      p.addEventListener('hass-notification',e=>window.toast=e.detail.message)
      p.hass=hass()
    })
    await page.waitForFunction(()=>panel._snap)
    await page.evaluate(()=>{panel._tab='settings';panel._stab='care';panel._render()})
    const card=n=>page.locator('.card',{has:page.locator('.h1',{hasText:n})}),last=()=>page.evaluate(()=>calls.at(-1))
    const mould=card('Schimmelwarnung'),valve=card('Ventilschutz im Sommer'),backup=card('Einstellungen sichern')
    const shot=async n=>process.env.SHOT&&page.screenshot({path:`${process.env.SHOT}/care-${n}.png`,fullPage:true})
    // Both functions are off at first and can be turned on and off.
    const on=mould.getByRole('checkbox',{name:/Vor Schimmel warnen/}),move=valve.getByRole('checkbox',{name:/Ventile einmal pro Woche/})
    assert.ok(!await on.isChecked()&&!await move.isChecked())
    await on.check();await mould.getByRole('checkbox',{name:'Bad'}).check();await mould.getByRole('button',{name:'Speichern'}).click()
    assert.deepEqual((await last()).settings,{mould_warning:true,mould_building:'normal',mould_rooms:['bad']})
    await on.uncheck();await mould.getByRole('checkbox',{name:'Bad'}).uncheck();await mould.getByRole('button',{name:'Speichern'}).click()
    assert.deepEqual((await last()).settings,{mould_warning:false,mould_building:'normal',mould_rooms:[]})
    await mould.locator('select[data-care-humidity=bad]').selectOption('sensor.bad_feuchte')
    assert.deepEqual(await last(),{type:'heating_captain/save_room_options',area_id:'bad',humidity_entity:'sensor.bad_feuchte'})
    await move.check();await valve.getByRole('checkbox',{name:'Wohnzimmer'}).check()
    const minutes=valve.locator('[data-set-num=valve_protect_minutes]'),before=await page.evaluate(()=>calls.length)
    await minutes.fill('99');await valve.getByRole('button',{name:'Speichern'}).click()
    assert.equal(await page.evaluate(()=>calls.length),before,'an impossible duration is not sent')
    await minutes.fill('12');await valve.getByRole('button',{name:'Speichern'}).click()
    assert.deepEqual((await last()).settings,{valve_protect:true,valve_protect_minutes:12,valve_protect_from:5,valve_protect_to:9,valve_protect_day:'sat',valve_protect_time:'11:00',valve_protect_thermostats:['climate.wohnen']})
    await valve.getByText(/selbst einmal pro Woche/).waitFor()
    const test=valve.getByRole('button',{name:'Jetzt testen'})
    assert.deepEqual([await test.nth(0).isDisabled(),await test.nth(2).isDisabled()],[false,true])
    await test.nth(1).click();assert.equal((await last()).entity_id,'climate.wohnen')
    // Backup: save, look, load, undo
    const [file]=await Promise.all([page.waitForEvent('download'),backup.getByRole('button',{name:'Sicherung speichern'}).click()])
    assert.equal(file.suggestedFilename(),'heating-captain-2026-12-25.json')
    const pick=text=>backup.locator('[data-care-file]').setInputFiles({name:'s.json',mimeType:'application/json',buffer:Buffer.from(text)})
    await pick('kein json');await page.waitForFunction(()=>/keine Sicherung/.test(window.toast))
    await page.evaluate(()=>{fail='backup_version'});await pick('{}');await page.waitForFunction(()=>/neueren Version/.test(window.toast));await page.evaluate(()=>{fail=null})
    assert.equal(await backup.locator('[data-care-preview]').count(),0)
    await pick('{"a":1}');await backup.getByText('Das steht in der Sicherung').waitFor()
    assert.match(await backup.innerText(),/<i>Urlaub[\s\S]*<i>Alt/)
    assert.ok(!await page.evaluate(()=>calls.some(c=>c.type.endsWith('/import_backup'))),'looking at a file changes nothing')
    // What a warning looks like, everywhere it is shown
    await page.evaluate(()=>{Object.assign(snap.settings,{mould_warning:true});snap.rooms.bad.mould={temp:17,humidity:71,wall:10.1,settled:true,value:88,level:'high',alert:true,tips:['air','warmer']}
      snap.rooms.wohnen.mould={temp:21,humidity:55,wall:14,settled:false,value:74,level:'watch',alert:false,tips:['air']};panel._setSnap(structuredClone(snap))})
    await mould.getByText('an der Außenwand etwa 88 %').waitFor();await mould.getByText(/Lüfte 5 bis 10 Minuten/).waitFor()
    for(const width of [320,390,768,1024,1440])for(const theme of ['anthracite','ha']){
      await page.setViewportSize({width,height:900});await page.evaluate(t=>{snap.settings.theme=t;panel._setSnap(structuredClone(snap))},theme);await page.waitForTimeout(60)
      for(const c of [mould,valve,backup])assert.ok(await c.evaluate(el=>el.scrollWidth<=el.clientWidth+1),theme+' '+width)
      // Room name, state and sensor must not cover each other.
      assert.ok(await mould.evaluate(el=>[...el.querySelectorAll('.srow')].every(r=>{const x=[...r.children].map(c=>c.matches('label.check')?c.querySelector('b'):c).map(c=>c.getBoundingClientRect())
        return x.every((p,i)=>x.slice(i+1).every(q=>p.right<=q.left+1||q.right<=p.left+1||p.bottom<=q.top+1||q.bottom<=p.top+1))})),'overlap '+theme+' '+width)
      if([390,1024].includes(width)&&process.env.SHOT)for(const [n,c] of [['mould',mould],['valve',valve],['backup',backup]])await c.screenshot({path:`${process.env.SHOT}/${n}-${theme}-${width}.png`})
    }
    await backup.getByRole('button',{name:'Jetzt einlesen'}).click()
    await backup.getByRole('button',{name:/rückgängig/}).click()
    assert.deepEqual(await page.evaluate(()=>calls.slice(-2).map(c=>c.type.split('/')[1])),['import_backup','undo_import'])
    for(const [tab,text] of [['messages',/Schimmelgefahr in Bad <b>\. Lüfte/],['analysis',/Schimmel: Schimmelgefahr/]]){
      await page.evaluate(t=>{panel._tab=t;panel._render()},tab);await page.getByText(text).first().waitFor();await shot(tab)
    }
    assert.equal(await page.getByText(/in Wohnzimmer/).count(),0,'no warning while still measuring')
    await page.evaluate(()=>{panel._tab='rooms';panel._room='bad';panel._render()});await page.getByText('Schimmelgefahr').first().waitFor();await shot('room')
    // No German left in the other languages
    for(const lang of ['en','fr']){
      await page.evaluate(l=>{lang=l;panel.hass=hass();panel._tab='settings';panel._stab='care';panel._backup={file:{},info:{profiles:[],thermostats:[],zones:1,rules:1,missing:['x'],missing_rooms:['y']}};panel._render()},lang)
      const text=await page.evaluate(()=>[...panel.shadowRoot.querySelectorAll('.card')].map(c=>c.innerText).join(' '))
      assert.doesNotMatch(text,/\b(und|der|die|das|nicht|wird|Räume|Speichern|Raum)\b/,lang)
      await shot(lang)
    }
    assert.deepEqual(errors,[])
    console.log('Protection and backup page of Heating Captain passed')
  }finally{await b.close()}
})().catch(e=>{console.error(e);process.exit(1)})
