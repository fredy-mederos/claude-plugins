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
//   listen  after speaking, listen for a spoken reply (/talkback listen on):
//           { file, start, quiet, max } records to `file` (CAF); `start` seconds
//           to begin talking, `quiet` seconds of silence end it, `max` seconds of
//           talking at most. `levels`: a list of dB levels, one per 0.1 s, to
//           pretend to hear (for tests; nothing is recorded)
//
// Listening: a chime, then the mic records until you stop talking, then a
// second tone. It holds the queue, so no other thread talks into the open mic,
// and it is skipped while another app uses a microphone (a call, dictation).
// Talking is a level (averaged over 0.3 s) 8 dB over the room's for half a
// second in all. The room is measured before the chime, once the level meter
// has settled (it starts high), and then is the quietest tenth heard; the
// chime's own tail is skipped. It records from the default input,
// except that when that is Bluetooth headphones it takes the Mac's built-in mic,
// so AirPods don't drop into their phone profile. The last line printed is
// "heard N.Ns" when you talked; talkback then transcribes the file.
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
ObjC.import('AppKit') // NSSound, for the listening chimes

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

// The text's language when the recognizer is sure of it, else undefined.
const SURE_LANGUAGE = 0.9
const SURE_MIN_WORDS = 4
function sureLanguageOf(text) {
  if (text.split(/\s+/).length < SURE_MIN_WORDS) return undefined
  const recognizer = $.NLLanguageRecognizer.alloc.init
  recognizer.processString(text)
  const hypotheses = ObjC.deepUnwrap(recognizer.languageHypothesesWithMaximum(1)) || {}
  const [language, confidence] = Object.entries(hypotheses)[0] || []
  return confidence >= SURE_LANGUAGE ? language : undefined
}

