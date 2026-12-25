import {
  waitForEvenAppBridge,
  CreateStartUpPageContainer,
  RebuildPageContainer,
  TextContainerProperty,
  TextContainerUpgrade,
  ImageContainerProperty,
  ImageRawDataUpdate,
  MenuContainerProperty,
  MenuItemProperty,
  OsEventTypeList,
  AppLocationAccuracy,
  type EvenAppBridge,
} from '@evenrealities/even_hub_sdk'
import { APP_NAME, VERSION, diag, withTimeout } from './app-info.ts'
import { NAV_MODES, navMetres, navTime, parseNavigationRequest, planNavigation,
  type GeoPoint, type NavigationFix, type NavigationLeg, type NavigationMode, type NavigationRequest } from './navigation.ts'
import { NavigationSession, isUsableNavigationFix, navigationFixTime, NAV_GPS_ACCURACY, type RerouteFeedback } from './navigation-session.ts'
import { NavigationBasemap, drawNavigationMap, drawNavigationMarker, mapScale, navigationMarkerPosition, pointAt, routeMapBearing } from './navigation-map.ts'
import { alightSoon, smoothSendMs, walkLeadMetres } from './navigation-assist.ts'
import { drawNavigationGuide, drawSpeedTile, drawTransitSummary, type TurnTile } from './navigation-hud.ts'
import { bearingDifference } from './walking-course.ts'
import { PhoneCompass } from './phone-compass.ts'
import { PhoneOrientationFeed, motionMagnitude, type HorizontalAxes, type OrientationRecovery } from './phone-orientation.ts'
import { destinations, emptyBook, normalizeBook, remember, toStop, type PlaceBook, type SavedPlace } from './places.ts'
import { DemoWalker, demoLegs, demoRequest } from './demo.ts'
import { mountPhone, type PhoneView } from './phone.ts'

// ============ State ============
type View = 'home' | 'navigation' | 'error'
let bridge: EvenAppBridge
let view: View = 'home'
let brightness = 4
let homeMode: NavigationMode = 'walk'
let homeSelection = 1 // first destination; row 0 is the mode switch
let book: PlaceBook = emptyBook()
let overlayAt: number | null = null
let overlayRevision = 0
const isHidden = () => overlayAt !== null
let phone: PhoneView | undefined

const logLines: string[] = []
function log(msg: string) {
  console.log('[headup]', msg)
  logLines.push(new Date().toLocaleTimeString('en-GB', { hour12: false }) + ' ' + msg)
  if (logLines.length > 30) logLines.shift()
  phone?.log(logLines.join('\n'))
}

// ============ Storage (bridge storage survives restarts; localStorage is only a copy) ============
async function store(key: string, value: unknown) {
  const json = JSON.stringify(value)
  try { localStorage.setItem('headup.' + key, json) } catch { /* optional copy */ }
  try { await withTimeout(bridge.setLocalStorage(key, json), 3000, 'Storage write') } catch (e) { diag['Storage'] = 'Write failed ' + key + ' ' + (e as Error).message }
}
async function load<T>(key: string): Promise<T | null> {
  try {
    const raw = (await withTimeout(bridge.getLocalStorage(key), 3000, 'Storage read')) || localStorage.getItem('headup.' + key)
    return raw ? JSON.parse(raw) as T : null
  } catch (e) { diag['Storage'] = 'Read failed ' + key + ' ' + (e as Error).message; return null }
}

// ============ Text helpers ============
const utf8Size = (s: string) => new TextEncoder().encode(s).length
const glassText = (s: string) => s.replace(/�/g, '').replace(/…/g, '...')
function clipUtf8(s: string, max: number): string {
  if (utf8Size(s) <= max) return s
  let out = '', used = 0
  for (const ch of s) {
    const bytes = utf8Size(ch)
    if (used + bytes > max - 3) break
    out += ch; used += bytes
  }
  return out + '...'
}
const measure = document.createElement('canvas').getContext('2d')!
function fitText(text: string, width: number) {
  measure.font = '21px sans-serif'
  const original = text
  while (text && measure.measureText(text + (text === original ? '' : '...')).width > width) text = text.slice(0, -1)
  return text ? (text === original ? text : text.replace(/\s+\S*$/, '') + '...') : ''
}
function padBetween(left: string, right: string, width: number) {
  measure.font = '21px sans-serif'
  const spaces = Math.max(1, Math.round((width - measure.measureText(left).width - measure.measureText(right).width) / measure.measureText(' ').width))
  return left + ' '.repeat(spaces) + right
}

// ============ Page validation (firmware limits; the simulator does not enforce them) ============
interface PageSpec { text: TextContainerProperty[]; image?: ImageContainerProperty[] }
function validatePage(s: PageSpec) {
  const images = s.image ?? [], all = [...s.text, ...images]
  const errors: string[] = []
  if (images.length > 4) errors.push(`image count ${images.length} > 4`)
  if (s.text.length > 8) errors.push(`text count ${s.text.length} > 8`)
  const captures = s.text.filter(c => c.isEventCapture === 1).length
  if (captures !== 1) errors.push(`isEventCapture count ${captures}, expected 1`)
  const ids = new Set<number>()
  for (const c of all) {
    const bytes = utf8Size(c.containerName ?? '')
    if (bytes < 1 || bytes > 15) errors.push(`${c.containerName}: name ${bytes} bytes`)
    if (!c.containerID || ids.has(c.containerID)) errors.push(`${c.containerName}: zero or duplicate id`)
    ids.add(c.containerID!)
  }
  for (const c of images) if (c.width! < 20 || c.width! > 288 || c.height! < 20 || c.height! > 144) errors.push(`${c.containerName}: image ${c.width}x${c.height}`)
  for (const c of s.text) {
    if (utf8Size(c.content ?? '') > 999) errors.push(`${c.containerName}: ${utf8Size(c.content ?? '')} bytes > 999`)
    if (!Number.isInteger(c.textColor) || c.textColor! < 0 || c.textColor! > 4) errors.push(`${c.containerName}: textColor ${c.textColor}`)
  }
  if (errors.length) {
    diag['Page validation'] = errors.join('; ')
    throw new Error('Page validation: ' + errors.join('; '))
  }
}

// ============ Render queue: one write at a time, latest job per key ============
const pendingRenders = new Map<string, { run: () => Promise<void>; done: () => void; promise: Promise<void> }>()
let rendering = false
let renderGeneration = 0
let drainGeneration = 0
let activeRender: { done: () => void } | undefined
const screenWrites = new Set<Promise<unknown>>()
function screenWrite<T>(generation: number, label: string, call: () => Promise<T>, ms = 3000): Promise<T> {
  const pending = withTimeout(Promise.resolve().then(() => {
    if (generation !== renderGeneration || isHidden()) throw new Error('Cancelled render: ' + label)
    return call()
  }), ms, label)
  screenWrites.add(pending)
  void pending.then(() => screenWrites.delete(pending), () => screenWrites.delete(pending))
  return pending
}
function dropRenders() {
  renderGeneration++; drainGeneration++; rendering = false
  activeRender?.done(); activeRender = undefined
  overlayRevision++
  for (const job of pendingRenders.values()) job.done()
  pendingRenders.clear()
}
function enqueue(fn: () => Promise<void>, key = 'page'): Promise<void> {
  const targetView = view, revision = overlayRevision
  if (isHidden()) return Promise.resolve()
  const previous = pendingRenders.get(key)
  let done!: () => void
  const promise = previous?.promise ?? new Promise<void>(resolve => { done = resolve })
  pendingRenders.set(key, {
    run: async () => { if (!isHidden() && revision === overlayRevision && view === targetView) await fn() },
    done: previous?.done ?? done, promise,
  })
  void drainRenders()
  return promise
}
async function drainRenders() {
  if (rendering) return
  rendering = true
  const drain = ++drainGeneration
  let watchdog = 0
  const arm = () => {
    clearTimeout(watchdog)
    watchdog = window.setTimeout(() => {
      if (drain !== drainGeneration) return
      diag['Render watchdog'] = 'Dropped a job stuck for 7.8 s'
      renderGeneration++; drainGeneration++; rendering = false
      activeRender?.done(); activeRender = undefined
      void drainRenders()
    }, 7800)
  }
  arm()
  try {
    while (pendingRenders.size && drain === drainGeneration) {
      const key = pendingRenders.has('navigation-arrow') ? 'navigation-arrow' : pendingRenders.keys().next().value!
      const job = pendingRenders.get(key)!
      pendingRenders.delete(key)
      activeRender = job
      arm()
      try { await job.run() } catch (e) { log('Render: ' + (e as Error).message) } finally { job.done() }
    }
  } finally { clearTimeout(watchdog); if (drain === drainGeneration) { rendering = false; activeRender = undefined } }
}

