import { test } from 'node:test'
import assert from 'node:assert/strict'
import { destinations, emptyBook, forget, normalizeBook, remember, save, MAX_FAVOURITES, MAX_RECENTS } from '../src/places.ts'

const place = (name: string, latitude = 52.08, longitude = 4.32) => ({ name, latitude, longitude })

test('stored place books are validated', () => {
  const book = normalizeBook({ home: place('Home'), work: { name: 'Bad', latitude: 'x' }, favourites: [place('A'), null, 5], recents: 'nope' })
  assert.equal(book.home?.name, 'Home')
  assert.equal(book.work, undefined)
  assert.equal(book.favourites.length, 1)
  assert.deepEqual(book.recents, [])
  const blank = normalizeBook(null)
  assert.ok(!blank.home && !blank.work && !blank.favourites.length && !blank.recents.length)
})

test('recents keep the newest first, without near-duplicates, and are capped', () => {
  let book = emptyBook()
  for (let i = 0; i < MAX_RECENTS + 3; i++) book = remember(book, place('P' + i, 52 + i / 100))
  assert.equal(book.recents.length, MAX_RECENTS)
  assert.equal(book.recents[0].name, 'P' + (MAX_RECENTS + 2))
  book = remember(book, place('Same spot', 52 + (MAX_RECENTS + 2) / 100 + 0.0001))
  assert.equal(book.recents.length, MAX_RECENTS)
  assert.equal(book.recents[0].name, 'Same spot')
})

test('favourites are capped and Home/Work replace each other', () => {
  let book = emptyBook()
  for (let i = 0; i < MAX_FAVOURITES + 2; i++) book = save(book, place('F' + i, 51 + i / 100), 'favourite')
  assert.equal(book.favourites.length, MAX_FAVOURITES)
  book = save(book, place('Home 1'), 'home')
  book = save(book, place('Home 2', 53), 'home')
  assert.equal(book.home?.name, 'Home 2')
  assert.equal(forget(book, 'home').home, undefined)
  assert.equal(forget(book, 'favourite', 0).favourites.length, MAX_FAVOURITES - 1)
})

test('the glasses list shows Home, Work, favourites then unseen recents', () => {
  let book = save(save(emptyBook(), place('Home'), 'home'), place('Office', 52.1), 'work')
  book = save(book, place('Beach', 52.11, 4.28), 'favourite')
  book = remember(book, place('Home again'))
  book = remember(book, place('Museum', 52.09, 4.31))
  const labels = destinations(book).map(d => d.label)
  assert.deepEqual(labels, ['Home', 'Work', 'Fav · Beach', 'Recent · Museum'])
  assert.equal(destinations(book, 2).length, 2)
})
