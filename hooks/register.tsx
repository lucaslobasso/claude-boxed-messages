import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, RenderChildren, RenderInput, SessionMessage } from 'claude-code'
import type { MessageRef, Speaker } from '../types'
import { DEFAULT_CLAUDE_COLOR, DEFAULT_TINT, DEFAULT_USER_COLOR, isHex, tint } from './colors'

type Look = {
  bars: boolean
  background: boolean
  shade: string
  user: string
  claude: string
  strength: number
  actions: boolean
}
type RenderEvent = RenderInput<'UserMessage' | 'AssistantMessage'>

// The boxed messages of the conversation, oldest first. A message's render id
// is its transcript row's uuid, so the arrows scroll to a neighbour by its id.
// Change the shape tag when MessageRef changes: a reload keeps the old value.
const order = atom({ plugin: 'boxed-messages', key: 'order' } as const, [], { shape: 'order-1' })

// Which transcript rows get a box: your prompts (not tool results or
// notifications) and Claude's text blocks (not tool-use-only rows).
export const boxedRows = (rows: readonly SessionMessage[]): MessageRef[] =>
  rows.flatMap((row): MessageRef[] => {
    if (!row.uuid || row.text.trim() === '') return []
    if (row.role === 'assistant') return [{ id: row.uuid, who: 'claude' }]
    if (row.toolResults?.length || row.text.trimStart().startsWith('<')) return []
    return [{ id: row.uuid, who: 'user' }]
  })

export type Neighbours = { prev?: string; next?: string; prevOther?: string; nextOther?: string }

// prev/next: the message right before/after. prevOther/nextOther: the closest
// one before/after from the other speaker (your prompt <-> Claude's reply).
export const neighbours = (list: readonly MessageRef[], id: string): Neighbours => {
  const at = list.findIndex(m => m.id === id)
  const who = list[at]?.who
  if (!who) return {}
  const before = list.slice(0, at).reverse()
  const after = list.slice(at + 1)
  return {
    prev: before[0]?.id,
    next: after[0]?.id,
    prevOther: before.find(m => m.who !== who)?.id,
    nextOther: after.find(m => m.who !== who)?.id,
  }
}

async function refreshOrder($: EngineInterface) {
  const rows = await $.session.messages({ last: 4096 })
  if ('deny' in rows) return
  await update($, order, () => boxedRows(rows))
}

// The strip the buttons sit on, the same as claude-actions' row: one dark chip
// per row, each label padded by a space, dim at rest and inverted under the pointer.
const ACTION_STRIP = '#2a2f3a'

// Hover actions, drawn at the right end of the message's empty top and bottom
// padding rows (absolute, so they move nothing). Top: copy, then ↑ and ↑↑;
// bottom: ↓ and ↓↓. The other speaker's arrows are always the rightmost.
// Hidden until the pointer is on the message.
async function drawActions($: EngineInterface, e: RenderEvent, copyText: string, top: number) {
  const { Box, Button } = $.ui.resolve(e)
  const near = neighbours(await read($, order), e.requestId)
  // Line up with the end of the text column (2 columns of right padding).
  const right = 2
  const go = (to: string | undefined, glyph: string, name: string) =>
    to && (
      <Button
        key={`${e.requestId}:${name}`}
        label={` ${glyph} `}
        plain
        dimColor
        onPress={() => $.ui.scroll({ to: { requestId: to }, block: 'start' })}
      />
    )
  const copy = (
    <Button
      key={`${e.requestId}:copy`}
      label=" copy "
      plain
      dimColor
      onPress={async press => {
        const done = await $.ui.copy({ text: copyText, surface: press.surface })
        $.ui.toast(done.isCopied ? 'Message copied' : `Couldn't copy: ${done.reason}`)
      }}
    />
  )
  const strip = { display: 'none', hover: { display: 'flex' }, backgroundColor: ACTION_STRIP, gap: 1 } as const
  return [
    <Box position="absolute" top={top} right={right} {...strip}>
      {copy}
      {go(near.prev, '↑', 'prev')}
      {go(near.prevOther, '↑↑', 'prev-other')}
    </Box>,
    (near.next || near.nextOther) && (
      <Box position="absolute" bottom={0} right={right} {...strip}>
        {go(near.next, '↓', 'next')}
        {go(near.nextOther, '↓↓', 'next-other')}
      </Box>
    ),
  ]
}