const MENU_END = 2, MENU_NEXT_LEG = 3, MENU_BRIGHTNESS = 4, MENU_CLOSE = 5
const menuObject = () => new MenuContainerProperty({
  menuItems: [
    ...(view === 'navigation' && navigation.request ? [new MenuItemProperty({ itemName: 'End route', itemID: MENU_END })] : []),
    ...(view === 'navigation' && navigation.request?.mode === 'transit' ? [new MenuItemProperty({ itemName: 'Next leg', itemID: MENU_NEXT_LEG })] : []),
    new MenuItemProperty({ itemName: 'Brightness', itemID: MENU_BRIGHTNESS }),
    new MenuItemProperty({ itemName: 'Close', itemID: MENU_CLOSE }),
  ],
})

let created = false
let cachedPage: PageSpec | undefined
const sentText = new Map<string, string>()

async function setPage(spec: PageSpec, generation = renderGeneration) {
  const build = (input: PageSpec) => {
    const s: PageSpec = { text: input.text.map(t => new TextContainerProperty({ ...t })), image: input.image?.map(t => new ImageContainerProperty({ ...t })) }
    s.text.forEach(t => { t.textColor ??= brightness; t.content = clipUtf8(glassText(t.content ?? ''), 999) })
    validatePage(s)
    const behind = s.text.filter(t => t.containerName === 'pageinput')
    const layers = [...behind, ...(s.image ?? []), ...s.text.filter(t => t.containerName !== 'pageinput')]
    layers.forEach((container, index) => { container.zOrderIndex = index })
    return { containerTotalNum: s.text.length + (s.image?.length ?? 0), textObject: s.text, imageObject: s.image, menuObject: menuObject() }
  }
  const revision = overlayRevision, targetView = view
  const canWrite = () => generation === renderGeneration && !isHidden() && revision === overlayRevision && view === targetView
  const apply = async (s: PageSpec): Promise<boolean> => {
    if (!canWrite()) return false
    try {
      sentText.clear()
      if (!created) {
        const r = await screenWrite(generation, 'Create page', () => bridge.createStartUpPageContainer(new CreateStartUpPageContainer(build(s))), 5000)
        if (!canWrite()) return false
        created = r === 0
        if (!created) created = await screenWrite(generation, 'Rebuild page', () => bridge.rebuildPageContainer(new RebuildPageContainer(build(s))), 5000)
        return created
      }
      return await screenWrite(generation, 'Rebuild page', () => bridge.rebuildPageContainer(new RebuildPageContainer(build(s))), 5000)
    } catch (e) {
      log('setPage: ' + (e as Error).message)
      return false
    }
  }
  const remember = () => { if (canWrite()) cachedPage = { text: spec.text.map(t => new TextContainerProperty({ ...t })), image: spec.image } }
  if (await apply(spec)) { remember(); return }
  if (created && canWrite()) { await new Promise(r => setTimeout(r, 400)); if (await apply(spec)) { remember(); return } }
  if (!canWrite()) return
  const errorPage = { text: [box({ xPosition: 0, yPosition: 0, width: 576, height: 288, paddingLength: 8, containerID: 1, containerName: 'errpage',
    content: 'Display error\nTap to try again   Double-tap: close', isEventCapture: 1 })] }
  view = 'error'
  if (await apply(errorPage)) cachedPage = errorPage
}

async function writeText(generation: number, id: number, name: string, content: string, textColor?: number) {
  const key = id + ':' + name, sig = (textColor ?? '') + '|' + content
  if (sentText.get(key) === sig) return true
  content = glassText(content)
  const ok = await screenWrite(generation, 'Text ' + name, () => bridge.textContainerUpgrade(new TextContainerUpgrade({ containerID: id, containerName: name, content: clipUtf8(content, 1999), textColor })))
  if (generation !== renderGeneration || !ok) return false
  sentText.set(key, sig)
  const text = cachedPage?.text.find(t => t.containerID === id && t.containerName === name)
  if (text) { text.content = content; if (textColor !== undefined) text.textColor = textColor }
  return true
}
const upgrade = (id: number, name: string, content: string, textColor?: number) =>
  enqueue(async () => { await writeText(renderGeneration, id, name, content, textColor) }, `text:${id}:${name}`)

const box = (o: Partial<TextContainerProperty>) =>
  new TextContainerProperty({ borderWidth: 1, borderColor: 8, borderRadius: 6, paddingLength: 6, isEventCapture: 0, ...o })
// Keeps the touchpad focus on an invisible box so firmware never scrolls visible text.
const pageInput = () => box({ xPosition: 0, yPosition: 44, width: 48, height: 44, containerID: 14, containerName: 'pageinput',
  borderWidth: 2, borderColor: 0, paddingLength: 0, textColor: 0, content: ' ', isEventCapture: 1 })

// ============ Home: pick a destination on the glasses ============
const HOME_ROWS = 5
interface HomeItem { label: string; run: () => void }
let resumable: { request: NavigationRequest; stopIndex: number } | null = null

function homeItems(): HomeItem[] {
  const items: HomeItem[] = [{ label: 'Mode: ' + NAV_MODES[homeMode] + '   (tap to change)', run: cycleMode }]
  if (resumable) {
    const saved = resumable
    items.push({ label: 'Resume · ' + saved.request.stops[saved.stopIndex].name, run: () => void startNavigation(saved.request, saved.stopIndex) })
  }
  for (const destination of destinations(book)) {
    items.push({ label: destination.label, run: () => void goTo(homeMode, [destination.place]) })
  }
  if (items.length === (resumable ? 2 : 1)) items.push({ label: 'Demo route · Den Haag Centraal to Kurhaus', run: () => void startDemo(homeMode) })
  return items
}

const homeWindow = (count: number) => Math.max(0, Math.min(homeSelection - 2, count - HOME_ROWS))
function homeRow(items: HomeItem[], slot: number) {
  const index = homeWindow(items.length) + slot
  const item = items[index]
  const selected = index === homeSelection
  return { content: item ? (selected ? '> ' : '   ') + fitText(item.label, 520) : ' ', textColor: selected ? brightness : Math.max(1, brightness - 2) }
}
function homeTitle() { return padBetween(APP_NAME, navTime(Date.now()), 548) }
function homeFooter(items: HomeItem[]) {
  const empty = !destinations(book).length && !resumable
  return empty ? 'Save places or search on your phone (Even app > HeadUp Nav)' : 'Swipe: select   Tap: go   ' + (items.length > HOME_ROWS ? (homeSelection + 1) + '/' + items.length : '')
}

function showHome() {
  view = 'home'
  return enqueue(async () => {
    const items = homeItems()
    homeSelection = Math.min(homeSelection, items.length - 1)
    const text = [box({ xPosition: 0, yPosition: 0, width: 576, height: 43, containerID: 1, containerName: 'hometitle', content: homeTitle() })]
    for (let slot = 0; slot < HOME_ROWS; slot++) {
      const row = homeRow(items, slot)
      text.push(box({ xPosition: 7, yPosition: 50 + slot * 37, width: 562, height: 36, borderWidth: 0, paddingLength: 0,
        containerID: 2 + slot, containerName: 'homerow' + slot, content: row.content, textColor: row.textColor }))
    }
    text.push(box({ xPosition: 7, yPosition: 240, width: 562, height: 44, borderWidth: 0, paddingLength: 0, textColor: Math.max(1, brightness - 2),
      containerID: 8, containerName: 'homefoot', content: homeFooter(items) }), pageInput())
    await setPage({ text })
  }, 'page')
}

function refreshHomeRows() {
  if (view !== 'home') return
  const items = homeItems()
  homeSelection = Math.max(0, Math.min(homeSelection, items.length - 1))
  for (let slot = 0; slot < HOME_ROWS; slot++) {
    const row = homeRow(items, slot)
    void upgrade(2 + slot, 'homerow' + slot, row.content, row.textColor)
  }
  void upgrade(8, 'homefoot', homeFooter(items))
}

function cycleMode() {
  const modes: NavigationMode[] = ['walk', 'transit', 'drive']
  homeMode = modes[(modes.indexOf(homeMode) + 1) % modes.length]
  void store('homeMode', homeMode)
  refreshHomeRows()
  phone?.render()
}

