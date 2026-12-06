import { expect, mock, test } from 'claude-code/testing'

import { cleanHeard, firstSentences, isCancel, isFromPerson, isProjectPrompt, languageName, normalizeLocale, parseSpeaker, parseSpeech, plain, withoutIds } from '../hooks/register'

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
function haiku(on: On, systems: string[], text = "Yes, this is doable.", isUp: () => boolean = () => true, prompts: string[] = []): void {
  on('model.complete', (_, e) => {
    systems.push(e.system ?? '')
    prompts.push(e.prompt)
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
  const prompts: string[] = []
  let isUp = true
  speakScriptArgs(on, calls)
  haiku(on, systems, 'Sí, se puede hacer.', () => isUp, prompts)
  on('turn.complete', () => ({ text: '' }))

  await $.turn.complete({ answer: 'I told the user it is doable.', durationMs: 5000, isAborted: false, turnId: 't1', reason: 'answer' })
  await clock.advance(10)
  isUp = false
  await $.turn.complete({ answer: 'All tests pass.', durationMs: 5000, isAborted: false, turnId: 't2', reason: 'answer' })
  await clock.advance(10)

  expect(systems.length).toBe(2)
  expect(systems[0]).toMatch(/Speak in .*Spanish.* \(es-ES\), translating the reply/)
  // Said again as the prompt's last line, after the reply: once only in the
  // system prompt, an English reply sometimes came back in English.
  expect(prompts[0].trim().split('\n').at(-1)).toMatch(/^Write the intro and the speech in .*Spanish.* \(es-ES\), whatever language/)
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

test('a Project session speaks in the desktop app though the engine marks it unattended', async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  mock.env(on, { CLAUDE_CODE_SESSION_ATTENDED: '0', CLAUDE_CODE_ENTRYPOINT: 'claude-desktop' })
  const calls: string[][] = []
  speakScriptArgs(on, calls)
  account(on, [], 'Fredy Mederos')
  on('model.complete', () => ({ value: { isAnswered: true, text: '<speech>Done.</speech>', usage: USAGE_0 } }))
  on('prompt.submit', (_, e) => ({ text: e.text }))
  on('turn.complete', () => ({ text: '' }))

  // Before any Project prompt: an unattended run, silent.
  await $.turn.complete({ answer: 'Scheduled job done.', durationMs: 5000, isAborted: false, turnId: 't1', reason: 'answer' })
  await clock.advance(2000)
  expect(calls).toEqual([])

  await $.prompt.submit({ text: '<relay from="coordinator" session="s1">Do the next step</relay>', origin: { kind: 'projects-relay' } } as never)
  await $.turn.complete({ answer: 'Done.', durationMs: 5000, isAborted: false, turnId: 't2', reason: 'answer' })
  await clock.advance(2000)
  expect(calls).toEqual([['Done.']])
})

test('a Project prompt outside the desktop app stays silent when unattended', async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  mock.env(on, { CLAUDE_CODE_SESSION_ATTENDED: '0', CLAUDE_CODE_ENTRYPOINT: 'sdk-ts' })
  const calls: string[][] = []
  speakScriptArgs(on, calls)
  on('prompt.submit', (_, e) => ({ text: e.text }))
  on('turn.complete', () => ({ text: '' }))

  await $.prompt.submit({ text: '<wake reason="mention">Hi</wake>' })
  await $.turn.complete({ answer: 'Done.', durationMs: 5000, isAborted: false, turnId: 't1', reason: 'answer' })
  await clock.advance(2000)
  expect(calls).toEqual([])
})

test('Project prompts are told by their origin or their wake and relay tags', () => {
  expect(isProjectPrompt({ origin: { kind: 'projects-relay' }, text: 'x' })).toBe(true)
  expect(isProjectPrompt({ text: '<wake reason="mention" current-time="now">\n<project id="chan_1">' })).toBe(true)
  expect(isProjectPrompt({ text: '<relay from="coordinator" session="s">do it</relay>' })).toBe(true)
  expect(isProjectPrompt({ text: 'wake me at 9' })).toBe(false)
  expect(isProjectPrompt({ origin: { kind: 'task-notification' }, text: '<task-notification>x' })).toBe(false)
})

// The speaker file in memory: what /talkback only here writes, every thread reads.
const HOME = '/Users/fredy'
const SPEAKER = `${HOME}/Library/Application Support/talkback/speaker.json`

function files(on: On, disk: Map<string, string>): void {
  on('fs.read', (_, e) => {
    const text = disk.get(e.path)
    if (text === undefined) throw new Error(`ENOENT: no such file, ${e.path}`)
    return { value: text }
  })
  on('fs.write', (_, e) => {
    disk.set(e.path, e.text)
    return { value: undefined }
  })
}

test('/talkback only here: only the picked thread speaks, the others stay silent until /talkback everywhere', async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  mock.env(on, { HOME, CLAUDE_CODE_HOST_SESSION_ID: 'local_worker' })
  const disk = new Map<string, string>()
  files(on, disk)
  const calls: string[][] = []
  const systems: string[] = []
  speakScriptArgs(on, calls)
  account(on, [], 'Fredy Mederos')
  haiku(on, systems, '<speech>Done.</speech>')
  on('session.cwd', () => ({ value: `${HOME}/Documents/vibe/vibe_worker` }))
  on('turn.complete', () => ({ text: '' }))

  // Before anything is picked, every thread speaks.
  const first = await $.command.run({ command: 'talkback', args: 'status' })
  expect(first.text).toContain('every thread speaks, one at a time')

  // The switchboard picked itself, in its own thread: this one stays silent, with no Haiku call.
  disk.set(SPEAKER, JSON.stringify({ thread: 'local_switchboard', cwd: `${HOME}/Documents/vibe/vibe_switchboard`, isStable: true, alerts: 'all' }))
  await $.turn.complete({ answer: 'Worker done.', durationMs: 5000, isAborted: false, turnId: 't1', reason: 'answer' })
  await $.turn.complete({ answer: 'Subagent report.', durationMs: 5000, isAborted: false, turnId: 't2', agentId: 'a1', reason: 'answer' })
  await clock.advance(10)
  expect(calls).toEqual([])
  expect(systems).toEqual([])
  const shown = await $.command.run({ command: 'talkback', args: 'status' })
  expect(shown.text).toContain('only another thread speaks: ~/Documents/vibe/vibe_switchboard (local_switchboard)')
  expect(shown.text).toContain('this one stays silent')

  const here = await $.command.run({ command: 'talkback', args: 'only here' })
  expect(here.text).toContain('ONLY THIS THREAD speaks: ~/Documents/vibe/vibe_worker (local_worker)')
  expect(here.text).toContain('their permission alerts are still spoken')
  expect(JSON.parse(disk.get(SPEAKER) ?? '')).toEqual({ thread: 'local_worker', cwd: `${HOME}/Documents/vibe/vibe_worker`, isStable: true, alerts: 'all' })
  await $.turn.complete({ answer: 'Second one.', durationMs: 5000, isAborted: false, turnId: 't3', reason: 'answer' })
  await clock.advance(10)
  expect(calls).toEqual([['Done.']])

  const back = await $.command.run({ command: 'talkback', args: 'everywhere' })
  expect(back.text).toContain('every thread speaks, one at a time')
  expect(JSON.parse(disk.get(SPEAKER) ?? '')).toEqual({ alerts: 'all' })

  const bad = await $.command.run({ command: 'talkback', args: 'only there' })
  expect(bad.text).toContain('/talkback only here')
})

