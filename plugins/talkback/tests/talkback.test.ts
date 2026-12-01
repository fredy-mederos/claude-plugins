import { expect, mock, test } from 'claude-code/testing'

import { firstSentences, isFromPerson, languageName, normalizeLocale, parseSpeech, plain, withoutIds } from '../hooks/register'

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
type SpeakOptions = { thread: string; intro?: string; isLong: boolean; mic: boolean }

// Records what speak.js is asked to say: [text] or [text, locale], and its options.
function speakScriptArgs(on: On, calls: string[][], options: SpeakOptions[] = []): void {
  on('process.spawn', async function* (_, e) {
    const [text, locale, json] = e.argv.slice(4)
    calls.push(locale ? [text, locale] : [text])
    options.push(JSON.parse(json) as SpeakOptions)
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
  expect(set.text).toContain('(es-ES), Haiku speaks every recap in it')
  const bad = await $.command.run({ command: 'talkback', args: 'language spanish' })
  expect(bad.text).toContain("isn't a locale")
  const still = await $.command.run({ command: 'talkback', args: 'language' })
  expect(still.text).toContain('es-ES')
  const auto = await $.command.run({ command: 'talkback', args: 'language auto' })
  expect(auto.text).toContain('auto (each recap in the answer')
})

// Haiku as the tests need it: records each request's system prompt and answers `text`.
function haiku(on: On, systems: string[], text = "Yes, this is doable.", isUp: () => boolean = () => true): void {
  on('model.complete', (_, e) => {
    systems.push(e.system ?? '')
    return {
      value: isUp()
        ? { isAnswered: true, text, usage: USAGE_0 }
        : { isAnswered: false, reason: 'empty-reply', usage: USAGE_0 },
    }
  })
}

// The Mac account's full name, as `id -F` prints it.
function account(on: On, runs: string[][], name: string | undefined): void {
  on('process.run', (_, e) => {
    runs.push([...e.argv])
    return {
      value: name === undefined
        ? { exitCode: 1, stdout: '', stderr: 'no name', isStdoutTruncated: false, isStderrTruncated: false }
        : { exitCode: 0, stdout: `${name}\n`, stderr: '', isStdoutTruncated: false, isStderrTruncated: false },
    }
  })
}

test('every recap is one Haiku call that speaks to you directly, short answers included', async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  mock.env(on, {})
  const calls: string[][] = []
  const systems: string[] = []
  const runs: string[][] = []
  speakScriptArgs(on, calls)
  haiku(on, systems)
  account(on, runs, 'Fredy Mederos')
  on('turn.complete', () => ({ text: '' }))

  await $.turn.complete({ answer: 'I told Fredy this was doable.', durationMs: 5000, isAborted: false, turnId: 't1', reason: 'answer' })
  await clock.advance(10)
  expect(systems.length).toBe(1)
  expect(systems[0]).toContain('Talk straight to the developer')
  expect(systems[0]).toContain('You are speaking to Fredy Mederos.')
  expect(systems[0]).toContain('"I told Fredy it is doable" becomes "Yes, it\'s doable"')
  expect(runs).toEqual([['id', '-F']])
  expect(systems[0]).toContain("Speak in the reply's own language.")
  expect(calls).toEqual([['Yes, this is doable.']]) // auto: no locale, speak.js detects it
})

test('with a language set, the same one call writes the recap in that language, and the locale picks the voice', async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on, { 'settings-1': { isOn: true, language: 'es-ES' } })
  mock.env(on, {})
  const calls: string[][] = []
  const systems: string[] = []
  let isUp = true
  speakScriptArgs(on, calls)
  haiku(on, systems, 'Sí, se puede hacer.', () => isUp)
  on('turn.complete', () => ({ text: '' }))

  await $.turn.complete({ answer: 'I told the user it is doable.', durationMs: 5000, isAborted: false, turnId: 't1', reason: 'answer' })
  await clock.advance(10)
  isUp = false
  await $.turn.complete({ answer: 'All tests pass.', durationMs: 5000, isAborted: false, turnId: 't2', reason: 'answer' })
  await clock.advance(10)

  expect(systems.length).toBe(2)
  expect(systems[0]).toMatch(/Speak in .*Spanish.* \(es-ES\), translating the reply/)
  expect(systems[0]).toContain('Talk straight to the developer')
  // The second call failed: the answer as written, with no locale.
  expect(calls).toEqual([['Sí, se puede hacer.', 'es-ES'], ['All tests pass.']])
})