// ============ Navigation ============
const navMap = new ImageContainerProperty({ xPosition: 300, yPosition: 51, width: 266, height: 144, containerID: 8, containerName: 'navmap' })
const markerSize = 32
const mapMarker = navigationMarkerPosition(navMap.width!, navMap.height!)
const markerLeft = mapMarker.x - markerSize / 2
const markerTop = mapMarker.y - markerSize / 2
const navMarker = new ImageContainerProperty({ xPosition: navMap.xPosition! + markerLeft, yPosition: navMap.yPosition! + markerTop,
  width: markerSize, height: markerSize, containerID: 11, containerName: 'navmarker' })
const navTurn = new ImageContainerProperty({ xPosition: 9, yPosition: 51, width: 276, height: 144, containerID: 9, containerName: 'navturn' })
const navTransitGuide = new ImageContainerProperty({ xPosition: 8, yPosition: 48, width: 283, height: 122, containerID: 9, containerName: 'navtrguide' })
const navTransitOverview = new ImageContainerProperty({ xPosition: 8, yPosition: 172, width: 283, height: 85, containerID: 13, containerName: 'navtrsummary' })
const navSpeed = new ImageContainerProperty({ xPosition: 11, yPosition: 208, width: 152, height: 51, containerID: 10, containerName: 'navspeed' })
let navMapBackground: { canvas: HTMLCanvasElement; heading: number; scale: number; leg: NavigationLeg } | undefined
const navBasemap = new NavigationBasemap(() => { navFramePending = true })
let navPanel: 'guidance' | 'stops' | 'steps' = 'guidance'
let navAction: 'route' | 'reroute' = 'route'
let navStepsPage = 0
let navDrawnAt = 0
const navImageSignatures = new Map<string, string>()
let navPage: string | undefined
let navFramePending = false
let navWebDenied = false
let navGpsSource = 'Even'
let navSaved: { request: NavigationRequest; stopIndex: number; savedAt: number } | null = null
let navPreserveOnExit = false
const NAV_RESUME_MS = 2 * 60 * 60_000
let demo: { walker: DemoWalker; legs: NavigationLeg[]; at: number } | undefined

async function getNavigationFix(): Promise<NavigationFix | null> {
  if (demo) return demo.walker.fix(navigation.leg, 0)
  const request = navigation.request
  const native = await withTimeout(bridge.getAppLocation({ accuracy: AppLocationAccuracy.High, timeoutMs: 4500 }), 5500, 'Phone location').catch(() => null)
  if (request !== navigation.request || navigation.reached || navigation.error) return null
  if (isUsableNavigationFix(native)) { navGpsSource = 'Even fix'; return native }
  if (navWebDenied || document.visibilityState !== 'visible' || !navigator.geolocation) return native
  const fallback = await withTimeout(new Promise<NavigationFix | null>(resolve => {
    navigator.geolocation.getCurrentPosition(
      ({ coords, timestamp }) => resolve({ latitude: coords.latitude, longitude: coords.longitude, accuracy: coords.accuracy, timestamp,
        speed: coords.speed ?? undefined, heading: coords.heading ?? undefined }),
      error => { if (error.code === 1) navWebDenied = true; resolve(null) },
      { enableHighAccuracy: true, maximumAge: 0, timeout: 4900 },
    )
  }), 5500, 'WebView GPS').catch(() => null)
  if (isUsableNavigationFix(fallback)) { navGpsSource = 'WebView fix'; return fallback }
  return fallback ?? native
}

const navigation = new NavigationSession({
  changed: navigationChanged,
  trackingStopped: () => { updateNavigationGpsStatus(); phone?.render() },
  walkingFix: (fix, at, course, now) => {
    if (compassMode !== 'walking') return
    const previousDeadline = phoneCompass.walkingUntil
    phoneCompass.observeFix(fix, at, course, now)
    if (!compassListening || phoneCompass.walkingUntil === previousDeadline) return
    window.clearTimeout(compassHandoffTimer)
    const delay = phoneCompass.walkingUntil - Date.now()
    if (delay > 0) compassHandoffTimer = window.setTimeout(() => { recoverPhoneCompass('stop'); queueCompassArrow() }, delay)
  },
  fix: getNavigationFix,
  track: (on, mode) => {
    if (demo) return Promise.resolve(true)
    return withTimeout(on
      ? bridge.startAppLocationUpdates({ accuracy: AppLocationAccuracy.High, intervalMs: mode === 'transit' ? 2000 : 1000, distanceFilter: 0 })
      : bridge.stopAppLocationUpdates(), 6000, 'Navigation GPS')
  },
  plan: async (mode, from, to) => demo ? demo.legs : planNavigation(mode, from, to),
})

// ---- Phone compass assist (walking and waiting for transit) ----
const phoneCompass = new PhoneCompass()
let compassEnabled = false
let compassMode: 'walking' | 'waiting' | undefined
let compassHandoffTimer = 0
let compassListening = false
let motionListening = false
let motionSampleAt = -Infinity
let compassPermission: 'pending' | 'granted' | 'denied' | undefined
let motionPermission: 'pending' | 'granted' | 'denied' | undefined
let compassRequest: NavigationRequest | null = null
const compassFeed = new PhoneOrientationFeed(onPhoneOrientation)

function compassReading(now = Date.now()) {
  if (!compassEnabled || !compassListening || !compassMode) return
  return phoneCompass.reading(now, navigation.heading)
}

function compassStatus(now = Date.now()) {
  const reading = compassReading(now)
  return !compassEnabled ? 'Off'
    : !compassFeed.supported() ? 'Not supported here; using GPS'
    : compassPermission === 'pending' ? 'Waiting for sensor permission'
    : compassPermission === 'denied' ? 'No sensor permission; using GPS'
    : !compassMode ? 'Used while walking or waiting for transit'
    : !phoneCompass.hasSample(now) ? 'Waiting for phone heading'
    : reading?.source === 'Phone compass (uncalibrated)' ? 'Phone compass · arrow follows the phone'
    : !phoneCompass.calibrated ? 'Walking on GPS · learning pocket direction'
    : reading ? reading.source : 'GPS heading'
}

function onPhoneOrientation(axes: HorizontalAxes) {
  if (!compassListening || !compassMode) return
  phoneCompass.observeOrientation(axes, Date.now())
  queueCompassArrow()
}

function onPhoneMotion(event: DeviceMotionEvent) {
  const at = performance.now()
  if (at - motionSampleAt < 80) return
  const magnitude = motionMagnitude(event)
  if (magnitude === undefined) return
  const resumed = Number.isFinite(motionSampleAt) && at - motionSampleAt >= 2000
  motionSampleAt = at
  if (resumed) recoverPhoneCompass('foreground')
  if (phoneCompass.observeMotion(magnitude, Date.now())) {
    if (phoneCompass.motionState(Date.now()) === 'still') recoverPhoneCompass('stop')
    queueCompassArrow()
  }
}

function recoverPhoneCompass(reason: OrientationRecovery = 'quiet') {
  if (!compassMode || !compassListening || document.visibilityState !== 'visible') return
  if (compassFeed.recoverIfStale(performance.now(), reason)) diag['Compass recovery'] = reason
}

function syncPhoneCompass() {
  const requestChanged = compassRequest !== navigation.request
  if (requestChanged) {
    compassRequest = navigation.request
    phoneCompass.reset()
    window.clearTimeout(compassHandoffTimer)
  }
  const navigating = compassEnabled && !demo && view === 'navigation' && navPanel === 'guidance' && !isHidden() && !navigation.reached && !navigation.error
  const mode = !navigating ? undefined : navigation.isWalking ? 'walking'
    : navigation.request?.mode === 'transit' && (!navigation.leg || (navigation.leg.ride && !navigation.hasTransitMovement)) ? 'waiting' : undefined
  if (compassMode !== mode) { phoneCompass.pause(); window.clearTimeout(compassHandoffTimer) }
  compassMode = mode
  const listening = document.visibilityState === 'visible' && mode !== undefined && compassFeed.supported() &&
    compassPermission !== 'denied' && compassPermission !== 'pending'
  const motion = listening && mode === 'walking' && motionPermission !== 'denied' && motionPermission !== 'pending'
  if (motionListening !== motion) {
    motionListening = motion
    motionSampleAt = -Infinity
    if (motion) window.addEventListener('devicemotion', onPhoneMotion)
    else { window.removeEventListener('devicemotion', onPhoneMotion); phoneCompass.clearMotion() }
  }
  if (listening === compassListening && !(listening && requestChanged)) return
  compassListening = listening
  if (listening) compassFeed.start()
  else { compassFeed.stop(); phoneCompass.clearSample(); window.clearTimeout(compassHandoffTimer) }
}

