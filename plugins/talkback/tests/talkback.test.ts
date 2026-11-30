import { expect, mock, test } from 'claude-code/testing'

import { firstSentences, languageName, normalizeLocale, plain } from '../hooks/register'

type On = Parameters<Parameters<typeof test>[1]>[1]

// As on a host where osascript cannot start: talkback falls back to $.audio.speak.
function noSpeakScript(on: On): void {
  on('process.spawn', async function* () {
    throw new Error('osascript: not found')
  })
  on('ui.log', () => ({ value: undefined }))
}

// As on a Mac: records each text speak.js is asked to say.
function speakScript(on: On, spoken: string[], code = 0): void {
  on('process.spawn', async function* (_, e) {
    expect(e.argv.slice(0, 3)).toEqual(['osascript', '-l', 'JavaScript'])
    expect(e.argv[3].endsWith('hooks/speak.js')).toBe(true)
    spoken.push(e.argv[4])
    yield { stream: 'stdout', text: 'es com.apple.siri.natural.Carmen\n' }
    return { value: { code, signal: null } }
  })
  on('ui.log', () => ({ value: undefined }))
}

test('on a Mac it speaks through speak.js, the Spoken Content voice, not $.audio.speak', async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  mock.env(on, {})
  const scripted: string[] = []
  const said: string[] = []
  speakScript(on, scripted)
  on('audio.speak', (_, e) => {
    said.push(e.text)
    return { value: { via: 'system' } }
  })
  on('turn.complete', () => ({ text: '' }))

  await $.turn.complete({ answer: 'Listo, ya funciona.', durationMs: 5000, isAborted: false, turnId: 't1', reason: 'answer' })
  await clock.advance(10)
  expect(scripted).toEqual(['Listo, ya funciona.'])
  expect(said).toEqual([])
})

test('when speak.js fails, $.audio.speak says it instead', async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  mock.env(on, {})
  const scripted: string[] = []
  const said: string[] = []
  speakScript(on, scripted, 1)
  on('audio.speak', (_, e) => {
    said.push(e.text)
    return { value: { via: 'system' } }
  })
  on('turn.complete', () => ({ text: '' }))

  await $.turn.complete({ answer: 'Done.', durationMs: 5000, isAborted: false, turnId: 't1', reason: 'answer' })
  await clock.advance(10)
  expect(scripted).toEqual(['Done.'])
  expect(said).toEqual(['Done.'])
})

test('markdown becomes plain speakable sentences', async () => {
  const md = [
    '## Done',
    'Fixed the crash in [LoginView.swift](Sources/LoginView.swift:42) — the `token` was nil.',
    '',
    '- Added a guard',
    '- Ran the tests: **all green** ✅',
    '',
    '```swift',
    'guard let token else { return }',
    '```',
    'See https://example.com/pr/12 for the diff.',
  ].join('\n')
  const text = plain(md)
  expect(text).not.toContain('```')
  expect(text).not.toContain('https://')
  expect(text).not.toContain('Sources/')
  expect(text).not.toContain('**')
  expect(text).toContain('Fixed the crash in the file')
  expect(text).toContain('Added a guard.')
  expect(firstSentences(text, 60)).toBe('Done. Fixed the crash in the file — the token was nil.')
})

test('a short answer is spoken at the end of a main-loop turn, not a subagent one', async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  mock.env(on, { CLAUDE_CODE_SESSION_ATTENDED: '1', CLAUDE_CODE_ENTRYPOINT: 'claude-desktop' })
  const spoken: string[] = []
  noSpeakScript(on)
  on('audio.speak', (_, e) => {
    spoken.push(e.text)
    return { value: { via: 'system' } }
  })
  on('turn.complete', () => ({ text: '' }))

  await $.turn.complete({ answer: 'All **tests** pass now.', durationMs: 5000, isAborted: false, turnId: 't1', reason: 'answer' })
  await $.turn.complete({ answer: 'Subagent report.', durationMs: 5000, isAborted: false, turnId: 't2', agentId: 'a1', reason: 'answer' })
  await clock.advance(10)
  expect(spoken).toEqual(['All tests pass now.'])
})