test('quick mode never calls the model, even with a language set', async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on, { 'settings-1': { isOn: true, language: 'de', summary: 'quick' } })
  mock.env(on, {})
  const calls: string[][] = []
  const systems: string[] = []
  speakScriptArgs(on, calls)
  haiku(on, systems)
  on('turn.complete', () => ({ text: '' }))

  await $.turn.complete({ answer: 'I told the user **all tests** pass.', durationMs: 5000, isAborted: false, turnId: 't1', reason: 'answer' })
  await clock.advance(10)
  const test1 = await $.command.run({ command: 'talkback', args: 'test' })
  expect(test1.text).toContain('German')
  await clock.advance(10)
  expect(systems).toEqual([])
  expect(calls[0]).toEqual(['I told the user all tests pass.'])
  expect(calls[1]).toEqual(['Talkback is working. I will say a short recap like this when I finish.'])
  const status = await $.command.run({ command: 'talkback', args: 'status' })
  expect(status.text).toContain('no model call, no translation')
})

test('/talkback test speaks in your language, asking Haiku once per language', async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on, { 'settings-1': { isOn: true, language: 'es-MX' } })
  mock.env(on, {})
  const calls: string[][] = []
  const systems: string[] = []
  speakScriptArgs(on, calls)
  haiku(on, systems, 'Talkback ya funciona.')

  await $.command.run({ command: 'talkback', args: 'test' })
  await clock.advance(10)
  await $.command.run({ command: 'talkback', args: 'test' })
  await clock.advance(10)
  expect(systems.length).toBe(1)
  expect(calls).toEqual([['Talkback ya funciona.', 'es-MX'], ['Talkback ya funciona.', 'es-MX']])
})

test('the old perspective command is gone', async ($, on) => {
  mock.store(on)
  mock.env(on, {})
  const r = await $.command.run({ command: 'talkback', args: 'perspective as-is' })
  expect(r.text).toContain('Usage')
})

test('/talkback name says who Haiku speaks to, and sets it', async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  mock.env(on, {})
  const systems: string[] = []
  const runs: string[][] = []
  speakScriptArgs(on, [])
  haiku(on, systems)
  account(on, runs, 'Fredy Mederos')
  on('turn.complete', () => ({ text: '' }))

  const shown = await $.command.run({ command: 'talkback', args: 'name' })
  expect(shown.text).toContain('speaking to Fredy Mederos (your Mac account')

  const set = await $.command.run({ command: 'talkback', args: 'name  Freddy   M' })
  expect(set.text).toContain('name      Freddy M')
  const bad = await $.command.run({ command: 'talkback', args: 'name <script>' })
  expect(bad.text).toContain('A name is letters')

  await $.turn.complete({ answer: 'I sent Freddy the data.', durationMs: 5000, isAborted: false, turnId: 't1', reason: 'answer' })
  await clock.advance(10)
  expect(systems[0]).toContain('You are speaking to Freddy M.')
  expect(systems[0]).toContain('as "Freddy" or "Freddy M"')

  const auto = await $.command.run({ command: 'talkback', args: 'name auto' })
  expect(auto.text).toContain("auto (your Mac account's name)")
})

test('with no name found, the prompt still says to speak to "you"', async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  mock.env(on, {})
  const systems: string[] = []
  speakScriptArgs(on, [])
  haiku(on, systems)
  account(on, [], undefined)
  on('turn.complete', () => ({ text: '' }))

  await $.turn.complete({ answer: 'I told the user it works.', durationMs: 5000, isAborted: false, turnId: 't1', reason: 'answer' })
  await clock.advance(10)
  expect(systems[0]).toContain('Talk straight to the developer')
  expect(systems[0]).not.toContain('You are speaking to')
})

// The agents the engine tracks, as $.agent.list answers them.
function agents(on: On, list: { id: string; description: string; type: string; spawnedBy?: string }[]): void {
  on('agent.list', () => ({ value: list.map(a => ({ status: 'completed', kind: 'local_agent', ...a })) as never }))
}

test('subagents are silent by default', async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  mock.env(on, {})
  const calls: string[][] = []
  const systems: string[] = []
  speakScriptArgs(on, calls)
  haiku(on, systems)
  agents(on, [{ id: 'a1', description: 'Find the login code', type: 'Explore' }])
  on('turn.complete', () => ({ text: '' }))

  await $.turn.complete({ answer: 'The login code is in auth.ts.', durationMs: 5000, isAborted: false, turnId: 't1', reason: 'answer', agentId: 'a1' })
  await clock.advance(10)
  expect(systems).toEqual([])
  expect(calls).toEqual([])
  const status = await $.command.run({ command: 'talkback', args: 'status' })
  expect(status.text).toContain('subagents off (only the main answer is spoken)')
})