type PermissionApi = { requestPermission?: (absolute?: boolean) => Promise<'granted' | 'denied'> }
async function authorizePhoneCompass() {
  const orientationApi = window.DeviceOrientationEvent as unknown as PermissionApi | undefined
  const motionApi = window.DeviceMotionEvent as unknown as PermissionApi | undefined
  const requests: Promise<void>[] = []
  if (orientationApi?.requestPermission && compassPermission !== 'granted' && compassPermission !== 'pending') {
    compassPermission = 'pending'
    requests.push(orientationApi.requestPermission(true).then(r => { compassPermission = r === 'granted' ? 'granted' : 'denied' }, () => { compassPermission = 'denied' }))
  }
  if (motionApi?.requestPermission && motionPermission !== 'granted' && motionPermission !== 'pending') {
    motionPermission = 'pending'
    requests.push(motionApi.requestPermission().then(r => { motionPermission = r === 'granted' ? 'granted' : 'denied' }, () => { motionPermission = 'denied' }))
  }
  await Promise.all(requests)
  syncPhoneCompass()
  phone?.render()
}

// ---- Screen model ----
/** "Den Haag, Kurhaus" -> "Kurhaus": the city prefix wastes the narrow glasses column. */
const shortStop = (name: string) => { const m = name.match(/^[^,]{2,30},\s*(.{4,})$/); return m ? m[1] : name }

interface TransitStep { label: string; index: number; active: boolean; passed: boolean }
const TRANSIT_PAGE_ROWS = 3
const rerouteLabels = {
  locating: 'Waiting for accurate GPS · keeping route',
  planning: 'Rerouting · keeping route',
  updated: 'Route updated',
  failed: 'Reroute failed · tap to retry',
  'after-ride': 'Reroute after this ride',
} satisfies Record<RerouteFeedback, string>

function transitSteps(destination: string, detail = false): TransitStep[] {
  const legs = navigation.legs
  return legs.map((leg, index) => {
    const ride = leg.ride
    const seconds = leg.seconds > 0 ? leg.seconds : ride ? (ride.arrive - ride.depart) / 1000 : 0
    const duration = seconds > 0 ? Math.max(1, Math.round(seconds / 60)) + ' min' : ''
    const target = ride ? shortStop(ride.to) : index === legs.length - 1 ? destination : shortStop(legs[index + 1]?.ride?.from || leg.destination || 'transfer')
    const boarding = ride && detail ? [navTime(ride.depart), ride.line, ride.platform ? 'Pl. ' + ride.platform : '', duration].filter(Boolean).join(' · ') : ''
    const label = (boarding || [ride ? ride.line : 'Walk', duration].filter(Boolean).join(' ')) + ' → ' + target
    return { label, index, active: index === navigation.legIndex, passed: index < navigation.legIndex }
  })
}

function transitArrival(now: number) {
  let at = now
  for (const [index, leg] of navigation.legs.slice(navigation.legIndex).entries()) {
    if (leg.ride && leg.ride.arrive > at) at = leg.ride.arrive
    else {
      const total = navigation.totals.at(-1) ?? 0
      const fraction = index === 0 && total > 0 ? Math.max(0, 1 - (navigation.progress ?? 0) / total) : 1
      at += leg.seconds * fraction * 1000
    }
  }
  return 'ETA ' + navTime(at)
}

interface NavigationScreen {
  header: string
  stage?: string
  guide: string
  footer: string
  map: boolean
  turn?: TurnTile
  speed?: string
  overview?: { steps: TransitStep[]; total: number; detail: boolean }
  stops?: { label: string; status: string; active: boolean; reached: boolean }[]
}

// Walking map lead (see navigation-assist.ts): smoothed map send time and frame gap, measured per navmap frame.
let navMapSendMs = 900
let navMapShownAt = 0
let navMapGapMs = 0
function navLeadMetres(now = Date.now()) {
  return walkLeadMetres({ fix: navigation.fix, progress: navigation.progress, total: navigation.totals.at(-1) ?? 0,
    walking: navigation.isWalking, offRoute: navigation.offRoute, riding: Boolean(navigation.leg?.ride), fixAt: navigation.fix ? navigationFixTime(navigation.fix, now) : null, sendMs: navMapSendMs, now })
}

function navAlightSoon(now = Date.now()) {
  return alightSoon(navigation.leg?.ride, navigation.rideStatus(now), navigation.reached, now)
}
// Fires once per ride. HeadUp Nav has no display sleep, so there is nothing to wake: log it and redraw now.
let navAlightAlerted: NavigationLeg | undefined
function checkAlightAlert() {
  const leg = navigation.leg
  if (!leg?.ride || navAlightAlerted === leg || !navAlightSoon()) return
  navAlightAlerted = leg
  diag['Transit alert'] = 'Next stop ' + leg.ride.to + ' · ' + navTime(Date.now())
  log('Transit alert: get off at ' + leg.ride.to)
  if (view === 'navigation' && !isHidden()) { navFramePending = false; navDrawnAt = Date.now(); void drawNavFrame() }
}