test("with one thread speaking, another thread's permission alert still says so, unless alerts here", async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  mock.env(on, { HOME, CLAUDE_CODE_HOST_SESSION_ID: 'local_worker' })
  const disk = new Map<string, string>()
  files(on, disk)
  const calls: string[][] = []
  speakScriptArgs(on, calls)
  on('classic.Notification', () => ({}))
  const permission = { message: 'Claude needs your permission to use Bash', notification_type: 'permission_prompt' }

  disk.set(SPEAKER, JSON.stringify({ thread: 'local_switchboard', alerts: 'all' }))
  await $.classic.Notification(permission)
  await clock.advance(10)
  expect(calls).toEqual([['Another thread needs your OK to continue.']])

  // /talkback alerts here, run in any thread, mutes the other threads' alerts.
  const muted = await $.command.run({ command: 'talkback', args: 'alerts here' })
  expect(muted.text).toContain('this one stays silent')
  expect(JSON.parse(disk.get(SPEAKER) ?? '')).toEqual({ thread: 'local_switchboard', isStable: true, alerts: 'here' })
  await $.classic.Notification(permission)
  await clock.advance(10)
  expect(calls.length).toBe(1)

  // In the picked thread itself the alert is its usual line, and the alerts choice stays with a new pick.
  await $.command.run({ command: 'talkback', args: 'only here' })
  expect(JSON.parse(disk.get(SPEAKER) ?? '')).toMatchObject({ thread: 'local_worker', alerts: 'here' })
  await $.classic.Notification(permission)
  await clock.advance(10)
  expect(calls[1]).toEqual(['Claude needs your OK to continue.'])
})

