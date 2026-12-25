// Development only (never in the packed build): drives the app from public/demo-command.json so
// scripts/capture.mjs can take simulator screenshots of fixed demo states.
import type { NavigationMode } from './navigation.ts'
import type { PlaceBook } from './places.ts'

type Gesture = 'click' | 'dbl' | 'up' | 'down'
interface HarnessHooks {
  demo(mode: NavigationMode): void
  skip(metres: number): void
  pause(paused: boolean): void
  redraw(): void
  home(): void
  gesture(g: Gesture): void
  panel(panel: 'guidance' | 'stops' | 'steps'): void
  setBook(book: PlaceBook): void
  flush(): Promise<unknown>
  onRide(): boolean
  alight(): boolean
  go(mode: NavigationMode): void
}
type Step = { op: 'demo'; mode: NavigationMode } | { op: 'skip'; metres: number } | { op: 'pause'; on: boolean } | { op: 'wait'; ms: number }
  | { op: 'gesture'; g: Gesture } | { op: 'panel'; panel: 'guidance' | 'stops' | 'steps' } | { op: 'home' } | { op: 'redraw' }
  | { op: 'book'; book: PlaceBook } | { op: 'capture'; name: string } | { op: 'webview'; name: string } | { op: 'until'; text: 'ride' | 'alight' } | { op: 'go'; mode: NavigationMode }

const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

export function startHarness(hooks: HarnessHooks) {
  let nonce = ''
  let running = false
  window.setInterval(async () => {
    if (running) return
    const command = await fetch('/demo-command.json', { cache: 'no-store' }).then(r => r.ok ? r.json() : null).catch(() => null)
    if (!command?.nonce || command.nonce === nonce) return
    nonce = command.nonce
    running = true
    try {
      for (const step of command.steps as Step[]) {
        if (step.op === 'demo') hooks.demo(step.mode)
        else if (step.op === 'go') hooks.go(step.mode)
        else if (step.op === 'skip') hooks.skip(step.metres)
        else if (step.op === 'pause') hooks.pause(step.on)
        else if (step.op === 'wait') await pause(step.ms)
        else if (step.op === 'gesture') hooks.gesture(step.g)
        else if (step.op === 'panel') hooks.panel(step.panel)
        else if (step.op === 'home') hooks.home()
        else if (step.op === 'redraw') hooks.redraw()
        else if (step.op === 'book') hooks.setBook(step.book)
        else if (step.op === 'until') {
          const deadline = Date.now() + 180_000
          while (!(step.text === 'alight' ? hooks.alight() : hooks.onRide()) && Date.now() < deadline) await pause(500)
        } else if (step.op === 'webview') {
          await pause(800)
          console.log('WEBVIEW ' + step.name)
          await pause(1500)
        } else if (step.op === 'capture') {
          await hooks.flush()
          await pause(1200)
          console.log('CAPTURE ' + step.name)
          await pause(1500)
        }
      }
      console.log('HARNESS_DONE ' + nonce)
    } finally { running = false }
  }, 500)
}
