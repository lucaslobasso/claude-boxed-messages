import { expect, test } from 'claude-code/testing'
import { boxedRows, neighbours } from '../hooks/register'

// The hover arrows: ↑/↓ go to the message right before/after, ↑↑/↓↓ to the
// closest one from the other speaker. An arrow with nowhere to go is not drawn.
const list = [
  { id: 'u1', who: 'user' as const },
  { id: 'c1', who: 'claude' as const },
  { id: 'c2', who: 'claude' as const },
  { id: 'u2', who: 'user' as const },
  { id: 'c3', who: 'claude' as const },
]

test('middle of a reply: next block, and the next prompt for the other speaker', () => {
  expect(neighbours(list, 'c1')).toEqual({ prev: 'u1', next: 'c2', prevOther: 'u1', nextOther: 'u2' })
})

test('first and last messages have no arrows past the ends', () => {
  expect(neighbours(list, 'u1')).toEqual({ prev: undefined, next: 'c1', prevOther: undefined, nextOther: 'c1' })
  expect(neighbours(list, 'c3')).toEqual({ prev: 'u2', next: undefined, prevOther: 'u2', nextOther: undefined })
})

test('a message not in the list (a prompt still being sent) gets no arrows', () => {
  expect(neighbours(list, 'placeholder')).toEqual({})
})

test('only prompts and text replies are boxed rows', () => {
  const rows = [
    { uuid: 'a', role: 'user', text: 'hello', toolUses: [] },
    { uuid: 'b', role: 'assistant', text: '', toolUses: [{}] },
    { uuid: 'c', role: 'user', text: 'ok', toolUses: [], toolResults: [{}] },
    { uuid: 'd', role: 'assistant', text: 'Done.', toolUses: [] },
    { uuid: 'e', role: 'user', text: '<task-notification>…', toolUses: [] },
    { role: 'user', text: 'no uuid', toolUses: [] },
  ]
  expect(boxedRows(rows as any)).toEqual([
    { id: 'a', who: 'user' },
    { id: 'd', who: 'claude' },
  ])
})
