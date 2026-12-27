// The installer window logic. All the work (unpacking, shortcuts, registry) is in Rust (src-tauri/src/main.rs), here only steps,
// language and showing progress. Text goes to textContent, not innerHTML: the folder path comes from the user.
const { invoke } = window.__TAURI__.core
const { listen } = window.__TAURI__.event
const окно = window.__TAURI__.window.getCurrentWindow()

const СЛОВА = {
  en: {
    heroLine: 'Separate profiles. Local storage. No mandatory sync.',
    welcomeTitle: 'Install Silas', updateTitle: 'Update Silas', updateWhere: 'Update the installed copy', updatingTitle: 'Updating Silas', updatedTitle: 'Silas is updated', welcomeLead: 'Private anti-detect browser. Separate cookies, fingerprint settings and an optional proxy for each profile.',
    f1: 'Unlimited free profiles', f2: 'Profile data stored locally', f3: 'Open source, MIT license',
    whereTitle: 'Where to install', continue: 'Continue', back: 'Back', update: 'Update', uninstall: 'Uninstall', installedAt: (p) => `Silas is installed in ${p}`,
    uninstallTitle: 'Uninstall Silas', uninstallLead: 'This removes the program and its shortcuts. Your profiles, cookies and passwords stay in your user folder unless you tick the box below.',
    wipeData: 'Also delete my data (profiles, cookies, passwords)', wipeWarn: 'This erases every profile and everything saved in them. It cannot be undone.', uninstallDo: 'Uninstall',
    removedTitle: 'Silas was removed', removedLead: 'The program and shortcuts are gone. Thank you for trying it.', errUninstall: (т) => `Could not uninstall: ${т}. Close Silas if it is running and try again.`, install: 'Install', folder: 'Install folder', desktop: 'Desktop shortcut', startmenu: 'Start menu shortcut',
    installingTitle: 'Installing', installingLead: 'Copying files. This takes a moment.',
    doneTitle: 'Silas is ready', doneLead: 'Your profiles and data stay in your user folder and are never touched by setup.', finish: 'Close', launch: 'Launch Silas',
    space: (мб) => `Needs about ${мб} MB. No administrator rights required.`,
    errDir: 'Choose a folder first.', errGeneric: (т) => `Could not install: ${т}. Close Silas if it is running and try again.`,
  },
  ru: {
    heroLine: 'Отдельные профили. Локальное хранение. Без обязательной синхронизации.',
    welcomeTitle: 'Установка Silas', updateTitle: 'Обновление Silas', updateWhere: 'Обновить установленный Silas', updatingTitle: 'Обновление Silas', updatedTitle: 'Silas обновлён', welcomeLead: 'Приватный антидетект-браузер. У каждого профиля свои куки, настройки отпечатка и при необходимости прокси.',
    f1: 'Безлимит профилей бесплатно', f2: 'Данные профилей хранятся локально', f3: 'Открытый код, лицензия MIT',
    whereTitle: 'Куда установить', continue: 'Продолжить', back: 'Назад', update: 'Обновить', uninstall: 'Удалить', installedAt: (p) => `Silas уже установлен в ${p}`,
    uninstallTitle: 'Удалить Silas', uninstallLead: 'Будут удалены программа и ярлыки. Профили, куки и пароли останутся в твоей папке пользователя, если не поставить галочку ниже.',
    wipeData: 'Удалить и мои данные (профили, куки, пароли)', wipeWarn: 'Это сотрёт все профили и всё, что в них сохранено. Отменить нельзя.', uninstallDo: 'Удалить',
    removedTitle: 'Silas удалён', removedLead: 'Программа и ярлыки удалены. Спасибо, что попробовал.', errUninstall: (т) => `Не удалось удалить: ${т}. Закрой Silas, если он запущен, и попробуй снова.`, install: 'Установить', folder: 'Папка установки', desktop: 'Ярлык на рабочем столе', startmenu: 'Ярлык в меню «Пуск»',
    installingTitle: 'Установка', installingLead: 'Копируем файлы. Это займёт немного времени.',
    doneTitle: 'Silas установлен', doneLead: 'Профили и данные лежат в твоей пользовательской папке, установщик их не трогает.', finish: 'Закрыть', launch: 'Запустить Silas',
    space: (мб) => `Потребуется около ${мб} МБ. Права администратора не нужны.`,
    errDir: 'Сначала выбери папку.', errGeneric: (т) => `Не удалось установить: ${т}. Закрой Silas, если он запущен, и попробуй снова.`,
  },
}
let язык = 'en' // English by default; the EN/RU switch is on the first screen
let шаг = 0, мб = 0, exe = '', installedDir = ''
const $ = (id) => document.getElementById(id)