test('/talkback off silences it, and settings persist in the store', async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  mock.env(on, {})
  const spoken: string[] = []
  noSpeakScript(on)
  on('audio.speak', (_, e) => {
    spoken.push(e.text)
    return { value: { via: 'system' } }
  })
  on('turn.complete', () => ({ text: '' }))

  const off = await $.command.run({ command: 'talkback', args: 'off' })
  expect(off.text).toContain('OFF')
  await $.turn.complete({ answer: 'Done.', durationMs: 5000, isAborted: false, turnId: 't1', reason: 'answer' })
  await clock.advance(10)
  expect(spoken).toEqual([])

  const after = await $.command.run({ command: 'talkback', args: 'after 30' })
  expect(after.text).toContain('30s or longer')
  await $.command.run({ command: 'talkback', args: 'on' })
  await $.turn.complete({ answer: 'Quick one.', durationMs: 2000, isAborted: false, turnId: 't2', reason: 'answer' })
  await $.turn.complete({ answer: 'Long one.', durationMs: 45000, isAborted: false, turnId: 't3', reason: 'answer' })
  await clock.advance(10)
  expect(spoken).toEqual(['Long one.'])
})

test('unattended runs never speak', async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  mock.env(on, { CLAUDE_CODE_SESSION_ATTENDED: '0' })
  const spoken: string[] = []
  noSpeakScript(on)
  on('audio.speak', (_, e) => {
    spoken.push(e.text)
    return { value: { via: 'system' } }
  })
  on('turn.complete', () => ({ text: '' }))

  await $.turn.complete({ answer: 'Scheduled job done.', durationMs: 5000, isAborted: false, turnId: 't1', reason: 'answer' })
  await clock.advance(10)
  expect(spoken).toEqual([])
})

test('a long answer is rewritten for speech by Haiku, and falls back to first sentences if that fails', async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  mock.env(on, {})
  const spoken: string[] = []
  const asked: string[] = []
  let isModelUp = true
  noSpeakScript(on)
  on('audio.speak', (_, e) => {
    spoken.push(e.text)
    return { value: { via: 'system' } }
  })
  on('model.complete', (_, e) => {
    asked.push(e.model)
    return {
      value: isModelUp
        ? { isAnswered: true, text: 'I fixed the login crash and the tests pass.', usage: { input_tokens: 1, output_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 } }
        : { isAnswered: false, reason: 'empty-reply', usage: { input_tokens: 1, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 } },
    }
  })
  on('turn.complete', () => ({ text: '' }))

  const long = 'Fixed the login crash. ' + 'More detail here about what changed and why it matters. '.repeat(12) + '\n```swift\nlet x = 1\n```'
  await $.turn.complete({ answer: long, durationMs: 5000, isAborted: false, turnId: 't1', reason: 'answer' })
  await clock.advance(10)
  isModelUp = false
  await $.turn.complete({ answer: long, durationMs: 5000, isAborted: false, turnId: 't2', reason: 'answer' })
  await clock.advance(10)
  expect(asked).toEqual(['haiku', 'haiku'])
  expect(spoken[0]).toBe('I fixed the login crash and the tests pass.')
  expect(spoken[1].startsWith('Fixed the login crash.')).toBe(true)
  expect(spoken[1].length).toBeLessThan(300)
})

test('the fallback never names a voice, and /talkback has no voice setting', async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on, { 'settings-1': { isOn: true, voice: 'Fred' } }) // a voice an earlier version stored
  mock.env(on, {})
  const voices: (string | undefined)[] = []
  noSpeakScript(on)
  on('audio.speak', (_, e) => {
    voices.push(e.voice)
    return { value: { via: 'system' } }
  })
  on('turn.complete', () => ({ text: '' }))

  await $.turn.complete({ answer: 'Done.', durationMs: 5000, isAborted: false, turnId: 't1', reason: 'answer' })
  await clock.advance(10)
  const unknown = await $.command.run({ command: 'talkback', args: 'voice Fred' })
  expect(unknown.text).toContain('Usage')
  expect(voices).toEqual([undefined])
})

// As on a Mac: records what speak.js is asked, the text and any locale after it.
function speakScriptArgs(on: On, calls: string[][]): void {
  on('process.spawn', async function* (_, e) {
    calls.push(e.argv.slice(4))
    return { value: { code: 0, signal: null } }
  })
  on('ui.log', () => ({ value: undefined }))
}

const USAGE_0 = { input_tokens: 1, output_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 }