// Wide enough for any realistic terminal; the row is clipped to the message width.
const PLAIN_ROW = ' '.repeat(2000)

// The bar is a solid 1-column Box beside the message, in the normal flow (no
// absolute positioning, so it can't leak into other rows while scrolling).
//
// Padding: a terminal cell is about twice as tall as it is wide, so 1 row of
// vertical padding matches 2 columns of horizontal padding.
//
// Claude's replies (engine-drawn): the engine's node starts with a blank spacer
// row. The message column gets 1 row of padding above and below; the top padding
// row is painted back to plain (a row of spaces drawn last), so the engine's
// spacer, now tinted, becomes the visible top padding and the bar starts there.
// The background is the column's own backgroundColor, so the letters inherit it.
async function decorateReply($: EngineInterface, e: RenderEvent, inner: RenderChildren, text: string, look: Look) {
  const { Box, Text } = $.ui.resolve(e)
  const bg = look.background ? tint(look.claude, look.shade, look.strength) : undefined
  // Row 0 is painted plain; the engine's spacer (row 1) is the visible top padding.
  const actions = look.actions ? await drawActions($, e, text, 1) : null
  return (
    <Box key={e.requestId} flexDirection="row">
      {look.bars && (
        <Box width={1} flexShrink={0} flexDirection="column">
          <Box height={1} flexShrink={0} />
          <Box flexGrow={1} backgroundColor={look.claude} />
        </Box>
      )}
      <Box flexDirection="column" flexGrow={1} paddingX={2} paddingTop={1} paddingBottom={1} backgroundColor={bg}>
        {inner}
      </Box>
      {bg && (
        <Box position="absolute" top={0} left={0} right={0} height={1} overflow="hidden">
          <Text>{PLAIN_ROW}</Text>
        </Box>
      )}
      {actions}
    </Box>
  )
}

// Pasted text arrives wrapped as <pasted_content id="N">…</pasted_content id="N">
// (the closing tag repeats the id). The engine's own render hides the wrapper; we
// draw the text ourselves, so drop the tags and the blank edge lines they leave.
const PASTE_TAG = /<\/?pasted_content\b[^>]*>/g

export const unwrapPaste = (text: string): string =>
  text.includes('pasted_content')
    ? text
        .replace(PASTE_TAG, '')
        .replace(/^[ \t]*\r?\n+/, '')
        .replace(/\r?\n[ \t]*$/, '')
    : text

// Your prompts: drawn by the mod itself as plain text (no "> " marker, no engine
// highlight), with our own blank line above and 1 row of padding inside.
async function drawPrompt($: EngineInterface, e: RenderEvent, text: string, look: Look) {
  const { Box, Text } = $.ui.resolve(e)
  const bg = look.background ? tint(look.user, look.shade, look.strength) : undefined
  const actions = look.actions ? await drawActions($, e, text, 0) : null
  return (
    <Box key={e.requestId} flexDirection="row" marginTop={1}>
      {look.bars && <Box width={1} flexShrink={0} backgroundColor={look.user} />}
      <Box flexDirection="column" flexGrow={1} paddingX={2} paddingY={1} backgroundColor={bg}>
        <Text>{text}</Text>
      </Box>
      {actions}
    </Box>
  )
}

const USAGE = 'Usage: /boxed-messages bars | bg | shade | actions   (each toggles; colors and tint strength are in /config)'

