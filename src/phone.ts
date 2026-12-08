import { VERSION } from './app-info.ts'
import { searchPlaces, type Place } from './geocode.ts'
import { NAV_MODES, type GeoPoint, type NavigationMode } from './navigation.ts'
import { forget, MAX_STOPS, save, type PlaceBook, type SavedPlace, type Slot } from './places.ts'

export interface PhoneHooks {
  book(): PlaceBook
  setBook(book: PlaceBook): void
  mode(): NavigationMode
  setMode(mode: NavigationMode): void
  near(): Promise<GeoPoint | undefined>
  start(mode: NavigationMode, places: SavedPlace[]): string | void
  stop(): void
  demo(mode: NavigationMode): void
  compassEnabled(): boolean
  setCompass(enabled: boolean): void
  recalibrate(): void
  status(): { active: boolean; trip: string; gps: string; compass: string }
}
export interface PhoneView { render(): void; log(text: string): void }

type Child = Node | string | false | null | undefined
function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> & { class?: string } = {}, ...children: Child[]) {
  const node = document.createElement(tag)
  const { class: className, ...rest } = props
  if (className) node.className = className
  Object.assign(node, rest)
  for (const child of children) if (child) node.append(child)
  return node
}
const button = (label: string, onclick: () => void, className = '') => h('button', { type: 'button', textContent: label, onclick, class: className })
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T

export function mountPhone(hooks: PhoneHooks): PhoneView {
  let results: Place[] = []
  let trip: SavedPlace[] = []
  let message = ''

  const asSaved = (place: Place | SavedPlace): SavedPlace => ({ latitude: place.latitude, longitude: place.longitude, name: place.name, ...(place.detail ? { detail: place.detail } : {}) })
  const go = (places: SavedPlace[]) => {
    const error = hooks.start(hooks.mode(), places)
    message = error || 'Started. Look at your glasses.'
    if (!error) trip = []
    render()
  }
  const addStop = (place: SavedPlace) => {
    if (trip.length >= MAX_STOPS) { message = 'A route can have up to ' + MAX_STOPS + ' stops'; return render() }
    trip = [...trip, place]
    message = ''
    render()
  }
  const saveAs = (place: SavedPlace, slot: Slot) => {
    hooks.setBook(save(hooks.book(), place, slot))
    message = 'Saved ' + place.name + ' as ' + (slot === 'favourite' ? 'a favourite' : slot === 'home' ? 'Home' : 'Work')
    render()
  }

  const placeRow = (place: SavedPlace, title: string, extra: Child[] = []) => h('li', { class: 'place' },
    h('div', { class: 'place-text' }, h('strong', { textContent: title }), place.detail || title !== place.name ? h('span', { textContent: title !== place.name ? place.name : place.detail ?? '' }) : null),
    h('div', { class: 'actions' }, button('Go', () => go([place]), 'primary'), button('+ Stop', () => addStop(place)), ...extra))

  const saveMenu = (place: SavedPlace) => {
    const select = h('select', { ariaLabel: 'Save place', onchange: () => { if (select.value) saveAs(place, select.value as Slot) } },
      h('option', { value: '', textContent: 'Save as…' }), h('option', { value: 'home', textContent: 'Home' }),
      h('option', { value: 'work', textContent: 'Work' }), h('option', { value: 'favourite', textContent: 'Favourite' }))
    return select
  }

  function render() {
    const status = hooks.status()
    $('status-trip').textContent = status.trip
    $('status-gps').textContent = 'GPS: ' + status.gps
    $('end-route').hidden = !status.active
    $('message').textContent = message
    for (const input of document.querySelectorAll<HTMLInputElement>('input[name=mode]')) input.checked = input.value === hooks.mode()

    $('results').replaceChildren(...results.map(place => placeRow(asSaved(place), place.name, [saveMenu(asSaved(place))])))
    $('results').previousElementSibling?.toggleAttribute('hidden', !results.length)

    const tripList = $('trip-stops')
    tripList.replaceChildren(...trip.map((place, i) => h('li', { class: 'place' },
      h('div', { class: 'place-text' }, h('strong', { textContent: (i + 1) + '. ' + place.name }), place.detail ? h('span', { textContent: place.detail }) : null),
      h('div', { class: 'actions' }, button('Remove', () => { trip = trip.filter((_, j) => j !== i); render() })))))
    $('trip').hidden = !trip.length
    $('trip-start').textContent = 'Start ' + NAV_MODES[hooks.mode()].toLowerCase() + ' route (' + trip.length + (trip.length === 1 ? ' stop)' : ' stops)')

    const book = hooks.book()
    const saved: HTMLElement[] = []
    for (const slot of ['home', 'work'] as const) {
      const place = book[slot]
      const title = slot === 'home' ? 'Home' : 'Work'
      saved.push(place ? placeRow(place, title, [button('Remove', () => hooks.setBook(forget(hooks.book(), slot)) ?? render())])
        : h('li', { class: 'place empty', textContent: title + ': search for a place, then choose “Save as… ' + title + '”' }))
    }
    book.favourites.forEach((place, i) => saved.push(placeRow(place, place.name, [button('Remove', () => hooks.setBook(forget(hooks.book(), 'favourite', i)) ?? render())])))
    $('saved').replaceChildren(...saved)
    $('recents').replaceChildren(...book.recents.map((place, i) => placeRow(place, place.name, [saveMenu(place), button('Remove', () => hooks.setBook(forget(hooks.book(), 'recent', i)) ?? render())])))
    $('recents-title').hidden = !book.recents.length

    $<HTMLInputElement>('compass').checked = hooks.compassEnabled()
    $('compass-recalibrate').hidden = !hooks.compassEnabled()
    $('compass-status').textContent = status.compass
  }

  $<HTMLFormElement>('search').addEventListener('submit', async event => {
    event.preventDefault()
    const input = $<HTMLInputElement>('query')
    const submit = $<HTMLButtonElement>('search-button')
    submit.disabled = true
    message = 'Searching…'
    render()
    try {
      const { places, source } = await searchPlaces(input.value, await hooks.near())
      results = places
      message = places.length ? places.length + ' results' + (source === 'cache' ? '' : ' · ' + source) : 'No places found. Try a street, a stop or "lat, lon"'
    } catch (e) {
      results = []
      message = (e as Error).message
    } finally {
      submit.disabled = false
      render()
    }
  })
  for (const input of document.querySelectorAll<HTMLInputElement>('input[name=mode]')) {
    input.addEventListener('change', () => { if (input.checked) { hooks.setMode(input.value as NavigationMode); render() } })
  }
  $('trip-start').addEventListener('click', () => go(trip))
  $('trip-clear').addEventListener('click', () => { trip = []; render() })
  $('end-route').addEventListener('click', () => { hooks.stop(); message = 'Route ended'; render() })
  $<HTMLInputElement>('compass').addEventListener('change', event => { hooks.setCompass((event.target as HTMLInputElement).checked); render() })
  $('compass-recalibrate').addEventListener('click', () => { hooks.recalibrate(); render() })
  for (const node of document.querySelectorAll<HTMLButtonElement>('[data-demo]')) {
    node.addEventListener('click', () => { hooks.demo(node.dataset.demo as NavigationMode); message = 'Demo started on the glasses'; render() })
  }
  $('version').textContent = 'Version ' + VERSION
  render()
  window.setInterval(() => { if (document.visibilityState === 'visible') render() }, 2000)
  return { render, log: text => { $('log').textContent = text } }
}