function navigationScreen(): NavigationScreen {
  const request = navigation.request
  const stop = navigation.stop
  const mode = request?.mode
  const header = (demo ? 'Demo · ' : '') + (mode ? NAV_MODES[mode] : 'Navigation')
  const stage = request && request.stops.length > 1 ? (navigation.stopIndex + 1) + '/' + request.stops.length : undefined
  const ride = navigation.leg?.ride
  const upcomingRide = ride ?? navigation.legs.slice(navigation.legIndex + 1).find(leg => leg.ride)?.ride
  const shownProgress = (navigation.progress ?? 0) + navLeadMetres()
  const turn = navigation.turnAfter(shownProgress)
  const stale = navigation.trackingStale
  const offline = navigator.onLine === false
  if (!request || !stop) return { header, guide: 'No active route\nPick a destination on the glasses or phone', footer: 'Double-tap: back', map: false }
  if (navPanel === 'steps' && mode === 'transit' && navigation.legs.length) {
    const steps = transitSteps(stop.name, true)
    const page = Math.min(navStepsPage, Math.floor((steps.length - 1) / TRANSIT_PAGE_ROWS))
    const start = page * TRANSIT_PAGE_ROWS
    return { header: 'Route info', stage: transitArrival(Date.now()), guide: '', map: false,
      overview: { steps: steps.slice(start, start + TRANSIT_PAGE_ROWS), total: steps.length, detail: true },
      footer: start + TRANSIT_PAGE_ROWS < steps.length ? 'Swipe for more' : 'Swipe for stops' }
  }
  if (navPanel === 'stops') {
    const stops = request.stops.map((place, i) => {
      const active = i === navigation.stopIndex
      const reached = i < navigation.stopIndex || (active && navigation.reached)
      const destination = i === request.stops.length - 1
      return { active, reached, label: (active ? '> ' : '') + (i + 1) + '. ' + fitText(place.name, 375),
        status: reached ? 'Arrived' : active ? (destination ? 'Final stop' : 'Next') : destination ? 'Destination' : '' }
    })
    return { header: 'Route & stops', guide: '', footer: 'Tap to return to guidance', map: false, stops }
  }
  if (navigation.waitingForLocation) {
    const accuracy = navigation.latestAccuracy
    const reason = navigation.gpsStream === 'unavailable' && accuracy === undefined
      ? 'Location is off or not allowed for the Even app'
      : typeof accuracy === 'number' ? 'Last fix ' + Math.round(accuracy) + ' m · need ' + NAV_GPS_ACCURACY + ' m or better'
      : 'Waiting for phone location'
    return { header, stage, guide: 'Waiting for accurate GPS\n' + reason + '\nTip: step outside, away from tall buildings', footer: 'Tap: retry GPS   Double-tap: end', map: false }
  }
  if (navigation.loading) return { header, stage, guide: 'Planning route...\n' + fitText(stop.name, 545), footer: 'Double-tap: end', map: false }
  if (navigation.error) {
    const error = offline ? 'Offline. Check the phone connection' : navigation.error
    return { header, stage, guide: fitText(error, 535) + '\n' + fitText(stop.name, 535), footer: 'Tap: retry   Double-tap: end', map: false }
  }
  if (navigation.reached) {
    const more = navigation.stopIndex + 1 < request.stops.length
    return { header, stage, guide: 'Arrived · ' + fitText(stop.name, 430) + (more ? '\nNext: ' + fitText(request.stops[navigation.stopIndex + 1].name, 470) : ''),
      footer: more ? 'Tap: continue to next stop   Double-tap: end' : 'Tap: finish', map: false }
  }
  const leg = navigation.leg
  const total = navigation.totals.at(-1) ?? 0
  const progress = shownProgress
  const feedback = navigation.rerouteFeedback
  const map = Boolean(navigation.fix && leg)
  const width = map ? 276 : 542
  const routeState = navigation.rerouting ? 'Recalculating route...'
    : navigation.rerouteFailed ? 'Could not recalculate route'
    : navigation.offRoute ? 'Off route · checking location' : 'Continue'
  let guide = stale ? 'Waiting for accurate GPS' : routeState
  let turnTile: TurnTile | undefined
  const transit = navigation.rideStatus()
  if (!ride && turn && !stale && !navigation.offRoute) {
    const distance = navMetres(turn.metres - progress)
    const lanes = mode === 'drive' ? turn.lanes : ''
    if (map) turnTile = { distance, instruction: turn.instruction, lanes, direction: turn.direction }
    guide = distance + '\n' + fitText(turn.instruction, width) + (lanes ? '\n' + fitText('Lanes ' + lanes, width) : '')
  }
  const action = feedback ? rerouteLabels[feedback] : offline ? 'Offline · map may be incomplete' : 'Swipe to select · Tap to open'
  if (mode === 'transit' && leg) {
    const steps = transitSteps(stop.name)
    const start = Math.min(navigation.legIndex, Math.max(0, steps.length - 3))
    const boarding = upcomingRide ? navTime(upcomingRide.depart) + ' · ' + upcomingRide.line + ' · ' +
      (upcomingRide.platform ? 'Platform ' + upcomingRide.platform : 'Platform not announced') + (upcomingRide.realTime ? ' · live' : '') : ''
    if (ride && transit?.onRide && navAlightSoon()) {
      guide = ['>> Get off at next stop <<', shortStop(ride.to), [ride.line, 'Arrive ' + navTime(ride.arrive)].join(' · ')].join('\n')
    } else if (ride && transit?.onRide) {
      const count = transit.remaining === undefined ? '' : (transit.livePosition ? '' : '~') + transit.remaining + (transit.remaining === 1 ? ' stop left' : ' stops left')
      guide = [[ride.line, count].filter(Boolean).join(' · '), transit.next ? 'Next stop ' + shortStop(transit.next.name) : '',
        'Get off at ' + shortStop(ride.to), 'Arrive ' + navTime(ride.arrive)].filter(Boolean).join('\n')
    } else if (upcomingRide) {
      guide = turnTile ? ['Board at ' + shortStop(upcomingRide.from), boarding].join('\n')
        : ['Board at ' + shortStop(upcomingRide.from), boarding, upcomingRide.headsign ? 'Towards ' + upcomingRide.headsign : 'Get off at ' + shortStop(upcomingRide.to)].join('\n')
    } else if (turnTile) guide = 'Destination ' + stop.name
    const footer = !feedback && stale ? 'Weak GPS · showing last position' : action
    return { header, stage: transitArrival(Date.now()), guide: turnTile ? guide : guide.split('\n').map(line => fitText(line, 272)).join('\n'),
      footer, map, turn: turnTile, overview: { steps: steps.slice(start, start + 3), total: steps.length, detail: false } }
  }
  const currentSpeed = navigation.fix?.speed
  let speed: string | undefined
  if (mode === 'drive' && map) {
    speed = typeof currentSpeed === 'number' && Number.isFinite(currentSpeed) && currentSpeed >= 0 ? String(Math.round(currentSpeed * 3.6)) : '--'
  }
  const metrics: string[] = []
  if (!stale && leg && total > 0) {
    const remaining = Math.max(0, total - progress)
    metrics.push('~' + navTime(Date.now() + 1000 * leg.seconds * remaining / total), navMetres(remaining) + ' left')
  }
  const footer = fitText([feedback && action, offline && !feedback ? 'Offline' : '', 'To ' + stop.name, ...metrics].filter(Boolean).join('  ·  '), 556)
  return { header, stage, guide, footer, map, turn: turnTile, speed }
}

function navigationActions(back = false) {
  const action = (id: number, name: string, x: number, width: number, label: string, selected: boolean) => box({
    containerID: id, containerName: name, xPosition: x, yPosition: 207, width, height: 40,
    borderRadius: 4, borderColor: 8, paddingLength: 4, textColor: selected ? brightness : Math.max(1, brightness - 1),
    content: (selected ? '> ' : '  ') + label,
  })
  if (back) return [action(5, 'navroute', 437, 129, 'Back', true)]
  return [action(5, 'navroute', 300, 130, 'View route', navAction === 'route'), action(6, 'navrecalc', 437, 129, 'Reroute', navAction === 'reroute')]
}

function navigationPage(spec: NavigationScreen, separateMarker: boolean): PageSpec & { image: ImageContainerProperty[] } {
  const detail = spec.overview?.detail
  const titleText = detail && spec.stage ? padBetween(spec.header, spec.stage, 548) : spec.header
  const title = box({ xPosition: 0, yPosition: 0, width: 576, height: 43, containerID: 1, containerName: 'navtitle', content: titleText })
  const input = pageInput()
  const clock = box({ xPosition: 264, yPosition: 4, width: 80, height: 35, paddingLength: 0, borderWidth: 0,
    containerID: spec.stops ? 9 : 4, containerName: 'navtime', content: navTime(Date.now()) })
  const stage = box({ xPosition: 441, yPosition: 4, width: 126, height: 35, paddingLength: 0, borderWidth: 0, containerID: 7, containerName: 'navstage', content: spec.stage ?? ' ' })
  if (spec.stops) {
    const rowHeight = 27, top = 51
    const text = [title, clock, input]
    const active = spec.stops.findIndex(stop => stop.active)
    const rows = (from: number, to: number, highlighted: boolean) => {
      if (from >= to) return
      const stops = spec.stops!.slice(from, to)
      text.push(box({ xPosition: 7, yPosition: top + from * rowHeight, width: 562, height: (to - from) * rowHeight + 5,
        borderWidth: highlighted ? 1 : 0, borderRadius: 3, paddingLength: 0,
        textColor: highlighted ? brightness : Math.max(0, brightness - (stops.every(stop => stop.reached) ? 2 : 1)),
        containerID: from + 2, containerName: 'navstop' + from, content: stops.map(stop => '  ' + stop.label).join('\n') }))
    }
    rows(0, active, false)
    rows(active, active + 1, true)
    rows(active + 1, spec.stops.length, false)
    text.push(box({ xPosition: 423, yPosition: top, width: 138, height: 168, borderWidth: 0, paddingLength: 0,
      containerID: 10, containerName: 'navstopstatus', content: spec.stops.map(stop => stop.status || ' ').join('\n') }))
    text.push(box({ xPosition: 7, yPosition: 239, width: 562, height: 42, containerID: 8, containerName: 'navstopfoot', content: spec.footer }))
    return { text, image: [] }
  }
  const image = spec.map ? [navMap] : []
  if (spec.map) image.push(spec.overview ? navTransitGuide : navTurn)
  if (spec.map && spec.speed !== undefined) image.push(navSpeed)
  if (separateMarker) image.push(navMarker)
  if (spec.overview) {
    const { steps } = spec.overview
    const rowWidth = 555
    const text = [title, ...(detail ? navigationActions(true) : spec.map ? navigationActions() : []), clock, ...(detail ? [] : [stage]), input]
    if (detail) {
      for (const [offset, step] of steps.entries()) {
        const label = (step.active ? '> ' : step.passed ? '✓ ' : '· ') + step.label
        text.push(box({ xPosition: 8, yPosition: 54 + offset * 32, width: rowWidth, height: 32, borderWidth: 0, paddingLength: 0,
          textColor: step.active ? brightness : Math.max(1, brightness - (step.passed ? 2 : 1)),
          containerID: [2, 8, 9][offset], containerName: 'navstep' + offset, content: fitText(label, rowWidth - 8) }))
      }
    } else {
      image.push(navTransitOverview)
      if (!spec.map) text.push(box({ xPosition: 8, yPosition: 48, width: 555, height: 122, borderWidth: 0, paddingLength: 0, containerID: 2, containerName: 'navguide', content: spec.guide }))
    }
    text.push(box({ xPosition: 8, yPosition: 260, width: 559, height: 27, paddingLength: 0, borderWidth: 0, containerID: 3, containerName: 'navfoot', content: spec.footer }))
    return { text, image }
  }
  const threeFooterLines = spec.footer.split('\n').length > 2
  const text = [title, ...(spec.map ? navigationActions() : []), clock, stage, input,
    ...(spec.map ? [] : [box({ xPosition: 7, yPosition: 48, width: 555, height: 146, borderWidth: 0, containerID: 2, containerName: 'navguide', content: spec.guide })]),
    box({ xPosition: 7, yPosition: spec.map ? 260 : threeFooterLines ? 199 : 213, width: 562, height: spec.map ? 27 : threeFooterLines ? 87 : 63,
      paddingLength: spec.map || threeFooterLines ? 0 : 6, borderWidth: spec.map ? 0 : 1, containerID: 3, containerName: 'navfoot', content: spec.footer }),
  ]
  return { text, image }
}

