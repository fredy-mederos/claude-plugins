// Speaks a text aloud with the Mac's Spoken Content voice for the text's language,
// one recap at a time across every Claude thread on this Mac, and never over an
// open microphone.
//
//   osascript -l JavaScript speak.js "<text>" [locale] [options JSON]
//
// With a locale (es-ES, de, pt-BR: the language talkback translated the text
// into), that language's voice speaks; without one ('' or left out), the
// text's language is detected.
//
// Options (all optional):
//   thread  the Claude session the recap comes from
//   intro   the recap's topic, e.g. "About the VPN access:"; said first when
//           the last thing you heard came from another thread (with "Also,")
//           or when isLong; without one, a recap that follows another thread's
//           starts "Also, from another thread:" in the text's language
//   isLong  the turn took a while, so you may have moved on: say the intro
//   mic     false: speak even while a microphone is in use (default true)
//   root    the shared folder (default ~/Library/Caches/talkback)
//   dry     seconds to pretend to speak, with no sound (for tests)
//   micFile a file whose presence stands for "a microphone is in use" (for tests)
//   maxWait seconds a recap may wait before it is dropped (default 120)
//   callFile a file whose presence stands for "the headphones are in call mode" (for tests)
//
// The queue: each recap writes a ticket into <root>/queue, named by the time it
// joined, and rewrites it twice a second while it waits or speaks. The oldest
// ticket speaks; the others wait. A ticket not rewritten for 3 s belongs to a
// process that is gone (talkback cut it off when you typed) and is removed.
// A recap that cannot start within 2 minutes is dropped: old news.
//
// The microphone: while any app records from a real input (not a virtual
// device), as when you dictate or are on a call, muted or not, the recap waits,
// and one being spoken pauses at the end of the word, then carries on once the
// mic has been free for a second. CoreAudio says which processes are recording
// and from which devices (macOS 14 and later); it is asked through
// ObjC.bindFunction, its C structs passed as NSData bytes. AVCaptureDevice's
// isInUseByAnotherApplication is no use here: it said "free" through a call.
//
// Call mode: Bluetooth headphones (AirPods) switch to a low-quality phone
// profile while their mic is open, and take a few seconds to switch back after
// it closes; anything played then sounds metallic. So after the mic closes, a
// recap also waits while the output is Bluetooth at a phone rate (under 32 kHz),
// for 8 seconds at most, so headphones that stay that way never silence it.
//
// Why not `say`: `say` uses its own default voice and cannot use Siri voices,
// so it ignores System Settings > Accessibility > Spoken Content. The system
// speech API (AVSpeechSynthesizer) asked for a language answers the voice the
// person picked there for that language, Siri voices included.
//
// The log: <root>/talkback.log gets a line when a recap starts speaking and one
// when it ends (spoken, paused, dropped). A start with no end was cut off:
// you typed in that thread, or /talkback stop. Kept under 256 KB.
//
// Prints what happened; exits 0 whether it spoke or dropped the recap.

ObjC.import('AVFoundation')
ObjC.import('NaturalLanguage')
ObjC.import('Foundation')

const TICK_SECONDS = 0.05
const START_GRACE_SECONDS = 2 // for the synthesizer to start
const MAX_SPEECH_SECONDS = 300 // speaking, pauses included
const MAX_WAIT_SECONDS = 120 // in line, or for the mic, before it starts
const STALE_SECONDS = 3 // a ticket not rewritten for this long is gone
const HEARTBEAT_SECONDS = 0.5
const MIC_QUIET_SECONDS = 1 // the mic free this long before speaking or carrying on
const MIC_EVERY_TICKS = 10 // check the mic every 0.5 s while speaking (a check takes ~30 ms)
const WAIT_STEP_SECONDS = 0.25 // in line: look at the queue this often, the mic every other time
const RECENT_SECONDS = 10 // another thread spoke this recently: say the opener
const SKIPPED_TRANSPORTS = ['virt'] // virtual inputs: screen sharing and recording apps' own
const BLUETOOTH_TRANSPORTS = ['blue', 'blea']
const CALL_MODE_RATE = 32000 // Hz: below this, Bluetooth output is in its phone profile
const CALL_MODE_MAX_SECONDS = 8 // wait this long at most for headphones to leave call mode
const BOUNDARY_IMMEDIATE = 0 // AVSpeechBoundaryImmediate
const BOUNDARY_WORD = 1 // AVSpeechBoundaryWord