// The language whose voice reads the text: the locale talkback asked for,
// unless the text is plainly in another language (a translation that did not
// happen), so a Spanish voice never reads English. Returns [language, note].
function voiceLanguageFor(text, locale) {
  if (locale === '') return [languageOf(text), undefined]
  const sure = sureLanguageOf(text)
  if (sure === undefined || sure === locale.split('-')[0]) return [locale, undefined]
  return [sure, `text is in ${sure}, not ${locale}`]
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

// --- listening for a reply ------------------------------------------------------

const LISTEN_TICK_SECONDS = 0.1
const SPEECH_OVER_ROOM_DB = 8 // this much louder than the room: someone is talking
const MIN_SPEECH_SECONDS = 0.5 // talking this long, in all, before it counts as a reply
const SETTLE_SECONDS = 1.5 // the level meter starts high: wait this long at most for it to settle
const ROOM_SECONDS = 0.3 // then the room's level, measured before the chime
const CHIME_TAIL_SECONDS = 1.5 // the level meter falls back this slowly after the chime
const ACCESS_WAIT_SECONDS = 30 // for the person to answer the first microphone prompt
const AUTHORIZED = 3 // AVAuthorizationStatusAuthorized
const NOT_DETERMINED = 0

function playSound(name) {
  try {
    const sound = $.NSSound.soundNamed(name)
    if (!sound.isNil()) sound.play
  } catch (error) {
    // a missing chime never stops the listening
  }
}

// The input to record from: the default one, unless it is Bluetooth headphones
// and the Mac has a built-in microphone.
function listenDevice(Device) {
  const preferred = Device.defaultDeviceWithMediaType($('soun'))
  if (preferred.isNil()) return undefined
  if (!BLUETOOTH_TRANSPORTS.includes(fourCharCode(Number(preferred.transportType)))) return preferred
  const all = Device.devicesWithMediaType($('soun'))
  for (let i = 0; i < all.count; i++) {
    const device = all.objectAtIndex(i)
    if (fourCharCode(Number(device.transportType)) === 'bltn') return device
  }
  return preferred
}

// Records from the microphone into a CAF file (WAV output stops after a few
// milliseconds; talkback converts the CAF). The first time, macOS asks whether
// Claude may use the microphone.
function micRecorder(file) {
  let session
  let output
  let isFinished = false
  return {
    start: () => {
      const Device = $.NSClassFromString('AVCaptureDevice')
      if (Device.isNil()) return 'no capture API'
      let access = Number(Device.authorizationStatusForMediaType($('soun')))
      if (access === NOT_DETERMINED) {
        try {
          Device.requestAccessForMediaTypeCompletionHandler($('soun'), () => {})
        } catch (error) {
          // the status below says how it went
        }
        const asked = now()
        while (Number(Device.authorizationStatusForMediaType($('soun'))) === NOT_DETERMINED && now() - asked < ACCESS_WAIT_SECONDS) wait(0.2)
        access = Number(Device.authorizationStatusForMediaType($('soun')))
      }
      if (access !== AUTHORIZED) return 'no microphone access (System Settings > Privacy & Security > Microphone: allow Claude)'
      const device = listenDevice(Device)
      if (device === undefined) return 'no microphone'
      if ($.NSClassFromString('TalkbackRecordingDelegate').isNil()) {
        ObjC.registerSubclass({
          name: 'TalkbackRecordingDelegate',
          methods: {
            'captureOutput:didFinishRecordingToOutputFileAtURL:fromConnections:error:': {
              types: ['void', ['id', 'id', 'id', 'id']],
              implementation: () => {
                isFinished = true
              },
            },
          },
        })
      }
      session = $.NSClassFromString('AVCaptureSession').alloc.init
      const input = $.NSClassFromString('AVCaptureDeviceInput').deviceInputWithDeviceError(device, $())
      if (input.isNil() || !session.canAddInput(input)) return 'could not open the microphone'
      session.addInput(input)
      output = $.NSClassFromString('AVCaptureAudioFileOutput').alloc.init
      if (!session.canAddOutput(output)) return 'could not record'
      session.addOutput(output)
      session.startRunning
      const opened = now()
      while (!session.running && now() - opened < 2) wait(0.05)
      const delegate = $.TalkbackRecordingDelegate.alloc.init
      output.startRecordingToOutputFileURLOutputFileTypeRecordingDelegate($.NSURL.fileURLWithPath(file), $('com.apple.coreaudio-format'), delegate)
      return undefined
    },
    name: () => 'mic',
    // The input's average level now, in dB (-160 is silence); undefined before it flows.
    level: () => {
      const connections = output.connections
      if (connections.count === 0) return undefined
      const channels = connections.objectAtIndex(0).audioChannels
      if (channels.count === 0) return undefined
      const level = Number(channels.objectAtIndex(0).averagePowerLevel)
      return level > -150 ? level : undefined
    },
    stop: () => {
      if (output !== undefined) {
        output.stopRecording
        const stopped = now()
        while (!isFinished && now() - stopped < 3) wait(0.05)
      }
      if (session !== undefined) session.stopRunning
    },
  }
}

// Pretends to hear `levels`, one per tick (for tests).
function levelsRecorder(levels) {
  let next = 0
  return {
    start: () => undefined,
    name: () => 'levels',
    level: () => (next < levels.length ? Number(levels[next++]) : -80),
    stop: () => {},
  }
}

// Seconds of talking heard, and a line for the log. `keepAlive` keeps this
// recap's ticket fresh, so the queue stays held while the mic is open.
function listenForReply(listen, keepAlive) {
  const start = Number(listen.start) > 0 ? Number(listen.start) : 8
  const quiet = Number(listen.quiet) > 0 ? Number(listen.quiet) : 2.5
  const max = Number(listen.max) > 0 ? Number(listen.max) : 60
  const isPretend = Array.isArray(listen.levels)
  const recorder = isPretend ? levelsRecorder(listen.levels) : micRecorder(String(listen.file || ''))
  const failure = recorder.start()
  if (failure !== undefined) return { talked: 0, line: `did not listen: ${failure}` }
  const tick = () => {
    if (!isPretend) wait(LISTEN_TICK_SECONDS)
    keepAlive()
    return recorder.level()
  }

  // 1. How loud the room is, before the chime. The level meter starts high
  // and falls for about a second, so first wait for it to settle.
  const room = []
  let previous
  for (let settled = 0, waited = 0; settled < 3 && waited < SETTLE_SECONDS; waited += LISTEN_TICK_SECONDS) {
    const level = tick()
    if (level === undefined) continue
    settled = previous !== undefined && Math.abs(level - previous) < 1.5 ? settled + 1 : 0
    previous = level
  }
  for (let i = 0; i < ROOM_SECONDS / LISTEN_TICK_SECONDS; i++) {
    const level = tick()
    if (level !== undefined) room.push(level)
  }
  const roomBefore = room.length > 0 ? Math.min(...room) : -160

  // 2. The chime, then listen. Until the meter is back near the room (1.5 s at
  // most), what it hears is the chime: neither talking nor the room.
  if (!isPretend) playSound('Tink')
  const heard = []
  let elapsed = 0 // seconds since the chime
  let isChimeOver = false
  let talked = 0
  let lastSpeechAt
  let firstSpeechAt
  for (;;) {
    const level = tick()
    elapsed += LISTEN_TICK_SECONDS
    if (level !== undefined) heard.push(level)
    if (!isChimeOver && level !== undefined) isChimeOver = elapsed >= CHIME_TAIL_SECONDS || level <= roomBefore + 4
    if (level !== undefined && isChimeOver) {
      room.push(level)
      // The room: the quietest tenth heard. Talking: the last three levels
      // averaged (one click or bump isn't talking) that much louder.
      const floor = [...room].sort((a, b) => a - b)[Math.floor((room.length - 1) / 10)]
      const recent = heard.slice(-3)
      const smooth = recent.reduce((sum, l) => sum + l, 0) / recent.length
      if (smooth > floor + SPEECH_OVER_ROOM_DB) {
        talked += LISTEN_TICK_SECONDS
        lastSpeechAt = elapsed
        if (firstSpeechAt === undefined) firstSpeechAt = elapsed
      }
    }
    const hasTalked = talked >= MIN_SPEECH_SECONDS
    if (hasTalked && elapsed - lastSpeechAt >= quiet) break
    if (!hasTalked && elapsed >= start && (lastSpeechAt === undefined || elapsed - lastSpeechAt >= quiet)) break
    if (firstSpeechAt !== undefined && elapsed - firstSpeechAt >= max) break
  }
  recorder.stop()
  if (listen.trace) log(String(listen.trace), 'trace', `room ${room.slice(0, 4).map(Math.round).join(' ')}, levels ${heard.map(l => Math.round(l)).join(' ')}`)
  const took = elapsed
  if (talked < MIN_SPEECH_SECONDS) {
    if (!isPretend) remove(String(listen.file || ''))
    return { talked: 0, line: `listened ${took.toFixed(1)}s: heard nothing` }
  }
  if (!isPretend) playSound('Pop')
  return { talked, line: `listened ${took.toFixed(1)}s: heard ${talked.toFixed(1)}s of talking` }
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
    const [language, languageNote] = voiceLanguageFor(text, (argv[1] || '').trim())
    if (languageNote !== undefined) events.push(languageNote)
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
    const summary = [`${language} ${speaker.name}${opener === '' ? '' : ' with opener'}${said}`, ...events].join('; ')

    // 4. Listen for a spoken reply, still holding the queue.
    if (options.listen === undefined || options.listen === null || during.includes('cut at the time limit')) return summary
    if (isMicInUse(options.micFile)) {
      log(root, thread, 'did not listen: a microphone is in use')
      return `${summary}\ndid not listen: a microphone is in use`
    }
    const reply = listenForReply(options.listen, () => {
      if (now() - lastBeat >= HEARTBEAT_SECONDS) beat(true)
    })
    log(root, thread, reply.line)
    return `${summary}\n${reply.line}${reply.talked > 0 ? `\nheard ${reply.talked.toFixed(1)}s` : ''}`
  } finally {
    remove(ticket)
  }
}