test('in a terminal, with no desktop thread id, the session id names the thread and status warns about /clear', async ($, on) => {
  mock.store(on)
  mock.env(on, { HOME })
  const disk = new Map<string, string>()
  files(on, disk)
  on('session.id', () => ({ value: 'session-123' }))
  on('session.cwd', () => ({ value: '/tmp/work' }))

  const here = await $.command.run({ command: 'talkback', args: 'only here' })
  expect(JSON.parse(disk.get(SPEAKER) ?? '')).toEqual({ thread: 'session-123', cwd: '/tmp/work', isStable: false, alerts: 'all' })
  expect(here.text).toContain('ONLY THIS THREAD speaks: /tmp/work (session-123)')
  expect(here.text).toContain('a /clear gives that thread a new id')
})

test('a missing, empty or broken speaker file means every thread speaks', () => {
  expect(parseSpeaker('')).toEqual({ alerts: 'all' })
  expect(parseSpeaker('not json')).toEqual({ alerts: 'all' })
  expect(parseSpeaker('null')).toEqual({ alerts: 'all' })
  expect(parseSpeaker('{"thread":"","alerts":"here"}')).toEqual({ alerts: 'here' })
  expect(parseSpeaker('{"thread":"local_a","cwd":"/x"}')).toEqual({ thread: 'local_a', cwd: '/x', isStable: true, alerts: 'all' })
})

// --- replying by voice ---------------------------------------------------------

const WHISPER = '/opt/homebrew/bin/whisper-cli'
const MODELS = `${HOME}/Library/Application Support/talkback/models`

// speak.js as on a Mac where you replied: it prints "heard 1.2s" when you talked.
function speakScriptHearing(on: On, options: SpeakOptions[], hasTalked: () => boolean): void {
  on('process.spawn', async function* (_, e) {
    options.push(JSON.parse(e.argv[6]) as SpeakOptions)
    const parsed = JSON.parse(e.argv[6]) as { listen?: unknown }
    yield { stream: 'stdout', text: 'en com.apple.siri.natural.en-US-G\n' }
    if (parsed.listen !== undefined) yield { stream: 'stdout', text: hasTalked() ? 'listened 4.1s: heard 1.2s of talking\nheard 1.2s\n' : 'listened 8.1s: heard nothing\n' }
    return { value: { code: 0, signal: null } }
  })
  on('ui.log', () => ({ value: undefined }))
}