export const register: Register = (on, options) => {
  const strength = Number(options.tintStrength)
  const look: Look = {
    bars: options.showBars !== false,
    background: options.showBackground === true,
    shade: options.backgroundShade === 'light' ? 'light' : 'dark',
    user: isHex(options.userColor) ? options.userColor : DEFAULT_USER_COLOR,
    claude: isHex(options.claudeColor) ? options.claudeColor : DEFAULT_CLAUDE_COLOR,
    strength:
      options.tintStrength !== undefined && Number.isFinite(strength) && strength >= 0 && strength <= 1
        ? strength
        : DEFAULT_TINT,
    actions: options.showActions !== false,
  }
  const isOff = !look.bars && !look.background
  const badColors = (['userColor', 'claudeColor'] as const).filter(
    k => options[k] !== undefined && options[k] !== '' && !isHex(options[k]),
  )

  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'boxed-messages',
      description: 'Toggle message bars/background/shade/actions: /boxed-messages bars|bg|shade|actions',
    })
    if (badColors.length) {
      $.ui.toast(`boxed-messages: ${badColors.join(' and ')} must be a #rrggbb color; using the default.`)
    }
    const started = await next(e)
    if (look.actions) await refreshOrder($)
    return started
  })

  // Keep the message order current: add each new prompt and reply as it is
  // stored, and re-read the whole list after every turn (catches a compaction,
  // a rewind or a resume).
  on('session.append', async ($, e, next) => {
    const appended = await next(e)
    if (!look.actions || e.agentId !== undefined) return appended
    const blocks = e.message.content
    const text = typeof blocks === 'string' ? blocks : blocks.map(b => (b.type === 'text' ? b.text : '')).join('')
    const who: Speaker | undefined =
      e.door === 'prompt' && e.origin.kind === 'composer' ? 'user' : e.door === 'response' ? 'claude' : undefined
    if (who && text.trim() !== '') {
      // Never let the arrows' bookkeeping get in the way of storing a message.
      await update($, order, list => (list.some(m => m.id === e.uuid) ? list : [...list, { id: e.uuid, who }])).catch(
        () => undefined,
      )
    }
    return appended
  })

  on('turn.complete', async ($, e, next) => {
    const done = await next(e)
    if (look.actions && e.agentId === undefined) await refreshOrder($)
    return done
  })

  on('command.run', { command: 'boxed-messages' }, async ($, e) => {
    const arg = (typeof e.args === 'string' ? e.args : '').trim().toLowerCase()
    const flip = async (field: string, value: boolean | string, label: string) => {
      const { deny } = await $.config.set({ key: `boxed-messages.${field}`, value })
      return { text: deny ? `Couldn't change ${label}: ${deny}` : `${label}: ${String(value)}` }
    }
    if (arg === 'bars') return flip('showBars', !look.bars, 'Message bars')
    if (arg === 'bg' || arg === 'background') return flip('showBackground', !look.background, 'Message background')
    if (arg === 'shade') return flip('backgroundShade', look.shade === 'light' ? 'dark' : 'light', 'Background shade')
    if (arg === 'actions') return flip('showActions', !look.actions, 'Message actions')
    if (arg !== '' && arg !== 'help') return { text: `Unknown option "${arg}".\n${USAGE}` }
    return {
      text:
        `Bars: ${look.bars ? 'on' : 'off'} · Background: ${look.background ? 'on' : 'off'} ` +
        `(${look.shade}, strength ${look.strength}) · Actions: ${look.actions ? 'on' : 'off'} · Colors: you ${look.user}, Claude ${look.claude}\n${USAGE}`,
    }
  })

  on('ui.render', { component: 'UserMessage' }, async ($, e, next) => {
    if (isOff || e.props.origin.kind !== 'composer') return next(e)
    const text = unwrapPaste(e.props.text)
    if (text.trim() === '') return next(e)
    return drawPrompt($, e, text, look)
  })

  on('ui.render', { component: 'AssistantMessage' }, async ($, e, next) => {
    // Grey summary rows between tool calls aren't real messages, and blocks with
    // no visible text (empty fragments between tool rows) would show a stray bar.
    if (isOff || e.props.isSummary || e.props.text.trim() === '') {
      return next(e)
    }
    // isFirstOfReply false: the engine leaves off the "●" bullet.
    const inner = await next({ ...e, props: { ...e.props, isFirstOfReply: false } })
    return decorateReply($, e, inner, e.props.text, look)
  })
}