test('with subagents on, each subagent says it finished and what it found, in turn', async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  mock.env(on, {})
  const calls: string[][] = []
  const prompts: string[] = []
  speakScriptArgs(on, calls)
  account(on, [], 'Fredy Mederos')
  agents(on, [
    { id: 'a1', description: 'Find the login code', type: 'Explore' },
    { id: 'a2', description: 'Check the tests', type: 'general-purpose' },
    { id: 'p1', description: 'Review the diff', type: 'general-purpose', spawnedBy: 'some-plugin' },
  ])
  let n = 0
  on('model.complete', (_, e) => {
    prompts.push(e.prompt)
    n += 1
    return { value: { isAnswered: true, text: `Agent ${n} finished.`, usage: USAGE_0 } }
  })
  on('turn.complete', () => ({ text: '' }))

  const set = await $.command.run({ command: 'talkback', args: 'subagents on' })
  expect(set.text).toContain('subagents on (also speak when a subagent finishes)')

  for (const agentId of ['a1', 'a2', 'p1']) {
    await $.turn.complete({ answer: 'Found it in the auth module.', durationMs: 5000, isAborted: false, turnId: `t-${agentId}`, reason: 'answer', agentId })
  }
  await clock.advance(1000)

  // The plugin's own agent stays silent; the two others are spoken one after the other.
  expect(prompts.length).toBe(2)
  expect(prompts[0]).toContain('a helper agent (its task: "Find the login code")')
  expect(prompts[0]).toContain('Found it in the auth module.')
  expect(prompts[1]).toContain('"Check the tests"')
  expect(calls).toEqual([['Agent 1 finished.'], ['Agent 2 finished.']])

  const off = await $.command.run({ command: 'talkback', args: 'subagents maybe' })
  expect(off.text).toBe('Subagents is on or off.')
})

test('quick mode names the subagent with no model call', async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on, { 'settings-1': { isOn: true, summary: 'quick', hasSubagents: true } })
  mock.env(on, {})
  const calls: string[][] = []
  const systems: string[] = []
  speakScriptArgs(on, calls)
  haiku(on, systems)
  agents(on, [{ id: 'a1', description: 'Find the login code', type: 'Explore' }])
  on('turn.complete', () => ({ text: '' }))

  await $.turn.complete({ answer: 'It is in the auth module.', durationMs: 5000, isAborted: false, turnId: 't1', reason: 'answer', agentId: 'a1' })
  await clock.advance(10)
  expect(systems).toEqual([])
  expect(calls).toEqual([['Subagent finished: Find the login code. It is in the auth module.']])
})

test("Haiku's answer is split into the topic and the words to speak", () => {
  expect(parseSpeech('<intro>About the VPN access:</intro>\n<speech>IT approved it.</speech>')).toEqual({
    intro: 'About the VPN access:',
    text: 'IT approved it.',
  })
  expect(parseSpeech('<intro>About the iOS release</intro><speech>The push is up.</speech>').intro).toBe('About the iOS release:')
  expect(parseSpeech('<speech>No topic here.')).toEqual({ text: 'No topic here.' })
  expect(parseSpeech('Just words.')).toEqual({ text: 'Just words.' })
})

test('speak.js gets the thread, the topic Haiku named from your requests, whether the turn was long, and the mic setting', async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  mock.env(on, {})
  const calls: string[][] = []
  const options: SpeakOptions[] = []
  const prompts: string[] = []
  speakScriptArgs(on, calls, options)
  account(on, [], 'Fredy Mederos')
  on('session.id', () => ({ value: 'session-123' }))
  on('model.complete', (_, e) => {
    prompts.push(e.prompt)
    return { value: { isAnswered: true, text: '<intro>About the iOS release:</intro><speech>The push is up.</speech>', usage: USAGE_0 } }
  })
  on('prompt.submit', (_, e) => ({ text: e.text }))
  on('turn.complete', () => ({ text: '' }))

  await $.prompt.submit({ text: 'Prepare the iOS release 4.12' })
  await $.prompt.submit({ text: 'ok push it' })
  await $.turn.complete({ answer: 'Pushed the release branch.', durationMs: 45_000, isAborted: false, turnId: 't1', reason: 'answer' })
  await clock.advance(10)

  expect(prompts[0]).toContain('<first-request>\nPrepare the iOS release 4.12\n</first-request>')
  expect(prompts[0]).toContain('<latest-requests>\nok push it\n</latest-requests>')
  expect(prompts[0]).toContain('Answer as <intro>...</intro> then <speech>...</speech>.')
  expect(calls).toEqual([['The push is up.']])
  expect(options).toEqual([{ thread: 'session-123', intro: 'About the iOS release:', isLong: true, mic: true }])

  const off = await $.command.run({ command: 'talkback', args: 'mic off' })
  expect(off.text).toContain('mic       off (speaks over an open microphone)')
  await $.turn.complete({ answer: 'Done again.', durationMs: 5000, isAborted: false, turnId: 't2', reason: 'answer' })
  await clock.advance(10)
  expect(options[1]).toMatchObject({ isLong: false, mic: false })

  const bad = await $.command.run({ command: 'talkback', args: 'mic sometimes' })
  expect(bad.text).toContain('Mic is on')
})

