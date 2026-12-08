// Manual check against the live services (not part of npm test): node scripts/live-check.ts
import { planNavigation } from '../src/navigation.ts'
import { searchPlaces } from '../src/geocode.ts'
const from = { latitude: 52.0809, longitude: 4.3240 }
for (const q of ['Kurhaus Scheveningen', 'Lange Voorhout 34 Den Haag', 'Amsterdam Centraal']) {
  const { places, source } = await searchPlaces(q, from)
  console.log('search', q, '->', source, places.slice(0, 2).map(p => p.name + ' (' + p.detail + ')').join(' | '))
}
const to = { latitude: 52.1125, longitude: 4.2843 }
for (const mode of ['walk', 'drive', 'transit'] as const) {
  const legs = await planNavigation(mode, from, to)
  console.log('plan', mode, legs.map(l => l.kind + (l.ride ? ':' + l.ride.line : '') + ':' + l.turns.length + 't').join(', '))
}
