// House mode page and room activity in the rule editor, in the real panel. NODE_PATH has to contain Playwright.
const {chromium}=require('playwright')
const assert=require('node:assert/strict')
const {join}=require('node:path')
const root=join(__dirname,'../custom_components/heating_captain/frontend')
const modes=[['home','a'],['away','b'],['vacation_home','c'],['vacation_away','c'],['guests','a'],['homeoffice','a']]
const follow=(home,away,vacation)=>({on:false,map:{},last:null,chosen:{mode:'mode_1',name:'<b>Putztag</b>',base:'away',since:'2026-12-01T10:00:00+00:00'},
  modes:[...modes.map(([id,k])=>({id,name:null,base:id,default:{a:home,b:away,c:vacation}[k]})),{id:'mode_1',name:'<b>Putztag</b>',base:'away',default:away}]})
;(async()=>{
  const b=await chromium.launch({executablePath:process.env.CHROME_PATH})
  try{
    const page=await b.newPage({viewport:{width:1100,height:900}}),errors=[]
    page.setDefaultTimeout(4000);page.on('pageerror',e=>errors.push(e.message))
    await page.route('**/*',r=>{const file=/\/f\/([a-z-]+\.js)/.exec(r.request().url())?.[1]
      return file?r.fulfill({contentType:'text/javascript',path:join(root,file)}):r.fulfill({contentType:'text/html',body:'<!doctype html><style>body{margin:0}</style>'})})
    await page.goto('http://panel.test/')
    await page.evaluate(async state=>{
      await import('/f/heating-captain-panel.js?v=test')
      window.calls=[];window.lang='de'
      const snap=window.snap={version:'test',global_mode:'auto',active_profile:'komfort',profiles:[{id:'komfort',name:'Komfort'},{id:'homeoffice',name:'Homeoffice'},{id:'urlaub',name:'Urlaub <i>'}],
        connections:[],connect_report:{},connect_network:[],connect_deviations:[],connect_follow:state,connect_analysis:[],settings:{captain_connect:true,presets:{}},areas:[{area_id:'wohnen',name:'Wohnzimmer'}],
        rooms:{wohnen:{mode:'auto'},_none:{mode:'auto'}},thermostats:[],zones:[],floors:[],season:'heat',outdoor_temperature:null,presence:{},override:null,rules:[],events:[],images:{},role:'admin',users:[],now:new Date().toISOString()}
      const p=window.panel=document.createElement('heating-captain-panel')
      document.body.append(p)
      window.hass=()=>({language:window.lang,locale:{language:window.lang},user:{id:'u',is_admin:true},states:{},areas:{},entities:{},devices:{},floors:{},themes:{},config:{},services:{},connection:{subscribeMessage:async()=>()=>{}},
        callWS:async msg=>{window.calls.push(structuredClone(msg));if(msg.type.endsWith('/connect_follow'))Object.assign(snap.connect_follow,{on:msg.on,map:msg.map});return structuredClone(snap)}})
      p.hass=hass()
    },follow('profile:komfort','preset:away','profile:urlaub'))
    await page.waitForFunction(()=>panel._snap)
    await page.evaluate(()=>{panel._tab='settings';panel._stab='connect';panel._render()})
    const box=page.locator('section',{has:page.locator('.cc-follow')}),save=page.locator('[data-follow-save]')
    await box.waitFor()
    assert.equal(await box.getByRole('checkbox').isChecked(),false,'off at first')
    await box.locator('summary').click()
    assert.equal(await box.locator('select[data-follow=home] option').first().innerText(),'Vorschlag: Profil Komfort')
    assert.equal(await box.locator('select[data-follow=vacation_away] option').first().innerText(),'Vorschlag: Profil Urlaub <i>')
    const away=await box.locator('select[data-follow=away] option').allInnerTexts()
    assert.match(away[0],/^Vorschlag: Alle Räume /)
    assert.ok(away.includes('Profil Homeoffice')&&away.includes('Nichts ändern'),away.join())
    if(process.env.SHOT)await page.screenshot({path:process.env.SHOT+'/follow-heating.png',fullPage:true})
    await box.getByRole('checkbox').check()
    await box.locator('select[data-follow=mode_1]').selectOption('profile:homeoffice')
    // A new state from the server must not drop what is being entered.
    await page.evaluate(()=>panel._setSnap(structuredClone(snap)))
    assert.ok(await box.getByRole('checkbox').isChecked())
    await save.click()
    await page.waitForFunction(()=>snap.connect_follow.on)
    assert.deepEqual(await page.evaluate(()=>calls.filter(c=>c.type.endsWith('connect_follow'))),[{type:'heating_captain/connect_follow',on:true,map:{mode_1:'profile:homeoffice'}}])
    await box.locator('details[open]').waitFor()
    for(const width of [320,390,1024,1440]){
      await page.setViewportSize({width,height:840});await page.waitForTimeout(50)
      assert.ok(await box.evaluate(el=>el.scrollWidth<=el.clientWidth+1),'width '+width)
    }
    // A change by hand, and a plugin that cannot be asked
    for(const [state,text] of [[{differs:true,asks:true},/Steht gerade anders als der Hausmodus/],[{differs:false,asks:false},/gibt seinen eigenen Modus nicht frei/]]){
      await page.evaluate(s=>{Object.assign(snap.connect_follow,s);panel._setSnap(structuredClone(snap))},state)
      await box.getByText(text).waitFor()
    }
    // Sharing off: visible, but not usable
    await page.evaluate(()=>{snap.settings.captain_connect=false;panel._setSnap(structuredClone(snap))})
    assert.ok(await save.isDisabled()&&await box.getByRole('checkbox').isDisabled())
    // The banner names the source of the setting
    await page.evaluate(()=>{snap.override={preset:'away',source:'Hausmodus',until:null};panel._setSnap(structuredClone(snap));document.body.dataset.banner=panel._overrideBanner()})
    assert.match(await page.evaluate(()=>document.body.dataset.banner),/durch den Hausmodus/)
    // Room activity in the rules, in three languages
    for(const [lang,words] of [['de',['Raumaktivität aus Light Captain','Fernsehen','Keine Aktivität']],['en',['Room activity from Light Captain','Watching TV','No activity']],['fr',['Activité de la pièce selon Light Captain','Télévision','Aucune activité']]]){
      await page.evaluate(lang=>{window.lang=lang;snap.override=null;snap.rules=[{id:'r1',name:'TV',enabled:true,trigger:{type:'room_activity',area_id:'wohnen',activity:'tv'},conditions:[{type:'room_activity',area_id:'wohnen',activity:'none'}],actions:[{type:'room_boost',area_id:'wohnen',minutes:60,temp:22}]}]
        panel.hass=hass();panel._stab='automations';panel._setSnap(structuredClone(snap));panel._render()},lang)
      await page.locator('[data-rule-edit]').first().click()
      const shown=await page.evaluate(()=>panel.shadowRoot.querySelector('main,.page,body')?.innerText||panel.shadowRoot.textContent)
      const options=await page.evaluate(()=>[...panel.shadowRoot.querySelectorAll('select option')].map(o=>o.textContent.trim()))
      for(const w of words)assert.ok(options.includes(w)||shown.includes(w),lang+' '+w+' | '+options.join(', '))
      if(process.env.SHOT)await page.screenshot({path:process.env.SHOT+'/rule-'+lang+'.png'})
      await page.evaluate(()=>{panel._ruleEdit=null})
    }
    assert.deepEqual(errors,[])
    console.log('House mode page and room activity of Heating Captain passed')
  }finally{await b.close()}
})().catch(e=>{console.error(e);process.exit(1)})
