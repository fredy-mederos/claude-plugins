// Speaks a text aloud with the Mac's Spoken Content voice for the text's language.
//
//   osascript -l JavaScript speak.js "<text>" [locale]
//
// With a locale (es-ES, de, pt-BR: the language talkback translated the text
// into), that language's voice speaks; without one, the text's language is
// detected.
//
// Why not `say`: `say` uses its own default voice and cannot use Siri voices,
// so it ignores System Settings > Accessibility > Spoken Content. The system
// speech API (AVSpeechSynthesizer) asked for a language answers the voice the
// person picked there for that language, Siri voices included.
//
// Prints the language and voice used; exits 0 once the speech has ended.

ObjC.import('AVFoundation')
ObjC.import('NaturalLanguage')
ObjC.import('Foundation')

const TICK_SECONDS = 0.05
const START_GRACE_TICKS = 40 // 2 s for the synthesizer to start
const MAX_TICKS = 2400 // 2 min at most

function languageOf(text) {
  const recognizer = $.NLLanguageRecognizer.alloc.init
  recognizer.processString(text)
  const language = ObjC.unwrap(recognizer.dominantLanguage)
  return language || 'en'
}

function run(argv) {
  const text = (argv[0] || '').trim()
  if (text === '') return 'nothing to say'

  const language = (argv[1] || '').trim() || languageOf(text)
  const utterance = $.AVSpeechUtterance.speechUtteranceWithString(text)
  const voice = $.AVSpeechSynthesisVoice.voiceWithLanguage(language)
  if (!voice.isNil()) utterance.voice = voice

  const synthesizer = $.AVSpeechSynthesizer.alloc.init
  synthesizer.speakUtterance(utterance)

  const loop = $.NSRunLoop.currentRunLoop
  let hasStarted = false
  for (let tick = 0; tick < MAX_TICKS; tick++) {
    loop.runUntilDate($.NSDate.dateWithTimeIntervalSinceNow(TICK_SECONDS))
    if (synthesizer.speaking) hasStarted = true
    else if (hasStarted || tick > START_GRACE_TICKS) break
  }
  return `${language} ${voice.isNil() ? 'default voice' : ObjC.unwrap(voice.identifier)}`
}