function canDrawNavigation(generation: number) {
  return view === 'navigation' && generation === renderGeneration && !isHidden()
}

async function updateNavigationTile(generation: number, tile: ImageContainerProperty, signature: string, paint: (canvas: HTMLCanvasElement) => void) {
  const name = tile.containerName!
  if (!canDrawNavigation(generation) || navImageSignatures.get(name) === signature) return
  const canvas = document.createElement('canvas')
  canvas.width = tile.width!; canvas.height = tile.height!
  paint(canvas)
  const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'))
  if (!blob) return
  const imageData = Array.from(new Uint8Array(await blob.arrayBuffer()))
  if (!canDrawNavigation(generation)) return
  const sendStarted = performance.now()
  const result = await screenWrite(generation, 'Navigation ' + name, () => bridge.updateImageRawData(new ImageRawDataUpdate({
    containerID: tile.containerID, containerName: name, imageData,
  })), name === 'navmap' ? 3500 : 2500).catch(() => undefined)
  if (result === 'success' && canDrawNavigation(generation)) {
    navImageSignatures.set(name, signature)
    if (name === 'navmap') {
      const now = Date.now(), elapsed = performance.now() - sendStarted
      navMapSendMs = smoothSendMs(navMapSendMs, elapsed)
      if (navMapShownAt && now - navMapShownAt < 15_000) navMapGapMs = navMapGapMs ? navMapGapMs * 0.7 + (now - navMapShownAt) * 0.3 : now - navMapShownAt
      navMapShownAt = now
      diag['Navigation map'] = Math.round(elapsed) + ' ms send · avg ' + Math.round(navMapSendMs) + ' ms · ' +
        imageData.length + ' B · every ' + (navMapGapMs / 1000).toFixed(1) + ' s · lead ' + Math.round(navLeadMetres(now)) + ' m'
    }
    return canvas
  }
  navFramePending = true
}

let arrowTimer = 0
let arrowReadyAt = 0
let arrowSending = false
function navigationArrowBearing() {
  const heading = navMapBackground?.heading ?? 0
  const bearing = compassReading()?.bearing ?? (navigation.headingSource ? navigation.heading : heading)
  return (Math.round((bearing - heading) / 5) * 5 + 360) % 360
}

function queueCompassArrow() {
  if (!canDrawNavigation(renderGeneration) || navPanel !== 'guidance' || !navMapBackground || arrowSending) return
  if (navMapBackground.leg !== navigation.leg || navigation.request?.mode === 'drive') return
  const signature = navigationArrowBearing() + '|' + navImageSignatures.get('navmap')
  if (navImageSignatures.get('navmarker') === signature) return
  const wait = arrowReadyAt - performance.now()
  if (wait > 0) {
    if (!arrowTimer) arrowTimer = window.setTimeout(() => { arrowTimer = 0; queueCompassArrow() }, wait)
    return
  }
  void enqueue(async () => {
    arrowSending = true
    let updated = false
    try {
      updated = await drawNavigationArrow(renderGeneration)
      if (updated) arrowReadyAt = performance.now() + 75
    } finally { arrowSending = false }
    if (updated) queueCompassArrow()
  }, 'navigation-arrow')
}

async function drawNavigationArrow(generation: number) {
  const background = navMapBackground
  if (!background || !cachedPage?.image?.some(image => image.containerID === navMarker.containerID)) return false
  if (background.leg !== navigation.leg || navigation.request?.mode === 'drive') return false
  const angle = navigationArrowBearing()
  return Boolean(await updateNavigationTile(generation, navMarker, angle + '|' + navImageSignatures.get('navmap'), canvas => {
    const ctx = canvas.getContext('2d')!
    ctx.drawImage(background.canvas, markerLeft, markerTop, markerSize, markerSize, 0, 0, markerSize, markerSize)
    drawNavigationMarker(ctx, markerSize / 2, markerSize / 2, angle, brightness)
  }))
}

let navFrameRevision = 0
let navMapCheckedAt = 0
let navLastLeg: NavigationLeg | undefined
let navRerouteShown: RerouteFeedback | undefined
let navDrawnCourse = 0
let navStale: boolean | undefined

function drawNavFrame(force = false) {
  syncPhoneCompass()
  const tiles: Promise<void>[] = []
  return enqueue(async () => {
    if (view !== 'navigation' || isHidden()) return
    const spec = navigationScreen()
    const separateMarker = spec.map && navigation.request?.mode !== 'drive'
    const page = navigationPage(spec, separateMarker)
    const layout = [page.image.map(tile => tile.containerName).join(','), page.text.map(item => item.containerName).join(','),
      spec.stops ? spec.stops.findIndex(stop => stop.active) : '', !spec.map && spec.footer.split('\n').length > 2, brightness].join('|')
    const generation = renderGeneration
    if (force || navPage !== layout || cachedPage?.text[0]?.containerName !== 'navtitle') {
      const previous = cachedPage
      await setPage(page, generation)
      if (!canDrawNavigation(generation) || cachedPage === previous) return
      navPage = layout
      navImageSignatures.clear()
      navMapBackground = undefined
    } else {
      for (const item of page.text) {
        if (cachedPage?.text.find(t => t.containerName === item.containerName)?.content !== glassText(item.content ?? '')) {
          void upgrade(item.containerID!, item.containerName!, item.content ?? '', item.textColor)
        }
      }
    }
    const send = (tile: ImageContainerProperty, signature: string, paint: (canvas: HTMLCanvasElement) => void, accepted?: (canvas: HTMLCanvasElement) => void) => {
      if (navImageSignatures.get(tile.containerName!) === signature) return
      tiles.push(enqueue(async () => {
        if (!canDrawNavigation(generation) || navPage !== layout) return
        const canvas = await updateNavigationTile(generation, tile, signature, paint)
        if (canvas) accepted?.(canvas)
      }, 'nav-tile:' + tile.containerID))
    }
    const gpsFix = navigation.fix, leg = navigation.leg, mode = navigation.request?.mode
    if (spec.map && gpsFix && leg && mode) {
      const { totals } = navigation
      const lead = navLeadMetres()
      const progress = (navigation.progress ?? 0) + lead
      let fix = gpsFix
      if (lead > 0) {
        const from = pointAt(leg.shape, totals, navigation.progress ?? 0), to = pointAt(leg.shape, totals, progress)
        fix = { ...gpsFix, latitude: gpsFix.latitude + to.latitude - from.latitude, longitude: gpsFix.longitude + to.longitude - from.longitude }
      }
      const turn = navigation.offRoute ? undefined : navigation.turnAfter(progress)?.metres
      const mapMode = navigation.isWalking ? 'walk' : mode
      const scale = mapScale(navMap.height!, mapMode, turn === undefined ? undefined : turn - progress, fix.speed)
      const course = navigation.headingSource ? navigation.heading : routeMapBearing(leg.shape, totals, progress)
      const background = navMapBackground
      const heading = background?.leg === leg && bearingDifference(background.heading, course) < 8 ? background.heading : course
      const streets = navBasemap.visible(fix, heading, navMap.width!, navMap.height!, scale)
      const signature = [navFrameRevision, scale, Math.round(fix.latitude * 14000), Math.round(fix.longitude * 22000),
        heading, Math.round(progress / 8), turn, streets.signature].join('|')
      const sendMap = () => send(navMap, signature, canvas => drawNavigationMap(canvas, { fix, heading, showMarker: !separateMarker, shape: leg.shape, totals, progress, turn, brightness }, scale, streets.tiles), canvas => {
        if (navigation.leg !== leg) return
        navMapBackground = { canvas, heading, scale, leg }
        if (separateMarker) queueCompassArrow()
      })
      const sendGuide = () => send(spec.overview ? navTransitGuide : navTurn, JSON.stringify([spec.turn, spec.turn && !spec.overview ? '' : spec.guide, brightness]),
        canvas => drawNavigationGuide(canvas, spec.guide, brightness, spec.turn, Boolean(spec.overview)))
      // The first frame of a leg shows the map first; after that the small turn/alert tile goes ahead of the map.
      if (navMapBackground?.leg === leg) { sendGuide(); sendMap() } else { sendMap(); sendGuide() }
      const speed = spec.speed
      if (speed !== undefined) send(navSpeed, speed, canvas => drawSpeedTile(canvas, speed, brightness))
    }
    if (spec.overview && !spec.overview.detail) {
      const { steps, total } = spec.overview
      const title = 'Route overview' + (total > 3 ? '  ' + (steps[0].index + 1) + '-' + (steps.at(-1)!.index + 1) + '/' + total : '')
      send(navTransitOverview, JSON.stringify([title, steps, brightness]), canvas => drawTransitSummary(canvas, title, steps, brightness))
    }
  }, 'navigation-frame').then(async () => {
    await Promise.all(tiles)
    if (view === 'navigation') queueCompassArrow()
  })
}