// whisper.cpp installed, a model downloaded, and the commands talkback runs.
function whisperTools(on: On, runs: string[][], heard: () => string, isInstalled = true): void {
  on('fs.exists', (_, e) => ({ value: isInstalled && e.path === WHISPER }))
  on('fs.list', (_, e) => ({
    value: isInstalled && e.path === MODELS ? [{ name: 'ggml-large-v3-turbo-q5_0.bin', kind: 'file' as const, size: 574041195, mtimeMs: 0, isLink: false }] : [],
  }))
  on('process.run', (_, e) => {
    runs.push([...e.argv])
    const ok = (stdout: string) => ({ value: { exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } })
    if (e.argv[0] === 'id') return ok('Fredy Mederos\n')
    if (e.argv[0] === WHISPER) return ok(heard())
    return ok('')
  })
}

type SpeakListen = SpeakOptions & { listen?: { file: string; start: number; quiet: number; max: number } }

test('with listen on, a recap ends by listening, and what you say goes to the thread as your words', async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on, { 'settings-1': { isOn: true, hasListen: true } })
  mock.env(on, { HOME, CLAUDE_CODE_HOST_SESSION_ID: 'local_switchboard' })
  files(on, new Map())
  const options: SpeakListen[] = []
  const runs: string[][] = []
  const sent: { text: string; origin?: unknown }[] = []
  speakScriptHearing(on, options, () => true)
  whisperTools(on, runs, () => ' Yes, ship it.\n')
  haiku(on, [], '<speech>The release is ready. Ship it?</speech>')
  on('prompt.submit', (_, e) => {
    sent.push({ text: e.text, origin: (e as { origin?: unknown }).origin })
    return { text: e.text }
  })
  on('turn.complete', () => ({ text: '' }))

  await $.turn.complete({ answer: 'The release branch is ready. Should I ship it?', durationMs: 5000, isAborted: false, turnId: 't1', reason: 'answer' })
  await clock.advance(10)
  await clock.advance(10)

  const listen = options[0].listen
  expect(listen).toMatchObject({ start: 8, quiet: 2.5, max: 60 })
  expect(listen?.file.startsWith(`${HOME}/Library/Caches/talkback/heard-`)).toBe(true)
  const wav = listen?.file.replace(/\.caf$/, '.wav') ?? ''
  expect(runs).toContainEqual(['/usr/bin/afconvert', '-f', 'WAVE', '-d', 'LEI16@16000', '-c', '1', listen?.file, wav])
  const whisper = runs.find(r => r[0] === WHISPER) ?? []
  expect(whisper.slice(0, 8)).toEqual([WHISPER, '-m', `${MODELS}/ggml-large-v3-turbo-q5_0.bin`, '-f', wav, '-l', 'auto', '-nt'])
  expect(whisper[whisper.indexOf('--prompt') + 1]).toContain('Fredy replying to Claude')
  expect(runs).toContainEqual(['/bin/rm', '-f', listen?.file, wav])
  expect(sent).toEqual([{ text: 'Yes, ship it.', origin: expect.objectContaining({ kind: 'plugin', asUser: true }) }])
  const logged = runs.filter(r => r[0] === '/bin/sh').map(r => r[4])
  expect(logged.some(line => line.includes('heard "Yes, ship it.": sent to this thread'))).toBe(true)
})

test('silence, noise and "cancel" are never sent', async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on, { 'settings-1': { isOn: true, hasListen: true } })
  mock.env(on, { HOME })
  files(on, new Map())
  const runs: string[][] = []
  const sent: string[] = []
  let hasTalked = false
  let heard = ''
  speakScriptHearing(on, [], () => hasTalked)
  whisperTools(on, runs, () => heard)
  haiku(on, [], '<speech>Done.</speech>')
  on('prompt.submit', (_, e) => {
    sent.push(e.text)
    return { text: e.text }
  })
  on('turn.complete', () => ({ text: '' }))
  const turn = async (id: string) => {
    await $.turn.complete({ answer: 'Done.', durationMs: 5000, isAborted: false, turnId: id, reason: 'answer' })
    await clock.advance(10)
    await clock.advance(10)
  }

  await turn('t1') // nobody talked: Whisper never runs
  expect(runs.some(r => r[0] === WHISPER)).toBe(false)
  hasTalked = true
  heard = ' [BLANK_AUDIO]\n'
  await turn('t2')
  heard = ' Thanks for watching!\n'
  await turn('t3')
  heard = ' Cancel.\n'
  await turn('t4')
  heard = ' Olvídalo.\n'
  await turn('t5')
  expect(runs.filter(r => r[0] === WHISPER).length).toBe(4)
  expect(sent).toEqual([])

  expect(cleanHeard(' (keyboard clicking) Yes, go ahead. ')).toBe('Yes, go ahead.')
  expect(cleanHeard('♪ ♪')).toBe('')
  expect(isCancel('Never mind.')).toBe(true)
  expect(isCancel('Cancel the release')).toBe(false)
})

