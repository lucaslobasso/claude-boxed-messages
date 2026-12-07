// State contract of boxed-messages: the boxed messages of the conversation, in
// order, so each message's arrows know where the previous and next ones are.
export type Speaker = 'user' | 'claude'
export type MessageRef = { id: string; who: Speaker }

declare module 'claude-code' {
  interface PluginState {
    'boxed-messages': { order: Shaped<MessageRef[]> }
  }
}