// Said before an intro when the recap follows another thread's: "Also, about ...".
const ALSO = {
  en: 'Also,',
  es: 'Además,',
  de: 'Außerdem,',
  fr: 'Aussi,',
  it: 'Inoltre,',
  pt: 'Além disso,',
}

// Said before a recap that follows another thread's, when Haiku named no topic.
const OPENERS = {
  en: 'Also, from another thread:',
  es: 'Además, desde otro hilo:',
  de: 'Außerdem, aus einem anderen Thread:',
  fr: 'Aussi, depuis un autre fil :',
  it: 'Inoltre, da un altro thread:',
  pt: 'Além disso, de outra conversa:',
}

const files = $.NSFileManager.defaultManager

function now() {
  return Date.now() / 1000
}

function wait(seconds) {
  $.NSRunLoop.currentRunLoop.runUntilDate($.NSDate.dateWithTimeIntervalSinceNow(seconds))
}

function writeText(path, text) {
  $(text).writeToFileAtomicallyEncodingError(path, true, $.NSUTF8StringEncoding, $())
}

function readJson(path) {
  const text = $.NSString.stringWithContentsOfFileEncodingError(path, $.NSUTF8StringEncoding, $())
  if (text.isNil()) return undefined
  try {
    return JSON.parse(text.js)
  } catch (error) {
    return undefined
  }
}

function modifiedAt(path) {
  const attributes = files.attributesOfItemAtPathError(path, $())
  return attributes.isNil() ? 0 : attributes.fileModificationDate.timeIntervalSince1970
}

function remove(path) {
  files.removeItemAtPathError(path, $())
}

const LOG_MAX_BYTES = 256 * 1024