test('subagent recaps, permission alerts and silent threads never listen', async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on, { 'settings-1': { isOn: true, hasListen: true, hasSubagents: true } })
  mock.env(on, { HOME, CLAUDE_CODE_HOST_SESSION_ID: 'local_worker' })
  const disk = new Map<string, string>()
  files(on, disk)
  const options: SpeakListen[] = []
  speakScriptHearing(on, options, () => true)
  whisperTools(on, [], () => ' Yes.\n')
  haiku(on, [], '<speech>The search agent finished.</speech>')
  on('agent.list', () => ({ value: [] }))
  on('classic.Notification', () => ({}))
  on('turn.complete', () => ({ text: '' }))

  await $.turn.complete({ answer: 'Found it.', durationMs: 5000, isAborted: false, turnId: 't1', agentId: 'a1', reason: 'answer' })
  await $.classic.Notification({ message: 'Claude needs your permission to use Bash', notification_type: 'permission_prompt' })
  await clock.advance(10)
  expect(options.length).toBe(2)
  expect(options.every(o => o.listen === undefined)).toBe(true)

  disk.set(SPEAKER, JSON.stringify({ thread: 'local_switchboard', alerts: 'here' }))
  await $.turn.complete({ answer: 'Done.', durationMs: 5000, isAborted: false, turnId: 't2', reason: 'answer' })
  await clock.advance(10)
  expect(options.length).toBe(2)
})

test('/talkback listen on needs whisper.cpp and a model, and listen test shows what it heard without sending', async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  mock.env(on, { HOME })
  files(on, new Map())
  let isInstalled = false
  const sent: string[] = []
  speakScriptHearing(on, [], () => true)
  on('fs.exists', (_, e) => ({ value: isInstalled && e.path === WHISPER }))
  on('fs.list', (_, e) => ({
    value: isInstalled && e.path === MODELS ? [{ name: 'ggml-large-v3-turbo-q5_0.bin', kind: 'file' as const, size: 1, mtimeMs: 0, isLink: false }] : [],
  }))
  on('process.run', (_, e) => ({
    value: { exitCode: 0, stdout: e.argv[0] === WHISPER ? ' Hello there.\n' : '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false },
  }))
  on('prompt.submit', (_, e) => {
    sent.push(e.text)
    return { text: e.text }
  })

  const missing = await $.command.run({ command: 'talkback', args: 'listen on' })
  expect(missing.text).toContain("Can't listen yet: whisper.cpp (whisper-cli) and a model in ~/Library/Application Support/talkback/models not found.")
  expect(missing.text).toContain('brew install whisper.cpp')
  expect((await $.command.run({ command: 'talkback', args: 'status' })).text).toContain('listen    off')

  isInstalled = true
  const onText = await $.command.run({ command: 'talkback', args: 'listen on' })
  expect(onText.text).toContain('listen    on (after a recap, a chime')
  const testing = $.command.run({ command: 'talkback', args: 'listen test' })
  await clock.advance(10)
  expect((await testing).text).toBe('Heard: "Hello there."')
  expect(sent).toEqual([])
  const bad = await $.command.run({ command: 'talkback', args: 'listen maybe' })
  expect(bad.text).toContain('Listen is on')
})
