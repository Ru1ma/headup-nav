// Keep VERSION in step with app.json (test/app-info.test.ts checks it).
export const APP_NAME = 'HeadUp Nav'
export const VERSION = '0.1.1'
/** Public project page. Routing services use it to identify and contact the client. */
export const CONTACT_URL = 'https://github.com/Ru1ma/headup-nav'
export const CLIENT_ID = 'headup-nav'
export const USER_AGENT = APP_NAME.replace(' ', '') + '/' + VERSION + ' (+' + CONTACT_URL + ')'

export const diag: Record<string, string> = {}

/** Rejects when the time runs out, whether or not the underlying promise reacts to abort. */
export function withTimeout<T>(p: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => {
      const message = `Timeout ${ms / 1000}s (${label})`
      diag['Timeout ' + label] = message
      reject(new Error(message))
    }, ms)
    p.then(v => { clearTimeout(t); resolve(v) }, e => { clearTimeout(t); reject(e) })
  })
}