test('a fixed line in your language never carries one thread\'s topic', async ($, on) => {
  mock.store(on, { 'settings-1': { isOn: true, language: 'es-ES' } })
  mock.env(on, {})
  const calls: string[][] = []
  const options: SpeakOptions[] = []
  speakScriptArgs(on, calls, options)
  account(on, [], 'Fredy Mederos')
  on('model.complete', () => ({
    value: { isAnswered: true, text: '<intro>Sobre la prueba:</intro><speech>Talkback funciona.</speech>', usage: USAGE_0 },
  }))

  await $.command.run({ command: 'talkback', args: 'test' })
  await new Promise(r => setTimeout(r, 20))
  expect(calls).toEqual([['Talkback funciona.', 'es-ES']])
  expect(options[0].intro).toBeUndefined()
})

test('IDs are never read out: hashes, ticket keys, PR and build numbers, the tail of long versions', () => {
  expect(plain('Pushed the fix (commit 3f2a1bc) and moved MOBI-10321 to QA.')).toBe('Pushed the fix (commit) and moved to QA.')
  expect(plain('The PR #4521 is open and build 10345 is green.')).toBe('The PR is open and build is green.')
  expect(plain('Version 4.12.0.10345 is out, and 10.0.19045 too; 0.8.0 and v2.3 stay.')).toBe('Version 4.12 is out, and 10.0 too; 0.8.0 and v2.3 stay.')
  expect(plain('Sí, movimos el ticket MOBI-10321 a QA.')).toBe('Sí, movimos el ticket a QA.')
  // Not IDs: kept.
  expect(withoutIds('Use SHA-256 and UTF-8; three tests failed in 20 minutes; deadbeef.')).toBe('Use SHA-256 and UTF-8; three tests failed in 20 minutes; deadbeef.')
})

test('only your own prompts count: a background task or another session is not you', () => {
  expect(isFromPerson({})).toBe(true) // no origin: the user's own
  expect(isFromPerson({ origin: { kind: 'composer' } })).toBe(true)
  expect(isFromPerson({ origin: { kind: 'bridge' } })).toBe(true)
  expect(isFromPerson({ origin: { kind: 'task-notification' } })).toBe(false)
  expect(isFromPerson({ origin: { kind: 'scheduled-trigger' } })).toBe(false)
  expect(isFromPerson({ origin: { kind: 'peer' } })).toBe(false)
  expect(isFromPerson({ origin: { kind: 'plugin' } })).toBe(false)
  expect(isFromPerson({ origin: { kind: 'plugin', asUser: true } })).toBe(true)
  expect(isFromPerson({ isMeta: true })).toBe(false)
})

test("a background task's notification is not a request, and recaps from one thread wait their turn", async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  mock.env(on, {})
  const calls: string[][] = []
  const prompts: string[] = []
  speakScriptArgs(on, calls)
  account(on, [], 'Fredy Mederos')
  let n = 0
  on('model.complete', (_, e) => {
    prompts.push(e.prompt)
    n += 1
    return { value: { isAnswered: true, text: `<speech>Recap ${n}.</speech>`, usage: USAGE_0 } }
  })
  on('prompt.submit', (_, e) => ({ text: e.text }))
  on('turn.complete', () => ({ text: '' }))

  await $.prompt.submit({ text: 'Find why the iOS images do not load' })
  await $.prompt.submit({ text: '<task-notification>recording finished</task-notification>', origin: { kind: 'task-notification' } } as never)
  await $.turn.complete({ answer: 'Still recording.', durationMs: 5000, isAborted: false, turnId: 't1', reason: 'answer' })
  await $.turn.complete({ answer: 'The images load now.', durationMs: 5000, isAborted: false, turnId: 't2', reason: 'answer' })
  await clock.advance(2000)

  expect(prompts[0]).toContain('Find why the iOS images do not load')
  expect(prompts[0]).not.toContain('task-notification')
  expect(calls).toEqual([['Recap 1.'], ['Recap 2.']])
})
