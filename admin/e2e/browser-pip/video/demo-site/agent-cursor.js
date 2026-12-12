// The agent's pointer, drawn into the demo pages so a watcher can see where it
// acts. The recorder moves it before every click and keystroke
// (`window.__agentMove(x, y)`), the way T3 Code and Kelpie show an agent's
// cursor over the page it is driving.
(() => {
  const cursor = document.createElement('div')
  cursor.setAttribute('aria-hidden', 'true')
  cursor.innerHTML = '<svg width="26" height="30" viewBox="0 0 26 30"><path d="M3 2 L3 24 L9 18.5 L13 27 L17 25.2 L13 16.8 L21 16.8 Z" fill="#7c3aed" stroke="#fff" stroke-width="2" stroke-linejoin="round"/></svg><span>Ada</span>'
  Object.assign(cursor.style, {
    left: '0px', pointerEvents: 'none', position: 'fixed', top: '0px', transform: 'translate(640px, 420px)',
    transition: 'transform 650ms cubic-bezier(0.22, 1, 0.36, 1)', zIndex: '2147483647',
  })
  const label = cursor.querySelector('span')
  Object.assign(label.style, {
    background: '#7c3aed', borderRadius: '999px', color: '#fff', font: '600 12px/1 -apple-system, Segoe UI, sans-serif',
    left: '20px', padding: '5px 9px', position: 'absolute', top: '24px', whiteSpace: 'nowrap',
  })
  const attach = () => document.body.append(cursor)
  if (document.body) attach()
  else document.addEventListener('DOMContentLoaded', attach)
  window.__agentMove = (x, y) => {
    cursor.style.transform = `translate(${x}px, ${y}px)`
  }
  window.__agentHide = (hidden) => {
    cursor.style.opacity = hidden ? '0' : '1'
  }
})()
