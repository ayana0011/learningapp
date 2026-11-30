// node --test helper/cardlib.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import { applyImageResult, extractImageReply, findJson } from './cardlib.mjs'

const reply = '説明\n```json\n{"text":"다들 고마워","ja":"みんなありがとう","notes":["다들 はくだけた「みんな」"],"items":[{"k":"다들 고마워","j":"みんなありがとう","p":"タドゥル コマウォ","w":[{"k":"다들","j":"みんな","p":"タドゥル"},{"k":"고마워","j":"ありがとう","p":"コマウォ","b":"고맙다"}]}]}\n```'

test('extractImageReply', () => {
  const r = extractImageReply(reply)
  assert.deepEqual(r.errors, [])
  assert.equal(r.note.text, '다들 고마워')
  assert.equal(r.items[0].w[1].b, '고맙다')
  assert.equal(findJson('x {"a":"}"} y'), '{"a":"}"}')
})

test('applyImageResult: 解説・カード・単語を書き込む', () => {
  const state = {
    sources: [{ uid: 's1', title: '画像', kind: 'image', lines: [], aiStatus: 'pending', updatedAt: 1 }],
    decks: [{ uid: 'd1', sourceUid: 's1', title: '画像', range: [0, 0], updatedAt: 1 }],
    cards: [{ uid: 'c0', deckUid: 'dX', k: '안녕', j: 'やあ', p: '', w: [], order: 1, due: 0, stage: 0, reps: 0 }],
    words: [{ uid: 'w0', base: '고맙다', k: '고맙다', j: '', p: '', examples: [{ sentence: '고마워요' }], createdAt: 0, due: 0, stage: 0, reps: 0, updatedAt: 1 }],
  }
  const r = applyImageResult(state, 's1', extractImageReply(reply), 100)
  assert.deepEqual(r, { added: 1, words: 2 })
  assert.equal(state.sources[0].aiStatus, 'done')
  assert.equal(state.sources[0].updatedAt, 100)
  assert.deepEqual(state.sources[0].lines, [{ text: '다들 고마워' }])
  assert.deepEqual(state.decks[0].range, [0, 1])
  const card = state.cards.find((c) => c.k === '다들 고마워')
  assert.equal(card.deckUid, 'd1')
  assert.equal(card.order, 1)
  // 既存の単語には例文と意味が足される
  const w = state.words.find((x) => x.base === '고맙다')
  assert.equal(w.j, 'ありがとう')
  assert.equal(w.examples.length, 2)
  assert.ok(state.words.find((x) => x.base === '다들'))
  // もう一度書き込んでもカードは増えない
  assert.deepEqual(applyImageResult(state, 's1', extractImageReply(reply), 200).added, 0)
})