function navigationChanged() {
  if (!navigation.request) navMapBackground = undefined
  checkAlightAlert()
  syncPhoneCompass()
  updateNavigationGpsStatus()
  if (!demo) {
    const request = navigation.request
    if (request && (navSaved?.request.id !== request.id || navSaved.stopIndex !== navigation.stopIndex)) {
      navSaved = { request, stopIndex: navigation.stopIndex, savedAt: Date.now() }
      void store('navSession', navSaved)
    } else if (!request && navSaved && !navPreserveOnExit) {
      navSaved = null
      void store('navSession', null)
    }
  }
  navFramePending = true
  if (navigation.leg !== navLastLeg) { navLastLeg = navigation.leg; navFrameRevision++ }
  phone?.render()
  if (view !== 'navigation' || isHidden()) return
  const now = Date.now()
  const courseChanged = navigation.headingSource !== undefined && bearingDifference(navDrawnCourse, navigation.heading) >= 10
  if (courseChanged) queueCompassArrow()
  const reroute = navigation.rerouteFeedback
  const feedbackChanged = reroute !== navRerouteShown
  navRerouteShown = reroute
  if (!courseChanged && !feedbackChanged && now - navDrawnAt < 900) return
  navDrawnCourse = navigation.heading
  navDrawnAt = now
  navFramePending = false
  void drawNavFrame()
}

function updateNavigationGpsStatus() {
  const age = navigation.fixAgeSeconds
  diag['GPS'] = [navigation.gpsStream, demo ? 'Demo' : navGpsSource, 'fix ' + (age === null ? '--' : age + 's'),
    'accuracy ' + (navigation.latestAccuracy === undefined ? '--' : Math.round(navigation.latestAccuracy) + ' m')].join(' · ')
}

function navTick() {
  if (view === 'home' && !isHidden()) {
    const title = homeTitle()
    if (cachedPage?.text[0]?.containerName === 'hometitle' && cachedPage.text[0].content !== title) void upgrade(1, 'hometitle', title)
    return
  }
  if (view !== 'navigation' || !navigation.request || isHidden()) return
  const clock = cachedPage?.text.find(item => item.containerName === 'navtime')
  const time = navTime(Date.now())
  if (clock && clock.content !== time) void upgrade(clock.containerID!, 'navtime', time)
  if (demo && !navigation.reached && !navigation.error) {
    const now = Date.now()
    void navigation.observe(demo.walker.fix(navigation.leg, (now - demo.at) / 1000, now))
    demo.at = now
  } else void navigation.refreshLocation()
  checkAlightAlert()
  updateNavigationGpsStatus()
  if (compassEnabled) { recoverPhoneCompass(); queueCompassArrow() }
  const stale = navigation.trackingStale
  const reroute = navigation.rerouteFeedback
  const feedbackChanged = reroute !== navRerouteShown
  navRerouteShown = reroute
  if (feedbackChanged || stale !== navStale || navFramePending || navigation.leg?.ride || (!stale && navPanel === 'guidance' && Date.now() - navMapCheckedAt > 10_000)) {
    navMapCheckedAt = Date.now()
    navStale = stale
    navFramePending = false
    void drawNavFrame()
  }
}

function startNavigation(request: NavigationRequest, stopIndex = 0) {
  resumable = null
  navWebDenied = false
  navGpsSource = 'Even'
  navPanel = 'guidance'
  navAction = 'route'
  navStepsPage = 0
  view = 'navigation'
  navDrawnAt = 0
  if (compassEnabled && request.mode !== 'drive' && !demo) void authorizePhoneCompass()
  phone?.render()
  return navigation.start(request, stopIndex)
}

function newRequest(mode: NavigationMode, places: SavedPlace[]) {
  return parseNavigationRequest({ id: 'trip-' + Date.now().toString(36), issuedAt: Date.now(), mode, stops: places.map(toStop) })
}

function goTo(mode: NavigationMode, places: SavedPlace[]) {
  const request = newRequest(mode, places)
  if (!request) return 'Add 1 to 6 valid stops'
  stopDemo()
  for (const place of places) book = remember(book, place)
  void store('places', book)
  void startNavigation(request)
}

function startDemo(mode: NavigationMode) {
  stopDemo()
  navigation.stopNavigation()
  const legs = demoLegs(mode)
  demo = { walker: new DemoWalker(mode), legs, at: Date.now() }
  void startNavigation(demoRequest(mode))
}

function stopDemo() {
  if (!demo) return
  demo = undefined
  if (navigation.request) navigation.stopNavigation()
}

function endNavigation() {
  stopDemo()
  navigation.stopNavigation()
  resumable = null
  void showHome()
}

function readSavedNavigation() {
  if (!navSaved || !Number.isFinite(navSaved.savedAt) || Date.now() - navSaved.savedAt > NAV_RESUME_MS) return null
  const request = parseNavigationRequest(navSaved.request, navSaved.request?.issuedAt)
  if (!request || !Number.isInteger(navSaved.stopIndex) || navSaved.stopIndex < 0 || navSaved.stopIndex >= request.stops.length) return null
  return { request, stopIndex: navSaved.stopIndex }
}

/** Stops the phone location stream and sensors; keeps an unfinished trip resumable for two hours. */
function suspendForExit() {
  navPreserveOnExit = true
  stopDemo()
  navigation.stopNavigation()
  navPreserveOnExit = false
  compassFeed.stop()
  window.removeEventListener('devicemotion', onPhoneMotion)
  void bridge?.stopAppLocationUpdates().catch(() => undefined)
}

// ============ Input ============
type Gesture = 'click' | 'dbl' | 'up' | 'down'
function gestureOf(ev: any): Gesture | null {
  const envs = [ev.sysEvent, ev.textEvent, ev.listEvent].filter(Boolean) as { eventType?: OsEventTypeList }[]
  for (const e of envs) {
    const t = e.eventType ?? OsEventTypeList.CLICK_EVENT // protobuf omits 0 => click
    if (t === OsEventTypeList.DOUBLE_CLICK_EVENT) return 'dbl'
    if (t === OsEventTypeList.SCROLL_TOP_EVENT) return 'up'
    if (t === OsEventTypeList.SCROLL_BOTTOM_EVENT) return 'down'
  }
  for (const e of envs) if ((e.eventType ?? OsEventTypeList.CLICK_EVENT) === OsEventTypeList.CLICK_EVENT) return 'click'
  return null
}