test('locales are tidied and named, and anything else is refused', async () => {
  expect(normalizeLocale('es_es')).toBe('es-ES')
  expect(normalizeLocale('PT-br')).toBe('pt-BR')
  expect(normalizeLocale('de')).toBe('de')
  expect(normalizeLocale('zh-hant-tw')).toBe('zh-Hant-TW')
  expect(normalizeLocale('spanish')).toBeUndefined()
  expect(normalizeLocale('es-ES; rm -rf')).toBeUndefined()
  expect(languageName('es-ES')).toContain('Spanish')
})

test('/talkback language sets a locale, refuses a non-locale, and auto turns translation off', async ($, on) => {
  mock.store(on)
  mock.env(on, {})
  const set = await $.command.run({ command: 'talkback', args: 'language es_es' })
  expect(set.text).toContain('Spanish')
  expect(set.text).toContain('(es-ES), Haiku translates every recap')
  const bad = await $.command.run({ command: 'talkback', args: 'language spanish' })
  expect(bad.text).toContain("isn't a locale")
  const still = await $.command.run({ command: 'talkback', args: 'language' })
  expect(still.text).toContain('es-ES')
  const auto = await $.command.run({ command: 'talkback', args: 'language auto' })
  expect(auto.text).toContain('auto (each recap in the answer')
})

test('with a language set, an English answer is spoken in that language, with its locale', async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on, { 'settings-1': { isOn: true, language: 'es-ES' } })
  mock.env(on, {})
  const calls: string[][] = []
  const systems: string[] = []
  speakScriptArgs(on, calls)
  on('model.complete', (_, e) => {
    systems.push(e.system ?? '')
    return { value: { isAnswered: true, text: 'He arreglado el fallo del inicio de sesión.', usage: USAGE_0 } }
  })
  on('turn.complete', () => ({ text: '' }))

  // Long: the smart summary, told to speak Spanish.
  const long = 'Fixed the login crash. ' + 'More detail about what changed. '.repeat(15)
  await $.turn.complete({ answer: long, durationMs: 5000, isAborted: false, turnId: 't1', reason: 'answer' })
  await clock.advance(10)
  // Short: no rewrite, but still translated.
  await $.turn.complete({ answer: 'All tests pass.', durationMs: 5000, isAborted: false, turnId: 't2', reason: 'answer' })
  await clock.advance(10)

  expect(systems[0]).toMatch(/Speak in .*Spanish.* \(es-ES\), translating the reply/)
  expect(systems[1]).toMatch(/Translate the text into .*Spanish.* \(es-ES\)/)
  expect(calls).toEqual([
    ['He arreglado el fallo del inicio de sesión.', 'es-ES'],
    ['He arreglado el fallo del inicio de sesión.', 'es-ES'],
  ])
})

test('quick mode with a language translates the first sentences; a failed call speaks them untranslated with no locale', async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on, { 'settings-1': { isOn: true, language: 'de', summary: 'quick' } })
  mock.env(on, {})
  const calls: string[][] = []
  let isModelUp = true
  speakScriptArgs(on, calls)
  on('model.complete', () => ({
    value: isModelUp
      ? { isAnswered: true, text: 'Alle Tests laufen.', usage: USAGE_0 }
      : { isAnswered: false, reason: 'empty-reply', usage: USAGE_0 },
  }))
  on('turn.complete', () => ({ text: '' }))

  await $.turn.complete({ answer: 'All tests pass.', durationMs: 5000, isAborted: false, turnId: 't1', reason: 'answer' })
  await clock.advance(10)
  isModelUp = false
  await $.turn.complete({ answer: 'All tests pass.', durationMs: 5000, isAborted: false, turnId: 't2', reason: 'answer' })
  await clock.advance(10)
  expect(calls).toEqual([['Alle Tests laufen.', 'de'], ['All tests pass.']])
})

test('auto never calls the model for a short answer and sends no locale', async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  mock.env(on, {})
  const calls: string[][] = []
  let modelCalls = 0
  speakScriptArgs(on, calls)
  on('model.complete', () => {
    modelCalls++
    return { value: { isAnswered: true, text: 'x', usage: USAGE_0 } }
  })
  on('turn.complete', () => ({ text: '' }))

  await $.turn.complete({ answer: 'Listo, ya funciona.', durationMs: 5000, isAborted: false, turnId: 't1', reason: 'answer' })
  await clock.advance(10)
  expect(modelCalls).toBe(0)
  expect(calls).toEqual([['Listo, ya funciona.']])
})
