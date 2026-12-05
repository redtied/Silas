// The AI agent panel. Only the interface here: the key goes to main once and never comes back, the whole loop (page snapshot,
// model call, clicks) lives in main/agent.ts. The log text only via textContent: it comes from the model and from pages.
(function () {
  const bridge = window.silasStart
  const root = document.getElementById('agent')
  const S = { key: null, running: false, model: 'claude-sonnet-5-5' }
  const ee = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n }
  const CLEAR = { 'no-key': 'agent.errNoKey', 'no-page': 'agent.errNoPage', 'max-steps': 'agent.errMaxSteps', stopped: 'agent.stopped' }

  // Ready settings of OpenAI-compatible servers: you can start free with Gemini (a key from Google AI Studio) or a local Ollama
  const PRESETS = [
    ['gemini', 'Gemini (' + tr('agent.free') + ')', 'https://generativelanguage.googleapis.com/v1beta/openai', 'gemini-2.5-flash'],
    ['openrouter', 'OpenRouter', 'https://openrouter.ai/api/v1', 'meta-llama/llama-3.3-70b-instruct:free'],
    ['groq', 'Groq', 'https://api.groq.com/openai/v1', 'llama-3.3-70b-versatile'],
    ['ollama', 'Ollama (' + tr('agent.local') + ')', 'http://127.0.0.1:11434/v1', 'qwen2.5:7b'],
    ['own', tr('agent.custom'), '', ''],
  ]

  function keyScreen(mode) {
    mode = mode || 'anthropic'
    root.replaceChildren()
    const tabList = ee('div', 'a-row')
    for (const [kk, nameText] of [['anthropic', 'Anthropic'], ['openai', tr('agent.geminiOthersOpenaiCompatible')]]) {
      const bb = ee('button', 'a-button' + (kk === mode ? '' : ' second'), nameText); bb.type = 'button'; bb.onclick = () => keyScreen(kk); tabList.append(bb)
    }
    const errVal = ee('div', 'a-hint', '')
    const save = ee('button', 'a-button', tr('agent.keySave')); save.type = 'button'
    const floor = (tooltip, type) => { const pp = ee('input', 'a-field'); pp.type = type || 'text'; pp.placeholder = tooltip; pp.autocomplete = 'off'; pp.spellcheck = false; return pp }
    root.append(ee('h3', 'a-h', tr('agent.title')), ee('p', 'a-p', tr('agent.keyIntro')), tabList)
    if (mode === 'anthropic') {
      const pp = floor('sk-ant-…', 'password')
      save.onclick = async () => {
        save.disabled = true
        const rr = await bridge.agentKey('set', pp.value); pp.value = ''
        if (rr.ok) { S.key = true; taskScreen(); return }
        errVal.textContent = tr(rr.error === 'safe' ? 'agent.errSafe' : 'agent.errKey'); save.disabled = false
      }
      root.append(pp, save, errVal, ee('p', 'a-hint', tr('agent.keyNote')))
    } else {
      const choice = ee('select', 'a-field'); for (const [v, nameText] of PRESETS) { const oo = ee('option', '', nameText); oo.value = v; choice.append(oo) }
      const address = floor('https://…/v1'), model = floor(tr('agent.modelPh')), key = floor(tr('agent.keyOptional'), 'password')
      const applyIt = () => { const pp = PRESETS.find((x) => x[0] === choice.value); address.value = pp[2]; model.value = pp[3] }
      choice.onchange = applyIt; applyIt()
      save.onclick = async () => {
        save.disabled = true
        const rr = await bridge.agentKey('configure', { address: address.value, model: model.value, key: key.value }); key.value = ''
        if (rr.ok) { S.key = true; taskScreen(); return }
        errVal.textContent = tr(rr.error === 'safe' ? 'agent.errSafe' : rr.error === 'https' ? 'agent.errHttps' : 'agent.errOpenai'); save.disabled = false
      }
      root.append(choice, address, model, key, save, errVal, ee('p', 'a-hint', tr('agent.openaiNote')))
    }
  }

  function taskScreen() {
    root.replaceChildren()
    const zz = ee('textarea', 'a-task'); zz.placeholder = tr('agent.taskPh'); zz.maxLength = 2000
    const launch2 = ee('button', 'a-button', tr('agent.run')); launch2.type = 'button'
    const stopFn = ee('button', 'a-button second', tr('agent.stop')); stopFn.type = 'button'; stopFn.hidden = true
    const model = ee('select', 'a-field'); model.style.width = 'auto'
    for (const [v, nameText] of [['claude-sonnet-5-5', 'Sonnet'], ['claude-haiku-5-5', 'Haiku (' + tr('agent.cheaper') + ')']]) { const o = ee('option', '', nameText); o.value = v; model.append(o) }
    model.value = S.model
    model.onchange = () => { S.model = model.value; bridge.setSettings?.({ agentModel: model.value }) }
    // An OpenAI-compatible server has the model entered in settings, no Sonnet/Haiku choice is needed: we show what we work with
    const byWhom = ee('span', 'a-hint', S.provider === 'openai' ? (S.serverModel || '') : '')
    if (S.provider === 'openai') model.hidden = true
    const screenshot = ee('label', 'a-hint'); const check = ee('input'); check.type = 'checkbox'; check.checked = S.screenshotFlag !== false
    check.onchange = () => { S.screenshotFlag = check.checked; bridge.setSettings?.({ agentScreenshot: check.checked }) }
    screenshot.append(check, ' ' + tr('agent.screenshot')); screenshot.title = tr('agent.screenshotHint')
    const remove = ee('button', 'a-button second', tr('agent.removeKey')); remove.type = 'button'
    remove.onclick = async () => { await bridge.agentKey('remove'); S.key = false; keyScreen() }
    const journal = ee('div', 'a-log')
    const placeSpot = ee('div'); placeSpot.style.display = 'contents'
    launch2.onclick = () => { const tt = zz.value.trim(); if (!tt || S.running) return; journal.replaceChildren(); bridge.agentStart(tt) }
    stopFn.onclick = () => bridge.agentStop()
    zz.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); launch2.click() } })
    root.append(ee('h3', 'a-h', tr('agent.title')), ee('p', 'a-hint', tr('agent.taskHint')), zz, ee('div', 'a-row'), journal, placeSpot)
    root.children[3].append(launch2, stopFn, model, byWhom, remove)
    root.children[3].after(screenshot)
    root.dataset.mode = 'task'
    S.launch2 = launch2; S.stopFn = stopFn; S.journal = journal; S.placeSpot = placeSpot
  }

  const record = (kind, text) => { if (!S.journal) return; const nn = ee('div', 'a-zap ' + kind, text); S.journal.append(nn); S.journal.scrollTop = S.journal.scrollHeight }

  bridge.onAgent((ss) => {
    if (!S.journal) return
    if (ss.t === 'start') { S.running = true; S.launch2.hidden = true; S.stopFn.hidden = false }
    else if (ss.t === 'end') { S.running = false; S.launch2.hidden = false; S.stopFn.hidden = true; S.placeSpot.replaceChildren() }
    else if (ss.t === 'log') {
      const key = CLEAR[ss.text]
      record(ss.kind, key ? tr(key) : ss.text)
    } else if (ss.t === 'confirm' || ss.t === 'ask') {
      const kk = ee('div', 'a-card'); kk.append(ee('div', '', ss.t === 'confirm' ? tr('agent.confirm') + ' ' + ss.text : ss.text))
      if (ss.t === 'confirm') {
        const yes = ee('button', 'a-button', tr('agent.allow')), no = ee('button', 'a-button second', tr('agent.deny')); yes.type = no.type = 'button'
        yes.onclick = () => { bridge.agentReply(ss.id, true); kk.remove() }; no.onclick = () => { bridge.agentReply(ss.id, false); kk.remove() }
        const rr = ee('div', 'a-row'); rr.append(yes, no); kk.append(rr)
      } else {
        const pp = ee('input', 'a-field'); pp.placeholder = tr('agent.answerPh'); const oo = ee('button', 'a-button', tr('agent.send')); oo.type = 'button'
        const submit = () => { bridge.agentReply(ss.id, pp.value); kk.remove() }
        oo.onclick = submit; pp.addEventListener('keydown', (e) => { if (e.key === 'Enter') submit() })
        kk.append(pp, oo)
      }
      S.placeSpot.append(kk)
    }
  })

  bridge.agentKey('present').then((rr) => { S.key = !!rr.ok; S.provider = rr.provider; S.serverModel = rr.model; if (S.key) taskScreen(); else keyScreen() })
})()