function stamp() {
  const d = new Date()
  const two = n => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`
}

// One line in the log; never fails the recap.
function log(root, thread, line) {
  try {
    const path = `${root}/talkback.log`
    if (!files.fileExistsAtPath(path)) writeText(path, '')
    const handle = $.NSFileHandle.fileHandleForWritingAtPath(path)
    if (handle.isNil()) return
    handle.seekToEndOfFile
    handle.writeData($(`${stamp()} [${(thread || 'no thread').slice(0, 8)}] ${line}\n`).dataUsingEncoding($.NSUTF8StringEncoding))
    const size = handle.offsetInFile
    handle.closeFile
    if (size > LOG_MAX_BYTES) {
      const text = $.NSString.stringWithContentsOfFileEncodingError(path, $.NSUTF8StringEncoding, $())
      if (!text.isNil()) writeText(path, text.js.slice(-LOG_MAX_BYTES / 2).replace(/^[^\n]*\n/, ''))
    }
  } catch (error) {
    // the log is a convenience
  }
}

function languageOf(text) {
  const recognizer = $.NLLanguageRecognizer.alloc.init
  recognizer.processString(text)
  const language = ObjC.unwrap(recognizer.dominantLanguage)
  return language || 'en'
}

// --- the queue ---------------------------------------------------------------

function ticketName() {
  return `${String(Date.now()).padStart(15, '0')}-${Math.random().toString(36).slice(2, 10)}.json`
}

// The threads of the live tickets ahead of `mine`, oldest first; stale ones go.
function threadsAhead(dir, mine) {
  const names = (ObjC.deepUnwrap(files.contentsOfDirectoryAtPathError(dir, $())) || [])
    .filter(name => name.endsWith('.json'))
    .sort()
  const ahead = []
  for (const name of names) {
    if (name === mine) break
    const path = `${dir}/${name}`
    if (now() - modifiedAt(path) > STALE_SECONDS) {
      remove(path)
      continue
    }
    const ticket = readJson(path)
    if (ticket !== undefined) ahead.push(String(ticket.thread || ''))
  }
  return ahead
}

// --- the microphone ----------------------------------------------------------

ObjC.import('CoreAudio')
ObjC.bindFunction('AudioObjectGetPropertyDataSize', ['int', ['unsigned int', 'void *', 'unsigned int', 'void *', 'void *']])
ObjC.bindFunction('AudioObjectGetPropertyData', ['int', ['unsigned int', 'void *', 'unsigned int', 'void *', 'void *', 'void *']])

const SYSTEM_OBJECT = 1 // kAudioObjectSystemObject
const BASE64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

function toBase64(bytes) {
  let out = ''
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | ((bytes[i + 1] || 0) << 8) | (bytes[i + 2] || 0)
    out += BASE64[(n >> 18) & 63] + BASE64[(n >> 12) & 63]
    out += i + 1 < bytes.length ? BASE64[(n >> 6) & 63] : '='
    out += i + 2 < bytes.length ? BASE64[n & 63] : '='
  }
  return out
}

function fromBase64(text) {
  const out = []
  for (let i = 0; i < text.length; i += 4) {
    const c = [0, 1, 2, 3].map(k => (text[i + k] === '=' || text[i + k] === undefined ? 0 : BASE64.indexOf(text[i + k])))
    const n = (c[0] << 18) | (c[1] << 12) | (c[2] << 6) | c[3]
    out.push((n >> 16) & 255)
    if (text[i + 2] !== '=') out.push((n >> 8) & 255)
    if (text[i + 3] !== '=') out.push(n & 255)
  }
  return out
}

function bytesOf(values) {
  const bytes = []
  for (const v of values) bytes.push(v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255)
  return bytes
}

function codeOf(fourChars) {
  return [...fourChars].reduce((n, c) => ((n << 8) | c.charCodeAt(0)) >>> 0, 0)
}

function fourCharCode(n) {
  return String.fromCharCode((n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255)
}

function buffer(values) {
  return $.NSData.alloc.initWithBase64EncodedStringOptions(toBase64(bytesOf(values)), 0).mutableCopy
}

function valuesOf(data) {
  const bytes = fromBase64(data.base64EncodedStringWithOptions(0).js)
  const out = []
  for (let i = 0; i + 3 < bytes.length; i += 4) out.push((bytes[i] | (bytes[i + 1] << 8) | (bytes[i + 2] << 16) | (bytes[i + 3] << 24)) >>> 0)
  return out
}

// A CoreAudio property's bytes, or undefined.
function audioBytes(object, selector, scope = 'glob') {
  const address = buffer([codeOf(selector), codeOf(scope), 0])
  const size = buffer([0])
  if ($.AudioObjectGetPropertyDataSize(object, address.mutableBytes, 0, null, size.mutableBytes) !== 0) return undefined
  const length = valuesOf(size)[0]
  if (length === 0) return []
  const data = $.NSMutableData.dataWithLength(length)
  if ($.AudioObjectGetPropertyData(object, address.mutableBytes, 0, null, size.mutableBytes, data.mutableBytes) !== 0) return undefined
  return fromBase64(data.base64EncodedStringWithOptions(0).js)
}

// A CoreAudio property as 32-bit values (ids, flags), or undefined.
function audioProperty(object, selector, scope = 'glob') {
  const bytes = audioBytes(object, selector, scope)
  if (bytes === undefined) return undefined
  const out = []
  for (let i = 0; i + 3 < bytes.length; i += 4) out.push((bytes[i] | (bytes[i + 1] << 8) | (bytes[i + 2] << 16) | (bytes[i + 3] << 24)) >>> 0)
  return out
}

// True while the sound goes to Bluetooth headphones in their phone profile.
function isHeadsetInCallMode(callFile) {
  if (callFile) return files.fileExistsAtPath(callFile)
  const output = (audioProperty(SYSTEM_OBJECT, 'dOut') || [0])[0] // kAudioHardwarePropertyDefaultOutputDevice
  if (!output) return false
  if (!BLUETOOTH_TRANSPORTS.includes(fourCharCode((audioProperty(output, 'tran') || [0])[0]))) return false
  const rate = audioBytes(output, 'nsrt') // kAudioDevicePropertyNominalSampleRate, a Float64
  if (rate === undefined || rate.length < 8) return false
  const hertz = new DataView(new Uint8Array(rate).buffer).getFloat64(0, true)
  return hertz > 0 && hertz < CALL_MODE_RATE
}

// True while any process records from a real (not virtual) input.
function isRecording() {
  const processes = audioProperty(SYSTEM_OBJECT, 'prs#') // kAudioHardwarePropertyProcessObjectList
  if (processes === undefined) return undefined
  for (const process of processes) {
    if (!(audioProperty(process, 'piri') || [0])[0]) continue // kAudioProcessPropertyIsRunningInput
    const devices = audioProperty(process, 'pdv#', 'inpt') || [] // its input devices
    const isReal = device => !SKIPPED_TRANSPORTS.includes(fourCharCode((audioProperty(device, 'tran') || [0])[0]))
    if (devices.length === 0 || devices.some(isReal)) return true
  }
  return false
}

// Before macOS 14: AVCaptureDevice, which misses some apps.
function isCaptureDeviceInUse() {
  const Device = $.NSClassFromString('AVCaptureDevice')
  if (Device.isNil()) return false
  const devices = Device.devicesWithMediaType('soun')
  for (let i = 0; i < devices.count; i++) {
    const device = devices.objectAtIndex(i)
    if (SKIPPED_TRANSPORTS.includes(fourCharCode(device.transportType))) continue
    if (device.isInUseByAnotherApplication) return true
  }
  return false
}

function isMicInUse(micFile) {
  if (micFile) return files.fileExistsAtPath(micFile)
  const recording = isRecording()
  return recording === undefined ? isCaptureDeviceInUse() : recording
}

// --- speakers: the real voice, or a silent stand-in for tests ------------------

function voiceSpeaker(text, language) {
  const utterance = $.AVSpeechUtterance.speechUtteranceWithString(text)
  const voice = $.AVSpeechSynthesisVoice.voiceWithLanguage(language)
  if (!voice.isNil()) utterance.voice = voice
  const synthesizer = $.AVSpeechSynthesizer.alloc.init
  return {
    name: voice.isNil() ? 'default voice' : ObjC.unwrap(voice.identifier),
    start: () => synthesizer.speakUtterance(utterance),
    isGoing: () => synthesizer.speaking || synthesizer.paused,
    pause: () => synthesizer.pauseSpeakingAtBoundary(BOUNDARY_WORD),
    resume: () => synthesizer.continueSpeaking,
    stop: () => synthesizer.stopSpeakingAtBoundary(BOUNDARY_IMMEDIATE),
  }
}

function silentSpeaker(seconds) {
  let left = seconds
  let isPaused = true
  let last = now()
  const advance = () => {
    if (!isPaused) left -= now() - last
    last = now()
  }
  return {
    name: 'silent',
    start: () => {
      isPaused = false
      last = now()
    },
    isGoing: () => {
      advance()
      return left > 0
    },
    pause: () => {
      advance()
      isPaused = true
    },
    resume: () => {
      advance()
      isPaused = false
    },
    stop: () => {
      left = 0
    },
  }
}

// --- one recap -----------------------------------------------------------------

// What comes before the recap: its topic after a long turn ("About the VPN
// access:"), "Also," and the topic after another thread's recap, or nothing.
function openerFor(intro, language, followsOther, isLong) {
  if (followsOther) {
    if (intro === '') return OPENERS[language] || OPENERS.en
    const also = ALSO[language]
    if (also === undefined) return intro
    const isWord = intro.length > 1 && intro[1] === intro[1].toLowerCase()
    return `${also} ${isWord ? intro[0].toLowerCase() + intro.slice(1) : intro}`
  }
  return isLong ? intro : ''
}

function run(argv) {
  const text = (argv[0] || '').trim()
  if (text === '') return 'nothing to say'
  let options = {}
  try {
    options = JSON.parse(argv[2] || '{}') || {}
  } catch (error) {
    options = {}
  }
  const thread = String(options.thread || '')
  const holdsForMic = options.mic !== false
  const root = options.root || `${ObjC.unwrap($.NSHomeDirectory())}/Library/Caches/talkback`
  const dir = `${root}/queue`
  const lastPath = `${root}/last.json`
  files.createDirectoryAtPathWithIntermediateDirectoriesAttributesError(dir, true, $(), $())

  const mine = ticketName()
  const ticket = `${dir}/${mine}`
  let lastBeat = 0
  const beat = isSpeaking => {
    writeText(ticket, JSON.stringify({ thread }))
    if (isSpeaking) writeText(lastPath, JSON.stringify({ thread, at: now() }))
    lastBeat = now()
  }
  const events = []

  try {
    // 1. Wait for this recap's turn, and for a free microphone.
    beat(false)
    const joined = now()
    const maxWait = Number(options.maxWait) > 0 ? Number(options.maxWait) : MAX_WAIT_SECONDS
    let micBusyAt = -Infinity
    let callModeSince
    let followsOther = false
    for (let step = 0; ; step++) {
      if (now() - lastBeat >= HEARTBEAT_SECONDS) beat(false)
      const ahead = threadsAhead(dir, mine)
      if (ahead.some(other => other !== thread)) followsOther = true
      const isMicChecked = holdsForMic && (step % 2 === 0 || micBusyAt !== -Infinity)
      if (isMicChecked && isMicInUse(options.micFile)) {
        if (micBusyAt === -Infinity) events.push('held for the mic')
        micBusyAt = now()
        callModeSince = undefined
      }
      if (ahead.length === 0 && now() - micBusyAt >= MIC_QUIET_SECONDS) {
        if (!holdsForMic || !isHeadsetInCallMode(options.callFile)) break
        if (callModeSince === undefined) {
          callModeSince = now()
          events.push('held: headphones in call mode')
        }
        if (now() - callModeSince >= CALL_MODE_MAX_SECONDS) break
      }
      if (now() - joined > maxWait) {
        const dropped = [`dropped after waiting ${Math.round(now() - joined)}s`, ...events].join('; ')
        log(root, thread, `${dropped}: "${text.slice(0, 80)}"`)
        return dropped
      }
      wait(WAIT_STEP_SECONDS)
    }
    if (now() - joined > 0.5) events.push(`waited ${(now() - joined).toFixed(1)}s`)

    // 2. Say the opener when the last thing heard came from another thread.
    const last = readJson(lastPath)
    if (last !== undefined && String(last.thread || '') !== thread && now() - Number(last.at || 0) < RECENT_SECONDS) {
      followsOther = true
    }
    const language = (argv[1] || '').trim() || languageOf(text)
    const opener = openerFor(String(options.intro || '').trim(), language.split('-')[0], followsOther, options.isLong === true)
    const spoken = opener === '' ? text : `${opener} ${text}`

    // 3. Speak, pausing while a microphone is in use.
    const speaker = options.dry ? silentSpeaker(Number(options.dry)) : voiceSpeaker(spoken, language)
    beat(true)
    log(root, thread, `speaking${events.length > 0 ? ` (${events.join('; ')})` : ''}: "${spoken.slice(0, 100)}"`)
    const eventsBefore = events.length
    speaker.start()
    const startedAt = now()
    let hasStarted = false
    let pausedAt
    let micFreeFrom = -Infinity
    for (let tick = 0; ; tick++) {
      wait(TICK_SECONDS)
      if (now() - lastBeat >= HEARTBEAT_SECONDS) beat(true)
      if (speaker.isGoing()) hasStarted = true
      else if (hasStarted || now() - startedAt > START_GRACE_SECONDS) break
      if (now() - startedAt > MAX_SPEECH_SECONDS) {
        speaker.stop()
        events.push('cut at the time limit')
        break
      }
      if (!holdsForMic || tick % MIC_EVERY_TICKS !== 0) continue
      if (isMicInUse(options.micFile)) {
        micFreeFrom = -Infinity
        if (pausedAt === undefined) {
          speaker.pause()
          pausedAt = now()
          events.push('paused for the mic')
        }
      } else if (pausedAt !== undefined) {
        if (micFreeFrom === -Infinity) micFreeFrom = now()
        const freeFor = now() - micFreeFrom
        const isClear = freeFor >= MIC_QUIET_SECONDS + CALL_MODE_MAX_SECONDS || !isHeadsetInCallMode(options.callFile)
        if (freeFor >= MIC_QUIET_SECONDS && isClear) {
          speaker.resume()
          events.push(`went on after ${(now() - pausedAt).toFixed(1)}s`)
          pausedAt = undefined
        }
      }
    }
    writeText(lastPath, JSON.stringify({ thread, at: now() }))
    const during = events.slice(eventsBefore)
    log(root, thread, `done after ${(now() - startedAt).toFixed(1)}s${during.length > 0 ? ` (${during.join('; ')})` : ''}`)
    const said = options.dry ? ` "${spoken}" from ${startedAt.toFixed(2)} to ${now().toFixed(2)}` : ''
    return [`${language} ${speaker.name}${opener === '' ? '' : ' with opener'}${said}`, ...events].join('; ')
  } finally {
    remove(ticket)
  }
}