function перевести() {
  const с = СЛОВА[язык]
  document.documentElement.lang = язык
  document.querySelectorAll('[data-i]').forEach((э) => { э.textContent = с[э.dataset.i] })
  document.querySelectorAll('#lang button').forEach((б) => б.classList.toggle('on', б.dataset.l === язык))
  $('space').textContent = мб ? с.space(мб) : ''
  if (!$('installed').hidden && $('dir').value) $('installed').textContent = с.installedAt($('dir').value)
}
function показать(н) {
  шаг = н
  // IDs are the route contract; DOM order is not the wizard order.
  document.querySelectorAll('.step').forEach((э) => э.classList.toggle('on', э.id === `s${н}`))
  $('dots').hidden = н >= 4
  document.querySelectorAll('#dots i').forEach((э, i) => э.classList.toggle('on', i === н))
}

document.querySelectorAll('#lang button').forEach((б) => (б.onclick = () => { язык = б.dataset.l; перевести() }))
$('min').onclick = () => окно.minimize()
$('close').onclick = () => окно.close()
$('go0').onclick = () => { if (шаг === 0) показать(1) }
$('back1').onclick = () => показать(0)
$('exit').onclick = () => окно.close()
$('exit2').onclick = () => окно.close()
$('un0').onclick = () => { if (шаг !== 0 || !installedDir) return; $('wipe').checked = false; $('wipeWarn').hidden = true; $('uerr').hidden = true; показать(4) }
$('back4').onclick = () => показать(0)
$('wipe').onchange = () => { $('wipeWarn').hidden = !$('wipe').checked }
$('go4').onclick = async () => {
  if (шаг !== 4 || !installedDir || $('go4').disabled) return
  const ош = $('uerr'); ош.hidden = true; $('go4').disabled = true; $('back4').disabled = true
  try { await invoke('uninstall', { removeData: $('wipe').checked }); показать(5) } catch (e) { ош.textContent = СЛОВА[язык].errUninstall(String(e)); ош.hidden = false }
  finally { $('go4').disabled = false; $('back4').disabled = false }
}
$('run').onclick = async () => { try { await invoke('launch', { exe }) } catch { /* we will close the window in any case */ } окно.close() }

$('go1').onclick = async () => {
  if (шаг !== 1) return
  const dir = installedDir || $('dir').value.trim(), ош = $('err')
  ош.hidden = true
  if (!dir) { ош.textContent = СЛОВА[язык].errDir; ош.hidden = false; return }
  показать(2)
  try {
    exe = await invoke('install', { opts: { dir, desktop: $('desk').checked, startmenu: $('menu').checked } })
    $('bar').style.width = '100%'; $('pct').textContent = '100%'
    setTimeout(() => показать(3), 500)
  } catch (e) {
    показать(1); ош.textContent = СЛОВА[язык].errGeneric(String(e)); ош.hidden = false
  }
}
listen('progress', ({ payload: п }) => {
  const проц = Math.min(99, Math.round((п.done / п.total) * 100))
  $('bar').style.width = проц + '%'; $('pct').textContent = проц + '%'; $('file').textContent = п.file
})

;(async () => {
  $('dir').value = await invoke('default_dir')
  // Already installed? Then the first screen offers Update (the same installation, over the top) and Uninstall.
  installedDir = await invoke('installed_dir') || ''
  if (installedDir) {
    $('dir').value = installedDir; $('dir').readOnly = true
    $('installed').hidden = false; $('un0').hidden = false
    $('go0').dataset.i = 'update'; $('go1').dataset.i = 'update'
    document.querySelector('#s0 h1').dataset.i = 'updateTitle'
    document.querySelector('#s1 h1').dataset.i = 'updateWhere'
    document.querySelector('#s2 h1').dataset.i = 'updatingTitle'
    document.querySelector('#s3 h1').dataset.i = 'updatedTitle'
  }
  мб = Math.round((await invoke('payload_size')) / 1048576)
  перевести(); показать(0)
})()