let lastGesture = { t: '', at: 0 }
function onGesture(g: Gesture) {
  if (isHidden()) return
  const now = Date.now()
  if (g !== 'up' && g !== 'down' && g === lastGesture.t && now - lastGesture.at < 250) return
  lastGesture = { t: g, at: now }
  switch (view) {
    case 'error':
      if (g === 'dbl') return void closeApp()
      return void (navigation.request ? drawNavFrame(true) : showHome())
    case 'home': {
      const items = homeItems()
      if (g === 'dbl') return void closeApp()
      if (g === 'click') return items[homeSelection]?.run()
      const before = homeWindow(items.length)
      homeSelection = Math.max(0, Math.min(items.length - 1, homeSelection + (g === 'down' ? 1 : -1)))
      if (homeWindow(items.length) !== before) return refreshHomeRows()
      for (let slot = 0; slot < HOME_ROWS; slot++) {
        const row = homeRow(items, slot)
        void upgrade(2 + slot, 'homerow' + slot, row.content, row.textColor)
      }
      void upgrade(8, 'homefoot', homeFooter(items))
      return
    }
    case 'navigation':
      if (g === 'dbl') return endNavigation()
      if (g === 'click' && navigation.waitingForLocation) { navWebDenied = false; void navigation.refreshLocation(true); return }
      if (g === 'click' && navigation.reached && navigation.stopIndex >= (navigation.request?.stops.length ?? 1) - 1) return endNavigation()
      if (g === 'click' && (navigation.reached || navigation.error)) { navigation.advance(); return }
      if (!navigation.request || !navigation.leg) return
      if (g === 'click') {
        if (navPanel === 'guidance' && navAction === 'reroute') { navWebDenied = false; return void navigation.reroute(true) }
        if (navPanel === 'guidance') {
          navStepsPage = 0
          navPanel = navigation.request.mode === 'transit' && navigation.legs.length ? 'steps' : 'stops'
        } else navPanel = 'guidance'
        return void drawNavFrame(true)
      }
      if (navPanel === 'guidance') {
        const next = g === 'down' ? 'reroute' : 'route'
        if (navAction === next) return
        navAction = next
        for (const item of navigationActions()) {
          if (cachedPage?.text.some(text => text.containerID === item.containerID)) void upgrade(item.containerID!, item.containerName!, item.content ?? '', item.textColor)
        }
        return
      }
      if (navPanel === 'steps') {
        if (g === 'down' && (navStepsPage + 1) * TRANSIT_PAGE_ROWS >= navigation.legs.length) navPanel = 'stops'
        else navStepsPage = Math.max(0, navStepsPage + (g === 'down' ? 1 : -1))
        return void drawNavFrame(true)
      }
  }
}

async function onMenu(id: number) {
  switch (id) {
    case MENU_END: return endNavigation()
    case MENU_NEXT_LEG: if (view === 'navigation') navigation.advanceRide(); return
    case MENU_BRIGHTNESS:
      brightness = brightness >= 4 ? 1 : brightness + 1
      void store('brightness', brightness)
      return void (view === 'navigation' ? drawNavFrame(true) : showHome())
    case MENU_CLOSE: return closeApp()
  }
}

// Exit asks the system to show its confirmation dialog (mode 1). If the user
// confirms, SYSTEM_EXIT_EVENT / pagehide run suspendForExit(); if they cancel,
// the app keeps running untouched.
function closeApp() {
  return withTimeout(bridge.shutDownPageContainer(1), 3000, 'Shutdown').catch(e => log((e as Error).message))
}

// ============ Overlay lifecycle (system overlay: 4 opens, 5 closes) ============
function onOverlayOpen() {
  if (isHidden()) return
  overlayAt = Date.now()
  dropRenders()
  syncPhoneCompass()
}
async function onOverlayClose() {
  if (overlayAt === null) return
  overlayAt = null
  overlayRevision++
  syncPhoneCompass()
  if (view === 'navigation') await drawNavFrame(true)
  else await showHome()
}

// ============ Boot ============
async function main() {
  bridge = await withTimeout(waitForEvenAppBridge(), 25000, 'Bridge connection')
  book = normalizeBook(await load('places'))
  const savedMode = await load<string>('homeMode')
  if (savedMode === 'walk' || savedMode === 'drive' || savedMode === 'transit') homeMode = savedMode
  const savedBrightness = await load<number>('brightness')
  if (typeof savedBrightness === 'number' && savedBrightness >= 1 && savedBrightness <= 4) brightness = savedBrightness
  compassEnabled = (await load<boolean>('phoneCompass')) === true
  navSaved = await load<NonNullable<typeof navSaved>>('navSession')
  resumable = readSavedNavigation()
  if (!resumable && navSaved) { navSaved = null; void store('navSession', null) }

  phone = mountPhone({
    book: () => book,
    setBook: next => { book = next; void store('places', book); refreshHomeRows() },
    mode: () => homeMode,
    setMode: mode => { homeMode = mode; void store('homeMode', mode); refreshHomeRows() },
    near: async () => {
      if (navigation.fix) return navigation.fix
      const fix = await withTimeout(bridge.getAppLocation({ accuracy: AppLocationAccuracy.Low, timeoutMs: 3000 }), 4000, 'Search location').catch(() => null)
      return fix && Number.isFinite(fix.latitude) ? { latitude: fix.latitude, longitude: fix.longitude } as GeoPoint : undefined
    },
    start: (mode, places) => goTo(mode, places),
    stop: () => endNavigation(),
    demo: mode => startDemo(mode),
    compassEnabled: () => compassEnabled,
    setCompass: enabled => {
      compassEnabled = enabled
      void store('phoneCompass', enabled)
      phoneCompass.reset()
      if (enabled) void authorizePhoneCompass()
      syncPhoneCompass()
    },
    recalibrate: () => { phoneCompass.resetCalibration(); void authorizePhoneCompass() },
    status: () => {
      const stop = navigation.stop
      const trip = !navigation.request ? 'No active route'
        : navigation.error ? 'Problem: ' + navigation.error
        : navigation.waitingForLocation ? 'Waiting for accurate GPS' + (navigation.latestAccuracy === undefined ? '' : ' (last ' + Math.round(navigation.latestAccuracy) + ' m)')
        : navigation.reached ? 'Arrived at ' + stop?.name
        : (demo ? 'Demo · ' : '') + NAV_MODES[navigation.request.mode] + ' to ' + stop?.name
      return { active: Boolean(navigation.request), trip, gps: navigation.request ? diag['GPS'] ?? 'starting' : 'off (used only while a route runs)', compass: compassStatus() }
    },
  })

  bridge.onAppLocationChanged(fix => {
    if (demo) return
    if (isUsableNavigationFix(fix)) navGpsSource = 'Even stream'
    void navigation.observe(fix)
  })
  bridge.onEvenHubEvent(ev => {
    if (ev.menuItemClickEvent) return void onMenu(ev.menuItemClickEvent.itemID ?? 0)
    const sys = ev.sysEvent
    if (sys?.eventType === OsEventTypeList.FOREGROUND_ENTER_EVENT) return onOverlayOpen()
    if (sys?.eventType === OsEventTypeList.FOREGROUND_EXIT_EVENT) return void onOverlayClose()
    if (sys?.eventType === OsEventTypeList.ABNORMAL_EXIT_EVENT || sys?.eventType === OsEventTypeList.SYSTEM_EXIT_EVENT) {
      log('Exit event ' + sys.eventType)
      return suspendForExit()
    }
    if (sys?.eventType === OsEventTypeList.IMU_DATA_REPORT || sys?.eventType === OsEventTypeList.LONG_PRESS_EVENT || sys?.eventType === OsEventTypeList.LONG_PRESS_RELEASE_EVENT) return
    const gesture = gestureOf(ev)
    if (gesture) onGesture(gesture)
  })
  document.addEventListener('visibilitychange', () => {
    syncPhoneCompass()
    if (document.visibilityState === 'visible') { recoverPhoneCompass('foreground'); phone?.render() }
  })
  window.addEventListener('pagehide', suspendForExit)
  window.addEventListener('online', () => { navFramePending = true; phone?.render() })
  window.addEventListener('offline', () => { navFramePending = true; phone?.render() })
  await showHome()
  window.setInterval(navTick, 1000)
  log(APP_NAME + ' ' + VERSION + ' ready')
  if (import.meta.env.DEV) void import('./dev-harness.ts').then(m => m.startHarness({
    demo: startDemo, skip: metres => demo?.walker.skip(metres), pause: paused => { if (demo) demo.walker.paused = paused },
    redraw: () => void (view === 'navigation' ? drawNavFrame(true) : showHome()), home: endNavigation,
    gesture: onGesture, panel: panel => { navPanel = panel; navStepsPage = 0; void drawNavFrame(true) },
    setBook: next => { book = next; refreshHomeRows(); phone?.render() }, go: mode => void goTo(mode, [{ name: 'Kurhaus, Scheveningen', latitude: 52.1125, longitude: 4.2843 }]), onRide: () => Boolean(navigation.leg?.ride && navigation.rideStatus()?.onRide), alight: () => navAlightSoon(), flush: () => Promise.allSettled([...screenWrites]),
  }))
}

main().catch(e => { console.error(e); document.getElementById('log')!.textContent = 'Startup failed: ' + (e as Error).message })
