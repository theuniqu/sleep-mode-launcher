// Мост между общим интерфейсом и Rust: повторяет window.api из preload Electron, поэтому сам интерфейс не меняется.
(() => {
  if (window !== window.top) return
  const tauri = window.__TAURI_INTERNALS__
  const invoke = (cmd, args) => tauri.invoke(cmd, args)
  const listeners = new Map()
  const paths = new Map()

  window.api = Object.freeze({
    call: (channel, ...args) => invoke('call', { channel, args }).catch(e => { throw new Error(String(e)) }),
    pathFor: f => paths.get(f.name) ?? '',
    on: (event, cb) => {
      if (!listeners.has(event)) listeners.set(event, new Set())
      listeners.get(event).add(cb)
      return () => listeners.get(event).delete(cb)
    }
  })
  const internal = Object.freeze({
    emit: (event, payload) => { for (const cb of listeners.get(event) ?? []) { try { cb(payload) } catch (e) { console.error(e) } } },
    // Окно Windows отдаёт перетащенные файлы системе, а не странице: повторяем обычные события браузера
    drag: (type, files) => {
      if (type === 'dragenter') { paths.clear(); for (const p of files) paths.set(p.split(/[\\/]/).pop(), p) }
      const dataTransfer = new DataTransfer()
      for (const name of paths.keys()) dataTransfer.items.add(new File([], name))
      window.dispatchEvent(new DragEvent(type, { dataTransfer, bubbles: true, cancelable: true }))
    },
    maximized: on => document.documentElement.classList.toggle('sml-max', on)
  })
  Object.defineProperty(window, '__sml', { value: internal })

  // ссылки открываются в браузере, а не в окне лаунчера
  const external = url => { window.api.call('link:open', String(url)); return null }
  window.open = external
  addEventListener('click', e => { const a = e.target.closest?.('a[href^="http"]'); if (a) { e.preventDefault(); external(a.href) } }, true)
  // меню браузера («Обновить», «Сохранить как») в приложении лишнее; в полях ввода оно нужно для вставки
  addEventListener('contextmenu', e => { if (!e.target.closest?.('input, textarea')) e.preventDefault() })

  // перетаскивание окна за те же области, что размечены в стилях для Electron
  const draggable = el => {
    for (; el && el !== document.documentElement; el = el.parentElement) {
      if (el.matches('button, a, input, select, textarea, [role="button"]')) return false
      const v = getComputedStyle(el).getPropertyValue('-webkit-app-region') || getComputedStyle(el).getPropertyValue('app-region')
      if (v === 'no-drag') return false
      if (v === 'drag') return true
    }
    return false
  }
  addEventListener('mousedown', e => { if (e.button === 0 && draggable(e.target)) invoke('win', { action: e.detail === 2 ? 'maximize' : 'drag' }) })

  // кнопки окна: рамки Windows нет, как и в версии на Electron
  const icon = d => `<svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" aria-hidden="true">${d}</svg>`
  const buttons = [
    ['minimize', 'Свернуть', icon('<path d="M0 5.5h10"/>')],
    ['maximize', 'Развернуть', icon('<path class="one" d="M.5.5h9v9h-9z"/><path class="two" d="M.5 2.5h7v7h-7zM2.5 2.5v-2h7v7h-2"/>')],
    ['close', 'Закрыть', icon('<path d="M.5.5l9 9M9.5.5l-9 9"/>')]
  ]
  const mount = () => {
    const css = document.createElement('style')
    css.textContent = `
      .sml-win { position: fixed; top: 0; right: 0; height: 44px; display: flex; z-index: 2147483000; color: var(--text, currentColor); }
      .sml-win button { all: unset; box-sizing: border-box; width: 46px; height: 100%; display: grid; place-items: center; opacity: .8; transition: background .12s, opacity .12s; }
      .sml-win button:hover { background: rgba(127,127,127,.22); opacity: 1; }
      .sml-win button:active { background: rgba(127,127,127,.34); }
      .sml-win button:focus-visible { outline: 2px solid var(--accent, currentColor); outline-offset: -4px; opacity: 1; }
      .sml-win button.close:hover { background: #e81123; color: #fff; }
      .sml-win button svg { width: 10px; height: 10px; fill: none; stroke: currentColor; stroke-width: 1; }
      .sml-win .two, .sml-max .sml-win .one { display: none; }
      .sml-max .sml-win .two { display: inline; }`
    const bar = document.createElement('div')
    bar.className = 'sml-win'
    for (const [action, title, svg] of buttons) {
      const b = document.createElement('button')
      b.className = action; b.title = title; b.setAttribute('aria-label', title); b.innerHTML = svg
      b.onclick = () => invoke('win', { action })
      bar.append(b)
    }
    document.head.append(css); document.body.append(bar)
  }
  if (document.body) mount(); else addEventListener('DOMContentLoaded', mount)
})()
